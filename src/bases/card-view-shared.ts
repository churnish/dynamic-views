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
  hasGroupBy,
  serializeGroupKey,
  handleTemplateToggle,
  normalizeEmbeddedHeightConfig,
  setGroupHeadingCollapsed,
  setupStyleSettingsObserver,
  UNDEFINED_GROUP_KEY_SENTINEL,
} from './utils';
import { setupStickyHeaderObserver } from './sticky-header';
import {
  createEmbedScrollFade,
  type EmbedScrollFadeController,
} from '../core/embed-scroll-fade';
import { isMountEstimateProfile } from '../core/virtual-scroll';
import { resetPersistentWidthCache } from '../core/property-measure';
import { readBasesSettings } from '../core/settings-schema';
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

/** Namespace for embed UI-state keys, kept clear of the `{hash}-{viewName}` ids cleanUpBaseFile mints. */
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
   *  class on both. An embed skips the end indicator and the sticky group
   *  header observer; it alone gets the edge fade, the `embeddedHeight` config
   *  repair, and a UI-state key that falls back to the host note. */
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
  protected stickyHeaders: ReturnType<typeof setupStickyHeaderObserver> | null =
    null;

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
   * A standalone view keys off the `{hash}-{viewName}` id cleanUpBaseFile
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
   * id's first dash is base36, so it never contains a colon.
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

  /** Rebuild the sticky header observer over every non-collapsed group heading
   *  under `root`. Skipped in embeds, where headings are not sticky: the
   *  observer would only toggle a .stuck class no rule there consumes. */
  protected rebuildStickyHeaders(root: HTMLElement): void {
    this.stickyHeaders?.disconnect();
    this.stickyHeaders = null;
    if (this.isEmbedded) return;
    const headers = setupStickyHeaderObserver(this.scrollEl);
    this.stickyHeaders = headers;
    root
      .querySelectorAll<HTMLElement>('.bases-group-heading:not(.is-collapsed)')
      .forEach((h) => headers.observe(h));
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
    this.disconnectStyleObserver = setupStyleSettingsObserver(() => {
      resetPersistentWidthCache(); // Invalidate persistent width cache on settings change
      this.onDataUpdated();
    }, this.containerEl);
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
