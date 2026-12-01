import { vi } from 'vitest';
import {
  applyParagraphClamp,
  clearParagraphClampState,
  measureParagraphClamp,
} from '../../src/core/text-preview-dom';

vi.mock('../../src/utils/owner-window', () => ({
  getOwnerWindow: () => window,
}));

// Paragraph clamping is stubbed here so poster clip decisions can be asserted in
// isolation. Real-clamp integration lives in poster-paragraph-clamp.test.ts.
vi.mock('../../src/core/text-preview-dom', () => ({
  clearParagraphClampState: vi.fn(() => []),
  measureParagraphClamp: vi.fn(() => null),
  applyParagraphClamp: vi.fn(),
}));

import { setInteractSource } from '../../src/core/hover-and-touch';
import {
  handlePosterTapReveal,
  clipPosterStaticOverflowBatch,
  hasStalePosterClip,
  isRatioSizedPoster,
  resetPosterClipping,
  resetPosterScroll,
} from '../../src/core/poster';

// ---------------------------------------------------------------------------
// Globals — Obsidian API shim
// ---------------------------------------------------------------------------

beforeAll(() => {
  HTMLElement.prototype.setCssProps = function (props: Record<string, string>) {
    for (const [key, value] of Object.entries(props)) {
      this.style.setProperty(key, value);
    }
  };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCardWithPoster(revealed = false): HTMLElement {
  const container = document.createElement('div');
  container.className = 'dynamic-views';
  const card = document.createElement('div');
  card.className = 'card';
  if (revealed) card.classList.add('poster-revealed');
  const poster = document.createElement('div');
  poster.className = 'card-poster';
  card.appendChild(poster);
  container.appendChild(card);
  document.body.appendChild(container);
  return card;
}

function makeCardNoPoster(): HTMLElement {
  const container = document.createElement('div');
  container.className = 'dynamic-views';
  const card = document.createElement('div');
  card.className = 'card';
  container.appendChild(card);
  document.body.appendChild(container);
  return card;
}

/** Stubs the window selection to read back `text` — empty by default, as when nothing is selected. */
function stubSelection(text = ''): void {
  vi.spyOn(window, 'getSelection').mockReturnValue({
    toString: () => text,
  } as Selection);
}

function makeMouseEvent(target: HTMLElement): MouseEvent {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'target', { value: target });
  vi.spyOn(e, 'preventDefault');
  vi.spyOn(e, 'stopPropagation');
  return e;
}

/**
 * Stubs getComputedStyle with plain style props plus a getPropertyValue backed by
 * `cssVars`. jsdom does not inherit custom properties, so container-level line-count
 * caps can only be supplied through this stub.
 */
function mockComputedStyle(
  props: Record<string, string>,
  cssVars: Record<string, string> = {}
): void {
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    ...props,
    getPropertyValue: (name: string) => cssVars[name] ?? '',
  } as unknown as CSSStyleDeclaration);
}

function mockRect(el: HTMLElement, rect: Partial<DOMRect>): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    toJSON: () => {},
    ...rect,
  });
}

/**
 * A `.has-poster` card whose `.card-content` reports the given scroll and client heights — the scaffold every clip test builds on. Children go into the returned `content`.
 *
 * The content rect sits at the viewport top, so the clip line lands at `clientHeight`. `scale` multiplies the rect alone, as a transformed ancestor does, while layout sizes stay unscaled. `stubRect: false` leaves the rect alone for a test that spies on it, and `parent` mounts the card inside a container.
 */
function makeClipCard(
  options: {
    clientHeight?: number;
    scrollHeight?: number;
    scale?: number;
    stubRect?: boolean;
    parent?: HTMLElement;
  } = {}
): { card: HTMLElement; content: HTMLElement } {
  const {
    clientHeight = 200,
    scrollHeight = 500,
    scale = 1,
    stubRect = true,
    parent,
  } = options;
  const card = document.createElement('div');
  card.classList.add('has-poster');
  const content = document.createElement('div');
  content.className = 'card-content';
  Object.defineProperty(content, 'scrollHeight', {
    value: scrollHeight,
    configurable: true,
  });
  Object.defineProperty(content, 'clientHeight', {
    value: clientHeight,
    configurable: true,
  });
  if (scale !== 1) {
    Object.defineProperty(content, 'offsetHeight', {
      value: clientHeight,
      configurable: true,
    });
  }
  if (stubRect) {
    mockRect(content, {
      top: 0,
      bottom: clientHeight * scale,
      height: clientHeight * scale,
    });
  }
  card.appendChild(content);
  parent?.appendChild(card);
  return { card, content };
}

/** The `.card-body` of a clip card's content, built on first use: the clipper collects the rows and the text preview from the lead and the body, as the renderer builds them. */
function bodyOf(content: HTMLElement): HTMLElement {
  let body = content.querySelector<HTMLElement>(':scope > .card-body');
  if (!body) {
    body = document.createElement('div');
    body.className = 'card-body';
    content.appendChild(body);
  }
  return body;
}

/** A `.dynamic-views` container attached to the document — the ancestor whose computed line caps the clipper reads. */
function makeViewContainer(): HTMLElement {
  const container = document.createElement('div');
  container.className = 'dynamic-views';
  document.body.appendChild(container);
  return container;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

afterEach(() => {
  // Clean up DOM between tests
  while (document.body.firstChild) {
    document.body.removeChild(document.body.firstChild);
  }
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// isRatioSizedPoster
// ---------------------------------------------------------------------------

describe('isRatioSizedPoster', () => {
  function makeCardWithClasses(...classes: string[]): HTMLElement {
    const card = document.createElement('div');
    card.classList.add('card', ...classes);
    return card;
  }

  it('is true for a poster with an image whose ratio is known', () => {
    const card = makeCardWithClasses(
      'image-format-poster',
      'has-poster',
      'image-ratio-known'
    );
    expect(isRatioSizedPoster(card)).toBe(true);
  });

  // A poster whose images all failed carries a known ratio but loses has-poster, and the Masonry aspect-ratio rules skip it
  it('is false for a poster without has-poster', () => {
    const card = makeCardWithClasses(
      'image-format-poster',
      'image-ratio-known'
    );
    expect(isRatioSizedPoster(card)).toBe(false);
  });

  // A Contain poster's ratio can still change when its image loads
  it('is false for a poster whose ratio is not known yet', () => {
    const card = makeCardWithClasses('image-format-poster', 'has-poster');
    expect(isRatioSizedPoster(card)).toBe(false);
  });

  // Carries the other two classes, so the format alone decides
  it('is false for a card in another image format', () => {
    const card = makeCardWithClasses(
      'image-format-cover',
      'has-poster',
      'image-ratio-known'
    );
    expect(isRatioSizedPoster(card)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// handlePosterTapReveal
// ---------------------------------------------------------------------------

describe('handlePosterTapReveal', () => {
  describe('reveal', () => {
    it('adds poster-revealed + interact', () => {
      const card = makeCardWithPoster(false);
      const e = makeMouseEvent(card);

      handlePosterTapReveal(e, card, false);

      expect(card.classList.contains('poster-revealed')).toBe(true);
      expect(card.classList.contains('interact')).toBe(true);
    });

    it('calls preventDefault + stopPropagation', () => {
      const card = makeCardWithPoster(false);
      const e = makeMouseEvent(card);

      handlePosterTapReveal(e, card, false);

      expect(e.preventDefault).toHaveBeenCalled();
      expect(e.stopPropagation).toHaveBeenCalled();
    });

    it('dismisses previously revealed card in same view', () => {
      const card1 = makeCardWithPoster(true);
      card1.classList.add('interact');
      const container = card1.parentElement!;

      // Second card in the same container
      const card2 = document.createElement('div');
      card2.className = 'card';
      const poster2 = document.createElement('div');
      poster2.className = 'card-poster';
      card2.appendChild(poster2);
      container.appendChild(card2);

      const e = makeMouseEvent(card2);
      handlePosterTapReveal(e, card2, false);

      // card1 should be dismissed
      expect(card1.classList.contains('poster-revealed')).toBe(false);
      expect(card1.classList.contains('interact')).toBe(false);
      // card2 should be revealed
      expect(card2.classList.contains('poster-revealed')).toBe(true);
    });

    it('returns true', () => {
      const card = makeCardWithPoster(false);
      const e = makeMouseEvent(card);

      expect(handlePosterTapReveal(e, card, false)).toBe(true);
    });
  });

  describe('dismiss', () => {
    it('removes poster-revealed + interact when clicking non-interactive area', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const e = makeMouseEvent(card);
      stubSelection();

      handlePosterTapReveal(e, card, false);

      expect(card.classList.contains('poster-revealed')).toBe(false);
      expect(card.classList.contains('interact')).toBe(false);
    });

    it('calls stopPropagation but not preventDefault', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const e = makeMouseEvent(card);
      stubSelection();

      handlePosterTapReveal(e, card, false);

      expect(e.stopPropagation).toHaveBeenCalled();
      expect(e.preventDefault).not.toHaveBeenCalled();
    });

    it('returns true', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const e = makeMouseEvent(card);
      stubSelection();

      expect(handlePosterTapReveal(e, card, false)).toBe(true);
    });
  });

  // Tap reveal is one of three independent sources of .interact. It owns the
  // 'reveal' source only: it must not claim the hover source (that would zoom
  // the image on a finger tap), and its exit must not strip an .interact another
  // source is still holding.
  describe('interact source ownership', () => {
    it('reveal claims the reveal source, never the hover source', () => {
      const card = makeCardWithPoster(false);

      handlePosterTapReveal(makeMouseEvent(card), card, false);

      expect(card.classList.contains('interact-reveal')).toBe(true);
      expect(card.classList.contains('interact-hover')).toBe(false);
      expect(card.classList.contains('interact')).toBe(true);
    });

    it('dismiss leaves interact set while the pointer still hovers', () => {
      const card = makeCardWithPoster(false);
      setInteractSource(card, 'hover', true);
      handlePosterTapReveal(makeMouseEvent(card), card, false);
      stubSelection();

      handlePosterTapReveal(makeMouseEvent(card), card, false);

      expect(card.classList.contains('poster-revealed')).toBe(false);
      expect(card.classList.contains('interact-reveal')).toBe(false);
      expect(card.classList.contains('interact-hover')).toBe(true);
      expect(card.classList.contains('interact')).toBe(true);
    });

    it('dismiss clears interact when the reveal was the only source', () => {
      const card = makeCardWithPoster(false);
      handlePosterTapReveal(makeMouseEvent(card), card, false);
      stubSelection();

      handlePosterTapReveal(makeMouseEvent(card), card, false);

      expect(card.classList.contains('interact')).toBe(false);
    });

    it('dismissing a previous card releases its reveal source only', () => {
      const card1 = makeCardWithPoster(false);
      handlePosterTapReveal(makeMouseEvent(card1), card1, false);
      setInteractSource(card1, 'hover', true);

      const card2 = document.createElement('div');
      card2.className = 'card';
      const poster2 = document.createElement('div');
      poster2.className = 'card-poster';
      card2.appendChild(poster2);
      card1.parentElement!.appendChild(card2);

      handlePosterTapReveal(makeMouseEvent(card2), card2, false);

      expect(card1.classList.contains('poster-revealed')).toBe(false);
      expect(card1.classList.contains('interact-reveal')).toBe(false);
      expect(card1.classList.contains('interact')).toBe(true);
    });
  });

  describe('passthrough', () => {
    it('returns false when no .card-poster element', () => {
      const card = makeCardNoPoster();
      const e = makeMouseEvent(card);

      expect(handlePosterTapReveal(e, card, false)).toBe(false);
    });

    it('returns false when clicking interactive element (a)', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const link = document.createElement('a');
      card.appendChild(link);
      const e = makeMouseEvent(link);

      expect(handlePosterTapReveal(e, card, false)).toBe(false);
    });

    it('returns false when clicking interactive element (button)', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const button = document.createElement('button');
      card.appendChild(button);
      const e = makeMouseEvent(button);

      expect(handlePosterTapReveal(e, card, false)).toBe(false);
    });

    // Every tag the plugin renders is an anchor, so the `a` arm is what lets it through
    it('returns false when clicking a tag', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const tag = document.createElement('a');
      tag.className = 'tag';
      card.appendChild(tag);
      const e = makeMouseEvent(tag);

      expect(handlePosterTapReveal(e, card, false)).toBe(false);
    });

    it('returns false when clicking .clickable-icon element', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const icon = document.createElement('span');
      icon.className = 'clickable-icon';
      card.appendChild(icon);
      const e = makeMouseEvent(icon);

      expect(handlePosterTapReveal(e, card, false)).toBe(false);
    });

    it('returns false when text is selected', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const e = makeMouseEvent(card);
      stubSelection('selected text');

      expect(handlePosterTapReveal(e, card, false)).toBe(false);
    });

    it('returns false on text-target with open-on-title', () => {
      const card = makeCardWithPoster(true);
      card.classList.add('interact');
      const subtitle = document.createElement('div');
      subtitle.className = 'card-subtitle';
      card.appendChild(subtitle);
      const e = makeMouseEvent(subtitle);
      stubSelection();

      expect(handlePosterTapReveal(e, card, true)).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// resetPosterClipping
// ---------------------------------------------------------------------------

describe('resetPosterClipping', () => {
  it('removes poster-clip-hidden from all matching elements', () => {
    const card = document.createElement('div');
    const child1 = document.createElement('div');
    child1.classList.add('poster-clip-hidden');
    const child2 = document.createElement('div');
    child2.classList.add('poster-clip-hidden');
    card.appendChild(child1);
    card.appendChild(child2);

    resetPosterClipping([card]);

    expect(child1.classList.contains('poster-clip-hidden')).toBe(false);
    expect(child2.classList.contains('poster-clip-hidden')).toBe(false);
  });

  it('resets text preview CSS variable', () => {
    const card = document.createElement('div');
    const textPreview = document.createElement('div');
    textPreview.className = 'card-text-preview';
    textPreview.style.setProperty('--dynamic-views-text-preview-lines', '3');
    card.appendChild(textPreview);

    resetPosterClipping([card]);

    expect(
      textPreview.style.getPropertyValue('--dynamic-views-text-preview-lines')
    ).toBe('');
  });

  it('clears then re-clamps paragraphs when has-paragraphs class present', () => {
    const card = document.createElement('div');
    const textPreview = document.createElement('div');
    textPreview.className = 'card-text-preview has-paragraphs';
    card.appendChild(textPreview);

    const paragraphs = [document.createElement('p')];
    vi.mocked(clearParagraphClampState).mockReturnValueOnce(paragraphs);
    const measurement = {
      paragraphs,
      lineHeight: 20,
      budget: 5,
      heights: [20],
    };
    vi.mocked(measureParagraphClamp).mockReturnValueOnce(measurement);

    resetPosterClipping([card]);

    expect(clearParagraphClampState).toHaveBeenCalledWith(textPreview);
    expect(measureParagraphClamp).toHaveBeenCalledWith(textPreview, paragraphs);
    expect(applyParagraphClamp).toHaveBeenCalledWith(measurement);
  });

  it('does not touch paragraphs without has-paragraphs class', () => {
    const card = document.createElement('div');
    const textPreview = document.createElement('div');
    textPreview.className = 'card-text-preview';
    card.appendChild(textPreview);

    resetPosterClipping([card]);

    expect(clearParagraphClampState).not.toHaveBeenCalled();
    expect(applyParagraphClamp).not.toHaveBeenCalled();
  });

  it('clears every card before measuring any of them', () => {
    const makeCard = () => {
      const card = document.createElement('div');
      const textPreview = document.createElement('div');
      textPreview.className = 'card-text-preview has-paragraphs';
      card.appendChild(textPreview);
      return card;
    };

    const order: string[] = [];
    vi.mocked(clearParagraphClampState).mockImplementation(() => {
      order.push('clear');
      return [document.createElement('p')];
    });
    vi.mocked(measureParagraphClamp).mockImplementation(() => {
      order.push('measure');
      return null;
    });

    resetPosterClipping([makeCard(), makeCard()]);

    expect(order).toEqual(['clear', 'clear', 'measure', 'measure']);
  });

  it('resets title CSS variable', () => {
    const card = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'card-title';
    title.style.setProperty('--dynamic-views-title-lines', '1');
    card.appendChild(title);

    resetPosterClipping([card]);

    expect(title.style.getPropertyValue('--dynamic-views-title-lines')).toBe(
      ''
    );
  });

  it('resets subtitle CSS variable', () => {
    const card = document.createElement('div');
    const subtitle = document.createElement('div');
    subtitle.className = 'card-subtitle';
    subtitle.style.setProperty('--dynamic-views-subtitle-lines', '1');
    card.appendChild(subtitle);

    resetPosterClipping([card]);

    expect(
      subtitle.style.getPropertyValue('--dynamic-views-subtitle-lines')
    ).toBe('');
  });
});

// ---------------------------------------------------------------------------
// clipPosterStaticOverflowBatch — single card
// ---------------------------------------------------------------------------

describe('clipPosterStaticOverflowBatch — single card', () => {
  it('early return: no card-content', () => {
    const card = document.createElement('div');
    card.classList.add('has-poster');

    // Should not throw
    clipPosterStaticOverflowBatch([card]);
  });

  it('early return: card-content has nothing to clip (no title, no clippable children)', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    card.appendChild(content);

    clipPosterStaticOverflowBatch([card]);

    // No elements should be hidden
    expect(card.querySelector('.poster-clip-hidden')).toBeNull();
  });

  it('early return: no overflow (scrollHeight <= clientHeight)', () => {
    const { card } = makeClipCard({
      scrollHeight: 100,
      clientHeight: 100,
      stubRect: false,
    });

    clipPosterStaticOverflowBatch([card]);

    expect(card.querySelector('.poster-clip-hidden')).toBeNull();
  });

  it('hides fully-overflowing elements via poster-clip-hidden', () => {
    // clipBottom = 0 (content top) + 200 (clientHeight) = 200
    const { card, content } = makeClipCard();

    const header = document.createElement('div');
    header.className = 'card-title-area';
    const subtitle = document.createElement('div');
    subtitle.className = 'card-subtitle';
    // Fully below clipBottom
    mockRect(subtitle, { top: 220, bottom: 240 });
    mockComputedStyle({
      lineHeight: '20px',
      transitionDuration: '0.3s',
    });
    header.appendChild(subtitle);
    content.appendChild(header);

    const propsBottom = document.createElement('div');
    propsBottom.className = 'card-properties-bottom';
    const propChild = document.createElement('div');
    propChild.className = 'property-row';
    // Fully below clipBottom
    mockRect(propChild, { top: 250, bottom: 270 });
    propsBottom.appendChild(propChild);
    bodyOf(content).appendChild(propsBottom);

    clipPosterStaticOverflowBatch([card]);

    expect(subtitle.classList.contains('poster-clip-hidden')).toBe(true);
    expect(propChild.classList.contains('poster-clip-hidden')).toBe(true);
  });

  it('clamps partially-visible text preview via CSS variable', () => {
    // clipBottom = 0 + 200 = 200
    const { card, content } = makeClipCard();

    const textWrapper = document.createElement('div');
    textWrapper.className = 'card-text-preview-wrapper';
    // Partially visible: top 150, bottom 250 (50px available)
    mockRect(textWrapper, { top: 150, bottom: 250 });

    const textPreview = document.createElement('div');
    textPreview.className = 'card-text-preview';
    textWrapper.appendChild(textPreview);
    bodyOf(content).appendChild(textWrapper);

    mockComputedStyle({
      lineHeight: '20px',
      transitionDuration: '0.3s',
    });

    clipPosterStaticOverflowBatch([card]);

    // 50px available / 20px line height = 2 lines
    expect(
      textPreview.style.getPropertyValue('--dynamic-views-text-preview-lines')
    ).toBe('2');
    // Should NOT be hidden
    expect(textWrapper.classList.contains('poster-clip-hidden')).toBe(false);
  });

  it('clamps partially-visible subtitle via CSS variable instead of hiding it', () => {
    // clipBottom = 0 + 200 = 200
    const { card, content } = makeClipCard();

    const header = document.createElement('div');
    header.className = 'card-title-area';
    const subtitle = document.createElement('div');
    subtitle.className = 'card-subtitle';
    // Partially visible: top 160, bottom 220 (40px available)
    mockRect(subtitle, { top: 160, bottom: 220 });
    header.appendChild(subtitle);
    content.appendChild(header);

    mockComputedStyle({
      lineHeight: '20px',
      transitionDuration: '0.3s',
    });

    clipPosterStaticOverflowBatch([card]);

    // 40px / 20px = 2 lines
    expect(
      subtitle.style.getPropertyValue('--dynamic-views-subtitle-lines')
    ).toBe('2');
    expect(subtitle.classList.contains('poster-clip-hidden')).toBe(false);
  });

  it('clears previous clip state before re-clipping', () => {
    const { card, content } = makeClipCard();

    const header = document.createElement('div');
    header.className = 'card-title-area';
    const title = document.createElement('div');
    title.className = 'card-title';
    title.style.setProperty('--dynamic-views-title-lines', '1');
    mockRect(title, { top: 0, bottom: 40 });
    header.appendChild(title);

    const subtitle = document.createElement('div');
    subtitle.className = 'card-subtitle';
    subtitle.style.setProperty('--dynamic-views-subtitle-lines', '1');
    mockRect(subtitle, { top: 40, bottom: 60 });
    header.appendChild(subtitle);
    content.appendChild(header);

    const textWrapper = document.createElement('div');
    textWrapper.className = 'card-text-preview-wrapper';
    mockRect(textWrapper, { top: 60, bottom: 120 });
    const textPreview = document.createElement('div');
    textPreview.className = 'card-text-preview';
    textPreview.style.setProperty('--dynamic-views-text-preview-lines', '2');
    textWrapper.appendChild(textPreview);
    bodyOf(content).appendChild(textWrapper);

    // Stale hidden element from a previous clamp
    const staleHidden = document.createElement('div');
    staleHidden.classList.add('poster-clip-hidden');
    content.appendChild(staleHidden);

    mockComputedStyle({
      lineHeight: '20px',
      transitionDuration: '0.3s',
    });

    clipPosterStaticOverflowBatch([card]);

    // Stale state should be cleared
    expect(staleHidden.classList.contains('poster-clip-hidden')).toBe(false);
    expect(title.style.getPropertyValue('--dynamic-views-title-lines')).toBe(
      ''
    );
    expect(
      subtitle.style.getPropertyValue('--dynamic-views-subtitle-lines')
    ).toBe('');
    expect(
      textPreview.style.getPropertyValue('--dynamic-views-text-preview-lines')
    ).toBe('');
  });

  it('clamps overflowing title via CSS variable', () => {
    // clipBottom = 0 + 100 = 100
    const { card, content } = makeClipCard({ clientHeight: 100 });

    const title = document.createElement('div');
    title.className = 'card-title';
    // Title overflows: top 0, bottom 120
    mockRect(title, { top: 0, bottom: 120 });
    content.appendChild(title);

    mockComputedStyle({
      lineHeight: '24px',
      transitionDuration: '0.3s',
    });

    clipPosterStaticOverflowBatch([card]);

    // 100px available / 24px = 4 lines
    expect(title.style.getPropertyValue('--dynamic-views-title-lines')).toBe(
      '4'
    );
  });

  it('clips identically under an ancestor scale', () => {
    function buildFixture(applyScale: boolean): {
      card: HTMLElement;
      textPreview: HTMLElement;
      textWrapper: HTMLElement;
    } {
      const scale = applyScale ? 1.5 : 1;
      // clipBottom = 0 + 200 = 200; content rect scaled ×1.5 in the scaled fixture
      const { card, content } = makeClipCard({ scale });

      const textWrapper = document.createElement('div');
      textWrapper.className = 'card-text-preview-wrapper';
      // Partially visible: top 150, bottom 250 (50px available), scaled ×1.5 in the scaled fixture
      mockRect(textWrapper, { top: 150 * scale, bottom: 250 * scale });

      const textPreview = document.createElement('div');
      textPreview.className = 'card-text-preview';
      textWrapper.appendChild(textPreview);
      bodyOf(content).appendChild(textWrapper);

      return { card, textPreview, textWrapper };
    }

    mockComputedStyle({
      lineHeight: '20px',
      transitionDuration: '0.3s',
    });

    const unscaled = buildFixture(false);
    clipPosterStaticOverflowBatch([unscaled.card]);

    const scaled = buildFixture(true);
    clipPosterStaticOverflowBatch([scaled.card]);

    expect(
      scaled.textPreview.style.getPropertyValue(
        '--dynamic-views-text-preview-lines'
      )
    ).toBe(
      unscaled.textPreview.style.getPropertyValue(
        '--dynamic-views-text-preview-lines'
      )
    );
    expect(scaled.textWrapper.classList.contains('poster-clip-hidden')).toBe(
      unscaled.textWrapper.classList.contains('poster-clip-hidden')
    );
  });
});

// ---------------------------------------------------------------------------
// Rows above the title (.card-lead)
// ---------------------------------------------------------------------------

describe('clipPosterStaticOverflowBatch — rows above the title', () => {
  /** One row in a new rows container of `rowsClass`, inside the content's lead or body (built on first use). Returns the row. */
  function rowsIn(
    content: HTMLElement,
    containerClass: 'card-lead' | 'card-body',
    rect: Partial<DOMRect>,
    rowsClass = 'card-properties-bottom'
  ): HTMLElement {
    let container = content.querySelector<HTMLElement>(
      `:scope > .${containerClass}`
    );
    if (!container) {
      container = document.createElement('div');
      container.className = containerClass;
      content.appendChild(container);
    }
    const rowsEl = document.createElement('div');
    rowsEl.className = rowsClass;
    const row = document.createElement('div');
    row.className = 'property';
    mockRect(row, rect);
    rowsEl.appendChild(row);
    container.appendChild(rowsEl);
    return row;
  }

  /** A title area with a title whose text rect `rectFor` decides at each read. */
  function titleIn(
    content: HTMLElement,
    rectFor: () => Partial<DOMRect>
  ): HTMLElement {
    const header = document.createElement('div');
    header.className = 'card-title-area';
    const title = document.createElement('div');
    title.className = 'card-title';
    const titleText = document.createElement('span');
    titleText.className = 'card-title-text';
    vi.spyOn(titleText, 'getBoundingClientRect').mockImplementation(() => ({
      left: 0,
      right: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => {},
      top: 0,
      bottom: 0,
      ...rectFor(),
    }));
    title.appendChild(titleText);
    header.appendChild(title);
    content.appendChild(header);
    return title;
  }

  // The bottom-up loop stops at the first element that fits, so a lead row listed before the body rows is never reached once a body row fits — whatever its own rect says
  it('collects in DOM order: the lead, the subtitle, then the body, whose rows hide first', () => {
    const { card, content } = makeClipCard();
    const leadRow = rowsIn(content, 'card-lead', { top: 210, bottom: 230 });
    const header = document.createElement('div');
    header.className = 'card-title-area';
    const subtitle = document.createElement('div');
    subtitle.className = 'card-subtitle';
    mockRect(subtitle, { top: 210, bottom: 230 });
    header.appendChild(subtitle);
    content.appendChild(header);
    const fittingRow = rowsIn(
      content,
      'card-body',
      { top: 150, bottom: 190 },
      'card-properties-top'
    );
    const overflowingRow = rowsIn(content, 'card-body', {
      top: 220,
      bottom: 240,
    });
    mockComputedStyle({ lineHeight: '20px', transitionDuration: '0.3s' });

    clipPosterStaticOverflowBatch([card]);

    expect(overflowingRow.classList.contains('poster-clip-hidden')).toBe(true);
    expect(fittingRow.classList.contains('poster-clip-hidden')).toBe(false);
    expect(subtitle.classList.contains('poster-clip-hidden')).toBe(false);
    expect(leadRow.classList.contains('poster-clip-hidden')).toBe(false);
  });

  // The title is never hidden, and the lead sits above it
  it('hides the whole lead when it pushes the title out, and measures again without its rows', () => {
    // clipBottom = 0 + 100 = 100
    const { card, content } = makeClipCard({ clientHeight: 100 });
    const leadRow = rowsIn(content, 'card-lead', { top: 0, bottom: 90 });
    const leadEl = content.querySelector<HTMLElement>('.card-lead')!;
    const leadRowRect = vi.mocked(leadRow.getBoundingClientRect);
    const title = titleIn(content, () =>
      leadEl.classList.contains('poster-clip-hidden')
        ? { top: 0, bottom: 40 }
        : { top: 90, bottom: 130 }
    );
    mockComputedStyle({ lineHeight: '20px', transitionDuration: '0.3s' });

    clipPosterStaticOverflowBatch([card]);

    expect(leadEl.classList.contains('poster-clip-hidden')).toBe(true);
    expect(leadRow.classList.contains('poster-clip-hidden')).toBe(false);
    // The title fits once the lead is gone, so nothing clamps it
    expect(title.style.getPropertyValue('--dynamic-views-title-lines')).toBe(
      ''
    );
    // Read in the first measure only
    expect(leadRowRect).toHaveBeenCalledTimes(1);
  });

  it('leaves the lead alone when the title still fits below it', () => {
    const { card, content } = makeClipCard({ clientHeight: 100 });
    rowsIn(content, 'card-lead', { top: 0, bottom: 20 });
    const leadEl = content.querySelector<HTMLElement>('.card-lead')!;
    titleIn(content, () => ({ top: 20, bottom: 40 }));
    rowsIn(content, 'card-body', { top: 120, bottom: 140 });
    mockComputedStyle({ lineHeight: '20px', transitionDuration: '0.3s' });

    clipPosterStaticOverflowBatch([card]);

    expect(leadEl.classList.contains('poster-clip-hidden')).toBe(false);
  });

  // The button is a child of .card, pinned to its corner, out of the content's flow
  it('never clips a URL button', () => {
    const { card, content } = makeClipCard();
    const header = document.createElement('div');
    header.className = 'card-title-area';
    const headerIcon = document.createElement('a');
    headerIcon.className = 'card-url-button';
    mockRect(headerIcon, { top: 220, bottom: 240 });
    header.appendChild(headerIcon);
    content.appendChild(header);
    const cardIcon = document.createElement('a');
    cardIcon.className = 'card-url-button';
    mockRect(cardIcon, { top: 220, bottom: 240 });
    card.appendChild(cardIcon);
    const row = rowsIn(content, 'card-body', { top: 220, bottom: 240 });
    mockComputedStyle({ lineHeight: '20px', transitionDuration: '0.3s' });

    clipPosterStaticOverflowBatch([card]);

    expect(row.classList.contains('poster-clip-hidden')).toBe(true);
    expect(headerIcon.classList.contains('poster-clip-hidden')).toBe(false);
    expect(cardIcon.classList.contains('poster-clip-hidden')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Inherited line-count cap
// ---------------------------------------------------------------------------

describe('clipPosterStaticOverflowBatch — inherited line-count cap', () => {
  /** Title overflows by 20px inside a .dynamic-views container. 100px / 24px = 4 lines fit. */
  function makeTitleOverflowCard(): HTMLElement {
    const { card, content } = makeClipCard({
      clientHeight: 100,
      parent: makeViewContainer(),
    });

    const title = document.createElement('div');
    title.className = 'card-title';
    mockRect(title, { top: 0, bottom: 120 });
    content.appendChild(title);
    return card;
  }

  function titleLinesOf(card: HTMLElement): string {
    return card
      .querySelector<HTMLElement>('.card-title')!
      .style.getPropertyValue('--dynamic-views-title-lines');
  }

  it('cap below the fitted count wins', () => {
    const card = makeTitleOverflowCard();
    mockComputedStyle(
      { lineHeight: '24px', transitionDuration: '0.3s' },
      { '--dynamic-views-title-lines': '2' }
    );

    clipPosterStaticOverflowBatch([card]);

    expect(titleLinesOf(card)).toBe('2');
  });

  it('fitted count wins when the cap is higher', () => {
    const card = makeTitleOverflowCard();
    mockComputedStyle(
      { lineHeight: '24px', transitionDuration: '0.3s' },
      { '--dynamic-views-title-lines': '8' }
    );

    clipPosterStaticOverflowBatch([card]);

    expect(titleLinesOf(card)).toBe('4');
  });

  it('fitted count wins when the cap is absent', () => {
    const card = makeTitleOverflowCard();
    mockComputedStyle({ lineHeight: '24px', transitionDuration: '0.3s' });

    clipPosterStaticOverflowBatch([card]);

    expect(titleLinesOf(card)).toBe('4');
  });

  it('fitted count wins when the cap is unparseable', () => {
    const card = makeTitleOverflowCard();
    mockComputedStyle(
      { lineHeight: '24px', transitionDuration: '0.3s' },
      { '--dynamic-views-title-lines': 'auto' }
    );

    clipPosterStaticOverflowBatch([card]);

    expect(titleLinesOf(card)).toBe('4');
  });

  /** Subtitle overflows by 20px inside a .dynamic-views container. 40px / 20px = 2 lines fit. */
  function makeSubtitleOverflowCard(): HTMLElement {
    const { card, content } = makeClipCard({ parent: makeViewContainer() });

    const header = document.createElement('div');
    header.className = 'card-title-area';
    const subtitle = document.createElement('div');
    subtitle.className = 'card-subtitle';
    mockRect(subtitle, { top: 160, bottom: 220 });
    header.appendChild(subtitle);
    content.appendChild(header);
    return card;
  }

  function subtitleLinesOf(card: HTMLElement): string {
    return card
      .querySelector<HTMLElement>('.card-subtitle')!
      .style.getPropertyValue('--dynamic-views-subtitle-lines');
  }

  // The subtitle is the one capped element whose cap can bind — the title and text
  // preview are already bounded before measurement, so their caps only harden.
  it('subtitle cap below the fitted count wins', () => {
    const card = makeSubtitleOverflowCard();
    mockComputedStyle(
      { lineHeight: '20px', transitionDuration: '0.3s' },
      { '--dynamic-views-subtitle-lines': '1' }
    );

    clipPosterStaticOverflowBatch([card]);

    expect(subtitleLinesOf(card)).toBe('1');
  });

  it('subtitle fitted count wins when the cap is higher', () => {
    const card = makeSubtitleOverflowCard();
    mockComputedStyle(
      { lineHeight: '20px', transitionDuration: '0.3s' },
      { '--dynamic-views-subtitle-lines': '5' }
    );

    clipPosterStaticOverflowBatch([card]);

    expect(subtitleLinesOf(card)).toBe('2');
  });

  it('subtitle fitted count wins when the cap is absent', () => {
    const card = makeSubtitleOverflowCard();
    mockComputedStyle({ lineHeight: '20px', transitionDuration: '0.3s' });

    clipPosterStaticOverflowBatch([card]);

    expect(subtitleLinesOf(card)).toBe('2');
  });

  it('subtitle fitted count wins when the cap is unparseable', () => {
    const card = makeSubtitleOverflowCard();
    mockComputedStyle(
      { lineHeight: '20px', transitionDuration: '0.3s' },
      { '--dynamic-views-subtitle-lines': 'auto' }
    );

    clipPosterStaticOverflowBatch([card]);

    expect(subtitleLinesOf(card)).toBe('2');
  });

  it('still reduces the text preview clamp when a cap is present', () => {
    const { card, content } = makeClipCard({ parent: makeViewContainer() });

    const textWrapper = document.createElement('div');
    textWrapper.className = 'card-text-preview-wrapper';
    // Partially visible: 50px available / 20px line height = 2 lines
    mockRect(textWrapper, { top: 150, bottom: 250 });
    const textPreview = document.createElement('div');
    textPreview.className = 'card-text-preview';
    textWrapper.appendChild(textPreview);
    bodyOf(content).appendChild(textWrapper);

    mockComputedStyle(
      { lineHeight: '20px', transitionDuration: '0.3s' },
      { '--dynamic-views-text-preview-lines': '5' }
    );

    clipPosterStaticOverflowBatch([card]);

    expect(
      textPreview.style.getPropertyValue('--dynamic-views-text-preview-lines')
    ).toBe('2');
    expect(textWrapper.classList.contains('poster-clip-hidden')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// clipPosterStaticOverflowBatch
// ---------------------------------------------------------------------------

describe('clipPosterStaticOverflowBatch', () => {
  it('clips multiple cards in one pass', () => {
    function makePosterCardWithOverflow(): HTMLElement {
      const { card, content } = makeClipCard();

      const propsBottom = document.createElement('div');
      propsBottom.className = 'card-properties-bottom';
      const propChild = document.createElement('div');
      propChild.className = 'property-row';
      mockRect(propChild, { top: 250, bottom: 270 });
      propsBottom.appendChild(propChild);
      bodyOf(content).appendChild(propsBottom);

      return card;
    }

    mockComputedStyle({
      lineHeight: '20px',
      transitionDuration: '0.3s',
    });

    const card1 = makePosterCardWithOverflow();
    const card2 = makePosterCardWithOverflow();

    clipPosterStaticOverflowBatch([card1, card2]);

    expect(card1.querySelector('.poster-clip-hidden')).toBeTruthy();
    expect(card2.querySelector('.poster-clip-hidden')).toBeTruthy();
  });

  it('handles empty array without throwing', () => {
    expect(() => clipPosterStaticOverflowBatch([])).not.toThrow();
  });

  it('reads the container line caps once for cards sharing a container', () => {
    const container = makeViewContainer();

    const makeCard = () => {
      const { card, content } = makeClipCard({ parent: container });
      const title = document.createElement('div');
      title.className = 'card-title';
      mockRect(title, { top: 0, bottom: 240 });
      content.appendChild(title);
      return card;
    };

    const cards = [makeCard(), makeCard(), makeCard()];
    const computedStyle = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      lineHeight: '20px',
      getPropertyValue: () => '2',
    } as unknown as CSSStyleDeclaration);

    clipPosterStaticOverflowBatch(cards);

    const containerReads = computedStyle.mock.calls.filter(
      ([el]) => el === container
    );
    expect(containerReads).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// content-hidden guard
// ---------------------------------------------------------------------------

describe('clipPosterStaticOverflowBatch — content-hidden cards', () => {
  it('skips a content-hidden card without reading its geometry', () => {
    const { card, content } = makeClipCard({ stubRect: false });
    card.classList.add('content-hidden');
    const contentRect = vi.spyOn(content, 'getBoundingClientRect');

    const propsBottom = document.createElement('div');
    propsBottom.className = 'card-properties-bottom';
    const propChild = document.createElement('div');
    // Stale clip state from a previous pass — must survive the skip
    propChild.className = 'property-row poster-clip-hidden';
    propsBottom.appendChild(propChild);
    bodyOf(content).appendChild(propsBottom);

    clipPosterStaticOverflowBatch([card]);

    expect(contentRect).not.toHaveBeenCalled();
    expect(propChild.classList.contains('poster-clip-hidden')).toBe(true);
  });

  it('skips content-hidden cards inside a batch but clips the rest', () => {
    const makeCard = (hidden: boolean) => {
      const { card, content } = makeClipCard();
      if (hidden) card.classList.add('content-hidden');
      const propsBottom = document.createElement('div');
      propsBottom.className = 'card-properties-bottom';
      const propChild = document.createElement('div');
      propChild.className = 'property-row';
      mockRect(propChild, { top: 250, bottom: 270 });
      propsBottom.appendChild(propChild);
      bodyOf(content).appendChild(propsBottom);
      return card;
    };

    mockComputedStyle({ lineHeight: '20px', transitionDuration: '0.3s' });
    const hiddenCard = makeCard(true);
    const visibleCard = makeCard(false);

    clipPosterStaticOverflowBatch([hiddenCard, visibleCard]);

    expect(hiddenCard.querySelector('.poster-clip-hidden')).toBeNull();
    expect(visibleCard.querySelector('.poster-clip-hidden')).toBeTruthy();
  });

  // A reveal need not resize the card, so the reveal paths read this record to re-clip it
  it('records a skipped content-hidden card as stale', () => {
    const { card } = makeClipCard();
    card.classList.add('content-hidden');

    clipPosterStaticOverflowBatch([card]);

    expect(hasStalePosterClip(card)).toBe(true);
  });

  it('clears the record once a batch clips the card visible', () => {
    mockComputedStyle({ lineHeight: '20px', transitionDuration: '0.3s' });
    const { card } = makeClipCard();
    card.classList.add('content-hidden');
    clipPosterStaticOverflowBatch([card]);

    card.classList.remove('content-hidden');
    clipPosterStaticOverflowBatch([card]);

    expect(hasStalePosterClip(card)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// resetPosterScroll
// ---------------------------------------------------------------------------

describe('resetPosterScroll', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resets scrollTop on transitionend from contentEl', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    card.appendChild(content);

    mockComputedStyle({ transitionDuration: '0.3s' });

    Object.defineProperty(content, 'scrollTop', {
      value: 150,
      writable: true,
      configurable: true,
    });

    resetPosterScroll(card);

    // Fire transitionend on contentEl itself
    const event = new Event('transitionend', { bubbles: true });
    Object.defineProperty(event, 'target', { value: content });
    content.dispatchEvent(event);

    expect(content.scrollTop).toBe(0);
  });

  it('resets scrollLeft on property wrappers', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    const wrapper1 = document.createElement('div');
    wrapper1.className = 'property-value-wrapper';
    const wrapper2 = document.createElement('div');
    wrapper2.className = 'property-value-wrapper';
    card.appendChild(content);
    card.appendChild(wrapper1);
    card.appendChild(wrapper2);

    mockComputedStyle({ transitionDuration: '0.3s' });

    Object.defineProperty(wrapper1, 'scrollLeft', {
      value: 50,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(wrapper2, 'scrollLeft', {
      value: 80,
      writable: true,
      configurable: true,
    });

    resetPosterScroll(card);

    // Fire transitionend
    const event = new Event('transitionend', { bubbles: true });
    Object.defineProperty(event, 'target', { value: content });
    content.dispatchEvent(event);

    expect(wrapper1.scrollLeft).toBe(0);
    expect(wrapper2.scrollLeft).toBe(0);
  });

  it('ignores transitionend from child elements', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    const child = document.createElement('div');
    content.appendChild(child);
    card.appendChild(content);

    mockComputedStyle({ transitionDuration: '0.3s' });

    Object.defineProperty(content, 'scrollTop', {
      value: 100,
      writable: true,
      configurable: true,
    });

    resetPosterScroll(card);

    // Fire transitionend from child (bubbles up)
    const childEvent = new Event('transitionend', { bubbles: true });
    Object.defineProperty(childEvent, 'target', { value: child });
    content.dispatchEvent(childEvent);

    // scrollTop should NOT be reset — wrong target
    expect(content.scrollTop).toBe(100);
  });

  it('falls back to timeout when transitionend does not fire', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    card.appendChild(content);

    mockComputedStyle({ transitionDuration: '0.3s' });

    Object.defineProperty(content, 'scrollTop', {
      value: 100,
      writable: true,
      configurable: true,
    });

    resetPosterScroll(card);

    // No transitionend fired — advance to fallback timeout (300ms + 50ms = 350ms)
    vi.advanceTimersByTime(350);

    expect(content.scrollTop).toBe(0);
  });

  // A listener that outlived a fallback reset would pile up, one more per dismissal on a card whose transition never ends
  it('removes its transitionend listener when the fallback wins', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    card.appendChild(content);
    mockComputedStyle({ transitionDuration: '0.3s' });
    const add = vi.spyOn(content, 'addEventListener');
    const remove = vi.spyOn(content, 'removeEventListener');

    resetPosterScroll(card);
    vi.advanceTimersByTime(350);

    const listener = add.mock.calls.find(
      ([type]) => type === 'transitionend'
    )?.[1];
    expect(listener).toBeTypeOf('function');
    expect(remove).toHaveBeenCalledWith('transitionend', listener);
  });

  it('uses 350ms fallback when transitionDuration parse fails', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    card.appendChild(content);

    mockComputedStyle({ transitionDuration: 'invalid' });

    Object.defineProperty(content, 'scrollTop', {
      value: 100,
      writable: true,
      configurable: true,
    });

    resetPosterScroll(card);

    vi.advanceTimersByTime(349);
    expect(content.scrollTop).toBe(100);

    vi.advanceTimersByTime(1);
    expect(content.scrollTop).toBe(0);
  });

  it('only fires reset once (settled guard prevents double-fire)', () => {
    const card = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'card-content';
    card.appendChild(content);

    mockComputedStyle({ transitionDuration: '0.3s' });

    let scrollTopValue = 100;
    Object.defineProperty(content, 'scrollTop', {
      get: () => scrollTopValue,
      set: (v: number) => {
        scrollTopValue = v;
      },
      configurable: true,
    });

    resetPosterScroll(card);

    // Fire transitionend — first reset
    const event = new Event('transitionend', { bubbles: true });
    Object.defineProperty(event, 'target', { value: content });
    content.dispatchEvent(event);
    expect(scrollTopValue).toBe(0);

    // Set scrollTop back to non-zero to detect a second reset
    scrollTopValue = 999;

    // Advance past fallback timeout
    vi.advanceTimersByTime(500);

    // Should NOT have been reset again — settled guard prevents it
    expect(scrollTopValue).toBe(999);
  });

  it('is a no-op when card has no .card-content', () => {
    const card = document.createElement('div');

    // Should not throw
    resetPosterScroll(card);
  });
});
