/** Poster image format utilities — smart content clipping for static mode and scroll reset for interactive mode. */

import {
  applyParagraphClamp,
  clearParagraphClampState,
  measureParagraphClamp,
  type ParagraphClampMeasurement,
} from './text-preview-dom';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';
import { CONTENT_HIDDEN_CLASS } from './content-visibility';
import { FRAME_STEP_ANIMATION_MS } from './constants';
import { setInteractSource } from './hover-and-touch';
import { GRID_CONTAINER_CLASS } from '../constants';

const CLIP_HIDDEN_CLASS = 'poster-clip-hidden';
const HAS_PARAGRAPHS_CLASS = 'has-paragraphs';
const TEXT_PREVIEW_LINES_VAR = '--dynamic-views-text-preview-lines';
const TITLE_LINES_VAR = '--dynamic-views-title-lines';
const SUBTITLE_LINES_VAR = '--dynamic-views-subtitle-lines';
const INTERACTIVE_SELECTOR =
  'a, button, input, select, textarea, .path-segment, .path-separator, .clickable-icon, .multi-select-pill, .checkbox-container';
const TEXT_TARGET_SELECTOR =
  '.card-subtitle, .card-text-preview-text, .card-text-preview p, .property-name-above, .property-name-inline, .property-value';

/**
 * Calculates how many full lines fit in the available height and applies
 * a line clamp via CSS variable. Returns the applied line count, or 0 if
 * not even one line fits.
 *
 * `cap` is the inherited line count from the container — clipping may only ever
 * reduce a line count, never raise it above what the user configured. `NaN` means
 * no container value exists, so the fitted count wins.
 */
function clampToFit(
  el: HTMLElement,
  availableHeight: number,
  lineHeight: number,
  cssVar: string,
  cap: number
): number {
  if (!lineHeight || lineHeight <= 0) return 0;
  const fits = Math.floor(availableHeight / lineHeight);
  if (fits < 1) return 0;
  const applied = isNaN(cap) ? fits : Math.min(fits, cap);
  el.setCssProps({ [cssVar]: String(applied) });
  return applied;
}

/**
 * Whether a poster card is eligible for the static-overflow clip pass —
 * `clipPosterStaticOverflowBatch` expects pre-filtered cards. A card with a
 * real image (`has-poster`) is clippable only under interact-to-reveal-off
 * (`.poster-static`); a color/icon/text-filled poster carries no image to
 * clip against and is clippable only in a Grid view.
 */
export function isClippablePosterCard(el: HTMLElement): boolean {
  return (
    el.classList.contains('image-format-poster') &&
    (el.classList.contains('has-poster')
      ? !!el.closest('.poster-static')
      : !!el.closest(`.${GRID_CONTAINER_CLASS}`))
  );
}

/** Whether a Masonry poster's height comes from its image ratio (or the ratio slider) rather than its content: the Masonry aspect-ratio rules apply only with `has-poster`, and `image-ratio-known` means a Contain poster's ratio will not change when its image loads. */
export function isRatioSizedPoster(el: HTMLElement): boolean {
  return (
    el.classList.contains('image-format-poster') &&
    el.classList.contains('has-poster') &&
    el.classList.contains('image-ratio-known')
  );
}

/** Hide a revealed poster card's details again: drop the reveal and its interact source, and scroll the content back once it has faded out. */
function dismissPosterReveal(cardEl: HTMLElement): void {
  cardEl.classList.remove('poster-revealed');
  setInteractSource(cardEl, 'reveal', false);
  resetPosterScroll(cardEl);
}

/** Handles poster tap-to-reveal toggle. Returns true if the event was consumed. */
export function handlePosterTapReveal(
  e: MouseEvent,
  cardEl: HTMLElement,
  openFilesFromTitle: boolean
): boolean {
  if (!cardEl.querySelector('.card-poster')) return false;

  if (!cardEl.classList.contains('poster-revealed')) {
    e.preventDefault();
    e.stopPropagation();
    const prevRevealed = cardEl
      .closest('.dynamic-views')
      ?.querySelector<HTMLElement>('.card.poster-revealed');
    if (prevRevealed) dismissPosterReveal(prevRevealed);
    cardEl.classList.add('poster-revealed');
    // The reveal source, never the hover source — a finger tap must not turn on the image zoom that keys on interact-hover.
    setInteractSource(cardEl, 'reveal', true);
    return true;
  }

  // Read only once the card is revealed: a revealing tap is consumed whatever it landed on
  const target = e.target as HTMLElement;
  const isInteractive = target.closest(INTERACTIVE_SELECTOR);
  const win = getOwnerWindow(cardEl);
  const hasTextSelection = (win.getSelection()?.toString().length ?? 0) > 0;
  const isTextTarget =
    openFilesFromTitle && target.closest(TEXT_TARGET_SELECTOR);

  if (!isInteractive && !isTextTarget && !hasTextSelection) {
    e.stopPropagation();
    dismissPosterReveal(cardEl);
    return true;
  }

  return false;
}

// -- Internal types for batched poster clipping --

interface PosterClipPrepared {
  contentEl: HTMLElement;
  /** The rows above the title, which the second batch hides whole when they push the title out. */
  leadEl: HTMLElement | null;
  titleEl: HTMLElement | null;
  /** Measurement target for the title clip. `.card-title` also boxes an inline subtitle. */
  titleTextEl: HTMLElement | null;
  subtitleEl: HTMLElement | null;
  clippable: HTMLElement[];
  textPreviewEl: HTMLElement | null;
  textPreviewWrapper: HTMLElement | null;
  /** Empty unless the preview was split into <p> children, which only a line break in a text preview property value does. */
  paragraphs: HTMLElement[];
}

/** A `.card-lead`'s or `.card-body`'s clip targets in visual order: its top rows, the text preview wrapper when it holds it, then its bottom rows. */
function collectContainerClippable(
  containerEl: HTMLElement | null,
  textPreviewWrapper: HTMLElement | null,
  clippable: HTMLElement[]
): void {
  if (!containerEl) return;
  const propsTop = containerEl.querySelector(':scope > .card-properties-top');
  if (propsTop) {
    for (const child of propsTop.children) {
      clippable.push(child as HTMLElement);
    }
  }

  if (textPreviewWrapper && containerEl.contains(textPreviewWrapper)) {
    clippable.push(textPreviewWrapper);
  }

  const propsBottom = containerEl.querySelector(
    ':scope > .card-properties-bottom'
  );
  if (propsBottom) {
    for (const child of propsBottom.children) {
      clippable.push(child as HTMLElement);
    }
  }
}

/** Inherited line-count caps from the view container — clipping may only reduce, never raise. */
interface PosterLineCaps {
  titleLinesCap: number;
  subtitleLinesCap: number;
  textPreviewLinesCap: number;
}

/** Vertical extent in layout px, measured from contentEl's border-box top. */
interface ClipSpan {
  top: number;
  bottom: number;
}

interface PosterClipMeasured extends PosterLineCaps {
  clipBottom: number;
  rects: ClipSpan[];
  titleRect: ClipSpan | undefined;
  textPreviewLineHeight: number;
  subtitleLineHeight: number;
  titleLineHeight: number;
}

/**
 * Reads the container's line-count caps. Hoisted out of the per-card measure so a
 * batch pays one container style read instead of K. See poster.md invariant 12.
 */
function readPosterLineCaps(
  containerEl: Element | null,
  win: OwnerWindow
): PosterLineCaps {
  const containerStyle = containerEl ? win.getComputedStyle(containerEl) : null;
  const readCap = (v: string) =>
    parseInt(containerStyle?.getPropertyValue(v) ?? '', 10);
  return {
    titleLinesCap: readCap(TITLE_LINES_VAR),
    subtitleLinesCap: readCap(SUBTITLE_LINES_VAR),
    textPreviewLinesCap: readCap(TEXT_PREVIEW_LINES_VAR),
  };
}

/**
 * Drops every override a clip pass leaves on a card: the hidden class, the three line-count variables, and the clamp of a preview split into paragraphs. Returns the paragraphs it cleared, empty for a preview not split, for the caller's re-clamp.
 *
 * The clear phase of both the clip pass, which clears before it measures, and resetPosterClipping. Clear only: the paragraph re-clamp is deferred to its own read/write pair so a batch does not interleave reads into this write phase.
 */
function clearClipOverrides(
  cardEl: HTMLElement,
  titleEl: HTMLElement | null,
  subtitleEl: HTMLElement | null,
  textPreviewEl: HTMLElement | null
): HTMLElement[] {
  for (const el of cardEl.querySelectorAll<HTMLElement>(
    `.${CLIP_HIDDEN_CLASS}`
  )) {
    el.classList.remove(CLIP_HIDDEN_CLASS);
  }
  titleEl?.style.removeProperty(TITLE_LINES_VAR);
  subtitleEl?.style.removeProperty(SUBTITLE_LINES_VAR);
  if (!textPreviewEl) return [];
  textPreviewEl.style.removeProperty(TEXT_PREVIEW_LINES_VAR);
  return textPreviewEl.classList.contains(HAS_PARAGRAPHS_CLASS)
    ? clearParagraphClampState(textPreviewEl)
    : [];
}

/** Cards a clip skipped while content-hidden. A reveal need not resize a card, so the size-guarded clip in the card size observer need not run, and the reveal paths catch these cards up from here. Weak, so a culled card leaves nothing behind. */
const stalePosterClipCards = new WeakSet<HTMLElement>();

/** True when a clip skipped `card` while it was content-hidden and none has clipped it since. A set lookup, so a reveal can test every card it shows without reading layout. */
export function hasStalePosterClip(card: HTMLElement): boolean {
  return stalePosterClipCards.has(card);
}

/** Clears previous clip state and collects clippable elements. Returns null if clipping is inapplicable. */
function clearPosterClipState(cardEl: HTMLElement): PosterClipPrepared | null {
  // Content-hidden cards measure at zero height, so clipping them is meaningless work — the same guard the card ResizeObserver applies. A hidden card keeps whatever clip state it had rather than having it cleared, since stale clipping is the cheaper wrong state, and is recorded so its reveal re-clips it.
  if (cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) {
    stalePosterClipCards.add(cardEl);
    return null;
  }
  // Every batch clears through here, so a card reaching this line is caught up and its reveal has nothing left to clip
  stalePosterClipCards.delete(cardEl);

  const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
  const titleEl = contentEl?.querySelector<HTMLElement>('.card-title') ?? null;
  const titleArea = contentEl?.querySelector('.card-title-area') ?? null;
  // Clippable in either placement: the subtitle carries its own -webkit-line-clamp reading SUBTITLE_LINES_VAR and reports a real rect, so clampToFit governs it like any other clip target.
  const subtitleEl =
    titleArea?.querySelector<HTMLElement>('.card-subtitle') ?? null;
  const textPreviewWrapper =
    contentEl?.querySelector<HTMLElement>('.card-text-preview-wrapper') ?? null;
  const textPreviewEl =
    textPreviewWrapper?.querySelector<HTMLElement>('.card-text-preview') ??
    null;
  const paragraphs = clearClipOverrides(
    cardEl,
    titleEl,
    subtitleEl,
    textPreviewEl
  );
  if (!contentEl) return null;

  // The clamp variable goes on .card-title, which hosts the line clamp; the rect comes from .card-title-text, the clamped block inside it, which both engines give the clamped height.
  const titleTextEl =
    titleEl?.querySelector<HTMLElement>('.card-title-text') ?? null;

  // In DOM order, which is visual order: the bottom-up loop in applyPosterClipDecisions stops at the first element that fits. The URL button is a child of .card, out of flow and pinned to the corner, so it neither competes for content height nor can be clipped away.
  const leadEl = contentEl.querySelector<HTMLElement>(':scope > .card-lead');
  const clippable: HTMLElement[] = [];
  collectContainerClippable(leadEl, textPreviewWrapper, clippable);
  if (subtitleEl) clippable.push(subtitleEl);
  collectContainerClippable(
    contentEl.querySelector<HTMLElement>(':scope > .card-body'),
    textPreviewWrapper,
    clippable
  );

  if (clippable.length === 0 && !titleEl) return null;

  return {
    contentEl,
    leadEl,
    titleEl,
    titleTextEl,
    subtitleEl,
    clippable,
    textPreviewEl,
    textPreviewWrapper,
    paragraphs,
  };
}

/** Read phase — paragraph clamp inputs for a prepared card. Null when the preview has no paragraphs. */
function measurePreparedParagraphClamp(
  prepared: PosterClipPrepared
): ParagraphClampMeasurement | null {
  const { textPreviewEl, paragraphs } = prepared;
  if (!textPreviewEl || paragraphs.length === 0) return null;
  return measureParagraphClamp(textPreviewEl, paragraphs);
}

/** Reads all geometry needed for clip decisions. Returns null if no overflow. */
function measurePosterClipGeometry(
  cardEl: HTMLElement,
  prepared: PosterClipPrepared,
  caps: PosterLineCaps
): PosterClipMeasured | null {
  const {
    contentEl,
    titleEl,
    titleTextEl,
    subtitleEl,
    clippable,
    textPreviewEl,
  } = prepared;

  if (contentEl.scrollHeight <= contentEl.clientHeight) return null;

  // Rects are visual space and carry every ancestor transform, while clientHeight and the computed line heights are layout space, so rects are re-expressed in layout px from contentEl's top. offsetHeight rather than the computed height, which is box-sizing-dependent; it rounds to a whole pixel, so a difference within that rounding means no transform and the scale stays exactly 1 rather than picking up rounding noise.
  const contentRect = contentEl.getBoundingClientRect();
  const layoutHeight = contentEl.offsetHeight;
  const scaleY =
    layoutHeight > 0 && Math.abs(contentRect.height - layoutHeight) > 0.5
      ? contentRect.height / layoutHeight
      : 1;
  const toSpan = (r: DOMRect): ClipSpan => ({
    top: (r.top - contentRect.top) / scaleY,
    bottom: (r.bottom - contentRect.top) / scaleY,
  });
  const clipBottom = contentEl.clientTop + contentEl.clientHeight;

  const rects = clippable.map((el) => toSpan(el.getBoundingClientRect()));
  const titleBox = titleTextEl ?? titleEl;
  const titleRect = titleBox
    ? toSpan(titleBox.getBoundingClientRect())
    : undefined;

  const win = getOwnerWindow(cardEl);
  const textPreviewLineHeight = textPreviewEl
    ? parseFloat(win.getComputedStyle(textPreviewEl).lineHeight)
    : 0;
  const subtitleLineHeight = subtitleEl
    ? parseFloat(win.getComputedStyle(subtitleEl).lineHeight)
    : 0;
  const titleLineHeight = titleEl
    ? parseFloat(win.getComputedStyle(titleEl).lineHeight)
    : 0;

  return {
    clipBottom,
    rects,
    titleRect,
    textPreviewLineHeight,
    subtitleLineHeight,
    titleLineHeight,
    ...caps,
  };
}

/** Applies hide/clamp decisions based on pre-measured geometry. */
function applyPosterClipDecisions(
  prepared: PosterClipPrepared,
  measured: PosterClipMeasured,
  paragraphClamp: ParagraphClampMeasurement | null
): void {
  const { titleEl, subtitleEl, clippable, textPreviewEl, textPreviewWrapper } =
    prepared;
  const {
    clipBottom,
    rects,
    titleRect,
    textPreviewLineHeight,
    subtitleLineHeight,
    titleLineHeight,
    titleLinesCap,
    subtitleLinesCap,
    textPreviewLinesCap,
  } = measured;

  for (let i = clippable.length - 1; i >= 0; i--) {
    const rect = rects[i];
    if (rect.bottom <= clipBottom) break;

    const el = clippable[i];

    if (rect.top < clipBottom) {
      const availableHeight = clipBottom - rect.top;

      if (el === textPreviewWrapper && textPreviewEl) {
        const fittedLines = clampToFit(
          textPreviewEl,
          availableHeight,
          textPreviewLineHeight,
          TEXT_PREVIEW_LINES_VAR,
          textPreviewLinesCap
        );
        if (fittedLines > 0) {
          // Re-clamp from the paragraph heights measured before any clamp was applied — they are budget-independent, so the reduced fitted count needs no second measure pass inside this write phase.
          if (paragraphClamp) applyParagraphClamp(paragraphClamp, fittedLines);
          continue;
        }
      }

      if (
        el === subtitleEl &&
        clampToFit(
          el,
          availableHeight,
          subtitleLineHeight,
          SUBTITLE_LINES_VAR,
          subtitleLinesCap
        ) > 0
      ) {
        continue;
      }
    }

    el.classList.add(CLIP_HIDDEN_CLASS);
  }

  if (titleEl && titleRect && titleRect.bottom > clipBottom) {
    const availableHeight = clipBottom - titleRect.top;
    if (availableHeight > 0) {
      clampToFit(
        titleEl,
        availableHeight,
        titleLineHeight,
        TITLE_LINES_VAR,
        titleLinesCap
      );
    }
  }
}

/**
 * Measures each card's content and hides bottom-up the elements that don't fit.
 * For partially-visible text elements, reduces line clamp instead of hiding.
 *
 * Five phases across all cards, two forced reflows total:
 * clear → read paragraph metrics → clamp paragraphs → read poster geometry → clip.
 * A second batch of the same phases follows only for cards whose lead pushed the
 * title out (clipLeadsPushingOutTitle), two more reflows.
 * The only entry point — a single card is a one-element batch.
 */
export function clipPosterStaticOverflowBatch(cards: HTMLElement[]): void {
  // Phase 1 (write): clear poster overrides and paragraph clamp state
  const prepared = cards.map((c) => clearPosterClipState(c));

  // Phase 2 (read): paragraph line heights, budgets and unclamped heights
  const paragraphClamps = prepared.map((p) =>
    p ? measurePreparedParagraphClamp(p) : null
  );

  // Phase 3 (write): clamp paragraphs to the container budget
  for (const clamp of paragraphClamps) {
    if (clamp) applyParagraphClamp(clamp);
  }

  // Caps are per-container and a batch is not guaranteed to be single-container, so memoize by container instead of reading once off the first card.
  const capsByContainer = new Map<Element | null, PosterLineCaps>();
  const capsFor = (cardEl: HTMLElement): PosterLineCaps => {
    const containerEl = cardEl.closest('.dynamic-views');
    let caps = capsByContainer.get(containerEl);
    if (!caps) {
      caps = readPosterLineCaps(containerEl, getOwnerWindow(cardEl));
      capsByContainer.set(containerEl, caps);
    }
    return caps;
  };

  // Phase 4 (read): poster geometry and container caps
  const measured = prepared.map((p, i) =>
    p ? measurePosterClipGeometry(cards[i], p, capsFor(cards[i])) : null
  );

  // Phase 5 (write): clip decisions
  for (let i = 0; i < cards.length; i++) {
    if (prepared[i] && measured[i])
      applyPosterClipDecisions(prepared[i]!, measured[i]!, paragraphClamps[i]);
  }

  clipLeadsPushingOutTitle(cards, prepared, measured, capsFor);
}

/**
 * The second batch: the title is never hidden (poster.md), and the lead sits above it, so one pass can leave the title wholly below the clip edge — the bottom-up loop hides everything below the title first. Cards whose title's first line does not fit are cleared and clipped again with the lead hidden whole. Hiding the lead's items instead left its containers' gaps above the title (measured 6–22px).
 *
 * Two forced layouts, the paragraph read and the geometry read, and only when some card failed.
 */
function clipLeadsPushingOutTitle(
  cards: HTMLElement[],
  prepared: ReadonlyArray<PosterClipPrepared | null>,
  measured: ReadonlyArray<PosterClipMeasured | null>,
  capsFor: (cardEl: HTMLElement) => PosterLineCaps
): void {
  const failed = cards.filter((_, i) => {
    const measure = measured[i];
    return (
      !!prepared[i]?.leadEl &&
      !!measure?.titleRect &&
      measure.titleRect.top + measure.titleLineHeight > measure.clipBottom
    );
  });
  if (failed.length === 0) return;

  // Write: clear, which also resets the paragraph clamp, then hide the lead — in that order, since the clear (clearClipOverrides) removes the hidden class from the whole card.
  const retried: Array<{ cardEl: HTMLElement; prepared: PosterClipPrepared }> =
    [];
  for (const cardEl of failed) {
    const retry = clearPosterClipState(cardEl);
    if (!retry?.leadEl) continue;
    const leadEl = retry.leadEl;
    leadEl.classList.add(CLIP_HIDDEN_CLASS);
    // clippable[i] and rects[i] are index-coupled, so the hidden lead's items leave before the measure
    retry.clippable = retry.clippable.filter((el) => !leadEl.contains(el));
    retried.push({ cardEl, prepared: retry });
  }

  // Read, then write: the paragraph clamp the clear reset
  const retryClamps = retried.map(({ prepared: retry }) =>
    measurePreparedParagraphClamp(retry)
  );
  for (const clamp of retryClamps) {
    if (clamp) applyParagraphClamp(clamp);
  }

  // Read: geometry with the lead hidden
  const retryMeasured = retried.map(({ cardEl, prepared: retry }) =>
    measurePosterClipGeometry(cardEl, retry, capsFor(cardEl))
  );

  // Write: clip decisions
  for (let i = 0; i < retried.length; i++) {
    const retryMeasure = retryMeasured[i];
    if (retryMeasure) {
      applyPosterClipDecisions(
        retried[i].prepared,
        retryMeasure,
        retryClamps[i]
      );
    }
  }
}

/**
 * Removes all poster clip state, restoring original visibility. Takes an array
 * because its only call site loops over every poster card in a container — the
 * paragraph re-clamp reads layout, so a per-card variant would cost K reflows.
 */
export function resetPosterClipping(cards: HTMLElement[]): void {
  // Phase 1 (write): drop every clip override and paragraph clamp
  const paragraphTargets: Array<{
    el: HTMLElement;
    paragraphs: HTMLElement[];
  }> = [];

  for (const cardEl of cards) {
    // Content-hidden cards included, unlike the clip pass: nothing clips in interactive mode, so a stale override would outlive the reveal
    const textPreviewEl =
      cardEl.querySelector<HTMLElement>('.card-text-preview');
    const paragraphs = clearClipOverrides(
      cardEl,
      cardEl.querySelector<HTMLElement>('.card-title'),
      cardEl.querySelector<HTMLElement>('.card-subtitle'),
      textPreviewEl
    );
    if (textPreviewEl?.classList.contains(HAS_PARAGRAPHS_CLASS)) {
      paragraphTargets.push({ el: textPreviewEl, paragraphs });
    }
  }

  // Phase 2 (read): paragraph metrics at the restored container budget
  const clamps: ParagraphClampMeasurement[] = [];
  for (const { el, paragraphs } of paragraphTargets) {
    const clamp = measureParagraphClamp(el, paragraphs);
    if (clamp) clamps.push(clamp);
  }

  // Phase 3 (write): re-clamp paragraphs
  for (const clamp of clamps) {
    applyParagraphClamp(clamp);
  }
}

/** Resets vertical and horizontal scroll positions on a poster card after the exit transition finishes. */
export function resetPosterScroll(cardEl: HTMLElement): void {
  const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
  if (!contentEl) return;

  const reset = () => {
    contentEl.scrollTop = 0;
    for (const wrapper of cardEl.querySelectorAll('.property-value-wrapper')) {
      wrapper.scrollLeft = 0;
    }
  };

  // Defer until the exit transition (opacity + transform) completes.
  // Timeout fallback in case transitionend doesn't fire (element removed, display: none, etc.)
  const win = getOwnerWindow(contentEl);
  // An unreadable duration falls back to the default of the moderate animation duration the content transition runs at, which FRAME_STEP_ANIMATION_MS holds too
  const duration =
    parseFloat(win.getComputedStyle(contentEl).transitionDuration) * 1000 ||
    FRAME_STEP_ANIMATION_MS;
  let settled = false;
  const fallback = window.setTimeout(() => {
    if (!settled) {
      settled = true;
      // The event never came, so its listener would otherwise stay on the element for good
      contentEl.removeEventListener('transitionend', onEnd);
      reset();
    }
  }, duration + 50);

  const onEnd = (e: TransitionEvent) => {
    if (e.target !== contentEl) return;
    if (settled) return;
    settled = true;
    window.clearTimeout(fallback);
    contentEl.removeEventListener('transitionend', onEnd);
    reset();
  };
  contentEl.addEventListener('transitionend', onEnd);
}
