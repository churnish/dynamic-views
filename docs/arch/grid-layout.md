---
title: Grid layout system
description: CSS Grid column layout for card views. Render pipeline, guard system, virtual scrolling, committed-row lock mount ordering, the scroll pin that holds the view still while rows resize, and group folds racing the loads in progress.
author: 🤖 Generated with Claude Code
updated: 2026-12-02
---
# Grid layout system

See also: [`odkb/ios-webkit-quirks.md`](https://github.com/churnish/odkb/blob/main/ios-webkit-quirks.md), [`odkb/electron-css-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-css-quirks.md)

The grid layout system renders cards in a CSS Grid-based equal-height column layout using imperative DOM manipulation with virtual scrolling — cards mount into per-item slots that become sized placeholders while unmounted.

## Files

### Shared

| File                               | Role                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------- |
| `src/bases/shared-renderer.ts`   | Shared card rendering (normalized `CardData`), used by both backends.                                        |
| `src/bases/change-detection.ts`  | Shared render-pipeline change detection (`computeRenderHashes`, `detectEntryChanges`, `commitMtimes`, `scheduleLateConfigRechecks`, `applyCustomClasses`). |
| `src/core/constants.ts`        | Tuning constants (`MAX_BATCH_SIZE`, `PANE_MULTIPLIER`, `ROWS_PER_COLUMN`, throttle intervals).               |
| `src/core/keyboard-nav/`       | DOM-based arrow navigation and hover-to-keyboard focus transfer.                                             |
| `src/core/scroll-gradient.ts`  | Horizontal scroll gradients for property rows.                                                               |
| `src/core/virtual-scroll.ts`   | `VirtualItem` interface, `measureScalableHeight()`, `estimateUnmountedHeight()`, and the direction and fill-order helpers shared with Masonry (`nextScrollDirection()`, `isEdgeJumpScroll()`, `orderFillCandidates()`). |
| `src/core/data-transform.ts` | Normalizes Bases entries → `CardData` (`basesEntryToCardData`, `transformBasesEntries`).                      |
| `src/core/settings-schema.ts`| Reads and resolves Bases view settings (`readBasesSettings`, `getBasesViewOptions`).                         |
| `src/core/scroll-preservation.ts` | Scroll position save/restore across re-renders.                                                         |
| `src/core/text-preview-dom.ts` | DOM updates for card text previews + per-paragraph clamping.                                               |
| `src/utils/card-spacing.ts` | Card gap CSS variable reading with cache.                                                |
| `src/core/property-mapping.ts`       | Property name normalization (display-name ↔ syntax-name maps).                                               |
| `styles/_grid-masonry-shared.scss` | Shared card views CSS: container queries, view padding, groups, card foundation, content-visibility.      |
| `styles/_grid-view.scss`         | Grid-specific CSS — CSS Grid columns, subgrid groups, card sizing.                                           |

### Bases

| File                           | Role                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `src/bases/grid-view.ts`       | View class — orchestrates rendering, resize, infinite scroll, group collapse.   |
| `src/bases/scroll-pin.ts`      | `captureScrollPin()`, `scrollPinDrift()` and `scrollerAnchors()`, the native scroll anchoring test behind the [scroll pin](#6b-scroll-pin). |
| `src/bases/shared-renderer.ts` | `CardHandle` interface, `renderCard()` method, image-load callback integration. |
| `src/bases/utils.ts`           | Sort, group processing, content loading, context menus. |

## Core data structures

### ContentCache (`src/types.ts`)

Shared cache objects for deduplicating async content loading across renders and batch appends.

| Field          | Type                           | Purpose                                                       |
| -------------- | ------------------------------ | ------------------------------------------------------------- |
| `textPreviews` | `WeakMap<TFile, string>`       | Cached text preview content per file.                         |
| `images`       | `WeakMap<TFile, ImageOutcome>` | Cached image outcome per file: its URLs, or a color, icon, text or html stand-in. |

### RenderState (`src/types.ts`)

Tracks render versioning and change detection hashes to skip no-op re-renders.

| Field                            | Type                      | Purpose                                                     |
| -------------------------------- | ------------------------- | ----------------------------------------------------------- |
| `version`                        | `number`                  | Incremented by every update past the guards and by every batch. A surgical expand still loading bails when it moved, which only an update can do: no batch starts during an expand's load. The full render's post-await check reads it too, but nothing can move it then: updates wait and no batch starts. |
| `abortController`                | `AbortController \| null` | A fresh one per update. Nothing cancels a content load: the signal only tells a full render at its post-await check that it was stopped, which only unload does. |
| `fullRenderPending`              | `boolean`                 | Up from a full render's hash claim until its content load returns and the tail begins drawing, or the render stops. An update arriving meanwhile waits (`pendingDataUpdate`), a heading toggle only flips the fold state and queues one, and `checkAndLoadMore()` starts no batch. See [Render guard system](#render-guard-system). |
| `lastRenderHash`                 | `string`                  | Hash of settings + sort + group order + display settings + Property color tokens + formulas + shuffle state. Carries no entry data or fold set. `''` forces a full render (`invalidateRender()`). |
| `lastSettingsHash`               | `string \| null`          | Hash of resolved settings (detects settings changes).       |
| `lastPropertySetHash`            | `string \| null`          | Sorted property names hash (detects property set changes).  |
| `lastSettingsHashExcludingOrder` | `string \| null`          | Settings hash without the property list (gates the content cache drop, the batch reset and the formula-result comparison). |
| `lastRenderHashExcludingOrder`   | `string \| null`          | Render hash without the property order (detects reorder-only). Null after `invalidateRender()`. |
| `lastFormulasKey`                | `string \| null`          | Formula definitions of the last full render (a change drops the content caches and refuses the in-place and reorder paths). |
| `lastDrawnFolds`                 | `Set<string> \| null`     | The fold set the cards show, claimed whole by the reorder fast path and by the full render, which claims it again as its tail begins drawing, and one group at a time (`claimDrawnFoldSet()`) by a surgical collapse, a finished expand, or an expand that left its cards to the batches below a group the render budget cut short. A mismatch with `collapsedGroups` (`sameFoldSet()`) sends the update to the full render. |
| `lastMtimes`                     | `Map<string, number>`     | File modification times (detects content-only changes).     |

### Shared state interfaces (`src/types.ts`)

| Interface              | Fields                                               | Purpose                                                   |
| ---------------------- | ---------------------------------------------------- | --------------------------------------------------------- |
| `LastGroupState`       | `key: string \| undefined`, `container: HTMLElement \| null` | Tracks last-used group container for batch append.        |
| `ScrollThrottleState`  | `listener: (() => void) \| null`, `timeoutId: number \| null` | Infinite scroll throttle bookkeeping.                    |
| `SortState`            | `isShuffled: boolean`, `order: TFile[]`, `lastMethod: string \| null` | Shuffle/sort persistence state, held by `CardViewShared` for both views. `order` is written only through the `shuffledOrder` setter, which bumps `shuffleGeneration` for the render hash. |
| `CardNavMemory`        | `lastFocusedPath: string \| null`, `hoveredCard: HTMLElement \| null` | The note a card last took focus on, which keeps the tab stop while it shows in the pane, and which card holds hover intent, held by `CardViewShared` as `cardNavMemory`. See [keyboard-nav.md](keyboard-nav.md#cardnavmemory). |

### Key maps and collections on `DynamicViewsGridView`

- **`collapsedGroups: Set<string>`** — Persisted group collapse state. Keyed by serialized group key (or `UNDEFINED_GROUP_KEY_SENTINEL` for ungrouped). Loaded once from the per-device group fold store ([group-fold-store.ts](../../src/core/group-fold-store.ts)) on first render; in-memory Set is authoritative thereafter.
- **`contentCache: ContentCache`** — Shared text preview and image cache. Cleared on a settings change beyond the property list; selectively cleared on content-only updates.

### Grid-specific state fields

| Field                    | Type                                      | Purpose                                                                                                       |
| ------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `virtualItemCount`         | `number`                                  | Cards currently visible (infinite scroll progress).                                                           |
| `previousVirtualItemCount` | `number`                                  | Count from last batch render (for incremental append).                                                        |
| `isLoading`              | `boolean`                                 | Guard: batch append in progress.                                                                              |
| `lastColumnCount`        | `number`                                  | Last computed column count (skip no-op CSS updates).                                                          |
| `isUpdatingColumns`      | `boolean`                                 | Guard: prevents reentrant ResizeObserver calls.                                                               |
| `lastObservedWidth`      | `number`                                  | Last container width (0 = tab switch detection).                                                              |
| `resizeRafId`            | `number \| null`                          | Double-RAF debounce tracking ID.                                                                              |
| `hasBatchAppended`       | `boolean`                                 | Flag: has infinite scroll appended items (end indicator logic).                                               |
| `virtualItems`           | `VirtualItem[]`                           | All cards as virtual items — mounted (`.el` set) or unmounted (placeholder in DOM).                           |
| `virtualItemsByGroup`    | `Map<string \| undefined, VirtualItem[]>` | Group-keyed lookup for collapse/expand.                                                                       |
| `virtualItemByPath`      | `Map<string, VirtualItem>`                | Path-keyed lookup for content updates.                                                                        |
| `groupContainers`        | `Map<string \| undefined, HTMLElement>`   | Group key → group container element. On `CardViewShared`, shared with Masonry.                                |
| `placeholderEls`         | `Map<VirtualItem, HTMLElement>`           | Unmounted item → its slot, sized as a placeholder.                                                            |
| `cachedGroupOffsets`     | `Map<string \| undefined, number>`        | Each group container's offset from the top of the scroll content, which lifts an item's group-local `y` for virtual scroll, the scroll anchors and pin, and keyboard navigation. Refreshed only when `groupOffsetsDirty` is set. On `CardViewShared`, shared with Masonry. |
| `groupOffsetsDirty`      | `boolean`                                 | Dirty flag guarding `updateCachedGroupOffsets()` — scroll-only frames skip `getBoundingClientRect`. Both on `CardViewShared`, shared with Masonry. |
| `hasUserScrolled`        | `boolean`                                 | Mount-all-then-cull: virtual scrolling activates on first user scroll.                                        |
| `compensatedScrollTop`   | `number \| null`                          | Where the last compensating `scrollTop` write landed, until the scroll listener takes its echo. On `CardViewShared`, shared with Masonry — see [Compensating writes](#compensating-writes). |
| `scrollPinDepth`         | `number`                                  | How many `withScrollPin()` passes are running. A nested pass neither captures nor corrects, and `remeasureMountedCards()` skips its model correction while it is above 0. |
| `isLayoutBusy`           | `boolean`                                 | Concurrency guard during batch append, resize reflow, group expand.                                           |
| `virtualScrollRafId`     | `number \| null`                          | RAF ID for `syncVirtualScroll` debounce.                                                                      |
| `cardResizeObserver`     | `ResizeObserver \| null`                  | Observes mounted cards for height changes (image load, text reflow).                                          |
| `cardResizeRafId`        | `number \| null`                          | RAF ID for `remeasureMountedCards` debounce.                                                                  |
| `cardResizeDirty`        | `boolean`                                 | Dirty flag — defers ResizeObserver events during mount window, guaranteed follow-up remeasure.                |
| `cardVerticalPadding`    | `number \| null`                          | Cached vertical padding (top + bottom) of a card element. Computed once from `getComputedStyle` on first measured card, reset on full re-render. Used to subtract padding when setting `contain-intrinsic-height` for content-visibility hidden cards. |
| `mountRemeasureTimeout`  | `ReturnType<typeof setTimeout> \| null`   | Delay for deferred passes after mount (`MOUNT_REMEASURE_MS`).                                                 |
| `newlyMountedEls`        | `HTMLElement[]`                           | Accumulator for cards needing deferred measurement passes.                                                    |
| `lastMeasuredCardWidth`  | `number`                                  | Card width at last full measurement — detects column-change need.                                             |
| `resizeObserver`         | `ResizeObserver \| null`                  | Container ResizeObserver for column recalculation.                                                            |
| `observerWindow`         | `(Window & typeof globalThis) \| null`    | Window reference for popout-safe observer construction.                                                       |
| `cardContainerRef`       | `{ current: HTMLElement \| null }`        | Ref box for the card feed, which is also the keyboard-nav container. On `CardViewShared`, shared with Masonry, written by `bindKeyboardNavContainer()`. |
| `scrollPreservation`     | `ScrollPreservation \| null`              | Scroll position save/restore manager.                                                                         |
| `currentDoc`             | `Document`                                | Current document reference for popout-safe DOM operations.                                                    |
| `updateLayoutRef`        | `{ current: (() => void) \| null }`       | Ref box for the renderer's layout requests (an image load or failure, a returned picture's `'picture-unpark'`). Set to `scheduleRowEqualize()`. |
| `lastDataUpdateTime`     | `{ value: number }`                       | Ref box for throttle timestamp tracking. On `CardViewShared`, shared with Masonry. Zeroed by every replay. |
| `pendingDataUpdate`      | `boolean`                                 | An update arrived while a batch held `isLoading` or a full render was pending, or a heading was toggled while either of those or a surgical expand was loading; `consumePendingDataUpdate()` replays it when the batch or the expand settles, or once the render has drawn. On `CardViewShared`, shared with Masonry. |
| `trailingUpdate`         | `{ timeoutId, callback }`                 | Trailing edge throttle state for data updates.                                                                |
| `committedRow`           | `{ groupKey, rowStart, reverse } \| null` | Currently locked row for Phase 1 committed-row lock. Cleared on completion, column change, or jump. |
| `hasCommittedAnyRow`     | `boolean`                                 | First row commit flag — distinguishes cold start from continuous scroll in Step 3.                   |
| `jumpPending`            | `boolean`                                 | Active during jump cold fill. Cleared when all visible rows mounted — transitions to directional.    |
| `scrollingDown`          | `boolean`                                 | Current scroll direction (after 50px accumulator threshold). Controls Step 3 row selection.          |
| `scrollDirectionAccum`   | `number`                                  | Signed delta accumulator with direction-change reset. Filters trackpad micro-reversals.              |
| `lastSyncScrollTop`      | `number`                                  | ScrollTop at last sync — velocity + delta computation. On `CardViewShared`, shared with Masonry.    |
| `lastSyncTime`           | `number`                                  | Timestamp at last sync — velocity computation.                                                      |
| `frameMountCount`        | `number`                                  | Per-frame mount accumulator across recursive sync calls. Reset at top-level entry.                   |
| `scrollIdleSyncId`       | `ReturnType<typeof setTimeout> \| null`   | Scroll-idle fallback sync timer — guarantees final sync after velocity gate blocks recovery.         |

## Render pipeline

### 1. Initial render

`onDataUpdated()` → `queueMicrotask()` → `processDataUpdate()`

1. `applyCssOnlySettings()` — set CSS variables (`textPreviewLines`, `titleLines`, `imageRatio`, `imageSize`) and CSS classes (`imageDisplayMode`, `imageFit`) directly on container. Bypasses throttle for instant feedback.
2. Read settings with stale-config fallback (`lastRenderedSettings`), normalize property names. (For the full resolution chain, stale config guards, and sparse storage, see [settings-resolution.md](settings-resolution.md).)
3. Apply per-view CSS classes and variables (`applyViewContainerStyles`).
4. Compute `renderHash` via `computeRenderHashes()` (`change-detection.ts`) — settings + display settings + Property color tokens + sort + group order + formulas + shuffle + properties, no entry data. The fold set is compared beside it rather than hashed (`sameFoldSet()` against `lastDrawnFolds`), since a surgical fold is drawn without a full render. Entry churn is detected by `detectEntryChanges()` alone, and recorded by `commitMtimes()` (order or path set changed) or `applyMovedMtimes()` (only mtimes moved) in the same module. See [config-reactivity.md](config-reactivity.md).
5. **Skip if hash unchanged and the fold set drawn** — restore column CSS variable (may be lost on tab switch), restore scroll position, return early. Schedule delayed re-checks at 100/250/500ms (`scheduleLateConfigRechecks()`) to catch late Obsidian config updates.
6. Check fast paths (see §2, §3 below). Steps 5 and 6 are one decision, `chooseRenderPath()` (`change-detection.ts`), which returns `skip`, `in-place`, `reorder` or `full`; each path's body stays in the view.
7. **Full render**:
   - Clear content cache if a setting beyond the property list changed (`settingsHashExcludingOrder`). Reset `virtualItemCount` if batches were appended. A reorder or a property shown or hidden keeps both.
   - Calculate column count: `max(minColumns, floor((containerWidth + gap) / (cardSize + gap)))`. Set `--dynamic-views-grid-columns` CSS variable.
   - Process groups with shuffle logic. Collect visible entries up to `virtualItemCount`, skipping collapsed groups.
   - Load text previews and images (async). `renderState.fullRenderPending` is up from the hash claim before the load until the tail begins drawing, so an update arriving during the load waits for this render (see [Render guard system](#render-guard-system)). Nothing cancels the load: the render stops after it only when unload aborted `abortController`.
   - Reload until every entry the tail draws is loaded: a heading toggled during the load only flips the fold state, so each pass collects again from the live `collapsedGroups` and loads only the entries no earlier pass loaded. The first pass always awaits; the loop ends on a collection that found nothing new, in the same task as the tail. See [Folds racing loads](#folds-racing-loads).
   - First in the tail: lower `fullRenderPending`, then claim the live fold set again (`lastDrawnFolds`), which toggles during the load may have moved since the hash claim.
   - Preserve container height (`--dynamic-views-preserve-height`) to prevent scroll reset during DOM wipe.
   - Clear container, render group sections with headers and cards.
   - Post-insert measurement passes (see §Post-insert measurement passes).
   - Setup virtual scrolling: create `VirtualItem` for each card, `rebuildGroupIndex()`, `measureAllCardPositions()`, `updateCachedGroupOffsets()`, `setupCardResizeObserver()`. Cards start fully mounted; `syncVirtualScroll` activates on first user scroll.
   - Setup infinite scroll (scroll listener).
   - Setup ResizeObserver (double-RAF debounce for column recalculation).
   - Restore scroll position, remove height preservation, then record where the pane landed (`ScrollPreservation.recordCurrentPosition()`): the saved position otherwise follows a scroll a frame later, and an update replayed in the same task that takes the early return or the reorder fast path would restore the pre-render position.
   - `finally`: lower `fullRenderPending` (an abort or a throw leaves before the tail does) and, unless unload aborted the render, replay an update that waited (`consumePendingDataUpdate()`). A render that throws past its claim un-claims its own hash first, so the replay renders in full.

### 2. Content update fast path (`updateCardsInPlace`)

Triggered when file **content** changed (mtime differs) or a shown formula result moved with no edit, while file paths and settings are unchanged.

**Detection** (`chooseRenderPath()` returns `in-place`):

1. `changedPaths.size > 0` — at least one file has a new mtime, or a shown formula result that moved (`addFormulaResultChanges()`).
2. `renderHash === lastRenderHash` — no other change shares the update: a forced full render (`invalidateRender()`), a shuffle, a display setting or a group order change takes the full render even with a note edit in it. `!settingsChanged` and `!formulasChanged` are checked too.
3. `sameFoldSet(collapsedGroups, lastDrawnFolds)` — the fold set is the one drawn. A fold drawn surgically is claimed, so the edit after it stays on this path; one changed without being drawn takes the full render.
4. `changedCardsKeepGroups()` — every changed card in the loaded window still belongs to the groups it is drawn in. The flat order follows the sort alone, so a note edited into another group under a sort that ignores the group-by property passes the order check below and would stay under its old heading.
5. `orderUnchanged` — entry order matches previous render, which implies `pathsUnchanged`. Uses `lastMtimes` Map insertion order (preserved across renders) compared element-wise against current `allEntries`. When Bases re-sorts by any property, the order differs and the fast path is skipped, triggering a full re-render that places cards at their correct positions.

**Execution**:

1. The changed files' cached text previews and images were already dropped by `processDataUpdate()` (`dropCachedContentFor()`), before any render path, since a full render reads the same caches.
2. Load fresh text previews and images for changed entries.
3. For each changed path: find fresh `BasesEntry` from `changedEntries` (pre-filtered to changed paths), rebuild `CardData` via `basesEntryToCardData()`, and write the fresh entry and `CardData` onto every `VirtualItem` of the path, mounted or not.
4. Call `updateCardContent()` on each card element — updates title, subtitle, properties, text preview and URL button DOM in-place, then re-derives the structural classes.
5. **No relayout needed** — CSS Grid auto-adjusts row heights when content changes.

#### Image change detection

When `hasImageChanged(oldCard, newCard)` returns `true`, the card cannot be surgically updated — the image DOM subtree (cover wrapper, multi-image cover, aspect ratio, fade-in) is too complex. Instead:

1. Clean up old card: `handle.cleanup()`, `abortCardRerenderControllers(cardEl)`, unobserve from ResizeObserver, remove element.
2. Re-render card at correct DOM position, update VirtualItem element reference, observe with ResizeObserver.
3. Insert new card at same DOM position with height-lock. Immediate passes: `syncResponsiveClasses`, `setHoverScaleForCards`
4. Deferred passes via `scheduleMountRemeasure`: `initializeScrollGradientsForCards`, `initializeTextPreviewClampForCards`, then release height lock

When image is unchanged, `updateCardContent()` handles title, subtitle, properties, text preview, and URL button (`updateUrlButton`) surgically, then re-derives the structural classes (`syncStructuralClasses`).

**Guard**: `changedPaths.size === 0` on the `renderHash` early return prevents content-only changes (mtime changed, paths/settings unchanged) from being skipped.

### 3. Property reorder fast path (`updatePropertyOrder`)

Triggered when only property **order** changed (not the set of properties, not any other render input).

**Detection** (`chooseRenderPath()` returns `reorder`):

1. `settingsChanged` — settings hash differs from last render.
2. `propertySetUnchanged` — sorted property names hash unchanged (same properties, different order).
3. `!settings.invertPairingForProperty` — pairing is position-dependent; reorder changes row count.
4. `renderHashExcludingOrder === last` — every render hash input except the property order, `titleProperty` and `subtitleProperty` included, and of the order which rows sit above the title and above the text preview (`titleSplitKey()`), so a move across either takes the full render (see [config-reactivity.md](config-reactivity.md#renderhashexcludingorder)). A display setting, Property color, shuffle or group order change processed in the same update as a reorder fails it and takes the full render, since this path redraws property rows alone and then claims `renderHash`. So does a forced full render: `invalidateRender()` clears the stored value.
5. `sameFoldSet(collapsedGroups, lastDrawnFolds)` — a fold set not drawn rides in no render hash, so it is compared on its own.
6. `orderUnchanged && changedPaths.size === 0` — no file additions, removals, modifications or reorders. The order, not just the path set: this path keeps the cards where they are, and `commitMtimes()` has already recorded a new entry order.

**Execution**:

1. For each `VirtualItem` (including unmounted): rebuild `CardData` via `basesEntryToCardData()` (preserves cached `textPreview`/`imageUrl`). Update properties DOM only for mounted cards (`if (item.el)`).
2. Update properties DOM in-place (`rerenderProperties()`) — title and subtitle are left untouched — then re-derive the card's structural classes (`resyncCardStructure()`), since the rebuild destroys the row carrying the URL clearance mark.
3. Reinitialize scroll gradients (property widths may have changed).
4. Restore scroll position.

**Grid vs. masonry difference**: Both `updatePropertyOrder()` implementations re-render properties only — title and subtitle are left untouched by either. Grid iterates all mounted cards (unmounted cards get fresh data on next mount).

### 4. Batch append (infinite scroll)

`appendBatch(totalEntries)` — triggered by scroll or initial load.

1. Collect only **new** entries (from `previousVirtualItemCount` to `virtualItemCount`), skipping collapsed groups. The fold set is read once per batch (`foldedAtBatch`), as Masonry's `batchGroups` reads it: a toggle during the load is left to the update it queues, so a live read after the load would draw a group whose entries the batch never loaded.
2. `isLoading` is already `true` (set by `checkAndLoadMore` before calling `appendBatch`).
3. Load content for new entries only (cache-hit no-op for already-loaded).
4. Render new cards into existing or new group containers. Handle group boundaries — create new group section with header when group key changes, unless the group's container is still on the page holding no items: a group unfolded while a group above was cut short keeps the empty container its folded section drew, and the batch fills it under that heading. A collapsed group gets its section and folded heading (`ensureFoldedGroupSection()`) once the window has drawn every unfolded entry above it, unless the full render's tail or an earlier batch drew one: the tail stops at the first unfolded group past its budget, so a collapsed group below that one has no heading until a batch reaches it.
5. Create `VirtualItem` for each new card during rendering. Observe with `cardResizeObserver`.
6. Update `previousVirtualItemCount` to captured `currCount`.
7. Post-insert measurement passes scoped to new cards only (see §Post-insert measurement passes).
8. `rebuildGroupIndex()` to update indices. Measure new card positions. `updateCachedGroupOffsets()`. If virtual scrolling active (`hasUserScrolled`), cull items outside viewport. `isLayoutBusy` guard prevents `syncVirtualScroll` during append.
9. Show end indicator if all items displayed (`showEndIndicatorIfComplete()`).
10. `finally` block: clear `isLoading` and replay an update that waited (`consumePendingDataUpdate()`). Then, if render version unchanged (batch not aborted) and nothing was replayed, chain `checkAndLoadMore(totalEntries)` to load subsequent batches if still near bottom. A replay ends the chain: it runs a microtask late, so a batch started in this task would draw against the old fold set or result (a card drawn twice or one skipped, in both views), and the replayed path resumes the chain with its own fill check.

`checkAndLoadMore(totalEntries)` — viewport fill check with these entry points:

1. **Scroll listener** — throttled, leading + trailing.
2. **Post-batch chain** — at end of `appendBatch`, version-guarded, and skipped when the batch's settle replayed an update.
3. **Post-height-preservation removal** — after `dynamic-views-height-preserved` class is removed. The preserved height inflates `scrollHeight`, masking underfill from the initial `setupInfiniteScroll` call.
4. **renderHash early-exit** — when `processDataUpdate` exits early (no data/settings change). Catches CSS-only setting changes. An update arriving while a batch holds `isLoading` or a full render is pending sets `pendingDataUpdate` and replays after; a replay ends the batch chain (entry point 2), and every path the replay can take ends in a fill check of its own, which resumes it.
5. **In-place and reorder path ends** — at the end of `processDataUpdate()`'s `in-place` and `reorder` arms, so a replay taking either resumes a chain it ended.
6. **Expand's end** — `requestFillCheck()` in `expandGroup()`'s `finally`, when no replay is queued: the fill check its load held back.
7. **Post-card-remeasure** — at end of `remeasureMountedCards()`. Catches CSS-only setting changes (e.g., `textPreviewLines`) that shrink cards without triggering a full re-render.

Guards:

1. Reads `lastRenderedSettings` — returns early if unavailable.
2. Skip if `isLoading`, a surgical expand is loading (`isExpandLoading()`) or `virtualItemCount >= totalEntries`. The expand draws into the window a batch would move, and its end runs this check.
3. Skip while `renderState.fullRenderPending`: a batch bumps the version the pending full render checks after its load, so that render would never draw. Every entry point above is gated by it; the render's own tail lowers the flag before entry point 3, so its fill check runs.
4. Calculates `distanceFromBottom`; skips if `>= clientHeight × PANE_MULTIPLIER`.
5. When both `scrollHeight` and `clientHeight` are 0 (hidden tab): `0 < 0` is false — safe no-op.

Calls `getBatchSize(settings)` — returns `columns × ROWS_PER_COLUMN`, capped at `MAX_BATCH_SIZE`. Returns `MAX_BATCH_SIZE` as fallback when container width is 0. Advances `virtualItemCount` and calls `appendBatch`.

### 5. Resize

`ResizeObserver` → double-RAF debounce → `updateColumns()`

**Normal resize** (double-RAF debounce):

1. Read container width from `entries[0].contentRect.width`.
2. Skip if width is 0 (hidden/collapsed).
3. Schedule `requestAnimationFrame` → `requestAnimationFrame` → `updateColumns()`.
4. `updateColumns()`:
   - Calculate new column count: `max(minColumns, floor((width + gap) / (cardSize + gap)))`.
   - Only update if column count changed.
   - Set `--dynamic-views-grid-columns` CSS variable, then force layout (`void containerEl.offsetHeight`) so everything below measures at the new column count.
   - No intermediate scroll restore — the forced layout lets the browser's own `overflow-anchor` hold the topmost card, and the anchor-based restore later in the same task is authoritative.
   - Re-initialize scroll gradients and responsive classes (card widths changed).
5. Guard: `isUpdatingColumns` flag prevents reentrant calls.

**Tab switch fast path** (width 0→positive):

1. Skip double-RAF debounce — calculate columns immediately.
2. Prevents single-column flash on tab activation.

**Key difference from masonry**: When column count changes, `updateColumns()` does mount-viewport-then-cull — all of it in ONE synchronous task, with no frame boundary between the column change and the remeasure. A deferred remeasure painted one frame of the new column count against old item heights, placeholder heights, group offsets and scroll anchor (measured at 1106px of anchor displacement in a popout, every time):

- CSS variable update, then a forced layout so the new column count is applied before anything measures.
- Phase 1: Refresh `cachedGroupOffsets`, unmount content-hidden cards (can't measure at new width), mount unmounted items in viewport + buffer range.
- Phase 2: Remeasure all mounted card heights at new width. Estimate unmounted item heights.
- Phase 3: `recomputeYPositions()`, update placeholder heights, refresh `cachedGroupOffsets`, cull items outside viewport.
- After Phase 3 completes and `isLayoutBusy` is released, `syncVirtualScroll()` runs to reapply content-hidden tiers at the new positions.

`isLayoutBusy` guard prevents concurrent operations. Resize without column count change runs `syncResponsiveClasses` and `initializeScrollGradients` in a RAF (card widths may change within the same column count). No CSS variable update or height measurement needed.

**Text preview re-clamp** (`scheduleResizeReclamp()`): every visible width change (against `lastNonZeroObservedWidth`, so a tab return at its old width arms nothing) re-arms a `GRID_RESIZE_RECLAMP_MS` (200ms) timer, which runs `reclampResizedTextPreviews()` (`SharedCardRenderer`) over the mounted cards whose width moved since their paragraphs were last measured. The card size observer re-clamps only on a stack change, and a width change that keeps stacking moves line breaks too. A timer of its own, because neither `updateColumns()` path runs once per resize: the same-count pass runs once per width change a drag delivers (48 runs over a 950ms, 48-step popout drag, two to three frames apart), and the column-change pass runs at each column count a drag crosses. Cards with no clamp yet, such as a mount awaiting its remeasure, are skipped, and the card observer remeasures the rows a re-clamp resizes. See [property-layout.md](property-layout.md#who-writes-compact-mode).

### 6. Virtual scrolling

`syncVirtualScroll()` — RAF-throttled scroll handler that mounts/unmounts cards based on scroll position.

**Lifecycle: mount-all-then-cull**

1. Initial render creates all cards as mounted `VirtualItem` objects.
2. `measureAllCardPositions()` captures each card's `offsetTop`, `offsetLeft`, width, and height.
3. `measureScalableHeight()` splits height into scalable (cover) and fixed (text, properties) portions.
4. Virtual scrolling activates on first user scroll (`hasUserScrolled` flag).
5. `syncVirtualScroll()` unmounts far off-screen cards → their slots become placeholders.

**Mount/unmount cycle**:

- **Unmount** (`unmountVirtualItem`): The card handle is cleaned up, its in-flight renders aborted and the ResizeObserver unobserved while the card still sits in its slot, so the roving tab stop hands off to the next slot's card without walking the placeholder slots above. Then the slot takes the placeholder class and the measured height, and the card, its only child, is removed.
- **Mount** (`mountVirtualItem`): `renderCard()` renders into the slot, or into the measure lane on WebKit and is then appended into the slot; dropping the placeholder class makes the slot box-less, so the card takes its grid cell. Card mounts with height-lock: explicit `style.height` + `.dynamic-views-height-locked` class to prevent row reflow during deferred passes. A slot's card insert or removal has no later sibling to invalidate, so scroll-time mount/unmount never schedules Chromium's container-wide sibling invalidation walk that a `div + div`-style rule (Style Settings ships one) would otherwise trigger.
- **Height-lock release** (`onMountRemeasure`): After `MOUNT_REMEASURE_MS` delay, removes the height lock from newly mounted cards first, so the deferred passes (responsive classes, hover scale, scroll gradients, text clamp, poster clip) see natural card height, then updates stored heights if changed — all inside one [scroll pin](#6b-scroll-pin). Responsive classes and hover scale also run immediately during mount (no height impact).

**Scroll sync**:

1. Scheduled via `requestAnimationFrame` (skip-if-pending debounce). Each sync calls `updateCachedGroupOffsets()` before the mount/unmount pass, but the method early-returns when `groupOffsetsDirty` is `false` — scroll-only frames reuse cached offsets without `getBoundingClientRect`. Layout-changing operations (resize, batch append, group collapse/expand, initial render) set `groupOffsetsDirty = true` before calling `updateCachedGroupOffsets()`, which clears the flag after reading geometry. A `force` parameter bypasses the dirty check (currently unused, exists as a safety valve).
2. Calculates three-tier zone boundaries from `scrollTop` and `paneHeight` (see zone geometry diagram in content-hidden tier below).
3. For each item: mount if in visible zone and unmounted, apply content-hidden if in hidden zone and mounted (desktop only), unmount if beyond hidden zone.
4. Uses `estimateUnmountedHeight()` for unmounted items — split proportional scaling (cover scales linearly with width, text content scales as √(width ratio) to approximate text-wrapping). `fixedHeight` is width-dependent (text wraps less at wider widths) — scaled by `sqrt(measuredAtWidth / cardWidth)` to approximate text-wrapping behavior. The result is rounded to a whole pixel — see [Whole pixels](#whole-pixels).

**Card resize handling**:

- `cardResizeObserver` watches mounted cards for height changes.
- During mount window (`mountRemeasureTimeout` active), sets `cardResizeDirty` flag instead of processing immediately.
- After mount window completes, processes dirty flag with guaranteed remeasure.
- Outside mount window: RAF-debounced `remeasureMountedCards()` updates stored heights and placeholder heights, recomputes y positions. Who corrects `scrollTop` for the resize depends on the engine and the path — see [Scroll pin](#6b-scroll-pin).

**No content-visibility on mobile**: mobile skips the content-hidden tier, as Masonry does, enforced by the `!Platform.isMobile` guard in `syncVirtualScroll`. WebKit enters infinite reflow loops with IO-toggled `content-visibility: hidden` (see `ios-webkit-quirks.md`), and on Android the tier added frames over 33ms during flicks with no visible gain (Pixel 8a, 2026-11-27). Desktop uses `content-visibility: hidden` in the content-hidden tier (see below).

### Content-hidden tier (non-WebKit)

Grid uses a three-tier virtual scrolling system on non-WebKit platforms (gated by `!Platform.isIosApp`):

1. **Mount zone** (viewport ± 1× paneHeight): Cards fully mounted and rendered.
2. **Content-hidden zone** (between 1× and `HIDDEN_BUFFER_MULTIPLIER`× paneHeight): Mounted cards get `content-hidden` class + inline `contain-intrinsic-height` matching `item.height`. Rendering suppressed but DOM preserved — restoring visibility is a class removal, avoiding full `renderCard()` + 4 deferred measurement passes.
3. **Unmount zone** (beyond `HIDDEN_BUFFER_MULTIPLIER`× paneHeight): Full unmount — their slots become placeholders.

**Zone geometry** — all boundaries proportional to `paneHeight` (P = scroll container's `clientHeight`):

```
─── hiddenTop ───────     scrollTop - 2×P
│  CONTENT-HIDDEN   │     1×P band
─── visibleTop ─────     scrollTop - 1×P
│  MOUNT BUFFER     │     1×P
├── viewport top ───┤     scrollTop
│  VIEWPORT         │     1×P
├── viewport bot ───┤     scrollTop + P
│  MOUNT BUFFER     │     1×P
─── visibleBottom ──     scrollTop + 2×P
│  CONTENT-HIDDEN   │     1×P band
─── hiddenBottom ───     scrollTop + 3×P
```

Constants: `HIDDEN_BUFFER_MULTIPLIER = 2` (`src/core/constants.ts`), `CONTENT_HIDDEN_CLASS` (`src/core/content-visibility.ts`).

**Transition rules**:

- **Scrolling away**: visible → content-hidden → unmounted.
- **Scrolling toward**: unmounted items stay unmounted until they enter the visible zone. Mounting just to apply content-hidden wastes the mount cost.
- **Content-hidden → visible**: `CardViewShared.unhideCard()` removes the `content-hidden` class + `contain-intrinsic-height` inline style and queues the passes the card skipped while hidden, which `catchUpResponsiveClasses()` and `catchUpRevealedPasses()` run once per sync: the responsive classes, then the text preview clamp, the scroll gradients and the poster clip. No mount cost — same DOM elements reused.
- **Clamp catch-up**: a clamp pass skips a content-hidden card, and `collectPreviews()` (`text-preview-dom.ts`) records one whose preview holds paragraphs (`markStaleTextPreviewClamp()`), clearing the record when a pass visits the card visible. The reveal clamps a recorded card first, ahead of the gradients and the poster clip, since the clamp rewrites a poster's paragraph budget, which the clip reads.

**Implementation details**:

- Content-hidden cards get `content-hidden` CSS class + `contain-intrinsic-height: ${item.height}px` inline style. `contain-intrinsic-height` uses `item.height` (stretched row height from `recomputeYPositions`). With CSS Grid's `align-items: stretch`, all cards in a row share the same `item.height`, so `contain-intrinsic-height` preserves row geometry when rendering is suppressed.
- **Column count change**: content-hidden cards are unmounted before Phase 1 measurement in `updateColumns` — their suppressed rendering prevents accurate height measurement at the new width. Cheaper than stripping the class (which forces synchronous render).
- **Keyboard navigation**: `CardViewShared.unhideFocusTarget()`, which arrow navigation receives as its `unhide` input, runs the same un-hide and catch-up on one card before focusing it.

**CSS**:

- Shared desktop rule: `.dynamic-views .card.content-hidden { content-visibility: hidden; contain-intrinsic-height: auto 300px; }` — inline style overrides the fallback `300px`.

Mobile skips the content-hidden tier entirely, enforced by the `!Platform.isMobile` guard in `syncVirtualScroll`: WebKit enters infinite reflow loops with IO-toggled `content-visibility: hidden` (see `ios-webkit-quirks.md`), and on Android the tier cost flick smoothness for no visible gain. Only desktop gets the full three-tier system.

### 6a. Mount ordering (committed-row lock)

Phase 1 of `syncVirtualScroll()` controls which cards mount each frame. The committed-row lock ensures rows complete atomically — no partial rows (blank cards within a visible row).

**Core idea**: Track a row identity (`groupKey` + `rowStartIndex`). Once any card from a row starts mounting, lock to that row until complete. When unlocked, pick the next row based on scroll context. Within a row, iterate left-to-right, or right-to-left while the view moves up (see [Row selection](#row-selection-step-3) for cold start).

#### Algorithm (3-step loop)

The loop runs up to `GRID_ROW_BUDGET` (2) iterations per frame. Each iteration mounts one complete row:

```
for rowPass < GRID_ROW_BUDGET:
  Step 1: Validate — does committedRow still have unmounted items in mount zone?
           If not, clear committedRow.
  Step 2: Mount — if committedRow set, mount its items via mountRowRange().
  Step 3: Select — if no committedRow, scan all groups for best unmounted row.
           Commit to it and mount via mountRowRange().
  Early exit: if nothing mounted this pass, break.
```

`mountRowRange(groupItems, rowStart, rowEnd, offset, reverse, ...)` iterates the row range, mounts unmounted items inside the mount zone, up to `columns` per call. Returns `{ mounted, mountedNew }`.

#### Row selection (Step 3)

Two modes based on scroll context:

| Mode | Trigger | Selection | Within-row direction |
|---|---|---|---|
| Cold start | `!hasCommittedAnyRow` (first open), `jumpPending` (scrollbar jump) or `isEdgeJump()` (edge jump) | Visible rows topmost-first, then buffer by center proximity. After an upward non-edge jump (`coldReverse`), visible rows bottommost-first. | Left-to-right. Reverse for rows entirely above viewport (`rowBottom <= scrollTop`), and for every row after an upward non-edge jump. |
| Continuous | Normal scroll after first row commits | Topmost unmounted for scroll-down, bottommost for scroll-up | Left-to-right for scroll-down, right-to-left for scroll-up |

Cold start covers first view open (zero mounted cards), scrollbar jumps and edge jumps:

- **Topmost-first**: First opens, downward jumps and edge jumps fill the landing screen top to bottom, left to right.
- **Bottommost-first**: An upward non-edge jump (scrollbar click, fast drag step) fills it bottom to top, right to left, like any upward scroll. The jump sets `scrollingDown` from its own delta, and `coldReverse` reads it while `jumpPending` holds.
- **Edge jump**: A landing within 1px of the top or bottom edge that either follows an edge key (Home/End, ⌘↑/⌘↓) within `EDGE_KEY_FILL_MS`, or — on WebKit only — ends a scroll session no user input started. The second case is how a status-bar tap arrives on iPhone and iPad: no DOM event marks it. `isEdgeJumpScroll()` (`src/core/virtual-scroll.ts`) decides the timing and `CardViewShared.isEdgeJump()` adds the edge check. Once a landing counts, `isEdgeJump()` keeps returning true until the pane leaves that edge: a landing fill that outlasts `EDGE_KEY_FILL_MS` (a slow device, or the TEMP DEBUG slow mount) otherwise flipped to reverse partway through.
- **Why input-less is WebKit-only**: A desktop scrollbar thumb drag delivers one `pointerdown` and then no `pointermove` until `pointerup`, so a drag that pauses past `SCROLL_IDLE_SYNC_MS` and resumes would look input-less.
- **Input that starts a session**: A wheel, touch, pointer press or step key (Page Up/Down, Space, an arrow) no more than `SCROLL_INPUT_LEAD_MS` before the session's first scroll, or during it.

#### Direction tracking

Scroll direction uses a signed accumulator with `DIRECTION_ACCUM_THRESHOLD` (50px) hysteresis:

```
if scrollDelta opposes the accumulator's sign: reset accumulator to 0
scrollDirectionAccum += scrollDelta
if |accumulator| > 50px: scrollingDown = its sign, clamp accumulator to ±50
```

Filters trackpad micro-reversals (19-39px) during deceleration that would flip row selection order momentarily. Mice (discrete ticks) have no momentum — accumulator is irrelevant, direction flips correctly.

- **Shared helper**: The accumulator is `nextScrollDirection()` (`src/core/virtual-scroll.ts`), which Masonry uses too.
- **Programmatic writes are not movement**: Every compensating `scrollTop` write resyncs `lastSyncScrollTop` to where it landed — through `noteCompensatingWrite()` for Grid's scroll pin, Grid's `remeasureMountedCards()` and Masonry's `remeasureAndReposition()`, and directly for Masonry's resize restore. Otherwise the sync that follows reads the write as a scroll delta: a -53px compensation right after a +12000px jump down flipped the rest of the landing fill to reverse.

#### Velocity gate

Suppresses Step 3 (new row selection) during rapid scroll (`velocity > HIGH_VELOCITY_THRESHOLD` = 4000 px/s). Step 2 (finish committed row) still runs. Prevents mounting at transient intermediate positions during scrollbar drags and trackpad flicks.

**Jump carve-out**: `isJump = highVelocity && |scrollDelta| > paneHeight`. Scrollbar click-to-position jumps ARE the final position (single discrete event), so they bypass the velocity gate. Fast flicks have high velocity but `|scrollDelta| ≤ paneHeight` — stay gated.

**Recovery**: Velocity gate blocks both Step 3 AND `budgetExhausted` reschedule. When scroll stops, no more events fire. The scroll-idle fallback (`SCROLL_IDLE_SYNC_MS` = 150ms debounced `scheduleVirtualScrollSync`) guarantees a final sync. At that point `velocity = 0` (same scrollTop, dt > 150ms), so all gates pass.

#### Jump lifecycle

```
Jump detected (|scrollDelta| > paneHeight, highVelocity)
  → jumpPending = true
  → committedRow = null (pre-jump row irrelevant)
  → scrollingDown = scrollDelta > 0
  → scrollDirectionAccum = 0

Cold start fills visible rows (jumpPending active):
  topmost-first after a jump down or an edge jump,
  bottommost-first, right to left after any other jump up

All visible rows mounted
  → jumpPending = false
  → Transitions to continuous directional fill for buffer rows
```

#### Frame mount cap

`frameMountCount` tracks total mounts across recursive `syncVirtualScroll` calls (sync → `onMountRemeasure` → `remeasureMountedCards` → recursive sync). Reset to 0 at top-level entry (`!this.isMountRemeasuring`). Cap = `GRID_ROW_BUDGET × lastColumnCount`. Prevents recursive cascade from mounting 60+ cards in a single frame on wide panes. `budgetExhausted` reschedule handles the remainder in subsequent frames.

#### State fields

| Field | Type | Purpose |
|---|---|---|
| `committedRow` | `{ groupKey, rowStart, reverse } \| null` | Currently locked row. Cleared on completion, column change, jump. |
| `hasCommittedAnyRow` | `boolean` | Set on first row commit. Reset on `resetVirtualState()`. Distinguishes cold start from continuous. |
| `jumpPending` | `boolean` | Active during jump cold fill. Cleared when all visible rows mounted. |
| `scrollingDown` | `boolean` | Current scroll direction (after accumulator threshold). Controls Step 3 row selection. |
| `scrollDirectionAccum` | `number` | Signed accumulator filtering micro-reversals. Clamped to ±`DIRECTION_ACCUM_THRESHOLD`. |
| `lastSyncScrollTop` | `number` | ScrollTop at last sync — computes velocity and delta. Resynced after a compensating `scrollTop` write. On `CardViewShared`, shared with Masonry. |
| `lastSyncTime` | `number` | Timestamp at last sync — computes velocity. |
| `frameMountCount` | `number` | Per-frame mount accumulator across recursive sync calls. |
| `scrollIdleSyncId` | `timeout \| null` | Scroll-idle fallback sync timer. |
| `edgeKeyAt` | `number` | When Home/End or ⌘↑/⌘↓ was last pressed in the view's document. On `CardViewShared`, shared with Masonry. |
| `scrollInputAt` | `number` | When a wheel, touch, pointer press or step key last reached the view. On `CardViewShared`, shared with Masonry. |
| `scrollSessionAt` | `number` | When the current scroll session began: the first scroll after `SCROLL_IDLE_SYNC_MS` without one, stamped by `trackResizeScrollState()`. On `CardViewShared`, shared with Masonry. |

#### Comparison with Masonry

Masonry fills by `orderFillCandidates()` (`src/core/virtual-scroll.ts`): each sync collects the unmounted cards in the mount zone and mounts visible cards first, in scroll order. Moving down or after an edge jump, that is top to bottom, left to right; moving up, bottom to top, right to left. Content-hidden-zone mounts wait until the mount zone is full, then go nearest the pane first, leading side first.

| Aspect | Grid (committed-row lock) | Masonry (directional fill) |
|---|---|---|
| Unit of work | Complete row (all columns) | Individual card |
| Lock mechanism | Row identity (`groupKey` + `rowStartIndex`) | None — each sync re-sorts the unmounted cards in the mount zone |
| Direction | Shared `nextScrollDirection()` accumulator (50px hysteresis) | Shared `nextScrollDirection()` accumulator; an edge jump fills forward |
| Row atomicity | Guaranteed — lock prevents partial rows | N/A — no row concept in absolute positioning |
| Budget | `GRID_ROW_BUDGET` (2) rows/frame | `GRID_ROW_BUDGET` × `lastLayoutColumnCount` cards/frame, `SCROLL_MOUNT_BUDGET` before the first layout |
| Cold start | Topmost visible row first; bottommost after an upward non-edge jump | Topmost visible card first |

Grid needs row atomicity because CSS Grid renders all items in a row simultaneously — a partial row shows blank cells. Masonry's absolute positioning means each card is independent.

#### Design evolution

The committed-row lock is the result of four prior approaches, each abandoned for specific reasons:

1. **Direction-based iteration** — Reverse `virtualItems` loop on scroll-up. Failed: alternates and reverses break monotonicity, causing scattered mounts.
2. **Viewport-center-outward scan** — Two-pointer expanding from center. Failed: alternates between rows above/below center rather than filling directionally.
3. **Mounted-center anchor** — Scan outward from center of mounted cards. Failed: anchor drifts as cards mount, causing row splitting (7-10 frame delays for partial rows).
4. **Frozen anchor** — Compute anchor once per scroll event, freeze for continuation frames. Worked (adopted for Masonry) but adds complexity for Grid where row atomicity is the real requirement. The committed-row lock is simpler and directly guarantees the invariant.

Masonry later dropped the frozen anchor for directional fill (#384): filling outward from the anchor mounted the top row last after a jump to the top.

#### Constants

| Constant | Value | Purpose |
|---|---|---|
| `GRID_ROW_BUDGET` | 2 | Max complete rows mounted per frame. |
| `DIRECTION_ACCUM_THRESHOLD` | 50 | Signed pixel threshold before direction flips. |
| `HIGH_VELOCITY_THRESHOLD` | 4000 | Velocity (px/s) above which Step 3 is suppressed. |
| `SCROLL_IDLE_SYNC_MS` | 150 | Idle debounce (ms) for fallback sync after scroll stops. |
| `EDGE_KEY_FILL_MS` | 1000 | How long after an edge key a landing still counts as an edge jump — covers the smooth scroll's landing plus the scroll-idle sync after it. The landing then stays an edge jump until the pane leaves the edge. |
| `SCROLL_INPUT_LEAD_MS` | 500 | How long before a session's first scroll an input still counts as starting it. |

#### Invariants

1. **Rows complete atomically.** Once `committedRow` is set, all items in that row mount before any other row starts. Prevents blank cells in CSS Grid rows.
2. **Cold start fills in the direction of travel.** First opens, downward jumps and edge jumps fill topmost-first; an upward non-edge jump fills bottommost-first, right to left, like any upward scroll.
3. **Velocity gate has recovery.** Scroll-idle fallback (`SCROLL_IDLE_SYNC_MS`) guarantees mounting resumes after scroll stops, even when velocity gate blocked both Step 3 and `budgetExhausted` reschedule.
4. **Frame mount cap prevents cascade.** Recursive sync calls share `frameMountCount` — total mounts per top-level sync bounded by `GRID_ROW_BUDGET × columns`.
5. **Jump carve-out is safe.** `|scrollDelta| > paneHeight` is impossible for multi-event scrollbar drags — each event moves less than a full viewport. Only single-frame teleportation (click-to-position) qualifies.

### 6b. Scroll pin

Fill passes, lock releases and mount remeasures resize rows on screen, and every row below a resized one moves with it. The scroll pin holds the view still across such a pass by measuring where an on-screen card went, rather than predicting its move from the layout model. The helpers live in `src/bases/scroll-pin.ts`; `withScrollPin()`, `pinCandidates()` and `applyScrollPin()` in `grid-view.ts` wire them in.

For every other scroll write and restore, and which one wins in a render, see [scroll-position.md](scroll-position.md).

#### How a pass is pinned

```
withScrollPin(work)
  │
  ├─ nested (scrollPinDepth > 0) or column change (isUpdatingColumns) ──► work() bare
  │
  ├─ guards    isScrollPinWriteBlocked(): key scroll running · WebKit momentum
  │              blocked → no capture, pin = null (work() still runs, still counted)
  │
  ├─ capture   captureScrollPin(scrollEl, pinCandidates())
  │              every mounted card whose model row intersects the pane, top row first:
  │              { el, top against the pane top, height }
  │
  ├─ work()    scrollPinDepth + 1 while it runs
  │
  └─ apply     applyScrollPin(pin), only when a pin was captured
                 guard: pane at the top edge
                 drift = scrollPinDrift(pin): first sample still connected and within
                         0.5px of its sampled height, else the first connected one
                 |drift| ≥ 0.1px → scrollTop += drift, noteCompensatingWrite(from),
                                   committedRow = null
```

- **Which sample**: The first card that kept its height. Holding it still holds every row below it, and a resized row above it grows upward instead of pushing the screen down. When every connected sample resized — the deferred-mount path's `onMountRemeasure()` releases the height lock on every card on screen at once — the first connected one is used: its top still moved only by the rows above it, the same delta the model anchor measures, so the pass keeps its correction.
- **No sample**: `scrollPinDrift()` returns null when the pane width changed, which leaves re-anchoring to the resize settle pass, or when no sample is still connected.
- **One write per pass**: A pass nested inside another — `remeasureMountedCards()` re-entering `syncVirtualScroll()`, a fill pass running `onMountRemeasure()` — runs bare. The outer pin measures all of it and writes once.
- **Outside the wrap**: `onMountRemeasure()`'s trailing frame, which re-runs `remeasureMountedCards()` when card observer deliveries arrived during the pass, is not pinned.

#### Guards

`isScrollPinWriteBlocked()` tests the first two guards before the capture, since they read no layout: a pass that cannot write skips the candidate walk and rect reads. `applyScrollPin()` tests the top edge after the work.

| Guard | Why no write |
|---|---|
| `isKeyScrollRunning()` | A `scrollTop` write cancels a running smooth scroll — see [Key-scroll guard](#key-scroll-guard). |
| WebKit momentum (`measureLane`, `!touchActive`, within `MOMENTUM_GUARD_MS` of the last `touchend`) | The deceleration overrides a write made during it. |
| `scrollTop <= 1` | At the top edge the top row stays the top. Pinning the second row there would scroll the top row's changed height out above the pane. |

#### Which path corrects

| Path | Correction |
|---|---|
| Fill passes (`syncVirtualScroll()`), the WebKit lock release (`releaseScrollMountLocks()`), mount remeasures (`onMountRemeasure()`) | The pin. |
| Card observer remeasures on Chromium (`remeasureMountedCards()` outside a pin) | The browser's own scroll anchoring. |
| Card observer remeasures on WebKit | The model correction in `remeasureMountedCards()`: the first visible mounted card's recorded top, before and after. |
| Column-change resize (`updateColumns()`) | The model correction, unchanged. `withScrollPin()` runs its work bare while `isUpdatingColumns` holds. |

`remeasureMountedCards()` applies its model correction only when `scrollPinDepth === 0 && (isUpdatingColumns || !scrollerAnchors(scrollEl)) && !isKeyScrollRunning()`. `scrollerAnchors()` holds when the browser anchors this scroller itself: `CSS.supports('overflow-anchor', 'auto')` (Chromium, and WebKit from Safari 27), and the scroller's computed `overflow-anchor` is not `none`. The iOS full screen lift sets it to `none`, since WebKit counts the lift's slide as the anchor moving, so Grid's model correction runs there. Under Vitest the support test is false, since `tests/setup.ts` stubs `CSS.supports`, so the Grid tests run the no-anchoring branch.

Measured failures of the model correction alone, which the pin replaced:

- **Wrong anchor**: 17 of 24 rows filled on screen got no correction, and the rows below jumped 141px.
- **Double correction**: Chromium's anchoring had already moved `scrollTop` before 46 of 78 view corrections, so rows jumped up 7px.
- **Observer path**: 40px of growth above the pane got +39 from Chromium's anchoring, then +36 from the view, so rows jumped 36px. This is why the model correction stands down on Chromium outside the column-change path.

#### Key-scroll guard

`isKeyScrollRunning()` (`CardViewShared`, shared with Masonry) holds back every compensating `scrollTop` write while a keyboard smooth scroll may still be animating the pane.

- **The failure**: A `scrollTop` write cancels a running smooth scroll. A smooth `scrollTo` from 6000 to 1000 stopped at 6003 after one +5 write, against a control that landed at 1000, and Home stopped at 3392 after compensating writes.
- **What animates**: Home, End, Page Up/Down, Space and Up/Down when nothing consumes them, which the browser scrolls natively, and an arrow-key card reveal's smooth scroll, which `keyboard-nav/card-reveal.ts` issues on a first press. A key repeat's reveal jumps instantly instead, and a press onto a card already in view scrolls nothing.
- **Keys stamp only when unconsumed**: `onUnconsumedScrollKey`, a bubble-phase listener on the document, sets `keyScrollAt` for an edge key or a `SCROLL_KEYS` key whose `defaultPrevented` is still false. The card handlers run before it, in the target phase, and consume the arrow keys, Enter and Space, so a press that moves the ring holds no writes unless its reveal scrolls: stamped from the key, one that scrolled nothing held them for the whole `KEY_SCROLL_MAX_MS`, with no `scrollend` to close it. Left and Right never stamp from the key, since nothing scrolls on them natively.
- **Reveals report their own**: A reveal calls its `onSmoothScroll` report — `ArrowNavigationInputs.onSmoothScroll` for an arrow press, `revealIfClipped()`'s for the delete restore — with each scroller a smooth scroll it issues moves, and `noteRevealScroll()` stamps `keyScrollAt` when that is this view's pane, so the guard never infers from key names which reveals animate.
- **Scroll sources**: `onScrollKey`, a capture-phase listener, stamps `edgeKeyAt` for edge keys and `scrollInputAt` for step keys whether or not a card consumes them, for `isEdgeJump()`.
- **Own keys only**: A key stamps only when it targets `body` (the pane clicked, no card focused) or an element inside this view's own leaf (`isOwnKeyTarget()`), since a key aimed at the file explorer, a Reading view or another card view scrolls nothing here. A key whose target itself edits text (`isEditableKeyTarget()`: a form field, or inside an editable `contenteditable` region, never a `contenteditable="false"` widget such as a base in a Live Preview note) does not stamp `keyScrollAt` either, since typing in an editor animates no card view.
- **Close**: The pane's `scrollend` sets `scrollEndAt`. A key scroll counts as running while `keyScrollAt > scrollEndAt` and less than `KEY_SCROLL_MAX_MS` has passed since the stamp — a key that scrolls nothing fires no `scrollend`, which is why a reveal's scroll to where the pane already sits is not reported. Home, End and Page Up/Down take 140–200ms in Chromium.
- **What it holds back**: The pin, Grid's model correction, and Masonry's `remeasureAndReposition()` write.

#### Compensating writes

- **Record the landing, not a count**: `noteCompensatingWrite(from)` (`CardViewShared`) records where a write landed in `compensatedScrollTop` — only when it moved `scrollTop`, since a clamped or rounded-back write fires no scroll event — and resyncs `lastSyncScrollTop`.
- **Take the echo once**: Both views' scroll listeners call `takeCompensationEcho()`, which drops the event whose `scrollTop` still sits at that landing and clears the record either way. The counter it replaced got stuck at 1, swallowed a programmatic jump's only scroll event, and left 12 cards unmounted for 1.5s.

#### Whole pixels

`scrollTop` moves in device pixels. A row settling at a fractional height (316.24px) shifts the rows below it by an amount no correction can match, and their text re-snaps a device pixel — a visible jiggle. A correction target of 74348.64 landed at 74348.5.

- **Rows**: `_grid-view.scss` gives Grid cards `min-height: calc-size(max-content, round(up, size, 1px))`, rounding each card's content height up to a whole pixel without undoing `height: 100%`. Card heights went 286.28 → 287 and 371.43 → 372, rows stayed equal-height, and each card's last child kept its offset.
- **Exclusions**: Posters, whose `aspect-ratio` must win over content height. Height-locked cards, since a `min-height` beats the lock's inline `height`, so a lock below content would stop clamping.
- **Posters**: `card/_poster.scss` rounds a Grid poster's ratio height instead, with `height: calc-size(auto, round(nearest, size, 1px))` placed after its plain `height: auto`. Grid records row heights through `offsetHeight`, so a fractional poster row (254.8px) sat half a pixel off its whole-pixel placeholder (255px). A returning row then shifted the rows below at the top edge, where the scroll pin never writes: 0.41px measured after landing at the top, 0 with the rounding. On a Contain poster whose image exactly fills its card, the edge pixels matched with and without it.
- **Rejected forms**: `min-height: calc-size(auto, …)` had no effect. `height: calc-size(auto, …)` would drop the `height: 100%` row fill on a content-sized card.
- **WebKit**: No `calc-size()` through Safari 27.2 — it drops the declaration, so rows round on Chromium only.
- **Cost**: Style recalc rose from 35–37ms to 44–45ms per 15,000px/s fling, measured over three warm pairs with the stylesheet settled before each trace. Layout was unchanged.
- **Estimates**: `estimateUnmountedHeight()` (both branches), `estimateCardHeight()` and Grid's `ephemeralEstimatedHeight` all round to whole pixels. Fractional estimates gave Grid placeholders fractional heights, and in a Masonry popout after a width change they produced −1.89px height corrections, card tops at .83–.99, and 8 correction writes that all landed 0.1–0.23px off target.

### 7. Group collapse

`toggleGroupCollapse()` and `expandGroup()` live on `CardViewShared`, shared with Masonry; each view supplies the card work through two hooks, `evictGroupItems()` and `drawExpandedGroup()`. Both read the group key off the group container's dataset, the raw key the full render files its items under.

**Toggle** (`toggleGroupCollapse`):

1. Toggle `collapseKey` in `collapsedGroups` Set.
2. Update header DOM class (`is-collapsed`).
3. Persist to the group fold store (in-memory Set stays authoritative).
4. **Not idle**: while a full render is pending (`fullRenderPending`), a batch is loading (`isBatchLoading()`) or an expand is loading (`isExpandLoading()`), set `pendingDataUpdate` and stop. The toggle draws no cards, scrolls nothing and claims nothing; the update it queues draws the fold (see [Folds racing loads](#folds-racing-loads)).
5. **Expanding**: call `expandGroup()` — surgically populate only this group's cards without full re-render.
6. **Collapsing**: Empty group container first. Then `evictGroupItems()`: cleanup all group's VirtualItems (handles, ResizeObserver, placeholders, path map). `virtualItemsByGroup.delete()`. `rebuildVirtualItemsOrder()` to reconstruct flat array in DOM order. `rebuildGroupIndex()`. `updateCachedGroupOffsets()`. Show the end-of-view line if every remaining entry is drawn (`showEndIndicatorIfComplete()`), which neither view's evict path reaches. The emptied container stays in `groupContainers`, as a collapsed group's does after a full render, which is how a batch append tells a collapsed group already headed. `claimDrawnFoldSet()` adds this group to the claimed fold set, so the next note edit keeps the in-place path; without a group element nothing is claimed. Scroll the heading to the pane top if it has been scrolled past. Dispatch scroll event to trigger infinite scroll check (collapsing reduces height).

**Expand** (`expandGroup`):

1. Return when the group already holds drawn items (`virtualItemsByGroup`): a full render that threw twice after a fold was flipped during its load leaves the heading folded over the old cards with nothing queued, and drawing would add every card a second time.
2. Find matching group in data.
3. Record the group in `expandLoading`, which holds back batches and routes toggles to the queue. Load content (cache-hit no-op for already-loaded entries). Bail if the render version moved meanwhile, `groupEl` left the page, the group is collapsed again (fold-all), or `pendingDataUpdate` is set — a toggle during the load queued the update whose full render draws this group too.
4. Start index: the entries of the unfolded groups above (`countShownEntries(collapseKey)`). When it exceeds `virtualItems.length`, a group above is cut short by the render budget: drawing would break the flat prefix `appendBatch()` maps its window onto, so the expand recounts the total (`recalculateTotalEntries()`), claims the unfold and returns without drawing. The batches reach the group in order and fill the empty container its folded section drew. They start once the user scrolls near the end of the drawn cards: with the pane filled, the fill check at the expand's end starts nothing — accepted, since it takes about three pane heights of folded headings below the cut-short group.
5. `drawExpandedGroup()`: create new VirtualItems for group's cards. Set group container and items-by-group. `rebuildVirtualItemsOrder()`. `rebuildGroupIndex()`.
6. Post-insert measurement passes scoped to group (see §Post-insert measurement passes).
7. Measure card positions. `updateCachedGroupOffsets()`. If `hasUserScrolled`, immediately cull items outside viewport. Show the end-of-view line if the expand completed the view (Masonry's `layoutExpandedGroup()` schedules the same check).
8. `claimDrawnFoldSet()` removes this group from the claimed fold set, so the next note edit keeps the in-place path. Every bail and return above, short of the cut-short return in step 4, claims nothing, so the fold set stays mismatched and the next update takes the full render — even after a later toggle of another group, which claims only its own.
9. `finally`: clear `expandLoading`, then replay a queued update (`consumePendingDataUpdate()`), or else run the fill check the load held back (`requestFillCheck()`: Grid's `checkAndLoadMore()`, Masonry's `scheduleUnderfillCheck()`, a frame out after the layout's height writes). Never a synthetic `scroll` event: one sets `hasUserScrolled`, after which virtual scroll unmounts far-off cards with no user scroll.

**Fold/unfold all** (`foldAllGroups`, `unfoldAllGroups`):

- Fold: add all group keys to `collapsedGroups`, persist to the group fold store, `invalidateRender()`, trigger re-render.
- Unfold: clear `collapsedGroups`, persist to the group fold store, `invalidateRender()`, trigger re-render.
- **Why both invalidate**: a heading flipped ahead of its cards — by an expand still loading, or by a toggle queued behind a batch or a pending render — can leave the live set equal to the one last drawn, so the fold set check alone would return early and leave that heading over the wrong cards. Unfold-all after a fold queued during a batch did exactly that: the cleared set matched the claimed empty one, and the heading stayed folded over drawn cards.

### Folds racing loads

A group draws surgically only while the view is idle. Every other moment leaves the fold to a full render, which loads what it draws.

```
heading toggled
  │
  ├─ full render pending, batch loading or expand loading
  │     flip the state and heading, set pendingDataUpdate, stop
  │       pending render: its reload loop picks the flip up, its tail
  │         claims the live set, and the replay is a skip
  │       batch or expand: its settle replays the update, whose full
  │         render draws the fold
  │       render that threw: its catch invalidated the hash, so the
  │         replay renders in full
  │
  └─ idle ──► surgical collapse or expand (one expand at a time)
```

- **Idle rule**: `toggleGroupCollapse()` draws only when no full render is pending and no batch or expand is loading. A surgical draw during a load moves the window that load draws into: an expand racing a batch or another expand leaves a group empty under an unfolded heading, splices Masonry items into the wrong group, or draws cards twice, and a collapse or expand on the old cards during a full render's load rewrites `virtualItemCount`, so the tail draws entries no load covered.
- **Full render reload loop**: without it, a group unfolded during the load is drawn from an empty cache — cards with no text preview or images, never repaired until the data changes. The tail draws only entries a pass loaded, and claims the fold set it draws.
- **One expand at a time**: while an expand loads, a toggle queues an update instead of starting another expand, and `checkAndLoadMore()` starts no batch. The expand bails on finding the update queued, so its `finally` replays it.
- **Replays end the chain**: every settle that replays an update skips its own same-task fill check — the batch chain, Masonry's per-group layout and the expand's end — and every path the replay can take ends in its own (`full` in the tail, `skip` in `endSkipPath()`, `in-place` and `reorder` at their ends).
- **An update during an expand's load**: it moves the version, so the expand bails, but the unfold it never claimed leaves the fold set mismatched, so that update takes the full render, which draws the group.

## Post-insert measurement passes

After cards are rendered into the DOM, an ordered sequence of measurement and adjustment passes runs. Each pass may depend on DOM state set by earlier passes.

### Ordered sequence

| #   | Pass                                    | Purpose                                                          | Dependency                                                                |
| --- | --------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | `syncResponsiveClasses(cards)`          | Batch compact-mode + thumbnail-stack class sync.                 | None — sets CSS classes that affect card dimensions for subsequent reads. |
| 2   | `initializeScrollGradients(container)`  | Reads scroll dimensions of property rows, sets gradient classes. | Properties must be rendered.                                              |
| 3   | `initializeTextPreviewClamp(container)` | Per-paragraph ellipsis clamping for text previews.               | Text preview content must be in DOM.                                      |
| 4   | `setHoverScaleForCards(cards)`          | Sets CSS custom property for hover scale from card dimensions.   | Card dimensions must be stable.                                           |

Title truncation is CSS-only (`-webkit-line-clamp` for both multi-line and single-line, with `word-break: break-all` in single-line mode for character-level truncation via `title-single-line` class) and requires no JS measurement pass.

`*ForCards(cards)` variants exist for passes 2-3, scoping measurement to a specific card array instead of scanning the full container. Pass 4 (`setHoverScaleForCards`) is inherently card-scoped — no container variant exists. Used by batch append and `updateCardContent` to scope work to mounted cards only.

### Call sites

| Call site                                | Passes used    | Variant                                                                                                          |
| ---------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------- |
| Initial render (full render path)        | All 4          | Container. Then: create VirtualItems, measure positions, setup card ResizeObserver.                              |
| Batch append (`appendBatch`)             | All 4          | `*ForCards` — new cards only. Create VirtualItems, cull if scrolled.                                            |
| Group expand (`expandGroup`)             | All 4          | Container — scoped to group. Create VirtualItems, cull if scrolled.                                             |
| Resize (`updateColumns`)                 | 1, 2          | Container (synchronously after the column CSS variable update). Full remount-and-cull on column change. Deferred 2, 3 via `scheduleMountRemeasure` for newly mounted cards. |
| Resize settle (`scheduleResizeReclamp()`) | 3             | `reclampResizedTextPreviews()` over the mounted cards whose width moved since their clamp, `GRID_RESIZE_RECLAMP_MS` after the last width change. |
| Property reorder (`updatePropertyOrder`) | 2 only         | Container — properties updated only; title and subtitle are left untouched. |
| Content update (`updateCardsInPlace`)    | 2 + 3          | 3: `*ForCards`, batched once after the loop, before the poster clip. 2: `*ForCards`, last. Image-change replacement: immediate 1, 4 + deferred 2, 3 via `scheduleMountRemeasure`. |
| `onDataUpdated` CSS fast-path            | 3 only         | Container — re-measures clamps after CSS variable change.                                                        |
| Picture unpark (`runUnparkPass()`)       | 1, 3, 2        | `*ForCards` over the cards whose parked picture returned, a frame after proof: structural resync, then 1 as a per-card `writeResponsiveClasses()` from one batch of reads, 3, the poster clip, 2, then one `scheduleRowEqualize()` through `updateLayoutRef`. See [image-loading.md](image-loading.md#unpark-pass-rununparkpass). |
| Card size observer (`handleCardResize()`, both views) | 1, 3       | 1 as a per-card `writeResponsiveClasses()` from one batch of reads. 3: `*ForCards` over the cards whose thumbnail stacked or unstacked, after every write and before the poster clip. See [property-layout.md](property-layout.md#who-writes-compact-mode). |

The per-card sequence in `updateCardContent` ([shared-renderer.ts](../../src/bases/shared-renderer.ts)):

1. `updateTitleText` → 2. `rerenderSubtitle` → 3. `rerenderProperties` → 4. `updateTextPreviewDOM` → 5. `updateUrlButton` → 6. `updateTitleIcon` → 7. `syncStructuralClasses`

Step 7 runs last because every class it derives depends on the DOM the six steps before it rewrite — `rerenderProperties` in particular tears down and rebuilds `.card-properties-*`.

**Truncation ordering invariant**: In `updateCardsInPlace`, `initializeTextPreviewClampForCards()` always runs before the conditional poster clip (`clipPosterStaticOverflowBatch()`) — the clip re-clamps a poster's preview at its own reduced budget, so the general clamp must already be applied. Scroll gradients (pass 2) run last, after the clip, so this path runs pass 3 before pass 2: the Ordered sequence numbering follows initial-render order.

## Render guard system

`processDataUpdate()` has 7 sequential guards:

| #   | Guard                            | Behavior |
| --- | -------------------------------- | -------- |
| 1   | `shouldProcessDataUpdate()`      | Hybrid throttle — leading + trailing edge. Suppresses calls during cooldown (see §Data update throttle below). |
| 2   | `!this.data`                     | Return early — data not yet initialized (race with MutationObserver). |
| 3   | `isLoading`                      | Wait — sets `pendingDataUpdate`, and the batch replays the update when it settles or bails. A full re-render would corrupt the batch's state. |
| 4   | `renderState.fullRenderPending`  | Wait — sets `pendingDataUpdate`, and the full render's `finally` replays the update once its tail has drawn. Run now, the update would bump the version that render checks after its load, then match the hashes it claimed over cards it never rebuilt. |
| 5   | `isPaneHidden()`                 | Return early — nothing measured in a collapsed pane means anything. Sets `pendingHiddenRender`, which the reveal replays (`replayHiddenRender()`, on `CardViewShared`): as a full render when the pane has no cards yet or reopens at another width than the cards were laid out at, otherwise as an ordinary update that chooses its own path, so an update that changed nothing while hidden rebuilds nothing. |
| 6   | `chooseRenderPath()` → `skip`    | Return early — nothing changed. Schedule delayed re-checks (100/250/500ms) for late Obsidian config updates. |
| 7   | `renderState.version`            | Incremented by each update past guards 1-5 and by each batch. A surgical expand still loading bails when it moved. The full render checks it after its load too, but with updates waiting and batches gated nothing moves it, so only unload's abort stops a pending full render. |

Guards 3 and 4 are the wait rule: `consumePendingDataUpdate()` (`CardViewShared`) zeroes the throttle stamp and calls `onDataUpdated()`. The replay reads the current data against the claims of the render that just drew, so any number of waiting updates collapse into one. `loadCollapsedGroupsForView()` still runs ahead of both. A heading toggled while either guard would hold, or while a surgical expand loads, queues through the same flag without reaching `processDataUpdate()`, and an expand's load replays it when it ends (see [Folds racing loads](#folds-racing-loads)). `consumePendingDataUpdate()` returns whether it replayed, so the settle that called it skips its own same-task fill check.

### Data update throttle

`shouldProcessDataUpdate()` — hybrid throttle on `onDataUpdated()`:

- **Leading edge**: first call runs immediately.
- **Trailing edge**: catches coalesced updates from Obsidian's rapid duplicate calls.
- Prevents redundant renders from stale `config.getOrder()` timing.

### Popout lifecycle

`handleDocumentChange` calls `teardownObservers()` — cancels all pending RAFs (`virtualScrollRafId`, `cardResizeRafId`, `resizeRafId`), clears `mountRemeasureTimeout` and `resizeReclampTimeout`, disconnects `resizeObserver` and `cardResizeObserver`, and nullifies `observerWindow`. RAFs are canceled BEFORE nullifying `observerWindow` because RAF IDs are per-window (see `electron-popout-quirks.md`). After teardown, `invalidateRender()` forces `processDataUpdate` past its hash-based early return. `setupCardResizeObserver` sets `observerWindow` before creating the new observer — ensures RAF callbacks target the correct window even if the observer fires before `setupGridLayout` runs. CSS Grid auto-reflows without JS, so grid views survive popout moves even without observer recreation — but observers are still needed for virtual scroll and card resize detection.

## Throttle and debounce patterns

### Resize debounce

- **Pattern**: Double-RAF debounce (cancel-and-reschedule).
- **Behavior**: Each ResizeObserver callback for a width change that keeps the column count cancels any pending RAF and schedules `rAF → rAF → updateColumns()`, which finds the count unchanged and runs the same-count pass (`syncResponsiveClasses()` and `initializeScrollGradients()` over every card in the feed) in one more RAF. A width change that changes the count runs `updateColumns()` at once instead — see [Resize](#5-resize). Only the scheduling is deferred — once `updateColumns()` runs, the column change and its full remount-and-cull complete in that one synchronous task.
- **At most one same-count pass per two frames**: the second RAF runs only when no width change arrived in the frame between, so a pass needs a frame with no width change after the one that scheduled it, and widths arriving every frame would hold it off until the drag stops.
- **No coalescing in practice**: measured on a 120Hz display (8.3ms frames, Obsidian 1.15.1), a popout resized through `BrowserWindow.setBounds` delivered a new width at most every second frame — 50 widths from 96 steps issued once per frame — so the debounce coalesced nothing. The same-count pass ran once per width change, two to three frames apart: 48 passes over a 48-step drag of 80 mounted cards in 950ms, then none after the last width. Each pass took 0.2–0.5ms of script.
- **Tab switch bypass**: When width transitions 0→positive, skip debounce for immediate column calculation.
- **Cost**: a column change runs the full remount-and-cull above. The same-count pass reads every card's width for its responsive classes and rescans every property for gradients.

### Scroll throttle

- **Pattern**: Leading + trailing, 100ms cooldown (`SCROLL_THROTTLE_MS`).
- **Leading**: Runs `checkAndLoadMore()` immediately. Subsequent calls during cooldown are suppressed.
- **Trailing**: Runs after cooldown to catch scroll position changes during throttle.

### Image-load handling

> For the full image loading pipeline, dedup caching, and fade-in pattern, see [image-loading.md](image-loading.md).

- **No coalescing needed** — grid cards have natural height (`height: auto`). When images load, CSS Grid auto-reflows rows without JavaScript intervention.
- **Row equalize on layout requests**: an image load or failure, and the unpark pass's `'picture-unpark'`, reach `updateLayoutRef`, which runs `scheduleRowEqualize()`: one `equalizeRowHeights()` next frame, deferred rather than dropped while a mount remeasure, a batch or momentum holds it. A taller image landing in an already-equalized row resizes no card, so the card observer alone would never re-equalize it.
- **Cover fade-in**: a full render over cards already on screen marks the container `dynamic-views-redraw-no-fade` (`REDRAW_NO_FADE_CLASS`, set by `skipImageFadeForRedraw()`) so cached pictures show at once; it lifts the class two frames later. See `image-loading.md`.

## CSS positioning model

Cards use CSS Grid for automatic flow-based positioning:

| Property / Variable                  | Set by    | Purpose                                                             |
| ------------------------------------ | --------- | ------------------------------------------------------------------- |
| `--dynamic-views-grid-columns`       | Layout JS | Column count for `grid-template-columns: repeat(N, 1fr)`.           |
| `--dynamic-views-image-aspect-ratio` | Layout JS | Cover aspect ratio via `padding-top` trick. The slider value, written on the container. |
| `--row-cover-aspect-ratio`           | Layout JS | Per-card override written by row equalization — the tallest image ratio in the card's row. Cover format only. See §Row height equalization. |
| `--row-poster-aspect-ratio`          | Layout JS | Same, for the poster format. Consumed by `aspect-ratio` rather than `padding-top`. |
| `--dynamic-views-preserve-height`    | Layout JS | Temporary `min-height` during DOM wipe to prevent scroll reset.     |
| `gap`                                | CSS       | Card spacing. Reads `--dynamic-views-card-spacing-desktop`/`-phone`, written onto the container by layout JS — from the per-view gap setting on desktop and tablet, from the fixed `PHONE_CARD_GAP` constant on phone. |
| `align-items: stretch`               | CSS       | Cards fill grid cell height (enables `margin-top: auto` alignment). |

**Key CSS classes**:

| Class                                | Element         | Purpose                                                                                                          |
| ------------------------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `dynamic-views-grid`                 | Feed container  | CSS Grid layout with `repeat(var(--dynamic-views-grid-columns), 1fr)`.                                           |
| `dynamic-views-group-section`        | Group wrapper   | `grid-column: 1 / -1` + `subgrid` — spans full width, inherits parent columns.                                  |
| `dynamic-views-group`                | Group container | Nested subgrid for cards within a group.                                                                         |
| `bases-group-heading`                | Group header    | In normal flow — `position: static` overrides app.css's `absolute`. Scrolls away with its group.                  |
| `dynamic-views-card-slot`            | Card slot       | Each item's permanent card parent — created once, box-less (`display: contents`) while it holds the card.        |
| `dynamic-views-grid-placeholder`     | Card slot (empty) | Added to a card's slot while unmounted, maintaining CSS Grid flow. Height set via inline style; removed on mount, leaving the slot box-less. |
| `dynamic-views-height-locked`        | Card            | During mount: explicit height + overflow hidden. Prevents row reflow until deferred passes complete.             |
| `is-grouped`                         | View container  | Toggled when view has grouped data.                                                                              |
| `dynamic-views-height-preserved`     | View container  | Temporary class during DOM wipe; sets `min-height` to prevent scroll reset.                                      |
| `content-hidden`                     | Card            | Content-hidden tier: `content-visibility: hidden` + `contain-intrinsic-height` (inline). Desktop only.            |

**Card flex layout** (for the full card DOM hierarchy and backend divergences, see [card-dom-structure.md](card-dom-structure.md)):

```
.card (flex-direction: column, height: 100%)
  ├── .card-content (flex-grow: 1)
  │   ├── .card-lead (flex-shrink: 0, no flex-grow — rows above the title, when any)
  │   │   ├── .card-properties-top
  │   │   ├── .card-previews (when the text preview property is above the title)
  │   │   └── .card-properties-bottom
  │   ├── .card-title-area (title, subtitle)
  │   └── .card-body (flex-grow: 1)
  │       ├── .card-cover-wrapper / .card-previews
  │       ├── .card-properties-top
  │       └── .card-properties-bottom (margin-top: auto → pushed to bottom)
  ├── .card-url-button (absolute, pinned to the card's top-right corner)
  └── [cover-bottom variants]
```

`margin-top: auto` on `.card-properties-bottom` pushes properties to the bottom of fixed-height grid cells (enabled by `align-items: stretch` on the grid container).

**Subgrid group structure**:

```html
<div class="dynamic-views-grid" style="--dynamic-views-grid-columns: N">
  <div class="dynamic-views-group-section">
    <!-- grid-column: 1/-1, subgrid -->
    <div class="bases-group-heading">Title</div>
    <!-- grid-column: 1/-1 -->
    <div class="dynamic-views-group">
      <!-- grid-column: 1/-1, subgrid -->
      <div class="card">...</div>
      <div class="card">...</div>
    </div>
  </div>
</div>
```

Groups use CSS `subgrid` to inherit parent column structure, ensuring cards align with the top-level grid.

## Row height equalization

The `Trim letterbox bars` setting (Images › Cover and Images › Poster) removes the empty space a contained image leaves inside its box. Masonry can trim per card, but Grid rows stretch to their tallest member, so Grid trims **per row**: `equalizeRowHeights()` (`grid-view.ts`) reads each card's `--actual-aspect-ratio`, takes the maximum per row, and writes it back to every card in that row as `--row-cover-aspect-ratio` (cover format) or `--row-poster-aspect-ratio` (poster format).

The CSS consumes the row variable through a fallback chain — `var(--row-cover-aspect-ratio, var(--actual-aspect-ratio, var(--dynamic-views-image-aspect-ratio)))` — capped with `min(…, var(--dynamic-views-image-aspect-ratio))` so trimming can only ever shrink a row, never stretch it past the slider. No reader assumes the variable is written; every consumer falls back to the slider.

### When the pass runs

`equalizeRowHeights()` clears the variable and returns early in three states. Clearing rather than skipping matters: the variable is written as a literal, so a value left behind would cap the height once the excluded state ends, and nothing would reflow to repair it.

| State | Condition | Why there is nothing to equalize |
|---|---|---|
| Wrong format | `lastRenderedSettings.imageFormat !== expectedFormat` | Returns without clearing — the other pass in the pair owns those cards. |
| Trimming off for Grid | Body carries `dynamic-views-trim-{cover,poster}-bars-masonry` or `-none` | The height comes from the slider. |
| Crop fit | `lastRenderedSettings.imageFit !== 'contain'` | A cropped image fills its box via `object-fit`, so it has no letterbox bars. |

The CSS mirrors the last two: each trim rule is gated on `.dynamic-views.image-fit-contain` and on `body:not(…-masonry, …-none)`, with a separate `.dynamic-views:not(.image-fit-contain)` arm giving crop the full slider height. The arms are mutually exclusive and exhaustive — a card that matched neither would get no height at all.

### Ratio gates

| Pass | `hasRatio` gate | Empty-row behavior |
|---|---|---|
| Cover | `image-ratio-known` and `has-cover` | Variable removed — the card falls back to the slider. |
| Poster | `has-poster` | `0` written — `aspect-ratio: 1 / 0` degenerates to natural height. |

Cards failing the gate contribute `0` to the row max instead of their own value. The gate is load-bearing: a failed image keeps a real `--actual-aspect-ratio`, which would otherwise poison the row max. The error path writes the fallback with `image-ratio-known` and drops `has-cover` (covers) or `has-poster` (posters), which is what the gate reads.

The cover pass removes the variable on an all-unloaded row rather than writing `0`, handing each card back to its own ratio, so a card whose shape arrives while the pass is held off (WebKit momentum) opens on its own. A card with no ratio of its own stays collapsed until its shape is known (see [Collapse until the shape is known](#collapse-until-the-shape-is-known)).

### Collapse until the shape is known

While a card is `.has-cover:not(.image-ratio-known)` the trim rules collapse its cover to `padding-top: 0` instead of reserving space at the fallback ratio, so the cover grows once when the image arrives rather than painting at the slider height and resizing. Cover-top lives in `_grid-view.scss`, cover-bottom in `card/_cover-elements.scss`, and Masonry's counterpart in `card/_cover.scss`. All three are scoped to the dynamic-height path only — the crop and fixed-height arms take the height from the slider, which is correct before anything loads.

## Keyboard navigation

See [keyboard-nav.md](keyboard-nav.md) for the full architecture. Arrow keys navigate spatially across all virtual items using absolute coordinates.

- **Shared wiring**: `CardViewShared` sets up hover-to-start (`setupHoverKeyboardNavigation()`), binds each full render's container (`initializeContainerFocus()`), builds the absolute `VirtualCardRect[]` (`getVirtualRects()`, adding `cachedGroupOffsets` to each item's group-local `y`), keeps a focused ring card mounted (`isCullExempt()`), and runs the delete and redraw focus restores.
- **Grid's hooks**: `mountVirtualItemByIndex()` mounts an unmounted target and schedules its mount remeasure, and `resolveInGroupSuccessor()` picks a deleted card's successor. The card feed is the keyboard-nav container. `getVirtualRects()` refreshes `cachedGroupOffsets` first when `groupOffsetsDirty` is set, and Grid captures and restores focus around its full render and `updateCardsInPlace`.
- **Target and reveal**: `handleArrowNavigation()` scores candidates by `primaryDist + crossAxisDist × 0.5`, keeping Up and Down to the same column within 5px where it can. The target is un-hidden through the view's `unhide` input (`CardViewShared.unhideFocusTarget()`), focused, and brought into view by `revealCard()` — smooth on a first press, instant on a key repeat.

## Constants (`src/core/constants.ts`)

| Constant             | Value | Purpose                                                        |
| -------------------- | ----- | -------------------------------------------------------------- |
| `BATCH_SIZE`         | 50    | Default infinite scroll batch size.                            |
| `MAX_BATCH_SIZE`     | 70    | Maximum batch size cap.                                        |
| `ROWS_PER_COLUMN`    | 10    | Rows per column for dynamic batch size calculation.            |
| `PANE_MULTIPLIER`    | 3     | Trigger batch load when within 3× viewport height from bottom. |
| `SCROLL_THROTTLE_MS` | 100   | Scroll event throttle interval.                                |
| `MOUNT_REMEASURE_MS` | 200   | Delay before running deferred passes on newly mounted cards.   |
| `HIDDEN_BUFFER_MULTIPLIER` | 2 | Buffer multiplier for content-hidden tier (desktop grid only). |
| `GRID_ROW_BUDGET`    | 2     | Max complete rows mounted per frame (Phase 1 committed-row lock). |
| `DIRECTION_ACCUM_THRESHOLD` | 50 | Signed pixel threshold before scroll direction flips.       |
| `HIGH_VELOCITY_THRESHOLD` | 4000 | Velocity (px/s) above which new row commits are suppressed. |
| `SCROLL_IDLE_SYNC_MS` | 150  | Idle debounce (ms) for fallback sync after scroll stops.     |
| `KEY_SCROLL_MAX_MS`  | 1000  | Longest a keyboard smooth scroll holds back compensating writes when no `scrollend` closes it. |

## Key invariants

1. **`--dynamic-views-grid-columns` is the layout source of truth.** CSS Grid handles all card positioning from this single variable. No JavaScript position calculation needed (unlike masonry's per-card `left`/`top`).
2. **`renderHash` prevents redundant re-renders.** The hash includes settings, display settings, Property color tokens, sort, group order, formulas, shuffle, and visible properties — no entry data, which `detectEntryChanges()` covers, and no fold set, which `lastDrawnFolds` covers. Delayed re-checks (100/250/500ms) catch Obsidian's late config updates.
3. **No update runs inside a render in progress.** `processDataUpdate()` sets `pendingDataUpdate` and returns while a batch holds `isLoading` or a full render is pending (`fullRenderPending`), and the batch or the render replays it once done. A heading toggle sets it too while either holds or a surgical expand is loading, drawing nothing, and the expand's end replays it. No batch starts while a full render is pending or an expand is loading, so nothing moves `renderState.version` under a pending full render: only unload stops it.
4. **`previousVirtualItemCount` ensures incremental append correctness.** Batch append renders only cards from `previousVirtualItemCount` to `virtualItemCount`, never re-rendering existing cards.
5. **`collapsedGroups` is loaded once from persistence.** First render loads from the per-device group fold store (`loadGroupFolds()`, keyed by base path and view name); thereafter the in-memory `Set` is authoritative. Reloading on every `onDataUpdated` would wipe state due to plugin-settings-triggered callbacks with stale persistence.
6. **Container height is preserved during DOM wipe.** `--dynamic-views-preserve-height` sets `min-height` before clearing the container, preventing the scroll parent from resetting scroll position.
7. **Virtual scrolling replaces content visibility.** Grid uses full virtual scrolling (mount/unmount) with a content-hidden intermediate tier on desktop. Mobile skips the content-hidden tier entirely (WebKit enters infinite reflow loops with IO-toggled `content-visibility: hidden` — see `ios-webkit-quirks.md` — and on Android it cost flick smoothness), relying on single-tier mount/unmount only, enforced by the `!Platform.isMobile` guard in `syncVirtualScroll`. The `content-hidden` class and the inline `contain-intrinsic-height` are removed from keyboard navigation targets before focusing, through `CardViewShared.unhideFocusTarget()`.
8. **CSS-only settings bypass the render pipeline.** `applyCssOnlySettings()` runs before throttle and hash comparison, setting CSS variables and classes directly for instant feedback on `textPreviewLines`, `titleLines`, `imageRatio`, `imageSize`, `imageDisplayMode`, and `imageFit` changes.
9. **Viewport fill must be checked after any operation that changes content height.** These call sites ensure `checkAndLoadMore` runs: scroll listener, post-batch chain (version-guarded — aborted batches must NOT chain), post-height-preservation removal, renderHash early-exit, the in-place and reorder path ends, an expand's end, and post-card-remeasure. Without these, a viewport that becomes underfilled (from a settings change or CSS-only card shrinkage) stalls infinite scroll permanently. A replay ends a batch chain, never stalls it: the settle that replays skips its own fill check, and every path the replay takes ends in one. No batch starts while a full render is pending or an expand is loading.
10. **`hasUserScrolled` gates virtual scroll activation.** Initial render mounts all cards for measurement. Virtual scrolling (unmounting far cards) activates only after first user scroll, matching the mount-all-then-cull pattern.
11. **`isLayoutBusy` prevents concurrent layout operations.** Set during batch append, column-change reflow, and group expand. `syncVirtualScroll` skips when busy; `cardResizeObserver` defers via `cardResizeDirty` flag.
12. **Height-locked mount prevents row reflow.** Cards mount with explicit `style.height` matching placeholder + `.dynamic-views-height-locked` class (overflow hidden). Released after deferred passes complete (`MOUNT_REMEASURE_MS`).
13. **`rebuildGroupIndex()` maintains stable item ordering.** Called after collapse, expand, initial render, and batch append. Updates `item.index` for each item. No `reindexVirtualItems()` — indices cached on items, not shifted.
14. **Content-hidden tier preserves grid row geometry.** `contain-intrinsic-height` is set from `item.height` (stretched row height from `recomputeYPositions`). All cards in a row share the same `item.height`, so the grid auto row height is unchanged when cards transition to content-hidden. Unmounted items in the hidden zone stay unmounted — mounting just to apply content-hidden would waste the mount cost. Non-WebKit only (`!Platform.isIosApp`).
15. **Committed-row lock guarantees row atomicity.** Phase 1 locks to a row until all items mount before advancing. Prevents blank cells in CSS Grid rows during virtual scroll.
16. **Frame mount cap prevents recursive cascade.** `frameMountCount` shared across recursive `syncVirtualScroll` calls bounds total mounts per top-level sync to `GRID_ROW_BUDGET × columns`.
17. **A focused card is never unmounted while the ring shows.** `unmountVirtualItem` returns immediately when `isCullExempt()` holds — `isKeyboardNavVisible() && holdsFocus()` (`keyboard-nav/focus-state.ts`), or a resize anchor — before any other side effect — including the column-change remount-and-cull loop in `updateColumns()`. See [keyboard-nav.md](keyboard-nav.md#virtual-scroll-cull-guard).
18. **One scroll correction per layout change.** A pinned pass writes `scrollTop` once, from measured drift. `remeasureMountedCards()`'s model correction stands down inside a pin, and on Chromium outside the column-change path, where the browser's own anchoring has already moved `scrollTop`. No compensating write runs while a key scroll may still be animating. See [Scroll pin](#6b-scroll-pin).

## Grid vs. masonry comparison

| Aspect                   | Grid                                                             | Masonry                                                    |
| ------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| **Layout engine**        | CSS Grid (`display: grid`, automatic flow)                       | Absolute positioning (`position: absolute`, JS-calculated) |
| **Card height**          | Natural content height, equal per row (`stretch`)                | Variable per card (`height: auto` or proportional)         |
| **Column control**       | Single CSS variable (`--dynamic-views-grid-columns`)             | JavaScript calculates all positions per card               |
| **Resize cost**          | ~0ms (CSS variable update only)                                  | ~3-5ms proportional, ~6-9ms correction                     |
| **Virtual scrolling**    | Full `VirtualItem[]` tracking with mount/unmount (slots that turn into sized placeholders preserve CSS Grid flow) | Full `VirtualItem[]` tracking with mount/unmount (absolute positioning) |
| **Content visibility**   | Content-hidden tier in `syncVirtualScroll` (non-WebKit) — class + inline style | Content-hidden tier in `syncVirtualScroll` (desktop only) — class + inline style |
| **Image load handling**  | CSS Grid auto-reflows rows (no JS needed)                        | Coalesced RAF relayout per image batch                     |
| **Group structure**      | CSS subgrid (cards aligned with parent columns)                  | Block containers with `position: relative`                 |
| **Properties alignment** | `margin-top: auto` (works with `stretch`)                        | `margin-top: auto` (limited — no fixed card height)        |
| **Reorder fast path**    | Updates properties only (title/subtitle unchanged)               | Updates properties only (title/subtitle unchanged)         |
| **Content fast path**    | Full in-place update (title, subtitle, properties, text preview) | In-place update + height-change relayout (`updateCardsInPlace`) |
| **Render complexity**    | Simpler (CSS handles positioning)                                | Complex (5-guard layout system, proportional scaling)      |
| **Performance ceiling**  | Lower control (CSS Grid limits)                                  | Higher control (per-card positioning, arbitrary layouts)    |
