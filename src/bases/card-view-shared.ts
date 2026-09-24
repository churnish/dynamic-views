/**
 * Behavior the Grid and Masonry card views share.
 *
 * Owns everything both views do the same way: the resize settle pass that re-anchors the focused or topmost card, the Style Settings observer binding and the poster re-clip it drives, the `.base` cleanup pass, ordering-change detection, settings reading, the embed scroll fade, template toggling, group collapse bookkeeping, full screen wiring, the end indicator, the empty state and hidden-render reveal, and ephemeral scroll intake.
 *
 * The layout engines, virtual scrolling and card rendering stay in the subclasses, which differ substantially.
 */

import { BasesView } from 'obsidian';
import {
  FullScreenController,
  createFullScreenController,
} from './full-screen';
import {
  cleanUpBaseFile,
  getSortMethod,
  hasGroupBy,
  serializeGroupKey,
  setGroupHeadingCollapsed,
  setupStyleSettingsObserver,
  UNDEFINED_GROUP_KEY_SENTINEL,
} from './utils';
import { getConfigBaseFile, isUninitializedViewConfig } from './base-file';
import { recordConfigEmbedded } from './view-context';
import { loadGroupFolds, saveGroupFolds } from '../core/group-fold-store';
import { getCardSpacing } from '../utils/style-settings';
import { newViewOverrides } from '../constants';
import { getOwnerWindow } from '../utils/owner-window';
import { showNotice } from '../utils/notice';
import { sanitizeString } from '../utils/sanitize';
import { watchUserScrollIntent } from '../core/user-scroll-intent';
import {
  createEmbedScrollFade,
  type EmbedScrollFadeController,
} from '../core/embed-scroll-fade';
import {
  isMountEstimateProfile,
  type VirtualItem,
} from '../core/virtual-scroll';
import { resetPersistentWidthCache } from '../core/property-measure';
import { clipPosterStaticOverflowBatch } from '../core/poster';
import {
  readBasesSettings,
  claimTextRoles,
  extractBasesTemplate,
} from '../core/settings-schema';
import { smartTimestampForTitlePair } from '../core/data-transform';
import { normalizeSettingsPropertyNames } from '../core/property-display';
import { buildPropertyNameMaps } from '../core/property-mapping';
import type { SelectionScoping } from '../core/text-selection';
import type DynamicViews from '../../main';
import { PENDING_DELETE_FOCUS_TTL_MS } from '../core/constants';
import { CONTENT_HIDDEN_CLASS } from '../core/content-visibility';
import {
  resolveEmptiedGroupSuccessor,
  revealIfClipped,
  setKeyboardNavActive,
} from '../core/keyboard-nav';
import type {
  AnchorScrollState,
  LegacyScrollState,
  PendingDeleteFocus,
  RenderState,
  ResolvedSettings,
  ScrollRestoreState,
  ViewDefaults,
  ViewKind,
} from '../types';

/** Ceiling on the settle poll, so a layout that never stops cannot spin a rAF
 *  loop forever. Reached only pathologically — a resize settles in a few frames. */
const RESIZE_SETTLE_MAX_FRAMES = 120;

/** Container class for a render that displayed no cards. styles/_container.scss releases the container's min-height under it, so an embed with no results collapses instead of holding an empty box. */
const EMPTY_VIEW_CLASS = 'dynamic-views-empty';

/** The container variable a CSS-only text preview line change writes — diffed around applyCssOnlySettings by readTextPreviewLines. */
const TEXT_PREVIEW_LINES_VAR = '--dynamic-views-text-preview-lines';

/** Cooldown after each isTemplate transition (ms) — see handleTemplateToggle's own doc comment for why it exists. */
const TEMPLATE_TOGGLE_COOLDOWN_MS = 3000;

export abstract class CardViewShared extends BasesView {
  /** Which view registration this instance is — passed to settings/template
   *  helpers that key off the view type. */
  protected abstract readonly viewKind: ViewKind;

  // Assigned by each subclass constructor: scrollEl is supplied by Bases and
  // containerEl is created inside it, both before any shared member runs.
  protected scrollEl: HTMLElement;
  protected containerEl: HTMLElement;
  /** Whether this view sits inside a `.bases-embed` wrapper — both the
   *  `![[file.base]]` form and the ```base code block, since core sets that
   *  class on both. An embed skips the end indicator, and it alone gets the edge
   *  fade. */
  protected isEmbedded: boolean;

  /** Resolves from registry each time — survives hot-reload / plugin re-enable */
  protected get plugin(): DynamicViews {
    return this.app.plugins.plugins['dynamic-views'] as DynamicViews;
  }

  protected collapsedGroups: Set<string> = new Set();
  private collapsedGroupsLoaded = false;
  /** The view name the in-memory folds were loaded for — undefined until the first load. */
  private collapsedGroupsViewName: string | undefined = undefined;
  /** A render was skipped because the pane was collapsed; the reveal replays it. */
  protected pendingHiddenRender = false;
  /** One-shot reveal watch for a hidden render skipped before any container observer existed — see armHiddenRenderReveal. */
  private hiddenRenderRevealObserver: ResizeObserver | null = null;
  /** View name the last COMPLETED cleanUpBaseFile pass ran for. Cleanup runs on the first render of each view name this instance has served — a view switch within one base reuses the instance and swaps config, and a view added to an open base is seeded only because this is name-keyed rather than a boolean. Keeping it to that cadence is what stops vault.process() racing Obsidian's debounced config writes. */
  protected cleanedUpForViewName: string | undefined = undefined;
  /** The cleanup pass currently in flight, and the view name it was started for. Null between passes. */
  private cleanUpPass: Promise<void> | null = null;
  private cleanUpPassViewName: string | undefined = undefined;
  /** Settings the last completed render resolved, and the config identifying the view they were resolved for. Written only by recordRenderedSettings so they can never drift apart. */
  protected lastRenderedSettings: ResolvedSettings | null = null;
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

  /** Whether handleTemplateToggle has run its first-call reset of a stale toggle. */
  private templateInitialized = false;
  /** Pending cooldown after an isTemplate transition, or null outside one. Timers must be main-window timers, so the handle is always a number. */
  private templateCooldownTimer: number | null = null;

  protected currentDoc: Document = document;
  protected disconnectStyleObserver: (() => void) | null = null;
  protected keyboardNav: { cleanup: () => void; reattach: () => void } | null =
    null;
  protected selectionScoping: SelectionScoping | null = null;
  protected embedScrollFade: EmbedScrollFadeController | null = null;

  /** Cancel pending RAFs and timeouts, disconnect observers, and clear the
   *  window reference. Per-view — the observer and RAF sets differ. */
  protected abstract teardownObservers(): void;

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
   * Start the `.base` YAML cleanup pass for this view name, unless it has
   * already run.
   *
   * Nothing the render does after this point reads the file: folds come from
   * localStorage, settings from `this.config`, and Obsidian re-reads the file
   * through its own watcher either way. So the pass runs unawaited — awaiting
   * it put a `.base` disk round trip in front of every first render, which on
   * iOS is a Capacitor bridge hop.
   *
   * An embed takes the same pass, and one `![[file.base]]` line yields several
   * live instances — preview, hidden Live Preview editor, sometimes a detached
   * one — so the first render costs one `vault.process` round trip per instance.
   * All but one are read-only no-ops on the serialized adapter queue, and the
   * latch keeps even that to a one-off per view name.
   */
  protected cleanUpForView(viewName: string | undefined): void {
    // An unnamed view has nothing to gain and a write to lose: cleanUpBaseFile gates seeding and stamping on the name, and the latch below keys off it too, so the pass would rewrite the file on every single update without ever latching.
    if (!viewName) return;
    // A ```base code block has no file for cleanUpBaseFile to open — its first line already rejects a null file, so skip the round trip into it entirely.
    if (!getConfigBaseFile(this.config)) return;
    if (this.cleanedUpForViewName !== viewName) {
      this.startCleanUpPass(viewName);
    }
  }

  /**
   * Start one cleanup pass for this view name, unless one is already running
   * for it.
   *
   * The dedup is what the render no longer awaiting the pass costs: updates
   * arrive in bursts, and without it every update inside one round trip would
   * queue its own `vault.process`, serializing a read-modify-write cycle each
   * against Obsidian's own debounced config write.
   */
  private startCleanUpPass(viewName: string): void {
    if (this.cleanUpPass && this.cleanUpPassViewName === viewName) return;
    const pass = this.runCleanUpPass(viewName).finally(() => {
      // Only while it is still the current pass — a view switch mid-flight starts a second one, which owns the field from then on.
      if (this.cleanUpPass === pass) {
        this.cleanUpPass = null;
        this.cleanUpPassViewName = undefined;
      }
    });
    this.cleanUpPass = pass;
    this.cleanUpPassViewName = viewName;
  }

  /**
   * Hand `cleanUpBaseFile` the `.base` file the config is saved into, never the
   * owning leaf's file.
   *
   * For an embed the leaf's file is the HOST note, which `cleanUpBaseFile`
   * rejects at its extension check — so a view only ever rendered inside a note
   * was never initialized at all, and re-resolved its template on every render
   * while refusing to hold a cleared title.
   *
   * A ```base code block resolves to null, which that same first line rejects,
   * so the code-block guard comes free.
   */
  private async runCleanUpPass(viewName: string): Promise<void> {
    try {
      const result = await cleanUpBaseFile(
        this.app,
        getConfigBaseFile(this.config),
        (viewType) =>
          this.plugin.persistenceManager.getSettingsTemplate(viewType),
        viewName
      );
      // Latch only on a pass that actually processed THIS view. The callerViewName guard returns the file unchanged from inside vault.process, so cleanUpBaseFile still returns a Map — an empty one, which is truthy.
      // A view is also absent from the Map while it is still typed `table` on disk, since the type filter skips it. Both windows last up to the 2s save debounce and must be retried on the next update.
      if (result?.has(viewName)) this.cleanedUpForViewName = viewName;
    } catch (error) {
      // No caller awaits this pass any more, so a throw would reach the console as an unhandled rejection instead. The latch stays unset, which is already the retry path.
      console.error('Dynamic Views: .base cleanup pass failed', error);
    }
  }

  /**
   * Whether this view still needs its title seed and template stamp, read from
   * the in-memory config rather than from the `.base` file.
   *
   * Asking the file instead costs a visible flash. A view added through
   * Obsidian's own Add view is created as `type: table` — the default layout,
   * which the user then changes to Grid or Masonry — and that change reaches
   * disk only after Obsidian's save
   * debounce, like any other config edit. Until it lands the file still reads
   * `table`, so `cleanUpBaseFile`'s type filter skips the view. Measured on that
   * path: 2058ms with no title, during which `file.name` holds no title role and
   * renders as an ordinary property row instead.
   */
  protected isUninitializedView(): boolean {
    return isUninitializedViewConfig(this.config);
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

  // #region Delete restore
  /** All virtual items this render mounted or scheduled, in data order.
   *  Declared here rather than per-subclass: both views populate it the same
   *  way, and the delete-restore methods below need to read it. */
  protected virtualItems: VirtualItem[] = [];
  /** `virtualItems` indexed by group key — same shape in both views. */
  protected virtualItemsByGroup = new Map<string | undefined, VirtualItem[]>();

  /** The card a delete is in flight for. Consumed by that delete's own render,
   *  which moves the ring to whichever card takes its place. */
  protected pendingDeleteFocus: PendingDeleteFocus | null = null;
  protected pendingDeleteExpiry: number | undefined;

  /** This group's successor to the deleted card, by whichever rule the view
   *  uses — Grid by entry order, Masonry by nearest x/y. Only called when
   *  `candidates` is non-empty; an emptied group falls through to
   *  `resolveEmptiedGroupSuccessor` instead. */
  protected abstract resolveInGroupSuccessor(
    candidates: readonly VirtualItem[],
    pending: PendingDeleteFocus
  ): number | null;

  /** The element `setKeyboardNavActive` and the roving-tabindex system key
   *  off — Grid's card feed, Masonry's masonry container. */
  protected abstract getKeyboardNavContainer(): HTMLElement | null;

  /** Mount a specific virtual item by index — for keyboard nav to an
   *  unmounted card, and for the delete restore's successor below.
   *  View-specific: Grid and Masonry mount into different containers and
   *  post-mount differently. */
  protected abstract mountVirtualItemByIndex(index: number): HTMLElement | null;

  protected clearPendingDeleteFocus(): void {
    this.pendingDeleteFocus = null;
    window.clearTimeout(this.pendingDeleteExpiry);
    this.pendingDeleteExpiry = undefined;
  }

  /** Remember where a card being deleted sat, or forget an abandoned delete.
   *
   *  Runs synchronously before the deletion prompt, so no render can have
   *  intervened and the lookup cannot miss in practice. */
  protected recordPendingDeleteFocus(path: string | null): void {
    if (path === null) {
      this.clearPendingDeleteFocus();
      return;
    }
    const item = this.virtualItems.find((v) => v.cardData.path === path);
    if (!item) return;
    const { below, above } = this.adjacentGroupKeys(item.groupKey);
    this.pendingDeleteFocus = {
      path,
      index: item.index,
      groupKey: item.groupKey,
      groupsBelow: below,
      groupsAbove: above,
      // Raw, group-local coordinates: cachedGroupOffsets is stale at the render
      // tail, so candidates and origin can only be compared in this space.
      x: item.x,
      y: item.y,
      scrollTop: this.scrollEl.scrollTop,
    };
  }

  /** Arm the record's own expiry once the file is actually gone.
   *
   *  A timer rather than a render decision: promptForDeletion resolves ~50ms
   *  BEFORE the view's data loses the path, so a render landing in that window
   *  sees "settled, path present" and would discard the record the delete's own
   *  render needs — which the plugin's 250ms trailing timer makes routine on
   *  chained deletes. */
  protected expirePendingDeleteFocus(path: string): void {
    const record = this.pendingDeleteFocus;
    if (record?.path !== path) return;
    const win = getOwnerWindow(this.containerEl);
    win.clearTimeout(this.pendingDeleteExpiry);
    this.pendingDeleteExpiry = win.setTimeout(() => {
      if (this.pendingDeleteFocus === record) this.pendingDeleteFocus = null;
      this.pendingDeleteExpiry = undefined;
    }, PENDING_DELETE_FOCUS_TTL_MS);
  }

  /** Move the ring to the card that takes a deleted card's place — this
   *  group's successor via `resolveInGroupSuccessor`, or, when the delete
   *  emptied the group, the nearest neighboring group's edge card — without
   *  animating anything.
   *
   *  Called from the render tail, where every item is mounted and measured
   *  (in Masonry, positions are also already written synchronously, so x/y
   *  are valid there). */
  protected restoreFocusAfterDelete(pending: PendingDeleteFocus): void {
    // Belt and braces: with the resets above gated off, restoreAfterRender() has
    // already put the pane back here. No clamping of our own — the browser clamps
    // a bare write against the current scrollHeight, and again on any later shrink.
    this.scrollEl.scrollTop = pending.scrollTop;
    const candidates = this.virtualItemsByGroup.get(pending.groupKey);
    const groupIndices = (key: string | undefined): number[] =>
      this.virtualItemsByGroup.get(key)?.map((item) => item.index) ?? [];
    const successor = candidates?.length
      ? this.resolveInGroupSuccessor(candidates, pending)
      : resolveEmptiedGroupSuccessor(
          pending.groupsBelow.map(groupIndices),
          pending.groupsAbove.map(groupIndices)
        );
    if (successor === null) return;
    // Cheap defence only: at a delete's render tail every item is mounted and
    // nothing is content-hidden, so neither line has work to do today.
    const el = this.mountVirtualItemByIndex(successor);
    if (!el) return;
    el.classList.remove(CONTENT_HIDDEN_CLASS);
    // Activate BEFORE focusing. A script focus() matches :focus-visible in this
    // Chromium, so handleFocusin would otherwise activate first — on the animated
    // path — and this call would then early-return on active === wasActive with
    // the fade already running.
    setKeyboardNavActive(this.getKeyboardNavContainer(), true, {
      animate: false,
    });
    el.focus({ preventScroll: true });
    // Any successor can land off screen: the card before a group's deleted last
    // card sits a row up, Masonry's nearest card may reach past the pane in
    // another column, and a neighboring group's card can lie beyond it. One
    // that is fully visible — which includes every card that slid into the
    // deleted slot — stays put; revealIfClipped aligns any other by position.
    revealIfClipped(el);
    // focusState.cardIndex is left alone: the card's own focus listener reports
    // the same index through onFocusChange.
  }
  // #endregion Delete restore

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

  /** Disposer for the in-flight settle's user-scroll-intent watch, or null
   *  between settles — see scheduleResizeSettle and teardownResizeSettle. */
  private resizeSettleIntentDispose: (() => void) | null = null;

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
    // Held across frames: the poll runs every frame of the burst, and a container-wide attribute query per frame is wasted while the same element is still mounted. A remount or card replacement disconnects it, which is what triggers the re-query.
    let anchorEl: HTMLElement | null = null;
    const measure = (): number | null => {
      if (!anchorEl?.isConnected) {
        anchorEl =
          this.containerEl?.querySelector<HTMLElement>(
            `.card[data-path="${CSS.escape(settlingPath)}"]`
          ) ?? null;
      }
      if (!anchorEl) return null;
      return (
        anchorEl.getBoundingClientRect().top -
        this.scrollEl.getBoundingClientRect().top -
        getCardSpacing(this.containerEl)
      );
    };
    const poll = () => {
      this.resizeSettleRafId = null;
      const release = () => {
        this.settleAnchorPath = null;
        // Reached from inside the frame this poll's own id already fired for, so there is no pending frame left to cancel — only the watch to drop.
        this.resizeSettleIntentDispose?.();
        this.resizeSettleIntentDispose = null;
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
    // A genuine user scroll must win over this pass instantly — the scroll event
    // itself can't tell the two apart, since this pass's own scrollTop writes
    // fire it too, so input events are the only signal (see user-scroll-intent.ts).
    // One watch per burst, covering every frame until the poll above releases it.
    this.resizeSettleIntentDispose = watchUserScrollIntent(
      this.scrollEl,
      () => {
        if (this.resizeSettleRafId !== null) {
          win.cancelAnimationFrame(this.resizeSettleRafId);
          this.resizeSettleRafId = null;
        }
        this.settleAnchorPath = null;
        this.resizeSettleIntentDispose = null;
      }
    );
    this.resizeSettleRafId = win.requestAnimationFrame(poll);
  }

  /** Cancel an in-flight settle's pending frame and drop its scroll-intent watch.
   *  Neither grid-view.ts nor masonry-view.ts otherwise tears down
   *  resizeSettleRafId, so without this call from each view's onunload a settle
   *  caught mid-poll at view close would leak the watch's listeners past the
   *  view's lifetime. */
  protected teardownResizeSettle(): void {
    if (this.resizeSettleRafId !== null) {
      getOwnerWindow(this.containerEl).cancelAnimationFrame(
        this.resizeSettleRafId
      );
      this.resizeSettleRafId = null;
    }
    this.settleAnchorPath = null;
    this.resizeSettleIntentDispose?.();
    this.resizeSettleIntentDispose = null;
  }

  /** Recalculate totalEntries excluding collapsed groups. Called on
   *  collapse/expand and during the data update pass to keep the end
   *  indicator and infinite scroll in sync with visible card count. */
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

    // Persist collapse state (in-memory state is authoritative)
    this.persistGroupFolds();

    return wasCollapsed;
  }

  /**
   * Load collapsed groups from the per-device store on the first render, and again whenever the view name changes.
   *
   * In between, the in-memory Set is authoritative (toggleGroupCollapse persists changes). Reloading on every onDataUpdated is unsafe: style-settings triggers onDataUpdated with stale persistence or wrong-file lookups, wiping the in-memory state.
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
    this.renderState.lastRenderHash = '';
    this.onDataUpdated();
  }

  /** Unfold all groups — called by command palette */
  public unfoldAllGroups(): void {
    this.collapsedGroups.clear();
    this.persistGroupFolds();
    this.onDataUpdated();
  }

  /**
   * One-shot template snapshot — saves current settings as defaults for new views. On first render, resets stale toggles from previous sessions or duplicated files. User toggles OFF→ON to re-save. No auto-update between saves.
   *
   * A 3s cooldown after each transition prevents phantom flicker from Bases' debounced config writes racing with file-watcher-triggered config reloads.
   *
   * Called from onDataUpdated() since Obsidian calls that for config changes.
   */
  protected handleTemplateToggle(): void {
    // A code block has no `.base` file to key the settings-panel row on, so getBasesViewOptions hides it there — but a stale `isTemplate: true` left in the block's YAML would still reach here on every render. Bail before the one-shot reset below re-serializes the block for no reason.
    if (!getConfigBaseFile(this.config)) return;

    const isTemplate = this.config.get('isTemplate') === true;

    // First call: reset stale toggles from previous sessions or duplicated files. Start cooldown to suppress phantom re-fires from the debounced-write/file-reload race.
    if (!this.templateInitialized) {
      this.templateInitialized = true;
      if (isTemplate) {
        this.config.set('isTemplate', null);
        this.templateCooldownTimer = window.setTimeout(() => {
          this.templateCooldownTimer = null;
        }, TEMPLATE_TOGGLE_COOLDOWN_MS);
      }
      return;
    }

    // Only act when the toggle is ON
    if (!isTemplate) return;

    // One-shot: immediately reset (transient action, not persistent state)
    this.config.set('isTemplate', null);

    // During cooldown, skip — phantom re-fires from debounced-write/file-reload race
    if (this.templateCooldownTimer !== null) return;

    this.templateCooldownTimer = window.setTimeout(() => {
      this.templateCooldownTimer = null;
    }, TEMPLATE_TOGGLE_COOLDOWN_MS);

    const extracted = extractBasesTemplate(this.config, this.viewKind);
    void this.plugin.persistenceManager
      .setSettingsTemplate(this.viewKind, extracted)
      .catch((error) =>
        console.error('Dynamic Views: settings template save failed', error)
      );
    const label = this.viewKind === 'grid' ? 'Grid' : 'Masonry';
    showNotice(
      `Saved as default settings for new ${label} views. Enable again to update.`
    );
  }

  /** Cancel a pending template cooldown, so its timer cannot outlive the view. Called from each view's onunload. */
  protected teardownTemplateCooldown(): void {
    if (this.templateCooldownTimer !== null) {
      window.clearTimeout(this.templateCooldownTimer);
      this.templateCooldownTimer = null;
    }
  }

  /**
   * Leave the settings schema the one thing it cannot see for itself.
   *
   * The schema is handed no element, so it cannot tell an embedded view from a standalone one. Called from the top of `onDataUpdated`, not from the render: a view whose render is throttled or yields no cards still has a toolbar that can open the settings panel.
   */
  protected recordEmbedContext(): void {
    recordConfigEmbedded(this.config, this.isEmbedded);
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
      () => this.reclipPostersForTextMetrics()
    );
  }

  /**
   * Subscribe the poster re-clip to Obsidian-level font and theme changes.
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
        this.reclipPostersForTextMetrics();
      })
    );
  }

  /**
   * Re-clip the container's poster cards after a change that moves title or
   * subtitle text metrics without changing card DOM.
   *
   * The interface font reaches `.card-title` through
   * `var(--dynamic-views-title-font, inherit)`, so a theme switch re-metrics the
   * text with no body class change, no plugin stylesheet mutation and no card
   * resize unless the line count changed — nothing else would re-clip.
   */
  protected reclipPostersForTextMetrics(): void {
    this.runPosterReclipPass();
    // Once more when the fonts settle. `css-change` fires synchronously on the
    // settings write, but a @font-face file loads after it, and the reflow that
    // follows changes text metrics without changing card dimensions — so no card
    // observer fires and the clip stays computed against the fallback face.
    void this.containerEl?.ownerDocument.fonts?.ready.then(() => {
      this.runPosterReclipPass();
    });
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
   * The container observer is what normally replays pendingHiddenRender, but the full render that the hidden bail skipped is what creates it — so a view whose FIRST update landed hidden, like a base inside a collapsed callout, had nothing reading the flag and stayed blank after the reveal.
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
    // Same for the reveal watch: the update that follows every document change re-arms it from the new window if the pane is still hidden.
    this.teardownHiddenRenderReveal();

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

  /** Mark whether the render just completed displayed any card. Written by every full render, so the class also clears the moment results return. */
  protected syncEmptyState(isEmpty: boolean): void {
    this.containerEl.toggleClass(EMPTY_VIEW_CLASS, isEmpty);
  }

  /** The container's inline text preview line count, diffed around applyCssOnlySettings so the per-paragraph clamp — a walk over every text preview in the view — runs only when that count actually moved. Read off inline style, as applyCssOnlySettings writes it there, so no layout flush is forced. */
  protected readTextPreviewLines(): string {
    return this.containerEl.style.getPropertyValue(TEXT_PREVIEW_LINES_VAR);
  }

  /**
   * Settings a genuinely new view renders with before its YAML carries them, or undefined for an existing view — whose choices are already in the YAML and must not be overridden by the template.
   *
   * The title seed rides along: cleanUpBaseFile writes it to disk, but Obsidian re-points this.config only on a later onDataUpdated, so without it a new view paints titleless and then re-renders titled. Template spread last — a template that names a title must win over the seed.
   */
  protected newViewTemplateOverrides(
    isNewView: boolean
  ): Partial<ViewDefaults> | undefined {
    if (!isNewView) return undefined;
    return newViewOverrides(
      this.plugin.persistenceManager.getSettingsTemplate(this.viewKind)
    );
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
    // Smart timestamps reach the title and subtitle here, not at the many
    // getSortMethod call sites in each view: this is the single place either
    // view builds a ResolvedSettings, so everything downstream — card data,
    // title resolution, the rendered-elsewhere exclusion set — reads a value
    // that is already effective, and the swapped row matches the exclusion
    // instead of duplicating the title. After normalizeSettingsPropertyNames,
    // never before: the name-form comparison must run on the normalised value.
    // Resolved as a PAIR: substituting either alone can land it on the property
    // the other already holds, printing one date twice. Role de-duplication does
    // not catch that — it runs before the swap, not after it.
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

  /** Record a completed render's settings, paired with the config they came from — an unpaired assignment would silently restore the cross-view leak staleConfigFallback exists to prevent. */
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
