import {
  CONTENT_HIDDEN_CLASS,
  markStaleTextPreviewClamp,
  unmarkStaleTextPreviewClamp,
} from './content-visibility';
import { getOwnerWindow } from '../utils/owner-window';

/**
 * Updates the text preview DOM inside a card element.
 *
 * The card DOM structure for previews is:
 *   .card-body, or .card-lead when the text preview property sits above the title (the host)
 *     .card-thumbnail           (stacked: moved out of the box, a sibling of it)
 *     .card-previews            (wrapper, may also hold .card-thumbnail)
 *       .card-text-preview-wrapper
 *         .card-text-preview    (text node lives here)
 *       .card-thumbnail         (optional, sibling of text wrapper)
 *     .card-properties-bottom   (text wrapper is inserted before this)
 *
 * Five cases are handled:
 *  1. Text + existing .card-text-preview  → update textContent in place
 *  2. Text + existing .card-previews (no text el yet, thumbnail present)
 *     → prepend a new text wrapper before the thumbnail
 *  3. Text + no .card-previews at all
 *     → create the full previews wrapper and insert it before the host's own
 *       .card-properties-bottom (or append to the host)
 *  4. Empty text + .card-previews with thumbnail → remove only the text wrapper
 *  5. Empty text + .card-previews with no thumbnail → remove the whole wrapper,
 *     unless a stacked thumbnail sits beside it: then only the text wrapper goes
 *
 * After every case the box's classes are derived again from what it holds, since
 * the stylesheet reads them (syncPreviewsBoxClasses).
 *
 * Element creation goes through Obsidian's createEl/createDiv/createSpan, which
 * apply cls/text and run their callback before appending — so a subtree built
 * inside the callback still enters the live DOM as a single mutation.
 *
 * Two forms are used. The Node form appends to its receiver and covers every
 * site whose parent is known and unconditional. Case 3 takes the window-level
 * form through getOwnerWindow instead: its wrapper goes before
 * .card-properties-bottom when that exists and is appended otherwise, which
 * createEl cannot express — it offers only append or index 0 — so the node is
 * built unparented, in the card's own document, and inserted by hand.
 */

/** A thumbnail or its placeholder, in the box or stacked beside it. */
const THUMBNAIL_SELECTOR = '.card-thumbnail, .card-thumbnail-placeholder';

/** Whether a stacked thumbnail sits beside the box in its host: stacking moves it out of `.card-previews`, and the card size observer moves it back into that same box. */
function hasStackedThumbnail(previewsEl: HTMLElement): boolean {
  return !!previewsEl.parentElement?.querySelector(
    ':scope > .card-thumbnail, :scope > .card-thumbnail-placeholder'
  );
}

/**
 * Derive `.card-previews`' classes from what it holds, as the render path sets them.
 *
 * In place, text added to a placeholder-only box otherwise kept `thumbnail-placeholder-only` and stayed `display: none` until a full render, and a box with a thumbnail never gained `has-text-preview` (both measured). The URL clearance marks read the same classes.
 */
function syncPreviewsBoxClasses(previewsEl: HTMLElement): void {
  const hasWrapper = !!previewsEl.querySelector('.card-text-preview-wrapper');
  previewsEl.classList.toggle('has-text-preview', hasWrapper);
  previewsEl.classList.toggle(
    'thumbnail-placeholder-only',
    !hasWrapper && !!previewsEl.querySelector('.card-thumbnail-placeholder')
  );
  previewsEl.classList.toggle(
    'text-only',
    hasWrapper &&
      !previewsEl.querySelector(THUMBNAIL_SELECTOR) &&
      !hasStackedThumbnail(previewsEl)
  );
}

/** The text `setTextPreviewContent` last wrote into each element. Weak, so a culled card leaves nothing behind. */
const writtenTextPreviews = new WeakMap<HTMLElement, string>();

/**
 * Sets content on a text preview element.
 *
 * Text holding a line break splits at paragraph breaks (\n\n) into <p> elements. Only a text preview property value can hold one, and its line breaks render by design (#397) — sanitizeForTextPreview collapses note content onto a single line. Margins between <p>s provide visual paragraph separation without blank lines that would cause -webkit-line-clamp to place ellipsis on empty lines.
 *
 * Text equal to what the element already holds writes nothing: an in-place card update after a property-only edit keeps the preview's subtree, so its style and layout stay valid and a text selection in it survives. A clamp pass clears and measures every preview it visits, so a kept subtree is clamped as before.
 */
export function setTextPreviewContent(el: HTMLElement, text: string): void {
  if (writtenTextPreviews.get(el) === text) return;
  writtenTextPreviews.set(el, text);
  el.empty();
  if (text.includes('\n')) {
    el.classList.add('has-paragraphs');
    const paragraphs = text.split(/\n\n+/);
    for (const paraText of paragraphs) {
      el.createEl('p', { text: paraText });
    }
  } else {
    el.classList.remove('has-paragraphs');
    // Wrapped in a span rather than set as textContent: _text-selection.scss blocks user-select on .card-text-preview (so empty space in the -webkit-box stays non-selectable) and re-enables it on .card-text-preview-text and <p>, and a bare text node has no element to carry that override. poster.ts also keys tap-target detection off .card-text-preview-text. Empty text gets no span — nothing to make selectable, and the caller removes the wrapper outright in that case
    if (text) {
      el.createSpan({ cls: 'card-text-preview-text', text });
    }
  }
}

/**
 * @param hostEl - Where Case 3 builds a new box: the previews' host the render path chose, `.card-lead` when the text preview property sits above the title. Defaults to `.card-body`.
 */
export function updateTextPreviewDOM(
  cardEl: HTMLElement,
  newText: string,
  hostEl?: HTMLElement
): void {
  const previewsEl = cardEl.querySelector<HTMLElement>('.card-previews');
  const previewEl = cardEl.querySelector<HTMLElement>('.card-text-preview');

  if (newText) {
    if (previewEl) {
      // Case 1: update existing text node
      setTextPreviewContent(previewEl, newText);
    } else if (previewsEl) {
      // Case 2: wrapper exists (thumbnail present) — prepend text wrapper.
      // prepend is exactly insertBefore(…, firstChild), and the callback runs
      // before the append, so the filled subtree lands in one mutation.
      previewsEl.createDiv(
        { cls: 'card-text-preview-wrapper', prepend: true },
        (wrapperEl) => {
          setTextPreviewContent(
            wrapperEl.createDiv({ cls: 'card-text-preview' }),
            newText
          );
        }
      );
    } else {
      // Case 3: no previews wrapper at all — build from scratch in the host the
      // render path would have chosen, so text above the title lands in the lead
      const targetEl =
        hostEl ?? cardEl.querySelector<HTMLElement>('.card-body');
      if (targetEl) {
        // Detached: the wrapper is inserted before the host's own
        // .card-properties-bottom when that exists and appended otherwise, which
        // createEl's parent option cannot express. The window-level createDiv
        // builds it unparented in the card's own document — getOwnerWindow keeps
        // that correct in popouts.
        const wrapper = getOwnerWindow(cardEl).createDiv({
          cls: 'card-previews',
        });
        const textWrapper = wrapper.createDiv({
          cls: 'card-text-preview-wrapper',
        });
        const textEl = textWrapper.createDiv({ cls: 'card-text-preview' });
        setTextPreviewContent(textEl, newText);
        const bottomProps = targetEl.querySelector(
          ':scope > .card-properties-bottom'
        );
        if (bottomProps) {
          targetEl.insertBefore(wrapper, bottomProps);
        } else {
          targetEl.appendChild(wrapper);
        }
      }
    }
  } else if (previewsEl) {
    const hasThumbnail = previewsEl.querySelector(
      '.card-thumbnail, .card-thumbnail-placeholder'
    );
    if (hasThumbnail) {
      // Case 4: thumbnail or its placeholder must stay — remove only the text wrapper
      previewEl?.closest('.card-text-preview-wrapper')?.remove();
    } else if (hasStackedThumbnail(previewsEl)) {
      // Case 5, stacked: the thumbnail sits beside the box, and the card size
      // observer moves it back into this box when it unstacks — removing it
      // would detach the box the observer holds. Kept empty, which the
      // stylesheet hides (card/_previews.scss)
      previewEl?.closest('.card-text-preview-wrapper')?.remove();
    } else {
      // Case 5: nothing else in the wrapper — remove it entirely
      previewsEl.remove();
    }
  }
  // Implicit case 6: empty text + no previewsEl → nothing to do

  const boxEl = cardEl.querySelector<HTMLElement>('.card-previews');
  if (boxEl) syncPreviewsBoxClasses(boxEl);
}

// ---------------------------------------------------------------------------
// Per-paragraph visual line clamp
//
// On a preview split into paragraphs, CSS -webkit-line-clamp is disabled (the
// container uses `display: block`). This JS walks <p> children, counts
// visual lines (text lines + 1lh margin gaps), clamps the overflowing <p>,
// and hides the rest.
// ---------------------------------------------------------------------------

const TEXT_PREVIEW_LINES_VAR = '--dynamic-views-text-preview-lines';
const DEFAULT_LINE_BUDGET = 5;

// Per-paragraph clamp uses CSS classes for static properties (display, box-orient,
// overflow) and setProperty for dynamic -webkit-line-clamp values per <p>.

// Counterparts defined in styles/card/_previews.scss
const PARA_CLAMPED_CLASS = 'dynamic-views-para-clamped';
const PARA_HIDDEN_CLASS = 'dynamic-views-para-hidden';
const TRUNCATION_INDICATOR_CLASS = 'dynamic-views-truncation-indicator';

/** Each card's `offsetWidth` when its paragraphs were last measured, by any clamp pass, the poster clip's included: a card whose width has not moved since keeps line breaks its clamp already counted. Weak, so a culled card leaves nothing behind. */
const clampedCardWidths = new WeakMap<HTMLElement, number>();

/** The width `card`'s paragraphs were last measured at, undefined when no pass has measured them — a preview not split into paragraphs clamps through CSS alone and is never measured. */
export function getTextPreviewClampWidth(
  card: HTMLElement
): number | undefined {
  return clampedCardWidths.get(card);
}

/** Clear clamp classes, inline clamp value, and truncation indicator from a paragraph. */
function clearParagraphStyles(p: HTMLElement): void {
  p.classList.remove(PARA_CLAMPED_CLASS, PARA_HIDDEN_CLASS);
  p.style.removeProperty('-webkit-line-clamp');
  p.querySelector(`.${TRUNCATION_INDICATOR_CLASS}`)?.remove();
}

/**
 * Force ellipsis on a paragraph that fits within its line budget but has
 * hidden siblings after it. Appends a <span> overflow trigger so
 * -webkit-line-clamp produces `…` even though the text itself fits.
 */
function forceEllipsisOnLastVisible(p: HTMLElement, textLines: number): void {
  p.classList.add(PARA_CLAMPED_CLASS);
  p.style.setProperty('-webkit-line-clamp', String(textLines));
  p.createSpan({ cls: TRUNCATION_INDICATOR_CLASS, text: '\u2026' });
}

/**
 * Apply clamp from pre-measured heights (write-only — no layout reads).
 * Shared by both single-card and batched variants.
 */
function applyClampFromMeasurements(
  paragraphs: HTMLElement[],
  lineHeight: number,
  budget: number,
  heights: number[]
): void {
  let usedLines = 0;
  let lastVisibleIdx = -1;

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];

    // Margin between paragraphs = 1 visual line
    if (i > 0) usedLines++;

    const textLines = Math.max(1, Math.round(heights[i] / lineHeight));
    const remaining = budget - usedLines;

    if (remaining <= 0) {
      // Margin consumed the budget — hide this paragraph rather than
      // showing it margin-less (which creates inconsistent inter-paragraph
      // spacing that shifts as line count changes).
      hideFrom(paragraphs, i);
      break;
    }

    if (textLines > remaining) {
      // This paragraph overflows — clamp it, hide the rest
      clampParagraph(p, remaining);
      lastVisibleIdx = i;
      hideFrom(paragraphs, i + 1);
      break;
    }

    usedLines += textLines;
    lastVisibleIdx = i;
  }

  // Post-step: if the last visible paragraph has hidden siblings and its text
  // fits within the clamp (so native … won't appear), force-ellipsis on it.
  if (lastVisibleIdx >= 0 && lastVisibleIdx < paragraphs.length - 1) {
    const lastP = paragraphs[lastVisibleIdx];
    const textLines = Math.max(
      1,
      Math.round(heights[lastVisibleIdx] / lineHeight)
    );
    const clampVal =
      parseInt(lastP.style.getPropertyValue('-webkit-line-clamp')) || 0;

    if (clampVal === 0 || clampVal >= textLines) {
      forceEllipsisOnLastVisible(lastP, clampVal || textLines);
    }
  }
}

/** Apply -webkit-line-clamp to a paragraph. */
function clampParagraph(p: HTMLElement, lines: number): void {
  p.classList.add(PARA_CLAMPED_CLASS);
  p.style.setProperty('-webkit-line-clamp', String(lines));
}

/** Hide all paragraphs from index `start` onward. */
function hideFrom(paragraphs: HTMLElement[], start: number): void {
  for (let j = start; j < paragraphs.length; j++) {
    paragraphs[j].classList.add(PARA_HIDDEN_CLASS);
  }
}

/** Pre-measured clamp inputs for one text preview. Heights are unclamped — reusable at any budget. */
export interface ParagraphClampMeasurement {
  paragraphs: HTMLElement[];
  lineHeight: number;
  budget: number;
  heights: number[];
}

/**
 * Write phase — clears clamp state and returns the paragraphs to measure.
 * Clearing must precede the height read, otherwise a stale clamp or truncation
 * indicator distorts the measured paragraph height.
 */
export function clearParagraphClampState(
  previewEl: HTMLElement
): HTMLElement[] {
  const paragraphs = Array.from(
    previewEl.querySelectorAll<HTMLElement>(':scope > p')
  );
  for (const p of paragraphs) {
    clearParagraphStyles(p);
  }
  return paragraphs;
}

/** Read phase — line height, inherited budget, and unclamped paragraph heights. Records the card's width for `getTextPreviewClampWidth`. */
export function measureParagraphClamp(
  previewEl: HTMLElement,
  paragraphs: HTMLElement[]
): ParagraphClampMeasurement | null {
  if (paragraphs.length === 0) return null;

  const style = getOwnerWindow(previewEl).getComputedStyle(previewEl);
  const lineHeight = parseFloat(style.lineHeight);
  if (!lineHeight || lineHeight <= 0) return null;

  const budget =
    parseInt(style.getPropertyValue(TEXT_PREVIEW_LINES_VAR)) ||
    DEFAULT_LINE_BUDGET;

  const heights = paragraphs.map((p) => p.offsetHeight);
  // After the height reads, which already laid the card out, so the width read forces nothing more
  const cardEl = previewEl.closest<HTMLElement>('.card');
  if (cardEl) clampedCardWidths.set(cardEl, cardEl.offsetWidth);

  return { paragraphs, lineHeight, budget, heights };
}

/**
 * Write phase — clamps from pre-measured heights. `budget` overrides the measured
 * one so poster can re-clamp to a reduced line count without re-measuring.
 * Re-clears first: the poster fitted-count pass runs over already-clamped paragraphs.
 */
export function applyParagraphClamp(
  measurement: ParagraphClampMeasurement,
  budget: number = measurement.budget
): void {
  for (const p of measurement.paragraphs) {
    clearParagraphStyles(p);
  }
  applyClampFromMeasurements(
    measurement.paragraphs,
    measurement.lineHeight,
    budget,
    measurement.heights
  );
}

/**
 * Per-paragraph line clamp for a single text preview element.
 * Idempotent: clears previous state before re-measuring.
 */
export function applyPerParagraphClamp(previewEl: HTMLElement): void {
  const paragraphs = clearParagraphClampState(previewEl);
  const measurement = measureParagraphClamp(previewEl, paragraphs);
  if (!measurement) return;
  applyParagraphClamp(measurement);
}

// ---------------------------------------------------------------------------
// Batched variants for Bases post-render pipeline
//
// 3-phase read/write separation to avoid layout thrashing when processing
// many cards at once (unlike applyPerParagraphClamp which is acceptable
// for 1–3 cards).
// ---------------------------------------------------------------------------

/** Collect preview elements and their <p> children, filtering content-hidden cards, which it records for their reveal to clamp. */
function collectPreviews(
  previews: Iterable<HTMLElement>
): Array<{ el: HTMLElement; paragraphs: HTMLElement[] }> {
  const collected: Array<{ el: HTMLElement; paragraphs: HTMLElement[] }> = [];
  for (const el of previews) {
    // Ahead of the hidden test: a query reads no layout, and only a preview with paragraphs has a clamp to redo
    const paragraphs = Array.from(
      el.querySelectorAll<HTMLElement>(':scope > p')
    );
    // Skip cards hidden by content-visibility (no layout data), recorded so the reveal clamps them
    const hiddenCard = el.closest<HTMLElement>(`.${CONTENT_HIDDEN_CLASS}`);
    if (hiddenCard) {
      if (paragraphs.length > 0) markStaleTextPreviewClamp(hiddenCard);
      continue;
    }
    // Visited visible, paragraphs or not: whatever a hidden pass skipped is caught up or gone
    const cardEl = el.closest<HTMLElement>('.card');
    if (cardEl) unmarkStaleTextPreviewClamp(cardEl);
    if (paragraphs.length > 0) {
      collected.push({ el, paragraphs });
    }
  }
  return collected;
}

/**
 * Shared batched clamp core for Bases post-render pipeline.
 * 3-phase read/write separation avoids layout thrashing across many cards.
 */
function batchApplyClamp(previews: Iterable<HTMLElement>): void {
  const collected = collectPreviews(previews);
  if (collected.length === 0) return;

  // Phase 0: Clear stale inline styles
  for (const { paragraphs } of collected) {
    for (const p of paragraphs) clearParagraphStyles(p);
  }

  // Phase 1: Read measurements (1 reflow for entire batch)
  const measurements: ParagraphClampMeasurement[] = [];
  for (const { el, paragraphs } of collected) {
    const measurement = measureParagraphClamp(el, paragraphs);
    if (measurement) measurements.push(measurement);
  }

  // Phase 2: Apply clamps (writes only — no layout reads)
  for (const measurement of measurements) {
    applyParagraphClamp(measurement);
  }
}

/** Container-scoped — scans all text previews in container. */
export function initializeTextPreviewClamp(container: HTMLElement): void {
  const previews =
    container.querySelectorAll<HTMLElement>('.card-text-preview');
  if (previews.length === 0) return;
  batchApplyClamp(previews);
}

/** Card-scoped variant — for appendBatch (avoids re-scanning old content-hidden cards). */
export function initializeTextPreviewClampForCards(cards: HTMLElement[]): void {
  if (cards.length === 0) return;

  const previews: HTMLElement[] = [];
  for (const card of cards) {
    const preview = card.querySelector<HTMLElement>('.card-text-preview');
    if (preview) previews.push(preview);
  }
  batchApplyClamp(previews);
}
