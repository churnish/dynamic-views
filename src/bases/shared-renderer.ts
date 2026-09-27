/**
 * Shared Card Renderer for Bases Views
 * Consolidates duplicate card rendering logic from Grid and Masonry
 */

/** Hover parent type — Obsidian stores the active HoverPopover here and auto-dismisses on replacement. */
/* `hide()`, NOT `unload()`: Obsidian's popover runs `onHide()` and then `unload()` from inside `hide()`, and `onHide` is what clears `parent.hoverPopover` — guarded on `=== this`, so a popover only ever releases its own slot. Calling `unload()` directly skips that, leaving the parent pointing at a dead popover, which every `if (hoverParent.hoverPopover)` check then reads as "a preview is live" for the rest of the view's life. Verified against app.js, where `onShow` dismisses a previous popover the same way. */
type HoverParent = { hoverPopover: { hide(): void } | null };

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
  setTextPreviewContent,
  updateTextPreviewDOM,
} from '../core/text-preview-dom';
import {
  setupImageLoadHandler,
  setupBackdropImageLoader,
  handleImageLoad,
  scheduleAllImagesFailed,
  setKnownAspectRatio,
  forgetBrokenUrls,
  markImageBroken,
} from '../core/image-loader';
import { isClearedImageSrc } from '../core/image';
import { showFileContextMenu } from '../core/context-menu';
import {
  updateScrollGradient,
  setupScrollGradients,
  setupElementScrollGradient,
  setupVerticalScrollGradient,
} from '../core/scroll-gradient';
import {
  getTimestampIcon,
  isTimestampProperty,
  splitDateSegments,
} from '../core/render-utils';
import {
  createCardDragHandler,
  createExternalLinkDragHandler,
  createTagDragHandler,
  createUrlButtonDragHandlers,
} from '../core/drag';
import { hasBodyClass } from '../utils/body-class';
import { clearCardSpacingCache } from '../utils/card-spacing';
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
} from '../core/image-viewer';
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
  repairEnumValue,
  type ValidatedViewKey,
} from '../core/view-validation';
import { createConfigGetters } from '../core/settings-schema';
import { applyOpenFileActionClass } from '../core/open-file-action';
import { hasCardImage } from '../core/virtual-scroll';
import { releaseCustomClasses } from './change-detection';
import { swapExclusiveClass } from '../utils/class-swap';
import { getFileExtInfo, getFileTypeIcon } from '../utils/file-extension';
import { emojiAdvanceUnits } from '../utils/emoji-value';
import type DynamicViews from '../../main';
import { DISPLAY_SETTINGS } from '../constants';
import type {
  HideEmptyMode,
  ResolvedSettings,
  LayoutSource,
  ViewDefaults,
} from '../types';
import {
  cancelHoverZoom,
  createPreloadBrokenHandler,
  createPreloadState,
  createSlideshowNavigator,
  getCachedBlobUrl,
  setupHoverZoomEligibility,
  setupImagePreload,
  setupSwipeGestures,
} from '../core/slideshow';
import {
  canHover,
  canHoverInput,
  canPrimaryHover,
  containerReadsHoverCard,
  deferContainerHoverDrop,
  isHoverPointer,
  markContainerHoverCard,
  setInteractSource,
  setupHoverIntent,
  setupTouchPress,
} from '../core/hover-and-touch';
import { parseCssTimeMs } from '../utils/css-time';
import {
  setupFrameRecovery,
  setupTouchSwipeNavigation,
  observeVisibilityReset,
  unobserveVisibilityReset,
  computeScrubIndex,
  applyScrubImage,
  type TouchSwipeHandle,
} from '../core/multi-image-nav';
import { assignFrame, frameRaw, roleElements } from '../core/frame-state';
import {
  handleArrowNavigation,
  holdKeyboardNavAcrossDelete,
  isArrowKey,
  isImageViewerBlockingNav,
  lapseKeyboardNavHold,
  releaseKeyboardNavHold,
  setCardRingHeld,
  setKeyboardNavActive,
  type FocusManagedContainer,
  type VirtualCardRect,
} from '../core/keyboard-nav';
import {
  CHECKBOX_MARKER_PREFIX,
  CONTEXT_MENU_SUPPRESS_MS,
  MAX_MULTI_IMAGES,
  PHONE_CARD_GAP,
  THUMBNAIL_STACK_MULTIPLIER,
  TOUCH_TAP_THRESHOLD_MS,
  URL_ICON_SELECTOR,
  VISIBLE_BODY_SELECTOR,
} from '../core/constants';
import {
  shouldUseNotebookNavigator,
  navigateToFolderInNotebookNavigator,
  revealFileInNotebookNavigator,
  openTagSearch,
} from '../core/notebook-navigator';
import {
  measureCardPairsBatch,
  registerCardMeasurementIdentity,
} from '../core/property-measure';
import { CONTENT_HIDDEN_CLASS } from '../core/content-visibility';
import {
  isTagProperty,
  isFileProperty,
  isPathProperty,
  isFolderProperty,
  shouldCollapseField,
  computeInvertPairs,
} from '../core/property-helpers';
import { getOwnerWindow } from '../utils/owner-window';
import { getBasesEmbedWrapper } from '../utils/bases-embed';
import {
  clipPosterStaticOverflowBatch,
  handlePosterTapReveal,
  isClippablePosterCard,
  resetPosterClipping,
  resetPosterScroll,
} from '../core/poster';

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

/** renderCard's keyboard navigation option minus the two indices that differ per card — the part a view builds once and hands every card it renders. */
export type CardKeyboardNavHooks = Omit<
  NonNullable<Parameters<SharedCardRenderer['renderCard']>[4]>,
  'index' | 'focusableCardIndex'
>;

const PAIRED_PROPERTY_CLASSES = [
  'dynamic-views-paired-property-left',
  'dynamic-views-paired-property-right',
  'dynamic-views-paired-property-column',
] as const;

/**
 * Every class a mode setting can carry, derived from its allowed-value list.
 *
 * swapExclusiveClass removes only what the group names, so an option added to
 * the enum but missed in a hand-written copy would leave the outgoing class
 * beside the incoming one. Built once at module load — these are not per-render.
 */
function modeClassGroup(
  key: ValidatedViewKey,
  prefix: string
): readonly string[] {
  const values: readonly string[] = VALID_VIEW_VALUES[key];
  return values.map((value) => `${prefix}${value}`);
}

const POSTER_MODE_CLASSES = modeClassGroup('posterDisplayMode', 'poster-mode-');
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

/** Height of the embed chrome above the scroller, read by the drag-drop overlay. */
const EMBED_CHROME_VAR = '--dynamic-views-embed-chrome';

/** Marks a `.bases-embed` wrapper as hosting one of this plugin's views. */
const EMBED_HOST_CLASS = 'dynamic-views-embed';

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
  /** Read only alongside subtitleLines: the scroll class needs both, so it is written only when subtitleLines is. */
  subtitleOverflowScroll?: boolean;
  textPreviewLines?: number;
  imageRatio?: number;
  thumbnailSize?: number;
  cardBorderThickness?: number;
  posterDisplayMode?: 'fade' | 'overlay';
  tint?: 'dark' | 'light' | 'adapt';
  imageFit?: 'crop' | 'contain';
  subtitlePosition?: 'above' | 'below';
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
    // Scroll mode only applies to single-line subtitles — a wrapped subtitle has
    // nothing to scroll, so the wrap rules must stay live in that state.
    el.classList.toggle(
      'subtitle-scroll',
      values.subtitleLines === 1 && values.subtitleOverflowScroll === true
    );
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

  if (values.thumbnailSize !== undefined) {
    el.style.setProperty(
      '--dynamic-views-thumbnail-size',
      `${values.thumbnailSize}px`
    );
  }

  // Feeds --card-border-thickness-fixed, which every border consumer resolves
  // from: the frame, the cover/poster/backdrop insets and the title divider.
  if (values.cardBorderThickness !== undefined) {
    el.style.setProperty(
      '--dynamic-views-card-border-thickness',
      `${values.cardBorderThickness}px`
    );
  }

  // All three swaps run on every onDataUpdated(), so swapExclusiveClass compares
  // before touching classList — an unconditional remove+add would invalidate
  // style for every card below.
  if (values.posterDisplayMode !== undefined) {
    swapExclusiveClass(
      el,
      POSTER_MODE_CLASSES,
      `poster-mode-${values.posterDisplayMode}`
    );
  }

  if (values.tint !== undefined) {
    swapExclusiveClass(el, TINT_CLASSES, `tint-${values.tint}`);
  }

  if (values.imageFit !== undefined) {
    swapExclusiveClass(el, IMAGE_FIT_CLASSES, `image-fit-${values.imageFit}`);
  }

  if (values.subtitlePosition !== undefined) {
    swapExclusiveClass(
      el,
      SUBTITLE_POSITION_CLASSES,
      `dynamic-views-subtitle-position-${values.subtitlePosition}`
    );
  }

  if (values.iconPosition !== undefined) {
    swapExclusiveClass(
      el,
      ICON_POSITION_CLASSES,
      `dynamic-views-icon-position-${values.iconPosition}`
    );
  }
}

/** Append a formatted date with its separator runs wrapped for dimming */
function appendDateSegments(parent: HTMLElement, formatted: string): void {
  const wrapper = parent.createSpan('date-wrapper');
  for (const segment of splitDateSegments(formatted)) {
    if (segment.isSeparator) {
      // Runs carrying their own whitespace (`, `, or the space before AM/PM) are
      // already spaced — padding them too would double the gap.
      const cls = /\s/.test(segment.text)
        ? 'date-separator date-separator-spaced'
        : 'date-separator';
      wrapper.createSpan({ cls, text: segment.text });
    } else {
      wrapper.appendText(segment.text);
    }
  }
}

/**
 * Fill an image surface — cover, thumbnail, poster or backdrop — with an emoji.
 *
 * Two elements, not one, and that is measured rather than stylistic:
 * `container-type: size` on the surface itself resolves `cqmin` to `0px`,
 * because `.card-cover` is padding-driven and its content box has no height. An
 * absolutely-positioned `inset: 0` child does get the full box, so it is that
 * child that becomes the query container and the grandchild that carries the
 * font size. The icon arm needs only one element because an SVG sizes on
 * width/height percentages instead.
 */
function buildImageEmoji(surfaceEl: HTMLElement, emoji: string): void {
  const box = surfaceEl.createSpan('dynamic-views-image-emoji');
  // The glyph is sized to fill the box, so a run has to be divided down or it
  // is N times too wide: it wraps, stacks into a column, and sits left because
  // a wrapped line is not what `place-items: center` centres. A count rather
  // than a class — the value can hold any number of glyphs.
  box.style.setProperty(
    '--dynamic-views-image-emoji-advance',
    String(Math.max(1, emojiAdvanceUnits(emoji)))
  );
  box.createSpan({ text: emoji });
}

/** Current poster display mode from container classes. `null` means neither class is set yet (first call). */
function readPosterDisplayMode(el: HTMLElement): 'fade' | 'overlay' | null {
  if (el.classList.contains('poster-mode-overlay')) return 'overlay';
  if (el.classList.contains('poster-mode-fade')) return 'fade';
  return null;
}

/**
 * Apply per-view CSS classes and variables from settings to the view container
 * Replaces another plugin's body-level classes with view-scoped equivalents
 */
export function applyViewContainerStyles(
  container: HTMLElement,
  settings: ResolvedSettings
): void {
  // Paired property layout. Compared before writing like every other swap here:
  // the embed chrome measurement below reads getBoundingClientRect(), so a tree
  // dirtied for nothing turns that read into a synchronous style+layout flush.
  swapExclusiveClass(
    container,
    PAIRED_PROPERTY_CLASSES,
    `dynamic-views-paired-property-${settings.rightSidePropertyPosition}`
  );

  // Line counts, image sizing, and display-mode classes — shared with the CSS
  // fast-path so both entry points leave the container in the same state.
  applyLineAndModeVariables(container, {
    titleLines: settings.titleLines,
    subtitleLines: settings.subtitleLines,
    subtitleOverflowScroll: settings.subtitleOverflowScroll,
    textPreviewLines: settings.textPreviewLines,
    imageRatio: settings.imageRatio,
    thumbnailSize: settings.thumbnailSize,
    cardBorderThickness: settings.cardBorderThickness,
    posterDisplayMode: settings.posterDisplayMode,
    tint: settings.tint,
    imageFit: settings.imageFit,
    subtitlePosition: settings.subtitlePosition,
    // Through the same resolver the cards use, so the class never says `title`
    // over a view whose cards all stacked their glyph instead. titleProperty is
    // the view-level stand-in for the per-card hasTitle: readBasesSettings blanks
    // it whenever no title can render, and an empty value still renders its
    // marker, so the two only ever diverge onto `top`, whose arms are the same
    // ones `title` leaves in place.
    iconPosition: resolveIconPosition(
      settings.iconPosition,
      !!settings.titleProperty
    ),
  });

  // Not the raw setting: the JS regime is `settings.openOnTitle && !!displayTitle`
  // per card (see renderCard), and resolveTitleDisplay leaves displayTitle empty
  // only when titleProperty is unset — which is a view-level fact. A titleless
  // view renders no title link at all, so it must get the open-on-card text
  // selection, cursors and hover affordance however the plugin setting is set.
  applyOpenFileActionClass(
    container,
    settings.openOnTitle && !!settings.titleProperty
  );

  // Declared here rather than in the edge-inset block below: the colour, height
  // and inset writes all need them, and the first two run before that block.
  const scrollEl = container.closest<HTMLElement>('.bases-view');
  const embedEl = getBasesEmbedWrapper(container);

  for (const setting of VIEW_COLOR_SETTINGS) {
    applyColorSetting(
      container,
      setting,
      settings[setting.key],
      setting.customKey ? settings[setting.customKey] : ''
    );
  }

  if (scrollEl) {
    // View background paints the scroller, not the container — the container is
    // only as tall as its cards, so a short list would leave the pane unpainted.
    applyColorSetting(
      scrollEl,
      VIEW_BACKGROUND_SETTING,
      settings.viewBackgroundColor,
      settings.viewBackgroundColorCustom
    );

    // Embeds have no intrinsic height: core leaves .bases-view at `auto` with
    // `flex: 1 1 auto`, so a long card list grows the note unbounded (#435).
    // The else arm is load-bearing — the same .bases-view can be reused after
    // the embed context changes, and a stale cap would shorten a full-tab view.
    // 0 means "no cap", not a zero-height embed — it must clear the cap rather
    // than write `max-height: 0`.
    if (embedEl && settings.embeddedHeight > 0) {
      scrollEl.style.maxHeight = `${settings.embeddedHeight}px`;
    } else {
      scrollEl.style.removeProperty('max-height');
    }

    // Height of the embed chrome above the scroller — toolbar, search row, error
    // row. The drag-drop overlay is painted on the wrapper, because an absolutely
    // positioned one inside the scroller scrolls away with the content, and the
    // wrapper spans that chrome as well as the scroller. Offsetting the overlay
    // by this keeps it off the toolbar. Measured rather than assumed: the search
    // and error rows collapse to zero height until they have something to show.
    if (embedEl) {
      const chrome = Math.max(
        0,
        Math.round(
          scrollEl.getBoundingClientRect().top -
            embedEl.getBoundingClientRect().top
        )
      );
      const value = `${chrome}px`;
      if (embedEl.style.getPropertyValue(EMBED_CHROME_VAR) !== value) {
        embedEl.style.setProperty(EMBED_CHROME_VAR, value);
      }
      // Marks the wrapper as hosting one of this plugin's views. The wrapper
      // carries nothing identifying the view type, and the alternative — :has()
      // on the child — re-evaluates on every drag state change.
      embedEl.addClass(EMBED_HOST_CLASS);
    }
  }

  // Gap feeds both the CSS `gap` rules and getCardSpacing()'s layout math, so it
  // is written once here. Compare before writing: an unchanged gap needs no style
  // write, and only a changed one leaves getCardSpacing()'s cached answer stale.
  const gapVar = Platform.isPhone
    ? '--dynamic-views-card-spacing-phone'
    : '--dynamic-views-card-spacing-desktop';
  const gapValue = `${Platform.isPhone ? PHONE_CARD_GAP : settings.cardGap}px`;
  if (container.style.getPropertyValue(gapVar) !== gapValue) {
    container.style.setProperty(gapVar, gapValue);
    clearCardSpacingCache(container);
  }

  // Platform-resolved alias. The -desktop/-phone pair above is what the `gap`
  // declarations and getCardSpacing() read; consumers that only need the resolved
  // number use this instead of duplicating every rule behind an .is-phone variant.
  if (container.style.getPropertyValue(CARD_GAP_VAR) !== gapValue) {
    container.style.setProperty(CARD_GAP_VAR, gapValue);
  }

  // Edge inset follows the gap so spacing reads evenly from card to card and from
  // card to pane edge, but floored at the standard inset — gaps below it would
  // otherwise crowd the cards against the pane, and the gap reaches 0.
  //
  // The floor is resolved to a plain length HERE rather than written as a CSS
  // `max()`: Masonry feeds this variable to overflow-clip-margin, which accepts
  // only a plain length and rejects calc()/max() outright — computing 0 and
  // clipping card shadows at the container edge instead of letting them reach
  // past the pane edge. Verified in Chromium: even calc(12px) is rejected. The floor is read from the token rather than hardcoded so it stays
  // tied to --size-4-3, and the dataset guard keeps that to one computed-style
  // read per gap change rather than one per render.
  //
  // Scoped to the scroll element because --bases-view-padding lives there.
  // Skipped inside embeds: an embedded .bases-view takes its inset from
  // --bases-embed-padding, which _grid-masonry-shared.scss owns for the scroll
  // fade, so writing the gap would desync it from the group heading, whose width
  // and negative margins cancel the inset by reading the same variable — at gap
  // 64 that overflowed the heading 51px on each side.
  const gapPx = Platform.isPhone ? PHONE_CARD_GAP : settings.cardGap;
  // Written for embeds too, unlike the inset below: it feeds only scroll-padding,
  // so it cannot desync the embed chrome the way --bases-view-padding would.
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

  // Stays here rather than in applyLineAndModeVariables: the CSS fast-path pairs
  // this toggle with clip/reset transitions that have no counterpart on the
  // full-render path, where cards are rebuilt from scratch anyway.
  container.classList.toggle(
    'poster-static',
    !settings.posterInteractToShowDetails
  );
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
 * Releasing max-height is what keeps the embedded height scoped to one view —
 * the next view type starts from a bare element and writes its own. The
 * per-view cssclasses go the same way, and for the same reason.
 */
export function clearViewContainerStyles(container: HTMLElement): void {
  const scrollEl = container.closest<HTMLElement>('.bases-view');
  if (!scrollEl) return;
  scrollEl.style.removeProperty(VIEW_PADDING_VAR);
  scrollEl.style.removeProperty(SCROLL_PADDING_VAR);
  delete scrollEl.dataset.dynamicViewsGap;
  clearColorSetting(scrollEl, VIEW_BACKGROUND_SETTING);
  scrollEl.style.removeProperty('max-height');
  releaseCustomClasses(scrollEl);
  // The wrapper is Obsidian-owned and outlives this view, so neither the marker
  // nor the chrome offset may be left behind for whatever renders next.
  const embedEl = getBasesEmbedWrapper(container);
  if (embedEl) {
    embedEl.removeClass(EMBED_HOST_CLASS);
    embedEl.style.removeProperty(EMBED_CHROME_VAR);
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

/**
 * Apply CSS-only settings immediately for instant feedback (bypasses throttle)
 * @param subtitleOverflowScroll - The plugin's Scroll one-line subtitles setting, which decides the subtitle-scroll class alongside the view's subtitle line count.
 */
export function applyCssOnlySettings(
  config: BasesViewConfig,
  containerEl: HTMLElement,
  subtitleOverflowScroll: boolean
): void {
  if (!config || !containerEl) return;

  // No fallback given: an unreadable key resolves to undefined rather than a
  // substituted default. See createConfigGetters' own doc for why — this CSS
  // fast path leaves the previous value in place on a stale duplicate config
  // read instead of flashing a default (see staleConfigFallback).
  const { getString, getNumber } = createConfigGetters(config);

  // Skipping an unreadable setting leaves the previous class in place until
  // applyViewContainerStyles writes the validated value. Substituting the
  // default instead would flash it: Obsidian fires duplicate onDataUpdated()
  // calls whose config reads come back empty (see staleConfigFallback).
  const applyColorFromConfig = (
    el: HTMLElement,
    setting: ViewColorSetting
  ): void => {
    const value = getString(setting.key);
    if (value === undefined) return;
    // config.get() has no schema-default fallback, so a Custom field the user
    // never wrote reads back undefined rather than ''. applyColorSetting only
    // reads `custom` when `value` is 'custom' anyway, so an unset field must
    // fall back to '' here rather than aborting the whole preset update.
    const custom = setting.customKey
      ? (getString(setting.customKey) ?? '')
      : '';
    // Out-of-enum values take the same "leave the previous class alone" path as
    // unreadable ones. A hand-edited .base file can carry anything, and the raw
    // string becomes a class name: one containing a space throws
    // InvalidCharacterError out of classList.add, synchronously inside
    // onDataUpdated and before the render is queued — so the render never runs,
    // repairConfig() never repairs the value, and the view stays blank for
    // good. Anything else outside the enum would stick as a class the removal
    // loop, which walks that same enum, can never reach.
    const allowed: readonly string[] = VALID_VIEW_VALUES[setting.key];
    if (!allowed.includes(value)) return;
    applyColorSetting(el, setting, value, custom);
  };

  for (const setting of VIEW_COLOR_SETTINGS) {
    applyColorFromConfig(containerEl, setting);
  }

  const bgScrollEl = containerEl.closest<HTMLElement>('.bases-view');
  if (bgScrollEl) applyColorFromConfig(bgScrollEl, VIEW_BACKGROUND_SETTING);

  // Same repair the cleanup path resets an invalid stored value through,
  // falling back to VIEW_DEFAULTS so the fallback here can never drift from
  // the declared default.
  const posterDisplayMode = repairEnumValue(
    'posterDisplayMode',
    config.get('posterDisplayMode')
  ) as ViewDefaults['posterDisplayMode'];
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

  // Read before the swap — the re-clip decision below needs the outgoing mode.
  const prevMode = readPosterDisplayMode(containerEl);

  const textPreviewLines = getNumber('textPreviewLines');
  applyLineAndModeVariables(containerEl, {
    titleLines: getNumber('titleLines'),
    subtitleLines: getNumber('subtitleLines'),
    subtitleOverflowScroll,
    textPreviewLines,
    imageRatio: getNumber('imageRatio'),
    thumbnailSize: getNumber('thumbnailSize'),
    cardBorderThickness: getNumber('cardBorderThickness'),
    posterDisplayMode,
    tint,
    imageFit,
    subtitlePosition,
  });

  // Recorded outside the poster-static branch too, so re-entering static mode
  // doesn't fire one spurious batch on the first update after the toggle.
  if (
    textPreviewLines !== undefined &&
    lastClippedTextPreviewLines.get(containerEl) !== textPreviewLines
  ) {
    lastClippedTextPreviewLines.set(containerEl, textPreviewLines);
    // Imageless Grid cards are clipped outside static mode too, so their re-clip
    // cannot hang off the poster-static gate — textPreviewLines is CSS-only and
    // never re-renders, so a skipped batch leaves a stale clamp forever.
    const wasStaticBeforeToggle =
      containerEl.classList.contains('poster-static');
    const cards = [
      ...containerEl.querySelectorAll<HTMLElement>('.card.image-format-poster'),
    ].filter((c) =>
      c.classList.contains('has-poster')
        ? wasStaticBeforeToggle
        : !!c.closest('.dynamic-views-grid')
    );
    if (cards.length > 0) clipPosterStaticOverflowBatch(cards);
  }

  // Poster static mode — bidirectional: reset clipping on transition, re-clip if entering static
  const wasStatic = containerEl.classList.contains('poster-static');
  containerEl.classList.toggle(
    'poster-static',
    config.get('posterInteractToShowDetails') !== true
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
  } else if (isStatic && prevMode !== null && posterDisplayMode !== prevMode) {
    // Display mode changed while static — content area size differs (fade has max-height: 70%)
    const win = getOwnerWindow(containerEl);
    win.requestAnimationFrame(() => {
      const posterCards = containerEl.querySelectorAll<HTMLElement>(
        '.card.image-format-poster'
      );
      clipPosterStaticOverflowBatch([...posterCards]);
    });
  }

  // Placement follows the mode in BOTH interaction models, so this sits outside
  // the isStatic branch above. posterDisplayMode is CSS-only and never
  // re-renders, so without this pass the button keeps whichever side it was
  // rendered on when the mode changes.
  if (prevMode !== null && posterDisplayMode !== prevMode) {
    const posterCards = [
      ...containerEl.querySelectorAll<HTMLElement>(
        '.card.image-format-poster.has-poster'
      ),
    ];
    for (const cardEl of posterCards) {
      syncPosterUrlButtonPlacement(cardEl, posterDisplayMode === 'fade');
    }
  }
}

/**
 * Batch-sync responsive classes (compact-mode, thumbnail-stack) for cards, then
 * measure their property pairs.
 * - Phases 1–2: see syncCompactAndStackClasses — skipped at a zero breakpoint
 * - Phase 3: measure property pairs on every card, whatever the breakpoint
 *
 * @param cards - Array of card elements to sync
 * @param compactBreakpoint - Cards narrower than this enter compact mode; 0 turns compact mode off
 * @returns true if any classes were changed (layout may need recalc)
 */
export function syncResponsiveClasses(
  cards: HTMLElement[],
  compactBreakpoint: number
): boolean {
  if (cards.length === 0) return false;
  const anyChanged = syncCompactAndStackClasses(cards, compactBreakpoint);

  // Phase 3: the post-insert measure for fresh cards, whose `.card-body` was still `display: none` when renderProperties ran. After the class toggles, so a card leaving compact mode is measured in this same pass.
  measureCardPairsBatch(cards);

  return anyChanged;
}

/**
 * Phases 1–2 of syncResponsiveClasses. No-op at a zero compact breakpoint.
 * Uses read-then-write pattern to avoid layout thrashing:
 * - Phase 1: Read all card/thumbnail dimensions (1 layout recalc)
 * - Phase 2: Apply all class changes (no layout reads)
 */
function syncCompactAndStackClasses(
  cards: HTMLElement[],
  compactBreakpoint: number
): boolean {
  if (compactBreakpoint === 0) return false;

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
    // Skip content-hidden cards (dimension reads trigger Chromium warnings)
    if (card.classList.contains(CONTENT_HIDDEN_CLASS)) continue;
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
  let anyChanged = false;
  for (const {
    card,
    cardWidth,
    thumb,
    thumbWidth,
    wasCompact,
    wasStacked,
  } of measurements) {
    const shouldBeCompact = cardWidth < compactBreakpoint;
    const shouldBeStacked =
      thumb !== null &&
      thumbWidth > 0 &&
      cardWidth < thumbWidth * THUMBNAIL_STACK_MULTIPLIER;

    if (shouldBeCompact !== wasCompact) {
      card.classList.toggle('compact-mode', shouldBeCompact);
      anyChanged = true;
    }
    if (thumb && shouldBeStacked !== wasStacked) {
      card.classList.toggle('thumbnail-stack', shouldBeStacked);
      anyChanged = true;
    }
  }

  return anyChanged;
}

/**
 * Marks the element a promoted marker row hangs off. Under `Left` and `Right` the
 * row is positioned against it, so it carries the containing block and the
 * reservation for the glyph's height — see card/_title-area.scss.
 */
const MARKER_HOST_CLASS = 'marker-host';

/**
 * Derive the card's structural classes from its current DOM (replaces CSS
 * `:has()` selectors, which invalidate upward across every card).
 *
 * Runs at render time and again after every in-place content update, so every
 * class stays truthful when properties, previews, the header, the title or the
 * URL icon come and go. `toggle(name, condition)` throughout — the function must
 * be idempotent and must clear a class as readily as it sets one.
 *
 * `bodyEl` is nullable only for cards whose body never existed; callers that
 * have a card in hand must look it up rather than pass `null`, or
 * `has-body-content` goes stale and the body stays `display: none`.
 */
export function syncStructuralClasses(
  cardEl: HTMLElement,
  bodyEl: HTMLElement | null
): void {
  // has-body-content: body has visible properties or previews.
  // Drives card-body display:none when empty (prevents gap below subtitle).
  bodyEl?.classList.toggle(
    'has-body-content',
    !!bodyEl.querySelector(VISIBLE_BODY_SELECTOR)
  );
  // has-card-content: card-level flag for cover padding and title divider CSS rules.
  cardEl.classList.toggle(
    'has-card-content',
    !!cardEl.querySelector(VISIBLE_BODY_SELECTOR)
  );
  cardEl.classList.toggle(
    'has-properties-bottom',
    !!cardEl.querySelector('.card-properties-bottom')
  );
  // Prevents cover-only padding reset from zeroing padding on title-only cards.
  cardEl.classList.toggle(
    'has-title-area',
    !!cardEl.querySelector('.card-title-area')
  );
  // Gates the poster header's icon containment strips and the give-backs that pay
  // them back — see card/_title-area.scss.
  // Derived from the DOM rather than from hasValidUrl: a valid URL on a card with
  // neither a header nor a pinned slot renders no icon, and the class must track
  // the icon. The query is card-wide because the icon does not always sit in the
  // header — a poster card with an image parents it to .card instead. One query
  // answers both classes: a second `:scope >` pass walked the same subtree again.
  const urlIcon = cardEl.querySelector<HTMLElement>(URL_ICON_SELECTOR);
  cardEl.classList.toggle('has-url-icon', !!urlIcon);
  // Whether the icon is pinned to the card rather than sitting in the header.
  // Derived from the icon's actual parent, not from has-poster: image failure
  // strips has-poster at runtime without moving the icon, which would flip the
  // header's spacing arms back on for a button that is no longer in the header.
  cardEl.classList.toggle(
    'has-pinned-url-button',
    urlIcon?.parentElement === cardEl
  );
  // Distinguishes a title area holding only the URL button from one that also carries
  // text. The icon alone is the case that collapses onto the cover; a title or
  // subtitle must keep the content area in flow or it would be hidden with it.
  cardEl.classList.toggle(
    'has-title-block',
    !!cardEl.querySelector('.card-title-block')
  );
  // Distinct from has-title-block, which a marker-only card also sets: the title
  // divider must follow the title element itself. A marker-only card has no title
  // to draw a line under; a card whose glyph is promoted above a title still has
  // one, so the two classes are independent rather than opposed.
  cardEl.classList.toggle('has-title', !!cardEl.querySelector('.card-title'));
  // The card carries a promoted marker row at all — which is what the gutter arms
  // need: reserving inline padding on the view would give every icon-less card a
  // phantom gutter, and narrowing it back with :has() is banned at card scale.
  // Says nothing about WHERE the row hangs; the container's position class decides
  // which arms read this, so Top and Bottom set it and read nothing from it.
  const markerRowEl = cardEl.querySelector<HTMLElement>('.card-title-markers');
  cardEl.classList.toggle('has-promoted-markers', !!markerRowEl);
  // The host: the element the row is positioned against under Left and Right.
  // Only .card-body reads the class — .card-content carries its arms whenever the
  // card has a gutter row at all — but it is written wherever the row actually
  // hangs, so the DOM states which box is acting as the host rather than leaving a
  // reader to infer it. Toggled across both candidates because a card element is
  // reused between updates, and a body the row has since left would go on
  // reserving height for a glyph it no longer holds. The title block is not a
  // candidate: `Top` parents the row there, but that position never positions it.
  const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
  for (const candidate of [bodyEl, contentEl]) {
    candidate?.classList.toggle(
      MARKER_HOST_CLASS,
      candidate === markerRowEl?.parentElement
    );
  }
}

/** Move a poster card's URL button between the title area and the card itself.
 *  Fade bottom-aligns the title area, so the button is pinned to the card to reach
 *  its top-right; overlay's title area already sits at the card's top edge and keeps
 *  it. posterDisplayMode is CSS-only, so this runs on the mode switch too — the
 *  render path alone would strand the button on the side it started. */
export function syncPosterUrlButtonPlacement(
  cardEl: HTMLElement,
  pinned: boolean
): void {
  const icon = cardEl.querySelector<HTMLElement>(URL_ICON_SELECTOR);
  if (!icon) return;
  const isPinned = icon.parentElement === cardEl;
  if (isPinned === pinned) return;

  if (pinned) {
    const titleAreaEl = icon.closest<HTMLElement>('.card-title-area');
    cardEl.appendChild(icon);
    // Mirrors updateUrlButton's removal path: a title area the button was the sole
    // occupant of would otherwise keep holding its gap open.
    if (titleAreaEl && titleAreaEl.childElementCount === 0)
      titleAreaEl.remove();
  } else {
    const titleAreaEl =
      cardEl.querySelector<HTMLElement>('.card-title-area') ??
      prependTitleArea(cardEl);
    if (!titleAreaEl) return;
    titleAreaEl.appendChild(icon);
  }
  syncStructuralClasses(
    cardEl,
    cardEl.querySelector<HTMLElement>('.card-body')
  );
}

/**
 * Insert an empty `.card-title-area` as the first child of `.card-content`.
 *
 * Needed when a URL appears on a card that rendered without a title area — the
 * case whenever the Title property is unset, since `readBasesSettings` then blanks
 * the subtitle property too and `createTitleArea` has nothing to render. A bare
 * title area is complete there: `.card-title-block` only exists when a title or
 * subtitle does.
 *
 * Returns null when the card has no `.card-content`. Unreachable in practice —
 * every card renders one unconditionally — so this is defence, not a live case.
 */
function prependTitleArea(cardEl: HTMLElement): HTMLElement | null {
  const contentEl = cardEl.querySelector<HTMLElement>('.card-content');
  if (!contentEl) return null;
  const titleAreaEl = contentEl.createDiv('card-title-area');
  contentEl.prepend(titleAreaEl);
  return titleAreaEl;
}

/**
 * Append the title's leading markers to `parent`: the emoji, else the icon, then
 * the extension badge.
 *
 * The custom icon REPLACES the file-type icon rather than sitting beside it, so a
 * collision is impossible by construction — a file property or a formula resolves
 * for non-Markdown files too, which "only Markdown files carry properties" would
 * not survive. An emoji replaces the whole icon chain, not just the custom icon:
 * without that gate a non-Markdown file carrying an emoji would render its
 * file-type icon AND the emoji.
 *
 * Shared by the title's two build sites and by the promoted marker slot, so all
 * three carry the same elements in the same order and the File type indicator's
 * three modes gate them through the rules they already have. Mode-agnostic on
 * purpose: it builds what the title builds, and CSS decides what shows.
 *
 * `includeGlyph` is what splits the two markers apart when the glyph is promoted:
 * the row takes the emoji or icon and no badge, and the title keeps its Flair
 * badge and no glyph. The badge never promotes — a text badge annotating a
 * filename reads as debris on a row of its own.
 */
function appendTitleMarkers(
  parent: HTMLElement,
  card: CardData,
  extInfo: { ext: string } | null,
  includeGlyph: boolean
): void {
  if (includeGlyph) {
    if (card.emoji) {
      parent.createSpan({ cls: 'card-title-emoji', text: card.emoji });
    } else {
      const icon = card.icon ?? getFileTypeIcon(card.path);
      if (icon) {
        const iconEl = parent.createSpan({
          cls: card.icon ? 'card-title-icon is-custom' : 'card-title-icon',
        });
        setIcon(iconEl, icon);
      }
    }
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
 * the card cannot honour it.
 *
 * `Title` is the only value with a precondition: it needs a title to sit beside.
 * A titleless card falls back to `Top`, the default and the position `Title` most
 * resembles — the alternative is a glyph that renders nowhere. The other four name
 * a side of the card and are meaningful with or without a title, which is why the
 * setting's row is no longer hidden on a titleless view.
 *
 * The one authority for that fallback. Both the container's position class and the
 * marker row's ancestry derive from this, so neither can describe a placement the
 * other did not take.
 */
function resolveIconPosition(
  iconPosition: ResolvedSettings['iconPosition'],
  hasTitle: boolean
): ResolvedSettings['iconPosition'] {
  return iconPosition === 'title' && !hasTitle ? 'top' : iconPosition;
}

/**
 * Whether a card promotes its title glyph out of the title line into a row of its
 * own, and the position it resolved to. WHERE that row then hangs is
 * `ensureMarkerRow`'s business, not this function's.
 *
 * One authority for the render path and the in-place update path, so the two
 * cannot disagree about whether the row exists.
 *
 * Every position but `Title` promotes, and `Title` on a titleless card has already
 * become `Top` by the time the test runs — so the single comparison below covers
 * both ways in.
 *
 * Only an Icon property glyph promotes. The Flair badge annotates a filename and
 * stays beside the title, which is why no `extInfo` comes back — and so does the
 * file-type icon, which the setting does not govern at all: `Position` places the
 * glyph a user chose, not the one the file extension implies. That also keeps a
 * card whose only marker is a file-type glyph out of the promoted path entirely,
 * so it can never hold a row that the File type indicator mode then hides.
 */
function resolvePromotedMarkers(
  card: CardData,
  hasTitle: boolean,
  settings: Pick<ResolvedSettings, 'iconPosition'>
): { show: boolean; position: ResolvedSettings['iconPosition'] } {
  const position = resolveIconPosition(settings.iconPosition, hasTitle);
  return {
    position,
    show: position !== 'title' && !!(card.emoji || card.icon),
  };
}

/**
 * The element a `Left` or `Right` marker row hangs off: the box whose padding box
 * starts where the card's first text does.
 *
 * That is the whole point of the choice. The row is pinned one cap clamp below
 * its host's padding box, so a host whose top the first text does not share makes
 * the offset a sum of the boxes stacked above it instead — which is what left a
 * titleless card's glyph 23px above its text, floating in the row of a
 * button-only header.
 *
 * `.card-content` whenever the card has a title. Its first child is the title
 * area, which carries no margin and no block padding outside poster mode, so the
 * two tops coincide and the clamp lands on the title. `.card-body` takes over when
 * there is no title, because a title area holding only the URL button is header
 * the content box's top no longer describes.
 *
 * Neither the title area nor the title block can host, both measured: the area is
 * the containing block a cover card's absolutely positioned URL button resolves
 * against, and positioning it drops that button out of the card's corner; the
 * block sits inside the area, which poster clips, and a one-line poster title
 * cuts the glyph's bottom 17px off.
 *
 * `.card-body` only when it has visible content. An empty body is `display: none`
 * (see card/_previews.scss), which would take the glyph with it — so a card whose
 * only content is the glyph falls back to `.card-content`, where the row sits at
 * the gutter's own edge and aligns to nothing, there being no text to align to.
 */
function resolveMarkerHost(contentEl: HTMLElement): HTMLElement {
  if (contentEl.querySelector('.card-title-block')) return contentEl;
  const bodyEl = contentEl.querySelector<HTMLElement>('.card-body');
  if (bodyEl?.querySelector(VISIBLE_BODY_SELECTOR)) return bodyEl;
  return contentEl;
}

/**
 * The card's promoted marker row, built if it does not exist yet and re-homed if
 * the element that should hold it has changed.
 *
 * The one authority for which parent the row hangs off, so the render path and
 * the in-place update path cannot place it differently.
 *
 * `Bottom` lands in `.card-content`, appended last: it needs to be there in flow,
 * after `.card-body`, which is exactly what appending to `.card-content` gives —
 * the title block cannot reach past it.
 *
 * `Left` and `Right` are taken out of flow by the CSS and pinned against the box
 * whose top the card's first text shares — see `resolveMarkerHost`. That is
 * `.card-content` for most cards, so those two share `Bottom`'s parent, and
 * `.card-body` on a titleless one.
 *
 * `Top` is the deliberate asymmetry: it stays inside `.card-title-block`, where
 * its spacing was tuned against a container that declares no gap. Moving it to
 * `.card-content` alongside `Bottom` would silently add that box's
 * `--size-2-3` gap under the glyph. It prepends at two levels — first child of
 * the block so the glyph renders above the title rather than under it, and the
 * block precedes the URL button so the markers stay left of it.
 * `prependTitleArea` creates unconditionally — the reuse lives in the `??` at
 * each call site — and without it a titleless card that already carries a
 * button-only header would gain a second one: two flex gaps, with the button
 * stranded in the second.
 *
 * Switching position rebuilds the card (`iconPosition` is in the render hash), so
 * the re-home below never crosses positions. It is there for the boundary that
 * moves without a rebuild: an edit that empties a card's body hands the host back
 * from `.card-body` to `.card-content`, and a row left behind would be hidden
 * along with the body.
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
  if (iconPosition === 'bottom') {
    if (existing) return existing;
    return contentEl.createDiv({ cls: 'card-title-markers' });
  }
  if (!stacked) {
    const hostEl = resolveMarkerHost(contentEl);
    if (existing) {
      if (existing.parentElement !== hostEl) hostEl.appendChild(existing);
      return existing;
    }
    return hostEl.createDiv({ cls: 'card-title-markers' });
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
 * Membership rule: the card already consumes this property's value for something
 * other than a property row. The title and subtitle show it as the card's heading,
 * the text preview as prose, the URL button as a link, the image property as a
 * picture, the icon property as a glyph. Membership is also unconditional —
 * setting one of those declares the property's role, so the row is dropped whether
 * or not the value actually renders. Making it conditional on the other rendering
 * having failed would tie the row's presence to async load state and change card
 * height after render, which is layout shift for a corner case.
 *
 * That rule SUPERSEDES #437, which kept the image property's row on the narrower
 * "renders the property's **text**" boundary and on the argument that a broken
 * reference would otherwise leave the value invisible. Both pickers now offer only
 * properties the view displays, so choosing one is a deliberate act on a visible
 * row, and the row it leaves behind would print `#8a3324` or `party-popper` beside
 * the very swatch or glyph it produced. Do not restore the old behaviour from that
 * issue.
 *
 * The subtitle needs no title test of its own: `readBasesSettings` blanks it
 * whenever the title is empty, so an inert subtitle never reaches here.
 *
 * Every member is a single property name, the image and icon ones included:
 * `readBasesSettings` reduces a hand-edited comma value to its first name before
 * it gets here, matching what the card actually read.
 *
 * Ids are compared against `CardData.properties[].name`, which comes straight from
 * `config.getOrder()` — so both sides are the qualified form (`note.image`), never
 * the bare one.
 */
export function getPropertiesRenderedElsewhere(
  settings: Pick<
    ResolvedSettings,
    | 'titleProperty'
    | 'subtitleProperty'
    | 'textPreviewProperty'
    | 'urlProperty'
    | 'imageProperty'
    | 'iconProperty'
  >
): Set<string> {
  const excluded = new Set<string>();
  if (settings.titleProperty) excluded.add(settings.titleProperty);
  if (settings.subtitleProperty) excluded.add(settings.subtitleProperty);
  if (settings.textPreviewProperty) excluded.add(settings.textPreviewProperty);
  if (settings.urlProperty) excluded.add(settings.urlProperty);
  if (settings.imageProperty) excluded.add(settings.imageProperty);
  if (settings.iconProperty) excluded.add(settings.iconProperty);
  return excluded;
}

/** What the card size observer needs to re-derive one card's size-dependent state. Captured at render time, because a delivery hands the observer nothing but the card element. */
interface CardSizeState {
  /** The card's render signal, aborted when the card is torn down. */
  signal: AbortSignal;
  /** The thumbnail whose width decides stacking — null when the format and position never stack. */
  thumbnailEl: HTMLElement | null;
  previewsEl: HTMLElement | null;
  bodyEl: HTMLElement;
  /** Whether stacking may move the thumbnail. Only with a text preview beside it — without one, `.card-previews` would be left empty. */
  canMoveThumbnail: boolean;
  /** Whether the thumbnail currently sits in `.card-body` rather than `.card-previews`. */
  isStacked: boolean;
  /** The card size the last poster clip ran at, so a delivery at an unchanged size skips the clip. */
  lastClipWidth: number;
  lastClipHeight: number;
}

/** What every card in one render reads identically, derived once per render rather than once per card — a settings copy per subtitle, list parses and body-class reads per card, and media queries per card add up across a large view. */
interface CardRenderContext {
  readonly settings: ResolvedSettings;
  readonly doc: Document;
  /** `invertPropertyPairing`, parsed for O(1) lookup. */
  readonly invertPairingSet: Set<string>;
  /** The properties whose rows a card drops because it shows them elsewhere. */
  readonly renderedElsewhere: Set<string>;
  /** The settings a subtitle renders with — property names never show on one. */
  readonly subtitleSettings: ResolvedSettings;
  readonly hideMissing: boolean;
  readonly hideEmptyMode: HideEmptyMode;
  /** The separator between list items, with a cleared setting read as the default. */
  readonly listSeparator: string;
  /** The mark an empty value shows, with a cleared setting read as the default. */
  readonly emptyValueMarker: string;
  /** Whether property-row tags print their leading `#`. */
  readonly showTagHash: boolean;
  /** `canHoverInput()` — whether card hover intent and hover-intent preloading are wired at all. */
  readonly canHoverInput: boolean;
  /** `canHover()` — gates the title's precise hover, and whether a Slide cover's wheel gestures wait for hover intent. */
  readonly canHover: boolean;
  /** `canPrimaryHover()` — whether a poster with interact-to-show-details waits for hover intent before it reveals. */
  readonly canPrimaryHover: boolean;
  /** `computeInvertPairs()` output and the property names it was computed for. */
  invertPairs: { names: readonly string[]; pairs: Map<number, number> } | null;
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

/** `computeInvertPairs()` for a card's rows, reused while its property names match the ones last computed — every card in a render normally carries the same row list. */
function invertPairsFor(
  context: CardRenderContext,
  props: CardData['properties']
): Map<number, number> {
  const cached = context.invertPairs;
  if (
    cached &&
    cached.names.length === props.length &&
    cached.names.every((name, i) => name === props[i].name)
  ) {
    return cached.pairs;
  }
  const pairs = computeInvertPairs(props, context.invertPairingSet);
  context.invertPairs = { names: props.map((prop) => prop.name), pairs };
  return pairs;
}

/** Re-derive a card's structural classes after its images failed — the placeholder swap changes what `syncStructuralClasses` reads. */
function resyncCardStructure(cardEl: HTMLElement): void {
  syncStructuralClasses(
    cardEl,
    cardEl.querySelector<HTMLElement>('.card-body')
  );
}

/** Where `renderPropertyContent` puts a value: a property row, or the card subtitle. */
type PropertyContentRole = 'row' | 'subtitle';

/** The Empty value marker a render prints. A cleared field reads as the default, so an empty value always shows a mark. */
function resolveEmptyValueMarker(
  settings: Pick<ResolvedSettings, 'emptyValueMarker'>
): string {
  return settings.emptyValueMarker || DISPLAY_SETTINGS.emptyValueMarker;
}

/** The List separator a render prints. A cleared field reads as the default, so list items never run together. */
function resolveListSeparator(
  settings: Pick<ResolvedSettings, 'listSeparator'>
): string {
  return settings.listSeparator || DISPLAY_SETTINGS.listSeparator;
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
 */
function renderListItems(
  parent: HTMLElement,
  items: readonly string[],
  separator: string,
  fillItem: (itemEl: HTMLElement, item: string) => void
): void {
  const listWrapper = parent.createSpan('list-wrapper');
  items.forEach((item, idx) => {
    const span = listWrapper.createSpan();
    const listItem = span.createSpan({ cls: 'list-item' });
    fillItem(listItem, item);
    if (idx < items.length - 1) {
      span.createSpan({ cls: 'list-separator', text: separator });
    }
  });
}

export class SharedCardRenderer {
  /** One observer for every card this renderer renders, so a resize delivers every card in one callback and their pairs and clips batch together. */
  private cardSizeObserver: ResizeObserver | null = null;
  /** The window the observer was constructed from. A card from another window needs a new observer — one built in a different window never delivers for a popout's elements. */
  private cardSizeObserverWin: Window | null = null;
  private readonly cardSizeStates = new WeakMap<Element, CardSizeState>();
  private viewerCleanupFns: Map<HTMLElement, () => void> = new Map();
  private viewerClones: Map<HTMLElement, HTMLElement> = new Map();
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

  /** Set while a Mod+Arrow run is in progress. Mod+Arrow opens a file on every
   *  press, so the pointer is left parked over a card the ring has long since
   *  passed — and with Obsidian's page preview set to require Mod, holding it is
   *  itself the gesture that summons a preview there. Previews stay suppressed
   *  until the modifier comes back up, which is the only signal that the run is
   *  over: the arrow presses cannot say whether another is coming. */
  private modNavSuppressesPreview = false;

  /** Released on the owner window rather than the card: the modifier can come up
   *  after focus has moved into the file that was just opened, and a listener on
   *  a card would never see it. Registered once per run and torn down with it, so
   *  no listener outlives the suppression it clears. */
  private modReleaseCleanup: (() => void) | null = null;

  /** The press that STARTS navigation from a hovered card, with no card focused yet.
   *  `setupHoverKeyboardNavigation` swallows that event before the card's own keydown
   *  handler can see it, so everything the handler would have done for it has to
   *  happen here: the preview decision, and the Mod+Arrow open of the card focus
   *  lands on. Without the open, holding Mod through the first press focused a card
   *  and opened nothing — the file only appeared on the SECOND press, once the card
   *  handler was running. */
  public handleNavigationStart(e: KeyboardEvent, cardEl: HTMLElement): void {
    this.handleNavKeyPreview(e, cardEl);
    if (Keymap.isModEvent(e)) {
      void this.openWhileNavigating(cardEl);
    }
  }

  /** What an arrow press does to a live page preview, for EVERY path that starts
   *  or continues keyboard navigation. Public because the hover-to-start handler in
   *  `keyboard-nav.ts` calls `stopImmediatePropagation()` before focusing the hovered
   *  card, so the card's own keydown branch never runs on that press and cannot do
   *  this itself. */
  public handleNavKeyPreview(e: KeyboardEvent, el: HTMLElement): void {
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
    // Any keyup with neither modifier still down ends the run, so the release is
    // caught whether the user lifts Meta or Control last. The window's `focus`
    // covers the modifier being released while the window is NOT focused, where
    // no keyup ever arrives — Cmd+Tab away and back. `blur` would seem the
    // natural counterpart and is deliberately NOT used: the run itself opens a
    // file on every press, which can move focus off this window, so blur fires
    // DURING the gesture and released the suppression a few frames after it
    // started.
    // Structural read, NOT `e instanceof KeyboardEvent`: in a popout the module's
    // KeyboardEvent binding is the MAIN window's constructor, so the test is false
    // for an event the popout created and the guard fell through — measured as an
    // arrow keyup releasing the run while Mod was still held. A blur carries
    // neither flag, so it reads as released, which is what it means.
    const release = (e: Event) => {
      const keys = e as Partial<KeyboardEvent>;
      if (keys.metaKey || keys.ctrlKey) return;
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

  /** Open the card focus just landed on, then hand focus back to the card so the
   *  next arrow keeps navigating — the file explorer's Mod+Arrow never leaves the
   *  tree either. The re-focus is guarded because an unpinned base is replaced by
   *  the file it opens, taking the card with it. */
  private async openWhileNavigating(cardEl: HTMLElement): Promise<void> {
    const path = cardEl.dataset.path;
    if (!path) return;
    const sourceLeaf = getOwningLeaf(this.app, cardEl);
    const { target, retainFocus } = resolveNavigateOpenPlan(
      this.app,
      sourceLeaf
    );
    // active: false is what actually keeps the base in front. Restoring focus after
    // an ordinary open does not hold — measured, the card regains focus and then
    // Obsidian re-asserts it onto the file somewhere between the next frame and
    // 100ms, so the ring survives one frame and vanishes. Opening inactive means
    // nothing re-asserts, and the restore below then sticks.
    await openFileAtTarget(this.app, path, target, sourceLeaf, {
      active: retainFocus ? false : undefined,
    });
    if (!retainFocus || !sourceLeaf || !cardEl.isConnected) return;
    this.app.workspace.setActiveLeaf(sourceLeaf, { focus: true });
    cardEl.focus();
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
      invertPairingSet: parsePropertyList(settings.invertPropertyPairing),
      renderedElsewhere: getPropertiesRenderedElsewhere(settings),
      subtitleSettings: { ...settings, propertyNamePosition: 'hide' },
      hideMissing: settings.hideMissingProperties,
      hideEmptyMode: settings.hideEmptyProperties,
      listSeparator: resolveListSeparator(settings),
      emptyValueMarker: resolveEmptyValueMarker(settings),
      showTagHash: settings.showTagHash,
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

    // Cleanup image viewers only on view destruction (image viewer persists across re-renders)
    if (forceViewerCleanup) {
      cleanupAllViewers(this.viewerCleanupFns, this.viewerClones);
    }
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
        embed.addEventListener(
          'click',
          (e) => {
            e.preventDefault();
            e.stopPropagation();
            const newLeaf = e.metaKey || e.ctrlKey;
            void this.app.workspace.openLinkText(link.url, '', newLeaf);
          },
          { signal }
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
      el.addEventListener(
        'click',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          const newLeaf = e.metaKey || e.ctrlKey;
          void this.app.workspace.openLinkText(link.url, '', newLeaf);
        },
        { signal }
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
          const file = this.app.metadataCache.getFirstLinkpathDest(
            link.url,
            ''
          );
          if (!(file instanceof TFile)) return;
          // file.path, not link.url: a linktext carries no extension, and the
          // path argument reaches openWithDefaultApp().
          showFileContextMenu(e, this.app, file, file.path);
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

    // External link
    if (link.isEmbed) {
      // Embedded external link (image)
      // draggable: 'false' does not suppress WebKit's long-press image drag — it
      // retargets it to the nearest draggable ancestor, which is the card or the
      // link wrapping this image. That retargeting IS the fix: the gesture then
      // produces the card or link drag the user expects instead of a bare image
      // payload. Every <img> the plugin creates carries it for this reason.
      const img = container.createEl('img', {
        cls: 'external-embed',
        attr: { src: link.url, alt: link.caption, draggable: 'false' },
      });
      img.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
        },
        { signal }
      );
      img.addEventListener(
        'error',
        () => {
          if (signal?.aborted) return; // Guard against race with cleanup
          img.addClass('dynamic-views-hidden');
        },
        { signal, once: true }
      );
      return;
    }
    // Regular external link
    const el = container.createEl('a', {
      cls: 'external-link',
      text: link.caption,
      href: link.url,
    });
    el.tabIndex = -1;
    // target/rel no longer decide whether the URL opens in a tab — the click
    // handler already resolves the pane via resolveUrlPaneType.
    // Kept for the middle-click and context-menu opens the handler never sees.
    if (link.isWebUrl) {
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    }
    el.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.openWebUrlFromClick(e, link.url, el);
      },
      { signal }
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
        showFileContextMenu(e, this.app, file, sourcePath, link.url);
      },
      { signal }
    );
  }

  /**
   * Renders a complete card with all sub-components
   * @param container - Container to append card to
   * @param card - Card data
   * @param entry - Bases entry
   * @param settings - View settings
   * @param keyboardNav - Optional keyboard navigation config
   * @param renderOptions - Optional render-time behavior overrides
   */
  renderCard(
    container: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    settings: ResolvedSettings,
    keyboardNav?: {
      index: number;
      focusableCardIndex: number;
      containerRef: { current: FocusManagedContainer | null };
      onFocusChange?: (index: number) => void;
      onHoverStart?: (el: HTMLElement) => void;
      onHoverEnd?: () => void;
      getVirtualRects?: () => readonly VirtualCardRect[];
      onMountItem?: (index: number) => HTMLElement | null;
      /** A delete has been requested for this path, or null when one was
       *  abandoned. Path rather than index: an index captured in a card closure
       *  goes stale, and a path is unique across the view's items — one file
       *  cannot occupy two groups, even under a list-valued groupBy. */
      onCardDeleteRequested?: (path: string | null) => void;
      /** The file has left the index, so the record is the next render's to
       *  consume. Separate from the request because the view owns the record and
       *  this options object is the renderer's only channel to it. */
      onCardDeleteSettled?: (path: string) => void;
    },
    renderOptions?: {
      skipImageFade?: boolean;
    }
  ): CardHandle {
    // Resolved up front because the open-on-title fallback below has to know
    // whether a title will render at all. Pure and cheap, and the single result
    // feeds both the fallback and the header — no extra work on this hot path.
    const { displayTitle, isTitleEmpty } =
      SharedCardRenderer.resolveTitleDisplay(card, entry, settings);

    // Create card element
    const cardEl = container.createDiv('card');
    const context = this.renderContextFor(settings, cardEl);

    // Virtual scroll remount: set skip-image-fade before image handlers run
    // synchronously, so handleImageLoad sees the class immediately.
    if (renderOptions?.skipImageFade) {
      cardEl.classList.add('skip-image-fade');
    }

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

    // A colour, icon or emoji poster is a poster: it hides its content behind
    // the same reveal an image poster does.
    // hasCardImage is the one definition of a card having an image, so an empty URL list counts as none here as it does everywhere else
    const isPosterClickReveal =
      isPoster &&
      hasImageSource &&
      hasCardImage(card) &&
      settings.posterInteractToShowDetails &&
      this.app.isMobile;

    // Open-on-title leaves a card with no title nothing to press, so the file could not be
    // opened at all. Such a card opens on card press instead.
    const effectiveOpenOnTitle = settings.openOnTitle && !!displayTitle;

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
      cardEl.tabIndex =
        keyboardNav.index === keyboardNav.focusableCardIndex ? 0 : -1;

      // Create scope for Cmd/Ctrl+Enter handling
      // Pass app.scope as parent so unhandled keys bubble up to Obsidian
      cardScope = new Scope(this.app.scope);
      cardScope.register(['Mod'], 'Enter', () => {
        void this.app.workspace.openLinkText(card.path, '', 'tab');
        return false;
      });
      // Delete the card's file, on whichever key the native file explorer uses:
      // Mod+Backspace on macOS, bare Delete elsewhere. Obsidian gates its own two
      // registrations on Platform.isMacOS the same way, so a single Mod binding
      // would leave Windows and Linux users pressing a key the explorer never
      // taught them. Empty modifier array is an exact match — a held modifier
      // compiles to a different string and simply will not fire.
      // promptForDeletion rather than trashFile: it reads the vault's own
      // "Confirm before deleting files" setting and raises Obsidian's confirmation
      // modal when that is on, then honours the Deleted files and unlinked-attachment
      // settings too. trashFile does none of that and deleted without asking.
      const trashCardFile = (e: KeyboardEvent) => {
        const file = this.app.vault.getAbstractFileByPath(card.path);
        if (!(file instanceof TFile)) return false;
        // A live page preview would hang over the confirmation modal and then over
        // the successor card, so it goes on the keypress. Through the shared gate
        // rather than a bare dismiss because the macOS binding HOLDS Mod: with page
        // preview set to require Mod, the held key is itself what summons a new
        // preview under the parked pointer, so the run stays suppressed until the
        // modifier comes up. The bare Delete binding elsewhere just dismisses.
        this.handleNavKeyPreview(e, cardEl);
        // Bound now rather than read on the promise: a completed delete re-renders
        // the view, which replaces the focus container, so a later read would
        // release the hold on the NEW container and leave this one's to its timer.
        const container = keyboardNav.containerRef.current;
        keyboardNav.onCardDeleteRequested?.(card.path);
        holdKeyboardNavAcrossDelete(container);
        setCardRingHeld(cardEl, true);
        const abandonDelete = () => {
          keyboardNav.onCardDeleteRequested?.(null);
          releaseKeyboardNavHold(container);
          // Obsidian's Modal normally refocuses the card itself as it closes, so
          // this only covers a path where nothing did.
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
            // Hold stays set: the render that consumes the record is what moves
            // focus to the successor, and releasing here would let this card's
            // own focusout deactivate nav before it lands.
            // Completion only starts the hold's ceiling.
            lapseKeyboardNavHold(container);
            keyboardNav.onCardDeleteSettled?.(card.path);
          },
          () => {
            abandonDelete();
            new Notice('Failed to delete file');
          }
        );
        return false;
      };
      if (Platform.isMacOS) {
        cardScope.register(['Mod'], 'Backspace', trashCardFile);
      } else {
        cardScope.register([], 'Delete', trashCardFile);
      }

      // Update focus state and push scope when card receives focus
      cardEl.addEventListener(
        'focus',
        () => {
          if (keyboardNav.onFocusChange) {
            keyboardNav.onFocusChange(keyboardNav.index);
          }
          // Pop previous scope if exists and different (handles rapid focus switching)
          if (this.activeScope && this.activeScope !== cardScope) {
            this.app.keymap.popScope(this.activeScope);
          }
          this.activeScope = cardScope;
          this.app.keymap.pushScope(cardScope!);
        },
        { signal }
      );

      // Pop scope when card loses focus
      cardEl.addEventListener(
        'blur',
        () => {
          // Only pop if this card's scope is the active one
          if (this.activeScope === cardScope) {
            this.app.keymap.popScope(cardScope!);
            this.activeScope = null;
          }
        },
        { signal }
      );

      // Handle keyboard events (Enter/Space, arrows, Tab, Escape)
      cardEl.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            // Open file (Mod+key handled by scope above)
            if (!e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              void this.app.workspace.openLinkText(card.path, '', false);
            }
          } else if (isArrowKey(e.key)) {
            if (isImageViewerBlockingNav(keyboardNav.containerRef.current))
              return;
            // Arrow navigation moves the ring without moving the pointer, so a page
            // preview opened by hover keeps showing whatever the mouse still sits
            // over — a card the focus has since left, floating over the cards the
            // user is now moving through. Dismissed after the image viewer guard above, so
            // a press that navigates nothing leaves the preview alone.
            // A Mod+Arrow run additionally suppresses NEW previews until the
            // modifier comes up: it opens a file on every press, and with page
            // preview set to require Mod, holding it is itself what summons a
            // preview under the parked pointer.
            this.handleNavKeyPreview(e, cardEl);
            // Arrow key navigation
            e.preventDefault();
            const container = keyboardNav.containerRef.current;
            if (container?.isConnected) {
              container._intentionalFocus = true;
              handleArrowNavigation(
                e,
                cardEl,
                container,
                (targetCard, targetIndex) => {
                  setKeyboardNavActive(container, true);
                  if (keyboardNav.onFocusChange) {
                    keyboardNav.onFocusChange(targetIndex);
                  }
                  // Mod held while arrowing opens whatever focus lands on, mirroring
                  // the file explorer's own Mod+Arrow. The arrow event is deliberately
                  // NOT passed to resolveFileOpenTarget: there Mod means "new tab", and
                  // here it only means "open as I move", so a null event resolves the
                  // same way a plain card click does — counterpart pane when the base's
                  // tab is pinned, the base's own pane when it is not.
                  if (Keymap.isModEvent(e)) {
                    void this.openWhileNavigating(targetCard);
                  }
                },
                keyboardNav.getVirtualRects?.(),
                keyboardNav.onMountItem
              );
              // Clear immediately after navigation completes (synchronous)
              container._intentionalFocus = false;
            }
          } else if (e.key === 'Escape') {
            // Exit keyboard nav mode and unfocus card
            const container = keyboardNav.containerRef.current;
            if (container?.isConnected) {
              setKeyboardNavActive(container, false);
            }
            cardEl.blur();
          }
        },
        { signal }
      );
    }

    // Exit keyboard nav mode on mouse click (focus via mouse, not keyboard)
    // Use capture phase so this fires before child element stopPropagation
    if (keyboardNav?.containerRef) {
      cardEl.addEventListener(
        'mousedown',
        () => {
          const container = keyboardNav.containerRef.current;
          if (container) {
            setKeyboardNavActive(container, false);
          }
        },
        { signal, capture: true }
      );
    }

    // Handle card click to open file
    cardEl.addEventListener(
      'click',
      (e) => {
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

        // Card-level click-to-open: mobile except poster cards with images (poster with image uses tap-to-reveal)
        if (!effectiveOpenOnTitle && !isPosterClickReveal) {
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
          const isZoomEnabled = !settings.imageViewerDisabled;

          if (!isLink && !isPathSegment && !(isImage && isZoomEnabled)) {
            const paneType = Keymap.isModEvent(e);
            const file = this.app.vault.getAbstractFileByPath(card.path);
            if (file instanceof TFile) {
              void this.app.workspace.getLeaf(paneType || false).openFile(file);
            }
          }
        }
      },
      { signal }
    );

    // Card-level hover intent: gates cursor, link hover effects, and keyboard nav.
    // canHoverInput, not canHover: an Apple Pencil hovers on iPad while `any-hover` stays false, and this gate is what left it with no hover state at all.
    if (context.canHoverInput) {
      setupHoverIntent(
        cardEl,
        () => {
          // The hover source publishes interact-hover, the hover-only half of
          // interact. setupHoverIntent filters every event through
          // isHoverPointer, so reaching here proves the input was a mouse or a
          // pen in hover range — never a finger. Image zoom keys on that class
          // so the gate is the input that produced the event, not the device: a
          // tablet with a trackpad still zooms, and a finger on that same tablet
          // does not, because the press source never claims 'hover'.
          setInteractSource(cardEl, 'hover', true);
          // Asked per hover rather than resolved into the render context: Enlarge and Lift re-render nothing when toggled, so a render-time answer would miss either being turned on
          if (containerReadsHoverCard(cardEl)) markContainerHoverCard(cardEl);
          keyboardNav?.onHoverStart?.(cardEl);
        },
        () => {
          // Image viewer overlay triggers pointerleave — keep hover state
          if (cardEl.classList.contains('viewer-active')) return;
          setInteractSource(cardEl, 'hover', false);
          if (containerReadsHoverCard(cardEl)) deferContainerHoverDrop(cardEl);
          keyboardNav?.onHoverEnd?.();
        },
        signal
      );
    }

    setupTouchPress(
      cardEl,
      () => {
        // No container raise on press: .has-hover-card exists only so an enlarged
        // or lifted card can paint above its neighbours, and both effects are
        // hover-only, so a press has nothing to raise the container for.
        setInteractSource(cardEl, 'press', true);
      },
      () => {
        setInteractSource(cardEl, 'press', false);
      },
      signal,
      // Open-on-title on mobile: only the title opens the file, so a tap on the
      // rest of the card must not light the card up as if it were actionable.
      // Matches the dead-zone click handler's target — the whole .card-title,
      // not just the link, since that is the mobile tap region.
      effectiveOpenOnTitle && this.app.isMobile
        ? (e) => Boolean((e.target as HTMLElement)?.closest?.('.card-title'))
        : undefined
    );

    // Poster hover intent: require mousemove before activating (ignores scroll-triggered hovers)
    // Gates content reveal (via CSS) and scroll access on desktop.
    if (
      isPoster &&
      settings.posterInteractToShowDetails &&
      context.canPrimaryHover
    ) {
      setupHoverIntent(
        cardEl,
        () => {
          cardEl
            .closest('.dynamic-views')
            ?.querySelector('.card.poster-hover-active')
            ?.classList.remove('poster-hover-active');
          cardEl.classList.add('poster-hover-active');
        },
        () => {
          if (cardEl.classList.contains('viewer-active')) return;
          cardEl.classList.remove('poster-hover-active');
          resetPosterScroll(cardEl);
        },
        signal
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
      showFileContextMenu(e, this.app, entry.file, card.path);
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
    // Whether the glyph moves out of the title line and into a row of its own.
    // Resolved above renderTitleContent, not beside createTitleArea, because the
    // title's two build sites read it to decide whether to emit a glyph at all —
    // exactly one container may hold it.
    const promoted = resolvePromotedMarkers(card, hasTitle, settings);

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
        appendTitleMarkers(link, card, extInfo, !promoted.show);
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

        link.addEventListener(
          'click',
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
          { signal }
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
          signal.addEventListener('abort', () => observer.disconnect());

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
          titleEl.addEventListener(
            'click',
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
            { signal }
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
        // Render as plain text span (line-clamp host for truncation)
        const titleSpan = titleEl.createSpan({
          cls: 'card-title-text',
          attr: { 'data-ext': extNoDot },
        });
        appendTitleMarkers(titleSpan, card, extInfo, !promoted.show);
        titleSpan.append(displayTitle);
        if (isTitleEmpty) titleSpan.classList.add('empty-value-marker');
        if (extSuffix) {
          titleSpan.createSpan({
            cls: 'card-title-ext-suffix',
            text: extSuffix,
          });
        }
      }

      // Setup scroll gradients for title if scroll mode is enabled. Matches the
      // CSS, which only scrolls single-line titles — a multi-line title wraps
      // and has nothing to scroll.
      if (settings.titleLines === 1 && settings.titleOverflowScroll) {
        setupElementScrollGradient(titleEl, signal);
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
    const hasImage = imageUrls.length > 0;

    // Validated at load time (content-loader.ts) — the renderer only paints it.
    const imageColor = card.imageColor;
    const hasImageColor = !!imageColor && !hasImage;

    // Validated at load time too. The colour test runs first there, so the two
    // are already mutually exclusive; restated here so the render order cannot
    // drift from the resolution order.
    const imageIcon = card.imageIcon;
    const hasImageIcon = !!imageIcon && !hasImage && !hasImageColor;

    // Validated at load time too, and last of the three stand-ins — the loader
    // tests colour, then icon, then emoji.
    const imageEmoji = card.imageEmoji;
    const hasImageEmoji =
      !!imageEmoji && !hasImage && !hasImageColor && !hasImageIcon;

    // A colour, icon or emoji block reserves exactly the box an image would, but
    // nothing ever loads to measure, so the ratio has to be declared up front or
    // the two dynamic-height rules — Grid cover-bottom and Masonry contain —
    // collapse the card to zero. Written as a var() reference rather than a
    // literal: imageRatio is CSS-only, so a number frozen here would stop
    // tracking the slider. The `1` is unreachable, applyViewContainerStyles
    // always writes the variable on the container.
    if (
      (hasImageColor || hasImageIcon || hasImageEmoji) &&
      (format === 'cover' || format === 'poster')
    ) {
      setKnownAspectRatio(cardEl, 'var(--dynamic-views-image-aspect-ratio)');
    }

    // Card-level twins of the .image-icon and .image-emoji surface markers. The
    // forced-tint text overrides in card/_poster.scss and card/_backdrop.scss
    // key on the card class alone, and neither surface is a tinted one — so they
    // have to be able to exclude both, and :has() is barred on card-quantity
    // selectors.
    cardEl.classList.toggle('has-image-icon', hasImageIcon);
    cardEl.classList.toggle('has-image-emoji', hasImageEmoji);

    // Check if a subtitle will be rendered — hasTitle is resolved further up,
    // where renderTitleContent needs it.
    const hasSubtitle = settings.subtitleProperty && card.subtitle;

    // Covers: create wrapper BEFORE .card-content for top/left position
    if (
      format === 'cover' &&
      (hasImage ||
        hasImageColor ||
        hasImageIcon ||
        hasImageEmoji ||
        hasImageSource) &&
      (position === 'top' || position === 'left')
    ) {
      this.renderCoverWrapper(
        cardEl,
        imageUrls,
        hasImage,
        settings,
        effectiveOpenOnTitle,
        card,
        signal,
        hasImageColor ? imageColor : undefined,
        hasImageIcon ? imageIcon : undefined,
        hasImageEmoji ? imageEmoji : undefined
      );
    }

    // Universal content wrapper: header + body
    const cardContent = cardEl.createDiv('card-content');

    // A poster card with an image pins its URL button to the card's top-right
    // corner instead of leaving it in the header, matching where a cover card puts
    // it. The button has to leave the header to get there: .card-content carries
    // the reveal slide's transform, and a transformed element is the containing
    // block for its absolutely positioned descendants, so nothing inside it can
    // reach the card corner. See card/_url-button.scss.
    const pinsUrlButtonToCard =
      format === 'poster' &&
      (hasImage || hasImageColor || hasImageIcon || hasImageEmoji) &&
      settings.posterDisplayMode === 'fade';
    const urlButtonValue =
      card.hasValidUrl && card.urlValue ? card.urlValue : null;
    // Exactly one of these is ever non-null, so each createUrlIcon() call site
    // below carries its whole condition in the value it reads.
    const inTitleAreaUrlValue = pinsUrlButtonToCard ? null : urlButtonValue;
    const pinnedUrlValue = pinsUrlButtonToCard ? urlButtonValue : null;

    // Title, Subtitle, and URL button — always wrapped in card-title-area, and
    // it always goes in card-content: poster scrolls the title area with the
    // content, since card-content is the scroll container.
    // PLANNED: the URL button is to leave .card-title-area entirely. The third arm
    // below is the only reason a titleless card has a title area at all, and that
    // area is what puts the gutter glyph's host on .card-body instead of
    // .card-content — see resolveMarkerHost() and card/_url-button.scss.
    const createTitleArea = (parent: HTMLElement): void => {
      if (!(hasTitle || hasSubtitle || inTitleAreaUrlValue)) return;

      const titleAreaEl = parent.createDiv('card-title-area');

      // A real .card-title-block, not a modifier on the title area: its column
      // flex stacks the marker row, the title and the subtitle without a spacing
      // rule of its own. It also precedes the URL button, so the title area's
      // space-between puts the markers left and the button right.
      if (hasTitle || hasSubtitle) {
        const groupEl = titleAreaEl.createDiv('card-title-block');

        if (hasTitle) {
          const titleEl = groupEl.createDiv('card-title');
          titleEl.tabIndex = -1;
          renderTitleContent(titleEl);
        }

        if (hasSubtitle) {
          const subtitleEl = groupEl.createDiv('card-subtitle');
          subtitleEl.tabIndex = -1;
          this.renderSubtitleContent(
            subtitleEl,
            card,
            settings,
            context,
            signal
          );
        }
      }

      if (inTitleAreaUrlValue) {
        this.createUrlIcon(titleAreaEl, inTitleAreaUrlValue, card.path, signal);
      }
    };

    // Title area in card-content (before body) — all formats
    createTitleArea(cardContent);

    // Pinned button, parented to .card rather than to the title area. Created
    // outside createTitleArea() on purpose: a poster card with a URL but no title
    // or subtitle has nothing to put in one, and building an empty one just to
    // hold the button would leave a flex gap and, with the divider on, a line
    // under nothing.
    if (pinnedUrlValue) {
      this.createUrlIcon(cardEl, pinnedUrlValue, card.path, signal);
    }

    // Make card draggable when open-on-title is off
    if (!effectiveOpenOnTitle) {
      cardEl.addEventListener('dragstart', handleDrag, { signal });
    }

    // POSTER: absolute-positioned image fills entire card, content hidden until hover
    if (format === 'poster' && hasImage) {
      const bgWrapper = cardEl.createDiv('card-poster');
      cardEl.classList.add('has-poster');
      // draggable: 'false' retargets the WebKit long-press drag — see the
      // external-embed img in renderLink().
      const img = bgWrapper.createEl('img', {
        attr: { src: imageUrls[0], alt: '', draggable: 'false' },
      });
      // Real DOM gradient overlay (replaces ::after pseudo-element).
      // ::after forces WebKit to create a separate compositor layer on fresh DOM
      // insertion, causing 1-3 frame blank flash on virtual scroll remount.
      // A real element in the initial render tree avoids async layer creation.
      bgWrapper.createDiv('poster-gradient');
      setupBackdropImageLoader(
        img,
        cardEl,
        imageUrls,
        this.imageLayoutCallback,
        signal,
        () => resyncCardStructure(cardEl)
      );
    }

    // POSTER, colour: its own branch rather than a widened `hasImage`, which is
    // read from the URL list — forcing it true would emit an img with an
    // undefined src and run the backdrop loader over an empty list. The
    // gradient child is built here too: the fade mode's veil lives in it.
    if (format === 'poster' && hasImageColor) {
      const bgWrapper = cardEl.createDiv('card-poster image-color');
      cardEl.classList.add('has-poster');
      bgWrapper.style.setProperty('--dynamic-views-image-color', imageColor);
      bgWrapper.createDiv('poster-gradient');
    }

    // POSTER, icon — its own branch for the same reason as the colour one. The
    // setIcon call comes BEFORE the gradient: setIcon clears the parent's first
    // child when it is not already the wanted SVG, so building the gradient
    // first would delete it.
    if (format === 'poster' && hasImageIcon) {
      const bgWrapper = cardEl.createDiv('card-poster image-icon');
      cardEl.classList.add('has-poster');
      setIcon(bgWrapper, imageIcon);
      bgWrapper.createDiv('poster-gradient');
    }

    // POSTER, emoji — its own branch for the same reason as the colour one, and
    // it builds the gradient child for the same reason: the fade veil lives in
    // it. Order is free here, unlike the icon branch — nothing clears children.
    if (format === 'poster' && hasImageEmoji) {
      const bgWrapper = cardEl.createDiv('card-poster image-emoji');
      cardEl.classList.add('has-poster');
      buildImageEmoji(bgWrapper, imageEmoji);
      bgWrapper.createDiv('poster-gradient');
    }

    // BACKDROP: absolute-positioned image fills entire card
    if (format === 'backdrop' && hasImage) {
      const bgWrapper = cardEl.createDiv('card-backdrop');
      cardEl.classList.add('has-backdrop');
      // draggable: 'false' retargets the WebKit long-press drag — see the
      // external-embed img in renderLink().
      const img = bgWrapper.createEl('img', {
        attr: { src: imageUrls[0], alt: '', draggable: 'false' },
      });
      setupBackdropImageLoader(
        img,
        cardEl,
        imageUrls,
        this.imageLayoutCallback,
        signal,
        () => resyncCardStructure(cardEl)
      );
    }

    // BACKDROP, colour — see the poster colour branch for why it is separate
    if (format === 'backdrop' && hasImageColor) {
      const bgWrapper = cardEl.createDiv('card-backdrop image-color');
      cardEl.classList.add('has-backdrop');
      bgWrapper.style.setProperty('--dynamic-views-image-color', imageColor);
    }

    // BACKDROP, icon — see the poster icon branch
    if (format === 'backdrop' && hasImageIcon) {
      const bgWrapper = cardEl.createDiv('card-backdrop image-icon');
      cardEl.classList.add('has-backdrop');
      setIcon(bgWrapper, imageIcon);
    }

    // BACKDROP, emoji — see the poster emoji branch
    if (format === 'backdrop' && hasImageEmoji) {
      const bgWrapper = cardEl.createDiv('card-backdrop image-emoji');
      cardEl.classList.add('has-backdrop');
      buildImageEmoji(bgWrapper, imageEmoji);
    }

    // Universal card-body: contains properties and previews
    const bodyEl = cardContent.createDiv('card-body');

    // Poster: scroll gradient on card-content (header + body scroll together)
    if (format === 'poster') {
      setupVerticalScrollGradient(cardContent, signal);
    }

    // Properties - 4-field rendering with 2-set layout (creates top/bottom containers)
    this.renderProperties(bodyEl, card, entry, settings, signal);

    // Determine if card-previews will have children
    const hasTextPreview = card.textPreview;
    const isThumbnailFormat = format === 'thumbnail';
    // Only show thumbnail placeholder when an image source is configured
    const showThumbnail =
      isThumbnailFormat &&
      (hasImage ||
        hasImageColor ||
        hasImageIcon ||
        hasImageEmoji ||
        hasImageSource);

    // Only create card-previews if it will have children
    let previewsEl: HTMLElement | null = null;
    if (hasTextPreview || showThumbnail) {
      // Insert before .card-properties-bottom if it exists (DOM order: top → previews → bottom)
      const bottomProps = bodyEl.querySelector('.card-properties-bottom');
      previewsEl = bodyEl.createDiv('card-previews');
      if (bottomProps) {
        bodyEl.insertBefore(previewsEl, bottomProps);
      } else {
        bodyEl.appendChild(previewsEl);
      }

      if (hasTextPreview && card.textPreview) {
        previewsEl.classList.add('has-text-preview');
        const wrapper = previewsEl.createDiv('card-text-preview-wrapper');
        const previewDiv = wrapper.createDiv('card-text-preview');
        setTextPreviewContent(previewDiv, card.textPreview);
      }

      // Thumbnail (all positions now inside card-previews)
      if (showThumbnail) {
        if (hasImage) {
          const imageEl = previewsEl.createDiv('card-thumbnail');
          // One gate for both the scrub wiring and its indicator
          const isScrubbable =
            imageUrls.length > 1 && !settings.thumbnailDisableNavigation;
          this.renderImage(
            imageEl,
            imageUrls,
            'thumbnail',
            settings,
            effectiveOpenOnTitle,
            cardEl,
            signal,
            isScrubbable ? imageUrls.slice(0, MAX_MULTI_IMAGES) : null
          );

          // Multi-image indicator for scrubbable thumbnails. Built whatever Hide icon says, like the cover's slideshow icon: both are gated in CSS only — see card/_previews.scss — since that setting re-renders nothing, so a JS gate would leave the cards already on screen iconless once it is turned off.
          if (isScrubbable) {
            const indicator = imageEl.createDiv('thumbnail-indicator');
            setIcon(indicator, 'lucide-copy');
          }
        } else if (hasImageColor) {
          const imageEl = previewsEl.createDiv('card-thumbnail image-color');
          imageEl.style.setProperty('--dynamic-views-image-color', imageColor);
        } else if (hasImageIcon) {
          const imageEl = previewsEl.createDiv('card-thumbnail image-icon');
          setIcon(imageEl, imageIcon);
        } else if (hasImageEmoji) {
          const imageEl = previewsEl.createDiv('card-thumbnail image-emoji');
          buildImageEmoji(imageEl, imageEmoji);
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
      (hasImage ||
        hasImageColor ||
        hasImageIcon ||
        hasImageEmoji ||
        hasImageSource) &&
      (position === 'bottom' || position === 'right')
    ) {
      this.renderCoverWrapper(
        cardEl,
        imageUrls,
        hasImage,
        settings,
        effectiveOpenOnTitle,
        card,
        signal,
        hasImageColor ? imageColor : undefined,
        hasImageIcon ? imageIcon : undefined,
        hasImageEmoji ? imageEmoji : undefined
      );
    }

    // Built here rather than inside createTitleArea, for two reasons that both
    // point this way. It has to run after .card-body is populated: `Bottom`
    // parents the row to .card-content and relies on being appended last, and
    // `Left` and `Right` pick their host from whether that body holds anything.
    // And routing it through ensureMarkerRow keeps createTitleArea from becoming a
    // second authority on placement — the helper raises only the ancestry its
    // position needs, so a glyph-only card never gains the empty title area and
    // block that an unconditional build would leave holding a flex gap open.
    // Before syncStructuralClasses, which derives the row's classes from it.
    if (promoted.show) {
      const markerRowEl = ensureMarkerRow(cardEl, promoted.position);
      if (markerRowEl) appendTitleMarkers(markerRowEl, card, null, true);
    }

    syncStructuralClasses(cardEl, bodyEl);

    // Card-level responsive behaviors and poster re-clipping, driven by the renderer's one card size observer. Nothing is clipped here, where the text preview clamp has not yet set the poster's paragraph budget: a Grid view clips once the card is inserted (clipPosterCards), the observer's first delivery clips every other card, and each size change after re-clips.
    // Check if thumbnail stacking is applicable (class toggle for all, DOM move only with text preview)
    const needsThumbnailStacking =
      format === 'thumbnail' && (position === 'left' || position === 'right');

    const thumbnailEl = needsThumbnailStacking
      ? bodyEl.querySelector<HTMLElement>(
          '.card-thumbnail, .card-thumbnail-placeholder'
        )
      : null;

    // DOM movement only when text preview exists (otherwise card-previews would be left empty)
    const canMoveThumbnail = needsThumbnailStacking && !!card.textPreview;

    this.observeCardSize(cardEl, {
      signal,
      thumbnailEl,
      previewsEl,
      bodyEl,
      canMoveThumbnail,
      // Thumbnail starts inside previews; stacking moves it to a sibling of previews in card-body
      isStacked: canMoveThumbnail && thumbnailEl?.parentElement === bodyEl,
      lastClipWidth: 0,
      lastClipHeight: 0,
    });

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
      // Its compact toggles read the rendered settings, as Masonry's layout observer and every render-time pass do — never the live plugin settings, which run ahead of the cards until the re-render a breakpoint change triggers
      observer = new win.ResizeObserver((entries) =>
        this.handleCardResize(entries)
      );
      this.cardSizeObserver = observer;
      this.cardSizeObserverWin = win;
    }
    this.cardSizeStates.set(cardEl, state);
    observer.observe(cardEl);
  }

  /** One delivery for every card that resized: all size reads first, then the compact and thumbnail writes, then pair measurement and poster clipping each batched across the resized cards. */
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

    // Read phase
    for (const entry of entries) {
      const cardEl = entry.target as HTMLElement;
      const state = this.cardSizeStates.get(cardEl);
      // Guard against race with cleanup or element removal
      if (!state || state.signal.aborted || !cardEl.isConnected) continue;
      // Skip content-hidden cards (dimension reads trigger Chromium warnings).
      if (cardEl.classList.contains(CONTENT_HIDDEN_CLASS)) continue;

      // Use offsetWidth (border-box, rounded) to match syncResponsiveClasses.
      // contentRect.width is content-box subpixel — at boundary widths (e.g.
      // 389.5 vs offsetWidth 406) the two disagree and create an infinite toggle loop.
      const cardWidth = cardEl.offsetWidth;

      // Skip if card hasn't been sized yet (masonry sets width)
      if (cardWidth <= 0) continue;

      resized.push({
        cardEl,
        state,
        cardWidth,
        thumbnailWidth: state.thumbnailEl?.isConnected
          ? state.thumbnailEl.offsetWidth
          : null,
        clipHeight: isClippablePosterCard(cardEl) ? cardEl.offsetHeight : null,
      });
    }
    if (resized.length === 0) return;

    // Write phase
    for (const { cardEl, state, cardWidth, thumbnailWidth } of resized) {
      // Compact mode
      if (breakpoint > 0) {
        cardEl.classList.toggle('compact-mode', cardWidth < breakpoint);
      }

      // Thumbnail stacking: class toggle + optional DOM move
      const { thumbnailEl, previewsEl } = state;
      if (thumbnailEl && thumbnailWidth !== null) {
        const shouldStack =
          thumbnailWidth > 0 &&
          cardWidth < thumbnailWidth * THUMBNAIL_STACK_MULTIPLIER;

        if (state.canMoveThumbnail && previewsEl) {
          // Cards with text preview: move thumbnail between card-previews and card-body
          if (shouldStack && !state.isStacked) {
            if (cardEl.classList.contains('card-thumbnail-left')) {
              state.bodyEl.insertBefore(thumbnailEl, previewsEl);
            } else {
              previewsEl.after(thumbnailEl);
            }
            state.isStacked = true;
          } else if (!shouldStack && state.isStacked) {
            previewsEl.appendChild(thumbnailEl);
            state.isStacked = false;
          }
        }

        cardEl.classList.toggle('thumbnail-stack', shouldStack);
      }
    }

    // After the compact toggles, so a card leaving compact mode is measured in this same delivery
    measureCardPairsBatch(resized.map(({ cardEl }) => cardEl));

    // Re-clip poster content whose card size changed. isClippablePosterCard limits imageless cards to Grid, where aspect-ratio constrains their height — a Masonry one's height is free, and there the clipper hid the URL button for the 4px its border box legitimately overhangs the header.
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
    if (clipCards.length > 0) clipPosterStaticOverflowBatch(clipCards);
  }

  /**
   * Clips the clippable poster cards among `cards`. A Grid view calls this last in every post-insert pass, after the text preview clamp — which rewrites a poster's paragraph budget — so a card is clipped in the task that renders it, before virtual scroll can content-hide it: the observer skips hidden cards, and nothing re-clips on reveal.
   *
   * Seeds each card's last clipped size, so the card size observer's first delivery skips a card clipped here.
   */
  public clipPosterCards(cards: HTMLElement[]): void {
    // The batch clips no content-hidden card, and reading one's size raises Chromium's content-visibility warning
    const clipCards = cards.filter(
      (cardEl) =>
        isClippablePosterCard(cardEl) &&
        !cardEl.classList.contains(CONTENT_HIDDEN_CLASS)
    );
    if (clipCards.length === 0) return;

    // Every size read before the batch's first write
    for (const cardEl of clipCards) {
      const state = this.cardSizeStates.get(cardEl);
      if (!state) continue;
      state.lastClipWidth = cardEl.offsetWidth;
      state.lastClipHeight = cardEl.offsetHeight;
    }
    clipPosterStaticOverflowBatch(clipCards);
  }

  /** Creates cover wrapper. Only called when format === "cover". */
  private renderCoverWrapper(
    cardEl: HTMLElement,
    imageUrls: string[],
    hasImage: boolean,
    settings: ResolvedSettings,
    /**
     * renderCard's title-aware open mode. Threaded rather than read from
     * `settings` because with the image viewer disabled this value decides
     * whether an image click opens the file, and the trigger stops
     * propagation — the card-level handler cannot compensate.
     */
    effectiveOpenOnTitle: boolean,
    card: CardData,
    signal: AbortSignal,
    /** Set when the image property resolved to a CSS colour — the cover is a
     *  flat block with no embed, no img and none of the affordances those carry. */
    imageColor?: string,
    /** Set when the image property named a registered icon — same shape as the
     *  colour cover, with a glyph in place of the fill. */
    imageIcon?: string,
    /** Set when the image property held an emoji — same shape again, with the
     *  glyph drawn as text rather than as an SVG. */
    imageEmoji?: string
  ): void {
    const coverWrapper = cardEl.createDiv(
      hasImage || imageColor || imageIcon || imageEmoji
        ? 'card-cover-wrapper'
        : 'card-cover-wrapper card-cover-wrapper-placeholder'
    );

    if (imageColor) {
      cardEl.classList.add('has-cover');
      const colorEl = coverWrapper.createDiv('card-cover image-color');
      colorEl.style.setProperty('--dynamic-views-image-color', imageColor);
      return;
    }

    if (imageIcon) {
      cardEl.classList.add('has-cover');
      const iconEl = coverWrapper.createDiv('card-cover image-icon');
      setIcon(iconEl, imageIcon);
      return;
    }

    if (imageEmoji) {
      cardEl.classList.add('has-cover');
      const emojiEl = coverWrapper.createDiv('card-cover image-emoji');
      buildImageEmoji(emojiEl, imageEmoji);
      return;
    }

    if (hasImage) {
      cardEl.classList.add('has-cover');
      const slideshowUrls = imageUrls.slice(0, MAX_MULTI_IMAGES);
      const isMulti =
        !settings.coverDisableNavigation && slideshowUrls.length >= 2;
      // Slide is desktop-only — mobile has no hover arrows or wheel gestures, so a scrub surface (swipe + pen hover) is what mobile uses regardless of the setting.
      const shouldScrub =
        isMulti &&
        (hasBodyClass('is-mobile') || settings.coverNavigation === 'scrub');
      const shouldShowSlideshow = isMulti && !shouldScrub;

      if (shouldShowSlideshow) {
        const slideshowEl = coverWrapper.createDiv(
          'card-cover card-cover-slideshow'
        );
        this.renderSlideshow(
          slideshowEl,
          slideshowUrls,
          'cover',
          settings,
          effectiveOpenOnTitle,
          card.path,
          signal
        );
      } else {
        const imageEl = coverWrapper.createDiv('card-cover');
        this.renderImage(
          imageEl,
          imageUrls,
          'cover',
          settings,
          effectiveOpenOnTitle,
          cardEl,
          signal,
          shouldScrub ? slideshowUrls : null
        );
        if (shouldScrub) {
          const iconEl = imageEl.createDiv('slideshow-icon');
          setIcon(iconEl, 'lucide-copy');
        }
      }
    } else {
      cardEl.classList.add(
        'has-cover-placeholder',
        'has-cover-wrapper-placeholder'
      );
      coverWrapper.createDiv('card-cover-placeholder');
    }
  }

  /**
   * Renders slideshow for covers with multiple images
   * Uses two-image swap with keyframe animations (0.4.0 carousel approach)
   */
  private renderSlideshow(
    slideshowEl: HTMLElement,
    imageUrls: string[],
    format: 'thumbnail' | 'cover',
    settings: ResolvedSettings,
    /**
     * renderCard's title-aware open mode. Threaded rather than read from
     * `settings` because with the image viewer disabled this value decides
     * whether an image click opens the file, and the trigger stops
     * propagation — the card-level handler cannot compensate.
     */
    effectiveOpenOnTitle: boolean,
    cardPath: string,
    /** The card's own signal, so the slideshow comes down with its card as a scrub surface does, and the renderer keeps nothing per slideshow for an unmounted card. */
    signal: AbortSignal
  ): void {
    const cardEl = slideshowEl.closest<HTMLElement>('.card');
    if (!cardEl) return;
    const context = this.renderContextFor(settings, cardEl);

    // Create image embed with two stacked images
    const imageEmbedContainer = slideshowEl.createDiv(
      'dynamic-views-image-embed'
    );

    // Capture phase, so no handler below the embed can hide the press the image viewer's cursor seed depends on
    imageEmbedContainer.addEventListener(
      'pointerdown',
      (e) => noteImageViewerTriggerPress(imageEmbedContainer, e),
      { capture: true, signal }
    );

    // Add zoom handler
    imageEmbedContainer.addEventListener(
      'click',
      (e) => {
        handleImageViewerTrigger(
          e,
          cardPath,
          this.app,
          this.viewerCleanupFns,
          this.viewerClones,
          effectiveOpenOnTitle,
          settings.imageViewerDisabled
        );
      },
      { signal }
    );

    // Create two persistent img elements (current and next).
    // draggable: 'false' retargets the WebKit long-press drag — see the
    // external-embed img in renderLink().
    const currentImg = imageEmbedContainer.createEl('img', {
      cls: 'slideshow-img slideshow-img-current',
      attr: { alt: '', draggable: 'false' },
    });
    // Before setupImageLoadHandler, which reads the src synchronously
    assignFrame(currentImg, imageUrls[0], imageUrls[0]);

    // Next image starts with empty src (draggable: 'false' as above)
    imageEmbedContainer.createEl('img', {
      cls: 'slideshow-img slideshow-img-next',
      attr: { src: '', alt: '', draggable: 'false' },
    });

    // One handler serves every claim of this card's preload state, so splices of the shared imageUrls array never double up.
    const preloadBrokenHandler = createPreloadBrokenHandler(
      imageUrls,
      cardEl,
      () => {
        const surface = imageEmbedContainer.parentElement;
        surface?.addClass('slideshow-single');
      }
    );
    const preloadState = createPreloadState(
      imageUrls,
      signal,
      preloadBrokenHandler,
      getOwnerWindow(cardEl)
    );
    // imageUrls is already capped by MAX_MULTI_IMAGES at the call site
    setViewerImageSet(imageEmbedContainer, preloadState);

    // Handle image load for masonry layout
    setupImageLoadHandler(
      currentImg,
      cardEl,
      this.imageLayoutCallback,
      () => resyncCardStructure(cardEl),
      { framesSettleOwnFailure: true }
    );

    // Setup image preloading
    setupImagePreload(cardEl, preloadState, context.canHoverInput);

    // Hover zoom eligibility: only first hovered slide gets zoom effect.
    const clearHoverZoom = setupHoverZoomEligibility(
      cardEl,
      imageEmbedContainer,
      signal
    );

    // Create navigator with shared logic. It also watches the first frame, shown above, and steps past it in place if it fails.
    const { navigate, reset } = createSlideshowNavigator({
      imageUrls,
      getElements: () => {
        const roles = roleElements(imageEmbedContainer);
        return roles ? { imageEmbed: imageEmbedContainer, ...roles } : null;
      },
      signal,
      // The navigator claims for the user's navigations only. Recovery skips the animation, which never claims, or a card whose first image fails while rendering would take the slot from the card the user is swiping.
      preloadState,
      onSlideChange: (_newIndex, nextImg) => {
        // Only set aspect ratio if not yet set by a successful image load
        // (first image may have failed and set default ratio)
        if (!cardEl.dataset.aspectRatioSet) {
          handleImageLoad(nextImg, cardEl, this.imageLayoutCallback);
        }
      },
      onAnimationComplete: () => {
        clearHoverZoom();
      },
      onAllFailed: () => {
        scheduleAllImagesFailed(currentImg, cardEl, {
          signal,
          onLayoutUpdate: this.imageLayoutCallback,
          onFailed: () => resyncCardStructure(cardEl),
        });
      },
      animationDuration: animDurationFor(context, slideshowEl),
    });

    // Reset to slide 1 when view becomes visible (reading/editing views are separate DOMs)
    observeVisibilityReset(slideshowEl, reset);
    signal.addEventListener(
      'abort',
      () => unobserveVisibilityReset(slideshowEl),
      { once: true }
    );

    // Multi-image icon — built whatever Hide icon says, which gates it in CSS alone (card/_slideshow.scss)
    const iconEl = slideshowEl.createDiv('slideshow-icon');
    setIcon(iconEl, 'lucide-copy');

    // Navigation arrows
    const leftArrow = slideshowEl.createDiv('slideshow-nav-left');
    setIcon(leftArrow, 'lucide-chevron-left');

    const rightArrow = slideshowEl.createDiv('slideshow-nav-right');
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
    setupSwipeGestures(slideshowEl, cardEl, navigate, signal, context.canHover);
  }

  /**
   * Renders image (cover or thumbnail) with all necessary handlers
   */
  private renderImage(
    imageEl: HTMLElement,
    imageUrls: string[],
    format: 'thumbnail' | 'cover',
    settings: ResolvedSettings,
    /**
     * renderCard's title-aware open mode. Threaded rather than read from
     * `settings` because with the image viewer disabled this value decides
     * whether an image click opens the file, and the trigger stops
     * propagation — the card-level handler cannot compensate.
     */
    effectiveOpenOnTitle: boolean,
    cardEl: HTMLElement,
    signal: AbortSignal,
    /** Images to scrub through, or null for a plain single image. The caller owns
     *  the gate — thumbnails check their own setting, covers check navigation mode.
     *  Spliced in place as frames prove broken. */
    scrubbableUrls: string[] | null = null
  ): void {
    const imageEmbedContainer = imageEl.createDiv('dynamic-views-image-embed');

    // Capture phase, so no handler below the embed can hide the press the image viewer's cursor seed depends on
    imageEmbedContainer.addEventListener(
      'pointerdown',
      (e) => noteImageViewerTriggerPress(imageEmbedContainer, e),
      { capture: true, signal }
    );

    // Add zoom handler with cleanup via AbortController
    imageEmbedContainer.addEventListener(
      'click',
      (e) => {
        handleImageViewerTrigger(
          e,
          cardEl.getAttribute('data-path') || '',
          this.app,
          this.viewerCleanupFns,
          this.viewerClones,
          effectiveOpenOnTitle,
          settings.imageViewerDisabled
        );
      },
      { signal }
    );

    // draggable: 'false' retargets the WebKit long-press drag — see the
    // external-embed img in renderLink().
    const imgEl = imageEmbedContainer.createEl('img', {
      attr: { alt: '', draggable: 'false' },
    });
    // Before setupImageLoadHandler, which reads the src synchronously
    assignFrame(imgEl, imageUrls[0], imageUrls[0]);

    // Handle image load for masonry layout
    // Only pass layout callback for covers (thumbnails have fixed CSS height)
    const onLayoutUpdate =
      format === 'cover' ? this.imageLayoutCallback : undefined;
    const onImagesFailed = () => resyncCardStructure(cardEl);
    setupImageLoadHandler(imgEl, cardEl, onLayoutUpdate, onImagesFailed, {
      framesSettleOwnFailure: imageUrls.length > 1,
    });

    // Degrading to one valid image drops the multi-image affordances. Covers
    // additionally take `.slideshow-single`, which hides the slideshow icon.
    const markSingle = () => {
      imageEl.classList.remove('multi-image');
      // Give the sidebar its swipe back — a single-image surface no longer owns
      // horizontal touch.
      delete imageEl.dataset.ignoreSwipe;
      if (format === 'cover') imageEl.addClass('slideshow-single');
    };

    // Hover zoom survives only until the displayed frame first changes. One flag,
    // no seed: the frame the session started on is whatever is already on screen,
    // which the src comparison reads directly.
    // Covers only, matching the setupHoverZoomEligibility gate below: thumbnails
    // never zoom, and no rule consumes the zoom-cancel class on one.
    let zoomCleared = false;
    const dropZoomOnFrameChange = () => {
      if (format !== 'cover' || zoomCleared) return;
      zoomCleared = true;
      cancelHoverZoom(imageEmbedContainer);
    };

    // Fallback to next valid image if current fails (for multi-image cards). A scrub surface recovers through setupFrameRecovery below instead.
    if (imageUrls.length > 1 && scrubbableUrls === null) {
      // Non-scrubbing fallback uses sequential index (covers, disabled scrubbing)
      let currentUrlIndex = 0;
      const tryNextImage = () => {
        if (signal.aborted) return;
        // Ignore spurious errors from a cleared src
        if (isClearedImageSrc(imgEl)) return;
        const failedSrc = imgEl.src;
        markImageBroken(failedSrc);
        currentUrlIndex++;
        if (currentUrlIndex < imageUrls.length) {
          if (signal.aborted || !imgEl.isConnected) return;
          assignFrame(
            imgEl,
            imageUrls[currentUrlIndex],
            getCachedBlobUrl(imageUrls[currentUrlIndex])
          );
          return;
        }
        // All images failed
        scheduleAllImagesFailed(imgEl, cardEl, {
          signal,
          onLayoutUpdate,
          onFailed: onImagesFailed,
        });
      };
      imgEl.addEventListener('error', tryNextImage, { signal });
    }

    // Scrubbing for covers and thumbnails (hover + touch), capped at MAX_MULTI_IMAGES
    if (scrubbableUrls) {
      imageEl.classList.add('multi-image');
      // A scrubbable surface owns horizontal touch, so the sidebar must not also
      // read it as a drawer swipe. Obsidian's detector is a bubble-phase
      // `touchstart` listener on an ancestor container that walks up from the
      // target and bails on the first `data-ignore-swipe`. This path registers
      // only passive `pointer*` listeners and has no `touchstart` to stop, so the
      // attribute is its only way out. Unconditional,
      // NOT gated on the `preventSidebarSwipe` setting: that setting is about
      // horizontal SCROLLING elsewhere in the view, while here a sidebar opening
      // mid-scrub makes the gesture unusable either way.
      imageEl.dataset.ignoreSwipe = 'true';
      imgEl.classList.add('slideshow-img', 'slideshow-img-current');

      // Thumbnails do not zoom, so only covers need the eligibility wiring, and
      // only on desktop — the zoom CSS is gated to body:not(.is-mobile), so
      // wiring it on mobile would just churn classes no rule reads. The card —
      // not the image — is the hover-session boundary: moving between the
      // image and card content is an ordinary excursion that must not restart it.
      if (format === 'cover' && !this.app.isMobile) {
        setupHoverZoomEligibility(cardEl, imageEmbedContainer, signal);
        // Pointer event, not mouseenter: WebKit synthesises mouse events from a
        // finger tap, which would re-arm the zoom mid-press. Same reason the
        // eligibility handlers next door filter on pointerType.
        cardEl.addEventListener(
          'pointerenter',
          (e) => {
            if (!isHoverPointer(e)) return;
            zoomCleared = false;
          },
          { signal }
        );
      }

      // Second image element for swipe animation (touch only)
      // (draggable: 'false' as on the current image above)
      const nextImg = imageEmbedContainer.createEl('img', {
        cls: ['slideshow-img', 'slideshow-img-next'],
        attr: { src: '', alt: '', draggable: 'false' },
      });

      // Shared broken handler for both hover preload and touch scrub
      const scrubBrokenHandler = createPreloadBrokenHandler(
        scrubbableUrls,
        cardEl,
        markSingle
      );
      const preloadState = createPreloadState(
        scrubbableUrls,
        signal,
        scrubBrokenHandler,
        getOwnerWindow(cardEl)
      );
      // scrubbableUrls already encodes the format + multi-image + navigation gate
      setViewerImageSet(imageEmbedContainer, preloadState);

      const context = this.renderContextFor(settings, cardEl);

      // Preload on hover — splice broken URLs from scrubbable array immediately
      setupImagePreload(cardEl, preloadState, context.canHoverInput);

      // The touch swipe's handle — declared before the handlers below so their closures can reach it
      let swipe: TouchSwipeHandle | null = null;

      // The one recovery path for both elements, whichever display path the broken frame came through
      const onFrameBroken = setupFrameRecovery({
        elements: [imgEl, nextImg],
        imageUrls: scrubbableUrls,
        spliceBroken: scrubBrokenHandler,
        onAllFailed: () =>
          scheduleAllImagesFailed(imgEl, cardEl, {
            signal,
            onLayoutUpdate,
            onFailed: onImagesFailed,
          }),
        recover: (el) => swipe?.recover(el),
        onRecovered: dropZoomOnFrameChange,
        signal,
      });

      /** The set entry the element on screen holds. */
      const shownFrameRaw = (): string | undefined => {
        const roles = roleElements(imageEmbedContainer);
        return roles ? frameRaw(roles.currImg) : undefined;
      };

      // Cache bounding rect on pointerenter to avoid layout thrashing on every pointermove
      // Closure and DOMRect freed when event listeners are removed via { signal }
      let cachedRect: DOMRect | null = null;
      // undefined = not measured yet, null = measured and this card has none.
      let cachedDeadRect: DOMRect | null | undefined;

      const pointInRect = (e: PointerEvent, rect: DOMRect): boolean =>
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;

      /**
       * The region around the URL button that scrubbing ignores, in client
       * coordinates — null when this card has no URL button over its image.
       *
       * Every edge is read from a live rect: the card's padding is a Style
       * Settings slider and the icon's box is bigger on mobile, so any literal
       * would be wrong at most settings.
       */
      const getDeadRect = (): DOMRect | null => {
        if (cachedDeadRect !== undefined) return cachedDeadRect;
        const urlButtonEl =
          cardEl.querySelector<HTMLElement>(URL_ICON_SELECTOR);
        const urlButtonRect = urlButtonEl?.getBoundingClientRect();
        const coverRect = (cachedRect ??= imageEl.getBoundingClientRect());
        // An intersection test rather than a position-class check: the layouts
        // that park the icon in the header away from the image are exactly the
        // ones that need no dead zone, and naming none of them keeps layouts
        // nobody has thought of yet correct for free.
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
        // Flush to the card's top and right edges, inset from the icon on the
        // left and bottom by that same edge's own gap, so the zone reads as the
        // button's own margin at any padding or URL button size.
        const gapTop = urlButtonRect.top - cardRect.top;
        const gapRight = cardRect.right - urlButtonRect.right;
        // Clipped to the image, which is also what lets pointerleave tell the
        // two exits apart: moving onto the icon stacked over the image reports
        // a point inside the image, while a geometric exit reports one outside
        // it altogether.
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

      imageEl.addEventListener(
        'pointerenter',
        (e: PointerEvent) => {
          if (!isHoverPointer(e)) return;
          cachedRect = imageEl.getBoundingClientRect();
          // Invalidated with cachedRect: a URL button that updateUrlButton added
          // or removed since the last hover must not leave a stale zone behind.
          cachedDeadRect = undefined;
          imageEl.classList.add('scrub-hover');
        },
        { signal }
      );

      imageEl.addEventListener(
        'pointermove',
        (e: PointerEvent) => {
          if (!isHoverPointer(e)) return;
          if (signal.aborted || scrubbableUrls.length === 0) return;
          // Movement near the URL button drives nothing — the icon and a matching margin
          // around it are dead for scrubbing, so a pointer travelling to the button does
          // not drag the frame with it. Frozen, not reset: the frame the user scrubbed to
          // is still the one they want when they come back.
          const deadRect = getDeadRect();
          if (deadRect && pointInRect(e, deadRect)) return;
          // Use cached rect, or cache on first mousemove if mouseenter didn't fire
          const rect = (cachedRect ??= imageEl.getBoundingClientRect());
          const x = e.clientX - rect.left;
          const index = computeScrubIndex(x, rect.width, scrubbableUrls.length);
          const roles = roleElements(imageEmbedContainer);
          if (!roles) return;
          // A different wanted frame is a visibly different frame, whether its source is ready or still downloading
          const target = scrubbableUrls[index];
          if (frameRaw(roles.currImg) !== target) dropZoomOnFrameChange();
          // The hover pointer drives the frame now, so the image viewer's close resumes or resets it like any scrub
          delete imageEl.dataset.slidFrame;
          applyScrubImage(roles.currImg, target, preloadState, onFrameBroken);
        },
        { signal, passive: true }
      );

      imageEl.addEventListener(
        'pointerleave',
        (e: PointerEvent) => {
          if (!isHoverPointer(e)) return;
          // Don't reset while image viewer is open (overlay triggers pointerleave)
          if (this.viewerClones.has(imageEmbedContainer)) return;
          // pointerleave fires when the pointer moves onto the URL button, which is not a
          // descendant of the cover. Leaving into the dead zone is not leaving the cover.
          const deadRect = getDeadRect();
          if (deadRect && pointInRect(e, deadRect)) return;
          imageEl.classList.remove('scrub-hover');
          // Invalidate cached rect for next hover (handles resize)
          cachedRect = null;
          cachedDeadRect = undefined;
          // Back to the first frame, touch state included
          const shownBefore = shownFrameRaw();
          swipe?.reset();
          delete imageEl.dataset.slidFrame;
          if (shownFrameRaw() !== shownBefore) dropZoomOnFrameChange();
        },
        { signal }
      );

      // Touch scrubbing: horizontal swipe across a multi-image cover or thumbnail
      const touchSwipe = setupTouchSwipeNavigation({
        scrubEl: imageEl,
        cardEl,
        imageUrls: scrubbableUrls,
        signal,
        preloadState,
        onFrameBroken,
        animationDuration: animDurationFor(context, imageEl),
        onFrameChange: () => {
          // A swipe slid this frame in, so the image viewer's close keeps it (restoreViewerSource in core/image-viewer.ts) — only a scrub's frame is resumed or reset there
          imageEl.dataset.slidFrame = '1';
          dropZoomOnFrameChange();
        },
        onLayoutUpdate,
      });
      swipe = touchSwipe;
      observeVisibilityReset(imageEl, touchSwipe.reset);
      signal.addEventListener(
        'abort',
        () => {
          // Teardown, not a reset: a surface on its way out needs no first frame shown
          touchSwipe.dispose();
          unobserveVisibilityReset(imageEl);
        },
        { once: true }
      );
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
   * Refresh the leading icon or emoji in place, whether it sits in the title or
   * in the promoted marker row above it.
   *
   * updateTitleText rewrites only the title's first text node, so without this
   * an edit to a note's icon property would leave the old marker on screen
   * until the view was reopened. A titleless card has no title text at all, so
   * the row is the only thing that could carry the change.
   *
   * Resolved against the full chain rather than card.icon alone: clearing the
   * icon property of a non-Markdown file has to fall back to its file-type
   * icon, not to no icon at all.
   *
   * The two markers are different elements, not one element with a modifier, so
   * switching between them is a replace rather than a class toggle.
   */
  private updateTitleIcon(
    cardEl: HTMLElement,
    card: CardData,
    settings: ResolvedSettings
  ): void {
    // hasTitle from the DOM rather than from settings: the title element is
    // exactly what the render path promoted against.
    const hasTitle = !!cardEl.querySelector('.card-title');
    const promoted = resolvePromotedMarkers(card, hasTitle, settings);
    const titleTextEl = cardEl.querySelector<HTMLElement>('.card-title-text');
    let markerRowEl = cardEl.querySelector<HTMLElement>('.card-title-markers');

    if (markerRowEl && !promoted.show) {
      // Same teardown syncPosterUrlButtonPlacement and updateUrlButton perform:
      // a header left holding nothing would keep its gap open. The block may
      // still hold a title, so it only goes when the row was its sole occupant.
      // Covers a `Left` row too, without a branch: homed on the title block it
      // leaves a title behind, and homed on .card-body or .card-content it has
      // neither ancestor, so both lookups answer null and both guards skip.
      const titleAreaEl = markerRowEl.closest<HTMLElement>('.card-title-area');
      const blockEl = markerRowEl.closest<HTMLElement>('.card-title-block');
      markerRowEl.remove();
      markerRowEl = null;
      if (blockEl && blockEl.childElementCount === 0) blockEl.remove();
      if (titleAreaEl && titleAreaEl.childElementCount === 0)
        titleAreaEl.remove();
    }

    if (promoted.show) {
      // Unconditional, not gated on the row being absent: a glyph gained by a
      // card that had none would otherwise wait for a full re-render, and an
      // existing row needs re-homing whenever the element holding the card's
      // first text has changed under it.
      markerRowEl = ensureMarkerRow(cardEl, promoted.position);
      if (!markerRowEl) return;
    }

    // The row when the glyph is promoted, the title's text span otherwise. Both
    // hold the same marker elements, so every branch below is shared.
    const containerEl = markerRowEl ?? titleTextEl;
    if (!containerEl) return;

    // Exactly one container may hold the glyph. A title built while the glyph
    // was still beside it keeps a hidden file-type span, which `icon` mode would
    // then show twice once the row takes over.
    if (markerRowEl && titleTextEl) {
      titleTextEl.querySelector('.card-title-emoji')?.remove();
      titleTextEl.querySelector('.card-title-icon')?.remove();
    }

    let emojiEl = containerEl.querySelector<HTMLElement>('.card-title-emoji');

    if (card.emoji) {
      containerEl.querySelector('.card-title-icon')?.remove();
      // Prepended for the same reason the icon is — see below.
      emojiEl ??= containerEl.createSpan({
        cls: 'card-title-emoji',
        prepend: true,
      });
      // Kept inside the span, never a bare text node: updateTitleText overwrites
      // the first direct text node of .card-title-text, so a loose node before
      // the title would be replaced by the title and duplicate it. The gap comes
      // from the span's own margin, not from a space.
      emojiEl.textContent = card.emoji;
      return;
    }

    emojiEl?.remove();

    const icon = card.icon ?? getFileTypeIcon(card.path);
    let iconEl = containerEl.querySelector<HTMLElement>('.card-title-icon');

    if (!icon) {
      iconEl?.remove();
      return;
    }

    // prepend rather than insert before the text node: the build order is icon,
    // ext, text, so inserting before the text would land the icon after
    // .card-title-ext and show it on the wrong side under Flair.
    iconEl ??= containerEl.createSpan({
      cls: 'card-title-icon',
      prepend: true,
    });
    iconEl.classList.toggle('is-custom', !!card.icon);
    // Unconditional: setIcon leaves the span alone when it already holds this
    // id, so it is its own diff.
    setIcon(iconEl, icon);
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
    this.rerenderProperties(cardEl, card, entry, settings);
    updateTextPreviewDOM(cardEl, card.textPreview || '');
    this.updateUrlButton(cardEl, card);
    // After every call that can change what the card holds, not beside
    // updateTitleText where it used to sit. A `Left` or `Right` row is homed on
    // the element holding the card's first text, so the row has to be placed
    // against the body these calls just rewrote — an edit that empties the body
    // moves that host, and a row placed against the old one would be hidden with
    // it.
    this.updateTitleIcon(cardEl, card, settings);
    // Last — updateUrlButton() is the final body mutation, and every class here
    // is derived from the DOM the calls above just rewrote.
    syncStructuralClasses(
      cardEl,
      cardEl.querySelector<HTMLElement>('.card-body')
    );
  }

  /** Compare old/new CardData image URLs to detect image changes */
  static hasImageChanged(
    oldCard: CardData | undefined,
    newCard: CardData
  ): boolean {
    // A colour occupies the same slot as an image, so editing `red` to `blue`
    // is an image change — without this it would take the surgical path, which
    // never touches the cover, and the card would keep the old colour.
    if (oldCard?.imageColor !== newCard.imageColor) return true;
    // Same slot again: editing `mails` to `star` changes no URL, so without this
    // the patch path would leave the old glyph in place.
    if (oldCard?.imageIcon !== newCard.imageIcon) return true;
    // And once more for the emoji, which occupies the same slot as all three.
    if (oldCard?.imageEmoji !== newCard.imageEmoji) return true;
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
    const displayTitle = isTitleEmpty
      ? resolveEmptyValueMarker(settings)
      : rawTitle;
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
    // target/rel no longer decide whether the URL opens in a tab — the click
    // handler already resolves the pane via resolveUrlPaneType.
    // Kept for the middle-click and context-menu opens the handler never sees.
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
   * Build the URL button anchor inside a card's title area.
   *
   * Shared by the render path and updateUrlButton(). The caller owns the
   * listener lifecycle and passes its own signal — the per-render controller at
   * render time, the per-card urlButtonRerenderController on update — so the two
   * lifecycles stay distinct without branching in here.
   */
  private createUrlIcon(
    titleAreaEl: HTMLElement,
    urlValue: string,
    cardPath: string,
    signal: AbortSignal
  ): HTMLAnchorElement {
    const iconEl = titleAreaEl.createEl('a', {
      cls: 'card-title-url-icon text-icon-button svg-icon',
    });
    setIcon(iconEl, 'arrow-up-right');
    // Hidden text for native link drag ghost — Chromium uses textContent
    // to generate the 2-line ghost (title + URL). Without text, only the
    // SVG icon appears as the ghost. Created before the applier fills it, and
    // after setIcon(), which owns the element's existing children.
    iconEl.createSpan('dynamic-views-drag-text');
    SharedCardRenderer.applyUrlToButton(iconEl, urlValue, false);

    iconEl.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        iconEl.ownerDocument.body.querySelector('.tooltip')?.remove();
        const url = iconEl.dataset.dynamicViewsUrlValue ?? urlValue;
        this.openWebUrlFromClick(e, url, iconEl);
      },
      { signal }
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
          cardPath,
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
        // Structural read, NOT `to instanceof Node`: in a popout the module's `Node` binding is the MAIN window's constructor, so the test was false for a card built from the popout's own document and the preview was never re-armed — a mouse boundary event's `relatedTarget` is an element or null.
        const to = e.relatedTarget as Node | null;
        if (!cardEl || !to || !cardEl.contains(to)) return;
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

  /** Surgically update URL button in the card's title area */
  private updateUrlButton(cardEl: HTMLElement, card: CardData): void {
    const titleAreaEl = cardEl.querySelector<HTMLElement>('.card-title-area');
    const existingIcon =
      cardEl.querySelector<HTMLAnchorElement>(URL_ICON_SELECTOR);

    if (card.hasValidUrl && card.urlValue) {
      if (existingIcon) {
        SharedCardRenderer.applyUrlToButton(existingIcon, card.urlValue, true);
      } else {
        // Mirrors the render path's `format === 'poster' && hasImage`, read off
        // the DOM because this function receives neither the settings nor the
        // image list. The .card-poster element rather than `has-poster`:
        // handleAllImagesFailed() drops both together, and the element is what the
        // render path actually branches on. Either way a card whose images all
        // failed is imageless, and its button belongs back in the header.
        // Fade only — overlay's header sits at the card's top edge already, so
        // the button stays in it. The mode lives on the container, not the card.
        const pinsUrlButtonToCard =
          cardEl.classList.contains('image-format-poster') &&
          !!cardEl.querySelector('.card-poster') &&
          !!cardEl.closest('.dynamic-views.poster-mode-fade');
        // A card with no title area is the titleless case: nothing was renderable
        // at render time, so it has to be created now or the URL button never
        // appears until a full re-render. A pinned button needs no title area at
        // all — it is parented to the card.
        const targetEl = pinsUrlButtonToCard
          ? cardEl
          : (titleAreaEl ?? prependTitleArea(cardEl));
        if (targetEl) {
          this.urlButtonRerenderController.get(cardEl)?.abort();
          const urlButtonAbort = new AbortController();
          this.urlButtonRerenderController.set(cardEl, urlButtonAbort);
          this.createUrlIcon(
            targetEl,
            card.urlValue,
            card.path,
            urlButtonAbort.signal
          );
        }
      }
    } else if (existingIcon) {
      this.urlButtonRerenderController.get(cardEl)?.abort();
      this.urlButtonRerenderController.delete(cardEl);
      existingIcon.remove();
      // Mirror of the creation path: a title area the URL button was the sole
      // occupant of would otherwise keep holding its --size-2-3 gap open forever.
      if (titleAreaEl && titleAreaEl.childElementCount === 0)
        titleAreaEl.remove();
    }

    // has-url-icon / has-title-area are re-derived by syncStructuralClasses(),
    // which updateCardContent() runs after this call.
  }

  /**
   * Surgically replace property DOM within an existing card.
   * Used by property-reorder fast path to avoid full card re-render.
   */
  public rerenderProperties(
    cardEl: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    settings: ResolvedSettings
  ): void {
    const bodyEl = cardEl.querySelector<HTMLElement>('.card-body');
    if (!bodyEl) return;

    // Remove old property containers
    for (const el of bodyEl.querySelectorAll(
      '.card-properties-top, .card-properties-bottom'
    )) {
      el.remove();
    }

    // Abort previous property controller, create fresh signal
    this.propertyRerenderController.get(cardEl)?.abort();
    const propAbort = new AbortController();
    this.propertyRerenderController.set(cardEl, propAbort);

    // Re-render properties (appends new containers at end of bodyEl;
    // internally registers the measurement identity + setupScrollGradients).
    // The rebuilt pairs are left unmeasured — the calling view measures them in one batch once every card is rebuilt.
    this.renderProperties(bodyEl, card, entry, settings, propAbort.signal);

    // Fix DOM order: card-properties-top must be BEFORE card-previews
    // (renderProperties appends both containers at end of bodyEl)
    const previewsEl = bodyEl.querySelector('.card-previews');
    const topEl = bodyEl.querySelector('.card-properties-top');
    if (previewsEl && topEl) {
      bodyEl.insertBefore(topEl, previewsEl);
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
      subtitleEl.remove();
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
      // Subtitle changed: clear old content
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

  /** Fills a subtitle with its property's value and wires its scroll gradient — shared by the card render and the surgical re-render, so the two cannot drift. */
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

    // The wrapper is the only subtitle element that scrolls, and only in scroll mode: the subtitle itself is exactly as wide as the wrapper, and in wrap mode the wrapper clips instead.
    const subtitleWrapper = subtitleEl.querySelector<HTMLElement>(
      '.property-content-wrapper'
    );
    if (!subtitleWrapper) return;
    // Scroll mode is read off the view container's subtitle-scroll class, the one derivation applyLineAndModeVariables makes and the CSS keys on too. Both its inputs are render-hash members, so it never flips under a rendered card.
    const wireInScrollMode = (): void => {
      if (signal.aborted) return;
      if (
        !subtitleEl
          .closest('.dynamic-views')
          ?.classList.contains('subtitle-scroll')
      ) {
        return;
      }
      setupElementScrollGradient(subtitleWrapper, signal);
    };
    // A card Masonry replaces in place is built detached and inserted as soon as renderCard returns, so its view container is readable by the next frame.
    if (subtitleEl.isConnected) wireInScrollMode();
    else getOwnerWindow(subtitleEl).requestAnimationFrame(wireInScrollMode);
  }

  /**
   * Renders property fields for a card using dynamic property array
   */
  private renderProperties(
    bodyEl: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    settings: ResolvedSettings,
    signal: AbortSignal
  ): void {
    const props = card.properties;
    if (!props || props.length === 0) return;

    const context = this.renderContextFor(settings, bodyEl);
    const { invertPairingSet, hideMissing, hideEmptyMode, emptyValueMarker } =
      context;
    const excludeSet = context.renderedElsewhere;

    // Find text preview property position in the original property list (before filtering)
    // Used for position-based top/bottom split
    const textPreviewIndex = settings.textPreviewProperty
      ? props.findIndex((p) => p.name === settings.textPreviewProperty)
      : -1;

    // Pre-filter: exclude collapsed, excluded, and padding properties
    const visibleProps: Array<{
      name: string;
      value: unknown;
      isDate?: boolean;
      fieldIndex: number;
      originalIndex: number;
    }> = [];
    for (let idx = 0; idx < props.length; idx++) {
      const prop = props[idx];
      // Empty-name properties are padding slots — exclude them
      if (!prop.name) continue;
      // Skip properties rendered elsewhere (text preview, URL button)
      if (excludeSet.has(prop.name)) continue;
      const stringValue = typeof prop.value === 'string' ? prop.value : null;
      if (
        shouldCollapseField(
          stringValue,
          prop.name,
          hideMissing,
          hideEmptyMode,
          settings.propertyNamePosition
        )
      ) {
        continue;
      }
      visibleProps.push({ ...prop, fieldIndex: idx + 1, originalIndex: idx }); // fieldIndex is 1-based
    }

    // Group visible properties into sets using pairing algorithm
    const sets: Array<{
      items: Array<{
        name: string;
        value: unknown;
        isDate?: boolean;
        fieldIndex: number;
        originalIndex: number;
      }>;
      paired: boolean;
    }> = [];

    // Pre-compute pairs when showPropertiesSideBySide OFF
    const invertPairs = settings.showPropertiesSideBySide
      ? null
      : invertPairsFor(context, props);

    let i = 0;
    while (i < visibleProps.length) {
      const current = visibleProps[i];
      const next = i + 1 < visibleProps.length ? visibleProps[i + 1] : null;

      let shouldPair = false;
      if (settings.showPropertiesSideBySide) {
        // ON: pair unless either inverted
        shouldPair =
          next !== null &&
          !invertPairingSet.has(current.name) &&
          !invertPairingSet.has(next.name);
      } else if (invertPairs) {
        // OFF: check pre-computed pairs (uses original indices)
        shouldPair =
          next !== null &&
          invertPairs.get(current.fieldIndex - 1) === next.fieldIndex - 1;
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

    // Position-based split: properties before textPreviewProperty → top, rest → bottom
    const topSets: typeof sets = [];
    const bottomSets: typeof sets = [];

    for (const set of sets) {
      // When textPreviewProperty is selected, properties appearing before it in the
      // property picker order go above the text preview, the rest go below
      const isTop =
        textPreviewIndex >= 0 &&
        set.items.every((item) => item.originalIndex < textPreviewIndex);
      (isTop ? topSets : bottomSets).push(set);
    }

    if (topSets.length === 0 && bottomSets.length === 0) return;

    // Create containers as needed
    const namesAbove = settings.propertyNamePosition === 'above';
    const topPropertiesEl =
      topSets.length > 0
        ? bodyEl.createDiv(
            `card-properties card-properties-top${namesAbove ? ' names-above' : ''}`
          )
        : null;
    const bottomPropertiesEl =
      bottomSets.length > 0
        ? bodyEl.createDiv(
            `card-properties card-properties-bottom${namesAbove ? ' names-above' : ''}`
          )
        : null;

    // Helper to check if element has rendered content
    const hasRenderedContent = (el: HTMLElement): boolean =>
      el.children.length > 0 || (el.textContent?.trim().length ?? 0) > 0;

    // Helper to handle empty field (collapse or show marker)
    const handleEmptyField = (
      fieldEl: HTMLElement,
      propName: string,
      propValue: unknown
    ): void => {
      if (propName) {
        const stringValue = typeof propValue === 'string' ? propValue : null;
        if (
          shouldCollapseField(
            stringValue,
            propName,
            hideMissing,
            hideEmptyMode,
            settings.propertyNamePosition
          )
        ) {
          fieldEl.addClass('property-collapsed');
          fieldEl
            .closest('.property-pair')
            ?.classList.add('pair-has-collapsed');
        } else {
          const placeholderContent = fieldEl.createDiv('property-content');
          const markerSpan =
            placeholderContent.createSpan('empty-value-marker');
          markerSpan.textContent = emptyValueMarker;
        }
      } else if (settings.propertyNamePosition === 'hide') {
        fieldEl.addClass('property-collapsed');
        fieldEl.closest('.property-pair')?.classList.add('pair-has-collapsed');
      }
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

          const fieldEls: HTMLElement[] = [];
          const hasContent: boolean[] = [];

          for (let i = 0; i < set.items.length; i++) {
            const item = set.items[i];
            const posClass = i === 0 ? 'pair-left' : 'pair-right';
            const fieldEl = pairEl.createDiv(
              `property property-${item.fieldIndex} ${posClass}`
            );
            fieldEls.push(fieldEl);

            if (item.name) {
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
            }
            hasContent.push(hasRenderedContent(fieldEl));
          }

          // Handle empty fields in pair
          if (!hasContent[0] && !hasContent[1]) {
            pairEl.remove();
          } else if (hasContent[0] && !hasContent[1]) {
            handleEmptyField(
              fieldEls[1],
              set.items[1].name,
              set.items[1].value
            );
          } else if (!hasContent[0] && hasContent[1]) {
            handleEmptyField(
              fieldEls[0],
              set.items[0].name,
              set.items[0].value
            );
          }
        } else {
          // Unpaired: direct child, no wrapper
          const item = set.items[0];
          const fieldEl = container.createDiv(
            `property property-${item.fieldIndex}`
          );

          if (item.name) {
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
          }

          // Handle empty unpaired field
          if (!hasRenderedContent(fieldEl)) {
            fieldEl.remove();
          }
        }
      }

      return pairNum;
    };

    if (topPropertiesEl && topSets.length > 0) {
      const topPairCount = renderSetsInto(topPropertiesEl, topSets, 0);
      if (bottomPropertiesEl && bottomSets.length > 0) {
        renderSetsInto(bottomPropertiesEl, bottomSets, topPairCount);
      }
    } else if (bottomPropertiesEl && bottomSets.length > 0) {
      renderSetsInto(bottomPropertiesEl, bottomSets, 0);
    }

    // Remove empty property containers
    if (topPropertiesEl && topPropertiesEl.children.length === 0) {
      topPropertiesEl.remove();
    }
    if (bottomPropertiesEl && bottomPropertiesEl.children.length === 0) {
      bottomPropertiesEl.remove();
    }

    // If any properties remain, register their measurement identity and setup gradients
    if (
      (topPropertiesEl && topPropertiesEl.children.length > 0) ||
      (bottomPropertiesEl && bottomPropertiesEl.children.length > 0)
    ) {
      // Registered on the `.card`, not the body: the measurement path's compact-mode and content-hidden guards, its width cache and its identity registry all key off the card element. Pairs are measured by syncResponsiveClasses, the card size observer and the views' in-place update passes — never here, because on a fresh card `.card-body` is still `display: none` at this point and every read comes back 0.
      const cardEl = bodyEl.closest<HTMLElement>('.card');
      if (cardEl) {
        // Pair key: the paired property names in render order, which is exactly
        // what the measured widths depend on. DOM order is top sets then bottom
        // sets, matching the `.property-pair` order the measurement reads.
        const pairKey = [...topSets, ...bottomSets]
          .filter((set) => set.paired)
          .map((set) => set.items.map((item) => item.name).join('\x00'))
          .join('\x01');
        registerCardMeasurementIdentity(cardEl, entry.file, pairKey);
      }
      // Setup scroll gradients for tags and paths
      setupScrollGradients(bodyEl, updateScrollGradient, signal);
    }
  }

  /**
   * Renders one property's value, into a property row or into the card subtitle.
   * @param settings - The settings the value renders with — a subtitle's are the render context's subtitleSettings
   * @param context - The render's shared reads: the hide-missing and hide-empty modes, list separator, empty value marker and tag hash
   * @param role - `'row'` flattens newlines to spaces and renders tags as `a.tag`. `'subtitle'` keeps newlines for the CSS to lay out, and renders tags as a plain list — the same DOM an array value gets in a subtitle — since they read as ordinary subtitle text and every tag style would restyle a `.tag`.
   * @param renderDateSegments - Splits a formatted date into segments so separators can be dimmed — set for both roles.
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
    renderDateSegments = false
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
        settings.propertyNamePosition
      )
    ) {
      return;
    }

    // Render property name if property names are enabled
    if (settings.propertyNamePosition === 'above') {
      const labelEl = container.createDiv('property-name');
      labelEl.textContent = getPropertyDisplayName(
        propertyName,
        settings._displayNameMap
      );
      container.addClass('has-name');
    }

    // Add inline name if enabled (as sibling, before property-content)
    if (settings.propertyNamePosition === 'inline') {
      const labelSpan = container.createSpan('property-name-inline');
      labelSpan.textContent =
        getPropertyDisplayName(propertyName, settings._displayNameMap) + ' ';
      container.addClass('has-name-inline');
    }

    // Wrapper for scrolling content (gradients applied here)
    // tabIndex -1 prevents scrollable div from being in Tab order
    const contentWrapper = container.createDiv('property-content-wrapper');
    contentWrapper.tabIndex = -1;

    // Content container (actual property value)
    const propertyContent = contentWrapper.createDiv('property-content');

    // If no value, show placeholder
    if (!stringValue) {
      const markerSpan = propertyContent.createSpan('empty-value-marker');
      markerSpan.textContent = context.emptyValueMarker;
      return;
    }

    // Handle array properties - render as individual spans with separators
    if (stringValue.startsWith('{"type":"array","items":[')) {
      try {
        const arrayData = JSON.parse(stringValue) as {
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
            (itemEl, item) =>
              this.renderTextWithLinks(itemEl, item, card.path, signal)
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
        const checkboxData = JSON.parse(stringValue) as {
          type: string;
          checked?: boolean;
          indeterminate?: boolean;
        };
        if (checkboxData.type === 'checkbox') {
          const checkboxEl = propertyContent.createEl('input', {
            cls: 'metadata-input-checkbox',
            type: 'checkbox',
          });
          if (checkboxData.indeterminate) {
            checkboxEl.indeterminate = true;
            checkboxEl.dataset.indeterminate = 'true';
          } else {
            checkboxEl.checked = checkboxData.checked ?? false;
            checkboxEl.dataset.indeterminate = 'false';
          }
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

    const tagList = resolveTagList(propertyName, card);

    if (isTimestampProperty(propertyName, settings)) {
      // stringValue is already formatted by data-transform
      const timestampWrapper = propertyContent.createSpan();
      if (settings.propertyNamePosition === 'hide') {
        const iconName = getTimestampIcon(propertyName, settings);
        const iconEl = timestampWrapper.createSpan('timestamp-icon');
        setIcon(iconEl, iconName);
        timestampWrapper.classList.add('has-timestamp-icon');
      }
      if (renderDateSegments) {
        appendDateSegments(timestampWrapper, stringValue);
      } else {
        timestampWrapper.appendText(stringValue);
      }

      // One-shot: measure icon alignment from first real timestamp
      // Deferred to rAF so the browser has laid out the new elements
      if (
        settings.propertyNamePosition === 'hide' &&
        !this.iconAlignmentMeasured
      ) {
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
        // Same list DOM an array value gets here, so tags read as plain subtitle text: bare names with no #, click, drag or search. Show tag hash governs property-row tags alone.
        renderListItems(
          propertyContent,
          tagList,
          context.listSeparator,
          (itemEl, tag) => {
            itemEl.appendText(tag);
          }
        );
      } else {
        this.renderTagAnchors(
          propertyContent,
          tagList,
          context.showTagHash,
          signal
        );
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
                showFileContextMenu(e, this.app, file, card.path);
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
        role === 'subtitle' ? stringValue : stringValue.replace(/\n/g, ' ');
      if (renderDateSegments) {
        // A formatted date carries no links, so link parsing is skipped
        appendDateSegments(textWrapper, renderedValue);
      } else {
        this.renderTextWithLinks(textWrapper, renderedValue, card.path, signal);
      }
    }

    // Remove propertyContent wrapper if it ended up empty (e.g., tags with no values)
    const renderedText = propertyContent.textContent;
    if (!renderedText || renderedText.trim().length === 0) {
      propertyContent.remove();
    }
  }

  /** One anchor per tag, opening the tag on click and dragging as it. Row-only — a subtitle tag list renders as plain text instead, see renderPropertyContent. */
  private renderTagAnchors(
    propertyContent: HTMLElement,
    tags: readonly string[],
    showHashPrefix: boolean,
    signal: AbortSignal
  ): void {
    const tagsWrapper = propertyContent.createDiv('tags-wrapper');
    tags.forEach((tag) => {
      const tagEl = tagsWrapper.createEl('a', {
        cls: 'tag',
        text: showHashPrefix ? '#' + tag : tag,
        href: '#',
        // The tag the delegated listeners act on. textContent would not do: it carries the # while Show tag hash is on
        attr: { 'data-tag': tag },
      });
      tagEl.draggable = true;
      tagEl.tabIndex = -1;
    });
    // Delegated, one listener per event for the whole wrapper rather than two closures per tag. The drag handler's hover cleanup still finds the card: it walks up from currentTarget, now the wrapper.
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
