/**
 * Inline subtitle ragged continuation.
 *
 * Under `subtitlePosition: inline` the subtitle is an atomic `-webkit-inline-box`
 * that shares the title's line when it fits and drops whole when it does not.
 * Continuation promotes it to a block-level clamp box pulled onto the title's last
 * line, so it starts after the title's tail and wraps below — which needs the tail's
 * position, and no CSS feature exposes a block container's last line box.
 */

import { CONTENT_HIDDEN_CLASS } from './content-visibility';
import { CLIP_HIDDEN_CLASS, TITLE_LINES_VAR } from './poster';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';

/** Written on `.card-subtitle` only after a successful measurement — the CSS arm's sole trigger, which is what makes an unmeasured card render exactly as it did before this feature existed. */
const CONTINUED_CLASS = 'subtitle-continued';
const INDENT_VAR = '--dynamic-views-subtitle-indent';
const INLINE_POSITION_CLASS = 'dynamic-views-subtitle-position-inline';
const SUBTITLE_SCROLL_CLASS = 'subtitle-scroll';

/** The collapsed word space the two inline boxes shared, as a share of the title's font size. */
const WORD_SPACE_RATIO = 0.25;

/**
 * Displays an ancestor of the subtitle's first text node may have.
 *
 * `text-indent` is inherited, so a subtitle whose text is not in-flow inline text
 * takes it somewhere useless: a tag's `.tags-wrapper` is `flex`, so the first pill
 * blockifies and applies the indent INSIDE itself, overlaying the title's tail;
 * `.path-segment-wrapper` is `inline-block`, so it is placed at the indent and then
 * indents its own first line again; `span.has-timestamp-icon` is `inline-flex` and
 * measures wider than the title, clipping its own text.
 */
const INDENTABLE_DISPLAYS = new Set(['inline', 'block', 'contents']);

/**
 * `titleEl.clientWidth` the card was last measured at, keyed by card.
 *
 * Read BEFORE the un-hide phase, in whatever state the card is currently in: the
 * two states measure the title identically under the default stretched layout, and
 * consulting the cache later would mean every unforced call had already stripped
 * `subtitle-continued` from every continued candidate and had to restore it — one
 * forced layout per call for no change, on an observer that fires several times per
 * card on mount alone.
 */
const measuredTitleWidths = new WeakMap<HTMLElement, number>();

/** A card that passed the cheap gates and is ready for the read phase. */
interface ContinuationCandidate {
  cardEl: HTMLElement;
  titleEl: HTMLElement;
  titleTextEl: HTMLElement;
  subtitleEl: HTMLElement;
  win: OwnerWindow;
  /** Width the decision is cached against. */
  titleWidth: number;
  /** Poster clip state phase A removed and phase C restores. */
  wasClipHidden: boolean;
  titleLinesOverride: string;
}

interface ContinuationDecision {
  candidate: ContinuationCandidate;
  /** `leave` keeps the atomic state phase A restored and writes nothing. */
  outcome: 'apply' | 'clear' | 'leave';
  indent: number;
}

/** A line box of the title's text, as `Range.getClientRects()` reports it. */
export interface LineRect {
  readonly top: number;
  readonly bottom: number;
  readonly right: number;
  readonly width: number;
}

export interface TailMeasurement {
  /** Viewport x of the title's last visible line end. */
  readonly right: number;
  /** A rect fell below the box — the clamp truncated, and an ellipsis follows. */
  readonly dropped: boolean;
}

/**
 * Picks the end of the title's last VISIBLE line.
 *
 * Three properties of `getClientRects()` shape this, each of which broke a naive
 * implementation during development:
 *
 * - A clamp can leave rects for lines it hid, so the last rect is not the last
 *   visible one. Those rects are also the signal that an ellipsis is painted after
 *   the tail, which is why `dropped` is reported rather than silently filtered.
 * - One line can produce several rects when the title holds a trailing span, so the
 *   line's end is the max `right` of its group, not the last rect's.
 * - A float or a `vertical-align: top` badge sits a pixel above the text and rounds
 *   to its own group, so the text's group is the one with the LARGEST top — not the
 *   last group in document order, which is not guaranteed to be either.
 */
export function selectTailRight(
  rects: readonly LineRect[],
  boxBottom: number
): TailMeasurement | null {
  const visible: LineRect[] = [];
  let dropped = false;
  for (const rect of rects) {
    if (rect.width <= 0) continue;
    if (rect.bottom > boxBottom + 0.5) {
      dropped = true;
      continue;
    }
    visible.push(rect);
  }
  if (visible.length === 0) return null;

  let lastTop = -Infinity;
  for (const rect of visible) {
    const top = Math.round(rect.top);
    if (top > lastTop) lastTop = top;
  }

  let right = -Infinity;
  for (const rect of visible) {
    if (Math.round(rect.top) === lastTop && rect.right > right) {
      right = rect.right;
    }
  }
  return { right, dropped };
}

/** First text node holding a non-whitespace character, in document order. */
function findFirstTextNode(root: HTMLElement, doc: Document): Text | null {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node.nodeValue && /\S/.test(node.nodeValue)) return node as Text;
    node = walker.nextNode();
  }
  return null;
}

/** Width of the leading non-whitespace run of a text node. 0 when it has none. */
function measureFirstWordWidth(node: Text, doc: Document): number {
  const match = /\S+/.exec(node.nodeValue ?? '');
  if (!match) return 0;
  const range = doc.createRange();
  range.setStart(node, match.index);
  range.setEnd(node, match.index + match[0].length);
  return range.getBoundingClientRect().width;
}

/** Whether every box between the text and the subtitle can carry an inherited `text-indent`. */
function hasIndentableAncestry(
  node: Node,
  stopAt: HTMLElement,
  win: OwnerWindow
): boolean {
  let el = node.parentElement;
  while (el && el !== stopAt) {
    if (!INDENTABLE_DISPLAYS.has(win.getComputedStyle(el).display))
      return false;
    el = el.parentElement;
  }
  return true;
}

/** `start` and `left` both put the first line box at the inline start, which is what the indent offsets. */
function isStartAligned(textAlign: string): boolean {
  return textAlign === 'left' || textAlign === 'start';
}

/** Phase B for one candidate. Reads only — every write is deferred to phase C. */
function decideContinuation(
  candidate: ContinuationCandidate
): ContinuationDecision {
  const { cardEl, win, titleEl, titleTextEl, subtitleEl } = candidate;
  const clear: ContinuationDecision = {
    candidate,
    outcome: 'clear',
    indent: 0,
  };

  // Single-line title scroll mode leaves .card-title-text a plain inline, whose
  // scrollHeight and clientHeight are both 0 — the ellipsis test below cannot run.
  if (win.getComputedStyle(titleTextEl).display === 'inline') return clear;

  const titleStyle = win.getComputedStyle(titleEl);
  // WebKit reports no rect for an end-of-line range under RTL.
  if (titleStyle.direction !== 'ltr') return clear;

  const subtitleStyle = win.getComputedStyle(subtitleEl);
  if (
    !isStartAligned(titleStyle.textAlign) ||
    !isStartAligned(subtitleStyle.textAlign)
  ) {
    return clear;
  }
  // Inert as written, and kept only because it is the direct test of the property
  // the indent is measured against: the read happens in the atomic inline-level
  // state, where `margin-inline: auto` computes to 0px, so the textAlign test above
  // is what actually catches a centred or right-aligned subtitle.
  if (parseFloat(subtitleStyle.marginInlineStart) !== 0) return clear;

  const doc = cardEl.ownerDocument;
  const firstTextNode = findFirstTextNode(subtitleEl, doc);
  if (!firstTextNode) return clear;
  if (!hasIndentableAncestry(firstTextNode, subtitleEl, win)) return clear;

  const titleTextRect = titleTextEl.getBoundingClientRect();
  // Already sharing the line while atomic: promoting changes nothing visible, and
  // under desktop open-on-title the title is width: fit-content, whose
  // integer-rounded clientWidth sits within 1px of indent + first word — so
  // promoting here makes successive measures flip between promoted and bailed.
  if (subtitleEl.getBoundingClientRect().top < titleTextRect.bottom - 0.5) {
    return { candidate, outcome: 'leave', indent: 0 };
  }

  const titleRange = doc.createRange();
  titleRange.selectNodeContents(titleTextEl);
  const tail = selectTailRight(
    [...titleRange.getClientRects()],
    titleTextRect.bottom
  );
  if (!tail) return clear;
  // A truncated title paints its clamp ellipsis after the last range rect, so an
  // indent computed from that rect lands the subtitle on the "…". Both tests:
  // hidden-line rects are what signals the ellipsis today, and a future clamp may
  // stop reporting them.
  if (
    tail.dropped ||
    titleTextEl.scrollHeight > titleTextEl.clientHeight + 0.5
  ) {
    return clear;
  }

  const firstWordWidth = measureFirstWordWidth(firstTextNode, doc);
  if (firstWordWidth <= 0) return clear;

  // The TITLE's font, not the subtitle's: the space text node the two boxes
  // collapsed is .card-title's own child and takes the title's font size.
  const gap = parseFloat(titleStyle.fontSize) * WORD_SPACE_RATIO;
  // Rounded to 2dp so a repeated write is byte-identical and Blink can treat it
  // as the no-op it is.
  const indent =
    Math.round(
      (tail.right - titleEl.getBoundingClientRect().left + gap) * 100
    ) / 100;
  // No room for even the first word: the continued box would open with an empty
  // line the clamp still counts.
  if (titleEl.clientWidth - indent < firstWordWidth) return clear;

  return { candidate, outcome: 'apply', indent };
}

/**
 * Measures and applies ragged continuation for a batch of cards.
 *
 * Three phases in a fixed order — un-hide all, read all, restore-and-write all.
 * Interleaving them is correctness-safe but costs O(N²) grid track sizing, because
 * each card's write invalidates layout for the next card's read. Do not flatten.
 *
 * `force` bypasses the width cache, for callers whose card content changed without
 * its title width moving.
 */
export function measureSubtitleContinuationForCards(
  els: HTMLElement[],
  force = false
): void {
  if (els.length === 0) return;

  // Prelude (read-only): container gating and the width cache, both of which drop
  // cards before anything is written.
  const containerAllows = new Map<Element | null, boolean>();
  const candidates: ContinuationCandidate[] = [];

  for (const cardEl of els) {
    if (!cardEl.isConnected) continue;

    // Per container, not per card. A view that is not inline-placed would
    // otherwise pay the whole read phase on every call just to bail. Skipping
    // rather than clearing is safe in both directions: subtitlePosition takes the
    // render path, so a switch away from inline rebuilds the cards without the
    // class, and the scroll arm is excluded by the CSS's own :not().
    const containerEl = cardEl.closest('.dynamic-views');
    let allowed = containerAllows.get(containerEl);
    if (allowed === undefined) {
      allowed =
        !!containerEl &&
        containerEl.classList.contains(INLINE_POSITION_CLASS) &&
        !containerEl.classList.contains(SUBTITLE_SCROLL_CLASS);
      containerAllows.set(containerEl, allowed);
    }
    if (!allowed) continue;

    // Never touch a content-hidden card's DOM, on either pass. A clear here would
    // strip the continuation from every off-pane card on a resize, and
    // remeasureAndReposition reads offsetHeight of every mounted item with no
    // hidden-class filter — so each cleared card registers a line of drift, gets
    // grown by the layout, then shrunk again by the reveal measure. Forced means
    // the content changed, so the entry goes and the reveal measures cold.
    if (cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) {
      if (force) measuredTitleWidths.delete(cardEl);
      continue;
    }

    const titleEl = cardEl.querySelector<HTMLElement>('.card-title');
    const titleTextEl =
      titleEl?.querySelector<HTMLElement>('.card-title-text') ?? null;
    // Inline placement is the only one that parents the subtitle to the title.
    const subtitleEl =
      titleEl?.querySelector<HTMLElement>('.card-subtitle') ?? null;
    if (!titleEl || !titleTextEl || !subtitleEl) continue;

    // An unmeasurable card keeps whatever state it has, for the same reason a
    // content-hidden one does — a collapsed pane must not strip every card.
    const titleWidth = titleEl.clientWidth;
    if (titleWidth <= 0) continue;

    if (!force) {
      const cached = measuredTitleWidths.get(cardEl);
      if (cached !== undefined && Math.abs(cached - titleWidth) < 0.5) continue;
    }

    candidates.push({
      cardEl,
      titleEl,
      titleTextEl,
      subtitleEl,
      win: getOwnerWindow(cardEl),
      titleWidth,
      wasClipHidden: false,
      titleLinesOverride: '',
    });
  }

  if (candidates.length === 0) return;

  // Phase A (write): restore the atomic state. Reads MUST happen there — measured
  // in a stale continued state with a narrow leftover, the first word's range
  // reported 277.58px against a true 111.83px, so a narrowing resize over-bails and
  // drops a valid continuation until the next width change. The poster state goes
  // for two more reasons: CLIP_HIDDEN_CLASS is `display: none !important`, which
  // measures a zero-width first word, and clampToFit's inline title-lines override
  // would have every measure on a poster-static card read the PREVIOUS clip's clamp.
  for (const candidate of candidates) {
    const { subtitleEl, titleEl } = candidate;
    if (subtitleEl.classList.contains(CONTINUED_CLASS)) {
      subtitleEl.classList.remove(CONTINUED_CLASS);
    }
    subtitleEl.style.removeProperty(INDENT_VAR);
    candidate.wasClipHidden = subtitleEl.classList.contains(CLIP_HIDDEN_CLASS);
    if (candidate.wasClipHidden) subtitleEl.classList.remove(CLIP_HIDDEN_CLASS);
    candidate.titleLinesOverride =
      titleEl.style.getPropertyValue(TITLE_LINES_VAR);
    if (candidate.titleLinesOverride) {
      titleEl.style.removeProperty(TITLE_LINES_VAR);
    }
  }

  // Phase B (read): one decision per candidate, no writes.
  const decisions = candidates.map(decideContinuation);

  // Phase C (write): the poster state phase A removed comes back first, so the
  // clip that follows this measure in the same flow sees the state it left.
  for (const {
    subtitleEl,
    titleEl,
    wasClipHidden,
    titleLinesOverride,
  } of candidates) {
    if (wasClipHidden) subtitleEl.classList.add(CLIP_HIDDEN_CLASS);
    if (titleLinesOverride) {
      titleEl.style.setProperty(TITLE_LINES_VAR, titleLinesOverride);
    }
  }

  for (const { candidate, outcome, indent } of decisions) {
    const { cardEl, subtitleEl, titleWidth } = candidate;
    if (outcome === 'clear') {
      clearSubtitleContinuation(cardEl);
      continue;
    }
    if (outcome === 'apply') {
      subtitleEl.style.setProperty(INDENT_VAR, `${indent}px`);
      // An identical setProperty is a genuine no-op in Blink, but an identical
      // classList.add still enqueues a MutationRecord.
      if (!subtitleEl.classList.contains(CONTINUED_CLASS)) {
        subtitleEl.classList.add(CONTINUED_CLASS);
      }
    }
    measuredTitleWidths.set(cardEl, titleWidth);
  }
}

/** Single-card measure — the per-card observer's entry point. */
export function measureSubtitleContinuation(cardEl: HTMLElement): void {
  measureSubtitleContinuationForCards([cardEl], false);
}

/** Drops the continuation and its cache entry, so the next measure runs cold. */
export function clearSubtitleContinuation(cardEl: HTMLElement): void {
  measuredTitleWidths.delete(cardEl);
  const subtitleEl = cardEl.querySelector<HTMLElement>(
    '.card-title .card-subtitle'
  );
  if (!subtitleEl) return;
  if (subtitleEl.classList.contains(CONTINUED_CLASS)) {
    subtitleEl.classList.remove(CONTINUED_CLASS);
  }
  subtitleEl.style.removeProperty(INDENT_VAR);
}
