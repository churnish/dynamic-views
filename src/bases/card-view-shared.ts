/**
 * Scaffolding shared by the Grid and Masonry card views.
 *
 * Holds only members whose implementations were byte-identical across both
 * views — group collapse bookkeeping, full screen wiring, template toggling,
 * end-of-content indicator, and ephemeral scroll intake. Layout, rendering,
 * and observer lifecycles stay in the subclasses, which differ substantially.
 */

import { BasesView, TFile } from 'obsidian';
import {
  FullScreenController,
  createFullScreenController,
} from './full-screen';
import {
  getSortMethod,
  hasGroupBy,
  serializeGroupKey,
  handleTemplateToggle,
  normalizeEmbeddedHeightConfig,
  setGroupHeadingCollapsed,
  setupStyleSettingsObserver,
  UNDEFINED_GROUP_KEY_SENTINEL,
} from './utils';
import { getCardSpacing } from '../utils/style-settings';
import { getOwnerWindow } from '../utils/owner-window';

/** Ceiling on the settle poll, so a layout that never stops cannot spin a rAF
 *  loop forever. Reached only pathologically — a resize settles in a few frames. */
const RESIZE_SETTLE_MAX_FRAMES = 120;
import {
  createEmbedScrollFade,
  type EmbedScrollFadeController,
} from '../core/embed-scroll-fade';
import { isMountEstimateProfile } from '../core/virtual-scroll';
import { resetPersistentWidthCache } from '../core/property-measure';
import { clipPosterStaticOverflowBatch } from '../core/poster';
import { measureSubtitleContinuationForCards } from '../core/subtitle-continuation';
import { readBasesSettings } from '../core/settings-schema';
import { smartTimestampForTitlePair } from '../core/data-transform';
import { normalizeSettingsPropertyNames } from '../core/property-display';
import {
  buildDisplayToSyntaxMap,
  buildSyntaxToDisplayMap,
} from '../core/property-mapping';
import type { SelectionScoping } from '../core/text-selection';
import type DynamicViews from '../../main';
import type {
  AnchorScrollState,
  LegacyScrollState,
  RenderState,
  ResolvedSettings,
  ScrollRestoreState,
  ViewDefaults,
} from '../types';

/** Namespace for embed UI-state keys, kept clear of the `{hash} {viewName}` ids cleanUpBaseFile mints. */
const EMBED_STATE_KEY_PREFIX = 'embed:';

export abstract class CardViewShared extends BasesView {
  /** Which view registration this instance is — passed to settings/template
   *  helpers that key off the view type. */
  protected abstract readonly viewKind: 'grid' | 'masonry';

  // Assigned by each subclass constructor: scrollEl is supplied by Bases and
  // containerEl is created inside it, both before any shared member runs.
  protected scrollEl: HTMLElement;
  protected containerEl: HTMLElement;
  /** Whether this view sits inside a `.bases-embed` wrapper — both the
   *  `![[file.base]]` form and the ```base code block, since core sets that
   *  class on both. An embed skips the end indicator; it alone gets the edge
   *  fade, the `embeddedHeight` config repair, and a UI-state key that falls
   *  back to the host note. */
  protected isEmbedded: boolean;

  /** Resolves from registry each time — survives hot-reload / plugin re-enable */
  protected get plugin(): DynamicViews {
    return this.app.plugins.plugins['dynamic-views'] as DynamicViews;
  }

  protected _resolvedFile: TFile | null | undefined = undefined;
  protected collapsedGroups: Set<string> = new Set();
  /** A render was skipped because the pane was collapsed; the reveal replays it. */
  protected pendingHiddenRender = false;
  protected viewId: string | null = null;
  /** Settings the last completed render resolved, and the two keys identifying the view they were resolved for. Written only by recordRenderedSettings so they can never drift apart. */
  protected lastRenderedSettings: ResolvedSettings | null = null;
  private lastRenderedViewId: string | null = null;
  private lastRenderedConfig: unknown = null;
  protected totalEntries: number = 0;
  protected fullScreen: FullScreenController | null = null;

  protected renderState: RenderState = {
    version: 0,
    abortController: null,
    lastRenderHash: '',
    lastSettingsHash: null,
    lastPropertySetHash: null,
    lastSettingsHashExcludingOrder: null,
    lastStyleSettingsHash: null,
    lastMtimes: new Map(),
  };

  protected scrollRestoreState: ScrollRestoreState = null;
  /** Separate copy of ephemeral scroll state for deferred mount decisions.
   *  `scrollRestoreState` is consumed by `restoreEphemeralScroll`, making it
   *  unavailable to subsequent processDataUpdate calls during initialization.
   *  This field persists until deferred mount burst completes. */
  protected deferredMountState: ScrollRestoreState = null;

  protected templateInitializedRef = { value: false };
  protected templateCooldownRef = {
    value: null as number | null,
  };

  protected currentDoc: Document = document;
  protected disconnectStyleObserver: (() => void) | null = null;
  protected keyboardNav: { cleanup: () => void; reattach: () => void } | null =
    null;
  protected selectionScoping: SelectionScoping | null = null;
  protected embedScrollFade: EmbedScrollFadeController | null = null;

  /** Cancel pending RAFs and timeouts, disconnect observers, and clear the
   *  window reference. Per-view — the observer and RAF sets differ. */
  protected abstract teardownObservers(): void;

  /** Get the current file by resolving from the leaf's view state (cached).
   *  controller.currentFile is a shared global that can return the wrong file. */
  protected get currentFile(): TFile | null {
    if (this._resolvedFile !== undefined) return this._resolvedFile;
    this._resolvedFile = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view?.containerEl?.contains(this.scrollEl)) {
        const path = (leaf.view.getState() as { file?: string })?.file;
        if (path) {
          const abstract = this.app.vault.getAbstractFileByPath(path);
          this._resolvedFile = abstract instanceof TFile ? abstract : null;
        }
      }
    });
    return this._resolvedFile;
  }

  /**
   * The key this view's UI state (collapsed groups) persists under, or
   * undefined when no stable key exists and nothing should be written.
   *
   * A standalone view keys off the `{hash} {viewName}` id cleanUpBaseFile
   * stamps into the `.base` YAML. `this.viewId` is null for an embed, because
   * cleanUpBaseFile resolves the owning leaf's file — the host note — and bails
   * on the `.base` extension check. But the id itself lives in the YAML the
   * embed parses too, so reading it back off the config gives an embed the SAME
   * key its standalone view uses, and the two share folds.
   *
   * The host-note fallback covers the cases with no id to share: a ```base code
   * block, which has no `.base` file at all, and a base not yet opened
   * standalone. Both converge on the id once one exists, at the cost of the
   * folds recorded before that — self-healing, and only once.
   *
   * The `embed:` namespace cannot collide with a real id — the hash before an
   * id's first separator is base36, so it never contains a colon.
   */
  protected get basesStateKey(): string | undefined {
    if (this.viewId) return this.viewId;
    if (!this.isEmbedded) return undefined;
    const sharedId = this.config?.get('id');
    if (typeof sharedId === 'string' && sharedId) return sharedId;
    const hostPath = this.currentFile?.path;
    const viewName = this.config?.name;
    // Half a key would alias across notes or across views in one note; losing the fold is the cheaper miss.
    if (!hostPath || !viewName) return undefined;
    return `${EMBED_STATE_KEY_PREFIX}${hostPath}::${viewName}`;
  }

  /** Get the collapse key for a group (sentinel for undefined keys) */
  protected getCollapseKey(groupKey: string | undefined): string {
    return groupKey ?? UNDEFINED_GROUP_KEY_SENTINEL;
  }

  /** Recalculate totalEntries excluding collapsed groups. Called on
   *  collapse/expand and during the data update pass to keep the end
   *  indicator and infinite scroll in sync with visible card count. */
  /** Path of the card holding DOM focus in this view, or null. Used to anchor a
   *  resize on the focused card so the ring stays on screen. */
  protected focusedCardPath(): string | null {
    const active = this.containerEl?.ownerDocument?.activeElement as
      HTMLElement | null | undefined;
    const card = active?.closest?.<HTMLElement>('.card');
    if (!card || !this.containerEl.contains(card)) return null;
    return card.dataset.path ?? null;
  }

  private resizeSettleRafId: number | null = null;
  private resizeEventSeq = 0;
  private lastSettleWidth = -1;
  /**
   * Anchor of a resize settle currently in flight, read by both views' cull
   * guards.
   *
   * Culling the anchor strands the settle pass: it measures the card rather than
   * predicting it, and a culled card never remounts on its own once the view has
   * scrolled away. The focused card is already spared for that reason — this
   * covers the unfocused case, which has nothing else holding it in the DOM.
   *
   * A field rather than a method because both `unmountVirtualItem`s are invoked
   * with synthetic `this` in tests, where a missing method throws and a missing
   * field is merely undefined.
   */
  protected settleAnchorPath: string | null = null;

  /**
   * Re-anchor the focused card once resizing stops.
   *
   * Both views restore the scroll position during a resize from `getAnchorTop`,
   * which sums STORED item heights — and an unmounted item's height is an
   * estimate, so the sum is wrong by however far those estimates miss. A single
   * resize lands a few pixels out; a drag compounds the error across every step
   * and nothing re-anchors once the real heights arrive. Measured on a 1300->800
   * drag: the focused card settled 419px down the pane in Grid, 65px in Masonry,
   * against an intended one card gap.
   *
   * This pass measures the card itself instead of predicting it, so it is exact
   * regardless of what the estimates did. It can always do so: the virtual-scroll
   * cull guard keeps the focused card mounted.
   *
   * Debounced rather than run per resize event — a drag fires continuously, and
   * correcting mid-drag would fight the layout that is still settling.
   */
  /**
   * The card a resize should re-anchor on: topmost, then leftmost, counting a
   * card visible when any pixel of it is inside the pane.
   *
   * Mirrors `getScrollAnchor`'s selection, but read from the DOM rather than
   * stored geometry — the settle pass measures rather than predicts.
   */
  private topmostVisibleCardPath(): string | null {
    const portRect = this.scrollEl.getBoundingClientRect();
    let bestTop = Infinity;
    let bestLeft = Infinity;
    let bestPath: string | null = null;
    const cards =
      this.containerEl?.querySelectorAll<HTMLElement>('.card') ?? [];
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      const top = rect.top - portRect.top;
      if (rect.bottom - portRect.top <= 0 || top >= portRect.height) continue;
      if (
        top < bestTop - 0.5 ||
        (top <= bestTop + 0.5 && rect.left < bestLeft)
      ) {
        bestTop = top;
        bestLeft = rect.left;
        bestPath = card.dataset.path ?? null;
      }
    }
    return bestPath;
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

  protected scheduleResizeSettle(width: number): void {
    // WIDTH changes only. Mounting and unmounting cards changes the container's
    // HEIGHT, which fires the same observer — including during a keyboard reveal,
    // whose bottom-aligned card the settle pass would then drag back to the top.
    // Width is also the only dimension that reflows columns, so a height-only
    // change cannot have invalidated the anchor anyway.
    // A hidden pane measures 0 and a revealed one jumps straight back, so a tab
    // switch looks like two resizes. Ignoring 0 entirely means `lastSettleWidth`
    // keeps the last width the view was actually VISIBLE at, and a reveal at that
    // same width is correctly a no-op — without this, leaving a tab and returning
    // re-anchored the view and moved the scroll position with no resize at all.
    if (width === 0) return;
    if (width === this.lastSettleWidth) return;
    // First observation seeds the width without acting: there is no previous
    // layout to preserve on initial render, and pinning the topmost card there
    // would move the starting scroll position.
    const seeding = this.lastSettleWidth === -1;
    this.lastSettleWidth = width;
    if (seeding) return;
    this.resizeEventSeq++;
    if (this.resizeSettleRafId !== null) return;
    const win = getOwnerWindow(this.containerEl);
    // Chosen once per resize BURST and held for its duration. Re-picking each poll
    // follows the drag instead of resisting it: the anchor scrolls away, a later
    // poll adopts whatever is topmost by then, and the card the user was looking
    // at ends up anywhere — measured at 974px down the pane on a Grid drag.
    //
    // A focused card outranks the topmost one — losing sight of the ring is worse
    // than losing the scroll position. With nothing focused, the card the user is
    // looking at is the one at the top of the pane.
    this.settleAnchorPath ??=
      this.focusedCardPath() ?? this.topmostVisibleCardPath();
    const settlingPath = this.settleAnchorPath;
    if (!settlingPath) return;
    let seenSeq = this.resizeEventSeq;
    let frames = 0;
    const measure = (): number | null => {
      const card = this.containerEl?.querySelector<HTMLElement>(
        `.card[data-path="${CSS.escape(settlingPath)}"]`
      );
      if (!card) return null;
      return (
        card.getBoundingClientRect().top -
        this.scrollEl.getBoundingClientRect().top -
        getCardSpacing(this.containerEl)
      );
    };
    const poll = () => {
      this.resizeSettleRafId = null;
      const release = () => {
        this.settleAnchorPath = null;
      };
      if (!this.containerEl?.isConnected) return release();
      // An arrow press has placed a different card deliberately; that outranks
      // this pass. A null focus is not a move — it is the unfocused resize case.
      const focused = this.focusedCardPath();
      if (focused !== null && focused !== settlingPath) return release();
      const offset = measure();

      // A resize landed since the last frame: renew the budget, which therefore
      // measures a QUIET period rather than a total lifetime.
      if (this.resizeEventSeq !== seenSeq) {
        seenSeq = this.resizeEventSeq;
        frames = 0;
      }

      // Re-assert EVERY frame, including mid-relayout, so the card stays pinned
      // to the top while the layout reflows and the resize appears to pivot
      // around it. Holding off until the view reported itself idle let the card
      // drift and then snap — measured at a 1110px single-frame jump. A partial
      // layout just means the next frame corrects again. Skipped only when the
      // anchor is momentarily culled; it remounts as the layout settles.
      if (offset !== null) {
        const byCardEdge = this.scrollEl.scrollTop + offset;
        // Below the container's own top inset there is nothing above the anchor
        // but that inset, so it is the first card in its column: park at the very
        // top rather than leaving a strip of empty inset above it. Computed
        // OUTSIDE the "needs correcting" test — a view whose own restore already
        // satisfied the card-edge rule still needs this snap, which is why the
        // clamp did nothing while it sat behind that guard.
        const target = byCardEdge <= this.viewTopInset() ? 0 : byCardEdge;
        if (Math.abs(target - this.scrollEl.scrollTop) > 1) {
          this.scrollEl.scrollTop = target;
        }
      }

      // NEVER stop early on a stable measurement. A drag's gap between steps is
      // indistinguishable from a settled layout, and releasing there let the next
      // event adopt a different anchor mid-drag — traced ending 1240px off.
      if (++frames < RESIZE_SETTLE_MAX_FRAMES) {
        this.resizeSettleRafId = win.requestAnimationFrame(poll);
      } else {
        release();
      }
    };
    this.resizeSettleRafId = win.requestAnimationFrame(poll);
  }

  protected recalculateTotalEntries(): void {
    if (!this.data) return;
    const isGrouped = hasGroupBy(this.config);
    let total = 0;
    for (const group of this.data.groupedData) {
      const gk = group.hasKey() ? serializeGroupKey(group.key) : undefined;
      if (!isGrouped || !this.collapsedGroups.has(this.getCollapseKey(gk))) {
        total += group.entries.length;
      }
    }
    this.totalEntries = total;
  }

  /** Flip one group's collapsed state, sync the heading, and persist. Returns
   *  the state before the flip, which the caller branches on to expand or
   *  destroy the group's cards. */
  protected applyGroupCollapseToggle(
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

    // Persist collapse state (async — in-memory state is authoritative)
    void this.plugin.persistenceManager.setBasesState(this.basesStateKey, {
      collapsedGroups: Array.from(this.collapsedGroups),
    });

    return wasCollapsed;
  }

  /** Fold all groups — called by command palette */
  public foldAllGroups(): void {
    if (!this.data) return;
    // Collect all group keys from data (not DOM — infinite scroll may not have rendered all)
    for (const g of this.data.groupedData) {
      const groupKey = g.hasKey() ? serializeGroupKey(g.key) : undefined;
      this.collapsedGroups.add(this.getCollapseKey(groupKey));
    }
    void this.plugin.persistenceManager.setBasesState(this.basesStateKey, {
      collapsedGroups: Array.from(this.collapsedGroups),
    });
    this.renderState.lastRenderHash = '';
    this.onDataUpdated();
  }

  /** Unfold all groups — called by command palette */
  public unfoldAllGroups(): void {
    this.collapsedGroups.clear();
    void this.plugin.persistenceManager.setBasesState(this.basesStateKey, {
      collapsedGroups: [],
    });
    this.onDataUpdated();
  }

  /**
   * Handle template toggle changes
   * Called from onDataUpdated() since Obsidian calls that for config changes
   */
  protected handleTemplateToggleLocal(): void {
    handleTemplateToggle(
      this.config,
      this.viewKind,
      this.plugin,
      this.templateInitializedRef,
      this.templateCooldownRef
    );
  }

  /**
   * Repair an `embeddedHeight` the settings field cannot render.
   *
   * Embed-only on purpose. A standalone view is already covered by
   * cleanUpBaseFile, and writing through config there would put Obsidian's
   * debounced config write in a race with that function's vault.process().
   *
   * Only the embed-or-not policy lives here. The narrower rule that keeps a
   * ```base block's host note out of the write path is enforced inside
   * normalizeEmbeddedHeightConfig, so no caller can drop it by accident.
   */
  protected normalizeEmbeddedHeightLocal(): void {
    if (!this.isEmbedded) return;
    normalizeEmbeddedHeightConfig(this.config);
  }

  /** Lazy-init full screen controller. Called from constructor and retried
   *  from onDataUpdated() — on Android, .mobile-navbar may not exist yet at
   *  construction time (FUSE filesystem delays DOM assembly). */
  protected initFullScreen(): void {
    if (this.fullScreen) return;
    this.fullScreen = createFullScreenController(
      this.scrollEl,
      this.containerEl,
      this.plugin,
      (c) => this.register(c)
    );
  }

  /** Attach or release the embedded-view edge fade. Idempotent — the scroll
   *  setup it is called from runs on every render. Standalone views never get
   *  one, and neither does an uncapped embed: `embeddedHeight` 0 means "no
   *  cap", so the scroller grows to its content and can never overflow,
   *  leaving the controller with two edges that are always 0. */
  protected syncEmbedScrollFade(): void {
    const wanted =
      this.isEmbedded && (this.lastRenderedSettings?.embeddedHeight ?? 0) > 0;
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

  /** (Re)bind the Style Settings observer to the container's current document.
   *  The one-time unload cleanup is registered in each view's constructor. */
  protected bindStyleObserver(): void {
    this.disconnectStyleObserver?.();
    this.disconnectStyleObserver = setupStyleSettingsObserver(
      () => {
        resetPersistentWidthCache(); // Invalidate persistent width cache on settings change
        this.onDataUpdated();
      },
      this.containerEl,
      () => this.remeasureSubtitleContinuation()
    );
  }

  /**
   * Subscribe the continuation re-measure to Obsidian-level font and theme changes.
   *
   * Registered once per view rather than from `bindStyleObserver`: a workspace
   * event is document-independent, so the popout rebind must not re-register it.
   */
  protected bindFontChangeRemeasure(): void {
    // `obsidian.d.ts` types this callback `() => any`, but the payload is real:
    // Style Settings triggers `css-change` with `{ source: 'style-settings' }` at
    // the end of every settings write, so an unfiltered subscription would fire on
    // every slider tick of every setting — exactly the cost the targeted Style
    // Settings triggers exist to avoid, and it would make them redundant.
    this.registerEvent(
      this.app.workspace.on('css-change', (info?: { source?: string }) => {
        if (info?.source === 'style-settings') return;
        this.remeasureSubtitleContinuation();
      })
    );
  }

  /**
   * Re-measure every card's inline subtitle continuation, then re-clip the poster
   * cards among them — a font change moves clip decisions too.
   *
   * Forced, because the interface font reaches `.card-title` through
   * `var(--dynamic-views-title-font, inherit)`: a theme switch re-metrics the tail
   * with no body class change, no plugin stylesheet mutation and no card resize
   * unless the line count changed, so the unforced path would hit the width cache.
   */
  protected remeasureSubtitleContinuation(): void {
    this.runSubtitleContinuationPass();
    // Once more when the fonts settle. `css-change` fires synchronously on the
    // settings write, but a @font-face file loads after it, and the reflow that
    // follows changes card height without moving titleEl.clientWidth — so the
    // unforced observer path hits the width cache and the indent stays computed
    // against the fallback face.
    void this.containerEl?.ownerDocument.fonts?.ready.then(() => {
      this.runSubtitleContinuationPass();
    });
  }

  /** One forced measure-then-clip pass over the container's cards. */
  private runSubtitleContinuationPass(): void {
    if (!this.containerEl?.isConnected) return;
    const cards = [...this.containerEl.querySelectorAll<HTMLElement>('.card')];
    if (cards.length === 0) return;

    measureSubtitleContinuationForCards(cards, true);
    const clippableCards = cards.filter(
      (c) =>
        c.classList.contains('image-format-poster') &&
        (c.classList.contains('has-poster')
          ? !!c.closest('.poster-static')
          : !!c.closest('.dynamic-views-grid'))
    );
    if (clippableCards.length > 0)
      clipPosterStaticOverflowBatch(clippableCards);
  }

  /** Handle view moving to a different document (popout window) */
  protected handleDocumentChange(newDoc: Document): void {
    // Sync body classes from main window so CSS rules match immediately
    if (newDoc !== document) {
      for (const cls of document.body.classList) {
        if (
          cls.startsWith('dynamic-views-') ||
          cls === 'css-settings-manager'
        ) {
          newDoc.body.classList.add(cls);
        }
      }
    }
    // Rebind style observer to new document's body
    this.bindStyleObserver();

    this.teardownObservers();

    // A ResizeObserver constructed in the previous window stops delivering
    // silently, so the fade is rebuilt from the new document on the next render.
    this.teardownEmbedScrollFade();

    // Rebind keydown listener to the new document (was on old document)
    this.keyboardNav?.reattach();
    this.selectionScoping?.reattach();

    // Force processDataUpdate to fall through to a full render, which recreates
    // observers in the new window context. Without this the renderHash early
    // return prevents observer recreation — Grid loses infinite scroll and card
    // resize detection, Masonry keeps stale inline positions from the old width.
    this.renderState.lastRenderHash = '';
  }

  /** Show end-of-content indicator when all items are displayed (standalone .base files only) */
  protected showEndIndicator(): void {
    if (this.isEmbedded) return;
    // Guard against disconnected container (RAF callback after view destroyed)
    if (!this.containerEl?.isConnected) return;
    // Avoid duplicates
    if (this.containerEl.querySelector('.dynamic-views-end-indicator')) return;
    this.containerEl.createDiv('dynamic-views-end-indicator');
  }

  /** Read settings and normalize property names in place — downstream code uses pre-normalized values. */
  protected readNormalizedSettings(
    templateOverrides?: Partial<ViewDefaults>
  ): ResolvedSettings {
    const settings = readBasesSettings(
      this.config,
      this.plugin.persistenceManager.getPluginSettings(),
      this.viewKind,
      this.staleConfigFallback(),
      templateOverrides
    );
    const reverseMap = buildDisplayToSyntaxMap(this.config, this.allProperties);
    const displayNameMap = buildSyntaxToDisplayMap(
      this.config,
      this.allProperties
    );
    normalizeSettingsPropertyNames(
      this.app,
      settings,
      reverseMap,
      displayNameMap
    );
    // Smart timestamps reach the title and subtitle here, not at the many
    // getSortMethod call sites in each view: this is the single place either
    // view builds a ResolvedSettings, so everything downstream — card data,
    // title resolution, the rendered-elsewhere exclusion set — reads a value
    // that is already effective, and the swapped row matches the exclusion
    // instead of duplicating the title. After normalizeSettingsPropertyNames,
    // never before: the name-form comparison must run on the normalised value.
    // Resolved as a PAIR: substituting either alone can land it on the property
    // the other already holds, printing one date twice. Role de-duplication does
    // not catch that — it runs on the stored values, before this.
    const sortMethod = getSortMethod(this.config);
    const swapped = smartTimestampForTitlePair(
      settings.titleProperty,
      settings.subtitleProperty,
      sortMethod,
      settings
    );
    settings.titleProperty = swapped.titleProperty;
    settings.subtitleProperty = swapped.subtitleProperty;
    return settings;
  }

  /** Record a completed render's settings. The only writer of the pair — an unpaired assignment would silently restore the cross-view leak staleConfigFallback exists to prevent. */
  protected recordRenderedSettings(settings: ResolvedSettings): void {
    this.lastRenderedSettings = settings;
    this.lastRenderedViewId = this.viewId;
    this.lastRenderedConfig = this.config;
  }

  /** Previous settings to hand `readBasesSettings` as its stale-config fallback, or undefined when the last render belonged to a different view.
   *  The fallback exists because Obsidian fires duplicate `onDataUpdated()` calls whose config reads come back empty, and `getValidEnum` cannot tell those from a view that legitimately omits the key. Switching views inside one base reuses this instance and swaps `config` to a different view, so its omitted keys must resolve to their defaults instead of inheriting the view just left — otherwise a thumbnail view opened after a backdrop view keeps rendering backdrops until the base is reopened. */
  protected staleConfigFallback(): ResolvedSettings | undefined {
    // Both keys, because neither alone covers every view: `viewId` is null for an embedded base (cleanUpBaseFile resolves the HOST note and bails), so two views of one embed would compare null to null and inherit each other's settings. The config object is swapped per view and its identity is stable across repeat updates within a view — measured across direct duplicate calls, config.set round trips and body-class changes — so it discriminates where the id cannot.
    if (
      this.lastRenderedViewId !== this.viewId ||
      this.lastRenderedConfig !== this.config
    )
      return undefined;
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
