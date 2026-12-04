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
  initializeTextPreviewClampForCards: vi.fn(),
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
    // A refill with nothing to give: the refill's own behavior is pinned in tests/core/image-loader.test.ts
    createReserveRefill: vi.fn(() => () => null),
    // Parks nothing: jsdom reads every img as incomplete and 0 wide, so the real rule would park every https:// picture case below. Its own behavior is pinned in tests/core/image-loader.test.ts, and the unpark suite drives the follow-up it is handed.
    parkCardPictureIfUnproven: vi.fn(() => false),
    // Reimplemented rather than stubbed: the color-card suite asserts on the
    // class and variable this writes, and importing the real module would pull in
    // multi-image/preload.ts and its status probe with it.
    setKnownAspectRatio: (cardEl: HTMLElement, ratio: number | string) => {
      cardEl.style.setProperty('--actual-aspect-ratio', String(ratio));
      cardEl.classList.add('image-ratio-known');
    },
  };
});
vi.mock('../../src/core/context-menu', () => ({
  showFileContextMenu: vi.fn(),
  showLinkContextMenu: vi.fn(),
}));
vi.mock('../../src/core/scroll-gradient', () => ({
  initializeScrollGradientsForCards: vi.fn(),
  updateVerticalScrollGradient: vi.fn(),
  setupVerticalScrollGradient: vi.fn(),
}));
vi.mock('../../src/core/render-utils', async (importOriginal) => ({
  // Real: the render context reads it, and the list suites assert the separator it resolves
  resolveListSeparator: (
    await importOriginal<typeof import('../../src/core/render-utils')>()
  ).resolveListSeparator,
  getTimestampIcon: vi.fn(),
  isTimestampProperty: vi.fn(),
}));
// The gap write's contract is when it drops the cached gap, not the read, which tests/utils/card-spacing.test.ts covers.
vi.mock('../../src/utils/card-spacing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/card-spacing')>()),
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
  setViewerScrubHandle: vi.fn(),
}));
vi.mock('../../src/utils/file-extension', () => ({
  getFileExtInfo: vi.fn(),
}));
vi.mock('../../src/core/multi-image/preload', () => ({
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
  focusFrame: vi.fn(),
  markShownNatively: vi.fn(),
  releaseFocus: vi.fn(),
  setupImagePreload: vi.fn(),
  showFrameUnclaimed: vi.fn(),
  showRequestedFrame: vi.fn(),
}));
vi.mock('../../src/core/multi-image/slide', () => ({
  createSlideNavigator: vi.fn(),
  setupSwipeGestures: vi.fn(),
}));
vi.mock('../../src/core/multi-image/hover-zoom', () => ({
  setupHoverZoomEligibility: vi.fn(() => ({
    clearOnSlideEnd: vi.fn(),
    cancelForFrameChange: vi.fn(),
  })),
}));
vi.mock('../../src/core/hover-and-touch', () => ({
  canHover: vi.fn(),
  canHoverInput: vi.fn(),
  canPrimaryHover: vi.fn(),
  isHoverPointer: vi.fn(),
  // The real tag drag handler releases the card's hover source through this
  setInteractSource: vi.fn(),
  setupCardHoverIntent: vi.fn(),
  setupHoverIntent: vi.fn(),
  setupTouchPress: vi.fn(),
  subscribeCardHoverIntent: vi.fn(),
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
// src/core/content-visibility is deliberately NOT mocked: the card size observer suite asserts on the stale responsive class record the renderer writes into it.
// The property-name-above predicates stay real: the renderer resolves which tag list a property shows through them, and stubs would render no tags at all.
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
  measureDropTintTop,
  resyncCardStructure,
  syncStructuralClasses,
} from '../../src/bases/shared-renderer';
import { getOwnerWindow } from '../../src/utils/owner-window';
import { clearCardSpacingCache } from '../../src/utils/card-spacing';
import {
  createPreloadState,
  focusFrame,
} from '../../src/core/multi-image/preload';
import {
  createSlideNavigator,
  setupSwipeGestures,
} from '../../src/core/multi-image/slide';
import { setupHoverZoomEligibility } from '../../src/core/multi-image/hover-zoom';
import {
  brokenImageUrls,
  parkCardPictureIfUnproven,
  scheduleAllImagesFailed,
  setupSequentialFallback,
} from '../../src/core/image-loader';
import { frameRaw } from '../../src/core/multi-image/frame-state';
import { findLinksInText } from '../../src/utils/link-parser';
import { stripNotePrefix } from '../../src/core/property-display';
import { createPreloadBrokenHandler } from '../../src/core/multi-image/preload';
import { setViewerImageSet } from '../../src/core/image-viewer';
import type { ViewerHost } from '../../src/core/image-viewer-session';
import { getFileExtInfo } from '../../src/utils/file-extension';
import {
  clipPosterStaticOverflowBatch,
  resetPosterClipping,
} from '../../src/core/poster';
import {
  initializeTextPreviewClampForCards,
  updateTextPreviewDOM,
} from '../../src/core/text-preview-dom';
import {
  initializeScrollGradientsForCards,
  updateVerticalScrollGradient,
} from '../../src/core/scroll-gradient';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import {
  IMAGE_PENDING_CLASS,
  parkPicture,
  resetPendingPicturesForTests,
  takeParkedPicture,
} from '../../src/core/pending-picture';
import {
  showFileContextMenu,
  showLinkContextMenu,
} from '../../src/core/context-menu';
import { VIEW_DEFAULTS } from '../../src/constants';
import { COMPACT_BREAKPOINT, MARKER_SENTINEL } from '../../src/core/constants';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
  markStaleResponsiveClasses,
} from '../../src/core/content-visibility';
import type { ResolvedSettings } from '../../src/types';
import type { ParsedLink } from '../../src/utils/link-parser';
import {
  canHover,
  canHoverInput,
  canPrimaryHover,
  isHoverPointer,
  setInteractSource,
  setupCardHoverIntent,
  setupHoverIntent,
  setupTouchPress,
  subscribeCardHoverIntent,
} from '../../src/core/hover-and-touch';
import {
  computeInvertPairs,
  shouldCollapseField,
} from '../../src/core/property-helpers';
import { Platform, TFile } from 'obsidian';
import type { BasesEntry, BasesViewConfig } from 'obsidian';
import {
  InertResizeObserver,
  RecordingResizeObserver,
} from '../helpers/resize-observer';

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

/** The `iconText` the data transform stores for an Icon property value opening with an emoji or symbol: the whole `text`, led by `lead`. */
const iconText = (
  text: string,
  lead: string,
  kind: 'emoji' | 'symbol'
): CardData['iconText'] => ({ text, lead: { kind, text: lead } });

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
    // What an html() value's draw calls on the span it drew into
    fixFileLinks: vi.fn(),
  };
}

/** A renderer over `app`. The renderer never reads its plugin, and the layout ref is never reached from the paths under test. */
const rendererFor = (app: object) =>
  new SharedCardRenderer(app as never, {} as never, { current: null });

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

  describe('color', () => {
    const colorCard = (imageColor?: string) =>
      ({ imageColor }) as unknown as CardData;

    it('returns false when both carry the same color', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard('red'), colorCard('red'))
      ).toBe(false);
    });

    // The surgical path never touches the cover, so a missed change here leaves
    // the old color on screen
    it('returns true when the color changes', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard('red'), colorCard('blue'))
      ).toBe(true);
    });

    it('returns true when a color appears', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard(), colorCard('red'))
      ).toBe(true);
    });

    it('returns true when a color is cleared', () => {
      expect(
        SharedCardRenderer.hasImageChanged(colorCard('red'), colorCard())
      ).toBe(true);
    });

    it('returns true when a color replaces an image', () => {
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

  describe('text', () => {
    const textCard = (imageText?: string) =>
      ({ imageText }) as unknown as CardData;

    it('returns false when both carry the same emoji', () => {
      expect(
        SharedCardRenderer.hasImageChanged(textCard('🎉'), textCard('🎉'))
      ).toBe(false);
    });

    // The surgical path never touches the cover, so a missed change here leaves
    // the old emoji on screen
    it('returns true when the emoji changes', () => {
      expect(
        SharedCardRenderer.hasImageChanged(textCard('🎉'), textCard('🔥'))
      ).toBe(true);
    });

    it('returns true when an emoji appears', () => {
      expect(
        SharedCardRenderer.hasImageChanged(textCard(), textCard('🎉'))
      ).toBe(true);
    });

    it('returns true when an emoji is cleared', () => {
      expect(
        SharedCardRenderer.hasImageChanged(textCard('🎉'), textCard())
      ).toBe(true);
    });

    it('returns true when an emoji replaces an image', () => {
      expect(
        SharedCardRenderer.hasImageChanged(card('a.png'), textCard('🎉'))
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

    // A title block only ever lives inside a header
    if (
      options.hasHeader ||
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
      card.appendChild(header);
    }

    // The URL button is a child of the card itself, pinned to its corner
    if (options.hasUrlIcon) {
      const icon = document.createElement('a');
      icon.classList.add('card-url-button');
      card.appendChild(icon);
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

    // A lead the title cut left nothing visible in is hidden, as an empty body is
    it('toggled on the lead as on the body, a hidden placeholder counting for nothing', () => {
      const card = buildCardDOM({ hasPropertiesBottom: true });
      const lead = document.createElement('div');
      lead.classList.add('card-lead');
      const previews = document.createElement('div');
      previews.classList.add('card-previews', 'thumbnail-placeholder-only');
      lead.appendChild(previews);
      card.prepend(lead);

      syncStructuralClasses(card, bodyOf(card));
      expect(lead.classList.contains('has-body-content')).toBe(false);

      const rows = document.createElement('div');
      rows.classList.add('card-properties-top');
      lead.appendChild(rows);
      syncStructuralClasses(card, bodyOf(card));
      expect(lead.classList.contains('has-body-content')).toBe(true);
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

    // A lead's bottom rows sit above the title, away from the card's bottom
    it('not added for bottom rows in the lead', () => {
      const card = buildCardDOM({ hasPropertiesTop: true });
      const lead = document.createElement('div');
      lead.classList.add('card-lead');
      const rows = document.createElement('div');
      rows.classList.add('card-properties-bottom');
      lead.appendChild(rows);
      card.prepend(lead);

      syncStructuralClasses(card, bodyOf(card));
      expect(card.classList.contains('has-properties-bottom')).toBe(false);
    });
  });

  describe('has-url-icon', () => {
    it('added when the card holds a URL button', () => {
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
      card.querySelector('.card-url-button')!.remove();
      syncStructuralClasses(card, body);

      expect(body.classList.contains('has-body-content')).toBe(false);
      expect(card.classList.contains('has-card-content')).toBe(false);
      expect(card.classList.contains('has-properties-bottom')).toBe(false);
      expect(card.classList.contains('has-url-icon')).toBe(false);
    });
  });
});

describe('renderCard — pairing around the text preview property', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(stubPropertyRendering);

  /** One property before the text preview property and two after it: today's walk would pair the first two across it. */
  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [
        { name: 'note.status', value: 'Active' },
        { name: 'note.summary', value: 'Body' },
        { name: 'note.author', value: 'Ann' },
        { name: 'note.year', value: '2026' },
      ],
      titleRow: -1,
    }) as unknown as CardData;

  /** Each property container's layout: a pair as its field classes joined with `+`, an unpaired field as its class. */
  function layout(textPreviewProperty: string): string[][] {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      viewSettings({ showPropertiesSideBySide: true, textPreviewProperty })
    );
    return [...el.querySelectorAll<HTMLElement>('.card-properties')].map(
      (props) =>
        [...props.children].map((child) =>
          child.classList.contains('property-pair')
            ? [...child.children].map((field) => field.classList[1]).join('+')
            : child.classList[1]
        )
    );
  }

  it('never pairs properties on opposite sides of it', () => {
    expect(layout('note.summary')).toEqual([
      ['property-1'],
      ['property-3+property-4'],
    ]);
  });

  it('pairs as before when the text preview property is not in the list', () => {
    expect(layout('note.missing')).toEqual([
      ['property-1+property-2', 'property-3+property-4'],
    ]);
  });

  // The stylesheet holds an unpaired row to the left half only inside a container this marks, so a container with no pair keeps its rows full width
  it('marks only the container holding a pair with has-pairs', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      viewSettings({
        showPropertiesSideBySide: true,
        textPreviewProperty: 'note.summary',
      })
    );
    expect(
      [...el.querySelectorAll('.card-properties')].map((props) =>
        props.classList.contains('has-pairs')
      )
    ).toEqual([false, true]);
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
      titleRow: -1,
    }) as unknown as CardData;

  /** Render the card and return its property containers, top then bottom. */
  function propertyContainers(
    propertyNames: ResolvedSettings['propertyNames']
  ): HTMLElement[] {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      viewSettings({
        propertyNames,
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

  it('added to card-properties when propertyNames is above', () => {
    for (const el of propertyContainers('above')) {
      expect(el.classList.contains('names-above')).toBe(true);
    }
  });

  it('not added when propertyNames is inline', () => {
    for (const el of propertyContainers('inline')) {
      expect(el.classList.contains('names-above')).toBe(false);
    }
  });

  it('not added when propertyNames is hide', () => {
    for (const el of propertyContainers('hide')) {
      expect(el.classList.contains('names-above')).toBe(false);
    }
  });
});

describe('renderCard — image, icon and URL property rows', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(stubPropertyRendering);

  const cardData = () =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [
        { name: 'note.cover', value: 'cover.png' },
        { name: 'note.glyph', value: 'star' },
        { name: 'note.link', value: 'https://example.com' },
        { name: 'note.author', value: 'Ann' },
      ],
      titleRow: -1,
    }) as unknown as CardData;

  // A property in the view's order shows as a row and also drives the image, glyph or URL button.
  it('renders the row of each property the image, icon and URL settings name', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      viewSettings({
        imageProperty: 'note.cover',
        iconProperty: 'note.glyph',
        urlProperty: 'note.link',
      })
    );
    const rows = [
      ...el.querySelectorAll<HTMLElement>('.card-properties > .property'),
    ].map((row) => row.classList[1]);
    expect(rows).toEqual([
      'property-1',
      'property-2',
      'property-3',
      'property-4',
    ]);
  });
});

describe('updateCardContent — URL button', () => {
  const settings = () => ({ ...VIEW_DEFAULTS }) as ResolvedSettings;

  /** Never dereferenced: title, subtitle and property paths all bail before touching it. */
  const entry = {} as unknown as BasesEntry;

  const cardData = (urlValue?: string) =>
    ({
      properties: [],
      titleRow: -1,
      hasValidUrl: !!urlValue,
      urlValue,
    }) as unknown as CardData;

  /** Three injected fields and an empty constructor body — none is reached from this path. */
  const makeRenderer = () =>
    new SharedCardRenderer({} as never, {} as never, { current: null });

  beforeEach(() => {
    vi.mocked(showFileContextMenu).mockClear();
  });

  /** Card shaped like the render path leaves it: .card-content wraps header + body, and the URL button is a child of the card. */
  function buildCard(
    options: { header?: boolean; urlValue?: string; title?: boolean } = {}
  ): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const contentEl = document.createElement('div');
    contentEl.className = 'card-content';
    cardEl.appendChild(contentEl);

    if (options.header || options.title) {
      const headerEl = document.createElement('div');
      headerEl.className = 'card-title-area';
      contentEl.appendChild(headerEl);

      if (options.title) {
        const titleBlock = document.createElement('div');
        titleBlock.className = 'card-title-block';
        headerEl.appendChild(titleBlock);
      }
    }

    const bodyEl = document.createElement('div');
    bodyEl.className = 'card-body';
    contentEl.appendChild(bodyEl);

    if (options.urlValue) {
      const iconEl = document.createElement('a');
      iconEl.className = 'card-url-button';
      iconEl.setAttribute('href', options.urlValue);
      iconEl.dataset.dynamicViewsUrlValue = options.urlValue;
      cardEl.appendChild(iconEl);
    }
    return cardEl;
  }

  it('creates the button on the card when the URL is valid', () => {
    const cardEl = buildCard({ header: true });

    makeRenderer().updateCardContent(
      cardEl,
      cardData('https://example.com'),
      entry,
      settings()
    );

    const iconEl = cardEl.querySelector<HTMLAnchorElement>('.card-url-button');
    expect(iconEl).not.toBeNull();
    expect(iconEl!.getAttribute('href')).toBe('https://example.com');
    expect(iconEl!.getAttribute('aria-label')).toBe('https://example.com');
    expect(iconEl!.target).toBe('_blank');
    expect(iconEl!.parentElement).toBe(cardEl);
    expect(cardEl.classList.contains('has-url-icon')).toBe(true);
  });

  it('removes the button from the card when the URL goes', () => {
    const cardEl = buildCard({ urlValue: 'https://example.com' });

    makeRenderer().updateCardContent(cardEl, cardData(), entry, settings());

    expect(cardEl.querySelector('.card-url-button')).toBeNull();
    expect(cardEl.classList.contains('has-url-icon')).toBe(false);
  });

  it('leaves the title area alone when the URL goes', () => {
    const cardEl = buildCard({
      urlValue: 'https://example.com',
      title: true,
    });

    makeRenderer().updateCardContent(cardEl, cardData(), entry, settings());

    expect(cardEl.querySelector('.card-url-button')).toBeNull();
    expect(cardEl.querySelector('.card-title-area')).not.toBeNull();
    expect(cardEl.classList.contains('has-title-block')).toBe(true);
  });

  // A titleless card has no title area to put the button in, and needs none
  it('adds the button to a titleless card without building a title area', () => {
    const cardEl = buildCard();

    makeRenderer().updateCardContent(
      cardEl,
      cardData('https://example.com'),
      entry,
      settings()
    );

    const iconEl = cardEl.querySelector<HTMLElement>('.card-url-button');
    expect(iconEl?.parentElement).toBe(cardEl);
    expect(cardEl.querySelector('.card-title-area')).toBeNull();
    expect(cardEl.classList.contains('has-url-icon')).toBe(true);
  });

  it('refreshes an existing button in place when the URL value changes', () => {
    const cardEl = buildCard({ urlValue: 'https://old.example' });
    const before = cardEl.querySelector<HTMLAnchorElement>('.card-url-button');

    makeRenderer().updateCardContent(
      cardEl,
      cardData('https://new.example'),
      entry,
      settings()
    );

    const after = cardEl.querySelector<HTMLAnchorElement>('.card-url-button');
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
      .querySelector('.card-url-button')!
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
    const iconEl = cardEl.querySelector<HTMLAnchorElement>('.card-url-button')!;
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
    cardEl.querySelector('.card-url-button')!.dispatchEvent(event);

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
        titleRow: -1,
        hasValidUrl: true,
        urlValue: 'https://example.com/page',
      } as unknown as CardData,
      entry,
      settings()
    );

    cardEl
      .querySelector('.card-url-button')!
      .dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      );

    expect(app.vault.getAbstractFileByPath).toHaveBeenCalledWith(
      'Notes/Linked.md'
    );
    expect(vi.mocked(showFileContextMenu).mock.calls[0].slice(1)).toEqual([
      app,
      file,
      'https://example.com/page',
    ]);
  });

  // A Masonry card rebuilt in place for a picture change is built from the popout's own document.
  describe('mouseleave into a card built from a popout window', () => {
    let popoutWindow: Window & typeof globalThis;

    beforeEach(() => {
      // A real origin, not jsdom's opaque default: under an opaque one a failing case reports only "localStorage is not available for opaque origins", hiding the assertion.
      popoutWindow = new JSDOM('', { url: 'http://localhost/' }).window;
      const popoutClasses = popoutWindow as unknown as Record<string, unknown>;
      // Obsidian makes the main window's node and event classes match a popout's nodes and events, which a second jsdom window does not
      Object.defineProperty(EventTarget, Symbol.hasInstance, {
        configurable: true,
        value(this: { name: string }, instance: unknown): boolean {
          const popoutClass = popoutClasses[this.name];
          return (
            Function.prototype[Symbol.hasInstance].call(this, instance) ||
            (typeof popoutClass === 'function' &&
              Function.prototype[Symbol.hasInstance].call(
                popoutClass,
                instance
              ))
          );
        },
      });
    });

    afterEach(() => {
      Reflect.deleteProperty(EventTarget, Symbol.hasInstance);
      popoutWindow.close();
    });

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
      const iconEl = cardEl.querySelector<HTMLElement>('.card-url-button')!;
      return { cardEl, iconEl, enters };
    }

    it('replays one untrusted mouseenter on the card when the pointer moves into it', () => {
      const { cardEl, iconEl, enters } = renderUrlCard();
      const toEl = cardEl
        .querySelector('.card-body')!
        .appendChild(popoutWindow.document.createElement('div'));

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
    'titleProperty' | 'subtitleProperty' | 'textPreviewProperty'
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

  // Only the three text roles print the property's own text where a row would. The image, icon and URL pickers accept any property, so whether that property also shows as a row is the Properties menu's call alone.
  it.each([
    ['urlProperty', 'note.url'],
    ['imageProperty', 'note.image'],
    ['iconProperty', 'note.icon'],
  ] as const)('leaves the %s row in place', (key, name) => {
    const excluded = getPropertiesRenderedElsewhere(settings({ [key]: name }));
    expect(excluded.has(name)).toBe(false);
  });

  it('adds nothing for unset properties', () => {
    expect(
      getPropertiesRenderedElsewhere({
        titleProperty: '',
        subtitleProperty: '',
        textPreviewProperty: '',
      }).size
    ).toBe(0);
  });

  it('excludes the text preview property but not a URL property beside it', () => {
    const excluded = getPropertiesRenderedElsewhere(
      settings({
        textPreviewProperty: 'note.description',
        urlProperty: 'note.url',
      })
    );
    expect([...excluded]).toEqual(['note.description']);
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
    cardEl = titleCard()
  ): { displayTitle: string; isTitleEmpty: boolean } {
    renderer.updateTitleText(
      cardEl,
      {
        path: 'Note.md',
        title: rawTitle,
        properties: [],
        titleRow: -1,
      } as unknown as CardData,
      { file: { basename } } as unknown as BasesEntry,
      viewSettings({ titleProperty })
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

  it('puts a subtitle line break and everything after it apart, so a one-line subtitle can hide them', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        subtitle: 'Line one\nLine two\nLine three',
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        titleProperty: 'note.title',
        subtitleProperty: 'note.summary',
      })
    );
    const wrapper = el.querySelector('.card-subtitle .text-wrapper')!;
    expect(wrapper.classList.contains('has-more-lines')).toBe(true);
    expect(wrapper.querySelector('.subtitle-more-lines')!.textContent).toBe(
      '\nLine two\nLine three'
    );
  });

  it('marks no more lines on a one-line subtitle value', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        subtitle: 'Line one',
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        titleProperty: 'note.title',
        subtitleProperty: 'note.summary',
      })
    );
    const wrapper = el.querySelector('.card-subtitle .text-wrapper')!;
    expect(wrapper.classList.contains('has-more-lines')).toBe(false);
    expect(wrapper.querySelector('.subtitle-more-lines')).toBeNull();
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
        imageDisplayMode: 'overlay',
        interactToShowDetails: false,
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
      mockConfig({
        imageDisplayMode: 'fade',
        interactToShowDetails: false,
      }),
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
        imageDisplayMode: 'overlay',
        interactToShowDetails: false,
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
      mockConfig({
        imageDisplayMode: 'fade',
        interactToShowDetails: false,
      }),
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
        imageDisplayMode: 'overlay',
        interactToShowDetails: true,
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
      imageDisplayMode: 'overlay',
      imageFit: 'contain',
      interactToShowDetails: true,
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
      interactToShowDetails: true,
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
      mockConfig({ tint: 'dark', interactToShowDetails: true }),
      container
    );
    applyCssOnlySettings(
      mockConfig({ tint: 'light', interactToShowDetails: true }),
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
      mockConfig({ tint: 'dark', interactToShowDetails: true }),
      container
    );
    applyCssOnlySettings(
      mockConfig({ tint: 'match', interactToShowDetails: true }),
      container
    );

    expect(container.classList.contains('tint-adapt')).toBe(true);
    expect(container.classList.contains('tint-dark')).toBe(false);
  });

  it('still swaps when the value changes', () => {
    const container = document.createElement('div');

    applyCssOnlySettings(
      mockConfig({
        imageDisplayMode: 'fade',
        imageFit: 'crop',
        interactToShowDetails: true,
      }),
      container
    );
    applyCssOnlySettings(
      mockConfig({
        imageDisplayMode: 'overlay',
        imageFit: 'contain',
        interactToShowDetails: true,
      }),
      container
    );

    expect(container.classList.contains('poster-mode-overlay')).toBe(true);
    expect(container.classList.contains('poster-mode-fade')).toBe(false);
    expect(container.classList.contains('image-fit-contain')).toBe(true);
    expect(container.classList.contains('image-fit-crop')).toBe(false);
  });
});

describe('shadow on hover only class', () => {
  const HOVER_ONLY = 'dynamic-views-card-shadow-hover-only';

  const fastPathConfig = (showShadowOnHoverOnly: unknown) =>
    ({
      get: (key: string) =>
        key === 'showShadowOnHoverOnly' ? showShadowOnHoverOnly : undefined,
    }) as unknown as BasesViewConfig;

  beforeEach(() => {
    vi.mocked(getOwnerWindow).mockReturnValue(window);
  });

  it('the render path adds and removes the class', () => {
    const container = document.createElement('div');
    applyViewContainerStyles(
      container,
      viewSettings({ showShadowOnHoverOnly: true })
    );
    expect(container.classList.contains(HOVER_ONLY)).toBe(true);

    applyViewContainerStyles(
      container,
      viewSettings({ showShadowOnHoverOnly: false })
    );
    expect(container.classList.contains(HOVER_ONLY)).toBe(false);
  });

  it('the CSS fast path adds and removes the class', () => {
    const container = document.createElement('div');
    applyCssOnlySettings(fastPathConfig(true), container);
    expect(container.classList.contains(HOVER_ONLY)).toBe(true);

    applyCssOnlySettings(fastPathConfig(false), container);
    expect(container.classList.contains(HOVER_ONLY)).toBe(false);
  });

  // An absent key reads as the default, off, rather than leaving the previous class in place.
  it('the CSS fast path writes the class off for an absent key', () => {
    const container = document.createElement('div');
    applyCssOnlySettings(fastPathConfig(true), container);
    applyCssOnlySettings(fastPathConfig(undefined), container);
    expect(container.classList.contains(HOVER_ONLY)).toBe(false);
  });
});

describe('applyCssOnlySettings — text preview re-clip gating', () => {
  function mockConfig(textPreviewLines: number, isStatic = true) {
    const values: Record<string, unknown> = {
      textPreviewLines,
      imageDisplayMode: 'fade',
      imageFit: 'crop',
      interactToShowDetails: !isStatic,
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
      viewSettings({ openFilesFromTitle: true, titleProperty: 'file.name' })
    );

    expect(container.classList.contains(OPEN_ON_TITLE)).toBe(true);
    expect(container.classList.contains(OPEN_ON_CARD)).toBe(false);
  });

  // The per-card regime is `openFilesFromTitle && !!displayTitle`, and a titleless view
  // renders no title link for the setting to bind to.
  it('takes the card side when the setting is on but no title can render', () => {
    const container = document.createElement('div');

    applyViewContainerStyles(
      container,
      viewSettings({ openFilesFromTitle: true, titleProperty: '' })
    );

    expect(container.classList.contains(OPEN_ON_CARD)).toBe(true);
    expect(container.classList.contains(OPEN_ON_TITLE)).toBe(false);
  });

  it('swaps without leaving both classes set', () => {
    const container = document.createElement('div');

    applyViewContainerStyles(
      container,
      viewSettings({ openFilesFromTitle: true, titleProperty: 'file.name' })
    );
    applyViewContainerStyles(
      container,
      viewSettings({ openFilesFromTitle: false, titleProperty: 'file.name' })
    );

    expect(container.classList.contains(OPEN_ON_CARD)).toBe(true);
    expect(container.classList.contains(OPEN_ON_TITLE)).toBe(false);
  });
});

describe('applyViewContainerStyles — subtitle line count', () => {
  const applyWith = (subtitleLines: number): HTMLElement => {
    const container = document.createElement('div');
    applyViewContainerStyles(container, {
      ...VIEW_DEFAULTS,
      subtitleLines,
    } as ResolvedSettings);
    return container;
  };

  // The CSS fast path runs before the render, so a line count change lands at once
  it.each([1, 2])(
    'derives the same single-line class on the CSS fast path (%i lines)',
    (subtitleLines) => {
      const container = document.createElement('div');
      const config = {
        get: (key: string) =>
          key === 'subtitleLines' ? subtitleLines : undefined,
      } as unknown as BasesViewConfig;

      applyCssOnlySettings(config, container);

      expect(container.classList.contains('subtitle-single-line')).toBe(
        subtitleLines === 1
      );
      expect(container.classList.contains('subtitle-single-line')).toBe(
        applyWith(subtitleLines).classList.contains('subtitle-single-line')
      );
    }
  );

  it('writes the subtitle line count', () => {
    expect(
      applyWith(1).style.getPropertyValue('--dynamic-views-subtitle-lines')
    ).toBe('1');
    expect(
      applyWith(3).style.getPropertyValue('--dynamic-views-subtitle-lines')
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
    vi.mocked(showLinkContextMenu).mockClear();
    container = document.createElement('div');
  });

  function contextMenu(el: Element): void {
    el.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    );
  }

  // The link's menu gets the linktext rather than a resolved file, so an unresolved link can still offer to create the file.
  it('forwards the linktext to the link menu for an internal link', () => {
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

    expect(vi.mocked(showLinkContextMenu).mock.calls[0].slice(1)).toEqual([
      app,
      'Linked Note',
    ]);
    expect(showFileContextMenu).not.toHaveBeenCalled();
  });

  // The external link's menu acts on the note the link is written in, and the
  // URL rides along as the fourth argument — the opposite of the internal case.
  it('forwards the source file plus the URL for an external link', () => {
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
      'https://example.com/page',
    ]);
  });
});

describe('renderCard — titleless open-on-title fallback', () => {
  const app = makeRenderApp();

  const cardData = (title?: string) =>
    ({
      path: 'Note.md',
      title,
      properties: [],
      titleRow: -1,
    }) as unknown as CardData;

  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      ...over,
    }) as ResolvedSettings;

  const container = useCardContainer();

  it('opens on the card when open-on-title has no title to bind to', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings({ openFilesFromTitle: true, titleProperty: '' })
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
      settings({ openFilesFromTitle: true, titleProperty: 'note.title' })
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
      settings({ openFilesFromTitle: true, titleProperty: 'note.title' })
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
      settings({ openFilesFromTitle: false, titleProperty: '' })
    );

    expect(el.classList.contains('clickable-card')).toBe(true);
  });
});

describe('per-card color overrides', () => {
  const TITLE_VAR = '--dynamic-views-title-color-property';
  const CARD_VAR = '--dynamic-views-card-background-property';

  const app = makeRenderApp();

  const cardData = (colorOverrides?: Record<string, string>): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [],
      titleRow: -1,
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
  kind: 'color' | 'icon' | 'text';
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
    kind: 'text',
    fields: { imageText: '🎉' },
    cardMarker: 'has-image-text',
    // Two levels are required: container-type: size on the padding-driven .card-cover resolves cqmin to 0px, so the abspos child is the container
    checkFill: (coverEl) => {
      const box = coverEl.querySelector<HTMLElement>(
        '.dynamic-views-image-text'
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
        titleRow: -1,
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
    for (const marker of ['has-image-icon', 'has-image-text']) {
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
        titleRow: -1,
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
  /** The variable the cap rule in _grid-masonry-shared.scss reads after the user hook. */
  const CAP_VAR = '--dynamic-views-embedded-height-setting';

  it.each([
    ['internal-embed bases-embed'],
    ['block-language-base bases-embed'],
  ])('writes the cap on the scroller inside %s', (embedClass) => {
    const { container, scrollEl } = mountView({ embedClass });

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    expect(scrollEl.style.getPropertyValue(CAP_VAR)).toBe('520px');
  });

  it('writes the 800 default when the view stores nothing', () => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });

    applyViewContainerStyles(container, viewSettings());

    expect(scrollEl.style.getPropertyValue(CAP_VAR)).toBe('800px');
  });

  // The stylesheet owns the cap, so a snippet's variable can win over it; an inline max-height, or a write of the hook variable, would outrank the snippet
  it('leaves max-height and the user hook variable to the stylesheet', () => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    expect(scrollEl.style.maxHeight).toBe('');
    expect(
      scrollEl.style.getPropertyValue('--dynamic-views-embedded-height')
    ).toBe('');
  });

  // 0 is the "no cap" sentinel an empty field parses to, not a zero-height
  // embed — an embed that drops back to it must lose the cap the previous
  // render wrote.
  it('removes the cap when the view returns to no limit', () => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 400 }));
    expect(scrollEl.style.getPropertyValue(CAP_VAR)).toBe('400px');

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 0 }));

    expect(scrollEl.style.getPropertyValue(CAP_VAR)).toBe('');
  });

  // An absent key resolves to the template's raw number, which a hand-edited data.json can make negative or fractional
  it.each([
    [-5, ''],
    [12.7, '13px'],
  ])('parses a template cap of %j to %j', (embeddedHeight, expected) => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });

    applyViewContainerStyles(container, viewSettings({ embeddedHeight }));

    expect(scrollEl.style.getPropertyValue(CAP_VAR)).toBe(expected);
  });

  it('skips the write when the cap is unchanged', () => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));
    const setProperty = vi.spyOn(scrollEl.style, 'setProperty');

    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    expect(setProperty).not.toHaveBeenCalledWith(CAP_VAR, expect.anything());
  });

  it('clears the cap at teardown', () => {
    const { container, scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    applyViewContainerStyles(container, viewSettings({ embeddedHeight: 520 }));

    clearViewContainerStyles(container);

    expect(scrollEl.style.getPropertyValue(CAP_VAR)).toBe('');
  });
});

describe('applyViewContainerStyles — color settings', () => {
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

  it("writes a Property setting's template preset beside the Property class", () => {
    const { container } = mountView();

    applyViewContainerStyles(
      container,
      viewSettings({ cardBackgroundColor: 'property', titleColor: 'property' }),
      { cardBackgroundColor: 'red', titleColor: 'accent' }
    );

    expect(
      container.classList.contains('dynamic-views-card-background-red')
    ).toBe(true);
    expect(
      container.classList.contains('dynamic-views-card-background-property')
    ).toBe(true);
    expect(
      container.classList.contains('dynamic-views-title-color-accent')
    ).toBe(true);
    expect(
      container.classList.contains('dynamic-views-title-color-property')
    ).toBe(true);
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
        viewCustomBackgroundColor: '#123456',
      })
    );

    clearViewContainerStyles(container);

    expect(scrollEl.className).toBe('bases-view');
    expect(
      scrollEl.style.getPropertyValue('--dynamic-views-view-background-custom')
    ).toBe('');
  });
});

describe('applyCssOnlySettings — color fast path', () => {
  /** Color reads bail unless the paired custom key is a string too, so every custom color key (each one's name holds `Custom` or opens with `custom`) answers ''. */
  function mockConfig(overrides: Record<string, unknown>) {
    return {
      get: (key: string) =>
        key in overrides
          ? overrides[key]
          : /custom/i.test(key)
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
      container
    );

    expect(container.classList.contains('dynamic-views-title-color-blue')).toBe(
      true
    );
    expect(
      scrollEl.classList.contains('dynamic-views-view-background-nord')
    ).toBe(true);
  });

  it("writes a Property setting's template preset beside the Property class", () => {
    const { container } = mountView();

    applyCssOnlySettings(mockConfig({ titleColor: 'property' }), container, {
      titleColor: 'green',
    });

    expect(
      container.classList.contains('dynamic-views-title-color-green')
    ).toBe(true);
    expect(
      container.classList.contains('dynamic-views-title-color-property')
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

  // A hand-edited .base file can carry anything. A value with a space throws
  // InvalidCharacterError out of classList.add, synchronously inside
  // onDataUpdated and before the render is queued — so uncaught, the render
  // never runs, repairConfig() never repairs the value, and the view stays blank.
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

/** jsdom lays nothing out: stub the scroller's offsetTop, the one read measureDropTintTop makes, behind a getter whose calls a test can count. */
function stubOffsetTop(scrollEl: HTMLElement, offsetTop: number) {
  const read = vi.fn(() => offsetTop);
  Object.defineProperty(scrollEl, 'offsetTop', {
    configurable: true,
    get: read,
  });
  return read;
}

const dropTintTopOf = (scrollEl: HTMLElement): string =>
  scrollEl.style.getPropertyValue('--dynamic-views-drop-top');

describe('applyViewContainerStyles — embed wrapper writes', () => {
  // The wrapper carries nothing identifying the view type. The chrome offset is left to measureDropTintTop at drag time: a layout read per update could force a layout of the whole hosting note.
  it('marks the wrapper and measures no chrome offset', () => {
    const { container, scrollEl, embedEl } = mountView({
      embedClass: EMBED_WRAPPER,
    });
    const offsetTopRead = stubOffsetTop(scrollEl, 48);

    applyViewContainerStyles(container, viewSettings());

    expect(embedEl!.classList.contains('dynamic-views-embed')).toBe(true);
    expect(dropTintTopOf(scrollEl)).toBe('');
    expect(offsetTopRead).not.toHaveBeenCalled();
  });

  // The wrapper and the scroller are Obsidian-owned and outlive the view, and the stylesheet's embedded height cap keys on the marker, so a marker left behind would cap whatever renders next.
  it('releases the marker and the chrome offset at teardown', () => {
    const { container, scrollEl, embedEl } = mountView({
      embedClass: EMBED_WRAPPER,
    });
    stubOffsetTop(scrollEl, 48);
    applyViewContainerStyles(container, viewSettings());
    measureDropTintTop(scrollEl);

    clearViewContainerStyles(container);

    expect(embedEl!.classList.contains('dynamic-views-embed')).toBe(false);
    expect(dropTintTopOf(scrollEl)).toBe('');
  });
});

describe('measureDropTintTop', () => {
  // The drag-drop overlay starts this far down its offsetParent, below the toolbar, search row and error row, and a standalone leaf's view header
  it.each([
    ['an embed', EMBED_WRAPPER],
    ['a standalone view', undefined],
  ])(
    'writes the scroller offset within its offsetParent in %s',
    (_, embedClass) => {
      const { scrollEl } = mountView({ embedClass });
      stubOffsetTop(scrollEl, 78);

      measureDropTintTop(scrollEl);

      expect(dropTintTopOf(scrollEl)).toBe('78px');
    }
  );

  it('floors the offset at zero', () => {
    const { scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    stubOffsetTop(scrollEl, -10);

    measureDropTintTop(scrollEl);

    expect(dropTintTopOf(scrollEl)).toBe('0px');
  });

  // Called on every dragenter, crossings between cards included
  it('leaves an unchanged offset unwritten', () => {
    const { scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    stubOffsetTop(scrollEl, 40);
    measureDropTintTop(scrollEl);
    const setProperty = vi.spyOn(scrollEl.style, 'setProperty');

    measureDropTintTop(scrollEl);

    expect(setProperty).not.toHaveBeenCalled();
    expect(dropTintTopOf(scrollEl)).toBe('40px');
  });

  // A search row opening between two drags moves the scroller down
  it('follows a changed chrome height', () => {
    const { scrollEl } = mountView({ embedClass: EMBED_WRAPPER });
    stubOffsetTop(scrollEl, 40);
    measureDropTintTop(scrollEl);
    stubOffsetTop(scrollEl, 80);

    measureDropTintTop(scrollEl);

    expect(dropTintTopOf(scrollEl)).toBe('80px');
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
      {
        path: 'Note.md',
        title: 'Some title',
        properties: [],
        titleRow: -1,
      } as never,
      NOTE_ENTRY,
      {
        ...VIEW_DEFAULTS,
        openFilesFromTitle: true,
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
    ({
      path,
      title: 'Note',
      icon,
      properties: [],
      titleRow: -1,
    }) as unknown as CardData;

  // Pinned rather than inherited from VIEW_DEFAULTS: this block is about the
  // glyph that renders inside the title line, which is `title` alone. Every
  // other position promotes it into a row and these assertions would be testing
  // the wrong element.
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      titleProperty: 'note.title',
      iconPosition: 'title',
      ...over,
    }) as ResolvedSettings;

  /** Card shaped like the render path leaves it, for the surgical-update path. */
  function buildCard(iconId?: string): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const titleEl = document.createElement('div');
    titleEl.className = 'card-title';
    const textEl = document.createElement('span');
    textEl.className = 'card-title-text';
    if (iconId) {
      const iconEl = document.createElement('span');
      iconEl.className = 'card-title-icon';
      iconEl.setAttribute('data-icon', iconId);
      textEl.appendChild(iconEl);
    }
    textEl.appendChild(document.createTextNode('Note'));
    titleEl.appendChild(textEl);
    cardEl.appendChild(titleEl);
    return cardEl;
  }

  const container = useCardContainer();

  const iconOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('.card-title-icon');

  it('renders the resolved icon on a non-Markdown card', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData('lucide-mails', 'Note.png'),
      NOTE_ENTRY,
      settings()
    );

    const icons = el.querySelectorAll('.card-title-icon');
    expect(icons).toHaveLength(1);
    expect(iconOf(el)!.getAttribute('data-icon')).toBe('lucide-mails');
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
      settings({ openFilesFromTitle: true })
    );

    expect(
      el.querySelector('a.card-title-text .card-title-icon')
    ).not.toBeNull();
  });

  it('updateCardContent swaps the icon on a reused card', () => {
    const cardEl = buildCard('lucide-mails');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData('lucide-star'),
      NOTE_ENTRY,
      settings()
    );

    expect(iconOf(cardEl)!.getAttribute('data-icon')).toBe('lucide-star');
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
    const cardEl = buildCard('lucide-mails');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(iconOf(cardEl)).toBeNull();
  });
});

describe('renderCard — promoted marker slot', () => {
  const app = makeRenderApp();

  const cardData = (over: Partial<CardData> = {}): CardData =>
    ({
      path: 'Note.md',
      properties: [],
      titleRow: -1,
      ...over,
    }) as unknown as CardData;

  /** An empty title property is the titleless state the slot keys on. */
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      titleProperty: '',
      ...over,
    }) as ResolvedSettings;

  const container = useCardContainer();

  beforeEach(() => {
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
    expect(row!.querySelector('.card-title-icon')).not.toBeNull();
  });

  it('promotes an Icon property emoji instead of a glyph', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconText: iconText('🎉', '🎉', 'emoji') }),
      NOTE_ENTRY,
      settings()
    );

    const row = rowOf(el);
    expect(row!.querySelectorAll('.card-title-icon')).toHaveLength(1);
    const glyphs = row!.querySelectorAll(
      '.card-title-icon > svg.dynamic-views-emoji-glyph'
    );
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0].textContent).toBe('🎉');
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

  // The badge never promotes: it annotates a filename, and a titleless card has
  // no filename for it to annotate — so no row, and no empty header to hold one,
  // which is what has-title-block gates.
  it('builds no header for an extension badge with no icon property', () => {
    vi.mocked(getFileExtInfo).mockReturnValue({ ext: '.png' });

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

  it.each([[false], [true]])(
    'leaves a titled card building its markers in the title (openFilesFromTitle %s)',
    (openFilesFromTitle) => {
      const { el } = rendererFor(app).renderCard(
        container(),
        cardData({ title: 'Note', icon: 'lucide-mails' }),
        NOTE_ENTRY,
        settings({
          openFilesFromTitle,
          titleProperty: 'note.title',
          iconPosition: 'title',
        })
      );

      expect(el.querySelector('.card-title-markers')).toBeNull();
      expect(
        el.querySelector('.card-title-text > .card-title-icon')
      ).not.toBeNull();
    }
  );

  // The button sits on the card, so a marker gained in place builds the one title area the row needs, and the button stays where it is
  it('builds the marker header without taking in the card-parented button', () => {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const contentEl = document.createElement('div');
    contentEl.className = 'card-content';
    cardEl.appendChild(contentEl);
    const bodyEl = document.createElement('div');
    bodyEl.className = 'card-body';
    contentEl.appendChild(bodyEl);
    const buttonEl = document.createElement('a');
    buttonEl.className = 'card-url-button';
    buttonEl.setAttribute('href', 'https://example.com');
    buttonEl.dataset.dynamicViewsUrlValue = 'https://example.com';
    cardEl.appendChild(buttonEl);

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

    const headers = cardEl.querySelectorAll('.card-title-area');
    expect(headers).toHaveLength(1);
    expect(headers[0].parentElement).toBe(contentEl);
    expect(
      headers[0].querySelector('.card-title-markers .card-title-icon')
    ).not.toBeNull();
    expect(cardEl.querySelectorAll('.card-url-button')).toHaveLength(1);
    expect(buttonEl.parentElement).toBe(cardEl);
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
      titleRow: -1,
      ...over,
    }) as unknown as CardData;

  /** A titled card — the state that makes the position setting meaningful. */
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      titleProperty: 'note.title',
      ...over,
    }) as ResolvedSettings;

  const container = useCardContainer();

  beforeEach(() => {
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
      blockEl.querySelector('.card-title-markers .card-title-icon')
    ).not.toBeNull();
    expect(blockEl.querySelector('.card-title')).not.toBeNull();
    // Above, not below: the block is a column flex, so DOM order is paint order.
    expect(blockEl.firstElementChild!.className).toBe('card-title-markers');
    expect(el.querySelector('.card-title .card-title-icon')).toBeNull();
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
      el.querySelector('.card-title-markers .card-title-icon')
    ).not.toBeNull();
  });

  // Left pins the row against the box whose top the card's first text shares —
  // the whole reason the glyph lands on that text rather than above it.
  it('homes a Left row on the content box when the card has a title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', textPreview: 'Body text' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
    expect(el.classList).toContain('has-promoted-markers');
  });

  // Appended after the body, which stays the first child the stylesheet's bottom-row rule keys on
  it('homes a Left row on the content box when the card has no title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', textPreview: 'Body text', title: '' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left', titleProperty: '' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
    expect(host.firstElementChild!.classList).toContain('card-body');
  });

  // An empty body is display: none, so the row must not sit inside it.
  it('homes a Left row on the content box when the card has no text at all', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', title: '' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left', titleProperty: '' })
    );

    const host = el.querySelector('.card-title-markers')!.parentElement!;
    expect(host.classList).toContain('card-content');
  });

  // A row inside the body would be hidden with it once an edit leaves the body empty
  it('keeps a Left row on .card-content after the body empties', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ icon: 'lucide-mails', title: '', textPreview: 'Body text' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left', titleProperty: '' })
    );
    const rowEl = el.querySelector('.card-title-markers')!;
    expect(rowEl.parentElement!.classList).toContain('card-content');

    // The state an edit that clears every value leaves behind.
    el.querySelector('.card-previews')!.remove();
    rendererFor(app).updateCardContent(
      el,
      cardData({ icon: 'lucide-mails', title: '' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'left', titleProperty: '' })
    );

    expect(el.querySelector('.card-title-markers')).toBe(rowEl);
    expect(rowEl.parentElement!.classList).toContain('card-content');
  });

  // A failed image empties the body through resyncCardStructure alone, with no updateTitleIcon to move the row
  it('keeps a Left row on .card-content when the body loses its only thumbnail', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({
        icon: 'lucide-mails',
        title: '',
        imageUrl: ['https://example.com/thumbnail.png'],
      }),
      NOTE_ENTRY,
      settings({
        iconPosition: 'left',
        titleProperty: '',
        imageFormat: 'thumbnail',
        imageProperty: 'note.image',
        showFileImages: 'always',
      })
    );
    const bodyEl = el.querySelector<HTMLElement>('.card-body')!;
    expect(bodyEl.classList).toContain('has-body-content');

    // What handleAllImagesFailed (image-loader.ts, mocked in this suite) leaves behind
    const previewsEl = el.querySelector<HTMLElement>('.card-previews')!;
    el.querySelector('.card-thumbnail')!.remove();
    previewsEl.createDiv({ cls: 'card-thumbnail-placeholder' });
    previewsEl.classList.add('thumbnail-placeholder-only');
    resyncCardStructure(el);

    expect(bodyEl.classList).not.toContain('has-body-content');
    expect(
      el.querySelector('.card-title-markers')!.parentElement!.classList
    ).toContain('card-content');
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
      el.querySelector('.card-title-text > .card-title-icon')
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
      el.querySelector('.card-title-markers .card-title-icon')
    ).not.toBeNull();
    expect(el.querySelector('.card-title .card-title-icon')).toBeNull();
    expect(el.querySelector('.card-title')).not.toBeNull();
  });

  // The teardown must spare the title: the block is shared.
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
    ({
      path,
      title: 'Note',
      properties: [],
      titleRow: -1,
      ...over,
    }) as unknown as CardData;

  // Pinned for the same reason the title icon block pins it: these assertions
  // are about the emoji inside the title line, which only `title` produces.
  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      titleProperty: 'note.title',
      iconPosition: 'title',
      ...over,
    }) as ResolvedSettings;

  /** Card shaped like the render path leaves it, for the surgical-update path: the one icon slot, keyed by the glyph it holds. */
  function buildCard(marker?: 'icon' | 'emoji'): HTMLElement {
    const cardEl = document.createElement('div');
    cardEl.className = 'card';
    const titleEl = document.createElement('div');
    titleEl.className = 'card-title';
    const textEl = document.createElement('span');
    textEl.className = 'card-title-text';
    if (marker) {
      const iconEl = document.createElement('span');
      iconEl.className = 'card-title-icon';
      if (marker === 'icon') {
        iconEl.setAttribute('data-icon', 'lucide-mails');
        iconEl.dataset.glyph = 'lucide:lucide-mails';
      } else {
        iconEl.dataset.glyph = 'emoji:🎉';
        iconEl
          .createSvg('svg', { cls: 'dynamic-views-emoji-glyph' })
          .createSvg('text').textContent = '🎉';
      }
      textEl.appendChild(iconEl);
    }
    textEl.appendChild(document.createTextNode('Note'));
    titleEl.appendChild(textEl);
    cardEl.appendChild(titleEl);
    return cardEl;
  }

  const container = useCardContainer();

  /** The emoji glyphs the one icon slot holds. */
  const glyphsOf = (el: HTMLElement) =>
    el.querySelectorAll<SVGSVGElement>(
      '.card-title-icon > svg.dynamic-views-emoji-glyph'
    );

  it('draws the emoji as a glyph in the icon slot', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconText: iconText('🎉', '🎉', 'emoji') }),
      NOTE_ENTRY,
      settings()
    );

    expect(el.querySelectorAll('.card-title-icon')).toHaveLength(1);
    expect(glyphsOf(el)).toHaveLength(1);
    expect(glyphsOf(el)[0].textContent).toBe('🎉');
  });

  it('draws a symbol as a text glyph in the icon slot', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconText: iconText('★', '★', 'symbol') }),
      NOTE_ENTRY,
      settings()
    );

    const glyphs = el.querySelectorAll(
      '.card-title-icon > svg.dynamic-views-symbol-glyph'
    );
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0].textContent).toBe('★');
  });

  it('renders the emoji inside the link when open-on-title is on', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconText: iconText('🎉', '🎉', 'emoji') }),
      NOTE_ENTRY,
      settings({ openFilesFromTitle: true })
    );

    expect(
      el.querySelector(
        'a.card-title-text .card-title-icon > svg.dynamic-views-emoji-glyph'
      )
    ).not.toBeNull();
  });

  it('updateCardContent replaces an icon with an emoji in the same slot', () => {
    const cardEl = buildCard('icon');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ iconText: iconText('🎉', '🎉', 'emoji') }),
      NOTE_ENTRY,
      settings()
    );

    expect(cardEl.querySelectorAll('.card-title-icon')).toHaveLength(1);
    // First child, not merely present: the build order is marker, ext, text.
    const textEl = cardEl.querySelector('.card-title-text')!;
    expect(
      textEl.firstElementChild!.classList.contains('card-title-icon')
    ).toBe(true);
    expect(glyphsOf(cardEl)).toHaveLength(1);
    expect(glyphsOf(cardEl)[0].textContent).toBe('🎉');
  });

  it('updateCardContent replaces an emoji with an icon', () => {
    const cardEl = buildCard('emoji');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ icon: 'lucide-star' }),
      NOTE_ENTRY,
      settings()
    );

    expect(glyphsOf(cardEl)).toHaveLength(0);
    expect(cardEl.querySelectorAll('.card-title-icon')).toHaveLength(1);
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
      cardData({ iconText: iconText('🔥', '🔥', 'emoji') }),
      NOTE_ENTRY,
      settings()
    );

    expect(cardEl.querySelectorAll('.card-title-icon')).toHaveLength(1);
    expect(glyphsOf(cardEl)).toHaveLength(1);
    expect(glyphsOf(cardEl)[0].textContent).toBe('🔥');
  });

  it('updateCardContent removes the emoji when nothing resolves', () => {
    const cardEl = buildCard('emoji');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    expect(cardEl.querySelector('.card-title-icon')).toBeNull();
  });

  // The title's own text node must survive the marker swap — updateTitleText
  // rewrites the first DIRECT text node, which the glyph's svg text is not.
  it('leaves the title text intact across a swap', () => {
    const cardEl = buildCard('emoji');

    rendererFor(app).updateCardContent(
      cardEl,
      cardData({ iconText: iconText('🔥', '🔥', 'emoji') }),
      NOTE_ENTRY,
      settings()
    );

    // No space between them: the gap is the icon slot's margin, not a
    // character, so the concatenated text content runs them together.
    expect(cardEl.querySelector('.card-title-text')!.textContent).toBe(
      '🔥Note'
    );
  });
});

describe('Icon property text by position', () => {
  const app = makeRenderApp();

  const cardData = (over: Partial<CardData> = {}): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [],
      titleRow: -1,
      ...over,
    }) as unknown as CardData;

  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      titleProperty: 'note.title',
      ...over,
    }) as ResolvedSettings;

  const container = useCardContainer();

  beforeEach(() => {
    vi.mocked(getFileExtInfo).mockReturnValue(null);
  });

  const render = (
    text: CardData['iconText'],
    over: Partial<ResolvedSettings>
  ): HTMLElement =>
    rendererFor(app).renderCard(
      container(),
      cardData({ iconText: text }),
      NOTE_ENTRY,
      settings(over)
    ).el;

  const slotOf = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('.card-title-icon');

  it.each([
    ['★★★', '★', 'symbol'],
    ['🎉 🔥', '🎉', 'emoji'],
    ['★ Favorite', '★', 'symbol'],
  ] as const)('draws %s whole at Top', (text, lead, kind) => {
    const el = render(iconText(text, lead, kind), { iconPosition: 'top' });

    const slot = slotOf(el)!;
    expect(slot.closest('.card-title-markers')).not.toBeNull();
    expect(slot.dataset.glyph).toBe(`run:${text}`);
    expect(slot.children).toHaveLength(1);
    const run = slot.querySelector('span.dynamic-views-glyph-run')!;
    expect(run.textContent).toBe(text);
    expect(slot.querySelector('svg')).toBeNull();
  });

  // The stylesheet caps the run's width at Title by the slot's is-run class
  it('draws the whole text at Title as a run', () => {
    const el = render(iconText('★★★', '★', 'symbol'), {
      iconPosition: 'title',
    });

    const slot = slotOf(el)!;
    expect(slot.closest('.card-title-text')).not.toBeNull();
    expect(slot.dataset.glyph).toBe('run:★★★');
    expect(slot.classList.contains('is-run')).toBe(true);
    expect(slot.querySelector('.dynamic-views-glyph-run')!.textContent).toBe(
      '★★★'
    );
    expect(slot.querySelector('svg')).toBeNull();
  });

  it('marks no single glyph as a run', () => {
    const el = render(iconText('★★★', '★', 'symbol'), {
      iconPosition: 'left',
    });

    expect(slotOf(el)!.classList.contains('is-run')).toBe(false);
  });

  // The slot span is reused when the glyph changes kind, so the class follows the glyph, not the span
  it('drops is-run when an update turns the run into one glyph', () => {
    const renderer = rendererFor(app);
    const { el } = renderer.renderCard(
      container(),
      cardData({ iconText: iconText('★★★', '★', 'symbol') }),
      NOTE_ENTRY,
      settings({ iconPosition: 'title' })
    );

    renderer.updateCardContent(
      el,
      cardData({ iconText: iconText('★', '★', 'symbol') }),
      NOTE_ENTRY,
      settings({ iconPosition: 'title' })
    );

    const slot = slotOf(el)!;
    expect(slot.dataset.glyph).toBe('symbol:★');
    expect(slot.classList.contains('is-run')).toBe(false);
  });

  it('draws only the first glyph at Left', () => {
    const el = render(iconText('🎉 🔥', '🎉', 'emoji'), {
      iconPosition: 'left',
    });

    const slot = slotOf(el)!;
    expect(slot.closest('.card-title-markers')).not.toBeNull();
    expect(slot.dataset.glyph).toBe('emoji:🎉');
    expect(
      slot.querySelector('svg.dynamic-views-emoji-glyph')!.textContent
    ).toBe('🎉');
    expect(el.querySelector('.dynamic-views-glyph-run')).toBeNull();
  });

  // Decided by where the glyph draws, not the stored setting: a titleless card cannot sit at Title and falls back to Top.
  it('draws the whole text on a titleless card whose stored position is Title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ title: '', iconText: iconText('★ Favorite', '★', 'symbol') }),
      NOTE_ENTRY,
      settings({ iconPosition: 'title', titleProperty: '' })
    );

    expect(el.querySelector('.card-title')).toBeNull();
    const slot = slotOf(el)!;
    expect(slot.closest('.card-title-markers')).not.toBeNull();
    expect(slot.dataset.glyph).toBe('run:★ Favorite');
    expect(slot.querySelector('.dynamic-views-glyph-run')!.textContent).toBe(
      '★ Favorite'
    );
  });

  // One glyph is already the whole value, and the calibrated svg sizes it exactly
  it('keeps a one-glyph value as its svg glyph at Top', () => {
    const el = render(iconText('🎉', '🎉', 'emoji'), { iconPosition: 'top' });

    const slot = slotOf(el)!;
    expect(slot.dataset.glyph).toBe('emoji:🎉');
    expect(slot.querySelector('svg.dynamic-views-emoji-glyph')).not.toBeNull();
    expect(el.querySelector('.dynamic-views-glyph-run')).toBeNull();
  });

  it('updateCardContent redraws the run when the text changes', () => {
    const renderer = rendererFor(app);
    const { el } = renderer.renderCard(
      container(),
      cardData({ iconText: iconText('★★★', '★', 'symbol') }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );

    renderer.updateCardContent(
      el,
      cardData({ iconText: iconText('★★', '★', 'symbol') }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );

    const slot = slotOf(el)!;
    expect(el.querySelectorAll('.card-title-icon')).toHaveLength(1);
    expect(slot.dataset.glyph).toBe('run:★★');
    expect(slot.querySelectorAll('.dynamic-views-glyph-run')).toHaveLength(1);
    expect(slot.textContent).toBe('★★');
  });

  describe('html values', () => {
    const HTML = '<b>orange</b><img src="https://x/a.png">';

    const renderHtml = (over: Partial<ResolvedSettings>): HTMLElement =>
      rendererFor(app).renderCard(
        container(),
        cardData({ iconHtml: HTML }),
        NOTE_ENTRY,
        settings(over)
      ).el;

    it.each(['top', 'title'] as const)(
      'draws the formatted text without media as a run at %s',
      (iconPosition) => {
        const slot = slotOf(renderHtml({ iconPosition }))!;

        expect(slot.dataset.glyph).toBe(`html:${HTML}`);
        expect(slot.classList.contains('is-run')).toBe(true);
        const run = slot.querySelector('.dynamic-views-glyph-run')!;
        const htmlEl = run.querySelector(
          ':scope > span.dynamic-views-html-value'
        )!;
        expect(run.childNodes).toHaveLength(1);
        expect(htmlEl.querySelector('b')!.textContent).toBe('orange');
        expect(htmlEl.querySelector('img')).toBeNull();
        // The run's measured font and scale, written as for plain text
        expect(
          (run as HTMLElement).style.getPropertyValue(
            '--dynamic-views-glyph-run-font'
          )
        ).not.toBe('');
      }
    );

    it("draws its text's first glyph at Left", () => {
      const slot = slotOf(renderHtml({ iconPosition: 'left' }))!;

      expect(slot.dataset.glyph).toBe('symbol:o');
      expect(slot.classList.contains('is-run')).toBe(false);
      expect(slot.querySelector('.dynamic-views-html-value')).toBeNull();
    });
  });
});

describe('title color swatch', () => {
  const app = makeRenderApp();

  const cardData = (over: Partial<CardData> = {}): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [],
      titleRow: -1,
      ...over,
    }) as unknown as CardData;

  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      titleProperty: 'note.title',
      iconPosition: 'title',
      ...over,
    }) as ResolvedSettings;

  const container = useCardContainer();

  const swatchOf = (el: HTMLElement) =>
    el.querySelector<SVGSVGElement>(
      '.card-title-icon > svg.dynamic-views-icon-swatch'
    );

  it('draws a filled circle of the color in the icon slot', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconSwatch: '#e06c75' }),
      NOTE_ENTRY,
      settings()
    );

    const swatch = swatchOf(el);
    expect(el.querySelectorAll('.card-title-icon')).toHaveLength(1);
    expect(swatch).not.toBeNull();
    // Lucide's grid, with the circle filling it edge to edge, so the swatch takes the whole slot as an emoji or an image does
    expect(swatch!.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(
      swatch!.style.getPropertyValue('--dynamic-views-icon-swatch-color')
    ).toBe('#e06c75');
    expect(swatch!.querySelector('circle')!.getAttribute('r')).toBe('12');
    expect(
      el.querySelector<HTMLElement>('.card-title-icon')!.dataset.glyph
    ).toBe('color:#e06c75');
  });

  it('promotes the swatch into the marker row', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconSwatch: '#e06c75' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );

    expect(
      el.querySelector(
        '.card-title-markers > .card-title-icon > svg.dynamic-views-icon-swatch'
      )
    ).not.toBeNull();
    expect(el.querySelector('.card-title-text .card-title-icon')).toBeNull();
  });

  it('updateCardContent swaps one color for another in the same slot', () => {
    const renderer = rendererFor(app);
    const { el } = renderer.renderCard(
      container(),
      cardData({ iconSwatch: '#e06c75' }),
      NOTE_ENTRY,
      settings()
    );

    renderer.updateCardContent(
      el,
      cardData({ iconSwatch: 'red' }),
      NOTE_ENTRY,
      settings()
    );

    expect(el.querySelectorAll('svg.dynamic-views-icon-swatch')).toHaveLength(
      1
    );
    expect(
      swatchOf(el)!.style.getPropertyValue('--dynamic-views-icon-swatch-color')
    ).toBe('red');
  });

  it('updateCardContent replaces the swatch with an icon', () => {
    const renderer = rendererFor(app);
    const { el } = renderer.renderCard(
      container(),
      cardData({ iconSwatch: '#e06c75' }),
      NOTE_ENTRY,
      settings()
    );

    renderer.updateCardContent(
      el,
      cardData({ icon: 'lucide-star' }),
      NOTE_ENTRY,
      settings()
    );

    expect(swatchOf(el)).toBeNull();
    expect(
      el.querySelector('.card-title-icon')!.getAttribute('data-icon')
    ).toBe('lucide-star');
  });
});

describe('title image', () => {
  const RESOURCE_SRC = 'app://local/icons/x.png?1';

  /** The render app plus the two vault lookups an icon image reference resolves through. */
  const app = {
    ...makeRenderApp(),
    metadataCache: { getFirstLinkpathDest: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn(), getResourcePath: vi.fn() },
  };

  const cardData = (over: Partial<CardData> = {}, path = 'Note.md'): CardData =>
    ({
      path,
      title: 'Note',
      properties: [],
      titleRow: -1,
      ...over,
    }) as unknown as CardData;

  const settings = (over: Partial<ResolvedSettings> = {}): ResolvedSettings =>
    ({
      ...VIEW_DEFAULTS,
      openFilesFromTitle: false,
      titleProperty: 'note.title',
      iconPosition: 'title',
      ...over,
    }) as ResolvedSettings;

  const container = useCardContainer();

  beforeEach(() => {
    vi.mocked(getFileExtInfo).mockReturnValue(null);
    app.metadataCache.getFirstLinkpathDest.mockReturnValue({
      extension: 'png',
    });
    app.vault.getResourcePath.mockReturnValue(RESOURCE_SRC);
  });

  const imageOf = (el: HTMLElement) =>
    el.querySelector<HTMLImageElement>('.card-title-icon > img');

  it('draws a resolved reference as an img in the title', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconImage: 'icons/x.png' }),
      NOTE_ENTRY,
      settings()
    );

    const img = el.querySelector<HTMLImageElement>(
      '.card-title-text > .card-title-icon > img'
    );
    expect(img!.getAttribute('src')).toBe(RESOURCE_SRC);
    expect(img!.getAttribute('alt')).toBe('');
    expect(app.metadataCache.getFirstLinkpathDest).toHaveBeenCalledWith(
      'icons/x.png',
      'Note.md'
    );
  });

  it('draws a resolved reference as an img in the Top row', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconImage: 'icons/x.png' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );

    expect(
      el
        .querySelector<HTMLImageElement>(
          '.card-title-markers > .card-title-icon > img'
        )!
        .getAttribute('src')
    ).toBe(RESOURCE_SRC);
    expect(el.querySelector('.card-title .card-title-icon')).toBeNull();
  });

  // A file created after its note resolves on a later draw; until then the slot holds nothing
  it('builds no img and no row for a reference naming no file', () => {
    app.metadataCache.getFirstLinkpathDest.mockReturnValue(null);

    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconImage: 'late.png' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );

    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('.card-title-icon')).toBeNull();
    expect(el.querySelector('.card-title-markers')).toBeNull();
  });

  it('switches image, emoji, Lucide and image in place with no stale child', () => {
    const renderer = rendererFor(app);
    const { el } = renderer.renderCard(
      container(),
      cardData({ iconImage: 'icons/x.png' }),
      NOTE_ENTRY,
      settings()
    );
    const update = (over: Partial<CardData>) =>
      renderer.updateCardContent(el, cardData(over), NOTE_ENTRY, settings());
    const slots = () => el.querySelectorAll<HTMLElement>('.card-title-icon');
    const emojiGlyphs = () =>
      el.querySelectorAll('.card-title-icon > svg.dynamic-views-emoji-glyph');

    update({ iconText: iconText('🎉', '🎉', 'emoji') });
    expect(slots()).toHaveLength(1);
    expect(el.querySelector('img')).toBeNull();
    expect(emojiGlyphs()).toHaveLength(1);

    update({ icon: 'lucide-mails' });
    expect(slots()).toHaveLength(1);
    expect(emojiGlyphs()).toHaveLength(0);
    expect(slots()[0].getAttribute('data-icon')).toBe('lucide-mails');

    update({ iconImage: 'icons/x.png' });
    expect(slots()).toHaveLength(1);
    expect(emojiGlyphs()).toHaveLength(0);
    expect(slots()[0].children).toHaveLength(1);
    expect(imageOf(el)!.getAttribute('src')).toBe(RESOURCE_SRC);
  });

  it('keeps the same img when the reference is unchanged', () => {
    const renderer = rendererFor(app);
    const { el } = renderer.renderCard(
      container(),
      cardData({ iconImage: 'icons/x.png' }),
      NOTE_ENTRY,
      settings()
    );
    const before = imageOf(el);

    renderer.updateCardContent(
      el,
      cardData({ iconImage: 'icons/x.png' }),
      NOTE_ENTRY,
      settings()
    );

    expect(imageOf(el)).toBe(before);
  });

  // A failed image would otherwise leave an empty box, and an empty row under Top
  it('drops a failed image with its Top row, and runs the in-place passes in the next frame', () => {
    const raf = installFakeRaf();
    try {
      const { el } = rendererFor(app).renderCard(
        container(),
        cardData({ iconImage: 'icons/x.png' }),
        NOTE_ENTRY,
        settings({ iconPosition: 'top' })
      );
      // jsdom lays nothing out, and a zero-width card reads as in a hidden tab, which the flush holds back
      Object.defineProperty(el, 'clientWidth', {
        configurable: true,
        value: 200,
      });
      raf.flush();
      vi.mocked(initializeTextPreviewClampForCards).mockClear();
      vi.mocked(initializeScrollGradientsForCards).mockClear();

      imageOf(el)!.dispatchEvent(new Event('error'));

      expect(el.querySelector('.card-title-icon')).toBeNull();
      expect(el.querySelector('.card-title-markers')).toBeNull();
      expect(el.querySelector('.card-title')).not.toBeNull();
      // Batched with every other failure in the frame, so a burst of them forces no layout per card
      expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
      raf.flush();
      // The passes an in-place content change runs, since the card's outer box may not change
      expect(initializeTextPreviewClampForCards).toHaveBeenCalledWith([el]);
      expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([el]);
    } finally {
      raf.restore();
    }
  });

  // A non-Markdown file has no glyph of its own to fall back to
  it('leaves a non-Markdown card no icon when the image fails', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconImage: 'icons/x.png' }, 'Note.pdf'),
      NOTE_ENTRY,
      settings()
    );
    imageOf(el)!.dispatchEvent(new Event('error'));

    expect(el.querySelector('.card-title-icon')).toBeNull();
    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(el.querySelector('.card-title')).not.toBeNull();
  });

  it('ignores the error of an img whose src was cleared', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconImage: 'icons/x.png' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );
    const img = imageOf(el)!;

    img.removeAttribute('src');
    img.dispatchEvent(new Event('error'));

    expect(imageOf(el)).toBe(img);
    expect(el.querySelector('.card-title-markers')).not.toBeNull();
  });

  it('ignores the error of a detached img', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData({ iconImage: 'icons/x.png' }),
      NOTE_ENTRY,
      settings({ iconPosition: 'top' })
    );
    const img = imageOf(el)!;

    el.remove();
    img.dispatchEvent(new Event('error'));

    expect(imageOf(el)).toBe(img);
    expect(el.querySelector('.card-title-markers')).not.toBeNull();
  });
});

describe('renderCard — emoji and symbol text cover', () => {
  const app = makeRenderApp();

  const cardData = (imageText = '🎉🔥✨') =>
    ({
      path: 'Note.md',
      title: 'Note',
      imageText,
      properties: [],
      titleRow: -1,
    }) as unknown as CardData;

  const settings = () =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat: 'cover',
      imagePosition: 'top',
      imageProperty: 'note.swatch',
    }) as ResolvedSettings;

  const container = useCardContainer();

  // Text is divided down by its measured width, or place-items: center cannot
  // center the wrapped, left-stacked line a same-width box would produce.
  // jsdom has no canvas, so the measurement takes its fallback of one em per
  // code point.
  it('sizes the advance to the width of a multi-glyph run', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    const box = el.querySelector<HTMLElement>('.dynamic-views-image-text');
    expect(box).not.toBeNull();
    expect(
      box!.style.getPropertyValue('--dynamic-views-image-text-advance')
    ).toBe('3');
    expect(box!.firstElementChild!.textContent).toBe('🎉🔥✨');
  });

  // The whole value draws, symbols and letters included, not only its first glyph
  it.each([
    ['★★★', '3'],
    ['★ Favorite', '10'],
  ])('draws %j whole, sized to its width', (text, advance) => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(text),
      NOTE_ENTRY,
      settings()
    );

    const coverEl = el.querySelector<HTMLElement>('.card-cover.image-text');
    const box = coverEl!.querySelector<HTMLElement>(
      '.dynamic-views-image-text'
    );
    expect(box!.firstElementChild!.textContent).toBe(text);
    expect(
      box!.style.getPropertyValue('--dynamic-views-image-text-advance')
    ).toBe(advance);
    expect(el.classList.contains('has-image-text')).toBe(true);
  });

  // The text draws in the font its width was measured in; jsdom's calibration falls back to sans-serif
  it('pins the text to the measured font', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData('★ Favorite'),
      NOTE_ENTRY,
      settings()
    );

    const box = el.querySelector<HTMLElement>('.dynamic-views-image-text');
    expect(box!.style.getPropertyValue('--dynamic-views-image-text-font')).toBe(
      'sans-serif'
    );
  });

  // jsdom has no canvas, so the calibration takes its fallback, whose font size is the reference size
  it('scales the emoji by the calibrated font size', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      cardData(),
      NOTE_ENTRY,
      settings()
    );

    const box = el.querySelector<HTMLElement>('.dynamic-views-image-text');
    expect(box!.style.getPropertyValue('--dynamic-views-emoji-scale')).toBe(
      '1'
    );
  });

  // The text surface and its card class, so every rule treating the image area's text as text covers it
  it('draws an html value as formatted text on the text surface, measured by its text and without its media', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        imageHtml: '<b>Dune</b><img src="https://x/a.png">',
        properties: [],
        titleRow: -1,
      } as unknown as CardData,
      NOTE_ENTRY,
      settings()
    );

    const coverEl = el.querySelector<HTMLElement>('.card-cover.image-text');
    expect(coverEl).not.toBeNull();
    expect(coverEl!.classList.contains('image-html')).toBe(false);
    expect(el.classList.contains('has-image-text')).toBe(true);
    const box = coverEl!.querySelector<HTMLElement>(
      '.dynamic-views-image-text'
    )!;
    const htmlEl = box.querySelector(
      ':scope > span > span.dynamic-views-html-value'
    )!;
    expect(htmlEl.querySelector('b')!.textContent).toBe('Dune');
    expect(htmlEl.querySelector('img')).toBeNull();
    // One em per code point without a canvas: `Dune`, the text alone
    expect(
      box.style.getPropertyValue('--dynamic-views-image-text-advance')
    ).toBe('4');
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
 * Unconditional, NOT gated on `disableSidebarSwipe` — that setting is about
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
      titleRow: -1,
    }) as unknown as CardData;

  /** The cover navigation mode the next render reads — scrub unless a test switches it. */
  let coverNavigationMode: 'scrub' | 'slide' = 'scrub';

  // Multi-image affordances at all, in the mode the test asks for — the cover gate reads both navigation settings.
  const settings = (imageFormat: 'cover' | 'thumbnail') =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat,
      imagePosition: 'top',
      imageProperty: 'note.image',
      disableImageNavigation: false,
      coverNavigationMode,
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
    navigateMock = vi.fn();
    vi.mocked(createSlideNavigator).mockReturnValue({
      navigate: navigateMock,
      reset: vi.fn(),
    });
    coverNavigationMode = 'scrub';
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
    coverNavigationMode = 'slide';

    const slideCoverEl =
      render('cover').querySelector<HTMLElement>('.card-cover-slide');

    expect(slideCoverEl).not.toBeNull();
    expect(slideCoverEl!.dataset.ignoreSwipe).toBeUndefined();
    expect(setViewerImageSet).toHaveBeenCalledWith(
      slideCoverEl!.querySelector('.dynamic-views-image-embed'),
      expect.objectContaining({ imageUrls: IMAGE_URLS })
    );
  });

  // Slide is desktop-only: mobile routes a cover to the scrub surface whatever the setting says.
  it('renders a scrub surface on mobile even in slide mode', () => {
    app.isMobile = true;
    coverNavigationMode = 'slide';

    const cardEl = render('cover');
    const coverEl = cardEl.querySelector<HTMLElement>('.card-cover');

    expect(coverEl!.classList.contains('multi-image')).toBe(true);
    expect(cardEl.querySelector('.card-cover-slide')).toBeNull();
  });

  // Guards the isMobile branch below — proves the desktop arm wires
  // eligibility rather than the condition always skipping it.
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

  // Slide is desktop-only, so renderSlideCover wires hover-zoom eligibility
  // unconditionally — there is no mobile branch to skip it.
  it('wires hover-zoom eligibility on the slide path', () => {
    coverNavigationMode = 'slide';

    const cardEl = render('cover');

    expect(cardEl.querySelector('.card-cover-slide')).not.toBeNull();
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
      '.multi-image-frame-current'
    )!;

    imgEl.dispatchEvent(new Event('error'));

    expect(coverEl.dataset.ignoreSwipe).toBeUndefined();
    expect(coverEl.classList.contains('multi-image')).toBe(false);
    expect(coverEl.classList.contains('multi-image-single')).toBe(true);
  });

  // Driven through the callback `createPreloadBrokenHandler` is handed, because
  // `multi-image/slide.ts` is mocked here — the navigator's own degrade branch is
  // unreachable from this file and belongs with the navigator's tests.
  it('marks a slide cover single when the set degrades to one image', () => {
    coverNavigationMode = 'slide';

    const cardEl = render('cover');
    const slideCoverEl =
      cardEl.querySelector<HTMLElement>('.card-cover-slide')!;

    const onReduced = vi
      .mocked(createPreloadBrokenHandler)
      .mock.calls.at(-1)?.[2];
    expect(onReduced).toBeTypeOf('function');
    onReduced!();

    expect(slideCoverEl.classList.contains('multi-image-single')).toBe(true);
  });

  // The user triggers a preload claim; automatic recovery does not — a card
  // whose first image fails at render time must not take the link from the
  // card the user is actively navigating. The navigator itself claims, for
  // its user navigations only, and owns the first frame's recovery too
  // (slide-navigator.test.ts); what the renderer owes it is the card's
  // preload state.
  describe('slide cover preload claim', () => {
    beforeEach(() => {
      coverNavigationMode = 'slide';
    });

    it("hands the navigator the card's preload state", () => {
      render('cover');

      expect(
        vi.mocked(createSlideNavigator).mock.calls.at(-1)?.[0].preloadState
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
      const rightArrow = cardEl.querySelector<HTMLElement>('.slide-nav-right')!;

      rightArrow.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true })
      );

      expect(navigateMock).toHaveBeenCalledWith(1);
    });

    // The navigator watches the first frame itself, so a watcher here as well would step the cover twice for one failure
    it('leaves a first image that fails at render time to the navigator', () => {
      const cardEl = render('cover');
      const currentImg = cardEl.querySelector<HTMLImageElement>(
        '.multi-image-frame-current'
      )!;

      currentImg.dispatchEvent(new Event('error'));

      expect(navigateMock).not.toHaveBeenCalled();
      expect(focusFrame).not.toHaveBeenCalled();
    });
  });

  // A cover whose every image failed takes the same settle as every other
  // failure path: the placeholder alone, with no image-ready and no ratio,
  // would leave it collapsed.
  it('settles a slide cover through the shared failure schedule once every image has failed', () => {
    coverNavigationMode = 'slide';
    vi.mocked(scheduleAllImagesFailed).mockClear();

    const cardEl = render('cover');
    const { onAllFailed } =
      vi.mocked(createSlideNavigator).mock.calls.at(-1)?.[0] ?? {};
    expect(onAllFailed).toBeTypeOf('function');
    onAllFailed!();

    expect(scheduleAllImagesFailed).toHaveBeenCalledWith(
      cardEl.querySelector('.multi-image-frame-current'),
      cardEl,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        onLayoutUpdate: expect.any(Function),
        onFailed: expect.any(Function),
      })
    );
  });

  // Only a swipe's incoming frame decodes asynchronously, in the Android app alone (multi-image/scrub.ts): an in-place swap under `async` paints the empty surface for the decode, so a card's first picture and every hover scrub keep the default
  describe('frame decoding', () => {
    afterEach(() => {
      Platform.isAndroidApp = false;
      vi.mocked(isHoverPointer).mockReset();
    });

    it.each([
      ['desktop', false],
      ['the Android app', true],
    ])(
      'renders Scrub thumbnail frames with no decoding attribute on %s',
      (_platform, android) => {
        Platform.isAndroidApp = android;
        app.isMobile = android;

        const frames = render('thumbnail').querySelectorAll<HTMLImageElement>(
          '.card-thumbnail .multi-image-frame'
        );

        expect(frames).toHaveLength(2);
        for (const frame of frames) {
          expect(frame.hasAttribute('decoding')).toBe(false);
        }
      }
    );

    it('drops the decoding attribute a swipe left on the current frame when a hover scrub moves onto another frame', () => {
      vi.mocked(isHoverPointer).mockReturnValue(true);
      const thumbEl =
        render('thumbnail').querySelector<HTMLElement>('.card-thumbnail')!;
      const currImg = thumbEl.querySelector<HTMLImageElement>(
        '.multi-image-frame-current'
      )!;
      currImg.setAttribute('decoding', 'async');

      // jsdom lays nothing out, so any point right of the surface's zero-width rect scrubs to the last frame
      thumbEl.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, clientX: 10 })
      );

      expect(currImg.hasAttribute('decoding')).toBe(false);
    });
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
      titleRow: -1,
    }) as unknown as CardData;

  const settings = (imageFormat: 'cover' | 'thumbnail') =>
    ({
      ...VIEW_DEFAULTS,
      imageFormat,
      imagePosition: 'top',
      imageProperty: 'note.image',
      disableImageNavigation: true,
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

  // The image viewer finds the frame a card is on through its record, never through the element's src
  it('shows the next frame from its raw URL, recording the set entry', () => {
    const img =
      render('cover').querySelector<HTMLImageElement>('.card-cover img')!;
    const { show } = vi.mocked(setupSequentialFallback).mock.calls[0][3];

    show(IMAGE_URLS[1]);

    expect(img.getAttribute('src')).toBe(IMAGE_URLS[1]);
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
            titleRow: -1,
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
    viewerHost: { sessions: new Map() },
    cancelImageChangeFrame: vi.fn(),
    imageRowCards: new Set(),
    imageSubtitleCards: new Set(),
    rowCardsWhileHidden: new Set(),
    subtitleCardsWhileHidden: new Set(),
    unparkedCards: new Set(),
    unparkedCardsWhileHidden: new Set(),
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
    ({
      path,
      title: 'Note',
      imageUrl,
      properties: [],
      titleRow: -1,
    }) as unknown as CardData;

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

  // A Slide cover runs on its card's signal, so no per-cover closure outlives the card
  it('takes a Slide cover down with its card', () => {
    // The Slide cover registers with the per-window observer that resets it when the view reappears
    (
      window as unknown as { IntersectionObserver: unknown }
    ).IntersectionObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    vi.mocked(createSlideNavigator).mockReturnValue({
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
        disableImageNavigation: false,
        coverNavigationMode: 'slide',
      })
    );
    expect(handle.el.querySelector('.card-cover-slide')).not.toBeNull();
    const { signal } = vi.mocked(createSlideNavigator).mock.calls.at(-1)![0];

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
      titleRow: -1,
    }) as unknown as CardData;
  const posterSettings = () => viewSettings({ imageFormat: 'poster' });

  /** The shared recorder, delivering the card size observer's own entry shape. */
  class CardSizeResizeObserver extends RecordingResizeObserver {
    /** One entry per card, as a real delivery hands over for the cards that resized. Each entry's border box is the card's pinned size, unless `inlineSizes` gives a card's width as the browser reports it, unrounded. */
    deliver(cards: HTMLElement[], inlineSizes: number[] = []): void {
      this.callback(
        cards.map(
          (target, i) =>
            ({
              target,
              borderBoxSize: [
                {
                  inlineSize: inlineSizes[i] ?? target.offsetWidth,
                  blockSize: target.offsetHeight,
                },
              ],
            }) as unknown as ResizeObserverEntry
        ),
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
  function onlyObserver(): CardSizeResizeObserver {
    expect(RecordingResizeObserver.instances).toHaveLength(1);
    return RecordingResizeObserver.instances[0] as CardSizeResizeObserver;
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
      CardSizeResizeObserver;
    stubPropertyRendering();
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();
    // An imageless poster card is clippable only inside a Grid
    container().classList.add('dynamic-views-grid');
  });

  // The previews' host holds the stacked thumbnail: a lead-hosted one is never found in the body, and inserting it there before a box the body does not hold throws
  it('stacks a thumbnail beside a lead-hosted text preview inside the lead', () => {
    const el = rendererFor(app).renderCard(
      container(),
      titledCardData(['note.a', 'note.preview', 'note.title'], {
        textPreview: 'Preview',
        imageUrl: ['https://example.com/thumbnail.png'],
      }),
      NOTE_ENTRY,
      titledSettings({
        compactBreakpoint: COMPACT_BREAKPOINT,
        textPreviewProperty: 'note.preview',
        imageFormat: 'thumbnail',
        imagePosition: 'left',
        imageProperty: 'note.image',
        showFileImages: 'always',
      })
    ).el;
    setCardSize(el, 200, 400);
    const thumbnailEl = el.querySelector<HTMLElement>('.card-thumbnail')!;
    Object.defineProperty(thumbnailEl, 'offsetWidth', {
      configurable: true,
      get: () => 80,
    });
    const leadEl = el.querySelector('.card-lead');
    const previewsEl = el.querySelector('.card-lead > .card-previews');

    onlyObserver().deliver([el], [200]);

    expect(el.classList.contains('thumbnail-stack')).toBe(true);
    expect(thumbnailEl.parentElement).toBe(leadEl);
    expect(thumbnailEl.nextElementSibling).toBe(previewsEl);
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

  /** Two cards either side of 390px, rendered with `breakpoint` as their resolved compact breakpoint, then delivered together. */
  function deliverAcrossBreakpoint(breakpoint: number): {
    narrow: HTMLElement;
    wide: HTMLElement;
  } {
    const renderer = rendererFor(app);
    const settings = viewSettings({ compactBreakpoint: breakpoint });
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

  it("toggles compact mode against the rendered settings' compact breakpoint", () => {
    const { narrow, wide } = deliverAcrossBreakpoint(COMPACT_BREAKPOINT);

    expect(narrow.classList.contains('compact-mode')).toBe(true);
    expect(wide.classList.contains('compact-mode')).toBe(false);
  });

  it('leaves compact mode untouched at a zero breakpoint', () => {
    const { narrow, wide } = deliverAcrossBreakpoint(0);

    expect(narrow.classList.contains('compact-mode')).toBe(false);
    expect(wide.classList.contains('compact-mode')).toBe(false);
  });

  it('clips only the clippable cards whose size changed', () => {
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
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();

    setCardSize(grown, 320, 420);
    observer.deliver([grown, unchanged, notPoster]);

    expectSameCards(onlyBatch(vi.mocked(clipPosterStaticOverflowBatch)), [
      grown,
    ]);
  });

  // The batch clips no content-hidden card, only records it so its reveal re-clips it: the delivery its width change spent does not come again unless the reveal resizes it
  it('leaves unsized cards out of a delivery, and passes a resized content-hidden card on for its reveal', () => {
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

    expectSameCards(onlyBatch(vi.mocked(clipPosterStaticOverflowBatch)), [
      visible,
      hidden,
    ]);
  });

  /** A left thumbnail card with a text preview, so stacking moves its thumbnail, rendered by `renderer` against the default compact breakpoint and pinned at `width`. Its thumbnail reads `thumbnailWidth` through the returned spy. */
  function renderThumbnailCard(
    width: number,
    thumbnailWidth: number,
    renderer = rendererFor(app)
  ): { el: HTMLElement; thumbnailEl: HTMLElement; thumbnailWidthRead: Mock } {
    const el = renderer.renderCard(
      container(),
      {
        ...cardData(),
        imageUrl: ['https://example.com/thumbnail.png'],
        textPreview: 'Preview',
      },
      NOTE_ENTRY,
      viewSettings({
        compactBreakpoint: COMPACT_BREAKPOINT,
        imageFormat: 'thumbnail',
        imagePosition: 'left',
        imageProperty: 'note.image',
      })
    ).el;
    setCardSize(el, width, 400);
    const thumbnailEl = el.querySelector<HTMLElement>('.card-thumbnail')!;
    const thumbnailWidthRead = vi.fn(() => thumbnailWidth);
    Object.defineProperty(thumbnailEl, 'offsetWidth', {
      configurable: true,
      get: thumbnailWidthRead,
    });
    return { el, thumbnailEl, thumbnailWidthRead };
  }

  // The delivery a hidden card spends does not come again unless its reveal resizes it, so the observer writes a hidden card's classes from the delivery's own width, reading no size inside the subtree the browser skipped, and records only a card whose thumbnail width it has never read, for a later pass to sync. Several widths below are sub-pixel, so a comparison through the rounded offsetWidth fails them.
  describe('stale responsive class record', () => {
    /** A card with no image source, so no thumbnail, rendered against the default compact breakpoint and pinned at `width`. */
    function renderSized(width: number): HTMLElement {
      const el = rendererFor(app).renderCard(
        container(),
        cardData(),
        NOTE_ENTRY,
        viewSettings({
          compactBreakpoint: COMPACT_BREAKPOINT,
          showFileImages: 'never',
        })
      ).el;
      setCardSize(el, width, 400);
      return el;
    }

    /** Swaps the card's pinned width for a spy returning it. A delivery given explicit widths reads none of its own, so the spy sees only the observer's reads. */
    function spyOnCardWidth(el: HTMLElement): Mock {
      const width = el.offsetWidth;
      const widthRead = vi.fn(() => width);
      Object.defineProperty(el, 'offsetWidth', {
        configurable: true,
        get: widthRead,
      });
      return widthRead;
    }

    it("writes a content-hidden card's compact mode from its first delivery's width, reading no size and recording nothing", () => {
      const el = renderSized(400);
      el.classList.add('content-hidden', 'compact-mode');
      const widthRead = spyOnCardWidth(el);

      onlyObserver().deliver([el], [400.2]);

      expect(el.classList.contains('compact-mode')).toBe(false);
      expect(hasStaleResponsiveClasses(el)).toBe(false);
      expect(widthRead).not.toHaveBeenCalled();
    });

    it("rounds a content-hidden card's width like offsetWidth before comparing it with the breakpoint", () => {
      const el = renderSized(COMPACT_BREAKPOINT);
      el.classList.add('content-hidden', 'compact-mode');

      // Below the breakpoint unrounded, while the card's next visible delivery reads the rounded width
      onlyObserver().deliver([el], [COMPACT_BREAKPOINT - 0.4]);

      expect(el.classList.contains('compact-mode')).toBe(false);
    });

    it('writes a content-hidden card whose delivery changes the width the last one reported, and clears its record', () => {
      const el = renderSized(300);
      const observer = onlyObserver();
      observer.deliver([el], [300.4]);
      el.classList.add('content-hidden');
      // As a writer that last saw it wider would have left it
      el.classList.remove('compact-mode');
      markStaleResponsiveClasses(el);

      // offsetWidth rounds both widths to 300, so only the entries show the change
      observer.deliver([el], [300.2]);

      expect(el.classList.contains('compact-mode')).toBe(true);
      expect(hasStaleResponsiveClasses(el)).toBe(false);
    });

    it('writes nothing for a content-hidden card whose delivery repeats the width the last one reported', () => {
      const el = renderSized(300);
      el.classList.add('content-hidden');
      const observer = onlyObserver();
      observer.deliver([el], [300.4]);
      // A class and a record that any write would replace and clear
      el.classList.remove('compact-mode');
      markStaleResponsiveClasses(el);
      // Its height settles
      setCardSize(el, 300, 250);

      observer.deliver([el], [300.4]);

      expect(el.classList.contains('compact-mode')).toBe(false);
      expect(hasStaleResponsiveClasses(el)).toBe(true);
    });

    it('records a content-hidden thumbnail card no visible delivery has read, writing its compact mode and leaving its stacking', () => {
      const { el, thumbnailEl, thumbnailWidthRead } = renderThumbnailCard(
        200,
        80
      );
      el.classList.add('content-hidden');
      const previewsEl = thumbnailEl.parentElement;

      onlyObserver().deliver([el], [200.3]);

      expect(el.classList.contains('compact-mode')).toBe(true);
      expect(el.classList.contains('thumbnail-stack')).toBe(false);
      expect(thumbnailEl.parentElement).toBe(previewsEl);
      expect(hasStaleResponsiveClasses(el)).toBe(true);
      expect(thumbnailWidthRead).not.toHaveBeenCalled();
    });

    it('stacks a content-hidden card from the thumbnail width its last visible delivery read, moving the thumbnail with no size read', () => {
      const { el, thumbnailEl, thumbnailWidthRead } = renderThumbnailCard(
        400,
        80
      );
      const bodyEl = el.querySelector('.card-body');
      const previewsEl = el.querySelector('.card-previews');
      const observer = onlyObserver();
      // Three 80px thumbnails fit across 400px, so the card does not stack yet
      observer.deliver([el], [400]);
      expect(el.classList.contains('thumbnail-stack')).toBe(false);
      el.classList.add('content-hidden');
      thumbnailWidthRead.mockClear();
      const widthRead = spyOnCardWidth(el);

      observer.deliver([el], [200.4]);

      expect(el.classList.contains('thumbnail-stack')).toBe(true);
      expect(el.classList.contains('compact-mode')).toBe(true);
      // A left thumbnail stacks ahead of the text preview, in the body
      expect(thumbnailEl.parentElement).toBe(bodyEl);
      expect(thumbnailEl.nextElementSibling).toBe(previewsEl);
      expect(hasStaleResponsiveClasses(el)).toBe(false);
      expect(thumbnailWidthRead).not.toHaveBeenCalled();
      expect(widthRead).not.toHaveBeenCalled();
    });

    // Default settings give every imageless card a thumbnail placeholder, which never shows and reads zero wide
    it('writes a content-hidden placeholder card shown once from the zero width its visible delivery read, recording nothing', () => {
      const el = rendererFor(app).renderCard(
        container(),
        cardData(),
        NOTE_ENTRY,
        viewSettings({ compactBreakpoint: COMPACT_BREAKPOINT })
      ).el;
      setCardSize(el, 400, 400);
      expect(el.querySelector('.card-thumbnail-placeholder')).not.toBeNull();
      const observer = onlyObserver();
      observer.deliver([el], [400]);
      el.classList.add('content-hidden');

      observer.deliver([el], [200.4]);

      expect(el.classList.contains('compact-mode')).toBe(true);
      expect(el.classList.contains('thumbnail-stack')).toBe(false);
      expect(hasStaleResponsiveClasses(el)).toBe(false);
    });

    it('records the width of a delivery it sizes and writes, and clears the record', () => {
      const el = renderSized(400);
      el.classList.add('compact-mode');
      markStaleResponsiveClasses(el);
      const observer = onlyObserver();

      observer.deliver([el], [400.4]);

      expect(el.classList.contains('compact-mode')).toBe(false);
      expect(hasStaleResponsiveClasses(el)).toBe(false);

      // Hidden now, its height settles at the width just written
      el.classList.add('content-hidden');
      setCardSize(el, 400, 250);
      observer.deliver([el], [400.4]);

      expect(hasStaleResponsiveClasses(el)).toBe(false);
    });

    it('keeps the record of a card a delivery cannot size', () => {
      const el = renderSized(0);
      markStaleResponsiveClasses(el);

      onlyObserver().deliver([el]);

      expect(hasStaleResponsiveClasses(el)).toBe(true);
    });
  });

  // A stack change moves the text preview to a new width, so the paragraph clamp measured at the old one hides or cuts the wrong lines. The clamp itself skips a content-hidden card and records it for its reveal (tests/core/text-preview-dom.test.ts).
  describe('text preview clamp on a stack change', () => {
    beforeEach(() => {
      vi.mocked(initializeTextPreviewClampForCards).mockClear();
    });

    it('clamps a card again when its thumbnail stacks, and again when it unstacks', () => {
      const { el, thumbnailEl } = renderThumbnailCard(200, 80);
      const previewsEl = el.querySelector('.card-previews');
      const observer = onlyObserver();

      // 200 < 80 x THUMBNAIL_STACK_MULTIPLIER
      observer.deliver([el]);
      expect(thumbnailEl.parentElement).not.toBe(previewsEl);
      expect(
        initializeTextPreviewClampForCards
      ).toHaveBeenCalledExactlyOnceWith([el]);

      vi.mocked(initializeTextPreviewClampForCards).mockClear();
      setCardSize(el, 400, 400);
      observer.deliver([el]);

      expect(thumbnailEl.parentElement).toBe(previewsEl);
      expect(
        initializeTextPreviewClampForCards
      ).toHaveBeenCalledExactlyOnceWith([el]);
    });

    it('clamps nothing on a delivery that leaves stacking as it was', () => {
      const { el } = renderThumbnailCard(200, 80);
      const observer = onlyObserver();
      observer.deliver([el]);
      vi.mocked(initializeTextPreviewClampForCards).mockClear();

      // Its height settles under the new clamp, which delivers again
      setCardSize(el, 200, 250);
      observer.deliver([el]);

      expect(initializeTextPreviewClampForCards).not.toHaveBeenCalled();
    });

    it('passes only the restacked cards of a delivery to one batch, a content-hidden one included', () => {
      const renderer = rendererFor(app);
      const stacking = renderThumbnailCard(200, 80, renderer);
      const steady = renderThumbnailCard(400, 80, renderer);
      const hidden = renderThumbnailCard(400, 80, renderer);
      const observer = onlyObserver();
      // A visible delivery reads its thumbnail width, so a hidden one can decide its stacking
      observer.deliver([hidden.el], [400]);
      hidden.el.classList.add(CONTENT_HIDDEN_CLASS);
      vi.mocked(initializeTextPreviewClampForCards).mockClear();

      observer.deliver([stacking.el, steady.el, hidden.el], [200, 400, 200.4]);

      expect(hidden.el.classList.contains('thumbnail-stack')).toBe(true);
      expectSameCards(
        onlyBatch(vi.mocked(initializeTextPreviewClampForCards)),
        [stacking.el, hidden.el]
      );
    });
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

    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });

  // A content-hidden card reaches the batch only to be recorded for its reveal, and reading its size would raise Chromium's content-visibility warning
  it('clipPosterCards leaves non-poster cards out of the batch, and reads no size of a content-hidden one', () => {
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
    const hiddenSizeRead = vi.fn(() => 300);
    for (const size of ['offsetWidth', 'offsetHeight']) {
      Object.defineProperty(hiddenPoster, size, {
        configurable: true,
        get: hiddenSizeRead,
      });
    }

    renderer.clipPosterCards([poster, hiddenPoster, notPoster]);

    expectSameCards(onlyBatch(vi.mocked(clipPosterStaticOverflowBatch)), [
      poster,
      hiddenPoster,
    ]);
    expect(hiddenSizeRead).not.toHaveBeenCalled();
  });
});

// Virtual scroll mounts and culls the same cards for as long as a view scrolls, and only a full render runs the renderer's own cleanup — anything a cycle leaves behind accumulates, each entry keeping a detached card reachable
describe('SharedCardRenderer — mount and cull cycles', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  const cardData = (): CardData =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [],
      titleRow: -1,
    }) as unknown as CardData;

  /** Everything the renderer holds per card, as counts. */
  function heldState(renderer: SharedCardRenderer) {
    const held = renderer as unknown as {
      cardAbortControllers: Set<AbortController>;
      propertyRerenderController: Map<HTMLElement, AbortController>;
      subtitleRerenderController: Map<HTMLElement, AbortController>;
      urlButtonRerenderController: Map<HTMLElement, AbortController>;
      viewerHost: ViewerHost;
      activeScope: unknown;
    };
    return {
      controllers: held.cardAbortControllers.size,
      rerenderControllers:
        held.propertyRerenderController.size +
        held.subtitleRerenderController.size +
        held.urlButtonRerenderController.size,
      viewers: held.viewerHost.sessions.size,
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
      viewSettings({ iconPosition: 'title', titleProperty: 'note.title' })
    );

    expect(
      container.classList.contains('dynamic-views-icon-position-left')
    ).toBe(false);
    expect(
      container.classList.contains('dynamic-views-icon-position-title')
    ).toBe(true);
  });

  // A titleless view can't honor Title, and resolveIconPosition falls it back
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
      invertPairingForProperty: 'note.a',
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
        titleRow: -1,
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
    titleRow: -1,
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

  // The re-render's own controller carries every listener the rebuilt subtitle registered, so the removal must abort and drop it
  it('removes the subtitle and aborts its controller when the new data carries none', () => {
    const renderer = rendererFor(app);
    const controllers = (
      renderer as unknown as {
        subtitleRerenderController: Map<HTMLElement, AbortController>;
      }
    ).subtitleRerenderController;
    const settings = subtitleSettings('note.tags');
    const { el } = renderer.renderCard(
      container(),
      { ...TAGGED_CARD, subtitle: undefined },
      NOTE_ENTRY,
      settings
    );

    renderer.rerenderSubtitle(el, TAGGED_CARD, settings);
    const controller = controllers.get(el);
    expect(controller?.signal.aborted).toBe(false);

    renderer.rerenderSubtitle(
      el,
      { ...TAGGED_CARD, subtitle: undefined },
      settings
    );

    expect(el.querySelector('.card-subtitle')).toBeNull();
    expect(controller?.signal.aborted).toBe(true);
    expect(controllers.has(el)).toBe(false);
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

  it('leaves # off subtitle tags and row tags', () => {
    const { el } = rendererFor(app).renderCard(
      container(),
      { ...TAGGED_CARD, properties: [{ name: 'file.tags', value: 'alpha' }] },
      NOTE_ENTRY,
      subtitleSettings('note.tags')
    );

    expect(subtitleTags(el).map((item) => item.textContent)).toEqual([
      'alpha',
      'beta',
    ]);
    const rowTags = [
      ...el.querySelectorAll<HTMLElement>('.card-properties .tags-wrapper a'),
    ];
    expect(rowTags.map((tagEl) => tagEl.textContent)).toEqual([
      'alpha',
      'beta',
      'body',
    ]);
  });

  /** A card whose one property row is the tag list. */
  function renderRowTags(rowApp: object): HTMLElement {
    const { el } = rendererFor(rowApp).renderCard(
      container(),
      {
        ...TAGGED_CARD,
        subtitle: undefined,
        properties: [{ name: 'note.tags', value: 'alpha' }],
      },
      NOTE_ENTRY,
      viewSettings({ titleProperty: 'note.title' })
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
  const LIST_VALUE =
    MARKER_SENTINEL +
    JSON.stringify({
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
        titleRow: -1,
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

describe('renderCard — checkbox properties', () => {
  let frontmatter: Record<string, unknown>;
  const processFrontMatter = vi.fn(
    (_file: TFile, fn: (frontmatter: Record<string, unknown>) => void) => {
      fn(frontmatter);
      return Promise.resolve();
    }
  );
  const openFile = vi.fn();
  const app = {
    ...makeRenderApp(),
    workspace: { trigger: vi.fn(), getLeaf: vi.fn(() => ({ openFile })) },
    fileManager: { processFrontMatter },
  };
  const container = useCardContainer();
  const CHECKED =
    MARKER_SENTINEL + JSON.stringify({ type: 'checkbox', checked: true });

  beforeEach(() => {
    frontmatter = {};
    processFrontMatter.mockClear();
    const file = new TFile();
    file.path = 'Note.md';
    app.vault.getAbstractFileByPath.mockReturnValue(file);
    vi.mocked(stripNotePrefix).mockImplementation((name: string) =>
      name.startsWith('note.') ? name.slice(5) : name
    );
  });

  afterEach(() => vi.mocked(stripNotePrefix).mockReset());

  /** One card whose only row is a checked checkbox for `name`. */
  const renderCheckbox = (name: string) => {
    const { el } = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        properties: [{ name, value: CHECKED }],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({ titleProperty: 'note.title' })
    );
    return el.querySelector<HTMLInputElement>(
      '.card-properties input.metadata-input-checkbox'
    )!;
  };

  it('writes a note property to the note when clicked', () => {
    const checkbox = renderCheckbox('note.done');

    expect(checkbox.disabled).toBe(false);
    // A card rendered without keyboard navigation has no roving tab stop, so its checkbox keeps its place in the Tab order
    expect(checkbox.tabIndex).toBe(0);
    checkbox.click();

    expect(checkbox.checked).toBe(false);
    expect(processFrontMatter).toHaveBeenCalledTimes(1);
    expect(frontmatter).toEqual({ done: false });
  });

  it.each(['formula.done', 'file.done'])(
    'shows %s read-only: a click changes nothing and writes nothing',
    (name) => {
      const checkbox = renderCheckbox(name);

      expect(checkbox.checked).toBe(true);
      // The value, not just the attribute: app.css matches `[disabled=true]` to pass the click through to the card
      expect(checkbox.getAttribute('disabled')).toBe('true');
      checkbox.click();
      expect(checkbox.checked).toBe(true);
      // A dispatched click reaches a disabled control's listeners, which click() does not, so this one proves none is bound
      checkbox.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(processFrontMatter).not.toHaveBeenCalled();
      expect(frontmatter).toEqual({});
    }
  );
});

// A middle click fires auxclick, never click (#458); Obsidian's own Cards view opens the note in a new tab on it
describe('renderCard — middle click', () => {
  const openFile = vi.fn();
  const getLeaf = vi.fn(() => ({ openFile }));
  const openLinkText = vi.fn(() => Promise.resolve());
  const app = {
    ...makeRenderApp(),
    workspace: { trigger: vi.fn(), getLeaf, openLinkText },
    metadataCache: { getFirstLinkpathDest: vi.fn(() => null) },
  };
  const container = useCardContainer();
  let file: TFile;

  beforeEach(() => {
    stubPropertyRendering();
    file = new TFile();
    file.path = 'Note.md';
    app.vault.getAbstractFileByPath.mockReturnValue(file);
    getLeaf.mockClear();
    openFile.mockClear();
    openLinkText.mockClear();
  });

  const renderNote = (overrides: Partial<ResolvedSettings> = {}) =>
    rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        properties: [{ name: 'note.related', value: '[[Target]]' }],
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({ titleProperty: 'note.title', ...overrides })
    ).el;

  const press = (
    target: Element,
    type: string,
    button: number,
    modifiers: MouseEventInit = {}
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button,
      ...modifiers,
    });
    target.dispatchEvent(event);
    return event;
  };

  it('opens the note in a new tab on a middle click anywhere on the card', () => {
    const el = renderNote();

    press(el.querySelector('.card-title')!, 'auxclick', 1);

    expect(getLeaf).toHaveBeenCalledExactlyOnceWith('tab');
    expect(openFile).toHaveBeenCalledExactlyOnceWith(file);
  });

  it('keeps a left click opening the note in the same tab', () => {
    const el = renderNote();

    press(el.querySelector('.card-title')!, 'click', 0);

    expect(getLeaf).toHaveBeenCalledExactlyOnceWith(false);
    expect(openFile).toHaveBeenCalledExactlyOnceWith(file);
  });

  it('leaves a right button auxclick to the context menu', () => {
    const el = renderNote();

    press(el.querySelector('.card-title')!, 'auxclick', 2);

    expect(getLeaf).not.toHaveBeenCalled();
  });

  it('cancels only a middle mousedown, so Windows and Linux start no autoscroll', () => {
    const el = renderNote();
    const title = el.querySelector('.card-title')!;

    expect(press(title, 'mousedown', 1).defaultPrevented).toBe(true);
    expect(press(title, 'mousedown', 0).defaultPrevented).toBe(false);
    expect(press(title, 'mousedown', 2).defaultPrevented).toBe(false);
  });

  it('opens the note in a new tab on a middle click on the title when files open from the title', () => {
    // No hover pointer, so the click is not held to the title's ink rects, which only a real mouseenter measures
    vi.mocked(canHover).mockReturnValue(false);
    const el = renderNote({ openFilesFromTitle: true });

    press(el.querySelector('a.card-title-text')!, 'auxclick', 1);

    expect(openLinkText).toHaveBeenCalledExactlyOnceWith('Note.md', '', 'tab');
    expect(getLeaf).not.toHaveBeenCalled();
  });

  it('opens an internal link in a property row in a new tab on a middle click, not the card', () => {
    vi.mocked(findLinksInText).mockImplementation((text: string) => [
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
    ]);
    const el = renderNote();

    press(el.querySelector('.card-properties a.internal-link')!, 'auxclick', 1);

    expect(openLinkText).toHaveBeenCalledExactlyOnceWith('Target', '', 'tab');
    expect(getLeaf).not.toHaveBeenCalled();
  });

  it.each([
    [{ metaKey: true, ctrlKey: true }, 'tab'],
    [{ metaKey: true, ctrlKey: true, altKey: true }, 'split'],
    [{ metaKey: true, ctrlKey: true, altKey: true, shiftKey: true }, 'window'],
  ] as const)(
    'opens an internal link in a property row where its modifiers say (%o → %s)',
    (modifiers, paneType) => {
      vi.mocked(findLinksInText).mockImplementation((text: string) => [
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
      ]);
      const el = renderNote();

      press(
        el.querySelector('.card-properties a.internal-link')!,
        'click',
        0,
        modifiers
      );

      expect(openLinkText).toHaveBeenCalledExactlyOnceWith(
        'Target',
        '',
        paneType
      );
    }
  );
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
      {
        path: 'Docs/Report.pdf',
        title,
        properties: [],
        titleRow: -1,
      } as unknown as CardData,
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
    vi.mocked(createSlideNavigator).mockReturnValue({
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
    (_label, imageFormat, coverNavigationMode, imageUrl) => {
      const cardEl = rendererFor(app).renderCard(
        container(),
        {
          path: 'Note.md',
          title: 'Note',
          imageUrl: [...imageUrl],
          properties: [],
          titleRow: -1,
        } as unknown as CardData,
        NOTE_ENTRY,
        viewSettings({
          imageFormat,
          imagePosition: 'top',
          imageProperty: 'note.image',
          coverNavigationMode,
          disableImageNavigation: false,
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
  function renderCoverImage(openFilesFromTitle: boolean): HTMLImageElement {
    const cardEl = rendererFor(app).renderCard(
      container(),
      {
        path: 'Note.md',
        title: 'Note',
        imageUrl: ['https://example.com/viewer-disabled.png'],
        properties: [],
        titleRow: -1,
      } as unknown as CardData,
      NOTE_ENTRY,
      viewSettings({
        imageFormat: 'cover',
        imagePosition: 'top',
        imageProperty: 'note.image',
        disableImageViewer: true,
        openFilesFromTitle,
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
    (openFilesFromTitle) => {
      const img = renderCoverImage(openFilesFromTitle);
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

describe('renderCard — image and icon property values', () => {
  const IMAGE_SRC = 'app://local/icons/x.png?1';

  /** The render app plus the two vault lookups an image reference resolves through. A reference starting `missing` names no file. */
  const app = {
    ...makeRenderApp(),
    metadataCache: { getFirstLinkpathDest: vi.fn() },
    vault: { getAbstractFileByPath: vi.fn(), getResourcePath: vi.fn() },
  };
  const container = useCardContainer();
  let raf: FakeRaf;

  beforeEach(() => {
    stubPropertyRendering();
    app.metadataCache.getFirstLinkpathDest.mockImplementation(
      (reference: string) =>
        reference.startsWith('missing') ? null : { extension: 'png' }
    );
    app.vault.getResourcePath.mockReturnValue(IMAGE_SRC);
    raf = installFakeRaf();
    vi.mocked(initializeScrollGradientsForCards).mockClear();
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();
    vi.mocked(updateVerticalScrollGradient).mockClear();
  });

  afterEach(() => {
    raf.restore();
  });

  const imageMarker = (reference: string) =>
    MARKER_SENTINEL +
    JSON.stringify({ type: 'image', reference, text: reference });
  const ICON_MARKER =
    MARKER_SENTINEL +
    JSON.stringify({
      type: 'icon',
      name: 'lucide-mails',
      text: 'mails',
    });
  const htmlMarker = (text: string) =>
    MARKER_SENTINEL + JSON.stringify({ type: 'html', text });
  const listMarker = (items: string[]) =>
    MARKER_SENTINEL + JSON.stringify({ type: 'array', items });

  const settings = (over: Partial<ResolvedSettings> = {}) =>
    viewSettings({
      titleProperty: 'note.title',
      listSeparator: ' · ',
      ...over,
    });
  const SUBTITLE_SETTINGS = settings({ subtitleProperty: 'note.favicon' });

  const rowCard = (value: string) =>
    ({
      path: 'Note.md',
      title: 'Note',
      properties: [{ name: 'note.favicon', value }],
    }) as unknown as CardData;
  const subtitleCard = (value: string | undefined) =>
    ({
      path: 'Note.md',
      title: 'Note',
      subtitle: value,
      properties: [],
      titleRow: -1,
    }) as unknown as CardData;

  /** jsdom lays nothing out, so every element reads zero wide: a card a flush should pass needs a width. */
  const giveWidth = (el: HTMLElement, width = 300) =>
    Object.defineProperty(el, 'clientWidth', {
      configurable: true,
      value: width,
    });

  /** Renders `card`, then drains any frame the render itself queued, so a test's frame is the only one pending. */
  function render(
    card: CardData,
    renderSettings: ResolvedSettings = settings(),
    renderer = rendererFor(app)
  ) {
    const { el } = renderer.renderCard(
      container(),
      card,
      NOTE_ENTRY,
      renderSettings
    );
    raf.flush();
    vi.mocked(initializeScrollGradientsForCards).mockClear();
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();
    return { el, renderer };
  }

  const rowImage = (el: HTMLElement) =>
    el.querySelector<HTMLImageElement>('.card-properties img.property-image')!;
  const listEntries = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLElement>(
      '.card-properties .list-wrapper > span'
    ),
  ];

  describe('drawing', () => {
    it('draws an image value as one img in the row content, outside any image embed', () => {
      const { el } = render(rowCard(imageMarker('icons/x.png')));

      const images = el.querySelectorAll<HTMLImageElement>(
        '.property-value > img.property-image'
      );
      expect(images).toHaveLength(1);
      expect(images[0].getAttribute('src')).toBe(IMAGE_SRC);
      expect(images[0].getAttribute('draggable')).toBe('false');
      expect(images[0].getAttribute('alt')).toBe('');
      expect(el.querySelector('.dynamic-views-image-embed')).toBeNull();
      expect(app.metadataCache.getFirstLinkpathDest).toHaveBeenCalledWith(
        'icons/x.png',
        'Note.md'
      );
    });

    // The row's text is empty, which the closing check of the generic branch would read as an empty value
    it('keeps a row holding only an image', () => {
      const { el } = render(rowCard(imageMarker('icons/x.png')));

      expect(el.querySelector('.card-properties .property')).not.toBeNull();
      expect(
        el.querySelector('.property-value-wrapper > .property-value')
      ).not.toBeNull();
    });

    it('shows the text of an image value whose reference names no file', () => {
      const { el } = render(rowCard(imageMarker('missing.png')));

      expect(el.querySelector('img.property-image')).toBeNull();
      expect(
        el.querySelector('.property-value > .text-wrapper')?.textContent
      ).toBe('missing.png');
    });

    it('draws an icon value as a span carrying the resolved icon id', () => {
      const { el } = render(rowCard(ICON_MARKER));

      const iconEl = el.querySelector<HTMLElement>(
        '.property-value > .property-icon'
      );
      expect(iconEl?.getAttribute('data-icon')).toBe('lucide-mails');
      expect(el.querySelector('.property-value .text-wrapper')).toBeNull();
    });
  });

  describe('failed images', () => {
    it('replaces a row image that fails with its text', () => {
      const { el } = render(rowCard(imageMarker('icons/x.png')));

      rowImage(el).dispatchEvent(new Event('error'));

      expect(el.querySelector('img.property-image')).toBeNull();
      expect(
        el.querySelector('.property-value > .text-wrapper')?.textContent
      ).toBe('icons/x.png');
    });

    it('replaces a failed list image with its text in the item, keeping the gap and adding no separator', () => {
      const { el } = render(
        rowCard(listMarker([imageMarker('a.png'), imageMarker('b.png')]))
      );
      const [first] = listEntries(el);
      expect(first.classList.contains('list-entry-picture-gap')).toBe(true);

      first.querySelector('img')!.dispatchEvent(new Event('error'));

      expect(first.querySelector('img')).toBeNull();
      expect(first.querySelector('.list-item')?.textContent).toBe('a.png');
      expect(first.classList.contains('list-entry-picture-gap')).toBe(true);
      expect(el.querySelector('.list-separator')).toBeNull();
    });

    it('ignores the error of a detached img', () => {
      const { el } = render(rowCard(imageMarker('icons/x.png')));
      const img = rowImage(el);
      const contentEl = img.parentElement!;

      el.remove();
      img.dispatchEvent(new Event('error'));

      expect(img.parentElement).toBe(contentEl);
      expect(contentEl.querySelector('.text-wrapper')).toBeNull();
    });

    it('ignores the error of an img whose src was cleared', () => {
      const { el } = render(rowCard(imageMarker('icons/x.png')));
      const img = rowImage(el);

      img.removeAttribute('src');
      img.dispatchEvent(new Event('error'));

      expect(rowImage(el)).toBe(img);
      expect(el.querySelector('.property-value .text-wrapper')).toBeNull();
    });
  });

  describe('batched follow-up', () => {
    it('runs one gradient pass over the card a frame after its image loads', () => {
      const { el } = render(rowCard(imageMarker('icons/x.png')));
      giveWidth(el);

      rowImage(el).dispatchEvent(new Event('load'));
      expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
      raf.flush();

      expect(initializeScrollGradientsForCards).toHaveBeenCalledExactlyOnceWith(
        [el]
      );
    });

    it('passes two cards whose images loaded before the frame in one call', () => {
      const renderer = rendererFor(app);
      const { el: first } = render(
        rowCard(imageMarker('icons/x.png')),
        settings(),
        renderer
      );
      const { el: second } = render(
        rowCard(imageMarker('icons/x.png')),
        settings(),
        renderer
      );
      giveWidth(first);
      giveWidth(second);

      rowImage(first).dispatchEvent(new Event('load'));
      rowImage(second).dispatchEvent(new Event('load'));
      expect(raf.pending()).toBe(1);
      raf.flush();

      expect(initializeScrollGradientsForCards).toHaveBeenCalledExactlyOnceWith(
        [first, second]
      );
    });

    it('drops a card removed between its load and the frame', () => {
      const { el } = render(rowCard(imageMarker('icons/x.png')));
      giveWidth(el);

      rowImage(el).dispatchEvent(new Event('load'));
      el.remove();
      raf.flush();

      expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
    });

    // A hidden tab's pane reads zero wide, and neither view re-runs the pass when the tab returns at the same width
    it('holds a card in a hidden tab until the views refresh it', () => {
      const { el, renderer } = render(rowCard(imageMarker('icons/x.png')));

      rowImage(el).dispatchEvent(new Event('load'));
      raf.flush();
      expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();

      giveWidth(el);
      renderer.refreshImageChangesWhileHidden();

      expect(initializeScrollGradientsForCards).toHaveBeenCalledExactlyOnceWith(
        [el]
      );
    });

    // An img already complete has its full width at the mount's own gradient pass
    it('requests no frame for an image already complete at render', () => {
      const complete = vi
        .spyOn(HTMLImageElement.prototype, 'complete', 'get')
        .mockReturnValue(true);
      try {
        const { el } = render(rowCard(imageMarker('icons/x.png')));
        giveWidth(el);

        rowImage(el).dispatchEvent(new Event('load'));

        expect(raf.pending()).toBe(0);
      } finally {
        complete.mockRestore();
      }
    });

    it('clips a clippable poster card whose subtitle image loads, with no gradient pass', () => {
      container().classList.add('poster-static');
      const { el } = render(
        subtitleCard(imageMarker('icons/x.png')),
        SUBTITLE_SETTINGS
      );
      el.classList.add('image-format-poster', 'has-poster');
      giveWidth(el);

      el.querySelector('.card-subtitle img')!.dispatchEvent(new Event('load'));
      raf.flush();

      expect(clipPosterStaticOverflowBatch).toHaveBeenCalledExactlyOnceWith([
        el,
      ]);
      expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
    });

    it('clips a clippable poster card held in a hidden tab once the views refresh it', () => {
      container().classList.add('poster-static');
      const { el, renderer } = render(
        subtitleCard(imageMarker('icons/x.png')),
        SUBTITLE_SETTINGS
      );
      el.classList.add('image-format-poster', 'has-poster');

      el.querySelector('.card-subtitle img')!.dispatchEvent(new Event('load'));
      raf.flush();
      expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();

      giveWidth(el);
      renderer.refreshImageChangesWhileHidden();

      expect(clipPosterStaticOverflowBatch).toHaveBeenCalledExactlyOnceWith([
        el,
      ]);
    });

    // Its content scrolls, and the vertical fade otherwise updates only on scroll
    it('updates the vertical fade of a poster card that is not clippable', () => {
      const { el } = render(
        subtitleCard(imageMarker('icons/x.png')),
        SUBTITLE_SETTINGS
      );
      el.classList.add('image-format-poster', 'has-poster');
      giveWidth(el);

      el.querySelector('.card-subtitle img')!.dispatchEvent(new Event('load'));
      raf.flush();

      expect(updateVerticalScrollGradient).toHaveBeenCalledExactlyOnceWith(
        el.querySelector('.card-content')
      );
      expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
    });

    // A frame id cancels only on its own window, and a frame left pending would block every later flush
    it('cancels a pending frame on the window that issued it at cleanup', () => {
      const frameWin = {
        requestAnimationFrame: vi.fn(() => 7),
        cancelAnimationFrame: vi.fn(),
      };
      const { el, renderer } = render(rowCard(imageMarker('icons/x.png')));
      vi.mocked(getOwnerWindow).mockReturnValue(frameWin as never);
      rowImage(el).dispatchEvent(new Event('load'));
      expect(frameWin.requestAnimationFrame).toHaveBeenCalledTimes(1);

      renderer.cleanup();
      expect(frameWin.cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(7);

      vi.mocked(getOwnerWindow).mockReturnValue(window);
      const { el: next } = render(
        rowCard(imageMarker('icons/x.png')),
        settings(),
        renderer
      );
      vi.mocked(getOwnerWindow).mockReturnValue(frameWin as never);
      rowImage(next).dispatchEvent(new Event('load'));

      expect(frameWin.requestAnimationFrame).toHaveBeenCalledTimes(2);
    });
  });

  // A detached img keeps downloading to completion
  describe('release on rebuild', () => {
    it('strips the src of a row image the property rebuild removes', () => {
      const card = rowCard(imageMarker('icons/x.png'));
      const { el, renderer } = render(card);
      const img = rowImage(el);

      renderer.rerenderProperties(el, card, settings());

      expect(img.isConnected).toBe(false);
      expect(img.hasAttribute('src')).toBe(false);
    });

    it('strips the src of a subtitle image when the subtitle is removed', () => {
      const { el, renderer } = render(
        subtitleCard(imageMarker('icons/x.png')),
        SUBTITLE_SETTINGS
      );
      const img = el.querySelector('.card-subtitle img')!;

      renderer.rerenderSubtitle(el, subtitleCard(undefined), SUBTITLE_SETTINGS);

      expect(el.querySelector('.card-subtitle')).toBeNull();
      expect(img.hasAttribute('src')).toBe(false);
    });

    it('strips the src of a subtitle image when the subtitle is emptied for a new value', () => {
      const { el, renderer } = render(
        subtitleCard(imageMarker('icons/x.png')),
        SUBTITLE_SETTINGS
      );
      const img = el.querySelector('.card-subtitle img')!;

      renderer.rerenderSubtitle(el, subtitleCard('plain'), SUBTITLE_SETTINGS);

      expect(img.isConnected).toBe(false);
      expect(img.hasAttribute('src')).toBe(false);
      expect(el.querySelector('.card-subtitle')?.textContent).toBe('plain');
    });
  });

  describe('lists', () => {
    it('spaces a picture from either neighbor with a gap and no separator, and keeps separators between text items', () => {
      const { el } = render(
        rowCard(
          listMarker([
            imageMarker('a.png'),
            imageMarker('b.png'),
            'text',
            'more',
            imageMarker('c.png'),
          ])
        )
      );
      const entries = listEntries(el);
      const separatorOf = (entryEl: HTMLElement) =>
        entryEl.querySelector(':scope > .list-item + .list-separator');

      expect(entries).toHaveLength(5);
      expect(
        entries.map((entryEl) => separatorOf(entryEl)?.textContent ?? null)
      ).toEqual([null, null, ' · ', null, null]);
      expect(
        entries.map((entryEl) =>
          entryEl.classList.contains('list-entry-picture-gap')
        )
      ).toEqual([true, true, false, true, false]);
      expect(
        el.querySelectorAll('.list-item > img.property-image')
      ).toHaveLength(3);
    });

    it('spaces a list item whose reference names no file as text between pictures: gaps, no separators', () => {
      const { el } = render(
        rowCard(
          listMarker([
            imageMarker('a.png'),
            imageMarker('missing.png'),
            imageMarker('b.png'),
          ])
        )
      );
      const entries = listEntries(el);

      expect(entries[1].querySelector('.list-item')?.textContent).toBe(
        'missing.png'
      );
      expect(el.querySelector('.list-separator')).toBeNull();
      expect(
        entries.map((entryEl) =>
          entryEl.classList.contains('list-entry-picture-gap')
        )
      ).toEqual([true, true, false]);
    });
  });

  describe('html values', () => {
    const rowHtml = (el: HTMLElement) =>
      el.querySelector<HTMLElement>(
        '.card-properties .property-value > span.dynamic-views-html-value'
      );

    it('draws an html row value as formatted text, marking its content for the row guard', () => {
      const { el } = render(rowCard(htmlMarker('<b>Dune</b> <i>Herbert</i>')));

      const htmlEl = rowHtml(el)!;
      expect(htmlEl.querySelector('b')!.textContent).toBe('Dune');
      expect(htmlEl.textContent).toBe('Dune Herbert');
      expect(htmlEl.parentElement!.classList.contains('has-html-value')).toBe(
        true
      );
      expect(app.fixFileLinks).toHaveBeenCalledWith(htmlEl, '');
    });

    it('draws no dropped element and no Tab stop', () => {
      const { el } = render(
        rowCard(
          htmlMarker(
            '<a href="https://x">x</a><summary>s</summary><span tabindex="0">t</span><iframe src="https://x"></iframe><script>1</script>'
          )
        )
      );

      const htmlEl = rowHtml(el)!;
      expect(htmlEl.querySelector('iframe, script')).toBeNull();
      expect(
        [...htmlEl.querySelectorAll<HTMLElement>('a, summary, [tabindex]')].map(
          (node) => node.tabIndex
        )
      ).toEqual([-1, -1, -1]);
    });

    it('keeps the separators between html list items and the text beside them', () => {
      const { el } = render(
        rowCard(
          listMarker([htmlMarker('<b>a</b>'), htmlMarker('<i>b</i>'), 'text'])
        )
      );
      const entries = listEntries(el);

      expect(el.querySelectorAll('.list-separator')).toHaveLength(2);
      expect(
        entries.some((entryEl) =>
          entryEl.classList.contains('list-entry-picture-gap')
        )
      ).toBe(false);
      expect(
        el
          .querySelector('.property-value')!
          .classList.contains('has-html-value')
      ).toBe(true);
    });

    it('runs one gradient pass over the card a frame after an html image loads', () => {
      const { el } = render(
        rowCard(htmlMarker('<b>x</b><img src="https://x/a.png">'))
      );
      giveWidth(el);

      rowHtml(el)!.querySelector('img')!.dispatchEvent(new Event('load'));
      raf.flush();

      expect(initializeScrollGradientsForCards).toHaveBeenCalledExactlyOnceWith(
        [el]
      );
    });
  });

  // Only image() and icon() values draw pictures: a Markdown image embed in a value renders as the link a Markdown link to its URL renders
  describe('Markdown image embeds', () => {
    beforeEach(() => {
      // The parser's segment for an external `![caption](url)`, whose caption falls back to the URL
      vi.mocked(findLinksInText).mockImplementation((text: string) => {
        const match = /^!\[([^\]]*)\]\((.+)\)$/.exec(text);
        if (!match) return [{ type: 'text', content: text }];
        const [, caption, url] = match;
        return [
          {
            type: 'link',
            raw: text,
            link: {
              type: 'external',
              url,
              caption: caption || url,
              isEmbed: true,
              isWebUrl: /^https?:/.test(url),
            },
          },
        ];
      });
    });

    const embedLinks = (el: HTMLElement, scope: string) => [
      ...el.querySelectorAll<HTMLAnchorElement>(`${scope} a.external-link`),
    ];

    it('renders a bare embed in a row as an external link captioned with its URL, drawing no img', () => {
      const { el } = render(rowCard('![](https://x/a.png)'));

      const links = embedLinks(el, '.property-value > .text-wrapper');
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute('href')).toBe('https://x/a.png');
      expect(links[0].textContent).toBe('https://x/a.png');
      expect(el.querySelector('.card-properties img')).toBeNull();
    });

    it('captions the link with the embed caption when it has one', () => {
      const { el } = render(rowCard('![Sunset](https://x/a.png)'));

      const links = embedLinks(el, '.property-value');
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute('href')).toBe('https://x/a.png');
      expect(links[0].textContent).toBe('Sunset');
    });

    it('renders an embed in the subtitle as an external link', () => {
      const { el } = render(
        subtitleCard('![](https://x/a.png)'),
        SUBTITLE_SETTINGS
      );

      const links = embedLinks(el, '.card-subtitle');
      expect(links).toHaveLength(1);
      expect(links[0].textContent).toBe('https://x/a.png');
      expect(el.querySelector('.card-subtitle img')).toBeNull();
    });

    it('separates two embeds in a list like two text items: a separator, no picture gap', () => {
      const { el } = render(
        rowCard(listMarker(['![](https://x/a.png)', '![](https://x/b.png)']))
      );
      const entries = listEntries(el);

      expect(
        entries.map((entryEl) =>
          entryEl.classList.contains('list-entry-picture-gap')
        )
      ).toEqual([false, false]);
      expect(
        entries[0].querySelector(':scope > .list-item + .list-separator')
          ?.textContent
      ).toBe(' · ');
      expect(embedLinks(el, '.list-item')).toHaveLength(2);
      expect(el.querySelector('.card-properties img')).toBeNull();
    });
  });
});

/** A card whose rows are `names` in menu order, the title cutting them where `note.title` sits, as titleSplitRow cuts a row list holding no duplicates. Each row's value is its name without the prefix. */
function titledCardData(
  names: string[],
  over: Partial<CardData> = {}
): CardData {
  return {
    path: 'Note.md',
    title: 'Note',
    properties: names.map((name) => ({
      name,
      value: name.replace('note.', ''),
    })),
    titleRow: names.indexOf('note.title'),
    ...over,
  } as unknown as CardData;
}

/** Settings for a card titled by `note.title`, drawing no image or placeholder unless a test asks for one. */
const titledSettings = (overrides: Partial<ResolvedSettings> = {}) =>
  viewSettings({
    titleProperty: 'note.title',
    showFileImages: 'never',
    ...overrides,
  });

/** Each child of `el`: a rows container as `top(a,b)` or `bottom(c)`, its rows named by the property each draws (`property-K` is `names[K - 1]`), a pair as `a|b`; anything else by its first class. */
function shapeOf(el: Element | null, names: string[]): string[] {
  if (!el) return [];
  const rowName = (row: Element) =>
    names[Number(row.classList[1].slice('property-'.length)) - 1].replace(
      'note.',
      ''
    );
  return [...el.children].map((child) => {
    for (const position of ['top', 'bottom']) {
      if (child.classList.contains(`card-properties-${position}`)) {
        const rows = [...child.children].map((row) =>
          row.classList.contains('property-pair')
            ? [...row.children].map(rowName).join('|')
            : rowName(row)
        );
        return `${position}(${rows.join(',')})`;
      }
    }
    return child.classList[0];
  });
}

describe('renderCard — title position by property order', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(computeInvertPairs).mockReset();
    vi.mocked(shouldCollapseField).mockReset();
  });

  const render = (card: CardData, overrides: Partial<ResolvedSettings> = {}) =>
    rendererFor(app).renderCard(
      container(),
      card,
      NOTE_ENTRY,
      titledSettings(overrides)
    ).el;

  const contentShape = (el: HTMLElement) =>
    [...el.querySelector('.card-content')!.children].map(
      (child) => child.classList[0]
    );

  it('builds no lead when the title is first', () => {
    const names = ['note.title', 'note.a', 'note.b'];
    const el = render(titledCardData(names));

    expect(el.querySelector('.card-lead')).toBeNull();
    expect(contentShape(el)).toEqual(['card-title-area', 'card-body']);
  });

  it('puts the rows above the title in a lead ahead of the title area', () => {
    const names = ['note.a', 'note.title', 'note.b'];
    const el = render(titledCardData(names));

    expect(contentShape(el)).toEqual([
      'card-lead',
      'card-title-area',
      'card-body',
    ]);
    expect(shapeOf(el.querySelector('.card-lead'), names)).toEqual(['top(a)']);
    expect(shapeOf(el.querySelector('.card-body'), names)).toEqual([
      'bottom(b)',
    ]);
  });

  it('moves the text preview into the lead when its property sits above the title', () => {
    const names = ['note.a', 'note.preview', 'note.b', 'note.title', 'note.c'];
    const el = render(titledCardData(names, { textPreview: 'Preview' }), {
      textPreviewProperty: 'note.preview',
    });

    expect(shapeOf(el.querySelector('.card-lead'), names)).toEqual([
      'top(a)',
      'card-previews',
      'bottom(b)',
    ]);
    expect(shapeOf(el.querySelector('.card-body'), names)).toEqual([
      'bottom(c)',
    ]);
  });

  it('keeps the text preview in the body when its property sits below the title', () => {
    const names = ['note.a', 'note.title', 'note.b', 'note.preview', 'note.c'];
    const el = render(titledCardData(names, { textPreview: 'Preview' }), {
      textPreviewProperty: 'note.preview',
    });

    expect(shapeOf(el.querySelector('.card-lead'), names)).toEqual(['top(a)']);
    expect(shapeOf(el.querySelector('.card-body'), names)).toEqual([
      'top(b)',
      'card-previews',
      'bottom(c)',
    ]);
  });

  // The subtitle stays beside the title, so its own place in the menu decides nothing
  it('keeps the subtitle in the title block wherever it sits in the menu', () => {
    const subtitled = { subtitle: 'Sub' };
    const first = render(
      titledCardData(['note.subtitle', 'note.title', 'note.a'], subtitled),
      { subtitleProperty: 'note.subtitle' }
    );
    expect(first.querySelector('.card-lead')).toBeNull();
    expect(
      first.querySelector('.card-title-block > .card-subtitle')
    ).not.toBeNull();

    const names = ['note.subtitle', 'note.a', 'note.title', 'note.b'];
    const second = render(titledCardData(names, subtitled), {
      subtitleProperty: 'note.subtitle',
    });
    expect(shapeOf(second.querySelector('.card-lead'), names)).toEqual([
      'top(a)',
    ]);
    expect(
      second.querySelector('.card-title-block > .card-subtitle')
    ).not.toBeNull();
  });

  it('never pairs across the title with side by side on', () => {
    const el = render(titledCardData(['note.a', 'note.title', 'note.b']), {
      showPropertiesSideBySide: true,
    });

    expect(el.querySelector('.property-pair')).toBeNull();
  });

  // Rows that are not drawn — the title, the subtitle, a collapsed row — keep no place in the pairing
  it('pairs over the drawn rows, the title cut mapped to their positions', () => {
    vi.mocked(shouldCollapseField).mockImplementation(
      (_value, name) => name === 'note.m'
    );
    render(
      titledCardData(
        ['note.a', 'note.subtitle', 'note.title', 'note.m', 'note.b'],
        { subtitle: 'Sub' }
      ),
      { subtitleProperty: 'note.subtitle', invertPairingForProperty: 'note.b' }
    );

    expect(computeInvertPairs).toHaveBeenCalledWith(
      ['note.a', 'note.b'],
      expect.any(Set),
      [1]
    );
  });

  it('pairs an inverted row with its drawn neighbor across a collapsed row', async () => {
    const actual = await vi.importActual<
      typeof import('../../src/core/property-helpers')
    >('../../src/core/property-helpers');
    vi.mocked(computeInvertPairs).mockImplementation(actual.computeInvertPairs);
    vi.mocked(shouldCollapseField).mockImplementation(
      (_value, name) => name === 'note.m'
    );
    const names = ['note.a', 'note.m', 'note.b'];

    const el = render(titledCardData(names), {
      invertPairingForProperty: 'note.b',
    });

    expect(shapeOf(el.querySelector('.card-body'), names)).toEqual([
      'bottom(a|b)',
    ]);
  });

  it('builds a left thumbnail beside a lead-hosted text preview inside the lead', () => {
    const el = render(
      titledCardData(['note.a', 'note.preview', 'note.title'], {
        textPreview: 'Preview',
        imageUrl: ['https://example.com/thumbnail.png'],
      }),
      {
        textPreviewProperty: 'note.preview',
        imageFormat: 'thumbnail',
        imagePosition: 'left',
        imageProperty: 'note.image',
        showFileImages: 'always',
      }
    );

    expect(
      el.querySelector('.card-lead > .card-previews > .card-thumbnail')
    ).not.toBeNull();
    expect(el.querySelector('.card-body .card-previews')).toBeNull();
  });
});

describe('renderCard — URL button on the card', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(shouldCollapseField).mockReset();
  });

  const URL_CARD = {
    hasValidUrl: true,
    urlValue: 'https://example.com',
  } as const;

  const render = (
    card: CardData,
    overrides: Partial<ResolvedSettings> = {},
    renderer = rendererFor(app)
  ) =>
    renderer.renderCard(
      container(),
      card,
      NOTE_ENTRY,
      titledSettings(overrides)
    ).el;

  const IMAGE = { imageUrl: ['https://example.com/image.png'] };

  it.each<[string, Partial<CardData>, Partial<ResolvedSettings>]>([
    [
      'a top cover',
      IMAGE,
      {
        imageFormat: 'cover',
        imagePosition: 'top',
        imageProperty: 'note.image',
      },
    ],
    [
      'a right thumbnail',
      IMAGE,
      { imageFormat: 'thumbnail', imageProperty: 'note.image' },
    ],
    [
      'a poster with an image',
      IMAGE,
      { imageFormat: 'poster', imageProperty: 'note.image' },
    ],
    [
      'a poster without an image',
      {},
      { imageFormat: 'poster', imageProperty: 'note.image' },
    ],
    [
      'a backdrop',
      IMAGE,
      { imageFormat: 'backdrop', imageProperty: 'note.image' },
    ],
    ['a titleless card', { title: '' }, { titleProperty: '' }],
  ])('is a child of the card on %s', (_name, over, overrides) => {
    const el = render(
      titledCardData(['note.title', 'note.a'], { ...URL_CARD, ...over }),
      { showFileImages: 'always', ...overrides }
    );

    const iconEl = el.querySelector('.card-url-button');
    expect(iconEl?.parentElement).toBe(el);
    expect(el.querySelector('.card-title-area .card-url-button')).toBeNull();
  });

  it('builds no title area on a titleless card for the button alone', () => {
    const el = render(titledCardData(['note.a'], { ...URL_CARD, title: '' }), {
      titleProperty: '',
    });

    expect(el.querySelector('.card-title-area')).toBeNull();
  });

  /** The elements carrying a URL clearance mark, and the card's own marks. */
  const marksOf = (el: HTMLElement) => ({
    clear: [...el.querySelectorAll('.url-clear')],
    pair: [...el.querySelectorAll('.url-clear-pair')],
    previewsFirst: el.classList.contains('url-previews-first'),
    previewsThumb: el.classList.contains('url-previews-thumb'),
  });

  it('marks the title area when it comes first', () => {
    const el = render(titledCardData(['note.title', 'note.a'], URL_CARD));

    expect(marksOf(el).clear).toEqual([el.querySelector('.card-title-area')]);
  });

  it('marks the first lead row when rows sit above the title', () => {
    const el = render(
      titledCardData(['note.a', 'note.b', 'note.title'], URL_CARD)
    );

    expect(marksOf(el).clear).toEqual([
      el.querySelector('.card-lead .property-1'),
    ]);
  });

  it('marks no row on a card without a URL button', () => {
    const el = render(titledCardData(['note.title', 'note.a']));

    expect(marksOf(el)).toEqual({
      clear: [],
      pair: [],
      previewsFirst: false,
      previewsThumb: false,
    });
  });

  // Thumbnail placeholders never show, so the row after one is the card's first visible element
  it('marks the first body row of a titleless card whose previews hold only a placeholder', () => {
    const el = render(
      titledCardData(['note.a', 'note.b'], { ...URL_CARD, title: '' }),
      {
        titleProperty: '',
        imageFormat: 'thumbnail',
        imageProperty: 'note.image',
        showFileImages: 'always',
      }
    );

    expect(
      el.querySelector('.card-previews.thumbnail-placeholder-only')
    ).not.toBeNull();
    expect(marksOf(el).clear).toEqual([el.querySelector('.property-1')]);
  });

  it.each([
    ['an image thumbnail', IMAGE, true],
    ['a placeholder', {}, false],
  ] as const)(
    'marks previews that come first, beside %s, and their text wrapper',
    (_name, over, thumb) => {
      const el = render(
        titledCardData(['note.a'], {
          ...URL_CARD,
          ...over,
          title: '',
          textPreview: 'Preview',
        }),
        {
          titleProperty: '',
          imageFormat: 'thumbnail',
          imageProperty: 'note.image',
          showFileImages: 'always',
        }
      );

      const marks = marksOf(el);
      expect(marks.previewsFirst).toBe(true);
      expect(marks.previewsThumb).toBe(thumb);
      expect(marks.clear).toEqual([
        el.querySelector('.card-text-preview-wrapper'),
      ]);
      expect(el.querySelector('.card-properties-bottom')).not.toBeNull();
    }
  );

  it('marks a pair that comes first with url-clear-pair', () => {
    const el = render(
      titledCardData(['note.a', 'note.b'], { ...URL_CARD, title: '' }),
      { titleProperty: '', showPropertiesSideBySide: true }
    );

    expect(marksOf(el).pair).toEqual([el.querySelector('.property-pair')]);
    expect(marksOf(el).clear).toEqual([]);
  });

  // The stylesheet decides what a mark reserves from the layout classes, which these writers toggle without any structural resync
  it('keeps every mark when compact mode or stacking toggles', () => {
    const el = render(
      titledCardData(['note.a', 'note.b'], { ...URL_CARD, title: '' }),
      { titleProperty: '', showPropertiesSideBySide: true }
    );
    const before = marksOf(el);

    el.classList.add('compact-mode', 'thumbnail-stack');
    resyncCardStructure(el);

    expect(marksOf(el)).toEqual(before);
  });

  it('accepts a press on the URL button as a card press with Open file on title on mobile', () => {
    const mobileApp = { ...makeRenderApp(), isMobile: true };
    vi.mocked(setupTouchPress).mockClear();
    vi.mocked(setInteractSource).mockClear();
    const el = render(
      titledCardData(['note.title'], URL_CARD),
      { openFilesFromTitle: true },
      rendererFor(mobileApp)
    );

    const [, onStart, , , filter] = vi.mocked(setupTouchPress).mock.calls[0];
    const press = (target: Element) =>
      filter!({ target } as unknown as PointerEvent);
    expect(press(el.querySelector('.card-url-button')!)).toBe(true);
    expect(press(el.querySelector('.card-title')!)).toBe(true);
    expect(press(el.querySelector('.card-body')!)).toBe(false);

    onStart();
    expect(setInteractSource).toHaveBeenCalledWith(el, 'press', true);
  });
});

describe('rerenderProperties — rows around the title', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(shouldCollapseField).mockReset();
  });

  it('rebuilds the lead and the body rows in their places', () => {
    const renderer = rendererFor(app);
    const settings = titledSettings();
    const el = renderer.renderCard(
      container(),
      titledCardData(['note.a', 'note.b', 'note.title', 'note.c']),
      NOTE_ENTRY,
      settings
    ).el;

    const names = ['note.b', 'note.a', 'note.title', 'note.c'];
    renderer.rerenderProperties(el, titledCardData(names), settings);

    expect(shapeOf(el.querySelector('.card-lead'), names)).toEqual([
      'top(b,a)',
    ]);
    expect(shapeOf(el.querySelector('.card-body'), names)).toEqual([
      'bottom(c)',
    ]);
  });

  it('keeps the top rows first and a stacked thumbnail between them and the previews', () => {
    const renderer = rendererFor(app);
    const settings = titledSettings({
      textPreviewProperty: 'note.preview',
      imageFormat: 'thumbnail',
      imagePosition: 'left',
      imageProperty: 'note.image',
      showFileImages: 'always',
    });
    const names = ['note.title', 'note.a', 'note.preview', 'note.b'];
    const card = titledCardData(names, {
      textPreview: 'Preview',
      imageUrl: ['https://example.com/thumbnail.png'],
    });
    const el = renderer.renderCard(container(), card, NOTE_ENTRY, settings).el;
    const bodyEl = el.querySelector<HTMLElement>('.card-body')!;
    // What the card size observer does to a narrow card with a left thumbnail
    const previewsEl = bodyEl.querySelector('.card-previews')!;
    bodyEl.insertBefore(el.querySelector('.card-thumbnail')!, previewsEl);
    el.classList.add('thumbnail-stack');

    renderer.rerenderProperties(el, card, settings);

    expect(shapeOf(bodyEl, names)).toEqual([
      'top(a)',
      'card-thumbnail',
      'card-previews',
      'bottom(b)',
    ]);
  });

  it("appends a titleless card's bottom rows to the body, its Left marker row staying on .card-content", () => {
    const renderer = rendererFor(app);
    const settings = titledSettings({
      titleProperty: '',
      iconPosition: 'left',
    });
    const card = titledCardData(['note.a'], {
      title: '',
      icon: 'lucide-star',
    });
    const el = renderer.renderCard(container(), card, NOTE_ENTRY, settings).el;
    const contentEl = el.querySelector<HTMLElement>('.card-content')!;
    const bodyEl = el.querySelector<HTMLElement>('.card-body')!;

    renderer.rerenderProperties(el, card, settings);

    expect(bodyEl.lastElementChild!.classList).toContain(
      'card-properties-bottom'
    );
    expect(contentEl.lastElementChild!.classList).toContain(
      'card-title-markers'
    );
  });

  // Match timestamp to sort order swaps the title's row for a plain file.mtime row: the cut stays at the title's place
  it('pairs a swapped timestamp row down, never up across the title, with side by side on', () => {
    const names = ['note.a', 'file.mtime', 'note.b'];
    const el = rendererFor(app).renderCard(
      container(),
      titledCardData(names, { titleRow: 1 }),
      NOTE_ENTRY,
      titledSettings({
        titleProperty: 'file.ctime',
        showPropertiesSideBySide: true,
      })
    ).el;

    expect(shapeOf(el.querySelector('.card-lead'), names)).toEqual(['top(a)']);
    expect(shapeOf(el.querySelector('.card-body'), names)).toEqual([
      'bottom(file.mtime|b)',
    ]);
  });
});

describe('updateCardContent — text preview host', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(shouldCollapseField).mockReset();
    vi.mocked(updateTextPreviewDOM).mockClear();
  });

  it.each([
    [
      'the lead, the text preview property above the title',
      ['note.preview', 'note.title', 'note.a'],
      '.card-lead',
    ],
    [
      'the body, the text preview property below the title',
      ['note.a', 'note.title', 'note.preview'],
      '.card-body',
    ],
  ])('hands updateTextPreviewDOM %s', (_name, names, hostSelector) => {
    const renderer = rendererFor(app);
    const settings = titledSettings({ textPreviewProperty: 'note.preview' });
    const card = titledCardData(names, { textPreview: 'Preview' });
    const el = renderer.renderCard(container(), card, NOTE_ENTRY, settings).el;

    renderer.updateCardContent(el, card, NOTE_ENTRY, settings);

    expect(updateTextPreviewDOM).toHaveBeenCalledWith(
      el,
      'Preview',
      el.querySelector(hostSelector)
    );
  });
});

// Nothing on the text side may sit above the Top glyph, and the lead comes before the title area
describe('Top marker row above the lead', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(shouldCollapseField).mockReset();
    vi.mocked(getFileExtInfo).mockReturnValue(null);
  });

  const LEAD_ROWS = ['note.a', 'note.title', 'note.b'];
  const ICON = { icon: 'lucide-mails' };
  const URL_CARD = {
    hasValidUrl: true,
    urlValue: 'https://example.com',
  } as const;

  const contentShape = (el: HTMLElement) =>
    [...el.querySelector('.card-content')!.children].map(
      (child) => child.classList[0]
    );

  const renderLead = (
    over: Partial<CardData> = ICON,
    overrides: Partial<ResolvedSettings> = {},
    renderer = rendererFor(app)
  ) => {
    const settings = titledSettings({ iconPosition: 'top', ...overrides });
    const el = renderer.renderCard(
      container(),
      titledCardData(LEAD_ROWS, over),
      NOTE_ENTRY,
      settings
    ).el;
    return { el, settings, renderer };
  };

  it("hangs the row as .card-content's first child, ahead of the lead", () => {
    const { el } = renderLead();

    expect(contentShape(el)).toEqual([
      'card-title-markers',
      'card-lead',
      'card-title-area',
      'card-body',
    ]);
    expect(
      el.querySelector('.card-title-markers > .card-title-icon')
    ).not.toBeNull();
    expect(
      el.querySelector('.card-title-block .card-title-markers')
    ).toBeNull();
    expect(el.querySelector('.card-title .card-title-icon')).toBeNull();
  });

  it('keeps the row ahead of a lead whose rows show only after an in-place update', () => {
    vi.mocked(shouldCollapseField).mockImplementation(
      (_value, name) => name === 'note.a'
    );
    const { el, settings, renderer } = renderLead();
    const leadEl = el.querySelector('.card-lead')!;
    expect(leadEl.classList).not.toContain('has-body-content');

    vi.mocked(shouldCollapseField).mockReset();
    renderer.updateCardContent(
      el,
      titledCardData(LEAD_ROWS, ICON),
      NOTE_ENTRY,
      settings
    );

    expect(leadEl.classList).toContain('has-body-content');
    expect(contentShape(el).slice(0, 2)).toEqual([
      'card-title-markers',
      'card-lead',
    ]);
  });

  it('puts a glyph gained in place ahead of the lead', () => {
    const { el, settings, renderer } = renderLead({});
    expect(el.querySelector('.card-title-markers')).toBeNull();

    renderer.updateCardContent(
      el,
      titledCardData(LEAD_ROWS, ICON),
      NOTE_ENTRY,
      settings
    );

    expect(contentShape(el).slice(0, 2)).toEqual([
      'card-title-markers',
      'card-lead',
    ]);
    expect(
      el.querySelector('.card-title-block .card-title-markers')
    ).toBeNull();
  });

  // ensureMarkerRow decides from the lead's element at every call, so a row a lead appeared under moves ahead of it
  it('moves a row built under the title ahead of a lead that appears before an in-place update', () => {
    const renderer = rendererFor(app);
    const settings = titledSettings({ iconPosition: 'top' });
    const names = ['note.title', 'note.a'];
    const el = renderer.renderCard(
      container(),
      titledCardData(names, ICON),
      NOTE_ENTRY,
      settings
    ).el;
    const rowEl = el.querySelector('.card-title-block > .card-title-markers')!;
    const contentEl = el.querySelector<HTMLElement>('.card-content')!;
    const leadEl = document.createElement('div');
    leadEl.className = 'card-lead';
    contentEl.prepend(leadEl);

    renderer.updateCardContent(
      el,
      titledCardData(names, ICON),
      NOTE_ENTRY,
      settings
    );

    expect(contentEl.firstElementChild).toBe(rowEl);
    expect(contentShape(el).slice(0, 3)).toEqual([
      'card-title-markers',
      'card-lead',
      'card-title-area',
    ]);
    expect(el.querySelector('.card-title')).not.toBeNull();
  });

  it('removes the row and keeps the title when the glyph goes in place', () => {
    const { el, settings, renderer } = renderLead();

    renderer.updateCardContent(
      el,
      titledCardData(LEAD_ROWS),
      NOTE_ENTRY,
      settings
    );

    expect(el.querySelector('.card-title-markers')).toBeNull();
    expect(contentShape(el)).toEqual([
      'card-lead',
      'card-title-area',
      'card-body',
    ]);
    expect(el.classList).not.toContain('has-promoted-markers');
  });

  it("marks the row, not the lead's first row, for the URL button", () => {
    const { el } = renderLead({ ...ICON, ...URL_CARD });

    expect([...el.querySelectorAll('.url-clear, .url-clear-pair')]).toEqual([
      el.querySelector('.card-title-markers'),
    ]);
  });

  // A Left row is appended after the body, out of flow in the gutter, so it reserves nothing even when nothing before it shows
  it('never marks a Left row for the URL button', () => {
    const el = rendererFor(app).renderCard(
      container(),
      titledCardData([], { ...ICON, ...URL_CARD, title: '' }),
      NOTE_ENTRY,
      titledSettings({ titleProperty: '', iconPosition: 'left' })
    ).el;

    expect(contentShape(el)).toEqual(['card-body', 'card-title-markers']);
    expect(el.querySelectorAll('.url-clear, .url-clear-pair')).toHaveLength(0);
  });
});

describe('renderPropertyContent — inline name direction', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(shouldCollapseField).mockReset();
  });

  const render = (propertyNames: ResolvedSettings['propertyNames']) =>
    rendererFor(app).renderCard(
      container(),
      titledCardData(['note.title', 'note.a']),
      NOTE_ENTRY,
      titledSettings({ propertyNames })
    ).el;

  // The label's direction follows the name, so a right-to-left name keeps its start under the ellipsis cap
  it('gives an inline name dir="auto"', () => {
    expect(
      render('inline')
        .querySelector('.property-name-inline')
        ?.getAttribute('dir')
    ).toBe('auto');
  });

  it('leaves a name above its value without one', () => {
    const labelEl = render('above').querySelector('.property-name-above');
    expect(labelEl).not.toBeNull();
    expect(labelEl!.hasAttribute('dir')).toBe(false);
  });
});

describe('renderPropertyContent — a value with no text', () => {
  const app = {
    ...makeRenderApp(),
    metadataCache: { getFirstLinkpathDest: vi.fn(() => null) },
  };
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(shouldCollapseField).mockReset();
  });

  const rowValue = () =>
    rendererFor(app)
      .renderCard(
        container(),
        titledCardData(['note.title', 'note.a']),
        NOTE_ENTRY,
        titledSettings({ propertyNames: 'inline' })
      )
      .el.querySelector('.card-properties .property-value');

  // Bases Cards keeps the line of the empty link `[[note|]]` shows (Obsidian 1.16.0)
  it.each(['', ' '])('keeps the value of a link captioned %j', (caption) => {
    vi.mocked(findLinksInText).mockImplementation((text: string) => [
      {
        type: 'link',
        raw: text,
        link: {
          type: 'internal',
          url: 'Target',
          caption,
          isEmbed: false,
          isWebUrl: false,
        },
      },
    ]);

    const link = rowValue()?.querySelector('a.internal-link');
    expect(link?.getAttribute('data-href')).toBe('Target');
    expect(link?.textContent).toBe(caption);
  });

  it('drops a value that drew only whitespace', () => {
    vi.mocked(findLinksInText).mockImplementation(() => [
      { type: 'text', content: ' ' },
    ]);

    expect(rowValue()).toBeNull();
  });
});

describe('renderCard — parked picture unpark pass', () => {
  const app = makeRenderApp();
  const container = useCardContainer();
  let raf: FakeRaf;
  let layoutRef: { current: Mock };
  let renderer: SharedCardRenderer;

  beforeEach(() => {
    stubPropertyRendering();
    raf = installFakeRaf();
    layoutRef = { current: vi.fn() };
    renderer = new SharedCardRenderer(app as never, {} as never, layoutRef);
    vi.mocked(parkCardPictureIfUnproven).mockClear();
    vi.mocked(initializeTextPreviewClampForCards).mockClear();
    vi.mocked(initializeScrollGradientsForCards).mockClear();
    vi.mocked(clipPosterStaticOverflowBatch).mockClear();
    vi.mocked(resetPosterClipping).mockClear();
  });

  afterEach(() => {
    raf.restore();
    vi.mocked(parkCardPictureIfUnproven).mockReset();
    vi.mocked(parkCardPictureIfUnproven).mockReturnValue(false);
    document.body.querySelector('.dynamic-views-pending-pictures')?.remove();
  });

  /** Renders a card whose picture the park rule parks, through the real holder, returning it with its proof: what the loader's unparkForProof does, the restore and then the follow-up the renderer handed over. */
  function renderParked(
    settings: ResolvedSettings,
    over: Partial<CardData> = {}
  ): { el: HTMLElement; unpark: () => void } {
    resetPendingPicturesForTests();
    vi.mocked(parkCardPictureIfUnproven).mockImplementationOnce(parkPicture);
    const { el } = renderer.renderCard(
      container(),
      titledCardData(['note.title'], {
        textPreview: 'Preview',
        imageUrl: ['https://example.com/picture.png'],
        ...over,
      }),
      NOTE_ENTRY,
      settings
    );
    // Drain anything the render itself queued, so the unpark frame is the only one pending
    raf.flush();
    expect(el.classList.contains(IMAGE_PENDING_CLASS)).toBe(true);
    return {
      el,
      unpark: () => {
        const record = takeParkedPicture(el)!;
        el.classList.remove(IMAGE_PENDING_CLASS);
        record.swap.restore();
        record.onUnparked(el);
      },
    };
  }

  const thumbnailSettings = () =>
    titledSettings({
      compactBreakpoint: COMPACT_BREAKPOINT,
      imageFormat: 'thumbnail',
      imagePosition: 'left',
      imageProperty: 'note.image',
      showFileImages: 'always',
    });

  /** jsdom lays nothing out: a card a flush should measure needs a width, and the responsive pass reads the thumbnail's. */
  function giveSize(el: HTMLElement, width = 200, thumbnailWidth = 80): void {
    for (const prop of ['clientWidth', 'offsetWidth']) {
      Object.defineProperty(el, prop, { configurable: true, value: width });
    }
    Object.defineProperty(el, 'offsetHeight', {
      configurable: true,
      value: 300,
    });
    // The size state's own, which a parked card's query would not find
    const thumbnailEl = sizeStateOf(el).thumbnailEl;
    if (thumbnailEl) {
      Object.defineProperty(thumbnailEl, 'offsetWidth', {
        configurable: true,
        value: thumbnailWidth,
      });
    }
  }

  /** The renderer's size state for `el`, private to it. */
  const sizeStateOf = (el: HTMLElement) =>
    (
      renderer as unknown as {
        cardSizeStates: WeakMap<
          Element,
          {
            thumbnailEl: HTMLElement | null;
            lastThumbnailWidth: number | null;
            lastClipWidth: number;
            lastClipHeight: number;
          }
        >;
      }
    ).cardSizeStates.get(el)!;

  // A thumbnail alone in its box leaves it placeholder-only once parked, so the card has no visible body content left
  it('re-derives the structural classes right after the render parks the picture', () => {
    const { el } = renderParked(thumbnailSettings(), { textPreview: '' });

    expect(parkCardPictureIfUnproven).toHaveBeenCalledExactlyOnceWith(
      el,
      expect.any(AbortSignal),
      expect.any(Function)
    );
    expect(el.querySelector('.card-thumbnail')).toBeNull();
    expect(el.classList.contains('has-card-content')).toBe(false);
  });

  it('batches every unparked card into one image-change frame, then runs resync, the responsive pass, clamp, gradients and one relayout', () => {
    const first = renderParked(thumbnailSettings());
    const second = renderParked(thumbnailSettings());
    giveSize(first.el);
    giveSize(second.el);
    // Stale on purpose, so the flush's resync is what puts it back
    first.el.classList.remove('has-title');

    first.unpark();
    second.unpark();
    expect(raf.pending()).toBe(1);
    expect(initializeTextPreviewClampForCards).not.toHaveBeenCalled();
    raf.flush();

    expect(first.el.classList.contains('has-title')).toBe(true);
    // 200 < 80 x THUMBNAIL_STACK_MULTIPLIER: a height-locked card's box does not change at unpark, so the observer never delivers this
    expect(first.el.classList.contains('thumbnail-stack')).toBe(true);
    expect(sizeStateOf(first.el).lastThumbnailWidth).toBe(80);
    expect(sizeStateOf(second.el).lastThumbnailWidth).toBe(80);
    expect(initializeTextPreviewClampForCards).toHaveBeenCalledExactlyOnceWith([
      first.el,
      second.el,
    ]);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledExactlyOnceWith([
      first.el,
      second.el,
    ]);
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
    expect(resetPosterClipping).not.toHaveBeenCalled();
    expect(layoutRef.current).toHaveBeenCalledExactlyOnceWith('picture-unpark');
  });

  // The unpark pass already ran its cards' gradient pass
  it('runs the gradient pass once for a card queued by both an unpark and a row image', () => {
    const { el, unpark } = renderParked(thumbnailSettings(), {
      properties: [
        { name: 'note.title', value: 'title' },
        { name: 'note.a', value: 'a' },
      ],
    });
    giveSize(el);
    const queueImageChange = (
      renderer as unknown as { queueImageChange: (el: HTMLElement) => void }
    ).queueImageChange.bind(renderer);

    queueImageChange(el.querySelector<HTMLElement>('.property')!);
    unpark();
    raf.flush();

    expect(initializeScrollGradientsForCards).toHaveBeenCalledExactlyOnceWith([
      el,
    ]);
  });

  it('clips a clippable poster card and resets a poster card that is not, leaving other formats alone', () => {
    const posterSettings = titledSettings({
      imageFormat: 'poster',
      imageProperty: 'note.image',
      showFileImages: 'always',
    });
    const clippable = renderParked(posterSettings);
    const free = renderParked(posterSettings);
    const thumbnail = renderParked(thumbnailSettings());
    // Clippable inside poster-static only, since it keeps its poster box
    const staticHost = container().createDiv('poster-static');
    staticHost.appendChild(clippable.el);
    for (const card of [clippable, free, thumbnail]) giveSize(card.el, 250);

    clippable.unpark();
    free.unpark();
    thumbnail.unpark();
    raf.flush();

    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledExactlyOnceWith([
      clippable.el,
    ]);
    expect(resetPosterClipping).toHaveBeenCalledExactlyOnceWith([free.el]);
    // The clip's size is seeded from the pass's own reads, so the size observer's next delivery at that size skips it
    expect(sizeStateOf(clippable.el).lastClipWidth).toBe(250);
    expect(sizeStateOf(clippable.el).lastClipHeight).toBe(300);
  });

  it('runs with no subtitle card queued', () => {
    const { el, unpark } = renderParked(thumbnailSettings());
    giveSize(el);

    unpark();
    raf.flush();

    expect(layoutRef.current).toHaveBeenCalledExactlyOnceWith('picture-unpark');
  });

  // A card proven in a hidden tab measures zero geometry: its clamp would count every paragraph as one line, and its poster clip would measure nothing
  it('holds a zero-width card until a tab return, which flushes it with only unparked cards held', () => {
    const { el, unpark } = renderParked(thumbnailSettings());

    unpark();
    raf.flush();
    expect(initializeTextPreviewClampForCards).not.toHaveBeenCalled();
    expect(layoutRef.current).not.toHaveBeenCalled();

    giveSize(el);
    renderer.refreshImageChangesWhileHidden();

    expect(initializeTextPreviewClampForCards).toHaveBeenCalledExactlyOnceWith([
      el,
    ]);
    expect(layoutRef.current).toHaveBeenCalledExactlyOnceWith('picture-unpark');
  });

  it('marks a content-hidden card stale for responsive classes without reading it, and forgets its thumbnail width', () => {
    const { el, unpark } = renderParked(thumbnailSettings());
    Object.defineProperty(el, 'clientWidth', {
      configurable: true,
      value: 200,
    });
    const offsetWidth = vi.fn(() => 200);
    Object.defineProperty(el, 'offsetWidth', {
      configurable: true,
      get: offsetWidth,
    });
    el.classList.add(CONTENT_HIDDEN_CLASS);
    sizeStateOf(el).lastThumbnailWidth = 0;

    unpark();
    raf.flush();

    expect(offsetWidth).not.toHaveBeenCalled();
    expect(hasStaleResponsiveClasses(el)).toBe(true);
    expect(sizeStateOf(el).lastThumbnailWidth).toBeNull();
    // Still handed over: collectPreviews records its skip for the reveal (tests/core/text-preview-dom.test.ts)
    expect(initializeTextPreviewClampForCards).toHaveBeenCalledExactlyOnceWith([
      el,
    ]);
  });

  it('drops queued unparked cards at cleanup', () => {
    const { el, unpark } = renderParked(thumbnailSettings());
    giveSize(el);

    unpark();
    renderer.cleanup();
    raf.flush();
    renderer.refreshImageChangesWhileHidden();

    expect(layoutRef.current).not.toHaveBeenCalled();
  });
});

describe('renderCard — poster card click without a poster', () => {
  const openFile = vi.fn();
  const getLeaf = vi.fn(() => ({ openFile }));
  const app = {
    ...makeRenderApp(),
    isMobile: true,
    workspace: { trigger: vi.fn(), getLeaf },
  };
  const container = useCardContainer();
  let file: TFile;

  beforeEach(() => {
    stubPropertyRendering();
    file = new TFile();
    file.path = 'Note.md';
    app.vault.getAbstractFileByPath.mockReturnValue(file);
    getLeaf.mockClear();
    openFile.mockClear();
  });

  const renderPoster = () =>
    rendererFor(app).renderCard(
      container(),
      titledCardData(['note.title'], {
        imageUrl: ['https://example.com/poster.png'],
      }),
      NOTE_ENTRY,
      titledSettings({
        imageFormat: 'poster',
        imageProperty: 'note.image',
        showFileImages: 'always',
        interactToShowDetails: true,
      })
    ).el;

  // A parked or failed poster has nothing to reveal, so a tap would otherwise open only from its title
  it('opens the note on a card click when the card holds no .card-poster', () => {
    const el = renderPoster();
    el.querySelector('.card-poster')!.remove();

    el.querySelector('.card-content')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    );

    expect(openFile).toHaveBeenCalledExactlyOnceWith(file);
  });

  it('keeps a card click off the open while the card holds its poster', () => {
    const el = renderPoster();

    el.querySelector('.card-content')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    );

    expect(openFile).not.toHaveBeenCalled();
  });
});

describe('renderCard — one hover intent per card', () => {
  const app = makeRenderApp();
  const container = useCardContainer();

  beforeEach(() => {
    stubPropertyRendering();
    vi.mocked(canHoverInput).mockReturnValue(true);
    vi.mocked(canPrimaryHover).mockReturnValue(true);
    for (const mock of [
      setupCardHoverIntent,
      setupHoverIntent,
      subscribeCardHoverIntent,
    ]) {
      vi.mocked(mock).mockClear();
    }
  });

  afterEach(() => {
    vi.mocked(canHoverInput).mockReset();
    vi.mocked(canPrimaryHover).mockReset();
  });

  // The poster reveal subscribes to the card's intent rather than running its own listeners beside it
  it('wires a revealing poster card through the card intent alone', () => {
    rendererFor(app).renderCard(
      container(),
      titledCardData(['note.title'], {
        imageUrl: ['https://example.com/poster.png'],
      }),
      NOTE_ENTRY,
      titledSettings({
        imageFormat: 'poster',
        imageProperty: 'note.image',
        showFileImages: 'always',
        interactToShowDetails: true,
      })
    );

    expect(setupCardHoverIntent).toHaveBeenCalledTimes(1);
    expect(subscribeCardHoverIntent).toHaveBeenCalledTimes(1);
    expect(setupHoverIntent).not.toHaveBeenCalled();
  });
});
