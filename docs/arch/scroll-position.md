---
title: Scroll position
description: Every site that writes or restores a card view's scroll position, which trigger runs which restore in Grid and Masonry, the precedence among restores in one render, and measured pitfalls of pixel restores.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
---
# Scroll position

Grid and Masonry write the pane's `scrollTop` from many places: each render path's restore, a reset to the top, an anchor on a card that survives a redraw, Obsidian's back/forward state, the shuffle and search group targets, the delete focus restore, resize anchoring, layout-pass corrections and keyboard reveals. This doc maps every trigger to the restore it runs, states which restore wins when several apply in one render, and points to the doc that covers each mechanism in depth.

The precedence lives only in the branch order of each view's `processDataUpdate()`, routed through `chooseRenderPath()` (`src/bases/change-detection.ts`). Both views order the branches the same way. They differ in how a layout pass is corrected afterwards: Grid measures and corrects after layout (the scroll pin, `applyScrollPin()`), while Masonry computes positions first and writes the target from them.

## Files

| File | Scroll writes |
|---|---|
| `src/bases/grid-view.ts` | Path restores, top and batch resets, redraw anchor, shuffle target, column-change anchor, scroll pin, model correction, group collapse, ephemeral restore. |
| `src/bases/masonry-view.ts` | The same render restores, proportional resize anchor, `remeasureAndReposition()` correction, group collapse, ephemeral restore. |
| `src/bases/card-view-shared.ts` | Shuffle and search group targets, delete restore (`restoreFocusAfterDelete()`), resize settle (`scheduleResizeSettle()`, `parkAnchorAtMark()`), ephemeral intake (`setEphemeralState()`), query and ordering change detection. |
| `src/core/scroll-preservation.ts` | `ScrollPreservation`: the pixel position each view saves and restores. |
| `src/core/virtual-scroll.ts` | `getScrollAnchor()`, `getAnchorTop()`, `anchorRestoreScrollTop()`, `windowCountKeepingEnd()`. |
| `src/bases/change-detection.ts` | `chooseRenderPath()`, `findMovedPaths()`. |
| `src/bases/scroll-pin.ts` | `captureScrollPin()`, `scrollPinDrift()`, `scrollerAnchors()`. |
| `src/bases/utils.ts` | `getTopmostVisibleGroupIndex()`, `scrollToGroupIndex()`. |
| `src/core/keyboard-nav/card-reveal.ts` | `revealCard()`, `revealIfClipped()`, `alignCardForReveal()`. |

`src/bases/full-screen/` writes no `scrollTop`. On Android, scroll anchoring absorbs a height change of a spacer already in place; it does not absorb the spacer's insertion, and the first hide keeps the list still another way (see [full-screen.md](full-screen.md#case-b-first-hide-no-spacer)). The iOS lift layout never writes it.

## Triggers

| Trigger | Restore that runs | Grid / Masonry difference |
|---|---|---|
| **First render** | Full render with no cards to anchor on: `restoreEphemeralScroll()` when Obsidian handed state, else `restoreAfterRender()`, which writes nothing with no saved position, so the pane starts at the top. | — |
| **Update, `skip` path** | `restoreEphemeralScroll()`, else `restoreAfterRender()`; then `endSkipPath()` (`CardViewShared`) runs the underfill check in the same task. The check's reads force no layout there: `isPaneHidden()` read the pane's height at the top of the update, and a `scrollTop` write dirties none. | — |
| **Update, `in-place` path** | No restore write. Heights the redrawn cards change are corrected by the layout-pass corrections. | Grid leaves them to the card observer (`remeasureMountedCards()`) and, for replaced cards, the mount remeasure under the scroll pin. Masonry's `updateCardsInPlace()` calls `remeasureAndReposition()` itself when a card's height changed and `correctionBlocked('ignore')` allows it. |
| **Update, `reorder` path** | `updatePropertyOrder()` ends with `restoreEphemeralScroll()`, else `restoreAfterRender()`. | — |
| **Full render, order unchanged** (a setting, a formula, a display setting, a forced render) | Redraw anchor, captured without exclusions. A settings change beyond the property list in a view past its first batch resets the batch and the pane to the top instead. | — |
| **Sort or grouping change** (`consumeOrderingChange()`) | Top reset. No anchor is captured. | — |
| **Search change that changes the card set** (`consumeSearchChange()`) | Top reset, then `scrollToSearchGroupTarget()` in a grouped view. | — |
| **Filter edit or view switch** (`consumeQueryScopeChange()`) | Top reset, on the update carrying the new results. | — |
| **Card set changed by the notes** (`cardSetChangedByNotes`: a note created, deleted elsewhere, edited into or out of the filters, or moved by the sort) | Redraw anchor skipping moved cards (`excludePaths` from `findMovedPaths()`), with the window kept to the end (`windowCountKeepingEnd()`). At the top edge (`anchorsNoteDrivenRedraw()`), no anchor unless a card holds focus before the content load: `restoreAfterRender()` writes nothing there, so the pane stays at the top with notes sorted to the front in view. | — |
| **Keyboard delete** (`pendingDeleteFocus`) | Both resets gated off; no anchor, so `restoreAfterRender()`; then `consumeDeleteRender()` writes the recorded `scrollTop` and reveals the successor. | The successor rule differs (`resolveInGroupSuccessor()`); the scroll steps do not. |
| **Delete made elsewhere** (`takeDeletionOnlyChange()`) | Both resets gated off; redraw anchor as for a note-driven change. | — |
| **Back/forward navigation** (`setEphemeralState()`) | The next update's path consumes `scrollRestoreState` through `restoreEphemeralScroll()`. A first render also sizes its window from it. | Masonry's state carries a mount estimate profile (`buildMountEstimateProfile()`); Grid's never does. |
| **Shuffle** (`shuffle()` → `pendingShuffleScroll`) | Full render with no anchor: the top for the first group or an ungrouped view, else `scrollToGroupIndex()` to the group that was at the pane top. | — |
| **Group collapse** (`toggleGroupCollapse()`) | Surgical, on an idle view: when the heading had scrolled past the pane top, `scrollTop` moves by the heading's distance above it, bringing the heading to the top. A collapse queued behind a pending full render, a batch or an expand's load writes nothing and does not bring a clipped heading to the top: the full render its update replays runs its own restore, or the pending render's tail does. | — |
| **Group expand** (`expandGroup()`) | No write. One below a group the render budget cut short draws nothing, and the batches add its cards below the pane. An unfold queued behind a load is drawn by a full render, with that render's restore. | — |
| **Fold all / unfold all** | Full render (both through `invalidateRender()`); the redraw anchor, dropped when its group is folded (`displayIndexOf()` returns -1), which leaves `restoreAfterRender()`. | — |
| **Resize** | Each view's own restore, then the resize settle (`scheduleResizeSettle()`) on every width change. | Grid writes only on a column change (`updateColumns()`), parking the anchor one gap below the pane top. Masonry writes in its proportional fast path (`anchorRestoreScrollTop()`, or the gap for a focused anchor); its full-measure path writes nothing. |
| **Tab switch in the same pane** | `ScrollPreservation` saves on switching away and restores on switching back (`active-leaf-change`). | — |
| **Hidden pane revealed** (`replayHiddenRender()`) | With laid-out cards at the same width: the update chooses its own path, usually `skip`. Otherwise a forced full render with the redraw anchor when cards exist. | Grid replays only on a 0 → positive width (`lastNonZeroObservedWidth`); Masonry on any positive width while `pendingHiddenRender` holds (`lastLayoutWidth`). |
| **Popout move** (`handleDocumentChange()`) | Forced full render, entries unchanged, so the redraw anchor. | — |
| **Full screen bars on phone** | No plugin write. Android: scroll anchoring absorbs a height change of a spacer already in place; at the first hide, the spacer's insertion, the bars' collapse and the height lock's removal keep the list still. iOS: the lift layout moves nothing on screen but the bars. | The lift switches the pane's `overflow-anchor` off, so `scrollerAnchors()` is false and Grid's model correction runs there. |
| **Keyboard navigation reveal** | `revealCard()` / `revealIfClipped()`: `scrollTo()` on the card's scroll port only (`scrollPortTo()`), to the landing line, or to 0 for a top-row card when the port is the view's own scroller; an outer scroller (the host note) moves only as far as keeps the card in sight; `scrollIntoView()` only when there is no port. Then a drift correction once the scroll stops. | — |
| **Batch append** | No restore write: cards append below the pane. | Grid's `appendBatch()` ends with `syncVirtualScroll()` once the user has scrolled, which runs under the scroll pin. |
| **Cards resizing on screen** (image loads, mount remeasures, lock releases, a CSS change) | Layout-pass corrections. | Grid: the scroll pin, the browser's own anchoring, or the model correction. Masonry: `remeasureAndReposition()`, which a CSS change reaches through `relayoutAfterCssChange()` (see [config-reactivity.md](config-reactivity.md#masonry-relayout-after-a-css-change)). |
| **Plugin reload** | Rebuilt views start at the top, by decision. See [config-reactivity.md](config-reactivity.md#plugin-reload-rebuilds-stale-views). | — |

## Precedence within one render

Both views run the same order:

```
processDataUpdate()
  │
  ├─ chooseRenderPath()
  │    ├─ skip ─────► restoreEphemeralScroll() ── none ──► restoreAfterRender()
  │    ├─ in-place ─► no restore write
  │    ├─ reorder ──► updatePropertyOrder(): restoreEphemeralScroll() ── none ──► restoreAfterRender()
  │    └─ full ─────► below
  │
  │  FULL RENDER, BEFORE THE CONTENT LOAD
  ├─ shuffleScroll ← pendingShuffleScroll (taken into a local, field cleared)
  ├─ redrawAnchor ← getScrollAnchor()
  │     when cards exist, (orderUnchanged || anchorsOnNotes),
  │     !orderingChanged and no shuffle target
  │     anchorsOnNotes = cardSetChangedByNotes && anchorsNoteDrivenRedraw():
  │       off the top edge, or a card holds focus (read before the load)
  ├─ searchGroupTarget ← captureSearchGroupTarget()
  │     when searchChanged, the path set changed and !orderingChanged
  ├─ TOP RESET: scrollTop = 0, clearSavedPosition()
  │     when (orderingChanged || (path set changed && userChangedQuery))
  │     && !deleteRender && !deletionOnly
  ├─ BATCH RESET: virtualItemCount = 0, scrollTop = 0, clearSavedPosition()
  │     when settingsBeyondOrderChanged, past the initial batch, and no delete
  │
  │  FULL RENDER TAIL (cards drawn, container height held)
  ├─ first match wins:
  │    1. shuffleScroll ──────────► 0, or scrollToGroupIndex()
  │    2. restoreEphemeralScroll()
  │    3. redrawAnchor ───────────► anchorRestoreScrollTop(), no write if the card is gone
  │    4. restoreAfterRender()
  ├─ 5. scrollToSearchGroupTarget() ── after 1-4, so it overrides them
  ├─ mountDeferredCards() (windowed render), height hold removed
  ├─ 6. consumeDeleteRender() ── scrollTop = pending.scrollTop, revealIfClipped()
  ├─ restoreCardFocus() ── never scrolls
  └─ recordCurrentPosition()
```

- **Shuffle beats back/forward state**: the shuffle branch clears `scrollRestoreState`, or the next render would restore it and pull the pane off the shuffle target.
- **Back/forward state beats the anchor**: `restoreEphemeralScroll()` runs before the redraw anchor is read, so a pending state wins over a config change landing in the same render.
- **A reset makes the pixel restore a no-op**: the resets clear the saved position, and `restoreAfterRender()` writes only a saved position above 0.
- **The search group target follows a reset**: it exists only when the search changed the path set, which also triggers the top reset, so no anchor competes with it.
- **The delete restore is last**: a delete render captures no anchor (`cardSetChangedByNotes` excludes it, and its path set changed), so the pixel restore runs, then the delete writes its recorded `scrollTop` again and reveals the successor.
- **The redraw anchor has no fallback**: when `getAnchorTop()` finds no card for the anchor's path, the tail writes nothing, and the pixel restore does not run.
- **The anchor survives only in display order**: `displayIndexOf()` drops an anchor whose group is folded, and the window grows to hold an anchor past it.

### Per-view differences in the tail

| Step | Grid | Masonry |
|---|---|---|
| **Anchor read** | `getAnchorTop()` over the offsets `refreshGroupOffsets()` read after drawing. | `updateCachedGroupOffsets(true)` right before `getAnchorTop()`. |
| **Positions read** | Recorded `y` from the CSS Grid rows just measured. Rows that later settle at new heights are held by the scroll pin or the browser's own anchoring. | Positions the synchronous layout pass already wrote. Later height changes go through `remeasureAndReposition()`. |
| **Fill check** | `checkAndLoadMore()` after `recordCurrentPosition()`. | A frame later, from `setupInfiniteScroll()`. |

## Mechanisms

### Pixel position (`ScrollPreservation`)

- **Records**: `savedScrollTop`, per view instance, created when the view has a leaf id. A rAF-throttled `scroll` listener saves the position while the pane has content taller than itself.
- **Tab switch**: on `active-leaf-change`, switching away to a leaf in the same parent saves the position, and switching back restores it. Every base in a note resolves the note's leaf, so the leaf id is matched only against this event.
- **Writes**: `restoreAfterRender()` writes the saved position when it is above 0 and the pane is connected.
- **Recorded after a full render**: `recordCurrentPosition()` is each full render's last scroll step. The listener saves a frame after a scroll event, so an update replayed in the same task would otherwise restore the position from before the render. See [config-reactivity.md](config-reactivity.md#updates-that-wait).
- **Cleared**: `clearSavedPosition()` by the top and batch resets, the shuffle target and every ephemeral restore.

### Back/forward state (`restoreEphemeralScroll()`)

- **Records**: `getEphemeralState()` returns an `AnchorScrollState`: the topmost visible card's path, offset and index, the column count, the window's card count and the scroll height. Masonry adds a mount estimate profile.
- **Intake**: `setEphemeralState()` validates the state and copies it into `scrollRestoreState`, consumed once, and `deferredMountState`, which sizes a windowed render's placeholders. Every completed full render and the `skip` path clear `deferredMountState`. A `LegacyScrollState` (`top`, `count`, `height`) is still accepted.
- **Window**: a fresh window (`virtualItemCount === 0`) loads to two panes past the anchor index, or, for a legacy state, the fraction of the old count above the pane bottom times `EPHEMERAL_OVERFETCH`, never below the initial batch.
- **Writes**: the anchor card at its saved offset when the column count held, else one gap below the pane top (`anchorRestoreScrollTop()`); 0 when the card is gone; a legacy state's `top`. Then it clears the saved pixel position.
- **Consumed even when it cannot write**: on a disconnected pane or one with no scroll height it returns false with the state already dropped, and the caller falls through to its next restore.

### Redraw anchor

- **Records**: `getScrollAnchor()` picks the topmost, then leftmost, mounted card with at least 1px in the pane, skipping `excludePaths`, and records its path, offset above the pane top and index.
- **Note-driven exclusions**: `findMovedPaths()` returns every previous card the update removed and every survivor outside the longest run that kept its previous relative order. It reads `lastMtimes` before `commitMtimes()` replaces it, and runs only when an anchor will read it.
- **Window**: the index is recomputed in display order (`displayIndexOf()`), and the window grows to two panes past it. A note-driven redraw also carries its count through `windowCountKeepingEnd()`.
- **Writes**: `anchorRestoreScrollTop()` in the full render tail.
- **In depth**: [config-reactivity.md](config-reactivity.md#full-re-render).

### Top and batch resets

- **Top reset**: `scrollTop = 0` before the content load, when the user changed the ordering or the card set through the query. Gated off for any delete.
- **Batch reset**: a settings change beyond the property list in a view past its first batch drops the window to the initial batch and the pane to the top. Gated off for any delete. Which hashes feed it is in [config-reactivity.md](config-reactivity.md#settingshashexcludingorder).
- **Height hold**: the full render sets `--dynamic-views-preserve-height` with the `dynamic-views-height-preserved` class before clearing the container, and removes it after the restore, so the clear cannot clamp `scrollTop`. The end-of-view line goes in before the restore (`showEndIndicatorIfComplete()`).

### Shuffle and search group targets

- **Shuffle**: `shuffle()` records the group at the pane top (`getTopmostVisibleGroupIndex()`) in `pendingShuffleScroll`. The full render takes it into a local before its load, so a shuffle made meanwhile keeps its target for the replay. The `skip`, `in-place` and `reorder` paths drop it. Group 0 and an ungrouped view go to 0, since aligning to the first section's top would move a pane already at the top.
- **Search**: `captureSearchGroupTarget()` reads the key of the group at the pane top before the render empties the container. The window grows to hold that group's first card (`findGroupFirstIndex()`), and `scrollToSearchGroupTarget()` aligns its section with the pane top unless it is the first group or the search emptied it.

### Delete focus

`recordPendingDeleteFocus()` records the deleted card's `scrollTop` beside its position. The delete's own render (`deleteRenderFor()` returns its record) gates both resets off, and `restoreFocusAfterDelete()` writes the recorded position again before `revealIfClipped()` scrolls an off-screen successor into view. See [keyboard-nav.md](keyboard-nav.md#delete-restore).

### Resize anchoring

Each view restores during the resize, then the shared settle pass corrects what that restore predicted from stored heights.

| Step | Grid | Masonry |
|---|---|---|
| **Anchor** | `getScrollAnchor()` with `preferredPath: resizeRestoreAnchorPath()` (the settle anchor, else the visibly focused card). | The same. |
| **Restore** | Column change only: the anchor one gap below the pane top (`resizeTopGap()`), after the forced layout in which the browser's own anchoring has already moved `scrollTop`. | Proportional fast path (`source === 'resize-observer'` with unmounted items), which alone captures the anchor: the gap for the preferred card, else `anchorRestoreScrollTop()` with `resizeTopGap()` as the gap, so a column change parks the anchor where Grid's does, below the notch band in full screen. The full-measure path writes nothing and leaves the re-anchor to the settle pass. |

The settle pass (`scheduleResizeSettle()`, `CardViewShared`):

- **Width changes only**: a height change cannot reflow columns, and a mount or unmount changes the container height. Width 0 is ignored, so a tab switch back at the same width is a no-op, and the first width only seeds `lastSettleWidth`.
- **One anchor per burst**: the visibly focused card, else the per-scroll or idle top-left record while its card is mounted, else a live DOM read (`resizeAnchorPath()`). Re-picking per frame would follow the drag instead of resisting it.
- **Every frame**: `parkAnchorAtMark()` puts the card one gap below the pane top, or up to a pixel above it, never below. An anchor inside the container's top inset goes to 0.
- **Ends**: after `RESIZE_SETTLE_MAX_FRAMES` with `RESIZE_SETTLE_STEADY_FRAMES` steady frames, or at `RESIZE_SETTLE_HARD_CAP_FRAMES`. A resize event renews the budget.
- **Yields**: to a genuine user scroll (`watchUserScrollIntent()`), to a different visibly focused card, and, in a burst that began mid-scroll on mobile, to surviving momentum (the momentum fuse).
- **Landed card**: the card the pass released at its mark stays the top-left record while it sits there (`landedAnchorPath`), so repeated resizes keep one card at the top.

### Layout-pass corrections

Card heights that change on screen move every card below them. Grid holds a pass still with the scroll pin, leaves observer remeasures to the browser's own anchoring where `scrollerAnchors()` holds, and otherwise applies the model correction in `remeasureMountedCards()`. Masonry's `remeasureAndReposition()` writes the weighted median of per-column deltas, with no `scrollerAnchors()` gate: the cards are absolutely positioned, so the browser's own anchoring does not move the pane for a card's height change (measured in a desktop popout: a card growing 150px in the pane left `scrollTop` unchanged), and the write sets an absolute target from the `scrollTop` read before the relayout. Every compensating write records its landing (`noteCompensatingWrite()`), and every one waits out a keyboard smooth scroll (`isKeyScrollRunning()`). See [grid-layout.md](grid-layout.md#6b-scroll-pin), including [the key-scroll guard](grid-layout.md#key-scroll-guard) and [compensating writes](grid-layout.md#compensating-writes).

### Keyboard reveal and full screen

- **Keyboard reveal**: `planCardReveal()` picks the landing edge and `revealCard()` scrolls. See [keyboard-nav.md](keyboard-nav.md#reveal).
- **Full screen**: see [full-screen.md](full-screen.md#spacer-system-android) for the Android spacer.

## Measured pitfalls

### Native Bases keeps pixels, not cards

**Observed**: 2026-12-03, Obsidian 1.16.0.

- **Precondition**: a note added above the visible cards, restored as a pixel position.
- **Behavior**: native Bases Cards keeps the scroll pixel position, so the visible cards shift down one slot. Grid and Masonry do the same through `scrollPreservation.restoreAfterRender()` wherever they restore pixels.
- **Measured at the top**: 70 notes created at once under a created-time sort, newest first, left native Cards and Table at `scrollTop` 0 with the new notes in view. A Grid anchoring on its first card moved 1139px down and a Masonry 1122px, so a note-driven redraw at the top edge anchors nothing (`anchorsNoteDrivenRedraw()`).
- **Measured away from the top**: native Cards at 3000 stayed at 3000, and the cards on screen moved 70 slots down. The card views hold those cards in place instead.
- **A focused card keeps the anchor at the top**: the focus restore never scrolls, so dropping the anchor there would leave the focus on a card the new notes pushed off screen.
- **Focus taken during the load restores without the anchor**: `anchorsOnNotes` is decided before the content load, so a card focused during it leaves the render unanchored. The view passes `staysAtTop` to `captureRedrawFocus()`, which captures that focus at the rebuild, and the pane stays at the top.

### A pixel restore after a Grid full render lands rows away

- **Precondition**: a Grid full render after a reorder the data caused, here an edit lifting a note from below the pane to the front of a modified-time sort, restoring only the pixel position.
- **Measured**: the pane landed 30 cards (6 rows) earlier, and `applyScrollPin` corrected only 87px. The full render rebuilds the rows above at new heights.
- **Consequence**: pixel restores after a Grid full render are unreliable. The note-driven path anchors on a card instead (`excludePaths` from `findMovedPaths()`).

### Skipping changed cards can skip every card

- **Precondition**: a formula reading `this`, whose result changes on every card at each `file-open` or rename of the open note.
- **Measured**: an anchor that skipped every changed card (`changedPaths`) skipped all of them, fell back to the pixel position and put Grid 35 rows off.
- **Consequence**: the anchor skips only cards that moved in the order (`findMovedPaths()`, a longest increasing run over previous ranks).

### A kept window drops the last card at the scroll end

- **Precondition**: a note-driven redraw at the scroll end, while the window's card count equals the entry total.
- **Measured**: keeping the previous window's card count dropped the last card and the end-of-view line (47px) when the height hold came off, and the browser clamped `scrollTop`.
- **Consequence**: `windowCountKeepingEnd()` grows the window to every entry when the previous window already covered every entry.

### A query-scope change must wait for new data

- **Precondition**: a filter edit or view switch, followed by a plugin-internal update (late config recheck, trailing throttle, pending replay, settings event) before Bases delivers the new results.
- **Mechanism**: every Bases notification brings a new data object, and none arrives while a query re-run scans. The plugin's own updates reuse the previous data.
- **Measured**: reporting the change on such an update let the new results open mid-list, at 395px instead of the top.
- **Consequence**: `consumeQueryScopeChange()` reports the change only on an update carrying a data object Bases delivered after it.

### A hidden render replays in full only when it must

- **Precondition**: an update that landed while the pane was hidden (`pendingHiddenRender`).
- **Behavior**: the reveal replays it as a full render only with no cards yet, or at a width other than the one the cards were laid out at (`replayHiddenRender(keepsLayout)`). Otherwise the update chooses its own path and keeps the cards and scroll.

### Probing

- **Dispatch a scroll event after setting `scrollTop`**: native table keeps its position as a fraction (`lastScroll` on the view) that only a `scroll` event refreshes. A probe that sets `scrollTop` without dispatching a `scroll` event leaves it stale, and the next update restores the old fraction. Dispatch `new Event('scroll')` and wait before comparing.
- **Check visibility before a reveal probe**: a popout occluded by another window reports `document.visibilityState` `hidden` and gets no ResizeObserver delivery, so a reveal never replays there.
