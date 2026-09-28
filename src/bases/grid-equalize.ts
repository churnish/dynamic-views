/**
 * Grid row equalization for contain-fit covers and posters: every card in a row
 * takes the tallest image ratio in that row.
 *
 * Pure apart from the element writes — the view hands in its settings,
 * per-group items, column count and a computed-style reader — so tests drive
 * the shipped function rather than a copy of it.
 */

import type { ResolvedSettings } from '../types';
import type { VirtualItem } from '../core/virtual-scroll';

/** One image format's equalization rules. */
export interface RowEqualizeConfig {
  expectedFormat: ResolvedSettings['imageFormat'];
  matchCard: (el: HTMLElement) => boolean;
  /** Cards failing this contribute ratio 0 instead of their own value.
   *  Omitted = every matched card contributes. */
  hasRatio?: (el: HTMLElement) => boolean;
  /** The format's Trim letterbox bars setting. Grid keeps the full slider height instead of trimming when it names Masonry alone or neither view. */
  trimKey: 'trimCoverBars' | 'trimPosterBars';
  /** Remove the variable instead of writing 0 when no card in the row has a ratio. */
  clearWhenRowHasNoRatio?: boolean;
  cssVariable: string;
}

/** The view state one equalization pass reads. */
export interface RowEqualizeContext {
  settings: Pick<
    ResolvedSettings,
    'imageFormat' | 'imageFit' | 'trimCoverBars' | 'trimPosterBars'
  > | null;
  /** Consulted only after the format matches — see equalizeRowRatios. */
  isPaneCollapsed: () => boolean;
  groups: ReadonlyMap<string | undefined, readonly Pick<VirtualItem, 'el'>[]>;
  columns: number;
  /** The card's computed --actual-aspect-ratio. */
  readAspectRatio: (el: HTMLElement) => string;
}

/** Whether `config`'s equalization is in force for these settings — the same three tests equalizeRowRatios opens with, so the mount-time seed and the release-time pass agree on when a row ratio means anything. */
export function rowEqualizeApplies(
  config: RowEqualizeConfig,
  settings: RowEqualizeContext['settings']
): boolean {
  if (!settings) return false;
  if (settings.imageFormat !== config.expectedFormat) return false;
  // Grid trims unless the setting names Masonry alone or neither view — the CSS takes the same gate from the setting's :not(-masonry, -none) body classes.
  const trimBars = settings[config.trimKey];
  if (trimBars === 'masonry' || trimBars === 'none') return false;
  // A cropped image fills its box via object-fit, so it has no letterbox bars to trim and the CSS trim rules are gated to .image-fit-contain. Matches that gate — crop has no reader for the row variable.
  return settings.imageFit === 'contain';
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

  if (!rowEqualizeApplies(config, ctx.settings)) {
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

    // Read phase: batch all getComputedStyle reads.
    // Cards that failed the hasRatio gate contribute 0 without a read: a failed image keeps a real --actual-aspect-ratio, since image-loader writes the fallback with image-ratio-known at the same moment it drops has-poster or has-cover, so an isNaN check would let that stale value poison the row max.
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
      // A row where nothing has a ratio yet. Covers must not be pinned at 0: padding-top: calc(0 * 100%) would paint the row collapsed until an image load's own scheduled pass repaired it, where the row should hold the slider until then. Removing hands the card back to the var() fallback chain, which ends at the slider.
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
  // The cover counterpart of the poster pass's has-poster gate, and it takes both classes: has-cover is set at render, before any ratio is known, and the error path writes its fallback ratio with image-ratio-known, dropping has-cover in the same moment.
  hasRatio: (el) =>
    el.classList.contains('image-ratio-known') &&
    el.classList.contains('has-cover'),
  clearWhenRowHasNoRatio: true,
  trimKey: 'trimCoverBars',
  cssVariable: '--row-cover-aspect-ratio',
};

/** Posters. */
export const POSTER_ROW_EQUALIZE: RowEqualizeConfig = {
  expectedFormat: 'poster',
  // Imageless poster cards are matched too — they take the row's ratio so
  // every card in the row resolves to the same height.
  matchCard: (el) => el.classList.contains('image-format-poster'),
  hasRatio: (el) => el.classList.contains('has-poster'),
  trimKey: 'trimPosterBars',
  cssVariable: '--row-poster-aspect-ratio',
};

/** What the model knows about one row member, with no layout read anywhere. */
export interface RowMemberRatioSource {
  /** The mounted card, or null. Only its inline style and classes are read — never computed style. */
  el: HTMLElement | null;
  lastKnownImageRatio: number | undefined;
  lastKnownRowRatio: number | undefined;
  /** The member's image set, for the ratio cache. Empty when nothing is known yet. */
  imageUrls: readonly string[];
}

/** A literal inline ratio, or the slider for a stand-in's var() reference — what computed style would resolve it to. 0 for an empty or unparseable value. */
function inlineRatioValue(value: string, sliderRatio: number): number {
  if (!value) return 0;
  if (value.trimStart().startsWith('var(')) return sliderRatio;
  const ratio = parseFloat(value);
  return Number.isNaN(ratio) ? 0 : ratio;
}

/** The ratio a mounted card contributes to its row, from inline style and classes alone: its row variable if the last pass wrote one, else its own ratio behind the config's hasRatio gate. 0 when it has neither. */
function mountedMemberRatio(
  config: RowEqualizeConfig,
  el: HTMLElement,
  sliderRatio: number
): number {
  const rowValue = el.style.getPropertyValue(config.cssVariable);
  if (rowValue) return inlineRatioValue(rowValue, sliderRatio);
  if (config.hasRatio && !config.hasRatio(el)) return 0;
  return inlineRatioValue(
    el.style.getPropertyValue('--actual-aspect-ratio'),
    sliderRatio
  );
}

/** The tallest image ratio the model knows for one row, without a layout read. Per member, in order: a mounted element's inline row or own ratio, the ratio it showed at its last unmount, a ratio cached for any picture in its set, the row ratio it carried at its last unmount. 0 when nothing is known — the caller then leaves the slider fallback in place, which is what a Contain row with no loaded image holds. Failure it prevents (measured, iPad, Contain with Trim letterbox bars, slider 2.5): a remounting card whose first picture 404s measured 721px in the lane against its row's 232px, and an imageless card mounting first in its row measured 666px; either locked the whole row tall until the scroll-lock release, up to 3s later. */
export function rowRatioFromModel(
  config: RowEqualizeConfig,
  members: readonly RowMemberRatioSource[],
  lookupCachedRatio: (src: string) => number | undefined,
  sliderRatio: number
): number {
  let rowMax = 0;
  for (const member of members) {
    let ratio = member.el
      ? mountedMemberRatio(config, member.el, sliderRatio)
      : 0;
    if (ratio === 0 && member.lastKnownImageRatio !== undefined) {
      ratio = member.lastKnownImageRatio;
    }
    if (ratio === 0) {
      for (const url of member.imageUrls) {
        const cached = lookupCachedRatio(url);
        if (cached !== undefined) {
          ratio = cached;
          break;
        }
      }
    }
    if (ratio === 0 && member.lastKnownRowRatio !== undefined) {
      ratio = member.lastKnownRowRatio;
    }
    if (ratio > rowMax) rowMax = ratio;
  }
  return rowMax;
}

/** Writes `rowRatio` as the card's row variable ahead of its first height read — in the WebKit lane, or in the grid on desktop — unless the card already carries one. A row the model knows nothing about gets what equalizeRowRatios would write for it: nothing for covers, leaving the slider fallback per the Contain rule, and 0 for posters, whose imageless and pending rows take natural height rather than the slider. Matched cards only: the same set equalizeRowRatios writes. */
export function seedRowRatio(
  cardEl: HTMLElement,
  config: RowEqualizeConfig,
  rowRatio: number
): void {
  if (rowRatio <= 0 && config.clearWhenRowHasNoRatio) return;
  if (!config.matchCard(cardEl)) return;
  if (cardEl.style.getPropertyValue(config.cssVariable)) return;
  cardEl.style.setProperty(config.cssVariable, String(Math.max(rowRatio, 0)));
}

/** The memories a card leaves its VirtualItem at unmount, from inline style alone. The own ratio is taken only behind the config's hasRatio gate, so a failed image's fallback ratio (written with image-ratio-known but without has-cover) is never remembered; a stand-in's var() reference parses to NaN and is not remembered either, since it tracks the slider live. */
export function rememberedRatiosOf(el: HTMLElement): {
  imageRatio?: number;
  rowRatio?: number;
} {
  for (const config of [COVER_ROW_EQUALIZE, POSTER_ROW_EQUALIZE]) {
    if (!config.matchCard(el)) continue;
    const rowValue = parseFloat(el.style.getPropertyValue(config.cssVariable));
    const ownValue =
      !config.hasRatio || config.hasRatio(el)
        ? parseFloat(el.style.getPropertyValue('--actual-aspect-ratio'))
        : NaN;
    return {
      imageRatio: Number.isNaN(ownValue) ? undefined : ownValue,
      rowRatio: Number.isNaN(rowValue) ? undefined : rowValue,
    };
  }
  return {};
}
