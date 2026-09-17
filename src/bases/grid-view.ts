/**
 * Bases Grid View
 * Primary implementation using Bases API
 */

import type { BasesViewConfig, BasesAllOptions, TFile } from 'obsidian';
import { BasesEntry, Events, Platform, QueryController } from 'obsidian';
import { CardData } from '../core/card-data';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';
import { getBasesEmbedWrapper } from '../utils/bases-embed';
import {
  basesEntryToCardData,
  transformBasesEntries,
} from '../core/data-transform';
import { getBasesViewOptions } from '../core/settings-schema';
import {
  getCardSpacing,
  getCompactBreakpoint,
  clearStyleSettingsCache,
  getStyleSettingsLayoutHash,
} from '../utils/style-settings';
import { SEEDED_TITLE_PROPERTY, PLUGIN_SETTINGS_CHANGE } from '../constants';
import {
  computeRenderHashes,
  detectEntryChanges,
  commitMtimes,
  scheduleLateConfigRechecks,
  applyCustomClasses,
} from './change-detection';
import { CardViewShared } from './card-view-shared';
import {
  initializeScrollGradients,
  initializeScrollGradientsForCards,
} from '../core/scroll-gradient';
import { clipPosterStaticOverflowBatch } from '../core/poster';
import { measureSubtitleContinuationForCards } from '../core/subtitle-continuation';
import {
  evictWidthCacheForFile,
  resetPersistentWidthCache,
} from '../core/property-measure';
import {
  SharedCardRenderer,
  syncResponsiveClasses,
  applyViewContainerStyles,
  clearViewContainerStyles,
  applyCssOnlySettings,
  IMAGE_ASPECT_RATIO_VAR,
  type CardHandle,
} from './shared-renderer';
import {
  PANE_MULTIPLIER,
  ROWS_PER_COLUMN,
  MAX_BATCH_SIZE,
  SCROLL_THROTTLE_MS,
  MOUNT_REMEASURE_MS,
  MOMENTUM_GUARD_MS,
  HIDDEN_BUFFER_MULTIPLIER,
  TRIM_COVER_BARS_MASONRY,
  TRIM_COVER_BARS_NONE,
  TRIM_POSTER_BARS_MASONRY,
  TRIM_POSTER_BARS_NONE,
  computeHoverScale,
  DIRECTION_ACCUM_THRESHOLD,
  HIGH_VELOCITY_THRESHOLD,
  GRID_ROW_BUDGET,
  SCROLL_IDLE_SYNC_MS,
  DEFERRED_MOUNT_THRESHOLD,
  FALLBACK_PANE_HEIGHT,
  EPHEMERAL_OVERFETCH,
} from '../core/constants';
import {
  setupBasesSwipePrevention,
  setupIndicatorRestoreTriggers,
  getStyleSettingsHash,
  getSortMethod,
  loadContentForEntries,
  processGroups,
  renderGroupHeader,
  hasGroupBy,
  serializeGroupKey,
  setGroupKeyDataset,
  UNDEFINED_GROUP_KEY_SENTINEL,
  cleanUpBaseFile,
  getViewNameFromId,
  viewIdNamePart,
  shouldProcessDataUpdate,
  scrollToGroupIndex,
} from './utils';
import {
  holdsFocus,
  initializeContainerFocus,
  setupHoverKeyboardNavigation,
  type VirtualCardRect,
} from '../core/keyboard-nav';
import { setupSelectionScoping } from '../core/text-selection';
import { ScrollPreservation, getLeafProps } from '../core/scroll-preservation';
import type {
  ResolvedSettings,
  ContentCache,
  LastGroupState,
  ScrollThrottleState,
  SortState,
  FocusState,
  AnchorScrollState,
} from '../types';
import {
  VirtualItem,
  measureScalableHeight,
  estimateUnmountedHeight,
  getScrollAnchor,
  getAnchorTop,
  type ScrollAnchor,
} from '../core/virtual-scroll';
import {
  initializeTextPreviewClamp,
  initializeTextPreviewClampForCards,
} from '../core/text-preview-dom';
import { CONTENT_HIDDEN_CLASS } from '../core/content-visibility';

export const GRID_VIEW_TYPE = 'dynamic-views-grid';

function setHoverScaleForCards(cards: HTMLElement[]): void {
  if (cards.length === 0) return;
  const scaleX = computeHoverScale(cards[0].offsetWidth);
  const heights = cards.map((c) => c.offsetHeight);
  for (let i = 0; i < cards.length; i++) {
    if (heights[i] > 0) {
      cards[i].style.setProperty('--hover-scale-x', scaleX);
      cards[i].style.setProperty(
        '--hover-scale-y',
        computeHoverScale(heights[i])
      );
    }
  }
}

export class DynamicViewsGridView extends CardViewShared {
  // #region State & field declarations
  readonly type = GRID_VIEW_TYPE;
  protected readonly viewKind = 'grid' as const;
  private leafId: string;
  /** Read per access, not cached: a popout can sit on a differently-scaled monitor */
  private get devicePixelRatio(): number {
    return getOwnerWindow(this.containerEl).devicePixelRatio;
  }
  private _collapsedGroupsLoaded = false;
  /** The view name the in-memory folds were loaded for — null until the first load. */
  private _collapsedGroupsViewName: string | null = null;
  private scrollPreservation: ScrollPreservation | null = null;
  private cardRenderer: SharedCardRenderer;

  // Consolidated state objects (shared patterns with masonry-view)
  private contentCache: ContentCache = {
    textPreviews: new WeakMap(),
    images: new WeakMap(),
  };
  private lastGroup: LastGroupState = { key: undefined, container: null };
  private scrollThrottle: ScrollThrottleState = {
    listener: null,
    timeoutId: null,
  };
  private sortState: SortState = {
    isShuffled: false,
    order: [],
    lastMethod: null,
  };
  private focusState: FocusState = { cardIndex: 0, hoveredEl: null };
  private focusCleanup: (() => void) | null = null;

  // Public accessors for sortState (used by randomize.ts)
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
  }
  get viewScrollEl(): HTMLElement {
    return this.scrollEl;
  }
  /** Set by toggleShuffleActiveView before it triggers a re-render. `groupIndex: null`
   *  means scroll to the very top; a number means align that group section with the pane
   *  top. Consumed and cleared by the render the shuffle triggers. */
  pendingShuffleScroll: { groupIndex: number | null } | null = null;

  // Grid-specific state
  private updateLayoutRef: { current: (() => void) | null } = { current: null };
  private virtualItemCount: number = 50;
  private isLoading: boolean = false;
  /** Data update arrived while a batch held isLoading — replayed when the batch settles or bails. */
  private pendingDataUpdate = false;
  private resizeObserver: ResizeObserver | null = null;
  private observerWindow: OwnerWindow | null = null;
  private get win(): OwnerWindow {
    return this.observerWindow ?? window;
  }
  private currentCardSize: number = 400;
  private currentMinColumns: number = 1;
  private feedContainerRef: { current: HTMLElement | null } = { current: null };
  private previousVirtualItemCount: number = 0;
  private isUpdatingColumns: boolean = false;
  private lastColumnCount: number = 0;
  private resizeRafId: number | null = null;
  private lastObservedWidth: number = 0;
  /** Last width the pane actually had — lastObservedWidth is zeroed by every hide, so it cannot tell a restore from a real resize. */
  private lastNonZeroObservedWidth: number = 0;
  private hasBatchAppended: boolean = false;
  private lastDataUpdateTime = { value: 0 };
  private trailingUpdate: {
    timeoutId: number | null;
    callback: (() => void) | null;
    isTrailing?: boolean;
  } = {
    timeoutId: null,
    callback: null,
  };

  // Virtual scroll state
  private virtualItems: VirtualItem[] = [];
  private virtualItemsByGroup = new Map<string | undefined, VirtualItem[]>();
  private groupContainers = new Map<string | undefined, HTMLElement>();
  private placeholderEls = new Map<VirtualItem, HTMLElement>();
  private cachedGroupOffsets = new Map<string | undefined, number>();
  private groupOffsetsDirty = true;
  private hasUserScrolled = false;
  private compensatingScrollCount = 0;
  private committedRow: {
    groupKey: string | undefined;
    rowStart: number;
    reverse: boolean;
  } | null = null;
  // Scroll direction + velocity tracking (Phase 1 committed-row ordering)
  private lastSyncScrollTop = 0;
  private lastSyncTime = 0;
  private hasCommittedAnyRow = false;
  private jumpPending = false;
  private scrollingDown = true;
  private scrollDirectionAccum = 0;
  private isLayoutBusy = false;

  private virtualScrollRafId: number | null = null;
  private cardResizeObserver: ResizeObserver | null = null;
  private cardResizeRafId: number | null = null;
  private cardResizeDirty = false;
  private mountRemeasureTimeout: number | null = null;
  private isMountRemeasuring = false;
  private frameMountCount: number = 0;
  private newlyMountedEls: HTMLElement[] = [];
  private lastMeasuredCardWidth = 0;
  private cardVerticalPadding: number | null = null;
  // WebKit momentum mitigation state (all gated on this.measureLane)
  private measureLane: HTMLElement | null = null;
  /** Estimated card height from ephemeral scroll state — used for deferred mount layout */
  private ephemeralEstimatedHeight: number | null = null;
  private scrollMountLockedEls = new Set<HTMLElement>();
  private scrollIdleTimeout: number | null = null;
  private scrollIdleSyncId: number | null = null;
  private touchActive = true;
  private lastTouchEndTime = 0;
  private touchAbort: AbortController | null = null;

  // #endregion State & field declarations
  // #region Group collapse/expand
  /** Toggle collapse state for a group and persist */
  private toggleGroupCollapse(
    collapseKey: string,
    headerEl: HTMLElement
  ): void {
    const wasCollapsed = this.applyGroupCollapseToggle(collapseKey, headerEl);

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
    } else {
      // Collapsing: destroy cards, then scroll header to pane top — all
      // synchronous so no paint occurs between emptying the group and adjusting
      // scroll (prevents flicker). Empty first so the measurement reflects
      // the final layout (group content removed).
      if (groupEl) groupEl.empty();

      // Find matching groupKey for VirtualItem cleanup
      let matchingGroupKey: string | undefined;
      let foundGroup = false;
      for (const k of this.groupContainers.keys()) {
        if (this.getCollapseKey(k) === collapseKey) {
          matchingGroupKey = k;
          foundGroup = true;
          break;
        }
      }
      if (foundGroup) {
        // Cleanup VirtualItems for collapsed group
        for (const item of this.virtualItems) {
          if (item.groupKey === matchingGroupKey) {
            if (item.el) {
              item.handle?.cleanup();
              this.cardResizeObserver?.unobserve(item.el);
              if (this.focusState.hoveredEl === item.el)
                this.focusState.hoveredEl = null;
            }
            const placeholder = this.placeholderEls.get(item);
            if (placeholder) {
              placeholder.remove();
              this.placeholderEls.delete(item);
            }
          }
        }

        // Remove from virtualItemsByGroup and rebuild order
        this.virtualItemsByGroup.delete(matchingGroupKey);
        this.rebuildVirtualItemsOrder();
        this.groupContainers.delete(matchingGroupKey);
        this.rebuildGroupIndex();
        this.recalculateTotalEntries();
        this.virtualItemCount = this.virtualItems.length;
        this.previousVirtualItemCount = this.virtualItemCount;

        // Refresh offsets — later groups moved up
        this.refreshGroupOffsets();
      }

      this.renderState.lastRenderHash = '';
      const headerTop = headerEl.getBoundingClientRect().top;
      const scrollTop = this.scrollEl.getBoundingClientRect().top;
      // Only scroll when the heading has been scrolled past — collapsing a group
      // from below its heading would otherwise leave the pane mid-nowhere.
      if (headerTop < scrollTop) {
        this.scrollEl.scrollTop += headerTop - scrollTop;
      }
      // Trigger scroll check — collapsing reduces height, may need to load more
      this.scrollEl.dispatchEvent(new Event('scroll'));
    }
  }

  /** Populate a single group's cards without re-rendering the entire view */
  private async expandGroup(
    collapseKey: string,
    groupEl: HTMLElement
  ): Promise<void> {
    if (!this.data) return;
    const currentVersion = this.renderState.version;

    // Find the matching group in data
    const group = this.data.groupedData.find((g) => {
      const gk = g.hasKey() ? serializeGroupKey(g.key) : undefined;
      return this.getCollapseKey(gk) === collapseKey;
    });
    if (!group) return;

    const settings = this.readNormalizedSettings();

    const sortMethod = getSortMethod(this.config);

    // processGroups for shuffle-stable ordering
    const processed = processGroups(
      [group],
      this.sortState.isShuffled,
      this.sortState.order
    );
    const entries = processed[0]?.entries ?? [];
    if (entries.length === 0) return;

    // Load content (cache-hit no-op for already-loaded entries)
    await loadContentForEntries(
      entries,
      settings,
      this.app,
      this.contentCache.textPreviews,
      this.contentCache.images,
      this.devicePixelRatio
    );

    // Bail if a new render started during content loading
    if (this.renderState.version !== currentVersion) return;

    const cards = transformBasesEntries(
      this.app,
      entries,
      settings,
      sortMethod,
      false,
      this.config.getOrder(),
      this.contentCache.textPreviews,
      this.contentCache.images
    );

    // Data-derived start index: sum entry counts of preceding non-collapsed
    // groups. A DOM walk counts only MOUNTED cards, so virtual scroll made the
    // index drift; the data count is stable regardless of what is mounted.
    let precedingEntries = 0;
    for (const g of this.data.groupedData) {
      const gk = g.hasKey() ? serializeGroupKey(g.key) : undefined;
      if (this.getCollapseKey(gk) === collapseKey) break;
      if (!this.collapsedGroups.has(this.getCollapseKey(gk))) {
        precedingEntries += g.entries.length;
      }
    }
    // Clamp: a budget-truncated preceding group renders fewer cards than its data count
    const startIndex = Math.min(precedingEntries, this.virtualItems.length);

    this.isLayoutBusy = true;

    try {
      const groupKey =
        collapseKey === UNDEFINED_GROUP_KEY_SENTINEL ? undefined : collapseKey;
      const newItems: VirtualItem[] = [];

      for (let i = 0; i < cards.length; i++) {
        const handle = this.renderCard(
          groupEl,
          cards[i],
          entries[i],
          startIndex + i,
          settings
        );
        const item = this.createVirtualItem(
          0,
          cards[i],
          entries[i],
          groupKey,
          handle
        );
        newItems.push(item);
        this.cardResizeObserver?.observe(handle.el);
      }

      this.groupContainers.set(groupKey, groupEl);
      this.virtualItemsByGroup.set(groupKey, newItems);
      this.rebuildVirtualItemsOrder(); // Splice in DOM order
      this.rebuildGroupIndex(); // Refresh cached item.index values
      this.recalculateTotalEntries();
      this.virtualItemCount = this.virtualItems.length;
      this.previousVirtualItemCount = this.virtualItemCount;

      // Post-render hooks scoped to this group
      const groupCards = Array.from(
        groupEl.querySelectorAll<HTMLElement>('.card')
      );
      syncResponsiveClasses(groupCards);
      measureSubtitleContinuationForCards(groupCards);
      initializeScrollGradients(groupEl);
      initializeTextPreviewClamp(groupEl);
      setHoverScaleForCards(groupCards);

      // Measure new card positions
      for (const item of newItems) {
        if (item.el && item.height === 0) {
          this.cacheCardVerticalPadding(item.el);
          const groupContainer = this.groupContainers.get(item.groupKey);
          item.y = item.el.offsetTop - (groupContainer?.offsetTop ?? 0);
          item.x = item.el.offsetLeft - (groupContainer?.offsetLeft ?? 0);
          item.height = item.el.offsetHeight;
          item.width = item.el.offsetWidth;
          item.measuredHeight = item.height;
          item.measuredAtWidth = item.width;
          item.scalableHeight = measureScalableHeight(item.el);
          item.fixedHeight = item.measuredHeight - item.scalableHeight;
        }
      }
      this.refreshGroupOffsets();
    } finally {
      // Clear in finally so a render throw cannot strand the flag — a stuck
      // isLayoutBusy blocks every future virtual-scroll sync
      this.isLayoutBusy = false;
    }
    // Immediate cull: expanding a large group can dump many cards into DOM
    if (this.hasUserScrolled) this.syncVirtualScroll();

    // Invalidate render hash so next onDataUpdated() doesn't skip
    this.renderState.lastRenderHash = '';
  }

  /** Whether this view has grouped data */
  public get isGrouped(): boolean {
    return hasGroupBy(this.config) && (this.data?.groupedData?.length ?? 0) > 0;
  }

  // #endregion Group collapse/expand
  // #region Batch sizing
  /** Calculate batch size based on current column count */
  private getBatchSize(settings: ResolvedSettings): number {
    // Use getBoundingClientRect for actual rendered width (clientWidth rounds fractional pixels)
    const containerWidth = Math.floor(
      this.containerEl.getBoundingClientRect().width
    );
    const minColumns = settings.minimumColumns;
    const gap = getCardSpacing(this.containerEl);
    const cardSize = settings.cardSize;

    if (containerWidth === 0) {
      // Fallback when container not yet laid out — caller guards via isLoading/scroll threshold
      return MAX_BATCH_SIZE;
    }

    const calculatedColumns = Math.floor(
      (containerWidth + gap) / (cardSize + gap)
    );
    const columns = Math.max(minColumns, calculatedColumns);
    const rawCount = columns * ROWS_PER_COLUMN;
    return Math.min(rawCount, MAX_BATCH_SIZE);
  }

  /** Calculate initial card count based on container dimensions */
  private calculateInitialCount(settings: ResolvedSettings): number {
    return this.getBatchSize(settings);
  }

  /** Calculate grid column count based on container width and card size */
  private calculateColumnCount(): number {
    // Use getBoundingClientRect for actual rendered width (clientWidth rounds fractional pixels)
    const containerWidth = Math.floor(
      this.containerEl.getBoundingClientRect().width
    );
    const cardSize = this.currentCardSize;
    const minColumns = this.currentMinColumns;
    const gap = getCardSpacing(this.containerEl);
    return Math.max(
      minColumns,
      Math.floor((containerWidth + gap) / (cardSize + gap))
    );
  }
  // #endregion Batch sizing
  // #region Lifecycle
  constructor(controller: QueryController, scrollEl: HTMLElement) {
    super(controller);
    // Note: this.config is undefined in constructor (assigned later by QueryController.update())
    // Template defaults are applied via schema defaults in getBasesViewOptions()

    // Store scroll parent reference
    this.scrollEl = scrollEl;
    this.isEmbedded = !!getBasesEmbedWrapper(scrollEl);
    // Find leaf by matching container (getLeaf() creates new leaf if pinned, activeLeaf is deprecated)
    this.leafId = '';
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view?.containerEl?.contains(scrollEl)) {
        this.leafId = getLeafProps(leaf).id ?? '';
      }
    });

    // Create container inside scroll parent
    this.containerEl = scrollEl.createDiv({
      cls: 'dynamic-views dynamic-views-bases-container',
    });

    // Initialize shared card renderer
    this.cardRenderer = new SharedCardRenderer(
      this.app,
      this.plugin,
      this.updateLayoutRef
    );

    // Get plugin settings for feature flags
    const pluginSettings = this.plugin.persistenceManager.getPluginSettings();

    // Placeholder - calculated dynamically on first render
    this.virtualItemCount = 0;

    // Setup swipe prevention on mobile if enabled
    setupBasesSwipePrevention(this.containerEl, this.app, pluginSettings);

    // Setup full screen mobile scrolling (deferred — navbar may not exist yet on Android)
    if (Platform.isPhone) this.initFullScreen();

    // Watch for Style Settings and plugin settings changes
    this.bindStyleObserver();
    this.register(() => this.disconnectStyleObserver?.());
    // Obsidian-level font and theme changes reach no Style Settings observer.
    this.bindFontChangeRemeasure();

    // Detect popout move: sync body classes + rebind observer to new document
    this.registerEvent(
      this.app.workspace.on('layout-change', () => {
        const ownerDoc = this.containerEl.ownerDocument;
        if (ownerDoc !== this.currentDoc) {
          this.currentDoc = ownerDoc;
          this.handleDocumentChange(ownerDoc);
          // Re-render to recalculate layout with new window context
          resetPersistentWidthCache();
          this.onDataUpdated();
        }
      })
    );

    // Re-render when plugin settings change from the settings tab
    this.registerEvent(
      (this.app.workspace as Events).on(PLUGIN_SETTINGS_CHANGE, () => {
        const newSettings = this.plugin.persistenceManager.getPluginSettings();
        setupBasesSwipePrevention(this.containerEl, this.app, newSettings);
        if (this.fullScreen) {
          if (newSettings.fullScreen) {
            this.fullScreen.mount();
          } else {
            this.fullScreen.unmount();
          }
        }
        resetPersistentWidthCache();
        this.onDataUpdated();
      })
    );

    // Setup hover-to-start keyboard navigation
    this.keyboardNav = setupHoverKeyboardNavigation(
      () => this.focusState.hoveredEl,
      () => this.feedContainerRef.current,
      (index) => {
        this.focusState.cardIndex = index;
      }
    );
    this.register(this.keyboardNav.cleanup);

    // Confine drag text selection to the card it started in
    this.selectionScoping = setupSelectionScoping(() => this.containerEl);
    this.register(this.selectionScoping.cleanup);

    // Restore a swipe-hidden multi-image indicator on tap-elsewhere / focus loss
    setupIndicatorRestoreTriggers(
      this.containerEl,
      this.app,
      (e) => this.registerEvent(e),
      (c) => this.register(c)
    );

    // Setup scroll preservation (handles tab switching, scroll tracking, reset detection)
    if (this.leafId) {
      this.scrollPreservation = new ScrollPreservation({
        leafId: this.leafId,
        scrollEl: this.scrollEl,
        registerEvent: (e) => this.registerEvent(e),
        register: (c) => this.register(c),
        app: this.app,
      });
    }
  }

  /** Cancel pending RAFs and timeouts, disconnect observers, and clear window reference.
   *  RAFs must be canceled BEFORE nullifying observerWindow — IDs are per-window. */
  protected teardownObservers(): void {
    if (this.virtualScrollRafId !== null) {
      this.win.cancelAnimationFrame(this.virtualScrollRafId);
      this.virtualScrollRafId = null;
    }
    if (this.cardResizeRafId !== null) {
      this.win.cancelAnimationFrame(this.cardResizeRafId);
      this.cardResizeRafId = null;
    }
    if (this.resizeRafId !== null) {
      this.win.cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.cardResizeObserver?.disconnect();
    this.cardResizeObserver = null;
    if (this.mountRemeasureTimeout !== null) {
      window.clearTimeout(this.mountRemeasureTimeout);
      this.mountRemeasureTimeout = null;
    }
    this.observerWindow = null;
  }

  onload(): void {
    super.onload();
  }

  onDataUpdated(): void {
    // Retry full screen init if constructor missed it (Android: navbar not yet in DOM)
    if (Platform.isPhone && !this.fullScreen) this.initFullScreen();

    // Defensive: catch stale document after popout drag-back
    // (layout-change handler may miss the document swap due to timing)
    const ownerDoc = this.containerEl.ownerDocument;
    if (ownerDoc !== this.currentDoc) {
      this.currentDoc = ownerDoc;
      this.handleDocumentChange(ownerDoc);
    }

    // Handle template toggle changes (Obsidian calls onDataUpdated for config changes)
    this.handleTemplateToggleLocal();
    this.normalizeEmbeddedHeightLocal();

    // CSS fast-path: apply CSS-only settings immediately (bypasses throttle)
    const aspectRatioBefore = this.containerEl.style.getPropertyValue(
      IMAGE_ASPECT_RATIO_VAR
    );
    applyCssOnlySettings(this.config, this.containerEl);
    // A RAISED image ratio changes no layout by itself, so nothing would schedule
    // the equalize pass that the new ratio needs. equalizeRowHeights writes
    // --row-cover-aspect-ratio / --row-poster-aspect-ratio as literals, and the
    // height rules take min() of those against the ratio — so the stale row value
    // caps the raise, no reflow follows, and the covers stay frozen until some
    // unrelated geometry change repairs them. Lowering escapes this on its own:
    // min() picks the smaller new value and the resulting reflow re-runs the pass.
    // Grid only — Masonry has no row equalization and tracks the ratio both ways.
    // Read off inline style rather than computed: applyCssOnlySettings writes the
    // variable on this element, and a computed read would force a layout flush on
    // the path built to avoid one.
    if (
      this.containerEl.style.getPropertyValue(IMAGE_ASPECT_RATIO_VAR) !==
      aspectRatioBefore
    ) {
      this.scheduleMountRemeasure();
    }
    // Re-measure per-paragraph clamps after CSS variable change (keep-newlines only)
    initializeTextPreviewClamp(this.containerEl);

    // Delay reading config - Obsidian may fire onDataUpdated before updating config.getOrder()
    // Using queueMicrotask gives Obsidian time to finish updating config state.
    queueMicrotask(() => this.processDataUpdate());
  }

  /** Clear all virtual scroll state for a full re-render. */
  private resetVirtualState(): void {
    this.virtualItems = [];
    this.virtualItemsByGroup.clear();
    this.groupContainers.clear();
    this.placeholderEls.clear();
    this.cachedGroupOffsets.clear();
    this.groupOffsetsDirty = true;
    this.committedRow = null;
    this.hasCommittedAnyRow = false;
    this.jumpPending = false;
    this.scrollingDown = true;
    this.scrollDirectionAccum = 0;
    this.lastSyncScrollTop = 0;
    this.lastSyncTime = 0;
    this.cardVerticalPadding = null;
    this.ephemeralEstimatedHeight = null;
    this.hasUserScrolled = false;
    this.isLayoutBusy = false;
    this.cardResizeDirty = false;
    this.frameMountCount = 0;
    this.newlyMountedEls = [];
    this.scrollMountLockedEls.clear();
    if (this.scrollIdleTimeout !== null) {
      window.clearTimeout(this.scrollIdleTimeout);
      this.scrollIdleTimeout = null;
    }
    if (this.scrollIdleSyncId !== null) {
      window.clearTimeout(this.scrollIdleSyncId);
      this.scrollIdleSyncId = null;
    }
    if (this.virtualScrollRafId !== null) {
      this.win.cancelAnimationFrame(this.virtualScrollRafId);
      this.virtualScrollRafId = null;
    }
    if (this.mountRemeasureTimeout !== null) {
      window.clearTimeout(this.mountRemeasureTimeout);
      this.mountRemeasureTimeout = null;
    }
    if (this.cardResizeRafId !== null) {
      this.win.cancelAnimationFrame(this.cardResizeRafId);
      this.cardResizeRafId = null;
    }
  }
  // #endregion Lifecycle
  // #region Data processing
  /** Internal handler after config has settled */
  private processDataUpdate(): void {
    this.trailingUpdate.isTrailing = false;

    // Set callback for trailing calls (hybrid throttle)
    // Must call onDataUpdated (not processDataUpdate) to include CSS fast-path
    this.trailingUpdate.callback = () => this.onDataUpdated();

    // Throttle: Obsidian fires duplicate onDataUpdated calls with stale config.
    // Hybrid throttle: leading-edge for immediate response, trailing to catch coalesced updates.
    if (
      !shouldProcessDataUpdate(this.lastDataUpdateTime, this.trailingUpdate)
    ) {
      return;
    }

    void (async () => {
      // Only run cleanup on first render or when view is renamed.
      // Skipping on subsequent renders avoids vault.process() racing with
      // Obsidian's debounced config.set() file writes (overwrites pending settings).
      const viewName = this.config?.name;
      let isNewView = false;
      // getViewNameFromId, not an endsWith test: that matches whenever the stored name merely ENDS with the incoming one ('abc123 Sub Grid' vs 'Grid'), skipping the refresh and leaving viewId pointing at the view just left.
      // Compared against viewIdNamePart, not the raw name — cleanUpBaseFile mints ids from the stripped form, so the raw name would never match one whose view name held a character Obsidian forbids, and every render would re-enter the cleanup path.
      const storedViewName = this.viewId
        ? getViewNameFromId(this.viewId)
        : undefined;
      if (
        !this.viewId ||
        (viewName && storedViewName !== viewIdNamePart(viewName))
      ) {
        const viewIds = await cleanUpBaseFile(
          this.app,
          this.currentFile,
          this.plugin,
          viewName
        );
        const viewInfo = viewName ? viewIds?.get(viewName) : undefined;
        this.viewId = viewInfo?.id ?? null;
        isNewView = viewInfo?.isNew ?? false;
      }

      // Load collapsed groups from persisted UI state on the first render, and again whenever the view name changes.
      // In between, the in-memory Set is authoritative (toggleGroupCollapse persists changes). Reloading on every onDataUpdated is unsafe: style-settings triggers onDataUpdated with stale persistence or wrong-file lookups, wiping the in-memory state.
      // Switching between two views of one base reuses this instance and swaps config, so without the name check the second view renders the first's folds and the next toggle persists them under the second's key.
      // Keyed on the name rather than on basesStateKey, which is deliberately allowed to move: a wikilink embed's key flips from the host-note fallback to the shared id once the base is opened standalone, and the in-memory folds are what carry across on the next write.
      if (
        !this._collapsedGroupsLoaded ||
        (viewName && this._collapsedGroupsViewName !== viewName)
      ) {
        const basesState = this.plugin.persistenceManager.getBasesState(
          this.basesStateKey
        );
        this.collapsedGroups = new Set(basesState.collapsedGroups ?? []);
        this._collapsedGroupsLoaded = true;
        this._collapsedGroupsViewName = viewName ?? null;
      }

      // Guard: return early if data not yet initialized (race condition with MutationObserver)
      if (!this.data) {
        return;
      }

      // Guard: skip if batch loading in progress to prevent race conditions —
      // flag it so the batch replays the update when it settles
      if (this.isLoading) {
        this.pendingDataUpdate = true;
        return;
      }

      // Nothing measured here is meaningful while the pane is collapsed: every offsetHeight reads 0, so the seeding loop writes height 0 onto every item and the column count collapses to the minimum. When the revealed pane's column count happens to equal that minimum — any single-column pane, so every phone — the container observer's mismatch branch never fires and the poisoned geometry survives the return. Replay from the reveal instead.
      if (this.scrollEl.clientHeight === 0) {
        this.pendingHiddenRender = true;
        return;
      }

      // Increment render version to cancel any in-flight stale renders
      this.renderState.version++;
      const currentVersion = this.renderState.version;

      // Abort any previous async content loading
      if (this.renderState.abortController) {
        this.renderState.abortController.abort();
      }
      this.renderState.abortController = new AbortController();

      const groupedData = this.data.groupedData;
      const allEntries = this.data.data;

      // Template overrides only for genuinely new views (not existing views on app restart).
      // Existing views have their settings saved in YAML — template should not override them.
      // The title seed rides along: cleanUpBaseFile writes it to disk, but Obsidian
      // re-points this.config only on a later onDataUpdated, so without it a new view
      // paints titleless and then re-renders titled. Template spread last — a template
      // that names a title must win over the seed.
      const templateOverrides = isNewView
        ? {
            titleProperty: SEEDED_TITLE_PROPERTY,
            ...this.plugin.persistenceManager.getSettingsTemplate('grid'),
          }
        : undefined;

      // templateOverrides so new views render with template values immediately
      const settings = this.readNormalizedSettings(templateOverrides);
      this.recordRenderedSettings(settings);

      // Apply per-view CSS classes and variables to container
      applyViewContainerStyles(this.containerEl, settings);

      // Apply custom CSS classes from settings (mimics cssclasses frontmatter)
      applyCustomClasses(this.scrollEl, settings.cssclasses);

      // Check if data or settings changed - skip re-render if not (prevents tab switch flash)
      const groupByProperty = hasGroupBy(this.config)
        ? this.config.groupBy?.property
        : undefined;
      const sortMethod = getSortMethod(this.config);
      const visibleProperties = this.config.getOrder();
      const styleSettingsHash = getStyleSettingsHash();

      // Clear text preview cache when style settings change (e.g., keep headings/newlines toggled)
      // without a full settings change — styleSettingsHash is part of renderHash but not settingsHash,
      // so settingsChanged won't fire for these toggles
      if (
        this.renderState.lastStyleSettingsHash !== null &&
        this.renderState.lastStyleSettingsHash !== styleSettingsHash
      ) {
        this.contentCache.textPreviews = new WeakMap();
      }
      this.renderState.lastStyleSettingsHash = styleSettingsHash;

      const {
        settingsHash,
        propertySetHash,
        settingsHashExcludingOrder,
        renderHash,
      } = computeRenderHashes({
        settings,
        visibleProperties,
        sortMethod,
        groupByProperty,
        groupedData,
        collapsedGroups: this.collapsedGroups,
        isShuffled: this.sortState.isShuffled,
        shuffleOrder: this.sortState.order,
        styleSettingsHash,
        styleSettingsLayoutHash: getStyleSettingsLayoutHash(),
      });

      const { changedPaths, pathsUnchanged, orderUnchanged } =
        detectEntryChanges(allEntries, this.renderState.lastMtimes);
      // Entry churn no longer feeds renderHash, so the early-exit has to test it
      // directly — detectEntryChanges is now the only thing that sees it.
      const entriesUnchanged =
        pathsUnchanged && orderUnchanged && changedPaths.size === 0;
      // Rebuilding the map would reproduce it key for key in the same order
      if (!entriesUnchanged) {
        commitMtimes(allEntries, this.renderState.lastMtimes);
      }

      if (
        renderHash === this.renderState.lastRenderHash &&
        entriesUnchanged &&
        this.feedContainerRef.current?.children.length
      ) {
        // Drop the shuffle target — no full render here to consume it.
        this.pendingShuffleScroll = null;
        const propsSnapshot = JSON.stringify(visibleProperties);
        scheduleLateConfigRechecks(
          () => this.config?.getOrder?.() ?? [],
          propsSnapshot,
          () => {
            this.lastDataUpdateTime.value = 0;
            this.processDataUpdate();
          }
        );

        // Restore column CSS (may be lost on tab switch)
        // Only set if actually changed to avoid triggering observers
        const currentGridColumns = this.containerEl.style.getPropertyValue(
          '--dynamic-views-grid-columns'
        );
        const targetGridColumns = String(this.lastColumnCount);
        if (currentGridColumns !== targetGridColumns) {
          this.containerEl.style.setProperty(
            '--dynamic-views-grid-columns',
            targetGridColumns
          );
        }
        if (!this.restoreEphemeralScroll()) {
          this.scrollPreservation?.restoreAfterRender();
        }

        // Viewport may be underfilled after CSS-only setting change or
        // duplicate onDataUpdated killing the batch chain mid-append
        this.checkAndLoadMore();
        return;
      }

      // Calculate initial count for comparison and first render
      const initialCount = this.calculateInitialCount(settings);

      // Check if settings changed (for cache clearing and in-place update logic)
      const settingsChanged =
        this.renderState.lastSettingsHash !== null &&
        this.renderState.lastSettingsHash !== settingsHash;

      // If only content changed (not paths/settings/order), update in-place
      if (
        changedPaths.size > 0 &&
        !settingsChanged &&
        pathsUnchanged &&
        orderUnchanged
      ) {
        // Cleared before the await: the version bail below can return without
        // reaching the full-render consumption site.
        this.pendingShuffleScroll = null;
        await this.updateCardsInPlace(
          changedPaths,
          allEntries,
          settings,
          sortMethod,
          visibleProperties
        );
        if (this.renderState.version !== currentVersion) return;
        this.renderState.lastRenderHash = renderHash;
        return;
      }

      // Property reorder only: settings changed but only property ORDER differs.
      // Card heights are invariant under reorder — skip full re-render.
      // Guard: invertPropertyPairing makes pairing position-dependent.
      const propertySetUnchanged =
        this.renderState.lastPropertySetHash !== null &&
        this.renderState.lastPropertySetHash === propertySetHash;
      const isPropertyReorderOnly =
        settingsChanged &&
        propertySetUnchanged &&
        !settings.invertPropertyPairing &&
        pathsUnchanged &&
        changedPaths.size === 0 &&
        settingsHashExcludingOrder ===
          this.renderState.lastSettingsHashExcludingOrder;

      if (isPropertyReorderOnly) {
        // Drop the shuffle target — no full render here to consume it.
        this.pendingShuffleScroll = null;
        this.updatePropertyOrder(visibleProperties, settings, sortMethod);
        this.renderState.lastRenderHash = renderHash;
        this.renderState.lastSettingsHash = settingsHash;
        this.renderState.lastPropertySetHash = propertySetHash;
        this.renderState.lastSettingsHashExcludingOrder =
          settingsHashExcludingOrder;
        return;
      }

      // Save scroll anchor before rebuild (config change restore).
      // Skip when order changed (sort/group flip) — anchor would land at the
      // card's new position, flinging the user to an unexpected location.
      // A shuffle leaves paths and order untouched, so the anchor would otherwise be
      // captured and win over the pending shuffle target.
      let configChangeAnchor: ScrollAnchor | null = null;
      let configChangeColumns = this.lastColumnCount;
      if (
        this.virtualItems.length > 0 &&
        pathsUnchanged &&
        orderUnchanged &&
        !this.pendingShuffleScroll
      ) {
        this.updateCachedGroupOffsets(true);
        configChangeAnchor = getScrollAnchor(
          this.virtualItems,
          this.cachedGroupOffsets,
          this.scrollEl.scrollTop,
          this.scrollEl.clientHeight
        );
      }

      // Scroll to top when card set or order changed (search results differ,
      // or sort/group flipped). pathsUnchanged is false when file list differs;
      // orderUnchanged is false when same files appear in different order.
      if (!pathsUnchanged || !orderUnchanged) {
        this.scrollEl.scrollTop = 0;
        this.scrollPreservation?.clearSavedPosition();
      }

      // Reset to initial batch if settings changed AND infinite scroll has appended batches
      // (avoids lag with many cards; skips scroll-to-top when only initial batch shown)
      if (settingsChanged) {
        this.contentCache.textPreviews = new WeakMap();
        this.contentCache.images = new WeakMap();
        // Only scroll to top + reset if batches were appended
        if (this.virtualItemCount > initialCount) {
          this.virtualItemCount = 0;
          this.scrollEl.scrollTop = 0;
          this.scrollPreservation?.clearSavedPosition();
        }
      }
      this.renderState.lastSettingsHash = settingsHash;
      this.renderState.lastRenderHash = renderHash;
      this.renderState.lastPropertySetHash = propertySetHash;
      this.renderState.lastSettingsHashExcludingOrder =
        settingsHashExcludingOrder;

      // Recompute anchor index against current entry set (order may have changed)
      if (configChangeAnchor) {
        const currentIndex = allEntries.findIndex(
          (e: BasesEntry) => e.file.path === configChangeAnchor!.path
        );
        if (currentIndex >= 0) {
          configChangeAnchor = { ...configChangeAnchor, index: currentIndex };
        } else {
          configChangeAnchor = null;
        }
      }

      // Set virtualItemCount when starting fresh (first render or after reset).
      // Ephemeral scroll (back/forward nav) loads only enough cards to cover
      // the saved scrollTop + one pane height — not the full saved count.
      if (this.virtualItemCount === 0) {
        if (this.scrollRestoreState) {
          const s = this.scrollRestoreState;
          const paneHeight = this.scrollEl.clientHeight || FALLBACK_PANE_HEIGHT;
          if ('anchorIndex' in s) {
            const paneItems = Math.ceil(
              (s.count * paneHeight) / (s.height || 1)
            );
            this.virtualItemCount = Math.min(
              s.count,
              s.anchorIndex + 2 * paneItems
            );
          } else {
            const neededFraction = Math.min(
              (s.top + paneHeight) / (s.height || 1),
              1
            );
            this.virtualItemCount = Math.ceil(
              s.count * neededFraction * EPHEMERAL_OVERFETCH
            );
          }
          const total = this.totalEntries || this.scrollRestoreState.count;
          this.virtualItemCount = Math.max(
            initialCount,
            Math.min(this.virtualItemCount, total)
          );
        } else {
          this.virtualItemCount = initialCount;
        }
      }

      // Expand virtualItemCount to include anchor card for config change restore
      if (
        configChangeAnchor &&
        this.virtualItemCount < configChangeAnchor.index + 1
      ) {
        const paneHeight = this.scrollEl.clientHeight || FALLBACK_PANE_HEIGHT;
        const totalItems = Math.max(
          1,
          this.virtualItems.length || configChangeAnchor.index
        );
        const scrollHeight = this.scrollEl.scrollHeight || 1;
        const paneItems = Math.ceil(paneHeight / (scrollHeight / totalItems));
        this.virtualItemCount = Math.min(
          allEntries.length,
          configChangeAnchor.index + 2 * paneItems
        );
      }

      // Use deferredMountState (persists across render cycles) instead of
      // scrollRestoreState (consumed by restoreEphemeralScroll mid-render)
      const useDeferredMount =
        !!this.deferredMountState &&
        this.virtualItemCount > DEFERRED_MOUNT_THRESHOLD;

      // Update card size and min columns before calculating columns
      this.currentCardSize = settings.cardSize;
      this.currentMinColumns = settings.minimumColumns;
      const cols = this.calculateColumnCount();

      if (useDeferredMount) {
        // Estimate per-card height from saved scroll state, accounting for
        // Grid columns — each row contains `cols` entries, so divide total
        // scroll height by number of rows, not total entry count.
        const estimatedRows = Math.ceil(this.deferredMountState!.count / cols);
        this.ephemeralEstimatedHeight =
          this.deferredMountState!.height / estimatedRows;
      }

      // Set CSS variables for grid layout
      this.lastColumnCount = cols;
      this.containerEl.style.setProperty(
        '--dynamic-views-grid-columns',
        String(cols)
      );
      // imageRatio is written by applyViewContainerStyles() earlier in this pass

      // Transform to CardData (only visible entries)

      // Reset shuffle state if sort method changed
      if (
        this.sortState.lastMethod !== null &&
        this.sortState.lastMethod !== sortMethod
      ) {
        this.sortState.isShuffled = false;
        this.sortState.order = [];
      }
      this.sortState.lastMethod = sortMethod;

      // Process groups and apply shuffle within groups if enabled
      const processedGroups = processGroups(
        groupedData,
        this.sortState.isShuffled,
        this.sortState.order
      );

      // Determine grouping state early — collapse state only applies when grouped
      const isGrouped = !!groupByProperty;

      // Collect visible entries across all groups (up to virtualItemCount), skipping collapsed
      const visibleEntries: BasesEntry[] = [];
      let remainingCount = this.virtualItemCount;

      for (const processedGroup of processedGroups) {
        if (remainingCount <= 0) break;
        const groupKey = processedGroup.group.hasKey()
          ? serializeGroupKey(processedGroup.group.key)
          : undefined;
        if (
          isGrouped &&
          this.collapsedGroups.has(this.getCollapseKey(groupKey))
        )
          continue;
        const entriesToTake = Math.min(
          processedGroup.entries.length,
          remainingCount
        );
        visibleEntries.push(...processedGroup.entries.slice(0, entriesToTake));
        remainingCount -= entriesToTake;
      }

      // Load text previews and images for all displayed entries.
      // Instance cache makes back-nav loads near-instant (all cache hits).
      await loadContentForEntries(
        visibleEntries,
        settings,
        this.app,
        this.contentCache.textPreviews,
        this.contentCache.images,
        this.devicePixelRatio
      );

      // Abort if a newer render started or if aborted while we were loading
      if (
        this.renderState.version !== currentVersion ||
        this.renderState.abortController?.signal.aborted
      ) {
        // An aborted render un-claims only its own hash — a superseding render has already written its own claim synchronously, and an unconditional reset would clobber it (tab-switch-flash rebuild).
        if (this.renderState.lastRenderHash === renderHash) {
          this.renderState.lastRenderHash = '';
        }
        return;
      }

      // Preserve height during clear to prevent parent scroll reset
      const currentHeight = this.containerEl.scrollHeight;
      this.containerEl.setCssProps({
        '--dynamic-views-preserve-height': `${currentHeight}px`,
      });
      this.containerEl.addClass('dynamic-views-height-preserved');

      // Reset virtual scroll state — preserve ephemeralEstimatedHeight computed
      // above (resetVirtualState nulls it, but it's needed in the card loop below)
      const savedEstimatedHeight = this.ephemeralEstimatedHeight;
      this.resetVirtualState();
      this.ephemeralEstimatedHeight = savedEstimatedHeight;

      // Reset focusable card index only when a rebuild is certain — resetting
      // before the early returns above would desync the roving tabindex on
      // skipped renders (prevents out-of-bounds when card count changes)
      this.focusState.cardIndex = 0;

      // Clear and re-render
      this.containerEl.empty();
      this.measureLane = null;

      // Pre-measurement lane for WebKit — render cards offscreen at column width,
      // run all deferred passes, read final height before grid insertion.
      // Eliminates secondary height drift that causes scrollTop compensation writes
      // (which kill WebKit compositor-driven momentum deceleration).
      if (Platform.isIosApp) {
        const gap = getCardSpacing(this.containerEl);
        const containerWidth = Math.floor(
          this.containerEl.getBoundingClientRect().width
        );
        const laneWidth = (containerWidth - (cols - 1) * gap) / cols;
        this.measureLane = this.containerEl.createDiv(
          'dynamic-views-measure-lane dynamic-views-grid'
        );
        this.measureLane.style.width = `${laneWidth}px`;
      }

      // Reset batch append state for full re-render
      this.previousVirtualItemCount = 0;
      this.lastGroup.key = undefined;
      this.lastGroup.container = null;
      this.hasBatchAppended = false;
      this.lastObservedWidth = 0;

      // Cleanup card renderer observers before re-rendering
      this.cardRenderer.cleanup();

      this.containerEl.toggleClass('is-grouped', isGrouped);

      // Create cards feed container
      const feedEl = this.containerEl.createDiv(
        `dynamic-views-grid${isGrouped ? ' bases-cards-container' : ''}`
      );
      this.feedContainerRef.current = feedEl;

      // Set min-height to match saved scroll height so scrollTop isn't clamped.
      // Grid has no explicit container height (unlike Masonry's --masonry-height).
      // Placeholder auto-rows may underestimate, causing scrollTop to clamp low.
      if (useDeferredMount) {
        feedEl.style.minHeight = `${this.deferredMountState!.height}px`;
      }

      // Initialize focus management on container (cleanup previous first)
      this.focusCleanup?.();
      this.focusCleanup = initializeContainerFocus(feedEl);

      // Clear CSS variable cache to pick up any style changes
      // (prevents layout thrashing from repeated getComputedStyle calls per card)
      clearStyleSettingsCache();

      // Render groups with headers
      let displayedSoFar = 0;
      for (const processedGroup of processedGroups) {
        const groupKey = processedGroup.group.hasKey()
          ? serializeGroupKey(processedGroup.group.key)
          : undefined;
        const collapseKey = this.getCollapseKey(groupKey);
        // Collapse state only applies when grouped — ungrouped views use
        // a single group with the sentinel key, which may match a previously
        // collapsed group's persisted state.
        const isCollapsed = isGrouped && this.collapsedGroups.has(collapseKey);

        // Budget check: stop rendering cards once limit reached,
        // but always render collapsed group headers (they cost 0 cards)
        if (displayedSoFar >= this.virtualItemCount && !isCollapsed) break;

        // Wrap header + group in a section: the section is the offset parent both the cards and their group container measure against
        const sectionEl = feedEl.createDiv('dynamic-views-group-section');

        // Render group header (always visible, with chevron)
        const headerEl = renderGroupHeader(
          sectionEl,
          processedGroup.group,
          this.config,
          this.app,
          processedGroup.entries.length,
          isCollapsed,
          () => {
            if (headerEl) this.toggleGroupCollapse(collapseKey, headerEl);
          }
        );

        // Create group container for cards (empty if collapsed, for DOM sibling structure)
        const groupEl = sectionEl.createDiv(
          'dynamic-views-group bases-cards-group'
        );
        setGroupKeyDataset(groupEl, groupKey);
        this.groupContainers.set(groupKey, groupEl);

        // Skip card rendering for collapsed groups
        if (isCollapsed) continue;

        const entriesToDisplay = Math.min(
          processedGroup.entries.length,
          this.virtualItemCount - displayedSoFar
        );
        if (entriesToDisplay === 0) continue;

        const groupEntries = processedGroup.entries.slice(0, entriesToDisplay);

        // Render cards in this group
        const cards = transformBasesEntries(
          this.app,
          groupEntries,
          settings,
          sortMethod,
          false,
          visibleProperties,
          this.contentCache.textPreviews,
          this.contentCache.images
        );

        for (let i = 0; i < cards.length; i++) {
          const card = cards[i];
          const entry = groupEntries[i];

          if (useDeferredMount) {
            // Styles go in the callback, which createEl runs before parenting —
            // so the placeholder enters the DOM already sized, in one mutation.
            const placeholder = groupEl.createDiv(
              { cls: 'dynamic-views-grid-placeholder' },
              (el) => {
                el.style.height = `${this.ephemeralEstimatedHeight}px`;
                el.style.minHeight = `${this.ephemeralEstimatedHeight}px`;
              }
            );
            const item: VirtualItem = {
              index: displayedSoFar + i,
              x: 0,
              y: 0,
              width: 0,
              height: 0,
              measuredHeight: 0,
              measuredAtWidth: 0,
              scalableHeight: 0,
              fixedHeight: 0,
              col: 0,
              cardData: card,
              entry,
              groupKey,
              hasBeenMounted: false,
              el: placeholder, // temporary — for position measurement
              handle: null,
            };
            this.virtualItems.push(item);
          } else {
            const handle = this.renderCard(
              groupEl,
              card,
              entry,
              displayedSoFar + i,
              settings
            );
            const item = this.createVirtualItem(
              0,
              card,
              entry,
              groupKey,
              handle
            );
            this.virtualItems.push(item);
          }
        }

        displayedSoFar += entriesToDisplay;

        // Track last group for batch append
        this.lastGroup.key = groupKey;
        this.lastGroup.container = groupEl;
      }

      // Track state for batch append
      this.previousVirtualItemCount = displayedSoFar;

      if (!useDeferredMount) {
        const renderedCards = Array.from(
          feedEl.querySelectorAll<HTMLElement>('.card')
        );
        syncResponsiveClasses(renderedCards);
        measureSubtitleContinuationForCards(renderedCards);
        initializeScrollGradients(feedEl);
        initializeTextPreviewClamp(feedEl);
        setHoverScaleForCards(renderedCards);
      }

      this.rebuildGroupIndex();

      if (useDeferredMount) {
        // Read positions from placeholder DOM — skip cacheCardVerticalPadding
        // and measureScalableHeight which read card internals.
        // Leave measuredAtWidth at 0 so estimateUnmountedHeight uses the
        // fallback (item.height) instead of scalable/fixed math that yields 0.
        for (const item of this.virtualItems) {
          if (!item.el || item.handle) continue;
          const groupContainer = this.groupContainers.get(item.groupKey);
          item.y = item.el.offsetTop - (groupContainer?.offsetTop ?? 0);
          item.x = item.el.offsetLeft - (groupContainer?.offsetLeft ?? 0);
          item.height = item.el.offsetHeight;
          item.width = item.el.offsetWidth;
          item.measuredHeight = item.height;
          // measuredAtWidth stays 0 — prevents estimateUnmountedHeight from
          // computing 0 via scalableHeight(0) * ratio + fixedHeight(0)
        }
        this.lastMeasuredCardWidth = this.virtualItems[0]?.width ?? 0;

        // Convert to unmounted state — matches unmountVirtualItem convention
        for (const item of this.virtualItems) {
          if (!item.el || item.handle) continue;
          this.placeholderEls.set(item, item.el);
          item.el = null;
        }
      } else {
        this.measureAllCardPositions();
      }

      this.refreshGroupOffsets();

      this.setupCardResizeObserver();
      if (!useDeferredMount) {
        for (const item of this.virtualItems) {
          if (item.el) this.cardResizeObserver!.observe(item.el);
        }
      }

      // Update total entries for end indicator (excludes collapsed groups)
      this.recalculateTotalEntries();

      // Setup infinite scroll
      this.setupInfiniteScroll();

      // Show end indicator if all items fit in initial render (skip if 0 results)
      if (displayedSoFar >= this.totalEntries && this.totalEntries > 0) {
        this.showEndIndicator();
      }

      // Setup ResizeObserver for dynamic grid updates (double-RAF debounce)
      const currentWindow = this.containerEl.ownerDocument.defaultView;
      if (currentWindow && this.observerWindow !== currentWindow) {
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.observerWindow = currentWindow;
      }

      if (!this.resizeObserver) {
        this.resizeObserver = new this.win.ResizeObserver((entries) => {
          const width = entries[0]?.contentRect.width ?? 0;
          // Every event, so a drag keeps pushing the deadline out and the
          // re-anchor runs once, after the last one.
          this.scheduleResizeSettle(width);

          // Column update logic (extracted for reuse)
          const updateColumns = () => {
            // Guard: skip if container disconnected from DOM
            if (!this.containerEl?.isConnected) return;

            // Guard against reentrant calls
            if (this.isUpdatingColumns) return;
            this.isUpdatingColumns = true;

            try {
              const cols = this.calculateColumnCount();

              // Sync measurement lane width (WebKit only)
              if (this.measureLane) {
                const gap = getCardSpacing(this.containerEl);
                const containerWidth = Math.floor(
                  this.containerEl.getBoundingClientRect().width
                );
                const laneWidth = (containerWidth - (cols - 1) * gap) / cols;
                this.measureLane.style.width = `${laneWidth}px`;
              }

              // Only update if changed
              if (cols !== this.lastColumnCount) {
                this.updateCachedGroupOffsets(true);
                const resizeAnchor = getScrollAnchor(
                  this.virtualItems,
                  this.cachedGroupOffsets,
                  this.scrollEl.scrollTop,
                  this.scrollEl.clientHeight,
                  this.focusedCardPath()
                );
                this.lastColumnCount = cols;
                this.committedRow = null;
                this.containerEl.style.setProperty(
                  '--dynamic-views-grid-columns',
                  String(cols)
                );
                // Applies the new column count before anything below measures. Explicit rather than relying on refreshGroupOffsets() reading geometry first — any layout read flushes, so the guarantee is ordering, not the read itself. This is also where the browser's own scroll anchoring adjusts scrollTop.
                void this.containerEl.offsetHeight;
                // No scrollTop restore here. The forced layout above lets the browser's own scroll anchoring hold the topmost card, which is a closer starting point for the mount window below than the pre-change scrollTop, and the anchor restore later in this same frame is authoritative either way.

                // Remount-and-cull: column change invalidates height estimates. Synchronous — a frame boundary here paints the new column count against old heights, offsets and scroll anchor.
                this.isLayoutBusy = true;
                // Body wrapped so a layout throw cannot strand isLayoutBusy —
                // a stuck flag blocks every future virtual-scroll sync
                try {
                  if (!this.containerEl?.isConnected) return;

                  const rvSettings = this.lastRenderedSettings;
                  if (!rvSettings) return;

                  // Refresh group offsets — column change reflows CSS Grid
                  this.refreshGroupOffsets();

                  // Unmount content-hidden cards: can't measure at new width
                  for (const item of this.virtualItems) {
                    if (!item.el?.classList.contains(CONTENT_HIDDEN_CLASS))
                      continue;
                    this.unmountVirtualItem(item);
                    // The guard spared it. It must not reach the Phase 2 measurement below while
                    // its contents are still skipped, or it records the new width against its
                    // pre-resize height.
                    if (item.el) {
                      item.el.classList.remove(CONTENT_HIDDEN_CLASS);
                      item.el.style.removeProperty('contain-intrinsic-height');
                    }
                  }

                  const rvScrollTop = this.scrollEl.scrollTop;
                  const paneHeight = this.scrollEl.clientHeight;
                  const visibleTop = rvScrollTop - paneHeight;
                  const visibleBottom = rvScrollTop + paneHeight + paneHeight;

                  // Phase 1: Mount all items in pane + buffer
                  for (const item of this.virtualItems) {
                    if (!item.el && item.height > 0) {
                      const containerOffsetY = this.cachedGroupOffsets.get(
                        item.groupKey
                      );
                      if (containerOffsetY === undefined) continue;
                      const itemTop = containerOffsetY + item.y;
                      const itemBottom = itemTop + item.height;
                      if (itemBottom > visibleTop && itemTop < visibleBottom) {
                        this.mountVirtualItem(item, rvSettings);
                      }
                    }
                  }

                  // Here rather than after syncResponsiveClasses below, which
                  // follows Phase 2's height reads: a continuation changes card
                  // height, so measuring after those reads leaves item.height a
                  // line stale for every continued card until the next remeasure.
                  // Covers the reveals above too — this is the batched pass their
                  // class removal needs, in the same synchronous block.
                  measureSubtitleContinuationForCards(
                    this.virtualItems.filter((v) => v.el).map((v) => v.el!)
                  );

                  // Phase 2: Measure actual heights and positions
                  // Read from DOM — item.width is stale (from pre-resize).
                  const newCardWidth =
                    this.virtualItems.find((v) => v.el)?.el?.offsetWidth ?? 0;
                  this.lastMeasuredCardWidth = newCardWidth;
                  for (const item of this.virtualItems) {
                    if (item.el) {
                      const groupEl = this.groupContainers.get(item.groupKey);
                      item.x = item.el.offsetLeft - (groupEl?.offsetLeft ?? 0);
                      item.height = item.el.offsetHeight;
                      item.width = item.el.offsetWidth;
                      item.measuredHeight = item.height;
                      item.measuredAtWidth = item.width;
                      item.scalableHeight = measureScalableHeight(item.el);
                      item.fixedHeight =
                        item.measuredHeight - item.scalableHeight;
                    } else if (newCardWidth > 0) {
                      item.height = estimateUnmountedHeight(item, newCardWidth);
                      item.measuredHeight = item.height;
                    }
                  }

                  this.recomputeYPositions();

                  // Update placeholder heights BEFORE group offsets
                  for (const item of this.virtualItems) {
                    if (!item.el) {
                      const placeholder = this.placeholderEls.get(item);
                      if (placeholder) {
                        placeholder.style.height = `${item.height}px`;
                        placeholder.style.minHeight = `${item.height}px`;
                      }
                    }
                  }

                  this.refreshGroupOffsets();

                  // Anchor-based scroll restore after column change
                  if (resizeAnchor) {
                    const anchorTop = getAnchorTop(
                      resizeAnchor.path,
                      this.virtualItems,
                      this.cachedGroupOffsets
                    );
                    if (anchorTop !== null) {
                      // Offset by gap so card sits below spacing, not flush with pane top
                      const resizeGap = getCardSpacing(this.containerEl);
                      this.scrollEl.scrollTop = anchorTop - resizeGap;
                    }
                  }

                  // Phase 3: Cull — unmount items now outside pane
                  for (const item of this.virtualItems) {
                    if (!item.el) continue;
                    const containerOffsetY = this.cachedGroupOffsets.get(
                      item.groupKey
                    );
                    if (containerOffsetY === undefined) continue;
                    const itemTop = containerOffsetY + item.y;
                    const itemBottom = itemTop + item.height;
                    if (!(itemBottom > visibleTop && itemTop < visibleBottom)) {
                      this.unmountVirtualItem(item);
                    }
                  }

                  // Sync responsive classes on mounted cards only
                  const mountedCards = this.virtualItems
                    .filter((v) => v.el)
                    .map((v) => v.el!);
                  setHoverScaleForCards(mountedCards);
                  syncResponsiveClasses(mountedCards);
                  initializeScrollGradients(this.feedContainerRef.current!);
                } finally {
                  this.isLayoutBusy = false;
                }

                // Run deferred passes inline so height changes settle
                // before syncVirtualScroll — no visible jump.
                if (this.newlyMountedEls.length > 0) {
                  this.onMountRemeasure();
                }

                this.syncVirtualScroll();
              } else {
                // Card width may change within same column count — re-sync
                const feed = this.feedContainerRef.current;
                if (feed?.isConnected) {
                  this.win.requestAnimationFrame(() => {
                    if (!feed.isConnected) return;
                    const cards = Array.from(
                      feed.querySelectorAll<HTMLElement>('.card')
                    );
                    syncResponsiveClasses(cards);
                    measureSubtitleContinuationForCards(cards);
                    // After the measure, or the scale is computed from the
                    // pre-continuation height.
                    setHoverScaleForCards(cards);
                    initializeScrollGradients(feed);
                    // The per-card observer re-clips inside the resize frame using
                    // the old indent (its own measure is skipped on a width
                    // change by design), and this batch runs a frame later — so
                    // without a clip here a poster-static card's hide and clamp
                    // decisions stay a line wrong until the next dimension change.
                    const clippableCards = cards.filter(
                      (c) =>
                        c.classList.contains('image-format-poster') &&
                        (c.classList.contains('has-poster')
                          ? !!c.closest('.poster-static')
                          : !!c.closest('.dynamic-views-grid'))
                    );
                    if (clippableCards.length > 0)
                      clipPosterStaticOverflowBatch(clippableCards);
                  });
                }
              }
            } finally {
              this.isUpdatingColumns = false;
            }
          };

          if (width === 0) {
            // Cancel a debounce still pending from a resize just before the hide. It would otherwise run against a collapsed pane: calculateColumnCount reads width 0 and returns minColumns, which differs from lastColumnCount on any multi-column pane, so the full remount executes at zero geometry and writes height 0 onto every item. The reveal branch cannot repair that — at an unchanged width it takes the skip path.
            if (this.resizeRafId !== null)
              this.win.cancelAnimationFrame(this.resizeRafId);
            this.resizeRafId = null;
          } else if (this.lastObservedWidth === 0) {
            if (this.resizeRafId !== null)
              this.win.cancelAnimationFrame(this.resizeRafId);
            this.resizeRafId = null;
            if (this.pendingHiddenRender) {
              // A render was skipped while collapsed — replay it in full rather
              // than repairing columns against geometry that was never seeded.
              this.pendingHiddenRender = false;
              this.lastDataUpdateTime.value = 0;
              this.renderState.lastRenderHash = '';
              this.onDataUpdated();
            } else if (width !== this.lastNonZeroObservedWidth) {
              updateColumns();
            }
            // Same width restored and nothing was deferred: the layout cannot have
            // changed, so the repair pass (querySelectorAll + hover scale +
            // responsive classes + gradients over every card, one forced layout)
            // is pure waste on an ordinary tab return. Masonry skips the same way
            // via its width-equality return. Changes arriving while hidden come
            // back through pendingHiddenRender, not through this pass.
          } else if (width !== this.lastObservedWidth) {
            // A column change has to land in the SAME frame the width changes — deferring it leaves the old count applied to the new width, measured at ~68ms of 5 cards crushed into a 2-column pane. calculateColumnCount reads getBoundingClientRect, which is free here because observer callbacks run post-layout.
            const cols = this.calculateColumnCount();
            if (this.resizeRafId !== null)
              this.win.cancelAnimationFrame(this.resizeRafId);
            if (cols !== this.lastColumnCount) {
              this.resizeRafId = null;
              updateColumns();
            } else {
              // Count unchanged — only the measure lane needs syncing, so coalesce rapid events.
              this.resizeRafId = this.win.requestAnimationFrame(() => {
                this.resizeRafId = this.win.requestAnimationFrame(() => {
                  updateColumns();
                });
              });
            }
          }
          // Unchanged non-zero width: ignore entirely. updateColumns remounts cards, which changes container height and re-fires this observer at the same width — rescheduling the debounce there is what stretched the flash from one frame to three. Masonry skips the same way via its width-equality return.
          this.lastObservedWidth = width;
          if (width > 0) this.lastNonZeroObservedWidth = width;
        });
        this.resizeObserver.observe(this.containerEl);
        this.register(() => this.resizeObserver?.disconnect());
      }

      // Restore scroll position after render
      if (this.pendingShuffleScroll) {
        const { groupIndex } = this.pendingShuffleScroll;
        this.pendingShuffleScroll = null;
        this.scrollPreservation?.clearSavedPosition();
        // restoreEphemeralScroll() is skipped on this path, and it is what normally
        // consumes this state — clear it here or the next render restores a stale
        // position and yanks the view off the shuffle target.
        this.scrollRestoreState = null;
        // groupIndex 0 collapses to scrollTop 0: the first section's absolute top is
        // the container's padding inset, so aligning to it would jump a user who is
        // already at the top.
        if (groupIndex === null || groupIndex === 0) {
          this.scrollEl.scrollTop = 0;
        } else {
          scrollToGroupIndex(this.scrollEl, this.containerEl, groupIndex);
        }
      } else if (!this.restoreEphemeralScroll()) {
        if (configChangeAnchor) {
          const anchorTop = getAnchorTop(
            configChangeAnchor.path,
            this.virtualItems,
            this.cachedGroupOffsets
          );
          if (anchorTop !== null) {
            if (this.lastColumnCount === configChangeColumns) {
              this.scrollEl.scrollTop = anchorTop + configChangeAnchor.offset;
            } else {
              const configGap = getCardSpacing(this.containerEl);
              this.scrollEl.scrollTop = anchorTop - configGap;
            }
          }
        } else {
          this.scrollPreservation?.restoreAfterRender();
        }
      }

      if (useDeferredMount) {
        this.hasUserScrolled = true;
        this.refreshGroupOffsets();
        this.mountDeferredCards();
        this.deferredMountState = null;
        // Remove scaffolding min-height — real rows now drive container height
        this.feedContainerRef.current?.style.removeProperty('min-height');
      }

      // Remove height preservation now that scroll is restored
      this.containerEl.removeClass('dynamic-views-height-preserved');

      // Re-check pane fill — preserved height inflates scrollHeight,
      // masking underfill from the initial checkAndLoadMore in setupInfiniteScroll
      this.checkAndLoadMore();

      // Clear skip-cover-fade after cached image load events have fired.
      // Double-rAF lets the browser process queued load events for cached images
      // before removing the class (matching handleImageLoad's double-rAF timing).
      this.win.requestAnimationFrame(() => {
        this.win.requestAnimationFrame(() => {
          this.scrollEl
            .closest('.workspace-leaf-content')
            ?.classList.remove('skip-cover-fade');
        });
      });

      // Note: Don't reset isLoading here - scroll listener may have started a batch
    })().catch((e) => console.error('Dynamic Views: render failed', e));
  }
  // #endregion Data processing
  // #region Card rendering
  private renderCard(
    container: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    index: number,
    settings: ResolvedSettings,
    renderOptions?: { skipImageFade?: boolean }
  ): CardHandle {
    const handle = this.cardRenderer.renderCard(
      container,
      card,
      entry,
      settings,
      {
        index,
        focusableCardIndex: this.focusState.cardIndex,
        containerRef: this.feedContainerRef,
        onFocusChange: (newIndex: number) => {
          this.focusState.cardIndex = newIndex;
        },
        onHoverStart: (el: HTMLElement) => {
          this.focusState.hoveredEl = el;
        },
        onHoverEnd: () => {
          this.focusState.hoveredEl = null;
        },
        getVirtualRects: () => this.getVirtualRects(),
        onMountItem: (idx: number) => this.mountVirtualItemByIndex(idx),
      },
      renderOptions
    );
    // Caller is responsible for cardResizeObserver.observe() —
    // mountVirtualItem, appendBatch, expandGroup, and content update
    // each observe at the appropriate point in their flow.
    return handle;
  }

  /** Surgical property reorder: rebuild CardData + update title/subtitle/property DOM */
  private updatePropertyOrder(
    visibleProperties: string[],
    settings: ResolvedSettings,
    sortMethod: string
  ): void {
    const rebuiltPropertyCardEls: HTMLElement[] = [];

    for (const item of this.virtualItems) {
      // Read straight off the item, as masonry does. The path-keyed side map
      // this used to consult was populated by the render and append paths but
      // not by expandGroup, so every card in an expanded group was skipped and
      // kept its rows in the old order.
      item.cardData = basesEntryToCardData(
        this.app,
        item.entry,
        settings,
        sortMethod,
        this.sortState.isShuffled,
        visibleProperties,
        item.cardData.textPreview,
        item.cardData.imageUrl,
        // Dropping the colour, the icon or the emoji would make the next
        // in-place update see a changed image and replace the whole card
        // instead of patching it
        item.cardData.imageColor,
        item.cardData.imageIcon,
        item.cardData.imageEmoji
      );

      // Only update DOM for mounted cards
      if (item.el) {
        this.cardRenderer.updateTitleText(
          item.el,
          item.cardData,
          item.entry,
          settings
        );
        this.cardRenderer.rerenderSubtitle(
          item.el,
          item.cardData,
          item.entry,
          settings
        );
        this.cardRenderer.rerenderProperties(
          item.el,
          item.cardData,
          item.entry,
          settings
        );
        rebuiltPropertyCardEls.push(item.el);
      }
    }

    // Forced: rerenderSubtitle replaced the subtitle's text without moving the
    // title's width, so the cache would skip every card. Before the clip below,
    // which reads the subtitle's rect.
    measureSubtitleContinuationForCards(rebuiltPropertyCardEls, true);

    // Property DOM was rebuilt in place, so neither renderCard's clip nor the dimension-gated card ResizeObserver re-clips — the card's outer box never changed.
    const clippableCards = rebuiltPropertyCardEls.filter(
      (c) =>
        c.classList.contains('image-format-poster') &&
        (c.classList.contains('has-poster')
          ? !!c.closest('.poster-static')
          : !!c.closest('.dynamic-views-grid'))
    );
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);

    const feedEl = this.feedContainerRef.current;
    if (feedEl) initializeScrollGradients(feedEl);
    if (!this.restoreEphemeralScroll()) {
      this.scrollPreservation?.restoreAfterRender();
    }
  }

  /** Update only changed cards in-place without full re-render */
  private async updateCardsInPlace(
    changedPaths: Set<string>,
    allEntries: BasesEntry[],
    settings: ResolvedSettings,
    sortMethod: string,
    visibleProperties: string[]
  ): Promise<void> {
    // Load fresh content for changed files
    const changedEntries = allEntries.filter((e) =>
      changedPaths.has(e.file.path)
    );

    // Clear cache for changed files only. Keyed off the entries rather than the
    // paths, because the caches are keyed by TFile.
    for (const entry of changedEntries) {
      this.contentCache.textPreviews.delete(entry.file);
      this.contentCache.images.delete(entry.file);
      // The replaced-card branch below builds a fresh element whose width cache
      // is empty, which skips the stale-delete inside the measurement path and
      // would serve widths measured from the pre-edit property values.
      evictWidthCacheForFile(entry.file);
    }

    // Index by path once — the lookup below was a full changedEntries scan, so
    // the work was O(changedPaths x changedEntries)
    const entriesByPath = new Map(changedEntries.map((e) => [e.file.path, e]));
    // Multi-value: a multi-value groupBy renders the same file in several groups
    const itemsByPath = new Map<string, VirtualItem[]>();
    for (const item of this.virtualItems) {
      const existing = itemsByPath.get(item.cardData.path);
      if (existing) existing.push(item);
      else itemsByPath.set(item.cardData.path, [item]);
    }
    await loadContentForEntries(
      changedEntries,
      settings,
      this.app,
      this.contentCache.textPreviews,
      this.contentCache.images,
      this.devicePixelRatio
    );

    // Rebuild CardData and update DOM for each changed card
    const replacedCardEls: HTMLElement[] = [];
    const contentUpdatedCardEls: HTMLElement[] = [];

    for (const path of changedPaths) {
      const freshEntry = entriesByPath.get(path);
      if (!freshEntry) continue;

      const file = freshEntry.file;
      const outcome = this.contentCache.images.get(file);
      const newCard = basesEntryToCardData(
        this.app,
        freshEntry,
        settings,
        sortMethod,
        this.sortState.isShuffled,
        visibleProperties,
        this.contentCache.textPreviews.get(file),
        outcome?.images ?? undefined,
        outcome?.color ?? undefined,
        outcome?.icon ?? undefined,
        outcome?.emoji ?? undefined
      );

      for (const vItem of itemsByPath.get(path) ?? []) {
        const oldCard = vItem.cardData;
        vItem.cardData = newCard;
        vItem.entry = freshEntry;

        // Unmounted: skip DOM update (next mount uses fresh cardData)
        if (!vItem.el) continue;

        const cardEl = vItem.el; // Non-null — continue above guarantees el exists

        if (SharedCardRenderer.hasImageChanged(oldCard, newCard)) {
          const groupEl = vItem.el.parentElement;
          if (!groupEl) continue;
          const nextSibling = vItem.el.nextSibling;

          // Cleanup old card
          vItem.handle?.cleanup();
          this.cardRenderer.abortCardRerenderControllers(vItem.el);
          this.cardResizeObserver?.unobserve(vItem.el);
          vItem.el.remove();

          // Render into connected group container (appends at end for offsetWidth reads),
          // then move to correct slot. Uses cached index instead of hardcoded 0.
          const handle = this.renderCard(
            groupEl,
            newCard,
            freshEntry,
            vItem.index,
            settings
          );
          if (nextSibling) {
            groupEl.insertBefore(handle.el, nextSibling);
          }
          // If was last child, renderCard already appended at correct position.

          vItem.el = handle.el;
          vItem.handle = handle;
          this.cardResizeObserver?.observe(handle.el);

          // Height-lock + deferred passes (same as mountVirtualItem)
          handle.el.style.height = `${vItem.height}px`;
          handle.el.addClass('dynamic-views-height-locked');
          syncResponsiveClasses([handle.el]);
          setHoverScaleForCards([handle.el]);
          this.newlyMountedEls.push(handle.el);
          this.scheduleMountRemeasure();

          replacedCardEls.push(handle.el);
        } else {
          this.cardRenderer.updateCardContent(
            cardEl,
            newCard,
            freshEntry,
            settings
          );
          contentUpdatedCardEls.push(cardEl);
        }
      }
    }

    // One batch over both paths, not one per path: a second pass would pay a
    // second forced layout for a disjoint card set. Forced because a content
    // update rewrites the title and subtitle without moving the title's width,
    // which the cache alone would read as "nothing changed". Before the clip
    // below, which reads the subtitle's rect.
    measureSubtitleContinuationForCards(
      [...replacedCardEls, ...contentUpdatedCardEls],
      true
    );

    // Property DOM was rebuilt in place, so neither renderCard's clip nor the dimension-gated card ResizeObserver re-clips — the card's outer box never changed. Replaced cards are excluded: renderCard already clipped them.
    const clippableCards = contentUpdatedCardEls.filter(
      (c) =>
        c.classList.contains('image-format-poster') &&
        (c.classList.contains('has-poster')
          ? !!c.closest('.poster-static')
          : !!c.closest('.dynamic-views-grid'))
    );
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);

    // Re-initialize scroll gradients (property widths may have changed)
    const feedEl = this.feedContainerRef.current;
    if (feedEl) initializeScrollGradients(feedEl);
  }
  // #endregion Card rendering
  // #region Infinite scroll
  /** Check if more content needed after layout completes, and load if so */
  private checkAndLoadMore(): void {
    const settings = this.lastRenderedSettings;
    if (!settings) return;
    if (this.isLoading || this.virtualItemCount >= this.totalEntries) return;

    const scrollContainer = this.scrollEl;
    if (!scrollContainer?.isConnected) return;

    const distanceFromBottom =
      scrollContainer.scrollHeight -
      (scrollContainer.scrollTop + scrollContainer.clientHeight);
    const threshold = scrollContainer.clientHeight * PANE_MULTIPLIER;

    if (distanceFromBottom < threshold) {
      this.isLoading = true;
      const batchSize = this.getBatchSize(settings);
      this.virtualItemCount = Math.min(
        this.virtualItemCount + batchSize,
        this.totalEntries
      );
      void this.appendBatch().catch((e) =>
        console.error('Dynamic Views: batch append failed', e)
      );
    }
  }

  /** Replay a data update that arrived while a batch held isLoading. */
  private consumePendingDataUpdate(): void {
    if (this.pendingDataUpdate) {
      this.pendingDataUpdate = false;
      // Reset the throttle so the replay is not rejected as a duplicate
      this.lastDataUpdateTime.value = 0;
      this.onDataUpdated();
    }
  }

  private async appendBatch(): Promise<void> {
    // Guard: return early if data not initialized or no feed container.
    // Consume (not a bare isLoading clear) so an update that arrived while the flag was up gets replayed.
    if (
      !this.data ||
      !this.feedContainerRef.current ||
      !this.lastRenderedSettings
    ) {
      this.isLoading = false;
      this.consumePendingDataUpdate();
      return;
    }

    // Increment render version to cancel any stale onDataUpdated renders
    this.renderState.version++;
    const currentVersion = this.renderState.version;

    this.isLayoutBusy = true;

    try {
      const groupedData = this.data.groupedData;

      // Reuse settings from the initial render — they don't change between batches.
      // Re-reading from config would miss templateOverrides (not yet written to YAML).
      const settings = this.lastRenderedSettings;

      const sortMethod = getSortMethod(this.config);

      // Process groups with shuffle logic
      const processedGroups = processGroups(
        groupedData,
        this.sortState.isShuffled,
        this.sortState.order
      );

      // Capture state at start - these may change during async operations
      const prevCount = this.previousVirtualItemCount;
      const currCount = this.virtualItemCount;

      // Collect ONLY NEW entries (from prevCount to currCount), skipping collapsed groups
      const newEntries: BasesEntry[] = [];
      let currentCount = 0;
      const isGrouped = hasGroupBy(this.config);

      for (const processedGroup of processedGroups) {
        const groupKey = processedGroup.group.hasKey()
          ? serializeGroupKey(processedGroup.group.key)
          : undefined;
        if (
          isGrouped &&
          this.collapsedGroups.has(this.getCollapseKey(groupKey))
        )
          continue;

        const groupStart = currentCount;
        const groupEnd = currentCount + processedGroup.entries.length;

        // Determine which entries from this group are new
        const newStartInGroup = Math.max(0, prevCount - groupStart);
        const newEndInGroup = Math.min(
          processedGroup.entries.length,
          currCount - groupStart
        );

        if (
          newEndInGroup > newStartInGroup &&
          newStartInGroup < processedGroup.entries.length
        ) {
          newEntries.push(
            ...processedGroup.entries.slice(newStartInGroup, newEndInGroup)
          );
        }

        currentCount = groupEnd;
      }

      // Load content ONLY for new entries
      await loadContentForEntries(
        newEntries,
        settings,
        this.app,
        this.contentCache.textPreviews,
        this.contentCache.images,
        this.devicePixelRatio
      );

      // Abort if renderVersion changed during loading
      if (this.renderState.version !== currentVersion) {
        this.containerEl
          .querySelector('.dynamic-views-end-indicator')
          ?.remove();
        return;
      }

      // Clear CSS variable cache for this batch
      clearStyleSettingsCache();

      // Render new cards, handling group boundaries
      // Use captured prevCount/currCount to avoid race conditions
      let displayedSoFar = 0;
      let newCardsRendered = 0;
      const startIndex = prevCount;
      const newCardEls: HTMLElement[] = [];

      for (const processedGroup of processedGroups) {
        if (displayedSoFar >= currCount) break;

        const currentGroupKey = processedGroup.group.hasKey()
          ? serializeGroupKey(processedGroup.group.key)
          : undefined;

        // Skip collapsed groups entirely (only when grouped)
        if (
          isGrouped &&
          this.collapsedGroups.has(this.getCollapseKey(currentGroupKey))
        )
          continue;

        const groupEntriesToDisplay = Math.min(
          processedGroup.entries.length,
          currCount - displayedSoFar
        );

        // Skip groups that were fully rendered before
        if (displayedSoFar + groupEntriesToDisplay <= prevCount) {
          displayedSoFar += groupEntriesToDisplay;
          continue;
        }

        // Determine entries to render in this group
        const startInGroup = Math.max(0, prevCount - displayedSoFar);
        const groupEntries = processedGroup.entries.slice(
          startInGroup,
          groupEntriesToDisplay
        );

        // Get or create group container
        let groupEl: HTMLElement;

        if (
          currentGroupKey === this.lastGroup.key &&
          this.lastGroup.container?.isConnected
        ) {
          // Same group as last - append to existing container
          groupEl = this.lastGroup.container;
        } else {
          // Wrap header + group in a section: the section is the offset parent both the cards and their group container measure against
          const sectionEl = this.feedContainerRef.current.createDiv(
            'dynamic-views-group-section'
          );

          // Render group header
          const collapseKey = this.getCollapseKey(currentGroupKey);
          const headerEl = renderGroupHeader(
            sectionEl,
            processedGroup.group,
            this.config,
            this.app,
            processedGroup.entries.length,
            false, // not collapsed (we skipped collapsed groups above)
            () => {
              if (headerEl) this.toggleGroupCollapse(collapseKey, headerEl);
            }
          );

          // New group - create container for cards
          groupEl = sectionEl.createDiv(
            'dynamic-views-group bases-cards-group'
          );
          setGroupKeyDataset(groupEl, currentGroupKey);

          // Update last group tracking
          this.lastGroup.key = currentGroupKey;
          this.lastGroup.container = groupEl;
        }

        // Transform and render cards, collecting refs for batch init
        const cards = transformBasesEntries(
          this.app,
          groupEntries,
          settings,
          sortMethod,
          false,
          this.config.getOrder(),
          this.contentCache.textPreviews,
          this.contentCache.images
        );

        for (let i = 0; i < cards.length; i++) {
          const card = cards[i];
          const entry = groupEntries[i];
          const handle = this.renderCard(
            groupEl,
            card,
            entry,
            startIndex + newCardsRendered,
            settings
          );
          handle.el.classList.add('card-fade-in');
          newCardEls.push(handle.el);

          const item = this.createVirtualItem(
            0,
            card,
            entry,
            currentGroupKey,
            handle
          );
          this.virtualItems.push(item);
          this.cardResizeObserver?.observe(handle.el);
          newCardsRendered++;
        }

        if (!this.groupContainers.has(currentGroupKey)) {
          this.groupContainers.set(currentGroupKey, groupEl);
        }

        displayedSoFar += groupEntriesToDisplay;
      }

      // Update state for next append - use currCount (captured at start)
      // to ensure consistency even if this.virtualItemCount changed during async
      this.previousVirtualItemCount = currCount;

      // Batch-initialize scroll gradients for newly rendered cards only
      if (newCardEls.length > 0) {
        // Sync responsive classes before gradient init (ResizeObservers are async)
        syncResponsiveClasses(newCardEls);
        measureSubtitleContinuationForCards(newCardEls);
        // Initialize gradients for new cards only (avoids
        // re-scanning old content-hidden cards in the container)
        initializeScrollGradientsForCards(newCardEls);
        initializeTextPreviewClampForCards(newCardEls);
        setHoverScaleForCards(newCardEls);
      }

      this.rebuildGroupIndex();
      // Measure new cards (single reflow after batch)
      for (const item of this.virtualItems) {
        if (item.el && item.height === 0) {
          this.cacheCardVerticalPadding(item.el);
          const groupContainer = this.groupContainers.get(item.groupKey);
          item.y = item.el.offsetTop - (groupContainer?.offsetTop ?? 0);
          item.x = item.el.offsetLeft - (groupContainer?.offsetLeft ?? 0);
          item.height = item.el.offsetHeight;
          item.width = item.el.offsetWidth;
          item.measuredHeight = item.height;
          item.measuredAtWidth = item.width;
          item.scalableHeight = measureScalableHeight(item.el);
          item.fixedHeight = item.measuredHeight - item.scalableHeight;
        }
      }
      this.refreshGroupOffsets();

      // Clear guard, then sync — the finally below cannot do it, syncVirtualScroll
      // runs inside the try and bails while isLayoutBusy is up
      this.isLayoutBusy = false;
      if (this.hasUserScrolled) this.syncVirtualScroll();

      // Mark that batch append occurred (for end indicator)
      this.hasBatchAppended = true;

      // Show end indicator if all items displayed (skip if 0 results)
      if (this.virtualItemCount >= this.totalEntries && this.totalEntries > 0) {
        this.showEndIndicator();
      }
    } finally {
      // Flags clear in finally so a render throw or the version abort cannot strand
      // them (a stuck isLayoutBusy blocks every future virtual-scroll sync)
      this.isLayoutBusy = false;
      this.isLoading = false;
      // Replay any update that arrived while the flag was up
      this.consumePendingDataUpdate();
    }
    // Only chain if this batch wasn't aborted by a new render
    if (this.renderState.version === currentVersion) {
      this.checkAndLoadMore();
    }
  }

  private setupInfiniteScroll(): void {
    const scrollContainer = this.scrollEl;

    // Clean up existing listener (don't use this.register() since this method is called multiple times)
    if (this.scrollThrottle.listener) {
      scrollContainer.removeEventListener(
        'scroll',
        this.scrollThrottle.listener
      );
      this.scrollThrottle.listener = null;
    }

    // Clear any pending throttle timeout to prevent stale callback execution
    if (this.scrollThrottle.timeoutId !== null) {
      window.clearTimeout(this.scrollThrottle.timeoutId);
      this.scrollThrottle.timeoutId = null;
    }

    // Show end indicator only after batch append completed all items (skip if 0 results)
    if (this.virtualItemCount >= this.totalEntries && this.totalEntries > 0) {
      if (this.hasBatchAppended) {
        this.showEndIndicator();
      }
    }

    this.syncEmbedScrollFade();

    // Create scroll handler: virtual scroll sync + infinite scroll throttle
    this.scrollThrottle.listener = () => {
      // Ahead of the compensation guard: a programmatic scroll still moves the
      // edges, and a skipped update would leave the fade stale.
      this.embedScrollFade?.update();

      // Skip sync for programmatic scroll compensation — positions were
      // just recalculated, syncing would cascade into another remeasure
      if (this.compensatingScrollCount > 0) {
        this.compensatingScrollCount--;
        return;
      }

      if (!this.hasUserScrolled) {
        this.hasUserScrolled = true;
      }

      this.scheduleVirtualScrollSync();

      // Scroll-idle fallback: velocity gate suppresses budgetExhausted reschedule
      // during fast scroll. When scroll stops, no more events fire — this timeout
      // guarantees a final sync to mount remaining cards in the mount zone.
      if (this.scrollIdleSyncId !== null)
        window.clearTimeout(this.scrollIdleSyncId);
      this.scrollIdleSyncId = window.setTimeout(() => {
        this.scrollIdleSyncId = null;
        this.scheduleVirtualScrollSync();
      }, SCROLL_IDLE_SYNC_MS);

      // Schedule height-lock release after scroll quiesces (WebKit only).
      // Cards mounted during scroll are locked to placeholder height to
      // prevent CSS Grid row reflows. Release once scrolling stops.
      if (this.measureLane) {
        if (this.scrollIdleTimeout !== null) {
          window.clearTimeout(this.scrollIdleTimeout);
        }
        this.scrollIdleTimeout = window.setTimeout(() => {
          this.scrollIdleTimeout = null;
          this.releaseScrollMountLocks();
        }, MOUNT_REMEASURE_MS);
      }

      // Infinite scroll check (no-op when all loaded)
      if (this.scrollThrottle.timeoutId !== null) return;
      this.checkAndLoadMore();
      this.scrollThrottle.timeoutId = window.setTimeout(() => {
        this.scrollThrottle.timeoutId = null;
        this.checkAndLoadMore();
      }, SCROLL_THROTTLE_MS);
    };

    // Attach listener to scroll container
    scrollContainer.addEventListener('scroll', this.scrollThrottle.listener, {
      passive: true,
    });

    // WebKit momentum guard — track touch state to suppress scrollTop writes
    // during inertial deceleration (kills compositor momentum)
    if (Platform.isIosApp) {
      this.touchAbort?.abort();
      this.touchActive = true;
      this.touchAbort = new AbortController();
      const signal = this.touchAbort.signal;

      scrollContainer.addEventListener(
        'touchstart',
        () => {
          this.touchActive = true;
          // Flush deferred remeasure from updateCardsInPlace image-change path
          if (this.mountRemeasureTimeout !== null) {
            window.clearTimeout(this.mountRemeasureTimeout);
            this.mountRemeasureTimeout = null;
            this.onMountRemeasure();
          }
          // User touch cancels momentum — flush all deferred work
          if (this.scrollIdleTimeout !== null) {
            window.clearTimeout(this.scrollIdleTimeout);
            this.scrollIdleTimeout = null;
          }
          this.releaseScrollMountLocks();
        },
        { passive: true, signal }
      );

      scrollContainer.addEventListener(
        'touchend',
        () => {
          this.touchActive = false;
          this.lastTouchEndTime = performance.now();
        },
        { passive: true, signal }
      );

      scrollContainer.addEventListener(
        'touchcancel',
        () => {
          this.touchActive = false;
          this.lastTouchEndTime = performance.now();
        },
        { passive: true, signal }
      );
    }

    // Trigger initial check in case pane already needs more content
    this.checkAndLoadMore();
  }
  // #endregion Infinite scroll
  // #region Virtual scroll
  // ---------------------------------------------------------------------------
  // Virtual scroll infrastructure
  // ---------------------------------------------------------------------------

  private createVirtualItem(
    index: number,
    cardData: CardData,
    entry: BasesEntry,
    groupKey: string | undefined,
    handle: CardHandle
  ): VirtualItem {
    return {
      index,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      measuredHeight: 0,
      measuredAtWidth: 0,
      scalableHeight: 0,
      fixedHeight: 0,
      col: 0,
      cardData,
      entry,
      groupKey,
      hasBeenMounted: true,
      el: handle.el,
      handle,
    };
  }

  private rebuildGroupIndex(): void {
    this.virtualItemsByGroup.clear();
    for (let i = 0; i < this.virtualItems.length; i++) {
      const item = this.virtualItems[i];
      item.index = i; // Cache flat index — avoids O(n) indexOf per mount
      let group = this.virtualItemsByGroup.get(item.groupKey);
      if (!group) {
        group = [];
        this.virtualItemsByGroup.set(item.groupKey, group);
      }
      group.push(item);
    }
  }

  /** Rebuild virtualItems array in DOM group order (call after expand/collapse) */
  private rebuildVirtualItemsOrder(): void {
    const containers =
      this.feedContainerRef.current?.querySelectorAll<HTMLElement>(
        ':scope > .dynamic-views-group-section > .dynamic-views-group'
      );
    if (!containers) return;
    this.virtualItems = [];
    for (const container of containers) {
      for (const [gk, el] of this.groupContainers) {
        if (el === container) {
          const items = this.virtualItemsByGroup.get(gk);
          if (items) this.virtualItems.push(...items);
          break;
        }
      }
    }
  }

  /** Cache card vertical padding from the first measured card. */
  private cacheCardVerticalPadding(el: HTMLElement): void {
    if (this.cardVerticalPadding !== null) return;
    const win = el.ownerDocument.defaultView;
    if (!win) return;
    const cs = win.getComputedStyle(el);
    this.cardVerticalPadding =
      parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  }

  private measureAllCardPositions(): void {
    // Both card and groupContainer share .dynamic-views-group-section as
    // offsetParent (has position: relative). Subtraction gives position
    // relative to the .dynamic-views-group (cards container).
    for (const item of this.virtualItems) {
      if (!item.el) continue;
      this.cacheCardVerticalPadding(item.el);
      const groupContainer = this.groupContainers.get(item.groupKey);
      item.y = item.el.offsetTop - (groupContainer?.offsetTop ?? 0);
      item.x = item.el.offsetLeft - (groupContainer?.offsetLeft ?? 0);
      item.height = item.el.offsetHeight;
      item.width = item.el.offsetWidth;
      item.measuredHeight = item.height;
      item.measuredAtWidth = item.width;
      item.scalableHeight = measureScalableHeight(item.el);
      item.fixedHeight = item.measuredHeight - item.scalableHeight;
    }
    this.lastMeasuredCardWidth = this.virtualItems[0]?.width ?? 0;
  }

  private updateCachedGroupOffsets(force = false): void {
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

  /** Mark group offsets stale and recompute from DOM. */
  private refreshGroupOffsets(): void {
    this.groupOffsetsDirty = true;
    this.updateCachedGroupOffsets();
  }

  private unmountVirtualItem(item: VirtualItem): void {
    if (!item.el) return;
    // A focused card must survive the cull: unmounting it drops DOM focus to
    // body, and the focusout handler then clears the ring. One extra mounted
    // card is far cheaper than the state a post-hoc focus restore would need.
    // holdsFocus covers a focused link inside the card, not just the card.
    if (
      holdsFocus(item.el) ||
      (this.settleAnchorPath != null &&
        item.el.dataset.path === this.settleAnchorPath)
    )
      return;
    if (this.focusState.hoveredEl === item.el) {
      this.focusState.hoveredEl = null;
    }

    // Detached: the placeholder takes the card's place via replaceWith, which
    // createEl's parent option cannot express. The window-level createDiv leaves
    // it unparented while keeping it in the card's own document.
    const placeholder = getOwnerWindow(item.el).createDiv({
      cls: 'dynamic-views-grid-placeholder',
    });
    placeholder.style.height = `${item.height}px`;
    placeholder.style.minHeight = `${item.height}px`;

    item.el.replaceWith(placeholder);
    this.placeholderEls.set(item, placeholder);

    item.handle?.cleanup();
    this.cardRenderer.abortCardRerenderControllers(item.el);
    this.cardResizeObserver?.unobserve(item.el);
    this.scrollMountLockedEls.delete(item.el);
    // Hint WKWebView to release decoded image bitmaps sooner
    for (const img of item.el.querySelectorAll('img')) {
      img.removeAttribute('src');
      img.removeAttribute('srcset');
    }
    item.el = null;
    item.handle = null;
  }

  private mountVirtualItem(
    item: VirtualItem,
    settings: ResolvedSettings
  ): void {
    const placeholder = this.placeholderEls.get(item);
    if (!placeholder?.isConnected) return;

    // Deferred mount creates CardData before background content loads.
    // Re-read from the now-warm instance cache so mounted cards have content.
    if (!item.hasBeenMounted) {
      const file = item.entry.file;
      const preview = this.contentCache.textPreviews.get(file);
      if (preview && !item.cardData.textPreview) {
        item.cardData.textPreview = preview;
      }
      const outcome = this.contentCache.images.get(file);
      if (outcome?.images && !item.cardData.imageUrl) {
        item.cardData.imageUrl = outcome.images;
      }
      if (outcome?.color && !item.cardData.imageColor) {
        item.cardData.imageColor = outcome.color;
      }
      if (outcome?.icon && !item.cardData.imageIcon) {
        item.cardData.imageIcon = outcome.icon;
      }
      if (outcome?.emoji && !item.cardData.imageEmoji) {
        item.cardData.imageEmoji = outcome.emoji;
      }
    }

    const renderTarget = this.measureLane ?? placeholder.parentElement!;

    const handle = this.renderCard(
      renderTarget,
      item.cardData,
      item.entry,
      item.index,
      settings,
      item.hasBeenMounted ? { skipImageFade: true } : undefined
    );

    const isRemount = item.hasBeenMounted;
    item.hasBeenMounted = true;

    if (this.measureLane) {
      // WebKit: render into measurement lane, run ALL deferred passes, read height
      syncResponsiveClasses([handle.el]);
      // Before the height read below — a continuation is worth a line of it.
      measureSubtitleContinuationForCards([handle.el]);
      setHoverScaleForCards([handle.el]);
      initializeScrollGradientsForCards([handle.el]);
      initializeTextPreviewClampForCards([handle.el]);

      const measuredHeight = handle.el.offsetHeight;
      const measuredWidth = handle.el.offsetWidth;
      const scalableHeight = measureScalableHeight(handle.el);

      // Height-lock to placeholder height before grid insertion (Mechanism 2)
      handle.el.style.height = `${item.height}px`;
      handle.el.classList.add('dynamic-views-height-locked');
      this.scrollMountLockedEls.add(handle.el);
      handle.el.classList.add('card-fade-in');
      if (isRemount) {
        // skip-image-fade already set inside renderCard before image handlers ran
        handle.el.classList.add('image-ready');
      }

      placeholder.replaceWith(handle.el);
      this.placeholderEls.delete(item);

      item.el = handle.el;
      item.handle = handle;
      item.measuredHeight = measuredHeight;
      item.height = measuredHeight; // Normalized to row height by recomputeYPositions
      item.measuredAtWidth = measuredWidth;
      item.scalableHeight = scalableHeight;
      item.fixedHeight = measuredHeight - scalableHeight;
    } else {
      // Desktop: height-lock + cached responsive state (no layout reads).
      // Deferred passes (gradients, clamp) in onMountRemeasure.
      placeholder.replaceWith(handle.el);
      this.placeholderEls.delete(item);

      handle.el.style.height = `${item.height}px`;
      handle.el.classList.add('dynamic-views-height-locked');
      handle.el.classList.add('card-fade-in');
      if (isRemount) {
        // skip-image-fade already set inside renderCard before image handlers ran
        handle.el.classList.add('image-ready');
      }

      item.el = handle.el;
      item.handle = handle;

      // Hover scale from cached dimensions (masonry parity) — avoids
      // offsetWidth/Height reads that force CSS Grid layout recalculation
      handle.el.style.setProperty(
        '--hover-scale-x',
        computeHoverScale(item.width)
      );
      handle.el.style.setProperty(
        '--hover-scale-y',
        computeHoverScale(item.height)
      );

      // Compact-mode from cached card width — avoids offsetWidth read
      const compactBreakpoint = getCompactBreakpoint();
      if (
        compactBreakpoint > 0 &&
        this.lastMeasuredCardWidth > 0 &&
        this.lastMeasuredCardWidth < compactBreakpoint
      ) {
        handle.el.classList.add('compact-mode');
      }

      this.newlyMountedEls.push(handle.el);
    }

    // Defer ResizeObserver for async height changes (image loads)
    const elToObserve = handle.el;
    this.win.requestAnimationFrame(() => {
      if (elToObserve.isConnected && this.cardResizeObserver) {
        this.cardResizeObserver.observe(elToObserve);
      }
    });
  }

  private syncVirtualScroll(): void {
    if (!this.virtualItems.length || !this.lastRenderedSettings) return;
    if (!this.hasUserScrolled) return;
    if (this.isLayoutBusy) return;
    // A collapsed pane makes every zone boundary 0..0, so the unmount branch below is true for EVERY mounted item — one sync straddling a tab hide (a pending scroll-idle timer, a queued frame, or a batch finishing hidden) tears down the whole grid, and nothing remounts it until the next scroll, leaving a blank view on return. Verified: 33 mounted -> 0, still blank after 5s idle. The return-side observers re-fire with real dimensions and rebuild from there.
    if (this.scrollEl.clientHeight === 0) return;

    const isTopLevel = !this.isMountRemeasuring;
    if (isTopLevel) this.frameMountCount = 0;
    const frameBudget = (this.lastColumnCount || 1) * GRID_ROW_BUDGET;

    const scrollTop = this.scrollEl.scrollTop;
    const paneHeight = this.scrollEl.clientHeight;

    // Tier 1 (mount zone): pane ± 1× paneHeight
    const visibleTop = scrollTop - paneHeight;
    const visibleBottom = scrollTop + paneHeight + paneHeight;

    // Hysteresis: wider unmount zone (0.25× gap) prevents boundary oscillation
    // during WebKit momentum deceleration (card enters mount zone → mounts →
    // next frame exits → unmounts → flicker). Only affects unmount decisions.
    const unmountTop = scrollTop - paneHeight * 1.25;
    const unmountBottom = scrollTop + paneHeight * 2.25;

    // Tier 2 (content-hidden zone): pane ± HIDDEN_BUFFER_MULTIPLIER × paneHeight
    // WebKit reflow loop with content-visibility toggling — skip on WebKit
    const useContentHidden = !Platform.isIosApp;
    const hiddenTop = scrollTop - paneHeight * HIDDEN_BUFFER_MULTIPLIER;
    const hiddenBottom =
      scrollTop + paneHeight * (HIDDEN_BUFFER_MULTIPLIER + 1);

    let mountedNew = false;
    const settings = this.lastRenderedSettings;
    const len = this.virtualItems.length;
    const columns = this.lastColumnCount || 1;
    const paneCenter = scrollTop + paneHeight / 2;

    // Velocity gate: suppress new row commits during rapid scrollTop changes
    // (scrollbar drag, trackpad flick). Finish current committed row but
    // don't start new ones at transient intermediate positions.
    const now = performance.now();
    const dt = now - this.lastSyncTime;
    const scrollDelta = scrollTop - this.lastSyncScrollTop;
    const velocity = dt > 0 ? (Math.abs(scrollDelta) / dt) * 1000 : 0;
    // Accumulated delta with direction-change reset (same pattern as
    // full-screen bar hide/show). Filters trackpad micro-reversals (19-39px)
    // during deceleration that would flip row selection order momentarily.
    if (
      (this.scrollDirectionAccum > 0 && scrollDelta < 0) ||
      (this.scrollDirectionAccum < 0 && scrollDelta > 0)
    ) {
      this.scrollDirectionAccum = 0;
    }
    this.scrollDirectionAccum += scrollDelta;
    if (this.scrollDirectionAccum > DIRECTION_ACCUM_THRESHOLD) {
      this.scrollingDown = true;
      this.scrollDirectionAccum = DIRECTION_ACCUM_THRESHOLD;
    } else if (this.scrollDirectionAccum < -DIRECTION_ACCUM_THRESHOLD) {
      this.scrollingDown = false;
      this.scrollDirectionAccum = -DIRECTION_ACCUM_THRESHOLD;
    }
    this.lastSyncScrollTop = scrollTop;
    this.lastSyncTime = now;
    const highVelocity = velocity > HIGH_VELOCITY_THRESHOLD;
    // Scrollbar jump or fast flick — treat landing position as fresh start.
    // Pre-jump direction and committed row are irrelevant at the new position.
    // Jump detection: high velocity AND delta > paneHeight = scrollbar
    // click-to-position or equivalent. Reset to cold start (topmost-first).
    // Fast flicks have high velocity but delta ≤ paneHeight — stay directional.
    const isJump = highVelocity && Math.abs(scrollDelta) > paneHeight;
    if (isJump) {
      this.jumpPending = true;
      this.committedRow = null;
      this.scrollingDown = scrollDelta > 0;
      this.scrollDirectionAccum = 0;
    }

    // Phase 1: Committed-row lock — mount up to GRID_ROW_BUDGET complete rows
    // per frame. Each loop iteration: validate committed row → mount it → or
    // pick the next row. Rows complete atomically before the next one starts.
    // Loop exits early if no items mounted in a pass (mount zone fully covered).

    for (let rowPass = 0; rowPass < GRID_ROW_BUDGET; rowPass++) {
      let rowMountedThisPass = false;
      if (this.frameMountCount >= frameBudget) break;

      // Step 1: Validate committed row (still has unmounted items in mount zone?)
      if (this.committedRow) {
        const groupItems = this.virtualItemsByGroup.get(
          this.committedRow.groupKey
        );
        if (groupItems) {
          const rowStart = this.committedRow.rowStart;
          const rowEnd = Math.min(rowStart + columns, groupItems.length);
          const off = this.cachedGroupOffsets.get(this.committedRow.groupKey);
          let hasWork = false;
          if (off !== undefined) {
            for (let j = rowStart; j < rowEnd; j++) {
              const it = groupItems[j];
              if (!it.el && it.height > 0) {
                const top = off + it.y;
                if (top + it.height > visibleTop && top < visibleBottom) {
                  hasWork = true;
                  break;
                }
              }
            }
          }
          if (!hasWork) this.committedRow = null;
        } else {
          this.committedRow = null;
        }
      }

      // Step 2: Mount from committed row
      if (this.committedRow) {
        const groupItems = this.virtualItemsByGroup.get(
          this.committedRow.groupKey
        )!;
        const rowStart = this.committedRow.rowStart;
        const rowEnd = Math.min(rowStart + columns, groupItems.length);
        const off = this.cachedGroupOffsets.get(this.committedRow.groupKey)!;
        const reverse = this.committedRow.reverse;

        const step2 = this.mountRowRange(
          groupItems,
          rowStart,
          rowEnd,
          off,
          reverse,
          settings,
          visibleTop,
          visibleBottom,
          columns
        );
        if (step2.mountedNew) mountedNew = true;
        if (step2.mounted > 0) rowMountedThisPass = true;
        this.frameMountCount += step2.mounted;
      }

      // Step 3: If no committed row, find closest unmounted row.
      // Cold start (first open or jump): visible rows topmost-first, left-to-right.
      // Continuous scroll: directional — topmost for scroll-down, bottommost for
      // scroll-up. Suppressed during high velocity to avoid transient positions —
      // except jumps, which ARE the final position (single discrete event).
      if (!this.committedRow && (!highVelocity || isJump)) {
        // Cold start: first open (!hasCommittedAnyRow) or jump (jumpPending).
        // jumpPending stays active until all visible rows are mounted — prevents
        // premature switch to directional after the first cold start row commits.
        const coldStart = this.jumpPending || !this.hasCommittedAnyRow;

        let bestGroupKey: string | undefined;
        let bestRowStart = -1;
        let bestRowTop = Infinity;
        let bestRowBottom = -Infinity;
        let bestDist = Infinity;
        let bestIsVisible = false;
        let hasVisibleUnmounted = false;

        for (const [groupKey, groupItems] of this.virtualItemsByGroup) {
          const off = this.cachedGroupOffsets.get(groupKey);
          if (off === undefined) continue;

          for (let i = 0; i < groupItems.length; i += columns) {
            const rowEnd = Math.min(i + columns, groupItems.length);
            let hasUnmounted = false;
            let rowTop = Infinity;
            let rowBottom = -Infinity;

            for (let j = i; j < rowEnd; j++) {
              const it = groupItems[j];
              if (it.height === 0) continue;
              const top = off + it.y;
              const bot = top + it.height;
              if (top < rowTop) rowTop = top;
              if (bot > rowBottom) rowBottom = bot;
              if (!it.el) hasUnmounted = true;
            }

            if (!hasUnmounted) continue;
            if (rowBottom <= visibleTop || rowTop >= visibleBottom) continue;

            // Actual pane (not mount zone) — prioritize rows the user can see
            const isVisible =
              rowTop < scrollTop + paneHeight && rowBottom > scrollTop;
            if (isVisible) hasVisibleUnmounted = true;
            const dist = Math.abs((rowTop + rowBottom) / 2 - paneCenter);

            if (coldStart) {
              // Cold start (first open or jump): visible rows topmost-first,
              // then buffer by center proximity. Always top-to-bottom.
              if (isVisible && !bestIsVisible) {
                bestIsVisible = true;
                bestRowTop = rowTop;
                bestDist = dist;
                bestGroupKey = groupKey;
                bestRowStart = i;
              } else if (isVisible && bestIsVisible && rowTop < bestRowTop) {
                bestRowTop = rowTop;
                bestGroupKey = groupKey;
                bestRowStart = i;
              } else if (!isVisible && !bestIsVisible && dist < bestDist) {
                bestDist = dist;
                bestGroupKey = groupKey;
                bestRowStart = i;
              }
            } else {
              // Continuous scroll: directional — topmost for scroll-down,
              // bottommost for scroll-up.
              if (this.scrollingDown) {
                if (rowTop < bestRowTop) {
                  bestRowTop = rowTop;
                  bestGroupKey = groupKey;
                  bestRowStart = i;
                }
              } else {
                if (rowBottom > bestRowBottom) {
                  bestRowBottom = rowBottom;
                  bestGroupKey = groupKey;
                  bestRowStart = i;
                }
              }
            }
          }
        }

        // Clear jumpPending once all visible rows are mounted — transition
        // from cold start (topmost-first) to directional for buffer rows.
        if (this.jumpPending && !hasVisibleUnmounted) {
          this.jumpPending = false;
        }

        if (bestRowStart >= 0) {
          const groupItems = this.virtualItemsByGroup.get(bestGroupKey)!;
          const rowEnd = Math.min(bestRowStart + columns, groupItems.length);
          const off = this.cachedGroupOffsets.get(bestGroupKey)!;
          const rowBtm =
            off + groupItems[bestRowStart].y + groupItems[bestRowStart].height;
          this.committedRow = {
            groupKey: bestGroupKey,
            rowStart: bestRowStart,
            reverse: coldStart ? rowBtm <= scrollTop : !this.scrollingDown,
          };
          this.hasCommittedAnyRow = true;
          const reverse = this.committedRow.reverse;

          const step3 = this.mountRowRange(
            groupItems,
            bestRowStart,
            rowEnd,
            off,
            reverse,
            settings,
            visibleTop,
            visibleBottom,
            columns
          );
          if (step3.mountedNew) mountedNew = true;
          if (step3.mounted > 0) rowMountedThisPass = true;
          this.frameMountCount += step3.mounted;
        }
      }

      if (!rowMountedThisPass) break;
    }

    // Phase 2: Content-hidden, unmount, restore, budgetExhausted detection.
    // Order-independent — forward scan.
    let budgetExhausted = false;
    const revealedEls: HTMLElement[] = [];

    for (let i = 0; i < len; i++) {
      const item = this.virtualItems[i];
      if (item.height === 0) continue;
      const containerOffsetY = this.cachedGroupOffsets.get(item.groupKey);
      if (containerOffsetY === undefined) continue;

      const itemTop = containerOffsetY + item.y;
      const itemBottom = itemTop + item.height;
      const inMountZone = itemBottom > visibleTop && itemTop < visibleBottom;

      if (inMountZone) {
        if (!item.el) {
          budgetExhausted = true;
        } else if (item.el.classList.contains(CONTENT_HIDDEN_CLASS)) {
          item.el.classList.remove(CONTENT_HIDDEN_CLASS);
          item.el.style.removeProperty('contain-intrinsic-height');
          revealedEls.push(item.el);
        }
      } else if (
        useContentHidden &&
        itemBottom > hiddenTop &&
        itemTop < hiddenBottom
      ) {
        if (item.el && !item.el.classList.contains(CONTENT_HIDDEN_CLASS)) {
          item.el.classList.add(CONTENT_HIDDEN_CLASS);
          item.el.style.setProperty(
            'contain-intrinsic-height',
            `${Math.max(0, item.height - (this.cardVerticalPadding ?? 0))}px`
          );
        }
      } else if (itemTop >= unmountBottom || itemBottom <= unmountTop) {
        if (item.el) {
          this.unmountVirtualItem(item);
        }
      }
      // Items between mount zone and unmount zone: leave as-is (hysteresis)
    }

    // Once after the loop, never per item inside it — a per-item call interleaves
    // reads and writes. Unforced: a warm entry means the card's state was never
    // touched while hidden, and every path that can invalidate it either moves
    // titleEl.clientWidth or is itself forced.
    measureSubtitleContinuationForCards(revealedEls);

    // Run deferred passes inline (same RAF) so height changes + scroll
    // compensation happen before browser paints — invisible to the user.
    if (mountedNew) {
      if (this.measureLane) {
        // Pre-measured cards: recompute row heights, sync placeholders
        this.recomputeYPositions();
        for (const item of this.virtualItems) {
          if (item.el && this.scrollMountLockedEls.has(item.el)) {
            item.el.style.height = `${item.height}px`;
          } else if (!item.el) {
            const ph = this.placeholderEls.get(item);
            if (ph) {
              ph.style.height = `${item.height}px`;
              ph.style.minHeight = `${item.height}px`;
            }
          }
        }
        this.groupOffsetsDirty = true;
        this.updateCachedGroupOffsets();
      } else {
        this.onMountRemeasure();
      }
    }

    // Budget exceeded — schedule another sync frame to mount remaining cards.
    // Skip during high velocity: the scroll handler will re-trigger sync anyway,
    // and rescheduling causes wasted O(N) loops with no mounting. Jumps are
    // exempt — single discrete event with no follow-up scroll to re-trigger.
    if (budgetExhausted && (!highVelocity || isJump)) {
      this.scheduleVirtualScrollSync();
    }
  }

  private scheduleMountRemeasure(): void {
    if (this.mountRemeasureTimeout !== null) return;
    if (this.isLayoutBusy) return;
    this.mountRemeasureTimeout = window.setTimeout(() => {
      this.mountRemeasureTimeout = null;
      this.onMountRemeasure();
    }, MOUNT_REMEASURE_MS);
  }

  /** Mount items in [rowStart, rowEnd) that fall inside the mount zone, up to maxMounts. */
  private mountRowRange(
    groupItems: VirtualItem[],
    rowStart: number,
    rowEnd: number,
    off: number,
    reverse: boolean,
    settings: ResolvedSettings,
    visibleTop: number,
    visibleBottom: number,
    maxMounts: number
  ): { mounted: number; mountedNew: boolean } {
    let mounted = 0;
    let mountedNew = false;
    for (
      let j = reverse ? rowEnd - 1 : rowStart;
      reverse ? j >= rowStart : j < rowEnd;
      reverse ? j-- : j++
    ) {
      if (mounted >= maxMounts) break;
      const it = groupItems[j];
      if (it.el || it.height === 0) continue;
      const top = off + it.y;
      if (top + it.height > visibleTop && top < visibleBottom) {
        this.mountVirtualItem(it, settings);
        mountedNew = true;
        mounted++;
      }
    }
    return { mounted, mountedNew };
  }

  // TEMP DEBUG — kept intentionally for ongoing mount ordering work.
  // Toggle: __slowMount() / __slowMount(false). Auditors: ignore.
  debugSlowMount = false;

  private scheduleVirtualScrollSync(): void {
    if (this.virtualScrollRafId !== null) return;
    const delay = this.debugSlowMount ? 15 : 1;
    let remaining = delay;
    const step = () => {
      if (--remaining > 0) {
        this.win.requestAnimationFrame(step);
        return;
      }
      this.virtualScrollRafId = null;
      // Offsets come from getBoundingClientRect on the group containers, which read 0 while the pane is collapsed — caching those would poison every absolute position until the next refresh. syncVirtualScroll bails on the same condition, so skipping both is the whole frame.
      if (this.scrollEl.clientHeight === 0) return;
      this.updateCachedGroupOffsets();
      this.syncVirtualScroll();
    };
    this.virtualScrollRafId = this.win.requestAnimationFrame(step);
  }

  private setupCardResizeObserver(): void {
    const currentWindow = getOwnerWindow(this.containerEl);
    if (this.cardResizeObserver && this.observerWindow === currentWindow)
      return;

    this.observerWindow = currentWindow;
    this.cardResizeObserver?.disconnect();
    this.cardResizeObserver = new currentWindow.ResizeObserver(() => {
      if (this.lastMeasuredCardWidth === 0 || !this.lastRenderedSettings)
        return;
      if (this.isLayoutBusy) {
        this.cardResizeDirty = true;
        return;
      }
      // During mount remeasure: set dirty flag, don't double-remeasure.
      // onMountRemeasure will check the flag and reschedule.
      if (this.mountRemeasureTimeout !== null || this.isMountRemeasuring) {
        this.cardResizeDirty = true;
        return;
      }
      // WebKit momentum: defer all remeasure work — CSS Grid row reflow
      // from height reads/writes causes visible content shifting during
      // compositor-driven inertial deceleration
      if (
        this.measureLane &&
        !this.touchActive &&
        performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS
      ) {
        this.cardResizeDirty = true;
        return;
      }

      if (this.cardResizeRafId !== null) {
        this.win.cancelAnimationFrame(this.cardResizeRafId);
      }
      this.cardResizeRafId = this.win.requestAnimationFrame(() => {
        this.cardResizeRafId = null;
        if (!this.containerEl?.isConnected) return;
        // A background tab collapses the pane to 0x0, which is itself a resize and fires this observer. Nothing downstream can measure anything, and the cards going 0 -> real on return re-fires this same observer, so nothing needs flagging dirty. That recovery argument is specific to a collapse that zeroes the card boxes; a pane forced to zero height with its cards still laid out would drop a resize here, which the next scroll, mount or data trigger then repairs.
        if (this.scrollEl.clientHeight === 0) return;
        if (this.lastMeasuredCardWidth === 0 || !this.lastRenderedSettings)
          return;
        if (this.isLayoutBusy) {
          this.cardResizeDirty = true;
          return;
        }
        // Re-check momentum inside RAF — may have entered momentum between
        // the outer callback and this frame
        if (
          this.measureLane &&
          !this.touchActive &&
          performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS
        ) {
          this.cardResizeDirty = true;
          return;
        }
        this.remeasureMountedCards();
        this.equalizeRowCoverHeights();
        this.equalizeRowPosterHeights();
      });
    });
  }

  /** Release height locks from scroll mounts (WebKit only).
   *  Deferred during WebKit momentum — row reflow from lock release causes
   *  visible content shifts during compositor deceleration. */
  private releaseScrollMountLocks(): void {
    if (this.scrollMountLockedEls.size === 0 && !this.cardResizeDirty) return;

    // Defer until momentum ends
    if (
      !this.touchActive &&
      performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS
    ) {
      const remaining =
        MOMENTUM_GUARD_MS - (performance.now() - this.lastTouchEndTime) + 50;
      this.scrollIdleTimeout = window.setTimeout(() => {
        this.scrollIdleTimeout = null;
        this.releaseScrollMountLocks();
      }, remaining);
      return;
    }

    for (const el of this.scrollMountLockedEls) {
      if (el.isConnected) {
        el.style.removeProperty('height');
        el.removeClass('dynamic-views-height-locked');
      }
    }
    this.scrollMountLockedEls.clear();
    this.cardResizeDirty = false;
    this.remeasureMountedCards();
    this.equalizeRowCoverHeights();
    this.equalizeRowPosterHeights();
  }

  private remeasureMountedCards(): void {
    const feedEl = this.feedContainerRef.current;
    if (!feedEl?.isConnected) return;

    // A background tab collapses the pane to 0x0, so every card's offsetHeight reads 0. Without this guard the drift check below reads that as real shrinkage, writes height 0 onto every item and flattens the y positions; on return the anchor loop then skips the zero-height first row, anchors to row 2 and compensates the view down by a full row height. Nothing is measurable at zero height, so there is no work to defer either.
    if (this.scrollEl.clientHeight === 0) return;

    // Check for height drift in mounted cards
    let needsReposition = false;
    for (const item of this.virtualItems) {
      if (item.el && Math.abs(item.el.offsetHeight - item.height) > 1) {
        needsReposition = true;
        break;
      }
    }
    if (!needsReposition) return;

    // Scroll anchoring: record first visible mounted card
    const scrollTop = this.scrollEl.scrollTop;
    let anchorItem: VirtualItem | null = null;
    let anchorOldY = 0;

    for (const item of this.virtualItems) {
      if (!item.el) continue;
      const offset = this.cachedGroupOffsets.get(item.groupKey) ?? 0;
      const absY = offset + item.y;
      if (absY + item.height > scrollTop) {
        anchorItem = item;
        anchorOldY = absY;
        break;
      }
    }

    // Remeasure all mounted cards, keep estimates for unmounted
    for (const item of this.virtualItems) {
      if (item.el) {
        item.height = item.el.offsetHeight;
        item.measuredHeight = item.height;
        item.measuredAtWidth = item.el.offsetWidth;
        item.scalableHeight = measureScalableHeight(item.el);
        item.fixedHeight = item.measuredHeight - item.scalableHeight;
      }
    }

    // Recompute y positions from row heights
    this.recomputeYPositions();

    // Update placeholder heights BEFORE group offsets (order matters)
    for (const item of this.virtualItems) {
      if (!item.el) {
        const placeholder = this.placeholderEls.get(item);
        if (placeholder) {
          placeholder.style.height = `${item.height}px`;
          placeholder.style.minHeight = `${item.height}px`;
        }
      }
    }

    // Update group offsets AFTER placeholders (depends on correct DOM heights)
    this.refreshGroupOffsets();

    // Scroll compensation
    if (anchorItem) {
      const newOffset = this.cachedGroupOffsets.get(anchorItem.groupKey) ?? 0;
      const newAbsY = newOffset + anchorItem.y;
      const delta = newAbsY - anchorOldY;
      if (Math.abs(delta) > 1) {
        // WebKit: skip scrollTop writes during momentum — kills compositor deceleration.
        // DOM mutations are safe (confirmed empirically), only scrollTop writes kill momentum.
        if (
          this.measureLane &&
          !this.touchActive &&
          performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS
        ) {
          // Skip — momentum active. Compensation deferred to lock release.
        } else {
          this.scrollEl.scrollTop = scrollTop + delta;
          // Count only writes that actually moved scrollTop — no-op writes (clamp boundary, sub-pixel) fire no scroll event, and counting them would swallow a real user scroll
          if (this.scrollEl.scrollTop !== scrollTop) {
            this.compensatingScrollCount++;
          }
        }
        // Clear committed row only when compensation shifted scrollTop —
        // syncVirtualScroll will re-select the topmost visible row at the new position.
        this.committedRow = null;
      }
    }

    // Recursive sync is NOT redundant — recomputeYPositions shifted item.y,
    // refreshGroupOffsets shifted cachedGroupOffsets, and scroll compensation
    // shifted scrollTop. All three zone-boundary inputs changed, so items may
    // now belong to different zones. The needsReposition early-exit above
    // ensures this only runs when heights actually drifted.
    this.syncVirtualScroll();

    // Viewport may be underfilled after cards shrank (e.g., CSS-only setting change)
    this.checkAndLoadMore();
  }

  private recomputeYPositions(): void {
    const columns = this.lastColumnCount;
    const gap = getCardSpacing(this.containerEl);
    // Column geometry for unmounted items, matching how the render path sizes
    // the measure lane. An unmounted item has no element, so its x can never be
    // measured from offsetLeft the way a mounted one is.
    const containerWidth = this.containerEl.getBoundingClientRect().width;
    const columnWidth = (containerWidth - (columns - 1) * gap) / columns;

    for (const [, groupItems] of this.virtualItemsByGroup) {
      let y = 0;
      for (let i = 0; i < groupItems.length; i += columns) {
        const rowEnd = Math.min(i + columns, groupItems.length);
        let rowHeight = 0;
        for (let j = i; j < rowEnd; j++) {
          rowHeight = Math.max(rowHeight, groupItems[j].measuredHeight);
        }
        for (let j = i; j < rowEnd; j++) {
          groupItems[j].y = y;
          groupItems[j].height = rowHeight; // Stretch normalization
          // Mounted items keep their measured x — offsetLeft is authoritative
          // and avoids subpixel drift. An unmounted one otherwise keeps the
          // column it last mounted into, which a column-count change turns into
          // a phantom position that keyboard navigation then reads.
          if (!groupItems[j].el) {
            groupItems[j].x = (j - i) * (columnWidth + gap);
            groupItems[j].width = columnWidth;
          }
        }
        y += rowHeight + gap;
      }
    }
  }

  /**
   * When fixed height is OFF in Grid, equalize aspect ratios within each row
   * so all cards match the tallest image. Batch reads then writes to avoid
   * interleaved reflows. Used by both cover and poster equalization.
   */
  private equalizeRowHeights(config: {
    expectedFormat: string;
    matchCard: (el: HTMLElement) => boolean;
    /** Cards failing this contribute ratio 0 instead of their own value.
     *  Omitted = every matched card contributes. */
    hasRatio?: (el: HTMLElement) => boolean;
    /** Body classes under which Grid keeps the full slider height instead of trimming. */
    fixedClasses: { masonry: string; none: string };
    cssVariable: string;
  }): void {
    if (!this.containerEl?.isConnected) return;
    // Format check first: it costs nothing, and one of the two equalize calls in every remeasure trio always mismatches. Reading clientHeight above it would make those calls force a layout flush — on a cover grid the poster pass's read lands right after the cover pass's --row-cover-aspect-ratio writes.
    if (this.lastRenderedSettings?.imageFormat !== config.expectedFormat)
      return;
    // Same collapsed-pane bail as remeasureMountedCards: a background tab invalidates every card's style data, so the per-card --actual-aspect-ratio reads below each force a full recalc rather than hitting clean style. Measured at ~12x the laid-out cost, to equalize rows nobody can see that are recomputed on return anyway.
    if (this.scrollEl.clientHeight === 0) return;

    const body = this.containerEl.ownerDocument.body;
    // Grid trims by default; only -masonry or -none keeps the full slider height.
    // Matches the CSS :not(-masonry, -none) gate — no class = trimming.
    const { masonry, none } = config.fixedClasses;
    const isFixedHeightActive =
      body.classList.contains(masonry) || body.classList.contains(none);

    if (isFixedHeightActive) {
      // Clear stale values when fixed height is active
      for (const [, groupItems] of this.virtualItemsByGroup) {
        for (const item of groupItems) {
          if (item.el?.isConnected && config.matchCard(item.el)) {
            item.el.style.removeProperty(config.cssVariable);
          }
        }
      }
      return;
    }

    const columns = this.lastColumnCount;
    if (columns <= 0) return;

    // Single traversal: collect matching cards with indices, read ratios, equalize per row
    for (const [, groupItems] of this.virtualItemsByGroup) {
      const indexedCards: { index: number; el: HTMLElement }[] = [];
      for (let i = 0; i < groupItems.length; i++) {
        const el = groupItems[i].el;
        if (el?.isConnected && config.matchCard(el)) {
          indexedCards.push({ index: i, el });
        }
      }

      // Read phase: batch all getComputedStyle reads. Cards that failed the
      // hasRatio gate contribute 0 without a read — a failed image keeps a real
      // --actual-aspect-ratio (image-loader writes the fallback at the same
      // moment the has-poster class is dropped), so an isNaN check would let
      // that stale value poison the row max.
      const ratios: { index: number; el: HTMLElement; ratio: number }[] = [];
      for (const { index, el } of indexedCards) {
        if (config.hasRatio && !config.hasRatio(el)) {
          ratios.push({ index, el, ratio: 0 });
          continue;
        }
        const raw = this.win
          .getComputedStyle(el)
          .getPropertyValue('--actual-aspect-ratio');
        const ratio = parseFloat(raw);
        ratios.push({ index, el, ratio: isNaN(ratio) ? 0 : ratio });
      }

      // Group by row and find max per row
      const rowMaxes = new Map<number, number>();
      for (const { index, ratio } of ratios) {
        const row = Math.floor(index / columns);
        const current = rowMaxes.get(row) ?? 0;
        if (ratio > current) rowMaxes.set(row, ratio);
      }

      // Write phase: all cards in a row get the row max — imageless cards
      // (ratio 0) match the tallest image. All-empty rows get 0.
      for (const { index, el } of ratios) {
        const row = Math.floor(index / columns);
        const maxRatio = rowMaxes.get(row) ?? 0;
        el.style.setProperty(config.cssVariable, maxRatio.toString());
      }
    }
  }

  private equalizeRowCoverHeights(): void {
    this.equalizeRowHeights({
      expectedFormat: 'cover',
      matchCard: (el) =>
        (el.classList.contains('card-cover-top') ||
          el.classList.contains('card-cover-bottom')) &&
        el.classList.contains('image-format-cover'),
      fixedClasses: {
        masonry: TRIM_COVER_BARS_MASONRY,
        none: TRIM_COVER_BARS_NONE,
      },
      cssVariable: '--row-cover-aspect-ratio',
    });
  }

  private equalizeRowPosterHeights(): void {
    this.equalizeRowHeights({
      expectedFormat: 'poster',
      // Imageless poster cards are matched too — they take the row's ratio so
      // every card in the row resolves to the same height.
      matchCard: (el) => el.classList.contains('image-format-poster'),
      hasRatio: (el) => el.classList.contains('has-poster'),
      fixedClasses: {
        masonry: TRIM_POSTER_BARS_MASONRY,
        none: TRIM_POSTER_BARS_NONE,
      },
      cssVariable: '--row-poster-aspect-ratio',
    });
  }

  private onMountRemeasure(): void {
    if (!this.containerEl?.isConnected) return;
    if (this.lastMeasuredCardWidth <= 0) return;
    if (!this.lastRenderedSettings) return;
    if (this.isLayoutBusy) {
      // Reschedule — layout-modifying operation in progress
      this.scheduleMountRemeasure();
      return;
    }

    this.isMountRemeasuring = true;

    // Run deferred expensive passes on newly mounted cards only
    const newEls = this.newlyMountedEls.filter((el) => el.isConnected);
    this.newlyMountedEls = [];

    if (newEls.length) {
      // Release height locks BEFORE deferred passes — passes must see natural
      // card height (matching initial render order). Running passes while
      // height-locked produces different text clamp/gradient results → drift.
      for (const el of newEls) {
        el.style.removeProperty('height');
        el.removeClass('dynamic-views-height-locked');
      }

      // Full responsive sync + hover scale after lock release — corrects
      // cached approximations from mountVirtualItem. Batched: 1 forced
      // layout for all newly mounted cards instead of per-card.
      syncResponsiveClasses(newEls);
      measureSubtitleContinuationForCards(newEls);
      setHoverScaleForCards(newEls);

      initializeScrollGradientsForCards(newEls);
      initializeTextPreviewClampForCards(newEls);
    }

    this.remeasureMountedCards();
    this.equalizeRowCoverHeights();
    this.equalizeRowPosterHeights();

    // Defer clearing — ResizeObserver callbacks from lock release fire
    // between RAF and paint (same frame). Previously-mounted cards in
    // the same row also resize when the row height changes. Keep the
    // guard active so those RO callbacks set cardResizeDirty instead
    // of triggering a second (oscillating) remeasure.
    this.win.requestAnimationFrame(() => {
      this.isMountRemeasuring = false;
      if (this.cardResizeDirty) {
        this.cardResizeDirty = false;
        this.remeasureMountedCards();
        this.equalizeRowCoverHeights();
        this.equalizeRowPosterHeights();
      }
    });
  }
  /** One-time unbounded mount for deferred-mount restore.
   *  Mounts all items in pane ± 1 paneHeight, then runs post-mount processing. */
  private mountDeferredCards(): void {
    if (!this.virtualItems.length || !this.lastRenderedSettings) return;
    const scrollTop = this.scrollEl.scrollTop;
    const paneHeight = this.scrollEl.clientHeight;
    const settings = this.lastRenderedSettings;

    const mountTop = scrollTop - paneHeight;
    const mountBottom = scrollTop + paneHeight * 2;

    for (const item of this.virtualItems) {
      if (item.el) continue;
      if (item.height === 0) continue;
      const offset = this.cachedGroupOffsets.get(item.groupKey);
      if (offset === undefined) continue;
      const itemTop = offset + item.y;
      const itemBottom = itemTop + item.height;
      if (itemBottom > mountTop && itemTop < mountBottom) {
        this.mountVirtualItem(item, settings);
      }
    }

    // Cache card vertical padding from first real card (placeholders have no padding)
    const firstMounted = this.virtualItems.find((it) => it.el);
    if (firstMounted?.el) this.cacheCardVerticalPadding(firstMounted.el);

    // Post-mount processing via existing pipeline
    if (this.newlyMountedEls.length > 0) {
      this.onMountRemeasure();
    }
  }

  // #endregion Virtual scroll
  // #region Keyboard navigation
  private getVirtualRects(): VirtualCardRect[] {
    return this.virtualItems.map((item, arrayIndex) => {
      // Add group offset to y for absolute positioning.
      // Without this, all groups overlap near y=0.
      const groupOffsetY = this.cachedGroupOffsets.get(item.groupKey) ?? 0;
      return {
        index: arrayIndex, // Array position — stable identity
        x: item.x, // Already absolute (groups span full width via subgrid)
        y: item.y + groupOffsetY, // Convert group-local to absolute
        width: item.width,
        height: item.height,
        el: item.el,
      };
    });
  }

  private mountVirtualItemByIndex(arrayIndex: number): HTMLElement | null {
    const item = this.virtualItems[arrayIndex];
    if (!item) return null;
    if (item.el) return item.el;
    if (!this.lastRenderedSettings) return null;
    this.mountVirtualItem(item, this.lastRenderedSettings);
    if (item.el) this.scheduleMountRemeasure();
    return item.el;
  }
  // #endregion Keyboard navigation
  // #region Cleanup
  onunload(): void {
    this.scrollPreservation?.cleanup();
    this.teardownObservers();
    if (this.trailingUpdate.timeoutId !== null) {
      window.clearTimeout(this.trailingUpdate.timeoutId);
    }
    if (this.templateCooldownRef.value !== null) {
      window.clearTimeout(this.templateCooldownRef.value);
    }
    // Clean up scroll-related resources
    if (this.scrollThrottle.listener) {
      this.scrollEl.removeEventListener('scroll', this.scrollThrottle.listener);
    }
    if (this.scrollThrottle.timeoutId !== null) {
      window.clearTimeout(this.scrollThrottle.timeoutId);
    }
    this.measureLane?.remove();
    this.measureLane = null;
    this.scrollMountLockedEls.clear();
    if (this.scrollIdleTimeout !== null) {
      window.clearTimeout(this.scrollIdleTimeout);
      this.scrollIdleTimeout = null;
    }
    if (this.scrollIdleSyncId !== null) {
      window.clearTimeout(this.scrollIdleSyncId);
      this.scrollIdleSyncId = null;
    }
    clearViewContainerStyles(this.containerEl);
    this.teardownEmbedScrollFade();
    this.touchAbort?.abort();
    this.renderState.abortController?.abort();
    this.focusCleanup?.();
    this.cardRenderer.cleanup(true); // Force viewer cleanup on view destruction
  }

  focus(): void {
    this.containerEl.focus({ preventScroll: true });
  }
  // #endregion Cleanup

  getEphemeralState(): Record<string, unknown> {
    if (!this.scrollEl?.isConnected || this.scrollEl.scrollHeight <= 0)
      return {};
    this.updateCachedGroupOffsets(true);
    const anchor = getScrollAnchor(
      this.virtualItems,
      this.cachedGroupOffsets,
      this.scrollEl.scrollTop,
      this.scrollEl.clientHeight
    );
    if (!anchor) return {};
    return {
      scroll: {
        anchorPath: anchor.path,
        anchorOffset: anchor.offset,
        anchorIndex: anchor.index,
        columns: this.lastColumnCount,
        count: this.virtualItemCount,
        height: this.scrollEl.scrollHeight,
      } satisfies AnchorScrollState,
    };
  }

  /** Consume pending ephemeral scroll (back/forward nav). Returns true if consumed. */
  private restoreEphemeralScroll(): boolean {
    if (!this.scrollRestoreState) return false;
    const state = this.scrollRestoreState;
    this.scrollRestoreState = null;
    if (!this.scrollEl.isConnected || this.scrollEl.scrollHeight <= 0)
      return false;

    if ('anchorPath' in state) {
      this.updateCachedGroupOffsets(true);
      const anchorTop = getAnchorTop(
        state.anchorPath,
        this.virtualItems,
        this.cachedGroupOffsets
      );
      if (anchorTop === null) {
        this.scrollEl.scrollTop = 0;
      } else if (this.lastColumnCount === state.columns) {
        this.scrollEl.scrollTop = anchorTop + state.anchorOffset;
      } else {
        const navGap = getCardSpacing(this.containerEl);
        this.scrollEl.scrollTop = anchorTop - navGap;
      }
    } else {
      this.scrollEl.scrollTop = state.top;
    }
    this.scrollPreservation?.clearSavedPosition();
    return true;
  }
}

/** Export options for registration — type assertion needed because Obsidian's
 * official type is `() => BasesAllOptions[]` but runtime passes BasesViewConfig */
export const cardViewOptions = ((config: BasesViewConfig) =>
  getBasesViewOptions('grid', config)) as unknown as () => BasesAllOptions[];
