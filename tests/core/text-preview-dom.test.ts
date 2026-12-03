import {
  updateTextPreviewDOM,
  setTextPreviewContent,
  applyPerParagraphClamp,
  initializeTextPreviewClamp,
  initializeTextPreviewClampForCards,
} from '../../src/core/text-preview-dom';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleTextPreviewClamp,
  markStaleTextPreviewClamp,
} from '../../src/core/content-visibility';

// ---------------------------------------------------------------------------
// Helpers — build minimal card DOM fixtures
// ---------------------------------------------------------------------------

/** Minimal card element with a .card-body but no previews wrapper. */
function makeEmptyCard(): HTMLElement {
  const card = document.createElement('div');
  const body = document.createElement('div');
  body.className = 'card-body';
  const bottomProps = document.createElement('div');
  bottomProps.className = 'card-properties-bottom';
  body.appendChild(bottomProps);
  card.appendChild(body);
  return card;
}

/**
 * Card with an existing text preview already rendered.
 * Optionally also includes a thumbnail so we can test the thumbnail-sibling
 * branches.
 */
function makeCardWithText(text: string, withThumbnail = false): HTMLElement {
  const card = makeEmptyCard();
  const body = card.querySelector('.card-body') as HTMLElement;

  const previewsWrapper = document.createElement('div');
  previewsWrapper.className = 'card-previews';

  const textWrapper = document.createElement('div');
  textWrapper.className = 'card-text-preview-wrapper';
  const textEl = document.createElement('div');
  textEl.className = 'card-text-preview';
  setTextPreviewContent(textEl, text);
  textWrapper.appendChild(textEl);
  previewsWrapper.appendChild(textWrapper);

  if (withThumbnail) {
    const thumb = document.createElement('div');
    thumb.className = 'card-thumbnail';
    previewsWrapper.appendChild(thumb);
  }

  const bottomProps = body.querySelector('.card-properties-bottom');
  body.insertBefore(previewsWrapper, bottomProps);

  return card;
}

/** Card whose .card-previews wrapper contains only a thumbnail (no text yet). */
function makeCardWithThumbnailOnly(): HTMLElement {
  const card = makeEmptyCard();
  const body = card.querySelector('.card-body') as HTMLElement;

  const previewsWrapper = document.createElement('div');
  previewsWrapper.className = 'card-previews';
  const thumb = document.createElement('div');
  thumb.className = 'card-thumbnail';
  previewsWrapper.appendChild(thumb);

  const bottomProps = body.querySelector('.card-properties-bottom');
  body.insertBefore(previewsWrapper, bottomProps);

  return card;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('updateTextPreviewDOM', () => {
  // Case 1 ----------------------------------------------------------------
  it('updates textContent of existing .card-text-preview in place', () => {
    const card = makeCardWithText('old text');

    updateTextPreviewDOM(card, 'new text');

    const textEl = card.querySelector('.card-text-preview');
    expect(textEl).not.toBeNull();
    expect(textEl!.textContent).toBe('new text');
    // Wrapper structure should be unchanged — no duplicate elements
    expect(card.querySelectorAll('.card-text-preview').length).toBe(1);
    expect(card.querySelectorAll('.card-previews').length).toBe(1);
  });

  // Case 2 ----------------------------------------------------------------
  it('prepends text wrapper before thumbnail when previews wrapper exists but has no text', () => {
    const card = makeCardWithThumbnailOnly();

    updateTextPreviewDOM(card, 'hello');

    const previewsEl = card.querySelector('.card-previews')!;
    const textEl = card.querySelector('.card-text-preview');
    const thumb = card.querySelector('.card-thumbnail');

    expect(textEl).not.toBeNull();
    expect(textEl!.textContent).toBe('hello');
    // Text wrapper must come before the thumbnail inside .card-previews
    expect(
      previewsEl.firstElementChild!.classList.contains(
        'card-text-preview-wrapper'
      )
    ).toBe(true);
    expect(
      previewsEl.lastElementChild!.classList.contains('card-thumbnail')
    ).toBe(true);
    // Thumbnail must still be present
    expect(thumb).not.toBeNull();
  });

  // Case 3 ----------------------------------------------------------------
  it('creates full previews wrapper and inserts it before .card-properties-bottom', () => {
    const card = makeEmptyCard();

    updateTextPreviewDOM(card, 'brand new');

    const previewsEl = card.querySelector('.card-previews');
    const textWrapper = card.querySelector('.card-text-preview-wrapper');
    const textEl = card.querySelector('.card-text-preview');
    const body = card.querySelector('.card-body')!;
    const bottomProps = card.querySelector('.card-properties-bottom')!;

    expect(previewsEl).not.toBeNull();
    expect(textWrapper).not.toBeNull();
    expect(textEl).not.toBeNull();
    expect(textEl!.textContent).toBe('brand new');
    // Previews wrapper must appear before .card-properties-bottom in the DOM
    const children = Array.from(body.children);
    expect(children.indexOf(previewsEl as Element)).toBeLessThan(
      children.indexOf(bottomProps)
    );
  });

  it('appends previews wrapper to .card-body when no .card-properties-bottom exists', () => {
    // Card without a .card-properties-bottom
    const card = document.createElement('div');
    const body = document.createElement('div');
    body.className = 'card-body';
    card.appendChild(body);

    updateTextPreviewDOM(card, 'appended');

    const previewsEl = card.querySelector('.card-previews');
    expect(previewsEl).not.toBeNull();
    expect(card.querySelector('.card-text-preview')!.textContent).toBe(
      'appended'
    );
    // Wrapper should be the last child of body
    expect(body.lastElementChild).toBe(previewsEl);
  });

  // Case 4 ----------------------------------------------------------------
  it('removes only the text wrapper when thumbnail is still present (text → empty)', () => {
    const card = makeCardWithText('some text', /* withThumbnail */ true);

    updateTextPreviewDOM(card, '');

    // Text elements must be gone
    expect(card.querySelector('.card-text-preview')).toBeNull();
    expect(card.querySelector('.card-text-preview-wrapper')).toBeNull();
    // Previews wrapper and thumbnail must survive
    expect(card.querySelector('.card-previews')).not.toBeNull();
    expect(card.querySelector('.card-thumbnail')).not.toBeNull();
  });

  it('keeps a thumbnail placeholder when the text goes (text → empty)', () => {
    const card = makeCardWithText('some text');
    const previewsEl = card.querySelector('.card-previews')!;
    const placeholder = document.createElement('div');
    placeholder.className = 'card-thumbnail-placeholder';
    previewsEl.appendChild(placeholder);

    updateTextPreviewDOM(card, '');

    expect(card.querySelector('.card-text-preview-wrapper')).toBeNull();
    expect(card.querySelector('.card-previews')).toBe(previewsEl);
    expect(previewsEl.contains(placeholder)).toBe(true);
  });

  // Case 5 ----------------------------------------------------------------
  it('removes entire previews wrapper when no thumbnail is present (text → empty)', () => {
    const card = makeCardWithText('going away');

    updateTextPreviewDOM(card, '');

    expect(card.querySelector('.card-previews')).toBeNull();
    expect(card.querySelector('.card-text-preview-wrapper')).toBeNull();
    expect(card.querySelector('.card-text-preview')).toBeNull();
  });

  // The previews' host when the text preview property sits above the title
  it('builds a new box into the lead host, before its own bottom rows', () => {
    const card = makeEmptyCard();
    const lead = document.createElement('div');
    lead.className = 'card-lead';
    const leadTop = document.createElement('div');
    leadTop.className = 'card-properties-top';
    const leadBottom = document.createElement('div');
    leadBottom.className = 'card-properties-bottom';
    lead.append(leadTop, leadBottom);
    card.prepend(lead);

    updateTextPreviewDOM(card, 'above the title', lead);

    const previewsEl = card.querySelector('.card-previews');
    expect(previewsEl?.parentElement).toBe(lead);
    expect(Array.from(lead.children)).toEqual([
      leadTop,
      previewsEl,
      leadBottom,
    ]);
    expect(card.querySelector('.card-body .card-previews')).toBeNull();
  });

  // Box classes are derived from what the box holds after every case
  it('takes a placeholder-only box out of hiding when text arrives', () => {
    const card = makeEmptyCard();
    const body = card.querySelector('.card-body') as HTMLElement;
    const previewsEl = document.createElement('div');
    previewsEl.className = 'card-previews thumbnail-placeholder-only';
    const placeholder = document.createElement('div');
    placeholder.className = 'card-thumbnail-placeholder';
    previewsEl.appendChild(placeholder);
    body.prepend(previewsEl);

    updateTextPreviewDOM(card, 'now with text');

    expect(previewsEl.classList.contains('thumbnail-placeholder-only')).toBe(
      false
    );
    expect(previewsEl.classList.contains('has-text-preview')).toBe(true);
    expect(previewsEl.classList.contains('text-only')).toBe(false);
  });

  it('drops has-text-preview when the text leaves a thumbnail box', () => {
    const card = makeCardWithText('some text', /* withThumbnail */ true);
    const previewsEl = card.querySelector('.card-previews') as HTMLElement;
    previewsEl.classList.add('has-text-preview');

    updateTextPreviewDOM(card, '');

    expect(previewsEl.classList.contains('has-text-preview')).toBe(false);
  });

  // The card size observer moves a stacked thumbnail back into this same box when it unstacks
  it('keeps the box, emptied, when the thumbnail is stacked beside it', () => {
    const card = makeCardWithText('some text');
    const previewsEl = card.querySelector('.card-previews') as HTMLElement;
    const thumb = document.createElement('div');
    thumb.className = 'card-thumbnail';
    previewsEl.before(thumb);

    updateTextPreviewDOM(card, '');

    expect(previewsEl.parentElement).toBe(card.querySelector('.card-body'));
    expect(previewsEl.children.length).toBe(0);
    expect(thumb.parentElement).toBe(previewsEl.parentElement);
  });

  // Case 6 ----------------------------------------------------------------
  it('is a no-op when text is empty and no previews wrapper exists', () => {
    const card = makeEmptyCard();
    const bodyBefore = card.innerHTML;

    updateTextPreviewDOM(card, '');

    // DOM should be completely unchanged
    expect(card.innerHTML).toBe(bodyBefore);
    expect(card.querySelector('.card-previews')).toBeNull();
  });

  // newline handling ---------------------------------------------------------
  describe('newline handling', () => {
    it('creates <p> elements when text has paragraph breaks', () => {
      const card = makeEmptyCard();

      updateTextPreviewDOM(card, 'Para one\n\nPara two\n\nPara three');

      const textEl = card.querySelector('.card-text-preview')!;
      const paragraphs = textEl.querySelectorAll('p');
      expect(paragraphs.length).toBe(3);
      expect(paragraphs[0].textContent).toBe('Para one');
      expect(paragraphs[1].textContent).toBe('Para two');
      expect(paragraphs[2].textContent).toBe('Para three');
      expect(textEl.classList.contains('has-paragraphs')).toBe(true);
    });

    it('creates <p> elements when text has only single newlines', () => {
      const card = makeEmptyCard();

      updateTextPreviewDOM(card, 'Line one\nLine two');

      const textEl = card.querySelector('.card-text-preview')!;
      const paragraphs = textEl.querySelectorAll('p');
      // Single newlines — no split on \n\n, so one <p> with full text
      expect(paragraphs.length).toBe(1);
      expect(paragraphs[0].textContent).toBe('Line one\nLine two');
      expect(textEl.classList.contains('has-paragraphs')).toBe(true);
    });

    it('wraps text in span when text has no newlines', () => {
      const card = makeEmptyCard();

      updateTextPreviewDOM(card, 'No newlines here');

      const textEl = card.querySelector('.card-text-preview')!;
      expect(textEl.querySelectorAll('p').length).toBe(0);
      expect(textEl.querySelector('.card-text-preview-text')).not.toBeNull();
      expect(textEl.textContent).toBe('No newlines here');
      expect(textEl.classList.contains('has-paragraphs')).toBe(false);
    });

    it('replaces <p> elements with span when updating without newlines', () => {
      const card = makeEmptyCard();

      // First call — creates <p> elements
      updateTextPreviewDOM(card, 'Para one\n\nPara two');
      expect(
        card.querySelector('.card-text-preview')!.querySelectorAll('p').length
      ).toBe(2);

      // Update with plain text
      updateTextPreviewDOM(card, 'Plain text now');

      const textEl = card.querySelector('.card-text-preview')!;
      expect(textEl.querySelectorAll('p').length).toBe(0);
      expect(textEl.querySelector('.card-text-preview-text')).not.toBeNull();
      expect(textEl.textContent).toBe('Plain text now');
      expect(textEl.classList.contains('has-paragraphs')).toBe(false);
    });

    it('replaces plain textContent with <p> elements when updating with newlines', () => {
      const card = makeCardWithText('Plain text first');

      updateTextPreviewDOM(card, 'Para one\n\nPara two');

      const textEl = card.querySelector('.card-text-preview')!;
      expect(textEl.querySelectorAll('p').length).toBe(2);
      expect(textEl.querySelectorAll('p')[0].textContent).toBe('Para one');
      expect(textEl.querySelectorAll('p')[1].textContent).toBe('Para two');
      expect(textEl.classList.contains('has-paragraphs')).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// applyPerParagraphClamp
// ---------------------------------------------------------------------------

/**
 * Build a .card-text-preview element with <p> children.
 * Uses mock offsetHeight and getComputedStyle since jsdom has no layout engine.
 */
function makePreviewWithParagraphs(
  paragraphHeights: number[],
  lineHeight: number,
  budget: number
): HTMLElement {
  const el = document.createElement('div');
  el.className = 'card-text-preview';

  for (const h of paragraphHeights) {
    const p = document.createElement('p');
    p.textContent = 'x'.repeat(10);
    // jsdom has no layout — mock offsetHeight via defineProperty
    Object.defineProperty(p, 'offsetHeight', { value: h, configurable: true });
    el.appendChild(p);
  }

  // Mock getComputedStyle for the preview element
  const originalGetComputedStyle = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((target) => {
    if (target === el) {
      return {
        lineHeight: `${lineHeight}px`,
        getPropertyValue: (prop: string) => {
          if (prop === '--dynamic-views-text-preview-lines')
            return String(budget);
          return '';
        },
      } as unknown as CSSStyleDeclaration;
    }
    return originalGetComputedStyle(target);
  });

  return el;
}

describe('applyPerParagraphClamp', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing when there are no <p> children', () => {
    const el = document.createElement('div');
    el.className = 'card-text-preview';
    el.textContent = 'plain text';

    applyPerParagraphClamp(el);

    // No changes — textContent intact, no style mutations
    expect(el.textContent).toBe('plain text');
  });

  it('does not clamp when all paragraphs fit within budget', () => {
    // 3 paragraphs, each 1 line (20px / 20px = 1 line)
    // Budget: 5 lines → used: 1 + 1(margin) + 1 + 1(margin) + 1 = 5 → fits exactly
    const el = makePreviewWithParagraphs([20, 20, 20], 20, 5);
    const paragraphs = el.querySelectorAll('p');

    applyPerParagraphClamp(el);

    // No paragraph should be hidden or clamped
    for (const p of paragraphs) {
      expect(p.classList.contains('dynamic-views-para-clamped')).toBe(false);
      expect(p.classList.contains('dynamic-views-para-hidden')).toBe(false);
    }
  });

  it('clamps a single long paragraph that exceeds budget', () => {
    // 1 paragraph, 8 lines (160px / 20px), budget: 3
    const el = makePreviewWithParagraphs([160], 20, 3);
    const p = el.querySelector('p')!;

    applyPerParagraphClamp(el);

    expect(p.classList.contains('dynamic-views-para-clamped')).toBe(true);
    expect(p.style.getPropertyValue('-webkit-line-clamp')).toBe('3');
  });

  it('clamps the overflowing paragraph and hides subsequent ones', () => {
    // 3 paragraphs: 2 lines, 4 lines, 2 lines (at 20px line height)
    // Budget: 5
    // p0: 2 lines → used: 2
    // margin: +1 → used: 3
    // p1: 4 lines, remaining: 2 → overflow → clamp to 2, hide p2
    const el = makePreviewWithParagraphs([40, 80, 40], 20, 5);
    const paragraphs = el.querySelectorAll('p');

    applyPerParagraphClamp(el);

    // p0: no clamping
    expect(paragraphs[0].classList.contains('dynamic-views-para-clamped')).toBe(
      false
    );
    // p1: clamped to 2 lines
    expect(paragraphs[1].classList.contains('dynamic-views-para-clamped')).toBe(
      true
    );
    expect(paragraphs[1].style.getPropertyValue('-webkit-line-clamp')).toBe(
      '2'
    );
    // p2: hidden
    expect(paragraphs[2].classList.contains('dynamic-views-para-hidden')).toBe(
      true
    );
  });

  it('force-ellipsis when margin consumes budget with no remaining lines', () => {
    // 4 single-line paragraphs, budget: 3
    // p0: 1 line → used: 1
    // margin: +1 → used: 2
    // p1: 1 line → used: 3
    // p2: margin → used: 4, remaining: -1 → hide p2, p3
    // Post-step: p1 is last visible with hidden siblings → force-ellipsis
    const el = makePreviewWithParagraphs([20, 20, 20, 20], 20, 3);
    const paragraphs = el.querySelectorAll('p');

    applyPerParagraphClamp(el);

    expect(paragraphs[0].classList.contains('dynamic-views-para-clamped')).toBe(
      false
    );
    // p1: force-ellipsis (fits but has hidden siblings)
    expect(paragraphs[1].classList.contains('dynamic-views-para-clamped')).toBe(
      true
    );
    expect(paragraphs[1].style.getPropertyValue('-webkit-line-clamp')).toBe(
      '1'
    );
    expect(
      paragraphs[1].querySelector('.dynamic-views-truncation-indicator')
    ).not.toBeNull();
    expect(paragraphs[2].classList.contains('dynamic-views-para-hidden')).toBe(
      true
    );
    expect(paragraphs[3].classList.contains('dynamic-views-para-hidden')).toBe(
      true
    );
  });

  it('hides paragraph when margin consumes budget instead of removing margin', () => {
    // 4 single-line paragraphs, budget: 4
    // p0: 1 line → used: 1
    // margin: +1 → used: 2
    // p1: 1 line → used: 3
    // p2: margin → used: 4, remaining: 0 → hide p2, p3
    // Post-step: p1 is last visible with hidden siblings → force-ellipsis
    const el = makePreviewWithParagraphs([20, 20, 20, 20], 20, 4);
    const paragraphs = el.querySelectorAll('p');

    applyPerParagraphClamp(el);

    expect(paragraphs[0].classList.contains('dynamic-views-para-clamped')).toBe(
      false
    );
    // p1: force-ellipsis (fits but has hidden siblings)
    expect(paragraphs[1].classList.contains('dynamic-views-para-clamped')).toBe(
      true
    );
    expect(paragraphs[1].style.getPropertyValue('-webkit-line-clamp')).toBe(
      '1'
    );
    expect(
      paragraphs[1].querySelector('.dynamic-views-truncation-indicator')
    ).not.toBeNull();
    // p2, p3: hidden (margin would have collapsed spacing)
    expect(paragraphs[2].classList.contains('dynamic-views-para-hidden')).toBe(
      true
    );
    expect(paragraphs[3].classList.contains('dynamic-views-para-hidden')).toBe(
      true
    );
  });

  it('is idempotent — running twice produces same result', () => {
    const el = makePreviewWithParagraphs([40, 80, 40], 20, 5);

    applyPerParagraphClamp(el);

    // Capture state after first run
    const paragraphs = el.querySelectorAll('p');
    const firstRunStyles = Array.from(paragraphs).map((p) => ({
      clamped: p.classList.contains('dynamic-views-para-clamped'),
      hidden: p.classList.contains('dynamic-views-para-hidden'),
      clamp: p.style.getPropertyValue('-webkit-line-clamp'),
    }));

    // Second run with same fixed mocks — proves clearParagraphStyles + re-apply is stable
    applyPerParagraphClamp(el);

    const secondRunStyles = Array.from(paragraphs).map((p) => ({
      clamped: p.classList.contains('dynamic-views-para-clamped'),
      hidden: p.classList.contains('dynamic-views-para-hidden'),
      clamp: p.style.getPropertyValue('-webkit-line-clamp'),
    }));

    expect(secondRunStyles).toEqual(firstRunStyles);
  });

  it('clears stale state from a previous run', () => {
    // First run: budget 2 → clamp p0 to 2
    const el = makePreviewWithParagraphs([60, 40], 20, 2);
    const paragraphs = el.querySelectorAll('p');

    applyPerParagraphClamp(el);

    expect(paragraphs[0].classList.contains('dynamic-views-para-clamped')).toBe(
      true
    );
    expect(paragraphs[0].style.getPropertyValue('-webkit-line-clamp')).toBe(
      '2'
    );
    expect(paragraphs[1].classList.contains('dynamic-views-para-hidden')).toBe(
      true
    );

    // Simulate budget change: re-mock with budget 10
    vi.restoreAllMocks();
    const originalGetComputedStyle = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((target) => {
      if (target === el) {
        return {
          lineHeight: '20px',
          getPropertyValue: (prop: string) => {
            if (prop === '--dynamic-views-text-preview-lines') return '10';
            return '';
          },
        } as unknown as CSSStyleDeclaration;
      }
      return originalGetComputedStyle(target);
    });

    applyPerParagraphClamp(el);

    // Stale styles should be cleared — all paragraphs fit now
    expect(paragraphs[0].classList.contains('dynamic-views-para-clamped')).toBe(
      false
    );
    expect(paragraphs[0].style.getPropertyValue('-webkit-line-clamp')).toBe('');
    expect(paragraphs[1].classList.contains('dynamic-views-para-hidden')).toBe(
      false
    );
  });
});

// ---------------------------------------------------------------------------
// setTextPreviewContent
// ---------------------------------------------------------------------------

describe('setTextPreviewContent', () => {
  function makePreviewEl(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'card-text-preview';
    return el;
  }

  it('sets plain text in a span when no newlines', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'Hello world');
    expect(el.textContent).toBe('Hello world');
    expect(el.children.length).toBe(1);
    expect(el.children[0].className).toBe('card-text-preview-text');
    expect(el.classList.contains('has-paragraphs')).toBe(false);
  });

  it('sets plain text and removes has-paragraphs when no newlines', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'No breaks here');
    expect(el.textContent).toBe('No breaks here');
    expect(el.children.length).toBe(1);
    expect(el.children[0].className).toBe('card-text-preview-text');
    expect(el.classList.contains('has-paragraphs')).toBe(false);
  });

  it('splits double newlines into <p> elements and adds has-paragraphs', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'Para one\n\nPara two\n\nPara three');
    expect(el.children.length).toBe(3);
    expect(el.children[0].textContent).toBe('Para one');
    expect(el.children[1].textContent).toBe('Para two');
    expect(el.children[2].textContent).toBe('Para three');
    expect(el.classList.contains('has-paragraphs')).toBe(true);
  });

  it('collapses triple+ newlines into single paragraph break', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'A\n\n\n\nB');
    expect(el.children.length).toBe(2);
    expect(el.classList.contains('has-paragraphs')).toBe(true);
  });

  it('treats single newline as part of same paragraph', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'Line one\nLine two');
    expect(el.children.length).toBe(1);
    expect(el.children[0].textContent).toBe('Line one\nLine two');
    expect(el.classList.contains('has-paragraphs')).toBe(true);
  });

  it('handles empty string', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, '');
    expect(el.textContent).toBe('');
    expect(el.children.length).toBe(0);
  });

  it('clears previous paragraphs before setting new ones', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'First\n\nSecond');
    expect(el.children.length).toBe(2);
    setTextPreviewContent(el, 'A\n\nB\n\nC');
    expect(el.children.length).toBe(3);
    expect(el.children[0].textContent).toBe('A');
  });

  it('removes has-paragraphs when switching from newline to plain text', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'First\n\nSecond');
    expect(el.classList.contains('has-paragraphs')).toBe(true);
    setTextPreviewContent(el, 'plain text');
    expect(el.classList.contains('has-paragraphs')).toBe(false);
    expect(el.textContent).toBe('plain text');
  });

  it('keeps the subtree when the text is unchanged', () => {
    const el = makePreviewEl();
    setTextPreviewContent(el, 'First\n\nSecond');
    const firstParagraph = el.firstElementChild;
    setTextPreviewContent(el, 'First\n\nSecond');
    expect(el.firstElementChild).toBe(firstParagraph);
    setTextPreviewContent(el, 'First\n\nThird');
    expect(el.firstElementChild).not.toBe(firstParagraph);
    expect(el.textContent).toBe('FirstThird');
  });
});

// ---------------------------------------------------------------------------
// Clamp record for content-hidden cards
// ---------------------------------------------------------------------------

// A hidden card has no layout to measure, and its reveal runs no clamp of its own, so a pass that skips its paragraphs records it for the reveal
describe('batched clamp on content-hidden cards', () => {
  /** A connected card holding `text` as its text preview. */
  function mountCard(text: string, hidden: boolean): HTMLElement {
    const card = document.body.createDiv('card');
    if (hidden) card.classList.add(CONTENT_HIDDEN_CLASS);
    const previewEl = card
      .createDiv('card-body')
      .createDiv('card-previews')
      .createDiv('card-text-preview-wrapper')
      .createDiv('card-text-preview');
    setTextPreviewContent(previewEl, text);
    return card;
  }

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('records a skipped hidden card whose preview has paragraphs', () => {
    const card = mountCard('First\n\nSecond', true);

    initializeTextPreviewClampForCards([card]);

    expect(hasStaleTextPreviewClamp(card)).toBe(true);
  });

  // A single-span preview clamps through CSS alone, so it has nothing for the reveal to redo
  it('records no hidden card whose preview is a single span', () => {
    const card = mountCard('Only line', true);

    initializeTextPreviewClampForCards([card]);

    expect(hasStaleTextPreviewClamp(card)).toBe(false);
  });

  it('clears the record when a pass visits the card visible, paragraphs or not', () => {
    const withParagraphs = mountCard('First\n\nSecond', false);
    const singleSpan = mountCard('Only line', false);
    markStaleTextPreviewClamp(withParagraphs);
    markStaleTextPreviewClamp(singleSpan);

    initializeTextPreviewClampForCards([withParagraphs, singleSpan]);

    expect(hasStaleTextPreviewClamp(withParagraphs)).toBe(false);
    expect(hasStaleTextPreviewClamp(singleSpan)).toBe(false);
  });

  // The CSS-only line count change clamps the whole container, which skips hidden cards too
  it('records a skipped hidden card through the container pass as well', () => {
    const container = document.body.createDiv('dynamic-views');
    const card = mountCard('First\n\nSecond', true);
    container.appendChild(card);

    initializeTextPreviewClamp(container);

    expect(hasStaleTextPreviewClamp(card)).toBe(true);
  });
});
