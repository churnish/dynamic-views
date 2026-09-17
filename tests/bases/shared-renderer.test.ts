import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { CardData } from '../../src/core/card-data';

// Mock all transitive dependencies of shared-renderer.ts
vi.mock('../../src/core/text-preview-dom', () => ({
  setTextPreviewContent: vi.fn(),
  updateTextPreviewDOM: vi.fn(),
  applyPerParagraphClamp: vi.fn(),
}));
vi.mock('../../src/core/image-loader', () => ({
  setupImageLoadHandler: vi.fn(),
  setupBackdropImageLoader: vi.fn(),
  handleImageLoad: vi.fn(),
  handleAllImagesFailed: vi.fn(),
  DEFAULT_ASPECT_RATIO: 1,
  filterBrokenUrls: vi.fn(),
  markImageBroken: vi.fn(),
  // Reimplemented rather than stubbed: the colour-card suite asserts on the
  // class and variable this writes, and importing the real module would pull in
  // slideshow.ts and the whole blob cache with it.
  setKnownAspectRatio: (cardEl: HTMLElement, ratio: number | string) => {
    cardEl.style.setProperty('--actual-aspect-ratio', String(ratio));
    cardEl.classList.add('image-ratio-known');
  },
}));
vi.mock('../../src/core/context-menu', () => ({
  showFileContextMenu: vi.fn(),
}));
vi.mock('../../src/core/scroll-gradient', () => ({
  updateScrollGradient: vi.fn(),
  setupScrollGradients: vi.fn(),
  setupElementScrollGradient: vi.fn(),
  setupVerticalScrollGradient: vi.fn(),
}));
vi.mock('../../src/core/render-utils', () => ({
  getTimestampIcon: vi.fn(),
  isTimestampProperty: vi.fn(),
  splitDateSegments: vi.fn(() => []),
}));
vi.mock('../../src/utils/style-settings', () => ({
  showTagHashPrefix: vi.fn(),
  clearStyleSettingsCache: vi.fn(),
  getHideEmptyMode: vi.fn(),
  getEmptyValueMarker: vi.fn(),
  shouldHideMissingProperties: vi.fn(),
  getListSeparator: vi.fn(),
  isSlideshowEnabled: vi.fn(),
  isSlideshowIconEnabled: vi.fn(),
  isThumbnailScrubbingDisabled: vi.fn(),
  isCoverScrubMode: vi.fn(),
  getCompactBreakpoint: vi.fn(),
  hasBodyClass: vi.fn(),
  getFileTypeIndicatorMode: vi.fn(() => 'none'),
}));
vi.mock('../../src/core/property-display', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/property-display')>()),
  getPropertyDisplayName: vi.fn(),
  stripNotePrefix: vi.fn(),
}));
vi.mock('../../src/utils/link-parser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/link-parser')>()),
  findLinksInText: vi.fn(),
}));
vi.mock('../../src/core/image-viewer', () => ({
  handleImageViewerTrigger: vi.fn(),
  cleanupAllViewers: vi.fn(),
}));
vi.mock('../../src/utils/file-extension', () => ({
  getFileExtInfo: vi.fn(),
  getFileTypeIcon: vi.fn(),
}));
vi.mock('../../src/core/slideshow', () => ({
  createPreloadBrokenHandler: vi.fn(),
  createSlideshowNavigator: vi.fn(),
  getCachedBlobUrl: vi.fn(),
  setupHoverZoomEligibility: vi.fn(),
  setupImagePreload: vi.fn(),
  setupSwipeGestures: vi.fn(),
}));
vi.mock('../../src/core/hover-and-touch', () => ({
  canHover: vi.fn(),
  canPrimaryHover: vi.fn(),
  deferContainerHoverDrop: vi.fn(),
  isHoverPointer: vi.fn(),
  setupHoverIntent: vi.fn(),
  setupTouchPress: vi.fn(),
}));
vi.mock('../../src/core/keyboard-nav', () => ({
  handleArrowNavigation: vi.fn(),
  isArrowKey: vi.fn(),
  isImageViewerBlockingNav: vi.fn(),
}));
// src/core/constants is deliberately NOT mocked — a hardcoded copy of
// VISIBLE_BODY_SELECTOR would let the structural-class tests pass against a
// selector the production module no longer uses.
vi.mock('../../src/core/notebook-navigator', () => ({
  shouldUseNotebookNavigator: vi.fn(),
  navigateToTagInNotebookNavigator: vi.fn(),
  navigateToFolderInNotebookNavigator: vi.fn(),
  revealFileInNotebookNavigator: vi.fn(),
}));
vi.mock('../../src/core/property-measure', () => ({
  measurePropertyFields: vi.fn(),
  registerCardMeasurementIdentity: vi.fn(),
  remeasureCardPairs: vi.fn(),
}));
vi.mock('../../src/core/content-visibility', () => ({
  CONTENT_HIDDEN_CLASS: 'content-hidden',
}));
vi.mock('../../src/core/property-helpers', () => ({
  isTagProperty: vi.fn(),
  isFileProperty: vi.fn(),
  isFormulaProperty: vi.fn(),
  shouldCollapseField: vi.fn(),
  computeInvertPairs: vi.fn(),
}));
vi.mock('../../src/utils/owner-window', () => ({
  // Defaults to the jsdom window so click-path tests need no per-suite stub. The
  // card-click selection guard calls this, and a bare `vi.fn()` returns undefined,
  // failing with an opaque "Cannot read properties of undefined" instead.
  getOwnerWindow: vi.fn(() => globalThis.window),
}));
vi.mock('../../src/core/poster', () => ({
  clipPosterStaticOverflow: vi.fn(),
  clipPosterStaticOverflowBatch: vi.fn(),
  handlePosterTapReveal: vi.fn(),
  resetPosterClipping: vi.fn(),
  resetPosterScroll: vi.fn(),
}));

import {
  SharedCardRenderer,
  applyCssOnlySettings,
  applyViewContainerStyles,
  clearViewContainerStyles,
  getPropertiesRenderedElsewhere,
  syncStructuralClasses,
} from '../../src/bases/shared-renderer';
import { getOwnerWindow } from '../../src/utils/owner-window';
import {
  clearStyleSettingsCache,
  getEmptyValueMarker,
  getFileTypeIndicatorMode,
} from '../../src/utils/style-settings';
import { filterBrokenUrls } from '../../src/core/image-loader';
import {
  getFileExtInfo,
  getFileTypeIcon,
} from '../../src/utils/file-extension';
import { clipPosterStaticOverflowBatch } from '../../src/core/poster';
import { showFileContextMenu } from '../../src/core/context-menu';
import { VIEW_DEFAULTS } from '../../src/constants';
import type { ResolvedSettings } from '../../src/types';
import type { ParsedLink } from '../../src/utils/link-parser';
import { canHover } from '../../src/core/hover-and-touch';
import { Platform, TFile } from 'obsidian';
import type { BasesEntry, BasesViewConfig } from 'obsidian';

/** The `![[file.base]]` wrapper. The code-block form differs only in its first class, which nothing under test reads. */
const EMBED_WRAPPER = 'internal-embed bases-embed';

/** Full ResolvedSettings from a sparse override — every suite below needs the same shape. */
const viewSettings = (overrides: Partial<ResolvedSettings> = {}) =>
  ({ ...VIEW_DEFAULTS, ...overrides }) as ResolvedSettings;

/**
 * Builds `.bases-view > .dynamic-views`, optionally inside an embed wrapper.
 *
 * applyViewContainerStyles finds both by walking up from the container, so the
 * wrapper class is what decides whether a suite exercises the embed branches.
 */
function mountView(options: { embedClass?: string } = {}): {
  container: HTMLElement;
  scrollEl: HTMLElement;
  embedEl: HTMLElement | null;
} {
  const scrollEl = document.createElement('div');
  scrollEl.className = 'bases-view';
  const container = document.createElement('div');
  container.className = 'dynamic-views';
  scrollEl.appendChild(container);

  let embedEl: HTMLElement | null = null;
  if (options.embedClass) {
    embedEl = document.createElement('div');
    embedEl.className = options.embedClass;
    embedEl.appendChild(scrollEl);
  }
  return { container, scrollEl, embedEl };
}

describe('SharedCardRenderer.hasImageChanged', () => {
  /** Minimal CardData factory — only imageUrl matters */
  const card = (imageUrl?: string | string[]) =>
    ({ imageUrl }) as unknown as CardData;

  it('returns false when both undefined', () => {
    expect(SharedCardRenderer.hasImageChanged(undefined, card())).toBe(false);
  });

  it('returns false when both have same single URL', () => {
    expect(
      SharedCardRenderer.hasImageChanged(card('a.png'), card('a.png'))
    ).toBe(false);
  });

  it('returns false when both have same array', () => {
    expect(
      SharedCardRenderer.hasImageChanged(
        card(['a.png', 'b.png']),
        card(['a.png', 'b.png'])
      )
    ).toBe(false);
  });

  it('returns true when old is undefined and new has URL', () => {
    expect(SharedCardRenderer.hasImageChanged(undefined, card('a.png'))).toBe(
      true
    );
  });

  it('returns true when old has URL and new is undefined', () => {
    expect(SharedCardRenderer.hasImageChanged(card('a.png'), card())).toBe(
      true
    );
  });

  it('returns true when URLs differ', () => {
    expect(
      SharedCardRenderer.hasImageChanged(card('a.png'), card('b.png'))
    ).toBe(true);
  });

  it('returns true when array lengths differ', () => {
    expect(
      SharedCardRenderer.hasImageChanged(
        card(['a.png']),
        card(['a.png', 'b.png'])
      )
    ).toBe(true);
  });

  it('returns true when array element differs', () => {
    expect(
      SharedCardRenderer.hasImageChanged(
        card(['a.png', 'b.png']),
        card(['a.png', 'c.png'])
      )
    ).toBe(true);
  });

  it('returns false when string normalizes to same single-element array', () => {
    expect(
      SharedCardRenderer.hasImageChanged(card('a.png'), card(['a.png']))
    ).toBe(false);
  });

  it('returns true when oldCard defined but imageUrl undefined and new has URL', () => {
    expect(SharedCardRenderer.hasImageChanged(card(), card('a.png'))).toBe(
      true
    );
  });

  describe('colour', () => {
    const colorCard = (imageColor?: string) =>
      ({ imageColor }) as unknown as CardData;

    it('returns false when both carry the same colour', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard('red'), colorCard('red'))
      ).toBe(false);
    });

    // The surgical path never touches the cover, so a missed change here leaves
    // the old colour on screen
    it('returns true when the colour changes', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard('red'), colorCard('blue'))
      ).toBe(true);
    });

    it('returns true when a colour appears', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard(), colorCard('red'))
      ).toBe(true);
    });

    it('returns true when a colour is cleared', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard('red'), colorCard())
      ).toBe(true);
    });

    it('returns true when a colour replaces an image', () => {
      expect(
        SharedCardRenderer.hasImageChanged(card('a.png'), colorCard('red'))
      ).toBe(true);
    });
  });

  describe('icon', () => {
    const iconCard = (imageIcon?: string) =>
      ({ imageIcon }) as unknown as CardData;

    it('returns false when both carry the same icon', () => {
      expect(
        SharedCardRenderer.hasImageChanged(
          iconCard('lucide-mails'),
          iconCard('lucide-mails')
        )
      ).toBe(false);
    });

    // The surgical path never touches the cover, so a missed change here leaves
    // the old glyph on screen
    it('returns true when the icon changes', () => {
      expect(
        SharedCardRenderer.hasImageChanged(
          iconCard('lucide-mails'),
          iconCard('lucide-star')
        )
      ).toBe(true);
    });

    it('returns true when an icon appears', () => {
      expect(
        SharedCardRenderer.hasImageChanged(iconCard(), iconCard('lucide-mails'))
      ).toBe(true);
    });

    it('returns true when an icon is cleared', () => {
      expect(
        SharedCardRenderer.hasImageChanged(iconCard('lucide-mails'), iconCard())
      ).toBe(true);
    });

    it('returns true when an icon replaces an image', () => {
      expect(
        SharedCardRenderer.hasImageChanged(
          card('a.png'),
          iconCard('lucide-mails')
        )
      ).toBe(true);
    });
  });

  describe('emoji', () => {
    const emojiCard = (imageEmoji?: string) =>
      ({ imageEmoji }) as unknown as CardData;

    it('returns false when both carry the same emoji', () => {
      expect(
        SharedCardRenderer.hasImageChanged(emojiCard('🎉'), emojiCard('🎉'))
      ).toBe(false);
    });

    // The surgical path never touches the cover, so a missed change here leaves
    // the old emoji on screen
    it('returns true when the emoji changes', () => {
      expect(
        SharedCardRenderer.hasImageChanged(emojiCard('🎉'), emojiCard('🔥'))
      ).toBe(true);
    });

    it('returns true when an emoji appears', () => {
      expect(
        SharedCardRenderer.hasImageChanged(emojiCard(), emojiCard('🎉'))
      ).toBe(true);
    });

    it('returns true when an emoji is cleared', () => {
      expect(
        SharedCardRenderer.hasImageChanged(emojiCard('🎉'), emojiCard())
      ).toBe(true);
    });

    it('returns true when an emoji replaces an image', () => {
      expect(
        SharedCardRenderer.hasImageChanged(card('a.png'), emojiCard('🎉'))
      ).toBe(true);
    });
  });
});

describe('Structural content classes', () => {
  /** Build a minimal card DOM to test class assignment logic. */
  function buildCardDOM(
    options: {
      hasHeader?: boolean;
      hasUrlIcon?: boolean;
      hasTitleBlock?: boolean;
      hasTitle?: boolean;
      hasMarkerRow?: boolean;
      hasPropertiesTop?: boolean;
      hasPropertiesBottom?: boolean;
      hasPreviews?: boolean;
    } = {}
  ): HTMLElement {
    const card = document.createElement('div');
    card.classList.add('card');

    // A URL button and a title block only ever live inside a header
    if (
      options.hasHeader ||
      options.hasUrlIcon ||
      options.hasTitleBlock ||
      options.hasTitle ||
      options.hasMarkerRow
    ) {
      const header = document.createElement('div');
      header.classList.add('card-title-area');
      if (options.hasTitleBlock || options.hasTitle || options.hasMarkerRow) {
        const titleBlock = document.createElement('div');
        titleBlock.classList.add('card-title-block');
        if (options.hasTitle) {
          const title = document.createElement('div');
          title.classList.add('card-title');
          titleBlock.appendChild(title);
        }
        if (options.hasMarkerRow) {
          const markers = document.createElement('div');
          markers.classList.add('card-title-markers');
          titleBlock.appendChild(markers);
        }
        header.appendChild(titleBlock);
      }
      if (options.hasUrlIcon) {
        const icon = document.createElement('a');
        icon.classList.add('card-title-url-icon');
        header.appendChild(icon);
      }
      card.appendChild(header);
    }

    const body = document.createElement('div');
    body.classList.add('card-body');

    if (options.hasPropertiesTop) {
      const propsTop = document.createElement('div');
      propsTop.classList.add('card-properties-top');
      body.appendChild(propsTop);
    }

    if (options.hasPreviews) {
      const previews = document.createElement('div');
      previews.classList.add('card-previews');
      body.appendChild(previews);
    }

    if (options.hasPropertiesBottom) {
      const propsBottom = document.createElement('div');
      propsBottom.classList.add('card-properties-bottom');
      body.appendChild(propsBottom);
    }

    card.appendChild(body);
    return card;
  }

  /** Every card built above has a body — the production caller always looks it up. */
  const bodyOf = (card: HTMLElement): HTMLElement =>
    card.querySelector<HTMLElement>('.card-body')!;

  describe('has-title-area', () => {
    it('added when card-title-area exists', () => {
      const card = buildCardDOM({ hasHeader: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title-area')).toBe(true);
    });

    it('not added when card-title-area absent', () => {
      const card = buildCardDOM({ hasHeader: false });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title-area')).toBe(false);
    });
  });

  describe('has-card-content', () => {
    it('added when properties-top exists', () => {
      const card = buildCardDOM({ hasPropertiesTop: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-card-content')).toBe(true);
    });

    it('added when properties-bottom exists', () => {
      const card = buildCardDOM({ hasPropertiesBottom: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-card-content')).toBe(true);
    });

    it('added when previews exist', () => {
      const card = buildCardDOM({ hasPreviews: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-card-content')).toBe(true);
    });

    it('not added when body is empty', () => {
      const card = buildCardDOM();
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-card-content')).toBe(false);
    });

    it('not added when only thumbnail-placeholder-only previews exist', () => {
      const card = buildCardDOM();
      const body = bodyOf(card);
      const previews = document.createElement('div');
      previews.classList.add('card-previews', 'thumbnail-placeholder-only');
      body.appendChild(previews);

      syncStructuralClasses(card, body);
      expect(card.classList.contains('has-card-content')).toBe(false);
    });
  });

  describe('has-body-content', () => {
    it('added on card-body when it has visible children', () => {
      const card = buildCardDOM({ hasPropertiesBottom: true });
      const body = bodyOf(card);
      syncStructuralClasses(card, body);
      expect(body.classList.contains('has-body-content')).toBe(true);
    });

    it('not added on card-body when empty', () => {
      const card = buildCardDOM();
      const body = bodyOf(card);
      syncStructuralClasses(card, body);
      expect(body.classList.contains('has-body-content')).toBe(false);
    });
  });

  describe('has-body-content poster format', () => {
    // Header is always in card-content, never in card-body — format is irrelevant

    it('poster card with empty body does not get has-body-content (header is in card-content)', () => {
      const card = buildCardDOM({ hasHeader: false });
      const body = bodyOf(card);

      syncStructuralClasses(card, body);
      expect(body.classList.contains('has-body-content')).toBe(false);
    });

    it('poster card with no visible content does not get has-body-content', () => {
      const card = buildCardDOM();
      const body = bodyOf(card);

      syncStructuralClasses(card, body);
      expect(body.classList.contains('has-body-content')).toBe(false);
    });

    it('poster card with properties gets has-body-content', () => {
      const card = buildCardDOM({ hasPropertiesTop: true });
      const body = bodyOf(card);

      syncStructuralClasses(card, body);
      expect(body.classList.contains('has-body-content')).toBe(true);
    });
  });

  describe('has-properties-bottom', () => {
    it('added when properties-bottom exists', () => {
      const card = buildCardDOM({ hasPropertiesBottom: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-properties-bottom')).toBe(true);
    });

    it('not added when only properties-top exists', () => {
      const card = buildCardDOM({ hasPropertiesTop: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-properties-bottom')).toBe(false);
    });
  });

  describe('has-url-icon', () => {
    it('added when the header holds a URL button', () => {
      const card = buildCardDOM({ hasUrlIcon: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-url-icon')).toBe(true);
    });

    it('not added for a header without a URL button', () => {
      const card = buildCardDOM({ hasHeader: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-url-icon')).toBe(false);
    });
  });

  describe('has-title-block', () => {
    it('added when the header holds a title block', () => {
      const card = buildCardDOM({ hasTitleBlock: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title-block')).toBe(true);
    });

    it('not added for a header holding only a URL button', () => {
      const card = buildCardDOM({ hasUrlIcon: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title-block')).toBe(false);
    });

    it('comes off when the title block goes', () => {
      const card = buildCardDOM({ hasTitleBlock: true, hasUrlIcon: true });
      const body = bodyOf(card);
      syncStructuralClasses(card, body);
      expect(card.classList.contains('has-title-block')).toBe(true);

      card.querySelector('.card-title-block')!.remove();
      syncStructuralClasses(card, body);

      expect(card.classList.contains('has-title-block')).toBe(false);
      expect(card.classList.contains('has-url-icon')).toBe(true);
    });

    // A marker-only card carries the block, and that is what keeps its header in
    // flow instead of collapsing onto a cover.
    it('added for a header holding only a promoted marker row', () => {
      const card = buildCardDOM({ hasMarkerRow: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title-block')).toBe(true);
    });
  });

  describe('has-title', () => {
    it('added when the title block holds a title', () => {
      const card = buildCardDOM({ hasTitle: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title')).toBe(true);
    });

    it('not added for a marker-only title block', () => {
      const card = buildCardDOM({ hasMarkerRow: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title')).toBe(false);
    });

    it('not added for a header holding only a URL button', () => {
      const card = buildCardDOM({ hasUrlIcon: true });
      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-title')).toBe(false);
    });

    it('comes off when the title goes', () => {
      const card = buildCardDOM({ hasTitle: true });
      const body = bodyOf(card);
      syncStructuralClasses(card, body);
      expect(card.classList.contains('has-title')).toBe(true);

      card.querySelector('.card-title')!.remove();
      syncStructuralClasses(card, body);

      expect(card.classList.contains('has-title')).toBe(false);
      expect(card.classList.contains('has-title-block')).toBe(true);
    });
  });

  describe('idempotency', () => {
    it('a second run changes nothing', () => {
      const card = buildCardDOM({
        hasUrlIcon: true,
        hasPropertiesBottom: true,
      });
      const body = bodyOf(card);

      syncStructuralClasses(card, body);
      const afterFirstRun = card.className;
      syncStructuralClasses(card, body);

      expect(card.className).toBe(afterFirstRun);
      expect(body.classList.contains('has-body-content')).toBe(true);
    });

    it('classes come off when the content goes', () => {
      const card = buildCardDOM({
        hasUrlIcon: true,
        hasPropertiesBottom: true,
      });
      const body = bodyOf(card);
      syncStructuralClasses(card, body);

      body.querySelector('.card-properties-bottom')!.remove();
      card.querySelector('.card-title-url-icon')!.remove();
      card.querySelector('.card-title-area')!.remove();
      syncStructuralClasses(card, body);

      expect(body.classList.contains('has-body-content')).toBe(false);
      expect(card.classList.contains('has-card-content')).toBe(false);
      expect(card.classList.contains('has-properties-bottom')).toBe(false);
      expect(card.classList.contains('has-title-area')).toBe(false);
      expect(card.classList.contains('has-url-icon')).toBe(false);
    });
  });

  describe('names-above', () => {
    function applyNamesAbove(el: HTMLElement, propertyNames: string): void {
      if (propertyNames === 'above') el.classList.add('names-above');
    }

    it('added to card-properties when propertyNames is above', () => {
      const card = buildCardDOM({ hasPropertiesTop: true });
      const propsTop = card.querySelector<HTMLElement>('.card-properties-top')!;
      applyNamesAbove(propsTop, 'above');
      expect(propsTop.classList.contains('names-above')).toBe(true);
    });

    it('not added when propertyNames is inline', () => {
      const card = buildCardDOM({ hasPropertiesTop: true });
      const propsTop = card.querySelector<HTMLElement>('.card-properties-top')!;
      applyNamesAbove(propsTop, 'inline');
      expect(propsTop.classList.contains('names-above')).toBe(false);
    });

    it('not added when propertyNames is hide', () => {
      const card = buildCardDOM({ hasPropertiesTop: true });
      const propsTop = card.querySelector<HTMLElement>('.card-properties-top')!;
      applyNamesAbove(propsTop, 'hide');
      expect(propsTop.classList.contains('names-above')).toBe(false);
    });
  });
});

describe('updateCardContent — URL button', () => {
  const settings = () => ({ ...VIEW_DEFAULTS }) as ResolvedSettings;

  /** Never dereferenced: title, subtitle and property paths all bail before touching it. */
  const entry = {} as unknown as BasesEntry;

  const cardData = (urlValue?: string) =>
    ({
      properties: [],
      hasValidUrl: !!urlValue,
      urlValue,
    }) as unknown as CardData;

  /** Three injected fields and an empty constructor body — none is reached from this path. */
  const makeRenderer = () =>
    new SharedCardRenderer({} as never, {} as never, { current: null });

  beforeEach(() => {
    vi.mocked(showFileContextMenu).mockClear();
  });

  /** Card shaped like the render path leaves it: .card-content wraps header + body. */
  function buildCard(
    options: { header?: boolean; urlValue?: string; title?: boolean } = {}
  ): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const contentEl = document.createElement('div');
    contentEl.className = 'card-content';
    cardEl.appendChild(contentEl);

    if (options.header || options.urlValue || options.title) {
      const headerEl = document.createElement('div');
      headerEl.className = 'card-title-area';
      contentEl.appendChild(headerEl);

      if (options.title) {
        const titleBlock = document.createElement('div');
        titleBlock.className = 'card-title-block';
        headerEl.appendChild(titleBlock);
      }
      if (options.urlValue) {
        const iconEl = document.createElement('a');
        iconEl.className = 'card-title-url-icon';
        iconEl.setAttribute('href', options.urlValue);
        iconEl.dataset.dynamicViewsUrlValue = options.urlValue;
        headerEl.appendChild(iconEl);
      }
    }

    const bodyEl = document.createElement('div');
    bodyEl.className = 'card-body';
    contentEl.appendChild(bodyEl);
    return cardEl;
  }

  it('creates the button when the header exists and the URL is valid', () => {
    const cardEl = buildCard({ header: true });

    makeRenderer().updateCardContent(
      cardEl,
      cardData('https://example.com'),
      entry,
      settings()
    );

    const iconEl = cardEl.querySelector<HTMLAnchorElement>(
      '.card-title-url-icon'
    );
    expect(iconEl).not.toBeNull();
    expect(iconEl!.getAttribute('href')).toBe('https://example.com');
    expect(iconEl!.getAttribute('aria-label')).toBe('https://example.com');
    expect(iconEl!.target).toBe('_blank');
    expect(cardEl.classList.contains('has-url-icon')).toBe(true);
  });

  it('removes the button and the emptied header when the URL goes', () => {
    const cardEl = buildCard({ urlValue: 'https://example.com' });

    makeRenderer().updateCardContent(cardEl, cardData(), entry, settings());

    expect(cardEl.querySelector('.card-title-url-icon')).toBeNull();
    expect(cardEl.querySelector('.card-title-area')).toBeNull();
    expect(cardEl.classList.contains('has-url-icon')).toBe(false);
    expect(cardEl.classList.contains('has-title-area')).toBe(false);
  });

  it('keeps a header that still holds a title block when the URL goes', () => {
    const cardEl = buildCard({
      urlValue: 'https://example.com',
      title: true,
    });

    makeRenderer().updateCardContent(cardEl, cardData(), entry, settings());

    expect(cardEl.querySelector('.card-title-url-icon')).toBeNull();
    expect(cardEl.querySelector('.card-title-area')).not.toBeNull();
    expect(cardEl.classList.contains('has-title-area')).toBe(true);
  });

  it('creates the header when a titleless card has none', () => {
    const cardEl = buildCard();

    makeRenderer().updateCardContent(
      cardEl,
      cardData('https://example.com'),
      entry,
      settings()
    );

    const headerEl = cardEl.querySelector<HTMLElement>('.card-title-area');
    expect(headerEl).not.toBeNull();
    expect(headerEl!.parentElement!.className).toBe('card-content');
    // Header must be the first child of .card-content, ahead of .card-body
    expect(headerEl!.previousElementSibling).toBeNull();
    expect(headerEl!.querySelector('.card-title-url-icon')).not.toBeNull();
    expect(cardEl.classList.contains('has-title-area')).toBe(true);
    expect(cardEl.classList.contains('has-url-icon')).toBe(true);
  });

  it('refreshes an existing button in place when the URL value changes', () => {
    const cardEl = buildCard({ urlValue: 'https://old.example' });
    const before = cardEl.querySelector<HTMLAnchorElement>(
      '.card-title-url-icon'
    );

    makeRenderer().updateCardContent(
      cardEl,
      cardData('https://new.example'),
      entry,
      settings()
    );

    const after = cardEl.querySelector<HTMLAnchorElement>(
      '.card-title-url-icon'
    );
    expect(after).toBe(before);
    expect(after!.getAttribute('href')).toBe('https://new.example');
    expect(after!.getAttribute('aria-label')).toBe('https://new.example');
    expect(after!.dataset.dynamicViewsUrlValue).toBe('https://new.example');
  });

  // pane-target is deliberately NOT mocked in this describe block — these
  // stub only what openUrlInPane/getOwningLeaf read off `app`, so a real
  // resolveUrlPaneType/openUrlInPane runs end to end.
  it('a click after refresh opens the new URL, not the closed-over original', () => {
    const openUrl = vi.fn();
    const app = {
      workspace: { iterateAllLeaves: vi.fn() },
      internalPlugins: {
        getEnabledPluginById: vi.fn(() => ({
          options: { openExternalURLs: true },
          openUrl,
        })),
      },
    };
    const cardEl = buildCard({ header: true });
    const renderer = new SharedCardRenderer(app as never, {} as never, {
      current: null,
    });

    renderer.updateCardContent(
      cardEl,
      cardData('https://old.example'),
      entry,
      settings()
    );
    renderer.updateCardContent(
      cardEl,
      cardData('https://new.example'),
      entry,
      settings()
    );

    cardEl
      .querySelector('.card-title-url-icon')!
      .dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true })
      );

    expect(openUrl).toHaveBeenCalledWith('https://new.example', 'tab');
  });

  it('leaves a custom-scheme click unprevented and does not reach the Web viewer', () => {
    const getEnabledPluginById = vi.fn();
    const app = {
      workspace: { iterateAllLeaves: vi.fn() },
      internalPlugins: { getEnabledPluginById },
    };
    const cardEl = buildCard({ header: true });

    new SharedCardRenderer(app as never, {} as never, {
      current: null,
    }).updateCardContent(
      cardEl,
      cardData('obsidian://open?vault=Test'),
      entry,
      settings()
    );

    // Read from a listener registered after the plugin's own, then prevented:
    // letting the anchor's default action run has jsdom attempt a real
    // navigation and print an unhandled error into the run output, where a
    // genuine one could hide.
    const iconEl = cardEl.querySelector<HTMLAnchorElement>(
      '.card-title-url-icon'
    )!;
    let prevented: boolean | null = null;
    iconEl.addEventListener('click', (e) => {
      prevented = e.defaultPrevented;
      e.preventDefault();
    });
    iconEl.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );

    expect(prevented).toBe(false);
    expect(getEnabledPluginById).not.toHaveBeenCalled();
  });

  it('a web-URL click reaches openUrlInPane with the resolved pane type', () => {
    const openUrl = vi.fn();
    const app = {
      workspace: { iterateAllLeaves: vi.fn() },
      internalPlugins: {
        getEnabledPluginById: vi.fn(() => ({
          options: { openExternalURLs: true },
          openUrl,
        })),
      },
    };
    const cardEl = buildCard({ header: true });

    new SharedCardRenderer(app as never, {} as never, {
      current: null,
    }).updateCardContent(
      cardEl,
      cardData('https://example.com'),
      entry,
      settings()
    );

    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      altKey: true,
    });
    cardEl.querySelector('.card-title-url-icon')!.dispatchEvent(event);

    expect(openUrl).toHaveBeenCalledWith('https://example.com', 'split');
    expect(event.defaultPrevented).toBe(true);
  });

  // cardPath only surfaces through the button's context menu, which resolves
  // the note the card stands for — not the site the button points at.
  it('resolves the context menu against the card path, not the URL', () => {
    const file = Object.assign(new TFile(), { path: 'Notes/Linked.md' });
    const app = { vault: { getAbstractFileByPath: vi.fn(() => file) } };
    const cardEl = buildCard({ header: true });

    new SharedCardRenderer(app as never, {} as never, {
      current: null,
    }).updateCardContent(
      cardEl,
      {
        path: 'Notes/Linked.md',
        properties: [],
        hasValidUrl: true,
        urlValue: 'https://example.com/page',
      } as unknown as CardData,
      entry,
      settings()
    );

    cardEl
      .querySelector('.card-title-url-icon')!
      .dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      );

    expect(app.vault.getAbstractFileByPath).toHaveBeenCalledWith(
      'Notes/Linked.md'
    );
    expect(vi.mocked(showFileContextMenu).mock.calls[0].slice(1)).toEqual([
      app,
      file,
      'Notes/Linked.md',
      'https://example.com/page',
    ]);
  });
});

describe('getPropertiesRenderedElsewhere', () => {
  type Excludable = Pick<
    ResolvedSettings,
    | 'titleProperty'
    | 'subtitleProperty'
    | 'textPreviewProperty'
    | 'urlProperty'
    | 'imageProperty'
    | 'iconProperty'
  >;

  const settings = (over: Partial<ResolvedSettings> = {}): Excludable => ({
    ...VIEW_DEFAULTS,
    ...over,
  });

  it('excludes the title property', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({ titleProperty: 'note.name' })
    );
    expect(excluded.has('note.name')).toBe(true);
  });

  // readBasesSettings blanks the subtitle whenever the title is empty, so a
  // subtitle reaching here always arrives with a title beside it.
  it('excludes the subtitle property', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({ titleProperty: 'note.name', subtitleProperty: 'note.author' })
    );
    expect([...excluded].sort()).toEqual(['note.author', 'note.name']);
  });

  it('excludes the text preview property', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({ textPreviewProperty: 'note.description' })
    );
    expect(excluded.has('note.description')).toBe(true);
  });

  it('excludes the URL property', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({ urlProperty: 'note.url' })
    );
    expect(excluded.has('note.url')).toBe(true);
  });

  // Supersedes #437, which kept this row on the narrower "renders the property's
  // text" rule. The rule is now "the card consumes the value for something other
  // than a row", which a picture meets.
  it('excludes the image property', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({ imageProperty: 'note.image' })
    );
    expect(excluded.has('note.image')).toBe(true);
  });

  it('excludes the icon property', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({ iconProperty: 'note.icon' })
    );
    expect(excluded.has('note.icon')).toBe(true);
  });

  // One setting names one property. readBasesSettings reduces a hand-edited
  // comma value to its first name, so only that name reaches here — and only
  // that name loses its row, because only it was read.
  it('excludes only the single name a reduced image value carries', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({ imageProperty: 'note.swatch' })
    );
    expect([...excluded]).toEqual(['note.swatch']);
  });

  it('adds nothing for unset properties', () => {
    expect(
      getPropertiesRenderedElsewhere({
        titleProperty: '',
        subtitleProperty: '',
        textPreviewProperty: '',
        urlProperty: '',
        imageProperty: '',
        iconProperty: '',
      }).size
    ).toBe(0);
  });

  it('keeps both when the text preview and URL properties differ', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({
        textPreviewProperty: 'note.description',
        urlProperty: 'note.url',
      })
    );
    expect([...excluded].sort()).toEqual(['note.description', 'note.url']);
  });

  // Smart timestamps substitute the title onto the timestamp being sorted by in
  // readNormalizedSettings, upstream of both this set and the row rewrite. The
  // exclusion therefore has to carry the substituted name — matching the
  // original would let the swapped row repeat the date the title already shows.
  it('excludes a title substituted onto the sorted timestamp, dropping the swapped row', () => {
    // Title configured as the created property, sorting by modified: the title
    // and its matching row both arrive here already rewritten to note.modified.
    const excluded = getPropertiesRenderedElsewhere(
      settings({ titleProperty: 'note.modified' })
    );
    expect(excluded.has('note.modified')).toBe(true);

    const rowsAfterSwap = ['note.modified', 'note.author'];
    expect(rowsAfterSwap.filter((p) => !excluded.has(p))).toEqual([
      'note.author',
    ]);
  });
});

describe('Empty title marker', () => {
  /**
   * Mirrors the title resolution logic from renderCard/updateTitleText.
   * Tests the pure logic without requiring the full render pipeline.
   */
  function resolveTitleDisplay(
    titleProperty: string,
    rawTitle: string,
    basename: string,
    emptyMarker: string
  ): { displayTitle: string; isTitleEmpty: boolean } {
    const titleHasExtension =
      titleProperty === 'file.name' || titleProperty === 'file.fullname';
    const resolvedTitle = titleHasExtension ? basename : rawTitle;
    const isTitleEmpty = !resolvedTitle && !!titleProperty;
    const displayTitle = isTitleEmpty ? emptyMarker : resolvedTitle;
    return { displayTitle, isTitleEmpty };
  }

  it('shows empty marker when titleProperty is set but title is empty', () => {
    const result = resolveTitleDisplay('my-prop', '', 'note.md', '—');
    expect(result.isTitleEmpty).toBe(true);
    expect(result.displayTitle).toBe('—');
  });

  it('shows real title when titleProperty is set and title exists', () => {
    const result = resolveTitleDisplay(
      'my-prop',
      'Hello World',
      'note.md',
      '—'
    );
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('Hello World');
  });

  it('does not show marker when titleProperty is empty string', () => {
    const result = resolveTitleDisplay('', '', 'note.md', '—');
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('');
  });

  it('never shows marker for file.name (basename always exists)', () => {
    const result = resolveTitleDisplay('file.name', '', 'note', '—');
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('note');
  });

  it('never shows marker for file.fullname (basename always exists)', () => {
    const result = resolveTitleDisplay('file.fullname', '', 'note', '—');
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('note');
  });

  it('uses custom empty marker value', () => {
    const result = resolveTitleDisplay('my-prop', '', 'note.md', 'N/A');
    expect(result.isTitleEmpty).toBe(true);
    expect(result.displayTitle).toBe('N/A');
  });

  describe('DOM class toggle', () => {
    it('adds empty-value-marker class when title is empty', () => {
      const el = document.createElement('span');
      el.className = 'card-title-text';
      const { isTitleEmpty } = resolveTitleDisplay(
        'my-prop',
        '',
        'note.md',
        '—'
      );
      el.classList.toggle('empty-value-marker', isTitleEmpty);
      expect(el.classList.contains('empty-value-marker')).toBe(true);
    });

    it('removes empty-value-marker class when title is non-empty', () => {
      const el = document.createElement('span');
      el.className = 'card-title-text empty-value-marker';
      const { isTitleEmpty } = resolveTitleDisplay(
        'my-prop',
        'Title',
        'note.md',
        '—'
      );
      el.classList.toggle('empty-value-marker', isTitleEmpty);
      expect(el.classList.contains('empty-value-marker')).toBe(false);
    });
  });
});

describe('Property newline stripping', () => {
  /**
   * Mirrors the newline-stripping logic from renderPropertyContent.
   * Tests the pure conditional without requiring the full render pipeline.
   */
  function resolvePropertyValue(
    stringValue: string,
    isSubtitle: boolean
  ): string {
    return isSubtitle ? stringValue : stringValue.replace(/\n/g, ' ');
  }

  it('preserves newlines for subtitle properties', () => {
    expect(resolvePropertyValue('Line one\nLine two', true)).toBe(
      'Line one\nLine two'
    );
  });

  it('strips newlines for regular properties', () => {
    expect(resolvePropertyValue('Line one\nLine two', false)).toBe(
      'Line one Line two'
    );
  });

  it('handles multiple newlines in regular properties', () => {
    expect(resolvePropertyValue('A\nB\nC', false)).toBe('A B C');
  });

  it('handles text with no newlines (both paths)', () => {
    expect(resolvePropertyValue('No breaks', true)).toBe('No breaks');
    expect(resolvePropertyValue('No breaks', false)).toBe('No breaks');
  });
});

describe('applyCssOnlySettings — poster display mode re-clip', () => {
  function mockConfig(overrides: Record<string, unknown>) {
    return {
      get: (key: string) => overrides[key],
    } as unknown as BasesViewConfig;
  }

  function makeContainer(...classes: string[]): HTMLElement {
    const container = document.createElement('div');
    container.classList.add(...classes);
    const card = document.createElement('div');
    card.className = 'card image-format-poster has-poster';
    container.appendChild(card);
    document.body.appendChild(container);
    return container;
  }

  beforeEach(() => {
    vi.mocked(getOwnerWindow).mockReturnValue(window);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it('defers re-clip via rAF on fade→overlay switch while static', () => {
    const rAF = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb) => {
        cb(0);
        return 0;
      });
    const container = makeContainer('poster-mode-fade', 'poster-static');

    applyCssOnlySettings(
      mockConfig({
        posterDisplayMode: 'overlay',
        posterInteractToReveal: false,
      }),
      container
    );

    expect(rAF).toHaveBeenCalledTimes(1);
    expect(container.classList.contains('poster-mode-overlay')).toBe(true);
    rAF.mockRestore();
  });

  it('defers re-clip via rAF on overlay→fade switch while static', () => {
    const rAF = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb) => {
        cb(0);
        return 0;
      });
    const container = makeContainer('poster-mode-overlay', 'poster-static');

    applyCssOnlySettings(
      mockConfig({ posterDisplayMode: 'fade', posterInteractToReveal: false }),
      container
    );

    expect(rAF).toHaveBeenCalledTimes(1);
    expect(container.classList.contains('poster-mode-fade')).toBe(true);
    rAF.mockRestore();
  });

  it('does NOT re-clip on first call (prevMode is null)', () => {
    const rAF = vi.spyOn(window, 'requestAnimationFrame');
    const container = makeContainer('poster-static');

    applyCssOnlySettings(
      mockConfig({
        posterDisplayMode: 'overlay',
        posterInteractToReveal: false,
      }),
      container
    );

    expect(rAF).not.toHaveBeenCalled();
    rAF.mockRestore();
  });

  it('does NOT re-clip when mode unchanged', () => {
    const rAF = vi.spyOn(window, 'requestAnimationFrame');
    const container = makeContainer('poster-mode-fade', 'poster-static');

    applyCssOnlySettings(
      mockConfig({ posterDisplayMode: 'fade', posterInteractToReveal: false }),
      container
    );

    expect(rAF).not.toHaveBeenCalled();
    rAF.mockRestore();
  });

  it('does NOT re-clip when not in static mode', () => {
    const rAF = vi.spyOn(window, 'requestAnimationFrame');
    const container = makeContainer('poster-mode-fade');

    applyCssOnlySettings(
      mockConfig({
        posterDisplayMode: 'overlay',
        posterInteractToReveal: true,
      }),
      container
    );

    expect(rAF).not.toHaveBeenCalled();
    rAF.mockRestore();
  });
});

describe('applyCssOnlySettings — class swap gating', () => {
  function mockConfig(overrides: Record<string, unknown>) {
    return {
      get: (key: string) => overrides[key],
    } as unknown as BasesViewConfig;
  }

  beforeEach(() => {
    vi.mocked(getOwnerWindow).mockReturnValue(window);
  });

  it('swaps the poster mode and image fit classes once across identical calls', () => {
    const container = document.createElement('div');
    const config = mockConfig({
      posterDisplayMode: 'overlay',
      imageFit: 'contain',
      posterInteractToReveal: true,
    });

    applyCssOnlySettings(config, container);
    const remove = vi.spyOn(container.classList, 'remove');
    applyCssOnlySettings(config, container);

    expect(remove).not.toHaveBeenCalled();
    expect(container.classList.contains('poster-mode-overlay')).toBe(true);
    expect(container.classList.contains('image-fit-contain')).toBe(true);
    remove.mockRestore();
  });

  it('swaps the tint class once across identical calls', () => {
    const container = document.createElement('div');
    const config = mockConfig({
      tint: 'dark',
      posterInteractToReveal: true,
    });

    applyCssOnlySettings(config, container);
    const remove = vi.spyOn(container.classList, 'remove');
    applyCssOnlySettings(config, container);

    expect(remove).not.toHaveBeenCalled();
    expect(container.classList.contains('tint-dark')).toBe(true);
    remove.mockRestore();
  });

  it('still swaps the tint class when the value changes', () => {
    const container = document.createElement('div');

    applyCssOnlySettings(
      mockConfig({ tint: 'dark', posterInteractToReveal: true }),
      container
    );
    applyCssOnlySettings(
      mockConfig({ tint: 'light', posterInteractToReveal: true }),
      container
    );

    expect(container.classList.contains('tint-light')).toBe(true);
    expect(container.classList.contains('tint-dark')).toBe(false);
  });

  // An unreadable or out-of-enum tint resolves to VIEW_DEFAULTS rather than
  // sticking at whatever the container last carried.
  it('falls back to the default tint class for an invalid value', () => {
    const container = document.createElement('div');

    applyCssOnlySettings(
      mockConfig({ tint: 'dark', posterInteractToReveal: true }),
      container
    );
    applyCssOnlySettings(
      mockConfig({ tint: 'match', posterInteractToReveal: true }),
      container
    );

    expect(container.classList.contains('tint-adapt')).toBe(true);
    expect(container.classList.contains('tint-dark')).toBe(false);
  });

  it('still swaps when the value changes', () => {
    const container = document.createElement('div');

    applyCssOnlySettings(
      mockConfig({
        posterDisplayMode: 'fade',
        imageFit: 'crop',
        posterInteractToReveal: true,
      }),
      container
    );
    applyCssOnlySettings(
      mockConfig({
        posterDisplayMode: 'overlay',
        imageFit: 'contain',
        posterInteractToReveal: true,
      }),
      container
    );

    expect(container.classList.contains('poster-mode-overlay')).toBe(true);
    expect(container.classList.contains('poster-mode-fade')).toBe(false);
    expect(container.classList.contains('image-fit-contain')).toBe(true);
    expect(container.classList.contains('image-fit-crop')).toBe(false);
  });
});

describe('applyCssOnlySettings — text preview re-clip gating', () => {
  function mockConfig(textPreviewLines: number, isStatic = true) {
    const values: Record<string, unknown> = {
      textPreviewLines,
      posterDisplayMode: 'fade',
      imageFit: 'crop',
      posterInteractToReveal: !isStatic,
    };
    return { get: (key: string) => values[key] } as unknown as BasesViewConfig;
  }

  function makeStaticContainer(): HTMLElement {
    const container = document.createElement('div');
    container.classList.add('poster-static');
    const card = document.createElement('div');
    card.className = 'card image-format-poster has-poster';
    container.appendChild(card);
    return container;
  }

  beforeEach(() => {
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();
  });

  it('re-clips once when the line count is unchanged', () => {
    const container = makeStaticContainer();

    applyCssOnlySettings(mockConfig(5), container);
    applyCssOnlySettings(mockConfig(5), container);
    applyCssOnlySettings(mockConfig(5), container);

    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledTimes(1);
  });

  it('re-clips again when the line count changes', () => {
    const container = makeStaticContainer();

    applyCssOnlySettings(mockConfig(5), container);
    applyCssOnlySettings(mockConfig(6), container);

    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledTimes(2);
  });

  // The value is recorded outside the poster-static branch, so entering static
  // mode runs only the mode-transition batch, not a second line-count batch.
  it('records the line count while not static', () => {
    const container = makeStaticContainer();
    container.classList.remove('poster-static');

    applyCssOnlySettings(mockConfig(5, false), container);
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();

    applyCssOnlySettings(mockConfig(5, true), container);

    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledTimes(1);
  });
});

describe('applyViewContainerStyles — card gap variable', () => {
  beforeEach(() => {
    vi.mocked(clearStyleSettingsCache).mockClear();
  });

  afterEach(() => {
    Platform.isPhone = false;
  });

  it('writes the desktop variable when not on a phone', () => {
    const container = document.createElement('div');

    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));

    expect(
      container.style.getPropertyValue('--dynamic-views-card-spacing-desktop')
    ).toBe('20px');
    expect(
      container.style.getPropertyValue('--dynamic-views-card-spacing-phone')
    ).toBe('');
    expect(clearStyleSettingsCache).toHaveBeenCalledTimes(1);
  });

  it('writes the phone variable on a phone', () => {
    Platform.isPhone = true;
    const container = document.createElement('div');

    applyViewContainerStyles(container, viewSettings());

    expect(
      container.style.getPropertyValue('--dynamic-views-card-spacing-phone')
    ).toBe('6px');
    expect(
      container.style.getPropertyValue('--dynamic-views-card-spacing-desktop')
    ).toBe('');
    expect(clearStyleSettingsCache).toHaveBeenCalledTimes(1);
  });

  it('writes once and clears the cache once when the gap is unchanged', () => {
    const container = document.createElement('div');
    const setProperty = vi.spyOn(container.style, 'setProperty');

    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));
    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));

    const gapWrites = setProperty.mock.calls.filter(
      ([name]) => name === '--dynamic-views-card-spacing-desktop'
    );
    expect(gapWrites).toHaveLength(1);
    expect(clearStyleSettingsCache).toHaveBeenCalledTimes(1);
    setProperty.mockRestore();
  });
});

describe('applyViewContainerStyles — subtitle scroll derivation', () => {
  const SCROLL_BODY_CLASS = 'dynamic-views-subtitle-overflow-scroll';

  const settings = (subtitleLines: number) =>
    ({ ...VIEW_DEFAULTS, subtitleLines }) as ResolvedSettings;

  afterEach(() => {
    document.body.classList.remove(SCROLL_BODY_CLASS);
  });

  /** Returns whether the scroll class landed, for the four-cell truth table below. */
  const applyWith = (
    subtitleLines: number,
    bodyClass: boolean
  ): HTMLElement => {
    document.body.classList.toggle(SCROLL_BODY_CLASS, bodyClass);
    const container = document.createElement('div');
    applyViewContainerStyles(container, settings(subtitleLines));
    return container;
  };

  it('scrolls a single-line subtitle while the body class is set', () => {
    expect(applyWith(1, true).classList.contains('subtitle-scroll')).toBe(true);
  });

  it('does not scroll a single-line subtitle without the body class', () => {
    expect(applyWith(1, false).classList.contains('subtitle-scroll')).toBe(
      false
    );
  });

  // A wrapped subtitle has nothing to scroll, so the wrap rules must stay live.
  it('does not scroll a multi-line subtitle even with the body class', () => {
    expect(applyWith(2, true).classList.contains('subtitle-scroll')).toBe(
      false
    );
  });

  it('does not scroll a multi-line subtitle without the body class', () => {
    expect(applyWith(2, false).classList.contains('subtitle-scroll')).toBe(
      false
    );
  });

  it('writes the subtitle line count regardless of the scroll mode', () => {
    expect(
      applyWith(1, true).style.getPropertyValue(
        '--dynamic-views-subtitle-lines'
      )
    ).toBe('1');
    expect(
      applyWith(3, false).style.getPropertyValue(
        '--dynamic-views-subtitle-lines'
      )
    ).toBe('3');
  });
});

describe('applyViewContainerStyles — view padding override', () => {
  // Must stay a PLAIN length: Masonry feeds it to overflow-clip-margin, which
  // rejects calc()/max() and computes 0, clipping card shadows at the container
  // edge. jsdom reports no value for the chrome inset token, so
  // these exercise the DEFAULT_CHROME_INSET fallback path — the runtime checks
  // cover resolution against the real token.
  it('writes the gap onto the scroll element as a plain length', () => {
    const { scrollEl, container } = mountView();

    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));

    expect(scrollEl.style.getPropertyValue('--bases-view-padding')).toBe(
      '20px'
    );
  });

  // Gaps below the floor are the reason it exists — the slider reaches 0, which
  // would otherwise put the cards flush against the pane edge.
  it.each([0, 6, 8])('floors a %ipx gap at the chrome inset', (gap) => {
    const { scrollEl, container } = mountView();

    applyViewContainerStyles(container, viewSettings({ cardGap: gap }));

    expect(scrollEl.style.getPropertyValue('--bases-view-padding')).toBe(
      '12px'
    );
  });

  it('never writes a calc() or max() expression', () => {
    const { scrollEl, container } = mountView();

    for (const gap of [0, 8, 12, 64]) {
      applyViewContainerStyles(container, viewSettings({ cardGap: gap }));
      const written = scrollEl.style.getPropertyValue('--bases-view-padding');
      expect(written).toMatch(/^\d+(\.\d+)?px$/);
    }
  });

  // The element outlives the view, so a stale marker would make the next view
  // skip the write entirely and inherit whatever padding was left behind.
  it('clears the gap guard on teardown so a reused scroll element re-writes', () => {
    const { scrollEl, container } = mountView();
    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));
    expect(scrollEl.dataset.dynamicViewsGap).toBe('20px');

    clearViewContainerStyles(container);
    expect(scrollEl.dataset.dynamicViewsGap).toBeUndefined();

    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));
    expect(scrollEl.style.getPropertyValue('--bases-view-padding')).toBe(
      '20px'
    );
  });

  it('skips the write inside an embed', () => {
    const embed = document.createElement('div');
    embed.className = 'bases-embed';
    const { scrollEl, container } = mountView();
    embed.appendChild(scrollEl);

    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));

    expect(scrollEl.style.getPropertyValue('--bases-view-padding')).toBe('');
  });

  // .bases-view outlives the view — a leftover override becomes the next view
  // type's padding, so teardown must release it.
  it('releases the override on teardown', () => {
    const { scrollEl, container } = mountView();
    applyViewContainerStyles(container, viewSettings({ cardGap: 20 }));

    clearViewContainerStyles(container);

    expect(scrollEl.style.getPropertyValue('--bases-view-padding')).toBe('');
  });

  it('is a no-op when the container has no scroll element', () => {
    const container = document.createElement('div');

    expect(() => clearViewContainerStyles(container)).not.toThrow();
  });
});

describe('renderLink — context menu arguments', () => {
  /** renderLink is private; nothing public reaches it without the whole property pipeline. */
  type LinkRenderer = {
    renderLink: (
      container: HTMLElement,
      link: ParsedLink,
      sourcePath: string,
      signal?: AbortSignal
    ) => void;
  };

  const SOURCE_PATH = 'Notes/Source.md';

  /** The note a wikilink points AT — deliberately not the note the link sits in. */
  const linkedFile = Object.assign(new TFile(), {
    path: 'Folder/Linked Note.md',
  });
  /** The note the link sits IN, which is what an external link's menu acts on. */
  const sourceFile = Object.assign(new TFile(), { path: SOURCE_PATH });

  const app = {
    metadataCache: { getFirstLinkpathDest: vi.fn(() => linkedFile) },
    vault: { getAbstractFileByPath: vi.fn(() => sourceFile) },
    workspace: { trigger: vi.fn() },
    dragManager: { dragLink: vi.fn(), onDragStart: vi.fn() },
  };

  const renderLink = (link: ParsedLink, container: HTMLElement) =>
    (
      new SharedCardRenderer(app as never, {} as never, {
        current: null,
      }) as unknown as LinkRenderer
    ).renderLink(container, link, SOURCE_PATH);

  let container: HTMLElement;

  beforeEach(() => {
    vi.mocked(showFileContextMenu).mockClear();
    container = document.createElement('div');
  });

  function contextMenu(el: Element): void {
    el.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    );
  }

  // A linktext carries no extension, and the path argument reaches
  // openWithDefaultApp() — passing link.url there resolves to nothing.
  it('forwards the resolved vault path for an internal link, not the linktext', () => {
    renderLink(
      {
        type: 'internal',
        url: 'Linked Note',
        caption: 'Linked Note',
        isEmbed: false,
        isWebUrl: false,
      },
      container
    );

    contextMenu(container.querySelector('a.internal-link')!);

    expect(vi.mocked(showFileContextMenu).mock.calls[0].slice(1)).toEqual([
      app,
      linkedFile,
      linkedFile.path,
    ]);
  });

  // The external link's menu acts on the note the link is written in, and the
  // URL rides along as the fifth argument — the opposite of the internal case.
  it('forwards the source path plus the URL for an external link', () => {
    renderLink(
      {
        type: 'external',
        url: 'https://example.com/page',
        caption: 'Example',
        isEmbed: false,
        isWebUrl: true,
      },
      container
    );

    contextMenu(container.querySelector('a.external-link')!);

    expect(app.vault.getAbstractFileByPath).toHaveBeenCalledWith(SOURCE_PATH);
    expect(vi.mocked(showFileContextMenu).mock.calls[0].slice(1)).toEqual([
      app,
      sourceFile,
      SOURCE_PATH,
      'https://example.com/page',
    ]);
  });
});

describe('renderCard — titleless open-on-title fallback', () => {
  /** Only `file.basename` is read, and only when the title property carries an extension. */
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  /** Every handler that would touch these is bound but never fired. */
  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const makeRenderer = () =>
    new SharedCardRenderer(app as never, {} as never, { current: null });

  const cardData = (title?: string) =>
    ({ path: 'Note.md', title, properties: [] }) as unknown as CardData;

  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({ ...VIEW_DEFAULTS, openOnTitle: false, ...over }) as ResolvedSettings;

  let container: HTMLElement;

  beforeEach(() => {
    // renderCard reads ResizeObserver off the card's own window — jsdom has none.
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('opens on the card when open-on-title has no title to bind to', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData(),
      entry,
      settings({ openOnTitle: true, titleProperty: '' })
    );

    expect(el.querySelector('.card-title')).toBeNull();
    expect(el.classList.contains('clickable-card')).toBe(true);
    expect(el.getAttribute('draggable')).toBe('true');
  });

  it('leaves a titled card bound to its title', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData('Some title'),
      entry,
      settings({ openOnTitle: true, titleProperty: 'note.title' })
    );

    expect(el.querySelector('a.card-title-text')).not.toBeNull();
    expect(el.classList.contains('clickable-card')).toBe(false);
    expect(el.getAttribute('draggable')).toBeNull();
  });

  // The empty-value marker is itself the link, so the card must not take over.
  it('leaves a card whose title property resolves to the empty marker bound to its title', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData(),
      entry,
      settings({ openOnTitle: true, titleProperty: 'note.title' })
    );

    const link = el.querySelector('a.card-title-text');
    expect(link).not.toBeNull();
    expect(link!.classList.contains('empty-value-marker')).toBe(true);
    expect(el.classList.contains('clickable-card')).toBe(false);
  });

  it('leaves open-on-card untouched when there is no title', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData(),
      entry,
      settings({ openOnTitle: false, titleProperty: '' })
    );

    expect(el.classList.contains('clickable-card')).toBe(true);
  });
});

describe('per-card colour overrides', () => {
  const TITLE_VAR = '--dynamic-views-title-color-property';
  const CARD_VAR = '--dynamic-views-card-background-property';

  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const makeRenderer = () =>
    new SharedCardRenderer(app as never, {} as never, { current: null });

  const cardData = (colorOverrides?: Record<string, string>): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [],
      colorOverrides,
    }) as unknown as CardData;

  const settings = (): ResolvedSettings =>
    ({ ...VIEW_DEFAULTS }) as ResolvedSettings;

  /** Card shaped like the render path leaves it, for the surgical-update path. */
  function buildCard(): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const contentEl = document.createElement('div');
    contentEl.className = 'card-content';
    cardEl.appendChild(contentEl);
    const bodyEl = document.createElement('div');
    bodyEl.className = 'card-body';
    contentEl.appendChild(bodyEl);
    return cardEl;
  }

  let container: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('renderCard writes every override it is given', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ [TITLE_VAR]: '#ff0000', [CARD_VAR]: 'rebeccapurple' }),
      entry,
      settings()
    );

    expect(el.style.getPropertyValue(TITLE_VAR)).toBe('#ff0000');
    expect(el.style.getPropertyValue(CARD_VAR)).toBe('rebeccapurple');
  });

  it('renderCard writes nothing when the card carries no overrides', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData(),
      entry,
      settings()
    );

    expect(el.style.getPropertyValue(TITLE_VAR)).toBe('');
    expect(el.style.getPropertyValue(CARD_VAR)).toBe('');
  });

  it('updateCardContent writes the override on a reused card', () => {
    const cardEl = buildCard();

    makeRenderer().updateCardContent(
      cardEl,
      cardData({ [TITLE_VAR]: '#00ff00' }),
      entry,
      settings()
    );

    expect(cardEl.style.getPropertyValue(TITLE_VAR)).toBe('#00ff00');
  });

  // The element outlives the data, so a variable the new data drops has to go.
  it('updateCardContent clears an override the new data no longer carries', () => {
    const cardEl = buildCard();
    cardEl.style.setProperty(TITLE_VAR, '#00ff00');
    cardEl.style.setProperty(CARD_VAR, '#0000ff');

    makeRenderer().updateCardContent(
      cardEl,
      cardData({ [TITLE_VAR]: '#123456' }),
      entry,
      settings()
    );

    expect(cardEl.style.getPropertyValue(TITLE_VAR)).toBe('#123456');
    expect(cardEl.style.getPropertyValue(CARD_VAR)).toBe('');
  });

  it('updateCardContent clears every override when the new data carries none', () => {
    const cardEl = buildCard();
    cardEl.style.setProperty(TITLE_VAR, '#00ff00');

    makeRenderer().updateCardContent(cardEl, cardData(), entry, settings());

    expect(cardEl.style.getPropertyValue(TITLE_VAR)).toBe('');
  });
});

describe('renderCard — colour cover', () => {
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      imageColor: 'red',
      properties: [],
    }) as unknown as CardData;

  const settings = () =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat: 'cover',
      imagePosition: 'top',
      imageProperty: 'note.swatch',
    }) as ResolvedSettings;

  let container: HTMLElement;
  let cardEl: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');

    container = document.createElement('div');
    document.body.appendChild(container);

    cardEl = new SharedCardRenderer(app as never, {} as never, {
      current: null,
    }).renderCard(container, cardData(), entry, settings()).el;
  });

  afterEach(() => {
    container.remove();
  });

  // Without a known ratio the Grid cover-bottom and Masonry contain rules
  // collapse the cover to zero height — nothing ever loads to measure it
  it('declares the ratio up front', () => {
    expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
      'var(--dynamic-views-image-aspect-ratio, 1)'
    );
  });

  it('builds a marked cover carrying the colour', () => {
    const coverEl = cardEl.querySelector<HTMLElement>('.card-cover');

    expect(coverEl).not.toBeNull();
    expect(coverEl!.classList.contains('image-color')).toBe(true);
    expect(coverEl!.style.getPropertyValue('--dynamic-views-image-color')).toBe(
      'red'
    );
    expect(cardEl.classList.contains('has-cover')).toBe(true);
  });

  it('builds no image and no placeholder', () => {
    expect(cardEl.querySelector('img')).toBeNull();
    expect(cardEl.querySelector('.dynamic-views-image-embed')).toBeNull();
    expect(cardEl.querySelector('.card-cover-placeholder')).toBeNull();
    expect(cardEl.classList.contains('has-cover-placeholder')).toBe(false);
  });
});

describe('renderCard — icon cover', () => {
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      imageIcon: 'lucide-mails',
      properties: [],
    }) as unknown as CardData;

  const settings = () =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat: 'cover',
      imagePosition: 'top',
      imageProperty: 'note.swatch',
    }) as ResolvedSettings;

  let container: HTMLElement;
  let cardEl: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');

    container = document.createElement('div');
    document.body.appendChild(container);

    cardEl = new SharedCardRenderer(app as never, {} as never, {
      current: null,
    }).renderCard(container, cardData(), entry, settings()).el;
  });

  afterEach(() => {
    container.remove();
  });

  // Same reason as the colour cover: nothing ever loads to measure the box
  it('declares the ratio up front', () => {
    expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
      'var(--dynamic-views-image-aspect-ratio, 1)'
    );
  });

  it('builds a marked cover carrying the glyph', () => {
    const coverEl = cardEl.querySelector<HTMLElement>('.card-cover');

    expect(coverEl).not.toBeNull();
    expect(coverEl!.classList.contains('image-icon')).toBe(true);
    // The mock setIcon records the id it was handed rather than building an SVG
    expect(coverEl!.getAttribute('data-icon')).toBe('lucide-mails');
    expect(cardEl.classList.contains('has-cover')).toBe(true);
  });

  // The forced-tint text overrides key on the card, and :has() is barred here
  it('marks the card so forced tints can exclude it', () => {
    expect(cardEl.classList.contains('has-image-icon')).toBe(true);
  });

  it('builds no image and no placeholder', () => {
    expect(cardEl.querySelector('img')).toBeNull();
    expect(cardEl.querySelector('.dynamic-views-image-embed')).toBeNull();
    expect(cardEl.querySelector('.card-cover-placeholder')).toBeNull();
    expect(cardEl.classList.contains('has-cover-placeholder')).toBe(false);
  });
});

describe('applyViewContainerStyles — embedded height cap', () => {
  it.each([
    ['internal-embed bases-embed'],
    ['block-language-base bases-embed'],
  ])('caps the scroller inside %s', (embedClass) => {
    const { container, scrollEl } = mountView({ embedClass });

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    expect(scrollEl.style.maxHeight).toBe('520px');
  });

  it('leaves a standalone view uncapped', () => {
    const { container, scrollEl } = mountView();

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    expect(scrollEl.style.maxHeight).toBe('');
  });

  // The element outlives the view, so a cap left from an embed would silently
  // shorten whatever renders next.
  it('releases a stale cap when the view is no longer embedded', () => {
    const { container, scrollEl } = mountView();
    scrollEl.style.maxHeight = '300px';

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    expect(scrollEl.style.maxHeight).toBe('');
  });

  it('clears the cap at teardown', () => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    clearViewContainerStyles(container);

    expect(scrollEl.style.maxHeight).toBe('');
  });

  // 0 is the "no cap" sentinel an empty field parses to, not a zero-height
  // embed — an embed that drops back to it must lose the cap the previous
  // render wrote.
  it('clears the cap when an embedded view returns to the no-limit position', () => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 400 }));
    expect(scrollEl.style.maxHeight).toBe('400px');

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 0 }));

    expect(scrollEl.style.maxHeight).toBe('');
  });
});

describe('applyViewContainerStyles — colour settings', () => {
  it('writes the preset classes on the container', () => {
    const { container } = mountView();

    applyViewContainerStyles(
      container,
      viewSettings({ titleColor: 'blue', cardShadowDepth: 'soft' })
    );

    expect(container.classList.contains('dynamic-views-title-color-blue')).toBe(
      true
    );
    expect(container.classList.contains('dynamic-views-card-shadow-soft')).toBe(
      true
    );
  });

  it('writes the view background on the scroller, not the container', () => {
    const { container, scrollEl } = mountView();

    applyViewContainerStyles(
      container,
      viewSettings({ viewBackground: 'nord' })
    );

    expect(
      scrollEl.classList.contains('dynamic-views-view-background-nord')
    ).toBe(true);
    expect(
      container.classList.contains('dynamic-views-view-background-nord')
    ).toBe(false);
  });

  it('releases the view background at teardown', () => {
    const { container, scrollEl } = mountView();
    applyViewContainerStyles(
      container,
      viewSettings({
        viewBackground: 'custom',
        viewBackgroundCustom: '#123456',
      })
    );

    clearViewContainerStyles(container);

    expect(scrollEl.className).toBe('bases-view');
    expect(
      scrollEl.style.getPropertyValue('--dynamic-views-view-background-custom')
    ).toBe('');
  });
});

describe('applyCssOnlySettings — colour fast path', () => {
  /** Colour reads bail unless the paired custom key is a string too, so every `*Custom` answers ''. */
  function mockConfig(overrides: Record<string, unknown>) {
    return {
      get: (key: string) =>
        key in overrides
          ? overrides[key]
          : key.endsWith('Custom')
            ? ''
            : undefined,
    } as unknown as BasesViewConfig;
  }

  beforeEach(() => {
    vi.mocked(getOwnerWindow).mockReturnValue(window);
  });

  it('writes a raw preset onto the container and the background onto the scroller', () => {
    const { container, scrollEl } = mountView();

    applyCssOnlySettings(
      mockConfig({ titleColor: 'blue', viewBackground: 'nord' }),
      container
    );

    expect(container.classList.contains('dynamic-views-title-color-blue')).toBe(
      true
    );
    expect(
      scrollEl.classList.contains('dynamic-views-view-background-nord')
    ).toBe(true);
  });

  // Obsidian fires duplicate onDataUpdated() calls whose config reads come back
  // empty. Substituting the default there would flash it.
  it('leaves the previous class in place when the value is absent', () => {
    const { container } = mountView();
    applyCssOnlySettings(mockConfig({ titleColor: 'blue' }), container);

    applyCssOnlySettings(mockConfig({}), container);

    expect(container.classList.contains('dynamic-views-title-color-blue')).toBe(
      true
    );
  });

  // A hand-edited .base file can carry anything. A value with a space threw
  // InvalidCharacterError out of classList.add, synchronously inside
  // onDataUpdated and before the render was queued — so the render never ran,
  // cleanUpBaseFile never repaired the value, and the view stayed blank.
  it('ignores a value classList cannot accept instead of throwing', () => {
    const { container } = mountView();
    applyCssOnlySettings(mockConfig({ titleColor: 'blue' }), container);

    expect(() =>
      applyCssOnlySettings(mockConfig({ titleColor: 'light blue' }), container)
    ).not.toThrow();
    expect(container.classList.contains('dynamic-views-title-color-blue')).toBe(
      true
    );
  });

  it('leaves no stray class for a value outside the option list', () => {
    const { container } = mountView();

    applyCssOnlySettings(mockConfig({ titleColor: 'chartreuse' }), container);

    expect(
      [...container.classList].some((cls) =>
        cls.startsWith('dynamic-views-title-color-')
      )
    ).toBe(false);
  });
});

describe('applyViewContainerStyles — embed wrapper writes', () => {
  // The wrapper carries nothing identifying the view type, and the drag-drop
  // overlay painted on it needs the chrome height to stay off the toolbar.
  it('marks the wrapper and writes the chrome offset', () => {
    const { container, embedEl } = mountView({ embedClass: EMBED_WRAPPER });

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 400 }));

    expect(embedEl!.classList.contains('dynamic-views-embed')).toBe(true);
    expect(
      embedEl!.style.getPropertyValue('--dynamic-views-embed-chrome')
    ).toBe('0px');
  });

  // The wrapper is Obsidian-owned and outlives the view.
  it('releases both wrapper writes at teardown', () => {
    const { container, embedEl } = mountView({ embedClass: EMBED_WRAPPER });
    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 400 }));

    clearViewContainerStyles(container);

    expect(embedEl!.classList.contains('dynamic-views-embed')).toBe(false);
    expect(
      embedEl!.style.getPropertyValue('--dynamic-views-embed-chrome')
    ).toBe('');
  });
});

describe('renderCard — open-on-title precise hover and click', () => {
  const entry = { file: { basename: 'Note' } } as unknown as BasesEntry;
  const openLinkText = vi.fn();
  const trigger = vi.fn();
  const app = {
    isMobile: false,
    workspace: { trigger, openLinkText },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  /** jsdom lays nothing out: hand both measurements one rect covering (10,10). */
  const INK_RECT = {
    left: 0,
    top: 0,
    right: 100,
    bottom: 20,
    width: 100,
    height: 20,
  };

  let container: HTMLElement;
  let realRangeRects: unknown;
  let realElementRect: unknown;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');

    realRangeRects = Range.prototype.getClientRects;
    realElementRect = Element.prototype.getBoundingClientRect;
    (Range.prototype as unknown as { getClientRects: unknown }).getClientRects =
      () => [INK_RECT];
    (
      Element.prototype as unknown as { getBoundingClientRect: unknown }
    ).getBoundingClientRect = () => INK_RECT;

    container = document.createElement('div');
    document.body.appendChild(container);
    app.isMobile = false;
    openLinkText.mockClear();
    trigger.mockClear();
  });

  afterEach(() => {
    (Range.prototype as unknown as { getClientRects: unknown }).getClientRects =
      realRangeRects;
    (
      Element.prototype as unknown as { getBoundingClientRect: unknown }
    ).getBoundingClientRect = realElementRect;
    container.remove();
  });

  function renderTitleLink(): HTMLElement {
    const { el } = new SharedCardRenderer(app as never, {} as never, {
      current: null,
    }).renderCard(
      container,
      { path: 'Note.md', title: 'Some title', properties: [] } as never,
      entry,
      {
        ...VIEW_DEFAULTS,
        openOnTitle: true,
        titleProperty: 'note.title',
      } as ResolvedSettings
    );
    return el.querySelector<HTMLElement>('a.card-title-text')!;
  }

  function hoverThenClickTitle(): void {
    const link = renderTitleLink();
    link.dispatchEvent(
      new MouseEvent('mouseenter', { clientX: 10, clientY: 10 })
    );
    link.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: 10,
        clientY: 10,
      })
    );
  }

  const hoverLinkCount = (): number =>
    trigger.mock.calls.filter((args) => args[0] === 'hover-link').length;

  it('opens the note on an ink-rect click when the pointer can hover', () => {
    vi.mocked(canHover).mockReturnValue(true);

    hoverThenClickTitle();

    expect(openLinkText).toHaveBeenCalledTimes(1);
  });

  // inkRects is filled only by the hover block's listeners, so a click gate that
  // outlives the hover gate can never register a hit. That is a touch-only
  // Windows or Linux desktop, where isMobile is false and canHover is not.
  it('still opens the note on a machine with no hover-capable pointer', () => {
    vi.mocked(canHover).mockReturnValue(false);

    hoverThenClickTitle();

    expect(openLinkText).toHaveBeenCalledTimes(1);
  });

  // An iPad with a trackpad is isMobile AND hover-capable. Gating the plain
  // full-box preview listener on the device attached it alongside the precise
  // one, so hovering the text fired the preview twice with two different hover
  // parents — and hovering beside a short title fired it at all.
  it('fires the page preview once on a hover-capable tablet', () => {
    vi.mocked(canHover).mockReturnValue(true);
    app.isMobile = true;

    renderTitleLink().dispatchEvent(
      new MouseEvent('mouseenter', { clientX: 10, clientY: 10 })
    );

    expect(hoverLinkCount()).toBe(1);
  });
});

describe('title icon', () => {
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const makeRenderer = () =>
    new SharedCardRenderer(app as never, {} as never, { current: null });

  const cardData = (icon?: string, path = 'Note.md'): CardData =>
    ({ path, title: 'Note', icon, properties: [] }) as unknown as CardData;

  // Pinned rather than inherited from VIEW_DEFAULTS: this block is about the
  // glyph that renders inside the title line, which is `title` alone. Every
  // other position promotes it into a row and these assertions would be testing
  // the wrong element.
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openOnTitle: false,
      titleProperty: 'note.title',
      iconPosition: 'title',
      ...over,
    }) as ResolvedSettings;

  /** Card shaped like the render path leaves it, for the surgical-update path. */
  function buildCard(iconId?: string, isCustom = false): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const titleEl = document.createElement('div');
    titleEl.className = 'card-title';
    const textEl = document.createElement('span');
    textEl.className = 'card-title-text';
    if (iconId) {
      const iconEl = document.createElement('span');
      iconEl.className = isCustom
        ? 'card-title-icon is-custom'
        : 'card-title-icon';
      iconEl.setAttribute('data-icon', iconId);
      textEl.appendChild(iconEl);
    }
    textEl.appendChild(document.createTextNode('Note'));
    titleEl.appendChild(textEl);
    cardEl.appendChild(titleEl);
    return cardEl;
  }

  let container: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');
    vi.mocked(getFileTypeIcon).mockReturnValue(null);

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  const iconOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('.card-title-icon');

  it('renders the resolved icon in place of the file-type icon', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = makeRenderer().renderCard(
      container,
      cardData('lucide-mails', 'Note.png'),
      entry,
      settings()
    );

    const icons = el.querySelectorAll('.card-title-icon');
    expect(icons).toHaveLength(1);
    expect(iconOf(el)!.getAttribute('data-icon')).toBe('lucide-mails');
    expect(iconOf(el)!.classList.contains('is-custom')).toBe(true);
  });

  it('marks a file-type icon as not custom', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = makeRenderer().renderCard(
      container,
      cardData(undefined, 'Note.png'),
      entry,
      settings()
    );

    expect(iconOf(el)!.getAttribute('data-icon')).toBe('image');
    expect(iconOf(el)!.classList.contains('is-custom')).toBe(false);
  });

  // An unresolved name must leave no span: an empty one still carries its
  // margin, showing as a phantom gap before the title.
  it('builds no span when nothing resolves', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData(),
      entry,
      settings()
    );

    expect(iconOf(el)).toBeNull();
  });

  it('renders the icon inside the link when open-on-title is on', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData('lucide-mails'),
      entry,
      settings({ openOnTitle: true })
    );

    expect(
      el.querySelector('a.card-title-text .card-title-icon')
    ).not.toBeNull();
  });

  it('updateCardContent swaps the icon on a reused card', () => {
    const cardEl = buildCard('lucide-mails', true);

    makeRenderer().updateCardContent(
      cardEl,
      cardData('lucide-star'),
      entry,
      settings()
    );

    expect(iconOf(cardEl)!.getAttribute('data-icon')).toBe('lucide-star');
    expect(iconOf(cardEl)!.classList.contains('is-custom')).toBe(true);
  });

  it('updateCardContent adds an icon the card did not have', () => {
    const cardEl = buildCard();

    makeRenderer().updateCardContent(
      cardEl,
      cardData('lucide-mails'),
      entry,
      settings()
    );

    // First child, not merely present: the build order is icon, ext, text.
    const textEl = cardEl.querySelector('.card-title-text')!;
    expect(
      textEl.firstElementChild!.classList.contains('card-title-icon')
    ).toBe(true);
    expect(iconOf(cardEl)!.getAttribute('data-icon')).toBe('lucide-mails');
  });

  it('updateCardContent removes the icon when nothing resolves', () => {
    const cardEl = buildCard('lucide-mails', true);

    makeRenderer().updateCardContent(cardEl, cardData(), entry, settings());

    expect(iconOf(cardEl)).toBeNull();
  });

  // Clearing the icon property of a non-Markdown file falls back to its
  // file-type icon, not to no icon at all.
  it('updateCardContent falls back to the file-type icon', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');
    const cardEl = buildCard('lucide-mails', true);

    makeRenderer().updateCardContent(
      cardEl,
      cardData(undefined, 'Note.png'),
      entry,
      settings()
    );

    expect(iconOf(cardEl)!.getAttribute('data-icon')).toBe('image');
    expect(iconOf(cardEl)!.classList.contains('is-custom')).toBe(false);
  });
});

describe('renderCard — promoted marker slot', () => {
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const makeRenderer = () =>
    new SharedCardRenderer(app as never, {} as never, { current: null });

  const cardData = (over: Partial<CardData> = {}): CardData =>
    ({ path: 'Note.md', properties: [], ...over }) as unknown as CardData;

  /** An empty title property is the titleless state the slot keys on. */
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openOnTitle: false,
      titleProperty: '',
      ...over,
    }) as ResolvedSettings;

  let container: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');
    vi.mocked(getFileTypeIcon).mockReturnValue(null);
    vi.mocked(getFileExtInfo).mockReturnValue(null);
    vi.mocked(getFileTypeIndicatorMode).mockReturnValue('none');

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  const rowOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>(
      '.card-title-area > .card-title-block > .card-title-markers'
    );

  it('promotes an Icon property glyph into a marker row', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails' }),
      entry,
      settings()
    );

    const row = rowOf(el);
    expect(row).not.toBeNull();
    expect(el.querySelector('.card-title')).toBeNull();
    const iconEl = row!.querySelector('.card-title-icon');
    expect(iconEl).not.toBeNull();
    expect(iconEl!.classList.contains('is-custom')).toBe(true);
  });

  it('promotes an Icon property emoji instead of a glyph', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ emoji: '🎉' }),
      entry,
      settings()
    );

    const row = rowOf(el);
    expect(row!.querySelector('.card-title-emoji')!.textContent).toBe('🎉');
    expect(row!.querySelector('.card-title-icon')).toBeNull();
  });

  // No marker resolves, so a header here would be a phantom gap.
  it('builds no header for a titleless Markdown card with nothing to show', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData(),
      entry,
      settings()
    );

    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  // The position setting governs an Icon property glyph only. A file-type glyph
  // never promotes, so a titleless card carrying nothing else must build no row
  // — and no empty header to hold one, which is what has-title-block gates.
  it('builds no row for a file-type glyph in Icon mode', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');
    vi.mocked(getFileTypeIndicatorMode).mockReturnValue('icon');

    const { el } = makeRenderer().renderCard(
      container,
      cardData({ path: 'Note.png' }),
      entry,
      settings()
    );

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(el.querySelector('.card-title-area')).toBeNull();
    expect(el.classList.contains('has-title-block')).toBe(false);
  });

  // A property glyph on the same card still promotes — the two are decoupled.
  it('promotes a property glyph while a file-type glyph is available', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');
    vi.mocked(getFileTypeIndicatorMode).mockReturnValue('icon');

    const { el } = makeRenderer().renderCard(
      container,
      cardData({ path: 'Note.png', icon: 'lucide-mails' }),
      entry,
      settings()
    );

    const iconEl = rowOf(el)!.querySelector('.card-title-icon');
    expect(iconEl).not.toBeNull();
    expect(iconEl!.classList.contains('is-custom')).toBe(true);
  });

  // The badge never promotes: it annotates a filename, and a titleless card has
  // no filename for it to annotate.
  it('builds no header in Flair mode with no icon property', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');
    vi.mocked(getFileExtInfo).mockReturnValue({ ext: '.png' });
    vi.mocked(getFileTypeIndicatorMode).mockReturnValue('flair');

    const { el } = makeRenderer().renderCard(
      container,
      cardData({ path: 'Note.png' }),
      entry,
      settings()
    );

    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  it('builds no header for a non-Markdown card in None mode', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = makeRenderer().renderCard(
      container,
      cardData({ path: 'Note.png' }),
      entry,
      settings()
    );

    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  it.each([[false], [true]])(
    'leaves a titled card building its markers in the title (openOnTitle %s)',
    (openOnTitle) => {
      const { el } = makeRenderer().renderCard(
        container,
        cardData({ title: 'Note', icon: 'lucide-mails' }),
        entry,
        settings({
          openOnTitle,
          titleProperty: 'note.title',
          iconPosition: 'title',
        })
      );

      expect(el.querySelector('.card-title-markers')).toBeNull();
      expect(
        el.querySelector('.card-title-text > .card-title-icon.is-custom')
      ).not.toBeNull();
    }
  );

  it('reuses a button-only header rather than building a second one', () => {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const contentEl = document.createElement('div');
    contentEl.className = 'card-content';
    cardEl.appendChild(contentEl);
    const headerEl = document.createElement('div');
    headerEl.className = 'card-title-area';
    contentEl.appendChild(headerEl);
    const buttonEl = document.createElement('a');
    buttonEl.className = 'card-title-url-icon';
    buttonEl.setAttribute('href', 'https://example.com');
    buttonEl.dataset.dynamicViewsUrlValue = 'https://example.com';
    headerEl.appendChild(buttonEl);
    const bodyEl = document.createElement('div');
    bodyEl.className = 'card-body';
    contentEl.appendChild(bodyEl);

    makeRenderer().updateCardContent(
      cardEl,
      cardData({
        icon: 'lucide-mails',
        hasValidUrl: true,
        urlValue: 'https://example.com',
      }),
      entry,
      settings()
    );

    expect(cardEl.querySelectorAll('.card-title-area')).toHaveLength(1);
    // Markers left, button right — the header's space-between depends on order.
    expect(headerEl.firstElementChild!.classList).toContain('card-title-block');
    expect(
      headerEl.querySelector('.card-title-markers .card-title-icon.is-custom')
    ).not.toBeNull();
    expect(headerEl.lastElementChild).toBe(buttonEl);
  });

  it('tears the row and its emptied header down when the marker goes', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails' }),
      entry,
      settings()
    );
    expect(rowOf(el)).not.toBeNull();

    makeRenderer().updateCardContent(el, cardData(), entry, settings());

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(el.querySelector('.card-title-block')).toBeNull();
    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  it('swaps the glyph in the row without rebuilding it', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails' }),
      entry,
      settings()
    );
    const rowBefore = rowOf(el);

    makeRenderer().updateCardContent(
      el,
      cardData({ icon: 'lucide-star' }),
      entry,
      settings()
    );

    expect(rowOf(el)).toBe(rowBefore);
    expect(
      rowOf(el)!.querySelector('.card-title-icon')!.getAttribute('data-icon')
    ).toBe('lucide-star');
  });
});

describe('renderCard — icon position', () => {
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const makeRenderer = () =>
    new SharedCardRenderer(app as never, {} as never, { current: null });

  const cardData = (over: Partial<CardData> = {}): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [],
      ...over,
    }) as unknown as CardData;

  /** A titled card — the state that makes the position setting meaningful. */
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openOnTitle: false,
      titleProperty: 'note.title',
      ...over,
    }) as ResolvedSettings;

  let container: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');
    vi.mocked(getFileTypeIcon).mockReturnValue(null);
    vi.mocked(getFileExtInfo).mockReturnValue(null);
    vi.mocked(getFileTypeIndicatorMode).mockReturnValue('none');

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('puts the glyph in its own row above the title with Up top', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails' }),
      entry,
      settings({ iconPosition: 'top' })
    );

    const blockEl = el.querySelector('.card-title-area > .card-title-block')!;
    expect(
      blockEl.querySelector('.card-title-markers .card-title-icon.is-custom')
    ).not.toBeNull();
    expect(blockEl.querySelector('.card-title')).not.toBeNull();
    // Above, not below: the block is a column flex, so DOM order is paint order.
    expect(blockEl.firstElementChild!.className).toBe('card-title-markers');
    expect(el.querySelector('.card-title .card-title-icon')).toBeNull();
    expect(el.querySelector('.card-title .card-title-emoji')).toBeNull();
  });

  it('keeps the Flair badge beside the title when the glyph moves up', () => {
    vi.mocked(getFileExtInfo).mockReturnValue({ ext: '.png' });
    vi.mocked(getFileTypeIndicatorMode).mockReturnValue('flair');

    const { el } = makeRenderer().renderCard(
      container,
      cardData({ path: 'Note.png', icon: 'lucide-mails' }),
      entry,
      settings({ iconPosition: 'top' })
    );

    expect(
      el.querySelector('.card-title-text > .card-title-ext')
    ).not.toBeNull();
    expect(el.querySelector('.card-title-markers .card-title-ext')).toBeNull();
    expect(
      el.querySelector('.card-title-markers .card-title-icon.is-custom')
    ).not.toBeNull();
  });

  // Left and Right pin the row against the box whose top the card's first text
  // shares — the whole reason the glyph lands on that text rather than above it.
  it('homes a Left row on the content box when the card has a title', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails', textPreview: 'Body text' }),
      entry,
      settings({ iconPosition: 'left' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
    expect(host.classList).toContain('marker-host');
    expect(el.classList).toContain('has-promoted-markers');
  });

  it('homes a Right row on the body when the card has no title', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails', textPreview: 'Body text', title: '' }),
      entry,
      settings({ iconPosition: 'right', titleProperty: '' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-body');
    expect(host.classList).toContain('marker-host');
  });

  // An empty body is display: none, which would take the glyph down with it.
  it('falls back to the content box when the card has no text at all', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails', title: '' }),
      entry,
      settings({ iconPosition: 'left', titleProperty: '' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
    expect(host.classList).toContain('marker-host');
    expect(el.querySelectorAll('.marker-host')).toHaveLength(1);
  });

  // The host moves without a rebuild, so the in-place path re-homes the row
  // rather than returning it where it is: a row left on a body that no longer
  // holds anything would be hidden along with it.
  it('re-homes a Left row when its host stops holding the first text', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails', title: '', textPreview: 'Body text' }),
      entry,
      settings({ iconPosition: 'left', titleProperty: '' })
    );
    expect(
      el.querySelector('.card-title-markers')!.parentElement!.classList
    ).toContain('card-body');

    // The state an edit that clears every value leaves behind.
    el.querySelector('.card-previews')!.remove();
    makeRenderer().updateCardContent(
      el,
      cardData({ icon: 'lucide-mails', title: '' }),
      entry,
      settings({ iconPosition: 'left', titleProperty: '' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
    expect(el.querySelectorAll('.marker-host')).toHaveLength(1);
  });

  it('leaves the glyph in the title line with Beside title', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails' }),
      entry,
      settings({ iconPosition: 'title' })
    );

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(
      el.querySelector('.card-title-text > .card-title-icon.is-custom')
    ).not.toBeNull();
  });

  // The in-place path has to move the glyph too, or a card that gained an icon
  // property keeps it beside the title until the view is reopened.
  it('moves a newly set glyph into the row on an in-place update', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData(),
      entry,
      settings({ iconPosition: 'top' })
    );
    expect(el.querySelector('.card-title-markers')).toBeNull();

    makeRenderer().updateCardContent(
      el,
      cardData({ icon: 'lucide-mails' }),
      entry,
      settings({ iconPosition: 'top' })
    );

    expect(
      el.querySelector('.card-title-markers .card-title-icon.is-custom')
    ).not.toBeNull();
    expect(el.querySelector('.card-title .card-title-icon')).toBeNull();
    expect(el.querySelector('.card-title')).not.toBeNull();
  });

  // The teardown must spare the title: the block is shared now.
  it('keeps the title when a cleared glyph removes the row', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ icon: 'lucide-mails' }),
      entry,
      settings({ iconPosition: 'top' })
    );

    makeRenderer().updateCardContent(
      el,
      cardData(),
      entry,
      settings({ iconPosition: 'top' })
    );

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(el.querySelector('.card-title-block')).not.toBeNull();
    expect(el.querySelector('.card-title')).not.toBeNull();
  });
});

describe('title emoji', () => {
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const makeRenderer = () =>
    new SharedCardRenderer(app as never, {} as never, { current: null });

  const cardData = (over: Partial<CardData> = {}, path = 'Note.md'): CardData =>
    ({ path, title: 'Note', properties: [], ...over }) as unknown as CardData;

  // Pinned for the same reason the title icon block pins it: these assertions
  // are about the emoji inside the title line, which only `title` produces.
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openOnTitle: false,
      titleProperty: 'note.title',
      iconPosition: 'title',
      ...over,
    }) as ResolvedSettings;

  /** Card shaped like the render path leaves it, for the surgical-update path. */
  function buildCard(marker?: 'icon' | 'emoji'): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const titleEl = document.createElement('div');
    titleEl.className = 'card-title';
    const textEl = document.createElement('span');
    textEl.className = 'card-title-text';
    if (marker === 'icon') {
      const iconEl = document.createElement('span');
      iconEl.className = 'card-title-icon is-custom';
      iconEl.setAttribute('data-icon', 'lucide-mails');
      textEl.appendChild(iconEl);
    } else if (marker === 'emoji') {
      const emojiEl = document.createElement('span');
      emojiEl.className = 'card-title-emoji';
      emojiEl.textContent = '🎉 ';
      textEl.appendChild(emojiEl);
    }
    textEl.appendChild(document.createTextNode('Note'));
    titleEl.appendChild(textEl);
    cardEl.appendChild(titleEl);
    return cardEl;
  }

  let container: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');
    vi.mocked(getFileTypeIcon).mockReturnValue(null);

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  const emojiOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('.card-title-emoji');

  it('builds an emoji span and no icon span', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ emoji: '🎉' }),
      entry,
      settings()
    );

    expect(emojiOf(el)).not.toBeNull();
    expect(el.querySelector('.card-title-icon')).toBeNull();
  });

  // No trailing space: the span floats, and the gap comes from its own
  // margin-right, matching the icon. A space on a float collapses away anyway.
  it('holds the emoji alone, with no trailing space', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ emoji: '🎉' }),
      entry,
      settings()
    );

    expect(emojiOf(el)!.textContent).toBe('🎉');
  });

  // Without the gate on the icon chain, a non-Markdown file gets both markers.
  it('suppresses the file-type icon', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = makeRenderer().renderCard(
      container,
      cardData({ emoji: '🎉' }, 'Note.png'),
      entry,
      settings()
    );

    expect(el.querySelectorAll('.card-title-icon')).toHaveLength(0);
    expect(el.querySelectorAll('.card-title-emoji')).toHaveLength(1);
  });

  it('renders the emoji inside the link when open-on-title is on', () => {
    const { el } = makeRenderer().renderCard(
      container,
      cardData({ emoji: '🎉' }),
      entry,
      settings({ openOnTitle: true })
    );

    expect(
      el.querySelector('a.card-title-text .card-title-emoji')
    ).not.toBeNull();
  });

  it('updateCardContent replaces an icon span with an emoji span', () => {
    const cardEl = buildCard('icon');

    makeRenderer().updateCardContent(
      cardEl,
      cardData({ emoji: '🎉' }),
      entry,
      settings()
    );

    expect(cardEl.querySelector('.card-title-icon')).toBeNull();
    // First child, not merely present: the build order is marker, ext, text.
    const textEl = cardEl.querySelector('.card-title-text')!;
    expect(
      textEl.firstElementChild!.classList.contains('card-title-emoji')
    ).toBe(true);
    expect(emojiOf(cardEl)!.textContent).toBe('🎉');
  });

  it('updateCardContent replaces an emoji span with an icon span', () => {
    const cardEl = buildCard('emoji');

    makeRenderer().updateCardContent(
      cardEl,
      cardData({ icon: 'lucide-star' }),
      entry,
      settings()
    );

    expect(emojiOf(cardEl)).toBeNull();
    expect(
      cardEl
        .querySelector<HTMLElement>('.card-title-icon')!
        .getAttribute('data-icon')
    ).toBe('lucide-star');
  });

  it('updateCardContent swaps one emoji for another', () => {
    const cardEl = buildCard('emoji');

    makeRenderer().updateCardContent(
      cardEl,
      cardData({ emoji: '🔥' }),
      entry,
      settings()
    );

    expect(cardEl.querySelectorAll('.card-title-emoji')).toHaveLength(1);
    expect(emojiOf(cardEl)!.textContent).toBe('🔥');
  });

  it('updateCardContent removes the emoji when nothing resolves', () => {
    const cardEl = buildCard('emoji');

    makeRenderer().updateCardContent(cardEl, cardData(), entry, settings());

    expect(emojiOf(cardEl)).toBeNull();
    expect(cardEl.querySelector('.card-title-icon')).toBeNull();
  });

  // The title's own text node must survive the marker swap — updateTitleText
  // rewrites the first DIRECT text node, which the span's space is not.
  it('leaves the title text intact across a swap', () => {
    const cardEl = buildCard('emoji');

    makeRenderer().updateCardContent(
      cardEl,
      cardData({ emoji: '🔥' }),
      entry,
      settings()
    );

    // No space between them: the gap is the emoji span's margin, not a
    // character, so the concatenated text content runs them together.
    expect(cardEl.querySelector('.card-title-text')!.textContent).toBe(
      '🔥Note'
    );
  });
});

describe('renderCard — emoji cover', () => {
  const entry = {
    file: { basename: 'Note' },
  } as unknown as BasesEntry;

  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };

  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      imageEmoji: '🎉',
      properties: [],
    }) as unknown as CardData;

  const settings = () =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat: 'cover',
      imagePosition: 'top',
      imageProperty: 'note.swatch',
    }) as ResolvedSettings;

  let container: HTMLElement;
  let cardEl: HTMLElement;

  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    vi.mocked(filterBrokenUrls).mockReturnValue([]);
    vi.mocked(getEmptyValueMarker).mockReturnValue('—');

    container = document.createElement('div');
    document.body.appendChild(container);

    cardEl = new SharedCardRenderer(app as never, {} as never, {
      current: null,
    }).renderCard(container, cardData(), entry, settings()).el;
  });

  afterEach(() => {
    container.remove();
  });

  // Same reason as the colour and icon covers: nothing ever loads to measure
  it('declares the ratio up front', () => {
    expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
      'var(--dynamic-views-image-aspect-ratio, 1)'
    );
  });

  // Two levels are required: container-type: size on the padding-driven
  // .card-cover resolves cqmin to 0px, so the abspos child is the container
  it('builds the two-element emoji structure', () => {
    const coverEl = cardEl.querySelector<HTMLElement>('.card-cover');

    expect(coverEl).not.toBeNull();
    expect(coverEl!.classList.contains('image-emoji')).toBe(true);

    const box = coverEl!.querySelector<HTMLElement>(
      '.dynamic-views-image-emoji'
    );
    expect(box).not.toBeNull();
    expect(box!.children).toHaveLength(1);
    expect(box!.firstElementChild!.tagName).toBe('SPAN');
    expect(box!.firstElementChild!.textContent).toBe('🎉');
    expect(cardEl.classList.contains('has-cover')).toBe(true);
  });

  // The forced-tint text overrides key on the card, and :has() is barred here
  it('marks the card so forced tints can exclude it', () => {
    expect(cardEl.classList.contains('has-image-emoji')).toBe(true);
  });

  it('builds no image and no placeholder', () => {
    expect(cardEl.querySelector('img')).toBeNull();
    expect(cardEl.querySelector('.dynamic-views-image-embed')).toBeNull();
    expect(cardEl.querySelector('.card-cover-placeholder')).toBeNull();
    expect(cardEl.classList.contains('has-cover-placeholder')).toBe(false);
  });
});
