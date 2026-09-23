/**
 * Grid row equalization for contain-fit covers and posters: every card in a row
 * takes the tallest image ratio in that row.
 *
 * Pure apart from the element writes — the view hands in its settings, body
 * classes, per-group items, column count and a computed-style reader — so tests
 * drive the shipped function rather than a copy of it.
 */

import type { ResolvedSettings } from '../types';
import type { VirtualItem } from '../core/virtual-scroll';
import {
  TRIM_COVER_BARS_MASONRY,
  TRIM_COVER_BARS_NONE,
  TRIM_POSTER_BARS_MASONRY,
  TRIM_POSTER_BARS_NONE,
} from '../core/constants';

/** One image format's equalization rules. */
export interface RowEqualizeConfig {
  expectedFormat: string;
  matchCard: (el: HTMLElement) => boolean;
  /** Cards failing this contribute ratio 0 instead of their own value.
   *  Omitted = every matched card contributes. */
  hasRatio?: (el: HTMLElement) => boolean;
  /** Body classes under which Grid keeps the full slider height instead of trimming. */
  fixedClasses: { masonry: string; none: string };
  /** Remove the variable instead of writing 0 when no card in the row has a ratio. */
  clearWhenRowHasNoRatio?: boolean;
  cssVariable: string;
}

/** The view state one equalization pass reads. */
export interface RowEqualizeContext {
  settings: Pick<ResolvedSettings, 'imageFormat' | 'imageFit'> | null;
  /** Consulted only after the format matches — see equalizeRowRatios. */
  isPaneCollapsed: () => boolean;
  bodyClasses: Pick<DOMTokenList, 'contains'>;
  groups: ReadonlyMap<string | undefined, readonly Pick<VirtualItem, 'el'>[]>;
  columns: number;
  /** The card's computed --actual-aspect-ratio. */
  readAspectRatio: (el: HTMLElement) => string;
}

/**
 * When fixed height is OFF in Grid and the fit is Contain, equalize aspect
 * ratios within each row so all cards match the tallest image. Batch reads
 * then writes to avoid interleaved reflows. Used by both cover and poster
 * equalization.
 */
export function equalizeRowRatios(
  config: RowEqualizeConfig,
  ctx: RowEqualizeContext
): void {
  // Format check first: it costs nothing, and one of the two equalize calls in every remeasure trio always mismatches. Reading clientHeight above it would make those calls force a layout flush — on a cover grid the poster pass's read lands right after the cover pass's --row-cover-aspect-ratio writes.
  if (ctx.settings?.imageFormat !== config.expectedFormat) return;
  // Same collapsed-pane bail as remeasureMountedCards: a background tab invalidates every card's style data, so the per-card --actual-aspect-ratio reads below each force a full recalc rather than hitting clean style. Measured at ~12x the laid-out cost, to equalize rows nobody can see that are recomputed on return anyway.
  if (ctx.isPaneCollapsed()) return;

  // Grid trims by default; only -masonry or -none keeps the full slider height.
  // Matches the CSS :not(-masonry, -none) gate — no class = trimming.
  const { masonry, none } = config.fixedClasses;
  const isFixedHeightActive =
    ctx.bodyClasses.contains(masonry) || ctx.bodyClasses.contains(none);
  // A cropped image fills its box via object-fit, so it has no letterbox bars
  // to trim and the CSS trim rules are gated to .image-fit-contain. Matches
  // that gate — crop has no reader for the row variable.
  const isTrimmable = ctx.settings?.imageFit === 'contain';

  if (isFixedHeightActive || !isTrimmable) {
    // Clear rather than skip: the row rules read these as literals, so a value
    // left behind from a previous state would cap the height once trimming or
    // contain fit comes back, and nothing would reflow to repair it.
    for (const groupItems of ctx.groups.values()) {
      for (const item of groupItems) {
        if (item.el?.isConnected && config.matchCard(item.el)) {
          item.el.style.removeProperty(config.cssVariable);
        }
      }
    }
    return;
  }

  const columns = ctx.columns;
  if (columns <= 0) return;

  // Single traversal: collect matching cards with indices, read ratios, equalize per row
  for (const groupItems of ctx.groups.values()) {
    const indexedCards: { index: number; el: HTMLElement }[] = [];
    for (let i = 0; i < groupItems.length; i++) {
      const el = groupItems[i].el;
      if (el?.isConnected && config.matchCard(el)) {
        indexedCards.push({ index: i, el });
      }
    }

    // Read phase: batch all getComputedStyle reads. Cards that failed the
    // hasRatio gate contribute 0 without a read — a failed image keeps a real
    // --actual-aspect-ratio (image-loader writes the fallback at the same
    // moment the has-poster class is dropped, and for covers without ever
    // adding image-ratio-known), so an isNaN check would let that stale value
    // poison the row max.
    const ratios: { index: number; el: HTMLElement; ratio: number }[] = [];
    for (const { index, el } of indexedCards) {
      if (config.hasRatio && !config.hasRatio(el)) {
        ratios.push({ index, el, ratio: 0 });
        continue;
      }
      const ratio = parseFloat(ctx.readAspectRatio(el));
      ratios.push({ index, el, ratio: isNaN(ratio) ? 0 : ratio });
    }

    // Group by row and find max per row
    const rowMaxes = new Map<number, number>();
    for (const { index, ratio } of ratios) {
      const row = Math.floor(index / columns);
      const current = rowMaxes.get(row) ?? 0;
      if (ratio > current) rowMaxes.set(row, ratio);
    }

    // Write phase: all cards in a row get the row max — imageless cards
    // (ratio 0) match the tallest image.
    for (const { index, el } of ratios) {
      const row = Math.floor(index / columns);
      const maxRatio = rowMaxes.get(row) ?? 0;
      // A row where nothing has a ratio yet. Covers must not be pinned at 0:
      // padding-top: calc(0 * 100%) is a height the image load cannot change,
      // and the card ResizeObserver is Grid's only trigger for the next
      // equalize pass, so the row would stay collapsed forever. Removing hands
      // the card back to the var() fallback chain, which ends at the slider.
      // Posters keep the 0 — aspect-ratio: 1 / 0 degenerates to natural
      // height, which is what an all-imageless poster row is meant to get.
      if (maxRatio === 0 && config.clearWhenRowHasNoRatio) {
        el.style.removeProperty(config.cssVariable);
        continue;
      }
      el.style.setProperty(config.cssVariable, maxRatio.toString());
    }
  }
}

/** Top and bottom covers. */
export const COVER_ROW_EQUALIZE: RowEqualizeConfig = {
  expectedFormat: 'cover',
  matchCard: (el) =>
    (el.classList.contains('card-cover-top') ||
      el.classList.contains('card-cover-bottom')) &&
    el.classList.contains('image-format-cover'),
  // The cover counterpart of the poster pass's has-poster gate. has-cover is
  // the wrong class here: it is set at render and survives a failed image,
  // so it marks neither "loaded" nor "the ratio is real". image-ratio-known
  // is set by setKnownAspectRatio alongside the value itself, and the error
  // path deliberately writes the fallback ratio without it.
  hasRatio: (el) => el.classList.contains('image-ratio-known'),
  clearWhenRowHasNoRatio: true,
  fixedClasses: {
    masonry: TRIM_COVER_BARS_MASONRY,
    none: TRIM_COVER_BARS_NONE,
  },
  cssVariable: '--row-cover-aspect-ratio',
};

/** Posters. */
export const POSTER_ROW_EQUALIZE: RowEqualizeConfig = {
  expectedFormat: 'poster',
  // Imageless poster cards are matched too — they take the row's ratio so
  // every card in the row resolves to the same height.
  matchCard: (el) => el.classList.contains('image-format-poster'),
  hasRatio: (el) => el.classList.contains('has-poster'),
  fixedClasses: {
    masonry: TRIM_POSTER_BARS_MASONRY,
    none: TRIM_POSTER_BARS_NONE,
  },
  cssVariable: '--row-poster-aspect-ratio',
};
