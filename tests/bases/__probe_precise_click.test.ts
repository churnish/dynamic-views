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
}));
vi.mock('../../src/core/property-display', () => ({
  getPropertyDisplayName: vi.fn(),
  parsePropertyList: vi.fn(),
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
} from '../../src/utils/style-settings';
import { filterBrokenUrls } from '../../src/core/image-loader';
import { clipPosterStaticOverflowBatch } from '../../src/core/poster';

import { VIEW_DEFAULTS } from '../../src/constants';
import type { ResolvedSettings } from '../../src/types';
import type { BasesEntry } from 'obsidian';
import { canHover } from '../../src/core/hover-and-touch';

describe('PROBE — open-on-title click gating vs hover capability', () => {
  const entry = { file: { basename: 'Note' } } as unknown as BasesEntry;
  const openLinkText = vi.fn();
  const app = {
    isMobile: false,
    workspace: { trigger: vi.fn(), openLinkText },
    vault: { getAbstractFileByPath: vi.fn() },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
  };
  const settings = (): ResolvedSettings =>
    ({ ...VIEW_DEFAULTS, openOnTitle: true, titleProperty: 'note.title' }) as ResolvedSettings;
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
    // jsdom does no layout: hand the ink measurement one rect covering (10,10).
    const rect = { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 };
    (Range.prototype as unknown as { getClientRects: () => unknown }).getClientRects = () => [rect];
    (Range.prototype as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect = () => rect;
    container = document.createElement('div');
    document.body.appendChild(container);
    openLinkText.mockClear();
  });
  afterEach(() => container.remove());

  function render(): HTMLElement {
    return new SharedCardRenderer(app as never, {} as never, { current: null }).renderCard(
      container,
      { path: 'Note.md', title: 'Some title', properties: [] } as never,
      entry,
      settings()
    ).el;
  }
  function hoverThenClick(el: HTMLElement): void {
    const link = el.querySelector<HTMLElement>('a.card-title-text')!;
    link.dispatchEvent(new MouseEvent('mouseenter', { clientX: 10, clientY: 10 }));
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  }

  it('CONTROL: hover-capable desktop — ink click opens the note', () => {
    vi.mocked(canHover).mockReturnValue(true);
    hoverThenClick(render());
    expect(openLinkText).toHaveBeenCalledTimes(1);
  });

  it('desktop with no hover-capable pointer — same ink click', () => {
    vi.mocked(canHover).mockReturnValue(false);
    const el = render();
    hoverThenClick(el);
    console.log('precise-hover class present:', el.querySelector('a.card-title-text')!.classList.contains('precise-hover'));
    expect(openLinkText).toHaveBeenCalledTimes(1);
  });
});
