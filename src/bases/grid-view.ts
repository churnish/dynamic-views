/**
 * Bases Grid View
 * Primary implementation using Bases API
 */

import { BasesEntry, Platform, QueryController } from 'obsidian';
import { CardData } from '../core/card-data';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';
import { getBasesEmbedWrapper } from '../utils/bases-embed';
import {
  releaseCardImages,
  releaseDiscardedCardImages,
} from '../utils/image-release';
import {
  basesEntryToCardData,
  createCardDataContext,
  transformBasesEntries,
} from '../core/data-transform';
import { getCardSpacing } from '../utils/card-spacing';
import { applyHoverScale, cardReadsHoverScale } from '../core/hover-and-touch';
import { GRID_VIEW_TYPE } from '../constants';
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
} from './change-detection';
import { CardViewShared, findGroupFirstIndex } from './card-view-shared';
import {
  captureScrollPin,
  scrollerAnchors,
  scrollPinDrift,
  type ScrollPin,
} from './scroll-pin';
import {
  hasStaleScrollGradients,
  initializeScrollGradients,
  initializeScrollGradientsForCards,
} from '../core/scroll-gradient';
import {
  clipPosterStaticOverflowBatch,
  hasStalePosterClip,
  isClippablePosterCard,
} from '../core/poster';
import {
  SharedCardRenderer,
  syncResponsiveClasses,
  applyViewContainerStyles,
  clearViewContainerStyles,
  applyCssOnlySettings,
  readPairedPropertyPosition,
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
  HIGH_VELOCITY_THRESHOLD,
  GRID_ROW_BUDGET,
  SCROLL_IDLE_SYNC_MS,
  DEFERRED_MOUNT_THRESHOLD,
  FALLBACK_PANE_HEIGHT,
  EPHEMERAL_OVERFETCH,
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
  UNDEFINED_GROUP_KEY_SENTINEL,
  shouldProcessDataUpdate,
  scrollToGroupIndex,
} from './utils';
import { resolveSuccessorIndex } from '../core/keyboard-nav';
import { setupSelectionScoping } from '../core/text-selection';
import { ScrollPreservation, getLeafProps } from '../core/scroll-preservation';
import type {
  ResolvedSettings,
  LastGroupState,
  ScrollThrottleState,
  AnchorScrollState,
  PendingDeleteFocus,
} from '../types';
import {
  CARD_SLOT_CLASS,
  VirtualItem,
  measureScalableHeight,
  estimateUnmountedHeight,
  measuredHeightsByPath,
  medianMeasuredHeight,
  getScrollAnchor,
  getAnchorTop,
  anchorRestoreScrollTop,
  windowCountKeepingEnd,
  nextScrollDirection,
  type ScrollAnchor,
} from '../core/virtual-scroll';
import {
  initializeTextPreviewClamp,
  initializeTextPreviewClampForCards,
} from '../core/text-preview-dom';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
} from '../core/content-visibility';
import {
  COVER_ROW_EQUALIZE,
  POSTER_ROW_EQUALIZE,
  equalizeRowRatios,
  rememberedRatiosOf,
  rowEqualizeApplies,
  rowRatioFromModel,
  seedRowRatio,
  type RowEqualizeContext,
  type RowMemberRatioSource,
} from './grid-equalize';
import { getCachedAspectRatio } from '../core/image-loader';

function setHoverScaleForCards(cards: HTMLElement[]): void {
  // Every card in a batch shares one view, so the first answers for all; skipping also skips the layout reads below.
  if (cards.length === 0 || !cardReadsHoverScale(cards[0])) return;
  // Grid columns share one width, so the first card's stands for the batch
  const width = cards[0].offsetWidth;
  const heights = cards.map((c) => c.offsetHeight);
  for (let i = 0; i < cards.length; i++) {
    if (heights[i] > 0) applyHoverScale(cards[i], width, heights[i]);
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
  private scrollPreservation: ScrollPreservation | null = null;
  private cardRenderer: SharedCardRenderer;

  // Consolidated state objects (shared patterns with masonry-view)
  private lastGroup: LastGroupState = { key: undefined, container: null };
  private scrollThrottle: ScrollThrottleState = {
    listener: null,
    timeoutId: null,
  };

  // Grid-specific state
  private updateLayoutRef: { current: (() => void) | null } = { current: null };
  private virtualItemCount: number = 50;
  private isLoading: boolean = false;
  private resizeObserver: ResizeObserver | null = null;
  private observerWindow: OwnerWindow | null = null;
  private get win(): OwnerWindow {
    return this.observerWindow ?? window;
  }
  private feedContainerRef: { current: HTMLElement | null } = { current: null };
  /** The keyboard navigation hooks every card shares, built once per view rather than once per card per mount — renderCard adds only the two indices. Declared after the ref it captures, which is never reassigned. */
  private readonly keyboardNavHooks = this.createKeyboardNavHooks(
    this.feedContainerRef
  );
  private previousVirtualItemCount: number = 0;
  private isUpdatingColumns: boolean = false;
  private lastColumnCount: number = 0;
  private resizeRafId: number | null = null;
  private lastObservedWidth: number = 0;
  /** Last width the pane actually had — lastObservedWidth is zeroed by every hide, so it cannot tell a restore from a real resize. */
  private lastNonZeroObservedWidth: number = 0;
  private hasBatchAppended: boolean = false;
  private trailingUpdate: {
    timeoutId: number | null;
    callback: (() => void) | null;
  } = {
    timeoutId: null,
    callback: null,
  };

  // Virtual scroll state
  private groupContainers = new Map<string | undefined, HTMLElement>();
  private placeholderEls = new Map<VirtualItem, HTMLElement>();
  private groupOffsetsDirty = true;
  private hasUserScrolled = false;
  /** How many withScrollPin passes are running — a pass nested in another neither captures nor corrects, since the outer pin measures the whole of it. */
  private scrollPinDepth = 0;
  private committedRow: {
    groupKey: string | undefined;
    rowStart: number;
    reverse: boolean;
  } | null = null;
  // Scroll direction + velocity tracking (Phase 1 committed-row ordering)
  private lastSyncTime = 0;
  private hasCommittedAnyRow = false;
  private jumpPending = false;
  private scrollingDown = true;
  private scrollDirectionAccum = 0;
  private isLayoutBusy = false;

  private virtualScrollRafId: number | null = null;
  private cardResizeObserver: ResizeObserver | null = null;
  private cardResizeRafId: number | null = null;
  /** Cards mounted since the last observe frame, and that frame's id — see observeAfterMount. */
  private pendingObserveEls: HTMLElement[] = [];
  private observeRafId: number | null = null;
  private cardResizeDirty = false;
  private mountRemeasureTimeout: number | null = null;
  /** A remeasure was requested while a batch append held isLayoutBusy — appendBatch re-issues it as it settles. */
  private mountRemeasureAfterBatch = false;
  private isMountRemeasuring = false;
  private frameMountCount: number = 0;
  private newlyMountedEls: HTMLElement[] = [];
  /** Set while a windowed re-render or a large group expansion mounts its window. mountVirtualItem fades every mount in from transparent, and those cards must paint at once, as a full render's do; back/forward restore keeps the fade. */
  private suppressMountFadeIn = false;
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
      if (groupEl) {
        releaseDiscardedCardImages(groupEl);
        groupEl.empty();
      }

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
        // Cleanup VirtualItems for collapsed group. Read the per-group index
        // rather than scanning every item — it holds exactly this group's set.
        for (const item of this.virtualItemsByGroup.get(matchingGroupKey) ??
          []) {
          if (item.el) {
            item.handle?.cleanup();
            this.cardResizeObserver?.unobserve(item.el);
            this.forgetHovered(item.el);
          }
          const placeholder = this.placeholderEls.get(item);
          if (placeholder) {
            placeholder.remove();
            this.placeholderEls.delete(item);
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

      // The fold is drawn, and every structure a full render would rebuild was rebuilt above, so the next note edit can stay on the in-place path. Without a group element nothing was emptied, so the fold is left to the next full render.
      if (groupEl) this.claimDrawnFoldSet(collapseKey, true);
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

    // The settings the last update already resolved for this config, so the expanded group's cards match the ones on screen — read afresh only after a view switch left none
    const settings = this.staleConfigFallback() ?? this.readCurrentSettings();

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

    // Bail if a new render started during content loading. A full render already in flight when the heading was clicked bumps no version, but replaces groupEl once it draws: drawing into the detached element would splice its cards into that render's items.
    if (this.renderState.version !== currentVersion || !groupEl.isConnected)
      return;

    const cards = transformBasesEntries(
      this.app,
      entries,
      createCardDataContext(settings, sortMethod, this.config.getOrder()),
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

    // A large group mounts only the window around the pane, as a large full render does
    const windowedExpand = entries.length > DEFERRED_MOUNT_THRESHOLD;
    const placeholderHeight = windowedExpand
      ? medianMeasuredHeight(measuredHeightsByPath(this.virtualItems))
      : 0;

    this.isLayoutBusy = true;

    try {
      const groupKey =
        collapseKey === UNDEFINED_GROUP_KEY_SENTINEL ? undefined : collapseKey;
      const newItems: VirtualItem[] = [];

      for (let i = 0; i < cards.length; i++) {
        if (windowedExpand) {
          newItems.push(
            this.createPlaceholderItem(
              groupEl,
              cards[i],
              entries[i],
              groupKey,
              startIndex + i,
              placeholderHeight
            )
          );
          continue;
        }
        const slot = this.createCardSlot(groupEl);
        const handle = this.renderCard(
          slot,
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
          handle,
          slot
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

      if (windowedExpand) {
        // The post-render hooks below have no cards to work on here: mountDeferredCards runs them on the window it mounts
        this.measurePlaceholdersAndMarkUnmounted(newItems);
        // A view whose every group was collapsed at render has never measured a card width, and onMountRemeasure bails without one, leaving the window's cards height-locked
        if (this.lastMeasuredCardWidth <= 0) {
          this.lastMeasuredCardWidth = newItems[0]?.width ?? 0;
        }
      } else {
        // Before the post-render hooks' first layout read; the group index it reads was rebuilt above
        this.seedRowRatiosForItems(newItems, settings);
        // Post-render hooks scoped to this group
        const groupCards = Array.from(
          groupEl.querySelectorAll<HTMLElement>('.card')
        );
        syncResponsiveClasses(groupCards, settings.compactBreakpoint);
        initializeScrollGradients(groupEl);
        initializeTextPreviewClamp(groupEl);
        setHoverScaleForCards(groupCards);
        this.cardRenderer.clipPosterCards(groupCards);

        // Measure new card positions
        for (const item of newItems) {
          if (item.el && item.height === 0) {
            this.cacheCardVerticalPadding(item.el);
            item.y = item.el.offsetTop;
            item.x = item.el.offsetLeft;
            item.height = item.el.offsetHeight;
            item.width = item.el.offsetWidth;
            item.measuredHeight = item.height;
            item.measuredAtWidth = item.width;
            item.scalableHeight = measureScalableHeight(item.el);
            item.fixedHeight = item.measuredHeight - item.scalableHeight;
          }
        }
      }
      this.refreshGroupOffsets();
    } finally {
      // Clear in finally so a render throw cannot strand the flag — a stuck
      // isLayoutBusy blocks every future virtual-scroll sync
      this.isLayoutBusy = false;
    }
    // After the finally: inside the busy window onMountRemeasure would defer, leaving the window's cards height-locked
    if (windowedExpand) {
      this.hasUserScrolled = true;
      this.suppressMountFadeIn = true;
      try {
        this.mountDeferredCards();
      } finally {
        this.suppressMountFadeIn = false;
      }
    }
    // Immediate cull: expanding a large group can dump many cards into DOM
    if (this.hasUserScrolled) this.syncVirtualScroll();

    // The group is drawn and every structure a full render would rebuild was rebuilt above, so the next note edit can stay on the in-place path. The bails above claim nothing, leaving the fold set mismatched so the next update takes the full render.
    this.claimDrawnFoldSet(collapseKey, false);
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
  private calculateColumnCount(
    settings: Pick<ResolvedSettings, 'cardSize' | 'minimumColumns'>
  ): number {
    // Use getBoundingClientRect for actual rendered width (clientWidth rounds fractional pixels)
    const containerWidth = Math.floor(
      this.containerEl.getBoundingClientRect().width
    );
    const cardSize = settings.cardSize;
    const minColumns = settings.minimumColumns;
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
    this.registerScrollSourceWatch();

    const plugin = this.requirePlugin();

    // Initialize shared card renderer
    this.cardRenderer = new SharedCardRenderer(
      this.app,
      plugin,
      this.updateLayoutRef
    );
    // The renderer calls this on every cover, poster and backdrop load and on the all-failed path: a taller image landing in an already-equalized row resizes no card, so the card observer alone would never re-equalize it
    this.updateLayoutRef.current = () => this.scheduleRowEqualize();

    // Get plugin settings for feature flags
    const pluginSettings = plugin.persistenceManager.getPluginSettings();

    // Placeholder - calculated dynamically on first render
    this.virtualItemCount = 0;

    this.registerSharedListeners(pluginSettings);

    this.registerKeyboardNavigation((e, cardEl) =>
      this.cardRenderer.handleNavigationStart(e, cardEl)
    );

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
    if (this.rowEqualizeRafId !== null) {
      this.win.cancelAnimationFrame(this.rowEqualizeRafId);
      this.rowEqualizeRafId = null;
    }
    if (this.resizeRafId !== null) {
      this.win.cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    if (this.observeRafId !== null) {
      this.win.cancelAnimationFrame(this.observeRafId);
      this.observeRafId = null;
    }
    this.pendingObserveEls = [];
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
    const aspectRatioBefore = this.containerEl.style.getPropertyValue(
      IMAGE_ASPECT_RATIO_VAR
    );
    const textPreviewLinesBefore = this.readTextPreviewLines();
    const pairPositionBefore = readPairedPropertyPosition(this.containerEl);
    applyCssOnlySettings(
      this.config,
      this.containerEl,
      this.readSettingsTemplate()
    );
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
    // Re-measure per-paragraph clamps after a CSS-only line count change (previews split into paragraphs only) — the one write on this fast path they read, so any other update skips the walk over every text preview.
    if (this.readTextPreviewLines() !== textPreviewLinesBefore) {
      initializeTextPreviewClamp(this.containerEl);
    }
    // A position change re-sizes every pair field and no render follows to re-read which rows overflow. Run in this task, beside the swap: the pass's layout read already sees the new widths, and it records the content-hidden cards it skips for the reveal.
    if (readPairedPropertyPosition(this.containerEl) !== pairPositionBefore) {
      initializeScrollGradients(this.containerEl);
    }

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
    if (this.rowEqualizeRafId !== null) {
      this.win.cancelAnimationFrame(this.rowEqualizeRafId);
      this.rowEqualizeRafId = null;
    }
  }

  private rowEqualizeRafId: number | null = null;

  /** Re-equalize the rows at the next animation frame after an image loads or fails. A load calls this in the task that writes its ratio, so the pass runs before the next paint; the failure settle calls it from inside its second frame, so after a failed load the pass runs one frame after the fallback ratio is written. On a full render with cached images this runs one pass ahead of the card observer's first delivery, which repeats it, because that delivery is not yet scheduled when the load fires. */
  private scheduleRowEqualize(): void {
    // A pending card observer frame already runs remeasureMountedCards() then equalizeRowHeights()
    if (this.rowEqualizeRafId !== null || this.cardResizeRafId !== null) return;
    this.rowEqualizeRafId = this.win.requestAnimationFrame(() => {
      this.rowEqualizeRafId = null;
      // The pending onMountRemeasure ends in equalizeRowHeights()
      if (this.mountRemeasureTimeout !== null) return;
      // appendBatch holds the flag across its await, and its finally re-issues the queued remeasure; a dirty flag set here would wait on desktop until an unrelated mount
      if (this.isLayoutBusy) {
        this.scheduleMountRemeasure();
        return;
      }
      // onMountRemeasure's trailing frame or releaseScrollMountLocks() runs the pass. The momentum test is the card observer's: an equalize mid-momentum reflows Grid rows during WebKit's inertial scroll, and images load throughout one.
      if (
        this.isMountRemeasuring ||
        (this.measureLane &&
          !this.touchActive &&
          performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS)
      ) {
        this.cardResizeDirty = true;
        return;
      }
      this.equalizeRowHeights();
    });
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

      // Guard: wait out a full render still loading, as a batch is waited out — it replays the update once it has drawn. Run now, this update would bump the version that render checks after its load, then match the hashes it claimed over cards it never rebuilt
      if (this.renderState.fullRenderPending) {
        this.pendingDataUpdate = true;
        return;
      }

      // Nothing measured here is meaningful while the pane is collapsed: every offsetHeight reads 0, so the seeding loop writes height 0 onto every item and the column count collapses to the minimum. When the revealed pane's column count happens to equal that minimum — any single-column pane, so every phone — the container observer's mismatch branch never fires and the poisoned geometry survives the return. Replay from the reveal instead.
      if (this.isPaneHidden()) {
        this.pendingHiddenRender = true;
        // The container observer that replays the flag is created by the very render being skipped, so a view whose first update lands hidden needs a watch of its own.
        if (!this.resizeObserver) {
          this.armHiddenRenderReveal(() => this.replayHiddenRender());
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

      const settings = this.readCurrentSettings();
      this.recordRenderedSettings(settings);

      // Apply per-view CSS classes and variables to container
      applyViewContainerStyles(
        this.containerEl,
        settings,
        this.readSettingsTemplate()
      );

      // Apply custom CSS classes from settings (mimics cssclasses frontmatter)
      applyCustomClasses(this.scrollEl, settings.cssclasses);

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
        collapsedGroups: this.collapsedGroups,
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
        collapsedHash,
      } = renderHashes;
      const foldSetDrawn = collapsedHash === this.renderState.lastCollapsedHash;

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

      // Whether THIS render is the one a delete is waiting for, resolved here from the full result
      const pending = this.pendingDeleteFocus;
      const deleteRenderPending = this.isDeleteRender(allEntries);
      // A delete made anywhere else — the card menu, the file explorer, sync — must not move the pane either. Read before commitMtimes, which forgets the previous path set.
      const deletionOnly = this.takeDeletionOnlyChange(allEntries);
      // A change the notes alone made — a note created, deleted or edited into or out of the filters, or edited so the sort moves it — anchors too, on the topmost card the change left in place (not one whose content changed: a `this` formula changes every card), so the cards on screen stay put even when a note lands above them or leaves for the front. Native views keep only the pixel position, and a full render rebuilds the rows above at new heights, so the pixel position alone can land rows away. A keyboard delete keeps its own successor-focus restore.
      const cardSetChangedByNotes =
        !orderUnchanged && !userChangedQuery && !deleteRenderPending;
      // The cards this update moved or removed, which the scroll anchor must skip — computed only when an anchor will read it. Read before commitMtimes, which forgets the previous order.
      const anchorExcludedPaths =
        cardSetChangedByNotes &&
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
        containerHasChildren: !!this.feedContainerRef.current?.children.length,
        settingsChanged,
        propertySetUnchanged,
        invertPropertyPairing: !!settings.invertPropertyPairing,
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
          // This restore is complete too — see the clear at the end of a full render
          this.deferredMountState = null;

          // Viewport may be underfilled after a CSS-only setting change
          this.checkAndLoadMore();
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
          return;
        case 'reorder':
          // Drop the shuffle target — no full render here to consume it.
          this.pendingShuffleScroll = null;
          this.updatePropertyOrder(visibleProperties, settings, sortMethod);
          this.claimRenderHashes(renderHashes);
          return;
        case 'full':
          break;
      }

      // Calculate initial count for comparison and first render. Here, not ahead of the path choice: it reads layout, which no other path needs
      const initialCount = this.calculateInitialCount(settings);

      // Taken before the load, as pending and deleteRenderPending are: this render's tail and anchor read only the local, so a shuffle made while it loads leaves its target on the field for the replay
      const shuffleScroll = this.pendingShuffleScroll;
      this.pendingShuffleScroll = null;

      // Save scroll anchor before rebuild.
      // Skip on a sort or group change (orderingChanged) — anchor would land at the card's new position, flinging the user to an unexpected location.
      // A shuffle leaves paths and order untouched, so the anchor would otherwise be captured and win over the pending shuffle target.
      const orderingChanged = this.consumeOrderingChange(orderingKey);
      let redrawAnchor: ScrollAnchor | null = null;
      const redrawAnchorColumns = this.lastColumnCount;
      if (
        this.virtualItems.length > 0 &&
        (orderUnchanged || cardSetChangedByNotes) &&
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
        !deleteRenderPending &&
        !deletionOnly
      ) {
        this.scrollEl.scrollTop = 0;
        this.scrollPreservation?.clearSavedPosition();
      }

      // Reset to initial batch if settings changed AND infinite scroll has appended batches
      // (avoids lag with many cards; skips scroll-to-top when only initial batch shown)
      // Settings beyond the property list only: neither cache depends on which properties are shown or in what order, so a reorder or a show/hide that reaches the full render keeps both, and the scroll. The image or text preview property leaving the order still lands here, since readBasesSettings blanks it and so moves the settings JSON.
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
          !deleteRenderPending &&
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
          // totalEntries is still the previous render's: this render recalculates it after drawing
          this.virtualItemCount = windowCountKeepingEnd(
            this.virtualItemCount,
            this.totalEntries,
            this.countShownEntries()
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
        // Use deferredMountState (persists across render cycles) instead of
        // scrollRestoreState (consumed by restoreEphemeralScroll mid-render)
        const useDeferredMount =
          !!this.deferredMountState &&
          this.virtualItemCount > DEFERRED_MOUNT_THRESHOLD;
        // A large re-render mounts only the window too: rendering every card cost 466ms of long tasks at 985 cards, nearly all of it layout and measurement of the mounted cards
        const windowedRender =
          useDeferredMount ||
          (previousHeights.size > 0 &&
            this.virtualItemCount > DEFERRED_MOUNT_THRESHOLD);

        const cols = this.calculateColumnCount(settings);

        if (useDeferredMount) {
          // Estimate per-card height from saved scroll state, accounting for
          // Grid columns — each row contains `cols` entries, so divide total
          // scroll height by number of rows, not total entry count.
          const estimatedRows = Math.ceil(
            this.deferredMountState!.count / cols
          );
          // Whole pixels, like every other estimate: a fractional placeholder height shifts the rows below by an amount no scrollTop correction can match
          this.ephemeralEstimatedHeight = Math.max(
            1,
            Math.round(this.deferredMountState!.height / estimatedRows)
          );
        }

        // Set CSS variables for grid layout
        this.lastColumnCount = cols;
        this.containerEl.style.setProperty(
          '--dynamic-views-grid-columns',
          String(cols)
        );
        // imageRatio is written by applyViewContainerStyles() earlier in this pass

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
          visibleEntries.push(
            ...processedGroup.entries.slice(0, entriesToTake)
          );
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
        // First in the tail: it runs synchronously to the end of this arm, so no update can land before the cards are drawn, and the fill check at its end needs the flag down
        this.renderState.fullRenderPending = false;
        // Read before the rebuild drops focus to body. A delete render keeps its own successor restore, and a render with no anchor (an ordering change, a query the user changed, a shuffle) moves the pane itself, so a restored ring could land off screen
        const focusBeforeRedraw =
          deleteRenderPending || !redrawAnchor ? null : this.captureCardFocus();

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
        // Before empty(): it reads the cards about to be removed
        this.skipImageFadeForRedraw();
        // Released ahead of empty(), which leaves the old cards out of reach; deferred so the redraw's cards can join downloads still in flight
        releaseDiscardedCardImages(this.containerEl);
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
        this.bindKeyboardNavContainer(this.feedContainerRef, feedEl);

        // Set min-height to match saved scroll height so scrollTop isn't clamped.
        // Grid has no explicit container height (unlike Masonry's --masonry-height).
        // Placeholder auto-rows may underestimate, causing scrollTop to clamp low.
        if (useDeferredMount) {
          feedEl.style.minHeight = `${this.deferredMountState!.height}px`;
        }

        // One context for every group this render transforms, so a grouped view resolves its property lists and backlink index once rather than once per group
        const cardDataContext = createCardDataContext(
          settings,
          sortMethod,
          visibleProperties
        );

        // Placeholder height for a card with no previous height: restore reads the saved scroll state, a re-render the previous render's median
        const fallbackHeight = useDeferredMount
          ? this.ephemeralEstimatedHeight!
          : medianMeasuredHeight(previousHeights);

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
          const isCollapsed =
            isGrouped && this.collapsedGroups.has(collapseKey);

          // Budget check: stop rendering cards once limit reached,
          // but always render collapsed group headers (they cost 0 cards)
          if (displayedSoFar >= this.virtualItemCount && !isCollapsed) break;

          // Wrap header + group in a section — ungrouped, the section is the cards' offset parent (see measureAllCardPositions)
          const sectionEl = feedEl.createDiv('dynamic-views-group-section');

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
              // A Grid item's height is its row's, so the placeholders reproduce the rows exactly only while order and column count hold; mounts correct the rest
              this.virtualItems.push(
                this.createPlaceholderItem(
                  groupEl,
                  card,
                  entry,
                  groupKey,
                  displayedSoFar + i,
                  previousHeights.get(card.path) ?? fallbackHeight
                )
              );
            } else {
              const slot = this.createCardSlot(groupEl);
              const handle = this.renderCard(
                slot,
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
                handle,
                slot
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

        // Ahead of the row seed below, which reads each item's group and cached index
        this.rebuildGroupIndex();

        if (!windowedRender) {
          // Before the post-insert passes' first layout read; a windowed render seeds each card as mountDeferredCards mounts it, in mountVirtualItem
          this.seedRowRatiosForItems(this.virtualItems, settings);
          const renderedCards = Array.from(
            feedEl.querySelectorAll<HTMLElement>('.card')
          );
          syncResponsiveClasses(renderedCards, settings.compactBreakpoint);
          initializeScrollGradients(feedEl);
          initializeTextPreviewClamp(feedEl);
          setHoverScaleForCards(renderedCards);
          // Last in every post-insert pass: the text clamp above rewrites a poster's paragraph budget, and a card left for the card size observer could be content-hidden by virtual scroll first — the observer skips hidden cards, leaving the clip to the card's reveal.
          this.cardRenderer.clipPosterCards(renderedCards);
        }

        if (windowedRender) {
          this.measurePlaceholdersAndMarkUnmounted(this.virtualItems);
          this.lastMeasuredCardWidth = this.virtualItems[0]?.width ?? 0;
        } else {
          this.measureAllCardPositions();
        }

        this.refreshGroupOffsets();

        this.setupCardResizeObserver();
        if (!windowedRender) {
          for (const item of this.virtualItems) {
            if (item.el) this.cardResizeObserver!.observe(item.el);
          }
        }

        // Update total entries for end indicator (excludes collapsed groups)
        this.recalculateTotalEntries();

        this.syncEmptyState(displayedSoFar === 0);

        // Setup infinite scroll
        this.setupInfiniteScroll();

        // Show end indicator if all items fit in initial render. Ahead of the scroll restore below — see showEndIndicatorIfComplete.
        this.showEndIndicatorIfComplete(displayedSoFar);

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

              const rvSettings = this.lastRenderedSettings;
              if (!rvSettings) return;

              // Guard against reentrant calls
              if (this.isUpdatingColumns) return;
              this.isUpdatingColumns = true;

              try {
                const cols = this.calculateColumnCount(rvSettings);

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
                    { preferredPath: this.resizeRestoreAnchorPath() }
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
                        item.el.style.removeProperty(
                          'contain-intrinsic-height'
                        );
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
                        if (
                          itemBottom > visibleTop &&
                          itemTop < visibleBottom
                        ) {
                          this.mountVirtualItem(item, rvSettings);
                        }
                      }
                    }

                    // Phase 2: Measure actual heights and positions
                    // Read from DOM — item.width is stale (from pre-resize).
                    const newCardWidth =
                      this.virtualItems.find((v) => v.el)?.el?.offsetWidth ?? 0;
                    this.lastMeasuredCardWidth = newCardWidth;
                    for (const item of this.virtualItems) {
                      if (item.el) {
                        item.x = item.el.offsetLeft;
                        item.height = item.el.offsetHeight;
                        item.width = item.el.offsetWidth;
                        item.measuredHeight = item.height;
                        item.measuredAtWidth = item.width;
                        item.scalableHeight = measureScalableHeight(item.el);
                        item.fixedHeight =
                          item.measuredHeight - item.scalableHeight;
                      } else if (newCardWidth > 0) {
                        item.height = estimateUnmountedHeight(
                          item,
                          newCardWidth
                        );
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
                        this.scrollEl.scrollTop =
                          anchorTop - this.resizeTopGap();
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
                      if (!(
                        itemBottom > visibleTop && itemTop < visibleBottom
                      )) {
                        this.unmountVirtualItem(item);
                      }
                    }

                    // Sync responsive classes on mounted cards only
                    const mountedCards = this.virtualItems
                      .filter((v) => v.el)
                      .map((v) => v.el!);
                    syncResponsiveClasses(
                      mountedCards,
                      rvSettings.compactBreakpoint
                    );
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
                      syncResponsiveClasses(
                        cards,
                        rvSettings.compactBreakpoint
                      );
                      initializeScrollGradients(feed);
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
                this.replayHiddenRender();
              } else {
                if (width !== this.lastNonZeroObservedWidth) updateColumns();
                // CSS-only plugin setting changes made while hidden re-measure here, after any column repair, followed by the underfill check their no-op pass would have run
                if (this.flushRevealCssChanges()) this.checkAndLoadMore();
              }
              // Same width restored and nothing was deferred: the layout cannot have
              // changed, so the repair pass (querySelectorAll + responsive classes +
              // gradients over every card, one forced layout)
              // is pure waste on an ordinary tab return. Masonry skips the same way
              // via its width-equality return. Changes arriving while hidden come
              // back through pendingHiddenRender, not through this pass — except
              // property images that loaded or failed while the tab was hidden,
              // which come back through this call, over their own cards only, and
              // CSS-only plugin setting changes, through the flush above.
              this.cardRenderer.refreshImageChangesWhileHidden();
            } else if (width !== this.lastObservedWidth) {
              // A column change has to land in the SAME frame the width changes — deferring it leaves the old count applied to the new width, measured at ~68ms of 5 cards crushed into a 2-column pane. calculateColumnCount reads getBoundingClientRect, which is free here because observer callbacks run post-layout.
              const rvSettings = this.lastRenderedSettings;
              // The render that created this observer recorded its settings first, so the fallback only satisfies the type — and leaves updateColumns' own guard to bail
              const cols = rvSettings
                ? this.calculateColumnCount(rvSettings)
                : this.lastColumnCount;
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
            const anchorTop = getAnchorTop(
              redrawAnchor.path,
              this.virtualItems,
              this.cachedGroupOffsets
            );
            if (anchorTop !== null) {
              this.scrollEl.scrollTop = anchorRestoreScrollTop(
                anchorTop,
                redrawAnchor.offset,
                this.lastColumnCount === redrawAnchorColumns,
                getCardSpacing(this.containerEl)
              );
            }
          } else {
            this.scrollPreservation?.restoreAfterRender();
          }
        }

        // After the scroll restore above, so nothing overwrites it.
        if (searchGroupTarget)
          this.scrollToSearchGroupTarget(searchGroupTarget);

        if (windowedRender) {
          this.hasUserScrolled = true;
          this.refreshGroupOffsets();
          this.suppressMountFadeIn = !useDeferredMount;
          try {
            this.mountDeferredCards();
          } finally {
            this.suppressMountFadeIn = false;
          }
          // Remove scaffolding min-height — real rows now drive container height
          this.feedContainerRef.current?.style.removeProperty('min-height');
        }
        // Every completed full render retires the restore copy: a restore that stayed at or under DEFERRED_MOUNT_THRESHOLD left it set, and a later render above the threshold would size its placeholders and feed min-height from the stale count and height
        this.deferredMountState = null;

        // Remove height preservation now that scroll is restored
        this.containerEl.removeClass('dynamic-views-height-preserved');
        // Refreshed here too, not only at scroll-idle — a render can land the pane somewhere the user never scrolled to.
        this.recordIdleTopLeft();

        // Both values are the gate's, never re-read here: an unconditional clear
        // would discard a record whose own render has not happened yet, and running
        // this without deleteRenderPending would move focus and pin the scroll on a
        // render that removed nothing. Ahead of checkAndLoadMore, which can start a
        // batch append and renumber the group index this reads.
        if (deleteRenderPending && pending) this.consumeDeleteRender(pending);
        // After the scroll restore and the deferred mount, so the note's new card is in place, and ahead of checkAndLoadMore, whose batch append renumbers the items
        this.restoreCardFocus(focusBeforeRedraw);
        // The last scroll step: the saved position is updated only a frame after a scroll event, so an update replayed in this task would otherwise restore the position from before this render
        this.scrollPreservation?.recordCurrentPosition();

        // Re-check pane fill — preserved height inflates scrollHeight,
        // masking underfill from the initial checkAndLoadMore in setupInfiniteScroll
        this.checkAndLoadMore();

        // Note: Don't reset isLoading here - scroll listener may have started a batch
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
        ...this.keyboardNavHooks,
        index,
        focusableCardIndex: this.focusState.cardIndex,
      },
      renderOptions
    );
    // Caller is responsible for cardResizeObserver.observe() —
    // mountVirtualItem, appendBatch, expandGroup, and content update
    // each observe at the appropriate point in their flow.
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
      // Read straight off the item, as masonry does. The path-keyed side map
      // this used to consult was populated by the render and append paths but
      // not by expandGroup, so every card in an expanded group was skipped and
      // kept its rows in the old order.
      item.cardData = basesEntryToCardData(
        this.app,
        item.entry,
        cardDataContext,
        item.cardData.textPreview,
        item.cardData.imageUrl,
        // Dropping the color, the icon or the emoji would make the next
        // in-place update see a changed image and replace the whole card
        // instead of patching it
        item.cardData.imageColor,
        item.cardData.imageIcon,
        item.cardData.imageEmoji
      );

      // Only update DOM for mounted cards. Title and subtitle are left alone: the caller takes this path only while the order-excluding render hash, which carries titleProperty and subtitleProperty, is unchanged, and neither resolves from the order.
      if (item.el) {
        this.cardRenderer.rerenderProperties(item.el, item.cardData, settings);
        rebuiltPropertyCardEls.push(item.el);
      }
    }

    // Property DOM was rebuilt in place, so the dimension-gated card size observer does not re-clip — the card's outer box never changed.
    const clippableCards = rebuiltPropertyCardEls.filter(isClippablePosterCard);
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);

    const feedEl = this.feedContainerRef.current;
    if (feedEl) initializeScrollGradients(feedEl);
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
    // A list per path, defensively: Bases puts each file in exactly one group, even under a list-valued groupBy, so a path has one item in practice
    const itemsByPath = new Map<string, VirtualItem[]>();
    for (const item of this.virtualItems) {
      const existing = itemsByPath.get(item.cardData.path);
      if (existing) existing.push(item);
      else itemsByPath.set(item.cardData.path, [item]);
    }

    const changedEntries = allEntries.filter((e) =>
      changedPaths.has(e.file.path)
    );

    // The changed files' cached content was already dropped by processDataUpdate (dropCachedContentFor)
    // Only a file with a card in the loaded window needs its content now — one past it has nothing cached here any more, so it loads fresh when a batch reaches it
    const windowedEntries = changedEntries.filter((e) =>
      itemsByPath.has(e.file.path)
    );
    // Index by path once — the lookup below was a full changedEntries scan, so
    // the work was O(changedPaths x changedEntries)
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
    const cardDataContext = createCardDataContext(
      settings,
      sortMethod,
      visibleProperties
    );

    for (const path of changedPaths) {
      const freshEntry = entriesByPath.get(path);
      if (!freshEntry) continue;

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
        outcome?.emoji ?? undefined
      );

      for (const vItem of itemsByPath.get(path) ?? []) {
        const oldCard = vItem.cardData;
        vItem.cardData = newCard;
        vItem.entry = freshEntry;
        // The shapes the old picture left for the row seed no longer describe this card
        if (SharedCardRenderer.hasImageChanged(oldCard, newCard)) {
          vItem.lastKnownImageRatio = undefined;
          vItem.lastKnownRowRatio = undefined;
        }

        // Unmounted: skip DOM update (next mount uses fresh cardData)
        if (!vItem.el) continue;

        const cardEl = vItem.el; // Non-null — continue above guarantees el exists

        if (SharedCardRenderer.hasImageChanged(oldCard, newCard)) {
          const slot = vItem.el.parentElement;
          if (!slot) continue;

          // Cleanup old card
          vItem.handle?.cleanup();
          this.cardRenderer.abortCardRerenderControllers(vItem.el);
          this.cardResizeObserver?.unobserve(vItem.el);
          // The old picture's download runs on unless released; deferred for the frames the new card shares
          releaseDiscardedCardImages(vItem.el);
          vItem.el.remove();

          // Render straight back into the card's slot, connected, so the offsetWidth reads after it still see the grid cell. Uses cached index instead of hardcoded 0.
          const handle = this.renderCard(
            slot,
            newCard,
            freshEntry,
            vItem.index,
            settings
          );

          vItem.el = handle.el;
          vItem.handle = handle;
          // Before the height lock and the responsive-class read below
          this.seedRowRatiosFromModel(vItem, handle.el, settings);
          this.cardResizeObserver?.observe(handle.el);

          // Height-lock + deferred passes (same as mountVirtualItem)
          handle.el.style.height = `${vItem.height}px`;
          handle.el.addClass('dynamic-views-height-locked');
          syncResponsiveClasses([handle.el], settings.compactBreakpoint);
          this.newlyMountedEls.push(handle.el);
          this.scheduleMountRemeasure();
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

    // Batched here rather than per card inside updateCardContent: one forced layout for every patched card, and read after each card's structural classes are final. Before the clip, which re-clamps a poster's preview at its own reduced budget. Replaced cards are excluded: the deferred mount pass clamps them.
    initializeTextPreviewClampForCards(contentUpdatedCardEls);

    // Property DOM was rebuilt in place, so the dimension-gated card size observer does not re-clip — the card's outer box never changed. Replaced cards are excluded: the deferred mount pass clips them.
    const clippableCards = contentUpdatedCardEls.filter(isClippablePosterCard);
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);

    // Re-initialize scroll gradients (property widths may have changed) on the rebuilt cards alone — no other card's rows changed. Replaced cards get theirs from the deferred mount pass. A content-hidden card is skipped inside, its rows having no layout to read, and marked for its reveal to refresh.
    initializeScrollGradientsForCards(contentUpdatedCardEls);
    this.restoreCardFocus(focusBeforeUpdate);
  }
  // #endregion Card rendering
  // #region Infinite scroll
  /** Check if more content needed after layout completes, and load if so */
  private checkAndLoadMore(): void {
    const settings = this.lastRenderedSettings;
    if (!settings) return;
    if (this.isLoading || this.virtualItemCount >= this.totalEntries) return;
    // A batch would bump the version a pending full render checks after its load, so that render would never draw. It runs this check itself once it draws.
    if (this.renderState.fullRenderPending) return;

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

    // Increment render version, which a surgical expand still loading bails on. It cancels no full render: none can be pending when a batch starts, since checkAndLoadMore starts no batch under one.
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
        this.removeEndIndicator();
        return;
      }

      // Render new cards, handling group boundaries
      // Use captured prevCount/currCount to avoid race conditions
      let displayedSoFar = 0;
      let newCardsRendered = 0;
      const startIndex = prevCount;
      const newCardEls: HTMLElement[] = [];
      const newItems: VirtualItem[] = [];
      // One context for every group this batch transforms — see the render loop's
      const cardDataContext = createCardDataContext(
        settings,
        sortMethod,
        this.config.getOrder()
      );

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
          // Wrap header + group in a section — ungrouped, the section is the cards' offset parent (see measureAllCardPositions)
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
          handle.el.classList.add('card-fade-in');
          newCardEls.push(handle.el);

          const item = this.createVirtualItem(
            0,
            card,
            entry,
            currentGroupKey,
            handle,
            slot
          );
          this.virtualItems.push(item);
          newItems.push(item);
          this.cardResizeObserver?.observe(handle.el);
          newCardsRendered++;
        }

        if (!this.groupContainers.has(currentGroupKey)) {
          this.groupContainers.set(currentGroupKey, groupEl);
        }

        displayedSoFar += groupEntriesToDisplay;
      }

      // Ahead of the row seed, which reads each item's group and cached index
      this.rebuildGroupIndex();

      // Update state for next append - use currCount (captured at start)
      // to ensure consistency even if this.virtualItemCount changed during async
      this.previousVirtualItemCount = currCount;

      // Before the batch passes' first layout read
      this.seedRowRatiosForItems(newItems, settings);

      // Batch-initialize scroll gradients for newly rendered cards only
      if (newCardEls.length > 0) {
        // Sync responsive classes before gradient init (ResizeObservers are async)
        syncResponsiveClasses(newCardEls, settings.compactBreakpoint);
        // Initialize gradients for new cards only (avoids
        // re-scanning old content-hidden cards in the container)
        initializeScrollGradientsForCards(newCardEls);
        initializeTextPreviewClampForCards(newCardEls);
        this.cardRenderer.clipPosterCards(newCardEls);
      }

      // Measure new cards (single reflow after batch)
      for (const item of this.virtualItems) {
        if (item.el && item.height === 0) {
          this.cacheCardVerticalPadding(item.el);
          item.y = item.el.offsetTop;
          item.x = item.el.offsetLeft;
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

      // Show end indicator if all items displayed
      this.showEndIndicatorIfComplete(this.virtualItemCount);
    } finally {
      // Flags clear in finally so a render throw or the version abort cannot strand
      // them (a stuck isLayoutBusy blocks every future virtual-scroll sync)
      this.isLayoutBusy = false;
      this.isLoading = false;
      if (this.mountRemeasureAfterBatch) {
        this.mountRemeasureAfterBatch = false;
        this.scheduleMountRemeasure();
      }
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

    // Show end indicator only after batch append completed all items
    if (this.hasBatchAppended) {
      this.showEndIndicatorIfComplete(this.virtualItemCount);
    }

    this.syncEmbedScrollFade();
    this.syncEmbedPaneObserver();

    // Create scroll handler: virtual scroll sync + infinite scroll throttle
    this.scrollThrottle.listener = () => {
      // Ahead of the compensation guard: a programmatic scroll still moves the
      // edges, and a skipped update would leave the fade stale.
      this.embedScrollFade?.update();

      // Skip sync for programmatic scroll compensation — positions were
      // just recalculated, syncing would cascade into another remeasure
      if (this.takeCompensationEcho()) return;

      if (!this.hasUserScrolled) {
        this.hasUserScrolled = true;
      }

      this.scheduleVirtualScrollSync();
      this.trackResizeScrollState();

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
          // Layout is settled now that the mount locks are released — a fair read for the resize settle's idle fallback.
          this.recordIdleTopLeft();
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
    // during inertial deceleration (a write mid-momentum is overridden by the deceleration)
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

  protected onEmbedPaneResize(): void {
    // Gated: before the first user scroll every loaded card has DOM, so the fill check alone covers the pane, and the sync's frame would read group offsets for nothing before bailing on hasUserScrolled
    if (this.hasUserScrolled) this.scheduleVirtualScrollSync();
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

  /** An item whose card is not rendered yet: its slot goes in as a placeholder of `height`, which the windowed render and the large group expansion then measure and leave unmounted. */
  private createPlaceholderItem(
    groupEl: HTMLElement,
    card: CardData,
    entry: BasesEntry,
    groupKey: string | undefined,
    index: number,
    height: number
  ): VirtualItem {
    // Styles go in the callback, which createEl runs before parenting — so the item's slot enters the DOM as its placeholder, already sized, in one mutation.
    const placeholder = groupEl.createDiv(
      { cls: [CARD_SLOT_CLASS, 'dynamic-views-grid-placeholder'] },
      (el) => {
        el.style.height = `${height}px`;
        el.style.minHeight = `${height}px`;
      }
    );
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
      cardData: card,
      entry,
      groupKey,
      hasBeenMounted: false,
      el: placeholder, // temporary — for position measurement
      handle: null,
    };
    this.cardSlots.set(item, placeholder);
    return item;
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

  protected invalidateCardMetrics(): void {
    this.cardVerticalPadding = null;
    const sample = this.virtualItems.find((item) => item.el)?.el;
    if (!sample) return;
    this.cacheCardVerticalPadding(sample);
    this.resizeContentHiddenCards(this.cardVerticalPadding ?? 0);
  }

  private measureAllCardPositions(): void {
    // offsetTop is group-relative in both modes — grouped, the group is the offsetParent; ungrouped, the section is, and the group sits at its top — and it agrees with cachedGroupOffsets and recomputeYPositions only while the group has no top padding or border, and, ungrouped, no top margin.
    for (const item of this.virtualItems) {
      if (!item.el) continue;
      this.cacheCardVerticalPadding(item.el);
      item.y = item.el.offsetTop;
      item.x = item.el.offsetLeft;
      item.height = item.el.offsetHeight;
      item.width = item.el.offsetWidth;
      item.measuredHeight = item.height;
      item.measuredAtWidth = item.width;
      item.scalableHeight = measureScalableHeight(item.el);
      item.fixedHeight = item.measuredHeight - item.scalableHeight;
    }
    this.lastMeasuredCardWidth = this.virtualItems[0]?.width ?? 0;
  }

  /** Read each placeholder item's position and size off its slot (the same bare reads as measureAllCardPositions), then leave the item unmounted with the slot as its placeholder, as unmountVirtualItem does. Mounted items are skipped. */
  private measurePlaceholdersAndMarkUnmounted(
    items: readonly VirtualItem[]
  ): void {
    // Skips cacheCardVerticalPadding and measureScalableHeight, which read card internals, and leaves measuredAtWidth at 0 so estimateUnmountedHeight uses the fallback (item.height) instead of scalable/fixed math that yields 0
    for (const item of items) {
      if (!item.el || item.handle) continue;
      item.y = item.el.offsetTop;
      item.x = item.el.offsetLeft;
      item.height = item.el.offsetHeight;
      item.width = item.el.offsetWidth;
      item.measuredHeight = item.height;
    }

    // Convert to unmounted state — matches unmountVirtualItem convention
    for (const item of items) {
      if (!item.el || item.handle) continue;
      this.placeholderEls.set(item, item.el);
      item.el = null;
    }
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
    if (this.isCullExempt(item.el)) return;
    this.forgetHovered(item.el);

    // What the card knew about its shape, kept for the remount's row seed. Inline reads only: no layout mid-scroll.
    const remembered = rememberedRatiosOf(item.el);
    if (remembered.imageRatio !== undefined) {
      item.lastKnownImageRatio = remembered.imageRatio;
    }
    if (remembered.rowRatio !== undefined) {
      item.lastKnownRowRatio = remembered.rowRatio;
    }

    // The item's slot becomes its placeholder again, sized before it regains its box, and then the card (its only child) is removed; the old replaceWith swap was a mid-list removal and insertion.
    const slot = this.cardSlots.get(item)!;
    slot.style.height = `${item.height}px`;
    slot.style.minHeight = `${item.height}px`;
    slot.classList.add('dynamic-views-grid-placeholder');
    item.el.remove();
    this.placeholderEls.set(item, slot);

    item.handle?.cleanup();
    this.cardRenderer.abortCardRerenderControllers(item.el);
    this.cardResizeObserver?.unobserve(item.el);
    this.scrollMountLockedEls.delete(item.el);
    releaseCardImages(item.el);
    item.el = null;
    item.handle = null;
  }

  /** The slider ratio as the CSS sees it: the container's inline variable, which the CSS-only fast path writes ahead of any re-render, else the resolved setting. */
  private sliderRatioOf(settings: ResolvedSettings): number {
    const inline = parseFloat(
      this.containerEl.style.getPropertyValue(IMAGE_ASPECT_RATIO_VAR)
    );
    return Number.isNaN(inline) ? settings.imageRatio : inline;
  }

  /** The image set a card shows, or will show at its next mount: its CardData once a mount has patched it, else the content cache that patch reads from. */
  private imageUrlsOf(item: VirtualItem): readonly string[] {
    const urls =
      item.cardData.imageUrl ??
      this.contentCache.images.get(item.entry.file)?.images;
    if (!urls) return [];
    return Array.isArray(urls) ? urls : [urls];
  }

  /** Seeds the mounting card's row ratio from every VirtualItem in its row, mounted or not, before its first height read. See rowRatioFromModel for the source order and the failure this prevents. */
  private seedRowRatiosFromModel(
    item: VirtualItem,
    cardEl: HTMLElement,
    settings: ResolvedSettings
  ): void {
    // The two configs' formats exclude each other, so at most one applies; resolving it first spares the row walk on every mount it would be discarded for (crop fit, thumbnails, side covers)
    const config = [COVER_ROW_EQUALIZE, POSTER_ROW_EQUALIZE].find((candidate) =>
      rowEqualizeApplies(candidate, settings)
    );
    if (!config || !config.matchCard(cardEl)) return;
    const columns = this.lastColumnCount;
    const groupItems = this.virtualItemsByGroup.get(item.groupKey);
    if (columns <= 0 || !groupItems?.length) return;
    // Group arrays are contiguous slices of virtualItems, so the group-relative index is a subtraction; the identity check guards that assumption and falls back to a scan
    let groupIndex = item.index - groupItems[0].index;
    if (groupItems[groupIndex] !== item) groupIndex = groupItems.indexOf(item);
    if (groupIndex < 0) return;
    const rowStart = groupIndex - (groupIndex % columns);
    const rowEnd = Math.min(rowStart + columns, groupItems.length);
    const members: RowMemberRatioSource[] = [];
    for (let j = rowStart; j < rowEnd; j++) {
      const member = groupItems[j];
      members.push({
        // The mounting card is not item.el yet; the element just rendered is what carries this mount's cache hit
        el: member === item ? cardEl : member.el,
        lastKnownImageRatio: member.lastKnownImageRatio,
        lastKnownRowRatio: member.lastKnownRowRatio,
        imageUrls: this.imageUrlsOf(member),
      });
    }
    seedRowRatio(
      cardEl,
      config,
      rowRatioFromModel(
        config,
        members,
        getCachedAspectRatio,
        this.sliderRatioOf(settings)
      )
    );
  }

  /** Seeds from the model, with no layout read, every card a render just built, ahead of the first layout read, so each row paints at its equalized height in its first frame; it resolves whichever format's equalization applies, so poster rows get the same first-frame height. Failure it prevents (measured, re-render under Trim letterbox bars `both`): the first equalize runs at the card size observer's frame, one rendering update after first paint, so a row's imageless, failed and still-loading cards painted collapsed and opened a frame later (about 12 frames later on the mount-remeasure paths), beside cards whose cached ratio painted them open. Needs the group index current: callers rebuild it first. */
  private seedRowRatiosForItems(
    items: readonly VirtualItem[],
    settings: ResolvedSettings
  ): void {
    for (const item of items) {
      if (item.el) this.seedRowRatiosFromModel(item, item.el, settings);
    }
  }

  private mountVirtualItem(
    item: VirtualItem,
    settings: ResolvedSettings
  ): void {
    const slot = this.placeholderEls.get(item);
    if (!slot?.isConnected) return;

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

    // Desktop renders straight into the empty slot.
    const renderTarget = this.measureLane ?? slot;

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
    // Before any height read: a cover whose ratio is not known yet otherwise measures collapsed (a cover-only card at the slider) even when its row's shape is known, in the lane and on first layout alike. Sourced from the model, not mounted neighbors — mid-momentum every neighbor is a fresh remount without the row variable, and a card mounting first in its row has none at all.
    this.seedRowRatiosFromModel(item, handle.el, settings);

    if (this.measureLane) {
      // WebKit: render into measurement lane, run ALL deferred passes, read height
      syncResponsiveClasses([handle.el], settings.compactBreakpoint);
      initializeScrollGradientsForCards([handle.el]);
      initializeTextPreviewClampForCards([handle.el]);

      const measuredHeight = handle.el.offsetHeight;
      const measuredWidth = handle.el.offsetWidth;
      const scalableHeight = measureScalableHeight(handle.el);

      // Height-lock to placeholder height before grid insertion (Mechanism 2)
      handle.el.style.height = `${item.height}px`;
      handle.el.classList.add('dynamic-views-height-locked');
      this.scrollMountLockedEls.add(handle.el);
      if (!this.suppressMountFadeIn) handle.el.classList.add('card-fade-in');
      if (isRemount) {
        // skip-image-fade already set inside renderCard before image handlers ran
        handle.el.classList.add('image-ready');
      }

      slot.append(handle.el);
      slot.classList.remove('dynamic-views-grid-placeholder');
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
      // The card is already inside, and dropping the class makes the slot box-less, so the card takes its grid cell; the slot's inline heights stay, inert while box-less, rewritten at the next unmount.
      slot.classList.remove('dynamic-views-grid-placeholder');
      this.placeholderEls.delete(item);

      handle.el.style.height = `${item.height}px`;
      handle.el.classList.add('dynamic-views-height-locked');
      if (!this.suppressMountFadeIn) handle.el.classList.add('card-fade-in');
      if (isRemount) {
        // skip-image-fade already set inside renderCard before image handlers ran
        handle.el.classList.add('image-ready');
      }

      item.el = handle.el;
      item.handle = handle;

      // Compact-mode from cached card width — avoids offsetWidth read
      const compactBreakpoint = settings.compactBreakpoint;
      // Rounded like the offsetWidth the responsive class writers compare: the cached width can be an unmounted item's fractional column width, and an unrounded compare just under the breakpoint disagrees with the card size observer's first delivery
      if (
        compactBreakpoint > 0 &&
        this.lastMeasuredCardWidth > 0 &&
        Math.round(this.lastMeasuredCardWidth) < compactBreakpoint
      ) {
        handle.el.classList.add('compact-mode');
      }

      this.newlyMountedEls.push(handle.el);
    }

    // Defer ResizeObserver for async height changes (image loads)
    this.observeAfterMount(handle.el);
  }

  /** Attach the card ResizeObserver a frame after the mount rather than inside it. Every card mounted in the same pass shares that one frame — a mount pass can place dozens of cards, and one frame per card was pure scheduling overhead. */
  private observeAfterMount(el: HTMLElement): void {
    this.pendingObserveEls.push(el);
    if (this.observeRafId !== null) return;
    this.observeRafId = this.win.requestAnimationFrame(() => {
      this.observeRafId = null;
      const els = this.pendingObserveEls;
      this.pendingObserveEls = [];
      if (!this.cardResizeObserver) return;
      for (const pending of els) {
        if (pending.isConnected) this.cardResizeObserver.observe(pending);
      }
    });
  }

  private syncVirtualScroll(): void {
    if (!this.virtualItems.length || !this.lastRenderedSettings) return;
    if (!this.hasUserScrolled) return;
    if (this.isLayoutBusy) return;
    // A collapsed pane makes every zone boundary 0..0, so the unmount branch below is true for EVERY mounted item — one sync straddling a tab hide (a pending scroll-idle timer, a queued frame, or a batch finishing hidden) tears down the whole grid, and nothing remounts it until the next scroll, leaving a blank view on return. Verified: 33 mounted -> 0, still blank after 5s idle. The return-side observers re-fire with real dimensions and rebuild from there.
    if (this.scrollEl.clientHeight === 0) return;

    const settings = this.lastRenderedSettings;
    this.withScrollPin(() => this.runVirtualScrollSync(settings));
  }

  /** syncVirtualScroll past its early returns, split out so the whole fill pass runs inside one scroll pin. Takes the settings its caller already checked. */
  private runVirtualScrollSync(settings: ResolvedSettings): void {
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

    // Tier 2 (content-hidden zone): pane ± HIDDEN_BUFFER_MULTIPLIER × paneHeight, desktop only, as in Masonry
    // WebKit enters a reflow loop toggling content-visibility, and on Android the tier added frames over 33ms during flicks (Pixel 8a, about 27 against 23 per five flicks) with no visible gain
    const useContentHidden = !Platform.isMobile;
    const hiddenTop = scrollTop - paneHeight * HIDDEN_BUFFER_MULTIPLIER;
    const hiddenBottom =
      scrollTop + paneHeight * (HIDDEN_BUFFER_MULTIPLIER + 1);

    let mountedNew = false;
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
    const direction = nextScrollDirection(
      { down: this.scrollingDown, accum: this.scrollDirectionAccum },
      scrollDelta
    );
    this.scrollingDown = direction.down;
    this.scrollDirectionAccum = direction.accum;
    this.lastSyncScrollTop = scrollTop;
    this.lastSyncTime = now;
    const highVelocity = velocity > HIGH_VELOCITY_THRESHOLD;
    // Scrollbar jump or fast flick — treat landing position as fresh start.
    // Pre-jump direction and committed row are irrelevant at the new position.
    // Jump detection: high velocity AND delta > paneHeight = scrollbar
    // click-to-position or equivalent. Reset to cold start (filling in the jump's direction).
    // Fast flicks have high velocity but delta ≤ paneHeight — stay directional.
    const isJump = highVelocity && Math.abs(scrollDelta) > paneHeight;
    if (isJump) {
      this.jumpPending = true;
      this.committedRow = null;
      this.scrollingDown = scrollDelta > 0;
      this.scrollDirectionAccum = 0;
    }
    const edgeJump = this.isEdgeJump(scrollTop);

    // Phase 1: Committed-row lock — mount up to GRID_ROW_BUDGET complete rows
    // per frame. Each loop iteration: validate committed row → mount it → or
    // pick the next row. Rows complete atomically before the next one starts.
    // Loop exits early if no items mounted in a pass (mount zone fully covered).

    // TEMP DEBUG: __slowMount mounts one row per 150ms, so the row order can be followed by eye; a time gate rather than a frame count, because scroll, idle and recursive syncs bypass scheduleVirtualScrollSync's frame delay
    let rowBudget = GRID_ROW_BUDGET;
    if (CardViewShared.debugSlowMount) {
      const slowNow = performance.now();
      rowBudget = slowNow - this.debugSlowMountAt >= 150 ? 1 : 0;
      if (rowBudget) this.debugSlowMountAt = slowNow;
    }
    for (let rowPass = 0; rowPass < rowBudget; rowPass++) {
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
      // Cold start (first open, jump or edge jump): visible rows topmost-first, left-to-right — bottommost-first, right-to-left after an upward jump that is not an edge jump.
      // Continuous scroll: directional — topmost for scroll-down, bottommost for
      // scroll-up. Suppressed during high velocity to avoid transient positions —
      // except jumps, which ARE the final position (single discrete event).
      if (!this.committedRow && (!highVelocity || isJump)) {
        // Cold start: first open (!hasCommittedAnyRow), jump (jumpPending) or edge jump (edgeJump).
        // jumpPending stays active until all visible rows are mounted — prevents
        // premature switch to directional after the first cold start row commits.
        const coldStart =
          this.jumpPending || !this.hasCommittedAnyRow || edgeJump;
        // A jump up that is not an edge jump (scrollbar click, fast drag step) fills the landing screen bottom to top, like any upward scroll; first opens, jumps down and edge jumps fill top to bottom
        const coldReverse =
          coldStart && this.jumpPending && !edgeJump && !this.scrollingDown;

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
              // Cold start: visible rows topmost-first (bottommost-first when coldReverse), then buffer by center proximity.
              if (isVisible && !bestIsVisible) {
                bestIsVisible = true;
                bestRowTop = rowTop;
                bestRowBottom = rowBottom;
                bestDist = dist;
                bestGroupKey = groupKey;
                bestRowStart = i;
              } else if (
                isVisible &&
                bestIsVisible &&
                !coldReverse &&
                rowTop < bestRowTop
              ) {
                bestRowTop = rowTop;
                bestGroupKey = groupKey;
                bestRowStart = i;
              } else if (
                isVisible &&
                bestIsVisible &&
                coldReverse &&
                rowBottom > bestRowBottom
              ) {
                bestRowBottom = rowBottom;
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

        // Clear jumpPending once all visible rows are mounted — transition from cold start to directional for buffer rows.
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
            reverse: coldStart
              ? coldReverse || rowBtm <= scrollTop
              : !this.scrollingDown,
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
    const revealedStaleGradientEls: HTMLElement[] = [];
    const revealedStaleResponsiveClassEls: HTMLElement[] = [];
    const revealedStalePosterClipEls: HTMLElement[] = [];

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
          // Gradient passes that ran while the card was hidden skipped its rows. A set lookup, so a card revealed unchanged reads no layout.
          if (hasStaleScrollGradients(item.el)) {
            revealedStaleGradientEls.push(item.el);
          }
          // The card size observer could not decide its classes while it was hidden (a thumbnail it never read), and a reveal need not resize it for that observer to deliver again. A set lookup too.
          if (hasStaleResponsiveClasses(item.el)) {
            revealedStaleResponsiveClassEls.push(item.el);
          }
          // A poster clip that ran while the card was hidden skipped it, and a reveal need not resize it for the card size observer to clip it. A set lookup too.
          if (hasStalePosterClip(item.el)) {
            revealedStalePosterClipEls.push(item.el);
          }
        }
      } else if (
        useContentHidden &&
        itemBottom > hiddenTop &&
        itemTop < hiddenBottom
      ) {
        if (item.el && !item.el.classList.contains(CONTENT_HIDDEN_CLASS)) {
          item.el.classList.add(CONTENT_HIDDEN_CLASS);
          this.writeHiddenCardHeight(
            item.el,
            item.height,
            this.cardVerticalPadding ?? 0
          );
        }
      } else if (itemTop >= unmountBottom || itemBottom <= unmountTop) {
        if (item.el) {
          this.unmountVirtualItem(item);
        }
      }
      // Items between mount zone and unmount zone: leave as-is (hysteresis)
    }

    // Ahead of the gradient pass, which every card whose classes change joins: a compact toggle stacks or unstacks its pairs, so its fields change width. No row pass here: a toggle that resizes a row resizes its cards, and the card resize observer re-measures that row as it does any other.
    if (revealedStaleResponsiveClassEls.length > 0) {
      for (const el of syncResponsiveClasses(
        revealedStaleResponsiveClassEls,
        settings.compactBreakpoint
      )) {
        if (!revealedStaleGradientEls.includes(el)) {
          revealedStaleGradientEls.push(el);
        }
      }
    }

    if (revealedStaleGradientEls.length > 0) {
      initializeScrollGradientsForCards(revealedStaleGradientEls);
    }

    // After the gradient catch-up. Only cards still clippable: the view may have left static mode while they were hidden.
    const staleClipEls = revealedStalePosterClipEls.filter(
      isClippablePosterCard
    );
    if (staleClipEls.length > 0) {
      clipPosterStaticOverflowBatch(staleClipEls);
    }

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

  /** Mounted cards whose recorded rows intersect the pane, top row first, for a scroll pin to sample. */
  private pinCandidates(): HTMLElement[] {
    const scrollTop = this.scrollEl.scrollTop;
    const paneBottom = scrollTop + this.scrollEl.clientHeight;
    const candidates: HTMLElement[] = [];
    for (const item of this.virtualItems) {
      if (!item.el) continue;
      const offset = this.cachedGroupOffsets.get(item.groupKey);
      if (offset === undefined) continue;
      const top = offset + item.y;
      if (top + item.height > scrollTop && top < paneBottom) {
        candidates.push(item.el);
      }
    }
    return candidates;
  }

  /** Run `work` (a fill pass, a lock release or a mount remeasure) holding the first on-screen card that keeps its height where it sat before, measured rather than predicted from the model. A nested call runs `work` bare, since the outer pin measures all of it. */
  private withScrollPin<T>(work: () => T): T {
    // A column change keeps its model correction: it re-anchors on the resize anchor it took before the reflow
    if (this.scrollPinDepth > 0 || this.isUpdatingColumns) return work();
    // Tested before the capture, whose candidate walk and rect reads would be wasted on a pin that cannot write. The depth still counts the pass, so the passes nested in it stand down exactly as under a pin whose write is held back
    const pin = this.isScrollPinWriteBlocked()
      ? null
      : captureScrollPin(this.scrollEl, this.pinCandidates());
    let result: T;
    this.scrollPinDepth++;
    try {
      result = work();
    } finally {
      this.scrollPinDepth--;
    }
    if (pin) this.applyScrollPin(pin);
    return result;
  }

  /** Whether a scroll pin's write would land in a scroll it must not touch. Reads no layout, so withScrollPin tests it before capturing anything. */
  private isScrollPinWriteBlocked(): boolean {
    if (this.isKeyScrollRunning()) return true;
    // The WebKit momentum guard: a scrollTop write mid-deceleration is overridden by it
    return (
      !!this.measureLane &&
      !this.touchActive &&
      performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS
    );
  }

  /** Move scrollTop by as far as the pinned card drifted during the pass, so it sits where it did. withScrollPin has already tested the guards that read no layout. */
  private applyScrollPin(pin: ScrollPin): void {
    const from = this.scrollEl.scrollTop;
    // At the top edge the top row stays the top: pinning the second row there would scroll the top row's changed height out above the pane
    if (from <= 1) return;
    const drift = scrollPinDrift(pin, this.scrollEl);
    if (drift === null || Math.abs(drift) < 0.1) return;
    this.scrollEl.scrollTop = from + drift;
    this.noteCompensatingWrite(from);
    // The next sync re-selects its row at the corrected position
    this.committedRow = null;
  }

  private scheduleMountRemeasure(): void {
    if (this.mountRemeasureTimeout !== null) return;
    if (this.isLayoutBusy) {
      // appendBatch holds the flag across its await, and a request landing in that window — a raised image ratio's equalize pass among them — has nothing else to re-issue it: the trailing update sees no change. So the batch's finally re-issues it.
      this.mountRemeasureAfterBatch = true;
      return;
    }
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

  // TEMP DEBUG: when the last slow-mode row mounted — see CardViewShared.debugSlowMount
  private debugSlowMountAt = -Infinity;

  private scheduleVirtualScrollSync(): void {
    if (this.virtualScrollRafId !== null) return;
    const delay = CardViewShared.debugSlowMount ? 15 : 1;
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
        this.equalizeRowHeights();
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

    // Pinned: the release resizes every locked row on screen at once
    this.withScrollPin(() => {
      for (const el of this.scrollMountLockedEls) {
        if (el.isConnected) {
          el.style.removeProperty('height');
          el.removeClass('dynamic-views-height-locked');
        }
      }
      this.scrollMountLockedEls.clear();
      this.cardResizeDirty = false;
      this.remeasureMountedCards();
      this.equalizeRowHeights();
    });
  }

  private remeasureMountedCards(): void {
    const feedEl = this.feedContainerRef.current;
    if (!feedEl?.isConnected) return;

    // A background tab collapses the pane to 0x0, so every card's offsetHeight reads 0. Without this guard the drift check below reads that as real shrinkage, writes height 0 onto every item and flattens the y positions; on return the anchor loop then skips the zero-height first row, anchors to row 2 and compensates the view down by a full row height. Nothing is measurable at zero height, so there is no work to defer either.
    if (this.scrollEl.clientHeight === 0) return;

    // Check for height drift in mounted cards
    let needsReposition = false;
    for (const item of this.virtualItems) {
      if (
        item.el &&
        Math.abs(item.el.offsetHeight - item.height) >
          CARD_HEIGHT_DRIFT_TOLERANCE_PX
      ) {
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

    // Scroll compensation. A pinned pass leaves it to the pin, which measures rather than predicts. Outside one, a scroller the browser anchors (Chromium, WebKit from Safari 27) has already moved scrollTop during layout, so a model correction would count the shift twice; one it doesn't (older WebKit, or the iOS full screen lift, which switches anchoring off) needs it, and the column-change path re-anchors from the model either way. A write would cancel a running key scroll.
    if (
      anchorItem &&
      this.scrollPinDepth === 0 &&
      (this.isUpdatingColumns || !scrollerAnchors(this.scrollEl)) &&
      !this.isKeyScrollRunning()
    ) {
      const newOffset = this.cachedGroupOffsets.get(anchorItem.groupKey) ?? 0;
      const newAbsY = newOffset + anchorItem.y;
      const delta = newAbsY - anchorOldY;
      if (Math.abs(delta) > 1) {
        // WebKit: skip scrollTop writes during momentum — the write would be overridden by the deceleration, so compensation waits for lock release.
        // DOM mutations are safe (confirmed empirically); a scrollTop write is the one that would be overridden.
        if (
          this.measureLane &&
          !this.touchActive &&
          performance.now() - this.lastTouchEndTime < MOMENTUM_GUARD_MS
        ) {
          // Skip — momentum active. Compensation deferred to lock release.
        } else {
          this.scrollEl.scrollTop = scrollTop + delta;
          this.noteCompensatingWrite(scrollTop);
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

  /** Equalize image ratios within each row, covers and posters both — the pass itself lives in grid-equalize.ts, where tests drive it directly. Both run on every call: each opens on a format check, so the format the view is not showing costs nothing. */
  private equalizeRowHeights(): void {
    if (!this.containerEl?.isConnected) return;
    const context: RowEqualizeContext<VirtualItem> = {
      settings: this.lastRenderedSettings,
      isPaneCollapsed: () => this.scrollEl.clientHeight === 0,
      groups: this.virtualItemsByGroup,
      columns: this.lastColumnCount,
      readAspectRatio: (el) =>
        this.win.getComputedStyle(el).getPropertyValue('--actual-aspect-ratio'),
      // The image set and cache the mount-time seed reads, so the seed and this pass agree on what an unmounted row mate contributes
      memberImageUrls: (item) => this.imageUrlsOf(item),
      lookupCachedRatio: getCachedAspectRatio,
    };
    equalizeRowRatios(COVER_ROW_EQUALIZE, context);
    equalizeRowRatios(POSTER_ROW_EQUALIZE, context);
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

    const settings = this.lastRenderedSettings;
    // Pinned: releasing the locks and the passes after it resize rows on screen
    this.withScrollPin(() => {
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
        syncResponsiveClasses(newEls, settings.compactBreakpoint);
        setHoverScaleForCards(newEls);

        initializeScrollGradientsForCards(newEls);
        initializeTextPreviewClampForCards(newEls);
        this.cardRenderer.clipPosterCards(newEls);
      }

      this.remeasureMountedCards();
      this.equalizeRowHeights();
    });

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
        this.equalizeRowHeights();
      }
    });
  }
  /** One-time unbounded mount for the deferred-mount path, which back/forward restore, a windowed re-render and a large group expansion all take. Mounts all items in pane ± 1 paneHeight, then runs post-mount processing. */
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
  /** Grid's in-group successor rule: the next card in the group by entry
   *  index, or the previous one when the deleted card was the group's last. */
  protected resolveInGroupSuccessor(
    candidates: readonly VirtualItem[],
    pending: PendingDeleteFocus
  ): number | null {
    return resolveSuccessorIndex(
      candidates.map((item) => item.index),
      pending.index
    );
  }

  /** The container `setKeyboardNavActive` and the roving-tabindex system key off. */
  protected getKeyboardNavContainer(): HTMLElement | null {
    return this.feedContainerRef.current;
  }

  protected mountVirtualItemByIndex(arrayIndex: number): HTMLElement | null {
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
    this.teardownEmbedPaneObserver();
    this.touchAbort?.abort();
    this.renderState.abortController?.abort();
    this.clearPendingDeleteFocus();
    this.focusCleanup?.();
    // The cards are discarded with the view, and a discarded img keeps downloading; deferred so a view switched to can join downloads still in flight
    releaseDiscardedCardImages(this.containerEl);
    this.cardRenderer.cleanup(true); // Force image viewer cleanup on view destruction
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
      this.scrollEl.scrollTop =
        anchorTop === null
          ? 0
          : anchorRestoreScrollTop(
              anchorTop,
              state.anchorOffset,
              this.lastColumnCount === state.columns,
              getCardSpacing(this.containerEl)
            );
    } else {
      this.scrollEl.scrollTop = state.top;
    }
    this.scrollPreservation?.clearSavedPosition();
    return true;
  }
}
