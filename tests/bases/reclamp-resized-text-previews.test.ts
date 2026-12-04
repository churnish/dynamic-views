import { afterEach, describe, expect, it, vi } from 'vitest';

import { SharedCardRenderer } from '../../src/bases/shared-renderer';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleTextPreviewClamp,
} from '../../src/core/content-visibility';
import {
  getTextPreviewClampWidth,
  initializeTextPreviewClampForCards,
  setTextPreviewContent,
} from '../../src/core/text-preview-dom';

const HIDDEN_PARAGRAPH_CLASS = 'dynamic-views-para-hidden';

/** jsdom lays nothing out: the card's width and its paragraphs' heights are what the test sets, read live so a test can resize the card between passes. */
interface ProbeCard {
  card: HTMLElement;
  paragraphs: HTMLElement[];
  layout: { width: number; heights: number[] };
  widthReads: () => number;
}

/** A connected card whose text preview holds four paragraphs, with a 20px line height and the default 5-line budget. */
function mountCard(width: number, heights: number[]): ProbeCard {
  const layout = { width, heights };
  let widthReads = 0;
  const card = document.body.createDiv('card');
  Object.defineProperty(card, 'offsetWidth', {
    configurable: true,
    get: () => {
      widthReads++;
      return layout.width;
    },
  });
  const previewEl = card
    .createDiv('card-body')
    .createDiv('card-previews')
    .createDiv('card-text-preview-wrapper')
    .createDiv('card-text-preview');
  setTextPreviewContent(previewEl, 'One\n\nTwo\n\nThree\n\nFour');
  const paragraphs = Array.from(previewEl.querySelectorAll('p'));
  paragraphs.forEach((p, i) => {
    Object.defineProperty(p, 'offsetHeight', {
      configurable: true,
      get: () => layout.heights[i],
    });
  });
  const getComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((target) =>
    target === previewEl
      ? ({
          lineHeight: '20px',
          getPropertyValue: () => '',
        } as unknown as CSSStyleDeclaration)
      : getComputedStyle(target)
  );
  return { card, paragraphs, layout, widthReads: () => widthReads };
}

const isHidden = (p: HTMLElement) =>
  p.classList.contains(HIDDEN_PARAGRAPH_CLASS);

/** Hands the renderer the inline size the card size observer last delivered for `card`, which it compares a content-hidden card by. */
function recordDelivery(
  renderer: SharedCardRenderer,
  card: HTMLElement,
  inlineSize: number
): void {
  (
    renderer as unknown as {
      cardSizeStates: WeakMap<Element, { lastObservedInlineSize: number }>;
    }
  ).cardSizeStates.set(card, { lastObservedInlineSize: inlineSize });
}

const newRenderer = () =>
  new SharedCardRenderer({} as never, {} as never, { current: null });

// The card size observer re-clamps only on a stack change, so each view's resize settle re-clamps the cards whose width moved since their paragraphs were measured
describe('reclampResizedTextPreviews', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('records the card width the clamp measured its paragraphs at', () => {
    const { card } = mountCard(200, [20, 20, 20, 20]);

    initializeTextPreviewClampForCards([card]);

    expect(getTextPreviewClampWidth(card)).toBe(200);
  });

  it('re-clamps a card whose width moved since its clamp', () => {
    // One line each: the third paragraph fits the fifth line, the fourth is hidden
    const { card, paragraphs, layout } = mountCard(200, [20, 20, 20, 20]);
    initializeTextPreviewClampForCards([card]);
    expect(paragraphs.map(isHidden)).toEqual([false, false, false, true]);

    // Narrower, the first two wrap to two lines each and fill the budget
    layout.width = 150;
    layout.heights = [40, 40, 20, 20];
    const reclamped = newRenderer().reclampResizedTextPreviews([card]);

    expect(reclamped).toEqual([card]);
    expect(paragraphs.map(isHidden)).toEqual([false, false, true, true]);
    expect(getTextPreviewClampWidth(card)).toBe(150);
  });

  it('skips a card whose width has not moved', () => {
    const { card, paragraphs, layout } = mountCard(200, [20, 20, 20, 20]);
    initializeTextPreviewClampForCards([card]);

    // Heights that would clamp differently, so a re-clamp would show
    layout.heights = [40, 40, 20, 20];
    const reclamped = newRenderer().reclampResizedTextPreviews([card]);

    expect(reclamped).toEqual([]);
    expect(paragraphs.map(isHidden)).toEqual([false, false, false, true]);
  });

  // A preview not split into paragraphs clamps through CSS alone
  it('skips a card no clamp pass has measured', () => {
    const card = document.body.createDiv('card');
    setTextPreviewContent(
      card.createDiv('card-text-preview'),
      'A single line of text'
    );

    expect(newRenderer().reclampResizedTextPreviews([card])).toEqual([]);
  });

  // The poster clip re-measures a clippable poster's paragraphs on every clip, and a clamp after it would undo its reduced budget
  it('leaves a clippable poster card to the poster clip', () => {
    const { card, layout } = mountCard(200, [20, 20, 20, 20]);
    initializeTextPreviewClampForCards([card]);
    document.body.createDiv('poster-static').appendChild(card);
    card.classList.add('image-format-poster', 'has-poster');

    layout.width = 150;

    expect(newRenderer().reclampResizedTextPreviews([card])).toEqual([]);
  });

  describe('content-hidden cards', () => {
    it('compares a hidden card by its last delivery, unread, and records it for its reveal', () => {
      const { card, layout, widthReads } = mountCard(200, [20, 20, 20, 20]);
      initializeTextPreviewClampForCards([card]);
      card.classList.add(CONTENT_HIDDEN_CLASS);
      layout.width = 150;
      const renderer = newRenderer();
      recordDelivery(renderer, card, 150.4);
      const readsBefore = widthReads();

      const reclamped = renderer.reclampResizedTextPreviews([card]);

      expect(reclamped).toEqual([card]);
      expect(widthReads()).toBe(readsBefore);
      expect(hasStaleTextPreviewClamp(card)).toBe(true);
    });

    it('skips a hidden card whose last delivery rounds to its clamped width', () => {
      const { card } = mountCard(200, [20, 20, 20, 20]);
      initializeTextPreviewClampForCards([card]);
      card.classList.add(CONTENT_HIDDEN_CLASS);
      const renderer = newRenderer();
      recordDelivery(renderer, card, 200.3);

      expect(renderer.reclampResizedTextPreviews([card])).toEqual([]);
      expect(hasStaleTextPreviewClamp(card)).toBe(false);
    });

    it('skips a hidden card the observer has not delivered for', () => {
      const { card } = mountCard(200, [20, 20, 20, 20]);
      initializeTextPreviewClampForCards([card]);
      card.classList.add(CONTENT_HIDDEN_CLASS);

      expect(newRenderer().reclampResizedTextPreviews([card])).toEqual([]);
    });
  });
});
