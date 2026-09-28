import {
  vi,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  type Mock,
} from 'vitest';
import { JSDOM } from 'jsdom';
import type { CardData } from '../../src/core/card-data';

// Mock all transitive dependencies of shared-renderer.ts
vi.mock('../../src/core/text-preview-dom', () => ({
  setTextPreviewContent: vi.fn(),
  updateTextPreviewDOM: vi.fn(),
}));
vi.mock('../../src/core/image-loader', () => {
  const brokenImageUrls = new Set<string>();
  return {
    setupImageLoadHandler: vi.fn(),
    setupBackdropImageLoader: vi.fn(),
    // Stubbed: the fallback's own behavior is pinned in tests/core/image-loader.test.ts, and the suite below asserts what the renderer hands it
    setupSequentialFallback: vi.fn(),
    handleImageLoad: vi.fn(),
    scheduleAllImagesFailed: vi.fn(),
    markImageBroken: vi.fn(),
    brokenImageUrls,
    // Reimplemented over the set above, as setKnownAspectRatio is below: the retry suite asserts a draw forgets its card's failures
    forgetBrokenUrls: (urls: readonly string[]) => {
      for (const url of urls) brokenImageUrls.delete(url);
    },
    // Reimplemented rather than stubbed: the colour-card suite asserts on the
    // class and variable this writes, and importing the real module would pull in
    // slideshow.ts and the whole blob cache with it.
    setKnownAspectRatio: (cardEl: HTMLElement, ratio: number | string) => {
      cardEl.style.setProperty('--actual-aspect-ratio', String(ratio));
      cardEl.classList.add('image-ratio-known');
    },
  };
});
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
// The gap write's contract is when it drops the cached gap, not the read, which tests/utils/card-spacing.test.ts covers.
vi.mock('../../src/utils/card-spacing', () => ({
  clearCardSpacingCache: vi.fn(),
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
// Hoisted so the trigger press suite can read what the image embed handed the image viewer
const imageViewerTriggerMocks = vi.hoisted(() => ({
  handleImageViewerTrigger: vi.fn(),
  noteImageViewerTriggerPress: vi.fn(),
}));
vi.mock('../../src/core/image-viewer', () => ({
  ...imageViewerTriggerMocks,
  cleanupAllViewers: vi.fn(),
  setViewerImageSet: vi.fn(),
}));
vi.mock('../../src/utils/file-extension', () => ({
  getFileExtInfo: vi.fn(),
  getFileTypeIcon: vi.fn(),
}));
vi.mock('../../src/core/slideshow', () => ({
  cancelHoverZoom: vi.fn(),
  // Reimplemented rather than stubbed: a scrub surface splices a broken frame
  // through this handler alone, and the degrade case asserts on what its
  // onReduced does. The real one also reconciles against image-loader's broken
  // set, which this file mocks away.
  createPreloadBrokenHandler: vi.fn(
    (urls: string[], _cardEl: HTMLElement, onReduced: () => void) =>
      (url: string) => {
        const index = urls.indexOf(url);
        if (index !== -1) urls.splice(index, 1);
        if (urls.length <= 1) onReduced();
      }
  ),
  createPreloadState: vi.fn((imageUrls: string[]) => ({
    imageUrls,
    signal: new AbortController().signal,
  })),
  createSlideshowNavigator: vi.fn(),
  focusFrame: vi.fn(),
  getCachedBlobUrl: vi.fn(),
  markShownNatively: vi.fn(),
  readyFrameSrc: vi.fn(),
  releaseFocus: vi.fn(),
  setupHoverZoomEligibility: vi.fn(),
  setupImagePreload: vi.fn(),
  setupSwipeGestures: vi.fn(),
  showFrameUnclaimed: vi.fn(),
  showRequestedFrame: vi.fn(),
}));
vi.mock('../../src/core/hover-and-touch', () => ({
  canHover: vi.fn(),
  canHoverInput: vi.fn(),
  canPrimaryHover: vi.fn(),
  containerReadsHoverCard: vi.fn(),
  deferContainerHoverDrop: vi.fn(),
  isHoverPointer: vi.fn(),
  markContainerHoverCard: vi.fn(),
  // The real tag drag handler releases the card's hover source through this
  setInteractSource: vi.fn(),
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
// openTagSearch stays real so the tag click suite can assert the global search it falls back to. Its own Notebook Navigator check reads the plugin setting off `app`, which no test app carries.
vi.mock('../../src/core/notebook-navigator', async (importOriginal) => ({
  openTagSearch: (
    await importOriginal<typeof import('../../src/core/notebook-navigator')>()
  ).openTagSearch,
  shouldUseNotebookNavigator: vi.fn(),
  navigateToFolderInNotebookNavigator: vi.fn(),
  revealFileInNotebookNavigator: vi.fn(),
}));
vi.mock('../../src/core/property-measure', () => ({
  measureCardPairsBatch: vi.fn(),
  registerCardMeasurementIdentity: vi.fn(),
}));
vi.mock('../../src/core/content-visibility', () => ({
  CONTENT_HIDDEN_CLASS: 'content-hidden',
}));
// The property-name predicates stay real: the renderer resolves which tag list a property shows through them, and stubs would render no tags at all.
vi.mock('../../src/core/property-helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/property-helpers')>()),
  shouldCollapseField: vi.fn(),
  computeInvertPairs: vi.fn(),
}));
vi.mock('../../src/utils/owner-window', () => ({
  // Defaults to the jsdom window so click-path tests need no per-suite stub. The
  // card-click selection guard calls this, and a bare `vi.fn()` returns undefined,
  // failing with an opaque "Cannot read properties of undefined" instead.
  getOwnerWindow: vi.fn(() => globalThis.window),
}));
// isClippablePosterCard stays real: the card size observer suite asserts on which cards reach the clipper, and a stubbed predicate would let it pass against a selection the production code no longer makes.
vi.mock('../../src/core/poster', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/poster')>()),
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
  syncPosterUrlButtonPlacement,
} from '../../src/bases/shared-renderer';
import { getOwnerWindow } from '../../src/utils/owner-window';
import { clearCardSpacingCache } from '../../src/utils/card-spacing';
import {
  createPreloadState,
  createSlideshowNavigator,
  focusFrame,
  getCachedBlobUrl,
  setupHoverZoomEligibility,
  setupSwipeGestures,
} from '../../src/core/slideshow';
import {
  brokenImageUrls,
  scheduleAllImagesFailed,
  setupSequentialFallback,
} from '../../src/core/image-loader';
import { frameRaw } from '../../src/core/frame-state';
import { measureCardPairsBatch } from '../../src/core/property-measure';
import { findLinksInText } from '../../src/utils/link-parser';
import { createPreloadBrokenHandler } from '../../src/core/slideshow';
import { setViewerImageSet } from '../../src/core/image-viewer';
import {
  getFileExtInfo,
  getFileTypeIcon,
} from '../../src/utils/file-extension';
import { clipPosterStaticOverflowBatch } from '../../src/core/poster';
import { showFileContextMenu } from '../../src/core/context-menu';
import { VIEW_DEFAULTS } from '../../src/constants';
import type { ResolvedSettings } from '../../src/types';
import type { ParsedLink } from '../../src/utils/link-parser';
import {
  canHover,
  canHoverInput,
  containerReadsHoverCard,
  deferContainerHoverDrop,
  markContainerHoverCard,
  setInteractSource,
  setupHoverIntent,
} from '../../src/core/hover-and-touch';
import { setupElementScrollGradient } from '../../src/core/scroll-gradient';
import { computeInvertPairs } from '../../src/core/property-helpers';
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

/** Only `file.basename` is read, and only when the title property carries an extension. */
const NOTE_ENTRY = { file: { basename: 'Note' } } as unknown as BasesEntry;

/**
 * The `app` surface renderCard binds its handlers to. Every handler that would touch these is bound but never fired unless a test fires it.
 *
 * A fresh object per suite, so its mocks record that suite's calls only.
 */
function makeRenderApp() {
  return {
    isMobile: false,
    workspace: { trigger: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };
}

/** The plugin surface the renderer is built with. Its compact breakpoint is the live plugin setting, which the card size observer must not read — a test can set it apart from the rendered one to prove that. */
const pluginWithBreakpoint = (compactBreakpoint = 0) => ({
  persistenceManager: { getPluginSettings: () => ({ compactBreakpoint }) },
});

/** A renderer over `app`. The layout ref is never reached from the paths under test. */
const rendererFor = (app: object, plugin: object = pluginWithBreakpoint()) =>
  new SharedCardRenderer(app as never, plugin as never, { current: null });

/** jsdom has no ResizeObserver, and renderCard reads one off the card's own window. */
class InertResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/**
 * Register the setup every renderCard suite shares, and return a reader for the container each test mounts its card into.
 *
 * Installs the inert ResizeObserver and the jsdom window as every card's owner. Each test gets a fresh container attached to the document, removed after it. A suite's own beforeEach runs after this one, so it can override any of these.
 */
function useCardContainer(): () => HTMLElement {
  let container: HTMLElement;
  beforeEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      InertResizeObserver;
    vi.mocked(getOwnerWindow).mockReturnValue(window);
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(() => {
    container.remove();
  });
  return () => container;
}

/** Property rows render their text through the mocked link parser, which returns nothing unless stubbed. */
function stubPropertyRendering(): void {
  vi.mocked(findLinksInText).mockImplementation((text: string) => [
    { type: 'text', content: text },
  ]);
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
});

describe('renderCard — names-above', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(stubPropertyRendering);

  /** One row before the text preview property and one after it, so both property containers render. */
  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [
        { name: 'note.status', value: 'Active' },
        { name: 'note.summary', value: 'Body' },
        { name: 'note.author', value: 'Ann' },
      ],
    }) as unknown as CardData;

  /** Render the card and return its property containers, top then bottom. */
  function propertyContainers(
    propertyNamePosition: ResolvedSettings['propertyNamePosition']
  ): HTMLElement[] {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      viewSettings({
        propertyNamePosition,
        textPreviewProperty: 'note.summary',
      })
    );
    const containers = [
      ...el.querySelectorAll<HTMLElement>('.card-properties'),
    ];
    expect(
      containers.map((c) => c.classList.contains('card-properties-top'))
    ).toEqual([true, false]);
    return containers;
  }

  it('added to card-properties when propertyNamePosition is above', () => {
    for (const el of propertyContainers('above')) {
      expect(el.classList.contains('names-above')).toBe(true);
    }
  });

  it('not added when propertyNamePosition is inline', () => {
    for (const el of propertyContainers('inline')) {
      expect(el.classList.contains('names-above')).toBe(false);
    }
  });

  it('not added when propertyNamePosition is hide', () => {
    for (const el of propertyContainers('hide')) {
      expect(el.classList.contains('names-above')).toBe(false);
    }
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

  // A Masonry card rebuilt in place for a picture change is built from the popout's own document, so its elements are not instances of this window's Node.
  describe('mouseleave into a card built from a popout window', () => {
    let popoutWindow: Window & typeof globalThis;

    beforeEach(() => {
      // A real origin, not jsdom's opaque default: under an opaque one a failing case reports only "localStorage is not available for opaque origins", hiding the assertion.
      popoutWindow = new JSDOM('', { url: 'http://localhost/' }).window;
    });

    afterEach(() => popoutWindow.close());

    /** A card carrying the URL button, plus every mouseenter the card itself receives. */
    function renderUrlCard(): {
      cardEl: HTMLElement;
      iconEl: HTMLElement;
      enters: MouseEvent[];
    } {
      const cardEl = buildCard({ header: true });
      makeRenderer().updateCardContent(
        cardEl,
        cardData('https://example.com'),
        entry,
        settings()
      );
      const enters: MouseEvent[] = [];
      cardEl.addEventListener('mouseenter', (e) => enters.push(e));
      const iconEl = cardEl.querySelector<HTMLElement>('.card-title-url-icon')!;
      return { cardEl, iconEl, enters };
    }

    it('replays one untrusted mouseenter on the card when the pointer moves into it', () => {
      const { cardEl, iconEl, enters } = renderUrlCard();
      const toEl = cardEl
        .querySelector('.card-body')!
        .appendChild(popoutWindow.document.createElement('div'));
      // The premise: an element this window built would replay without the fix and pin nothing
      expect(toEl instanceof Node).toBe(false);

      iconEl.dispatchEvent(
        new MouseEvent('mouseleave', { relatedTarget: toEl })
      );

      expect(enters).toHaveLength(1);
      expect(enters[0].isTrusted).toBe(false);
    });

    it('replays nothing when the pointer moves out of the card', () => {
      const { iconEl, enters } = renderUrlCard();
      const toEl = popoutWindow.document.body.appendChild(
        popoutWindow.document.createElement('div')
      );

      iconEl.dispatchEvent(
        new MouseEvent('mouseleave', { relatedTarget: toEl })
      );

      expect(enters).toHaveLength(0);
    });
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
  // readCurrentSettings, upstream of both this set and the row rewrite. The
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
  /** updateTitleText reads nothing off the renderer's injected fields. */
  const renderer = rendererFor({});

  /** A card as the render path leaves it: the title is the first text node of `.card-title-text`. */
  function titleCard(marked = false): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const textEl = document.createElement('span');
    textEl.className = marked
      ? 'card-title-text empty-value-marker'
      : 'card-title-text';
    textEl.appendChild(document.createTextNode('Old title'));
    cardEl.appendChild(textEl);
    return cardEl;
  }

  /** Run the real updateTitleText for one title resolution and report what the title then shows. */
  function updateTitle(
    titleProperty: string,
    rawTitle: string,
    basename: string,
    cardEl = titleCard(),
    emptyValueMarker = '—'
  ): { displayTitle: string; isTitleEmpty: boolean } {
    renderer.updateTitleText(
      cardEl,
      {
        path: 'Note.md',
        title: rawTitle,
        properties: [],
      } as unknown as CardData,
      { file: { basename } } as unknown as BasesEntry,
      viewSettings({ titleProperty, emptyValueMarker })
    );
    const textEl = cardEl.querySelector<HTMLElement>('.card-title-text')!;
    return {
      displayTitle: textEl.textContent,
      isTitleEmpty: textEl.classList.contains('empty-value-marker'),
    };
  }

  it('shows empty marker when titleProperty is set but title is empty', () => {
    const result = updateTitle('my-prop', '', 'note.md');
    expect(result.isTitleEmpty).toBe(true);
    expect(result.displayTitle).toBe('—');
  });

  it('shows real title when titleProperty is set and title exists', () => {
    const result = updateTitle('my-prop', 'Hello World', 'note.md');
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('Hello World');
  });

  it('does not show marker when titleProperty is empty string', () => {
    const result = updateTitle('', '', 'note.md');
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('');
  });

  it('never shows marker for file.name (basename always exists)', () => {
    const result = updateTitle('file.name', '', 'note');
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('note');
  });

  it('never shows marker for file.fullname (basename always exists)', () => {
    const result = updateTitle('file.fullname', '', 'note');
    expect(result.isTitleEmpty).toBe(false);
    expect(result.displayTitle).toBe('note');
  });

  it('uses custom empty marker value', () => {
    const result = updateTitle('my-prop', '', 'note.md', titleCard(), 'N/A');
    expect(result.isTitleEmpty).toBe(true);
    expect(result.displayTitle).toBe('N/A');
  });

  // A cleared field reads as the default, so an empty title still shows a mark
  it('falls back to the default marker when the setting is cleared', () => {
    const result = updateTitle('my-prop', '', 'note.md', titleCard(), '');
    expect(result.isTitleEmpty).toBe(true);
    expect(result.displayTitle).toBe('—');
  });

  describe('DOM class toggle', () => {
    it('adds empty-value-marker class when title is empty', () => {
      expect(
        updateTitle('my-prop', '', 'note.md', titleCard()).isTitleEmpty
      ).toBe(true);
    });

    it('removes empty-value-marker class when title is non-empty', () => {
      expect(
        updateTitle('my-prop', 'Title', 'note.md', titleCard(true)).isTitleEmpty
      ).toBe(false);
    });
  });
});

describe('Property newline stripping', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(stubPropertyRendering);

  /** Render one card whose subtitle and property row both carry `value`, and return the text each shows. */
  function renderValue(value: string): { subtitle: string; row: string } {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        subtitle: value,
        properties: [{ name: 'note.notes', value }],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        titleProperty: 'note.title',
        subtitleProperty: 'note.summary',
      })
    );
    return {
      subtitle: el.querySelector('.card-subtitle .text-wrapper')!.textContent,
      row: el.querySelector('.card-properties .text-wrapper')!.textContent,
    };
  }

  it('preserves newlines for subtitle properties', () => {
    expect(renderValue('Line one\nLine two').subtitle).toBe(
      'Line one\nLine two'
    );
  });

  it('strips newlines for regular properties', () => {
    expect(renderValue('Line one\nLine two').row).toBe('Line one Line two');
  });

  it('handles multiple newlines in regular properties', () => {
    expect(renderValue('A\nB\nC').row).toBe('A B C');
  });

  it('handles text with no newlines (both paths)', () => {
    const { subtitle, row } = renderValue('No breaks');
    expect(subtitle).toBe('No breaks');
    expect(row).toBe('No breaks');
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
        posterInteractToShowDetails: false,
      }),
      container,
      false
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
      mockConfig({
        posterDisplayMode: 'fade',
        posterInteractToShowDetails: false,
      }),
      container,
      false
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
        posterInteractToShowDetails: false,
      }),
      container,
      false
    );

    expect(rAF).not.toHaveBeenCalled();
    rAF.mockRestore();
  });

  it('does NOT re-clip when mode unchanged', () => {
    const rAF = vi.spyOn(window, 'requestAnimationFrame');
    const container = makeContainer('poster-mode-fade', 'poster-static');

    applyCssOnlySettings(
      mockConfig({
        posterDisplayMode: 'fade',
        posterInteractToShowDetails: false,
      }),
      container,
      false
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
        posterInteractToShowDetails: true,
      }),
      container,
      false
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
      posterInteractToShowDetails: true,
    });

    applyCssOnlySettings(config, container, false);
    const remove = vi.spyOn(container.classList, 'remove');
    applyCssOnlySettings(config, container, false);

    expect(remove).not.toHaveBeenCalled();
    expect(container.classList.contains('poster-mode-overlay')).toBe(true);
    expect(container.classList.contains('image-fit-contain')).toBe(true);
    remove.mockRestore();
  });

  it('swaps the tint class once across identical calls', () => {
    const container = document.createElement('div');
    const config = mockConfig({
      tint: 'dark',
      posterInteractToShowDetails: true,
    });

    applyCssOnlySettings(config, container, false);
    const remove = vi.spyOn(container.classList, 'remove');
    applyCssOnlySettings(config, container, false);

    expect(remove).not.toHaveBeenCalled();
    expect(container.classList.contains('tint-dark')).toBe(true);
    remove.mockRestore();
  });

  it('still swaps the tint class when the value changes', () => {
    const container = document.createElement('div');

    applyCssOnlySettings(
      mockConfig({ tint: 'dark', posterInteractToShowDetails: true }),
      container,
      false
    );
    applyCssOnlySettings(
      mockConfig({ tint: 'light', posterInteractToShowDetails: true }),
      container,
      false
    );

    expect(container.classList.contains('tint-light')).toBe(true);
    expect(container.classList.contains('tint-dark')).toBe(false);
  });

  // An unreadable or out-of-enum tint resolves to VIEW_DEFAULTS rather than
  // sticking at whatever the container last carried.
  it('falls back to the default tint class for an invalid value', () => {
    const container = document.createElement('div');

    applyCssOnlySettings(
      mockConfig({ tint: 'dark', posterInteractToShowDetails: true }),
      container,
      false
    );
    applyCssOnlySettings(
      mockConfig({ tint: 'match', posterInteractToShowDetails: true }),
      container,
      false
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
        posterInteractToShowDetails: true,
      }),
      container,
      false
    );
    applyCssOnlySettings(
      mockConfig({
        posterDisplayMode: 'overlay',
        imageFit: 'contain',
        posterInteractToShowDetails: true,
      }),
      container,
      false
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
      posterInteractToShowDetails: !isStatic,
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

    applyCssOnlySettings(mockConfig(5), container, false);
    applyCssOnlySettings(mockConfig(5), container, false);
    applyCssOnlySettings(mockConfig(5), container, false);

    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledTimes(1);
  });

  it('re-clips again when the line count changes', () => {
    const container = makeStaticContainer();

    applyCssOnlySettings(mockConfig(5), container, false);
    applyCssOnlySettings(mockConfig(6), container, false);

    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledTimes(2);
  });

  // The value is recorded outside the poster-static branch, so entering static
  // mode runs only the mode-transition batch, not a second line-count batch.
  it('records the line count while not static', () => {
    const container = makeStaticContainer();
    container.classList.remove('poster-static');

    applyCssOnlySettings(mockConfig(5, false), container, false);
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();

    applyCssOnlySettings(mockConfig(5, true), container, false);

    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledTimes(1);
  });
});

describe('applyViewContainerStyles — card gap variable', () => {
  beforeEach(() => {
    vi.mocked(clearCardSpacingCache).mockClear();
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
    expect(clearCardSpacingCache).toHaveBeenCalledTimes(1);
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
    expect(clearCardSpacingCache).toHaveBeenCalledTimes(1);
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
    expect(clearCardSpacingCache).toHaveBeenCalledTimes(1);
    setProperty.mockRestore();
  });
});

describe('applyViewContainerStyles — open file action class', () => {
  const OPEN_ON_CARD = 'dynamic-views-open-on-card';
  const OPEN_ON_TITLE = 'dynamic-views-open-on-title';

  it('takes the title side when the setting is on and a title can render', () => {
    const container = document.createElement('div');

    applyViewContainerStyles(
      container,
      viewSettings({ openOnTitle: true, titleProperty: 'file.name' })
    );

    expect(container.classList.contains(OPEN_ON_TITLE)).toBe(true);
    expect(container.classList.contains(OPEN_ON_CARD)).toBe(false);
  });

  // The per-card regime is `openOnTitle && !!displayTitle`, and a titleless view
  // renders no title link for the setting to bind to.
  it('takes the card side when the setting is on but no title can render', () => {
    const container = document.createElement('div');

    applyViewContainerStyles(
      container,
      viewSettings({ openOnTitle: true, titleProperty: '' })
    );

    expect(container.classList.contains(OPEN_ON_CARD)).toBe(true);
    expect(container.classList.contains(OPEN_ON_TITLE)).toBe(false);
  });

  it('swaps without leaving both classes set', () => {
    const container = document.createElement('div');

    applyViewContainerStyles(
      container,
      viewSettings({ openOnTitle: true, titleProperty: 'file.name' })
    );
    applyViewContainerStyles(
      container,
      viewSettings({ openOnTitle: false, titleProperty: 'file.name' })
    );

    expect(container.classList.contains(OPEN_ON_CARD)).toBe(true);
    expect(container.classList.contains(OPEN_ON_TITLE)).toBe(false);
  });
});

describe('applyViewContainerStyles — subtitle scroll derivation', () => {
  const settings = (subtitleLines: number, subtitleOverflowScroll: boolean) =>
    ({
      ...VIEW_DEFAULTS,
      subtitleLines,
      subtitleOverflowScroll,
    }) as ResolvedSettings;

  /** Returns whether the scroll class landed, for the four-cell truth table below. */
  const applyWith = (
    subtitleLines: number,
    overflowScroll: boolean
  ): HTMLElement => {
    const container = document.createElement('div');
    applyViewContainerStyles(
      container,
      settings(subtitleLines, overflowScroll)
    );
    return container;
  };

  it('scrolls a single-line subtitle while the setting is on', () => {
    expect(applyWith(1, true).classList.contains('subtitle-scroll')).toBe(true);
  });

  it('does not scroll a single-line subtitle with the setting off', () => {
    expect(applyWith(1, false).classList.contains('subtitle-scroll')).toBe(
      false
    );
  });

  // A wrapped subtitle has nothing to scroll, so the wrap rules must stay live.
  it('does not scroll a multi-line subtitle even with the setting on', () => {
    expect(applyWith(2, true).classList.contains('subtitle-scroll')).toBe(
      false
    );
  });

  it('does not scroll a multi-line subtitle with the setting off', () => {
    expect(applyWith(2, false).classList.contains('subtitle-scroll')).toBe(
      false
    );
  });

  // The CSS fast path runs before the render, so a line count change lands at once with the setting it is passed
  it.each([true, false])(
    'derives the same class on the CSS fast path (setting %s)',
    (overflowScroll) => {
      const container = document.createElement('div');
      const config = {
        get: (key: string) => (key === 'subtitleLines' ? 1 : undefined),
      } as unknown as BasesViewConfig;

      applyCssOnlySettings(config, container, overflowScroll);

      expect(container.classList.contains('subtitle-scroll')).toBe(
        overflowScroll
      );
    }
  );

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
  const app = makeRenderApp();

  const cardData = (title?: string) =>
    ({ path: 'Note.md', title, properties: [] }) as unknown as CardData;

  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({ ...VIEW_DEFAULTS, openOnTitle: false, ...over }) as ResolvedSettings;

  const container = useCardContainer();

  it('opens on the card when open-on-title has no title to bind to', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings({ openOnTitle: true, titleProperty: '' })
    );

    expect(el.querySelector('.card-title')).toBeNull();
    expect(el.classList.contains('clickable-card')).toBe(true);
    expect(el.getAttribute('draggable')).toBe('true');
  });

  it('leaves a titled card bound to its title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData('Some title'),
      NOTE_ENTRY,
      settings({ openOnTitle: true, titleProperty: 'note.title' })
    );

    expect(el.querySelector('a.card-title-text')).not.toBeNull();
    expect(el.classList.contains('clickable-card')).toBe(false);
    expect(el.getAttribute('draggable')).toBeNull();
  });

  // The empty-value marker is itself the link, so the card must not take over.
  it('leaves a card whose title property resolves to the empty marker bound to its title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings({ openOnTitle: true, titleProperty: 'note.title' })
    );

    const link = el.querySelector('a.card-title-text');
    expect(link).not.toBeNull();
    expect(link!.classList.contains('empty-value-marker')).toBe(true);
    expect(el.classList.contains('clickable-card')).toBe(false);
  });

  it('leaves open-on-card untouched when there is no title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings({ openOnTitle: false, titleProperty: '' })
    );

    expect(el.classList.contains('clickable-card')).toBe(true);
  });
});

describe('per-card colour overrides', () => {
  const TITLE_VAR = '--dynamic-views-title-color-property';
  const CARD_VAR = '--dynamic-views-card-background-property';

  const app = makeRenderApp();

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

  const container = useCardContainer();

  it('renderCard writes every override it is given', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ [TITLE_VAR]: '#ff0000', [CARD_VAR]: 'rebeccapurple' }),
      NOTE_ENTRY,
      settings()
    );

    expect(el.style.getPropertyValue(TITLE_VAR)).toBe('#ff0000');
    expect(el.style.getPropertyValue(CARD_VAR)).toBe('rebeccapurple');
  });

  it('renderCard writes nothing when the card carries no overrides', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(el.style.getPropertyValue(TITLE_VAR)).toBe('');
    expect(el.style.getPropertyValue(CARD_VAR)).toBe('');
  });

  it('updateCardContent writes the override on a reused card', () => {
    const cardEl = buildCard();

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ [TITLE_VAR]: '#00ff00' }),
      NOTE_ENTRY,
      settings()
    );

    expect(cardEl.style.getPropertyValue(TITLE_VAR)).toBe('#00ff00');
  });

  // The element outlives the data, so a variable the new data drops has to go.
  it('updateCardContent clears an override the new data no longer carries', () => {
    const cardEl = buildCard();
    cardEl.style.setProperty(TITLE_VAR, '#00ff00');
    cardEl.style.setProperty(CARD_VAR, '#0000ff');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ [TITLE_VAR]: '#123456' }),
      NOTE_ENTRY,
      settings()
    );

    expect(cardEl.style.getPropertyValue(TITLE_VAR)).toBe('#123456');
    expect(cardEl.style.getPropertyValue(CARD_VAR)).toBe('');
  });

  it('updateCardContent clears every override when the new data carries none', () => {
    const cardEl = buildCard();
    cardEl.style.setProperty(TITLE_VAR, '#00ff00');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(cardEl.style.getPropertyValue(TITLE_VAR)).toBe('');
  });
});

/** One stand-in cover: the card field that selects it, the card-level marker it sets, and the check for what fills it. */
interface StandInCoverCase {
  kind: 'color' | 'icon' | 'emoji';
  fields: Partial<CardData>;
  /** The card-level twin of the surface marker, or null for a color, whose surface is a tinted one. */
  cardMarker: string | null;
  checkFill: (coverEl: HTMLElement) => void;
}

describe.each<StandInCoverCase>([
  {
    kind: 'color',
    fields: { imageColor: 'red' },
    cardMarker: null,
    checkFill: (coverEl) => {
      expect(
        coverEl.style.getPropertyValue('--dynamic-views-image-color')
      ).toBe('red');
    },
  },
  {
    kind: 'icon',
    fields: { imageIcon: 'lucide-mails' },
    cardMarker: 'has-image-icon',
    // The mock setIcon records the id it was handed rather than building an SVG
    checkFill: (coverEl) => {
      expect(coverEl.getAttribute('data-icon')).toBe('lucide-mails');
    },
  },
  {
    kind: 'emoji',
    fields: { imageEmoji: '🎉' },
    cardMarker: 'has-image-emoji',
    // Two levels are required: container-type: size on the padding-driven .card-cover resolves cqmin to 0px, so the abspos child is the container
    checkFill: (coverEl) => {
      const box = coverEl.querySelector<HTMLElement>(
        '.dynamic-views-image-emoji'
      );
      expect(box).not.toBeNull();
      expect(box!.children).toHaveLength(1);
      expect(box!.firstElementChild!.tagName).toBe('SPAN');
      expect(box!.firstElementChild!.textContent).toBe('🎉');
    },
  },
])('renderCard — $kind cover', ({ kind, fields, cardMarker, checkFill }) => {
  const app = makeRenderApp();
  const container = useCardContainer();
  let cardEl: HTMLElement;

  beforeEach(() => {
    cardEl = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        properties: [],
        ...fields,
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        imageFormat: 'cover',
        imagePosition: 'top',
        imageProperty: 'note.swatch',
      })
    ).el;
  });

  // Without a known ratio the Grid cover-bottom and Masonry contain rules
  // collapse the cover to zero height — nothing ever loads to measure it
  it('declares the ratio up front', () => {
    expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
      'var(--dynamic-views-image-aspect-ratio)'
    );
  });

  it('builds a marked cover carrying its fill', () => {
    const coverEl = cardEl.querySelector<HTMLElement>('.card-cover');

    expect(coverEl).not.toBeNull();
    expect(coverEl!.classList.contains(`image-${kind}`)).toBe(true);
    expect(cardEl.classList.contains('has-cover')).toBe(true);
    checkFill(coverEl!);
  });

  // The forced-tint text overrides key on the card, and :has() is barred here
  it('marks the card so forced tints can exclude an untinted surface', () => {
    for (const marker of ['has-image-icon', 'has-image-emoji']) {
      expect(cardEl.classList.contains(marker)).toBe(marker === cardMarker);
    }
  });

  it('builds no image and no placeholder', () => {
    expect(cardEl.querySelector('img')).toBeNull();
    expect(cardEl.querySelector('.dynamic-views-image-embed')).toBeNull();
    expect(cardEl.querySelector('.card-cover-placeholder')).toBeNull();
    expect(cardEl.classList.contains('has-cover-placeholder')).toBe(false);
  });
});

// Every format builds its stand-in through the same builder as the cover, which the suites above pin in detail
describe('renderCard — stand-in poster, backdrop and thumbnail', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  const render = (imageFormat: 'poster' | 'backdrop' | 'thumbnail') =>
    rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        imageIcon: 'lucide-mails',
        properties: [],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({ imageFormat, imageProperty: 'note.swatch' })
    ).el;

  it.each([
    { imageFormat: 'poster', surface: '.card-poster', cardClass: 'has-poster' },
    {
      imageFormat: 'backdrop',
      surface: '.card-backdrop',
      cardClass: 'has-backdrop',
    },
    { imageFormat: 'thumbnail', surface: '.card-thumbnail', cardClass: null },
  ] as const)(
    'builds a marked $imageFormat carrying the glyph',
    ({ imageFormat, surface, cardClass }) => {
      const cardEl = render(imageFormat);
      const surfaceEl = cardEl.querySelector<HTMLElement>(surface);

      expect(surfaceEl).not.toBeNull();
      expect(surfaceEl!.classList.contains('image-icon')).toBe(true);
      expect(surfaceEl!.getAttribute('data-icon')).toBe('lucide-mails');
      if (cardClass) expect(cardEl.classList.contains(cardClass)).toBe(true);
      expect(cardEl.querySelector('img')).toBeNull();
    }
  );

  // The fade mode's veil lives in the gradient child, so a poster with nothing to load needs one as much as an image poster does
  it('gives a stand-in poster its gradient', () => {
    const posterEl = render('poster').querySelector('.card-poster');

    expect(posterEl!.querySelector(':scope > .poster-gradient')).not.toBeNull();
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
      viewSettings({ viewBackgroundColor: 'nord' })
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
        viewBackgroundColor: 'custom',
        viewBackgroundColorCustom: '#123456',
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
      mockConfig({ titleColor: 'blue', viewBackgroundColor: 'nord' }),
      container,
      false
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
    applyCssOnlySettings(mockConfig({ titleColor: 'blue' }), container, false);

    applyCssOnlySettings(mockConfig({}), container, false);

    expect(container.classList.contains('dynamic-views-title-color-blue')).toBe(
      true
    );
  });

  // A hand-edited .base file can carry anything. A value with a space threw
  // InvalidCharacterError out of classList.add, synchronously inside
  // onDataUpdated and before the render was queued — so the render never ran,
  // repairConfig() never repaired the value, and the view stayed blank.
  it('ignores a value classList cannot accept instead of throwing', () => {
    const { container } = mountView();
    applyCssOnlySettings(mockConfig({ titleColor: 'blue' }), container, false);

    expect(() =>
      applyCssOnlySettings(
        mockConfig({ titleColor: 'light blue' }),
        container,
        false
      )
    ).not.toThrow();
    expect(container.classList.contains('dynamic-views-title-color-blue')).toBe(
      true
    );
  });

  it('leaves no stray class for a value outside the option list', () => {
    const { container } = mountView();

    applyCssOnlySettings(
      mockConfig({ titleColor: 'chartreuse' }),
      container,
      false
    );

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
  const openLinkText = vi.fn();
  const trigger = vi.fn();
  const app = { ...makeRenderApp(), workspace: { trigger, openLinkText } };

  /** jsdom lays nothing out: hand both measurements one rect covering (10,10). */
  const INK_RECT = {
    left: 0,
    top: 0,
    right: 100,
    bottom: 20,
    width: 100,
    height: 20,
  };

  const container = useCardContainer();
  let realRangeRects: unknown;
  let realElementRect: unknown;

  beforeEach(() => {
    realRangeRects = Range.prototype.getClientRects;
    realElementRect = Element.prototype.getBoundingClientRect;
    (Range.prototype as unknown as { getClientRects: unknown }).getClientRects =
      () => [INK_RECT];
    (
      Element.prototype as unknown as { getBoundingClientRect: unknown }
    ).getBoundingClientRect = () => INK_RECT;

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
  });

  function renderTitleLink(): HTMLElement {
    const { el } = rendererFor(app).renderCard(
      container(),
      { path: 'Note.md', title: 'Some title', properties: [] } as never,
      NOTE_ENTRY,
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
  const app = makeRenderApp();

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

  const container = useCardContainer();

  beforeEach(() => {
    vi.mocked(getFileTypeIcon).mockReturnValue(null);
  });

  const iconOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('.card-title-icon');

  it('renders the resolved icon in place of the file-type icon', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData('lucide-mails', 'Note.png'),
      NOTE_ENTRY,
      settings()
    );

    const icons = el.querySelectorAll('.card-title-icon');
    expect(icons).toHaveLength(1);
    expect(iconOf(el)!.getAttribute('data-icon')).toBe('lucide-mails');
    expect(iconOf(el)!.classList.contains('is-custom')).toBe(true);
  });

  it('marks a file-type icon as not custom', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(undefined, 'Note.png'),
      NOTE_ENTRY,
      settings()
    );

    expect(iconOf(el)!.getAttribute('data-icon')).toBe('image');
    expect(iconOf(el)!.classList.contains('is-custom')).toBe(false);
  });

  // An unresolved name must leave no span: an empty one still carries its
  // margin, showing as a phantom gap before the title.
  it('builds no span when nothing resolves', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(iconOf(el)).toBeNull();
  });

  it('renders the icon inside the link when open-on-title is on', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData('lucide-mails'),
      NOTE_ENTRY,
      settings({ openOnTitle: true })
    );

    expect(
      el.querySelector('a.card-title-text .card-title-icon')
    ).not.toBeNull();
  });

  it('updateCardContent swaps the icon on a reused card', () => {
    const cardEl = buildCard('lucide-mails', true);

    rendererFor(app).updateCardContent(
      cardEl,
      cardData('lucide-star'),
      NOTE_ENTRY,
      settings()
    );

    expect(iconOf(cardEl)!.getAttribute('data-icon')).toBe('lucide-star');
    expect(iconOf(cardEl)!.classList.contains('is-custom')).toBe(true);
  });

  it('updateCardContent adds an icon the card did not have', () => {
    const cardEl = buildCard();

    rendererFor(app).updateCardContent(
      cardEl,
      cardData('lucide-mails'),
      NOTE_ENTRY,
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

    rendererFor(app).updateCardContent(
      cardEl,
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(iconOf(cardEl)).toBeNull();
  });

  // Clearing the icon property of a non-Markdown file falls back to its
  // file-type icon, not to no icon at all.
  it('updateCardContent falls back to the file-type icon', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');
    const cardEl = buildCard('lucide-mails', true);

    rendererFor(app).updateCardContent(
      cardEl,
      cardData(undefined, 'Note.png'),
      NOTE_ENTRY,
      settings()
    );

    expect(iconOf(cardEl)!.getAttribute('data-icon')).toBe('image');
    expect(iconOf(cardEl)!.classList.contains('is-custom')).toBe(false);
  });
});

describe('renderCard — promoted marker slot', () => {
  const app = makeRenderApp();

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

  const container = useCardContainer();

  beforeEach(() => {
    vi.mocked(getFileTypeIcon).mockReturnValue(null);
    vi.mocked(getFileExtInfo).mockReturnValue(null);
  });

  const rowOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>(
      '.card-title-area > .card-title-block > .card-title-markers'
    );

  it('promotes an Icon property glyph into a marker row', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails' }),
      NOTE_ENTRY,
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
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ emoji: '🎉' }),
      NOTE_ENTRY,
      settings()
    );

    const row = rowOf(el);
    expect(row!.querySelector('.card-title-emoji')!.textContent).toBe('🎉');
    expect(row!.querySelector('.card-title-icon')).toBeNull();
  });

  // No marker resolves, so a header here would be a phantom gap.
  it('builds no header for a titleless Markdown card with nothing to show', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  // The position setting governs an Icon property glyph only. A file-type glyph
  // never promotes, so a titleless card carrying nothing else must build no row
  // — and no empty header to hold one, which is what has-title-block gates.
  it('builds no row for a file-type glyph on a titleless card', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ path: 'Note.png' }),
      NOTE_ENTRY,
      settings()
    );

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(el.querySelector('.card-title-area')).toBeNull();
    expect(el.classList.contains('has-title-block')).toBe(false);
  });

  // A property glyph on the same card still promotes — the two are decoupled.
  it('promotes a property glyph while a file-type glyph is available', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ path: 'Note.png', icon: 'lucide-mails' }),
      NOTE_ENTRY,
      settings()
    );

    const iconEl = rowOf(el)!.querySelector('.card-title-icon');
    expect(iconEl).not.toBeNull();
    expect(iconEl!.classList.contains('is-custom')).toBe(true);
  });

  // The badge never promotes: it annotates a filename, and a titleless card has
  // no filename for it to annotate.
  it('builds no header for an extension badge with no icon property', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');
    vi.mocked(getFileExtInfo).mockReturnValue({ ext: '.png' });

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ path: 'Note.png' }),
      NOTE_ENTRY,
      settings()
    );

    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  it.each([[false], [true]])(
    'leaves a titled card building its markers in the title (openOnTitle %s)',
    (openOnTitle) => {
      const { el } = rendererFor(app).renderCard(
        container(),
        cardData({ title: 'Note', icon: 'lucide-mails' }),
        NOTE_ENTRY,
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

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({
        icon: 'lucide-mails',
        hasValidUrl: true,
        urlValue: 'https://example.com',
      }),
      NOTE_ENTRY,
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
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails' }),
      NOTE_ENTRY,
      settings()
    );
    expect(rowOf(el)).not.toBeNull();

    rendererFor(app).updateCardContent(el, cardData(), NOTE_ENTRY, settings());

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(el.querySelector('.card-title-block')).toBeNull();
    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  it('swaps the glyph in the row without rebuilding it', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails' }),
      NOTE_ENTRY,
      settings()
    );
    const rowBefore = rowOf(el);

    rendererFor(app).updateCardContent(
      el,
      cardData({ icon: 'lucide-star' }),
      NOTE_ENTRY,
      settings()
    );

    expect(rowOf(el)).toBe(rowBefore);
    expect(
      rowOf(el)!.querySelector('.card-title-icon')!.getAttribute('data-icon')
    ).toBe('lucide-star');
  });
});

describe('renderCard — icon position', () => {
  const app = makeRenderApp();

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

  const container = useCardContainer();

  beforeEach(() => {
    vi.mocked(getFileTypeIcon).mockReturnValue(null);
    vi.mocked(getFileExtInfo).mockReturnValue(null);
  });

  it('puts the glyph in its own row above the title with Up top', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails' }),
      NOTE_ENTRY,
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

  it('keeps the extension badge beside the title when the glyph moves up', () => {
    vi.mocked(getFileExtInfo).mockReturnValue({ ext: '.png' });

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ path: 'Note.png', icon: 'lucide-mails' }),
      NOTE_ENTRY,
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
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', textPreview: 'Body text' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
    expect(host.classList).toContain('marker-host');
    expect(el.classList).toContain('has-promoted-markers');
  });

  it('homes a Right row on the body when the card has no title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', textPreview: 'Body text', title: '' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'right', titleProperty: '' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-body');
    expect(host.classList).toContain('marker-host');
  });

  // An empty body is display: none, which would take the glyph down with it.
  it('falls back to the content box when the card has no text at all', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', title: '' }),
      NOTE_ENTRY,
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
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', title: '', textPreview: 'Body text' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left', titleProperty: '' })
    );
    expect(
      el.querySelector('.card-title-markers')!.parentElement!.classList
    ).toContain('card-body');

    // The state an edit that clears every value leaves behind.
    el.querySelector('.card-previews')!.remove();
    rendererFor(app).updateCardContent(
      el,
      cardData({ icon: 'lucide-mails', title: '' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left', titleProperty: '' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
    expect(el.querySelectorAll('.marker-host')).toHaveLength(1);
  });

  it('leaves the glyph in the title line with Beside title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails' }),
      NOTE_ENTRY,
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
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );
    expect(el.querySelector('.card-title-markers')).toBeNull();

    rendererFor(app).updateCardContent(
      el,
      cardData({ icon: 'lucide-mails' }),
      NOTE_ENTRY,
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
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );

    rendererFor(app).updateCardContent(
      el,
      cardData(),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(el.querySelector('.card-title-block')).not.toBeNull();
    expect(el.querySelector('.card-title')).not.toBeNull();
  });
});

describe('title emoji', () => {
  const app = makeRenderApp();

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

  const container = useCardContainer();

  beforeEach(() => {
    vi.mocked(getFileTypeIcon).mockReturnValue(null);
  });

  const emojiOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('.card-title-emoji');

  it('builds an emoji span and no icon span', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ emoji: '🎉' }),
      NOTE_ENTRY,
      settings()
    );

    expect(emojiOf(el)).not.toBeNull();
    expect(el.querySelector('.card-title-icon')).toBeNull();
  });

  // No trailing space: the span floats, and the gap comes from its own
  // margin-right, matching the icon. A space on a float collapses away anyway.
  it('holds the emoji alone, with no trailing space', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ emoji: '🎉' }),
      NOTE_ENTRY,
      settings()
    );

    expect(emojiOf(el)!.textContent).toBe('🎉');
  });

  // Without the gate on the icon chain, a non-Markdown file gets both markers.
  it('suppresses the file-type icon', () => {
    vi.mocked(getFileTypeIcon).mockReturnValue('image');

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ emoji: '🎉' }, 'Note.png'),
      NOTE_ENTRY,
      settings()
    );

    expect(el.querySelectorAll('.card-title-icon')).toHaveLength(0);
    expect(el.querySelectorAll('.card-title-emoji')).toHaveLength(1);
  });

  it('renders the emoji inside the link when open-on-title is on', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ emoji: '🎉' }),
      NOTE_ENTRY,
      settings({ openOnTitle: true })
    );

    expect(
      el.querySelector('a.card-title-text .card-title-emoji')
    ).not.toBeNull();
  });

  it('updateCardContent replaces an icon span with an emoji span', () => {
    const cardEl = buildCard('icon');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ emoji: '🎉' }),
      NOTE_ENTRY,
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

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ icon: 'lucide-star' }),
      NOTE_ENTRY,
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

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ emoji: '🔥' }),
      NOTE_ENTRY,
      settings()
    );

    expect(cardEl.querySelectorAll('.card-title-emoji')).toHaveLength(1);
    expect(emojiOf(cardEl)!.textContent).toBe('🔥');
  });

  it('updateCardContent removes the emoji when nothing resolves', () => {
    const cardEl = buildCard('emoji');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(emojiOf(cardEl)).toBeNull();
    expect(cardEl.querySelector('.card-title-icon')).toBeNull();
  });

  // The title's own text node must survive the marker swap — updateTitleText
  // rewrites the first DIRECT text node, which the span's space is not.
  it('leaves the title text intact across a swap', () => {
    const cardEl = buildCard('emoji');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ emoji: '🔥' }),
      NOTE_ENTRY,
      settings()
    );

    // No space between them: the gap is the emoji span's margin, not a
    // character, so the concatenated text content runs them together.
    expect(cardEl.querySelector('.card-title-text')!.textContent).toBe(
      '🔥Note'
    );
  });
});

describe('renderCard — multi-glyph emoji cover', () => {
  const app = makeRenderApp();

  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      imageEmoji: '🎉🔥✨',
      properties: [],
    }) as unknown as CardData;

  const settings = () =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat: 'cover',
      imagePosition: 'top',
      imageProperty: 'note.swatch',
    }) as ResolvedSettings;

  const container = useCardContainer();

  // A run is divided down by its glyph count, or place-items: center cannot
  // centre the wrapped, left-stacked line a same-width box would produce.
  it('sizes the advance to the glyph count of a multi-glyph run', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    const box = el.querySelector<HTMLElement>('.dynamic-views-image-emoji');
    expect(box).not.toBeNull();
    expect(
      box!.style.getPropertyValue('--dynamic-views-image-emoji-advance')
    ).toBe('3');
    expect(box!.firstElementChild!.textContent).toBe('🎉🔥✨');
  });
});

// ---------------------------------------------------------------------------
// Sidebar swipe opt-out — which image surfaces claim horizontal touch
// ---------------------------------------------------------------------------

/**
 * Obsidian's drawer detector is a bubble-phase `touchstart` listener on an
 * ancestor container: it walks up from the target and bails on the first
 * `data-ignore-swipe`. A surface that owns horizontal touch has to carry the
 * attribute or the sidebar opens mid-gesture.
 *
 * Unconditional, NOT gated on `preventSidebarSwipe` — that setting is about
 * horizontal SCROLLING elsewhere in the view.
 */
describe('renderCard — multi-image sidebar swipe opt-out', () => {
  const app = makeRenderApp();

  /** Absolute URLs so jsdom's `img.src` reflects them back unchanged — the failure
   *  path matches the failed src against this array by value. */
  const IMAGE_URLS = ['https://example.com/a.png', 'https://example.com/b.png'];

  const cardData = (imageUrl: string[] = IMAGE_URLS) =>
    ({
      path: 'Note.md',
      title: 'Note',
      imageUrl,
      properties: [],
    }) as unknown as CardData;

  /** The cover navigation mode the next render reads — scrub unless a test switches it. */
  let coverNavigation: 'scrub' | 'slide' = 'scrub';

  // Multi-image affordances at all, in the mode the test asks for — the cover gate reads both navigation settings.
  const settings = (imageFormat: 'cover' | 'thumbnail') =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat,
      imagePosition: 'top',
      imageProperty: 'note.image',
      coverDisableNavigation: false,
      coverNavigation,
      thumbnailDisableNavigation: false,
    }) as ResolvedSettings;

  const container = useCardContainer();
  let navigateMock: Mock;

  const render = (
    format: 'cover' | 'thumbnail',
    urls: string[] = IMAGE_URLS
  ): HTMLElement =>
    rendererFor(app).renderCard(
      container(),
      cardData(urls),
      NOTE_ENTRY,
      settings(format)
    ).el;

  beforeEach(() => {
    // Both modes register with the shared per-window observer that resets them to the first frame when the view reappears
    (
      window as unknown as { IntersectionObserver: unknown }
    ).IntersectionObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getCachedBlobUrl).mockImplementation((url) => url);
    navigateMock = vi.fn();
    vi.mocked(createSlideshowNavigator).mockReturnValue({
      navigate: navigateMock,
      reset: vi.fn(),
    });
    coverNavigation = 'scrub';
    // Cleared, not just reset — the preload-claim tests below index
    // createPreloadState's calls by position, and a call left over from an
    // earlier test would shift that index.
    vi.mocked(createPreloadState).mockClear();
    vi.mocked(focusFrame).mockClear();
    vi.mocked(setupHoverZoomEligibility).mockClear();
  });

  afterEach(() => {
    // Mutated directly (not a fresh object per test), so tests that flip it
    // must restore it or the flag would leak into every test defined after.
    app.isMobile = false;
  });

  // A failure from an earlier draw, a temporary one included, must not hide the picture: each draw tries it again, as native Cards view does
  it('renders a picture that failed on an earlier draw, and forgets that failure', () => {
    const url = 'https://example.com/retried.png';
    brokenImageUrls.add(url);

    const cardEl = render('cover', [url]);

    expect(cardEl.querySelector<HTMLImageElement>('.card-cover img')!.src).toBe(
      url
    );
    expect(cardEl.classList.contains('has-cover-placeholder')).toBe(false);
    expect(brokenImageUrls.has(url)).toBe(false);
  });

  it('marks a scrubbable cover', () => {
    const coverEl = render('cover').querySelector<HTMLElement>('.card-cover');

    expect(coverEl!.classList.contains('multi-image')).toBe(true);
    expect(coverEl!.dataset.ignoreSwipe).toBe('true');
    expect(setViewerImageSet).toHaveBeenCalledWith(
      coverEl!.querySelector('.dynamic-views-image-embed'),
      expect.objectContaining({ imageUrls: IMAGE_URLS })
    );
  });

  it('marks a scrubbable thumbnail', () => {
    const thumbEl =
      render('thumbnail').querySelector<HTMLElement>('.card-thumbnail');

    expect(thumbEl!.classList.contains('multi-image')).toBe(true);
    expect(thumbEl!.dataset.ignoreSwipe).toBe('true');
    expect(setViewerImageSet).toHaveBeenCalledWith(
      thumbEl!.querySelector('.dynamic-views-image-embed'),
      expect.objectContaining({ imageUrls: IMAGE_URLS })
    );
  });

  // Unlike scrub, slide never sets the attribute: Obsidian's own reader of it
  // only runs on mobile, and slide never renders there.
  it('leaves a slide-mode cover unmarked', () => {
    coverNavigation = 'slide';

    const slideshowEl = render('cover').querySelector<HTMLElement>(
      '.card-cover-slideshow'
    );

    expect(slideshowEl).not.toBeNull();
    expect(slideshowEl!.dataset.ignoreSwipe).toBeUndefined();
    expect(setViewerImageSet).toHaveBeenCalledWith(
      slideshowEl!.querySelector('.dynamic-views-image-embed'),
      expect.objectContaining({ imageUrls: IMAGE_URLS })
    );
  });

  // Slide is desktop-only: mobile routes a cover to the scrub surface whatever the setting says.
  it('renders a scrub surface on mobile even in slide mode', () => {
    app.isMobile = true;
    coverNavigation = 'slide';

    const cardEl = render('cover');
    const coverEl = cardEl.querySelector<HTMLElement>('.card-cover');

    expect(coverEl!.classList.contains('multi-image')).toBe(true);
    expect(cardEl.querySelector('.card-cover-slideshow')).toBeNull();
  });

  // Regression guard for the new isMobile branch below — proves the desktop
  // arm still wires eligibility rather than the condition always skipping it.
  it('wires hover-zoom eligibility on desktop (scrub mode)', () => {
    render('cover');

    expect(setupHoverZoomEligibility).toHaveBeenCalled();
  });

  // The zoom CSS is gated to body:not(.is-mobile) (see
  // card/_cover-elements.scss), so tracking eligibility on mobile would churn
  // classes no rule ever reads.
  it('skips hover-zoom eligibility wiring on mobile (scrub mode)', () => {
    app.isMobile = true;

    render('cover');

    expect(setupHoverZoomEligibility).not.toHaveBeenCalled();
  });

  // Slide is desktop-only now, so renderSlideshow wires hover-zoom eligibility
  // unconditionally — there is no longer a mobile branch to skip it.
  it('wires hover-zoom eligibility on the slide path', () => {
    coverNavigation = 'slide';

    const cardEl = render('cover');

    expect(cardEl.querySelector('.card-cover-slideshow')).not.toBeNull();
    expect(setupHoverZoomEligibility).toHaveBeenCalled();
  });

  // Positive evidence only: a surface with one image never navigates, so the
  // sidebar keeps its gesture.
  it('leaves a single-image cover unmarked', () => {
    const coverEl = render('cover', [IMAGE_URLS[0]]).querySelector<HTMLElement>(
      '.card-cover'
    );

    expect(coverEl!.dataset.ignoreSwipe).toBeUndefined();
  });

  // Degrading to one valid image drops every multi-image affordance, so the
  // gesture has to go back to the sidebar with them.
  it('gives the gesture back when the set degrades to one image', () => {
    const cardEl = render('cover');
    const coverEl = cardEl.querySelector<HTMLElement>('.card-cover')!;
    const imgEl = coverEl.querySelector<HTMLImageElement>(
      '.slideshow-img-current'
    )!;

    imgEl.dispatchEvent(new Event('error'));

    expect(coverEl.dataset.ignoreSwipe).toBeUndefined();
    expect(coverEl.classList.contains('multi-image')).toBe(false);
    expect(coverEl.classList.contains('slideshow-single')).toBe(true);
  });

  // Driven through the callback `createPreloadBrokenHandler` is handed, because
  // `slideshow.ts` is mocked here — the navigator's own degrade branch is
  // unreachable from this file and belongs with the navigator's tests.
  it('marks a slide cover single when the set degrades to one image', () => {
    coverNavigation = 'slide';

    const cardEl = render('cover');
    const slideshowEl = cardEl.querySelector<HTMLElement>(
      '.card-cover-slideshow'
    )!;

    const onReduced = vi
      .mocked(createPreloadBrokenHandler)
      .mock.calls.at(-1)?.[2];
    expect(onReduced).toBeTypeOf('function');
    onReduced!();

    expect(slideshowEl.classList.contains('slideshow-single')).toBe(true);
  });

  // The user triggers a preload claim; automatic recovery does not — a card
  // whose first image fails at render time must not take the link from the
  // card the user is actively navigating. The navigator itself claims, for
  // its user navigations only, and owns the first frame's recovery too
  // (slideshow-navigator.test.ts); what the renderer owes it is the card's
  // preload state.
  describe('slide cover preload claim', () => {
    beforeEach(() => {
      coverNavigation = 'slide';
    });

    it("hands the navigator the card's preload state", () => {
      render('cover');

      expect(
        vi.mocked(createSlideshowNavigator).mock.calls.at(-1)?.[0].preloadState
      ).toBe(vi.mocked(createPreloadState).mock.results[0].value);
    });

    it('navigates when the swipe gesture commits a navigation', () => {
      render('cover');

      const navigate = vi.mocked(setupSwipeGestures).mock.calls.at(-1)?.[2];
      expect(navigate).toBeTypeOf('function');
      navigate!(1, true);

      expect(navigateMock).toHaveBeenCalledWith(1, true);
    });

    it('navigates on an arrow click', () => {
      const cardEl = render('cover');
      const rightArrow = cardEl.querySelector<HTMLElement>(
        '.slideshow-nav-right'
      )!;

      rightArrow.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true })
      );

      expect(navigateMock).toHaveBeenCalledWith(1);
    });

    // The navigator watches the first frame itself, so a watcher here as well would step the cover twice for one failure
    it('leaves a first image that fails at render time to the navigator', () => {
      const cardEl = render('cover');
      const currentImg = cardEl.querySelector<HTMLImageElement>(
        '.slideshow-img-current'
      )!;

      currentImg.dispatchEvent(new Event('error'));

      expect(navigateMock).not.toHaveBeenCalled();
      expect(focusFrame).not.toHaveBeenCalled();
    });
  });

  // A cover whose every image failed used to get the placeholder alone, with no
  // image-ready and no ratio, so it stayed collapsed; it now takes the same
  // settle as every other failure path.
  it('settles a slide cover through the shared failure schedule once every image has failed', () => {
    coverNavigation = 'slide';
    vi.mocked(scheduleAllImagesFailed).mockClear();

    const cardEl = render('cover');
    const { onAllFailed } =
      vi.mocked(createSlideshowNavigator).mock.calls.at(-1)?.[0] ?? {};
    expect(onAllFailed).toBeTypeOf('function');
    onAllFailed!();

    expect(scheduleAllImagesFailed).toHaveBeenCalledWith(
      cardEl.querySelector('.slideshow-img-current'),
      cardEl,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        onLayoutUpdate: expect.any(Function),
        onFailed: expect.any(Function),
      })
    );
  });
});

// Several images with no way to navigate them — a cover with navigation off, a thumbnail with scrubbing off — render one element, which falls back through the set as each image fails
describe('renderCard — sequential image fallback', () => {
  const app = makeRenderApp();

  const IMAGE_URLS = [
    'https://example.com/fallback-a.png',
    'https://example.com/fallback-b.png',
    'https://example.com/fallback-c.png',
  ];

  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      imageUrl: IMAGE_URLS,
      properties: [],
    }) as unknown as CardData;

  const settings = (imageFormat: 'cover' | 'thumbnail') =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat,
      imagePosition: 'top',
      imageProperty: 'note.image',
      coverDisableNavigation: true,
      thumbnailDisableNavigation: true,
    }) as ResolvedSettings;

  const container = useCardContainer();

  const render = (format: 'cover' | 'thumbnail'): HTMLElement =>
    rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings(format)
    ).el;

  beforeEach(() => {
    vi.mocked(getCachedBlobUrl).mockImplementation((url) => url);
    vi.mocked(setupSequentialFallback).mockClear();
  });

  // The fallback itself is image-loader.ts's, shared with the backdrop loader; the renderer owes it the element, the whole set and how a frame is shown
  it.each([
    ['cover', '.card-cover'],
    ['thumbnail', '.card-thumbnail'],
  ] as const)(
    "hands a %s's element and whole set to the shared fallback",
    (format, surface) => {
      const cardEl = render(format);
      const img = cardEl.querySelector<HTMLImageElement>(`${surface} img`)!;

      expect(img.getAttribute('src')).toBe(IMAGE_URLS[0]);
      expect(setupSequentialFallback).toHaveBeenCalledTimes(1);
      expect(setupSequentialFallback).toHaveBeenCalledWith(
        img,
        cardEl,
        IMAGE_URLS,
        expect.objectContaining({
          signal: expect.any(AbortSignal),
          onFailed: expect.any(Function),
          show: expect.any(Function),
        })
      );
    }
  );

  // The shown source may be the blob fallback's, but the frame record keeps the set entry every broken-image reader looks up
  it('shows the next frame from its cached blob, recording the set entry', () => {
    const blobUrl = 'blob:app://obsidian.md/fallback-b';
    vi.mocked(getCachedBlobUrl).mockImplementation((url) =>
      url === IMAGE_URLS[1] ? blobUrl : url
    );
    const img =
      render('cover').querySelector<HTMLImageElement>('.card-cover img')!;
    const { show } = vi.mocked(setupSequentialFallback).mock.calls[0][3];

    show(IMAGE_URLS[1]);

    expect(img.getAttribute('src')).toBe(blobUrl);
    expect(frameRaw(img)).toBe(IMAGE_URLS[1]);
  });
});

// Obsidian's createEl applies attr before it appends, building the element in the document the parent's createEl belongs to — the main window's for a view in a popout — so a src passed there would start its load in a document the img then leaves. tests/setup.ts's createEl keeps that order.
describe('renderCard — card image src', () => {
  const app = makeRenderApp();
  const container = useCardContainer();
  const IMAGE_URL = 'https://example.com/src-order.png';

  it.each(['poster', 'backdrop', 'cover', 'thumbnail'] as const)(
    'gives a %s image its src only once the img is in the card',
    (imageFormat) => {
      const createEl = vi.spyOn(Node.prototype, 'createEl');
      try {
        const cardEl = rendererFor(app).renderCard(
          container(),
          {
            path: 'Note.md',
            title: 'Note',
            imageUrl: [IMAGE_URL],
            properties: [],
          } as unknown as CardData,
          NOTE_ENTRY,
          viewSettings({ imageFormat, imageProperty: 'note.image' })
        ).el;

        expect(cardEl.querySelector('img')?.getAttribute('src')).toBe(
          IMAGE_URL
        );
        const imgCalls = createEl.mock.calls.filter(([tag]) => tag === 'img');
        expect(imgCalls.length).toBeGreaterThan(0);
        const srcThroughAttr = imgCalls.filter(
          ([, info]) => typeof info === 'object' && !!info.attr?.src
        );
        expect(srcThroughAttr).toEqual([]);
      } finally {
        createEl.mockRestore();
      }
    }
  );
});

describe('SharedCardRenderer.cleanup — Mod preview suppression', () => {
  /** Only the fields cleanup() touches, so the method can run on a synthetic `this`. */
  const makeStub = () => ({
    iconAlignmentMeasured: true,
    releaseModNavSuppression: vi.fn(),
    cardSizeObserver: null,
    cardSizeObserverWin: null,
    activeScope: null,
    app: {},
    cardAbortControllers: new Set(),
    propertyRerenderController: new Map(),
    subtitleRerenderController: new Map(),
    urlButtonRerenderController: new Map(),
    viewerCleanupFns: new Map(),
    viewerClones: new Map(),
  });

  it('keeps the suppression through a per-render cleanup, which a Mod+Backspace delete triggers while Mod is still down', () => {
    const stub = makeStub();
    SharedCardRenderer.prototype.cleanup.call(stub as never);
    expect(stub.releaseModNavSuppression).not.toHaveBeenCalled();
  });

  it('releases the suppression when the view itself is torn down', () => {
    const stub = makeStub();
    SharedCardRenderer.prototype.cleanup.call(stub as never, true);
    expect(stub.releaseModNavSuppression).toHaveBeenCalledTimes(1);
  });
});

// A virtual-scroll unmount runs only the card's own cleanup until the next full render, so whatever the renderer still holds for the card keeps its detached DOM reachable until then
describe('SharedCardRenderer — per-card cleanup', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  const cardData = (path: string, imageUrl: string[] = []): CardData =>
    ({ path, title: 'Note', imageUrl, properties: [] }) as unknown as CardData;

  /** The controllers the renderer holds for the cards it has rendered. */
  const heldControllers = (renderer: SharedCardRenderer) =>
    (renderer as unknown as { cardAbortControllers: Set<AbortController> })
      .cardAbortControllers;

  it("drops the card's controller, and only that card's", () => {
    const renderer = rendererFor(app);
    const first = renderer.renderCard(
      container(),
      cardData('A.md'),
      NOTE_ENTRY,
      viewSettings()
    );
    renderer.renderCard(
      container(),
      cardData('B.md'),
      NOTE_ENTRY,
      viewSettings()
    );
    expect(heldControllers(renderer).size).toBe(2);

    first.cleanup();

    expect(heldControllers(renderer).size).toBe(1);
  });

  // A Slide cover runs on its card's signal, so no per-slideshow closure outlives the card
  it('takes a Slide cover down with its card', () => {
    // The Slide cover registers with the per-window observer that resets it when the view reappears
    (
      window as unknown as { IntersectionObserver: unknown }
    ).IntersectionObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(createSlideshowNavigator).mockReturnValue({
      navigate: vi.fn(),
      reset: vi.fn(),
    });
    const renderer = rendererFor(app);
    const handle = renderer.renderCard(
      container(),
      cardData('Slides.md', [
        'https://example.com/slide-a.png',
        'https://example.com/slide-b.png',
      ]),
      NOTE_ENTRY,
      viewSettings({
        imageFormat: 'cover',
        imagePosition: 'top',
        imageProperty: 'note.image',
        coverDisableNavigation: false,
        coverNavigation: 'slide',
      })
    );
    expect(handle.el.querySelector('.card-cover-slideshow')).not.toBeNull();
    const { signal } = vi
      .mocked(createSlideshowNavigator)
      .mock.calls.at(-1)![0];

    handle.cleanup();

    expect(signal.aborted).toBe(true);
    expect(heldControllers(renderer).size).toBe(0);
  });
});

describe('SharedCardRenderer — card size observer', () => {
  const app = makeRenderApp();
  const cardData = (): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [],
    }) as unknown as CardData;
  const posterSettings = () => viewSettings({ imageFormat: 'poster' });

  /** Records every instance the renderer builds, with the callback it was handed, so a test can deliver entries by hand. */
  class RecordingResizeObserver {
    static instances: RecordingResizeObserver[] = [];
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();

    constructor(readonly callback: ResizeObserverCallback) {
      RecordingResizeObserver.instances.push(this);
    }

    /** One entry per card, as a real delivery hands over for the cards that resized. */
    deliver(cards: HTMLElement[]): void {
      this.callback(
        cards.map((target) => ({ target }) as unknown as ResizeObserverEntry),
        this
      );
    }
  }

  /** jsdom lays nothing out, so every size the observer reads is pinned per card. */
  function setCardSize(el: HTMLElement, width: number, height: number): void {
    Object.defineProperty(el, 'offsetWidth', {
      configurable: true,
      get: () => width,
    });
    Object.defineProperty(el, 'offsetHeight', {
      configurable: true,
      get: () => height,
    });
  }

  /** The renderer's one observer — asserting the count is part of every test that reads it. */
  function onlyObserver(): RecordingResizeObserver {
    expect(RecordingResizeObserver.instances).toHaveLength(1);
    return RecordingResizeObserver.instances[0];
  }

  /** The cards the one call to a batch mock received. */
  function onlyBatch(mock: Mock): unknown[] {
    expect(mock).toHaveBeenCalledTimes(1);
    return [...(mock.mock.calls[0][0] as Iterable<unknown>)];
  }

  /** By identity: toEqual compares DOM nodes with isEqualNode, which cannot tell two identically rendered cards apart. */
  function expectSameCards(actual: unknown[], expected: HTMLElement[]): void {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((el, i) => expect(actual[i]).toBe(el));
  }

  const container = useCardContainer();

  beforeEach(() => {
    RecordingResizeObserver.instances = [];
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      RecordingResizeObserver;
    stubPropertyRendering();
    vi.mocked(measureCardPairsBatch).mockClear();
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();
    // An imageless poster card is clippable only inside a Grid
    container().classList.add('dynamic-views-grid');
  });

  it('builds one observer for every card it renders and observes each', () => {
    const renderer = rendererFor(app);
    const els = [0, 1, 2].map(
      () =>
        renderer.renderCard(container(), cardData(), NOTE_ENTRY, viewSettings())
          .el
    );

    expectSameCards(
      onlyObserver().observe.mock.calls.map(([el]) => el),
      els
    );
  });

  it("stops observing a card on the card's own cleanup", () => {
    const renderer = rendererFor(app);
    const handle = renderer.renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      viewSettings()
    );

    handle.cleanup();

    const { unobserve } = onlyObserver();
    expect(unobserve).toHaveBeenCalledTimes(1);
    expect(unobserve.mock.calls[0][0]).toBe(handle.el);
  });

  it('disconnects the observer on renderer cleanup', () => {
    const renderer = rendererFor(app);
    renderer.renderCard(container(), cardData(), NOTE_ENTRY, viewSettings());

    renderer.cleanup();

    expect(onlyObserver().disconnect).toHaveBeenCalledTimes(1);
  });

  /** Two cards either side of 390px, rendered with `renderedBreakpoint` by a renderer whose plugin holds `liveBreakpoint`, then delivered together. */
  function deliverAcrossBreakpoint(
    renderedBreakpoint: number,
    liveBreakpoint: number
  ): { narrow: HTMLElement; wide: HTMLElement } {
    const renderer = rendererFor(app, pluginWithBreakpoint(liveBreakpoint));
    const settings = viewSettings({ compactBreakpoint: renderedBreakpoint });
    const narrow = renderer.renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings
    ).el;
    const wide = renderer.renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings
    ).el;
    setCardSize(narrow, 300, 400);
    setCardSize(wide, 400, 400);

    onlyObserver().deliver([narrow, wide]);

    return { narrow, wide };
  }

  // The rendered settings, as every render-time compact pass and Masonry's layout observer read them: the live plugin value runs ahead of the cards until the re-render a breakpoint change triggers
  it("toggles compact mode against the rendered settings' compact breakpoint", () => {
    const { narrow, wide } = deliverAcrossBreakpoint(390, 0);

    expect(narrow.classList.contains('compact-mode')).toBe(true);
    expect(wide.classList.contains('compact-mode')).toBe(false);
  });

  it('ignores a live plugin breakpoint the cards were not rendered with', () => {
    const { narrow, wide } = deliverAcrossBreakpoint(0, 390);

    expect(narrow.classList.contains('compact-mode')).toBe(false);
    expect(wide.classList.contains('compact-mode')).toBe(false);
  });

  it('measures every resized card in one batch, and clips only the clippable cards whose size changed', () => {
    const renderer = rendererFor(app);
    const render = (settings: ResolvedSettings) =>
      renderer.renderCard(container(), cardData(), NOTE_ENTRY, settings).el;
    const grown = render(posterSettings());
    const unchanged = render(posterSettings());
    const notPoster = render(viewSettings({ imageFormat: 'cover' }));
    for (const el of [grown, unchanged, notPoster]) setCardSize(el, 300, 400);
    const observer = onlyObserver();
    // The first delivery records each poster card's clip size
    observer.deliver([grown, unchanged, notPoster]);
    vi.mocked(measureCardPairsBatch).mockClear();
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();

    setCardSize(grown, 320, 420);
    observer.deliver([grown, unchanged, notPoster]);

    expectSameCards(onlyBatch(vi.mocked(measureCardPairsBatch)), [
      grown,
      unchanged,
      notPoster,
    ]);
    expectSameCards(onlyBatch(vi.mocked(clipPosterStaticOverflowBatch)), [
      grown,
    ]);
  });

  it('leaves content-hidden and unsized cards out of a delivery', () => {
    const renderer = rendererFor(app);
    const render = () =>
      renderer.renderCard(container(), cardData(), NOTE_ENTRY, posterSettings())
        .el;
    const visible = render();
    const hidden = render();
    const unsized = render();
    setCardSize(visible, 300, 400);
    setCardSize(hidden, 300, 400);
    setCardSize(unsized, 0, 0);
    hidden.classList.add('content-hidden');

    onlyObserver().deliver([visible, hidden, unsized]);

    expectSameCards(onlyBatch(vi.mocked(measureCardPairsBatch)), [visible]);
    expectSameCards(onlyBatch(vi.mocked(clipPosterStaticOverflowBatch)), [
      visible,
    ]);
  });

  it('skips the first delivery for a card clipPosterCards already clipped at that size', () => {
    const renderer = rendererFor(app);
    const el = renderer.renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      posterSettings()
    ).el;
    setCardSize(el, 300, 400);

    renderer.clipPosterCards([el]);
    expectSameCards(onlyBatch(vi.mocked(clipPosterStaticOverflowBatch)), [el]);
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();

    onlyObserver().deliver([el]);

    expectSameCards(onlyBatch(vi.mocked(measureCardPairsBatch)), [el]);
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });

  it('clipPosterCards leaves content-hidden and non-poster cards out of the batch', () => {
    const renderer = rendererFor(app);
    const poster = renderer.renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      posterSettings()
    ).el;
    const hiddenPoster = renderer.renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      posterSettings()
    ).el;
    const notPoster = renderer.renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      viewSettings({ imageFormat: 'cover' })
    ).el;
    hiddenPoster.classList.add('content-hidden');

    renderer.clipPosterCards([poster, hiddenPoster, notPoster]);

    expectSameCards(onlyBatch(vi.mocked(clipPosterStaticOverflowBatch)), [
      poster,
    ]);
  });
});

// Virtual scroll mounts and culls the same cards for as long as a view scrolls, and only a full render runs the renderer's own cleanup — anything a cycle leaves behind accumulates, each entry keeping a detached card reachable
describe('SharedCardRenderer — mount and cull cycles', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  const cardData = (): CardData =>
    ({ path: 'Note.md', title: 'Note', properties: [] }) as unknown as CardData;

  /** Everything the renderer holds per card, as counts. */
  function heldState(renderer: SharedCardRenderer) {
    const held = renderer as unknown as {
      cardAbortControllers: Set<AbortController>;
      propertyRerenderController: Map<HTMLElement, AbortController>;
      subtitleRerenderController: Map<HTMLElement, AbortController>;
      urlButtonRerenderController: Map<HTMLElement, AbortController>;
      viewerCleanupFns: Map<HTMLElement, () => void>;
      viewerClones: Map<HTMLElement, HTMLElement>;
      activeScope: unknown;
    };
    return {
      controllers: held.cardAbortControllers.size,
      rerenderControllers:
        held.propertyRerenderController.size +
        held.subtitleRerenderController.size +
        held.urlButtonRerenderController.size,
      viewers: held.viewerCleanupFns.size + held.viewerClones.size,
      activeScope: held.activeScope,
    };
  }

  /** `cycles` mounts, each culled as virtual scroll culls a card, then one card left mounted. */
  function afterCycles(cycles: number) {
    const renderer = rendererFor(app);
    for (let i = 0; i < cycles; i++) {
      const handle = renderer.renderCard(
        container(),
        cardData(),
        NOTE_ENTRY,
        viewSettings()
      );
      handle.cleanup();
      handle.el.remove();
    }
    renderer.renderCard(container(), cardData(), NOTE_ENTRY, viewSettings());
    return heldState(renderer);
  }

  it.each([10, 100])(
    'holds the same state after %i cycles as after one: the mounted card alone',
    (cycles) => {
      const single = afterCycles(1);

      expect(afterCycles(cycles)).toEqual(single);
      expect(single).toEqual({
        controllers: 1,
        rerenderControllers: 0,
        viewers: 0,
        activeScope: null,
      });
    }
  );
});

describe('syncPosterUrlButtonPlacement', () => {
  /** A card carrying a URL button either pinned to the card corner (cover
   *  layout) or sitting inside a title area (fade layout). */
  function buildCard(pinned: boolean): {
    cardEl: HTMLElement;
    icon: HTMLElement;
  } {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const icon = document.createElement('a');
    icon.className = 'card-title-url-icon';
    if (pinned) {
      cardEl.appendChild(icon);
    } else {
      const titleAreaEl = document.createElement('div');
      titleAreaEl.className = 'card-title-area';
      titleAreaEl.appendChild(icon);
      cardEl.appendChild(titleAreaEl);
    }
    return { cardEl, icon };
  }

  it('does nothing when the card has no URL button', () => {
    const cardEl = document.createElement('div');

    expect(() => syncPosterUrlButtonPlacement(cardEl, true)).not.toThrow();
    expect(cardEl.children).toHaveLength(0);
  });

  it('is a no-op when the icon is already pinned and pinned is requested', () => {
    const { cardEl, icon } = buildCard(true);

    syncPosterUrlButtonPlacement(cardEl, true);

    expect(icon.parentElement).toBe(cardEl);
  });

  it('is a no-op when the icon is already unpinned and unpinned is requested', () => {
    const { cardEl, icon } = buildCard(false);
    const titleAreaEl = cardEl.querySelector('.card-title-area');

    syncPosterUrlButtonPlacement(cardEl, false);

    expect(icon.parentElement).toBe(titleAreaEl);
  });

  it('pins the icon onto the card and removes a title area left empty behind it', () => {
    const { cardEl, icon } = buildCard(false);

    syncPosterUrlButtonPlacement(cardEl, true);

    expect(icon.parentElement).toBe(cardEl);
    expect(cardEl.querySelector('.card-title-area')).toBeNull();
    expect(cardEl.classList.contains('has-pinned-url-button')).toBe(true);
  });

  it('keeps a title area that still carries other content once the icon is pinned', () => {
    const { cardEl, icon } = buildCard(false);
    const titleAreaEl = cardEl.querySelector<HTMLElement>('.card-title-area')!;
    titleAreaEl.createDiv('card-title-block');

    syncPosterUrlButtonPlacement(cardEl, true);

    expect(icon.parentElement).toBe(cardEl);
    expect(cardEl.querySelector('.card-title-area')).toBe(titleAreaEl);
  });

  it('unpins the icon into an existing title area', () => {
    const { cardEl, icon } = buildCard(true);
    const titleAreaEl = document.createElement('div');
    titleAreaEl.className = 'card-title-area';
    cardEl.appendChild(titleAreaEl);
    cardEl.classList.add('has-pinned-url-button');

    syncPosterUrlButtonPlacement(cardEl, false);

    expect(icon.parentElement).toBe(titleAreaEl);
    expect(cardEl.classList.contains('has-pinned-url-button')).toBe(false);
  });

  it('unpins the icon into a newly created title area when the card has none', () => {
    const { cardEl, icon } = buildCard(true);
    const contentEl = document.createElement('div');
    contentEl.className = 'card-content';
    cardEl.appendChild(contentEl);

    syncPosterUrlButtonPlacement(cardEl, false);

    const titleAreaEl = contentEl.querySelector('.card-title-area');
    expect(titleAreaEl).not.toBeNull();
    expect(icon.parentElement).toBe(titleAreaEl);
  });

  it('leaves the icon pinned when unpinning finds no .card-content to build a title area in', () => {
    const { cardEl, icon } = buildCard(true);

    syncPosterUrlButtonPlacement(cardEl, false);

    // prependTitleArea() returns null with no .card-content, so the function
    // returns before moving the icon — it stays exactly where it was.
    expect(icon.parentElement).toBe(cardEl);
  });
});

describe('applyViewContainerStyles — line and mode variables', () => {
  it('marks a single-line subtitle with subtitle-single-line', () => {
    const { container } = mountView();

    applyViewContainerStyles(container, viewSettings({ subtitleLines: 1 }));

    expect(container.classList.contains('subtitle-single-line')).toBe(true);
  });

  it('does not mark a multi-line subtitle with subtitle-single-line', () => {
    const { container } = mountView();

    applyViewContainerStyles(container, viewSettings({ subtitleLines: 3 }));

    expect(container.classList.contains('subtitle-single-line')).toBe(false);
  });

  it('writes the card border thickness variable', () => {
    const { container } = mountView();

    applyViewContainerStyles(
      container,
      viewSettings({ cardBorderThickness: 3 })
    );

    expect(
      container.style.getPropertyValue('--dynamic-views-card-border-thickness')
    ).toBe('3px');
  });

  it('swaps the icon position container class', () => {
    const { container } = mountView();

    applyViewContainerStyles(
      container,
      viewSettings({ iconPosition: 'left', titleProperty: 'note.title' })
    );

    expect(
      container.classList.contains('dynamic-views-icon-position-left')
    ).toBe(true);
    expect(
      container.classList.contains('dynamic-views-icon-position-top')
    ).toBe(false);
  });

  it('re-swaps the icon position class when the setting changes', () => {
    const { container } = mountView();
    applyViewContainerStyles(
      container,
      viewSettings({ iconPosition: 'left', titleProperty: 'note.title' })
    );

    applyViewContainerStyles(
      container,
      viewSettings({ iconPosition: 'right', titleProperty: 'note.title' })
    );

    expect(
      container.classList.contains('dynamic-views-icon-position-left')
    ).toBe(false);
    expect(
      container.classList.contains('dynamic-views-icon-position-right')
    ).toBe(true);
  });

  // A titleless view can't honour Title, and resolveIconPosition falls it back
  // to Top — the class must say so too, not the raw unresolved setting.
  it('falls the icon position class back to top on a titleless view requesting Title', () => {
    const { container } = mountView();

    applyViewContainerStyles(
      container,
      viewSettings({ iconPosition: 'title', titleProperty: '' })
    );

    expect(
      container.classList.contains('dynamic-views-icon-position-top')
    ).toBe(true);
  });
});

describe('SharedCardRenderer render context', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  const cardData = (names: string[] = []): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: names.map((name) => ({ name, value: 'value' })),
    }) as unknown as CardData;

  beforeEach(() => {
    stubPropertyRendering();
    for (const mock of [canHover, canHoverInput, computeInvertPairs]) {
      vi.mocked(mock).mockClear();
    }
  });

  it('reads hover capability once for every card sharing a settings object', () => {
    const renderer = rendererFor(app);
    const settings = viewSettings();

    for (let i = 0; i < 3; i++) {
      renderer.renderCard(
        container(),
        cardData(['note.a']),
        NOTE_ENTRY,
        settings
      );
    }

    expect(canHoverInput).toHaveBeenCalledTimes(1);
    expect(canHover).toHaveBeenCalledTimes(1);
  });

  // Settings are re-resolved into a new object on every data update, and every full render runs cleanup — either one must re-read
  it('reads them again for a new settings object, and after cleanup', () => {
    const renderer = rendererFor(app);
    const settings = viewSettings();

    renderer.renderCard(container(), cardData(), NOTE_ENTRY, settings);
    renderer.renderCard(container(), cardData(), NOTE_ENTRY, viewSettings());
    renderer.cleanup();
    renderer.renderCard(container(), cardData(), NOTE_ENTRY, settings);

    expect(canHoverInput).toHaveBeenCalledTimes(3);
  });

  it('pairs a shared row list once, and again for a card whose rows differ', () => {
    const renderer = rendererFor(app);
    const settings = viewSettings({
      showPropertiesSideBySide: false,
      invertPropertyPairing: 'note.a',
    });

    for (let i = 0; i < 3; i++) {
      renderer.renderCard(
        container(),
        cardData(['note.a', 'note.b']),
        NOTE_ENTRY,
        settings
      );
    }
    renderer.renderCard(
      container(),
      cardData(['note.b', 'note.a']),
      NOTE_ENTRY,
      settings
    );

    expect(computeInvertPairs).toHaveBeenCalledTimes(2);
  });
});

describe('renderCard — tag classes', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
  });

  it('renders subtitle tags as plain list text, with no anchor or tag class', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        subtitle: 'alpha',
        yamlTags: ['alpha', 'beta'],
        tags: [],
        properties: [],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        titleProperty: 'note.title',
        subtitleProperty: 'note.tags',
      })
    );

    const items = [
      ...el.querySelectorAll<HTMLElement>(
        '.card-subtitle .list-wrapper .list-item'
      ),
    ];
    expect(items.map((item) => item.textContent)).toEqual(['alpha', 'beta']);
    expect(el.querySelectorAll('.card-subtitle a')).toHaveLength(0);
    expect(el.querySelectorAll('.card-subtitle .tag')).toHaveLength(0);
  });

  it('keeps the tag class on property-row tags', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        yamlTags: ['alpha'],
        tags: [],
        properties: [{ name: 'note.tags', value: 'alpha' }],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({ titleProperty: 'note.title' })
    );

    const tagEls = [...el.querySelectorAll('.card-properties .tags-wrapper a')];
    expect(tagEls).toHaveLength(1);
    expect(tagEls[0].classList.contains('tag')).toBe(true);
  });

  /** Both lists set and different, so a test can tell which one a tag property read. */
  const TAGGED_CARD = {
    path: 'Note.md',
    title: 'Note',
    subtitle: 'alpha',
    yamlTags: ['alpha', 'beta'],
    tags: ['alpha', 'beta', 'body'],
    properties: [],
  } as unknown as CardData;

  const subtitleSettings = (subtitleProperty: string) =>
    viewSettings({
      titleProperty: 'note.title',
      subtitleProperty,
      listSeparator: ', ',
    });

  const subtitleTags = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLElement>(
      '.card-subtitle .list-wrapper .list-item'
    ),
  ];

  // file.tags includes the tags written in the note body, so it reads the other list
  it('renders file tags in a subtitle from the full tag list', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      TAGGED_CARD,
      NOTE_ENTRY,
      subtitleSettings('file.tags')
    );

    expect(subtitleTags(el).map((item) => item.textContent)).toEqual([
      'alpha',
      'beta',
      'body',
    ]);
  });

  it('separates subtitle tag items with list separators, and property-row tags with none', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      { ...TAGGED_CARD, properties: [{ name: 'file.tags', value: 'alpha' }] },
      NOTE_ENTRY,
      subtitleSettings('note.tags')
    );

    const separators = [
      ...el.querySelectorAll('.card-subtitle .list-wrapper .list-separator'),
    ];
    expect(separators.map((sep) => sep.textContent)).toEqual([', ']);
    const rowWrapper = el.querySelector('.card-properties .tags-wrapper');
    expect(rowWrapper?.childElementCount).toBe(3);
    expect(rowWrapper?.childNodes).toHaveLength(3);
  });

  // Starts with no subtitle, so the re-render builds one rather than replacing one
  it('builds a subtitle with plain-text tag items on a surgical re-render', () => {
    const renderer = rendererFor(app);
    const settings = subtitleSettings('note.tags');
    const { el } = renderer.renderCard(
      container(),
      { ...TAGGED_CARD, subtitle: undefined },
      NOTE_ENTRY,
      settings
    );
    expect(el.querySelector('.card-subtitle')).toBeNull();

    renderer.rerenderSubtitle(
      el,
      { ...TAGGED_CARD, yamlTags: ['gamma'] },
      settings
    );

    expect(subtitleTags(el).map((item) => item.textContent)).toEqual(['gamma']);
    expect(el.querySelectorAll('.card-subtitle a')).toHaveLength(0);
  });

  it('replaces the tags of an existing subtitle on a surgical re-render', () => {
    const renderer = rendererFor(app);
    const settings = subtitleSettings('note.tags');
    const { el } = renderer.renderCard(
      container(),
      TAGGED_CARD,
      NOTE_ENTRY,
      settings
    );
    expect(subtitleTags(el)).toHaveLength(2);

    renderer.rerenderSubtitle(
      el,
      { ...TAGGED_CARD, yamlTags: ['gamma', 'delta'] },
      settings
    );

    expect(el.querySelectorAll('.card-subtitle')).toHaveLength(1);
    expect(subtitleTags(el).map((item) => item.textContent)).toEqual([
      'gamma',
      'delta',
    ]);
  });

  // Scroll mode, so the rebuilt subtitle registers a listener on the re-render's own signal — the one the removal must abort
  it('removes the subtitle and aborts its listeners when the new data carries none', () => {
    container().classList.add('dynamic-views', 'subtitle-scroll');
    const renderer = rendererFor(app);
    const settings = subtitleSettings('note.tags');
    const { el } = renderer.renderCard(
      container(),
      { ...TAGGED_CARD, subtitle: undefined },
      NOTE_ENTRY,
      settings
    );
    vi.mocked(setupElementScrollGradient).mockClear();

    renderer.rerenderSubtitle(el, TAGGED_CARD, settings);
    expect(setupElementScrollGradient).toHaveBeenCalledTimes(1);
    const [wiredEl, signal] = vi.mocked(setupElementScrollGradient).mock
      .calls[0];
    expect(wiredEl).toBe(
      el.querySelector('.card-subtitle .property-content-wrapper')
    );
    expect(signal?.aborted).toBe(false);

    renderer.rerenderSubtitle(
      el,
      { ...TAGGED_CARD, subtitle: undefined },
      settings
    );

    expect(el.querySelector('.card-subtitle')).toBeNull();
    expect(signal?.aborted).toBe(true);
  });

  it('calls no tag search when a subtitle tag item is clicked', () => {
    const openGlobalSearch = vi.fn();
    const searchApp = {
      ...makeRenderApp(),
      internalPlugins: {
        plugins: {
          'global-search': { enabled: true, instance: { openGlobalSearch } },
        },
      },
    };
    const { el } = rendererFor(searchApp).renderCard(
      container(),
      TAGGED_CARD,
      NOTE_ENTRY,
      subtitleSettings('note.tags')
    );

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    subtitleTags(el)[1].dispatchEvent(click);

    expect(openGlobalSearch).not.toHaveBeenCalled();
  });

  // Show tag hash styles property-row tags only; subtitle tags are plain text and never carry the #
  it.each([false, true])(
    'leaves # off subtitle tags and follows the tag hash setting (%s) on row tags',
    (hashOn) => {
      const { el } = rendererFor(app).renderCard(
        container(),
        { ...TAGGED_CARD, properties: [{ name: 'file.tags', value: 'alpha' }] },
        NOTE_ENTRY,
        { ...subtitleSettings('note.tags'), showTagHash: hashOn }
      );

      expect(subtitleTags(el).map((item) => item.textContent)).toEqual([
        'alpha',
        'beta',
      ]);
      const rowTags = [
        ...el.querySelectorAll<HTMLElement>('.card-properties .tags-wrapper a'),
      ];
      expect(rowTags.map((tagEl) => tagEl.textContent)).toEqual(
        ['alpha', 'beta', 'body'].map((tag) => (hashOn ? `#${tag}` : tag))
      );
    }
  );

  /** A card whose one property row is the tag list, rendered with the tag hash on so the anchor text carries a # the tag itself does not. */
  function renderRowTags(rowApp: object): HTMLElement {
    const { el } = rendererFor(rowApp).renderCard(
      container(),
      {
        ...TAGGED_CARD,
        subtitle: undefined,
        properties: [{ name: 'note.tags', value: 'alpha' }],
      },
      NOTE_ENTRY,
      viewSettings({ titleProperty: 'note.title', showTagHash: true })
    );
    return el;
  }

  it('opens a tag search for the tag a property-row tag names when clicked', () => {
    const openGlobalSearch = vi.fn();
    const el = renderRowTags({
      ...makeRenderApp(),
      internalPlugins: {
        plugins: {
          'global-search': { enabled: true, instance: { openGlobalSearch } },
        },
      },
    });

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    el.querySelector('.card-properties a.tag')!.dispatchEvent(click);

    expect(openGlobalSearch).toHaveBeenCalledExactlyOnceWith('tag:alpha');
    expect(click.defaultPrevented).toBe(true);
  });

  it('drags the tag a property-row tag names, releasing the card hover', () => {
    const onDragStart = vi.fn();
    const el = renderRowTags({
      ...makeRenderApp(),
      dragManager: { onDragStart, onDragEnd: vi.fn() },
    });
    vi.mocked(setInteractSource).mockClear();

    const dragstart = new Event('dragstart', { bubbles: true });
    el.querySelector('.card-properties a.tag')!.dispatchEvent(dragstart);

    expect(onDragStart).toHaveBeenCalledExactlyOnceWith(dragstart, {
      type: 'text',
      title: 'alpha',
      icon: 'hashtag',
    });
    expect(setInteractSource).toHaveBeenCalledWith(el, 'hover', false);
  });
});

describe('renderCard — array values', () => {
  const app = {
    ...makeRenderApp(),
    metadataCache: { getFirstLinkpathDest: vi.fn(() => null) },
  };
  const container = useCardContainer();

  /** One wikilink item and one plain item, so a test can tell the two fill paths apart. */
  const LIST_VALUE = JSON.stringify({
    type: 'array',
    items: ['[[Target]]', 'plain'],
  });

  beforeEach(() => {
    vi.mocked(findLinksInText).mockImplementation((text: string) =>
      text === '[[Target]]'
        ? [
            {
              type: 'link',
              raw: text,
              link: {
                type: 'internal',
                url: 'Target',
                caption: 'Target',
                isEmbed: false,
                isWebUrl: false,
              },
            },
          ]
        : [{ type: 'text', content: text }]
    );
  });

  /** The list under `scope`: one item span per value, the link rendered as a link, and a single separator between the two. */
  function expectLinkAndPlainItems(el: HTMLElement, scope: string): void {
    const items = [
      ...el.querySelectorAll<HTMLElement>(`${scope} .list-wrapper .list-item`),
    ];
    expect(items.map((item) => item.tagName)).toEqual(['SPAN', 'SPAN']);
    expect(items[0].querySelector('a.internal-link')?.textContent).toBe(
      'Target'
    );
    expect(items[1].textContent).toBe('plain');
    const separators = [
      ...el.querySelectorAll(`${scope} .list-wrapper .list-separator`),
    ];
    expect(separators.map((sep) => sep.textContent)).toEqual([' · ']);
  }

  it('renders a property-row list as an item per value', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        properties: [{ name: 'note.related', value: LIST_VALUE }],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({ titleProperty: 'note.title', listSeparator: ' · ' })
    );

    expectLinkAndPlainItems(el, '.card-properties');
  });

  it('renders a subtitle list as an item per value', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        subtitle: LIST_VALUE,
        properties: [],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        titleProperty: 'note.title',
        subtitleProperty: 'note.related',
        listSeparator: ' · ',
      })
    );

    expectLinkAndPlainItems(el, '.card-subtitle');
  });
});

describe('renderCard — title extension suffix', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(getFileExtInfo).mockReturnValue({ ext: '.pdf' });
  });

  afterEach(() => vi.mocked(getFileExtInfo).mockReset());

  const PDF_ENTRY = { file: { basename: 'Report' } } as unknown as BasesEntry;

  /** The title text a PDF card renders under the given title property and resolved title value. */
  function titleOf(titleProperty: string, title: string): HTMLElement {
    const { el } = rendererFor(app).renderCard(
      container(),
      { path: 'Docs/Report.pdf', title, properties: [] } as unknown as CardData,
      PDF_ENTRY,
      viewSettings({ titleProperty })
    );
    return el.querySelector<HTMLElement>('.card-title-text')!;
  }

  it('shows a file name title as the basename plus the styled extension', () => {
    const text = titleOf('file.name', 'Report.pdf');
    expect(text.textContent).toBe('Report.pdf');
    expect(text.querySelector('.card-title-ext-suffix')?.textContent).toBe(
      '.pdf'
    );
  });

  // Appending it to any other title tacked an extension onto labels and doubled a path's
  it.each([
    ['file.basename', 'Report'],
    ['formula.label', 'Report label'],
    ['file.path', 'Docs/Report.pdf'],
  ])('leaves a %s title as is, with no extension suffix', (prop, title) => {
    const text = titleOf(prop, title);
    expect(text.textContent).toBe(title);
    expect(text.querySelector('.card-title-ext-suffix')).toBeNull();
  });
});

// The container raise exists only for the Enlarge and Lift hover effects, so a hover marks and drops it only while one of them is on
describe('renderCard — hover container raise', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    vi.mocked(canHoverInput).mockReturnValue(true);
    vi.mocked(setupHoverIntent).mockClear();
    vi.mocked(markContainerHoverCard).mockClear();
    vi.mocked(deferContainerHoverDrop).mockClear();
  });

  afterEach(() => {
    vi.mocked(canHoverInput).mockReset();
    vi.mocked(containerReadsHoverCard).mockReset();
  });

  /** A rendered card and the hover intent callbacks it registered on itself. */
  function renderHoverCard(): {
    cardEl: HTMLElement;
    enter: () => void;
    exit: () => void;
  } {
    const cardEl = rendererFor(app).renderCard(
      container(),
      { path: 'Note.md', title: 'Note', properties: [] } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings()
    ).el;
    const call = vi
      .mocked(setupHoverIntent)
      .mock.calls.find(([el]) => el === cardEl);
    if (!call?.[2]) throw new Error('No card hover intent registered');
    return { cardEl, enter: call[1], exit: call[2] };
  }

  it('leaves the container alone while neither effect can read it', () => {
    vi.mocked(containerReadsHoverCard).mockReturnValue(false);
    const { enter, exit } = renderHoverCard();

    enter();
    exit();

    expect(markContainerHoverCard).not.toHaveBeenCalled();
    expect(deferContainerHoverDrop).not.toHaveBeenCalled();
  });

  it('marks the container on the hover and drops it on the exit while one can', () => {
    vi.mocked(containerReadsHoverCard).mockReturnValue(true);
    const { cardEl, enter, exit } = renderHoverCard();

    enter();
    exit();

    expect(markContainerHoverCard).toHaveBeenCalledWith(cardEl);
    expect(deferContainerHoverDrop).toHaveBeenCalledWith(cardEl);
  });

  // Enlarge and Lift are CSS-only settings, so turning one on re-renders nothing: a card rendered before the toggle must still raise its container
  it('raises the container for an effect turned on after the card rendered', () => {
    vi.mocked(containerReadsHoverCard).mockReturnValue(false);
    const { cardEl, enter } = renderHoverCard();
    vi.mocked(containerReadsHoverCard).mockReturnValue(true);

    enter();

    expect(markContainerHoverCard).toHaveBeenCalledWith(cardEl);
  });
});

// The image viewer seeds its cursor on close from the press that began the opening click, so the embed must see every press, whatever a handler below it does
describe('renderCard — image viewer trigger press', () => {
  const app = makeRenderApp();
  const container = useCardContainer();
  const URL_A = 'https://example.com/press-a.png';
  const URL_B = 'https://example.com/press-b.png';

  beforeEach(() => {
    // A Slide cover registers with the shared per-window observer that resets it when the view reappears
    (
      window as unknown as { IntersectionObserver: unknown }
    ).IntersectionObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(getCachedBlobUrl).mockImplementation((url) => url);
    vi.mocked(createSlideshowNavigator).mockReturnValue({
      navigate: vi.fn(),
      reset: vi.fn(),
    });
    imageViewerTriggerMocks.noteImageViewerTriggerPress.mockClear();
    imageViewerTriggerMocks.handleImageViewerTrigger.mockClear();
  });

  it.each([
    ['a cover', 'cover', 'scrub', [URL_A]],
    ['a thumbnail', 'thumbnail', 'scrub', [URL_A]],
    ['a Slide cover', 'cover', 'slide', [URL_A, URL_B]],
  ] as const)(
    'records a touch press on %s before the click it begins',
    (_label, imageFormat, coverNavigation, imageUrl) => {
      const cardEl = rendererFor(app).renderCard(
        container(),
        {
          path: 'Note.md',
          title: 'Note',
          imageUrl: [...imageUrl],
          properties: [],
        } as unknown as CardData,
        NOTE_ENTRY,
        viewSettings({
          imageFormat,
          imagePosition: 'top',
          imageProperty: 'note.image',
          coverNavigation,
          coverDisableNavigation: false,
        })
      ).el;
      const embed = cardEl.querySelector<HTMLElement>(
        '.dynamic-views-image-embed'
      )!;
      const img = embed.querySelector('img')!;
      // Stopped at the image itself: only a capture listener on the embed still sees it
      img.addEventListener('pointerdown', (e) => e.stopPropagation());
      const press = new PointerEvent('pointerdown', {
        pointerType: 'touch',
        bubbles: true,
      });

      img.dispatchEvent(press);
      img.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      const { noteImageViewerTriggerPress, handleImageViewerTrigger } =
        imageViewerTriggerMocks;
      expect(noteImageViewerTriggerPress).toHaveBeenCalledTimes(1);
      expect(noteImageViewerTriggerPress).toHaveBeenCalledWith(embed, press);
      expect(handleImageViewerTrigger).toHaveBeenCalledTimes(1);
      expect(
        noteImageViewerTriggerPress.mock.invocationCallOrder[0]
      ).toBeLessThan(handleImageViewerTrigger.mock.invocationCallOrder[0]);
    }
  );
});

// With the image viewer disabled, an image click is a card click: the trigger leaves it to the card's own handler, which opens it in the pane its modifiers ask for and stops it in the trigger's place
describe('renderCard — image click with the image viewer disabled', () => {
  const openFile = vi.fn();
  const getLeaf = vi.fn(() => ({ openFile }));
  const noteFile = Object.assign(new TFile(), { path: 'Note.md' });
  const app = {
    ...makeRenderApp(),
    workspace: { trigger: vi.fn(), getLeaf },
    vault: { getAbstractFileByPath: vi.fn(() => noteFile) },
  };
  const container = useCardContainer();

  beforeEach(() => {
    openFile.mockClear();
    getLeaf.mockClear();
  });

  /** The img a click on the cover of a titled card lands on, rendered with the image viewer disabled. */
  function renderCoverImage(openOnTitle: boolean): HTMLImageElement {
    const cardEl = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        imageUrl: ['https://example.com/viewer-disabled.png'],
        properties: [],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        imageFormat: 'cover',
        imagePosition: 'top',
        imageProperty: 'note.image',
        imageViewerDisabled: true,
        openOnTitle,
        titleProperty: 'note.title',
      })
    ).el;
    return cardEl.querySelector<HTMLImageElement>(
      '.dynamic-views-image-embed img'
    )!;
  }

  // Mod is metaKey on macOS and ctrlKey elsewhere; each Mod case sets both, so it holds whichever platform the mock reports
  it.each([
    ['a plain click', {}, false],
    ['Mod', { metaKey: true, ctrlKey: true }, 'tab'],
    ['Mod+Alt', { metaKey: true, ctrlKey: true, altKey: true }, 'split'],
    [
      'Mod+Alt+Shift',
      { metaKey: true, ctrlKey: true, altKey: true, shiftKey: true },
      'window',
    ],
  ] as const)(
    'opens the note on %s in the pane it asks for',
    (_label, modifiers, paneType) => {
      renderCoverImage(false).dispatchEvent(
        new MouseEvent('click', { bubbles: true, ...modifiers })
      );

      expect(getLeaf).toHaveBeenCalledExactlyOnceWith(paneType);
      expect(openFile).toHaveBeenCalledExactlyOnceWith(noteFile);
    }
  );

  it.each([false, true])(
    'keeps the click from reaching past the card, with open-on-title %s',
    (openOnTitle) => {
      const img = renderCoverImage(openOnTitle);
      const aboveCard = vi.fn();
      container().addEventListener('click', aboveCard);

      img.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(aboveCard).not.toHaveBeenCalled();
    }
  );

  it('opens nothing under open-on-title', () => {
    renderCoverImage(true).dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );

    expect(getLeaf).not.toHaveBeenCalled();
    expect(openFile).not.toHaveBeenCalled();
  });
});
