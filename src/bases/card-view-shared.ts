/**
 * Behavior the Grid and Masonry card views share.
 *
 * Owns everything both views do the same way: the resize settle pass that re-anchors the focused or topmost card, the plugin settings listener and the text re-measure and poster re-clip that settings, theme and font changes drive, config initialization and repair, ordering-change detection, settings reading, the embed scroll fade, template toggling, group collapse and expand, full screen wiring, the end indicator, the empty state and hidden-render reveal, ephemeral scroll intake, the group offsets, the un-hide of a content-hidden card with the passes it skipped, the delete restore, the focus restore after a redraw, and the keyboard navigation wiring: card hooks, container binding, navigation rects, the cull guard, the tab stop's placement in the pane and the Tab glide hold.
 *
 * The layout engines, virtual scrolling and card rendering stay in the subclasses, which differ substantially.
 */

import {
  BasesView,
  Platform,
  type BasesEntry,
  type BasesPropertyId,
  type BasesViewConfig,
  type TFile,
} from 'obsidian';
import {
  FullScreenController,
  createFullScreenController,
} from './full-screen';
import {
  getGroupKeyDataset,
  getSortMethod,
  getTopmostVisibleGroupIndex,
  hasGroupBy,
  loadContentForEntries,
  processGroups,
  renderGroupHeader,
  scrollToGroupIndex,
  serializeGroupKey,
  setGroupHeadingCollapsed,
  setGroupKeyDataset,
  setupBasesSwipePrevention,
  UNDEFINED_GROUP_KEY_SENTINEL,
} from './utils';
import {
  allChangesCssOnlyOrRenderInert,
  allChangesRenderInert,
  anyChangeIsCssOnly,
  anyChangeIsRenderedDisplay,
  detectFormulaResultChanges,
  formulaDefinitionsKey,
  type RenderHashes,
} from './change-detection';
import {
  createCardDataContext,
  transformBasesEntries,
} from '../core/data-transform';
import type { CardData } from '../core/card-data';
import { releaseDiscardedCardImages } from '../utils/image-release';
import { getConfigBaseFile, newViewOverridesFor } from './base-file';
import {
  applyCssOnlySettings,
  measureEmbedChrome,
  syncResponsiveClasses,
  type CardKeyboardNavHooks,
  type SharedCardRenderer,
} from './shared-renderer';
import {
  planViewConfigRepair,
  readViewConfigRecord,
} from './view-config-repair';
import {
  lastRenderedKind,
  recordConfigEmbedded,
  recordConfigKind,
} from './view-context';
import { loadGroupFolds, saveGroupFolds } from '../core/group-fold-store';
import { getCardSpacing } from '../utils/card-spacing';
import {
  CARD_VIEWS,
  PLUGIN_SETTINGS,
  PLUGIN_SETTINGS_CHANGE,
  SETTINGS_TEMPLATE_CHANGE,
} from '../constants';
import { diffSparseSettingsKeys } from '../persistence';
import { getOwnerWindow } from '../utils/owner-window';
import { afterTwoFrames } from '../utils/after-two-frames';
import { getBasesEmbedWrapper } from '../utils/bases-embed';
import {
  isEditableKeyTarget,
  isInEditableRegion,
} from '../utils/editable-target';
import { showNotice } from '../utils/notice';
import { sanitizeString } from '../utils/sanitize';
import {
  SCROLL_KEYS,
  USER_SCROLL_INPUT_EVENTS,
  watchUserScrollIntent,
} from '../core/user-scroll-intent';
import {
  createEmbedScrollFade,
  type EmbedScrollFadeController,
} from '../core/embed-scroll-fade';
import {
  CARD_SLOT_CLASS,
  isEdgeJumpScroll,
  isEdgeKey,
  isMountEstimateProfile,
  type VirtualItem,
} from '../core/virtual-scroll';
import {
  clipPosterStaticOverflowBatch,
  hasStalePosterClip,
  isClippablePosterCard,
} from '../core/poster';
import {
  hasStaleScrollGradients,
  initializeScrollGradients,
  initializeScrollGradientsForCards,
  watchPropertyScrollGradients,
} from '../core/scroll-gradient';
import {
  initializeTextPreviewClamp,
  initializeTextPreviewClampForCards,
} from '../core/text-preview-dom';
import {
  readBasesSettings,
  claimTextRoles,
  extractBasesTemplate,
} from '../core/settings-schema';
import {
  normalizeSettingsPropertyNames,
  pickerPropertyIds,
} from '../core/property-display';
import { buildPropertyNameMaps } from '../core/property-mapping';
import type { SelectionScoping } from '../core/text-selection';
import type DynamicViews from '../../main';
import {
  KEY_SCROLL_MAX_MS,
  PENDING_DELETE_FOCUS_TTL_MS,
  SCROLL_IDLE_SYNC_MS,
} from '../core/constants';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
  hasStaleTextPreviewClamp,
} from '../core/content-visibility';
import { REDRAW_NO_FADE_CLASS } from '../core/image-loader';
import {
  holdsFocus,
  initializeContainerFocus,
  isKeyboardNavActive,
  resolveEmptiedGroupSuccessor,
  revealIfClipped,
  setCardRingHeld,
  setKeyboardNavActive,
  setupHoverKeyboardNavigation,
  toVirtualCardRect,
  writeVirtualCardRect,
  type VirtualCardRect,
} from '../core/keyboard-nav';
import type {
  AnchorScrollState,
  ContentCache,
  CardNavMemory,
  LegacyScrollState,
  PendingDeleteFocus,
  PluginSettings,
  RenderState,
  ResolvedSettings,
  ScrollRestoreState,
  SettingsTemplate,
  SortState,
  ViewDefaults,
  ViewKind,
} from '../types';

/** Quiet period: the settle pass pins for at least this many frames after the last resize event. */
const RESIZE_SETTLE_MAX_FRAMES = 120;
/** After the quiet period, the pass keeps pinning until the anchor has needed no correction for this many frames: on an iPhone the view's own post-resize remeasures moved the page by hundreds of px after a 2s cutoff had released the anchor. */
const RESIZE_SETTLE_STEADY_FRAMES = 30;
/** Hard ceiling on the steady extension, so an anchor that never settles cannot keep the poll alive. */
const RESIZE_SETTLE_HARD_CAP_FRAMES = 600;
/** How recent the last scroll at an unchanged width must be for a width change to count as landing mid-scroll. iPhone: mid-scroll it came 65-143ms before the first width callback; still, 292ms or more. */
const MOTION_RECENCY_MS = 400;
/** Velocity between the last two scroll samples above which the view is still scrolling. iPhone, from sample timestamps: momentum's dying tail is 0.03px/ms or less, a scroll under way 0.24px/ms or more. */
const MOTION_VELOCITY_PX_PER_MS = 0.1;
/** Momentum fuse: pre-write scrollTop this far from the last written value, two polls running, means deceleration is overriding every write. */
const MOMENTUM_FUSE_FAR_PX = 200;
/** Momentum fuse: three consecutive same-direction pre-write drifts in this band mean deceleration re-based onto the pinned position and still gliding. */
const MOMENTUM_FUSE_DRIFT_MIN_PX = 2;
const MOMENTUM_FUSE_DRIFT_MAX_PX = 60;
/** Hides the scroller's overflow on both axes: for two frames in killMomentum's kill (a resize settle mid-scroll, a mobile Tab mid-flick), and until the gesture goes quiet in the Tab glide hold off desktop (holdWheelGesture). */
const MOMENTUM_KILL_CLASS = 'dynamic-views-momentum-kill';
/** Hides the scroller's overflow for a Tab press's glide hold on desktop and keeps a new gesture latched to it — see holdGlideForTab. */
const GLIDE_HOLD_CLASS = 'dynamic-views-glide-hold';
/** A gesture has gone quiet once its wheel events have stopped for this long: macOS sends a glide's every 8–33ms (measured) until the deceleration ends. Also how recent the last wheel event must be for a Tab press to find a gesture under way. */
const GLIDE_QUIET_MS = 80;
/** Longest a Tab press holds a gesture off, should its wheel events never pause. */
const GLIDE_HOLD_CAP_MS = 1500;
/** How far a landed anchor may sit from its mark and still count as where the settle pass left it: wider than the landing's own band (up to a pixel plus one device pixel above the mark), narrower than any real scroll. */
const LANDED_ANCHOR_TOLERANCE_PX = 2;

/** Container class for a render that displayed no cards. styles/_container.scss releases the container's min-height under it, so an embed with no results collapses instead of holding an empty box. */
const EMPTY_VIEW_CLASS = 'dynamic-views-empty';

/** The container variable a CSS-only text preview line change writes — diffed around applyCssOnlySettings by readTextPreviewLines. */
const TEXT_PREVIEW_LINES_VAR = '--dynamic-views-text-preview-lines';

/** Cooldown after each saveAsDefaultSettings transition (ms) — see handleTemplateToggle's own doc comment for why it exists. */
const TEMPLATE_TOGGLE_COOLDOWN_MS = 3000;

/** The class a Canvas node's own `.bases-embed` wrapper carries. The node sizes its view itself, so the stylesheet's embedded height cap leaves it out, and so does the edge fade. */
const CANVAS_NODE_EMBED_CLASS = 'canvas-node-content';

/** The group a search-driven render ends scrolled to, read from the DOM before the render and matched back by its serialized key, undefined included. */
export interface SearchGroupTarget {
  key: string | undefined;
}

/** Render-order index of the first entry in the group carrying `key`, or -1 when none does. Pure, so the item-count expansion can size itself without the DOM. */
export function findGroupFirstIndex(
  groups: { key: string | undefined; count: number }[],
  key: string | undefined
): number {
  let index = 0;
  for (const group of groups) {
    if (group.key === key) return index;
    index += group.count;
  }
  return -1;
}

/** The fields of a Bases entry group the in-place group check reads — BasesEntryGroup's shape, key optional as there. */
interface EntryGroupLike {
  entries: readonly BasesEntry[];
  hasKey(): boolean;
  key?: unknown;
}

/** What held focus in this view before a redraw: the card's path, whether its ring showed, and the focused interactive control inside it (its tag, its type, its ordinal among same-tag same-type controls in the card, and whether it showed its own focus indicator), or null when the card itself held focus. */
interface CardFocusSnapshot {
  path: string;
  ring: boolean;
  control: {
    tag: string;
    type: string | null;
    ordinal: number;
    focusVisible: boolean;
  } | null;
}

/** The controls inside a card a redraw restore puts focus back on. Any other focused descendant is a non-interactive tabIndex -1 element. */
const RESTORABLE_CONTROL = 'input, a[href], button, select, textarea';

/** Layout places card and pane edges at fractions of a pixel, so edges within this distance of each other count as level. */
const SUBPIXEL_TOLERANCE_PX = 0.5;

/** One read of the pane and its mounted cards, which the top-left record and the tab stop's placement share: `visibleTop` is how far below the pane top visibility starts, nonzero only under the full screen notch band. */
interface PaneSnapshot {
  portRect: DOMRect;
  visibleTop: number;
  cards: { card: HTMLElement; rect: DOMRect }[];
}

/** Whether any pixel of `rect` lies inside the pane `portRect`, below the `visibleTop` px the full screen notch band covers: the top-left record's visibility test, where the tab stop's placement asks fitsInPane instead. */
function showsInPane(
  rect: DOMRect,
  portRect: DOMRect,
  visibleTop: number
): boolean {
  return (
    rect.bottom - portRect.top > visibleTop &&
    rect.top - portRect.top < portRect.height
  );
}

/** Whether all of `rect` lies inside the pane `portRect`, below the notch band: the test for the card Tab may land on, since Chromium's focus scroll centers a card that is only partly in view (measured: a card 56px above the pane top, focused by Tab, moved the pane 393px). */
function fitsInPane(
  rect: DOMRect,
  portRect: DOMRect,
  visibleTop: number
): boolean {
  return (
    rect.top - portRect.top >= visibleTop - SUBPIXEL_TOLERANCE_PX &&
    rect.bottom - portRect.top <= portRect.height + SUBPIXEL_TOLERANCE_PX
  );
}

/** Whether a card at `top`, `left` lies above the best so far, or level with it and further left: the topmost-then-leftmost pick both the top-left record and the tab stop's placement make. */
function isMoreTopLeft(
  top: number,
  left: number,
  bestTop: number,
  bestLeft: number
): boolean {
  return (
    top < bestTop - SUBPIXEL_TOLERANCE_PX ||
    (top <= bestTop + SUBPIXEL_TOLERANCE_PX && left < bestLeft)
  );
}

/** The cards one reveal un-hid that a pass skipped while they were content-hidden, one list per pass: filled by unhideCard, drained by catchUpResponsiveClasses and then catchUpRevealedPasses. */
export interface RevealCatchUp {
  responsive: HTMLElement[];
  gradients: HTMLElement[];
  posterClips: HTMLElement[];
  clamps: HTMLElement[];
}

/** An empty catch-up, one per reveal: a pass that throws midway leaves nothing behind for the next. */
export function createRevealCatchUp(): RevealCatchUp {
  return { responsive: [], gradients: [], posterClips: [], clamps: [] };
}

/** What a surgical expand hands the view to draw, once the group's content has loaded: the group's raw key as the full render files its items under, its entries in display order with their card data, the settings to draw them with, and the flat index of its first card. */
export interface GroupExpansion {
  groupKey: string | undefined;
  settings: ResolvedSettings;
  entries: BasesEntry[];
  cards: CardData[];
  startIndex: number;
}

export abstract class CardViewShared extends BasesView {
  // TEMP DEBUG — kept intentionally for ongoing mount ordering work.
  // Toggle: __slowMount() / __slowMount(false). Auditors: ignore.
  /** Slows virtual-scroll mounting in all card views, open now or opened later, so the fill order can be followed by eye */
  static debugSlowMount = false;

  /** Which view registration this instance is — passed to settings/template
   *  helpers that key off the view type. */
  protected abstract readonly viewKind: ViewKind;

  // Assigned by each subclass constructor: scrollEl is supplied by Bases and
  // containerEl is created inside it, both before any shared member runs.
  protected scrollEl: HTMLElement;
  protected containerEl: HTMLElement;
  /** Assigned by each subclass constructor too, before its onload() registers keyboard navigation, whose hover-to-start press hands the card renderer its preview and Mod+Arrow open. */
  protected cardRenderer: SharedCardRenderer;
  /** Whether this view sits inside a `.bases-embed` wrapper — both the
   *  `![[file.base]]` form and the ```base code block, since core sets that
   *  class on both. An embed skips the end indicator, and it alone gets the edge
   *  fade. */
  protected isEmbedded: boolean;

  /** Resolves from registry each time — survives hot-reload / plugin re-enable. Undefined while the plugin is disabled: Bases never tears down a view whose type was deregistered, so the view outlives it. */
  protected get plugin(): DynamicViews | undefined {
    return this.app.plugins.plugins['dynamic-views'] as
      DynamicViews | undefined;
  }

  /** The plugin, for the constructors. Bases constructs a Grid or Masonry view only through the factory the loaded plugin registered, so it is always present there — unlike later calls, which can land while the plugin is disabled. */
  protected requirePlugin(): DynamicViews {
    const plugin = this.plugin;
    if (!plugin) {
      throw new Error(
        'Dynamic Views: a Grid or Masonry view was constructed while the plugin is not loaded'
      );
    }
    return plugin;
  }

  protected collapsedGroups: Set<string> = new Set();
  /** The collapse key of the one surgical expand loading its content, or null. While it loads no batch starts and a heading toggle only queues an update, so nothing moves the window it draws into. */
  private expandLoading: string | null = null;
  /** Whether a surgical expand is loading its content — a batch waits it out. */
  protected isExpandLoading(): boolean {
    return this.expandLoading !== null;
  }
  /** Whether a batch append holds the view's loading flag. */
  protected abstract isBatchLoading(): boolean;
  /** Run the view's viewport fill check, as its own settle sites do — never through a synthetic scroll event, which marks the view user-scrolled and lets virtual scroll unmount far-off cards with no scroll. */
  protected abstract requestFillCheck(): void;
  private collapsedGroupsLoaded = false;
  /** The view name the in-memory folds were loaded for — undefined until the first load. */
  private collapsedGroupsViewName: string | undefined = undefined;
  /** A render was skipped because the pane was collapsed; the reveal replays it. */
  protected pendingHiddenRender = false;
  /** CSS-only plugin setting keys whose re-measure a hidden pane left to its reveal (see bindPluginSettingsListener), or null when none is waiting. A replayed render clears it, since it re-measures every card. */
  protected pendingRevealCssChanges: Set<keyof PluginSettings> | null = null;
  /** Ref box shouldProcessDataUpdate keeps the throttle stamp in. Every replay zeroes it, or the replay would be rejected as a duplicate of the update it stands in for. */
  protected lastDataUpdateTime = { value: 0 };
  /** An update that waits for the load in progress: a data update that arrived while a batch held isLoading or a full render was pending, or a heading toggled while a full render was pending or a batch or a surgical expand was loading. consumePendingDataUpdate() replays it when the batch or the expand settles or bails, or once the render has drawn. */
  protected pendingDataUpdate = false;
  /** The end-of-view line once shown, so neither the dedupe nor the removal walks every card. A full render's empty() detaches it without clearing this, which is why the dedupe tests its parent. */
  private endIndicatorEl: HTMLElement | null = null;
  /** One-shot reveal watch for a hidden render skipped before any container observer existed — see armHiddenRenderReveal. */
  private hiddenRenderRevealObserver: ResizeObserver | null = null;
  /** Config the last repairConfig() call ran against — a reload or view switch hands the view a new object, which repairConfig() then repairs again. */
  private repairedConfig: BasesViewConfig | null = null;
  /** Settings the last update resolved at its start — before change detection, so an update that then skips or abandons its render still records them — and the config identifying the view they were resolved for. Written only by recordRenderedSettings so they can never drift apart. */
  protected lastRenderedSettings: ResolvedSettings | null = null;
  private lastRenderedConfig: unknown = null;
  protected totalEntries: number = 0;
  protected fullScreen: FullScreenController | null = null;

  protected renderState: RenderState = {
    version: 0,
    abortController: null,
    fullRenderPending: false,
    lastRenderHash: '',
    lastSettingsHash: null,
    lastPropertySetHash: null,
    lastSettingsHashExcludingOrder: null,
    lastRenderHashExcludingOrder: null,
    lastFormulasKey: null,
    lastDrawnFolds: null,
    lastMtimes: new Map(),
  };

  /** Record `hashes` as what the cards now show — the claim both views' full render and property reorder fast path make, and what the next update compares against. The full render records lastFormulasKey beside it, and claims the fold set again as its tail begins drawing, since a heading toggled during its load moves the set the tail draws. */
  protected claimRenderHashes(hashes: RenderHashes): void {
    this.renderState.lastRenderHash = hashes.renderHash;
    this.renderState.lastSettingsHash = hashes.settingsHash;
    this.renderState.lastPropertySetHash = hashes.propertySetHash;
    this.renderState.lastSettingsHashExcludingOrder =
      hashes.settingsHashExcludingOrder;
    this.renderState.lastRenderHashExcludingOrder =
      hashes.renderHashExcludingOrder;
    // A copy of the live set, which is the one the update compared: both claim sites run in the task that computed `hashes`, with no await between
    this.renderState.lastDrawnFolds = new Set(this.collapsedGroups);
  }

  /** Record one group's fold as drawn — the claim a surgical collapse (`folded`), and a surgical expand that finished drawing or left its group's cards to appendBatch, make in place of a forced full render, so the next note edit keeps the in-place path. Only that group changes in the claimed fold set: a fold an earlier toggle left to the next full render stays unclaimed, which the current set would mark drawn. Claims nothing before a render has claimed a set. */
  protected claimDrawnFoldSet(collapseKey: string, folded: boolean): void {
    const drawn = this.renderState.lastDrawnFolds;
    if (drawn === null) return;
    if (folded) drawn.add(collapseKey);
    else drawn.delete(collapseKey);
  }

  /** Force the next update to a full render, the one way every invalidation site does it. Both render hashes go, so neither the early return and the in-place path (lastRenderHash) nor the reorder fast path (lastRenderHashExcludingOrder) can match; the settings hashes stay, so the forced render is not read as a settings change and keeps scroll and the content caches. */
  protected invalidateRender(): void {
    this.renderState.lastRenderHash = '';
    this.renderState.lastRenderHashExcludingOrder = null;
  }

  /** Declared here rather than per view: the plugin settings listener resets its text previews. */
  protected contentCache: ContentCache = {
    textPreviews: new WeakMap(),
    images: new WeakMap(),
  };

  /** Shuffle state, read by processGroups in both views. Write `order` only through the shuffledOrder setter, which counts the writes for the render hash. */
  protected sortState: SortState = {
    isShuffled: false,
    order: [],
    lastMethod: null,
  };
  /** How many times the shuffle order was set: the render hash carries this instead of an O(n) string of every path. */
  protected shuffleGeneration = 0;

  get isShuffled(): boolean {
    return this.sortState.isShuffled;
  }
  set isShuffled(value: boolean) {
    this.sortState.isShuffled = value;
  }
  get shuffledOrder(): TFile[] {
    return this.sortState.order;
  }
  set shuffledOrder(value: TFile[]) {
    this.sortState.order = value;
    this.shuffleGeneration++;
  }
  /** Set by shuffle() before it triggers a re-render. `groupIndex: null`
   *  means scroll to the very top; a number means align that group section with the pane
   *  top. Consumed and cleared by the render the shuffle triggers. */
  pendingShuffleScroll: { groupIndex: number | null } | null = null;

  /** Show the cards in `files`' order within each group, keeping the group at the pane top — the shuffle command's one entry point. Files, not paths: Obsidian mutates TFile.path in place on rename, so a path list would drop the renamed card to the end. */
  shuffle(files: TFile[]): void {
    this.isShuffled = true;
    this.shuffledOrder = files;
    // Read before the re-render wipes the DOM. The group index survives a shuffle, since processGroups reorders only within each group.
    this.pendingShuffleScroll = {
      groupIndex: getTopmostVisibleGroupIndex(this.scrollEl, this.containerEl),
    };
    this.onDataUpdated();
  }

  protected scrollRestoreState: ScrollRestoreState = null;
  /** Separate copy of ephemeral scroll state for deferred mount decisions.
   *  `scrollRestoreState` is consumed by `restoreEphemeralScroll`, making it
   *  unavailable to subsequent processDataUpdate calls during initialization.
   *  Every completed full render clears it, as does the unchanged-render early return once it has restored scroll. */
  protected deferredMountState: ScrollRestoreState = null;

  /** Ends both views' `skip` path once it has restored scroll, running the view's fill check, since a CSS-only setting change takes this path and can leave the pane underfilled. In the update's own task, not a frame out: isPaneHidden() read the pane's height at the top of the update and a scrollTop write dirties no layout, so the check's scrollHeight and clientHeight reads forced no layout in a trace of either view (desktop popout, 2026-11-29: 3–8 µs per check). */
  protected endSkipPath(checkFill: () => void): void {
    // This restore is complete too — see the clear at the end of a full render
    this.deferredMountState = null;
    checkFill();
  }

  /** Whether handleTemplateToggle has run its first-call reset of a stale toggle. */
  private templateInitialized = false;
  /** Pending cooldown after a saveAsDefaultSettings transition, or null outside one. Timers must be main-window timers, so the handle is always a number. */
  private templateCooldownTimer: number | null = null;
  /** The template the running cooldown began by saving, or null — as for the first-call reset, which saves nothing. */
  private templateCooldownSnapshot: SettingsTemplate | null = null;

  protected currentDoc: Document = document;
  protected keyboardNav: { cleanup: () => void; reattach: () => void } | null =
    null;
  protected selectionScoping: SelectionScoping | null = null;
  protected embedScrollFade: EmbedScrollFadeController | null = null;
  /** Watches an embedded view's scroller for a height change — see syncEmbedPaneObserver. */
  private embedPaneObserver: ResizeObserver | null = null;
  /** The last non-zero scroller height the pane watch delivered, or null before its first. */
  private embedPaneHeight: number | null = null;

  /** Cancel pending RAFs and timeouts, disconnect observers, and clear the
   *  window reference. Per-view — the observer and RAF sets differ. */
  protected abstract teardownObservers(): void;

  /** Re-read the card metrics the view caches from a mounted card — its vertical padding — after a CSS change, which no render follows to re-read them. Per-view, because each view owns its cache. */
  protected abstract invalidateCardMetrics(): void;

  /**
   * Path of the `.base` file this view's config is saved into, or undefined when
   * there is none — the fold store keys off it.
   *
   * Read off the config, never the owning leaf's file: for an embed the latter is
   * the HOST note, so a `![[file.base]]` embed would key its folds separately
   * from the same view opened standalone. A ```base code block genuinely has no
   * file, and stores no folds at all.
   */
  protected get baseFilePath(): string | undefined {
    return getConfigBaseFile(this.config)?.path;
  }

  /**
   * Initialize and repair this view's config in memory, once per config object.
   *
   * Writes through `config.set`, so every change rides Obsidian's own save of the instance holding this config. A `vault.process` on the open file made Obsidian reload it into a new query while the view settings menu kept writing to the config it was opened with — dropping the new-view marker and the title seed, and reloading over edits not yet saved.
   *
   * Once per config object: a reload or a view switch hands the view a new one, so a file changed from outside is repaired again. Callers run it only from a visible render, after the hidden-pane bail, because an embed's hidden Live Preview instance holds its own copy of the query and would flush that too.
   *
   * Residual: two visible instances of one uninitialized view each write their own copy, and an embed's flush 1s later reloads a standalone tab over an edit made there within that second.
   *
   * Also records this view's own kind against the config (view-context.ts), so a later layout switch's repair — a new view instance, same config object — can read what the view was just showing.
   */
  protected repairConfig(): void {
    const config = this.config;
    if (config === this.repairedConfig) return;
    // Left unrecorded, so the pass still runs once the plugin is back: without it the template is unreadable, and a repair would initialize the view without its gap-fill
    const plugin = this.plugin;
    if (!plugin) return;
    this.repairedConfig = config;
    // A ```base code block's saveFn rewrites the host note's code block text 100ms after any set — never write into one
    if (!getConfigBaseFile(config)) return;
    const record = readViewConfigRecord(config);
    if (!record) return;
    const patch = planViewConfigRepair(
      record,
      this.viewKind,
      plugin.persistenceManager.getSettingsTemplate(this.viewKind),
      lastRenderedKind(config)
    );
    // One public set per key: batching through getAll()'s live object would save a few milliseconds once per new view, but bypass set() — which in 1.14.2 only writes the key and saves, checking nothing — so anything a later Obsidian adds there would be skipped
    for (const [key, value] of patch) config.set(key, value);
    // After the patch lands, so a later layout switch reads what THIS render showed rather than the one before it.
    recordConfigKind(config, this.viewKind);
  }

  /** Get the collapse key for a group (sentinel for undefined keys).
   *  Sanitized at this single boundary — saveGroupFolds sanitizes again on
   *  write, so a raw key here would compare unequal to the sanitized one
   *  loadGroupFolds reads back after a reload, silently losing the fold. */
  protected getCollapseKey(groupKey: string | undefined): string {
    return sanitizeString(groupKey ?? UNDEFINED_GROUP_KEY_SENTINEL);
  }

  /** Keys of the groups below and above `groupKey` in render order, nearest
   *  first. Read from the data rather than the rendered items, so a group the
   *  render budget has not reached yet still counts as below. */
  protected adjacentGroupKeys(groupKey: string | undefined): {
    below: (string | undefined)[];
    above: (string | undefined)[];
  } {
    const order = (this.data?.groupedData ?? []).map((group) =>
      group.hasKey() ? serializeGroupKey(group.key) : undefined
    );
    const at = order.indexOf(groupKey);
    if (at < 0) return { below: [], above: [] };
    return { below: order.slice(at + 1), above: order.slice(0, at).reverse() };
  }

  // #region Group offsets
  /** Each group's card container by group key, ungrouped included under undefined, in render order. */
  protected groupContainers = new Map<string | undefined, HTMLElement>();
  /** Each group's offset from the top of the view, which lifts an item's group-local `y` into view coordinates: read by virtual scroll, the scroll anchors and pin, and keyboard navigation. */
  protected cachedGroupOffsets = new Map<string | undefined, number>();
  /** Set by every layout change that can move a group; updateCachedGroupOffsets clears it once it has read the offsets again. */
  protected groupOffsetsDirty = true;

  /** Read every connected group container's offset into cachedGroupOffsets, when a layout change has marked them dirty or `force` asks. A layout read, so a scroll-only frame, with the flag down, reads nothing. Only valid until the next layout change: callers run it in the same synchronous block as the reads that follow. */
  protected updateCachedGroupOffsets(force = false): void {
    if (!force && !this.groupOffsetsDirty) return;
    this.groupOffsetsDirty = false;
    const scrollRect = this.scrollEl.getBoundingClientRect();
    const scrollTop = this.scrollEl.scrollTop;
    this.cachedGroupOffsets.clear();
    for (const [groupKey, container] of this.groupContainers) {
      if (!container.isConnected) continue;
      const containerRect = container.getBoundingClientRect();
      this.cachedGroupOffsets.set(
        groupKey,
        containerRect.top - scrollRect.top + scrollTop
      );
    }
  }
  // #endregion Group offsets

  // #region Delete restore
  /** All virtual items this render mounted or scheduled, in data order. Declared here rather than per-subclass: both views populate it the same way, and the delete-restore methods below need to read it. */
  protected virtualItems: VirtualItem[] = [];
  /** `virtualItems` indexed by group key — same shape in both views. */
  protected virtualItemsByGroup = new Map<string | undefined, VirtualItem[]>();

  /** The item rendering `path`, or undefined when the note is not among this view's items. */
  protected itemByPath(path: string): VirtualItem | undefined {
    return this.virtualItems.find((item) => item.cardData.path === path);
  }

  /** Each item's permanent slot, which dies with the item, because every path that discards a slot also discards its item (a group collapse evicts its items, and a full render resets virtualItems). */
  protected readonly cardSlots = new WeakMap<VirtualItem, HTMLElement>();

  /** Always an append, which schedules no sibling invalidation. */
  protected createCardSlot(container: HTMLElement): HTMLElement {
    return container.createDiv(CARD_SLOT_CLASS);
  }

  /** The card a delete is in flight for. Consumed by that delete's own render, which moves the ring to whichever card takes its place. */
  protected pendingDeleteFocus: PendingDeleteFocus | null = null;
  protected pendingDeleteExpiry: number | undefined;
  /** A successor the delete's render found while that delete's prompt was still open, with its note's path: a full render landing before the prompt settles replaces the element. It shows the ring without taking focus, and takes focus once the prompt settles. */
  protected deferredDeleteFocus: { el: HTMLElement; path: string } | null =
    null;
  /** Paths the vault reported deleted that no render has dropped yet. Kept until a render drops them, never on a timer: a hidden view replays its render on reveal, however late. */
  private deletedPaths = new Set<string>();

  /** This group's successor to the deleted card, by whichever rule the view uses — Grid by entry order, Masonry by nearest x/y. Only called when `candidates` is non-empty; an emptied group falls through to `resolveEmptiedGroupSuccessor` instead. */
  protected abstract resolveInGroupSuccessor(
    candidates: readonly VirtualItem[],
    pending: PendingDeleteFocus
  ): number | null;

  /** Mount the virtual item at `index` and return its card, already mounted or newly so, with its post-mount passes done or scheduled, so no caller depends on a scroll sync following. Callers: arrow navigation to an unmounted card, the delete restore's successor, and the redraw restore's card. View-specific: Grid and Masonry mount into different containers and finish a mount differently. */
  protected abstract mountVirtualItemByIndex(index: number): HTMLElement | null;

  private clearPendingDeleteFocus(): void {
    this.pendingDeleteFocus = null;
    window.clearTimeout(this.pendingDeleteExpiry);
    this.pendingDeleteExpiry = undefined;
  }

  /** Remember where a card being deleted sat, or forget an abandoned delete.
   *
   *  Runs synchronously before the deletion prompt, so no render can have intervened and the lookup cannot miss in practice. */
  protected recordPendingDeleteFocus(path: string | null): void {
    if (path === null) {
      // A delete that fails after its render has already held the successor back.
      this.focusDeferredDeleteSuccessor();
      this.clearPendingDeleteFocus();
      return;
    }
    const item = this.itemByPath(path);
    if (!item) return;
    const { below, above } = this.adjacentGroupKeys(item.groupKey);
    this.pendingDeleteFocus = {
      path,
      index: item.index,
      groupKey: item.groupKey,
      groupsBelow: below,
      groupsAbove: above,
      // Raw, group-local coordinates: cachedGroupOffsets is stale at the render tail, so candidates and origin can only be compared in this space.
      x: item.x,
      y: item.y,
      scrollTop: this.scrollEl.scrollTop,
      settled: false,
    };
  }

  /** Arm the record's own expiry once the file is actually gone.
   *
   *  A timer rather than a render decision: promptForDeletion resolves ~50ms BEFORE the view's data loses the path, so a render landing in that window sees "settled, path present" and would discard the record the delete's own render needs — which the plugin's 250ms trailing timer makes routine on chained deletes. */
  protected expirePendingDeleteFocus(path: string): void {
    this.focusDeferredDeleteSuccessor();
    const record = this.pendingDeleteFocus;
    if (record?.path !== path) return;
    record.settled = true;
    // Main window, like clearPendingDeleteFocus: timer ids belong to the window that armed them, and a popout's timers die with it
    window.clearTimeout(this.pendingDeleteExpiry);
    this.pendingDeleteExpiry = window.setTimeout(() => {
      if (this.pendingDeleteFocus === record) this.pendingDeleteFocus = null;
      this.pendingDeleteExpiry = undefined;
    }, PENDING_DELETE_FOCUS_TTL_MS);
  }

  /** Move the ring to the card that takes a deleted card's place — this group's successor via `resolveInGroupSuccessor`, or, when the delete emptied the group, the nearest neighboring group's edge card. The ring does not fade in, while an off-screen successor still scrolls in smoothly through `revealIfClipped`.
   *
   *  Called from the render tail, where every item has a position (in Masonry, written synchronously, so x/y are valid there). A render over DEFERRED_MOUNT_THRESHOLD mounts only the window around the pane, so the successor may still be unmounted. */
  protected restoreFocusAfterDelete(pending: PendingDeleteFocus): void {
    // Belt and braces: with the views' processDataUpdate scroll resets gated off for a delete render, restoreAfterRender() has already put the pane back here. No clamping of our own — the browser clamps a bare write against the current scrollHeight, and again on any later shrink.
    this.scrollEl.scrollTop = pending.scrollTop;
    const candidates = this.virtualItemsByGroup.get(pending.groupKey);
    const successor = candidates?.length
      ? this.resolveInGroupSuccessor(candidates, pending)
      : resolveEmptiedGroupSuccessor(
          pending.groupsBelow,
          pending.groupsAbove,
          (key) => this.virtualItemsByGroup.get(key)
        );
    if (successor === null) return;
    // A delete render over DEFERRED_MOUNT_THRESHOLD mounts only the window, so the successor can still be unmounted, and this mounts it.
    const el = this.mountVirtualItemByIndex(successor);
    if (!el) return;
    if (pending.settled) {
      this.focusCardWithRing(el);
    } else {
      // Obsidian's unlinked-attachment question is open and holds the keyboard. Focusing the card here routed that question's Escape and Enter to the card: Escape dropped the ring and Enter opened the note. The ring is held on it instead, shown at once, until the question settles.
      this.showRingOn(el);
      setCardRingHeld(el, true);
      this.deferredDeleteFocus = {
        el,
        path: this.virtualItems[successor].cardData.path,
      };
    }
    // Any successor can land off screen: the card before a group's deleted last card sits a row up, Masonry's nearest card may reach past the pane in another column, and a neighboring group's card can lie beyond it. One that is fully visible — which includes every card that slid into the deleted slot — stays put; revealIfClipped aligns any other by position.
    revealIfClipped(el, this.scrollEl, {
      onSmoothScroll: (scroller) => this.noteRevealScroll(scroller),
    });
    // cardNavMemory.lastFocusedPath is left alone: the successor's own focus listener records its note through onFocusChange.
  }

  /** Give focus to a successor held back while its delete's prompt was open, or to its note's new card when a full render replaced it meanwhile. Focus first, then drop the held ring, so no frame goes without one. */
  protected focusDeferredDeleteSuccessor(): void {
    const deferred = this.deferredDeleteFocus;
    if (!deferred) return;
    this.deferredDeleteFocus = null;
    const { el, path } = deferred;
    if (el.isConnected) {
      el.focus({ preventScroll: true });
    } else {
      // The render that replaced it captured no focus, which sat in the prompt, and started its new container with the ring off
      const item = this.itemByPath(path);
      const fresh = item ? this.mountVirtualItemByIndex(item.index) : null;
      if (fresh) this.focusCardWithRing(fresh);
    }
    setCardRingHeld(el, false);
  }

  /** The delete record the render reading `allEntries` consumes, or null when no delete is waiting or its path is still in the result. */
  protected deleteRenderFor(
    allEntries: readonly BasesEntry[]
  ): PendingDeleteFocus | null {
    const pending = this.pendingDeleteFocus;
    if (!pending) return null;
    // The full result, never virtualItems: that holds only the rendered window — 40 of 3808 entries, measured — so it would report the deleted card as still present on nearly every delete.
    return allEntries.some((e) => e.file.path === pending.path)
      ? null
      : pending;
  }

  /** Move the ring for the delete whose render this is, then retire its record — only that one: a record replaced since belongs to a later delete's render. */
  protected consumeDeleteRender(pending: PendingDeleteFocus): void {
    this.restoreFocusAfterDelete(pending);
    if (this.pendingDeleteFocus === pending) this.clearPendingDeleteFocus();
  }
  // #endregion Delete restore

  // #region Keyboard navigation
  /** Where Tab re-enters this view and which card holds hover intent, which every card's keyboard hooks read and write. */
  protected cardNavMemory: CardNavMemory = {
    lastFocusedPath: null,
    hoveredCard: null,
  };
  /** Removes focus management from the current keyboard-nav container, or null before the first render. */
  private focusCleanup: (() => void) | null = null;
  /** The element each full render draws its cards into, directly or through group containers: Grid's card feed, Masonry's masonry container. Also the keyboard-nav container. Every card's hooks capture the box, so it is never reassigned; bindKeyboardNavContainer writes it. */
  protected readonly cardContainerRef: { current: HTMLElement | null } = {
    current: null,
  };
  /** The keyboard navigation hooks every card shares, built once per view rather than once per card per mount — renderCard adds only the card's own index. Declared after the ref it captures. */
  protected readonly keyboardNavHooks = this.createKeyboardNavHooks();
  /** The rects getVirtualRects hands out, overwritten in place on each call and resized only when the item count changes: arrow navigation reads them synchronously, so no press outlives the next call. */
  private readonly navigationRects: VirtualCardRect[] = [];
  /** Group ordinals by key, rebuilt by each getVirtualRects call. */
  private readonly navigationGroupOrdinals = new Map<
    string | undefined,
    number
  >();

  /** Whether this view has grouped data */
  public get isGrouped(): boolean {
    return hasGroupBy(this.config) && (this.data?.groupedData?.length ?? 0) > 0;
  }

  /** The hooks every card shares: renderCard adds only the card's own index. */
  private createKeyboardNavHooks(): CardKeyboardNavHooks {
    const onMountItem = (index: number) => this.mountVirtualItemByIndex(index);
    const unhide = (card: HTMLElement) => this.unhideFocusTarget(card);
    const onSmoothScroll = (scroller: HTMLElement) =>
      this.noteRevealScroll(scroller);
    return {
      containerRef: this.cardContainerRef,
      onFocusChange: (path) => {
        this.cardNavMemory.lastFocusedPath = path;
      },
      onHoverStart: (el) => {
        this.cardNavMemory.hoveredCard = el;
      },
      onHoverEnd: () => {
        this.cardNavMemory.hoveredCard = null;
      },
      getArrowNavigationInputs: (el, renderedIndex) => {
        const currentIndex = this.currentIndexOf(el, renderedIndex);
        if (currentIndex === undefined) return null;
        return {
          virtualRects: this.getVirtualRects(),
          currentIndex,
          // Grid's cards sit in rows; Masonry's columns are independent streams
          rowLayout: this.viewKind === 'grid',
          viewScroller: this.scrollEl,
          onMountItem,
          unhide,
          onSmoothScroll,
        };
      },
      onCardDeleteRequested: (path) => this.recordPendingDeleteFocus(path),
      onCardDeleteSettled: (path) => this.expirePendingDeleteFocus(path),
    };
  }

  /** The element `setKeyboardNavActive` and the roving-tabindex system key off, or null before the first render. */
  protected getKeyboardNavContainer(): HTMLElement | null {
    return this.cardContainerRef.current;
  }

  /** Set up hover-to-start keyboard navigation, unbound until the view's container exists — see bindKeyboardNavContainer. Called from each view's onload(), after the constructor has made the card renderer. */
  protected registerKeyboardNavigation(): void {
    this.keyboardNav = setupHoverKeyboardNavigation(
      () => this.cardNavMemory.hoveredCard,
      () => this.getKeyboardNavContainer(),
      (e, cardEl) => this.cardRenderer.handleNavigationStart(e, cardEl),
      {
        viewScroller: this.scrollEl,
        onSmoothScroll: (scroller) => this.noteRevealScroll(scroller),
        unhide: (card) => this.unhideFocusTarget(card),
      }
    );
    this.register(this.keyboardNav.cleanup);
    // The delete records and the container's focus handlers end with the view
    this.register(() => {
      this.clearPendingDeleteFocus();
      this.deferredDeleteFocus = null;
      this.focusCleanup?.();
      this.focusCleanup = null;
    });
  }

  /** Make a full render's new container the keyboard-nav container, moving focus management off the one it replaced. */
  protected bindKeyboardNavContainer(el: HTMLElement): void {
    this.cardContainerRef.current = el;
    // The replaced cards left with their listeners aborted, so no pointerleave cleared the record, which would keep the old card tree reachable until the pointer next moves over a card
    this.cardNavMemory.hoveredCard = null;
    // Hover-to-start binds here, the first point its container exists; later renders make this a no-op.
    this.keyboardNav?.reattach();
    this.focusCleanup?.();
    this.focusCleanup = initializeContainerFocus(el);
  }

  /** Every item's navigation rect, mounted or not, in view coordinates. The array is the view's own and the next call overwrites it, so a caller reads it before asking again. */
  protected getVirtualRects(): readonly VirtualCardRect[] {
    // A keypress may force the layout read that dirty offsets need, which Masonry's layout passes defer until the first user scroll: offsets from before a layout put every group below a moved one in the wrong place
    this.updateCachedGroupOffsets();
    const items = this.virtualItems;
    const rects = this.navigationRects;
    if (rects.length > items.length) rects.length = items.length;
    // Group ordinals are display-order positions among distinct group keys — including the "no value" group's own key — so a grouped view's boundary walk (findColumnOnlyVerticalTarget / findColumnOnlyHorizontalTarget) never conflates that group with an actually ungrouped view, which has nothing to walk into.
    // Grid gets them too, harmlessly: its row search never reads a rect's group.
    const groupOrdinals = this.isGrouped ? this.navigationGroupOrdinals : null;
    groupOrdinals?.clear();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let group: number | undefined;
      if (groupOrdinals) {
        group = groupOrdinals.get(item.groupKey) ?? groupOrdinals.size;
        groupOrdinals.set(item.groupKey, group);
      }
      // The item's own index equals its array position, since both views' rebuildGroupIndex renumbers every item, and mountVirtualItemByIndex reads it back as one.
      // Grid's x is already absolute (groups span full width via subgrid). The group offset converts the group-local y to absolute; without it, all groups overlap near y=0.
      const offsetY = this.cachedGroupOffsets.get(item.groupKey) ?? 0;
      if (i < rects.length) {
        writeVirtualCardRect(rects[i], item, item.index, offsetY, group);
      } else {
        rects.push(toVirtualCardRect(item, item.index, offsetY, group));
      }
    }
    return rects;
  }

  /** Forget `el` as the card holding hover intent once it leaves the DOM, so the record never holds a detached card. */
  protected forgetHovered(el: HTMLElement): void {
    if (this.cardNavMemory.hoveredCard === el)
      this.cardNavMemory.hoveredCard = null;
  }

  /** Show a card focus is about to land on, and catch up every pass it skipped while content-hidden, in the order the views' own reveals run them. Every path that moves focus onto a card goes through here — arrow navigation, the delete restore and the redraw restore — so a card un-hidden by focus rather than by a scroll sync, which would then no longer see it as hidden, keeps no stale classes, row fades or poster clip. */
  protected unhideFocusTarget(el: HTMLElement): void {
    const revealed = createRevealCatchUp();
    this.unhideCard(el, revealed);
    const settings = this.lastRenderedSettings;
    if (settings) {
      this.catchUpResponsiveClasses(revealed, settings.compactBreakpoint);
    }
    this.catchUpRevealedPasses(revealed);
  }

  /** Un-hide `el` and show the ring without its fade, for a restore that rings a card, focused or held. */
  private showRingOn(el: HTMLElement): void {
    this.unhideFocusTarget(el);
    setKeyboardNavActive(this.getKeyboardNavContainer(), true, {
      animate: false,
    });
  }

  /** Un-hide `el`, show the ring without its fade, then focus it, in that order. After keyboard input, which every restore follows, a script focus() matches :focus-visible, so handleFocusin would otherwise activate first — on the animated path — and the no-fade activation would then find nav already on with the fade running. */
  private focusCardWithRing(el: HTMLElement): void {
    this.showRingOn(el);
    el.focus({ preventScroll: true });
  }

  /** The index of the item `el` renders, read off the item because a group collapse renumbers items after a card's closure captured the index it rendered at. That index is tried first, since it holds until a collapse. */
  protected currentIndexOf(
    el: HTMLElement,
    renderedIndex: number
  ): number | undefined {
    const atRenderedIndex = this.virtualItems[renderedIndex];
    if (atRenderedIndex?.el === el) return atRenderedIndex.index;
    return this.virtualItems.find((item) => item.el === el)?.index;
  }

  /** Path of the card holding DOM focus in this view, or null — raw DOM focus, regardless of whether the ring is showing; see visiblyFocusedCardPath for the gated version resize anchoring uses. */
  protected focusedCardPath(): string | null {
    return this.focusedCardIn()?.path ?? null;
  }

  /** Whether this view's keyboard focus ring is showing. */
  protected isKeyboardNavVisible(): boolean {
    return isKeyboardNavActive(this.getKeyboardNavContainer());
  }

  /** focusedCardPath(), but only while this view's keyboard navigation is visibly active — a card that merely holds DOM focus after a tap, with no ring showing, must not count. */
  protected visiblyFocusedCardPath(): string | null {
    if (!this.isKeyboardNavVisible()) return null;
    return this.focusedCardPath();
  }

  /** The element holding DOM focus in this view — the card itself or something inside it — with its card and the card's path, or null. */
  private focusedCardIn(): {
    active: HTMLElement;
    card: HTMLElement;
    path: string;
  } | null {
    const active = this.containerEl?.ownerDocument?.activeElement as
      HTMLElement | null | undefined;
    const card = active?.closest?.<HTMLElement>('.card');
    if (!active || !card || !this.containerEl.contains(card)) return null;
    const path = card.dataset.path;
    if (path === undefined) return null;
    return { active, card, path };
  }

  /** The controls in `card` with this tag and type attribute, in document order: the list a snapshot's control ordinal indexes. */
  private sameControls(
    card: HTMLElement,
    tag: string,
    type: string | null
  ): HTMLElement[] {
    return Array.from(card.querySelectorAll<HTMLElement>(tag)).filter(
      (el) => el.getAttribute('type') === type
    );
  }

  /** What holds focus in this view, for restoreCardFocus to put back once a redraw has replaced it, or null when nothing it can restore does. Read before the redraw's DOM work: the ring state belongs to the keyboard-nav container a full render replaces. */
  protected captureCardFocus(): CardFocusSnapshot | null {
    const found = this.focusedCardIn();
    if (!found) return null;
    const { active, card, path } = found;
    const ring = this.isKeyboardNavVisible();
    if (active === card) return { path, ring, control: null };
    // A non-interactive tabIndex -1 descendant (property text, the title, a tag) is left on body: restoring it as the card would make the next Enter or Space open the note, which a focused text element does not do
    if (!active.matches(RESTORABLE_CONTROL)) return null;
    const tag = active.tagName.toLowerCase();
    const type = active.getAttribute('type');
    return {
      path,
      ring,
      control: {
        tag,
        type,
        ordinal: this.sameControls(card, tag, type).indexOf(active),
        focusVisible: active.matches(':focus-visible'),
      },
    };
  }

  /**
   * Put focus back where captureCardFocus found it, on the same note's element, when the redraw in between dropped it to body. The ring and the control's own focus indicator come back exactly as they were.
   *
   * Never scrolls, so no revealIfClipped: the callers restore only on renders that keep the pane, by a scroll anchor holding the cards that were on screen or by staying at the top edge, and a ring card the user scrolled away from must stay where it is.
   */
  protected restoreCardFocus(snapshot: CardFocusSnapshot | null): void {
    if (!snapshot) return;
    const doc = this.containerEl.ownerDocument;
    // Focus anywhere but body moved on its own, to a modal or another view, and is not this restore's to take back
    if (doc.activeElement && doc.activeElement !== doc.body) return;
    const item = this.itemByPath(snapshot.path);
    if (!item) return;
    const el = this.mountVirtualItemByIndex(item.index);
    if (!el) return;
    const { control } = snapshot;
    const target = control
      ? this.sameControls(el, control.tag, control.type)[control.ordinal]
      : el;
    // The note lost that control in the redraw: focus stays on body
    if (!target) return;
    // Each branch un-hides only now that something will take focus, so a card nothing focuses keeps the state virtual scroll gave it. A control's card can be one virtual scroll hid and kept (a ringless focused card is not cull-exempt, so it hides before it unmounts), so the passes skipped while hidden are caught up too.
    if (control) {
      this.unhideFocusTarget(el);
      // handleFocusin tests the card, never the control, so this cannot switch card navigation on. Obsidian's own focus save and restore reads and passes focusVisible the same way.
      target.focus({ preventScroll: true, focusVisible: control.focusVisible });
      return;
    }
    if (snapshot.ring) {
      this.focusCardWithRing(el);
      return;
    }
    this.unhideFocusTarget(el);
    const container = this.getKeyboardNavContainer();
    el.focus({ preventScroll: true, focusVisible: false });
    // Engines before Chrome 145 and Safari 18.4 ignore focusVisible, so after keyboard input handleFocusin lit a ring nobody had. Switching it off in the same task paints nothing.
    if (isKeyboardNavActive(container)) setKeyboardNavActive(container, false);
  }

  /** What a full render captures for restoreRenderFocus, read before its rebuild drops focus to body. Nothing for a delete render, which keeps its own successor restore, nor for one that moves the pane itself (an ordering change, a query the user changed, a shuffle), so a restored ring could land off screen. `keepsPane`: the render anchors, or is a note-driven one left at the top edge, whose pane stays at the top. */
  protected captureRedrawFocus(
    deleteRender: PendingDeleteFocus | null,
    keepsPane: boolean
  ): CardFocusSnapshot | null {
    return deleteRender || !keepsPane ? null : this.captureCardFocus();
  }

  /** Whether a full render the notes alone caused anchors on the topmost card it left in place. Not at the top edge, where the pane stays at the top and notes sorted to the front show, as in native Bases views and a feed (measured: 70 notes created at once moved a Grid at the top 1139px down, while native Cards and Table stayed at 0 with the new notes in view). A card holding focus keeps the anchor there too: the focus restore never scrolls, so without the anchor the card would sit wherever the new notes pushed it, off screen included. Read before the content load, so a card focused during it misses the anchor, and the render's focus restore still gives that focus back. */
  protected anchorsNoteDrivenRedraw(): boolean {
    return (
      this.edgeAt(this.scrollEl.scrollTop) !== 'top' ||
      this.captureCardFocus() !== null
    );
  }

  /** Put focus back at a full render's tail, after the scroll restore and the deferred mount, so the note's new card is in place: a delete render moves the ring to the deleted card's successor, any other restores what captureRedrawFocus captured. `deleteRender` is the gate's record, never re-read here: by now the field can hold a later delete's record, whose own render has not happened yet, and consuming it would move focus and pin the scroll on a render that removed nothing. */
  protected restoreRenderFocus(
    deleteRender: PendingDeleteFocus | null,
    snapshot: CardFocusSnapshot | null
  ): void {
    if (deleteRender) this.consumeDeleteRender(deleteRender);
    this.restoreCardFocus(snapshot);
  }

  /** Whether virtual scroll must leave `el` mounted rather than cull it. Both views' unmountVirtualItem ask this before any other side effect. */
  protected isCullExempt(el: HTMLElement): boolean {
    // A card that holds focus while the ring shows must survive the cull: unmounting it drops focus to body, and the focusout handler then clears the ring. The exemption keeps the card mounted so focus never drops at all; restoreCardFocus covers only redraws, which replace the card anyway.
    // A card holding focus with no ring — focused by a click, or handed focus by the image viewer's close — culls normally: there is no ring to lose, and keeping it left it mounted indefinitely, ahead of its row on the way back.
    // holdsFocus covers a focused link inside the card, not just the card.
    // The idle top-left record too: a rotation's reflow scroll can cull it before the first width-change callback reads it.
    return (
      (this.isKeyboardNavVisible() && holdsFocus(el)) ||
      (this.settleAnchorPath != null &&
        el.dataset.path === this.settleAnchorPath) ||
      (this.idleTopLeftPath != null &&
        el.dataset.path === this.idleTopLeftPath) ||
      (this.motionTopLeftPath != null &&
        el.dataset.path === this.motionTopLeftPath)
    );
  }
  // #endregion Keyboard navigation

  // #region Tab stop
  /** Put the view's one tab stop where Tab lands without scrolling the pane: on the card the user last focused while all of it shows there, else on the top-left card that shows whole, else on the card that shows most. Run where the pane's visible cards have settled (onLayoutSettled), from that step's own read of the pane, and again by a Tab press aimed at the view. A stop left outside the pane let Tab focus a content-hidden card and throw the pane back to it — measured, from 2700 to 693, and from 1766 to the first card after a full render. */
  private placeTabStopInPane(pane?: PaneSnapshot): void {
    // A hidden pane (a background tab) measures every card at zero, so every card would pass as wholly on screen and the stop would move to one never checked against the pane
    if (this.isPaneHidden()) return;
    // A card holding focus keeps the stop wherever it has scrolled: moving it to a card on screen let Tab from the focused card land on that card when it came next in the page (measured: the focused card scrolled above the pane, the stop moved to a card on screen, and Tab went to that card instead of leaving the base)
    const focused = this.focusedCardIn()?.card ?? null;
    if (focused) {
      this.cardRenderer.moveTabStop(focused);
      return;
    }
    const shown = pane ?? this.readPane();
    const lastFocused = this.mountedCardEl(this.cardNavMemory.lastFocusedPath);
    if (lastFocused && this.isCardWhollyOnScreen(lastFocused, shown)) {
      this.cardRenderer.moveTabStop(lastFocused);
      return;
    }
    const target = this.tabStopCardInPane(shown);
    if (target) this.cardRenderer.moveTabStop(target);
  }

  /** The card Tab may land on without moving the pane far: the top-left mounted card that shows whole, or, when none does (cards taller than the pane), the one showing the most of itself. Chromium's focus scroll centers a card that fits the pane but shows only in part (measured: a card 56px above the pane top moved the pane 393px), while it scrolls a taller card only to its nearest edge, and not at all when it covers the pane (measured on a 420px card in a 185px pane: no scroll when it covered the pane, a 57px nudge when cut at one edge, 300px when only 3px of it showed). */
  private tabStopCardInPane({
    portRect,
    visibleTop,
    cards,
  }: PaneSnapshot): HTMLElement | null {
    let whole: HTMLElement | null = null;
    let wholeTop = Infinity;
    let wholeLeft = Infinity;
    let most: HTMLElement | null = null;
    let mostShown = 0;
    for (const { card, rect } of cards) {
      if (card.classList.contains(CONTENT_HIDDEN_CLASS)) continue;
      const top = rect.top - portRect.top;
      if (fitsInPane(rect, portRect, visibleTop)) {
        if (isMoreTopLeft(top, rect.left, wholeTop, wholeLeft)) {
          whole = card;
          wholeTop = top;
          wholeLeft = rect.left;
        }
        continue;
      }
      const shown =
        Math.min(rect.bottom - portRect.top, portRect.height) -
        Math.max(top, visibleTop);
      if (shown > mostShown + SUBPIXEL_TOLERANCE_PX) {
        most = card;
        mostShown = shown;
      }
    }
    return whole ?? most;
  }

  /** The mounted card rendering `path`, or null. */
  private mountedCardEl(path: string | null): HTMLElement | null {
    if (path === null) return null;
    return this.containerEl.querySelector<HTMLElement>(
      `.card[data-path="${CSS.escape(path)}"]`
    );
  }

  /** Whether all of `card` shows in the pane `pane` read. A content-hidden card paints nothing, so it never counts. */
  private isCardWhollyOnScreen(
    card: HTMLElement,
    { portRect, visibleTop }: PaneSnapshot
  ): boolean {
    if (card.classList.contains(CONTENT_HIDDEN_CLASS)) return false;
    return fitsInPane(card.getBoundingClientRect(), portRect, visibleTop);
  }
  // #endregion Tab stop

  // #region Tab glide hold
  /** When the last wheel event reached the view's scroller, stamped by onScrollInput: a Tab press holds a gesture only while these are arriving, and until they stop. */
  private lastWheelAt = -Infinity;

  /** Capture phase, so the stop is placed before the browser picks the next element — see placeTabStopForTab. */
  private readonly onTabKey = (e: KeyboardEvent): void => {
    if (e.key === 'Tab') this.placeTabStopForTab(e);
  };

  /** Place the tab stop as a Tab press aimed at this view is about to move focus, since the stop placed at scroll idle goes stale until the next idle: mid-scroll, and after a group fold or an in-place update. Capture phase runs before the browser picks the next element, and the browser takes the tabindex this writes (measured: Tab mid-scroll landed on the card in the pane with no scroll, where the idle-placed stop threw the pane from 1384 to 0). A Tab from inside the card container moves among one card's controls, so it leaves the stop where it is. */
  private placeTabStopForTab(e: KeyboardEvent): void {
    // A view whose container has left the document has no cards to place a stop on
    if (!this.containerEl.isConnected || !this.isOwnKeyTarget(e.target)) return;
    if (this.getKeyboardNavContainer()?.contains(e.target as Node | null))
      return;
    // An editor keeps Tab, so focus never moves: a Tab typed in the note around an embed would otherwise place a stop and, just after a wheel event, hold the pane for nothing. A form field such as the toolbar's search hands Tab on, so it still counts.
    if (isInEditableRegion(e.target)) return;
    this.placeTabStopInPane();
    this.holdGlideForTab();
  }

  /**
   * Stop the gesture moving the pane as Tab moves focus into the view — finger travel and its glide alike — so the card Tab lands on stays in view, and let the next gesture scroll at once.
   *
   * Chromium latches a whole gesture (travel plus glide) to one scroller at its first wheel event, the only one it sends blocking: with a non-passive wheel listener on the scroller that event alone reads cancelable (measured with synthetic gestures, Chrome 150: true on the first event of each gesture, false on the rest; with passive listeners only, false on all). So the hold ends exactly at a new gesture's first event, with no guess from delta sizes or quiet gaps. Web content cannot tell finger travel from glide: WheelEvent.momentum is behind a Blink flag that is off.
   *
   * Hidden overflow is the stop: measured on macOS (Obsidian 1.15.1, Chrome 150), a glide's events cannot be canceled, one scrollTop write or two frames of hidden overflow let it carry on (5–141px), and resetting scrollTop in a scroll listener jittered, since the compositor paints each glide step first. Programmatic scrolls still run under it, so arrow navigation's reveals work during the hold.
   */
  private holdGlideForTab(): void {
    if (this.overflowHoldRelease) return;
    if (performance.now() - this.lastWheelAt < GLIDE_QUIET_MS) {
      this.holdWheelGesture();
      return;
    }
    // A finger flick sends no wheel events, so its glide shows only as scroll motion, and killMomentum's two frames of hidden overflow end it (measured on iPhone). Off mobile, motion with no wheel events is a key, scrollbar or programmatic scroll, which a Tab has no reason to stop. With no scroll under way nothing is held, so a swipe right after the Tab scrolls.
    if (!Platform.isMobile || !this.scrollWasInMotion()) return;
    this.killMomentum();
    this.revealFocusedAfterSlip(() => false);
  }

  /** The wheel half of holdGlideForTab: hidden overflow from the Tab keydown until the gesture goes quiet, the cap passes, or a new gesture begins. */
  private holdWheelGesture(): void {
    const el = this.scrollEl;
    const startedAt = performance.now();
    // The latch keeper and the first-event release were measured in desktop Chromium only, so mobile (WebKit, and Android's WebView, unmeasured) keeps the plain hidden overflow and the quiet-gap release
    const holdClass = Platform.isDesktopApp
      ? GLIDE_HOLD_CLASS
      : MOMENTUM_KILL_CLASS;
    // Main window, like the other timers here: a popout's timers die with it
    let timer = 0;
    let newGestureBegan = false;
    const onNewGesture = (e: WheelEvent): void => {
      // Every later event of the held gesture arrives non-cancelable, so this is a new gesture's first event; GLIDE_HOLD_CLASS has kept it latched to this scroller, and it scrolls once the released style reaches the compositor
      if (!e.cancelable) return;
      newGestureBegan = true;
      release();
    };
    const release = () => {
      if (this.overflowHoldRelease !== release) return;
      this.overflowHoldRelease = null;
      window.clearTimeout(timer);
      el.removeEventListener('wheel', onNewGesture);
      el.classList.remove(holdClass);
    };
    this.overflowHoldRelease = release;
    el.classList.add(holdClass);
    // Non-passive only so a gesture's first event reads cancelable; it never prevents, and it lives only as long as the hold, so ordinary scrolling never waits on the main thread
    if (Platform.isDesktopApp) {
      el.addEventListener('wheel', onNewGesture, { passive: false });
    }
    const poll = () => {
      const releaseAt = Math.min(
        this.lastWheelAt + GLIDE_QUIET_MS,
        startedAt + GLIDE_HOLD_CAP_MS
      );
      const now = performance.now();
      if (now >= releaseAt) {
        release();
        return;
      }
      // Wakes only when a limit can have passed: the quiet gap after the latest wheel event, or the cap. A wheel event since moves the quiet limit on, so the wake-up re-reads it.
      timer = window.setTimeout(poll, releaseAt - now);
    };
    poll();
    // A new swipe is the user moving the pane on purpose; pulling the card back would fight it
    this.revealFocusedAfterSlip(() => newGestureBegan);
  }

  /** The glide slips 2–14px between the Tab keydown and the hidden overflow taking effect (measured), which can leave the focused card cut off; by two frames out focus has landed and the slip has painted, and the pane holds still from then on, so the card is shown whole now rather than when the glide ends up to a second later (measured: 945ms). */
  private revealFocusedAfterSlip(standDown: () => boolean): void {
    afterTwoFrames(
      getOwnerWindow(this.containerEl),
      () => {
        const focused = this.focusedCardIn()?.card;
        if (!focused) return;
        // Instant, as a held arrow key's reveal: the slip is a few pixels
        revealIfClipped(focused, this.scrollEl, { instant: true });
      },
      { isStale: standDown }
    );
  }
  // #endregion Tab glide hold

  private resizeSettleRafId: number | null = null;
  private resizeEventSeq = 0;
  private lastSettleWidth = -1;
  /** Ordering key of the last full render, undefined until the first render, which has no previous ordering to compare against. */
  private lastOrderingKey: string | undefined = undefined;
  /** Config the last ordering key was computed for, so a switch to another view of the same base — which swaps this.config to a different view's object — is detectable and never compared against the view just left. */
  private lastOrderingConfig: unknown = null;

  /**
   * Group-by and sort state as one comparable string: group-by `property:direction` (empty when ungrouped), then every getSort() entry's `property:direction`, in that order.
   *
   * Direction is included for both group-by and every sort entry, unlike settingsHash's own groupByProperty/sortMethod tokens (see computeRenderHashes), which drop direction entirely and every sort entry past the first — those tokens exist for other reasons and were never meant to double as ordering detection, so this key rides alongside them rather than replacing them.
   */
  protected orderingKey(): string {
    const group =
      hasGroupBy(this.config) && this.config.groupBy?.property
        ? `${this.config.groupBy.property}:${this.config.groupBy.direction ?? ''}`
        : '';
    const sort = (this.config.getSort() ?? [])
      .map((entry) => `${entry.property}:${entry.direction}`)
      .join('\0');
    return `${group}\0\0${sort}`;
  }

  /** The labels a render prints for property names — each shown property's on the cards, and the group-by property's in the group headings — as one order-independent key for the settings hash. Read from the base's config, never from the properties present in the notes, so only a rename moves it. Order-independent so a pure reorder still reaches the reorder fast path. */
  protected propertyLabelsKey(
    visibleProperties: readonly string[],
    groupByProperty: string | undefined
  ): string {
    const ids = groupByProperty
      ? [...visibleProperties, groupByProperty]
      : visibleProperties;
    return ids
      .map(
        (id) =>
          `${id}\u0001${this.config.getDisplayName(id as BasesPropertyId)}`
      )
      .sort()
      .join('\0');
  }

  /** The base's formula definitions as one key for the render hash — see formulaDefinitionsKey. */
  protected formulasKey(): string {
    return formulaDefinitionsKey(this.config.query?.formulas);
  }

  /** The formula ids a card or group heading reads — the shown properties, the properties the picker settings name, and the group-by property — for addFormulaResultChanges. A formula another formula reads is covered through the one shown. */
  protected shownFormulaIds(
    settings: ResolvedSettings,
    visibleProperties: readonly string[],
    groupByProperty: string | undefined
  ): BasesPropertyId[] {
    const ids = new Set<string>([
      ...visibleProperties,
      ...pickerPropertyIds(settings),
    ]);
    if (groupByProperty) ids.add(groupByProperty);
    return [...ids].filter((id): id is BasesPropertyId =>
      id.startsWith('formula.')
    );
  }

  /** Adds to `changedPaths` every loaded card whose shown formula results changed with no edit to the formulas — see detectFormulaResultChanges — and hands a card whose results compared equal its new entry, so the next update finds the same object and compares nothing. Not needed when the formulas themselves changed: that takes a full render with every cache dropped. */
  protected addFormulaResultChanges(
    allEntries: BasesEntry[],
    changedPaths: Set<string>,
    formulaIds: readonly BasesPropertyId[]
  ): void {
    if (formulaIds.length === 0) return;
    // Every item per path, defensively: Bases puts each file in exactly one group, even under a list-valued group-by, so a path has one item in practice
    const itemsByPath = new Map<string, VirtualItem[]>();
    const drawnEntries = new Map<string, BasesEntry>();
    for (const item of this.virtualItems) {
      const items = itemsByPath.get(item.cardData.path);
      if (items) {
        items.push(item);
      } else {
        itemsByPath.set(item.cardData.path, [item]);
        drawnEntries.set(item.cardData.path, item.entry);
      }
    }
    const { changed, equal } = detectFormulaResultChanges(
      drawnEntries,
      allEntries,
      formulaIds
    );
    for (const entry of changed) changedPaths.add(entry.file.path);
    // Safe to swap: the results the card shows are the same, and the renderer reads nothing else off the entry but its file
    for (const entry of equal) {
      for (const item of itemsByPath.get(entry.file.path) ?? []) {
        item.entry = entry;
      }
    }
  }

  /** Drops the cached text preview and images of every changed file, before any render path runs: the caches are keyed by file and hold what was read before the change, so a full render — an edit that also moved the note in the sort, say — would otherwise rebuild the card from them. Call after addFormulaResultChanges, whose paths need the same, since a formula-backed text preview or image property cached its old result. */
  protected dropCachedContentFor(
    changedPaths: ReadonlySet<string>,
    allEntries: readonly BasesEntry[]
  ): void {
    if (changedPaths.size === 0) return;
    // Keyed off the entries rather than the paths, because the caches are keyed by TFile
    for (const entry of allEntries) {
      if (!changedPaths.has(entry.file.path)) continue;
      this.contentCache.textPreviews.delete(entry.file);
      this.contentCache.images.delete(entry.file);
    }
  }

  /**
   * Whether every changed card in the loaded window still belongs to exactly the groups it is drawn in, as far as the window reaches. The in-place path patches each card inside the group it was drawn in, and the flat order the in-place gate checks is the sort's alone, so a note edited into another group — under a sort that does not read the group-by property — needs a full render to move its card.
   *
   * A group none of whose cards is loaded, collapsed or past the window, is not compared: it is built from the current data when the user reaches it.
   */
  protected changedCardsKeepGroups(
    changedPaths: ReadonlySet<string>,
    groupedData: readonly EntryGroupLike[]
  ): boolean {
    // Ungrouped data is one keyless group, which no edit can leave
    if (groupedData.length === 1 && !groupedData[0].hasKey()) return true;
    const loadedGroups = new Set<string | undefined>();
    const drawnGroups = new Map<string, Set<string | undefined>>();
    for (const item of this.virtualItems) {
      loadedGroups.add(item.groupKey);
      if (!changedPaths.has(item.cardData.path)) continue;
      let groups = drawnGroups.get(item.cardData.path);
      if (!groups) {
        groups = new Set();
        drawnGroups.set(item.cardData.path, groups);
      }
      groups.add(item.groupKey);
    }
    if (drawnGroups.size === 0) return true;
    const currentGroups = new Map<string, Set<string | undefined>>();
    for (const group of groupedData) {
      const key = group.hasKey() ? serializeGroupKey(group.key) : undefined;
      for (const entry of group.entries) {
        const path = entry.file.path;
        const drawn = drawnGroups.get(path);
        if (!drawn) continue;
        // Joined a loaded group the card is not drawn in
        if (loadedGroups.has(key) && !drawn.has(key)) return false;
        let groups = currentGroups.get(path);
        if (!groups) {
          groups = new Set();
          currentGroups.set(path, groups);
        }
        groups.add(key);
      }
    }
    // Left a group the card is still drawn in
    for (const [path, drawn] of drawnGroups) {
      const current = currentGroups.get(path);
      for (const key of drawn) if (!current?.has(key)) return false;
    }
    return true;
  }

  /** Display position of the first card for `path`: its index among the cards a full render collects, walking `processedGroups` as that collection does — collapsed groups skipped, shuffle order within each group — or -1 when no shown group holds it. The anchor's flat index in the sort order says nothing about how many cards precede it on screen in a grouped or shuffled view. */
  protected displayIndexOf(
    path: string,
    processedGroups: readonly {
      group: EntryGroupLike;
      entries: readonly BasesEntry[];
    }[],
    isGrouped: boolean
  ): number {
    let index = 0;
    for (const { group, entries } of processedGroups) {
      if (isGrouped) {
        const key = group.hasKey() ? serializeGroupKey(group.key) : undefined;
        if (this.collapsedGroups.has(this.getCollapseKey(key))) continue;
      }
      const at = entries.findIndex((entry) => entry.file.path === path);
      if (at >= 0) return index + at;
      index += entries.length;
    }
    return -1;
  }

  /**
   * Whether this render's ordering — group-by property, group-by direction, or any sort entry's property or direction — differs from the SAME config's last full render, and records the key for the next comparison.
   *
   * Every such change reshuffles every card into a different position, so no card's new position says anything about where the user was reading, and the view goes to the top — exactly like a sort change that moves cards. It has to be detected here because a direction flip, or a sort change whose result happens to match the old order, changes neither the card set nor its flat order: Bases keeps the same entries in the same sequence either way, so the anchor restore would otherwise win.
   *
   * The key also rides inside settingsHash and settingsHashExcludingOrder (see computeRenderHashes), so even a direction flip over a single group — which changes no data and would otherwise render nothing at all — reaches a full render and lands here to begin with.
   *
   * Config identity, not just the key, decides "changed": switching to another view of the same base swaps this.config to a different view's config (see staleConfigFallback), and that view's first key must never compare against the config just left — a swap always reports unchanged and resets the baseline instead.
   */
  protected consumeOrderingChange(key: string): boolean {
    const sameConfig = this.lastOrderingConfig === this.config;
    const changed = sameConfig && this.lastOrderingKey !== key;
    this.lastOrderingKey = key;
    this.lastOrderingConfig = this.config;
    return changed;
  }

  /** Search query the last render saw; null until the first render sets the baseline. */
  private lastSearchQuery: string | null = null;

  /** Whether the search query differs from the previous render's, recording it for the next. An empty box reads as null or '', which count as the same. */
  protected consumeSearchChange(): boolean {
    const query = this.queryController?.getSearchQuery?.() ?? '';
    const changed =
      this.lastSearchQuery !== null && this.lastSearchQuery !== query;
    this.lastSearchQuery = query;
    return changed;
  }

  /** Config and filters the last render saw; the config is null until the first render. */
  private lastScopeConfig: unknown = null;
  private lastFiltersKey = '';
  /** A query scope change not yet reported, waiting for the results Bases computes from the new scope. */
  private queryScopeChangePending = false;
  /** The data object the last render saw: Bases builds a new one with every notification, and the plugin's own updates reuse it. */
  private lastScopeData: unknown = null;

  /**
   * Whether the user changed what the query selects since the previous render — a filter edit, or a switch to another view — recording it for the next. The first render counts as changed.
   *
   * A card set that changed with neither this nor a search change changed because the notes did — a note created, deleted, or edited into or out of the filters, or a `this` filter following the open note — and keeps the pane where it was, as native Bases views do (their `onDataUpdated()` re-applies the previous scroll fraction).
   */
  protected consumeQueryScopeChange(): boolean {
    // Both filter trees are parsed plain data, so a stringified pair is a stable key
    const filtersKey = JSON.stringify([
      this.config.query?.filters ?? null,
      this.config.filters ?? null,
    ]);
    if (
      this.lastScopeConfig !== this.config ||
      this.lastFiltersKey !== filtersKey
    ) {
      this.queryScopeChangePending = true;
    }
    this.lastScopeConfig = this.config;
    this.lastFiltersKey = filtersKey;
    // Reported only with results Bases delivered after the change: each notification brings a new data object built from the config current at that moment, and none arrives while a filter edit's query re-run scans. A plugin-internal update (late config recheck, trailing throttle, pending replay, settings event) reuses the data the previous render saw, so reporting the change there would spend it on the old results, and the update bringing the new ones would count as note-driven and keep the old scroll position.
    const dataIsNew = this.data !== this.lastScopeData;
    this.lastScopeData = this.data;
    if (!this.queryScopeChangePending || !dataIsNew) return false;
    this.queryScopeChangePending = false;
    return true;
  }

  /** Key of the group at the pane top, or null when ungrouped. Read before the render empties the container, which leaves no group DOM to query. */
  protected captureSearchGroupTarget(): SearchGroupTarget | null {
    const index = getTopmostVisibleGroupIndex(this.scrollEl, this.containerEl);
    if (index === null) return null;
    const sections = this.containerEl.querySelectorAll<HTMLElement>(
      '.dynamic-views-group-section'
    );
    const groupEl = sections[index]?.querySelector<HTMLElement>(
      '.dynamic-views-group'
    );
    if (!groupEl) return null;
    return { key: getGroupKeyDataset(groupEl) };
  }

  /** Scroll the target group's section to the pane top. The first group, or one the search emptied, needs nothing: the render's reset already put the pane at 0. */
  protected scrollToSearchGroupTarget(target: SearchGroupTarget): void {
    const sections = this.containerEl.querySelectorAll<HTMLElement>(
      '.dynamic-views-group-section'
    );
    for (let i = 0; i < sections.length; i++) {
      const groupEl = sections[i].querySelector<HTMLElement>(
        '.dynamic-views-group'
      );
      if (groupEl && getGroupKeyDataset(groupEl) === target.key) {
        if (i > 0) scrollToGroupIndex(this.scrollEl, this.containerEl, i);
        return;
      }
    }
  }

  /**
   * Anchor of a resize settle currently in flight, read by the cull guard (isCullExempt).
   *
   * Culling the anchor strands the settle pass: it measures the card rather than predicting it, and a culled card never remounts on its own once the view has scrolled away. The focused card is already spared for that reason — this covers the unfocused case, which has nothing else holding it in the DOM.
   *
   * A field rather than a method because the cull guard runs with synthetic `this` in tests, where a missing method throws and a missing field is merely undefined.
   */
  protected settleAnchorPath: string | null = null;

  /** Path of the card at the pane's top-left the last time scrolling was idle, refreshed by recordIdleTopLeft — the resize settle's pre-reflow fallback when nothing is visibly focused. */
  protected idleTopLeftPath: string | null = null;
  /** When ordinary scrolling — a drag, momentum, a wheel — last moved this view; stamped by trackViewScroll, read by scrollWasInMotion. */
  private scrollMotionAt = -Infinity;
  /** The scroller's width at the previous scroll event, so the scroll a width change's own reflow fires is never mistaken for motion. */
  private scrollMotionWidth = -1;
  /** The last two same-width scroll samples the motion verdict measures velocity from. */
  private scrollMotionTop = 0;
  private scrollMotionPrevAt = -Infinity;
  private scrollMotionPrevTop = 0;
  /** Top-left card at the last same-width scroll (mobile) or the last idle record, whichever is later. The cull guards spare it. */
  protected motionTopLeftPath: string | null = null;
  /** Set by the first scroll at a new width, cleared when a width callback or idle record consumes it, so a new-width scroll can't overwrite the pre-reflow read. */
  private motionRecordFrozen = false;
  /** Verdict taken at the reflow's own scroll, for the first width callback to consume. */
  private motionAtReflow = false;
  /** Held for a burst that began mid-scroll, so later width callbacks inherit it. */
  private motionBurst = false;
  /** Ends the overflow hold in place, or null: killMomentum's two-frame kill or a Tab's glide hold (holdWheelGesture). One slot for both keeps the two holds from stacking, since neither starts while it is set. */
  private overflowHoldRelease: (() => void) | null = null;
  /** The card the last settle pass released at its mark. Per the user, it stays the top-left record while it still sits there, so back-and-forth resizes keep one card at the top until the view scrolls away from it, even where the 1px rule would pick a card overhanging from another Masonry column (measured: four resizes pushed the original card 276px down). */
  private landedAnchorPath: string | null = null;

  /** Disposer for the in-flight settle's user-scroll-intent watch, or null between settles — see scheduleResizeSettle and teardownResizeSettle. */
  private resizeSettleIntentDispose: (() => void) | null = null;

  /** Read the pane and every mounted card's rect once, for the top-left record and the tab stop's placement to share. */
  private readPane(): PaneSnapshot {
    const portRect = this.scrollEl.getBoundingClientRect();
    // In full screen a card showing only inside the notch band is hidden behind it, so visibility starts below the band.
    const visibleTop = this.fullScreenNotchInset(portRect.top);
    const cards = Array.from(
      this.containerEl.querySelectorAll<HTMLElement>('.card'),
      (card) => ({ card, rect: card.getBoundingClientRect() })
    );
    return { portRect, visibleTop, cards };
  }

  /**
   * The card a resize should re-anchor on: topmost, then leftmost, counting a card visible when any pixel of it is inside the pane.
   *
   * Mirrors `getScrollAnchor`'s selection, but read from the DOM rather than stored geometry — the settle pass measures rather than predicts.
   */
  private topmostVisibleCardPath(
    { portRect, visibleTop, cards }: PaneSnapshot = this.readPane()
  ): string | null {
    let bestTop = Infinity;
    let bestLeft = Infinity;
    let bestPath: string | null = null;
    for (const { card, rect } of cards) {
      if (!showsInPane(rect, portRect, visibleTop)) continue;
      const top = rect.top - portRect.top;
      if (isMoreTopLeft(top, rect.left, bestTop, bestLeft)) {
        bestTop = top;
        bestLeft = rect.left;
        bestPath = card.dataset.path ?? null;
      }
    }
    return bestPath;
  }

  /** What the top-left records read: the card the last settle pass landed while it still sits at its mark, else the 1px rule's pick from `pane`, or from a fresh read without one. */
  private readTopLeftPath(pane?: PaneSnapshot): string | null {
    const landed = this.landedAnchorPath;
    if (landed !== null) {
      if (this.isAtResizeMark(landed)) return landed;
      // The view has scrolled away from it; from here the 1px rule picks, even if the view comes back.
      this.landedAnchorPath = null;
    }
    return this.topmostVisibleCardPath(pane);
  }

  /** Whether a card still sits where the settle pass parks an anchor: one gap below the pane top, within LANDED_ANCHOR_TOLERANCE_PX. */
  private isAtResizeMark(path: string): boolean {
    const card = this.mountedCardEl(path);
    if (!card) return false;
    const offset =
      card.getBoundingClientRect().top -
      this.scrollEl.getBoundingClientRect().top -
      this.resizeTopGap();
    return Math.abs(offset) < LANDED_ANCHOR_TOLERANCE_PX;
  }

  /** Refresh idleTopLeftPath from `pane`, read where a view's layout has just settled — see onLayoutSettled. */
  private recordIdleTopLeft(pane: PaneSnapshot = this.readPane()): void {
    this.idleTopLeftPath = this.readTopLeftPath(pane);
    // Layout has settled, so this read is at least as fresh as any per-scroll one, and a frozen pre-reflow record nobody consumed is stale by now.
    this.motionTopLeftPath = this.idleTopLeftPath;
    this.motionRecordFrozen = false;
    this.motionAtReflow = false;
  }

  /** Wherever a view's layout has just settled — the end of every full render, the end of each view's own scroll-idle pass, a settle pass's landing — refresh the idle top-left record, then place the tab stop, from one read of the pane. Called at scroll idle rather than per scroll event, so a rotation's own reflow scroll cannot overwrite the record before the first width-change callback reads it. */
  protected onLayoutSettled(): void {
    // A view whose container has left the document has no cards to read, and a hidden pane (a background tab) measures every card at zero, so its record would replace the resize settle's fallback with null
    if (!this.containerEl?.isConnected || this.isPaneHidden()) return;
    const pane = this.readPane();
    this.recordIdleTopLeft(pane);
    this.placeTabStopInPane(pane);
  }

  /** Both views call this on every scroll event. It feeds the edge-jump latch's release and the scroll session start (isEdgeJump), the velocity samples (scrollWasInMotion), the per-scroll top-left record on mobile (resizeAnchorPath), and a width change's reflow verdict and frozen pre-reflow record (scheduleResizeSettle). */
  protected trackViewScroll(): void {
    // Released here, not only in isEdgeJump: Masonry asks isEdgeJump only while scrolling up, so a jump away from the edge would otherwise leave the hold standing for a later keyless return to it
    if (
      this.edgeJumpLatch !== null &&
      this.edgeAt(this.scrollEl.scrollTop) !== this.edgeJumpLatch
    )
      this.edgeJumpLatch = null;
    // Ahead of the same-width branch, which restamps scrollMotionAt
    if (performance.now() - this.scrollMotionAt > SCROLL_IDLE_SYNC_MS)
      this.scrollSessionAt = performance.now();
    const width = this.scrollEl.clientWidth;
    if (width === this.scrollMotionWidth) {
      this.scrollMotionPrevAt = this.scrollMotionAt;
      this.scrollMotionPrevTop = this.scrollMotionTop;
      this.scrollMotionAt = performance.now();
      this.scrollMotionTop = this.scrollEl.scrollTop;
      // Mobile only: rotation and split view are where a resize lands mid-scroll, and the read measured 0.1-0.2ms per scroll on iPhone.
      if (Platform.isMobile && !this.motionRecordFrozen)
        this.motionTopLeftPath = this.readTopLeftPath();
    } else {
      // A width change's own scroll. On iPhone it comes before the first width callback, so take the verdict and freeze the pre-reflow record here, killing so the hidden overflow shares that callback's commit with the view's restore write. On Chromium it comes after the callback (measured in a popout), and a running pass means the burst is already classified, so nothing is set then.
      if (this.scrollMotionWidth !== -1 && this.resizeSettleRafId === null) {
        if (this.scrollWasInMotion()) {
          this.motionAtReflow = true;
          this.killMomentum();
        }
        this.motionRecordFrozen = true;
      }
      // Discard the whole pair: a velocity measured across a width change reads the reflow's scroll anchoring and the restore write as motion.
      this.scrollMotionAt = -Infinity;
      this.scrollMotionPrevAt = -Infinity;
    }
    this.scrollMotionWidth = width;
  }

  /** Whether the last two same-width scroll samples are recent and faster than momentum's dying tail. */
  private scrollWasInMotion(): boolean {
    if (performance.now() - this.scrollMotionAt > MOTION_RECENCY_MS)
      return false;
    const dt = this.scrollMotionAt - this.scrollMotionPrevAt;
    if (!(dt > 0) || dt > MOTION_RECENCY_MS) return false;
    return (
      Math.abs(this.scrollMotionTop - this.scrollMotionPrevTop) / dt >=
      MOTION_VELOCITY_PX_PER_MS
    );
  }

  /** When Home/End or ⌘↑/⌘↓ was last pressed on body or inside this view's leaf. */
  private edgeKeyAt = -Infinity;
  /** When a wheel, touch, pointer press or step key last reached this view. */
  private scrollInputAt = -Infinity;
  /** When the current scroll session began: the first scroll event after SCROLL_IDLE_SYNC_MS without one, whatever moved the view. */
  private scrollSessionAt = -Infinity;
  /** When a smooth scroll of this pane last started: an edge or step key that reached body or this view's leaf from outside an editor with nothing consuming it, or a keyboard-nav reveal's own smooth scroll. Read by isKeyScrollRunning. */
  private keyScrollAt = -Infinity;
  /** When this view's pane last fired scrollend, which closes a key scroll before KEY_SCROLL_MAX_MS runs out. */
  private scrollEndAt = -Infinity;
  /** The document the key watch is attached to, so a popout move can detach it there. */
  private scrollKeyDoc: Document | null = null;

  /** One stamp per input event, capture phase on the scroller: scroll input for isEdgeJump, and a wheel event's arrival for the Tab glide hold too. */
  private readonly onScrollInput = (e: Event): void => {
    const now = performance.now();
    this.scrollInputAt = now;
    if (e.type === 'wheel') this.lastWheelAt = now;
  };

  /** Capture phase: an edge key reaching a card still counts as one for isEdgeJump, though the card handler may consume it. */
  private readonly onScrollKey = (e: KeyboardEvent): void => {
    const isEdge = isEdgeKey(e);
    if (!isEdge && !SCROLL_KEYS.has(e.key)) return;
    // A key aimed at another pane — the file explorer, a Reading view, another Grid or Masonry view — scrolls nothing here
    if (!this.isOwnKeyTarget(e.target)) return;
    if (isEdge) this.edgeKeyAt = performance.now();
    else this.scrollInputAt = performance.now();
  };

  /** Bubble phase, after the card handlers in the target phase: a key one of them consumed, such as an arrow press moving the ring, starts no native scroll, and stamping it held this view's compensating writes for up to KEY_SCROLL_MAX_MS. A reveal it starts reports its own smooth scroll through noteRevealScroll instead. */
  private readonly onUnconsumedScrollKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented) return;
    if (!isEdgeKey(e) && !SCROLL_KEYS.has(e.key)) return;
    // Another pane's key scrolls nothing here, and would hold off this view's writes for nothing
    if (!this.isOwnKeyTarget(e.target)) return;
    // A key typed in an editor or a field inside this leaf, such as the note an embed sits in or the toolbar's search, animates no Grid or Masonry view, and stamping it would hold off this view's scroll corrections for up to a second
    if (!isEditableKeyTarget(e.target)) this.keyScrollAt = performance.now();
  };

  /** Hold this view's compensating writes while a keyboard-nav reveal's smooth scroll moves its pane, which a scrollTop write would cancel. Only the reveal knows whether a press animates: a press onto a card already in view scrolls nothing, and a key repeat jumps. */
  protected noteRevealScroll(scroller: HTMLElement): void {
    if (scroller === this.scrollEl) this.keyScrollAt = performance.now();
  }

  /** Whether a key aims at this view: at body, where a key lands with the pane clicked rather than a card focused, or anywhere inside this view's own leaf. A view in no leaf counts its own scroller. */
  private isOwnKeyTarget(target: EventTarget | null): boolean {
    if (target === this.containerEl.ownerDocument.body) return true;
    const scope =
      this.containerEl.closest<HTMLElement>('.workspace-leaf') ?? this.scrollEl;
    // contains rather than an instanceof Node test, which before Obsidian 1.16 is false for a popout's elements (minAppVersion predates 1.16)
    return scope.contains(target as Node | null);
  }

  /** Stamp the scroll sources isEdgeJump and the key-scroll guard read, and each wheel event's arrival, which the Tab glide hold reads (onScrollInput); then attach the key watch, Tab's tab stop placement included. Called once, first, from each view's onload(). */
  protected registerScrollSourceWatch(): void {
    // The scroller moves with the view into a popout, so these need no reattach, unlike the key watch
    for (const type of USER_SCROLL_INPUT_EVENTS) {
      this.registerDomEvent(this.scrollEl, type, this.onScrollInput, {
        capture: true,
        passive: true,
      });
    }
    // Closes a key scroll the moment its animation lands, so the corrections it holds off resume at once
    this.registerDomEvent(
      this.scrollEl,
      'scrollend',
      () => {
        this.scrollEndAt = performance.now();
      },
      { passive: true }
    );
    this.attachScrollKeyWatch();
    this.register(() => this.detachScrollKeyWatch());
  }

  /** Move the key watch to the container's current document. */
  private attachScrollKeyWatch(): void {
    this.detachScrollKeyWatch();
    // The document rather than scrollEl: with the pane clicked rather than a card focused, the key targets body
    const doc = this.containerEl.ownerDocument;
    doc.addEventListener('keydown', this.onScrollKey, {
      capture: true,
      passive: true,
    });
    doc.addEventListener('keydown', this.onTabKey, {
      capture: true,
      passive: true,
    });
    doc.addEventListener('keydown', this.onUnconsumedScrollKey, {
      passive: true,
    });
    this.scrollKeyDoc = doc;
  }

  private detachScrollKeyWatch(): void {
    this.scrollKeyDoc?.removeEventListener('keydown', this.onScrollKey, {
      capture: true,
    });
    this.scrollKeyDoc?.removeEventListener('keydown', this.onTabKey, {
      capture: true,
    });
    this.scrollKeyDoc?.removeEventListener(
      'keydown',
      this.onUnconsumedScrollKey
    );
  }

  /** The edge an edge jump landed on, while the pane stays there. */
  private edgeJumpLatch: 'top' | 'bottom' | null = null;

  /** Whether a sync at `scrollTop` lands an edge jump, which fills forward — see isEdgeJumpScroll. The timestamp test runs first, so the geometry reads happen only when it passes or a landing is held. */
  protected isEdgeJump(scrollTop: number): boolean {
    // The verdict holds until the pane leaves the edge it landed on: EDGE_KEY_FILL_MS only ties the key to the landing, and a landing fill that outlasts it (slow device, slow mount) flipped to reverse mid-wave — measured after Home, the fill jumped from the top rows to the bottom one second in
    if (this.edgeJumpLatch !== null) {
      if (this.edgeAt(scrollTop) === this.edgeJumpLatch) return true;
      this.edgeJumpLatch = null;
    }
    // Input-less sessions count on WebKit only: a desktop scrollbar thumb drag sends one pointerdown and no pointermove until pointerup, so a drag that pauses past SCROLL_IDLE_SYNC_MS and resumes would look input-less
    if (
      !isEdgeJumpScroll(
        {
          now: performance.now(),
          edgeKeyAt: this.edgeKeyAt,
          inputAt: this.scrollInputAt,
          sessionAt: this.scrollSessionAt,
        },
        Platform.isIosApp
      )
    )
      return false;
    this.edgeJumpLatch = this.edgeAt(scrollTop);
    return this.edgeJumpLatch !== null;
  }

  /** Which scroll edge `scrollTop` sits on, within a pixel. */
  private edgeAt(scrollTop: number): 'top' | 'bottom' | null {
    if (scrollTop <= 1) return 'top';
    return scrollTop >=
      this.scrollEl.scrollHeight - this.scrollEl.clientHeight - 1
      ? 'bottom'
      : null;
  }

  /** Whether a key's smooth scroll may still be animating this pane: a key or a reveal's smooth scroll stamped since the pane's last scrollend, less than KEY_SCROLL_MAX_MS ago. A scrollTop write cancels a running smooth scroll (measured: a smooth scroll from 6000 to 1000 stopped at 6003 after one +5 write), so both views' compensating writes wait it out. */
  protected isKeyScrollRunning(): boolean {
    return (
      this.keyScrollAt > this.scrollEndAt &&
      performance.now() - this.keyScrollAt < KEY_SCROLL_MAX_MS
    );
  }

  /** scrollTop at the last virtual-scroll sync, which both views read scroll delta, velocity and direction from. */
  protected lastSyncScrollTop = 0;
  /** Where the last compensating scrollTop write landed, until the scroll listener takes its echo. */
  protected compensatedScrollTop: number | null = null;

  /** Record a compensating scrollTop write just made from `from`. It is not movement, so the sync the writer re-enters must not read it as a scroll delta. A write that moved nothing (clamped at an edge, rounded back) fires no scroll event, so only a write that moved leaves an echo for the scroll listener to drop. */
  protected noteCompensatingWrite(from: number): void {
    const landed = this.scrollEl.scrollTop;
    if (landed !== from) this.compensatedScrollTop = landed;
    this.lastSyncScrollTop = landed;
  }

  /** Whether the scroll event being handled is the echo of the last compensating write, scrollTop still sitting where the write landed; syncing on it would only cascade into another remeasure. Clears the record either way, so a lost echo cannot swallow a later scroll: a counter stuck at 1 once swallowed a programmatic jump's only scroll event, and 12 cards stayed unmounted for 1.5s. */
  protected takeCompensationEcho(): boolean {
    const isEcho = this.scrollEl.scrollTop === this.compensatedScrollTop;
    this.compensatedScrollTop = null;
    return isEcho;
  }

  /**
   * Kill a mobile momentum scroll so the settle pass has nothing to pin against.
   *
   * The failure: measured on iPhone, a scrollTop write during momentum is overridden by the deceleration the next frame, while two frames of overflow: hidden end it and keep the offset. Android too: measured on a Pixel (Obsidian 1.15.1), a Tab mid-fling ended the glide on the spot, where the same fling alone ran on for another 2,700px. The fuse covers a fling that survives a resize.
   */
  private killMomentum(): void {
    if (!Platform.isMobile || this.overflowHoldRelease) return;
    const el = this.scrollEl;
    el.classList.add(MOMENTUM_KILL_CLASS);
    const restore = () => {
      if (this.overflowHoldRelease !== restore) return;
      this.overflowHoldRelease = null;
      el.classList.remove(MOMENTUM_KILL_CLASS);
    };
    this.overflowHoldRelease = restore;
    // This is THE restore, not a safety net — two frames is the measured duration overflow needs to be hidden for the deceleration to end.
    afterTwoFrames(getOwnerWindow(this.containerEl), restore);
  }

  /** The card a view's own column-change restore keeps in place: the settle pass's anchor while one is held, else the visibly focused card. No mid-scroll live-read fallback: a motion burst holds an anchor for that case, so every other caller (Masonry's own initial-render and expand-group sources included) preserves position rather than reading live. */
  protected resizeRestoreAnchorPath(): string | null {
    return this.settleAnchorPath ?? this.visiblyFocusedCardPath();
  }

  /** The card a resize burst should anchor on: the visibly focused card first, then the idle top-left record while its card is still mounted, else a live DOM read — the record exists because a live read inside the first width-change callback already reflects WebKit's own post-rotation scroll anchoring rather than the card the user was looking at before it. */
  protected resizeAnchorPath(): string | null {
    const visiblyFocused = this.visiblyFocusedCardPath();
    if (visiblyFocused) return visiblyFocused;
    // Desktop keeps no per-scroll record, so mid-scroll its record predates the scroll; the live read, taken after the browser's own scroll anchoring, is the closer pick.
    if (this.motionBurst && !Platform.isMobile)
      return this.topmostVisibleCardPath();
    // The motion record is refreshed by every idle record too, so it is never older than the idle one; it is newer exactly when a scroll ran after the last idle read, which is the case the idle record gets wrong.
    const recorded = this.motionTopLeftPath ?? this.idleTopLeftPath;
    if (recorded && this.mountedCardEl(recorded)) return recorded;
    return this.topmostVisibleCardPath();
  }

  /** How much of the pane the notch band covers: nonzero only while full screen runs the pane under it. Read from the pane's visual top rather than a full screen class, since iOS lifts the pane under the band with transforms and no class says so. Pass `portTop` when the caller has already read the pane's rect. */
  private fullScreenNotchInset(portTop?: number): number {
    const safeTop =
      parseFloat(
        getOwnerWindow(this.containerEl)
          .getComputedStyle(this.containerEl.ownerDocument.body)
          .getPropertyValue('--safe-area-inset-top')
      ) || 0;
    // No band, no inset: without this, a capped embed scrolled above the window top on desktop would read its off-screen part as covered. Checked before the rect read, so a device with no band never forces layout here.
    if (safeTop <= 0) return 0;
    const top = portTop ?? this.scrollEl.getBoundingClientRect().top;
    return Math.max(0, safeTop - top);
  }

  /** How far below the pane top a resize parks its anchor: one card gap, plus the notch band in full screen. */
  protected resizeTopGap(): number {
    return getCardSpacing(this.containerEl) + this.fullScreenNotchInset();
  }

  /** The scroll port's own top inset, which is what sits above a first card. */
  private viewTopInset(): number {
    return (
      parseFloat(
        getOwnerWindow(this.containerEl)
          .getComputedStyle(this.scrollEl)
          .getPropertyValue('--dynamic-views-bases-view-padding')
      ) || 0
    );
  }

  /** Scroll so the settle anchor sits at its mark, `mark` being the scrollTop that puts it one gap below the pane top, or up to a pixel above it, never below: there the row above keeps a sliver on screen, a sliver still makes its card the top-left one, and the next resize climbed a row (measured: 0.42px on desktop, 1px on iPhone). Returns the value written, or null when the anchor already sits there. */
  private parkAnchorAtMark(mark: number): number | null {
    const el = this.scrollEl;
    const shortfall = mark - el.scrollTop;
    // The step up below can leave the anchor a pixel plus the engine's rounding above the mark; that rounding is under one device pixel, so a band this wide never rewrites its own landing.
    const slack = 1 + 1 / getOwnerWindow(this.containerEl).devicePixelRatio;
    if (shortfall <= 0 && shortfall > -slack) return null;
    // WebKit stores whole pixels and rounds a write down (Safari reads 100.9 back as 100), and Chromium rounds to the nearest device pixel, so aim at the next whole pixel and go one further if the engine still fell short.
    let target = Math.ceil(mark);
    el.scrollTop = target;
    if (el.scrollTop < mark) {
      target += 1;
      el.scrollTop = target;
    }
    return target;
  }

  /**
   * Re-anchor the focused card once resizing stops.
   *
   * Both views restore the scroll position during a resize from `getAnchorTop`, which sums STORED item heights — and an unmounted item's height is an estimate, so the sum is wrong by however far those estimates miss. A single resize lands a few pixels out; a drag compounds the error across every step and nothing re-anchors once the real heights arrive. Measured on a 1300->800 drag: the focused card settled 419px down the pane in Grid, 65px in Masonry, against an intended one card gap.
   *
   * This pass measures the card itself instead of predicting it, so it is exact regardless of what the estimates did. It can always do so: the virtual-scroll cull guard keeps the focused card mounted.
   *
   * Debounced rather than run per resize event — a drag fires continuously, and correcting mid-drag would fight the layout that is still settling.
   */
  protected scheduleResizeSettle(width: number): void {
    // WIDTH changes only. Mounting and unmounting cards changes the container's HEIGHT, which fires the same observer — including during a keyboard reveal, whose bottom-aligned card the settle pass would then drag back to the top. Width is also the only dimension that reflows columns, so a height-only change cannot have invalidated the anchor anyway.
    // A hidden pane measures 0 and a revealed one jumps straight back, so a tab switch looks like two resizes. Ignoring 0 entirely means `lastSettleWidth` keeps the last width the view was actually VISIBLE at, and a reveal at that same width is correctly a no-op — without this, leaving a tab and returning re-anchored the view and moved the scroll position with no resize at all.
    if (width === 0) return;
    if (width === this.lastSettleWidth) return;
    // First observation seeds the width without acting: there is no previous layout to preserve on initial render, and pinning the topmost card there would move the starting scroll position.
    const seeding = this.lastSettleWidth === -1;
    this.lastSettleWidth = width;
    if (seeding) return;
    this.resizeEventSeq++;
    if (this.resizeSettleRafId !== null) return;
    // Classified once per burst, at its first width callback, where the pre-resize samples are still fresh; later callbacks inherit the held anchor and this verdict. Measured: a rotation's callbacks arrive 50-315ms apart with no motion sample between them.
    if (this.settleAnchorPath === null) {
      this.motionBurst = this.motionAtReflow || this.scrollWasInMotion();
      if (this.motionBurst) this.killMomentum();
    }
    this.motionAtReflow = false;
    this.motionRecordFrozen = false;
    const win = getOwnerWindow(this.containerEl);
    // Chosen once per resize BURST and held for its duration. Re-picking each poll follows the drag instead of resisting it: the anchor scrolls away, a later poll adopts whatever is topmost by then, and the card the user was looking at ends up anywhere — measured at 974px down the pane on a Grid drag.
    // A focused card outranks the topmost one — losing sight of the ring is worse than losing the scroll position. With nothing focused, the card the user is looking at is the one at the top of the pane.
    // resizeAnchorPath also prefers the idle top-left record over a live DOM read here, since a plain DOM-focused but not visibly focused card must not win either.
    this.settleAnchorPath ??= this.resizeAnchorPath();
    // Consumed: the records named it if it still sat at its mark, and this burst lands its own.
    this.landedAnchorPath = null;
    const settlingPath = this.settleAnchorPath;
    if (!settlingPath) return;
    let seenSeq = this.resizeEventSeq;
    let frames = 0;
    let steadyFrames = 0;
    // Held across frames: the poll runs every frame of the burst, and a container-wide attribute query per frame is wasted while the same element is still mounted. A remount or card replacement disconnects it, which is what triggers the re-query.
    let anchorEl: HTMLElement | null = null;
    // Momentum fuse, live only for a burst that began mid-scroll: if the deceleration survived the kill, stop pinning rather than jitter against it. The anchor is already the right card, so the glide carries on from a mapped position.
    let pinning = true;
    let lastWritten: number | null = null;
    let farFrames = 0;
    let driftFrames = 0;
    let driftSign = 0;
    const measure = (): number | null => {
      if (!anchorEl?.isConnected) anchorEl = this.mountedCardEl(settlingPath);
      if (!anchorEl) return null;
      return (
        anchorEl.getBoundingClientRect().top -
        this.scrollEl.getBoundingClientRect().top -
        this.resizeTopGap()
      );
    };
    const poll = () => {
      this.resizeSettleRafId = null;
      // The pass's own first-poll write lands while the overflow is still hidden — intended: a hidden scroller still takes programmatic scroll, so the write need not wait for killMomentum's own restore.
      const release = () => {
        this.settleAnchorPath = null;
        this.motionBurst = false;
        // Reached from inside the frame this poll's own id already fired for, so there is no pending frame left to cancel — only the watch to drop.
        this.resizeSettleIntentDispose?.();
        this.resizeSettleIntentDispose = null;
      };
      if (!this.containerEl?.isConnected) return release();
      // An arrow press has placed a different card deliberately; that outranks this pass. A null focus is not a move — it is the unfocused resize case.
      const focused = this.visiblyFocusedCardPath();
      if (focused !== null && focused !== settlingPath) return release();
      const offset = measure();

      // A resize landed since the last frame: renew the budget, which therefore measures a QUIET period rather than a total lifetime.
      if (this.resizeEventSeq !== seenSeq) {
        seenSeq = this.resizeEventSeq;
        frames = 0;
        steadyFrames = 0;
      }

      // Momentum fuse: a surviving deceleration re-based onto the pinned position turns into per-frame jitter, measured in rounds 3 and 4 — no time window, since those rounds showed no late sequence of same-direction 2-60px drift for one to guard against.
      if (this.motionBurst && pinning && lastWritten !== null) {
        const delta = this.scrollEl.scrollTop - lastWritten;
        const magnitude = Math.abs(delta);
        farFrames = magnitude > MOMENTUM_FUSE_FAR_PX ? farFrames + 1 : 0;
        const drifting =
          magnitude >= MOMENTUM_FUSE_DRIFT_MIN_PX &&
          magnitude <= MOMENTUM_FUSE_DRIFT_MAX_PX;
        const sign = Math.sign(delta);
        driftFrames = !drifting ? 0 : sign === driftSign ? driftFrames + 1 : 1;
        driftSign = drifting ? sign : 0;
        if (farFrames >= 2 || driftFrames >= 3) {
          pinning = false;
          // A later width callback in this burst would otherwise restore to a card the glide has left; the poll keeps its own settlingPath.
          this.settleAnchorPath = null;
        }
      }

      // Re-assert EVERY frame, including mid-relayout, so the card stays pinned to the top while the layout reflows and the resize appears to pivot around it. Holding off until the view reported itself idle let the card drift and then snap — measured at a 1110px single-frame jump. A partial layout just means the next frame corrects again. Skipped only when the anchor is momentarily culled; it remounts as the layout settles.
      if (offset !== null && pinning) {
        const scrollTop = this.scrollEl.scrollTop;
        const byCardEdge = scrollTop + offset;
        // Below the container's own top inset there is nothing above the anchor but that inset, so it is the first card in its column: park at the very top rather than leaving a strip of empty inset above it. Computed OUTSIDE the "needs correcting" test — a view whose own restore already satisfied the card-edge rule still needs this snap, which is why the clamp did nothing while it sat behind that guard.
        let written: number | null = null;
        if (byCardEdge <= this.viewTopInset()) {
          if (scrollTop > 1) {
            this.scrollEl.scrollTop = 0;
            written = 0;
          }
        } else {
          written = this.parkAnchorAtMark(byCardEdge);
        }
        // A write the scroller clamps at the end of the content moves nothing, so it counts as steady; otherwise an anchor that cannot reach its mark would hold the pass to its hard cap.
        if (written !== null && this.scrollEl.scrollTop !== scrollTop) {
          steadyFrames = 0;
        } else {
          steadyFrames++;
        }
        lastWritten = written ?? scrollTop;
      } else if (!pinning) {
        // Nothing to hold steady once the fuse has tripped; the quiet budget alone ends the burst.
        steadyFrames++;
      } else {
        steadyFrames = 0;
      }

      // NEVER stop early on a stable measurement. A drag's gap between steps is indistinguishable from a settled layout, and releasing there let the next event adopt a different anchor mid-drag — traced ending 1240px off.
      frames++;
      const settled =
        frames >= RESIZE_SETTLE_MAX_FRAMES &&
        steadyFrames >= RESIZE_SETTLE_STEADY_FRAMES;
      if (!settled && frames < RESIZE_SETTLE_HARD_CAP_FRAMES) {
        this.resizeSettleRafId = win.requestAnimationFrame(poll);
      } else {
        // The records last read the 1px rule's pick during the hold; the card this pass held takes over while it sits at its mark. Not after a tripped fuse, whose glide has already carried the view on.
        if (pinning) {
          this.landedAnchorPath = settlingPath;
          this.onLayoutSettled();
        }
        release();
      }
    };
    // A genuine user scroll must win over this pass instantly — the scroll event itself can't tell the two apart, since this pass's own scrollTop writes fire it too, so input events are the only signal (see user-scroll-intent.ts). One watch per burst, covering every frame until the poll above releases it.
    this.resizeSettleIntentDispose = watchUserScrollIntent(
      this.scrollEl,
      () => {
        if (this.resizeSettleRafId !== null) {
          win.cancelAnimationFrame(this.resizeSettleRafId);
          this.resizeSettleRafId = null;
        }
        this.settleAnchorPath = null;
        this.motionBurst = false;
        this.resizeSettleIntentDispose = null;
      }
    );
    this.resizeSettleRafId = win.requestAnimationFrame(poll);
  }

  /** Cancel an in-flight settle's pending frame and drop its scroll-intent watch, and end the overflow hold in place: killMomentum's kill, or a Tab's glide hold with its wheel listener. Neither grid-view.ts nor masonry-view.ts otherwise tears down resizeSettleRafId, so without this call from each view's onunload a settle caught mid-poll at view close would leak the watch's listeners past the view's lifetime. */
  protected teardownResizeSettle(): void {
    this.overflowHoldRelease?.();
    this.motionBurst = false;
    if (this.resizeSettleRafId !== null) {
      getOwnerWindow(this.containerEl).cancelAnimationFrame(
        this.resizeSettleRafId
      );
      this.resizeSettleRafId = null;
    }
    this.settleAnchorPath = null;
    this.landedAnchorPath = null;
    this.resizeSettleIntentDispose?.();
    this.resizeSettleIntentDispose = null;
  }

  /** Recalculate totalEntries excluding collapsed groups. Called on
   *  collapse/expand and during the data update pass to keep the end
   *  indicator and infinite scroll in sync with visible card count. */
  protected recalculateTotalEntries(): void {
    if (!this.data) return;
    this.totalEntries = this.countShownEntries();
  }

  /** Entries in the current result outside collapsed groups — the count a window covers when it shows every card. With `beforeCollapseKey`, only the groups ahead of that one count: the flat index of its first card. Counted from the data, not the mounted cards, which virtual scroll leaves partial. */
  protected countShownEntries(beforeCollapseKey?: string): number {
    if (!this.data) return 0;
    const isGrouped = hasGroupBy(this.config);
    let total = 0;
    for (const group of this.data.groupedData) {
      const collapseKey = this.getCollapseKey(
        group.hasKey() ? serializeGroupKey(group.key) : undefined
      );
      if (collapseKey === beforeCollapseKey) break;
      if (!isGrouped || !this.collapsedGroups.has(collapseKey)) {
        total += group.entries.length;
      }
    }
    return total;
  }

  /** Flip one group's collapsed state, sync the heading, and persist. Returns
   *  the state before the flip, which the caller branches on to expand or
   *  destroy the group's cards. */
  private applyGroupCollapseToggle(
    collapseKey: string,
    headerEl: HTMLElement
  ): boolean {
    const wasCollapsed = this.collapsedGroups.has(collapseKey);
    if (wasCollapsed) {
      this.collapsedGroups.delete(collapseKey);
    } else {
      this.collapsedGroups.add(collapseKey);
    }
    setGroupHeadingCollapsed(headerEl, !wasCollapsed);

    // Persist collapse state (in-memory state is authoritative)
    this.persistGroupFolds();

    return wasCollapsed;
  }

  /** Fold or unfold one group from its heading. While the view is idle the change is drawn on that group alone, with no full render; while a full render is pending, or a batch or an expand is loading, the toggle flips the state and its heading and queues the update that draws it. */
  protected toggleGroupCollapse(
    collapseKey: string,
    headerEl: HTMLElement
  ): void {
    const wasCollapsed = this.applyGroupCollapseToggle(collapseKey, headerEl);

    // A full render pending, a batch or an expand loading holds a window a surgical draw would break, so the toggle only flips the state and queues the update: after a pending render's tail has claimed the live set the replay is a skip, and after a render that threw (its catch invalidated the hash) or a load that settled under the old set it is the full render that draws the fold
    if (
      this.renderState.fullRenderPending ||
      this.isBatchLoading() ||
      this.isExpandLoading()
    ) {
      this.pendingDataUpdate = true;
      return;
    }

    const groupEl =
      headerEl
        .closest('.dynamic-views-group-section')
        ?.querySelector<HTMLElement>('.dynamic-views-group') ?? null;
    if (wasCollapsed) {
      // Expanding: surgically populate only this group (avoids full re-render flash)
      if (groupEl && this.data) {
        void this.expandGroup(collapseKey, groupEl).catch((e) =>
          console.error('Dynamic Views: group expand failed', e)
        );
      }
      return;
    }
    // Collapsing: destroy the cards, then scroll the heading to the pane top, all synchronous so no paint lands between emptying the group and adjusting scroll. Empty first so the measurement reads the final layout.
    if (groupEl) {
      releaseDiscardedCardImages(groupEl);
      groupEl.empty();
      this.evictGroupItems(getGroupKeyDataset(groupEl));
      // Neither view's evict path reaches the check, and a collapse can leave every remaining entry drawn
      this.showEndIndicatorIfComplete(this.virtualItems.length);
      // The fold is drawn, and every structure a full render would rebuild was rebuilt, so the next note edit can stay on the in-place path. Without a group element nothing was emptied, so the fold is left to the next full render.
      this.claimDrawnFoldSet(collapseKey, true);
    }
    const headerTop = headerEl.getBoundingClientRect().top;
    const scrollTop = this.scrollEl.getBoundingClientRect().top;
    // Only scroll when the heading has been scrolled past — collapsing a group from below its heading would otherwise leave the pane mid-nowhere
    if (headerTop < scrollTop) {
      this.scrollEl.scrollTop += headerTop - scrollTop;
    }
    // Trigger scroll check — collapsing reduces height, may need to load more
    this.scrollEl.dispatchEvent(new Event('scroll'));
  }

  /** Draw an unfolded group's cards with no full render, then claim the unfold. Below a group the render budget cut short it draws nothing: it claims the unfold and recounts the total, leaving the cards to appendBatch. Returns without drawing or claiming, leaving the fold set mismatched so the next update takes the full render, when the group already holds drawn items, left the result or has no entries, or when its content load ends after a new render started or replaced `groupEl`, after the group was folded again, or after a toggle during the load queued an update. Only one expand loads at a time; its end replays a queued update, or else runs the fill check it held back. */
  protected async expandGroup(
    collapseKey: string,
    groupEl: HTMLElement
  ): Promise<void> {
    if (!this.data) return;
    // A full render that threw twice after a fold was flipped during its load leaves the heading over the old cards with nothing queued: drawing would add every card a second time
    if (this.virtualItemsByGroup.get(getGroupKeyDataset(groupEl))?.length) {
      return;
    }
    const currentVersion = this.renderState.version;

    const group = this.data.groupedData.find(
      (g) =>
        this.getCollapseKey(
          g.hasKey() ? serializeGroupKey(g.key) : undefined
        ) === collapseKey
    );
    if (!group) return;

    // The settings the last update already resolved for this config, so the expanded group's cards match the ones on screen — read afresh only after a view switch left none
    const settings = this.staleConfigFallback() ?? this.readCurrentSettings();
    const sortMethod = getSortMethod(this.config);

    // processGroups for shuffle-stable ordering
    const entries =
      processGroups([group], this.sortState.isShuffled, this.sortState.order)[0]
        ?.entries ?? [];
    if (entries.length === 0) return;

    this.expandLoading = collapseKey;
    try {
      // Load content (cache-hit no-op for already-loaded entries)
      await loadContentForEntries(
        entries,
        settings,
        this.app,
        this.contentCache.textPreviews,
        this.contentCache.images,
        getOwnerWindow(this.containerEl).devicePixelRatio
      );

      // Bail when the load outlived the window it would draw into: an update past the guards moved the version (its full render draws the group, or has replaced groupEl), fold-all folded the group, or a toggle during the load queued the update whose full render draws this group too
      if (
        this.renderState.version !== currentVersion ||
        !groupEl.isConnected ||
        this.collapsedGroups.has(collapseKey) ||
        this.pendingDataUpdate
      ) {
        return;
      }

      // Every unfolded entry above the group, in display order; with no batch or other expand loading, more than are drawn means a group above is cut short by the render budget. Drawing now would break the flat prefix appendBatch maps its window onto, so the group is left to appendBatch, which reaches it in order into the container its folded section drew
      const startIndex = this.countShownEntries(collapseKey);
      if (startIndex > this.virtualItems.length) {
        this.recalculateTotalEntries();
        this.claimDrawnFoldSet(collapseKey, false);
        return;
      }
      const cards = transformBasesEntries(
        this.app,
        entries,
        createCardDataContext(settings, sortMethod, this.config.getOrder()),
        this.contentCache.textPreviews,
        this.contentCache.images
      );
      this.drawExpandedGroup(groupEl, {
        groupKey: getGroupKeyDataset(groupEl),
        settings,
        entries,
        cards,
        startIndex,
      });

      // The group is drawn and every structure a full render would rebuild was rebuilt, so the next note edit can stay on the in-place path
      this.claimDrawnFoldSet(collapseKey, false);
    } finally {
      if (this.expandLoading === collapseKey) {
        this.expandLoading = null;
        // The fill check this load held back. A replay ends in its own, and one here would start a batch against cards drawn under the old fold set before the replay runs
        const replayed = this.consumePendingDataUpdate();
        if (!replayed) this.requestFillCheck();
      }
    }
  }

  /** Release the items of the group a collapse just emptied, filed under `groupKey`, and rebuild every list, index, count and offset that held them, as a full render would leave them. The emptied container keeps its place in groupContainers, as a folded group's does after a full render: appendBatch reads it as the group's section. */
  protected abstract evictGroupItems(groupKey: string | undefined): void;

  /** Draw an unfolded group's cards into `groupEl`, its empty container, and fold them into the view's items, indices, counts and layout, as a full render would leave them. */
  protected abstract drawExpandedGroup(
    groupEl: HTMLElement,
    expansion: GroupExpansion
  ): void;

  /** Give a folded group a batch append walks past its section, as the full render's tail draws one — its heading, folded, over an empty card container of `containerClass` — unless it has one on the page already. The tail stops at the first unfolded group past its budget, and a batch draws a section only for a group with cards in its window, which a folded group never has, so a folded group further down is headed here or nowhere. Callers pass a group only once the window has drawn every unfolded entry above it, so the section lands in display order. */
  protected ensureFoldedGroupSection(
    parentEl: HTMLElement,
    group: { hasKey(): boolean; key?: unknown },
    groupKey: string | undefined,
    containerClass: string
  ): void {
    if (this.groupContainers.get(groupKey)?.isConnected) return;
    const sectionEl = parentEl.createDiv('dynamic-views-group-section');
    const collapseKey = this.getCollapseKey(groupKey);
    const headerEl = renderGroupHeader(
      sectionEl,
      group,
      this.config,
      this.app,
      true,
      () => {
        if (headerEl) this.toggleGroupCollapse(collapseKey, headerEl);
      }
    );
    const groupEl = sectionEl.createDiv(containerClass);
    setGroupKeyDataset(groupEl, groupKey);
    this.groupContainers.set(groupKey, groupEl);
  }

  /**
   * Load collapsed groups from the per-device store on the first render, and again whenever the view name changes.
   *
   * In between, the in-memory Set is authoritative (toggleGroupCollapse persists changes). Reloading on every onDataUpdated is unsafe: an update can arrive with stale persistence or a wrong-file lookup, wiping the in-memory state.
   *
   * Switching between two views of one base reuses this instance and swaps config, so without the name check the second view renders the first's folds and the next toggle persists them under the second's key.
   *
   * Keyed on the name rather than on the store's own key, which a ```base code block does not have at all: its folds live only in this Set, so a reload that re-read the store would clear them on every render instead of once.
   */
  protected loadCollapsedGroupsForView(viewName: string | undefined): void {
    if (
      !this.collapsedGroupsLoaded ||
      (viewName && this.collapsedGroupsViewName !== viewName)
    ) {
      this.collapsedGroups = new Set(
        loadGroupFolds(this.app, this.baseFilePath, viewName)
      );
      this.collapsedGroupsLoaded = true;
      this.collapsedGroupsViewName = viewName;
    }
  }

  /** Write the in-memory fold set to the per-device store. */
  private persistGroupFolds(): void {
    saveGroupFolds(
      this.app,
      this.baseFilePath,
      this.config?.name,
      Array.from(this.collapsedGroups)
    );
  }

  /** Fold all groups — called by command palette */
  public foldAllGroups(): void {
    if (!this.data) return;
    // Collect all group keys from data (not DOM — infinite scroll may not have rendered all)
    for (const g of this.data.groupedData) {
      const groupKey = g.hasKey() ? serializeGroupKey(g.key) : undefined;
      this.collapsedGroups.add(this.getCollapseKey(groupKey));
    }
    this.persistGroupFolds();
    // A heading flipped ahead of its cards — by an expand still loading, which bails on finding its group folded again, or by a toggle queued behind a batch or a pending render — can leave the live set equal to the one last drawn, so the fold set check alone would return early and leave that heading over the wrong cards
    this.invalidateRender();
    this.onDataUpdated();
  }

  /** Unfold all groups — called by command palette */
  public unfoldAllGroups(): void {
    this.collapsedGroups.clear();
    this.persistGroupFolds();
    // As in foldAllGroups: a fold queued behind a batch has folded its heading over cards still drawn, and with nothing folded the live set can equal the one last drawn
    this.invalidateRender();
    this.onDataUpdated();
  }

  /**
   * One-shot template snapshot — saves current settings as defaults for new views. On first render, resets stale toggles from previous sessions or duplicated files. User toggles OFF→ON to re-save. No auto-update between saves.
   *
   * A 3s cooldown after each transition prevents phantom flicker from Bases' debounced config writes racing with file-watcher-triggered config reloads. A phantom re-fire reproduces the snapshot the cooldown began with, so a toggle inside it is saved only when the settings changed since — a real "Enable again to update". The first-call reset saves nothing, leaving its cooldown no snapshot to tell the two apart, so that one suppresses every fire.
   *
   * Called from onDataUpdated() since Obsidian calls that for config changes.
   */
  protected handleTemplateToggle(): void {
    // A code block has no `.base` file to key the settings-panel row on, so getBasesViewOptions hides it there — but a stale `saveAsDefaultSettings: true` left in the block's YAML would still reach here on every render. Bail before the one-shot reset below re-serializes the block for no reason.
    if (!getConfigBaseFile(this.config)) return;

    const saveAsDefaultSettings =
      this.config.get('saveAsDefaultSettings') === true;

    // Every write below needs the toggle ON, and an embed's hidden Live Preview instance holds its own copy of the query, which a write would flush — the reason repairConfig runs only from a visible render. Measured only once a write is pending, since the pane test reads layout and most updates carry no toggle.
    if (saveAsDefaultSettings && this.isPaneHidden()) return;

    // First call: reset stale toggles from previous sessions or duplicated files. Start cooldown to suppress phantom re-fires from the debounced-write/file-reload race.
    if (!this.templateInitialized) {
      this.templateInitialized = true;
      if (saveAsDefaultSettings) {
        this.config.set('saveAsDefaultSettings', null);
        this.templateCooldownTimer = window.setTimeout(() => {
          this.templateCooldownTimer = null;
        }, TEMPLATE_TOGGLE_COOLDOWN_MS);
      }
      return;
    }

    // Only act when the toggle is ON
    if (!saveAsDefaultSettings) return;

    // One-shot: immediately reset (transient action, not persistent state)
    this.config.set('saveAsDefaultSettings', null);

    const plugin = this.plugin;
    if (!plugin) return;
    const extracted = extractBasesTemplate(this.config, this.viewKind);

    // During cooldown, skip a phantom re-fire from the debounced-write/file-reload race — the only kind that reproduces the snapshot just saved
    if (this.templateCooldownTimer !== null) {
      const snapshot = this.templateCooldownSnapshot;
      if (
        !snapshot ||
        diffSparseSettingsKeys<ViewDefaults>(extracted, snapshot).size === 0
      ) {
        return;
      }
      window.clearTimeout(this.templateCooldownTimer);
    }

    this.templateCooldownSnapshot = extracted;
    this.templateCooldownTimer = window.setTimeout(() => {
      this.templateCooldownTimer = null;
      this.templateCooldownSnapshot = null;
    }, TEMPLATE_TOGGLE_COOLDOWN_MS);

    const label = CARD_VIEWS[this.viewKind].label;
    // The notice waits on the save, so a failed write never reads as saved
    void plugin.persistenceManager
      .setSettingsTemplate(this.viewKind, extracted)
      .then(
        () => {
          showNotice(
            `Saved as default settings for new ${label} views. Enable again to update.`
          );
        },
        (error: unknown) => {
          console.error('Dynamic Views: settings template save failed', error);
          // A failed save leaves no snapshot a phantom re-fire could reproduce, so a retry inside the cooldown must save rather than pass for one. Only this save's own cooldown: a later toggle may have started another.
          if (this.templateCooldownSnapshot === extracted) {
            if (this.templateCooldownTimer !== null) {
              window.clearTimeout(this.templateCooldownTimer);
            }
            this.templateCooldownTimer = null;
            this.templateCooldownSnapshot = null;
          }
          showNotice(`Failed to save default settings for new ${label} views.`);
        }
      );
  }

  /** Cancel a pending template cooldown, so its timer cannot outlive the view. Called from each view's onunload. */
  protected teardownTemplateCooldown(): void {
    if (this.templateCooldownTimer !== null) {
      window.clearTimeout(this.templateCooldownTimer);
      this.templateCooldownTimer = null;
    }
    this.templateCooldownSnapshot = null;
  }

  /**
   * Leave the settings schema the one thing it cannot see for itself.
   *
   * The schema is handed no element, so it cannot tell an embedded view from a standalone one. Called from the top of `onDataUpdated`, not from the render: a view whose render is throttled or yields no cards still has a toolbar that can open the settings panel.
   */
  protected recordEmbedContext(): void {
    recordConfigEmbedded(this.config, this.isEmbedded);
  }

  /** Lazy-init full screen controller. Called from onload() and retried
   *  from onDataUpdated() — on Android, .mobile-navbar may not exist yet at
   *  load time (FUSE filesystem delays DOM assembly). */
  protected initFullScreen(): void {
    // Native full screen follows the note's own scroll, and a controller on an embed hid the bars from the embed's scroll alone.
    if (this.isEmbedded) return;
    if (this.fullScreen) return;
    const plugin = this.plugin;
    if (!plugin) return;
    this.fullScreen = createFullScreenController(
      this.scrollEl,
      this.containerEl,
      plugin,
      (c) => this.register(c),
      // Undefined while the plugin is disabled, which leaves the image viewer's default
      () =>
        this.plugin?.persistenceManager.getPluginSettings()
          .disableImageViewer ?? false
    );
  }

  /** Attach or release the embedded-view edge fade. Idempotent — the scroll setup it is called from runs on every render. Every embed gets one, capped or not: a snippet or a class from the CSS classes option can set or lift the cap over the view's Embedded height option, in CSS the view cannot read, and the fade's own ResizeObserver shows nothing while the scroller has no overflow. A standalone view never gets one, and a Canvas node is left out as the stylesheet's cap rule leaves it out, since the node sizes its view itself. */
  protected syncEmbedScrollFade(): void {
    const embedEl = getBasesEmbedWrapper(this.scrollEl);
    const wanted =
      !!embedEl && !embedEl.classList.contains(CANVAS_NODE_EMBED_CLASS);
    if (wanted === !!this.embedScrollFade) return;
    if (wanted) {
      this.embedScrollFade = createEmbedScrollFade(
        this.scrollEl,
        this.containerEl
      );
    } else {
      this.teardownEmbedScrollFade();
    }
  }

  /** Release the edge fade. Called at teardown and on a document change. */
  protected teardownEmbedScrollFade(): void {
    this.embedScrollFade?.destroy();
    this.embedScrollFade = null;
  }

  /** Re-run the view's own scroll work after an embedded pane changed height, without counting it as a user scroll: the virtual scroll sync that mounts the cards the pane now shows, and the fill check that loads more. */
  protected abstract onEmbedPaneResize(): void;

  /**
   * Attach or release the embedded pane watch. Idempotent like the fade, and called beside it from the scroll setup every render runs; Canvas nodes get one too, since resizing a node changes the pane the same way.
   *
   * Failure it prevents: a cap raised by CSS with no re-render (a snippet, or a class from the CSS classes option) left the unmounted slots now inside the pane blank, and loaded nothing more until the next scroll.
   *
   * Expected to fire often: in an uncapped embed `.bases-view` follows its content, so every content-height change there is a delivery, which the views' gated handlers keep cheap.
   */
  protected syncEmbedPaneObserver(): void {
    if (!this.isEmbedded) {
      this.teardownEmbedPaneObserver();
      return;
    }
    if (this.embedPaneObserver) return;
    // A fresh observer's first delivery is its baseline, whatever an earlier one saw
    this.embedPaneHeight = null;
    // From the pane's own window: an observer constructed in another window never delivers for a popout's elements.
    const RO = getOwnerWindow(this.scrollEl).ResizeObserver;
    const observer = new RO((entries) => {
      const height = entries[0]?.contentRect.height;
      // Skipped: a hidden pane (a background tab, a collapsed callout) measures 0 and shows nothing to fill, and Masonry's sync frame, unlike Grid's, has no hidden-pane guard before it caches group offsets; the return is compared against the height last seen while shown
      if (!height) return;
      const previous = this.embedPaneHeight;
      this.embedPaneHeight = height;
      if (previous !== null && height !== previous) this.onEmbedPaneResize();
    });
    observer.observe(this.scrollEl);
    this.embedPaneObserver = observer;
  }

  /** Release the embedded pane watch. Called wherever the fade is released: at teardown and on a document change. */
  protected teardownEmbedPaneObserver(): void {
    this.embedPaneObserver?.disconnect();
    this.embedPaneObserver = null;
    this.embedPaneHeight = null;
  }

  /**
   * The setup and workspace listeners both views run identically, in this order, from the same point of each view's onload(), never its constructor (see the onload() comment): after the scroll source watch, before keyboard navigation is set up.
   *
   * Called once per view, as a view loads only once: a workspace event is document-independent, so a popout move must not re-register one.
   */
  protected registerSharedListeners(pluginSettings: PluginSettings): void {
    // Setup swipe prevention on mobile if enabled
    setupBasesSwipePrevention(this.containerEl, this.app, pluginSettings);

    // Setup full screen mobile scrolling (deferred — navbar may not exist yet on Android)
    if (Platform.isPhone) this.initFullScreen();

    // Theme and font changes move text metrics without resizing a card
    this.bindFontChangeRemeasure();
    this.bindDeletedPathTracking();
    this.bindEmbedChromeMeasure();
    // One capturing scroll listener for every property row of the view, so a card mount wires none. On the container, which moves with the view into a popout, so a document change needs no reattach.
    this.register(watchPropertyScrollGradients(this.containerEl));

    // Detect popout move: rebind observers to the new document
    this.registerEvent(
      this.app.workspace.on('layout-change', () => {
        const ownerDoc = this.containerEl.ownerDocument;
        if (ownerDoc !== this.currentDoc) {
          this.currentDoc = ownerDoc;
          this.handleDocumentChange();
          // Re-render to recalculate layout and positions with the new window context
          this.onDataUpdated();
        }
      })
    );

    this.bindPluginSettingsListener();
    this.bindSettingsTemplateListener();
  }

  /** Measure the embed chrome the drag-drop overlay is offset by (measureEmbedChrome) as a drag enters the view. Embeds only: the overlay's offset rule and the wrapper measured against exist only there. Registered by registerSharedListeners(). */
  protected bindEmbedChromeMeasure(): void {
    if (!this.isEmbedded) return;
    // Capture, so this runs before the bubbling dragenter listener Obsidian's drag manager registers on the same element, which adds the drop class (Obsidian 1.15.1): read before that write, the rects never force the restyle and relayout the class sets off. Every dragenter re-measures, crossings between cards included, which keeps no per-drag state; the write is skipped when unchanged. The scroller moves with the view into a popout, so this needs no reattach.
    this.registerDomEvent(
      this.scrollEl,
      'dragenter',
      () => measureEmbedChrome(this.scrollEl),
      { capture: true }
    );
  }

  /** Subscribe the cached card metrics, the card relayout and the poster re-clip to Obsidian-level CSS changes — fonts, themes and snippets. Registered by registerSharedListeners(). */
  protected bindFontChangeRemeasure(): void {
    // Unfiltered on purpose: a slider or text-input drag in another plugin's settings still arrives debounced (~250ms), so poster views re-clip at most that often during one — and a theme font change re-clips too, which filtering by source would swallow.
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        // Card padding changes only through a snippet or theme, and no render follows to re-read the padding content-hidden cards are sized by. A detached view is skipped: its cards compute no padding, and the NaN read would size every card it hides next; the render that reattaches it resets the cache anyway.
        if (this.containerEl?.isConnected) {
          this.invalidateCardMetrics();
          // After the metrics, so a card the relayout's scroll sync content-hides is sized by the new padding
          this.relayoutAfterCssChange();
        }
        this.reclipPostersForTextMetrics();
      })
    );
  }

  /** Re-lay out cards a CSS change resized, which no render follows. A no-op where the browser lays the cards out itself (Grid's CSS grid); Masonry positions every card by hand. Called only while the container is connected. */
  protected relayoutAfterCssChange(): void {}

  /** Record every file the vault deletes that this view last rendered, so a render can tell a delete from a search or filter change. On desktop the card menu's Delete is Obsidian's own file-menu item, which the plugin cannot tag the way it tags the keyboard delete. Registered by registerSharedListeners(). */
  protected bindDeletedPathTracking(): void {
    this.registerEvent(
      this.app.vault.on('delete', (file) => {
        // A path the view never showed explains nothing, and a hidden view would hoard every vault delete until its next render prunes them
        if (this.renderState.lastMtimes.has(file.path)) {
          this.deletedPaths.add(file.path);
        }
      })
    );
  }

  /**
   * Re-apply the color classes when this view's layout's saved default settings are saved or reset. Registered by registerSharedListeners().
   *
   * A template change matters only to a view with a color setting on Property, whose uncolored cards take the template's color, and the CSS fast path alone re-applies it: no card data or render hash depends on the template, so a full `onDataUpdated()` would only rerun a no-op pass, and in a hidden view queue a full rebuild for its next reveal. The fast path also writes a hidden container, and in a view with no setting on Property it re-applies every CSS-only setting to the values already there, changing nothing.
   */
  protected bindSettingsTemplateListener(): void {
    this.registerEvent(
      this.app.workspace.on(SETTINGS_TEMPLATE_CHANGE, (kind) => {
        if (kind !== this.viewKind) return;
        applyCssOnlySettings(
          this.config,
          this.containerEl,
          this.readSettingsTemplate()
        );
      })
    );
  }

  /** Re-render when plugin settings change from the settings tab. Registered by registerSharedListeners(). */
  protected bindPluginSettingsListener(): void {
    this.registerEvent(
      this.app.workspace.on(PLUGIN_SETTINGS_CHANGE, (changedKeys) => {
        const plugin = this.plugin;
        if (!plugin) return;
        const newSettings = plugin.persistenceManager.getPluginSettings();
        setupBasesSwipePrevention(this.containerEl, this.app, newSettings);
        if (this.fullScreen) {
          if (newSettings.fullScreen) {
            this.fullScreen.mount();
          } else {
            this.fullScreen.unmount();
          }
        }
        // Every changed key is render-inert — the swipe and full-screen sync
        // above already applied them, and nothing else needs redoing.
        if (allChangesRenderInert(changedKeys)) return;
        // No hash can move, so onDataUpdated() would only reach the hidden bail, whose replay at the reveal runs a whole update pass for nothing, and a hidden pane measures nothing: the reveal runs the re-measure and the underfill check instead (flushRevealCssChanges)
        if (
          allChangesCssOnlyOrRenderInert(changedKeys) &&
          this.isPaneHidden()
        ) {
          this.pendingRevealCssChanges ??= new Set();
          for (const key of changedKeys) this.pendingRevealCssChanges.add(key);
          return;
        }
        // Cached previews carry formatted timestamps, the omit rule and the List separator a list property was joined with, and a rendered display key moves renderHash alone — never a settings hash, whose change beyond the property list is what otherwise drops them
        if (anyChangeIsRenderedDisplay(changedKeys)) {
          this.contentCache.textPreviews = new WeakMap();
        }
        // The plugin's own listener has already written the new styles — it registered before any view
        if (anyChangeIsCssOnly(changedKeys)) this.remeasureTextMetrics();
        // A CSS-only change takes the no-op pass, which is what runs the underfill check: Masonry's scroll resize observer ignores height decreases
        this.onDataUpdated();
        // Truncation changes no card width, so no other pass re-reads which rows overflow or which link each ellipsis cuts
        if (changedKeys.has('truncateLongProperties'))
          initializeScrollGradients(this.containerEl);
      })
    );
  }

  /**
   * Run the passes CSS-only plugin setting changes left to the reveal of a hidden pane — the ones bindPluginSettingsListener runs for a shown pane, in its order. Returns whether any change was waiting, so the view's reveal branch follows with the underfill check the change's no-op pass would have run.
   *
   * Called only where no forced full render replays at the reveal: that render re-measures every card itself.
   */
  protected flushRevealCssChanges(): boolean {
    const changedKeys = this.pendingRevealCssChanges;
    if (!changedKeys) return false;
    this.pendingRevealCssChanges = null;
    if (anyChangeIsCssOnly(changedKeys)) this.remeasureTextMetrics();
    if (changedKeys.has('truncateLongProperties'))
      initializeScrollGradients(this.containerEl);
    return true;
  }

  /** Whether this render's only entry change is losing files the vault reported deleted, whatever deleted them — the card menu, the file explorer or sync. Such a render keeps the pane where it was, as a keyboard delete does, rather than returning to the top like a new search. Call before the render commits its mtimes; it consumes the paths it settles. */
  protected takeDeletionOnlyChange(allEntries: readonly BasesEntry[]): boolean {
    if (this.deletedPaths.size === 0) return false;
    const previous = this.renderState.lastMtimes;
    // A path the view never showed explains nothing here
    for (const path of this.deletedPaths) {
      if (!previous.has(path)) this.deletedPaths.delete(path);
    }
    const present = new Set<string>();
    let onlyDeletions = true;
    for (const entry of allEntries) {
      // An entry the last render lacked is an addition, which no delete explains
      if (!previous.has(entry.file.path)) onlyDeletions = false;
      present.add(entry.file.path);
    }
    let removed = false;
    for (const path of previous.keys()) {
      if (present.has(path)) continue;
      removed = true;
      if (this.deletedPaths.has(path)) this.deletedPaths.delete(path);
      else onlyDeletions = false;
    }
    return removed && onlyDeletions;
  }

  /**
   * Re-clip the container's poster cards after a change that moves title or
   * subtitle text metrics without changing card DOM.
   *
   * `.card-title` inherits its font family, so a theme switch re-metrics the
   * text with no body class change, no plugin stylesheet mutation and no card
   * resize unless the line count changed — nothing else would re-clip.
   */
  protected reclipPostersForTextMetrics(): void {
    this.runPosterReclipPass();
    // Once more when the fonts settle. `css-change` fires synchronously on the
    // settings write, but a @font-face file loads after it, and the reflow that
    // follows changes text metrics without changing card dimensions — so no card
    // observer fires and the clip stays computed against the fallback face.
    // `ready` is undefined on a closed popout's document (odkb/electron-popout-quirks.md).
    void this.containerEl?.ownerDocument.fonts?.ready?.then(() => {
      this.runPosterReclipPass();
    });
  }

  /**
   * Re-clamp text previews and re-clip posters after a CSS-only display setting change.
   *
   * A hyphenation or indicator change moves text inside an unchanged card box, so the card size observer never fires and posters stay clipped against the old metrics. Clamp first: it rewrites a poster's paragraph budget, which the clip reads.
   */
  protected remeasureTextMetrics(): void {
    initializeTextPreviewClamp(this.containerEl);
    this.runPosterReclipPass();
  }

  /** Size a content-hidden card to keep its layout height: contain-intrinsic-height sizes the content box, so the card's own vertical padding comes off. The one writer of that height, for the hidden-zone pass, a CSS padding change and a Masonry relayout alike. */
  protected writeHiddenCardHeight(
    el: HTMLElement,
    layoutHeight: number,
    verticalPadding: number
  ): void {
    el.style.setProperty(
      'contain-intrinsic-height',
      `${Math.max(0, layoutHeight - verticalPadding)}px`
    );
  }

  /** Re-size every card hidden right now from `verticalPadding`, one read of the new padding serving them all — the hidden-zone pass sizes a card only as it hides it. */
  protected resizeContentHiddenCards(verticalPadding: number): void {
    for (const item of this.virtualItems) {
      if (!item.el?.classList.contains(CONTENT_HIDDEN_CLASS)) continue;
      this.writeHiddenCardHeight(item.el, item.height, verticalPadding);
    }
  }

  /** Lift content-hidden off `el`: the class and the height writeHiddenCardHeight gave it, which never part. A card about to unmount or be measured needs this half alone; one staying on screen goes through unhideCard. */
  protected clearContentHidden(el: HTMLElement): void {
    el.classList.remove(CONTENT_HIDDEN_CLASS);
    el.style.removeProperty('contain-intrinsic-height');
  }

  /** Show `el` and queue in `revealed` every pass that skipped it while content-hidden, for catchUpResponsiveClasses and catchUpRevealedPasses to redo. Both views' scroll syncs run this for each card they reveal, on every scroll frame, so it reads no layout: each record is a set lookup. */
  protected unhideCard(el: HTMLElement, revealed: RevealCatchUp): void {
    this.clearContentHidden(el);
    // Gradient passes that ran while the card was hidden skipped its rows
    if (hasStaleScrollGradients(el)) revealed.gradients.push(el);
    // The card size observer could not decide its classes while it was hidden (a thumbnail it never read), and a reveal need not resize it for that observer to deliver again
    if (hasStaleResponsiveClasses(el)) revealed.responsive.push(el);
    // A poster clip that ran while the card was hidden skipped it, and a reveal need not resize it for the card size observer to clip it
    if (hasStalePosterClip(el)) revealed.posterClips.push(el);
    // A text preview clamp that ran while the card was hidden skipped its paragraphs, and a reveal runs no clamp of its own
    if (hasStaleTextPreviewClamp(el)) revealed.clamps.push(el);
  }

  /** The first catch-up after unhideCard: re-sync the recorded cards' responsive classes, adding each card whose classes changed to the gradient catch-up, since a compact toggle stacks or unstacks its pairs and so changes their field widths. */
  protected catchUpResponsiveClasses(
    revealed: RevealCatchUp,
    compactBreakpoint: number
  ): void {
    if (revealed.responsive.length === 0) return;
    for (const el of syncResponsiveClasses(
      revealed.responsive,
      compactBreakpoint
    )) {
      if (!revealed.gradients.includes(el)) revealed.gradients.push(el);
    }
  }

  /** The last catch-ups after unhideCard, in this order: the text preview clamp, then the row fades, then the poster clip, only on cards still clippable, since the view may have left static mode while they were hidden. The clamp goes first, as remeasureTextMetrics orders it: it rewrites a poster's paragraph budget, which the clip reads. */
  protected catchUpRevealedPasses(revealed: RevealCatchUp): void {
    if (revealed.clamps.length > 0) {
      initializeTextPreviewClampForCards(revealed.clamps);
    }
    if (revealed.gradients.length > 0) {
      initializeScrollGradientsForCards(revealed.gradients);
    }
    if (revealed.posterClips.length === 0) return;
    const clippable = revealed.posterClips.filter(isClippablePosterCard);
    if (clippable.length > 0) clipPosterStaticOverflowBatch(clippable);
  }

  /** One clip pass over the container's poster cards. */
  private runPosterReclipPass(): void {
    // Runs on every css-change and again after fonts settle, and only poster cards ever clip — the format is per view, so any other one has nothing to scan.
    if (this.lastRenderedSettings?.imageFormat !== 'poster') return;
    if (!this.containerEl?.isConnected) return;
    const cards = [
      ...this.containerEl.querySelectorAll<HTMLElement>(
        '.card.image-format-poster'
      ),
    ];
    if (cards.length === 0) return;

    // Both halves of the per-card test are per-view facts, read once rather than as two closest() walks per card: poster-static sits on the container itself, and .dynamic-views-grid is an ancestor of every Grid card and of no Masonry one.
    const isStatic = this.containerEl.classList.contains('poster-static');
    const isGrid = this.viewKind === 'grid';
    const clippableCards = cards.filter((c) =>
      c.classList.contains('has-poster') ? isStatic : isGrid
    );
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);
  }

  /**
   * Whether the pane is hidden — a background tab or a collapsed callout — so that nothing measured in it means anything.
   *
   * Zero height alone is not proof: an empty view releases its min-height (EMPTY_VIEW_CLASS), so a displayed embed with no results measures 0 tall too. Reading that as hidden would strand it — the reveal replay waits on a width change that never comes, so returning results would never render. A hidden pane is 0 wide as well.
   */
  protected isPaneHidden(): boolean {
    if (this.scrollEl.clientHeight > 0) return false;
    return !(
      this.containerEl.classList.contains(EMPTY_VIEW_CLASS) &&
      this.scrollEl.clientWidth > 0
    );
  }

  /**
   * Replay a skipped hidden render once the pane first has a size, for a view with no container observer yet.
   *
   * The container observer is what normally replays pendingHiddenRender, but the full render that the hidden bail skipped is what creates it — so a view whose FIRST update lands hidden, like a base inside a collapsed callout, has nothing else reading the flag and would stay blank after the reveal.
   */
  protected armHiddenRenderReveal(replay: () => void): void {
    if (this.hiddenRenderRevealObserver) return;
    // From the pane's own window: an observer constructed in another window never delivers for a popout's elements.
    const RO = getOwnerWindow(this.scrollEl).ResizeObserver;
    const observer = new RO((entries) => {
      const rect = entries[0]?.contentRect;
      // A non-zero content box implies a non-zero clientHeight, so the replay cannot land in the hidden bail and re-arm.
      if (!rect || rect.width === 0 || rect.height === 0) return;
      this.teardownHiddenRenderReveal();
      if (this.pendingHiddenRender) replay();
    });
    observer.observe(this.scrollEl);
    this.hiddenRenderRevealObserver = observer;
  }

  /** Drop the one-shot reveal watch. A no-op when none is armed. */
  protected teardownHiddenRenderReveal(): void {
    this.hiddenRenderRevealObserver?.disconnect();
    this.hiddenRenderRevealObserver = null;
  }

  /**
   * Replay a render skipped while the pane was hidden. The throttle stamp is cleared, or the replay would be rejected as a duplicate of the update that bailed.
   *
   * Forced to a full render only when the pane shows no laid-out cards to keep: none yet, as when the first update landed hidden, or a width other than the one they were laid out at (`keepsLayout` false). Otherwise processDataUpdate() chooses the path itself, so an update that changed nothing while the pane was hidden — a duplicate notify, a `.base` save for another view, a template save — returns at the reveal without rebuilding every card. A forced full render re-measures every card, so it drops the CSS-only re-measures left to the reveal; the other path runs them first. Each view's caller flushes the property images that settled while hidden.
   */
  protected replayHiddenRender(keepsLayout: boolean): void {
    this.pendingHiddenRender = false;
    this.lastDataUpdateTime.value = 0;
    if (keepsLayout && this.virtualItems.length > 0) {
      this.flushRevealCssChanges();
    } else {
      this.pendingRevealCssChanges = null;
      this.invalidateRender();
    }
    this.onDataUpdated();
  }

  /** Replay an update that waited — on a batch holding isLoading or a surgical expand's load, which call this when they settle or bail, or on a pending full render, which calls it once it has drawn or stopped. Returns whether it replayed: the replay runs a microtask late and ends in its own fill check, so a caller skips any fill check of its own in this task, which would start a batch against cards drawn under the old fold set or result. */
  protected consumePendingDataUpdate(): boolean {
    if (this.pendingDataUpdate) {
      this.pendingDataUpdate = false;
      // Reset the throttle so the replay is not rejected as a duplicate
      this.lastDataUpdateTime.value = 0;
      this.onDataUpdated();
      return true;
    }
    return false;
  }

  /** Handle view moving to a different document (popout window) */
  protected handleDocumentChange(): void {
    this.teardownObservers();

    // A ResizeObserver constructed in the previous window stops delivering
    // silently, so the fade and the pane watch are rebuilt from the new document
    // on the next render.
    this.teardownEmbedScrollFade();
    this.teardownEmbedPaneObserver();
    // Same for the reveal watch: the update that follows every document change re-arms it from the new window if the pane is still hidden.
    this.teardownHiddenRenderReveal();

    // Rebind keydown listener to the new document (was on old document)
    this.keyboardNav?.reattach();
    this.attachScrollKeyWatch();
    this.selectionScoping?.reattach();

    // Force processDataUpdate to fall through to a full render, which recreates
    // observers in the new window context. Without this the renderHash early
    // return prevents observer recreation — Grid loses infinite scroll and card
    // resize detection, Masonry keeps stale inline positions from the old width.
    this.invalidateRender();
  }

  /**
   * Show the end-of-view line once `displayedCount` — the view's own count of displayed cards — reaches every entry, never at 0 results. The one place both views test for it.
   *
   * A full render calls this before it restores scroll, not a frame later: the rebuild dropped the old line, and restoring at the bottom edge against content short by its height clamps scrollTop a line up for good.
   */
  protected showEndIndicatorIfComplete(displayedCount: number): void {
    if (displayedCount >= this.totalEntries && this.totalEntries > 0) {
      this.showEndIndicator();
    }
  }

  /** Show end-of-content indicator (standalone .base files only) */
  private showEndIndicator(): void {
    if (this.isEmbedded) return;
    // Guard against disconnected container (RAF callback after view destroyed)
    if (!this.containerEl?.isConnected) return;
    // Avoid duplicates. The line is always the container's own child, so its parent says whether it is still shown.
    if (this.endIndicatorEl?.parentElement === this.containerEl) return;
    this.endIndicatorEl = this.containerEl.createDiv(
      'dynamic-views-end-indicator'
    );
  }

  /** Take the end-of-view line down — for a batch that finds a newer render began while it loaded. */
  protected removeEndIndicator(): void {
    this.endIndicatorEl?.remove();
    this.endIndicatorEl = null;
  }

  /** Mark whether the render just completed displayed any card. Written by every full render, so the class also clears the moment results return. */
  protected syncEmptyState(isEmpty: boolean): void {
    this.containerEl.toggleClass(EMPTY_VIEW_CLASS, isEmpty);
  }

  /** Lets pictures already on screen keep showing through a full render that rebuilds their cards: their rebuilt img would otherwise sit at opacity 0 until its load event and two frames, flashing the placeholder (measured 2–4 frames). Under the class handleImageLoad marks a memory-cached picture ready in the render task; one still loading when the class lifts two frames out fades in as usual. Marks the view's own container, not the leaf content: a note can hold several bases, and the container dies with the view, so a torn-down embed cannot leave the class behind. A first render has no cards yet and keeps the fade. Call before the container is emptied: it reads the cards about to be removed. */
  protected skipImageFadeForRedraw(): void {
    if (!this.containerEl.querySelector('.card')) return;
    const containerEl = this.containerEl;
    containerEl.classList.add(REDRAW_NO_FADE_CLASS);
    afterTwoFrames(getOwnerWindow(containerEl), () =>
      containerEl.classList.remove(REDRAW_NO_FADE_CLASS)
    );
  }

  /** The container's inline text preview line count, diffed around applyCssOnlySettings so the per-paragraph clamp — a walk over every text preview in the view — runs only when that count actually moved. Read off inline style, as applyCssOnlySettings writes it there, so no layout flush is forced. */
  protected readTextPreviewLines(): string {
    return this.containerEl.style.getPropertyValue(TEXT_PREVIEW_LINES_VAR);
  }

  /** The CSS fast path both views' onDataUpdated() run: apply the CSS-only settings at once, bypassing the render throttle, then run the follow-up pass a changed write needs, since no render follows a CSS-only change to run it. */
  protected applyCssFastPath(): void {
    const textPreviewLinesBefore = this.readTextPreviewLines();
    applyCssOnlySettings(
      this.config,
      this.containerEl,
      this.readSettingsTemplate()
    );
    // Re-measure per-paragraph clamps after a CSS-only line count change (previews split into paragraphs only) — the one write on this fast path they read, so any other update skips the walk over every text preview.
    if (this.readTextPreviewLines() !== textPreviewLinesBefore) {
      initializeTextPreviewClamp(this.containerEl);
    }
  }

  /**
   * Settings a genuinely new view renders with before its config carries them, or undefined for an existing view — whose choices are already in its config and must not be overridden by the template.
   *
   * Reads the in-memory config rather than the `.base` file: a new Bases view is
   * always created as `type: table`, and the user's switch to Grid or Masonry
   * reaches disk only after Obsidian's save debounce — a file-based read would
   * still see `table` and skip the view until then. Measured at 2058ms of
   * titleless cards, `file.name` rendering as a property row.
   *
   * Normally a no-op: repairConfig() has already written the template and the title seed into the config before the settings read. It covers a config repairConfig() has not reached yet — a group expansion between a config swap and the next update, for instance. Template spread last — a template that names a title must win over the seed.
   */
  protected newViewTemplateOverrides(): Partial<ViewDefaults> | undefined {
    return newViewOverridesFor(
      this.config,
      this.viewKind,
      this.plugin?.persistenceManager
    );
  }

  /** This view's layout's saved default settings, which a color setting on Property paints the cards its property leaves uncolored with. One read for the fast path, the full render and the template listener, so they cannot paint different fallbacks. */
  protected readSettingsTemplate(): SettingsTemplate | undefined {
    return this.plugin?.persistenceManager.getSettingsTemplate(this.viewKind);
  }

  /** Settings for the current render — the render path's ordinary way to read settings, with new-view template overrides applied and property names normalized in place, since downstream code uses pre-normalized values. */
  protected readCurrentSettings(): ResolvedSettings {
    const settings = readBasesSettings(
      this.config,
      // Defaults for a render already under way when the plugin was disabled — the view is rebuilt on re-enable
      this.plugin?.persistenceManager.getPluginSettings() ?? PLUGIN_SETTINGS,
      this.viewKind,
      {
        previousSettings: this.staleConfigFallback(),
        templateOverrides: this.newViewTemplateOverrides(),
      }
    );
    const { displayToSyntax, syntaxToDisplay } = buildPropertyNameMaps(
      this.config,
      this.allProperties
    );
    normalizeSettingsPropertyNames(
      this.app,
      settings,
      displayToSyntax,
      syntaxToDisplay
    );
    // Runs here rather than inside readBasesSettings: a bare and a qualified
    // spelling of the same property compare unequal as raw strings, so
    // de-duplicating before normalization let both survive and print twice.
    claimTextRoles(settings);
    return settings;
  }

  /** Record the settings an update just resolved, at its start and before its change detection, paired with the config they came from — an unpaired assignment would silently restore the cross-view leak staleConfigFallback exists to prevent. */
  protected recordRenderedSettings(settings: ResolvedSettings): void {
    this.lastRenderedSettings = settings;
    this.lastRenderedConfig = this.config;
  }

  /** Previous settings to hand `readBasesSettings` as its stale-config fallback, or undefined when the last render belonged to a different view.
   *  The fallback exists because Obsidian fires duplicate `onDataUpdated()` calls whose config reads come back empty, and `getValidEnum` cannot tell those from a view that legitimately omits the key. Switching views inside one base reuses this instance and swaps `config` to a different view, so its omitted keys must resolve to their defaults instead of inheriting the view just left — otherwise a thumbnail view opened after a backdrop view keeps rendering backdrops until the base is reopened. */
  protected staleConfigFallback(): ResolvedSettings | undefined {
    // Config identity is the sole discriminator: `controller.query.views` holds one distinct config object per view and `controller.view.config` is one of them — verified live — so a view switch always swaps identity, standalone and embedded alike. Identity is stable across repeat updates within a view, measured across direct duplicate calls, config.set round trips and body-class changes.
    if (this.lastRenderedConfig !== this.config) return undefined;
    return this.lastRenderedSettings ?? undefined;
  }

  setEphemeralState(state: Record<string, unknown>): void {
    if (!state || typeof state !== 'object' || !('scroll' in state)) return;
    const s = state.scroll as Record<string, unknown>;
    if (!s || typeof s !== 'object') return;
    if ('anchorPath' in s && typeof s.anchorPath === 'string') {
      if (
        typeof s.anchorOffset !== 'number' ||
        typeof s.anchorIndex !== 'number' ||
        typeof s.columns !== 'number' ||
        typeof s.count !== 'number' ||
        typeof s.height !== 'number'
      )
        return;
      // Copy before pruning — `s` belongs to the caller
      const scrollState = { ...(s as unknown as AnchorScrollState) };
      // Drop only a malformed profile; the anchor itself is still usable.
      // Grid never writes one, so the prune is a no-op there.
      if (!isMountEstimateProfile(scrollState.estimate)) {
        delete scrollState.estimate;
      }
      this.scrollRestoreState = { ...scrollState };
      this.deferredMountState = { ...scrollState };
      return;
    }
    if (
      typeof s.top === 'number' &&
      typeof s.count === 'number' &&
      typeof s.height === 'number'
    ) {
      const legacy = s as unknown as LegacyScrollState;
      this.scrollRestoreState = { ...legacy };
      this.deferredMountState = { ...legacy };
    }
  }
}
