/** Card renderer shared by the Grid and Masonry views. */

import {
  App,
  TFile,
  TFolder,
  setIcon,
  BasesEntry,
  Platform,
  Scope,
  Menu,
  Keymap,
  Notice,
} from 'obsidian';
import type { BasesViewConfig } from 'obsidian';
import { CardData, type CardHandle } from '../core/card-data';
import {
  getTextPreviewClampWidth,
  initializeTextPreviewClampForCards,
  setTextPreviewContent,
  updateTextPreviewDOM,
} from '../core/text-preview-dom';
import {
  setupImageLoadHandler,
  setupBackdropImageLoader,
  setupSequentialFallback,
  handleImageLoad,
  scheduleAllImagesFailed,
  setKnownAspectRatio,
  forgetBrokenUrls,
  createReserveRefill,
  parkCardPictureIfUnproven,
  type ReserveRefill,
} from '../core/image-loader';
import { showFileContextMenu, showLinkContextMenu } from '../core/context-menu';
import {
  initializeScrollGradientsForCards,
  setupVerticalScrollGradient,
  updateVerticalScrollGradient,
} from '../core/scroll-gradient';
import {
  getTimestampIcon,
  isTimestampProperty,
  resolveListSeparator,
} from '../core/render-utils';
import {
  createCardDragHandler,
  createExternalLinkDragHandler,
  createTagDragHandler,
  createUrlButtonDragHandlers,
} from '../core/drag';
import {
  cardSpacingVar,
  clearCardSpacingCache,
  PHONE_CARD_GAP,
} from '../utils/card-spacing';
import {
  getPropertyDisplayName,
  parsePropertyList,
  stripNotePrefix,
} from '../core/property-display';
import {
  findLinksInText,
  isDangerousUrl,
  isWebUrl,
  type ParsedLink,
} from '../utils/link-parser';
import {
  getOwningLeaf,
  openFileAtTarget,
  openUrlInPane,
  resolveNavigateOpenPlan,
  resolveUrlPaneType,
} from '../core/pane-target';
import {
  handleImageViewerTrigger,
  noteImageViewerTriggerPress,
  cleanupAllViewers,
  setViewerImageSet,
  setViewerScrubHandle,
} from '../core/image-viewer';
import {
  createViewerHost,
  type ViewerHost,
} from '../core/image-viewer-session';
import { applyIconOpticalOffset } from '../core/icon-alignment';
import {
  applyCardColorOverrides,
  applyColorSetting,
  clearColorSetting,
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
  type ViewColorSetting,
} from '../core/view-colors';
import {
  VALID_VIEW_VALUES,
  parseEmbeddedHeight,
  repairEnumValue,
  type ValidatedViewKey,
} from '../core/view-validation';
import { createConfigGetters } from '../core/settings-schema';
import { applyOpenFileActionClass } from '../core/open-file-action';
import { hasCardImage } from '../core/virtual-scroll';
import { releaseCustomClasses } from './change-detection';
import { swapExclusiveClass } from '../utils/class-swap';
import { getFileExtInfo } from '../utils/file-extension';
import {
  appendEmojiGlyph,
  appendGlyphRun,
  appendSymbolGlyph,
  getEmojiGlyphGeometry,
  measureTextAdvance,
} from '../core/emoji-glyph';
import type { GlyphText } from '../utils/emoji-value';
import { analyzeHtmlValue, renderHtmlValue } from '../core/html-value';
import { leadGlyph } from '../core/visual-value';
import { isClearedImageSrc, resolveInlineImageSrc } from '../core/image';
import {
  parseInlineValueMarker,
  type InlineValue,
} from '../core/inline-value-marker';
import { releaseCardImages } from '../utils/image-release';
import type DynamicViews from '../../main';
import type {
  HideEmptyMode,
  ResolvedSettings,
  LayoutSource,
  SettingsTemplate,
  ViewDefaults,
} from '../types';
import {
  createPreloadBrokenHandler,
  createPreloadState,
  setupImagePreload,
  type PreloadState,
} from '../core/multi-image/preload';
import {
  createSlideNavigator,
  setupSwipeGestures,
} from '../core/multi-image/slide';
import { setupHoverZoomEligibility } from '../core/multi-image/hover-zoom';
import {
  canHover,
  canHoverInput,
  canPrimaryHover,
  isHoverPointer,
  setInteractSource,
  setupCardHoverIntent,
  setupTouchPress,
  subscribeCardHoverIntent,
} from '../core/hover-and-touch';
import { parseCssTimeMs } from '../utils/css-time';
import {
  computeScrubIndex,
  applyScrubImage,
  SCRUB_HOVER_CLASS,
  setupScrubSurface,
} from '../core/multi-image/scrub';
import {
  observeVisibilityReset,
  unobserveVisibilityReset,
} from '../core/multi-image/steps';
import {
  assignFrame,
  FRAME_CURRENT_CLASS,
  FRAME_NEXT_CLASS,
  frameRaw,
  roleElements,
} from '../core/multi-image/frame-state';
import {
  handleArrowNavigation,
  holdKeyboardNavAcrossDelete,
  isArrowKey,
  isImageViewerBlockingNav,
  lapseKeyboardNavHold,
  releaseKeyboardNavHold,
  setCardRingHeld,
  setKeyboardNavActive,
  type ArrowNavigationInputs,
} from '../core/keyboard-nav';
import {
  CHECKBOX_MARKER_PREFIX,
  CONTEXT_MENU_SUPPRESS_MS,
  EMPTY_VALUE_MARKER,
  INLINE_LIST_MARKER_PREFIX,
  MARKER_SENTINEL,
  MAX_MULTI_IMAGES,
  THUMBNAIL_STACK_MULTIPLIER,
  TOUCH_TAP_THRESHOLD_MS,
  URL_ICON_SELECTOR,
  VISIBLE_BODY_SELECTOR,
} from '../core/constants';
import { GRID_CONTAINER_CLASS } from '../constants';
import {
  shouldUseNotebookNavigator,
  navigateToFolderInNotebookNavigator,
  revealFileInNotebookNavigator,
  openTagSearch,
} from '../core/notebook-navigator';
import {
  CONTENT_HIDDEN_CLASS,
  markStaleResponsiveClasses,
  unmarkStaleResponsiveClasses,
} from '../core/content-visibility';
import {
  isTagProperty,
  isFileProperty,
  isPathProperty,
  isFolderProperty,
  isNoteProperty,
  shouldCollapseField,
  computeInvertPairs,
} from '../core/property-helpers';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';
import { pointInRect } from '../utils/point-in-rect';
import { getBasesEmbedWrapper } from '../utils/bases-embed';
import {
  clipPosterStaticOverflowBatch,
  handlePosterTapReveal,
  isClippablePosterCard,
  resetPosterClipping,
  resetPosterScroll,
} from '../core/poster';

/** Hover parent type — Obsidian stores the active HoverPopover here and auto-dismisses on replacement. */
/* `hide()`, NOT `unload()`: Obsidian's popover runs `onHide()` and then `unload()` from inside `hide()`, and `onHide` is what clears `parent.hoverPopover` — only while it still points at this popover, so a popover only ever releases its own slot. Calling `unload()` directly skips that, leaving the parent pointing at a dead popover, which every `if (hoverParent.hoverPopover)` check then reads as "a preview is live" for the rest of the view's life. Obsidian dismisses a previous popover the same way when it shows a new one. */
type HoverParent = { hoverPopover: { hide(): void } | null };

type InkRect = { left: number; top: number; right: number; bottom: number };

/** Measure per-line bounding rects of visible text and inline elements inside a title link. */
function measureTitleInkRects(link: HTMLElement): InkRect[] {
  const ownerDoc = link.ownerDocument;
  const win = getOwnerWindow(link);
  const linkRect = link.getBoundingClientRect();
  // Small tolerance for clamp boundary — text at the edge of the clamp may extend fractionally past
  const visibleBottom = linkRect.bottom + 0.5;
  const rects: InkRect[] = [];

  const pushRect = (rect: DOMRect) => {
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom > visibleBottom)
      return;
    rects.push({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
    });
  };

  const walker = ownerDoc.createTreeWalker(
    link,
    win.NodeFilter.SHOW_TEXT | win.NodeFilter.SHOW_ELEMENT,
    {
      acceptNode: (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          return node.textContent?.trim()
            ? win.NodeFilter.FILTER_ACCEPT
            : win.NodeFilter.FILTER_REJECT;
        }
        return (node as Element).matches(
          '.card-title-icon, .card-title-ext, .card-title-ext-suffix'
        )
          ? win.NodeFilter.FILTER_ACCEPT
          : win.NodeFilter.FILTER_SKIP;
      },
    }
  );

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const range = ownerDoc.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) pushRect(rect);
    } else {
      pushRect((node as Element).getBoundingClientRect());
    }
  }

  return rects;
}

export type { CardHandle } from '../core/card-data';

/** The keyboard navigation hooks a view builds once and hands every card it renders, CardViewShared's keyboardNavHooks: renderCard's keyboard option adds only the card's own index. */
export interface CardKeyboardNavHooks {
  /** The keyboard-nav container, read at each use because every full render replaces it. */
  containerRef: { current: HTMLElement | null };
  /** A card took focus. Hands over its note's path, which the view records as the last-focused note, whose card keeps the tab stop while all of it shows in the pane. */
  onFocusChange: (path: string) => void;
  /** The pointer has shown hover intent on `el`, so an arrow press starts navigation from it. */
  onHoverStart: (el: HTMLElement) => void;
  /** The card's hover intent ended, by the pointer leaving or the image viewer closing with the pointer off the card. */
  onHoverEnd: () => void;
  /** What an arrow press on this card navigates with, read at the press. Hands over the index the card rendered at, because a group collapse renumbers items after a card's closure captured `index`, so the view resolves the card's current one off its own item. Null when the card is no longer among the view's items. */
  getArrowNavigationInputs: (
    cardEl: HTMLElement,
    renderedIndex: number
  ) => ArrowNavigationInputs | null;
  /** A delete has been requested for this path, or null when one was abandoned. Path rather than index: an index captured in a card closure goes stale, and a path is unique across the view's items — one file cannot occupy two groups, even under a list-valued groupBy. */
  onCardDeleteRequested: (path: string | null) => void;
  /** The file has left the index, so the record is the next render's to consume. Separate from the request because the view owns the record and these hooks are the renderer's only channel to it. */
  onCardDeleteSettled: (path: string) => void;
}

/** A card's own controls that Tab can reach: the checkbox properties and the URL button, an anchor with an href, the only focusable elements a card draws besides itself (its other links, tags and title take tabindex -1). */
const CARD_TABBABLE_CONTROL_SELECTOR = `input.metadata-input-checkbox, a${URL_ICON_SELECTOR}`;

/** Put a card's controls in the Tab order or take them out, so only the card holding the view's tab stop exposes them, as the roving tabindex treats the cards themselves: otherwise Tab into a scrolled view lands on the first mounted card's control, above the pane, before any card's stop. */
function setCardControlsTabbable(cardEl: HTMLElement, tabbable: boolean): void {
  for (const control of cardEl.querySelectorAll<HTMLElement>(
    CARD_TABBABLE_CONTROL_SELECTOR
  )) {
    control.tabIndex = tabbable ? 0 : -1;
  }
}

/** Whether a control drawn in `el`'s card belongs in the Tab order: the card holds the view's tab stop, or it takes no part in the roving tabindex (rendered without keyboard navigation, so it has no tabindex and every control stays tabbable). */
function isCardControlTabbable(el: HTMLElement): boolean {
  const card = el.closest<HTMLElement>('.card');
  return !card?.hasAttribute('tabindex') || card.tabIndex === 0;
}

/** renderCard's keyboard navigation option: the view's shared hooks and the card's own index. */
type CardKeyboardNav = CardKeyboardNavHooks & {
  /** The item index the card renders at. */
  index: number;
};

/** One of a mode setting's allowed values. */
type ModeValue<K extends ValidatedViewKey> =
  (typeof VALID_VIEW_VALUES)[K][number];

/** A mode setting's container classes, with the prefix spelled once: every class it can carry, the class for one value, and the value an element's class names. */
interface ModeClassGroup<K extends ValidatedViewKey> {
  /** Every class the setting can carry, for swapExclusiveClass to remove. */
  readonly classes: readonly string[];
  classFor(value: ModeValue<K>): string;
  /** The value `el` carries a class for, or null before any is written. A classList read, so it forces no layout. */
  read(el: HTMLElement): ModeValue<K> | null;
}

/**
 * A mode setting's class group, derived from its allowed-value list.
 *
 * swapExclusiveClass removes only what the group names, so an option added to the enum but missed in a hand-written copy would leave the outgoing class beside the incoming one. Built once at module load — these are not per-render.
 */
function modeClassGroup<K extends ValidatedViewKey>(
  key: K,
  prefix: string
): ModeClassGroup<K> {
  const values: readonly ModeValue<K>[] = VALID_VIEW_VALUES[key];
  const classFor = (value: ModeValue<K>): string => `${prefix}${value}`;
  const classes = values.map(classFor);
  return {
    classes,
    classFor,
    read: (el) => {
      const index = classes.findIndex((cls) => el.classList.contains(cls));
      return index === -1 ? null : values[index];
    },
  };
}

const POSTER_MODE_CLASSES = modeClassGroup('imageDisplayMode', 'poster-mode-');
const TINT_CLASSES = modeClassGroup('tint', 'tint-');
const IMAGE_FIT_CLASSES = modeClassGroup('imageFit', 'image-fit-');
const SUBTITLE_POSITION_CLASSES = modeClassGroup(
  'subtitlePosition',
  'dynamic-views-subtitle-position-'
);
const ICON_POSITION_CLASSES = modeClassGroup(
  'iconPosition',
  'dynamic-views-icon-position-'
);

/** Obsidian's own inset variable — the plugin's SCSS seeds it, per-view gap overrides it */
const VIEW_PADDING_VAR = '--bases-view-padding';
/** Scroll-parking distance. Tracks the RAW gap, not the floored inset — see the
 *  scroll-padding-block rule in _grid-masonry-shared.scss. */
const SCROLL_PADDING_VAR = '--dynamic-views-scroll-padding';

/** Fixed inset the view chrome is measured against; also the floor for the above */
const CHROME_INSET_VAR = '--dynamic-views-chrome-inset';

/* Mirrors the SCSS seed (--size-4-3). Only reached if the token read fails, which
   means the stylesheet has not applied — a plain length is still required here
   because overflow-clip-margin rejects calc(). */
const DEFAULT_CHROME_INSET = 12;

/** Platform-resolved card gap, for CSS that needs the value without an .is-phone branch */
/* applyViewContainerStyles writes this before first paint, so the fallbacks in
   the consuming CSS are dead paths kept only to keep the rules readable */
const CARD_GAP_VAR = '--dynamic-views-card-gap';

/** The scroller's offset within the box the drag-drop overlay is painted against, read as the overlay's `top`. */
const DROP_TINT_TOP_VAR = '--dynamic-views-drop-top';

/** Marks a `.bases-embed` wrapper as hosting one of this plugin's views. */
const EMBED_HOST_CLASS = 'dynamic-views-embed';

/** The view's Embedded height cap, read by the cap rule in _grid-masonry-shared.scss. The -setting suffix leaves --dynamic-views-embedded-height to snippets and CSS classes, which the rule reads first and which an inline write of that name would outrank. */
const EMBEDDED_HEIGHT_VAR = '--dynamic-views-embedded-height-setting';

/**
 * The image ratio, written on the view container and read by every cover, poster
 * and backdrop height rule.
 *
 * Exported because Grid diffs it across `applyCssOnlySettings` to decide whether
 * its row equalization has to re-run — a reader that spelled the name itself
 * would silently stop matching if this one ever moved.
 */
export const IMAGE_ASPECT_RATIO_VAR = '--dynamic-views-image-aspect-ratio';

/**
 * Line-count and display-mode values for the view container.
 *
 * Every field is optional: an absent field skips BOTH its variable write and its
 * class toggle. That is how the CSS fast-path keeps its per-key type guards —
 * it omits keys Bases returned a non-number for instead of writing a default.
 */
interface LineAndModeValues {
  titleLines?: number;
  subtitleLines?: number;
  textPreviewLines?: number;
  imageRatio?: number;
  imageSize?: number;
  cardBorderThickness?: number;
  imageDisplayMode?: 'fade' | 'overlay';
  tint?: 'dark' | 'light' | 'adapt';
  imageFit?: 'crop' | 'contain';
  subtitlePosition?: 'above' | 'below';
  showShadowOnHoverOnly?: boolean;
  /* Full-render path only: each position parents the marker row differently, so
     a class written ahead of the rebuild would describe DOM that does not exist
     yet. */
  iconPosition?: ResolvedSettings['iconPosition'];
}

/**
 * Write the container's line-count variables and display-mode classes.
 *
 * Shared by applyViewContainerStyles (values from ResolvedSettings) and
 * applyCssOnlySettings (values straight from config.get()). The poster-static
 * toggle and its clipping transitions deliberately stay in the callers — they
 * are stateful, not a plain value-to-variable mapping.
 */
function applyLineAndModeVariables(
  el: HTMLElement,
  values: LineAndModeValues
): void {
  if (values.titleLines !== undefined) {
    el.style.setProperty(
      '--dynamic-views-title-lines',
      String(values.titleLines)
    );
    el.classList.toggle('title-single-line', values.titleLines === 1);
  }

  if (values.subtitleLines !== undefined) {
    el.style.setProperty(
      '--dynamic-views-subtitle-lines',
      String(values.subtitleLines)
    );
    el.classList.toggle('subtitle-single-line', values.subtitleLines === 1);
  }

  if (values.textPreviewLines !== undefined) {
    el.style.setProperty(
      '--dynamic-views-text-preview-lines',
      String(values.textPreviewLines)
    );
  }

  if (values.imageRatio !== undefined) {
    el.style.setProperty(IMAGE_ASPECT_RATIO_VAR, String(values.imageRatio));
  }

  if (values.imageSize !== undefined) {
    el.style.setProperty(
      '--dynamic-views-thumbnail-size',
      `${values.imageSize}px`
    );
  }

  // Feeds --card-border-thickness-fixed, which every border consumer resolves
  // from: the frame and the cover/poster/backdrop insets.
  if (values.cardBorderThickness !== undefined) {
    el.style.setProperty(
      '--dynamic-views-card-border-thickness',
      `${values.cardBorderThickness}px`
    );
  }

  // Every swap below runs on every onDataUpdated(), so swapExclusiveClass compares before touching classList — an unconditional remove+add would invalidate style for every card below.
  const swapModeClass = <K extends ValidatedViewKey>(
    group: ModeClassGroup<K>,
    value: ModeValue<K> | undefined
  ): void => {
    if (value !== undefined)
      swapExclusiveClass(el, group.classes, group.classFor(value));
  };
  swapModeClass(POSTER_MODE_CLASSES, values.imageDisplayMode);
  swapModeClass(TINT_CLASSES, values.tint);
  swapModeClass(IMAGE_FIT_CLASSES, values.imageFit);
  swapModeClass(SUBTITLE_POSITION_CLASSES, values.subtitlePosition);
  swapModeClass(ICON_POSITION_CLASSES, values.iconPosition);

  // A forced toggle writes no class attribute when the class already matches, so an unchanged pass leaves the tree clean like the swaps above.
  if (values.showShadowOnHoverOnly !== undefined) {
    el.classList.toggle(
      'dynamic-views-card-shadow-hover-only',
      values.showShadowOnHoverOnly
    );
  }
}

/** Append a formatted date as plain text inside a `span.date-wrapper`. The wrapper is load-bearing: under Truncate long properties, `.has-timestamp-icon > .date-wrapper` is what ellipsizes a date beside its timestamp icon, and a bare text node in that inline-flex span cannot ellipsize. */
function appendDate(parent: HTMLElement, formatted: string): void {
  parent.createSpan({ cls: 'date-wrapper', text: formatted });
}

/**
 * Fill an image surface — cover, thumbnail, poster or backdrop — with text drawn whole: `🎉 🔥`, `★★★`, `★ Favorite`, `Favorite`, or an html value's formatted text.
 *
 * `text` is what is measured, and `fillContent` draws into the sizing span: the plain text itself, or the html value without its media, whose text `text` then is.
 *
 * Two elements, not one, and that is measured rather than stylistic:
 * `container-type: size` on the surface itself resolves `cqmin` to `0px`,
 * because `.card-cover` is padding-driven and its content box has no height. An
 * absolutely-positioned `inset: 0` child does get the full box, so it is that
 * child that becomes the query container and the grandchild that carries the
 * font size. The icon arm needs only one element because an SVG sizes on
 * width/height percentages instead.
 */
function buildImageText(
  surfaceEl: HTMLElement,
  text: string,
  fillContent: (span: HTMLElement) => void
): void {
  const box = surfaceEl.createSpan('dynamic-views-image-text');
  const geometry = getEmojiGlyphGeometry(surfaceEl);
  // The text is sized to fill the box, so a long one has to be divided down by its measured width or it overflows: it wraps, stacks into a column, and sits left because a wrapped line is not what `place-items: center` centers. Floored at one em, below which the height cap always wins anyway.
  box.style.setProperty(
    '--dynamic-views-image-text-advance',
    String(Math.max(1, Number(measureTextAdvance(surfaceEl, text).toFixed(3))))
  );
  // The font the width was measured in, so the text that draws is the one measured whatever font the card inherits.
  box.style.setProperty('--dynamic-views-image-text-font', geometry.fontFamily);
  // The calibrated font size over the reference size: below 1 where the emoji font draws its square larger than the em, as Noto does at 1.10em, so the square matches the Lucide glyph beside it.
  box.style.setProperty(
    '--dynamic-views-emoji-scale',
    String(geometry.fontSize / 100)
  );
  fillContent(box.createSpan());
}

/** What fills a card's image box when its image property resolved to something other than an image — each value validated when the card's content loaded. `text` is any plain text, `html` an html value's raw HTML. */
interface ImageStandIn {
  kind: 'color' | 'icon' | 'text' | 'html';
  value: string;
}

/** The stand-in a card's image property resolved to, or null for none. Color, then icon, then text, then html: content-loader.ts already leaves at most one set, and the order is restated here so the render cannot drift from it. */
function resolveImageStandIn(card: CardData): ImageStandIn | null {
  if (card.imageColor) return { kind: 'color', value: card.imageColor };
  if (card.imageIcon) return { kind: 'icon', value: card.imageIcon };
  if (card.imageText) return { kind: 'text', value: card.imageText };
  if (card.imageHtml) return { kind: 'html', value: card.imageHtml };
  return null;
}

/** Whether a stand-in draws text, plain or html: both share the `image-text` surface and the card's `has-image-text` class, so every rule that treats the image area's text as text covers both. */
function isTextStandIn(standIn: ImageStandIn | null): boolean {
  return standIn?.kind === 'text' || standIn?.kind === 'html';
}

/** Build a stand-in surface — `surfaceClass` names the format's own box, `card-cover`, `card-thumbnail`, `card-poster` or `card-backdrop` — marked with its kind and filled. It takes exactly the box an image would, with no img and none of the affordances one carries. */
function buildImageStandIn(
  parent: HTMLElement,
  surfaceClass: string,
  standIn: ImageStandIn,
  app: App
): HTMLElement {
  const surfaceKind = isTextStandIn(standIn) ? 'text' : standIn.kind;
  const surfaceEl = parent.createDiv(`${surfaceClass} image-${surfaceKind}`);
  switch (standIn.kind) {
    case 'color':
      surfaceEl.style.setProperty('--dynamic-views-image-color', standIn.value);
      break;
    case 'icon':
      setIcon(surfaceEl, standIn.value);
      break;
    case 'text':
      buildImageText(surfaceEl, standIn.value, (span) =>
        span.setText(standIn.value)
      );
      break;
    // Without media: the surface's img rules (opacity 0 until .image-ready, absolute, full-surface size) would hide or blow up any picture in the value (measured: opacity 0, 167px wide, in all four formats)
    case 'html':
      buildImageText(surfaceEl, analyzeHtmlValue(standIn.value).text, (span) =>
        renderHtmlValue(span, standIn.value, app, { media: false })
      );
      break;
  }
  return surfaceEl;
}

/** Append an img to `parent`, and only then give it its `src`. Obsidian's `createEl` sets `attr` before it appends, building the element in the document of the window whose `createEl` the parent inherits — the main window's for a view in a popout, whose leaf Obsidian builds with the main window's `createDiv` — so a src passed through `attr` starts its load in a document the img then leaves, and a download is shared only within one document. */
function appendImage(
  parent: HTMLElement,
  src: string,
  info: DomElementInfo
): HTMLImageElement {
  const img = parent.createEl('img', info);
  img.src = src;
  return img;
}

/**
 * Apply per-view CSS classes and variables from settings to the view container, so two views in one window can carry different values.
 *
 * `template` is the view's layout's saved default settings, which a color setting on Property paints the cards its property leaves uncolored with.
 */
export function applyViewContainerStyles(
  container: HTMLElement,
  settings: ResolvedSettings,
  template?: SettingsTemplate
): void {
  // Line counts, image sizing, and display-mode classes — shared with the CSS fast-path so both entry points leave the container in the same state.
  applyLineAndModeVariables(container, {
    titleLines: settings.titleLines,
    subtitleLines: settings.subtitleLines,
    textPreviewLines: settings.textPreviewLines,
    imageRatio: settings.imageRatio,
    imageSize: settings.imageSize,
    cardBorderThickness: settings.cardBorderThickness,
    imageDisplayMode: settings.imageDisplayMode,
    tint: settings.tint,
    imageFit: settings.imageFit,
    subtitlePosition: settings.subtitlePosition,
    showShadowOnHoverOnly: settings.showShadowOnHoverOnly,
    // Through the same resolver the cards use, so the class never says `title` over a view whose cards all stacked their glyph instead. titleProperty is the view-level stand-in for the per-card hasTitle: readBasesSettings blanks it whenever no title can render, and an empty value still renders its marker, so the two only ever diverge onto `top`, whose arms are the same ones `title` leaves in place.
    iconPosition: resolveIconPosition(
      settings.iconPosition,
      !!settings.titleProperty
    ),
  });

  // Not the raw setting: the JS regime is `settings.openFilesFromTitle && !!displayTitle` per card (see renderCard), and resolveTitleDisplay leaves displayTitle empty only when titleProperty is unset — which is a view-level fact. A titleless view renders no title link at all, so it must get the open-on-card text selection, cursors and hover affordance however the plugin setting is set.
  applyOpenFileActionClass(
    container,
    settings.openFilesFromTitle && !!settings.titleProperty
  );

  // Declared here rather than in the edge-inset block below: the color, embed marker and inset writes all need them, and the first two run before that block.
  const scrollEl = container.closest<HTMLElement>('.bases-view');
  const embedEl = getBasesEmbedWrapper(container);

  for (const setting of VIEW_COLOR_SETTINGS) {
    applyColorSetting(
      container,
      setting,
      settings[setting.key],
      setting.customKey ? settings[setting.customKey] : '',
      template
    );
  }

  if (scrollEl) {
    // View background paints the scroller, not the container — the container is only as tall as its cards, so a short list would leave the pane unpainted.
    applyColorSetting(
      scrollEl,
      VIEW_BACKGROUND_SETTING,
      settings.viewBackgroundColor,
      settings.viewCustomBackgroundColor
    );

    // Written outside embeds too: the cap rule matches only under EMBED_HOST_CLASS, so the value is inert there and needs no embed check of its own. Parsed again because an absent key resolves to the template's raw number, which data.json lets a hand edit make fractional or negative.
    const embeddedHeight = parseEmbeddedHeight(settings.embeddedHeight);
    const embeddedHeightValue = embeddedHeight > 0 ? `${embeddedHeight}px` : '';
    if (
      scrollEl.style.getPropertyValue(EMBEDDED_HEIGHT_VAR) !==
      embeddedHeightValue
    ) {
      if (embeddedHeightValue) {
        scrollEl.style.setProperty(EMBEDDED_HEIGHT_VAR, embeddedHeightValue);
      } else {
        scrollEl.style.removeProperty(EMBEDDED_HEIGHT_VAR);
      }
    }

    // The drag-drop overlay's chrome offset is measured at drag time, by measureDropTintTop
    if (embedEl) {
      // Marks the wrapper as hosting one of this plugin's views. The wrapper carries nothing identifying the view type, and the alternative — :has() on the child — re-evaluates on every drag state change. The embedded height cap is a stylesheet rule keyed on it (_grid-masonry-shared.scss), fed by EMBEDDED_HEIGHT_VAR above.
      embedEl.addClass(EMBED_HOST_CLASS);
    }
  }

  // Gap feeds both the CSS `gap` rules and getCardSpacing()'s layout math, so it is written once here. Compare before writing: an unchanged gap needs no style write, and only a changed one leaves getCardSpacing()'s cached answer stale.
  const gapVar = cardSpacingVar(Platform.isPhone);
  const gapValue = `${Platform.isPhone ? PHONE_CARD_GAP : settings.cardGap}px`;
  if (container.style.getPropertyValue(gapVar) !== gapValue) {
    container.style.setProperty(gapVar, gapValue);
    clearCardSpacingCache(container);
  }

  // Platform-resolved alias. The -desktop/-phone pair above is what the `gap` declarations and getCardSpacing() read; consumers that only need the resolved number use this instead of duplicating every rule behind an .is-phone variant.
  if (container.style.getPropertyValue(CARD_GAP_VAR) !== gapValue) {
    container.style.setProperty(CARD_GAP_VAR, gapValue);
  }

  // Edge inset follows the gap so spacing reads evenly from card to card and from card to pane edge, but floored at the standard inset — gaps below it would otherwise crowd the cards against the pane, and the gap reaches 0.
  // The floor is resolved to a plain length HERE rather than written as a CSS `max()`: Masonry feeds this variable to overflow-clip-margin, which accepts only a plain length and rejects calc()/max() outright — computing 0 and clipping card shadows at the container edge instead of letting them reach past the pane edge. Verified in Chromium: even calc(12px) is rejected. The floor is read from the token rather than hardcoded so it stays tied to --size-4-3, and the dataset guard keeps that to one computed-style read per gap change rather than one per render.
  // Scoped to the scroll element because --bases-view-padding lives there. Skipped inside embeds: an embedded .bases-view takes its inset from --bases-embed-padding, which _grid-masonry-shared.scss owns for the scroll fade, so writing the gap would desync it from the group heading, whose width and negative margins cancel the inset by reading the same variable — at gap 64 that overflowed the heading 51px on each side.
  const gapPx = Platform.isPhone ? PHONE_CARD_GAP : settings.cardGap;
  // Written for embeds too, unlike the inset below: it feeds only scroll-padding, so it cannot desync the embed chrome the way --bases-view-padding would.
  if (scrollEl) scrollEl.style.setProperty(SCROLL_PADDING_VAR, `${gapPx}px`);
  if (scrollEl && !embedEl && scrollEl.dataset.dynamicViewsGap !== gapValue) {
    const chromeInset =
      parseFloat(
        getOwnerWindow(scrollEl)
          .getComputedStyle(scrollEl)
          .getPropertyValue(CHROME_INSET_VAR)
      ) || DEFAULT_CHROME_INSET;
    scrollEl.style.setProperty(
      VIEW_PADDING_VAR,
      `${Math.max(chromeInset, gapPx)}px`
    );
    scrollEl.dataset.dynamicViewsGap = gapValue;
  }

  // Stays here rather than in applyLineAndModeVariables: the CSS fast-path pairs this toggle with clip/reset transitions that have no counterpart on the full-render path, where cards are rebuilt from scratch anyway.
  container.classList.toggle('poster-static', !settings.interactToShowDetails);
}

/**
 * Writes the scroller's offset within its offsetParent onto the scroller, where the drag-drop overlay reads it as its `top`.
 *
 * The overlay is painted against that offsetParent — the embed wrapper, or a standalone base's leaf content — because one positioned against the scroller scrolls away with the content (see the drop tint rules in _grid-masonry-shared.scss). That ancestor also spans the chrome above the scroller (toolbar, search row and error row, and in a standalone base the view header), and offsetting the overlay by this keeps it off that chrome. Measured rather than assumed: the search and error rows collapse to zero height until they have something to show.
 *
 * Called when a drag enters the view, the one moment the overlay can appear. Not per render: there the read comes after Bases has refreshed the view, so in an embed it can force a layout of the whole hosting note on every update, for a value only a drag reads.
 */
export function measureDropTintTop(scrollEl: HTMLElement): void {
  // offsetTop is measured from the offsetParent's padding edge, as an absolutely positioned box's `top` is, and comes rounded to a whole pixel
  const value = `${Math.max(0, scrollEl.offsetTop)}px`;
  if (scrollEl.style.getPropertyValue(DROP_TINT_TOP_VAR) !== value) {
    scrollEl.style.setProperty(DROP_TINT_TOP_VAR, value);
  }
}

/**
 * Release this view's writes on .bases-view at teardown.
 *
 * Obsidian creates .bases-view once per query controller and reuses it for
 * whatever view type replaces this one, emptying its children but keeping its
 * inline styles and classes. Inline style outranks the per-view-type rules in
 * app.css, so leaving the padding override behind hands this view's gap to a
 * native Table, List or Cards view until the leaf is closed and reopened, and
 * the background class would paint under it.
 *
 * The dataset guard goes with it: the element outlives the view, so a stale
 * marker would make the next view skip the write and inherit whatever padding
 * happened to be left behind.
 *
 * The embedded height cap follows EMBED_HOST_CLASS, which this removes from the
 * wrapper below: the stylesheet caps only a wrapper carrying it, so the next
 * view type starts uncapped. The cap value goes too: inert once the class is
 * gone, but nothing else ever removes it from the reused element. The per-view
 * CSS classes go as well, so they cannot restyle whatever renders next.
 */
export function clearViewContainerStyles(container: HTMLElement): void {
  const scrollEl = container.closest<HTMLElement>('.bases-view');
  if (!scrollEl) return;
  scrollEl.style.removeProperty(VIEW_PADDING_VAR);
  scrollEl.style.removeProperty(SCROLL_PADDING_VAR);
  delete scrollEl.dataset.dynamicViewsGap;
  clearColorSetting(scrollEl, VIEW_BACKGROUND_SETTING);
  scrollEl.style.removeProperty(EMBEDDED_HEIGHT_VAR);
  scrollEl.style.removeProperty(DROP_TINT_TOP_VAR);
  releaseCustomClasses(scrollEl);
  // The wrapper is Obsidian-owned and outlives this view, so the marker may not be left behind for whatever renders next.
  const embedEl = getBasesEmbedWrapper(container);
  if (embedEl) {
    embedEl.removeClass(EMBED_HOST_CLASS);
  }
}

/**
 * Last text preview line count a clip batch ran for, per container.
 *
 * config.get() has no schema-default fallback, so `textPreviewLines` reads back
 * undefined until the setting is written — the typeof test below guards that
 * case, and without this map the clip batch would run on every onDataUpdated().
 */
const lastClippedTextPreviewLines = new WeakMap<HTMLElement, number>();

/** Apply CSS-only settings immediately for instant feedback (bypasses throttle). `template` is the same layout default settings applyViewContainerStyles() takes, so both entry points paint a Property setting's fallback alike. */
export function applyCssOnlySettings(
  config: BasesViewConfig,
  containerEl: HTMLElement,
  template?: SettingsTemplate
): void {
  if (!config || !containerEl) return;

  // No fallback given: an unreadable key resolves to undefined rather than a substituted default. See createConfigGetters' own doc for why — this CSS fast path leaves the previous value in place on a stale duplicate config read instead of flashing a default (see staleConfigFallback).
  const { getString, getNumber } = createConfigGetters(config);

  // Skipping an unreadable setting leaves the previous class in place until applyViewContainerStyles writes the validated value. Substituting the default instead would flash it: Obsidian fires duplicate onDataUpdated() calls whose config reads come back empty (see staleConfigFallback).
  const applyColorFromConfig = (
    el: HTMLElement,
    setting: ViewColorSetting
  ): void => {
    const value = getString(setting.key);
    if (value === undefined) return;
    // config.get() has no schema-default fallback, so a Custom field the user never wrote reads back undefined rather than ''. applyColorSetting only reads `custom` when `value` is 'custom' anyway, so an unset field must fall back to '' here rather than aborting the whole preset update.
    const custom = setting.customKey
      ? (getString(setting.customKey) ?? '')
      : '';
    // Out-of-enum values take the same "leave the previous class alone" path as unreadable ones. A hand-edited .base file can carry anything, and the raw string becomes a class name: one containing a space throws InvalidCharacterError out of classList.add, synchronously inside onDataUpdated and before the render is queued — so the render never runs, repairConfig() never repairs the value, and the view stays blank for good. Anything else outside the enum would stick as a class the removal loop, which walks that same enum, can never reach.
    const allowed: readonly string[] = VALID_VIEW_VALUES[setting.key];
    if (!allowed.includes(value)) return;
    applyColorSetting(el, setting, value, custom, template);
  };

  for (const setting of VIEW_COLOR_SETTINGS) {
    applyColorFromConfig(containerEl, setting);
  }

  const bgScrollEl = containerEl.closest<HTMLElement>('.bases-view');
  if (bgScrollEl) applyColorFromConfig(bgScrollEl, VIEW_BACKGROUND_SETTING);

  // Same repair the cleanup path resets an invalid stored value through, falling back to VIEW_DEFAULTS so the fallback here can never drift from the declared default.
  // Unlike the color keys above, an unreadable key here takes the default rather than leaving the previous class: sparse storage drops a key set back to its default, so absent means default, and the re-clip below keys off this function's writes, so a skipped key would leave the change to applyViewContainerStyles, which does not run it. The color keys run no pass, so skipping costs them nothing. The cost here is the default for one update on a stale duplicate read.
  const imageDisplayMode = repairEnumValue(
    'imageDisplayMode',
    config.get('imageDisplayMode')
  ) as ViewDefaults['imageDisplayMode'];
  const tint = repairEnumValue(
    'tint',
    config.get('tint')
  ) as ViewDefaults['tint'];
  const imageFit = repairEnumValue(
    'imageFit',
    config.get('imageFit')
  ) as ViewDefaults['imageFit'];
  const subtitlePosition = repairEnumValue(
    'subtitlePosition',
    config.get('subtitlePosition')
  ) as ViewDefaults['subtitlePosition'];

  // Read before the swap — the re-clip decision below needs the outgoing mode; null before the first write.
  const prevMode = POSTER_MODE_CLASSES.read(containerEl);

  const textPreviewLines = getNumber('textPreviewLines');
  applyLineAndModeVariables(containerEl, {
    titleLines: getNumber('titleLines'),
    subtitleLines: getNumber('subtitleLines'),
    textPreviewLines,
    imageRatio: getNumber('imageRatio'),
    imageSize: getNumber('imageSize'),
    cardBorderThickness: getNumber('cardBorderThickness'),
    imageDisplayMode,
    tint,
    imageFit,
    subtitlePosition,
    // Tested against `true`, as interactToShowDetails is below: an absent key writes the class off, the default.
    showShadowOnHoverOnly: config.get('showShadowOnHoverOnly') === true,
  });

  // Recorded outside the poster-static branch too, so re-entering static mode doesn't fire one spurious batch on the first update after the toggle.
  if (
    textPreviewLines !== undefined &&
    lastClippedTextPreviewLines.get(containerEl) !== textPreviewLines
  ) {
    lastClippedTextPreviewLines.set(containerEl, textPreviewLines);
    // Imageless Grid cards are clipped outside static mode too, so their re-clip cannot hang off the poster-static gate — textPreviewLines is CSS-only and never re-renders, so a skipped batch leaves a stale clamp forever.
    const wasStaticBeforeToggle =
      containerEl.classList.contains('poster-static');
    const cards = [
      ...containerEl.querySelectorAll<HTMLElement>('.card.image-format-poster'),
    ].filter((c) =>
      c.classList.contains('has-poster')
        ? wasStaticBeforeToggle
        : !!c.closest(`.${GRID_CONTAINER_CLASS}`)
    );
    if (cards.length > 0) clipPosterStaticOverflowBatch(cards);
  }

  // Poster static mode — bidirectional: reset clipping on transition, re-clip if entering static
  const wasStatic = containerEl.classList.contains('poster-static');
  containerEl.classList.toggle(
    'poster-static',
    config.get('interactToShowDetails') !== true
  );
  const isStatic = containerEl.classList.contains('poster-static');

  if (wasStatic !== isStatic) {
    const posterCards = containerEl.querySelectorAll<HTMLElement>(
      '.card.image-format-poster.has-poster'
    );
    if (isStatic) {
      clipPosterStaticOverflowBatch([...posterCards]);
    } else {
      resetPosterClipping([...posterCards]);
    }
  } else if (isStatic && prevMode !== null && imageDisplayMode !== prevMode) {
    // Display mode changed while static — content area size differs (fade has max-height: 70%, lower under a URL button so the content top stays below the button box)
    const win = getOwnerWindow(containerEl);
    win.requestAnimationFrame(() => {
      const posterCards = containerEl.querySelectorAll<HTMLElement>(
        '.card.image-format-poster'
      );
      clipPosterStaticOverflowBatch([...posterCards]);
    });
  }
}

/**
 * Batch-sync responsive classes (compact-mode, thumbnail-stack) for cards.
 * - Phases 1–2: see syncCompactAndStackClasses — skipped at a zero breakpoint
 * - Content-hidden cards are skipped unless `hiddenReadable`, and never recorded as stale: the card size observer writes a hidden card's width change itself and records only one it cannot decide, as callers here also run on passes that change no width. A card this sizes and writes has its record cleared.
 *
 * @param cards - Array of card elements to sync
 * @param compactBreakpoint - Cards narrower than this enter compact mode; 0 turns compact mode off
 * @param hiddenReadable - Set only by a Masonry pass that has just turned measuring on, which lays out content-hidden cards' contents for the height reads that follow: a hidden card's reads then force nothing those reads do not, so it is sized and written like any other
 * @returns the cards whose classes changed (their layout may need recalc), empty when none did
 */
export function syncResponsiveClasses(
  cards: HTMLElement[],
  compactBreakpoint: number,
  hiddenReadable = false
): HTMLElement[] {
  if (cards.length === 0) return [];
  return syncCompactAndStackClasses(cards, compactBreakpoint, hiddenReadable);
}

/**
 * Phases 1–2 of syncResponsiveClasses. No-op at a zero compact breakpoint.
 * Uses read-then-write pattern to avoid layout thrashing:
 * - Phase 1: Read all card/thumbnail dimensions (1 layout recalc)
 * - Phase 2: Apply all class changes (no layout reads)
 */
function syncCompactAndStackClasses(
  cards: HTMLElement[],
  compactBreakpoint: number,
  hiddenReadable: boolean
): HTMLElement[] {
  if (compactBreakpoint === 0) return [];

  // Phase 1: Read all dimensions and current classes (forces 1 layout recalc)
  const measurements: Array<{
    card: HTMLElement;
    cardWidth: number;
    thumb: HTMLElement | null;
    thumbWidth: number;
    wasCompact: boolean;
    wasStacked: boolean;
  }> = [];

  for (const card of cards) {
    // Skip content-hidden cards unless the caller made them readable (dimension reads trigger Chromium warnings), unrecorded: every pass here that can stale their classes resizes the card, and the card size observer, which watches every mounted card while hidden, writes that width change itself. Recording every skip here marked cards on passes that change no width, each costing its reveal a forced layout.
    if (!hiddenReadable && card.classList.contains(CONTENT_HIDDEN_CLASS)) {
      continue;
    }
    const cardWidth = card.offsetWidth;
    if (cardWidth <= 0) continue;

    const thumb = card.querySelector<HTMLElement>(
      '.card-thumbnail, .card-thumbnail-placeholder'
    );
    const thumbWidth = thumb?.offsetWidth ?? 0;
    const wasCompact = card.classList.contains('compact-mode');
    const wasStacked = card.classList.contains('thumbnail-stack');

    measurements.push({
      card,
      cardWidth,
      thumb,
      thumbWidth,
      wasCompact,
      wasStacked,
    });
  }

  // Phase 2: Apply all class changes (no layout reads)
  const changed: HTMLElement[] = [];
  for (const {
    card,
    cardWidth,
    thumb,
    thumbWidth,
    wasCompact,
    wasStacked,
  } of measurements) {
    // Sized and written here, so a skip recorded while it was hidden leaves its reveal nothing to re-sync
    unmarkStaleResponsiveClasses(card);
    const shouldBeCompact = cardWidth < compactBreakpoint;
    const shouldBeStacked =
      thumb !== null &&
      thumbWidth > 0 &&
      cardWidth < thumbWidth * THUMBNAIL_STACK_MULTIPLIER;

    let cardChanged = false;
    if (shouldBeCompact !== wasCompact) {
      card.classList.toggle('compact-mode', shouldBeCompact);
      cardChanged = true;
    }
    if (thumb && shouldBeStacked !== wasStacked) {
      card.classList.toggle('thumbnail-stack', shouldBeStacked);
      cardChanged = true;
    }
    if (cardChanged) changed.push(card);
  }

  return changed;
}

/** The URL clearance marks `syncUrlClearanceMarks` writes: the first visible element of a card with a URL button, which the stylesheet reserves room beside the button on — see card/_url-button.scss. */
const URL_CLEAR_CLASS = 'url-clear';
const URL_CLEAR_PAIR_CLASS = 'url-clear-pair';
const URL_PREVIEWS_FIRST_CLASS = 'url-previews-first';
const URL_PREVIEWS_THUMB_CLASS = 'url-previews-thumb';

/**
 * Derive the card's structural classes from its current DOM (rather than CSS
 * `:has()` selectors, which invalidate upward across every card).
 *
 * Runs at render time and again after every in-place content update, so every
 * class stays truthful when properties, previews, the header, the title or the
 * URL icon come and go. `toggle(name, condition)` throughout — the function must
 * be idempotent and must clear a class as readily as it sets one.
 *
 * `bodyEl` is nullable only for cards whose body never existed; callers that
 * have a card in hand must look it up rather than pass `null`, or
 * `has-body-content` goes stale and the body stays `display: none`. The card's
 * `.card-lead`, when it has one, is looked up here.
 */
export function syncStructuralClasses(
  cardEl: HTMLElement,
  bodyEl: HTMLElement | null
): void {
  // has-body-content: the body, or the lead above the title, has visible properties or previews.
  // Drives display:none on an empty one (prevents a gap beside the title area).
  const leadEl = cardEl.querySelector<HTMLElement>('.card-lead');
  for (const containerEl of [leadEl, bodyEl]) {
    containerEl?.classList.toggle(
      'has-body-content',
      !!containerEl.querySelector(VISIBLE_BODY_SELECTOR)
    );
  }
  // has-card-content: card-level flag for cover padding CSS rules.
  cardEl.classList.toggle(
    'has-card-content',
    !!cardEl.querySelector(VISIBLE_BODY_SELECTOR)
  );
  // The body's only: a lead's bottom rows sit above the title, away from the card's bottom, which is what the readers align.
  cardEl.classList.toggle(
    'has-properties-bottom',
    !!cardEl.querySelector('.card-body > .card-properties-bottom')
  );
  // Gates the URL clearance rules in card/_url-button.scss, and the cover-only arm that keeps the glyph white over the cover.
  // Derived from the DOM rather than from hasValidUrl, so it tracks the icon updateUrlButton adds and removes in place.
  const urlIcon = cardEl.querySelector<HTMLElement>(URL_ICON_SELECTOR);
  cardEl.classList.toggle('has-url-icon', !!urlIcon);
  // A title, a subtitle or a Top marker row: what a cover-only card's padding reset and the URL button's over-cover look must not apply to.
  cardEl.classList.toggle(
    'has-title-block',
    !!cardEl.querySelector('.card-title-block')
  );
  // Distinct from has-title-block, which a marker-only card also sets: the
  // promoted marker row's block-end padding must follow the title element itself.
  // A marker-only card has no title under its row; a card whose glyph is promoted
  // above a title still has one, so the two classes are independent rather than
  // opposed.
  cardEl.classList.toggle('has-title', !!cardEl.querySelector('.card-title'));
  // The card carries a promoted marker row at all — which is what the gutter arms
  // need: reserving inline padding on the view would give every icon-less card a
  // phantom gutter, and narrowing it back with :has() is banned at card scale.
  // Says nothing about WHERE the row hangs; the container's position class decides
  // which arms read this, so Top sets it and reads nothing from it.
  const markerRowEl = cardEl.querySelector<HTMLElement>('.card-title-markers');
  cardEl.classList.toggle('has-promoted-markers', !!markerRowEl);
  const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
  syncUrlClearanceMarks(cardEl, contentEl, !!urlIcon);
}

/**
 * Mark the card's first visible element for the room the stylesheet reserves beside the pinned URL button, so no first row, preview or title runs under it.
 *
 * Structure only: no layout read and no layout class read. The stylesheet decides from the layout classes it already reads (`compact-mode`, `thumbnail-stack`) what the mark reserves, so a layout change needs no resync — marks chosen from layout classes went stale on the five `compact-mode` writers, which re-render nothing. Marking one element, not a container, is what a pure-selector clearance could not do: it padded a hidden placeholder and whole containers (every row narrowed, a title under a lead narrowed, a stacked thumbnail shrunk to 52px).
 *
 * The candidates, first in DOM order: the Top marker row a lead puts first in `.card-content`, or the title area; the first row or pair of a lead's or a body's first property container, where that container shows at all (`has-body-content`); a `.card-previews` that shows (not `thumbnail-placeholder-only`). The marker row, the title area and a row take `url-clear`, a pair `url-clear-pair`, and previews mark the card `url-previews-first`, plus `url-previews-thumb` when their host holds a thumbnail, and their text wrapper `url-clear`.
 */
function syncUrlClearanceMarks(
  cardEl: HTMLElement,
  contentEl: HTMLElement | null,
  hasUrlIcon: boolean
): void {
  for (const cls of [URL_CLEAR_CLASS, URL_CLEAR_PAIR_CLASS]) {
    for (const el of cardEl.querySelectorAll(`.${cls}`)) {
      el.classList.remove(cls);
    }
  }
  cardEl.classList.remove(URL_PREVIEWS_FIRST_CLASS, URL_PREVIEWS_THUMB_CLASS);
  if (!hasUrlIcon || !contentEl) return;

  for (const sectionEl of contentEl.children) {
    if (
      sectionEl.classList.contains('card-title-area') ||
      // Only a Top row, which ensureMarkerRow puts first; a Left row is appended after the body and sits out of flow in the gutter, away from the button
      (sectionEl.classList.contains('card-title-markers') &&
        !sectionEl.previousElementSibling)
    ) {
      sectionEl.classList.add(URL_CLEAR_CLASS);
      return;
    }
    const isContainer =
      sectionEl.classList.contains('card-lead') ||
      sectionEl.classList.contains('card-body');
    if (!isContainer || !sectionEl.classList.contains('has-body-content')) {
      continue;
    }
    for (const childEl of sectionEl.children) {
      const { classList } = childEl;
      if (
        classList.contains('card-properties-top') ||
        classList.contains('card-properties-bottom')
      ) {
        const rowEl = childEl.firstElementChild;
        if (!rowEl) continue;
        rowEl.classList.add(
          rowEl.classList.contains('property-pair')
            ? URL_CLEAR_PAIR_CLASS
            : URL_CLEAR_CLASS
        );
        return;
      }
      // Thumbnail placeholders never show, so a box holding only one is not the card's first visible element
      if (
        classList.contains('card-previews') &&
        !classList.contains('thumbnail-placeholder-only')
      ) {
        cardEl.classList.add(URL_PREVIEWS_FIRST_CLASS);
        // The host, not the box: a stacked thumbnail is the box's sibling
        if (sectionEl.querySelector('.card-thumbnail')) {
          cardEl.classList.add(URL_PREVIEWS_THUMB_CLASS);
        }
        childEl
          .querySelector('.card-text-preview-wrapper')
          ?.classList.add(URL_CLEAR_CLASS);
        return;
      }
    }
  }
}

/** `syncStructuralClasses` for a card whose DOM changed after its render — a failed image's placeholder swap, an added or removed URL button, an in-place content update, a property reorder — looking up the body it reads. */
export function resyncCardStructure(cardEl: HTMLElement): void {
  syncStructuralClasses(
    cardEl,
    cardEl.querySelector<HTMLElement>('.card-body')
  );
}

/**
 * Insert an empty `.card-title-area` as the first child of `.card-content`.
 *
 * Needed when a `Top` marker row appears on a card that rendered without a title
 * area — the case whenever the Title property is unset, since `readBasesSettings`
 * then blanks the subtitle property too and `createTitleArea` has nothing to
 * render. Such a card has no `.card-lead` either (no title cuts its rows), so the
 * first child is the right place. `ensureMarkerRow` adds the block the row goes in.
 *
 * Returns null when the card has no `.card-content`. Unreachable in practice —
 * every card renders one unconditionally — so this is defense, not a live case.
 */
function prependTitleArea(cardEl: HTMLElement): HTMLElement | null {
  const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
  if (!contentEl) return null;
  const titleAreaEl = contentEl.createDiv('card-title-area');
  contentEl.prepend(titleAreaEl);
  return titleAreaEl;
}

/** What a card's title icon slot draws. Every kind shares the one `.card-title-icon` span, and all but the two runs its square box: a run is the Icon property's whole text at Top or Title, as wide as it draws, and an `htmlRun` an html value's formatted text there. */
type TitleGlyph =
  | { kind: 'lucide'; id: string }
  | { kind: 'emoji'; value: string }
  | { kind: 'symbol'; value: string }
  | { kind: 'run'; value: string }
  | { kind: 'htmlRun'; value: string }
  | { kind: 'color'; value: string }
  | { kind: 'image'; src: string };

/** The glyph a card's icon slot draws now at `position`, the resolved one: the Icon property's image (its reference resolved through the vault at this draw), text, html value, color or Lucide id, else nothing. CardData holds at most one of the five; an image reference naming no file draws nothing. */
function resolveTitleGlyph(
  card: CardData,
  app: App,
  position: ResolvedSettings['iconPosition']
): TitleGlyph | null {
  if (card.iconImage) {
    const src = resolveInlineImageSrc(card.iconImage, card.path, app);
    if (src) return { kind: 'image', src };
  }
  if (card.iconText) return resolveTextGlyph(card.iconText, position);
  if (card.iconHtml) return resolveHtmlGlyph(card.iconHtml, position);
  if (card.iconSwatch) return { kind: 'color', value: card.iconSwatch };
  if (card.icon) return { kind: 'lucide', id: card.icon };
  return null;
}

/**
 * What an Icon property text value draws at `position`: the whole text at Top and Title, and its first glyph at Left.
 *
 * Top is a row of its own above the title, with the card's width to spare, and Title sits in the title's first line, capped by the stylesheet to part of its width, so `★★★` stays `★★★` at both. Left is a gutter one glyph wide, so it holds a single glyph. A value that is one glyph draws as that glyph wherever it lands, so a lone `🎉` keeps its calibrated svg at Top and Title too. Takes the resolved position, not the stored setting: a titleless card stored at Title draws at Top.
 */
function resolveTextGlyph(
  iconText: GlyphText,
  position: ResolvedSettings['iconPosition']
): TitleGlyph {
  if (position !== 'left' && iconText.text !== iconText.lead.text) {
    return { kind: 'run', value: iconText.text };
  }
  return { kind: iconText.lead.kind, value: iconText.lead.text };
}

/** What an Icon property html value draws at `position`: its formatted text, without media, at Top and Title, and its text's first glyph at Left, as a text value does. The resolver gives the icon slot only an html value with text, so the glyph is there; a value without one draws nothing. */
function resolveHtmlGlyph(
  html: string,
  position: ResolvedSettings['iconPosition']
): TitleGlyph | null {
  if (position !== 'left') return { kind: 'htmlRun', value: html };
  const lead = leadGlyph(analyzeHtmlValue(html).text);
  return lead ? { kind: lead.kind, value: lead.text } : null;
}

/** The `data-glyph` key naming what a slot holds, so a redraw of the same glyph is skipped. */
function titleGlyphKey(glyph: TitleGlyph): string {
  switch (glyph.kind) {
    case 'lucide':
      return `lucide:${glyph.id}`;
    case 'emoji':
      return `emoji:${glyph.value}`;
    case 'symbol':
      return `symbol:${glyph.value}`;
    case 'run':
      return `run:${glyph.value}`;
    case 'htmlRun':
      return `html:${glyph.value}`;
    case 'color':
      return `color:${glyph.value}`;
    case 'image':
      return `image:${glyph.src}`;
  }
}

/** Append a filled circle of `color` to `parent`: a 24-unit grid, as Lucide's, with the circle filling it edge to edge, so the swatch takes the whole slot as an emoji or an image does, rather than a Lucide icon's 20-unit live area, and the CSS that sizes every slot svg sizes it. */
function appendColorSwatch(parent: HTMLElement, color: string): void {
  const svg = parent.createSvg('svg', {
    cls: 'dynamic-views-icon-swatch',
    attr: { viewBox: '0 0 24 24' },
  });
  // A per-card value, as the image property's color fill writes its own
  svg.style.setProperty('--dynamic-views-icon-swatch-color', color);
  svg.createSvg('circle', { attr: { cx: 12, cy: 12, r: 12 } });
}

/** Remove `el`, stripping every img under it first: a detached img keeps downloading to completion. */
function removeReleasingImages(el: Element): void {
  releaseCardImages(el);
  el.remove();
}

/** Write `glyph` into `iconEl` unless its `data-glyph` key already names it. Replaces the content on any change, so no kind ever inherits another's children. */
function fillTitleGlyph(
  iconEl: HTMLElement,
  glyph: TitleGlyph,
  app: App,
  onImageError: () => void,
  signal?: AbortSignal
): void {
  // Ahead of the key test: the slot span is reused when the glyph changes kind, and the stylesheet caps a run's width at Title by this class
  iconEl.classList.toggle(
    'is-run',
    glyph.kind === 'run' || glyph.kind === 'htmlRun'
  );
  const key = titleGlyphKey(glyph);
  if (iconEl.dataset.glyph === key) return;
  // A detached img keeps downloading to completion, so the outgoing one is released before it leaves.
  releaseCardImages(iconEl);
  // Real setIcon removes only the first child, so emptying first is what keeps one kind from inheriting another's children.
  iconEl.empty();
  iconEl.dataset.glyph = key;
  switch (glyph.kind) {
    case 'lucide':
      setIcon(iconEl, glyph.id);
      break;
    case 'emoji':
      appendEmojiGlyph(iconEl, glyph.value);
      break;
    case 'symbol':
      appendSymbolGlyph(iconEl, glyph.value);
      break;
    case 'run':
      appendGlyphRun(iconEl, (run) => run.setText(glyph.value));
      break;
    case 'htmlRun':
      appendGlyphRun(iconEl, (run) =>
        renderHtmlValue(run, glyph.value, app, { media: false })
      );
      break;
    case 'color':
      appendColorSwatch(iconEl, glyph.value);
      break;
    case 'image': {
      const img = appendImage(iconEl, glyph.src, {
        attr: { alt: '', draggable: 'false' },
      });
      img.addEventListener(
        'error',
        () => {
          // Clearing a src fires error too, and a card already torn down has no slot to redraw.
          if (!img.isConnected || isClearedImageSrc(img)) return;
          onImageError();
        },
        { once: true, signal }
      );
      break;
    }
  }
}

/**
 * Append the title's leading markers to `parent`: the glyph, then the extension
 * badge.
 *
 * The caller resolves the glyph through `resolvePromotedMarkers`. Every kind —
 * Lucide icon, emoji, symbol, text or html run, color or image — draws into the one
 * `.card-title-icon` span, so the emoji is not an element of its own and
 * there is never a second glyph to gate.
 *
 * Shared by the title's two build sites and by the promoted marker slot, so all
 * three carry the same elements in the same order. Setting-agnostic on purpose:
 * it builds the badge whether Show file type badge is on or off, and CSS decides
 * whether it shows.
 *
 * A `null` glyph is what splits the two markers apart when the glyph is promoted:
 * the row takes the glyph and no badge, and the title keeps its extension badge
 * and no glyph. The badge never promotes — a text badge annotating a filename
 * reads as debris on a row of its own.
 */
function appendTitleMarkers(
  parent: HTMLElement,
  glyph: TitleGlyph | null,
  extInfo: { ext: string } | null,
  app: App,
  onImageError: () => void,
  signal: AbortSignal
): void {
  if (glyph) {
    fillTitleGlyph(
      parent.createSpan({ cls: 'card-title-icon' }),
      glyph,
      app,
      onImageError,
      signal
    );
  }
  if (extInfo) {
    parent.createSpan({
      cls: 'card-title-ext',
      attr: { 'data-ext': extInfo.ext.slice(1) },
    });
  }
}

/**
 * The position a card's glyph actually takes, which is the stored one except when
 * the card cannot honor it.
 *
 * `Title` is the only value with a precondition: it needs a title to sit beside.
 * A titleless card falls back to `Top`, the default and the position `Title` most
 * resembles — the alternative is a glyph that renders nowhere. The other two name
 * a side of the card and are meaningful with or without a title, which is why the
 * setting's row is not hidden on a titleless view.
 *
 * The one authority for that fallback. The container's position class, the
 * marker row's ancestry and whether a text value draws whole all derive from
 * this, so none can describe a placement another did not take.
 */
function resolveIconPosition(
  iconPosition: ResolvedSettings['iconPosition'],
  hasTitle: boolean
): ResolvedSettings['iconPosition'] {
  return iconPosition === 'title' && !hasTitle ? 'top' : iconPosition;
}

/**
 * The position a card's glyph resolved to, the glyph it draws there, and whether
 * it promotes out of the title line into a row of its own. WHERE that row then
 * hangs is `ensureMarkerRow`'s business, not this function's.
 *
 * One authority for the render path and the in-place update path, so the two
 * cannot disagree about whether the row exists, or about what it draws.
 *
 * The position comes first because the glyph depends on it: a text or html
 * value draws whole at Top and Title and as its first glyph at Left
 * (`resolveTextGlyph`, `resolveHtmlGlyph`).
 *
 * Every position but `Title` promotes, and `Title` on a titleless card has already
 * become `Top` by the time the test runs — so the single comparison below covers
 * both ways in.
 *
 * Only the Icon property glyph promotes. The extension badge annotates a filename
 * and stays beside the title, which is why no `extInfo` comes back. That also
 * keeps a card whose only marker is the badge out of the promoted path entirely,
 * so it can never hold a row that Show file type badge, when off, then hides.
 *
 * Tests the resolved glyph, not the card: an image reference naming no file
 * resolves to nothing, so it never builds an empty row.
 */
function resolvePromotedMarkers(
  card: CardData,
  app: App,
  hasTitle: boolean,
  settings: Pick<ResolvedSettings, 'iconPosition'>
): {
  glyph: TitleGlyph | null;
  show: boolean;
  position: ResolvedSettings['iconPosition'];
} {
  const position = resolveIconPosition(settings.iconPosition, hasTitle);
  const glyph = resolveTitleGlyph(card, app, position);
  return {
    glyph,
    position,
    show: position !== 'title' && !!glyph,
  };
}

/**
 * The card's promoted marker row, built if it does not exist yet.
 *
 * The one authority for which parent the row hangs off, so the render path and
 * the in-place update path cannot place it differently.
 *
 * `Left` is taken out of flow by the CSS and pinned against `.card-content`, the box whose top the card's first text shares (see the host comment in card/_title-area.scss). The row is appended, so `.card-body` stays `.card-content`'s first child on a titleless card, which the stylesheet's bottom-row rule keys on.
 *
 * `Top` on a card with a `.card-lead` hangs on `.card-content` right before the lead: nothing on the text side may sit above the Top glyph, and the lead precedes the title area, so no row inside the title area can rise above it. The row's block-end padding there gives up the `--size-2-3` gap that follows it (card/_title-area.scss). An existing row is moved there too, so the row is ahead of the lead whatever path built it.
 *
 * `Top` on any other card stays inside `.card-title-block`, where its spacing was tuned against a container that declares no gap. It prepends at two levels — first child of the block so the glyph renders above the title rather than under it, and the block first in the title area. `prependTitleArea` creates unconditionally — the reuse lives in the `??` at the call site.
 *
 * Returns null only when the card has no `.card-content` to hang the row off.
 */
function ensureMarkerRow(
  cardEl: HTMLElement,
  iconPosition: ResolvedSettings['iconPosition']
): HTMLElement | null {
  const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
  if (!contentEl) return null;
  const existing = cardEl.querySelector<HTMLElement>('.card-title-markers');
  // `title` reaches here only on a titleless card, which has no title line to
  // sit in and so takes the stacked position's ancestry.
  const stacked = iconPosition === 'top' || iconPosition === 'title';
  if (!stacked)
    return existing ?? contentEl.createDiv({ cls: 'card-title-markers' });
  // The lead's element, not whether it shows: a lead whose rows all collapse is display: none, and the row keeps its place for the update that shows them, the spacing being the same either way.
  const leadEl = contentEl.querySelector<HTMLElement>(':scope > .card-lead');
  if (leadEl) {
    const rowEl =
      existing ?? contentEl.createDiv({ cls: 'card-title-markers' });
    if (rowEl.nextElementSibling !== leadEl)
      contentEl.insertBefore(rowEl, leadEl);
    return rowEl;
  }
  if (existing) return existing;
  const titleAreaEl =
    cardEl.querySelector<HTMLElement>('.card-title-area') ??
    prependTitleArea(cardEl);
  if (!titleAreaEl) return null;
  const blockEl =
    titleAreaEl.querySelector<HTMLElement>('.card-title-block') ??
    titleAreaEl.createDiv({ cls: 'card-title-block', prepend: true });
  return blockEl.createDiv({ cls: 'card-title-markers', prepend: true });
}

/**
 * Property ids whose text is already rendered elsewhere on the card, and so must
 * not also appear as a property row.
 *
 * Membership rule: the card already prints this property's own text somewhere
 * other than a property row — the title and subtitle as the card's heading, the
 * text preview as prose. These three are the text roles, the only settings
 * gated on the view displaying their property. Membership is unconditional —
 * setting one declares the property's role, so the row is dropped whether or
 * not the value actually renders. Making it conditional on the other rendering
 * having failed would tie the row's presence to async load state and change
 * card height after render, which is layout shift for a corner case.
 *
 * The image, icon and URL properties are deliberately NOT members: each picker
 * accepts any property, displayed or not, so the Properties menu alone decides
 * whether that property also shows as a row — a property in the view's order
 * shows as a row and also drives the image, glyph or URL button.
 *
 * The subtitle needs no title test of its own: `readBasesSettings` blanks it
 * whenever the title is empty, so an inert subtitle never reaches here.
 *
 * Ids are compared against `CardData.properties[].name`, which comes straight from
 * `config.getOrder()` — so both sides are the qualified form (`note.title`), never
 * the bare one.
 */
export function getPropertiesRenderedElsewhere(
  settings: Pick<
    ResolvedSettings,
    'titleProperty' | 'subtitleProperty' | 'textPreviewProperty'
  >
): Set<string> {
  const excluded = new Set<string>();
  if (settings.titleProperty) excluded.add(settings.titleProperty);
  if (settings.subtitleProperty) excluded.add(settings.subtitleProperty);
  if (settings.textPreviewProperty) excluded.add(settings.textPreviewProperty);
  return excluded;
}

/** The text preview property's index in the card's rows, or -1 when none is set or the rows do not hold it: where the rows split above and below the text preview. */
function textPreviewIndexOf(
  card: CardData,
  settings: Pick<ResolvedSettings, 'textPreviewProperty'>
): number {
  return settings.textPreviewProperty
    ? card.properties.findIndex((p) => p.name === settings.textPreviewProperty)
    : -1;
}

/**
 * Whether a card gets a `.card-lead` above its title: the title cuts its rows (`card.titleRow` above 0) and something above the cut would draw — a row the card does not show elsewhere, or the text preview.
 *
 * Collapsed rows still count: the hide-empty and hide-missing decisions follow the values, which an in-place update changes without re-rendering, and a lead with nothing visible is hidden by the stylesheet (`has-body-content`).
 */
function leadNeeded(
  card: CardData,
  settings: Pick<ResolvedSettings, 'textPreviewProperty'>,
  context: Pick<CardRenderContext, 'renderedElsewhere'>
): boolean {
  const titleRow = card.titleRow;
  if (titleRow <= 0) return false;
  for (let i = 0; i < titleRow && i < card.properties.length; i++) {
    const { name } = card.properties[i];
    if (name && !context.renderedElsewhere.has(name)) return true;
  }
  const previewIndex = textPreviewIndexOf(card, settings);
  return previewIndex >= 0 && previewIndex < titleRow;
}

/** The element `.card-previews` is built in: the lead when the text preview property sits above the title, the body otherwise. A thumbnail with no text preview property stays in the body. */
function previewsHostFor(
  leadEl: HTMLElement | null,
  bodyEl: HTMLElement,
  titleRow: number,
  textPreviewIndex: number
): HTMLElement {
  return leadEl && textPreviewIndex >= 0 && textPreviewIndex < titleRow
    ? leadEl
    : bodyEl;
}

/** What the card size observer needs to re-derive one card's size-dependent state. Captured at render time, because a delivery hands the observer nothing but the card element. */
interface CardSizeState {
  /** The card's render signal, aborted when the card is torn down. */
  signal: AbortSignal;
  /** The thumbnail whose width decides stacking — null when the format and position never stack. */
  thumbnailEl: HTMLElement | null;
  previewsEl: HTMLElement | null;
  /** The previews' host, `.card-lead` when the text preview sits above the title and `.card-body` otherwise (`previewsHostFor()`): stacking moves the thumbnail out of `.card-previews` into it. */
  hostEl: HTMLElement;
  /** Whether stacking may move the thumbnail. Only with a text preview beside it — without one, `.card-previews` would be left empty. */
  canMoveThumbnail: boolean;
  /** Whether the thumbnail currently sits in the previews' host rather than in `.card-previews`. */
  isStacked: boolean;
  /** The card size the last poster clip ran at, so a delivery at an unchanged size skips the clip. */
  lastClipWidth: number;
  lastClipHeight: number;
  /** The border-box inline size the last delivery for this card reported, hidden or not, null before the first — compared only with the next delivery's, as offsetWidth is rounded. */
  lastObservedInlineSize: number | null;
  /** The thumbnail's width at the card's last visible delivery, null before one. The width is the view's thumbnail size, not a function of card width, so it holds while the card is content-hidden, where reading it would force layout of a subtree the browser skipped. Except across a thumbnail size change, which applies without a re-render: a card that sits one out hidden keeps the old width until its next visible delivery. */
  lastThumbnailWidth: number | null;
}

/** What every card in one render reads identically, derived once per render rather than once per card — a settings copy per subtitle, list parses and body-class reads per card, and media queries per card add up across a large view. */
interface CardRenderContext {
  readonly settings: ResolvedSettings;
  readonly doc: Document;
  /** `invertPairingForProperty`, parsed for O(1) lookup. */
  readonly invertPairingSet: Set<string>;
  /** The properties whose rows a card drops because it shows them elsewhere. */
  readonly renderedElsewhere: Set<string>;
  /** The settings a subtitle renders with — property names never show on one. */
  readonly subtitleSettings: ResolvedSettings;
  readonly hideMissing: boolean;
  readonly hideEmptyMode: HideEmptyMode;
  /** The separator between list items, with a cleared setting read as the default. */
  readonly listSeparator: string;
  /** `canHoverInput()` — whether card hover intent and hover-intent preloading are wired at all. */
  readonly canHoverInput: boolean;
  /** `canHover()` — gates the title's precise hover, and whether a Slide cover's wheel gestures wait for hover intent. */
  readonly canHover: boolean;
  /** `canPrimaryHover()` — whether a poster with interact-to-show-details waits for hover intent before it reveals. */
  readonly canPrimaryHover: boolean;
  /** `computeInvertPairs()` output and the drawn rows' names and the cuts, as property indices, it was computed for. */
  invertPairs: {
    names: readonly string[];
    cuts: readonly number[];
    pairs: Map<number, number>;
  } | null;
  /** `--anim-duration-moderate` in ms, or undefined when unset or not positive so the navigators fall back to their own default. Null until the first multi-image surface reads it. */
  animDurationModerate: number | undefined | null;
}

/** Read `--anim-duration-moderate` from a connected element. A card built into Masonry's detached scratch parent has no computed style to read, so its document's body stands in: Obsidian declares the duration on body, and every card inherits it from there. */
function readAnimDurationModerate(el: HTMLElement): number | undefined {
  const source = el.isConnected ? el : el.ownerDocument.body;
  const duration = parseCssTimeMs(
    getOwnerWindow(source)
      .getComputedStyle(source)
      .getPropertyValue('--anim-duration-moderate')
  );
  return duration !== null && duration > 0 ? duration : undefined;
}

/** The render's `--anim-duration-moderate`, read from the first multi-image surface that asks — one computed-style read per render rather than one per scrubbable image. */
function animDurationFor(
  context: CardRenderContext,
  el: HTMLElement
): number | undefined {
  if (context.animDurationModerate === null) {
    context.animDurationModerate = readAnimDurationModerate(el);
  }
  return context.animDurationModerate;
}

/** The multi-image glyph in a surface's corner: a cover's icon, or a thumbnail's indicator, which share one look (`styles/card/_multi-image.scss`). */
function createMultiImageIcon(
  parentEl: HTMLElement,
  cls: 'multi-image-icon' | 'thumbnail-indicator'
): void {
  setIcon(parentEl.createDiv(cls), 'lucide-copy');
}

/** A property row `renderProperties` draws: the card's property, its 1-based place in the view's full property list (`fieldIndex`, the `property-{K}` class), and its 0-based index there (`originalIndex`, which the pairing cuts compare against). */
type VisibleProperty = CardData['properties'][number] & {
  fieldIndex: number;
  originalIndex: number;
};

/**
 * `computeInvertPairs()` over the rows a card actually draws, keyed by their positions among those rows. Reused while the drawn names and the cuts match the ones last computed — every card in a render normally carries the same row list.
 * @param cuts - Property indices (`originalIndex`) no pair may cross, each mapped here to the number of drawn rows before it
 */
function invertPairsFor(
  context: CardRenderContext,
  visibleProps: ReadonlyArray<{ name: string; originalIndex: number }>,
  cuts: readonly number[]
): Map<number, number> {
  const cached = context.invertPairs;
  if (
    cached &&
    cached.cuts.length === cuts.length &&
    cached.cuts.every((cut, i) => cut === cuts[i]) &&
    cached.names.length === visibleProps.length &&
    cached.names.every((name, i) => name === visibleProps[i].name)
  ) {
    return cached.pairs;
  }
  const names = visibleProps.map((prop) => prop.name);
  const visibleCuts = cuts.map(
    (cut) => visibleProps.filter((prop) => prop.originalIndex < cut).length
  );
  const pairs = computeInvertPairs(
    names,
    context.invertPairingSet,
    visibleCuts
  );
  context.invertPairs = { names, cuts, pairs };
  return pairs;
}

/** Where `renderPropertyContent` puts a value: a property row, or the card subtitle. */
type PropertyContentRole = 'row' | 'subtitle';

/**
 * Wire `onOpen` to the presses that open what `el` opens: a primary click, and a middle click, which browsers fire as auxclick rather than click. Obsidian's own Cards view wires its cards the same way (`onClickEvent` plus a middle mousedown guard), and `Keymap.isModEvent` reads a middle-button event as `'tab'`, so `onOpen` resolves a new tab with no branch of its own. The middle mousedown is canceled so Windows and Linux do not start autoscroll.
 */
function addOpenPressListener(
  el: HTMLElement,
  onOpen: (e: MouseEvent) => void,
  signal?: AbortSignal
): void {
  el.addEventListener('click', onOpen, { signal });
  // auxclick also fires for the secondary button, which belongs to the context menu
  el.addEventListener(
    'auxclick',
    (e) => {
      if (e.button === 1) onOpen(e);
    },
    { signal }
  );
  el.addEventListener(
    'mousedown',
    (e) => {
      if (e.button === 1) e.preventDefault();
    },
    { signal }
  );
}

/** The tags a tag property shows, or null for any other property. `file.tags` and `file tags` include tags written in the note body; `tags` and `note.tags` only the properties' own. */
function resolveTagList(propertyName: string, card: CardData): string[] | null {
  if (!isTagProperty(propertyName)) return null;
  return isFileProperty(propertyName) ? card.tags : card.yamlTags;
}

/**
 * Build the array-value list DOM — `span.list-wrapper` > (span > span.list-item
 * + span.list-separator) — shared by the array-valued property branch and the
 * subtitle tag branch below. The two differ only in how an item's text is
 * filled (links for an array value, plain text for a tag), which is why
 * `fillItem` is a callback rather than the loop being duplicated.
 * @param separator - The render context's list separator
 * @param fillItem - Fills one item, returning true when it drew a picture (an `image()` or `icon()` value) rather than text
 */
function renderListItems(
  parent: HTMLElement,
  items: readonly string[],
  separator: string,
  fillItem: (itemEl: HTMLElement, item: string) => boolean
): void {
  const listWrapper = parent.createSpan('list-wrapper');
  // Every item is filled before any separator is placed: whether one follows an item depends on what the next item drew
  const entries = items.map((item) => {
    const entryEl = listWrapper.createSpan();
    const drewPicture = fillItem(
      entryEl.createSpan({ cls: 'list-item' }),
      item
    );
    return { entryEl, drewPicture };
  });
  entries.forEach(({ entryEl, drewPicture }, idx) => {
    const next = entries[idx + 1];
    if (!next) return;
    if (drewPicture || next.drewPicture) {
      // No separator character on either side of a picture, where punctuation reads oddly; a formula that wants one puts it in the list as a text item. The stylesheet spaces the pair by this class, and a picture that later fails and becomes text keeps the gap.
      entryEl.addClass('list-entry-picture-gap');
    } else {
      entryEl.createSpan({ cls: 'list-separator', text: separator });
    }
  });
}

/** Drains `queue` into the cards a pass can measure now: detached cards drop, and cards in a hidden tab move to `whileHidden`. A hidden tab's pane measures zero and the gradient pass records nothing for zero-width fields. A content-hidden card is not zero wide (measured), so it stays in the batch, and the gradient pass records it for its reveal. */
function takeMeasurableCards(
  queue: Set<HTMLElement>,
  whileHidden: Set<HTMLElement>
): HTMLElement[] {
  const batch: HTMLElement[] = [];
  for (const cardEl of queue) {
    if (!cardEl.isConnected) continue;
    if (cardEl.clientWidth === 0) {
      whileHidden.add(cardEl);
    } else {
      batch.push(cardEl);
    }
  }
  queue.clear();
  return batch;
}

/** Moves the connected cards of `from` into `to`, and empties `from`. */
function moveConnectedCards(
  from: Set<HTMLElement>,
  to: Set<HTMLElement>
): void {
  for (const cardEl of from) {
    if (cardEl.isConnected) to.add(cardEl);
  }
  from.clear();
}

export class SharedCardRenderer {
  /** One observer for every card this renderer renders, so a resize delivers every card in one callback and their pairs and clips batch together. */
  private cardSizeObserver: ResizeObserver | null = null;
  /** The window the observer was constructed from. A card from another window needs a new observer — one built in a different window never delivers for a popout's elements. */
  private cardSizeObserverWin: Window | null = null;
  private readonly cardSizeStates = new WeakMap<Element, CardSizeState>();
  private viewerHost: ViewerHost = createViewerHost();
  /** Every rendered card's controller, each dropped as its card unmounts: an aborted signal keeps every abort listener registered without `once`, and those reach the card's detached DOM. */
  private cardAbortControllers = new Set<AbortController>();
  private propertyRerenderController = new Map<HTMLElement, AbortController>();
  private subtitleRerenderController = new Map<HTMLElement, AbortController>();
  private urlButtonRerenderController = new Map<HTMLElement, AbortController>();
  private activeScope: Scope | null = null;
  private iconAlignmentMeasured = false;
  /** The current render's shared reads. Built by the first card, rebuilt when the settings object or document changes, and dropped by cleanup(), which every full render runs. */
  private renderContext: CardRenderContext | null = null;
  // Shared across all cards so Obsidian auto-dismisses the previous popover (including edit mode) when a new hover-link fires on the same parent, matching native Bases behavior.
  private hoverParent: HoverParent = { hoverPopover: null };

  /** Cards whose property rows changed width after render — a property image loaded, or failed and became text — awaiting one batched gradient pass. */
  private imageRowCards = new Set<HTMLElement>();
  /** Cards whose subtitle changed size after render, awaiting one batched poster clip or fade update. */
  private imageSubtitleCards = new Set<HTMLElement>();
  /** Row cards a flush found in a hidden tab, held for `refreshImageChangesWhileHidden()`. */
  private rowCardsWhileHidden = new Set<HTMLElement>();
  /** Subtitle cards a flush found in a hidden tab, held for `refreshImageChangesWhileHidden()`. */
  private subtitleCardsWhileHidden = new Set<HTMLElement>();
  /** Cards whose parked picture was proven and returned to them, or whose Icon property image failed and left the slot, awaiting one batched unpark pass. */
  private unparkedCards = new Set<HTMLElement>();
  /** Unparked cards a flush found in a hidden tab, held for `refreshImageChangesWhileHidden()`: a card proven there measures zero geometry, so its clamp would count every paragraph as one line and its poster clip would measure nothing (measured: card `clientWidth` 0, paragraph `offsetHeight` 0). */
  private unparkedCardsWhileHidden = new Set<HTMLElement>();
  private imageChangeFrameId: number | null = null;
  /** The window that issued `imageChangeFrameId`: a frame id cancels only on its own window. */
  private imageChangeFrameWin: OwnerWindow | null = null;

  /** Set while a Mod+Arrow run is in progress. Mod+Arrow opens a file on every press, so the pointer is left parked over a card the ring has long since passed — and with Obsidian's page preview set to require Mod, holding it is itself the gesture that summons a preview there. Previews stay suppressed until the modifier comes back up, which is the only signal that the run is over: the arrow presses cannot say whether another is coming. */
  private modNavSuppressesPreview = false;

  /** Released on the owner window rather than the card: the modifier can come up after focus has moved into the file that was just opened, and a listener on a card would never see it. Registered once per run and torn down with it, so no listener outlives the suppression it clears. */
  private modReleaseCleanup: (() => void) | null = null;

  /** Counts the opens Mod+Arrow starts, so only the newest open's completion hands focus back to its card. */
  private navigateOpenGeneration = 0;

  /** The poster card whose hover intent last activated, so the next one clears its reveal without searching the view. Drag and the image viewer also drop the class, so this can name a card that no longer carries it; removing it again is harmless. */
  private posterHoverCard: HTMLElement | null = null;

  /** The card carrying this view's one tab stop (tabindex 0). Moved on every card focus, and by the view onto the card Tab should land on wherever the pane's visible cards settle. */
  private tabStopCard: HTMLElement | null = null;
  /** The note whose card last left the view carrying the stop, so its own card takes the stop back when it mounts again, as when an in-place update or a column change rebuilds it; null once the stop has moved anywhere else. */
  private tabStopHandOffPath: string | null = null;

  /** Make `cardEl` the view's one tab stop, taking the stop off the card that had it. Public for the view, which places the stop where Tab lands without scrolling the pane. */
  public moveTabStop(cardEl: HTMLElement): void {
    // The view re-picks the same card at most scroll idles, render ends and Tab presses: nothing to rewrite
    if (this.tabStopCard === cardEl) {
      this.tabStopHandOffPath = null;
      return;
    }
    if (this.tabStopCard) {
      this.tabStopCard.tabIndex = -1;
      setCardControlsTabbable(this.tabStopCard, false);
    }
    cardEl.tabIndex = 0;
    setCardControlsTabbable(cardEl, true);
    this.tabStopCard = cardEl;
    this.tabStopHandOffPath = null;
  }

  /** Pass the tab stop from `cardEl`, leaving the view, to the card in the next slot, else to the first card still mounted in `container`, so Tab can always enter the view. Either can sit well above the pane, so the view moves the stop into the pane once scrolling idles, through moveTabStop. */
  private handOffTabStop(
    cardEl: HTMLElement,
    container: HTMLElement | null
  ): void {
    this.tabStopCard = null;
    // The next slot's card first: the mounted window is contiguous, so when the window's first card scrolls away its neighbor is the new first, and the query below would walk every placeholder slot above it
    const neighbor = cardEl.parentElement?.nextElementSibling
      ?.firstElementChild as HTMLElement | null | undefined;
    // Matching tabindex -1 passes over the departing card, the only one carrying 0, on the unmount paths that clean a card up before detaching it
    const next = neighbor?.classList.contains('card')
      ? neighbor
      : container?.querySelector<HTMLElement>('.card[tabindex="-1"]');
    if (next) this.moveTabStop(next);
    // After the move, which clears it
    this.tabStopHandOffPath = cardEl.dataset.path ?? null;
  }

  /** The press that STARTS navigation from a hovered card, with no card focused yet. `setupHoverKeyboardNavigation` swallows that event before the card's own keydown handler can see it, so everything the handler would have done for it has to happen here: the preview decision, and the Mod+Arrow open of the card focus lands on. Without the open, holding Mod through the first press focused a card and opened nothing — the file only appeared on the SECOND press, once the card handler was running. */
  public handleNavigationStart(e: KeyboardEvent, cardEl: HTMLElement): void {
    this.handleNavKeyPreview(e, cardEl);
    if (Keymap.isModEvent(e)) {
      void this.openWhileNavigating(cardEl);
    }
  }

  /** What an arrow press does to a live page preview, for EVERY path that starts or continues keyboard navigation. */
  private handleNavKeyPreview(e: KeyboardEvent, el: HTMLElement): void {
    if (Keymap.isModEvent(e)) {
      this.suppressPreviewUntilModRelease(el);
    } else {
      this.dismissHoverPreview();
    }
  }

  /** Suppresses page previews until Mod is released, and closes any already up. */
  private suppressPreviewUntilModRelease(el: HTMLElement): void {
    this.dismissHoverPreview();
    if (this.modNavSuppressesPreview) return;
    this.modNavSuppressesPreview = true;
    const win = getOwnerWindow(el);
    // Any keyup with neither modifier still down ends the run, so the release is caught whether the user lifts Meta or Control last. The window's `focus` covers the modifier being released while the window is NOT focused, where no keyup ever arrives — Cmd+Tab away and back. `blur` would seem the natural counterpart and is deliberately NOT used: the run itself opens a file on every press, which can move focus off this window, so blur fires DURING the gesture and released the suppression a few frames after it started.
    const release = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.metaKey || e.ctrlKey)) return;
      this.releaseModNavSuppression();
    };
    win.addEventListener('keyup', release);
    win.addEventListener('focus', release);
    this.modReleaseCleanup = () => {
      win.removeEventListener('keyup', release);
      win.removeEventListener('focus', release);
    };
  }

  private releaseModNavSuppression(): void {
    this.modNavSuppressesPreview = false;
    this.modReleaseCleanup?.();
    this.modReleaseCleanup = null;
  }

  /** The one gate every in-card `hover-link` trigger passes through. */
  private fireHoverLinkForCard(payload: {
    event: MouseEvent;
    targetEl: HTMLElement;
    linktext: string;
    sourcePath: string;
  }): void {
    if (this.modNavSuppressesPreview) return;
    this.app.workspace.trigger('hover-link', {
      event: payload.event,
      source: 'bases',
      hoverParent: this.hoverParent,
      targetEl: payload.targetEl,
      linktext: payload.linktext,
      sourcePath: payload.sourcePath,
    });
  }

  /** Closes the page preview a card's hover left open, if there is one. The field is deliberately NOT nulled here — `hide()` reaches `onHide()`, which releases the slot only when the popover still owns it, so clearing it manually would strand a newer popover that had already claimed it. Covers every in-card preview trigger — the card itself, the title link in either hover regime, and links rendered in property rows and subtitles — because all of them fire against this one parent. */
  private dismissHoverPreview(): void {
    this.hoverParent.hoverPopover?.hide();
  }

  constructor(
    protected app: App,
    protected plugin: DynamicViews,
    protected updateLayoutRef: {
      current: ((source?: LayoutSource) => void) | null;
    }
  ) {}

  /** Open the card focus just landed on, then hand focus back to the card so the next arrow keeps navigating — the file explorer's Mod+Arrow never leaves the tree either. The re-focus is guarded so it never pulls focus back from wherever it moved while the open loaded, nor for an open a newer press has superseded. */
  private async openWhileNavigating(cardEl: HTMLElement): Promise<void> {
    const path = cardEl.dataset.path;
    if (!path) return;
    const generation = ++this.navigateOpenGeneration;
    const sourceLeaf = getOwningLeaf(this.app, cardEl);
    const { target, retainFocus } = resolveNavigateOpenPlan(
      this.app,
      sourceLeaf
    );
    // active: false is what actually keeps the base in front. Restoring focus after an ordinary open does not hold — measured, the card regains focus and then Obsidian re-asserts it onto the file somewhere between the next frame and 100ms, so the ring survives one frame and vanishes. Opening inactive means nothing re-asserts, and the restore below then sticks.
    await openFileAtTarget(this.app, path, target, sourceLeaf, {
      active: retainFocus ? false : undefined,
    });
    // Every press of a held Mod+Arrow starts an open, and a completion landing after a newer one started would pull focus and the pane back to a card the ring has already left
    if (generation !== this.navigateOpenGeneration) return;
    // Focus left the card while the open loaded (a plain arrow press moved it on, Escape dropped it, a click went into an editor), so handing it back would pull it from where the user put it. An inactive open never moves focus itself (measured: no focusin left the card during one), so the card still holding focus means nothing else took it.
    if (cardEl.ownerDocument.activeElement !== cardEl) return;
    if (!retainFocus || !sourceLeaf) return;
    this.app.workspace.setActiveLeaf(sourceLeaf, { focus: true });
    // The press's own reveal places the card, and a focus scroll landing mid-reveal would cut that scroll short
    cardEl.focus({ preventScroll: true });
  }

  // Wrapper that tags image-load relayouts with source for coalescing in masonry
  private imageLayoutCallback = (): void => {
    this.updateLayoutRef.current?.('image-load');
  };

  /** The render context for a card built with `settings` in `el`'s document — the cached one while both match, a fresh one otherwise. */
  private renderContextFor(
    settings: ResolvedSettings,
    el: HTMLElement
  ): CardRenderContext {
    const doc = el.ownerDocument;
    const cached = this.renderContext;
    // Identity is a sound key: a render passes one settings object to every card, and a ResolvedSettings is never mutated after resolution — settings-schema.ts and readCurrentSettings mutate it only while building it.
    if (cached && cached.settings === settings && cached.doc === doc) {
      return cached;
    }
    const context: CardRenderContext = {
      settings,
      doc,
      invertPairingSet: parsePropertyList(settings.invertPairingForProperty),
      renderedElsewhere: getPropertiesRenderedElsewhere(settings),
      subtitleSettings: { ...settings, propertyNames: 'hide' },
      hideMissing: settings.hideMissingProperties,
      hideEmptyMode: settings.hideEmptyProperties,
      listSeparator: resolveListSeparator(settings),
      canHoverInput: canHoverInput(el),
      canHover: canHover(el),
      canPrimaryHover: canPrimaryHover(el),
      invertPairs: null,
      animDurationModerate: null,
    };
    this.renderContext = context;
    return context;
  }

  /**
   * Cleanup observers, scopes, event listeners, and zoom state when renderer is destroyed
   */
  public cleanup(forceViewerCleanup = false): void {
    this.iconAlignmentMeasured = false;
    this.renderContext = null;
    // The Mod suppression tracks the physical key, not the rendered cards, so only the view's own teardown may end it early. Every full render runs this cleanup, and a Mod+Backspace delete re-renders while Mod is still down — releasing here let the successor card sliding under the parked pointer fire `hover-link` 68ms later, measured mid-gesture.
    if (forceViewerCleanup) this.releaseModNavSuppression();
    this.cardSizeObserver?.disconnect();
    this.cardSizeObserver = null;
    this.cardSizeObserverWin = null;

    // Pop any active scope to prevent scope leak on unmount
    if (this.activeScope) {
      this.app.keymap.popScope(this.activeScope);
      this.activeScope = null;
    }
    // Every card the stop could sit on is discarded, so the next render's cards seed it afresh
    this.tabStopCard = null;
    this.tabStopHandOffPath = null;

    // Abort all card event listeners, Slide covers' included
    this.cardAbortControllers.forEach((controller) => controller.abort());
    this.cardAbortControllers.clear();

    // Abort all rerender-specific controllers
    for (const map of [
      this.propertyRerenderController,
      this.subtitleRerenderController,
      this.urlButtonRerenderController,
    ]) {
      map.forEach((c) => c.abort());
      map.clear();
    }

    // On every call: every full render runs this and discards every card the sets can hold. A view that moves windows gets a full render too, so a frame left on a closed popout, whose callback never runs, cannot block later flushes.
    this.cancelImageChangeFrame();
    this.imageRowCards.clear();
    this.imageSubtitleCards.clear();
    this.rowCardsWhileHidden.clear();
    this.subtitleCardsWhileHidden.clear();
    this.unparkedCards.clear();
    this.unparkedCardsWhileHidden.clear();

    // Cleanup image viewers only on view destruction (image viewer persists across re-renders)
    if (forceViewerCleanup) {
      cleanupAllViewers(this.viewerHost);
    }
  }

  /** Queues the card holding `el` for one batched follow-up next frame. Property content that changed width or height after render, an image that loaded or failed and became text, leaves the mount's gradient pass or poster clip stale. */
  private queueImageChange(el: HTMLElement): void {
    // rerenderProperties can detach a row before its load dispatches
    const cardEl = el.closest<HTMLElement>('.card');
    if (!cardEl) return;
    if (el.closest('.property')) {
      this.imageRowCards.add(cardEl);
    } else if (el.closest('.card-subtitle')) {
      // A subtitle has no fade, but a picture list or fallback text can add a line, and a poster card's box does not follow its content
      this.imageSubtitleCards.add(cardEl);
    } else {
      return;
    }
    this.requestImageChangeFrame(el);
  }

  /** Queues a card whose parked picture was just proven and returned to it for the batched unpark pass. A load-path proof runs per card in its own task, so a pass per card would force, with every card's reads, the layout the previous card's growth dirtied (measured: 6.5 ms vs 2.0 ms batched for 60 Grid cards). An arrow property, as it is handed to the image loader as the unpark follow-up. */
  private queueUnparkedCard = (cardEl: HTMLElement): void => {
    this.unparkedCards.add(cardEl);
    this.requestImageChangeFrame(cardEl);
  };

  /** Requests the one frame every queued follow-up flushes in, unless one is already pending. */
  private requestImageChangeFrame(el: HTMLElement): void {
    if (this.imageChangeFrameId !== null) return;
    const win = getOwnerWindow(el);
    this.imageChangeFrameWin = win;
    this.imageChangeFrameId = win.requestAnimationFrame(() =>
      this.flushImageChanges()
    );
  }

  private cancelImageChangeFrame(): void {
    if (this.imageChangeFrameId !== null) {
      this.imageChangeFrameWin?.cancelAnimationFrame(this.imageChangeFrameId);
    }
    this.imageChangeFrameId = null;
    this.imageChangeFrameWin = null;
  }

  /** Runs the queued follow-ups: the unpark pass over the unparked cards, one gradient pass over the row cards, and for subtitle cards the poster clip or the poster's vertical fade. */
  private flushImageChanges(): void {
    // Also reached directly from refreshImageChangesWhileHidden, where a frame may still be pending
    this.cancelImageChangeFrame();
    const unparkBatch = takeMeasurableCards(
      this.unparkedCards,
      this.unparkedCardsWhileHidden
    );
    const rowBatch = takeMeasurableCards(
      this.imageRowCards,
      this.rowCardsWhileHidden
    );
    const subtitleBatch = takeMeasurableCards(
      this.imageSubtitleCards,
      this.subtitleCardsWhileHidden
    );
    // Ahead of the row pass and of the subtitle return, which would otherwise skip it
    if (unparkBatch.length > 0) this.runUnparkPass(unparkBatch);
    // The unpark pass already ran its cards' gradient pass
    const unparked = new Set(unparkBatch);
    const rowOnlyBatch =
      unparked.size > 0
        ? rowBatch.filter((cardEl) => !unparked.has(cardEl))
        : rowBatch;
    if (rowOnlyBatch.length > 0)
      initializeScrollGradientsForCards(rowOnlyBatch);
    if (subtitleBatch.length === 0) return;
    // Decided at the flush, so a card whose view changed while it waited gets the current treatment
    const clipBatch: HTMLElement[] = [];
    for (const cardEl of subtitleBatch) {
      // The clip batch expects pre-filtered cards: it would cut rows from an interact-to-reveal poster, which overflows by design
      if (isClippablePosterCard(cardEl)) {
        clipBatch.push(cardEl);
      } else if (
        cardEl.classList.contains('image-format-poster') &&
        cardEl.classList.contains('has-poster')
      ) {
        // Its content scrolls, and its vertical fade otherwise updates only on scroll
        const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
        if (contentEl) updateVerticalScrollGradient(contentEl);
      }
      // Any other card's height follows its content, and both views re-lay it out
    }
    if (clipBatch.length > 0) clipPosterStaticOverflowBatch(clipBatch);
  }

  /** Re-queues the cards a flush held while their tab was hidden, and flushes them at once. Both views call it when their pane returns from zero width, since neither re-runs its passes when the tab returns at the same width. */
  public refreshImageChangesWhileHidden(): void {
    if (
      this.rowCardsWhileHidden.size === 0 &&
      this.subtitleCardsWhileHidden.size === 0 &&
      this.unparkedCardsWhileHidden.size === 0
    ) {
      return;
    }
    moveConnectedCards(this.rowCardsWhileHidden, this.imageRowCards);
    moveConnectedCards(this.subtitleCardsWhileHidden, this.imageSubtitleCards);
    moveConnectedCards(this.unparkedCardsWhileHidden, this.unparkedCards);
    this.flushImageChanges();
  }

  /**
   * Redoes the measured state of cards whose parked picture just returned: the parked, imageless layout measured them all, and a restored thumbnail or cover can change their content box with the card box unchanged, so no size delivery redoes them. A card whose Icon property image failed takes the same pass (dropFailedIconImage), for the same reason. All reads before all writes: structure, responsive classes, the clamp the poster clip reads, the poster clip, gradients, then one relayout — structure, clamp, clip and gradients in the order both views' updateCardsInPlace run them.
   */
  private runUnparkPass(cards: HTMLElement[]): void {
    for (const cardEl of cards) resyncCardStructure(cardEl);

    // The responsive pass: the size observer delivers only when the card's box changes, and a height-locked Grid card's does not, so a narrow card would never stack its restored thumbnail; and a later hidden delivery would write from the parked 0 width
    const breakpoint = this.renderContext?.settings.compactBreakpoint ?? 0;
    const measured: Array<{
      cardEl: HTMLElement;
      state: CardSizeState;
      cardWidth: number;
      /** Null when the card has no connected thumbnail to stack. */
      thumbnailWidth: number | null;
      /** Null when the card is not a clippable poster card. */
      clipHeight: number | null;
    }> = [];
    for (const cardEl of cards) {
      const state = this.cardSizeStates.get(cardEl);
      if (!state) continue;
      if (cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) {
        // No size read inside a skipped subtree: the reveal re-syncs it, and a later hidden delivery keeps the mark rather than writing from the parked width
        markStaleResponsiveClasses(cardEl);
        state.lastThumbnailWidth = null;
        continue;
      }
      measured.push({
        cardEl,
        state,
        cardWidth: cardEl.offsetWidth,
        thumbnailWidth: state.thumbnailEl?.isConnected
          ? state.thumbnailEl.offsetWidth
          : null,
        clipHeight: isClippablePosterCard(cardEl) ? cardEl.offsetHeight : null,
      });
    }
    for (const { cardEl, state, cardWidth, thumbnailWidth } of measured) {
      this.writeResponsiveClasses(
        cardEl,
        state,
        cardWidth,
        thumbnailWidth,
        breakpoint
      );
      if (thumbnailWidth !== null) state.lastThumbnailWidth = thumbnailWidth;
    }

    // The mount's clamp ran on the parked, full-width layout, and a restored thumbnail or side cover narrows the paragraphs
    initializeTextPreviewClampForCards(cards);

    // A parked Grid poster was clipped as imageless for a taller content box than the restored poster allows, and its card stays the same size (measured: 328 px either way), so no size delivery redoes the clip
    const clipCards: HTMLElement[] = [];
    const resetCards: HTMLElement[] = [];
    for (const cardEl of cards) {
      if (!cardEl.classList.contains('image-format-poster')) continue;
      if (isClippablePosterCard(cardEl)) {
        clipCards.push(cardEl);
      } else if (!cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) {
        // Not a hidden card: the reset re-measures paragraphs, a read inside a skipped subtree, and its clamp record redoes them at reveal
        resetCards.push(cardEl);
      }
    }
    if (clipCards.length > 0) clipPosterStaticOverflowBatch(clipCards);
    if (resetCards.length > 0) resetPosterClipping(resetCards);
    for (const { state, cardWidth, clipHeight } of measured) {
      if (clipHeight === null) continue;
      state.lastClipWidth = cardWidth;
      state.lastClipHeight = clipHeight;
    }

    // A Masonry side cover narrows the content at unpark with the card width unchanged, leaving stale gradient and truncation classes
    initializeScrollGradientsForCards(cards);

    this.updateLayoutRef.current?.('picture-unpark');
  }

  /** Abort all rerender controllers for a card (property, subtitle, URL button) */
  public abortCardRerenderControllers(cardEl: HTMLElement): void {
    for (const map of [
      this.propertyRerenderController,
      this.subtitleRerenderController,
      this.urlButtonRerenderController,
    ]) {
      map.get(cardEl)?.abort();
      map.delete(cardEl);
    }
  }

  /**
   * Render text with link detection
   * Uses parseLink utility for comprehensive link detection
   */
  private renderTextWithLinks(
    container: HTMLElement,
    text: string,
    sourcePath: string,
    signal?: AbortSignal
  ): void {
    const segments = findLinksInText(text);

    for (const segment of segments) {
      if (segment.type === 'text') {
        // Wrap text in span to preserve whitespace in flex containers
        container.createSpan({ text: segment.content });
      } else {
        this.renderLink(container, segment.link, sourcePath, signal);
      }
    }
  }

  /**
   * Renders a subtitle's text with everything from its first line break on in a `.subtitle-more-lines` span, and marks the wrapper `.has-more-lines` when there is one.
   *
   * A one-line subtitle then shows only its first line and an ellipsis, as a one-line title does, while two lines or more show every line (`_title-area.scss`). Split before link parsing, since no link spans a line break.
   */
  private renderSubtitleText(
    textWrapper: HTMLElement,
    text: string,
    sourcePath: string,
    signal: AbortSignal
  ): void {
    const breakIndex = text.indexOf('\n');
    if (breakIndex === -1) {
      this.renderTextWithLinks(textWrapper, text, sourcePath, signal);
      return;
    }
    this.renderTextWithLinks(
      textWrapper,
      text.slice(0, breakIndex),
      sourcePath,
      signal
    );
    textWrapper.addClass('has-more-lines');
    this.renderTextWithLinks(
      textWrapper.createSpan('subtitle-more-lines'),
      text.slice(breakIndex),
      sourcePath,
      signal
    );
  }

  private renderLink(
    container: HTMLElement,
    link: ParsedLink,
    sourcePath: string,
    signal?: AbortSignal
  ): void {
    // Internal link (wikilink or Markdown internal)
    if (link.type === 'internal') {
      if (link.isEmbed) {
        // Embedded internal link - render as embed container
        const embed = container.createSpan({ cls: 'internal-embed' });
        embed.dataset.src = link.url;
        embed.setText(link.caption);
        addOpenPressListener(
          embed,
          (e) => {
            e.preventDefault();
            e.stopPropagation();
            // isModEvent gives Mod a new tab, Mod+Alt a split and Mod+Alt+Shift a window, as on the card and title; a middle click reads as a new tab
            void this.app.workspace.openLinkText(
              link.url,
              '',
              Keymap.isModEvent(e)
            );
          },
          signal
        );
        return;
      }
      // Regular internal link
      const el = container.createEl('a', {
        cls: 'internal-link',
        text: link.caption,
        href: link.url,
      });
      el.dataset.href = link.url;
      el.tabIndex = -1;
      el.draggable = true;
      // Subpath is stripped before resolving — '#heading' and '#^block' are not part
      // of the file path, and a bare subpath targets the source note itself.
      const linkPath = link.url.split('#')[0];
      if (
        linkPath &&
        !this.app.metadataCache.getFirstLinkpathDest(linkPath, sourcePath)
      ) {
        el.classList.add('is-unresolved');
      }
      addOpenPressListener(
        el,
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          // isModEvent gives Mod a new tab, Mod+Alt a split and Mod+Alt+Shift a window, as on the card and title; a middle click reads as a new tab
          void this.app.workspace.openLinkText(
            link.url,
            '',
            Keymap.isModEvent(e)
          );
        },
        signal
      );
      el.addEventListener(
        'dragstart',
        (e) => {
          e.stopPropagation();
          const file = this.app.metadataCache.getFirstLinkpathDest(
            link.url,
            ''
          );
          if (!(file instanceof TFile)) return;
          const dragData = this.app.dragManager.dragLink(e, link.url, '');
          this.app.dragManager.onDragStart(e, dragData);
        },
        { signal }
      );
      el.addEventListener(
        'contextmenu',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          showLinkContextMenu(e, this.app, link.url);
        },
        { signal }
      );
      el.addEventListener(
        'mouseenter',
        (e) => {
          this.fireHoverLinkForCard({
            event: e,
            targetEl: el,
            linktext: link.url,
            sourcePath,
          });
        },
        { signal }
      );
      return;
    }

    // External link. A Markdown image embed renders as this same link, captioned with its caption or else its URL: in rows, list items and the subtitle, only image() and icon() values draw pictures.
    this.renderExternalLink(container, link, sourcePath, signal);
  }

  /** A plain external link: opens the URL on click, drags as a Markdown link, and opens the source note's menu with the URL. */
  private renderExternalLink(
    container: HTMLElement,
    link: ParsedLink,
    sourcePath: string,
    signal?: AbortSignal
  ): void {
    const el = container.createEl('a', {
      cls: 'external-link',
      text: link.caption,
      href: link.url,
    });
    el.tabIndex = -1;
    // target/rel do not decide whether the URL opens in a tab — the click
    // and middle-click handler resolves the pane via resolveUrlPaneType.
    // Set for the context-menu opens the handler never sees.
    if (link.isWebUrl) {
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    }
    addOpenPressListener(
      el,
      (e) => {
        e.stopPropagation();
        this.openWebUrlFromClick(e, link.url, el);
      },
      signal
    );
    el.addEventListener(
      'dragstart',
      createExternalLinkDragHandler(this.app, link.caption, link.url),
      { signal }
    );
    el.addEventListener(
      'contextmenu',
      (e) => {
        const file = this.app.vault.getAbstractFileByPath(sourcePath);
        if (!(file instanceof TFile)) return;
        showFileContextMenu(e, this.app, file, link.url);
      },
      { signal }
    );
  }

  /** The key scope a focused card pushes: Mod+Enter opens the card's note in a new tab, and the platform's delete key deletes it. Built at the card's first focus rather than at render, since only a focused card ever pushes it. */
  private buildCardKeyScope(
    card: CardData,
    cardEl: HTMLElement,
    keyboardNav: CardKeyboardNavHooks
  ): Scope {
    // Pass app.scope as parent so unhandled keys bubble up to Obsidian
    const scope = new Scope(this.app.scope);
    scope.register(['Mod'], 'Enter', () => {
      void this.app.workspace.openLinkText(card.path, '', 'tab');
      return false;
    });
    // Delete the card's file, on whichever key the native file explorer uses: Mod+Backspace on macOS, bare Delete elsewhere. Obsidian gates its own two registrations on Platform.isMacOS the same way, so a single Mod binding would leave Windows and Linux users pressing a key the explorer never taught them. Empty modifier array is an exact match — a held modifier compiles to a different string and simply will not fire.
    // promptForDeletion rather than trashFile: it reads the vault's own "Confirm before deleting files" setting and raises Obsidian's confirmation modal when that is on, then honors the Deleted files and unlinked-attachment settings too. trashFile does none of that and deleted without asking.
    const trashCardFile = (e: KeyboardEvent) => {
      const file = this.app.vault.getAbstractFileByPath(card.path);
      if (!(file instanceof TFile)) return false;
      // A live page preview would hang over the confirmation modal and then over the successor card, so it goes on the keypress. Through the shared gate rather than a bare dismiss because the macOS binding HOLDS Mod: with page preview set to require Mod, the held key is itself what summons a new preview under the parked pointer, so the run stays suppressed until the modifier comes up. The bare Delete binding elsewhere just dismisses.
      this.handleNavKeyPreview(e, cardEl);
      // Bound now rather than read on the promise: a completed delete re-renders the view, which replaces the focus container, so a later read would release the hold on the NEW container and leave this one's to its timer.
      const container = keyboardNav.containerRef.current;
      keyboardNav.onCardDeleteRequested(card.path);
      holdKeyboardNavAcrossDelete(container);
      setCardRingHeld(cardEl, true);
      const abandonDelete = () => {
        keyboardNav.onCardDeleteRequested(null);
        releaseKeyboardNavHold(container);
        // Obsidian's Modal normally refocuses the card itself as it closes, so this only covers a path where nothing did.
        if (
          cardEl.isConnected &&
          cardEl.ownerDocument.activeElement !== cardEl
        ) {
          cardEl.focus({ preventScroll: true });
        }
        setCardRingHeld(cardEl, false);
      };
      this.app.fileManager.promptForDeletion(file).then(
        (deleted) => {
          if (!deleted) {
            abandonDelete();
            return;
          }
          // The closing modal has already handed focus back to this card, so :focus carries the ring until the render moves it on; holding it longer would leave a second ring behind an arrow press made before that render.
          setCardRingHeld(cardEl, false);
          // Hold stays set: the render that consumes the record is what moves focus to the successor, and releasing here would let this card's own focusout deactivate nav before it lands. Completion only starts the hold's ceiling.
          lapseKeyboardNavHold(container);
          keyboardNav.onCardDeleteSettled(card.path);
        },
        () => {
          abandonDelete();
          new Notice('Failed to delete file');
        }
      );
      return false;
    };
    if (Platform.isMacOS) {
      scope.register(['Mod'], 'Backspace', trashCardFile);
    } else {
      scope.register([], 'Delete', trashCardFile);
    }
    return scope;
  }

  /**
   * Renders a complete card with all sub-components
   * @param container - Container to append card to
   * @param card - Card data
   * @param entry - Bases entry
   * @param settings - View settings
   * @param keyboardNav - Optional keyboard navigation config
   */
  renderCard(
    container: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    settings: ResolvedSettings,
    keyboardNav?: CardKeyboardNav
  ): CardHandle {
    // Resolved up front because the open-on-title fallback below has to know
    // whether a title will render at all. Pure and cheap, and the single result
    // feeds both the fallback and the header — no extra work on this hot path.
    const { displayTitle, isTitleEmpty } =
      SharedCardRenderer.resolveTitleDisplay(card, entry, settings);

    // Create card element
    const cardEl = container.createDiv('card');
    const context = this.renderContextFor(settings, cardEl);

    const format = settings.imageFormat;
    const position = settings.imagePosition;

    // Poster: force title-as-link and card context menu (click toggles reveal, not file open)
    const isPoster = format === 'poster';

    // Check if any image source is configured (property or embeds)
    const hasImageSource =
      !!settings.imageProperty?.trim() || settings.showFileImages !== 'never';

    // Add format/position classes only when an image source is configured
    if (hasImageSource) {
      if (format === 'cover') {
        cardEl.classList.add('image-format-cover');
      } else if (format === 'thumbnail') {
        cardEl.classList.add('image-format-thumbnail');
      } else if (format === 'poster') {
        cardEl.classList.add('image-format-poster');
      } else if (format === 'backdrop') {
        cardEl.classList.add('image-format-backdrop');
      }

      if (format === 'thumbnail') {
        cardEl.classList.add(`card-thumbnail-${position}`);
      } else if (format === 'cover') {
        cardEl.classList.add(`card-cover-${position}`);
      }
    }

    cardEl.setAttribute('data-path', card.path);

    // Guarded rather than called unconditionally: the element was created three
    // statements ago, so there is never anything to clear here, and the clearing
    // walk would otherwise run per card on every render for nothing.
    if (card.colorOverrides) {
      applyCardColorOverrides(cardEl, card.colorOverrides);
    }

    // A color, icon or text poster is a poster: it hides its content behind
    // the same reveal an image poster does.
    // hasCardImage is the one definition of a card having an image, so an empty URL list counts as none here as it does everywhere else
    const isPosterClickReveal =
      isPoster &&
      hasImageSource &&
      hasCardImage(card) &&
      settings.interactToShowDetails &&
      this.app.isMobile;

    // Open-on-title leaves a card with no title nothing to press, so the file could not be
    // opened at all. Such a card opens on card press instead.
    const effectiveOpenOnTitle = settings.openFilesFromTitle && !!displayTitle;

    const isCardClickable = !effectiveOpenOnTitle && !isPosterClickReveal;
    if (isCardClickable) {
      cardEl.setAttribute('draggable', 'true');
    }
    cardEl.classList.toggle('clickable-card', isCardClickable);

    // Create AbortController for event listener cleanup
    const abortController = new AbortController();
    this.cardAbortControllers.add(abortController);
    const { signal } = abortController;

    // Keyboard navigation setup (roving tabindex pattern)
    // Hoisted for per-card cleanup closure (scope leak prevention on unmount)
    let cardScope: Scope | null = null;
    if (keyboardNav) {
      cardEl.tabIndex = -1;
      // A mount takes the stop only while no mounted card carries it, so Tab can still enter the view, or when it rebuilds the card that just handed it off; where the stop should sit is the view's call, made where the pane's visible cards settle
      if (
        card.path === this.tabStopHandOffPath ||
        !this.tabStopCard?.isConnected
      ) {
        this.moveTabStop(cardEl);
      }

      // A click on a control in a card without the stop focuses the control alone, never the card, so the card's focus listener below does not run: the stop moves here, or Tab would skip the card's other controls and Shift+Tab could not reach the card
      cardEl.addEventListener(
        'focusin',
        (e) => {
          if (e.target !== cardEl) this.moveTabStop(cardEl);
        },
        { signal }
      );

      cardEl.addEventListener(
        'focus',
        () => {
          this.moveTabStop(cardEl);
          keyboardNav.onFocusChange(card.path);
          cardScope ??= this.buildCardKeyScope(card, cardEl, keyboardNav);
          // Pop previous scope if exists and different (handles rapid focus switching)
          if (this.activeScope && this.activeScope !== cardScope) {
            this.app.keymap.popScope(this.activeScope);
          }
          this.activeScope = cardScope;
          this.app.keymap.pushScope(cardScope);
        },
        { signal }
      );

      cardEl.addEventListener(
        'blur',
        () => {
          if (this.activeScope === cardScope) {
            this.app.keymap.popScope(cardScope!);
            this.activeScope = null;
          }
        },
        { signal }
      );

      cardEl.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            // Open file (Mod+key handled by scope above). Only a key aimed at the card itself: one on a control inside it, such as a checkbox property, belongs to that control
            if (e.target === cardEl && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              void this.app.workspace.openLinkText(card.path, '', false);
            }
          } else if (isArrowKey(e.key)) {
            if (isImageViewerBlockingNav(keyboardNav.containerRef.current))
              return;
            // Arrow navigation moves the ring without moving the pointer, so a page preview opened by hover keeps showing whatever the mouse still sits over — a card the focus has since left, floating over the cards the user is now moving through. Dismissed after the image viewer guard above, so a press that navigates nothing leaves the preview alone.
            // A Mod+Arrow run additionally suppresses NEW previews until the modifier comes up: it opens a file on every press, and with page preview set to require Mod, holding it is itself what summons a preview under the parked pointer.
            this.handleNavKeyPreview(e, cardEl);
            e.preventDefault();
            const container = keyboardNav.containerRef.current;
            // Switched on here rather than by the document's hover listener, so a ringless card's press shows its ring even with no card to move to, and no view's listener can switch it on before another view's listener reads it. Only for a press on the card itself: a control inside it keeps its own focus indicator.
            if (e.target === cardEl) setKeyboardNavActive(container, true);
            const navigation = container?.isConnected
              ? keyboardNav.getArrowNavigationInputs(cardEl, keyboardNav.index)
              : null;
            if (container && navigation) {
              handleArrowNavigation(
                e,
                // The target's own focus listener records its note's path and moves the tab stop
                (targetCard) => {
                  setKeyboardNavActive(container, true);
                  // Mod held while arrowing opens whatever focus lands on, as the file explorer's Mod+Arrow does; where it opens is resolveNavigateOpenPlan's call (src/core/pane-target.ts)
                  if (Keymap.isModEvent(e)) {
                    void this.openWhileNavigating(targetCard);
                  }
                },
                navigation
              );
            }
          } else if (e.key === 'Escape') {
            setKeyboardNavActive(keyboardNav.containerRef.current, false);
            cardEl.blur();
          }
        },
        { signal }
      );

      // Exit keyboard nav mode on mouse click (focus via mouse, not keyboard)
      // Use capture phase so this fires before child element stopPropagation
      cardEl.addEventListener(
        'mousedown',
        () => {
          setKeyboardNavActive(keyboardNav.containerRef.current, false);
        },
        { signal, capture: true }
      );
    }

    // Handle card click to open file
    addOpenPressListener(
      cardEl,
      (e) => {
        // A disabled image viewer's trigger leaves an image click unstopped for this handler, so the stop that keeps third-party plugins (e.g., Image Toolkit) off image clicks happens here, ahead of every guard that returns
        if (
          settings.disableImageViewer &&
          (e.target as HTMLElement).closest('.dynamic-views-image-embed')
        ) {
          e.stopPropagation();
        }

        // Suppress click after context menu or long touch.
        // Long touches that miss Android's contextmenu threshold
        // would otherwise open the file on lift.
        if (Date.now() - lastContextMenuTime < CONTEXT_MENU_SUPPRESS_MS) return;
        if (
          touchDownTime &&
          Date.now() - touchDownTime > TOUCH_TAP_THRESHOLD_MS
        )
          return;

        if (
          isPosterClickReveal &&
          handlePosterTapReveal(e, cardEl, effectiveOpenOnTitle)
        ) {
          return;
        }

        // Card-level click-to-open: mobile except poster cards with images (poster with image uses tap-to-reveal). A poster card holding no .card-poster, its picture failed or parked until proven, has nothing to reveal and opens like any card.
        if (
          !effectiveOpenOnTitle &&
          (!isPosterClickReveal || !cardEl.querySelector('.card-poster'))
        ) {
          // A drag-select over card text ends in a click on release. Opening the
          // file would throw the selection away — same guard as
          // handlePosterTapReveal, which the poster path takes instead.
          if (
            (getOwnerWindow(cardEl).getSelection()?.toString().length ?? 0) > 0
          )
            return;

          const target = e.target as HTMLElement;
          // Don't open if clicking on links, path segments, or images (when zoom enabled)
          const isLink = target.tagName === 'A' || target.closest('a');
          const isPathSegment =
            target.classList.contains('path-segment') ||
            target.closest('.path-segment') ||
            target.classList.contains('path-separator');
          const isImage = target.tagName === 'IMG';
          const isZoomEnabled = !settings.disableImageViewer;
          // Only a primary click on an image belongs to the image viewer; a middle click opens the note like the rest of the card, as on a native Cards cover
          const isViewerClick = isImage && isZoomEnabled && e.button === 0;

          if (!isLink && !isPathSegment && !isViewerClick) {
            const paneType = Keymap.isModEvent(e);
            const file = this.app.vault.getAbstractFileByPath(card.path);
            if (file instanceof TFile) {
              void this.app.workspace.getLeaf(paneType || false).openFile(file);
            }
          }
        }
      },
      signal
    );

    // Card-level hover intent: gates cursor, link hover effects, and keyboard nav.
    // canHoverInput, not canHover: an Apple Pencil hovers on iPad while `any-hover` stays false, and this gate is what left it with no hover state at all.
    // Wired before the poster reveal, the multi-image preload and the Slide wheel below subscribe to it: a subscription made before the card's intent exists is dropped.
    if (context.canHoverInput) {
      setupCardHoverIntent(
        cardEl,
        {
          onStart: () => keyboardNav?.onHoverStart(cardEl),
          onEnd: () => keyboardNav?.onHoverEnd(),
        },
        signal
      );
    }

    setupTouchPress(
      cardEl,
      () => {
        setInteractSource(cardEl, 'press', true);
      },
      () => {
        setInteractSource(cardEl, 'press', false);
      },
      signal,
      // Open-on-title on mobile: only the title opens the file, so a tap on the
      // rest of the card must not light the card up as if it were actionable.
      // Matches the dead-zone click handler's target — the whole .card-title,
      // not just the link, since that is the mobile tap region. The URL button
      // is actionable too: without it here its press never set interact and its
      // touch background never showed. Accepting it gives the card the same
      // card-level effects a title press does (border step, image dim lift,
      // over-image link dims), which is intended.
      effectiveOpenOnTitle && this.app.isMobile
        ? (e) =>
            Boolean(
              (e.target as HTMLElement)?.closest?.(
                `.card-title, ${URL_ICON_SELECTOR}`
              )
            )
        : undefined
    );

    // Poster hover intent: require mousemove before activating (ignores scroll-triggered hovers)
    // Gates content reveal (via CSS) and scroll access on desktop.
    // (hover: hover) implies the card-level canHoverInput gate, so the card's intent is always wired to subscribe to here.
    if (isPoster && settings.interactToShowDetails && context.canPrimaryHover) {
      subscribeCardHoverIntent(cardEl, {
        onActivate: () => {
          if (this.posterHoverCard !== cardEl) {
            this.posterHoverCard?.classList.remove('poster-hover-active');
          }
          this.posterHoverCard = cardEl;
          cardEl.classList.add('poster-hover-active');
        },
        onDeactivate: () => {
          if (this.posterHoverCard === cardEl) this.posterHoverCard = null;
          cardEl.classList.remove('poster-hover-active');
          resetPosterScroll(cardEl);
        },
      });
      signal.addEventListener(
        'abort',
        () => {
          if (this.posterHoverCard === cardEl) this.posterHoverCard = null;
        },
        { once: true }
      );
    }

    // Handle hover for page preview (only on card when open-on-title is off)
    // Use mouseenter (not mouseover) to prevent multiple triggers from child elements
    if (!effectiveOpenOnTitle) {
      cardEl.addEventListener(
        'mouseenter',
        (e) => {
          this.fireHoverLinkForCard({
            event: e,
            targetEl: cardEl,
            linktext: card.path,
            sourcePath: card.path,
          });
        },
        { signal }
      );
    }

    // Touch press timing — suppresses file-open for presses that exceed
    // TOUCH_TAP_THRESHOLD_MS but fall short of Android's native
    // CONTEXT_MENU_SUPPRESS_MS. Without this, users attempting a
    // long-press get an accidental file-open on lift. Desktop clicks
    // (pointerType !== 'touch') bypass the check entirely.
    let touchDownTime = 0;
    if (this.app.isMobile) {
      cardEl.addEventListener(
        'pointerdown',
        (e) => {
          touchDownTime = e.pointerType === 'touch' ? Date.now() : 0;
        },
        { signal, passive: true }
      );
    }

    // Context menu handler for file. Tracks open time so click handlers
    // can suppress the synthesized click on platforms that fire one.
    let lastContextMenuTime = 0;
    const handleContextMenu = (e: MouseEvent) => {
      lastContextMenuTime = Date.now();
      showFileContextMenu(e, this.app, entry.file);
    };

    // Attach context menu to card when open-on-title is off
    if (!effectiveOpenOnTitle) {
      cardEl.addEventListener(
        'contextmenu',
        (e: MouseEvent) => {
          // Poster click-reveal: context menu on title text only.
          // Mobile: .card-title (full wrapper — fat finger). Desktop: .card-title-text (precise).
          if (
            isPosterClickReveal &&
            !(e.target as HTMLElement).closest(
              this.app.isMobile ? '.card-title' : '.card-title-text'
            )
          )
            return;
          handleContextMenu(e);
        },
        { signal }
      );
    }

    // Drag handler — use dragLink (not dragFile) to match vanilla Bases ghost icon
    const handleDrag = createCardDragHandler(this.app, card.path);

    const hasTitle = !!displayTitle;
    const onIconImageError = () =>
      this.dropFailedIconImage(cardEl, card, settings);
    // The glyph, and whether it moves out of the title line and into a row of
    // its own. Resolved once per draw, so every slot this render builds shows
    // the same glyph — an icon image reference resolves through the vault here,
    // at each draw. Resolved above renderTitleContent, not beside
    // createTitleArea, because the title's two build sites read it to decide
    // whether to emit a glyph at all — exactly one container may hold it.
    const promoted = resolvePromotedMarkers(card, this.app, hasTitle, settings);
    const titleGlyph = promoted.glyph;

    // Helper to render title content into a container
    const renderTitleContent = (titleEl: HTMLElement) => {
      const isFullname = settings.titleProperty === 'file.fullname';
      const extInfo = getFileExtInfo(card.path, isFullname);
      const extNoDot = extInfo?.ext.slice(1) || '';
      // Only a title whose own value carries the extension shows it again, as the styled suffix: any other title (a basename, a formula, a path) keeps its value as is, where appending it tacked an extension onto labels and doubled a path's
      const extSuffix =
        extInfo && SharedCardRenderer.titleCarriesExtension(settings)
          ? `.${extNoDot}`
          : '';

      // Add title text
      if (effectiveOpenOnTitle || isPosterClickReveal) {
        // Render as clickable, draggable link
        const link = titleEl.createEl('a', {
          cls: 'internal-link card-title-text',
          attr: {
            'data-href': card.path,
            href: card.path,
            draggable: 'true',
            'data-ext': extNoDot,
            tabindex: '-1',
          },
        });

        // Icon and badge inside link (before text)
        appendTitleMarkers(
          link,
          promoted.show ? null : titleGlyph,
          extInfo,
          this.app,
          onIconImageError,
          signal
        );
        link.append(displayTitle);
        if (isTitleEmpty) link.classList.add('empty-value-marker');

        // Precise ink-rect state — hoisted for click/contextmenu access.
        // The VISUAL hover may run wherever a pointer can hover, an iPad with a
        // trackpad included: its listeners are mouse events, and .interact-hover
        // in the CSS already narrows the effect to genuine hover pointers.
        // Gating it on the device instead left the accent title unreachable on
        // every touch-capable machine, trackpad or not.
        // The CLICK gate is narrower still, and must never outlive the hover
        // gate: inkRects is filled only by the hover block's listeners, so with
        // hover off and this gate on, checkInkHit answers false forever and
        // every title click and right-click is silently dropped. That is exactly
        // a touch-only Windows or Linux desktop, where isMobile is false. The
        // extra isMobile term is still needed on top — a finger on a
        // trackpad-equipped iPad passes canHover but must keep the wide tap area
        // an ink-rect test would remove.
        const isPreciseHover = effectiveOpenOnTitle && context.canHover;
        const isPreciseClick = isPreciseHover && !this.app.isMobile;
        let inkRects: InkRect[] = [];

        const checkInkHit = (e: MouseEvent): boolean =>
          inkRects.some(
            (r) =>
              e.clientX >= r.left &&
              e.clientX <= r.right &&
              e.clientY >= r.top &&
              e.clientY <= r.bottom
          );

        addOpenPressListener(
          link,
          (e) => {
            e.preventDefault();
            e.stopPropagation();
            // Desktop open-on-title: only open file when clicking on text
            if (isPreciseClick && !checkInkHit(e)) return;
            // Suppress context-menu / long-touch click — see touchDownTime setup
            if (Date.now() - lastContextMenuTime < CONTEXT_MENU_SUPPRESS_MS)
              return;
            if (
              touchDownTime &&
              Date.now() - touchDownTime > TOUCH_TAP_THRESHOLD_MS
            )
              return;
            const paneType = Keymap.isModEvent(e);
            void this.app.workspace.openLinkText(
              card.path,
              '',
              paneType || false
            );
          },
          signal
        );

        // Page preview on hover — skip when card handler already covers it
        // (isPosterClickReveal + open-on-card = card mouseenter handles it)
        // Also skip whenever the precise hover block below runs, which is the
        // one authority on the preview when it is active. Gating on the device
        // instead double-attached on a hover-capable tablet: hovering beside a
        // short title fired the preview the ink gating exists to prevent, and
        // hovering the text fired hover-link twice for the same link.
        if (
          !(isPosterClickReveal && !effectiveOpenOnTitle) &&
          !isPreciseHover
        ) {
          link.addEventListener(
            'mouseenter',
            (e) => {
              this.fireHoverLinkForCard({
                event: e,
                targetEl: link,
                linktext: card.path,
                sourcePath: card.path,
              });
            },
            { signal }
          );
        }

        // Precise hover: only activate hover color/underline over actual text glyphs.
        // -webkit-box fills available width; this prevents hover on dead space.
        if (isPreciseHover) {
          // CSS uses this class to gate :active opacity behind ink-rect hit.
          // Set wherever a pointer can hover, so a trackpad iPad qualifies; the
          // :active arm it gates still only fires on a real press.
          link.classList.add('precise-hover');

          // Kept as a guard, NOT because Obsidian currently competes here. Its
          // delegated `.internal-link` mouseover handler is registered only on
          // Markdown containers (the preview sizer, a MarkdownRenderer target,
          // CodeMirror's contentDOM), and measured against 1.14.2 it fires for
          // none of our in-card links — not in a standalone view, and not even
          // when the base is embedded INSIDE a preview sizer, where the elements
          // do sit under a registered container. A control probe in that same
          // sizer did fire, so the negative is the handler's own scoping, not a
          // dead probe. If it ever did reach in, it would fire preview on the
          // full -webkit-box area, which is exactly what the ink-rect gating in
          // fireHoverLink() exists to prevent.
          link.addEventListener('mouseover', (e) => e.stopPropagation(), {
            signal,
          });

          let dirty = false;
          let hoverHit = false;

          // Re-measure when title text changes in-place (updateTitleText path)
          const observer = new (getOwnerWindow(link).MutationObserver)(() => {
            dirty = true;
          });
          observer.observe(link, { characterData: true, subtree: true });
          // Once, so the aborted signal lets go of the closure and the link it reaches
          signal.addEventListener('abort', () => observer.disconnect(), {
            once: true,
          });

          const fireHoverLink = (e: MouseEvent) => {
            // Through the shared gate, so this link fires against the renderer's
            // one hoverParent like every other in-card trigger. A per-link object
            // is write-only — nothing ever reads it, since leaving the text
            // cancels through cancelPendingPreview() instead — so it only hid the
            // popover from the two places that DO read the parent:
            // dismissHoverPreview() and the URL button's re-arm guard. With
            // open-on-title on, this is a card's only preview trigger, so both
            // were blind for the whole mode.
            this.fireHoverLinkForCard({
              event: e,
              targetEl: link,
              linktext: card.path,
              sourcePath: card.path,
            });
          };

          // Cancel pending page preview: synthetic mouseover from non-link
          // parent triggers Obsidian's document-level cancel handler.
          // Already-visible popovers are dismissed by Obsidian's own
          // checkHover() when the cursor leaves the target + popover area.
          const cancelPendingPreview = () => {
            titleEl.dispatchEvent(
              new MouseEvent('mouseover', { bubbles: true })
            );
          };

          link.addEventListener(
            'mouseenter',
            (e) => {
              inkRects = measureTitleInkRects(link);
              dirty = false;
              const hit = checkInkHit(e);
              if (hit !== hoverHit) {
                hoverHit = hit;
                link.classList.toggle('is-title-hover-hit', hit);
              }
              if (hit) fireHoverLink(e);
            },
            { signal }
          );

          link.addEventListener(
            'mousemove',
            (e: MouseEvent) => {
              if (dirty) {
                inkRects = measureTitleInkRects(link);
                dirty = false;
              }
              const hit = checkInkHit(e);
              if (hit !== hoverHit) {
                hoverHit = hit;
                link.classList.toggle('is-title-hover-hit', hit);
                if (hit) fireHoverLink(e);
                else cancelPendingPreview();
              }
            },
            { signal, passive: true }
          );

          link.addEventListener(
            'mouseleave',
            () => {
              hoverHit = false;
              link.classList.remove('is-title-hover-hit');
              cancelPendingPreview();
            },
            { signal }
          );
        }

        // Open context menu on right-click
        link.addEventListener(
          'contextmenu',
          (e) => {
            if (isPreciseClick && !checkInkHit(e)) return;
            handleContextMenu(e);
          },
          { signal }
        );

        // Make title draggable when open-on-title is on
        link.addEventListener('dragstart', handleDrag, { signal });

        // Dead zone: clicks/contextmenu on .card-title that miss the link.
        // Mobile only — fat-finger tap targets. Desktop uses precise link clicks.
        // Only for open-on-title — in press mode, only the link itself is clickable.
        if (effectiveOpenOnTitle && this.app.isMobile) {
          addOpenPressListener(
            titleEl,
            (e) => {
              // Suppress context-menu / long-touch click — see touchDownTime setup
              if (Date.now() - lastContextMenuTime < CONTEXT_MENU_SUPPRESS_MS)
                return;
              if (
                touchDownTime &&
                Date.now() - touchDownTime > TOUCH_TAP_THRESHOLD_MS
              )
                return;
              if (!link.contains(e.target as Node)) {
                e.stopPropagation();
                const paneType = Keymap.isModEvent(e);
                void this.app.workspace.openLinkText(
                  card.path,
                  '',
                  paneType || false
                );
              }
            },
            signal
          );

          titleEl.addEventListener(
            'contextmenu',
            (e) => {
              if (!link.contains(e.target as Node)) {
                handleContextMenu(e);
              }
            },
            { signal }
          );
        }

        // Add extension suffix inside link for Extension mode
        if (extSuffix) {
          link.createSpan({ cls: 'card-title-ext-suffix', text: extSuffix });
        }
      } else {
        // Render as plain text span (the clamped block inside .card-title)
        const titleSpan = titleEl.createSpan({
          cls: 'card-title-text',
          attr: { 'data-ext': extNoDot },
        });
        appendTitleMarkers(
          titleSpan,
          promoted.show ? null : titleGlyph,
          extInfo,
          this.app,
          onIconImageError,
          signal
        );
        titleSpan.append(displayTitle);
        if (isTitleEmpty) titleSpan.classList.add('empty-value-marker');
        if (extSuffix) {
          titleSpan.createSpan({
            cls: 'card-title-ext-suffix',
            text: extSuffix,
          });
        }
      }
    };

    // Prepare image URLs if applicable
    const rawUrls = card.imageUrl
      ? Array.isArray(card.imageUrl)
        ? card.imageUrl
        : [card.imageUrl]
      : [];

    // Filter empty and duplicate URLs only. A failure from an earlier draw, a temporary one included, must not hide the picture now, so this draw forgets it and tries again, as native Cards view does.
    const imageUrls = Array.from(
      new Set(
        rawUrls.filter(
          (url) => url && typeof url === 'string' && url.trim().length > 0
        )
      )
    );
    forgetBrokenUrls(imageUrls);
    // The reserve too, so a picture that failed refilling a slot is tried again on this draw
    if (card.reserveImageUrls) forgetBrokenUrls(card.reserveImageUrls);
    const hasImage = imageUrls.length > 0;

    // An image outranks every stand-in; resolveImageStandIn orders the three among themselves
    const standIn = hasImage ? null : resolveImageStandIn(card);
    // The image box holds something: an image or a stand-in
    const hasImageSurface = hasImage || standIn !== null;

    // A color, icon or text block reserves exactly the box an image would, but
    // nothing ever loads to measure, so the ratio has to be declared up front or
    // the two dynamic-height rules — Grid cover-bottom and Masonry contain —
    // collapse the card to zero. Written as a var() reference rather than a
    // literal: imageRatio is CSS-only, so a number frozen here would stop
    // tracking the slider. The `1` is unreachable, applyViewContainerStyles
    // always writes the variable on the container.
    if (standIn && (format === 'cover' || format === 'poster')) {
      setKnownAspectRatio(cardEl, 'var(--dynamic-views-image-aspect-ratio)');
    }

    // Card-level twins of the .image-icon and .image-text surface markers. The
    // poster's forced-tint text overrides in card/_poster.scss key on the card
    // class alone, and the poster tints neither surface — so they have to be
    // able to exclude both, and :has() is barred on card-quantity selectors. An html value draws text on the .image-text surface, so it
    // carries the text class.
    cardEl.classList.toggle('has-image-icon', standIn?.kind === 'icon');
    cardEl.classList.toggle('has-image-text', isTextStandIn(standIn));

    // Check if a subtitle will be rendered — hasTitle is resolved further up,
    // where renderTitleContent needs it.
    const hasSubtitle = settings.subtitleProperty && card.subtitle;

    // Covers: create wrapper BEFORE .card-content for top/left position
    if (
      format === 'cover' &&
      (hasImageSurface || hasImageSource) &&
      (position === 'top' || position === 'left')
    ) {
      this.renderCoverWrapper(
        cardEl,
        imageUrls,
        settings,
        card,
        signal,
        standIn
      );
    }

    // Universal content wrapper: lead + header + body
    const cardContent = cardEl.createDiv('card-content');

    // Title and subtitle — always wrapped in card-title-area, and it always goes
    // in card-content: poster scrolls the title area with the content, since
    // card-content is the scroll container.
    const createTitleArea = (parent: HTMLElement): void => {
      if (!(hasTitle || hasSubtitle)) return;

      const titleAreaEl = parent.createDiv('card-title-area');

      // A real .card-title-block, not a modifier on the title area: its column
      // flex stacks the marker row, the title and the subtitle without a spacing
      // rule of its own.
      const groupEl = titleAreaEl.createDiv('card-title-block');

      if (hasTitle) {
        const titleEl = groupEl.createDiv('card-title');
        titleEl.tabIndex = -1;
        renderTitleContent(titleEl);
      }

      if (hasSubtitle) {
        const subtitleEl = groupEl.createDiv('card-subtitle');
        subtitleEl.tabIndex = -1;
        this.renderSubtitleContent(subtitleEl, card, settings, context, signal);
      }
    };

    // The rows above the title in the Properties menu, and the text preview when it is one of them, render above it. Built before the title area so it precedes it in .card-content.
    const leadEl = leadNeeded(card, settings, context)
      ? cardContent.createDiv('card-lead')
      : null;

    // Title area in card-content (before body) — all formats
    createTitleArea(cardContent);

    // The URL button, parented to .card and pinned to its top-right corner in every format, so it never moves with the title. Not inside .card-content: a poster's .card-content carries the reveal slide's transform, and a transformed element is the containing block for its absolutely positioned descendants, so nothing inside it can reach the card corner. See card/_url-button.scss.
    if (card.hasValidUrl && card.urlValue) {
      this.createUrlIcon(cardEl, card.urlValue, card.path, signal);
    }

    // Make card draggable when open-on-title is off
    if (!effectiveOpenOnTitle) {
      cardEl.addEventListener('dragstart', handleDrag, { signal });
    }

    // POSTER: absolute-positioned image fills entire card, content hidden until hover
    if (format === 'poster' && hasImage) {
      const bgWrapper = cardEl.createDiv('card-poster');
      cardEl.classList.add('has-poster');
      // draggable: 'false' retargets the WebKit long-press drag to the nearest draggable ancestor, so the card lifts rather than a bare image (odkb/ios-webkit-quirks.md, "Long-press image drag retargets on `draggable="false"`").
      const img = bgWrapper.createEl('img', {
        attr: { alt: '', draggable: 'false' },
      });
      // Appended before its source, as appendImage does, and through the frame record, so a YouTube thumbnail starts at its first rung not known missing and steps down past a missing one
      assignFrame(img, imageUrls[0]);
      // Real DOM gradient overlay (not an ::after pseudo-element).
      // ::after forces WebKit to create a separate compositor layer on fresh DOM
      // insertion, causing 1-3 frame blank flash on virtual scroll remount.
      // A real element in the initial render tree avoids async layer creation.
      bgWrapper.createDiv('poster-gradient');
      setupBackdropImageLoader(img, cardEl, imageUrls, {
        signal,
        onLayoutUpdate: this.imageLayoutCallback,
        onFailed: () => resyncCardStructure(cardEl),
        refill: createReserveRefill(card.reserveImageUrls),
      });
    }

    // POSTER, stand-in: its own branch rather than a widened `hasImage`, which is read from the URL list — forcing it true would emit an img with an undefined src and run the backdrop loader over an empty list
    if (format === 'poster' && standIn) {
      const bgWrapper = buildImageStandIn(
        cardEl,
        'card-poster',
        standIn,
        this.app
      );
      cardEl.classList.add('has-poster');
      // Built for every stand-in, since the fade mode's veil lives in it, and after the fill: setIcon clears the parent's first child when it is not already the wanted SVG, so a gradient built first would be deleted
      bgWrapper.createDiv('poster-gradient');
    }

    // BACKDROP: absolute-positioned image fills entire card
    if (format === 'backdrop' && hasImage) {
      const bgWrapper = cardEl.createDiv('card-backdrop');
      cardEl.classList.add('has-backdrop');
      // draggable: 'false' retargets the WebKit long-press drag to the nearest draggable ancestor, so the card lifts rather than a bare image (odkb/ios-webkit-quirks.md, "Long-press image drag retargets on `draggable="false"`").
      const img = bgWrapper.createEl('img', {
        attr: { alt: '', draggable: 'false' },
      });
      // See the poster branch
      assignFrame(img, imageUrls[0]);
      setupBackdropImageLoader(img, cardEl, imageUrls, {
        signal,
        onLayoutUpdate: this.imageLayoutCallback,
        onFailed: () => resyncCardStructure(cardEl),
        refill: createReserveRefill(card.reserveImageUrls),
      });
    }

    // BACKDROP, stand-in — see the poster stand-in branch for why it is separate
    if (format === 'backdrop' && standIn) {
      buildImageStandIn(cardEl, 'card-backdrop', standIn, this.app);
      cardEl.classList.add('has-backdrop');
    }

    // Universal card-body: contains properties and previews
    const bodyEl = cardContent.createDiv('card-body');

    // Poster: scroll gradient on card-content (header + body scroll together)
    if (format === 'poster') {
      setupVerticalScrollGradient(cardContent, signal);
    }

    // Properties - 4-field rendering with 2-set layout (creates top/bottom containers in the lead and the body)
    this.renderProperties(leadEl, bodyEl, card, settings, signal);

    // Determine if card-previews will have children
    const hasTextPreview = card.textPreview;
    const isThumbnailFormat = format === 'thumbnail';
    // Only show thumbnail placeholder when an image source is configured
    const showThumbnail =
      isThumbnailFormat && (hasImageSurface || hasImageSource);
    const previewsHostEl = previewsHostFor(
      leadEl,
      bodyEl,
      card.titleRow,
      textPreviewIndexOf(card, settings)
    );

    // Only create card-previews if it will have children
    let previewsEl: HTMLElement | null = null;
    if (hasTextPreview || showThumbnail) {
      // Insert before the host's own .card-properties-bottom if it exists (DOM order: top → previews → bottom)
      const bottomProps = previewsHostEl.querySelector(
        ':scope > .card-properties-bottom'
      );
      previewsEl = previewsHostEl.createDiv('card-previews');
      if (bottomProps) {
        previewsHostEl.insertBefore(previewsEl, bottomProps);
      }

      if (hasTextPreview && card.textPreview) {
        previewsEl.classList.add('has-text-preview');
        const wrapper = previewsEl.createDiv('card-text-preview-wrapper');
        const previewDiv = wrapper.createDiv('card-text-preview');
        setTextPreviewContent(previewDiv, card.textPreview);
      }

      // Thumbnail (inside card-previews in every position)
      if (showThumbnail) {
        if (hasImage) {
          const imageEl = previewsEl.createDiv('card-thumbnail');
          // One gate for both the scrub wiring and its indicator
          const isScrubbable =
            imageUrls.length > 1 && !settings.disableImageNavigation;
          this.renderImage(
            imageEl,
            imageUrls,
            'thumbnail',
            settings,
            cardEl,
            signal,
            isScrubbable ? imageUrls.slice(0, MAX_MULTI_IMAGES) : null,
            createReserveRefill(card.reserveImageUrls)
          );

          if (isScrubbable)
            createMultiImageIcon(imageEl, 'thumbnail-indicator');
        } else if (standIn) {
          buildImageStandIn(previewsEl, 'card-thumbnail', standIn, this.app);
        } else {
          previewsEl.createDiv('card-thumbnail-placeholder');
          // Only a placeholder child — mark for CSS targeting
          if (!hasTextPreview) {
            previewsEl.classList.add('thumbnail-placeholder-only');
          }
        }
      }

      // text-only: previews has text but no image elements
      if (hasTextPreview && !showThumbnail) {
        previewsEl.classList.add('text-only');
      }
    }

    // Covers: create wrapper AFTER .card-content for bottom/right position
    if (
      format === 'cover' &&
      (hasImageSurface || hasImageSource) &&
      (position === 'bottom' || position === 'right')
    ) {
      this.renderCoverWrapper(
        cardEl,
        imageUrls,
        settings,
        card,
        signal,
        standIn
      );
    }

    // Built here rather than inside createTitleArea, for two reasons that both
    // point this way. The body is in place by now, so a `Left` row lands after it and .card-body stays .card-content's first child.
    // The lead is in place too, so a `Top` row on a card with one finds it and goes ahead of it.
    // And routing it through ensureMarkerRow keeps createTitleArea from becoming a
    // second authority on placement — the helper raises only the ancestry its
    // position needs, so a glyph-only card never gains the empty title area and
    // block that an unconditional build would leave holding a flex gap open.
    // Before syncStructuralClasses, which derives the row's classes from it.
    if (promoted.show) {
      const markerRowEl = ensureMarkerRow(cardEl, promoted.position);
      if (markerRowEl)
        appendTitleMarkers(
          markerRowEl,
          titleGlyph,
          null,
          this.app,
          onIconImageError,
          signal
        );
    }

    syncStructuralClasses(cardEl, bodyEl);

    // Card-level responsive behaviors and poster re-clipping, driven by the renderer's one card size observer. Nothing is clipped here, where the text preview clamp has not yet set the poster's paragraph budget: a Grid view clips once the card is inserted (clipPosterCards), the observer's first delivery clips every other card, and each size change after re-clips.
    // Check if thumbnail stacking is applicable (class toggle for all, DOM move only with text preview)
    const needsThumbnailStacking =
      format === 'thumbnail' && (position === 'left' || position === 'right');

    // Read from the previews' host: a lead-hosted thumbnail is never found in the body, and a stack would then insert it before a previews box the body does not hold
    const thumbnailEl = needsThumbnailStacking
      ? previewsHostEl.querySelector<HTMLElement>(
          '.card-thumbnail, .card-thumbnail-placeholder'
        )
      : null;

    // DOM movement only when text preview exists (otherwise card-previews would be left empty)
    const canMoveThumbnail = needsThumbnailStacking && !!card.textPreview;

    this.observeCardSize(cardEl, {
      signal,
      thumbnailEl,
      previewsEl,
      hostEl: previewsHostEl,
      canMoveThumbnail,
      // Thumbnail starts inside previews; stacking moves it to a sibling of previews in their host
      isStacked:
        canMoveThumbnail && thumbnailEl?.parentElement === previewsHostEl,
      lastClipWidth: 0,
      lastClipHeight: 0,
      lastObservedInlineSize: null,
      lastThumbnailWidth: null,
    });

    // After the size state is captured, so it holds the real .card-thumbnail: in the holder it stays connected and reads 0 wide, which decides no stacking, as a placeholder does. The imageless structure changes what the structural classes derive from.
    if (parkCardPictureIfUnproven(cardEl, signal, this.queueUnparkedCard)) {
      syncStructuralClasses(cardEl, bodyEl);
    }

    // Per-card cleanup for individual teardown (virtual scrolling)
    // All operations are idempotent — safe if batch cleanup() also runs
    const cleanup = () => {
      abortController.abort();
      // Dropped here rather than at the next full render, or a scroll session would keep every card it ever mounted reachable until then
      this.cardAbortControllers.delete(abortController);
      this.cardSizeObserver?.unobserve(cardEl);
      this.cardSizeStates.delete(cardEl);
      // Pop scope if this card was focused (blur listener removed by abort, so popScope never fires)
      if (cardScope && this.activeScope === cardScope) {
        this.app.keymap.popScope(cardScope);
        this.activeScope = null;
      }
      if (this.tabStopCard === cardEl) {
        this.handOffTabStop(cardEl, keyboardNav?.containerRef.current ?? null);
      }
    };

    return { el: cardEl, cleanup };
  }

  /** Registers a card with the renderer's card size observer, rebuilding the observer when the card lives in a different window from the last. */
  private observeCardSize(cardEl: HTMLElement, state: CardSizeState): void {
    const win = getOwnerWindow(cardEl);
    let observer = this.cardSizeObserver;
    if (!observer || win !== this.cardSizeObserverWin) {
      observer?.disconnect();
      // The owner window's own constructor — an observer built in another window never delivers for this window's elements
      observer = new win.ResizeObserver((entries) =>
        this.handleCardResize(entries)
      );
      this.cardSizeObserver = observer;
      this.cardSizeObserverWin = win;
    }
    this.cardSizeStates.set(cardEl, state);
    observer.observe(cardEl);
  }

  /** One delivery for every card that resized: all size reads first, then the compact and thumbnail writes, then the text preview clamp of the cards whose thumbnail stacked or unstacked, then poster clipping batched across the resized cards. A content-hidden card is written with no size read, from the delivery's own border-box width, the box offsetWidth rounds. */
  private handleCardResize(entries: ResizeObserverEntry[]): void {
    // Read at delivery rather than captured at construction: the observer outlives the render that built it, while every card render or in-place update refreshes the context. The context exists whenever the observer does — cleanup() drops both, and the next card drawn rebuilds both.
    const breakpoint = this.renderContext?.settings.compactBreakpoint ?? 0;
    const resized: Array<{
      cardEl: HTMLElement;
      state: CardSizeState;
      cardWidth: number;
      /** Null when the card has no connected thumbnail to stack. */
      thumbnailWidth: number | null;
      /** Null when the card is not a clippable poster card. */
      clipHeight: number | null;
    }> = [];
    /** Content-hidden cards whose delivery changed their width, decided from the entry alone. */
    const hiddenResized: Array<{
      cardEl: HTMLElement;
      state: CardSizeState;
      cardWidth: number;
    }> = [];

    // Read phase
    for (const entry of entries) {
      const cardEl = entry.target as HTMLElement;
      const state = this.cardSizeStates.get(cardEl);
      // Guard against race with cleanup or element removal
      if (!state || state.signal.aborted || !cardEl.isConnected) continue;
      const observedInlineSize = entry.borderBoxSize[0].inlineSize;
      const widthChanged = observedInlineSize !== state.lastObservedInlineSize;
      state.lastObservedInlineSize = observedInlineSize;
      // No size read on a content-hidden card (dimension reads trigger Chromium warnings): a width change is written from the entry below, as this delivery is spent and a reveal need not bring another. Rounded like offsetWidth, so this write and the card's next visible one agree at a boundary width. A height-only delivery writes nothing — compact mode and thumbnail stacking follow width alone.
      if (cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) {
        if (widthChanged) {
          hiddenResized.push({
            cardEl,
            state,
            cardWidth: Math.round(observedInlineSize),
          });
        }
        continue;
      }

      // Use offsetWidth (border-box, rounded) to match syncResponsiveClasses.
      // contentRect.width is content-box subpixel — at boundary widths (e.g.
      // 389.5 vs offsetWidth 406) the two disagree and create an infinite toggle loop.
      const cardWidth = cardEl.offsetWidth;

      // Skip if card hasn't been sized yet (masonry sets width)
      if (cardWidth <= 0) continue;

      const thumbnailWidth = state.thumbnailEl?.isConnected
        ? state.thumbnailEl.offsetWidth
        : null;
      // Remembered for the card's hidden deliveries, zero included: a thumbnail the stylesheet shows is the view's thumbnail size wide, so a zero read is a placeholder, which never shows, and zero decides no stacking in a hidden write as it does in this one. Default settings give every imageless card a placeholder.
      if (thumbnailWidth !== null) state.lastThumbnailWidth = thumbnailWidth;
      resized.push({
        cardEl,
        state,
        cardWidth,
        thumbnailWidth,
        clipHeight: isClippablePosterCard(cardEl) ? cardEl.offsetHeight : null,
      });
    }
    if (resized.length === 0 && hiddenResized.length === 0) return;

    // Write phase
    /** Cards whose thumbnail stacked or unstacked in this delivery, hidden or not. */
    const restacked: HTMLElement[] = [];
    for (const { cardEl, state, cardWidth, thumbnailWidth } of resized) {
      if (
        this.writeResponsiveClasses(
          cardEl,
          state,
          cardWidth,
          thumbnailWidth,
          breakpoint
        )
      ) {
        restacked.push(cardEl);
      }
    }
    for (const { cardEl, state, cardWidth } of hiddenResized) {
      if (cardWidth <= 0) continue;
      const hasThumbnail = state.thumbnailEl?.isConnected === true;
      // No visible delivery has read its thumbnail (it was never shown), so the width stacking needs is unknown: compact mode follows the card width alone and is written now, while stacking waits, recorded, for a pass that can read the thumbnail — the next Masonry correction, under measuring, or the view's reveal re-sync
      if (hasThumbnail && state.lastThumbnailWidth === null) {
        if (breakpoint > 0) {
          cardEl.classList.toggle('compact-mode', cardWidth < breakpoint);
        }
        markStaleResponsiveClasses(cardEl);
        continue;
      }
      if (
        this.writeResponsiveClasses(
          cardEl,
          state,
          cardWidth,
          hasThumbnail ? state.lastThumbnailWidth : null,
          breakpoint
        )
      ) {
        restacked.push(cardEl);
      }
    }

    // A stack change moves the text preview to a new width, so its paragraph clamp, measured at the old one, hides or cuts the wrong lines (measured in Masonry: a stacked card kept the 4 lines its first paragraph took beside the thumbnail, while it showed 2). Batched with its own reads after every write above, and ahead of the poster clip, which reads the paragraph budget the clamp writes. The clamp skips a content-hidden card and records it for its reveal.
    if (restacked.length > 0) initializeTextPreviewClampForCards(restacked);

    // Re-clip poster content whose card size changed. isClippablePosterCard limits imageless cards to Grid, where aspect-ratio constrains their height — a Masonry one's height is free, so there is no box to clip it to.
    const clipCards: HTMLElement[] = [];
    for (const { cardEl, state, cardWidth, clipHeight } of resized) {
      if (clipHeight === null) continue;
      if (
        cardWidth === state.lastClipWidth &&
        clipHeight === state.lastClipHeight
      )
        continue;
      state.lastClipWidth = cardWidth;
      state.lastClipHeight = clipHeight;
      clipCards.push(cardEl);
    }
    // A content-hidden card's clip went stale with its width: the batch clips none, only records it for its reveal to re-clip. Class and ancestor lookups, so this reads no layout.
    for (const { cardEl } of hiddenResized) {
      if (isClippablePosterCard(cardEl)) clipCards.push(cardEl);
    }
    if (clipCards.length > 0) clipPosterStaticOverflowBatch(clipCards);
  }

  /**
   * The compact and thumbnail writes for one card at `cardWidth`, content-hidden or not — no reads, so moving a hidden card's thumbnail forces nothing. `thumbnailWidth` null means nothing to stack.
   *
   * @returns whether the thumbnail stacked or unstacked — its class or its place — which changes the text preview's width
   */
  private writeResponsiveClasses(
    cardEl: HTMLElement,
    state: CardSizeState,
    cardWidth: number,
    thumbnailWidth: number | null,
    breakpoint: number
  ): boolean {
    // Sized and written here, so a skip recorded while it was hidden leaves its reveal nothing to re-sync
    unmarkStaleResponsiveClasses(cardEl);

    // Compact mode
    if (breakpoint > 0) {
      cardEl.classList.toggle('compact-mode', cardWidth < breakpoint);
    }

    // Thumbnail stacking: class toggle + optional DOM move
    const { thumbnailEl, previewsEl } = state;
    if (!thumbnailEl || thumbnailWidth === null) return false;
    const shouldStack =
      thumbnailWidth > 0 &&
      cardWidth < thumbnailWidth * THUMBNAIL_STACK_MULTIPLIER;
    // Either half counts as a restack: the class alone stacks the box in both views (the thumbnail-position rules yield to it, `_masonry-view.scss`, `card/_previews.scss`), so where a class-only writer (`syncResponsiveClasses`) set it first, the text already took its new width, and the move that follows here is what re-clamps it
    let restacked = false;

    if (state.canMoveThumbnail && previewsEl) {
      // Cards with text preview: move thumbnail between card-previews and its host
      if (shouldStack && !state.isStacked) {
        if (cardEl.classList.contains('card-thumbnail-left')) {
          state.hostEl.insertBefore(thumbnailEl, previewsEl);
        } else {
          previewsEl.after(thumbnailEl);
        }
        state.isStacked = true;
        restacked = true;
      } else if (!shouldStack && state.isStacked) {
        previewsEl.appendChild(thumbnailEl);
        state.isStacked = false;
        restacked = true;
      }
    }

    if (cardEl.classList.contains('thumbnail-stack') !== shouldStack) {
      cardEl.classList.toggle('thumbnail-stack', shouldStack);
      restacked = true;
    }
    return restacked;
  }

  /**
   * Clips the clippable poster cards among `cards`. A Grid view calls this last in every post-insert pass, after the text preview clamp — which rewrites a poster's paragraph budget — so a card is clipped in the task that renders it, before virtual scroll can content-hide it: the observer skips hidden cards, leaving the clip to the card's reveal.
   *
   * Seeds each card's last clipped size, so the card size observer's first delivery skips a card clipped here.
   */
  public clipPosterCards(cards: HTMLElement[]): void {
    const clipCards = cards.filter(isClippablePosterCard);
    if (clipCards.length === 0) return;

    // Every size read before the batch's first write
    for (const cardEl of clipCards) {
      // The batch clips no content-hidden card, only records it for its reveal, and reading one's size raises Chromium's content-visibility warning
      if (cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) continue;
      const state = this.cardSizeStates.get(cardEl);
      if (!state) continue;
      state.lastClipWidth = cardEl.offsetWidth;
      state.lastClipHeight = cardEl.offsetHeight;
    }
    clipPosterStaticOverflowBatch(clipCards);
  }

  /**
   * Re-clamps the text previews of `cards` whose width moved since their paragraphs were last measured, for each view's resize settle. The card size observer re-clamps only a card whose thumbnail stacked or unstacked, while any width change moves line breaks (measured in both views: a stacked card narrowed from 233 to 228px kept the 4-line clamp its first paragraph took before, which now ran 5 lines and fit the budget whole). Once per settle rather than per delivery, since a drag delivers every frame.
   *
   * A visible card's width is read, all reads ahead of the clamp's writes, so the batch forces one layout at most. A content-hidden card is compared by its last delivery instead, rounded as `offsetWidth` is, and the clamp records it for its reveal. A clippable poster card is left out: the poster clip re-measures its paragraphs on every clip, and a clamp after the clip would undo its reduced budget.
   *
   * @returns the cards it passed to the clamp, hidden ones included
   */
  public reclampResizedTextPreviews(
    cards: readonly HTMLElement[]
  ): HTMLElement[] {
    const stale: HTMLElement[] = [];
    for (const cardEl of cards) {
      const clampedWidth = getTextPreviewClampWidth(cardEl);
      if (clampedWidth === undefined || isClippablePosterCard(cardEl)) continue;
      let width: number;
      if (cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) {
        const observed =
          this.cardSizeStates.get(cardEl)?.lastObservedInlineSize;
        if (observed == null) continue;
        width = Math.round(observed);
      } else {
        width = cardEl.offsetWidth;
      }
      if (width > 0 && width !== clampedWidth) stale.push(cardEl);
    }
    if (stale.length > 0) initializeTextPreviewClampForCards(stale);
    return stale;
  }

  /** Creates cover wrapper. Only called when format === "cover". */
  private renderCoverWrapper(
    cardEl: HTMLElement,
    imageUrls: string[],
    settings: ResolvedSettings,
    card: CardData,
    signal: AbortSignal,
    /** What fills the cover in place of an image — the cover then has no embed, no img and none of the affordances those carry. */
    standIn: ImageStandIn | null
  ): void {
    const hasImage = imageUrls.length > 0;
    const coverWrapper = cardEl.createDiv(
      hasImage || standIn
        ? 'card-cover-wrapper'
        : 'card-cover-wrapper card-cover-wrapper-placeholder'
    );

    if (standIn) {
      cardEl.classList.add('has-cover');
      buildImageStandIn(coverWrapper, 'card-cover', standIn, this.app);
      return;
    }

    if (hasImage) {
      cardEl.classList.add('has-cover');
      const frameUrls = imageUrls.slice(0, MAX_MULTI_IMAGES);
      const isMulti = !settings.disableImageNavigation && frameUrls.length >= 2;
      // Slide is desktop-only — mobile has no hover arrows or wheel gestures, so a scrub surface (swipe + pen hover) is what mobile uses regardless of the setting.
      const shouldScrub =
        isMulti &&
        (this.app.isMobile || settings.coverNavigationMode === 'scrub');
      const shouldShowSlideCover = isMulti && !shouldScrub;
      // One per surface, so every site that refills this cover's slots shares one bound
      const refill = createReserveRefill(card.reserveImageUrls);

      if (shouldShowSlideCover) {
        const slideCoverEl = coverWrapper.createDiv(
          'card-cover card-cover-slide'
        );
        this.renderSlideCover(
          slideCoverEl,
          frameUrls,
          settings,
          signal,
          refill
        );
      } else {
        const imageEl = coverWrapper.createDiv('card-cover');
        this.renderImage(
          imageEl,
          imageUrls,
          'cover',
          settings,
          cardEl,
          signal,
          shouldScrub ? frameUrls : null,
          refill
        );
        if (shouldScrub) createMultiImageIcon(imageEl, 'multi-image-icon');
      }
    } else {
      cardEl.classList.add(
        'has-cover-placeholder',
        'has-cover-wrapper-placeholder'
      );
      coverWrapper.createDiv('card-cover-placeholder');
    }
  }

  /** A card image's embed with the image viewer trigger wired onto it, and its first image, showing `firstUrl`. The one build every cover and thumbnail image goes through, Slide and scrub frames included. */
  private createImageEmbed(
    parentEl: HTMLElement,
    firstUrl: string,
    settings: ResolvedSettings,
    signal: AbortSignal,
    imgCls?: string[]
  ): { embedEl: HTMLElement; imgEl: HTMLImageElement } {
    const embedEl = parentEl.createDiv('dynamic-views-image-embed');

    // Capture phase, so no handler below the embed can hide the press the image viewer's cursor seed depends on
    embedEl.addEventListener(
      'pointerdown',
      (e) => noteImageViewerTriggerPress(embedEl, e),
      { capture: true, signal }
    );

    embedEl.addEventListener(
      'click',
      (e) => {
        handleImageViewerTrigger(
          e,
          this.app,
          this.viewerHost,
          settings.disableImageViewer
        );
      },
      { signal }
    );

    // draggable: 'false' retargets the WebKit long-press drag to the nearest draggable ancestor, so the card lifts rather than a bare image (odkb/ios-webkit-quirks.md, "Long-press image drag retargets on `draggable="false"`").
    const imgEl = embedEl.createEl('img', {
      cls: imgCls,
      attr: { alt: '', draggable: 'false' },
    });
    // Before setupImageLoadHandler, which reads the src synchronously
    assignFrame(imgEl, firstUrl);
    return { embedEl, imgEl };
  }

  /** The preload wiring every multi-image surface shares: one broken handler and preload state over `urls` — one handler serves every claim of the card's preload state, so splices of the shared array never double up — registered as the image viewer's navigable set for `embedEl` and claimed on hover intent. */
  private createSurfacePreload(
    urls: string[],
    cardEl: HTMLElement,
    embedEl: HTMLElement,
    signal: AbortSignal,
    onReduced: () => void,
    refill: ReserveRefill | undefined,
    context: CardRenderContext
  ): { preloadState: PreloadState; brokenHandler: (url: string) => void } {
    const brokenHandler = createPreloadBrokenHandler(
      urls,
      cardEl,
      onReduced,
      refill,
      embedEl
    );
    const preloadState = createPreloadState(
      urls,
      signal,
      brokenHandler,
      getOwnerWindow(cardEl)
    );
    setViewerImageSet(embedEl, preloadState);
    setupImagePreload(cardEl, preloadState, context.canHoverInput);
    return { preloadState, brokenHandler };
  }

  /** Renders a Slide cover over several images: two stacked images swapped by keyframe animations. */
  private renderSlideCover(
    slideCoverEl: HTMLElement,
    imageUrls: string[],
    settings: ResolvedSettings,
    /** The card's own signal, so the Slide cover comes down with its card as a scrub surface does, and the renderer keeps nothing per Slide cover for an unmounted card. */
    signal: AbortSignal,
    /** Gives a failed frame's slot to the next picture the note holds, shared by the broken handler and the navigator. */
    refill: ReserveRefill
  ): void {
    const cardEl = slideCoverEl.closest<HTMLElement>('.card');
    if (!cardEl) return;
    const context = this.renderContextFor(settings, cardEl);

    // Two stacked images: the frame on screen and the one a slide brings in
    const { embedEl: imageEmbedContainer, imgEl: currentImg } =
      this.createImageEmbed(slideCoverEl, imageUrls[0], settings, signal, [
        'multi-image-frame',
        FRAME_CURRENT_CLASS,
      ]);

    // Next image starts with empty src (draggable: 'false' as on the first)
    imageEmbedContainer.createEl('img', {
      cls: ['multi-image-frame', FRAME_NEXT_CLASS],
      attr: { src: '', alt: '', draggable: 'false' },
    });

    // imageUrls is already capped by MAX_MULTI_IMAGES at the call site
    const { preloadState } = this.createSurfacePreload(
      imageUrls,
      cardEl,
      imageEmbedContainer,
      signal,
      () => slideCoverEl.classList.add('multi-image-single'),
      refill,
      context
    );

    setupImageLoadHandler(currentImg, cardEl, {
      signal,
      onLayoutUpdate: this.imageLayoutCallback,
      onFailed: () => resyncCardStructure(cardEl),
      framesSettleOwnFailure: true,
    });

    // Hover zoom eligibility: only first hovered slide gets zoom effect.
    const hoverZoom = setupHoverZoomEligibility(
      cardEl,
      imageEmbedContainer,
      signal
    );

    // The navigator also watches the first frame, shown above, and steps past it in place if it fails.
    const { navigate, reset } = createSlideNavigator({
      imageUrls,
      imageEmbed: imageEmbedContainer,
      signal,
      refill,
      // The navigator claims for the user's navigations only. Recovery skips the animation, which never claims, or a card whose first image fails while rendering would take the slot from the card the user is swiping.
      preloadState,
      onSlideChange: (nextImg) => {
        // Only set aspect ratio if not yet set by a successful image load (first image may have failed and set default ratio)
        if (!cardEl.dataset.aspectRatioSet) {
          handleImageLoad(nextImg, cardEl, this.imageLayoutCallback);
        }
      },
      onAnimationComplete: () => {
        hoverZoom.clearOnSlideEnd();
      },
      onAllFailed: () => {
        scheduleAllImagesFailed(currentImg, cardEl, {
          signal,
          onLayoutUpdate: this.imageLayoutCallback,
          onFailed: () => resyncCardStructure(cardEl),
        });
      },
      animationDuration: animDurationFor(context, slideCoverEl),
    });

    // Reset to slide 1 when view becomes visible (Read and Edit views are separate DOMs)
    observeVisibilityReset(slideCoverEl, reset);
    signal.addEventListener(
      'abort',
      () => unobserveVisibilityReset(slideCoverEl),
      { once: true }
    );

    createMultiImageIcon(slideCoverEl, 'multi-image-icon');

    const leftArrow = slideCoverEl.createDiv('slide-nav-left');
    setIcon(leftArrow, 'lucide-chevron-left');

    const rightArrow = slideCoverEl.createDiv('slide-nav-right');
    setIcon(rightArrow, 'lucide-chevron-right');

    leftArrow.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        navigate(-1);
      },
      { signal }
    );

    rightArrow.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        navigate(1);
      },
      { signal }
    );

    // No claim on touchstart: a finger merely landing on a cover is not intent, so the swipe claims through the navigation it commits.
    setupSwipeGestures(
      slideCoverEl,
      cardEl,
      navigate,
      signal,
      context.canHover
    );
  }

  /** A cover or thumbnail image: a single picture with its sequential fallback, or, given `scrubbableUrls`, a scrub surface — hover scrub and touch swipe through its frames. */
  private renderImage(
    imageEl: HTMLElement,
    imageUrls: string[],
    format: 'thumbnail' | 'cover',
    settings: ResolvedSettings,
    cardEl: HTMLElement,
    signal: AbortSignal,
    /** Images to scrub through, or null for a plain single image. The caller owns the gate — thumbnails check their own setting, covers check navigation mode. Refilled or spliced in place as frames prove broken. */
    scrubbableUrls: string[] | null = null,
    /** Gives a failed frame's slot to the next picture the note holds — the scrub surface's broken handler, or the sequential fallback once the set is exhausted. A single image takes none: its set holds one picture only when the reserve is empty. */
    refill?: ReserveRefill
  ): void {
    const { embedEl: imageEmbedContainer, imgEl } = this.createImageEmbed(
      imageEl,
      imageUrls[0],
      settings,
      signal
    );

    // Only pass layout callback for covers (thumbnails have fixed CSS height)
    const onLayoutUpdate =
      format === 'cover' ? this.imageLayoutCallback : undefined;
    const onImagesFailed = () => resyncCardStructure(cardEl);
    setupImageLoadHandler(imgEl, cardEl, {
      signal,
      onLayoutUpdate,
      onFailed: onImagesFailed,
      framesSettleOwnFailure: imageUrls.length > 1,
    });

    // Degrading to one valid image drops the multi-image affordances. Covers additionally take `.multi-image-single`, which hides the multi-image icon.
    const markSingle = () => {
      imageEl.classList.remove('multi-image');
      // Give the sidebar its swipe back — a single-image surface no longer owns horizontal touch.
      delete imageEl.dataset.ignoreSwipe;
      if (format === 'cover') imageEl.classList.add('multi-image-single');
    };

    // Fallback to next valid image if current fails (for multi-image cards). A scrub surface recovers through setupFrameRecovery below instead.
    if (imageUrls.length > 1 && scrubbableUrls === null) {
      setupSequentialFallback(imgEl, cardEl, imageUrls, {
        signal,
        onLayoutUpdate,
        onFailed: onImagesFailed,
        refill,
        // Through the frame record, which the image viewer reads its opening index from
        show: (raw) => assignFrame(imgEl, raw),
      });
    }

    // Scrubbing for covers and thumbnails (hover + touch), capped at MAX_MULTI_IMAGES
    if (scrubbableUrls) {
      imageEl.classList.add('multi-image');
      // A scrubbable surface owns horizontal touch, so the sidebar must not also read it as a drawer swipe. Obsidian's detector is a bubble-phase `touchstart` listener on an ancestor container that walks up from the target and bails on the first `data-ignore-swipe`. This path registers only passive `pointer*` listeners and has no `touchstart` to stop, so the attribute is its only way out. Unconditional, NOT gated on the `disableSidebarSwipe` setting: that setting guards the rest of the view against accidental swipes, while here a sidebar opening mid-scrub makes the gesture unusable either way.
      imageEl.dataset.ignoreSwipe = 'true';
      imgEl.classList.add('multi-image-frame', FRAME_CURRENT_CLASS);

      // Thumbnails do not zoom, so only covers need the eligibility wiring, and only on desktop — the zoom CSS is gated to body:not(.is-mobile), so wiring it on mobile would just churn classes no rule reads.
      const hoverZoom =
        format === 'cover' && !this.app.isMobile
          ? setupHoverZoomEligibility(cardEl, imageEmbedContainer, signal)
          : null;
      // Hover zoom survives only until the displayed frame first changes in a hover session
      const dropZoomOnFrameChange = () => hoverZoom?.cancelForFrameChange();

      // Second image element for swipe animation (touch only) (draggable: 'false' as on the current image above)
      const nextImg = imageEmbedContainer.createEl('img', {
        cls: ['multi-image-frame', FRAME_NEXT_CLASS],
        attr: { src: '', alt: '', draggable: 'false' },
      });

      const context = this.renderContextFor(settings, cardEl);

      // Shared broken handler for both hover preload and touch scrub
      const { preloadState, brokenHandler } = this.createSurfacePreload(
        scrubbableUrls,
        cardEl,
        imageEmbedContainer,
        signal,
        markSingle,
        refill,
        context
      );

      const { onFrameBroken, swipe } = setupScrubSurface({
        scrubEl: imageEl,
        cardEl,
        elements: [imgEl, nextImg],
        imageUrls: scrubbableUrls,
        preloadState,
        spliceBroken: brokenHandler,
        onAllFailed: () =>
          scheduleAllImagesFailed(imgEl, cardEl, {
            signal,
            onLayoutUpdate,
            onFailed: onImagesFailed,
          }),
        onRecovered: dropZoomOnFrameChange,
        onFrameChange: () => {
          // A swipe slid this frame in, so the image viewer's close keeps it (restoreViewerSource in core/image-viewer.ts) — only a scrub's frame is resumed or reset there
          imageEl.dataset.slidFrame = '1';
          dropZoomOnFrameChange();
        },
        onLayoutUpdate,
        animationDuration: animDurationFor(context, imageEl),
        isMobile: this.app.isMobile,
        signal,
      });

      /** The set entry the element on screen holds. */
      const shownFrameRaw = (): string | undefined => {
        const roles = roleElements(imageEmbedContainer);
        return roles ? frameRaw(roles.currImg) : undefined;
      };

      // Measured by the first scrub move after a hover entry, not the entry itself: a card scrolling under a stationary cursor fires pointerenter and pointerleave with no move, and a rect read there would force a style recalc mid-scroll for nothing. Closure and DOMRect freed when event listeners are removed via { signal }.
      let cachedRect: DOMRect | null = null;
      // undefined = not measured yet, null = measured and this card has none.
      let cachedDeadRect: DOMRect | null | undefined;

      /**
       * The region around the URL button that scrubbing ignores, in client coordinates — null when this card has no URL button over its image.
       *
       * Every edge is read from a live rect: the card's padding is a Style Settings slider and the icon's box is bigger on mobile, so any literal would be wrong at most settings.
       */
      const getDeadRect = (): DOMRect | null => {
        if (cachedDeadRect !== undefined) return cachedDeadRect;
        const urlButtonEl =
          cardEl.querySelector<HTMLElement>(URL_ICON_SELECTOR);
        const urlButtonRect = urlButtonEl?.getBoundingClientRect();
        const coverRect = (cachedRect ??= imageEl.getBoundingClientRect());
        // An intersection test rather than a position-class check: the button sits at the card's top-right corner in every layout, and the layouts whose image does not reach that corner (a cover-left or cover-bottom image, a left thumbnail) are exactly the ones that need no dead zone. Naming none of them keeps layouts nobody has thought of yet correct for free.
        if (
          !urlButtonRect ||
          urlButtonRect.right <= coverRect.left ||
          urlButtonRect.left >= coverRect.right ||
          urlButtonRect.bottom <= coverRect.top ||
          urlButtonRect.top >= coverRect.bottom
        ) {
          cachedDeadRect = null;
          return null;
        }
        const cardRect = cardEl.getBoundingClientRect();
        // Flush to the card's top and right edges, inset from the icon on the left and bottom by that same edge's own gap, so the zone reads as the button's own margin at any padding or URL button size.
        const gapTop = urlButtonRect.top - cardRect.top;
        const gapRight = cardRect.right - urlButtonRect.right;
        // Clipped to the image, which is also what lets pointerleave tell the two exits apart: moving onto the icon stacked over the image reports a point inside the image, while a geometric exit reports one outside it altogether.
        const left = Math.max(urlButtonRect.left - gapRight, coverRect.left);
        const top = Math.max(cardRect.top, coverRect.top);
        const right = Math.min(cardRect.right, coverRect.right);
        const bottom = Math.min(
          urlButtonRect.bottom + gapTop,
          coverRect.bottom
        );
        cachedDeadRect = new DOMRect(left, top, right - left, bottom - top);
        return cachedDeadRect;
      };

      /** Scrub to the frame under a hover pointer at (x, y). */
      const scrubAt = (x: number, y: number): void => {
        if (signal.aborted || scrubbableUrls.length === 0) return;
        // Movement near the URL button drives nothing — the icon and a matching margin around it are dead for scrubbing, so a pointer traveling to the button does not drag the frame with it. Frozen, not reset: the frame the user scrubbed to is still the one they want when they come back.
        const deadRect = getDeadRect();
        if (deadRect && pointInRect(x, y, deadRect)) return;
        const rect = (cachedRect ??= imageEl.getBoundingClientRect());
        const index = computeScrubIndex(
          x - rect.left,
          rect.width,
          scrubbableUrls.length
        );
        const roles = roleElements(imageEmbedContainer);
        if (!roles) return;
        // A different wanted frame is a visibly different frame, whether its source is ready or still downloading
        const target = scrubbableUrls[index];
        if (frameRaw(roles.currImg) !== target) dropZoomOnFrameChange();
        // The hover pointer drives the frame now, so the image viewer's close resumes or resets it like any scrub
        delete imageEl.dataset.slidFrame;
        applyScrubImage(roles.currImg, target, preloadState, onFrameBroken);
      };

      /** End the hover over the surface: back to the first frame, touch state included — the swipe's reset drops `scrub-hover` with the rest. */
      const endHoverScrub = (): void => {
        // Invalidate cached rect for next hover (handles resize)
        cachedRect = null;
        cachedDeadRect = undefined;
        const shownBefore = shownFrameRaw();
        swipe.reset();
        delete imageEl.dataset.slidFrame;
        if (shownFrameRaw() !== shownBefore) dropZoomOnFrameChange();
      };

      imageEl.addEventListener(
        'pointerenter',
        (e: PointerEvent) => {
          if (!isHoverPointer(e)) return;
          // Invalidated, not measured: a URL button that updateUrlButton added or removed since the last hover must not leave a stale zone behind
          cachedRect = null;
          cachedDeadRect = undefined;
          imageEl.classList.add(SCRUB_HOVER_CLASS);
        },
        { signal }
      );

      imageEl.addEventListener(
        'pointermove',
        (e: PointerEvent) => {
          if (!isHoverPointer(e)) return;
          scrubAt(e.clientX, e.clientY);
        },
        { signal, passive: true }
      );

      imageEl.addEventListener(
        'pointerleave',
        (e: PointerEvent) => {
          if (!isHoverPointer(e)) return;
          // Don't reset while image viewer is open (overlay triggers pointerleave)
          if (this.viewerHost.sessions.has(imageEmbedContainer)) return;
          // pointerleave fires when the pointer moves onto the URL button, which is not a descendant of the cover. Leaving into the dead zone is not leaving the cover. Tested only after a scrub move measured the surface: with none since the entry, nothing was scrubbed, and the leave is a real one.
          const deadRect = cachedRect === null ? null : getDeadRect();
          if (deadRect && pointInRect(e.clientX, e.clientY, deadRect)) return;
          endHoverScrub();
        },
        { signal }
      );

      // The image viewer's close resumes or ends the hover scrub through the same two functions the listeners above call
      setViewerScrubHandle(imageEmbedContainer, {
        resumeAt: scrubAt,
        reset: endHoverScrub,
      });
    }
  }

  /** Update title text node without destroying child elements (extension suffix) */
  public updateTitleText(
    cardEl: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    settings: ResolvedSettings
  ): void {
    const titleTextEl = cardEl.querySelector<HTMLElement>('.card-title-text');
    if (!titleTextEl) return;

    const { displayTitle, isTitleEmpty } =
      SharedCardRenderer.resolveTitleDisplay(card, entry, settings);

    // Find first text node — preserves child elements (.card-title-ext-suffix)
    const textNode = Array.from(titleTextEl.childNodes).find(
      (n) => n.nodeType === Node.TEXT_NODE
    );
    if (textNode) {
      textNode.textContent = displayTitle || '';
    } else if (displayTitle) {
      const extSuffix = titleTextEl.querySelector('.card-title-ext-suffix');
      const newTextNode = cardEl.ownerDocument.createTextNode(displayTitle);
      if (extSuffix) {
        titleTextEl.insertBefore(newTextNode, extSuffix);
      } else {
        titleTextEl.appendChild(newTextNode);
      }
    }

    titleTextEl.classList.toggle('empty-value-marker', isTitleEmpty);
  }

  /**
   * Refresh the leading glyph in place, whether it sits in the title or in the
   * promoted marker row above it.
   *
   * updateTitleText rewrites only the title's first text node, so without this
   * an edit to a note's icon property would leave the old marker on screen
   * until the view was reopened. A titleless card has no title text at all, so
   * the row is the only thing that could carry the change.
   *
   * Resolved against the full chain rather than card.icon alone: the Icon
   * property may hold an image, text, an html value or a color as well as a
   * Lucide icon.
   */
  private updateTitleIcon(
    cardEl: HTMLElement,
    card: CardData,
    settings: ResolvedSettings
  ): void {
    // hasTitle from the DOM rather than from settings: the title element is
    // exactly what the render path promoted against.
    const hasTitle = !!cardEl.querySelector('.card-title');
    const promoted = resolvePromotedMarkers(card, this.app, hasTitle, settings);
    const glyph = promoted.glyph;
    const titleTextEl = cardEl.querySelector<HTMLElement>('.card-title-text');
    let markerRowEl = cardEl.querySelector<HTMLElement>('.card-title-markers');

    if (markerRowEl && !promoted.show) {
      // A header left holding nothing would keep its gap open. The block may
      // still hold a title, so it only goes when the row was its sole occupant.
      // Covers a `Left` row and a `Top` row above a lead too, without a branch: homed on the title block it leaves a title behind, and on .card-content it has neither ancestor, so both lookups answer null and both guards skip.
      const titleAreaEl = markerRowEl.closest<HTMLElement>('.card-title-area');
      const blockEl = markerRowEl.closest<HTMLElement>('.card-title-block');
      removeReleasingImages(markerRowEl);
      markerRowEl = null;
      if (blockEl && blockEl.childElementCount === 0) blockEl.remove();
      if (titleAreaEl && titleAreaEl.childElementCount === 0)
        titleAreaEl.remove();
    }

    if (promoted.show) {
      // Unconditional, not gated on the row being absent: a glyph gained by a card that had none would otherwise wait for a full re-render.
      markerRowEl = ensureMarkerRow(cardEl, promoted.position);
      if (!markerRowEl) return;
    }

    // The row when the glyph is promoted, the title's text span otherwise. Both
    // hold the same marker elements, so every branch below is shared.
    const containerEl = markerRowEl ?? titleTextEl;
    if (!containerEl) return;

    // Exactly one container may hold the glyph. A title built while the glyph
    // was still beside it keeps that span, which would show the glyph twice
    // once the row takes over.
    const staleTitleIconEl =
      markerRowEl && titleTextEl?.querySelector('.card-title-icon');
    if (staleTitleIconEl) removeReleasingImages(staleTitleIconEl);

    let iconEl = containerEl.querySelector<HTMLElement>('.card-title-icon');

    if (!glyph) {
      if (iconEl) removeReleasingImages(iconEl);
      return;
    }

    // prepend rather than insert before the text node: the build order is icon,
    // ext, text, so inserting before the text would land the icon after
    // .card-title-ext and show it on the wrong side of the extension badge.
    iconEl ??= containerEl.createSpan({
      cls: 'card-title-icon',
      prepend: true,
    });
    fillTitleGlyph(iconEl, glyph, this.app, () =>
      this.dropFailedIconImage(cardEl, card, settings)
    );
  }

  /** A failed Icon property image leaves no empty box or row: redraw the slot now as if the property named nothing, then queue the card for the unpark pass, whose pass list is every pass an in-place content change needs, since the card's outer box may not change. Batched rather than run per error: a burst of failures, as when a template shares one unreachable icon URL across many notes, would otherwise force two or three layouts per card in error tasks that can share a frame. CardData is not touched, so the next draw tries the image again, as covers do. */
  private dropFailedIconImage(
    cardEl: HTMLElement,
    card: CardData,
    settings: ResolvedSettings
  ): void {
    this.updateTitleIcon(cardEl, { ...card, iconImage: undefined }, settings);
    this.queueUnparkedCard(cardEl);
  }

  /**
   * Surgically update title, subtitle, properties, and text preview DOM
   * for an existing card. Callers MUST rebuild CardData via
   * basesEntryToCardData() BEFORE calling this — passing stale CardData
   * renders outdated title, subtitle, and properties with no error signal.
   * Callers MUST also run initializeTextPreviewClampForCards() over the updated cards once their loop ends: the per-paragraph clamp is batched there, one forced layout per pass rather than one per card.
   */
  public updateCardContent(
    cardEl: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    settings: ResolvedSettings
  ): void {
    // Unguarded, unlike the render path: this card element is being reused, so
    // an override the new data no longer carries has to be taken off it.
    applyCardColorOverrides(cardEl, card.colorOverrides);
    this.updateTitleText(cardEl, card, entry, settings);
    this.rerenderSubtitle(cardEl, card, settings);
    this.rerenderProperties(cardEl, card, settings);
    // The previews' host, so text added in place lands where the render path builds it: the lead when the text preview property sits above the title
    const bodyEl = cardEl.querySelector<HTMLElement>('.card-body');
    updateTextPreviewDOM(
      cardEl,
      card.textPreview || '',
      bodyEl
        ? previewsHostFor(
            cardEl.querySelector<HTMLElement>('.card-lead'),
            bodyEl,
            card.titleRow,
            textPreviewIndexOf(card, settings)
          )
        : undefined
    );
    this.updateUrlButton(cardEl, card);
    // A `Left` row sits on .card-content whatever the body holds, so an edit that empties the body leaves it in place and visible.
    this.updateTitleIcon(cardEl, card, settings);
    // Last — every class here, the URL clearance marks included, is derived
    // from the DOM the calls above just rewrote.
    resyncCardStructure(cardEl);
  }

  /** Compare old/new CardData image URLs to detect image changes */
  static hasImageChanged(
    oldCard: CardData | undefined,
    newCard: CardData
  ): boolean {
    // A color occupies the same slot as an image, so editing `red` to `blue`
    // is an image change — without this it would take the surgical path, which
    // never touches the cover, and the card would keep the old color.
    if (oldCard?.imageColor !== newCard.imageColor) return true;
    // Same slot again: editing `mails` to `star` changes no URL, so without this
    // the patch path would leave the old glyph in place.
    if (oldCard?.imageIcon !== newCard.imageIcon) return true;
    // And once more for the text, which occupies the same slot as all three.
    if (oldCard?.imageText !== newCard.imageText) return true;
    // And for an html value, the fifth stand-in in that slot.
    if (oldCard?.imageHtml !== newCard.imageHtml) return true;
    const oldUrl = oldCard?.imageUrl;
    const newUrl = newCard.imageUrl;
    if (!oldUrl && !newUrl) return false;
    if (!oldUrl || !newUrl) return true;
    const oldArr = Array.isArray(oldUrl) ? oldUrl : [oldUrl];
    const newArr = Array.isArray(newUrl) ? newUrl : [newUrl];
    if (oldArr.length !== newArr.length) return true;
    return oldArr.some((url, i) => url !== newArr[i]);
  }

  /** Whether the title property's own value carries the file extension: such a title shows the basename, and the extension returns as the styled suffix. */
  private static titleCarriesExtension(settings: ResolvedSettings): boolean {
    const titleProp = settings.titleProperty || '';
    return titleProp === 'file.name' || titleProp === 'file.fullname';
  }

  /** Resolve display title, detecting empty values for the marker. */
  private static resolveTitleDisplay(
    card: CardData,
    entry: BasesEntry,
    settings: ResolvedSettings
  ): { displayTitle: string; isTitleEmpty: boolean } {
    const rawTitle = SharedCardRenderer.titleCarriesExtension(settings)
      ? entry.file.basename
      : card.title;
    const isTitleEmpty = !rawTitle && !!settings.titleProperty;
    const displayTitle = isTitleEmpty ? EMPTY_VALUE_MARKER : rawTitle;
    return { displayTitle, isTitleEmpty };
  }

  /**
   * Point an existing URL button at a URL: href, tooltip label, external-link
   * attributes, drag ghost text, and the dataset copy the drag and
   * context-menu handlers read so a surgical update needs no re-binding.
   *
   * `clearNonWebAttrs` is the one real difference between the two callers. A
   * freshly created anchor has no target/rel to remove, while one being updated
   * may still carry them from a web URL that has since become a custom URI.
   */
  private static applyUrlToButton(
    iconEl: HTMLAnchorElement,
    urlValue: string,
    clearNonWebAttrs: boolean
  ): void {
    iconEl.href = urlValue;
    iconEl.setAttribute('aria-label', urlValue);
    // target/rel do not decide whether the URL opens in a tab — the click
    // handler resolves the pane via resolveUrlPaneType.
    // Set for the middle-click and context-menu opens the handler never sees.
    if (isWebUrl(urlValue)) {
      iconEl.target = '_blank';
      iconEl.rel = 'noopener noreferrer';
    } else if (clearNonWebAttrs) {
      iconEl.removeAttribute('target');
      iconEl.removeAttribute('rel');
    }
    const dragText = iconEl.querySelector('.dynamic-views-drag-text');
    if (dragText) dragText.textContent = urlValue;
    iconEl.dataset.dynamicViewsUrlValue = urlValue;
  }

  /** Shared click behavior for the property-text external link and the card's URL button. */
  private openWebUrlFromClick(
    e: MouseEvent,
    url: string,
    anchorEl: HTMLElement
  ): void {
    // The parser never builds an anchor for these; this guards any other route a URL reaches an anchor by, since a default navigation would run it.
    if (isDangerousUrl(url)) {
      e.preventDefault();
      return;
    }
    // Custom schemes keep plain anchor navigation — the web viewer only
    // handles http/https, and window.open is what native does for the rest.
    if (!isWebUrl(url)) return;
    e.preventDefault();
    openUrlInPane(
      this.app,
      url,
      resolveUrlPaneType(e, getOwningLeaf(this.app, anchorEl)),
      getOwnerWindow(anchorEl)
    );
  }

  /**
   * Build the URL button anchor on the card itself, where the stylesheet pins it to the top-right corner.
   *
   * Shared by the render path and updateUrlButton(). The caller owns the
   * listener lifecycle and passes its own signal — the per-render controller at
   * render time, the per-card urlButtonRerenderController on update — so the two
   * lifecycles stay distinct without branching in here.
   */
  private createUrlIcon(
    cardEl: HTMLElement,
    urlValue: string,
    cardPath: string,
    signal: AbortSignal
  ): HTMLAnchorElement {
    const iconEl = cardEl.createEl('a', {
      cls: 'card-url-button text-icon-button svg-icon',
    });
    setIcon(iconEl, 'arrow-up-right');
    // Hidden text for native link drag ghost — Chromium uses textContent
    // to generate the 2-line ghost (title + URL). Without text, only the
    // SVG icon appears as the ghost. Created before the applier fills it, and
    // after setIcon(), which owns the element's existing children.
    iconEl.createSpan('dynamic-views-drag-text');
    SharedCardRenderer.applyUrlToButton(iconEl, urlValue, false);
    // Tabbable as its card's controls are now (isCardControlTabbable), as the checkbox properties are
    iconEl.tabIndex = isCardControlTabbable(cardEl) ? 0 : -1;

    addOpenPressListener(
      iconEl,
      (e) => {
        e.stopPropagation();
        iconEl.ownerDocument.body.querySelector('.tooltip')?.remove();
        const url = iconEl.dataset.dynamicViewsUrlValue ?? urlValue;
        this.openWebUrlFromClick(e, url, iconEl);
      },
      signal
    );
    iconEl.addEventListener(
      'contextmenu',
      (e) => {
        const file = this.app.vault.getAbstractFileByPath(cardPath);
        if (!(file instanceof TFile)) return;
        showFileContextMenu(
          e,
          this.app,
          file,
          iconEl.dataset.dynamicViewsUrlValue ?? urlValue
        );
      },
      { signal }
    );
    // The card-level page preview passes the whole card as targetEl, so Obsidian's
    // document-level cancel never fires for a descendant — a Mod-hover anywhere on
    // this button would preview the note sitting behind it, which is not what the
    // button opens. Cancel from outside the card, the same synthetic-mouseover
    // trick the title link uses, then re-arm on the way back so the rest of the
    // card keeps its preview.
    iconEl.addEventListener(
      'mouseenter',
      () => {
        const cardEl = iconEl.closest<HTMLElement>('.card');
        cardEl?.parentElement?.dispatchEvent(
          new (getOwnerWindow(iconEl).MouseEvent)('mouseover', {
            bubbles: true,
          })
        );
      },
      { signal }
    );
    iconEl.addEventListener(
      'mouseleave',
      (e) => {
        const cardEl = iconEl.closest<HTMLElement>('.card');
        const to = e.relatedTarget;
        if (!cardEl || !(to instanceof Node) || !cardEl.contains(to)) return;
        // A live popover means Obsidian would create a second one over the first
        // mid-load, which reads as a blank flash — and there is nothing to re-arm,
        // since the preview the re-arm exists to restore is already on screen.
        if (this.hoverParent.hoverPopover) return;
        // Replay the card's own enter rather than re-triggering hover-link here —
        // whichever hover regime is active owns that decision, and open-on-title
        // cards have no card-level listener to replay onto.
        cardEl.dispatchEvent(
          new (getOwnerWindow(iconEl).MouseEvent)('mouseenter', {
            bubbles: false,
          })
        );
      },
      { signal }
    );
    const urlDrag = createUrlButtonDragHandlers(this.app, iconEl, urlValue);
    iconEl.addEventListener('dragstart', urlDrag.onDragStart, { signal });
    iconEl.addEventListener('dragend', urlDrag.onDragEnd, { signal });
    iconEl.addEventListener('touchstart', urlDrag.onTouchStart, {
      signal,
      passive: true,
    });
    return iconEl;
  }

  /** Surgically update the URL button on the card */
  private updateUrlButton(cardEl: HTMLElement, card: CardData): void {
    const existingIcon =
      cardEl.querySelector<HTMLAnchorElement>(URL_ICON_SELECTOR);

    if (card.hasValidUrl && card.urlValue) {
      if (existingIcon) {
        SharedCardRenderer.applyUrlToButton(existingIcon, card.urlValue, true);
      } else {
        this.urlButtonRerenderController.get(cardEl)?.abort();
        const urlButtonAbort = new AbortController();
        this.urlButtonRerenderController.set(cardEl, urlButtonAbort);
        this.createUrlIcon(
          cardEl,
          card.urlValue,
          card.path,
          urlButtonAbort.signal
        );
      }
    } else if (existingIcon) {
      this.urlButtonRerenderController.get(cardEl)?.abort();
      this.urlButtonRerenderController.delete(cardEl);
      existingIcon.remove();
    }

    // has-url-icon and the URL clearance marks are re-derived by
    // syncStructuralClasses(), which updateCardContent() runs after this call.
  }

  /**
   * Surgically replace property DOM within an existing card.
   * Used by property-reorder fast path to avoid full card re-render.
   */
  public rerenderProperties(
    cardEl: HTMLElement,
    card: CardData,
    settings: ResolvedSettings
  ): void {
    const bodyEl = cardEl.querySelector<HTMLElement>('.card-body');
    if (!bodyEl) return;
    // Neither created nor removed here: a reorder across the title takes the full render (titleSplitKey in change-detection.ts)
    const leadEl = cardEl.querySelector<HTMLElement>('.card-lead');
    const containers = leadEl ? [leadEl, bodyEl] : [bodyEl];

    // Remove old property containers, releasing their property images
    for (const containerEl of containers) {
      for (const el of containerEl.querySelectorAll(
        ':scope > .card-properties-top, :scope > .card-properties-bottom'
      )) {
        removeReleasingImages(el);
      }
    }

    // Abort previous property controller, create fresh signal
    this.propertyRerenderController.get(cardEl)?.abort();
    const propAbort = new AbortController();
    this.propertyRerenderController.set(cardEl, propAbort);

    // Re-render properties (appends new containers at the end of the lead and the body).
    this.renderProperties(leadEl, bodyEl, card, settings, propAbort.signal);

    // Fix DOM order in each container. The top rows are the first child in every layout, ahead of a stacked thumbnail too, where inserting them before .card-previews dropped them between the two (measured).
    for (const containerEl of containers) {
      const topEl = containerEl.querySelector(':scope > .card-properties-top');
      if (topEl) containerEl.prepend(topEl);
    }
  }

  /**
   * Surgically replace subtitle DOM within an existing card.
   * Handles three transitions: subtitle appeared, disappeared, or changed value.
   */
  public rerenderSubtitle(
    cardEl: HTMLElement,
    card: CardData,
    settings: ResolvedSettings
  ): void {
    const subtitleEl = cardEl.querySelector<HTMLElement>('.card-subtitle');
    const hasSubtitle = !!(settings.subtitleProperty && card.subtitle);

    // Subtitle disappeared: remove stale element and abort its controller
    if (subtitleEl && !hasSubtitle) {
      this.subtitleRerenderController.get(cardEl)?.abort();
      this.subtitleRerenderController.delete(cardEl);
      removeReleasingImages(subtitleEl);
      return;
    }

    // No subtitle before or after: nothing to do
    if (!hasSubtitle) return;

    // Subtitle appeared: build it into the title block.
    let targetEl = subtitleEl;
    if (!targetEl) {
      const parentEl = cardEl.querySelector<HTMLElement>('.card-title-block');
      if (!parentEl) return;
      targetEl = parentEl.createDiv('card-subtitle');
      targetEl.tabIndex = -1;
    } else {
      // Subtitle changed: clear old content, releasing its property images first, since a detached img keeps downloading
      releaseCardImages(targetEl);
      targetEl.empty();
    }

    // Abort previous subtitle controller, create fresh signal
    this.subtitleRerenderController.get(cardEl)?.abort();
    const propAbort = new AbortController();
    this.subtitleRerenderController.set(cardEl, propAbort);

    this.renderSubtitleContent(
      targetEl,
      card,
      settings,
      this.renderContextFor(settings, cardEl),
      propAbort.signal
    );
  }

  /** Fills a subtitle with its property's value — shared by the card render and the surgical re-render, so the two cannot drift. */
  private renderSubtitleContent(
    subtitleEl: HTMLElement,
    card: CardData,
    settings: ResolvedSettings,
    context: CardRenderContext,
    signal: AbortSignal
  ): void {
    this.renderPropertyContent(
      subtitleEl,
      settings.subtitleProperty,
      card.subtitle,
      card,
      context.subtitleSettings,
      context,
      signal,
      'subtitle',
      // isTimestampProperty covers file timestamps only; the flag catches a
      // frontmatter date property
      isTimestampProperty(settings.subtitleProperty, settings) ||
        card.subtitleIsDate === true
    );
  }

  /**
   * Renders property fields for a card using dynamic property array
   * @param leadEl - The card's `.card-lead`, which takes the rows above the title, or null when it has none: the title's place then puts nothing anywhere, and only cuts pairing
   */
  private renderProperties(
    leadEl: HTMLElement | null,
    bodyEl: HTMLElement,
    card: CardData,
    settings: ResolvedSettings,
    signal: AbortSignal
  ): void {
    const props = card.properties;
    if (!props || props.length === 0) return;

    const context = this.renderContextFor(settings, bodyEl);
    const { invertPairingSet, hideMissing, hideEmptyMode } = context;
    const excludeSet = context.renderedElsewhere;

    // Find text preview property position in the original property list (before filtering)
    // Used for position-based top/bottom split, and as a boundary between pairing runs: no pair straddles it, so every set lands wholly above or below the text preview
    const textPreviewIndex = textPreviewIndexOf(card, settings);
    // Where the title cuts the rows, the second boundary. The row at it may be a plain row (a smart timestamp swap, see titleSplitRow): it renders below the title and can pair with the row after it, never upward
    const titleRow = card.titleRow;
    const cuts = [textPreviewIndex, titleRow].filter((cut) => cut >= 0);

    // Pre-filter: exclude collapsed, excluded, and padding properties
    const visibleProps: VisibleProperty[] = [];
    for (let idx = 0; idx < props.length; idx++) {
      const prop = props[idx];
      // Empty-name properties are padding slots — exclude them
      if (!prop.name) continue;
      // Skip properties rendered elsewhere (text preview, title, subtitle)
      if (excludeSet.has(prop.name)) continue;
      const stringValue = typeof prop.value === 'string' ? prop.value : null;
      if (
        shouldCollapseField(
          stringValue,
          prop.name,
          hideMissing,
          hideEmptyMode,
          settings.propertyNames
        )
      ) {
        continue;
      }
      visibleProps.push({ ...prop, fieldIndex: idx + 1, originalIndex: idx }); // fieldIndex is 1-based
    }

    // Group visible properties into sets using pairing algorithm
    const sets: Array<{ items: VisibleProperty[]; paired: boolean }> = [];

    // Pre-compute pairs when showPropertiesSideBySide OFF
    const invertPairs = settings.showPropertiesSideBySide
      ? null
      : invertPairsFor(context, visibleProps, cuts);

    let i = 0;
    while (i < visibleProps.length) {
      const current = visibleProps[i];
      const next = i + 1 < visibleProps.length ? visibleProps[i + 1] : null;

      let shouldPair = false;
      if (settings.showPropertiesSideBySide) {
        // ON: pair unless either inverted, or a cut falls between them
        shouldPair =
          next !== null &&
          !invertPairingSet.has(current.name) &&
          !invertPairingSet.has(next.name) &&
          !cuts.some(
            (cut) => current.originalIndex < cut && next.originalIndex >= cut
          );
      } else if (invertPairs) {
        // OFF: check pre-computed pairs (positions among the drawn rows)
        shouldPair = next !== null && invertPairs.get(i) === i + 1;
      }

      if (shouldPair && next) {
        sets.push({
          items: [current, next],
          paired: true,
        });
        i += 2;
      } else {
        sets.push({
          items: [current],
          paired: false,
        });
        i += 1;
      }
    }

    // Position-based split, in DOM order: lead top, lead bottom, body top, body bottom
    const leadTopSets: typeof sets = [];
    const leadBottomSets: typeof sets = [];
    const topSets: typeof sets = [];
    const bottomSets: typeof sets = [];
    // The lead hosts the text preview only when its property sits above the title
    const previewInLead = textPreviewIndex >= 0 && textPreviewIndex < titleRow;

    for (const set of sets) {
      // Properties above the title in the property picker order go in the lead
      if (leadEl && set.items.every((item) => item.originalIndex < titleRow)) {
        const isLeadBottom =
          previewInLead &&
          set.items.every((item) => item.originalIndex > textPreviewIndex);
        (isLeadBottom ? leadBottomSets : leadTopSets).push(set);
        continue;
      }
      // When textPreviewProperty is selected, properties appearing before it in the
      // property picker order go above the text preview, the rest go below
      const isTop =
        textPreviewIndex >= 0 &&
        set.items.every((item) => item.originalIndex < textPreviewIndex);
      (isTop ? topSets : bottomSets).push(set);
    }

    const placements = [
      { hostEl: leadEl, sets: leadTopSets, position: 'top' },
      { hostEl: leadEl, sets: leadBottomSets, position: 'bottom' },
      { hostEl: bodyEl, sets: topSets, position: 'top' },
      { hostEl: bodyEl, sets: bottomSets, position: 'bottom' },
    ] as const;
    if (placements.every((placement) => placement.sets.length === 0)) return;

    const namesAbove = settings.propertyNames === 'above';

    // One field, as a pair half or an unpaired row. Every field has content: visibleProps is pre-filtered with shouldCollapseField on the inputs renderPropertyContent uses, and that always adds a content wrapper, so no field, pair or container is ever left empty
    const renderField = (
      parentEl: HTMLElement,
      item: VisibleProperty,
      posClass?: 'pair-left' | 'pair-right'
    ): void => {
      const fieldEl = parentEl.createDiv(
        `property property-${item.fieldIndex}${posClass ? ` ${posClass}` : ''}`
      );
      this.renderPropertyContent(
        fieldEl,
        item.name,
        item.value,
        card,
        settings,
        context,
        signal,
        'row',
        isTimestampProperty(item.name, settings) || item.isDate === true
      );
    };

    // Render sets into their containers
    // Returns pair count for offset tracking across top/bottom
    const renderSetsInto = (
      container: HTMLElement,
      setsToRender: typeof sets,
      pairIndexOffset: number
    ): number => {
      let pairNum = pairIndexOffset;

      for (const set of setsToRender) {
        if (set.paired) {
          // Paired: create wrapper
          pairNum++;
          const pairEl = container.createDiv(
            `property-pair property-pair-${pairNum}`
          );
          if (!container.classList.contains('has-pairs')) {
            container.classList.add('has-pairs');
          }
          renderField(pairEl, set.items[0], 'pair-left');
          renderField(pairEl, set.items[1], 'pair-right');
        } else {
          // Unpaired: direct child, no wrapper
          renderField(container, set.items[0]);
        }
      }

      return pairNum;
    };

    // Create containers as needed; pairs are numbered on across them in DOM order. Past the early return above, at least one container receives a set, so the rows below always exist
    let pairCount = 0;
    for (const { hostEl, sets: placedSets, position } of placements) {
      if (!hostEl || placedSets.length === 0) continue;
      const containerEl = hostEl.createDiv(
        `card-properties card-properties-${position}${namesAbove ? ' names-above' : ''}`
      );
      pairCount = renderSetsInto(containerEl, placedSets, pairCount);
    }
    // A row's user scroll needs no listener here: the view's one capturing listener covers every row (watchPropertyScrollGradients)
  }

  /**
   * Renders one property's value, into a property row or into the card subtitle.
   * @param settings - The settings the value renders with — a subtitle's are the render context's subtitleSettings
   * @param context - The render's shared reads: the hide-missing and hide-empty modes, list separator and tag hash
   * @param role - `'row'` flattens newlines to spaces and renders tags as `a.tag`. `'subtitle'` keeps newlines for the CSS to lay out, and renders tags as a plain list — the same DOM an array value gets in a subtitle — since they read as ordinary subtitle text and tag styling would restyle a `.tag`.
   * @param isDate - Marks the value as a formatted date, which prints as plain text in a `span.date-wrapper` and skips link parsing — set for both roles.
   */
  private renderPropertyContent(
    container: HTMLElement,
    propertyName: string,
    resolvedValue: unknown,
    card: CardData,
    settings: ResolvedSettings,
    context: CardRenderContext,
    signal: AbortSignal,
    role: PropertyContentRole,
    isDate = false
  ): void {
    if (propertyName === '') {
      return;
    }

    // Coerce unknown to string for rendering (handles Bases Value objects)
    const stringValue =
      typeof resolvedValue === 'string' ? resolvedValue : null;

    if (
      shouldCollapseField(
        stringValue,
        propertyName,
        context.hideMissing,
        context.hideEmptyMode,
        settings.propertyNames
      )
    ) {
      return;
    }

    // Render property name if property names are enabled
    if (settings.propertyNames === 'above') {
      const labelEl = container.createDiv('property-name-above');
      labelEl.textContent = getPropertyDisplayName(
        propertyName,
        settings._displayNameMap
      );
      container.addClass('has-name-above');
    }

    // Add inline name if enabled (as sibling, before property-value)
    if (settings.propertyNames === 'inline') {
      // dir="auto": the label's direction follows the name's first strong letter, so a right-to-left name in the row's direction: ltr keeps its start under the stylesheet's ellipsis cap in both engines (_properties.scss)
      const labelSpan = container.createSpan({
        cls: 'property-name-inline',
        attr: { dir: 'auto' },
      });
      labelSpan.textContent =
        getPropertyDisplayName(propertyName, settings._displayNameMap) + ' ';
      container.addClass('has-name-inline');
    }

    // Wrapper for scrolling content (gradients applied here)
    // tabIndex -1 prevents scrollable div from being in Tab order
    const contentWrapper = container.createDiv('property-value-wrapper');
    contentWrapper.tabIndex = -1;

    // Content container (actual property value)
    const propertyContent = contentWrapper.createDiv('property-value');

    // If no value, show placeholder
    if (!stringValue) {
      const markerSpan = propertyContent.createSpan('empty-value-marker');
      markerSpan.textContent = EMPTY_VALUE_MARKER;
      return;
    }

    // Handle array properties - render as individual spans with separators
    if (stringValue.startsWith(INLINE_LIST_MARKER_PREFIX)) {
      try {
        const arrayData = JSON.parse(
          stringValue.slice(MARKER_SENTINEL.length)
        ) as {
          type: string;
          items: string[];
        };
        if (arrayData.type === 'array' && Array.isArray(arrayData.items)) {
          // Same whitespace-only drop resolveBasesProperty applies where the marker is built, repeated so a marker from any other source cannot render separators between invisible items
          const nonEmptyItems = arrayData.items.filter(
            (item) => item.trim().length > 0
          );
          if (nonEmptyItems.length === 0) return;
          renderListItems(
            propertyContent,
            nonEmptyItems,
            context.listSeparator,
            (itemEl, item) => {
              const itemValue = parseInlineValueMarker(item);
              const drawn = itemValue
                ? this.appendInlineValue(itemEl, itemValue, card, signal, role)
                : null;
              // Only a picture drops the separators beside it: an html value is text, and keeps them
              if (drawn !== null) return drawn === 'picture';
              this.renderTextWithLinks(
                itemEl,
                itemValue?.text ?? item,
                card.path,
                signal
              );
              return false;
            }
          );
          return;
        }
      } catch {
        // Fall through to regular text rendering if JSON parse fails
      }
    }

    // Handle checkbox properties - render as native Obsidian checkbox
    if (stringValue.startsWith(CHECKBOX_MARKER_PREFIX)) {
      try {
        const checkboxData = JSON.parse(
          stringValue.slice(MARKER_SENTINEL.length)
        ) as {
          type: string;
          checked?: boolean;
          indeterminate?: boolean;
        };
        if (checkboxData.type === 'checkbox') {
          // A formula or file property has no key in the note's properties to write, so its checkbox only shows the value. Built as native Bases draws a Boolean value: `disabled="true"`, not a bare `disabled`, since app.css matches `[disabled=true]` to give it pointer-events: none, so a click falls through to the card as on any other property text.
          const editable = isNoteProperty(propertyName);
          // Render-time class, not :has(): the stylesheet lets this row's wrapper stop clipping so the checkbox's focus ring, drawn outside its box, shows whole
          contentWrapper.addClass('has-checkbox');
          const checkboxEl = propertyContent.createEl('input', {
            cls: 'metadata-input-checkbox',
            type: 'checkbox',
            attr: editable ? undefined : { disabled: true },
          });
          // Tabbable as its card's controls are now (isCardControlTabbable): moveTabStop keeps them in step afterward, and a card redrawing its rows reads that here
          checkboxEl.tabIndex = isCardControlTabbable(propertyContent) ? 0 : -1;
          if (checkboxData.indeterminate) {
            checkboxEl.indeterminate = true;
            checkboxEl.dataset.indeterminate = 'true';
          } else {
            checkboxEl.checked = checkboxData.checked ?? false;
            checkboxEl.dataset.indeterminate = 'false';
          }
          if (!editable) return;
          // Make interactive - toggle frontmatter on click
          checkboxEl.addEventListener(
            'click',
            (e) => {
              e.stopPropagation();
              const file = this.app.vault.getAbstractFileByPath(card.path);
              if (!(file instanceof TFile)) return;
              const fmProp = stripNotePrefix(propertyName);
              // Clear indeterminate state on click
              checkboxEl.indeterminate = false;
              checkboxEl.dataset.indeterminate = 'false';
              void this.app.fileManager
                .processFrontMatter(
                  file,
                  (frontmatter: Record<string, unknown>) => {
                    frontmatter[fmProp] = checkboxEl.checked;
                  }
                )
                .catch((error: unknown) => {
                  console.error(
                    'Dynamic Views: failed to update checkbox property',
                    error
                  );
                });
            },
            { signal }
          );
          return;
        }
      } catch {
        // Fall through to regular text rendering if JSON parse fails
      }
    }

    // An image() or icon() value draws in place of its text, and an html() value as formatted text. The early return also keeps a picture-only row clear of the empty-text removal at the end.
    const inlineValue = parseInlineValueMarker(stringValue);
    if (
      inlineValue &&
      this.appendInlineValue(
        propertyContent,
        inlineValue,
        card,
        signal,
        role
      ) !== null
    ) {
      return;
    }
    // One that drew nothing shows its text through the branches below, as a plain text value does
    const displayValue = inlineValue?.text ?? stringValue;

    const tagList = resolveTagList(propertyName, card);

    if (isTimestampProperty(propertyName, settings)) {
      // stringValue is already formatted by data-transform
      const timestampWrapper = propertyContent.createSpan();
      if (settings.propertyNames === 'hide') {
        const iconName = getTimestampIcon(propertyName, settings);
        const iconEl = timestampWrapper.createSpan('timestamp-icon');
        setIcon(iconEl, iconName);
        timestampWrapper.classList.add('has-timestamp-icon');
      }
      if (isDate) {
        appendDate(timestampWrapper, displayValue);
      } else {
        timestampWrapper.appendText(displayValue);
      }

      // One-shot: measure icon alignment from first real timestamp
      // Deferred to rAF so the browser has laid out the new elements
      if (settings.propertyNames === 'hide' && !this.iconAlignmentMeasured) {
        const containerEl =
          timestampWrapper.closest<HTMLElement>('.dynamic-views');
        if (containerEl) {
          this.iconAlignmentMeasured = true;
          getOwnerWindow(containerEl).requestAnimationFrame(() =>
            applyIconOpticalOffset(containerEl)
          );
        }
      }
    } else if (tagList && tagList.length > 0) {
      if (role === 'subtitle') {
        // Same list DOM an array value gets here, so tags read as plain subtitle text: bare names with no click, drag or search.
        renderListItems(
          propertyContent,
          tagList,
          context.listSeparator,
          (itemEl, tag) => {
            itemEl.appendText(tag);
            return false;
          }
        );
      } else {
        this.renderTagAnchors(propertyContent, tagList, signal);
      }
    } else if (isPathProperty(propertyName) && card.path.length > 0) {
      const pathWrapper = propertyContent.createDiv('path-wrapper');
      // Split full path including filename
      const segments = card.path.split('/').filter((f) => f);
      segments.forEach((segment, idx) => {
        const span = pathWrapper.createSpan();
        const isLastSegment = idx === segments.length - 1;
        const segmentClass = isLastSegment
          ? 'path-segment filename-segment'
          : 'path-segment folder-segment';
        const segmentEl = span.createSpan({ cls: segmentClass, text: segment });

        // Make clickable
        const cumulativePath = segments.slice(0, idx + 1).join('/');
        segmentEl.addEventListener(
          'click',
          (e) => {
            e.stopPropagation();
            if (isLastSegment) {
              // Filename segment - reveal file
              if (shouldUseNotebookNavigator(this.app, 'file')) {
                const file = this.app.vault.getAbstractFileByPath(card.path);
                if (
                  file instanceof TFile &&
                  revealFileInNotebookNavigator(this.app, file)
                ) {
                  return;
                }
              }
            } else {
              // Folder segment - navigate to folder
              if (shouldUseNotebookNavigator(this.app, 'folder')) {
                const folder =
                  this.app.vault.getAbstractFileByPath(cumulativePath);
                if (
                  folder instanceof TFolder &&
                  navigateToFolderInNotebookNavigator(this.app, folder)
                ) {
                  return;
                }
              }
            }
            // Fallback to file explorer
            const pathToReveal = isLastSegment ? card.path : cumulativePath;
            const fileExplorer =
              this.app.internalPlugins?.plugins?.['file-explorer'];
            if (fileExplorer?.instance?.revealInFolder) {
              const target = this.app.vault.getAbstractFileByPath(pathToReveal);
              if (target) {
                fileExplorer.instance.revealInFolder(target);
              }
            }
          },
          { signal }
        );

        // Add context menu for all segments
        segmentEl.addEventListener(
          'contextmenu',
          (e) => {
            e.stopPropagation();
            e.preventDefault();
            if (isLastSegment) {
              // Filename segment - show file context menu
              const file = this.app.vault.getAbstractFileByPath(card.path);
              if (file instanceof TFile) {
                showFileContextMenu(e, this.app, file);
              }
            } else {
              // Folder segment - show folder context menu
              const folderFile =
                this.app.vault.getAbstractFileByPath(cumulativePath);
              if (folderFile instanceof TFolder) {
                const menu = new Menu();
                this.app.workspace.trigger(
                  'file-menu',
                  menu,
                  folderFile,
                  'file-explorer'
                );
                menu.showAtMouseEvent(e);
              }
            }
          },
          { signal }
        );

        if (idx < segments.length - 1) {
          span.createSpan({ cls: 'path-separator', text: '/' });
        }
      });
    } else if (isFolderProperty(propertyName) && card.folderPath.length > 0) {
      const folderWrapper = propertyContent.createDiv('path-wrapper');
      // Split folder path into segments
      const folders = card.folderPath.split('/').filter((f) => f);
      folders.forEach((folder, idx) => {
        const span = folderWrapper.createSpan();
        const segmentEl = span.createSpan({
          cls: 'path-segment folder-segment',
          text: folder,
        });

        // Make clickable - reveal folder in file explorer
        const cumulativePath = folders.slice(0, idx + 1).join('/');
        segmentEl.addEventListener(
          'click',
          (e) => {
            e.stopPropagation();
            if (shouldUseNotebookNavigator(this.app, 'folder')) {
              const folderObj =
                this.app.vault.getAbstractFileByPath(cumulativePath);
              if (
                folderObj instanceof TFolder &&
                navigateToFolderInNotebookNavigator(this.app, folderObj)
              ) {
                return;
              }
            }
            // Fallback to file explorer
            const fileExplorer =
              this.app.internalPlugins?.plugins?.['file-explorer'];
            if (fileExplorer?.instance?.revealInFolder) {
              const folderFile =
                this.app.vault.getAbstractFileByPath(cumulativePath);
              if (folderFile) {
                fileExplorer.instance.revealInFolder(folderFile);
              }
            }
          },
          { signal }
        );

        // Add context menu for folder segments
        segmentEl.addEventListener(
          'contextmenu',
          (e) => {
            e.stopPropagation();
            e.preventDefault();
            const folderFile =
              this.app.vault.getAbstractFileByPath(cumulativePath);
            if (folderFile instanceof TFolder) {
              const menu = new Menu();
              this.app.workspace.trigger(
                'file-menu',
                menu,
                folderFile,
                'file-explorer'
              );
              menu.showAtMouseEvent(e);
            }
          },
          { signal }
        );

        if (idx < folders.length - 1) {
          span.createSpan({ cls: 'path-separator', text: '/' });
        }
      });
    } else {
      // Generic property - wrap in div for proper scrolling (consistent with tags/paths)
      const textWrapper = propertyContent.createDiv('text-wrapper');
      // Strip newlines from regular property values (subtitles preserve them — CSS handles display)
      const renderedValue =
        role === 'subtitle' ? displayValue : displayValue.replace(/\n/g, ' ');
      if (isDate) {
        // A formatted date carries no links, so link parsing is skipped
        appendDate(textWrapper, renderedValue);
      } else if (role === 'subtitle') {
        this.renderSubtitleText(textWrapper, renderedValue, card.path, signal);
      } else {
        this.renderTextWithLinks(textWrapper, renderedValue, card.path, signal);
      }
    }

    // Remove propertyContent wrapper if it ended up empty (e.g., tags with no values). A link captioned with nothing or whitespace keeps it, as Bases Cards keeps the line of the empty link `[[note|]]` shows (Obsidian 1.16.0)
    const renderedText = propertyContent.textContent;
    if (
      (!renderedText || renderedText.trim().length === 0) &&
      !propertyContent.querySelector('a')
    ) {
      propertyContent.remove();
    }
  }

  /**
   * Draws an `image()`, `icon()` or `html()` value into `parent`: a row's or subtitle's `.property-value`, or a list item. The subtitle never holds an html value: `resolveBasesProperty` gives it the value's plain text instead.
   * @param role - Decides whether the text an image falls back to keeps its newlines, as the generic branch of `renderPropertyContent` does
   * @returns `'picture'` for an image or icon, `'text'` for an html value, which draws as text and keeps a list's separators, or null when nothing was drawn, so the caller renders `value.text`
   */
  private appendInlineValue(
    parent: HTMLElement,
    value: InlineValue,
    card: CardData,
    signal: AbortSignal,
    role: PropertyContentRole
  ): 'picture' | 'text' | null {
    if (value.type === 'html') {
      const htmlEl = renderHtmlValue(parent, value.text, this.app, {
        media: true,
      });
      // The row guard holds headings, inline font sizes and leftover blocks to one row
      parent.closest('.property-value')?.classList.add('has-html-value');
      // As for an image() value: a still-loading img is 0 wide, so the row's gradient pass re-measures once it has width
      for (const img of Array.from(htmlEl.querySelectorAll('img'))) {
        if (img.complete) continue;
        img.addEventListener('load', () => this.queueImageChange(img), {
          once: true,
          signal,
        });
      }
      return 'text';
    }
    if (value.type === 'icon') {
      setIcon(parent.createSpan('property-icon'), value.name);
      return 'picture';
    }
    const src = resolveInlineImageSrc(value.reference, card.path, this.app);
    if (!src) return null;
    // draggable false, like every plugin img, so a long press lifts the card rather than a bare image. Built outside any image embed, so no image viewer trigger is wired.
    const img = appendImage(parent, src, {
      cls: 'property-image',
      attr: { alt: '', draggable: 'false' },
    });
    // A still-loading img is 0 wide until it loads, so the mount's gradient pass read a scrolling row as not scrollable. A complete one already has its full width (measured), and that pass is right.
    if (!img.complete) {
      img.addEventListener('load', () => this.queueImageChange(img), {
        once: true,
        signal,
      });
    }
    img.addEventListener(
      'error',
      () => {
        // Clearing a src fires error too, and a row already torn down has nothing to replace
        if (!img.isConnected || isClearedImageSrc(img)) return;
        img.remove();
        if (parent.classList.contains('list-item')) {
          this.renderTextWithLinks(parent, value.text, card.path, signal);
          this.queueImageChange(parent);
          return;
        }
        // The same wrapper the render-time fallback builds: the truncation fill rules key on .text-wrapper
        const textWrapper = parent.createDiv('text-wrapper');
        if (role === 'subtitle') {
          this.renderSubtitleText(textWrapper, value.text, card.path, signal);
        } else {
          this.renderTextWithLinks(
            textWrapper,
            value.text.replace(/\n/g, ' '),
            card.path,
            signal
          );
        }
        this.queueImageChange(textWrapper);
      },
      { once: true, signal }
    );
    return 'picture';
  }

  /** One anchor per tag, opening the tag on click and dragging as it. Row-only — a subtitle tag list renders as plain text instead, see renderPropertyContent. */
  private renderTagAnchors(
    propertyContent: HTMLElement,
    tags: readonly string[],
    signal: AbortSignal
  ): void {
    const tagsWrapper = propertyContent.createDiv('tags-wrapper');
    tags.forEach((tag) => {
      const tagEl = tagsWrapper.createEl('a', {
        cls: 'tag',
        text: tag,
        href: '#',
        attr: { 'data-tag': tag },
      });
      tagEl.draggable = true;
      tagEl.tabIndex = -1;
    });
    // Delegated, one listener per event for the whole wrapper rather than two closures per tag. The drag handler's hover cleanup still finds the card: it walks up from currentTarget, which is the wrapper.
    const tagFromEvent = (e: Event): string | undefined => {
      const target = e.target as HTMLElement | null;
      return target?.closest?.<HTMLElement>('a.tag')?.dataset.tag;
    };
    tagsWrapper.addEventListener(
      'dragstart',
      (e) => {
        const tag = tagFromEvent(e);
        if (tag !== undefined) createTagDragHandler(this.app, tag)(e);
      },
      { signal }
    );
    tagsWrapper.addEventListener(
      'click',
      (e) => {
        const tag = tagFromEvent(e);
        if (tag === undefined) return;
        e.preventDefault();
        openTagSearch(this.app, tag);
      },
      { signal }
    );
  }
}
