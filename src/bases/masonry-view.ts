/**
 * Bases Masonry View
 * Masonry layout view using Bases API
 */

import { BasesEntry, Platform, QueryController } from 'obsidian';
import { CardData } from '../core/card-data';
import {
  basesEntryToCardData,
  createCardDataContext,
  transformBasesEntries,
} from '../core/data-transform';
import { getCardSpacing } from '../utils/card-spacing';
import { MASONRY_CONTAINER_CLASS, MASONRY_VIEW_TYPE } from '../constants';
import {
  computeRenderHashes,
  detectEntryChanges,
  commitMtimes,
  applyMovedMtimes,
  findMovedPaths,
  chooseRenderPath,
  scheduleLateConfigRechecks,
  cancelLateConfigRechecks,
  applyCustomClasses,
  sameFoldSet,
} from './change-detection';
import {
  CardViewShared,
  createRevealCatchUp,
  findGroupFirstIndex,
  type GroupExpansion,
} from './card-view-shared';
import {
  initializeScrollGradients,
  initializeScrollGradientsForCards,
} from '../core/scroll-gradient';
import {
  clipPosterStaticOverflowBatch,
  isClippablePosterCard,
  isRatioSizedPoster,
} from '../core/poster';
import {
  assignMasonryColumns,
  calculateMasonryLayout,
  calculateMasonryDimensions,
  calculateIncrementalMasonryLayout,
  repositionWithStableColumns,
  computeGreedyColumnHeights,
  computeSyntheticGroupOffsets,
  isFixedHeightForMasonry,
  mergeIncrementalResult,
  shouldRebalance,
  type MasonryLayoutResult,
  type MasonryPosition,
} from '../utils/masonry-layout';
import { computeBatchRanges } from './batch-slicing';
import {
  SharedCardRenderer,
  syncResponsiveClasses,
  applyViewContainerStyles,
  clearViewContainerStyles,
  resyncCardStructure,
  type CardHandle,
} from './shared-renderer';
import { getCachedAspectRatio } from '../core/image-loader';
import { dropParkedPicture } from '../core/pending-picture';
import {
  PANE_MULTIPLIER,
  ROWS_PER_COLUMN,
  MAX_BATCH_SIZE,
  SCROLL_THROTTLE_MS,
  SCROLL_IDLE_SYNC_MS,
  MASONRY_CORRECTION_MS,
  SCROLL_CORRECTION_INTERVAL_MS,
  POST_RESIZE_IDLE_MS,
  POST_RESIZE_IDLE_REARM_MS,
  FALLBACK_PANE_HEIGHT,
  EPHEMERAL_OVERFETCH,
  INITIAL_REMEASURE_MS,
  HIDDEN_BUFFER_MULTIPLIER,
  MOBILE_UNMOUNT_MARGIN,
  SCROLL_MOUNT_BUDGET,
  GRID_ROW_BUDGET,
  DEFERRED_MOUNT_THRESHOLD,
  MOMENTUM_GUARD_MS,
  BATCH_IMAGE_WAIT_MS,
  CARD_HEIGHT_DRIFT_TOLERANCE_PX,
} from '../core/constants';
import {
  setupIndicatorRestoreTriggers,
  getSortMethod,
  loadContentForEntries,
  processGroups,
  renderGroupHeader,
  hasGroupBy,
  serializeGroupKey,
  setGroupKeyDataset,
  shouldProcessDataUpdate,
  scrollToGroupIndex,
} from './utils';
import { findNearestIndex } from '../core/keyboard-nav';
import { setupSelectionScoping } from '../core/text-selection';
import { ScrollPreservation, getLeafProps } from '../core/scroll-preservation';
import type {
  ResolvedSettings,
  LayoutSource,
  LastGroupState,
  ScrollThrottleState,
  AnchorScrollState,
  MountEstimateProfile,
  PendingDeleteFocus,
} from '../types';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
} from '../core/content-visibility';
import {
  initializeTextPreviewClamp,
  initializeTextPreviewClampForCards,
} from '../core/text-preview-dom';
import {
  type VirtualItem,
  measureScalableHeight,
  estimateUnmountedHeight,
  getScrollAnchor,
  getAnchorTop,
  anchorRestoreScrollTop,
  windowCountKeepingEnd,
  buildMountEstimateProfile,
  estimateCardHeight,
  hasCardImage,
  measuredHeightsByPath,
  medianMeasuredHeight,
  nextScrollDirection,
  orderFillCandidates,
  hasCardHeightDrift,
  type FillOrder,
  type ScrollAnchor,
} from '../core/virtual-scroll';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';
import { afterTwoFrames } from '../utils/after-two-frames';
import { getBasesEmbedWrapper } from '../utils/bases-embed';
import {
  releaseCardImages,
  releaseDiscardedCardImages,
} from '../utils/image-release';
import { isCorrectionBlocked } from './correction-guards';

/** Masonry layout dimensions derived without reading a single card's DOM */
interface DeferredLayoutDimensions {
  containerWidth: number;
  gap: number;
  columns: number;
  cardWidth: number;
}

export class DynamicViewsMasonryView extends CardViewShared {
  // #region State & field declarations
  readonly type = MASONRY_VIEW_TYPE;
  protected readonly viewKind = 'masonry' as const;
  private leafId: string;
  /** Read per access, not cached: a popout can sit on a differently-scaled monitor */
  private get devicePixelRatio(): number {
    return getOwnerWindow(this.containerEl).devicePixelRatio;
  }
  private scrollPreservation: ScrollPreservation | null = null;
  // Consolidated state objects (shared patterns with grid-view)
  private lastGroup: LastGroupState = { key: undefined, container: null };
  private scrollThrottle: ScrollThrottleState = {
    listener: null,
    timeoutId: null,
  };

  // Masonry-specific state
  private updateLayoutRef: {
    current: ((source?: LayoutSource) => void) | null;
  } = {
    current: null,
  };
  private isUpdatingLayout: boolean = false;
  private pendingLayoutUpdate: boolean = false;
  private lastLayoutWidth: number = 0;

  /** Masonry's name for the base's card container, read through it so the element is held in one place. */
  private get masonryContainer(): HTMLElement | null {
    return this.cardContainerRef.current;
  }
  private virtualItemCount = 0;
  private isLoading: boolean = false;
  private batchLayoutPending: boolean = false;
  private pendingImageRelayout: boolean = false;
  /** Blocks synchronous onMountRemeasure while unmounted post-resize cards remain.
   *  Cleared when all items are measured at the current width. Prevents cascade
   *  CLS from correcting post-resize cards alongside never-measured cards during
   *  scroll. */
  private postResizeScrollActive = false;
  private resizeCorrectionTimeout: number | null = null;

  private scrollResizeObserver: ResizeObserver | null = null;
  private previousVirtualItemCount: number = 0;
  private layoutResizeObserver: ResizeObserver | null = null;
  private cardResizeObserver: ResizeObserver | null = null;
  private observerWindow: OwnerWindow | null = null;
  private get win(): OwnerWindow {
    return this.observerWindow ?? window;
  }
  private cardResizeRafId: number | null = null;
  private groupLayoutResults: Map<string | undefined, MasonryLayoutResult> =
    new Map();
  private virtualScrollRafId: number | null = null;
  private inMountRemeasure = false;
  private initialRemeasureTimeout: number | null = null;
  private hasExplicitScrollHeights = false;
  /** Idle timer that runs one remeasureAndReposition() pass SCROLL_IDLE_SYNC_MS after the last scroll event or mount, clearing mountVirtualItem's explicit inline heights once scrolling and mounting settle. */
  private scrollIdleRemeasureTimeout: number | null = null;
  /** Set by a 'picture-unpark' layout request: a card took its picture back, a content change the image-load relayout would drop (it returns at the unmounted-items guard, and both it and the card observer drop a delivery while postResizeScrollActive), so the idle pass remeasures for it in 'ignore' mode, retrying while blocked. Cleared by the remeasure that serves it (past its hidden-pane bail, so a pass landing on a hidden pane keeps the request), by a disconnected container, and by clearScrollIdleRemeasureTimer, since a full render discards the cards the request was for. */
  private pendingUnparkRemeasure = false;
  /** A css-change relayout the view could not run when it fired: raised while the pane was hidden or a correction was blocked, served by the pane's return or the scroll-idle retry. Dropped by clearScrollIdleRemeasureTimer, since a full render measures every card afresh. */
  private pendingCssRelayout = false;
  // Scroll direction tracking (Phase 1 fill order)
  private scrollingDown = true;
  private scrollDirectionAccum = 0;
  private resizeCorrectionRafId: number | null = null;
  private hasUserScrolled = false;
  private lastScrollCorrectionTime = 0;
  private postResizeIdleTimeout: number | null = null;
  /** Timestamp of the last armPostResizeIdle() — throttles per-frame re-arming. */
  private lastPostResizeIdleArm = 0;
  private expectedIncrementalHeight: number | null = null;
  /** Estimated card height from ephemeral scroll state — used for deferred mount layout */
  private ephemeralEstimatedHeight: number | null = null;
  /** Per-card height profile from ephemeral scroll state — refines the flat
   *  ephemeralEstimatedHeight, which is only the fallback when absent */
  private ephemeralEstimate: MountEstimateProfile | null = null;
  /** Latest container width from ResizeObserver. Never reset — deferred resize
   *  at scroll-idle reads the most recent value, which is always the correct
   *  target width regardless of when the deferral was scheduled. */
  private pendingResizeWidth: number | null = null;
  private lastLayoutCardWidth: number = 0;
  private lastLayoutColumnCount: number = 0;
  private lastLayoutGap: number = 0;
  private cardVerticalPadding: number | null = null;
  private newlyMountedEls: HTMLElement[] = [];
  private trailingUpdate: {
    timeoutId: number | null;
    callback: (() => void) | null;
  } = {
    timeoutId: null,
    callback: null,
  };
  // WebKit momentum guard — defer heavy work while compositor coasts
  private touchActive = true;
  private lastTouchEndTime = 0;
  private momentumIdleTimer: number | null = null;
  private touchAbort: AbortController | null = null;
  private momentumFlushScheduled = false;
  // #endregion State & field declarations
  // #region Group collapse/expand
  protected isBatchLoading(): boolean {
    return this.isLoading;
  }

  // A frame out: an expand that drew has just written heights in layoutExpandedGroup, which the check's reads would force to lay out
  protected requestFillCheck(): void {
    this.scheduleUnderfillCheck();
  }

  protected evictGroupItems(groupKey: string | undefined): void {
    // Read the per-group index rather than scanning every item — it holds exactly this group's set
    for (const item of this.virtualItemsByGroup.get(groupKey) ?? []) {
      item.handle?.cleanup();
      if (item.el) {
        this.cardResizeObserver?.unobserve(item.el);
        this.forgetHovered(item.el);
      }
    }
    this.virtualItems = this.virtualItems.filter(
      (v) => v.groupKey !== groupKey
    );
    // Renumbers the survivors too — the eviction leaves a hole the next batch would otherwise number into
    this.rebuildGroupIndex();
    this.recalculateTotalEntries();
    this.virtualItemCount = this.virtualItems.length;
    this.previousVirtualItemCount = this.virtualItemCount;
    this.groupLayoutResults.delete(groupKey);
    this.cachedGroupOffsets.delete(groupKey);
    this.groupOffsetsDirty = true;
  }

  protected drawExpandedGroup(
    groupEl: HTMLElement,
    { groupKey, settings, entries, cards, startIndex }: GroupExpansion
  ): void {
    // A large group mounts only the window around the pane, as a large full render does
    const windowedExpand = entries.length > DEFERRED_MOUNT_THRESHOLD;
    const newItems: VirtualItem[] = [];
    if (windowedExpand) {
      // Read before the new items join the view. No profile below three cards measured at the current width, and every new card then takes the median height.
      const profile = buildMountEstimateProfile(
        this.virtualItems,
        this.lastLayoutCardWidth,
        this.measureMountedCoverWidth()
      );
      const medianHeight = medianMeasuredHeight(
        measuredHeightsByPath(this.virtualItems)
      );
      for (let i = 0; i < cards.length; i++) {
        const height = profile
          ? estimateCardHeight(
              profile,
              hasCardImage(cards[i]),
              this.lastLayoutCardWidth,
              this.estimateCoverRatio(cards[i], settings)
            )
          : medianHeight;
        newItems.push(
          this.createUnmountedItem(
            startIndex + i,
            cards[i],
            entries[i],
            groupKey,
            height
          )
        );
      }
    } else {
      for (let i = 0; i < cards.length; i++) {
        const slot = this.createCardSlot(groupEl);
        const handle = this.renderCard(
          slot,
          cards[i],
          entries[i],
          startIndex + i,
          settings
        );
        newItems.push(
          this.createVirtualItem(
            startIndex + i,
            cards[i],
            entries[i],
            groupKey,
            handle,
            slot
          )
        );
      }
    }
    // Splice at the flat position so virtualItems stays in data order —
    // rebuildGroupIndex renumbers everything from there
    this.virtualItems.splice(startIndex, 0, ...newItems);
    this.rebuildGroupIndex();
    this.recalculateTotalEntries();
    this.virtualItemCount = this.virtualItems.length;
    this.previousVirtualItemCount = this.virtualItemCount;

    // Masonry layout calculation + post-render hooks
    // Both layout paths sync responsive classes for the expanded cards — layoutExpandedGroup for this group, the full-layout fallback for every card — so no separate call is needed here.
    let windowMounted = false;
    if (!this.layoutExpandedGroup(groupKey, settings)) {
      this.updateLayoutRef.current?.('expand-group');
    } else if (windowedExpand) {
      this.refreshGroupOffsets();
      this.hasUserScrolled = true;
      this.mountDeferredCards();
      windowMounted = true;
    }
    // mountDeferredCards has already run both passes on the window, and the rest of the group is unmounted
    if (!windowMounted) {
      initializeScrollGradients(groupEl);
      initializeTextPreviewClamp(groupEl);
    }
  }

  /** Lay out one expanded group at the last layout's width, leaving every other group's positions alone. Returns false when the full layout must run instead: before any layout has run, where the remount-all path has to measure a width first — without it, cards expanded that early would sit unpositioned — and while a batch layout is pending, which the layout closure bails on as well. */
  private layoutExpandedGroup(
    groupKey: string | undefined,
    settings: ResolvedSettings
  ): boolean {
    if (
      this.lastLayoutCardWidth <= 0 ||
      this.lastLayoutColumnCount <= 0 ||
      !this.masonryContainer ||
      this.batchLayoutPending
    ) {
      return false;
    }
    // Read before any write. Zero means the tab was switched away during the content-load await: laying out then would store zero heights and cache group offsets from zero rects, and the fallback closure bails on it too. A changed width means the last layout's dimensions no longer apply, and the full path recomputes them.
    const containerWidth = Math.floor(
      this.masonryContainer.getBoundingClientRect().width
    );
    if (containerWidth === 0 || containerWidth !== this.lastLayoutWidth) {
      return false;
    }

    const groupItems = this.virtualItemsByGroup.get(groupKey) ?? [];
    const cardWidth = this.lastLayoutCardWidth;
    this.setMeasuring(true);
    try {
      const mountedEls: HTMLElement[] = [];
      for (const item of groupItems) {
        if (!item.el) continue;
        item.el.style.width = `${cardWidth}px`;
        mountedEls.push(item.el);
      }
      // Responsive classes change card heights, so their writes must precede the height reads
      syncResponsiveClasses(mountedEls, settings.compactBreakpoint);
      const heights = groupItems.map((item) =>
        item.el
          ? item.el.offsetHeight
          : estimateUnmountedHeight(item, cardWidth)
      );
      // measureScalableHeight reads offsetHeight too — kept ahead of the writes in layoutGroupAndApply
      for (const item of groupItems) {
        if (item.el) item.scalableHeight = measureScalableHeight(item.el);
      }
      this.layoutGroupAndApply({
        groupKey,
        groupItems,
        heights,
        containerWidth: this.lastLayoutWidth,
        cardWidth,
        columns: this.lastLayoutColumnCount,
        gap: this.lastLayoutGap,
        cardSize: settings.cardSize,
        minColumns: settings.minimumColumns,
        checkImbalance: true,
        addPositionedClass: true,
        balancedTail:
          this.virtualItems.length >= this.totalEntries &&
          this.totalEntries > 0,
      });
    } finally {
      this.setMeasuring(false);
    }

    this.groupOffsetsDirty = true;
    if (this.hasUserScrolled) {
      // No synthetic heights: collapse deleted this group's offset, so the synthetic path would bail to a DOM read anyway
      this.refreshGroupOffsets();
      this.syncVirtualScroll();
    }
    this.scheduleEndIndicatorCheck();
    return true;
  }

  // #endregion Group collapse/expand
  // #region WebKit momentum guard
  private isWebKitCoasting(): boolean {
    // Time-bounded like Grid's momentum guard — without the window, a mouse or
    // keyboard scroll after the last touch would defer work indefinitely.
    // Before any touch, touchActive is true, so the predicate is false.
    return (
      Platform.isIosApp &&
      !this.touchActive &&
      performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS
    );
  }

  private clearMomentumIdleTimer(): void {
    if (this.momentumIdleTimer !== null) {
      window.clearTimeout(this.momentumIdleTimer);
      this.momentumIdleTimer = null;
    }
  }

  private flushMomentumDeferred(): void {
    if (this.momentumFlushScheduled) return;

    // Flush pending image relayout
    if (this.pendingImageRelayout) {
      this.momentumFlushScheduled = true;
      this.win.requestAnimationFrame(() => {
        this.momentumFlushScheduled = false;
        if (!this.pendingImageRelayout) return;
        // Cleared before the block check, as in the layout function's image-load frame, so the next image load re-arms
        this.pendingImageRelayout = false;
        if (this.correctionBlocked()) return;
        this.remeasureAndReposition();
      });
    }
  }
  // #endregion WebKit momentum guard
  // #region Batch sizing
  /** Batch size for a given container width, shared by getBatchSize (live
   *  width) and calculateInitialCount (cached width). Zero width — container
   *  not yet created, or hidden/collapsed/not yet laid out — falls back to a
   *  minColumns-scaled estimate rather than the batch ceiling, so a narrow
   *  pane's first batch is not wildly oversized. */
  private batchSizeForWidth(width: number, settings: ResolvedSettings): number {
    const minColumns = settings.minimumColumns;
    if (width === 0) {
      return Math.min(minColumns * ROWS_PER_COLUMN, MAX_BATCH_SIZE);
    }
    const gap = getCardSpacing(this.containerEl);
    const { columns } = calculateMasonryDimensions({
      containerWidth: width,
      cardSize: settings.cardSize,
      minColumns,
      gap,
    });
    return Math.min(columns * ROWS_PER_COLUMN, MAX_BATCH_SIZE);
  }

  /** Calculate batch size based on current column count */
  private getBatchSize(settings: ResolvedSettings): number {
    // Use getBoundingClientRect for actual rendered width (clientWidth rounds fractional pixels)
    const containerWidth = this.masonryContainer
      ? Math.floor(this.masonryContainer.getBoundingClientRect().width)
      : 0;
    return this.batchSizeForWidth(containerWidth, settings);
  }

  /** Calculate initial card count based on container dimensions */
  private calculateInitialCount(settings: ResolvedSettings): number {
    // Use cached width from previous layout — avoids forced reflow on
    // the old DOM before containerEl.empty() clears it.
    // On first render lastLayoutWidth is 0 → hits the zero-width fallback in batchSizeForWidth.
    return this.batchSizeForWidth(this.lastLayoutWidth, settings);
  }

  /** Check if more content needed after layout completes, and load if so */
  private checkAndLoadMore(settings: ResolvedSettings): void {
    // Skip if already loading or all items displayed. An expand loading draws into the window a batch would move; its end runs this check
    if (
      this.isLoading ||
      this.isExpandLoading() ||
      this.virtualItemCount >= this.totalEntries
    )
      return;
    // A batch would bump the version a pending full render checks after its load, so that render would never draw. Its own setupInfiniteScroll() runs this check once it draws.
    if (this.renderState.fullRenderPending) return;

    const scrollContainer = this.scrollEl;
    if (!scrollContainer?.isConnected) return;

    const scrollTop = scrollContainer.scrollTop;
    const scrollHeight = scrollContainer.scrollHeight;
    const clientHeight = scrollContainer.clientHeight;
    const distanceFromBottom = scrollHeight - (scrollTop + clientHeight);
    const threshold = clientHeight * PANE_MULTIPLIER;

    if (distanceFromBottom < threshold) {
      this.isLoading = true;
      const batchSize = this.getBatchSize(settings);
      this.virtualItemCount = Math.min(
        this.virtualItemCount + batchSize,
        this.totalEntries
      );
      void this.appendBatch(settings).catch((e) =>
        console.error('Dynamic Views: batch append failed', e)
      );
    }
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
      this.requirePlugin(),
      this.updateLayoutRef
    );
  }

  onload(): void {
    super.onload();
    // Every subscription here, none in the constructor: Bases can construct a view and drop it unloaded (a popout closed while its base opened), and Component.unload() runs registered cleanups only for a loaded component, so a constructor subscription outlived the view — measured, each later css-change reached such a view and threw on its closed popout's fonts.ready
    this.registerScrollSourceWatch();

    // A view the plugin's disable caught between construction and load is replaced by the re-enable rebuild (stale-views.ts)
    const plugin = this.plugin;
    if (!plugin) return;
    this.registerSharedListeners(plugin.persistenceManager.getPluginSettings());

    this.registerKeyboardNavigation();

    // Confine drag text selection to the card it started in
    this.selectionScoping = setupSelectionScoping(() => this.containerEl);
    this.register(this.selectionScoping.cleanup);

    // Restore a swipe-hidden multi-image indicator on scroll / tap-elsewhere / focus loss
    setupIndicatorRestoreTriggers(
      this.containerEl,
      this.scrollEl,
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
    if (this.cardResizeRafId !== null) {
      this.win.cancelAnimationFrame(this.cardResizeRafId);
      this.cardResizeRafId = null;
    }
    if (this.virtualScrollRafId !== null) {
      this.win.cancelAnimationFrame(this.virtualScrollRafId);
      this.virtualScrollRafId = null;
    }
    if (this.resizeCorrectionRafId !== null) {
      this.win.cancelAnimationFrame(this.resizeCorrectionRafId);
      this.resizeCorrectionRafId = null;
    }
    this.layoutResizeObserver?.disconnect();
    this.layoutResizeObserver = null;
    this.cardResizeObserver?.disconnect();
    this.cardResizeObserver = null;
    this.scrollResizeObserver?.disconnect();
    this.scrollResizeObserver = null;
    this.observerWindow = null;
  }

  onDataUpdated(): void {
    // Bases never tears down a view whose type was deregistered, so after the plugin is disabled this view keeps receiving updates with no plugin behind it, and every settings read would throw; the re-enable heal replaces it.
    if (!this.plugin) return;
    this.recordEmbedContext();
    // Retry full screen init if constructor missed it (Android: navbar not yet in DOM)
    if (Platform.isPhone && !this.fullScreen) this.initFullScreen();

    // Defensive: catch stale document after popout drag-back
    // (layout-change handler may miss the document swap due to timing)
    const ownerDoc = this.containerEl.ownerDocument;
    if (ownerDoc !== this.currentDoc) {
      this.currentDoc = ownerDoc;
      this.handleDocumentChange();
    }

    // Handle template toggle changes (Obsidian calls onDataUpdated for config changes)
    this.handleTemplateToggle();

    // CSS fast-path: apply CSS-only settings immediately (bypasses throttle)
    this.applyCssFastPath();

    // Delay reading config - Obsidian may fire onDataUpdated before updating config.getOrder()
    // Using queueMicrotask gives Obsidian time to finish updating config state.
    queueMicrotask(() => this.processDataUpdate());
  }
  // #endregion Lifecycle
  // #region Data processing
  /** Internal handler after config has settled */
  private processDataUpdate(): void {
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
      const viewName = this.config?.name;

      this.loadCollapsedGroupsForView(viewName);

      // Guard: return early if data not yet initialized
      if (!this.data) {
        return;
      }

      // Guard: skip if batch loading in progress — flag it so the batch replays the update when it settles
      if (this.isLoading) {
        this.pendingDataUpdate = true;
        return;
      }

      // Guard: wait out a full render still loading, as a batch is waited out — it replays the update once it has drawn. Run now, this update would bump the version that render checks after its load, then match the hashes it claimed over cards it never rebuilt
      if (this.renderState.fullRenderPending) {
        this.pendingDataUpdate = true;
        return;
      }

      // Nothing measured here is meaningful while the pane is collapsed: every offsetHeight reads 0, so the seeding loop writes height 0 onto every item and the column count collapses to the minimum. When the revealed pane's column count happens to equal that minimum — any single-column pane, so every phone — the container observer's mismatch branch never fires and the poisoned geometry survives the return. Replay from the reveal instead.
      if (this.isPaneHidden()) {
        this.pendingHiddenRender = true;
        // The container observer that replays the flag is created by the very render being skipped, so a view whose first update lands hidden needs a watch of its own.
        if (!this.layoutResizeObserver) {
          this.armHiddenRenderReveal(() => this.replayHiddenRender(false));
        }
        return;
      }
      // Rendering now, so any reveal watch left from an earlier hidden update is moot — and would replay a second time on the pane's next size change.
      this.teardownHiddenRenderReveal();
      this.repairConfig();

      // Increment render version. No full render can be loading here — the guard above waits one out — so the bump stops only a surgical expand still loading
      this.renderState.version++;
      const currentVersion = this.renderState.version;

      // A fresh controller per update. Its signal is read only at the full render's post-await check, and no full render can be loading when the previous one is aborted here, so only unload's abort ever reaches one
      if (this.renderState.abortController) {
        this.renderState.abortController.abort();
      }
      this.renderState.abortController = new AbortController();

      const groupedData = this.data.groupedData;
      const allEntries = this.data.data;

      // Read before the recalculation below: the count rule compares the previous render's window with the previous total
      const previousTotalEntries = this.totalEntries;
      // Track total entries for end indicator (excludes collapsed groups)
      this.recalculateTotalEntries();

      const settings = this.readCurrentSettings();
      this.recordRenderedSettings(settings);

      // Apply per-view CSS classes and variables to container
      applyViewContainerStyles(
        this.containerEl,
        settings,
        this.readSettingsTemplate()
      );

      // Apply custom CSS classes from settings (mimics cssclasses frontmatter)
      applyCustomClasses(this.scrollEl, settings.cssClasses);

      // Check if data or settings changed - skip re-render if not (prevents tab switch flash)
      const groupByProperty = hasGroupBy(this.config)
        ? this.config.groupBy?.property
        : undefined;
      const sortMethod = getSortMethod(this.config);
      const orderingKey = this.orderingKey();
      const visibleProperties = this.config.getOrder();
      const formulasKey = this.formulasKey();

      const renderHashes = computeRenderHashes({
        settings,
        visibleProperties,
        sortMethod,
        groupByProperty,
        groupedData,
        isShuffled: this.sortState.isShuffled,
        shuffleGeneration: this.shuffleGeneration,
        orderingKey,
        propertyLabels: this.propertyLabelsKey(
          visibleProperties,
          groupByProperty
        ),
        formulasKey,
      });
      const {
        settingsHash,
        propertySetHash,
        settingsHashExcludingOrder,
        renderHash,
        renderHashExcludingOrder,
      } = renderHashes;
      const foldSetDrawn = sameFoldSet(
        this.collapsedGroups,
        this.renderState.lastDrawnFolds
      );

      const { changedPaths, movedMtimes, pathsUnchanged, orderUnchanged } =
        detectEntryChanges(allEntries, this.renderState.lastMtimes);
      // A formula edit changes values on every card but no file's mtime, so it needs a full render: the in-place path would redraw only the files whose mtime moved
      const formulasChanged =
        this.renderState.lastFormulasKey !== null &&
        this.renderState.lastFormulasKey !== formulasKey;
      // A settings change beyond the property list takes a full render that drops every cached text preview and image (the batch reset below) and rebuilds every card from the current entries, discarding whatever the formula comparison would find. Every other path keeps the caches and so needs the comparison's per-file drops: a pure reorder (updatePropertyOrder redraws from each card's drawn entry), and a full render for a property shown or hidden, a display setting or a Property color. Read off the settings hash, not renderHashExcludingOrder, for that reason
      const settingsBeyondOrderChanged =
        this.renderState.lastSettingsHashExcludingOrder !== null &&
        this.renderState.lastSettingsHashExcludingOrder !==
          settingsHashExcludingOrder;
      // Results that moved with no edit — now(), today(), this — reach only the cards showing a different value, through the in-place path like a note edit
      if (!formulasChanged && !settingsBeyondOrderChanged) {
        this.addFormulaResultChanges(
          allEntries,
          changedPaths,
          this.shownFormulaIds(settings, visibleProperties, groupByProperty)
        );
      }
      // Before every render path, the full render included: a cached text preview or image of a changed file is stale whichever path draws it
      this.dropCachedContentFor(changedPaths, allEntries);

      // Before the early-return guard: a render that returns early must still record the query, or the next comparison runs against a stale one.
      const searchChanged = this.consumeSearchChange();
      // Recorded here for the same reason: a filter edit that changes no card returns early
      const queryScopeChanged = this.consumeQueryScopeChange();
      const userChangedQuery = searchChanged || queryScopeChanged;

      // The delete record THIS render consumes, if it is the render that delete is waiting for, resolved here from the full result
      const deleteRender = this.deleteRenderFor(allEntries);
      // A delete made anywhere else — the card menu, the file explorer, sync — must not move the pane either. Read before commitMtimes, which forgets the previous path set.
      const deletionOnly = this.takeDeletionOnlyChange(allEntries);
      // A change the notes alone made — a note created, deleted or edited into or out of the filters, or edited so the sort moves it — anchors too, on the topmost card the change left in place (not one whose content changed: a `this` formula changes every card), so the cards on screen stay put even when a note lands above them or leaves for the front. Native views keep only the pixel position, and a full render rebuilds the rows above at new heights, so the pixel position alone can land rows away. A keyboard delete keeps its own successor-focus restore.
      const cardSetChangedByNotes =
        !orderUnchanged && !userChangedQuery && !deleteRender;
      // At the top edge such a change anchors nothing, so the pane stays at the top with notes sorted to the front in view, as native views do
      const anchorsOnNotes =
        cardSetChangedByNotes && this.anchorsNoteDrivenRedraw();
      // The cards this update moved or removed, which the scroll anchor must skip — computed only when an anchor will read it. Read before commitMtimes, which forgets the previous order.
      const anchorExcludedPaths =
        anchorsOnNotes &&
        this.virtualItems.length > 0 &&
        !this.pendingShuffleScroll
          ? findMovedPaths(this.renderState.lastMtimes.keys(), allEntries)
          : undefined;
      // An unchanged order keeps every key in place, so only the moved mtimes need writing; a formula-result path joins changedPaths with its mtime unmoved
      if (orderUnchanged) {
        applyMovedMtimes(movedMtimes, this.renderState.lastMtimes);
      } else {
        commitMtimes(allEntries, this.renderState.lastMtimes);
      }

      // Read only by the in-place and reorder terms of the path choice
      const settingsChanged =
        this.renderState.lastSettingsHash !== null &&
        this.renderState.lastSettingsHash !== settingsHash;
      const propertySetUnchanged =
        this.renderState.lastPropertySetHash !== null &&
        this.renderState.lastPropertySetHash === propertySetHash;

      const renderPath = chooseRenderPath({
        hashUnchanged: renderHash === this.renderState.lastRenderHash,
        hashExcludingOrderUnchanged:
          renderHashExcludingOrder ===
          this.renderState.lastRenderHashExcludingOrder,
        foldSetDrawn,
        hasChangedPaths: changedPaths.size > 0,
        orderUnchanged,
        containerHasChildren: !!this.masonryContainer?.children.length,
        settingsChanged,
        propertySetUnchanged,
        invertPairingForProperty: !!settings.invertPairingForProperty,
        formulasChanged,
        changedCardsKeepGroups: () =>
          this.changedCardsKeepGroups(changedPaths, groupedData),
      });
      switch (renderPath) {
        case 'skip': {
          // Drop the shuffle target — no full render here to consume it.
          this.pendingShuffleScroll = null;
          const propsSnapshot = JSON.stringify(visibleProperties);
          scheduleLateConfigRechecks(
            this,
            () => this.config?.getOrder?.() ?? [],
            propsSnapshot,
            () => {
              this.lastDataUpdateTime.value = 0;
              this.processDataUpdate();
            }
          );
          if (!this.restoreEphemeralScroll()) {
            this.scrollPreservation?.restoreAfterRender();
          }
          this.endSkipPath(() => this.checkAndLoadMore(settings));
          return;
        }
        case 'in-place':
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
          // No hash to claim: the gate required it unchanged, and writing it back would undo an invalidation made during the await
          // Every path ends in a fill check: a batch or an expand that replays this update skips its own, which would have started against the cards drawn before it
          this.scheduleUnderfillCheck();
          return;
        case 'reorder':
          // Drop the shuffle target — no full render here to consume it.
          this.pendingShuffleScroll = null;
          this.updatePropertyOrder(visibleProperties, settings, sortMethod);
          this.claimRenderHashes(renderHashes);
          // As the in-place path above: the fill check a replaying settle skipped
          this.scheduleUnderfillCheck();
          return;
        case 'full':
          break;
      }

      // Calculate initial count for comparison and first render
      const initialCount = this.calculateInitialCount(settings);

      // Taken before the load, as deleteRender is: this render's tail and anchor read only the local, so a shuffle made while it loads leaves its target on the field for the replay
      const shuffleScroll = this.pendingShuffleScroll;
      this.pendingShuffleScroll = null;

      // Save scroll anchor before rebuild.
      // Skip on a sort or group change (orderingChanged) — anchor would land at the card's new position, flinging the user to an unexpected location.
      // A shuffle leaves paths and order untouched, so the anchor would otherwise be captured and win over the pending shuffle target.
      const orderingChanged = this.consumeOrderingChange(orderingKey);
      let redrawAnchor: ScrollAnchor | null = null;
      const redrawAnchorColumns = this.lastLayoutColumnCount;
      if (
        this.virtualItems.length > 0 &&
        (orderUnchanged || anchorsOnNotes) &&
        !orderingChanged &&
        !shuffleScroll
      ) {
        this.updateCachedGroupOffsets(true);
        redrawAnchor = getScrollAnchor(
          this.virtualItems,
          this.cachedGroupOffsets,
          this.scrollEl.scrollTop,
          this.scrollEl.clientHeight,
          { excludePaths: anchorExcludedPaths }
        );
      }
      // A note-driven render that anchors nothing leaves the pane at the top edge, so the focus restore runs there too: a card can take focus during the load, after anchorsOnNotes was decided
      const staysAtTop =
        cardSetChangedByNotes &&
        !anchorsOnNotes &&
        !orderingChanged &&
        !shuffleScroll;

      // Read from the DOM before this render clears it. An ordering change keeps the plain reset to the top.
      const searchGroupTarget =
        searchChanged && !pathsUnchanged && !orderingChanged
          ? this.captureSearchGroupTarget()
          : null;

      // Scroll to top when the user changed what the view shows: its sort or grouping (orderingChanged), or the card set through a search, a filter edit or a view switch.
      // A card set the notes alone changed — a note created, or edited into or out of the filters — keeps the pane where it was, as native Bases does, and so does a reorder the data alone caused, such as an edit lifting its note to the front of a modified-time sort.
      // A delete changes the path set too, but throwing the pane to the top is
      // exactly what the successor focus exists to avoid.
      if (
        (orderingChanged || (!pathsUnchanged && userChangedQuery)) &&
        !deleteRender &&
        !deletionOnly
      ) {
        this.scrollEl.scrollTop = 0;
        this.scrollPreservation?.clearSavedPosition();
      }

      // Clear caches on settings change; reset scroll only if batches were appended
      // (avoids lag with many cards; skips scroll-to-top when only initial batch shown)
      // Settings beyond the property list only: neither cache depends on which properties are shown or in what order, so a reorder or a show/hide that reaches the full render keeps both, and the scroll. The text preview property leaving the order still lands here, since readBasesSettings blanks it and so moves the settings JSON.
      if (settingsBeyondOrderChanged) {
        this.contentCache.textPreviews = new WeakMap();
        this.contentCache.images = new WeakMap();
        // A delete can still reach here when a view setting names a property by its
        // display name: normalization resolves that through the properties present in
        // the view's notes, so removing the last note carrying one moves the hash. Holding virtualItemCount keeps the successor in the
        // window — at the cost of reloading text and images for that whole window
        // instead of the initial batch, which is the one case where the cache
        // clear above buys nothing.
        if (
          this.virtualItemCount > initialCount &&
          !deleteRender &&
          !deletionOnly
        ) {
          this.virtualItemCount = 0;
          this.scrollEl.scrollTop = 0;
          this.scrollPreservation?.clearSavedPosition();
        }
      } else if (formulasChanged) {
        // The caches hold each file's text preview and images, which a formula-backed text preview or image property computed from the old formula. Only the caches go: the batch and scroll stay, as for any edit to the notes.
        this.contentCache.textPreviews = new WeakMap();
        this.contentCache.images = new WeakMap();
      }
      try {
        // Up from the claim until the tail begins drawing: an update arriving meanwhile waits on it rather than matching these claims over cards this render has not yet rebuilt
        this.renderState.fullRenderPending = true;
        this.claimRenderHashes(renderHashes);
        this.renderState.lastFormulasKey = formulasKey;

        // Reset shuffle state if sort method changed
        if (
          this.sortState.lastMethod !== null &&
          this.sortState.lastMethod !== sortMethod
        ) {
          this.isShuffled = false;
          this.shuffledOrder = [];
        }
        this.sortState.lastMethod = sortMethod;

        // Process groups and apply shuffle within groups if enabled. Ahead of the count expansion below, which counts the anchor's position in this display order.
        const processedGroups = processGroups(
          groupedData,
          this.sortState.isShuffled,
          this.sortState.order
        );

        // Determine grouping state early — collapse state only applies when grouped
        const isGrouped = !!groupByProperty;

        // Recompute anchor index in the display order this render collects (order may have changed)
        if (redrawAnchor) {
          const displayIndex = this.displayIndexOf(
            redrawAnchor.path,
            processedGroups,
            isGrouped
          );
          redrawAnchor =
            displayIndex >= 0 ? { ...redrawAnchor, index: displayIndex } : null;
        }

        // Set virtualItemCount when starting fresh (first render or after reset).
        // Ephemeral scroll (back/forward nav) loads only enough cards to cover
        // the saved scrollTop + one pane height — not the full saved count.
        if (this.virtualItemCount === 0) {
          if (this.scrollRestoreState) {
            const s = this.scrollRestoreState;
            const paneHeight =
              this.scrollEl.clientHeight || FALLBACK_PANE_HEIGHT;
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
        } else if (cardSetChangedByNotes) {
          this.virtualItemCount = windowCountKeepingEnd(
            this.virtualItemCount,
            previousTotalEntries,
            this.totalEntries
          );
        }

        // Expand virtualItemCount to include the anchor card
        if (redrawAnchor && this.virtualItemCount < redrawAnchor.index + 1) {
          const paneHeight = this.scrollEl.clientHeight || FALLBACK_PANE_HEIGHT;
          const totalItems = Math.max(
            1,
            this.virtualItems.length || redrawAnchor.index
          );
          const scrollHeight = this.scrollEl.scrollHeight || 1;
          const paneItems = Math.ceil(paneHeight / (scrollHeight / totalItems));
          this.virtualItemCount = Math.min(
            allEntries.length,
            redrawAnchor.index + 2 * paneItems
          );
        }

        // Widening or clearing the search can push the target group's first card past the loaded count; narrowing never does.
        if (searchGroupTarget) {
          const searchTargetGroups = groupedData.map((g) => {
            const key = g.hasKey() ? serializeGroupKey(g.key) : undefined;
            const collapsed = this.collapsedGroups.has(
              this.getCollapseKey(key)
            );
            return { key, count: collapsed ? 0 : g.entries.length };
          });
          const searchTargetIndex = findGroupFirstIndex(
            searchTargetGroups,
            searchGroupTarget.key
          );
          if (
            searchTargetIndex >= 0 &&
            this.virtualItemCount < searchTargetIndex + 1
          ) {
            const paneHeight =
              this.scrollEl.clientHeight || FALLBACK_PANE_HEIGHT;
            const totalItems = Math.max(
              1,
              this.virtualItems.length || searchTargetIndex
            );
            const scrollHeight = this.scrollEl.scrollHeight || 1;
            const paneItems = Math.ceil(
              paneHeight / (scrollHeight / totalItems)
            );
            this.virtualItemCount = Math.min(
              allEntries.length,
              searchTargetIndex + 2 * paneItems
            );
          }
        }

        // Read while the previous render's items are still in place
        const previousHeights = measuredHeightsByPath(this.virtualItems);
        const useDeferredMount =
          !!this.deferredMountState &&
          this.virtualItemCount > DEFERRED_MOUNT_THRESHOLD;
        // A large re-render mounts only the window too: rendering every card cost 571ms of long tasks at 985 cards, nearly all of it layout and measurement of the mounted cards
        const windowedRender =
          useDeferredMount ||
          (previousHeights.size > 0 &&
            this.virtualItemCount > DEFERRED_MOUNT_THRESHOLD);
        // Before containerEl.empty() detaches the previous cards: measureMountedCoverWidth() reads 0 from detached cards, which disables the per-card cover-ratio estimate
        const previousProfile =
          windowedRender && !useDeferredMount
            ? buildMountEstimateProfile(
                this.virtualItems,
                this.lastLayoutCardWidth,
                this.measureMountedCoverWidth()
              )
            : null;
        if (useDeferredMount) {
          // The saved height is the scroll height of a COLUMN, not the sum of every
          // card — with C columns the cards stack C-deep, so the per-card average is
          // height * C / count. Dividing by count alone underestimated every card by
          // a factor of C, and masonry writes item.height straight onto the card at
          // mount, flex-compressing the cover wrapper until remeasure (#417 sibling).
          // Legacy saved state predates the columns field; fall back to 1.
          const saved = this.deferredMountState!;
          const savedColumns = 'columns' in saved ? saved.columns : 1;
          this.ephemeralEstimatedHeight =
            (saved.height * Math.max(1, savedColumns)) / saved.count;
          // Per-card profile supersedes the flat average when present
          this.ephemeralEstimate =
            'estimate' in saved ? (saved.estimate ?? null) : null;
        }
        // Local capture survives resetVirtualState's null-and-restore of the field below
        const deferredHeight = this.ephemeralEstimatedHeight;

        // Load until every entry the tail will draw is loaded, as in Grid: a heading toggled during the load only flips the fold state, so the next pass picks up a group it unfolded, and loadContentForEntries skips cached entries. The first pass always awaits and the last ends on its collection, so no toggle can land between the last collection and the tail.
        const loadedEntries = new Set<BasesEntry>();
        for (let pass = 0; ; pass++) {
          // Visible entries across all groups (up to virtualItemCount), skipping collapsed — both read live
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
            visibleEntries.push(
              ...processedGroup.entries.slice(0, entriesToTake)
            );
            remainingCount -= entriesToTake;
          }
          const freshEntries = visibleEntries.filter(
            (entry) => !loadedEntries.has(entry)
          );
          if (pass > 0 && freshEntries.length === 0) break;

          // Instance cache makes back-nav loads near-instant (all cache hits).
          await loadContentForEntries(
            freshEntries,
            settings,
            this.app,
            this.contentCache.textPreviews,
            this.contentCache.images,
            this.devicePixelRatio
          );

          // Bail if stopped while loading. With updates waiting and batches gated, only unload aborts a pending full render
          if (
            this.renderState.version !== currentVersion ||
            this.renderState.abortController?.signal.aborted
          ) {
            // Un-claims only its own hash, as a throw does below, so nothing can match the claims over cards this render never drew
            if (this.renderState.lastRenderHash === renderHash) {
              this.invalidateRender();
            }
            return;
          }
          for (const entry of freshEntries) loadedEntries.add(entry);
        }
        // First in the tail, as in Grid: the tail runs synchronously to the end of this arm, so no update can land before the cards are drawn
        this.renderState.fullRenderPending = false;
        // The tail draws the live fold set, which toggles during the load may have moved since the hash claim
        this.renderState.lastDrawnFolds = new Set(this.collapsedGroups);
        const focusBeforeRedraw = this.captureRedrawFocus(
          deleteRender,
          redrawAnchor !== null || staysAtTop
        );

        // Preserve height during clear to prevent parent scroll reset
        const currentHeight = this.containerEl.scrollHeight;
        this.containerEl.setCssProps({
          '--dynamic-views-preserve-height': `${currentHeight}px`,
        });
        this.containerEl.addClass('dynamic-views-height-preserved');

        // Clear and re-render
        // Released ahead of empty(), which leaves the old cards out of reach; deferred so the redraw's cards can join downloads still in flight
        releaseDiscardedCardImages(this.containerEl);
        this.containerEl.empty();

        // Reset batch append state for full re-render — preserve the ephemeral
        // estimates (set above, needed in the card loop below)
        const savedEstimatedHeight = this.ephemeralEstimatedHeight;
        const savedEstimate = this.ephemeralEstimate;
        this.resetVirtualState();
        this.ephemeralEstimatedHeight = savedEstimatedHeight;
        this.ephemeralEstimate = savedEstimate;

        // Cleanup card renderer observers before re-rendering
        this.cardRenderer.cleanup();

        this.containerEl.toggleClass('is-grouped', isGrouped);

        // Create masonry container
        // Ungrouped: needs masonry-container for CSS height:auto rule
        // Grouped: individual group containers get masonry-container class
        const masonryContainer = this.containerEl.createDiv(
          `${MASONRY_CONTAINER_CLASS}${isGrouped ? ' bases-cards-container' : ' masonry-container'}`
        );
        this.bindKeyboardNavContainer(masonryContainer);

        // Setup masonry layout

        this.setupMasonryLayout(settings);

        // A windowed render sizes its cards before runDeferredLayout runs, and back-nav builds a fresh view instance where lastLayoutCardWidth is still 0 — so the dimensions have to be derived here and handed down.
        const deferredDims = windowedRender
          ? this.computeDeferredDimensions(settings)
          : null;
        // For a card with no previous height: restore estimates from the saved scroll state, a re-render from the previous render's cards. Never null.
        const estimateProfile = useDeferredMount
          ? this.ephemeralEstimate
          : previousProfile;
        const estimateFallbackHeight = useDeferredMount
          ? deferredHeight!
          : medianMeasuredHeight(previousHeights);

        // One context for every group this render transforms, so a grouped view resolves its property lists and backlink index once rather than once per group
        const cardDataContext = createCardDataContext(
          settings,
          sortMethod,
          visibleProperties
        );

        // Render groups with headers (or ungrouped cards directly)
        let displayedSoFar = 0;
        for (const processedGroup of processedGroups) {
          // Determine card container: group div (grouped) or masonry container (ungrouped)
          let cardContainer: HTMLElement;
          let groupKey: string | undefined;

          if (isGrouped) {
            groupKey = processedGroup.group.hasKey()
              ? serializeGroupKey(processedGroup.group.key)
              : undefined;
            const collapseKey = this.getCollapseKey(groupKey);
            const isCollapsed = this.collapsedGroups.has(collapseKey);

            // Budget check: stop rendering cards once limit reached,
            // but always render collapsed group headers (they cost 0 cards)
            if (displayedSoFar >= this.virtualItemCount && !isCollapsed) break;

            // Wrap header + group in a section, which keeps each heading adjacent to its own group
            const sectionEl = masonryContainer.createDiv(
              'dynamic-views-group-section'
            );

            // Render group header (always visible, with chevron)
            const headerEl = renderGroupHeader(
              sectionEl,
              processedGroup.group,
              this.config,
              this.app,
              isCollapsed,
              () => {
                if (headerEl) this.toggleGroupCollapse(collapseKey, headerEl);
              }
            );

            // Create group container for cards (empty if collapsed, for DOM sibling structure)
            cardContainer = sectionEl.createDiv(
              'dynamic-views-group bases-cards-group masonry-container'
            );
            setGroupKeyDataset(cardContainer, groupKey);
            this.groupContainers.set(groupKey, cardContainer);

            // Skip card rendering for collapsed groups
            if (isCollapsed) continue;
          } else {
            // Ungrouped: no collapse, budget check applies normally
            if (displayedSoFar >= this.virtualItemCount) break;
            // Render directly to masonry container
            cardContainer = masonryContainer;
            groupKey = undefined;
            this.groupContainers.set(undefined, cardContainer);
          }

          const entriesToDisplay = Math.min(
            processedGroup.entries.length,
            this.virtualItemCount - displayedSoFar
          );
          if (entriesToDisplay === 0) continue;

          const groupEntries = processedGroup.entries.slice(
            0,
            entriesToDisplay
          );

          // Render cards in this group
          const cards = transformBasesEntries(
            this.app,
            groupEntries,
            cardDataContext,
            this.contentCache.textPreviews,
            this.contentCache.images
          );

          for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            const entry = groupEntries[i];
            if (windowedRender) {
              // Previous heights reproduce the arrangement whenever it is a greedy layout of them; columns kept stable through late contain-cover resizes re-greedy, as a normal re-render does
              const height =
                previousHeights.get(card.path) ??
                (estimateProfile && deferredDims
                  ? estimateCardHeight(
                      estimateProfile,
                      hasCardImage(card),
                      deferredDims.cardWidth,
                      this.estimateCoverRatio(card, settings)
                    )
                  : estimateFallbackHeight);
              this.virtualItems.push(
                this.createUnmountedItem(
                  displayedSoFar + i,
                  card,
                  entry,
                  groupKey,
                  height
                )
              );
            } else {
              const slot = this.createCardSlot(cardContainer);
              const handle = this.renderCard(
                slot,
                card,
                entry,
                displayedSoFar + i,
                settings
              );
              this.virtualItems.push(
                this.createVirtualItem(
                  displayedSoFar + i,
                  card,
                  entry,
                  groupKey,
                  handle,
                  slot
                )
              );
            }
          }

          displayedSoFar += entriesToDisplay;

          // Track last group for batch append
          this.lastGroup.key = groupKey;
          this.lastGroup.container = cardContainer;
        }

        // Track state for batch append and end indicator
        this.previousVirtualItemCount = displayedSoFar;
        this.rebuildGroupIndex();

        // Initial layout — a windowed render (restore or large re-render) uses DOM-free layout with estimated heights
        if (windowedRender) {
          this.runDeferredLayout(settings, deferredDims);
        } else if (this.updateLayoutRef.current) {
          this.updateLayoutRef.current('initial-render');
        }

        // Responsive classes handled inside updateLayoutRef Phase 1.5
        if (this.masonryContainer) {
          if (!windowedRender) {
            // initializeTextPreviewClamp must stay synchronous — writes
            // -webkit-line-clamp / display:none on previews split into
            // paragraphs, which changes card heights. No-op without one.
            initializeTextPreviewClamp(this.masonryContainer);

            // Defer cosmetic reads to RAF — avoids forcing a reflow after
            // Phase 4 position writes. One-frame delay is invisible.
            const mc = this.masonryContainer;
            this.win.requestAnimationFrame(() => {
              if (!mc?.isConnected) return;
              initializeScrollGradients(mc);
            });
          }

          // Cancel spurious cardResizeObserver RAF from initial card creation —
          // layout just measured all cards, no drift possible yet
          if (this.cardResizeRafId !== null) {
            this.win.cancelAnimationFrame(this.cardResizeRafId);
            this.cardResizeRafId = null;
          }
        }

        if (!windowedRender) {
          // Safety net: delayed remeasure catches slow async height changes
          // (uncached images, text layout) that the double-rAF deferred remeasure misses.
          // Canceled if remeasureAndReposition runs from RO or image-load before this fires.
          this.scheduleInitialRemeasure();
        }

        // Update total entries for end indicator (excludes collapsed groups)
        this.recalculateTotalEntries();

        // Before the scroll restore below, not a frame later — see showEndIndicatorIfComplete. scheduleEndIndicatorCheck() still covers later layout passes and dedupes against this one.
        this.showEndIndicatorIfComplete(this.virtualItems.length);

        this.syncEmptyState(displayedSoFar === 0);

        // Setup infinite scroll
        this.setupInfiniteScroll(settings);

        // Restore scroll position after render
        if (shuffleScroll) {
          const { groupIndex } = shuffleScroll;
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
          if (redrawAnchor) {
            this.updateCachedGroupOffsets(true);
            const anchorTop = getAnchorTop(
              redrawAnchor.path,
              this.virtualItems,
              this.cachedGroupOffsets
            );
            if (anchorTop !== null) {
              this.scrollEl.scrollTop = anchorRestoreScrollTop(
                anchorTop,
                redrawAnchor.offset,
                this.lastLayoutColumnCount === redrawAnchorColumns,
                getCardSpacing(this.containerEl)
              );
            }
          } else {
            this.scrollPreservation?.restoreAfterRender();
          }
        }

        // After the scroll restore above, so nothing overwrites it. Section tops are final here: this render's initial layout pass already sized the groups, which the shuffle target above relies on too.
        if (searchGroupTarget)
          this.scrollToSearchGroupTarget(searchGroupTarget);
        // The restore above is the view's own move, not a scroll down to hide the bars for
        this.fullScreen?.noteViewScroll();

        if (windowedRender) {
          // Windowed render (restore or large re-render): enable virtual scroll and mount pane cards
          this.hasUserScrolled = true;
          this.updateCachedGroupOffsets(true);
          this.mountDeferredCards();
        }
        // Every completed full render retires the restore copy: a restore that stayed at or under DEFERRED_MOUNT_THRESHOLD left it set, and a later render above the threshold would size its cards from the stale count and height
        this.deferredMountState = null;

        // Remove height preservation now that scroll is restored
        this.containerEl.removeClass('dynamic-views-height-preserved');
        // Refreshed here too, not only at scroll-idle — a render can land the pane somewhere the user never scrolled to.
        this.onLayoutSettled();

        this.restoreRenderFocus(deleteRender, focusBeforeRedraw);
        // The last scroll step: the saved position is updated only a frame after a scroll event, so an update replayed in this task would otherwise restore the position from before this render
        this.scrollPreservation?.recordCurrentPosition();
      } catch (e) {
        // A render that throws past its claim un-claims its own hash, so the replay below cannot match claims over cards it never drew
        if (this.renderState.lastRenderHash === renderHash) {
          this.invalidateRender();
        }
        throw e;
      } finally {
        // The abort and a throw leave the arm before the tail lowers it
        this.renderState.fullRenderPending = false;
        // After the tail has drawn, against the claims of this render, and reading the current data, so any number of waiting updates collapse into one replay of the latest state. None after unload
        if (!this.renderState.abortController?.signal.aborted) {
          this.consumePendingDataUpdate();
        }
      }
    })().catch((e) => console.error('Dynamic Views: render failed', e));
  }
  // #endregion Data processing
  // #region Layout engine
  private setupMasonryLayout(settings: ResolvedSettings): void {
    if (!this.masonryContainer) return;
    this.cardVerticalPadding = null;

    const minColumns = settings.minimumColumns;

    // Synchronous layout update - single pass, no chunking
    // Profiling showed chunked async caused layout thrashing (224 InvalidateLayout events)
    this.updateLayoutRef.current = (source?: LayoutSource) => {
      // Ahead of the batch return and the unmounted-items guard, which would drop it (measured, desktop popout, 40-card Masonry: with 17 of 40 unmounted, an image-load delivery made 0 relayouts). Armed only when no idle timer is pending: the arm restarts the timer (measured: 12 calls 100 ms apart gave one pass 150 ms after the last), so a stream of unparks would postpone the pass and keep every pinned card clipped.
      if (source === 'picture-unpark') {
        this.pendingUnparkRemeasure = true;
        if (this.scrollIdleRemeasureTimeout === null) {
          this.armScrollIdleRemeasure();
        }
        return;
      }
      if (!this.masonryContainer) return;

      // Suppress full relayouts while an incremental batch layout is pending.
      // Image load callbacks would corrupt groupLayoutResults by including
      // the new batch's cards before the incremental layout positions them.
      if (this.batchLayoutPending) return;

      // Guard against relayout with partial DOM when virtual scroll has
      // unmounted cards. Full relayout would see only mounted cards and
      // scramble VirtualItem positions. Allow specific sources that need
      // full DOM by remounting all items first.
      // resize-observer is allowed through as well: its fast path measures mounted cards only.
      const hasUnmountedItems = this.virtualItems.some(
        (v) => !v.el && v.height > 0
      );
      if (
        hasUnmountedItems &&
        source !== 'expand-group' &&
        source !== 'resize-observer'
      ) {
        return;
      }

      // Coalesce image-load relayouts — one layout per frame instead of one per image.
      // Without this, 60 cover images loading triggers 60 independent full relayouts.
      // No width gate ahead of this block: a background tab still runs animation frames, so what keeps its continuations off a hidden pane is remeasureAndReposition()'s own hidden-pane bail.
      if (source === 'image-load') {
        if (!this.pendingImageRelayout) {
          this.pendingImageRelayout = true;
          // During WebKit momentum, don't schedule rAF — arm the idle timer
          // instead (mirrors the scroll listener) so the deferred relayout
          // still flushes when no further scroll event fires to arm it.
          if (this.isWebKitCoasting()) {
            this.clearMomentumIdleTimer();
            this.momentumIdleTimer = window.setTimeout(() => {
              this.momentumIdleTimer = null;
              this.flushMomentumDeferred();
            }, SCROLL_IDLE_SYNC_MS);
            return;
          }
          this.win.requestAnimationFrame(() => {
            if (!this.pendingImageRelayout) return;
            // Cleared before the block check: a blocked frame that left it set made every later image load find it set and schedule nothing
            this.pendingImageRelayout = false;
            if (this.correctionBlocked()) return;
            this.remeasureAndReposition();
          });
        }
        return;
      }

      // Read only past the read-free early-outs above: a scroll-back remount of a cached image calls in with image-load from inside the mount loop, and a read ahead of them forced a layout per remounted card.
      // Use cached width from ResizeObserver for resize sources (avoids forced reflow).
      // Other sources fall back to getBoundingClientRect.
      const containerWidth =
        source === 'resize-observer' && this.pendingResizeWidth !== null
          ? this.pendingResizeWidth
          : Math.floor(this.masonryContainer.getBoundingClientRect().width);

      // Zero on a hidden pane, whose cards would all measure 0 tall. Ahead of the expand-group remount below as well, so a tab switched away during an expand's content load mounts nothing.
      if (containerWidth === 0) return;

      if (hasUnmountedItems && source === 'expand-group') {
        // Fallback for an expand layoutExpandedGroup declined — before any layout, or after the width changed. Remount all items for accurate full-DOM measurement
        for (const item of this.virtualItems) {
          if (!item.el && item.height > 0) {
            const container =
              this.groupContainers.get(item.groupKey) ?? this.masonryContainer;
            if (container && this.lastRenderedSettings) {
              this.mountVirtualItem(item, container, this.lastRenderedSettings);
            }
          }
        }
      }

      // A direct relayout (resize, initial-render) subsumes any pending image relayout
      this.pendingImageRelayout = false;

      // Guard against reentrant calls - queue update if one is in progress
      if (this.isUpdatingLayout) {
        this.pendingLayoutUpdate = true;
        return;
      }
      this.isUpdatingLayout = true;

      // Only hide cards on initial render (prevents flash at 0,0)
      const skipHiding = source !== 'initial-render';
      let fastPathHandledSync = false;
      // Hoisted: the finally block reads it for the post-layout offset sync
      let oldContainerHeightsForSync = new Map<string | undefined, number>();
      try {
        // Hide cards during initial render only
        if (!skipHiding) {
          this.masonryContainer.classList.add('masonry-resizing');
          this.containerEl.classList.add('has-masonry-resizing');
        }

        // Collect all cards
        // Always use VirtualItem order — DOM order diverges after virtual scroll
        // mount/unmount cycles (remounted cards are appended at container end).
        // Using VirtualItem order keeps index alignment with groupLayoutResults
        // positions, preventing stable-column logic from mapping wrong columns.
        let allCards: HTMLElement[];
        let groupKeys: (string | undefined)[] | null = null;
        const isGrouped = this.containerEl.classList.contains('is-grouped');

        if (isGrouped) {
          // groupContainers already maps each key to its container in render order, so no DOM query or per-group dataset read is needed to list them
          groupKeys = [];
          for (const [key, container] of this.groupContainers) {
            if (container.isConnected) groupKeys.push(key);
          }
          if (groupKeys.length === 0) {
            this.isUpdatingLayout = false;
            return;
          }
        }

        allCards = this.virtualItems
          .filter((v) => v.el != null)
          .map((v) => v.el!);

        if (allCards.length === 0) {
          this.isUpdatingLayout = false;
          return;
        }

        // Calculate dimensions
        const gap = getCardSpacing(this.containerEl);
        const dims = calculateMasonryDimensions({
          containerWidth,
          cardSize: settings.cardSize,
          minColumns,
          gap,
        });
        const columns = dims.columns;
        const cardWidth = dims.cardWidth;

        // Offsets current before any write: both paths' synthetic offset refresh (refreshGroupOffsets) builds on them
        this.updateCachedGroupOffsets(true);
        const savedColumns = this.lastLayoutColumnCount;

        // Store for syncVirtualScroll's post-mount remeasure
        this.lastLayoutCardWidth = cardWidth;
        this.lastLayoutColumnCount = columns;
        this.lastLayoutGap = gap;

        // Balanced tail only applies once nothing more can be appended below the last row; both the fast path and Phase 4 read it
        const allRendered =
          this.virtualItems.length >= this.totalEntries &&
          this.totalEntries > 0;

        // Fast path: skip full remount when unmounted cards have prior heights —
        // the hasUnmountedItems gate (height > 0) guarantees a scaling baseline.
        // Pure proportional heights + explicit CSS height on mounted cards.
        // Zero DOM reads — layout/render match is guaranteed by the explicit
        // height constraint. ~3-5ms per frame.
        if (source === 'resize-observer' && hasUnmountedItems) {
          // Anchor save for the scroll restore below, ahead of every write. Only this path restores from it: the full-measure path leaves the re-anchor to the resize settle
          const preferredAnchorPath = this.resizeRestoreAnchorPath();
          const resizeAnchor = getScrollAnchor(
            this.virtualItems,
            this.cachedGroupOffsets,
            this.scrollEl.scrollTop,
            this.scrollEl.clientHeight,
            { preferredPath: preferredAnchorPath }
          );
          // Snapshot for synthetic offset computation
          const oldContainerHeightsFastPath = this.snapshotContainerHeights();

          // ── Proportional resize: zero DOM reads ──
          // Columns from stored assignments, or from `assignMasonryColumns` on a column-count change; VirtualItem update + style writes in one pass
          // Pre-read scroll metrics before style writes to avoid forced reflow
          // in syncVirtualScroll (scrollTop + clientHeight trigger reflow
          // after inline style changes to child elements)
          let scrollTop = this.scrollEl.scrollTop;
          const paneHeight = this.scrollEl.clientHeight;
          for (const groupKey of this.virtualItemsByGroup.keys()) {
            const groupItems = this.virtualItemsByGroup.get(groupKey)!;
            if (groupItems.length === 0) continue;

            const existingResult = this.groupLayoutResults.get(groupKey);
            // In-place invariant: when the shape is unchanged the stored result
            // is refilled rather than replaced. Safe because no consumer keeps a
            // MasonryLayoutResult across frames — mergeIncrementalResult and
            // resolveStableOrGreedy both read the map at use and return fresh
            // objects, and the synthetic-offset snapshot copies containerHeight
            // by value. Resize fires per frame, so a fresh positions array plus
            // one object per card per group per frame is pure allocator churn.
            const reusable =
              existingResult &&
              existingResult.columns === columns &&
              existingResult.positions.length === groupItems.length
                ? existingResult
                : undefined;
            const { containerHeight, columnHeights, columnAssignments } =
              this.proportionalResizeLayout(
                groupItems,
                cardWidth,
                columns,
                gap,
                existingResult?.columns,
                reusable,
                allRendered
              );

            const container =
              this.groupContainers.get(groupKey) ?? this.masonryContainer;
            container?.style.setProperty(
              '--masonry-height',
              `${containerHeight}px`
            );

            // Store result for appendBatch continuation and stable column guards.
            // Positions built from VirtualItems updated in-place by proportionalResizeLayout.
            // Proportional heights ARE item.height — index-aligned with positions, safe for the appendBatch merge.
            if (reusable) {
              const positions = reusable.positions;
              let heights = reusable.heights;
              if (!heights || heights.length !== groupItems.length) {
                heights = new Array(groupItems.length).fill(0) as number[];
                reusable.heights = heights;
              }
              for (let i = 0; i < groupItems.length; i++) {
                const item = groupItems[i];
                positions[i].left = item.x;
                positions[i].top = item.y;
                heights[i] = item.height;
              }
              reusable.columnHeights = columnHeights;
              reusable.containerHeight = containerHeight;
              reusable.containerWidth = containerWidth;
              reusable.cardWidth = cardWidth;
              reusable.columns = columns;
              reusable.columnAssignments = columnAssignments;
              // These heights are scaled estimates, not DOM measurements — the
              // replaced-object path below omits this field, so clearing it keeps
              // updateVirtualItemPositions from refreshing baselines off them
              reusable.measuredAtCardWidth = undefined;
            } else {
              this.groupLayoutResults.set(groupKey, {
                positions: groupItems.map((item) => ({
                  left: item.x,
                  top: item.y,
                })),
                heights: groupItems.map((item) => item.height),
                columnHeights,
                containerHeight,
                containerWidth,
                cardWidth,
                columns,
                columnAssignments,
              });
            }
          }
          this.lastLayoutWidth = containerWidth;
          // Group container heights changed — update offsets before sync.
          // Without this, syncVirtualScroll uses stale offsets and mounts
          // cards in wrong groups (blank pane on grouped masonry resize).
          this.refreshGroupOffsets(oldContainerHeightsFastPath);
          if (resizeAnchor) {
            // proportionalResizeLayout mutated the anchor item in place, so its
            // new y is already here — no second scan by path over every item.
            const anchorItem = resizeAnchor.item;
            const anchorTop = anchorItem
              ? (this.cachedGroupOffsets.get(anchorItem.groupKey) ?? 0) +
                anchorItem.y
              : getAnchorTop(
                  resizeAnchor.path,
                  this.virtualItems,
                  this.cachedGroupOffsets
                );
            if (anchorTop !== null) {
              // A focused anchor lands at the pane top with one gap above it,
              // whether or not the column count changed. anchorRestoreScrollTop
              // preserves the saved offset on an unchanged count, which would
              // put the card flush against the top edge instead.
              const anchoredTop =
                resizeAnchor.path === preferredAnchorPath
                  ? anchorTop - this.resizeTopGap()
                  : anchorRestoreScrollTop(
                      anchorTop,
                      resizeAnchor.offset,
                      this.lastLayoutColumnCount === savedColumns,
                      // A column change parks the anchor where Grid's does: one gap plus the notch band in full screen, or the card lands under the notch
                      this.resizeTopGap()
                    );
              this.scrollEl.scrollTop = anchoredTop;
              // A compensating write is not movement: the sync this method re-enters must not read it as a scroll delta
              this.lastSyncScrollTop = this.scrollEl.scrollTop;
              scrollTop = anchoredTop;
            }
          }
          this.syncVirtualScroll({ scrollTop, paneHeight });
          fastPathHandledSync = true;
          return;
        }

        // Phase 1: Set all widths + force content rendering for accurate measurement
        // masonry-measuring overrides content-visibility: hidden (desktop) so
        // off-screen cards render their content for accurate offsetHeight reads
        this.setMeasuring(true);
        for (const card of allCards) {
          if (!skipHiding) {
            card.classList.remove('masonry-positioned');
          }
          card.style.width = `${cardWidth}px`;
          // Clear explicit scroll-mount heights so offsetHeight returns natural height.
          // mountVirtualItem sets explicit heights to prevent scroll-back drift;
          // full measurement needs natural heights for accurate layout.
          card.style.removeProperty('height');
        }
        this.hasExplicitScrollHeights = false;

        // Phase 1.5: Sync responsive classes before height reads.
        // syncResponsiveClasses reads offsetWidth (triggers reflow of Phase 1
        // widths), then writes compact-mode classes. Phase 2 below absorbs
        // any layout invalidation from class writes.
        // Eliminates a separate post-layout compact-mode relayout pass.
        // Content-hidden cards included: Phase 1 turned measuring on and wrote every width, so their reads force nothing Phase 3's height reads do not, and those heights then belong to the right classes.
        syncResponsiveClasses(allCards, settings.compactBreakpoint, true);

        // Phase 2: Single forced reflow
        void allCards[0]?.offsetHeight;

        // Phase 3: Read all heights (single pass)
        const heightMap = new Map<HTMLElement, number>();
        for (const card of allCards) {
          heightMap.set(card, card.offsetHeight);
        }

        // Phase 3b: Measure scalable heights (still in same reflow — no style
        // writes since Phase 3, so child offsetHeight reads are free)
        for (const item of this.virtualItems) {
          if (item.el) {
            item.scalableHeight = measureScalableHeight(item.el);
          }
        }

        // Snapshot for synthetic offsets in finally block
        if (this.hasUserScrolled) {
          oldContainerHeightsForSync = this.snapshotContainerHeights();
        }

        // Phase 4: Calculate and apply layout
        if (isGrouped && groupKeys) {
          for (const groupKey of groupKeys) {
            const groupItems = this.virtualItemsByGroup.get(groupKey) ?? [];
            if (groupItems.length === 0) continue;

            const groupHeights = groupItems.map((item) => {
              if (item.el && heightMap.has(item.el)) {
                return heightMap.get(item.el)!;
              }
              return estimateUnmountedHeight(item, cardWidth);
            });

            // Skip imbalance check during resize — visual stability matters more.
            // Only check for non-resize sources (batch appends, group expand).
            this.layoutGroupAndApply({
              groupKey,
              groupItems,
              heights: groupHeights,
              containerWidth,
              cardWidth,
              columns,
              gap,
              cardSize: settings.cardSize,
              minColumns,
              checkImbalance: source !== 'resize-observer',
              addPositionedClass: true,
              balancedTail: allRendered,
            });
          }
        } else {
          // Ungrouped mode
          const heights = this.virtualItems.map((item) => {
            if (item.el && heightMap.has(item.el)) {
              return heightMap.get(item.el)!;
            }
            return estimateUnmountedHeight(item, cardWidth);
          });
          // Skip imbalance check during resize — visual stability matters more.
          // Only check for non-resize sources (batch appends, group expand).
          this.layoutGroupAndApply({
            groupKey: undefined,
            groupItems: this.virtualItems,
            heights,
            containerWidth,
            cardWidth,
            columns,
            gap,
            cardSize: settings.cardSize,
            minColumns,
            checkImbalance: source !== 'resize-observer',
            addPositionedClass: true,
            balancedTail: allRendered,
          });
        }
        // Phase 3 read the content-hidden cards under the measuring class, and Phase 1 stripped any explicit height, so their boxes fall back to the height they were hidden at unless resized to the new layout here
        this.resizeContentHiddenCards(this.cardVerticalPadding ?? 0);

        this.lastLayoutWidth = containerWidth;
      } finally {
        this.setMeasuring(false);

        if (!skipHiding && this.masonryContainer?.isConnected) {
          this.masonryContainer.classList.remove('masonry-resizing');
          this.containerEl.classList.remove('has-masonry-resizing');
        }

        // Mount/unmount cards based on updated positions.
        // Fast path handles its own sync — skip here.
        // Skip when !hasUserScrolled — syncVirtualScroll returns immediately
        // and updateCachedGroupOffsets would force an expensive reflow
        // (~200-445ms). Offsets are computed lazily: on first scroll via
        // scheduleVirtualScrollSync, or by remeasureAndReposition when
        // groupOffsetsDirty is set.
        if (!fastPathHandledSync) {
          this.groupOffsetsDirty = true;
          if (this.hasUserScrolled) {
            this.refreshGroupOffsets(
              oldContainerHeightsForSync.size > 0
                ? oldContainerHeightsForSync
                : undefined
            );
            this.syncVirtualScroll();
          }
        }

        this.scheduleEndIndicatorCheck();

        this.isUpdatingLayout = false;

        // Process any queued update
        if (this.pendingLayoutUpdate) {
          this.pendingLayoutUpdate = false;
          this.win.requestAnimationFrame(() => {
            if (!this.containerEl?.isConnected) return;
            this.updateLayoutRef.current?.('queued-update');
          });
        }
      }
    };

    // Synchronous resize handler — proportional scaling runs directly in
    // the ResizeObserver callback (RO fires at most once per frame).
    // Height correction deferred to scroll-concurrent path (Layer 1) —
    // 200ms after resize ends, postResizeScrollActive flag is set.
    const onContainerResize = (entries: ResizeObserverEntry[]) => {
      if (entries.length === 0) return;
      const newWidth = Math.floor(entries[0].contentRect.width);
      // Every event, so a drag keeps pushing the deadline out and the re-anchor
      // runs once, after the last one.
      this.scheduleResizeSettle(newWidth);
      // A css-change held while the pane was hidden, run at its return here rather than by the idle retry: the card size observer's own pass a frame later would take the drift first, leaving the relayout unable to tell that the unmounted heights went stale too
      if (newWidth > 0 && this.pendingCssRelayout) {
        this.relayoutAfterCssChange();
      }
      // Ahead of the width-equality return: a hidden render leaves lastLayoutWidth untouched, so the reveal looks like "no change" and would never replay it.
      if (newWidth > 0 && this.pendingHiddenRender) {
        const keepsLayout = newWidth === this.lastLayoutWidth;
        // Kept cards keep their rows too, so the property images that settled while hidden still need their pass; a full render rebuilds them
        if (keepsLayout) this.cardRenderer.refreshImageChangesWhileHidden();
        this.armIdleRemeasureIfPending();
        this.replayHiddenRender(keepsLayout);
        return;
      }
      // Also ahead of it: property images that loaded or failed while the tab was hidden left their rows unmeasured, and a same-width return runs no pass. A no-op with nothing recorded.
      if (newWidth > 0) {
        this.cardRenderer.refreshImageChangesWhileHidden();
        // After the refresh, which can itself send 'picture-unpark'
        this.armIdleRemeasureIfPending();
      }
      // Ahead of it too: CSS-only plugin setting changes made while hidden re-measure here, followed by the underfill check their no-op pass would have run, deferred past the re-measure's writes
      if (newWidth > 0 && this.flushRevealCssChanges()) {
        this.scheduleUnderfillCheck();
      }
      if (newWidth === this.lastLayoutWidth) return;

      // Cache width for the layout function — avoids getBoundingClientRect reflow
      this.pendingResizeWidth = newWidth;

      if (this.resizeCorrectionTimeout !== null) {
        window.clearTimeout(this.resizeCorrectionTimeout);
      }
      this.resizeCorrectionTimeout = window.setTimeout(() => {
        this.resizeCorrectionTimeout = null;
        if (!this.masonryContainer?.isConnected) return;
        // Guard: hidden tabs have zero-width containers. Reading offsetHeight
        // on hidden cards returns 0, which corrupts baselines and positions.
        if (this.masonryContainer.getBoundingClientRect().width === 0) return;

        const mountedEls = this.virtualItems
          .filter((v) => v.el?.isConnected)
          .map((v) => v.el!);

        // This runs here rather than in the trailing rAF below, and BEFORE
        // the correction: run after it, the measure changes heights the
        // correction already read, the view's card observer then hits
        // correctionBlocked() and returns, and armPostResizeIdle clears the flag
        // 2s later without correcting — cards stay overlapped or gapped until the
        // next scroll.
        // The observer outlives the render whose closure this is, so the settings it captured can be stale — the last update's are current.
        syncResponsiveClasses(
          mountedEls,
          (this.lastRenderedSettings ?? settings).compactBreakpoint
        );

        // After the classes, which can stack a thumbnail and so change the text width, and ahead of the at-rest correction, which then measures and positions the heights the re-clamp left; the poster clip below re-clamps clippable posters itself
        this.cardRenderer.reclampResizedTextPreviews(mountedEls);

        // 'ignore': this correction sets postResizeScrollActive itself.
        // batchLayoutPending must skip the correction — running against
        // unpositioned batch cards violates the layout invariant; the batch's
        // own settle RAF covers the drift.
        if (!this.correctionBlocked('ignore')) {
          // One-time at-rest correction: fix estimated heights on mounted cards.
          // Trades a single position jump (200ms after resize) for accurate text
          // rendering. Subsequent corrections guarded by scroll.
          const didWork = this.remeasureAndReposition(true);

          // Only guard subsequent corrections when the at-rest correction
          // actually repositioned cards. When no reposition was needed,
          // async paths (cardRO, image-load) must remain unblocked.
          if (didWork) {
            this.postResizeScrollActive = true;

            // Safety net: clear flag if user never scrolls.
            this.armPostResizeIdle();
          }
        }

        // Aspect-locked poster cards never re-fire the card observer, so this is
        // their only re-clip after a resize.
        const clippableCards = mountedEls.filter(isClippablePosterCard);
        if (clippableCards.length > 0)
          clipPosterStaticOverflowBatch(clippableCards);

        // Gradients stay deferred a frame — they read scroll widths, which the
        // correction above may still be settling.
        this.resizeCorrectionRafId = this.win.requestAnimationFrame(() => {
          this.resizeCorrectionRafId = null;
          if (!this.masonryContainer?.isConnected) return;
          initializeScrollGradientsForCards(
            this.virtualItems.filter((v) => v.el?.isConnected).map((v) => v.el!)
          );
        });
      }, MASONRY_CORRECTION_MS);

      // Run layout synchronously — no RAF deferral.
      // Chromium throttles RAF for 400ms–3s after rapid setBounds,
      // causing stale layout after hotkey window resize.
      if (this.masonryContainer?.isConnected) {
        this.updateLayoutRef.current?.('resize-observer');
        // syncResponsiveClasses + initializeScrollGradientsForCards deferred to
        // post-resize correction — reading offsetWidth/clientWidth after style
        // writes forces full-document style recalculation (6935 elements, 41–189ms).
      }
    };

    // Electron popout windows have a separate V8 isolate — observers created
    // in the main window's context don't fire for popout DOM elements.
    const currentWindow = this.masonryContainer.ownerDocument.defaultView;
    if (currentWindow && this.observerWindow !== currentWindow) {
      this.layoutResizeObserver?.disconnect();
      this.layoutResizeObserver = null;
      this.cardResizeObserver?.disconnect();
      this.cardResizeObserver = null;
      this.observerWindow = currentWindow;
    }

    // Setup resize observer (only once, not per render)
    // ResizeObserver handles both pane and window resize (container resizes in both cases)
    if (!this.layoutResizeObserver) {
      this.layoutResizeObserver = new this.win.ResizeObserver(
        onContainerResize
      );
      this.layoutResizeObserver.observe(this.masonryContainer);
      this.register(() => this.layoutResizeObserver?.disconnect());
    } else if (this.masonryContainer) {
      // Re-observe if container was recreated
      this.layoutResizeObserver.disconnect();
      this.layoutResizeObserver.observe(this.masonryContainer);
    }

    if (!this.cardResizeObserver) {
      this.cardResizeObserver = new this.win.ResizeObserver((entries) => {
        // The observer also fires on first observation and on sub-pixel settling whenever explicit heights are stripped or cards are hidden; the full re-measure applies the same tolerance, found no drift in any of those, and each no-op run restyled every mounted card (27-39 per fast fling)
        const layoutHeights = new Map<Element, number>();
        for (const item of this.virtualItems) {
          if (item.el) layoutHeights.set(item.el, item.height);
        }
        if (
          !hasCardHeightDrift(
            entries,
            (el) => layoutHeights.get(el),
            CARD_HEIGHT_DRIFT_TOLERANCE_PX
          )
        ) {
          return;
        }
        // Skip during active resize, scroll remeasure, batch layout, or
        // pre-layout state
        if (this.correctionBlocked()) return;
        // RAF debounce — coalesce same-frame card height changes into one reflow
        if (this.cardResizeRafId !== null) {
          this.win.cancelAnimationFrame(this.cardResizeRafId);
        }
        this.cardResizeRafId = this.win.requestAnimationFrame(() => {
          this.cardResizeRafId = null;
          if (this.correctionBlocked()) return;
          if (!this.remeasureAndReposition()) return;
          // Cards that shrank in place (card padding, a clamp) lower the container, and nothing else re-checks the fill: the no-op pass's check ran before this layout and read the old height, and the scroll resize observer checks only on growth. A frame later, as scheduleUnderfillCheck runs its check after a re-measure, because the reposition just wrote heights and the check reads scrollHeight.
          const settingsForCheck = this.lastRenderedSettings;
          if (!settingsForCheck) return;
          this.win.requestAnimationFrame(() => {
            if (!this.containerEl?.isConnected) return;
            this.checkAndLoadMore(settingsForCheck);
          });
        });
      });
      this.register(() => this.cardResizeObserver?.disconnect());
    }
  }

  /** Update VirtualItem positions from a layout result for a specific group. `startIndex` skips already-final items when the result extends a prior layout (batch append). */
  private updateVirtualItemPositions(
    groupKey: string | undefined,
    result: MasonryLayoutResult,
    startIndex = 0
  ): void {
    const groupItems = this.virtualItemsByGroup.get(groupKey) ?? [];
    for (
      let i = startIndex;
      i < groupItems.length && i < result.positions.length;
      i++
    ) {
      const item = groupItems[i];
      const pos = result.positions[i];
      item.x = pos.left;
      item.y = pos.top;
      item.width = result.cardWidth;
      item.height = result.heights?.[i] ?? item.height;
      // Store authoritative column index — used by proportionalResizeLayout
      // and repositionWithStableColumns to lock column during same-count resize
      if (i < result.columnAssignments.length) {
        item.col = result.columnAssignments[i];
      }
      // Only update baselines for mounted items — unmounted items retain
      // their original DOM-measured values for accurate proportional scaling.
      if (result.measuredAtCardWidth && item.el) {
        item.measuredHeight = item.height;
        item.measuredAtWidth = result.measuredAtCardWidth;
        item.fixedHeight = item.measuredHeight - item.scalableHeight;
      }
    }
  }

  private correctionBlocked(
    postResize: 'block' | 'require' | 'ignore' = 'block'
  ): boolean {
    return isCorrectionBlocked(
      {
        connected: !!this.containerEl?.isConnected,
        batchLayoutPending: this.batchLayoutPending,
        resizeCorrectionActive: this.resizeCorrectionTimeout !== null,
        inMountRemeasure: this.inMountRemeasure,
        postResizeScrollActive: this.postResizeScrollActive,
        hasLayout:
          this.lastLayoutCardWidth > 0 && this.lastRenderedSettings !== null,
      },
      postResize
    );
  }

  /** Arm (or re-arm) the idle safety net that clears post-resize scroll state when the user stops scrolling — clears the flag only, no correction. */
  private armPostResizeIdle(): void {
    this.lastPostResizeIdleArm = performance.now();
    if (this.postResizeIdleTimeout !== null) {
      window.clearTimeout(this.postResizeIdleTimeout);
    }
    this.postResizeIdleTimeout = window.setTimeout(() => {
      this.postResizeIdleTimeout = null;
      if (!this.postResizeScrollActive) return;
      this.postResizeScrollActive = false;
    }, POST_RESIZE_IDLE_MS);
  }

  /** Clear post-resize scroll state: flag and idle timer. */
  private clearPostResizeState(): void {
    this.postResizeScrollActive = false;
    if (this.postResizeIdleTimeout !== null) {
      window.clearTimeout(this.postResizeIdleTimeout);
      this.postResizeIdleTimeout = null;
    }
  }

  /** Cancels the scroll-idle remeasure timer without running it — teardown and listener re-setup use this so a stale timer never fires on a detached view. Drops a pending unpark remeasure and css-change relayout with it: a full render discards the cards the requests were for. */
  private clearScrollIdleRemeasureTimer(): void {
    if (this.scrollIdleRemeasureTimeout !== null) {
      window.clearTimeout(this.scrollIdleRemeasureTimeout);
      this.scrollIdleRemeasureTimeout = null;
    }
    this.pendingUnparkRemeasure = false;
    this.pendingCssRelayout = false;
  }

  /**
   * Arm (re-arming on every call) the idle timer that runs one remeasureAndReposition() pass once scrolling and mounting settle, clearing mountVirtualItem's explicit inline heights. The card size observer does not re-measure on its own no-op deliveries (see hasCardHeightDrift), so it leaves these heights in place.
   *
   * A pending unpark remeasure runs in 'ignore' mode, as content-update relayout does: an unpark is a content change, so it does not wait out postResizeScrollActive (measured: with every item mounted, both the image-load relayout and the card observer dropped a delivery inside that window, leaving 16 px of overlap after 2.5 s). Only it retries while blocked; scroll- and mount-armed passes keep their no-retry behavior, and at-rest corrections stay off, per the #358 comments.
   *
   * The pass ends in onLayoutSettled: Masonry's scroll idle is where its layout settles, so the top-left record and the tab stop are read after the remeasure has moved the cards rather than before.
   */
  private armScrollIdleRemeasure(): void {
    if (this.scrollIdleRemeasureTimeout !== null) {
      window.clearTimeout(this.scrollIdleRemeasureTimeout);
    }
    this.scrollIdleRemeasureTimeout = window.setTimeout(() => {
      this.scrollIdleRemeasureTimeout = null;
      // Ahead of the remeasure below, which would otherwise take the drift and leave the relayout unable to tell that the unmounted heights went stale too. Re-arms itself while still blocked.
      if (this.pendingCssRelayout) this.relayoutAfterCssChange();
      if (
        (this.hasExplicitScrollHeights && !this.correctionBlocked()) ||
        (this.pendingUnparkRemeasure && !this.correctionBlocked('ignore'))
      ) {
        this.remeasureAndReposition();
      }
      if (this.pendingUnparkRemeasure) {
        if (!this.containerEl?.isConnected) {
          this.pendingUnparkRemeasure = false;
          return;
        }
        // Re-armed while blocked: the pass that runs then is the one the layout settles after
        if (this.correctionBlocked('ignore')) {
          this.armScrollIdleRemeasure();
          return;
        }
      }
      // Last, once the remeasure has moved the cards into place
      this.onLayoutSettled();
    }, SCROLL_IDLE_SYNC_MS);
  }

  /** Arms the idle remeasure for a request held through a hidden pane, an unpark or a scroll pin, unless a timer is already pending. A tab hidden within SCROLL_IDLE_SYNC_MS of an arm blocks the idle pass for ~200 ms (measured, desktop popout), and a same-width return re-arms nothing else, so the request would wait for the next scroll or mount. */
  private armIdleRemeasureIfPending(): void {
    if (!this.pendingUnparkRemeasure && !this.hasExplicitScrollHeights) return;
    if (this.scrollIdleRemeasureTimeout !== null) return;
    this.armScrollIdleRemeasure();
  }

  /** Snapshot per-group container heights for synthetic offset computation. */
  private snapshotContainerHeights(): Map<string | undefined, number> {
    const heights = new Map<string | undefined, number>();
    for (const [key, result] of this.groupLayoutResults) {
      heights.set(key, result.containerHeight);
    }
    return heights;
  }

  /** (Re)start the delayed remeasure safety net that catches slow async height changes after initial or deferred mounts. */
  private scheduleInitialRemeasure(): void {
    if (this.initialRemeasureTimeout !== null) {
      window.clearTimeout(this.initialRemeasureTimeout);
    }
    this.initialRemeasureTimeout = window.setTimeout(() => {
      this.initialRemeasureTimeout = null;
      if (this.correctionBlocked()) return;
      this.remeasureAndReposition();
    }, INITIAL_REMEASURE_MS);
  }

  /** Load more next frame if the pane is underfilled, with the last update's settings. A frame out because its caller has just re-measured, writing heights, and checkAndLoadMore reads scrollHeight and clientHeight, which in the same frame forces a synchronous reflow. */
  private scheduleUnderfillCheck(): void {
    const settingsForCheck = this.lastRenderedSettings;
    if (!settingsForCheck) return;
    this.win.requestAnimationFrame(() => {
      if (!this.containerEl?.isConnected) return;
      this.checkAndLoadMore(settingsForCheck);
    });
  }

  /** Show the end indicator next frame if all items are displayed (skipped at 0 results). */
  private scheduleEndIndicatorCheck(): void {
    this.win.requestAnimationFrame(() => {
      if (!this.containerEl?.isConnected) return;
      this.showEndIndicatorIfComplete(this.virtualItems.length);
    });
  }

  /** Toggle the measuring class that forces off-screen cards to render their
   *  content for accurate offsetHeight reads.
   *
   *  No-op on mobile: the hidden content buffer is desktop-only (syncVirtualScroll
   *  gates it on !Platform.isMobile), so no masonry card ever carries
   *  content-visibility: hidden there. The class has nothing to override and only
   *  widens forced style recalc across every mounted card. */
  private setMeasuring(on: boolean): void {
    if (Platform.isMobile) return;
    // The same holds on desktop whenever no mounted card is content-hidden right now: the class overrides nothing, yet each toggle of its descendant rule invalidates style for every mounted card. The matching off call needs no bookkeeping — toggling an absent class off runs no update steps at all, and it still clears a class an earlier pass left on.
    if (
      on &&
      !this.virtualItems.some((v) =>
        v.el?.classList.contains(CONTENT_HIDDEN_CLASS)
      )
    )
      return;
    this.masonryContainer?.classList.toggle('masonry-measuring', on);
  }

  /** Re-measure mounted cards and reposition after correction's sync mounts
   *  new items whose DOM heights differ from proportional layout heights.
   *  Only runs when at least one mounted card's DOM height differs by >1px.
   *  Returns true if repositioning was needed, false if skipped. */
  private remeasureAndReposition(skipTransition = false): boolean {
    const containerWidth = this.lastLayoutWidth;
    const cardWidth = this.lastLayoutCardWidth;
    const settings = this.lastRenderedSettings;
    const gap = this.lastLayoutGap;
    const isGrouped = this.containerEl.classList.contains('is-grouped');
    if (!settings || cardWidth <= 0) return false;
    // A hidden pane reads every mounted card's offsetHeight as 0, which the drift check below takes for real shrinkage: it zeroes those items' heights and stacks the cards at the top of each column. A frame or timer queued before a tab switch still lands here, because the correction block a hide arms comes from the container observer's width-0 delivery, which runs after that frame's animation callbacks. Ahead of the explicit-height strip and the offset refresh, so hasExplicitScrollHeights stays raised for the next idle pass and no offset is cached from zero rects.
    if (this.isPaneHidden()) return false;
    // Past both bails, so a pass that lands on a hidden pane keeps the request for the return
    this.pendingUnparkRemeasure = false;
    const minColumns = settings.minimumColumns;

    // Lazy offset refresh: when updateCachedGroupOffsets was skipped in the
    // finally block (hasUserScrolled = false), compute offsets now before the
    // per-column anchor capture below. At double-RAF / 500ms timing, the browser
    // has already painted — getBoundingClientRect reads are free (~0ms).
    if (this.groupOffsetsDirty) {
      this.updateCachedGroupOffsets();
    }

    // Clear explicit scroll heights so cards reflow to natural height for
    // accurate measurement. Without this, offsetHeight returns the explicit
    // value which always matches item.height — drift would never be detected.
    const strippedExplicitHeights = this.hasExplicitScrollHeights;
    if (this.hasExplicitScrollHeights) {
      for (const item of this.virtualItems) {
        if (item.el) {
          item.el.style.removeProperty('height');
        }
      }
      this.hasExplicitScrollHeights = false;
    }

    // Force content rendering for accurate offsetHeight reads.
    // Must be set BEFORE the drift check — without this, content-visibility: hidden
    // returns incorrect offsetHeight for off-screen elements, causing
    // false-positive drift detection.
    this.setMeasuring(true);

    // A recorded card is one the card size observer could not decide while it was hidden (a thumbnail it never read): synced here, under measuring and ahead of every height read below, so no correction measures, positions or baselines a height from stale classes. Set lookups, so a pass with no record reads nothing extra.
    const staleResponsiveClassEls: HTMLElement[] = [];
    for (const item of this.virtualItems) {
      if (item.el && hasStaleResponsiveClasses(item.el)) {
        staleResponsiveClassEls.push(item.el);
      }
    }
    if (staleResponsiveClassEls.length > 0) {
      syncResponsiveClasses(
        staleResponsiveClassEls,
        settings.compactBreakpoint,
        true
      );
    }

    const firstMounted = this.virtualItems.find((v) => v.el);
    if (firstMounted) void firstMounted.el!.offsetHeight;

    // Quick check: does any mounted item need repositioning?
    let needsReposition = false;
    for (const item of this.virtualItems) {
      // Tolerance absorbs sub-pixel rounding from offsetHeight
      if (
        item.el &&
        Math.abs(item.el.offsetHeight - item.height) >
          CARD_HEIGHT_DRIFT_TOLERANCE_PX
      ) {
        needsReposition = true;
        break;
      }
    }
    if (!needsReposition) {
      this.setMeasuring(false);
      // The strip hands each content-hidden card back to the height it was hidden at, which a proportional resize since then (its explicit height, just stripped) left behind
      if (strippedExplicitHeights) {
        this.resizeContentHiddenCards(this.cardVerticalPadding ?? 0);
      }
      return false;
    }

    // Cancel initial-render safety net — drift detected, this remeasure handles it.
    // Placed after the needsReposition check so the safety net survives when the
    // deferred remeasure (~32ms) finds no drift — images may still load later (~350ms).
    if (this.initialRemeasureTimeout !== null) {
      window.clearTimeout(this.initialRemeasureTimeout);
      this.initialRemeasureTimeout = null;
    }

    // Per-column scroll anchors: record absolute Y + visible weight for
    // each column so we can pick the weighted-median compensation after
    // relayout — minimizes total visible displacement across all columns
    const scrollTop = this.scrollEl.scrollTop;
    const paneBottom = scrollTop + this.scrollEl.clientHeight;

    interface ColumnAnchor {
      item: VirtualItem;
      absY: number;
      visiblePx: number;
    }
    const columnAnchors: ColumnAnchor[] = [];
    const seenCols = new Set<number>();

    for (const item of this.virtualItems) {
      if (!item.el || seenCols.has(item.col)) continue;
      const offset = this.cachedGroupOffsets.get(item.groupKey) ?? 0;
      const absY = offset + item.y;
      const cardBottom = absY + item.height;
      if (cardBottom > scrollTop) {
        seenCols.add(item.col);
        const visibleTop = Math.max(absY, scrollTop);
        const visibleBottom = Math.min(cardBottom, paneBottom);
        const visiblePx = Math.max(0, visibleBottom - visibleTop);
        // Skip mounted cards beyond pane (in buffer zone)
        if (visiblePx > 0) {
          columnAnchors.push({ item, absY, visiblePx });
        }
      }
    }
    const { columns } = calculateMasonryDimensions({
      containerWidth,
      cardSize: settings.cardSize,
      minColumns,
      gap,
    });

    // ── Read phase: measure all groups (single reflow) ──
    // measureScalableHeight reads child offsetHeight — must remain in read phase
    const groupHeightsMap = new Map<string | undefined, number[]>();
    for (const groupKey of this.virtualItemsByGroup.keys()) {
      const groupItems = this.virtualItemsByGroup.get(groupKey)!;
      if (groupItems.length === 0) continue;
      const heights = groupItems.map((item) => {
        if (item.el) {
          const h = item.el.offsetHeight;
          item.scalableHeight = measureScalableHeight(item.el);
          return h;
        }
        return estimateUnmountedHeight(item, cardWidth);
      });
      groupHeightsMap.set(groupKey, heights);
    }

    // Snapshot for synthetic offset computation after writes
    const oldContainerHeights = this.snapshotContainerHeights();

    // ── Calculate + write phase: zero DOM reads ──
    // Balanced tail only applies once nothing more can be appended below the last row
    const allRendered =
      this.virtualItems.length >= this.totalEntries && this.totalEntries > 0;
    let anyGreedy = false;
    for (const [groupKey, heights] of groupHeightsMap) {
      const groupItems = this.virtualItemsByGroup.get(groupKey)!;

      // Stable column reposition when prior layout exists — prevents
      // cascading column switching from small height changes.
      // At-rest corrections may rebalance in ungrouped mode too — image loads after placement are the one path that leaves gross imbalance there; scroll-concurrent and post-resize-settle calls (skipTransition) stay stable-only for CLS.
      anyGreedy =
        this.layoutGroupAndApply({
          groupKey,
          groupItems,
          heights,
          containerWidth,
          cardWidth,
          columns,
          gap,
          cardSize: settings.cardSize,
          minColumns,
          checkImbalance: isGrouped || !skipTransition,
          addPositionedClass: false,
          balancedTail: allRendered,
        }) || anyGreedy;
    }
    this.setMeasuring(false);
    // The layout read the content-hidden cards under the measuring class, but their boxes keep the height they were hidden at, which the new layout no longer leaves room for (measured after a CSS change: 6 hidden cards 32px taller than their slots once a padding snippet came off). Style writes only: the padding is cached.
    this.resizeContentHiddenCards(this.cardVerticalPadding ?? 0);
    this.refreshGroupOffsets(oldContainerHeights);

    // Compensate scroll: weighted median of per-column deltas minimizes
    // total visible displacement (vs single-anchor which fixes one column)
    if (columnAnchors.length > 0) {
      const deltas: { delta: number; weight: number }[] = [];
      for (const anchor of columnAnchors) {
        const newOffset =
          this.cachedGroupOffsets.get(anchor.item.groupKey) ?? 0;
        const newAbsY = newOffset + anchor.item.y;
        deltas.push({ delta: newAbsY - anchor.absY, weight: anchor.visiblePx });
      }

      // Weighted median: sort by delta, find where cumulative weight crosses 50%
      deltas.sort((a, b) => a.delta - b.delta);
      let delta = deltas[0].delta;
      const totalWeight = deltas.reduce((sum, d) => sum + d.weight, 0);
      if (totalWeight > 0) {
        let cumulative = 0;
        for (const d of deltas) {
          cumulative += d.weight;
          if (cumulative >= totalWeight / 2) {
            delta = d.delta;
            break;
          }
        }
      }

      // A write would cancel a running key scroll — see isKeyScrollRunning. No scrollerAnchors() gate, unlike Grid's model correction: the cards are absolutely positioned, so the browser's own anchoring never moves the pane for a card's height change (measured in a desktop popout: a card growing 150px in the pane left scrollTop alone), and this write sets an absolute target from the scrollTop read before the relayout, so any adjustment in between is overwritten rather than added to
      if (delta !== 0 && !this.isKeyScrollRunning()) {
        this.scrollEl.scrollTop = scrollTop + delta;
        this.noteCompensatingWrite(scrollTop);
      }
    }

    // A greedy pass reassigns columns wholesale, so the mounted/unmounted zones
    // computed against the old assignments are stale until the next scroll.
    if (anyGreedy && !skipTransition) {
      this.syncVirtualScroll();
    }
    return true;
  }

  /** Column count and card width for the deferred-mount path. Cannot use
   *  lastLayoutCardWidth — it is still 0 on the fresh view instance back-nav
   *  builds, and is only written once a layout has run. */
  private computeDeferredDimensions(
    settings: ResolvedSettings
  ): DeferredLayoutDimensions | null {
    if (!this.masonryContainer) return null;
    const containerWidth = Math.floor(
      this.masonryContainer.getBoundingClientRect().width
    );
    if (containerWidth === 0) return null;
    const gap = getCardSpacing(this.containerEl);
    return {
      containerWidth,
      gap,
      ...calculateMasonryDimensions({
        containerWidth,
        cardSize: settings.cardSize,
        minColumns: settings.minimumColumns,
        gap,
      }),
    };
  }

  /** Run layout with estimated heights — no DOM reads. Used by a windowed render (back/forward restore or a large re-render) to compute positions before any cards are mounted. */
  private runDeferredLayout(
    settings: ResolvedSettings,
    precomputed?: DeferredLayoutDimensions | null
  ): void {
    if (!this.masonryContainer) return;

    const dims = precomputed ?? this.computeDeferredDimensions(settings);
    if (!dims) return;

    const minColumns = settings.minimumColumns;
    const { containerWidth, gap, columns, cardWidth } = dims;

    this.lastLayoutCardWidth = cardWidth;
    this.lastLayoutColumnCount = columns;
    this.lastLayoutGap = gap;
    this.lastLayoutWidth = containerWidth;

    const isGrouped = this.containerEl.classList.contains('is-grouped');

    // Balanced tail only applies once nothing more can be appended below the last row
    const allRendered =
      this.virtualItems.length >= this.totalEntries && this.totalEntries > 0;

    if (isGrouped) {
      for (const groupKey of this.virtualItemsByGroup.keys()) {
        const groupItems = this.virtualItemsByGroup.get(groupKey)!;
        if (groupItems.length === 0) continue;

        const groupHeights = groupItems.map((item) => item.height);
        // Never rebalance on estimated heights — a reshuffle here would wreck the restored scroll anchor.
        this.layoutGroupAndApply({
          groupKey,
          groupItems,
          heights: groupHeights,
          containerWidth,
          cardWidth,
          columns,
          gap,
          cardSize: settings.cardSize,
          minColumns,
          checkImbalance: false,
          addPositionedClass: false,
          balancedTail: allRendered,
        });
      }
    } else {
      const heights = this.virtualItems.map((item) => item.height);
      // Never rebalance on estimated heights — a reshuffle here would wreck the restored scroll anchor.
      this.layoutGroupAndApply({
        groupKey: undefined,
        groupItems: this.virtualItems,
        heights,
        containerWidth,
        cardWidth,
        columns,
        gap,
        cardSize: settings.cardSize,
        minColumns,
        checkImbalance: false,
        addPositionedClass: false,
        balancedTail: allRendered,
      });
    }
  }
  // #endregion Layout engine
  // #region Layout helpers
  /** Rebuild the groupKey → VirtualItem[] index and renumber every item.index.
   *  Must be called after any mutation to virtualItems (push, reset). */
  private rebuildGroupIndex(): void {
    this.virtualItemsByGroup.clear();
    for (let i = 0; i < this.virtualItems.length; i++) {
      const item = this.virtualItems[i];
      // Renumbered as Grid does. A collapse evicts a group from the middle, and appendBatch numbers new items from the shrunken length, so without this a surviving later group and the next batch would share indices — and keyboard navigation, which mounts by index, would focus the wrong card.
      item.index = i;
      let group = this.virtualItemsByGroup.get(item.groupKey);
      if (!group) {
        group = [];
        this.virtualItemsByGroup.set(item.groupKey, group);
      }
      group.push(item);
    }
  }

  private createVirtualItem(
    index: number,
    cardData: CardData,
    entry: BasesEntry,
    groupKey: string | undefined,
    handle: CardHandle,
    slot: HTMLElement
  ): VirtualItem {
    const item: VirtualItem = {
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
    this.cardSlots.set(item, slot);
    return item;
  }

  /** An item with no card yet, laid out at `height` until it mounts — a windowed render's and a large group expansion's. Its slot is made at first mount. */
  private createUnmountedItem(
    index: number,
    cardData: CardData,
    entry: BasesEntry,
    groupKey: string | undefined,
    height: number
  ): VirtualItem {
    // measuredHeight/measuredAtWidth stay 0 — that pair is the never-measured signal every remeasure consumer keys off.
    return {
      index,
      x: 0,
      y: 0,
      width: 0,
      height,
      measuredHeight: 0,
      measuredAtWidth: 0,
      scalableHeight: 0,
      fixedHeight: 0,
      col: 0,
      cardData,
      entry,
      groupKey,
      hasBeenMounted: false,
      el: null,
      handle: null,
    };
  }

  /** The cover ratio a per-card height estimate uses in place of the profile's median cover, or 0 for the median. */
  private estimateCoverRatio(
    card: CardData,
    settings: ResolvedSettings
  ): number {
    // Contain caps the cover at min(imageRatio, aspect ratio), so a cached ratio pins this card's cover exactly. Crop and trimming off for Masonry both collapse to the plain slider ratio, which the median already captures; poster's scalable term is the whole card, not the cover.
    const containOverride =
      settings.imageFormat === 'cover' &&
      settings.imageFit === 'contain' &&
      !isFixedHeightForMasonry(settings.trimLetterboxBars, settings.imageFit);
    if (!containOverride || !hasCardImage(card)) return 0;
    if (card.imageColor || card.imageIcon || card.imageText || card.imageHtml) {
      // A color, icon, text or html block has no shape of its own, so contain mode cannot shrink any of them below the slider ratio
      return settings.imageRatio;
    }
    const url = Array.isArray(card.imageUrl)
      ? card.imageUrl[0]
      : card.imageUrl!;
    const cached = getCachedAspectRatio(url);
    return cached !== undefined ? Math.min(cached, settings.imageRatio) : 0;
  }

  /** A windowed render (back/forward restore or a large re-render) and a large group expansion build items without cards, so their slot is made at first mount. */
  private ensureCardSlot(
    item: VirtualItem,
    container: HTMLElement
  ): HTMLElement {
    const existing = this.cardSlots.get(item);
    if (existing) return existing;
    const slot = this.createCardSlot(container);
    this.cardSlots.set(item, slot);
    return slot;
  }

  /** Write positions to mounted cards. `startIndex` skips already-positioned items when the arrays extend a prior layout (batch append). */
  private applyCardPositions(
    items: VirtualItem[],
    positions: MasonryPosition[],
    addPositionedClass: boolean,
    startIndex = 0
  ): void {
    for (let i = startIndex; i < items.length && i < positions.length; i++) {
      const el = items[i].el;
      if (!el) continue;
      const pos = positions[i];
      if (addPositionedClass) el.classList.add('masonry-positioned');
      el.style.left = `${pos.left}px`;
      el.style.top = `${pos.top}px`;
    }
  }

  /** Resolve a group's container (ungrouped maps undefined → masonryContainer), ensure the masonry-container class, and write its layout height. */
  private writeContainerHeight(
    groupKey: string | undefined,
    height: number
  ): void {
    const container =
      this.groupContainers.get(groupKey) ?? this.masonryContainer;
    if (!container) return;
    // classList.add is idempotent — one lookup covers grouped and ungrouped modes
    container.classList.add('masonry-container');
    container.style.setProperty('--masonry-height', `${height}px`);
  }

  private resolveStableOrGreedy(
    existingResult: MasonryLayoutResult,
    heights: number[],
    itemCount: number,
    columns: number,
    cardWidth: number,
    gap: number,
    containerWidth: number,
    cardSize: number,
    minColumns: number,
    checkImbalance: boolean,
    balancedTail: boolean
  ): { result: MasonryLayoutResult; usedGreedy: boolean } {
    if (
      existingResult.columns === columns &&
      existingResult.positions.length >= itemCount
    ) {
      const stable = repositionWithStableColumns({
        columnAssignments: existingResult.columnAssignments,
        newHeights: heights,
        columns,
        cardWidth,
        gap,
      });

      const useGreedy =
        checkImbalance &&
        shouldRebalance(
          stable.columnHeights,
          computeGreedyColumnHeights(heights, columns, gap),
          gap
        );

      if (!useGreedy) {
        return {
          result: {
            ...existingResult,
            positions: stable.positions,
            columnHeights: stable.columnHeights,
            containerHeight: stable.containerHeight,
            columnAssignments: stable.columnAssignments,
            containerWidth,
            cardWidth,
            heights,
          },
          usedGreedy: false,
        };
      }
    }

    return {
      result: calculateMasonryLayout({
        count: itemCount,
        containerWidth,
        cardSize,
        minColumns,
        gap,
        heights,
        balancedTail,
      }),
      usedGreedy: true,
    };
  }

  /** Shared per-group layout pipeline: stable-or-greedy calculation, position
   *  application, container height write, result storage, VirtualItem update.
   *  Callers own the height read phase.
   *  Returns true when the group was laid out greedily — column assignments
   *  were reshuffled, so mount/unmount zones need re-evaluating. */
  private layoutGroupAndApply(opts: {
    groupKey: string | undefined;
    groupItems: VirtualItem[];
    heights: number[];
    containerWidth: number;
    cardWidth: number;
    columns: number;
    gap: number;
    cardSize: number;
    minColumns: number;
    checkImbalance: boolean;
    addPositionedClass: boolean;
    balancedTail: boolean;
  }): boolean {
    const existingResult = this.groupLayoutResults.get(opts.groupKey);
    const resolved = existingResult
      ? this.resolveStableOrGreedy(
          existingResult,
          opts.heights,
          opts.groupItems.length,
          opts.columns,
          opts.cardWidth,
          opts.gap,
          opts.containerWidth,
          opts.cardSize,
          opts.minColumns,
          opts.checkImbalance,
          opts.balancedTail
        )
      : {
          result: calculateMasonryLayout({
            count: opts.groupItems.length,
            containerWidth: opts.containerWidth,
            cardSize: opts.cardSize,
            minColumns: opts.minColumns,
            gap: opts.gap,
            heights: opts.heights,
            balancedTail: opts.balancedTail,
          }),
          // Fresh layout: there are no prior assignments to invalidate
          usedGreedy: false,
        };
    const result = resolved.result;
    this.applyCardPositions(
      opts.groupItems,
      result.positions,
      opts.addPositionedClass
    );
    this.writeContainerHeight(opts.groupKey, result.containerHeight);
    // Mounted items were DOM-measured by the caller at this width; unmounted
    // baselines are protected by the item.el gate in updateVirtualItemPositions.
    result.measuredAtCardWidth = opts.cardWidth;
    this.groupLayoutResults.set(opts.groupKey, result);
    this.updateVirtualItemPositions(opts.groupKey, result);
    return resolved.usedGreedy;
  }

  /** Proportional resize: same-count frames are one pass with zero intermediate allocations; the column-count-change frame takes its columns from `assignMasonryColumns`, which balances the end-of-data tail. Both update VirtualItems in place and write styles to mounted cards in the same iteration that places them.
   *
   *  `reuse` supplies the previous result's arrays to refill rather than
   *  replace. Every slot is overwritten before return, so no stale value can
   *  survive; see the caller for why in-place is safe. */
  private proportionalResizeLayout(
    groupItems: VirtualItem[],
    cardWidth: number,
    columns: number,
    gap: number,
    priorColumns: number | undefined,
    reuse: MasonryLayoutResult | undefined,
    balancedTail: boolean
  ): {
    containerHeight: number;
    columnHeights: number[];
    columnAssignments: number[];
  } {
    const columnHeights =
      reuse && reuse.columnHeights.length === columns
        ? reuse.columnHeights.fill(0)
        : (new Array(columns).fill(0) as number[]);
    const stableColumns = priorColumns === columns;
    // Pre-sized and zero-filled rather than push-grown: index writes keep the
    // array packed, and a holey array would cost every later read
    const columnAssignments =
      reuse && reuse.columnAssignments.length === groupItems.length
        ? reuse.columnAssignments
        : (new Array(groupItems.length).fill(0) as number[]);
    let wroteExplicitHeight = false;

    // First layout or column-count change: every column is reassigned, so the tail pass needs the whole group's heights before any card is placed
    const reassignColumns = !stableColumns && columns > 1;
    const estimates = reassignColumns
      ? groupItems.map((item) => estimateUnmountedHeight(item, cardWidth))
      : undefined;
    const greedyColumns = estimates
      ? assignMasonryColumns({ heights: estimates, columns, gap, balancedTail })
      : undefined;

    for (let i = 0; i < groupItems.length; i++) {
      const item = groupItems[i];

      // Split proportional height: cover scales with width, text stays fixed
      const height = estimates
        ? estimates[i]
        : estimateUnmountedHeight(item, cardWidth);

      let col: number;
      if (greedyColumns) {
        col = greedyColumns[i];
      } else if (columns > 1) {
        // Read stored column index directly — no position/width derivation needed
        col = Math.min(item.col, columns - 1);
      } else {
        col = 0;
      }
      const left = col * (cardWidth + gap);
      const top = columnHeights[col];
      columnHeights[col] += height + gap;
      columnAssignments[i] = col;

      // Update VirtualItem in-place (no separate updateVirtualItemPositions pass)
      item.x = left;
      item.y = top;
      item.width = cardWidth;
      item.height = height;
      item.col = col;

      // Apply styles to mounted cards (no separate style-write loop)
      if (item.el) {
        item.el.style.width = `${cardWidth}px`;
        item.el.style.left = `${left}px`;
        item.el.style.top = `${top}px`;
        // Unpinned for the reason at mountVirtualItem; the removal clears a pin written at mount before the poster's ratio was known
        if (isRatioSizedPoster(item.el)) {
          item.el.style.removeProperty('height');
        } else {
          item.el.style.height = `${height}px`;
          wroteExplicitHeight = true;
        }
      }
    }

    // The explicit heights written above must be tracked, or the at-rest
    // correction never clears them and its drift check passes falsely.
    if (wroteExplicitHeight) this.hasExplicitScrollHeights = true;

    const maxH = columns > 0 ? Math.max(...columnHeights) : 0;
    const containerHeight = Math.round(maxH > 0 ? maxH - gap : 0);
    return { containerHeight, columnHeights, columnAssignments };
  }

  private cacheCardVerticalPadding(el: HTMLElement): void {
    if (this.cardVerticalPadding !== null) return;
    const cs = getOwnerWindow(el).getComputedStyle(el);
    this.cardVerticalPadding =
      parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  }
  // #endregion Layout helpers
  // #region Group offsets
  /** Compute group offsets from known height deltas — zero DOM reads.
   *  Falls back to dirty flag if any group offset is unknown.
   *  Group structure must be stable (no adds/removes) for synthetic computation. */
  private updateGroupOffsetsSynthetic(
    oldContainerHeights: Map<string | undefined, number>
  ): void {
    const newHeights = new Map<string | undefined, number>();
    for (const [key, result] of this.groupLayoutResults) {
      newHeights.set(key, result.containerHeight);
    }
    const result = computeSyntheticGroupOffsets(
      this.virtualItemsByGroup.keys(),
      this.cachedGroupOffsets,
      oldContainerHeights,
      newHeights
    );
    if (!result) {
      this.groupOffsetsDirty = true;
      return;
    }
    for (const [key, offset] of result) {
      this.cachedGroupOffsets.set(key, offset);
    }
    this.groupOffsetsDirty = false;
  }

  /** Mark group offsets stale. Try synthetic update (zero DOM reads), fall back to DOM. */
  private refreshGroupOffsets(
    syntheticHeights?: Map<string | undefined, number>
  ): void {
    this.groupOffsetsDirty = true;
    if (syntheticHeights && syntheticHeights.size > 0) {
      this.updateGroupOffsetsSynthetic(syntheticHeights);
    }
    if (this.groupOffsetsDirty) {
      this.updateCachedGroupOffsets();
    }
  }

  // #endregion Group offsets
  // #region Virtual scroll
  protected invalidateCardMetrics(): void {
    this.cardVerticalPadding = null;
    const sample = this.virtualItems.find((item) => item.el)?.el;
    if (!sample) return;
    this.cacheCardVerticalPadding(sample);
    this.resizeContentHiddenCards(this.cardVerticalPadding ?? 0);
  }

  /**
   * Re-measure the mounted cards and re-position every card after a css-change: a snippet, theme or font change resizes cards with no render to follow, and the card size observer drops its delivery inside the post-resize window, so nothing else corrected it (measured: a 28px card padding snippet left 28 of 40 mounted cards overlapping the next in their column by 24-41px until the base was reopened). The remeasure the resize correction and the card size observer run, in 'ignore' mode as content-update relayout: a style change is a content change, which the 2s window would strand.
   *
   * Cheap when nothing moved — remeasureAndReposition() stops at its drift check — since css-change also fires, debounced, through a slider drag in another plugin's settings.
   */
  protected relayoutAfterCssChange(): void {
    // No layout yet means no stale one: the first layout measures every card
    if (
      !this.containerEl?.isConnected ||
      this.lastLayoutCardWidth <= 0 ||
      !this.lastRenderedSettings
    ) {
      this.pendingCssRelayout = false;
      return;
    }
    // A hidden pane reads every card at 0 and is served at its return; a pending batch or resize correction is retried at scroll idle, as an unpark is
    const hidden = this.isPaneHidden();
    if (hidden || this.correctionBlocked('ignore')) {
      this.pendingCssRelayout = true;
      if (!hidden && this.scrollIdleRemeasureTimeout === null) {
        this.armScrollIdleRemeasure();
      }
      return;
    }
    this.pendingCssRelayout = false;
    // The remeasure also re-sizes the content-hidden cards invalidateCardMetrics() held at their old layout height
    if (this.remeasureAndReposition()) {
      // What resized the mounted cards resized the unmounted ones too: unknown heights make each re-measure in the frame it mounts, rather than mount at its stale height until the next scroll idle
      this.forgetUnmountedMeasurements();
      // Positions moved, so cards that now reach the pane may still be unmounted
      this.syncVirtualScroll();
      this.scheduleUnderfillCheck();
    }
    // A @font-face file the change named starts loading at the layout just read, and the reflow when it lands resizes cards again, which the card size observer drops inside the post-resize window too (measured: a font served 1.5s late left 11 cards overlapping the next by 9px without this pass)
    const fonts = this.containerEl.ownerDocument.fonts;
    if (fonts.status === 'loading') {
      void fonts.ready.then(() => this.relayoutAfterCssChange());
    }
  }

  /** Mark every unmounted item never measured, keeping its height as the estimate it lays out at — the state a windowed render's unmounted items start in, which the scroll sync re-measures in the frame it mounts them. */
  private forgetUnmountedMeasurements(): void {
    for (const item of this.virtualItems) {
      if (item.el) continue;
      item.measuredHeight = 0;
      item.measuredAtWidth = 0;
      item.scalableHeight = 0;
      item.fixedHeight = 0;
    }
  }

  /** Clear all virtual scroll state for a full re-render. */
  private resetVirtualState(): void {
    this.previousVirtualItemCount = 0;
    this.lastGroup.key = undefined;
    this.lastGroup.container = null;
    this.groupLayoutResults.clear();
    this.virtualItems = [];
    this.newlyMountedEls = [];
    this.lastSyncScrollTop = 0;
    this.scrollingDown = true;
    this.scrollDirectionAccum = 0;
    this.hasExplicitScrollHeights = false;
    this.clearPostResizeState();
    if (this.initialRemeasureTimeout !== null) {
      window.clearTimeout(this.initialRemeasureTimeout);
      this.initialRemeasureTimeout = null;
    }
    this.virtualItemsByGroup.clear();
    this.groupContainers.clear();
    this.cachedGroupOffsets.clear();
    this.groupOffsetsDirty = true;
    this.hasUserScrolled = false;
    this.lastLayoutColumnCount = 0;
    this.ephemeralEstimatedHeight = null;
    this.ephemeralEstimate = null;
  }

  /** Mount a virtual item: render card, apply stored position, set refs */
  private mountVirtualItem(
    item: VirtualItem,
    container: HTMLElement,
    settings: ResolvedSettings
  ): void {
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
      if (outcome?.text && !item.cardData.imageText) {
        item.cardData.imageText = outcome.text;
      }
      if (outcome?.html && !item.cardData.imageHtml) {
        item.cardData.imageHtml = outcome.html;
      }
      if (outcome?.reserveImages && !item.cardData.reserveImageUrls) {
        item.cardData.reserveImageUrls = outcome.reserveImages;
      }
    }

    const handle = this.renderCard(
      this.ensureCardSlot(item, container),
      item.cardData,
      item.entry,
      item.index,
      settings
    );
    handle.el.style.width = `${item.width}px`;
    handle.el.style.left = `${item.x}px`;
    handle.el.style.top = `${item.y}px`;
    handle.el.classList.add('masonry-positioned');
    const isRemount = item.hasBeenMounted;
    item.hasBeenMounted = true;
    if (isRemount) {
      // Before any outcome: the picture shows as it loads, and a load onto a known ratio skips the measure and relayout (handleKnownRatioRemountLoad)
      handle.el.classList.add('image-ready');
    }
    // Set explicit height to match stored layout height. Prevents height drift
    // in freshly rendered cards from triggering remeasureAndReposition during
    // scroll — small per-card differences cascade through columns, causing
    // visible jumping. Cleared by armScrollIdleRemeasure's remeasureAndReposition()
    // pass once scrolling and mounting settle.
    // A ratio-sized poster gets no pin: its ratio height cannot drift with content, and a whole-pixel pin released at scroll idle would move its bottom-aligned text by the fractional difference.
    if (!isRatioSizedPoster(handle.el)) {
      handle.el.style.height = `${item.height}px`;
      this.hasExplicitScrollHeights = true;
      // A mount can land after the last scroll event, and only the idle pass clears this lock, so arm it here too, or a remount whose picture changed its height keeps the stale height until the next scroll.
      this.armScrollIdleRemeasure();
    }
    item.el = handle.el;
    item.handle = handle;
    this.cacheCardVerticalPadding(handle.el);
    // Compact-mode from cached item width — avoids per-card offsetWidth read.
    // Full syncResponsiveClasses + deferred passes run once per sync, in processNewlyMountedCards.
    const compactBreakpoint = settings.compactBreakpoint;
    if (
      compactBreakpoint > 0 &&
      item.width > 0 &&
      item.width < compactBreakpoint
    ) {
      handle.el.classList.add('compact-mode');
    }
    this.newlyMountedEls.push(handle.el);
  }

  /** Unmount a virtual item: cleanup, remove from DOM, clear refs */
  private unmountVirtualItem(item: VirtualItem): void {
    const el = item.el;
    if (!el) return;
    if (this.isCullExempt(el)) return;
    this.forgetHovered(el);
    // Ahead of cleanup, whose signal abort would release a parked picture after the discard grace delay: an unmount strips at once, and the abort then finds no record
    dropParkedPicture(el);
    item.handle?.cleanup();
    this.cardRenderer.abortCardRerenderControllers(el);
    if (el.classList.contains(CONTENT_HIDDEN_CLASS))
      this.clearContentHidden(el);
    el.style.removeProperty('height');
    releaseCardImages(el);
    this.cardResizeObserver?.unobserve(el);
    // Removes the slot's only child, so no sibling invalidation; the slot stays, since removing it would be a mid-list removal.
    el.remove();
    item.el = null;
    item.handle = null;
  }

  /** Sync visible items based on scroll position — mount/unmount as needed */
  private syncVirtualScroll(cached?: {
    scrollTop: number;
    paneHeight: number;
  }): void {
    if (!this.virtualItems.length || !this.lastRenderedSettings) return;
    if (!this.hasUserScrolled) return;
    const scrollTop = cached?.scrollTop ?? this.scrollEl.scrollTop;
    const paneHeight = cached?.paneHeight ?? this.scrollEl.clientHeight;
    // A collapsed pane makes every zone boundary 0..0, so the unmount branch below is true for EVERY mounted item — one sync straddling a tab hide (a pending scroll-idle timer, a queued frame, or a batch finishing hidden) tears down the whole grid, and nothing remounts it until the next scroll, leaving a blank view on return. Verified: 33 mounted -> 0, still blank after 5s idle. The return-side observers re-fire with real dimensions and rebuild from there.
    if (paneHeight === 0) return;
    const settings = this.lastRenderedSettings;

    if (this.cachedGroupOffsets.size === 0) return;
    const offsets = this.cachedGroupOffsets;
    const direction = nextScrollDirection(
      { down: this.scrollingDown, accum: this.scrollDirectionAccum },
      scrollTop - this.lastSyncScrollTop
    );
    this.scrollingDown = direction.down;
    this.scrollDirectionAccum = direction.accum;
    this.lastSyncScrollTop = scrollTop;
    const fillOrder: FillOrder =
      this.scrollingDown || this.isEdgeJump(scrollTop) ? 'forward' : 'reverse';

    // Tier 1 (mount zone): pane ± 1× paneHeight
    const mountTop = scrollTop - paneHeight;
    const mountBottom = scrollTop + paneHeight * 2;

    // Tier 2 (content-hidden zone): desktop only — pane ± HIDDEN_BUFFER_MULTIPLIER × paneHeight.
    // Cards mounted + measured, then content-hidden. Mobile keeps 1×P mount zone:
    // masonry lacks a momentum mount cap — 2×P mounts during flick scroll drop frames on mobile.
    const useHiddenBuffer = !Platform.isMobile;
    const hiddenTop = useHiddenBuffer
      ? scrollTop - paneHeight * HIDDEN_BUFFER_MULTIPLIER
      : mountTop;
    const hiddenBottom = useHiddenBuffer
      ? scrollTop + paneHeight * (HIDDEN_BUFFER_MULTIPLIER + 1)
      : mountBottom;

    // Unmount zone — consulted only by the final unmount branch, never by the
    // mount tiers above. On desktop it is the content-hidden boundary, so the
    // branch unmounts everything past the hidden zone. On mobile,
    // where no hidden buffer exists, it sits MOBILE_UNMOUNT_MARGIN past the
    // mount zone so direction reversal cannot thrash mount/unmount at the edge.
    const unmountTop = useHiddenBuffer
      ? hiddenTop
      : scrollTop - paneHeight * MOBILE_UNMOUNT_MARGIN;
    const unmountBottom = useHiddenBuffer
      ? hiddenBottom
      : scrollTop + paneHeight * (MOBILE_UNMOUNT_MARGIN + 1);

    let mountedNeverMeasured = false;
    let mountedPostResize = false;
    let mountCount = 0;
    // Derive column count from stored layout values for mount budget.
    // Matches Grid parity: GRID_ROW_BUDGET × columns cards per frame.
    // TEMP DEBUG: __slowMount mounts one card per sync, so the fill order can be followed by eye
    const mountBudget = CardViewShared.debugSlowMount
      ? 1
      : this.lastLayoutColumnCount > 0
        ? this.lastLayoutColumnCount * GRID_ROW_BUDGET
        : SCROLL_MOUNT_BUDGET;
    const hiddenZonePreMeasure: VirtualItem[] = [];
    const len = this.virtualItems.length;

    // Phase 1: fill the mount zone in scroll order (budget-limited) — visible cards first, see orderFillCandidates
    const candidates: Array<{
      item: VirtualItem;
      top: number;
      bottom: number;
      x: number;
    }> = [];
    for (let i = 0; i < len; i++) {
      const item = this.virtualItems[i];
      if (item.el || item.height === 0) continue;
      const containerOffsetY = offsets.get(item.groupKey);
      if (containerOffsetY === undefined) continue;
      const top = containerOffsetY + item.y;
      const bottom = top + item.height;
      if (bottom > mountTop && top < mountBottom)
        candidates.push({ item, top, bottom, x: item.x });
    }
    for (const { item } of orderFillCandidates(
      candidates,
      scrollTop,
      scrollTop + paneHeight,
      fillOrder
    )) {
      if (mountCount >= mountBudget) break;
      const container =
        this.groupContainers.get(item.groupKey) ?? this.masonryContainer;
      if (container) {
        this.mountVirtualItem(item, container, settings);
        if (!item.el) continue;
        mountCount++;
        if (item.measuredAtWidth === 0) {
          mountedNeverMeasured = true;
        } else if (
          Math.abs(item.measuredAtWidth - this.lastLayoutCardWidth) > 1
        ) {
          mountedPostResize = true;
        }
      }
    }

    // Phase 2: Content-hidden, unmount, restore, budgetExhausted detection. Hidden-zone mounts wait for a full mount zone and then follow orderFillCandidates, still budget-limited like Phase 1 — prevents frame drops from unbounded DOM insertion after fast scrolls.
    let budgetExhausted = false;
    let hiddenMountCount = 0;
    let mountZoneFilled = true;
    const revealed = createRevealCatchUp();
    const hiddenZoneCandidates: Array<{
      item: VirtualItem;
      top: number;
      bottom: number;
      x: number;
    }> = [];

    for (let i = 0; i < len; i++) {
      const item = this.virtualItems[i];
      if (item.height === 0) continue;
      const containerOffsetY = offsets.get(item.groupKey);
      if (containerOffsetY === undefined) continue;

      const itemTop = containerOffsetY + item.y;
      const itemBottom = itemTop + item.height;
      const inMountZone = itemBottom > mountTop && itemTop < mountBottom;

      if (inMountZone) {
        if (!item.el) {
          budgetExhausted = true;
          mountZoneFilled = false;
        } else if (item.el.classList.contains(CONTENT_HIDDEN_CLASS)) {
          this.unhideCard(item.el, revealed);
        }
      } else if (itemBottom > hiddenTop && itemTop < hiddenBottom) {
        // Content-hidden zone: collect for the fill-ordered mount pass below rather than mounting inline here
        if (!item.el) {
          hiddenZoneCandidates.push({
            item,
            top: itemTop,
            bottom: itemBottom,
            x: item.x,
          });
        } else if (
          useHiddenBuffer &&
          !item.el.classList.contains(CONTENT_HIDDEN_CLASS)
        ) {
          item.el.classList.add(CONTENT_HIDDEN_CLASS);
          this.writeHiddenCardHeight(
            item.el,
            item.height,
            this.cardVerticalPadding ?? 0
          );
        }
      } else if (itemTop >= unmountBottom || itemBottom <= unmountTop) {
        // Beyond the unmount zone: full unmount
        if (item.el) {
          this.unmountVirtualItem(item);
        }
      }
      // Mobile only: items in the gap between the mount and unmount zones are
      // left mounted as-is (hysteresis). On desktop the two zones coincide, so
      // nothing falls here.
    }

    // Index order filled the band above the pane farthest-first, so a budget-bound upward scroll brought lone cards on screen ahead of the fill — mount hidden-zone candidates in fill order instead, and only once the mount zone has no unmounted work left. A skipped pass needs no reschedule of its own: the mount-zone hole that skipped it already set budgetExhausted.
    if (mountZoneFilled) {
      for (const { item } of orderFillCandidates(
        hiddenZoneCandidates,
        scrollTop,
        scrollTop + paneHeight,
        fillOrder
      )) {
        if (hiddenMountCount >= mountBudget) {
          budgetExhausted = true;
          break;
        }
        const container =
          this.groupContainers.get(item.groupKey) ?? this.masonryContainer;
        if (container) {
          this.mountVirtualItem(item, container, settings);
          hiddenMountCount++;
          if (item.measuredAtWidth === 0) {
            mountedNeverMeasured = true;
          } else if (
            Math.abs(item.measuredAtWidth - this.lastLayoutCardWidth) > 1
          ) {
            mountedPostResize = true;
            hiddenZonePreMeasure.push(item);
          }
        }
      }
    }

    // The fallback for a card the card size observer could not decide while it was hidden (a thumbnail it never read) and no correction has synced since. Ahead of the remeasures below, so one this sync runs reads the new height. Ahead of the post-mount pass, whose width reads then reuse the layout this read forces rather than forcing another after its own writes. No relayout of its own: the card is visible now, so a height the toggle changes reaches the card resize observer's drift check like any other resize, or, inside the post-resize window where that check stands down, the next throttled scroll-concurrent correction below. Never a reason to skip that throttle: a skip made each such reveal a correction of its own, measured as 8–13 one-column jumps of up to 89px within 600ms of a scroll-up.
    this.catchUpResponsiveClasses(revealed, settings.compactBreakpoint);

    // Every mount needs the deferred passes, not only a never-measured one: a remount or a culled batch card otherwise shows no row gradients and an unclamped preview, and its element stays queued after it unmounts (#373). Ahead of every height read below — the pre-measure baselines and the remeasure read heights these passes change — and while no card this sync mounted is content-hidden yet.
    this.processNewlyMountedCards(settings);

    this.catchUpRevealedPasses(revealed);

    // Eager pre-measurement: measure post-resize cards in the content-hidden
    // zone. Updates measurement baselines only — NOT item.height or positions.
    // When these cards get unmounted, estimateUnmountedHeight returns exact
    // heights, reducing cross-column differential at scroll-idle correction.
    if (hiddenZonePreMeasure.length > 0) {
      this.eagerPreMeasure(hiddenZonePreMeasure);
    }

    // Activate post-resize scroll correction when post-resize cards mount.
    // Resize-correction fires 200ms after resize, updating mounted cards.
    // When the user scrolls, newly-mounting cards have stale measuredAtWidth
    // and need scroll-concurrent correction.
    if (mountedPostResize && !this.postResizeScrollActive) {
      this.postResizeScrollActive = true;
    }

    // Reset scroll-idle safety net while postResizeScrollActive. If the
    // user stops scrolling, the timeout clears the flag only — no correction.
    // Cards keep estimated heights until next scroll-through.
    // Throttled: this runs on every scroll frame, and the 2s window cannot tell
    // a per-frame re-arm from a per-250ms one — same semantics, ~60x fewer
    // timer churns during a flick.
    if (
      this.postResizeScrollActive &&
      performance.now() - this.lastPostResizeIdleArm >=
        POST_RESIZE_IDLE_REARM_MS
    ) {
      this.armPostResizeIdle();
    }

    // Synchronous mount remeasure: measure + reposition in the same frame
    // cards are mounted. Eliminates the 200ms estimation→correction gap that
    // causes visible CLS on first scroll through unmeasured cards.
    if (mountedNeverMeasured && !this.correctionBlocked()) {
      this.inMountRemeasure = true;
      this.onMountRemeasure();
      this.inMountRemeasure = false;
    }

    // Scroll-concurrent correction: correct during scroll, not at idle.
    // Scroll motion masks position shifts from height corrections.
    // Cards that never get scrolled past keep estimated heights — acceptable
    // because they correct on first scroll-through.
    // Safety net: if the user stops scrolling, the idle timeout armed above clears postResizeScrollActive without correcting.
    if (!this.correctionBlocked('require')) {
      const now = Date.now();
      if (
        now - this.lastScrollCorrectionTime >=
        SCROLL_CORRECTION_INTERVAL_MS
      ) {
        this.lastScrollCorrectionTime = now;
        const didWork = this.remeasureAndReposition(
          true // skipTransition — instant, blends with scroll motion
        );
        if (didWork) {
          // Positions changed — re-sync mount/unmount decisions.
          // SCROLL_CORRECTION_INTERVAL_MS (1000ms) throttle prevents
          // re-entering the correction block on this recursive call.
          this.syncVirtualScroll();
        } else {
          this.clearPostResizeState();
        }
      }
    }

    // Budget exceeded — schedule another sync frame to mount remaining cards
    if (budgetExhausted) {
      this.scheduleVirtualScrollSync();
    }
  }

  /** Batch deferred passes (responsive classes, gradients, text clamp) on cards mounted since the last call. */
  private processNewlyMountedCards(settings: ResolvedSettings): void {
    if (this.newlyMountedEls.length === 0) return;
    const newEls = this.newlyMountedEls.filter((el) => el.isConnected);
    this.newlyMountedEls.length = 0;
    syncResponsiveClasses(newEls, settings.compactBreakpoint);
    initializeScrollGradientsForCards(newEls);
    initializeTextPreviewClampForCards(newEls);
  }

  /** Correct height drift from recently mounted cards.
   *  Called synchronously from syncVirtualScroll after new mounts, which
   *  checks correctionBlocked() in the same tick — no internal re-checks.
   *  The sync has already run the post-mount passes on its mounts. */
  private onMountRemeasure(): void {
    this.remeasureAndReposition(
      true // skipTransition — instant correction during scroll
    );
    // Re-evaluate zones: apply content-hidden to measured cards in hidden buffer,
    // mount newly-in-range items from position changes.
    // Group offsets already refreshed by remeasureAndReposition() internally.
    this.syncVirtualScroll();
  }

  /** Pre-measure post-resize cards in the content-hidden zone.
   *  Updates measurement baselines (measuredHeight, measuredAtWidth,
   *  scalableHeight, fixedHeight) without changing item.height or
   *  positions — cards are invisible, so the mismatch is harmless.
   *  When these cards later get unmounted, estimateUnmountedHeight
   *  returns exact heights (measuredAtWidth === cardWidth), reducing
   *  cross-column differential during scroll-idle batch correction. */
  private eagerPreMeasure(items: VirtualItem[]): void {
    // Write batch: remove explicit heights for natural measurement
    for (const item of items) {
      item.el!.style.removeProperty('height');
    }
    // Read batch: one forced reflow, then read all heights
    const measurements: Array<{ h: number; scalable: number }> = [];
    for (const item of items) {
      measurements.push({
        h: item.el!.offsetHeight,
        scalable: measureScalableHeight(item.el!),
      });
    }
    // Write batch: restore explicit heights, update measurement baselines
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const m = measurements[i];
      // Restore explicit height to ESTIMATED value — item.height unchanged
      // so remeasureAndReposition still detects drift and repositions
      // A ratio-sized poster stays unpinned, for the reason at mountVirtualItem
      if (!isRatioSizedPoster(item.el!)) {
        item.el!.style.height = `${item.height}px`;
      }
      // Update measurement baselines for estimateUnmountedHeight
      item.measuredHeight = m.h;
      item.measuredAtWidth = this.lastLayoutCardWidth;
      item.scalableHeight = m.scalable;
      item.fixedHeight = m.h - m.scalable;
    }
  }

  /** Schedule virtual scroll sync on next animation frame */
  private scheduleVirtualScrollSync(): void {
    if (this.virtualScrollRafId !== null) return;
    // 8 frames rather than Grid's 15: Masonry's slow mode mounts one card per step, not one row
    let remaining = CardViewShared.debugSlowMount ? 8 : 1;
    const step = () => {
      if (--remaining > 0) {
        this.virtualScrollRafId = this.win.requestAnimationFrame(step);
        return;
      }
      this.virtualScrollRafId = null;
      this.updateCachedGroupOffsets();
      this.syncVirtualScroll();
    };
    this.virtualScrollRafId = this.win.requestAnimationFrame(step);
  }

  /** One-time unbounded mount for deferred-mount restore. Mounts all items in pane +/- 1 paneHeight, then runs post-mount processing (responsive classes, scroll gradients, text clamp). No budget limit. */
  private mountDeferredCards(): void {
    if (!this.virtualItems.length || !this.lastRenderedSettings) return;
    const scrollTop = this.scrollEl.scrollTop;
    const paneHeight = this.scrollEl.clientHeight;
    const settings = this.lastRenderedSettings;
    const offsets = this.cachedGroupOffsets;
    if (offsets.size === 0) return;

    const mountTop = scrollTop - paneHeight;
    const mountBottom = scrollTop + paneHeight * 2;

    for (const item of this.virtualItems) {
      if (item.el || item.height === 0) continue;
      const containerOffsetY = offsets.get(item.groupKey);
      if (containerOffsetY === undefined) continue;
      const itemTop = containerOffsetY + item.y;
      const itemBottom = itemTop + item.height;
      if (itemBottom > mountTop && itemTop < mountBottom) {
        const container =
          this.groupContainers.get(item.groupKey) ?? this.masonryContainer;
        if (container) {
          this.mountVirtualItem(item, container, settings);
        }
      }
    }

    // Post-mount processing — the same passes syncVirtualScroll runs after its mounts
    this.processNewlyMountedCards(settings);

    // Deferred remeasure corrects estimated heights after mount
    this.scheduleInitialRemeasure();
  }
  // #endregion Virtual scroll
  // #region Keyboard navigation
  /** Mount the virtual item at `index` for arrow navigation to an unmounted card, the delete restore's successor or the redraw restore's card, running the post-mount passes at once: the redraw restore never scrolls, so no scroll sync follows to run them. */
  protected mountVirtualItemByIndex(index: number): HTMLElement | null {
    // A direct read: rebuildGroupIndex keeps every index equal to its array position
    const item = this.virtualItems[index];
    if (!item || item.el || !this.lastRenderedSettings) return item?.el ?? null;
    const container =
      this.groupContainers.get(item.groupKey) ?? this.masonryContainer;
    if (!container) return null;
    this.mountVirtualItem(item, container, this.lastRenderedSettings);
    this.processNewlyMountedCards(this.lastRenderedSettings);
    return item.el;
  }

  /** Masonry's in-group successor rule: the card nearest the deleted card's
   *  old position, in group-local coordinates. */
  protected resolveInGroupSuccessor(
    candidates: readonly VirtualItem[],
    pending: PendingDeleteFocus
  ): number | null {
    return findNearestIndex(candidates, { x: pending.x, y: pending.y });
  }
  // #endregion Keyboard navigation
  // #region Card rendering
  private renderCard(
    container: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    index: number,
    settings: ResolvedSettings
  ): CardHandle {
    const handle = this.cardRenderer.renderCard(
      container,
      card,
      entry,
      settings,
      {
        ...this.keyboardNavHooks,
        index,
      }
    );
    this.cardResizeObserver?.observe(handle.el);
    return handle;
  }

  /** Surgical property reorder: rebuild CardData + update property DOM */
  private updatePropertyOrder(
    visibleProperties: string[],
    settings: ResolvedSettings,
    sortMethod: string
  ): void {
    const rebuiltPropertyCardEls: HTMLElement[] = [];
    const cardDataContext = createCardDataContext(
      settings,
      sortMethod,
      visibleProperties
    );

    for (const item of this.virtualItems) {
      // Rebuild CardData with new settings (cheap: property lookups only).
      // Preserves cached textPreview, imageUrl, imageColor, imageIcon,
      // imageText and imageHtml from the previous render — dropping any of the
      // stand-ins would make the next in-place update see a changed image and
      // replace the whole card instead of patching it — and reserveImageUrls,
      // a failed slot's refill, which the next draw of the card reads.
      item.cardData = basesEntryToCardData(
        this.app,
        item.entry,
        cardDataContext,
        item.cardData.textPreview,
        item.cardData.imageUrl,
        item.cardData.imageColor,
        item.cardData.imageIcon,
        item.cardData.imageText,
        item.cardData.imageHtml,
        item.cardData.reserveImageUrls
      );

      // Mounted cards: surgical DOM update (title/subtitle unchanged — guarded by caller)
      if (item.el) {
        this.cardRenderer.rerenderProperties(item.el, item.cardData, settings);
        // Load-bearing: the rebuild destroys the row carrying the URL clearance mark, and leaves has-properties-bottom as the old rows set it
        resyncCardStructure(item.el);
        rebuiltPropertyCardEls.push(item.el);
      }
      // Unmounted cards: cardData updated; next mount uses new order
    }

    // Property DOM was rebuilt in place, so the dimension-gated card size observer does not re-clip — the card's outer box never changed.
    const clippableCards = rebuiltPropertyCardEls.filter(isClippablePosterCard);
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);

    if (this.masonryContainer) {
      initializeScrollGradients(this.masonryContainer);
    }
    if (!this.restoreEphemeralScroll()) {
      this.scrollPreservation?.restoreAfterRender();
    }
    // This restore is complete too — see the clear at the end of a full render
    this.deferredMountState = null;
  }

  /** Update only changed cards in-place without full re-render */
  private async updateCardsInPlace(
    changedPaths: Set<string>,
    allEntries: BasesEntry[],
    settings: ResolvedSettings,
    sortMethod: string,
    visibleProperties: string[]
  ): Promise<void> {
    // Index by path once — a full virtualItems scan or a container-wide querySelector per lookup below would make the work O(changedPaths x cards).
    // A list per path, defensively: Bases puts each file in exactly one group, even under a list-valued groupBy, so a path has one item in practice.
    const itemsByPath = new Map<string, VirtualItem[]>();
    for (const item of this.virtualItems) {
      const existing = itemsByPath.get(item.cardData.path);
      if (existing) existing.push(item);
      else itemsByPath.set(item.cardData.path, [item]);
    }
    // Finds only a mounted card, as a container-wide querySelector would.
    const mountedElForPath = (path: string): HTMLElement | null =>
      itemsByPath.get(path)?.find((item) => item.el)?.el ?? null;

    // Capture old heights for masonry relayout check
    const heightsBefore = new Map<string, number>();
    for (const path of changedPaths) {
      const cardEl = mountedElForPath(path);
      if (cardEl) heightsBefore.set(path, cardEl.offsetHeight);
    }

    const changedEntries = allEntries.filter((e) =>
      changedPaths.has(e.file.path)
    );

    // The changed files' cached content was already dropped by processDataUpdate (dropCachedContentFor)
    // Only a file with a card in the loaded window needs its content now — one past it has nothing cached here any more, so it loads fresh when a batch reaches it
    const windowedEntries = changedEntries.filter((e) =>
      itemsByPath.has(e.file.path)
    );
    const entriesByPath = new Map(windowedEntries.map((e) => [e.file.path, e]));
    await loadContentForEntries(
      windowedEntries,
      settings,
      this.app,
      this.contentCache.textPreviews,
      this.contentCache.images,
      this.devicePixelRatio
    );
    // After the load, which focus can leave the card during, and before the rebuilds below, which can remove a focused card or property control
    const focusBeforeUpdate = this.captureCardFocus();

    // Rebuild CardData and update DOM for each changed card
    const contentUpdatedCardEls: HTMLElement[] = [];
    // Hoisted out of the per-path loop so the passes below run once over every
    // replaced card rather than once per changed path.
    const replacedCardEls: HTMLElement[] = [];
    const cardDataContext = createCardDataContext(
      settings,
      sortMethod,
      visibleProperties
    );

    for (const path of changedPaths) {
      const freshEntry = entriesByPath.get(path);
      if (!freshEntry) continue;

      // Rebuild CardData from fresh entry + cached content
      const file = freshEntry.file;
      const outcome = this.contentCache.images.get(file);
      const newCard = basesEntryToCardData(
        this.app,
        freshEntry,
        cardDataContext,
        this.contentCache.textPreviews.get(file),
        outcome?.images ?? undefined,
        outcome?.color ?? undefined,
        outcome?.icon ?? undefined,
        outcome?.text ?? undefined,
        outcome?.html ?? undefined,
        outcome?.reserveImages ?? undefined
      );

      // Update VirtualItem references (mounted and unmounted)
      for (const item of itemsByPath.get(path) ?? []) {
        const oldCard = item.cardData;
        item.cardData = newCard;
        item.entry = freshEntry;

        if (item.el && SharedCardRenderer.hasImageChanged(oldCard, newCard)) {
          this.forgetHovered(item.el);
          item.handle?.cleanup();
          this.cardRenderer.abortCardRerenderControllers(item.el);
          this.cardResizeObserver?.unobserve(item.el);
          const parent = item.el.parentElement;
          if (!parent) continue;
          const nextSibling = item.el.nextSibling;
          // The old picture's download runs on unless released; deferred for the frames the new card shares
          releaseDiscardedCardImages(item.el);
          item.el.remove();

          // Detached scratch parent — renderCard() builds into it, but only
          // handle.el is inserted (via insertBefore, to restore the card's
          // original sibling position). The window-level createDiv leaves it
          // unparented while keeping it in the card's own document.
          const tempContainer = getOwnerWindow(item.el).createDiv();
          const handle = this.renderCard(
            tempContainer,
            newCard,
            freshEntry,
            item.index,
            settings
          );
          parent.insertBefore(handle.el, nextSibling);

          // Re-apply masonry positioning (no explicit height — let natural flow trigger relayout)
          handle.el.style.width = `${item.width}px`;
          handle.el.style.left = `${item.x}px`;
          handle.el.style.top = `${item.y}px`;
          handle.el.classList.add('masonry-positioned');

          item.el = handle.el;
          item.handle = handle;
          replacedCardEls.push(handle.el);
        } else if (item.el) {
          this.cardRenderer.updateCardContent(
            item.el,
            newCard,
            freshEntry,
            settings
          );
          contentUpdatedCardEls.push(item.el);
        }
      }
    }

    // Post-insert measurement passes for replaced cards
    if (replacedCardEls.length > 0) {
      syncResponsiveClasses(replacedCardEls, settings.compactBreakpoint);
    }
    // One batched clamp for replaced and patched cards alike — updateCardContent does not clamp per card. Before the height check below, since a clamp changes card height.
    initializeTextPreviewClampForCards([
      ...replacedCardEls,
      ...contentUpdatedCardEls,
    ]);

    // Check for height changes and trigger masonry relayout if needed
    let anyHeightChanged = false;
    for (const path of changedPaths) {
      const cardEl = mountedElForPath(path);
      if (cardEl && cardEl.offsetHeight !== heightsBefore.get(path)) {
        anyHeightChanged = true;
        break;
      }
    }

    // 'ignore': content updates must correct at rest — deferring to the
    // scroll-concurrent path would strand drift when the user never scrolls
    // (the idle timeout clears the flag without correcting, and cardRO
    // swallowed the height notification while the flag was up).
    if (anyHeightChanged && !this.correctionBlocked('ignore')) {
      this.remeasureAndReposition();
    }

    // Property DOM was rebuilt in place, so the dimension-gated card size observer does not re-clip — the card's outer box never changed. Replaced cards are excluded: the card size observer clips them on its first delivery.
    const clippableCards = contentUpdatedCardEls.filter(isClippablePosterCard);
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);

    // Re-initialize gradients unconditionally (content changed even if height didn't) — on the replaced and rebuilt cards alone, since no other card's rows changed. A content-hidden card is skipped inside, its rows having no layout to read, and marked for its reveal to refresh.
    initializeScrollGradientsForCards([
      ...replacedCardEls,
      ...contentUpdatedCardEls,
    ]);
    this.restoreCardFocus(focusBeforeUpdate);
  }
  // #endregion Card rendering
  // #region Infinite scroll
  /** Bail out of a batch: clear both flags, then replay any update the batch blocked. */
  private abandonBatch(): void {
    this.batchLayoutPending = false;
    this.isLoading = false;
    this.consumePendingDataUpdate();
  }

  private async appendBatch(settings: ResolvedSettings): Promise<void> {
    // Guard: bail if data not initialized or no masonry container.
    // abandonBatch (not a bare isLoading clear) so an update that arrived while the flag was up gets replayed.
    if (!this.data || !this.masonryContainer) {
      this.abandonBatch();
      return;
    }

    try {
      // Increment render version, which this batch checks after its load and before its layout. It stops no full render and no expand: checkAndLoadMore starts no batch while either is loading.
      this.renderState.version++;
      const currentVersion = this.renderState.version;

      const groupedData = this.data.groupedData;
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

      // Per-group slices of the flat [prevCount, currCount) append window.
      // Computed once from a consistent snapshot — the entry walk and the
      // render loop below join ranges back to processedGroups by index.
      // Empty ranges (start === end) mean collapsed, fully rendered, or
      // beyond the window — consumers skip them uniformly.
      const isGrouped = hasGroupBy(this.config);
      const batchGroups = processedGroups.map((pg) => {
        const key = pg.group.hasKey()
          ? serializeGroupKey(pg.group.key)
          : undefined;
        return {
          key,
          count: pg.entries.length,
          collapsed:
            isGrouped && this.collapsedGroups.has(this.getCollapseKey(key)),
        };
      });
      const batchRanges = computeBatchRanges(batchGroups, prevCount, currCount);

      // Total entries per group — the balanced tail is gated per group, since a group completed in an earlier batch never re-lays-out and view-wide gating would skip it
      const groupEntryTotals = new Map<string | undefined, number>();
      for (const group of batchGroups) {
        groupEntryTotals.set(
          group.key,
          (groupEntryTotals.get(group.key) ?? 0) + group.count
        );
      }

      // Collect ONLY NEW entries for content loading
      const newEntries: BasesEntry[] = [];
      for (let i = 0; i < processedGroups.length; i++) {
        const { start, end } = batchRanges[i];
        if (end > start) {
          newEntries.push(...processedGroups[i].entries.slice(start, end));
        }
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
        this.removeEndIndicator();
        return;
      }

      // Render new cards, handling group boundaries
      // Use captured prevCount/currCount to avoid race conditions
      let newCardsRendered = 0;
      const startIndex = prevCount;
      const newCardEls: HTMLElement[] = [];
      const newCardsPerGroup = new Map<string | undefined, HTMLElement[]>();
      // One context for every group this batch transforms — see the render loop's
      const cardDataContext = createCardDataContext(
        settings,
        sortMethod,
        this.config.getOrder()
      );

      // Every entry of the unfolded groups walked so far, a truncated one counted whole, so it is within the window only once every unfolded group walked is fully drawn
      let unfoldedEntriesAbove = 0;

      for (let groupIdx = 0; groupIdx < processedGroups.length; groupIdx++) {
        const range = batchRanges[groupIdx];
        const processedGroup = processedGroups[groupIdx];
        // A collapsed group's range is always empty, but it takes its heading once the window has drawn every group above it
        if (batchGroups[groupIdx].collapsed) {
          if (unfoldedEntriesAbove <= currCount) {
            this.ensureFoldedGroupSection(
              this.masonryContainer,
              processedGroup.group,
              range.key,
              'dynamic-views-group bases-cards-group masonry-container'
            );
          }
          continue;
        }
        unfoldedEntriesAbove += batchGroups[groupIdx].count;
        // Empty range: nothing new in this group — create no DOM for it
        if (range.end <= range.start) continue;

        const currentGroupKey = range.key;
        const groupEntries = processedGroup.entries.slice(
          range.start,
          range.end
        );

        // Get or create group container
        let groupEl: HTMLElement;
        const emptyGroupEl = this.groupContainers.get(currentGroupKey);

        // Check if we can reuse the last group container
        if (
          currentGroupKey === this.lastGroup.key &&
          this.lastGroup.container?.isConnected
        ) {
          // Same group as last - append to existing container
          groupEl = this.lastGroup.container;
        } else if (
          emptyGroupEl?.isConnected &&
          !this.virtualItemsByGroup.get(currentGroupKey)?.length
        ) {
          // A group unfolded while a group above was cut short keeps the empty container its folded section drew; the expand left its cards to the batches
          groupEl = emptyGroupEl;
          this.lastGroup.key = currentGroupKey;
          this.lastGroup.container = groupEl;
        } else {
          // Wrap header + group in a section, which keeps each heading adjacent to its own group
          const sectionEl = this.masonryContainer.createDiv(
            'dynamic-views-group-section'
          );

          // Render group header
          const collapseKey = this.getCollapseKey(currentGroupKey);
          const headerEl = renderGroupHeader(
            sectionEl,
            processedGroup.group,
            this.config,
            this.app,
            false, // not collapsed (we skipped collapsed groups above)
            () => {
              if (headerEl) this.toggleGroupCollapse(collapseKey, headerEl);
            }
          );

          // New group - create container for cards
          groupEl = sectionEl.createDiv(
            'dynamic-views-group bases-cards-group masonry-container'
          );
          setGroupKeyDataset(groupEl, currentGroupKey);
          this.groupContainers.set(currentGroupKey, groupEl);

          // Update last group tracking
          this.lastGroup.key = currentGroupKey;
          this.lastGroup.container = groupEl;
        }

        // Transform and render cards
        const cards = transformBasesEntries(
          this.app,
          groupEntries,
          cardDataContext,
          this.contentCache.textPreviews,
          this.contentCache.images
        );

        for (let i = 0; i < cards.length; i++) {
          const card = cards[i];
          const entry = groupEntries[i];
          const slot = this.createCardSlot(groupEl);
          const handle = this.renderCard(
            slot,
            card,
            entry,
            startIndex + newCardsRendered,
            settings
          );
          newCardEls.push(handle.el);
          if (!newCardsPerGroup.has(currentGroupKey)) {
            newCardsPerGroup.set(currentGroupKey, []);
          }
          newCardsPerGroup.get(currentGroupKey)!.push(handle.el);
          this.virtualItems.push(
            this.createVirtualItem(
              startIndex + newCardsRendered,
              card,
              entry,
              currentGroupKey,
              handle,
              slot
            )
          );
          newCardsRendered++;
        }
      }

      // Update state for next append - use currCount (captured at start)
      // to ensure consistency even if this.virtualItemCount changed during async
      this.previousVirtualItemCount = currCount;
      this.rebuildGroupIndex();

      if (newCardsRendered > 0 && newCardsPerGroup.size > 0) {
        this.batchLayoutPending = true;

        // Card width from last known layout (always available after initial render)
        const cardWidth = this.lastLayoutCardWidth;

        // Pre-set width on ALL new cards for correct text wrapping
        for (const cards of newCardsPerGroup.values()) {
          for (const card of cards) {
            card.style.width = `${cardWidth}px`;
          }
        }

        const runPerGroupLayout = () => {
          if (!this.containerEl?.isConnected) {
            this.abandonBatch();
            return;
          }
          if (this.renderState.version !== currentVersion) {
            this.abandonBatch();
            return;
          }

          // Bail out if any new card was disconnected — can't track virtualItem
          // alignment when cards are missing from the per-group arrays
          const allNewCards = [...newCardsPerGroup.values()].flat();
          if (allNewCards.some((c) => !c.isConnected)) {
            // Must run BEFORE the dispatch — the layout closure early-returns while batchLayoutPending is true
            this.abandonBatch();
            // When unmounted items exist this dispatch no-ops by design — the
            // version guard means a full re-render is imminent and owns recovery.
            this.updateLayoutRef.current?.('card-disconnected-fallback');
            return;
          }

          this.setMeasuring(true);
          let replayQueued = false;

          try {
            const gap = getCardSpacing(this.containerEl);

            const liveGroups = [...newCardsPerGroup].filter(
              ([groupKey, groupNewCards]) => {
                const groupContainer =
                  this.groupContainers.get(groupKey) ?? this.masonryContainer;
                return (
                  groupContainer?.isConnected === true &&
                  groupNewCards.length > 0
                );
              }
            );

            // Every read lands before the first position write, so the batch forces the same number of layouts however many groups it spans
            // Responsive classes change card heights, so their writes must precede the height reads
            syncResponsiveClasses(
              liveGroups.flatMap(([, cards]) => cards),
              settings.compactBreakpoint
            );

            // Reads only — the first one forces the layout the class writes above left pending. measureScalableHeight reads offsetHeight too, so it runs here and its result waits in a map for the write loop.
            const heightsPerGroup = liveGroups.map(([, groupNewCards]) =>
              groupNewCards.map((c) => c.offsetHeight)
            );
            const scalableByCard = new Map<HTMLElement, number>();
            for (const [, groupNewCards] of liveGroups) {
              for (const card of groupNewCards) {
                scalableByCard.set(card, measureScalableHeight(card));
              }
            }

            // Math and writes only — a DOM read in here would force a fresh layout for every group after the first
            for (let groupIdx = 0; groupIdx < liveGroups.length; groupIdx++) {
              const [groupKey, groupNewCards] = liveGroups[groupIdx];
              const heights = heightsPerGroup[groupIdx];

              const currentPrevLayout = this.groupLayoutResults.get(groupKey);
              const groupItems = this.virtualItemsByGroup.get(groupKey) ?? [];

              // This batch completed the group — its bottom edge is final and can be balanced
              const groupTotal = groupEntryTotals.get(groupKey);
              const groupComplete =
                groupTotal !== undefined && groupItems.length >= groupTotal;

              let result: MasonryLayoutResult;

              if (currentPrevLayout) {
                // Incremental: continue from previous column heights, merged onto the prior full result
                result = mergeIncrementalResult(
                  currentPrevLayout,
                  calculateIncrementalMasonryLayout({
                    newCards: groupNewCards,
                    columnHeights: currentPrevLayout.columnHeights,
                    containerWidth: currentPrevLayout.containerWidth,
                    cardWidth: currentPrevLayout.cardWidth,
                    columns: currentPrevLayout.columns,
                    gap,
                    heights,
                    balancedTail: groupComplete,
                  })
                );
              } else {
                // New group: full layout for just this group's cards
                result = calculateMasonryLayout({
                  count: groupNewCards.length,
                  containerWidth: this.lastLayoutWidth,
                  cardSize: settings.cardSize,
                  minColumns: settings.minimumColumns,
                  gap,
                  heights,
                  balancedTail: groupComplete,
                });
                // calculateMasonryLayout doesn't set measuredAtCardWidth — add it
                // so virtualItem baselines are set for the resize fast path
                result.measuredAtCardWidth = result.cardWidth;
              }

              // Group-flat index where this batch's cards begin — everything before it is already positioned
              const groupStartIndex = currentPrevLayout
                ? currentPrevLayout.positions.length
                : 0;

              // Position new cards only
              this.applyCardPositions(
                groupItems,
                result.positions,
                true,
                groupStartIndex
              );

              this.writeContainerHeight(groupKey, result.containerHeight);

              // Track expected height for ungrouped mode (ResizeObserver skip)
              if (newCardsPerGroup.size === 1 && groupKey === undefined) {
                this.expectedIncrementalHeight = result.containerHeight;
              }

              // Store for next incremental append
              this.groupLayoutResults.set(groupKey, result);

              // updateVirtualItemPositions derives fixedHeight from scalableHeight, which new items carry as 0 — assign the value read above first. Looked up by element rather than by position, so an item can never take another card's value.
              if (result.measuredAtCardWidth) {
                for (let i = groupStartIndex; i < groupItems.length; i++) {
                  const el = groupItems[i].el;
                  const scalableHeight = el
                    ? scalableByCard.get(el)
                    : undefined;
                  if (scalableHeight !== undefined) {
                    groupItems[i].scalableHeight = scalableHeight;
                  }
                }
              }
              this.updateVirtualItemPositions(
                groupKey,
                result,
                groupStartIndex
              );
            }
          } finally {
            this.setMeasuring(false);
            // Flags clear in finally so a layout throw cannot strand them (a stuck batchLayoutPending blocks every future relayout)
            this.batchLayoutPending = false;
            this.isLoading = false;
            replayQueued = this.consumePendingDataUpdate();
          }

          // Catch height drift in previously-positioned cards whose image-load
          // signals were blocked by batchLayoutPending (e.g., batch 1 covers
          // shrank via --actual-aspect-ratio while batch 2 was appending).
          // 'ignore': must correct at rest for the same no-scroll-stranding
          // reason as updateCardsInPlace; a pending 200ms resize correction
          // subsumes the drift catch.
          this.win.requestAnimationFrame(() => {
            if (this.correctionBlocked('ignore')) return;
            this.remeasureAndReposition();
          });

          // Before the sync, which content-hides part of the batch: the passes skip hidden cards, since a read there forces layout of the hidden subtree, and a reveal re-runs neither pass, so those rows would never fade and those previews never clamp (#373)
          initializeScrollGradientsForCards(newCardEls);
          initializeTextPreviewClampForCards(newCardEls);

          this.refreshGroupOffsets();
          this.syncVirtualScroll();

          if (this.renderState.version === currentVersion) {
            // A replay ends the chain: it runs a microtask late, so a batch started here would draw against the old fold set or result, and the replayed path resumes the chain with its own fill check
            if (!replayQueued) this.checkAndLoadMore(settings);
            this.showEndIndicatorIfComplete(this.virtualItems.length);
          }
        };

        // Schedule via image load + double RAF (same pattern as before)
        const isFixedImageHeight = isFixedHeightForMasonry(
          settings.trimLetterboxBars,
          settings.imageFit
        );

        const allNewCards = [...newCardsPerGroup.values()].flat();
        const runAfterLayout = (fn: () => void) =>
          afterTwoFrames(this.win, fn, {
            isStale: () => !this.containerEl?.isConnected,
            onStale: () => this.abandonBatch(),
          });

        // Covers and posters share the one Trim letterbox bars setting, so one test answers for both formats
        if (isFixedImageHeight) {
          runAfterLayout(runPerGroupLayout);
        } else {
          // The batch rendered into connected slots, so the image loaders already marked every card whose ratio was cached or measured synchronously during renderCard; only the rest need a load wait. A thumbnail's img sits inside an image embed, so the embed query covers it.
          const uncachedImages = allNewCards
            .filter((card) => !card.classList.contains('image-ratio-known'))
            .flatMap((card) => [
              card.querySelector<HTMLImageElement>(
                '.dynamic-views-image-embed img'
              ),
              card.querySelector<HTMLImageElement>('.card-poster img'),
            ])
            .filter((img): img is HTMLImageElement => img !== null);

          if (uncachedImages.length === 0) {
            runAfterLayout(runPerGroupLayout);
          } else {
            // Race against a timeout — stalled requests must not strand batch flags; partial heights self-correct via the batch-settle remeasure
            void Promise.race([
              Promise.all(
                uncachedImages.map(
                  (img) =>
                    new Promise<void>((resolve) => {
                      if (img.complete) {
                        resolve();
                        return;
                      }
                      img.addEventListener('load', () => resolve(), {
                        once: true,
                      });
                      img.addEventListener('error', () => resolve(), {
                        once: true,
                      });
                    })
                )
              ),
              new Promise<void>((resolve) => {
                window.setTimeout(resolve, BATCH_IMAGE_WAIT_MS);
              }),
            ]).then(() => {
              if (!this.containerEl?.isConnected) {
                this.abandonBatch();
                return;
              }
              if (this.renderState.version !== currentVersion) {
                this.abandonBatch();
                return;
              }
              runAfterLayout(runPerGroupLayout);
            });
          }
        }
      } else {
        this.showEndIndicatorIfComplete(this.virtualItems.length);
      }
    } finally {
      // Clear loading flag for synchronous paths (no-op).
      // The per-group path clears isLoading when its deferred layout executes.
      if (!this.batchLayoutPending) {
        this.isLoading = false;
        // Replay any update that arrived while the flag was up — the per-group path consumes in its own finally
        this.consumePendingDataUpdate();
      }
    }
  }

  private setupInfiniteScroll(settings: ResolvedSettings): void {
    const scrollContainer = this.scrollEl;

    // Clean up existing listeners and timeouts (don't use this.register() since this method is called multiple times)
    if (this.scrollThrottle.listener) {
      scrollContainer.removeEventListener(
        'scroll',
        this.scrollThrottle.listener
      );
      this.scrollThrottle.listener = null;
    }
    if (this.scrollResizeObserver) {
      this.scrollResizeObserver.disconnect();
      this.scrollResizeObserver = null;
    }
    // Clear any pending throttle timeout to prevent stale callback execution
    if (this.scrollThrottle.timeoutId !== null) {
      window.clearTimeout(this.scrollThrottle.timeoutId);
      this.scrollThrottle.timeoutId = null;
    }
    // A stale timer from before this re-setup must not fire against the new listener's state
    this.clearScrollIdleRemeasureTimer();

    this.syncEmbedScrollFade();
    this.syncEmbedPaneObserver();

    // Create scroll handler with throttling (scroll tracking is in onload)
    // Uses leading+trailing pattern: runs immediately on first event, then again when throttle expires
    this.scrollThrottle.listener = () => {
      // Ahead of the compensation guard: a programmatic scroll still moves the
      // edges, and a skipped update would leave the fade stale.
      this.embedScrollFade?.update();

      // Skip sync for programmatic scroll compensation — positions were
      // just recalculated, syncing would cascade into another remeasure
      if (this.takeCompensationEcho()) return;
      // Activate virtual scrolling on first user scroll
      this.hasUserScrolled = true;

      // Virtual scroll sync (RAF-debounced, runs on every scroll)
      this.scheduleVirtualScrollSync();
      this.trackViewScroll();
      this.armScrollIdleRemeasure();

      // During WebKit momentum, arm idle timer to flush deferred work
      if (this.isWebKitCoasting()) {
        this.clearMomentumIdleTimer();
        this.momentumIdleTimer = window.setTimeout(() => {
          this.momentumIdleTimer = null;
          this.flushMomentumDeferred();
        }, SCROLL_IDLE_SYNC_MS);
      }

      // Throttled infinite scroll check
      if (this.scrollThrottle.timeoutId !== null) {
        return;
      }

      this.checkAndLoadMore(settings);

      // Start throttle cooldown with trailing call
      this.scrollThrottle.timeoutId = window.setTimeout(() => {
        this.scrollThrottle.timeoutId = null;
        // Trailing call catches scroll position changes during throttle
        this.checkAndLoadMore(settings);
      }, SCROLL_THROTTLE_MS);
    };

    // Attach scroll listener to scroll container
    scrollContainer.addEventListener('scroll', this.scrollThrottle.listener, {
      passive: true,
    });

    // WebKit momentum guard — track touch state to defer heavy work during
    // inertial deceleration
    if (Platform.isIosApp) {
      this.touchAbort?.abort();
      this.touchActive = true;
      this.touchAbort = new AbortController();
      const touchSignal = this.touchAbort.signal;

      scrollContainer.addEventListener(
        'touchstart',
        () => {
          this.touchActive = true;
          this.clearMomentumIdleTimer();
          this.flushMomentumDeferred();
        },
        { passive: true, signal: touchSignal }
      );

      scrollContainer.addEventListener(
        'touchend',
        () => {
          this.touchActive = false;
          this.lastTouchEndTime = performance.now();
        },
        { passive: true, signal: touchSignal }
      );

      scrollContainer.addEventListener(
        'touchcancel',
        () => {
          this.touchActive = false;
          this.lastTouchEndTime = performance.now();
        },
        { passive: true, signal: touchSignal }
      );
    }

    // Setup ResizeObserver on masonry container to detect layout changes
    if (this.virtualItemCount < this.totalEntries && this.masonryContainer) {
      let prevHeight = this.masonryContainer.offsetHeight;
      const RO = getOwnerWindow(this.masonryContainer).ResizeObserver;
      this.scrollResizeObserver = new RO((entries) => {
        // Guard: skip if container disconnected from DOM
        if (!this.masonryContainer?.isConnected) return;

        const newHeight = entries[0]?.contentRect.height ?? 0;

        // Skip if this is the expected height from incremental layout
        // Clear expected height regardless of match to prevent stale values
        if (this.expectedIncrementalHeight !== null) {
          const isExpectedHeight =
            Math.abs(newHeight - this.expectedIncrementalHeight) < 1;
          this.expectedIncrementalHeight = null;
          if (isExpectedHeight) {
            prevHeight = newHeight;
            return;
          }
        }

        // Only trigger loading when height INCREASES (new content added)
        // Skip when height decreases (e.g., properties hidden)
        if (newHeight > prevHeight) {
          this.checkAndLoadMore(settings);
        }
        prevHeight = newHeight;
      });
      this.scrollResizeObserver.observe(this.masonryContainer);
    }

    // Trigger initial checks
    this.groupOffsetsDirty = true;
    if (this.hasUserScrolled) {
      this.updateCachedGroupOffsets();
      this.syncVirtualScroll();
    }
    // Defer initial fill check — scroll metrics read in RAF is reflow-free
    // (browser has already painted layout from updateLayoutRef)
    this.win.requestAnimationFrame(() => {
      if (!this.containerEl?.isConnected) return;
      this.checkAndLoadMore(settings);
    });
  }

  protected onEmbedPaneResize(): void {
    const settings = this.lastRenderedSettings;
    if (!settings) return;
    // Gated: before the first user scroll every loaded card has DOM, so the fill check alone covers the pane, and the sync's frame would force the group-offset layout the layout pass's finally block deliberately defers (~200–445ms on a large view) before bailing on hasUserScrolled
    if (this.hasUserScrolled) this.scheduleVirtualScrollSync();
    this.checkAndLoadMore(settings);
  }

  // #endregion Infinite scroll
  // #region Cleanup
  onunload(): void {
    this.scrollPreservation?.cleanup();
    this.renderState.abortController?.abort();
    if (this.resizeCorrectionTimeout !== null) {
      window.clearTimeout(this.resizeCorrectionTimeout);
    }
    this.clearPostResizeState();
    this.clearMomentumIdleTimer();
    this.clearScrollIdleRemeasureTimer();
    this.touchAbort?.abort();
    this.touchAbort = null;
    this.teardownObservers();
    this.teardownResizeSettle();
    this.teardownHiddenRenderReveal();
    cancelLateConfigRechecks(this);
    if (this.trailingUpdate.timeoutId !== null) {
      window.clearTimeout(this.trailingUpdate.timeoutId);
    }
    this.teardownTemplateCooldown();
    // Clean up scroll-related resources
    if (this.scrollThrottle.listener) {
      this.scrollEl.removeEventListener('scroll', this.scrollThrottle.listener);
    }
    if (this.scrollThrottle.timeoutId !== null) {
      window.clearTimeout(this.scrollThrottle.timeoutId);
    }
    if (this.scrollResizeObserver) {
      this.scrollResizeObserver.disconnect();
    }
    if (this.initialRemeasureTimeout !== null) {
      window.clearTimeout(this.initialRemeasureTimeout);
    }
    clearViewContainerStyles(this.containerEl);
    this.teardownEmbedScrollFade();
    this.teardownEmbedPaneObserver();
    // The cards are discarded with the view, and a discarded img keeps downloading; deferred so a view switched to can join downloads still in flight
    releaseDiscardedCardImages(this.containerEl);
    this.cardRenderer.cleanup(true); // Force image viewer cleanup on view destruction
  }
  // #endregion Cleanup
  focus(): void {
    this.containerEl.focus({ preventScroll: true });
  }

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
    const scroll: AnchorScrollState = {
      anchorPath: anchor.path,
      anchorOffset: anchor.offset,
      anchorIndex: anchor.index,
      columns: this.lastLayoutColumnCount,
      count: this.virtualItemCount,
      height: this.scrollEl.scrollHeight,
    };
    // updateCachedGroupOffsets(true) above already forced layout, so the
    // offsetWidth/offsetHeight reads below cost nothing extra.
    const estimate = buildMountEstimateProfile(
      this.virtualItems,
      this.lastLayoutCardWidth,
      this.measureMountedCoverWidth()
    );
    if (estimate) scroll.estimate = estimate;
    return { scroll };
  }

  /** Cover wrapper width of the first mounted card that actually renders one.
   *  Cards parked in the hidden buffer carry content-visibility: hidden, so
   *  their descendants measure 0 — skip them. */
  private measureMountedCoverWidth(): number {
    for (const item of this.virtualItems) {
      const el = item.el;
      if (!el || el.classList.contains(CONTENT_HIDDEN_CLASS)) continue;
      const wrapper = el.querySelector<HTMLElement>(
        ':scope > .card-cover-wrapper'
      );
      if (wrapper && wrapper.offsetHeight > 0) return wrapper.offsetWidth;
    }
    return 0;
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
      this.scrollEl.scrollTop =
        anchorTop === null
          ? 0
          : anchorRestoreScrollTop(
              anchorTop,
              state.anchorOffset,
              this.lastLayoutColumnCount === state.columns,
              getCardSpacing(this.containerEl)
            );
    } else {
      this.scrollEl.scrollTop = state.top;
    }
    this.scrollPreservation?.clearSavedPosition();
    return true;
  }
}
