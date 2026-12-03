---
title: Keyboard navigation
description: Spatial arrow-key navigation across card views — activation modes, the reveal, the roving tab stop, the Mod+Arrow open, per-container focus state, virtual rect navigation, the delete and redraw focus restores, and popout rebinding.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
---
# Keyboard navigation

The keyboard navigation system provides spatial arrow-key navigation across card views. Two activation modes: hover-to-start (hover card, press arrow) and tab-to-start (Tab into container focuses first card). The core navigation logic lives in [keyboard-nav/](../../src/core/keyboard-nav/), wired imperatively from the view classes.

## Files

### Shared

| File | Role |
|---|---|
| [keyboard-nav/index.ts](../../src/core/keyboard-nav/index.ts) | Entry point the views and the card renderer import from: `handleArrowNavigation()` (2D spatial nav), `setupHoverKeyboardNavigation()` (capture-phase keydown), `isImageViewerBlockingNav()`, the modal guard, and re-exports of the folder's public API. |
| [keyboard-nav/nav-target.ts](../../src/core/keyboard-nav/nav-target.ts) | Pure target math: `VirtualCardRect`, `toVirtualCardRect()`/`writeVirtualCardRect()`, `findNavigationTarget()` and its row and column-only walkers, `reachFrom()`/`gapBelow()` (vertical bypass cap), `isArrowKey()`, `isVerticalKey()`. |
| [keyboard-nav/card-reveal.ts](../../src/core/keyboard-nav/card-reveal.ts) | Reveal: `planCardReveal()`, `verticalRevealBlock()`, `revealCard()`, `revealIfClipped()`, the scrollers above the port (`keepInOuterScrollers()`), the report of each smooth scroll issued (`SmoothScrollReport`), the drift correction, and the in-flight reveal token (`cancelPendingReveal()`). |
| [keyboard-nav/focus-state.ts](../../src/core/keyboard-nav/focus-state.ts) | Per-container state in a module-private `WeakMap`: `setKeyboardNavActive()`/`isKeyboardNavActive()`, ring fade, `holdKeyboardNavAcrossDelete()`/`lapseKeyboardNavHold()`/`releaseKeyboardNavHold()` (delete hold), `setCardRingHeld()` (ring without focus), `holdsFocus()` (virtual-scroll cull guard), `initializeContainerFocus()` (focusin/focusout handlers). |
| [keyboard-nav/delete-successor.ts](../../src/core/keyboard-nav/delete-successor.ts) | Pure delete successor resolvers: `resolveSuccessorIndex()`, `resolveEmptiedGroupSuccessor()`, `findNearestIndex()`. |
| [keyboard-nav/selectors.ts](../../src/core/keyboard-nav/selectors.ts) | Card selectors shared by `focus-state.ts` and `index.ts`. |
| [content-visibility.ts](../../src/core/content-visibility.ts) | `CONTENT_HIDDEN_CLASS`, removed from a focus target before `.focus()` through `CardViewShared.unhideFocusTarget()`, and the records of cards whose responsive classes or text preview clamp a pass skipped while hidden, which that un-hide reads. |
| [styles/_focus.scss](../../styles/_focus.scss) | Card focus ring via `.dynamic-views-keyboard-nav .card:is(:focus, .dynamic-views-ring-held)::after` box-shadow. |
| [styles/_image-viewer.scss](../../styles/_image-viewer.scss) | Suppresses the focus ring on the card the open image viewer came from. |

### Bases

| File | Role |
|---|---|
| [shared-renderer.ts](../../src/bases/shared-renderer.ts) | `CardKeyboardNavHooks`, the hooks a view hands every card. Card keydown handler (Enter/Space/Arrow/Escape), the Mod+Arrow open (`openWhileNavigating()`), roving tabindex (`moveTabStop()`, `handOffTabStop()`), focus/blur state, delete key binding and its `onCardDeleteRequested`/`onCardDeleteSettled` reports. |
| [card-view-shared.ts](../../src/bases/card-view-shared.ts) | Wiring both views share: the card hooks (`keyboardNavHooks`), `registerKeyboardNavigation()` (`setupHoverKeyboardNavigation`), `bindKeyboardNavContainer()` (`cardContainerRef`, `reattach()` and `initializeContainerFocus` on each full render's container), `getKeyboardNavContainer()`, `getVirtualRects()`, the un-hide of a focus target (`unhideFocusTarget()`), the cull guard (`isCullExempt()`), the tab stop's placement in the pane (`placeTabStopInPane()`), the reveal's smooth-scroll report (`noteRevealScroll()`), the pending-delete record and its restore, and the redraw focus restore (`captureCardFocus()`/`restoreCardFocus()`). |
| [grid-view.ts](../../src/bases/grid-view.ts) | Grid's hooks: `mountVirtualItemByIndex()`, `resolveInGroupSuccessor()`; its card feed is the keyboard-nav container. Captures and restores focus around its full render and `updateCardsInPlace`. |
| [masonry-view.ts](../../src/bases/masonry-view.ts) | Masonry's hooks: `mountVirtualItemByIndex()`, `resolveInGroupSuccessor()`; its masonry container is the keyboard-nav container. Captures and restores focus around its full render and `updateCardsInPlace`. |

## Focus terminology

- **DOM focus** = browser's native `document.activeElement`
- **Visible focus** = `isKeyboardNavActive(container)` is true: the container carries `dynamic-views-keyboard-nav`, so the focused card's `::after` draws the focus ring (`_focus.scss`)
- A card can have DOM focus without visible focus (after mouse click)
- Visible focus requires explicit keyboard activation

## Container state

### `ContainerFocusState`

Kept per keyboard-nav container in a module-private `WeakMap` in [focus-state.ts](../../src/core/keyboard-nav/focus-state.ts), never as properties on the element, so it is typed without widening `HTMLElement` and lives exactly as long as its container. Read through `isKeyboardNavActive()` and written through `setKeyboardNavActive()`, its single writer, which keeps the state and the container class in step. A full render's new container starts with nav off.

| Field | Type | Purpose |
|---|---|---|
| `active` | `boolean` | Whether the ring shows. Set on keyboard activation, cleared on Escape, a click or focusout. |
| `focusCleanup` | `() => void` | Removes the focusin and focusout listeners, and prevents their duplicate registration via `initializeContainerFocus()`. |
| `ringFadeTimer` | `number` | Closes the window in which the ring may fade in. The ring and the card border share one `box-shadow`, so CSS cannot time them separately — `dynamic-views-keyboard-nav-fading` lifts the suppression for the fade in, and this timer removes it once the fade is over. |
| `deleteHold` | `boolean` | True while a delete is in flight, which makes `handleFocusout` return early, so neither of the delete's prompts taking focus can deactivate nav. Set by `holdKeyboardNavAcrossDelete()` at the keypress and held for as long as the prompt is open. Cleared by `releaseKeyboardNavHold()` on cancel and by `focusCleanup`. |
| `deleteHoldTimer` | `number` | Ceiling on a completed delete's hold, armed by `lapseKeyboardNavHold()` once the prompt settles `true`. The delete's own render normally replaces the container first. The ceiling used to run from the keypress, so it expired while the user read the confirmation, and the unlinked-attachment prompt's focusout then switched nav off. |

### `CardNavMemory`

Defined in `src/types.ts`. Held as `cardNavMemory`, an instance field on `CardViewShared`, which both views extend. What keyboard navigation remembers about the view's cards between presses; the ring, its fade and the delete hold are the per-container state above instead.

| Field | Type | Purpose |
|---|---|---|
| `lastFocusedPath` | `string \| null` | Path of the note a card last took focus on, null before any has. Updated through the card hooks' `onFocusChange`, which each card's own focus listener calls. Read by `placeTabStopInPane()` (see [Roving tabindex](#roving-tabindex)). |
| `hoveredCard` | `HTMLElement \| null` | Currently hovered card element. Set by the `onHoverStart`/`onHoverEnd` callbacks `renderCard` hands the card's hover intent (`setupCardHoverIntent`), whose end also runs when the image viewer closes with the cursor off the card. Read by `setupHoverKeyboardNavigation` via `getHoveredCard()` getter. Cleared by `bindKeyboardNavContainer()` on every full render, whose aborted card listeners fire no `pointerleave`, and by `forgetHovered()` when its card unmounts or an in-place update replaces it. |

## Roving tabindex

One card has `tabindex="0"` (the "focusable" card), all others have `tabindex="-1"`. The renderer keeps that one stop as cards mount and unmount; the view decides where it sits.

- **Where it sits**: On the card the user last focused while all of it shows in the pane — mounted, not content-hidden, wholly inside the view's scroll pane — so Shift+Tab out and Tab back in returns to it. In every other case, on the top-left card that shows whole, or, when no card fits the pane (cards taller than it), on the card that shows most of itself (`tabStopCardInPane()`): that card is cut by the pane's edge or has scrolled out of it, a full render left it unmounted, its note left the results, or no card was ever focused.
- **Whole, not partly**: Chromium's focus scroll centers a card that fits the pane but shows only in part, and scrolls a card taller than the pane only to its nearest edge, not at all when it covers the pane. Measured (Obsidian 1.15.1, Chrome 150): Tab onto a card 56px above the pane top moved the pane 393px; on a 420px card in a 185px pane, no scroll when it covered the pane, 57px when cut at one edge, 300px when only 3px of it showed, so the fallback takes the card showing most.
- **Why**: Tab then never lands outside the pane, so the browser's focus scroll never throws the pane back. Measured before: from `scrollTop` 2700 to 693 onto a stand-in at the top of the mounted window, and, in Grid, from 1766 to 0 onto the first card after a config edit, which every full render made the stop.
- **Remembered by path**: `cardNavMemory.lastFocusedPath`, which each card's focus listener writes through `onFocusChange`. A path survives a full render and a group collapse, both of which renumber items.
- **Placed at idle and at the Tab press**: `recordIdleTopLeft()`, at scroll idle and at the end of every full render, ends in `placeTabStopInPane()`, which moves the stop through the renderer's `moveTabStop()`. The idle placement goes stale mid-scroll and after a group fold or an in-place update, so `onScrollKey` also runs `placeTabStopForTab()` on a Tab press aimed at the view (its own leaf or body) from outside its card container, in the capture phase, before the browser picks the next element. Measured: Tab mid-scroll landed on the card in the pane with no scroll, where the idle-placed stop threw the pane from 1384 to 0. A Tab from inside a card moves among its controls and leaves the stop alone. Card visibility is judged by rects (`fitsInPane()`), notch band included.
- **A Tab into the view stops the scroll under way, once**: when a wheel event reached the view's scroller within `GLIDE_QUIET_MS` (80ms), `holdGlideForTab()` adds `dynamic-views-glide-hold` (hidden overflow, plus `overscroll-behavior: contain`) in the Tab keydown; with no scroll under way it holds nothing. The hold stops the whole gesture moving the pane, finger travel and glide alike, since web content cannot tell them apart (`WheelEvent.momentum` is behind a Blink flag that is off). It ends when the gesture goes quiet for `GLIDE_QUIET_MS`, after `GLIDE_HOLD_CAP_MS` (1.5s), or at the first wheel event of a new gesture: Chromium latches a gesture to one scroller at its first wheel event, the only one it sends blocking, so a non-passive listener the hold adds for its lifetime sees that event alone as `cancelable` (measured with synthetic gestures, Chrome 150). `contain` keeps a gesture that begins under the hold latched to the view's scroller; without it Chromium skips a scroller it cannot scroll and hands the whole gesture to the note around an embed, or to nothing. Off desktop the hold uses `dynamic-views-momentum-kill` and the quiet-gap release only, since both Chromium findings are unmeasured in WebKit. A finger flick sends no wheel events, so on mobile a Tab while the view is still in motion (`scrollWasInMotion()`) ends the glide with `killMomentum()`'s two frames of hidden overflow instead (measured on iPhone); on desktop, scroll motion with no wheel events (a key, scrollbar or programmatic scroll) is left alone. Programmatic scrolls still run under hidden overflow, so arrow navigation works during the hold. Two frames after the Tab, unless a new gesture has already ended the hold, once focus has landed and the slip has painted, `revealIfClipped()` brings the focused card fully into view with an instant jump, as a held arrow key's reveal does, instead of waiting for the glide to end (measured: up to 945ms later), taking back the 2–14px the glide slips between the keydown and the hidden overflow taking effect. Measured on macOS: a trackpad glide is a stream of uncancelable wheel events; a single `scrollTop` write or two frames of hidden overflow let it carry on, and resetting `scrollTop` in a `scroll` listener jittered, since the compositor paints each step first.
- **Between placements**: The renderer keeps exactly one stop. The first card to mount while no mounted card carries it takes it, so Tab can always enter the view: on a first render, the first card. A card unmounting with the stop hands it to the next slot's card, else to the first mounted card (`handOffTabStop()`), and its note's card takes the stop back when it mounts again (`tabStopHandOffPath`), as when an in-place update or Grid's column change rebuilds it. The next placement moves any of these picks that lies outside the pane.
- **A focused card keeps the stop**: while a card in the view holds focus, `placeTabStopInPane()` leaves the stop on it wherever it has scrolled, so Tab and Shift+Tab from it leave the base in page order. Moving the stop to a card on screen let Tab from the focused card land on that card whenever it came next in the page (measured: the focused card scrolled above the pane, the stop moved to a card on screen, and Tab went there).

## Navigation algorithm

`handleArrowNavigation()` uses 2D spatial positioning:

1. Collect all card positions (stored `VirtualCardRect[]`)
2. For each candidate card, check directional validity:
   - ArrowDown/ArrowUp: candidate must be below/above AND in same column (within 5px tolerance)
   - ArrowLeft/ArrowRight: candidate must be to left/right (no column constraint)
3. Score by weighted distance: `primaryAxisDist + crossAxisDist * 0.5`
4. Focus nearest valid candidate, scroll into view (see [Reveal](#reveal))

### Vertical bypass cap

A strict same-column match with no cap on distance can sit several rows below the nearest row — Down/Up would then leap over every row (or group) in between, since pure distance-minimization always prefers a same-column card however far away over an off-column one nearby.

So Up/Down in `findNavigationTarget()` always run both passes — the strict same-column one and a relaxed any-column one (weighted so row order dominates column alignment, via `ROW_PRIORITY` in `findBestTargetIndex()`) — rather than only falling back to the relaxed pass when the strict one finds nothing. The strict candidate wins only when its `reachFrom()` distance (how far past the current card it starts, clamped to zero so an overlapping neighbor never outranks a genuine candidate) does not exceed the relaxed candidate's by more than `gapBelow()`'s tolerance.

That tolerance is derived, not tuned: the smallest positive reach among all candidates IS the gap to the nearest row, so the same formula holds at any card gap and any row heights. A fixed fraction of card height was rejected — a 200px card with the Card gap slider at its 64px maximum would give a tolerance of 50, below the actual gap, and bypass the very next row on a straight-down press.

### Reveal

`planCardReveal()` picks where the target lands (`nearest`, `start` or `end`), and `revealCard()` runs the scroll through `alignCardForReveal()`.

| Press | Scroll | When |
|---|---|---|
| **First press, `nearest`** | Smooth | At once |
| **First press, `start` / `end`** | Smooth | Two frames out, after the target's mount layout lands |
| **Key repeat (`e.repeat`)** | Instant | At once, in the same task as the focus, then re-asserted instantly two frames out |

- **Why repeats jump**: A held key repeats every 30–80ms, and each repeat restarted the smooth scroll from rest before it gathered speed. Measured at the 75ms macOS repeat: the pane gained ~35px per repeat against a ~140px row, so after 30 repeats the ring sat 2310px below the pane in Grid and 201px in Masonry, and caught up only on release.
- **Why the jump is synchronous**: Focus moves at keydown. A scroll deferred by even two frames paints those frames with the ring outside the pane. Scrolling in the same task means the next paint shows both.
- **The two-frame re-assert** covers the mount layout work that the synchronous jump cannot see, the same reason the smooth path waits.
- **A superseded reveal stands down**: `inFlightReveal` holds the one reveal in flight as a token, and each pending two-frame step and drift correction sample checks it. Without the check, a fast repeat rate let the previous card's re-assert fire after the next repeat's jump and pull the pane back a row.
- **The port alone takes the alignment**: `scrollPortTo()` scrolls the planned port, then each scroller above it (`keepInOuterScrollers()`) by the least that keeps the card in sight, as when the note around a base has scrolled part of the view away.
- **A target already in the port still comes into the note's view**: `planCardReveal()` measures the port only, so a card wholly inside the view's own pane gets a null block even when the note has scrolled it out of sight. `revealCard()` and `revealIfClipped()` then still run `keepInOuterScrollers()`, smooth on a first press and instant on a repeat.
- **Each smooth scroll is reported**: `revealCard()` calls its `onSmoothScroll` (`ArrowNavigationInputs.onSmoothScroll`, or `revealIfClipped()`'s for the delete restore) with each scroller a smooth scroll moves, and the view's `noteRevealScroll()` stamps its key-scroll guard when that is its own pane. Only the reveal knows whether a press animates: a press onto a card in view scrolls nothing, and a repeat jumps. A scroll to where the port already sits is not reported, since it fires no `scrollend` and would hold the view's writes for the guard's whole ceiling. See [the key-scroll guard](grid-layout.md#key-scroll-guard).

**Observed**: 2026-11-26, Obsidian 1.15.1. Measured with trusted CDP key repeats at 75ms and 30ms: no frame put the focused card outside the pane in either view, holding Up or Down.

### Two paths

| Path | Data source | Virtual scrolling |
|---|---|---|
| **Virtual** | Pre-computed `VirtualCardRect[]` with stored x/y/width/height, handed over with the view's other inputs in one `ArrowNavigationInputs` object (`virtualRects`, `currentIndex`, `rowLayout`, `viewScroller`, `onMountItem`, `unhide`, `onSmoothScroll`). If the target is unmounted, `onMountItem()` mounts it first. See [grid-layout.md](grid-layout.md) and [masonry-layout.md](masonry-layout.md). | Yes |

## Activation flows

### Flow 1: Hover-to-start (`setupHoverKeyboardNavigation`)

1. User hovers card, presses arrow key
2. Capture-phase keydown on `ownerDocument` fires (before card handlers)
3. Four-case priority check. Case 1 and the cheap takeover preconditions are tested first; the editable-target, image viewer and modal guards run only for a press that may act (Cases 2 and 3), and the layout read `isOutsideScrollPort()` last:
   - **Case 1**: Card visibly focused — return early (let card's handler navigate). Skipped when no part of the focused card is inside its scroll pane and another card holds hover intent, so Case 2 takes the press — see [Hover takes over an unseen ring](#hover-takes-over-an-unseen-ring)
   - **Case 2**: Hovering card — swallow the press, `setKeyboardNavActive(container, true)`, focus the hovered card; its own focus listener moves the roving tab stop
   - **Case 3**: Card has DOM focus but not visible — `setKeyboardNavActive(container, true)` when the card is in this view's container, and let the event propagate to the card handler
   - **Case 4**: Nothing — do nothing
4. Subsequent arrows handled by card's own keydown handler calling `handleArrowNavigation()`

### Hover takes over an unseen ring

Once the ring has scrolled wholly out of the pane, as after a wheel or trackpad scroll, the pointer marks where the user is. An arrow press then focuses the card holding hover intent instead of navigating from the unseen card, which scrolled the pane back to it: measured, from `scrollTop` 3000 back to 266.

- **Hover intent, not entry**: `getHoveredCard()` returns a card only after a pointer move inside it (the card's hover intent, `setupCardHoverIntent`), so cards scrolling under a still pointer, as during held-key navigation, never take over.
- **Wholly outside only**: `isOutsideScrollPort()` requires no overlap with the scroll pane. A ring still partly in view keeps navigating.
- **The press only moves the ring**: like any hover-to-start press, it focuses the hovered card and navigates nowhere. The next press navigates from that card.

### Flow 2: Tab-to-start

Browser natively focuses the card with `tabindex="0"` (roving tabindex): the last-focused card while all of it shows in the pane, else the top-left card that shows whole (see [Roving tabindex](#roving-tabindex)). `initializeContainerFocus()`'s focusin handler switches nav on when the focused card matches `:focus-visible` — an input to the decision, never the ring's selector — and its focusout handler switches it off when focus leaves this container's cards.

### Escape

Switches nav off (`setKeyboardNavActive(container, false)`), blurs focused card. Handled in shared-renderer.ts card keydown.

## Mod+Arrow open

Mod held while arrowing opens the note focus lands on, as the file explorer's Mod+Arrow does. Every press opens, key repeats included, so holding Mod+Down opens each note the ring passes, matching the file explorer. `openWhileNavigating()` hands focus back to the card once the open lands, so the next arrow keeps navigating. It hands focus back only when nothing has moved on since:

- **A newer open**: `navigateOpenGeneration` counts opens, and each completion checks it, so a held Mod+Arrow's earlier opens stand down.
- **Focus left the card**: The card must still hold DOM focus (`activeElement`), which a plain arrow press moving the ring, an Escape blurring the card and a click into an editor all take away. An inactive open never moves focus itself (measured: no focusin left the card during one), so a card still holding focus means nothing else took it.

`resolveNavigateOpenPlan()` looks for another tab group in the base's own window: a leaf counts only when it shares both `getRoot()` and `getContainer()` with the base, since every popout's root is the one shared floating split and the main window's sidebars share its container. With no other tab group to take the open (it returns `sourceGroup`), `openFileAtTarget()` creates the tab itself, so it reads the vault's `focusNewTab` ("Always focus new tabs") as native new tabs do: on, it reveals the tab, which takes focus and ends navigation; off, it hands activity back to the base before the open (`createLeafInParent()` activates its leaf regardless), without `focus`, so the card keeps DOM focus and each press adds one background tab.

## Delete restore

Deleting a card with Mod+Backspace (macOS) or Delete (elsewhere) moves the ring to the card that takes the deleted one's place, in the same group, instantly.

When the group held only the deleted card, the delete empties it and the ring crosses into a neighbor: the first card of the nearest group below, else the last card of the nearest group above, by entry order in both views. A folded group renders no cards and is passed over. The emptied group is gone from the render that follows, so the record carries its neighbors' keys (`adjacentGroupKeys`, read from the data rather than the rendered items, so a group the render budget has not reached still counts as below). Nav stays off only when no other group has a card.

Any successor can land off screen: the card before a group's deleted last card sits a row up, Masonry's nearest card may reach past the pane in another column, and a neighboring group's card can lie beyond it. `revealIfClipped` aligns a successor that is not fully visible by its position, exactly as an arrow key would: one above the pane comes in top-aligned, so a first-row card brings its heading with it and the view's top row scrolls to zero, and one below comes in bottom-aligned. A successor that is fully visible, which includes every card that slid into the deleted slot, leaves the view alone.

```
card keydown (Mod+Backspace / Delete)
  │
  ├─ onCardDeleteRequested(path) ─────► view stores index, groupKey,
  │                                     neighboring group keys,
  │                                     group-local x/y, scrollTop
  ├─ holdKeyboardNavAcrossDelete() ───► focusout reset suppressed until the prompt settles
  ├─ setCardRingHeld(card, true) ─────► ring drawn without :focus while a prompt holds focus
  │
  ▼
promptForDeletion()
  │
  ├─ false / reject ──► onCardDeleteRequested(null) + releaseKeyboardNavHold()
  │                     Obsidian's Modal refocuses the card, then the held ring is dropped
  │
  └─ true ───────────► held ring dropped (the closing modal already refocused the card),
                       lapseKeyboardNavHold() starts the hold's 2s ceiling,
                       onCardDeleteSettled(path) marks the record settled, arms its 2s expiry,
                       and focuses a successor the render held back
                          │
                          ▼
                       the delete's own render consumes the record at its tail
```

**The ring is held, not refocused.** The ring's selector is `.card:is(:focus, .dynamic-views-ring-held)` under the keyboard-nav container class. Obsidian's confirmation takes DOM focus the moment it opens, so a ring keyed on `:focus` alone left the card being decided about ringless under the dialog. `setCardRingHeld` marks the card at the keypress and unmarks it when the prompt settles. By then the closing modal has handed focus back, so `:focus` carries the ring on with no frame between. Measured with trusted input: no frame without a ring and none with two, on cancel, on confirm, and through the attachment prompt. Unmarking at settle rather than at removal keeps a second ring off the deleted card if an arrow press lands before the render.

**An unsettled prompt defers the successor's focus.** With the vault's unlinked-attachment prompt set to ask, Obsidian's default, `promptForDeletion` trashes the note and then opens a **second** modal, about 10ms after the confirm and well before the delete's render. It resolves only once that modal closes, so the render finds the record's `settled` flag still false. `restoreFocusAfterDelete` then holds the ring on the successor with `setCardRingHeld` instead of focusing it, and keeps the element and its note's path in `deferredDeleteFocus`. Focusing it there used to route the modal's keys to the card: Escape ran the card's own Escape, dropping the ring and leaving the modal open, and Enter opened the successor's note. The settle callback, `expirePendingDeleteFocus`, focuses the held successor and drops the mark, and an abandoned delete's `recordPendingDeleteFocus(null)` does the same. Measured with trusted input: the modal keeps focus, Escape closes it and keeps the attachment, and the successor then takes focus with no frame lacking a ring. A plain delete settles before its render, so its successor is focused at once, unchanged. A full render landing while the prompt is open replaces the held element and captures no focus, which sits in the prompt; the settle then finds the element detached, mounts the note's new card by its path and focuses it with the ring on and no fade, as a settled restore does.

**The record and its driver live in `CardViewShared`.** `pendingDeleteFocus`/`pendingDeleteExpiry` and all four methods below are shared, along with `virtualItems` and `virtualItemsByGroup` — both hoisted to protected fields there, since Grid and Masonry declared them identically. Only what genuinely differs per view reaches the subclasses, through abstract hooks: `resolveInGroupSuccessor()` (the in-group rule) and `mountVirtualItemByIndex()` (mounting itself, which the two views do differently, each returning a card whose post-mount passes are done or scheduled). `getKeyboardNavContainer()`, the element `setKeyboardNavActive` targets, reads the shared `cardContainerRef`.

**The path identifies the card, never an index.** An index captured in a card closure goes stale, and a render renumbers items from scratch. A path is unique across the view's items because a file cannot occupy two groups, even under a list-valued `groupBy`.

**The gate decides, once, from the full result.** `processDataUpdate` computes `deleteRender = deleteRenderFor(allEntries)` immediately after `detectEntryChanges`, the record when the deleted path has left the full result and null otherwise — `virtualItems` holds only the rendered window (40 of 3808 entries, measured) and would report the card as still present. Both scroll resets are gated on it: the `!pathsUnchanged || orderingChanged` block, and the inner `settingsChanged` + `virtualItemCount > initialCount` block, which a delete can still trip when a view setting names a property by its display name, since normalization resolves that through the properties present in the view's notes.

**Any other delete keeps the pane too, without moving focus.** The card menu's Delete file doesn't go through the keyboard delete, and the file explorer and sync delete without the plugin at all, so none of them leaves a record. `bindDeletedPathTracking` collects every path the vault reports deleted, and `takeDeletionOnlyChange` recognizes a render whose only entry change is losing some of them; both resets are gated on that as well. A narrowed search drops entries in the same order a delete does, so the vault's `delete` event is the only thing that tells the two apart, and a search still returns to the top. The paths are kept until a render drops them, never on a timer, so a hidden view's late replay still counts. A path the view never showed is forgotten at the next render.

**Expiry is a timer, never a render decision.** `promptForDeletion` resolves `true` roughly 50ms before the view's `data` loses the path, so a render landing in that window sees "settled, path present" and would discard the record the delete's own render needs. The 250ms trailing update puts a render in that window on every chained delete.

**The restore runs at the render tail**, immediately after `dynamic-views-height-preserved` is removed and — in Grid — before `checkAndLoadMore()`, whose batch append would renumber the group index it reads. At that point every item is mounted, nothing is content-hidden, and Masonry's positions are already written synchronously, so `x`/`y` are valid. Where this write sits among the render's other scroll restores is in [scroll-position.md](scroll-position.md#precedence-within-one-render).

### Choosing the successor

| View | Rule | Resolver |
|---|---|---|
| Grid | The next card in the group by entry index; the previous one when the deleted card was the group's last. | `resolveSuccessorIndex(groupCards, deletedIndex)` |
| Masonry | The card nearest the deleted card's old position, in group-local coordinates. | `findNearestIndex(candidates, origin)` |

`resolveSuccessorIndex` mixes two index spaces on purpose: the indices of `groupCards`, the group's items passed straight through, are post-render, `deletedIndex` is pre-render. Because the render renumbers from scratch, the first surviving index at or after the deleted one IS the card that shifted up into the vacated slot.

`findNearestIndex` compares group-local `VirtualItem.x`/`y` against the stored group-local origin. `cachedGroupOffsets` is absolute and stale at the render tail, so absolute space is not available there — and no candidate is ever measured with `getBoundingClientRect()`.

### No-fade activation, and why the order matters

`setKeyboardNavActive(container, true, { animate: false })` takes the normal false→true path but never adds `RING_FADE_CLASS`, so the restored ring appears instantly. A delete's successor is already under the user's eye; fading it in reads as a second event.

It must be called **before** `el.focus({ preventScroll: true })`, which `focusCardWithRing()` keeps in one place for every restore that rings a card. After keyboard input, which every delete restore follows, a script `focus()` matches `:focus-visible`, so `handleFocusin` fires and would activate first — on the animated path — after which the no-fade call early-returns on `active === wasActive` and the fade is already running. Activating first makes `handleFocusin`'s call the no-op. Verified live: activate-then-focus leaves `transitionProperty: none` with the ring painted immediately; focus-then-activate leaves the fade running.

`focus({ focusVisible: false })` is supported from Chrome 145 and Safari 18.4 (MDN browser-compat-data), and older engines ignore it. The delete restore wants the ring, so it keeps the ordering above instead. The [redraw restore](#focus-restore-after-a-redraw) uses the option for a ringless card, and still switches nav back off for the engines that ignore it.

### Accepted rough edges

- A group's-last successor sits one row up, so with the pane deliberately held in place it can be clipped when the deleted card was at the top edge.
- A delete from the card's context menu does not pass through the card's delete binding, so no card takes focus afterwards. The pane stays put, like any other delete.

## Focus restore after a redraw

A redraw that replaces the focused card, or the control focused inside it, drops focus to `body`: the ring is gone and arrows do nothing until a card is hovered. `captureCardFocus()` records what held focus immediately before the redraw's synchronous DOM work, and `restoreCardFocus()` puts focus back on the same note's new element when that work dropped it to `body`. Both live in `CardViewShared`.

What reaches it:

- **A full render while a card is focused**: a note created, deleted or edited into or out of the filters by sync or another plugin, `Bases: Add item`, `Fold all groups` or `Unfold all groups` by hotkey or palette, a setting changed from another window. Toolbar setting changes never do: opening a toolbar menu already moves focus off the card.
- **Space on a focused checkbox property**: the in-place update rebuilds the card's property rows and removes the focused `<input>`.
- **`updateCardsInPlace`'s image branch**: it removes and re-renders the whole card.

### What is captured

`CardFocusSnapshot`, or null:

- **The card**: its path, and whether its ring showed (`isKeyboardNavVisible()`). Read before the DOM work, because the ring state belongs to the keyboard-nav container, which a full render replaces with one that starts with nav off.
- **A focused control inside it** (`input`, `a[href]`, `button`, `select`, `textarea`): its tag, its `type` attribute, its ordinal among the card's controls with the same tag and type, and whether it matched `:focus-visible`.
- **Nothing** for a focused non-interactive `tabIndex -1` descendant (property text, the title, a tag): restoring it as the card would make the next Enter or Space open the note, which a focused text element does not do.

### Call paths

| Path | Capture | Restore |
|---|---|---|
| **Full render**, both views | Directly after `fullRenderPending = false`, the first statement of the synchronous tail after the load's version and abort bail | Right after `consumeDeleteRender()`, ahead of `recordCurrentPosition()` and, in Grid, `checkAndLoadMore()`, whose batch append renumbers the items |
| **`updateCardsInPlace`**, both views | After its `await loadContentForEntries(...)` | Its last statement |

Nothing between capture and restore awaits.

- **A delete render captures nothing**: it keeps its own successor restore (see [Delete restore](#delete-restore)).
- **A render that moves the pane itself captures nothing**: an ordering change, a query the user changed, or a shuffle leaves no `redrawAnchor`, so a restored ring could land off screen. Focus stays on `body`, as before the restore existed.
- **A note-driven render left at the top edge captures too** (`staysAtTop`): it anchors nothing, and the pane stays at the top. `anchorsNoteDrivenRedraw()` anchors for a card focused before the content load, but a card focused during it misses that decision, and the capture at the rebuild still gives its focus back.
- **`updatePropertyOrder` has no restore**: a property reorder is made in the Properties menu, where focus has already left the card, and a reorder permutes the ordinals a control restore uses.

### Restore

Nothing happens when focus is anywhere but `body` (it moved on its own, to a modal or another view), when the note is gone from `virtualItems`, or when the note lost the captured control. Otherwise the note's item is found by path, mounted through `mountVirtualItemByIndex()`, which hands back a card the rebuild left mounted as it is, and un-hidden through `unhideFocusTarget()` before focus (invariant 8).

| Captured | Restore |
|---|---|
| **Ring card** | `setKeyboardNavActive(container, true, { animate: false })`, then `focus({ preventScroll: true })`, in that order for the reason the delete restore has (see [No-fade activation](#no-fade-activation-and-why-the-order-matters)) |
| **Ringless card** | `focus({ preventScroll: true, focusVisible: false })`, then nav switched off if it came on. Engines before Chrome 145 and Safari 18.4 ignore `focusVisible`, so after keyboard input `handleFocusin` lights a ring nobody had; switching it off in the same task paints nothing. |
| **Control** | The control with the same tag, type and ordinal in the new card, focused with `{ preventScroll: true, focusVisible }` as captured, so its own focus indicator shows exactly when it did. Obsidian's own focus save and restore passes `focusVisible` the same way. `handleFocusin` tests the card, never the control, so this never switches nav on. |

- **No scroll**: no `revealIfClipped`. Restores run only on renders that keep the pane, by a scroll anchor holding the cards that were on screen or by staying at the top edge, and a ring card the user scrolled away from must stay where it is.
- **Android**: MDN browser-compat-data lists `preventScroll` as unsupported in Android WebView, so a restore onto a card outside the pane may scroll it into view there. Not yet measured on device. Arrow navigation and the delete restore rely on the same option.

## Popout window support

The capture-phase keydown listener binds to the container's `ownerDocument` (not global `document`), and only once the container exists.

- The view calls `reattach()` right after creating its container, on every full render — idempotent, so a re-render that reuses the same document is a no-op
- `handleDocumentChange()` in `card-view-shared.ts` calls `reattach()` again when a view moves to or from a popout
- Never polls for the container: a view Bases feeds no data (e.g., the hidden editor copy of an embedded base) never creates one, and the zero-delay poll that used to wait for it ran ~210 wake-ups a second for as long as such a view stayed loaded
- See `electron-popout-quirks.md` for why binding to the correct window matters
- See [popout-window-safety.md](../patterns/popout-window-safety.md) for the full popout-safe derivation pattern and common pitfalls

## Image viewer blocking

`isImageViewerBlockingNav()` checks for `.dynamic-views-image-embed.is-zoomed:not([data-closing])`:

- An open image viewer blocks navigation in **every** view in its document — it covers the whole window, so no card behind it is reachable whichever view owns it
- A closing clone does not block: it keeps `.is-zoomed` for the length of its close animation, but its keys are already gone
- Prevents arrow keys from navigating cards while panning/zooming an image

## Virtual scroll cull guard

Grid and Masonry both unmount off-screen cards as the user scrolls (see [grid-layout.md](grid-layout.md) and [masonry-layout.md](masonry-layout.md)). Unmounting a card that holds DOM focus drops focus to `body`, which fires the container's `focusout` handler and silently switches nav off — the focus ring vanishes with no user action, and there is no card left to Tab back into.

`holdsFocus(el)` — `el.contains(el.ownerDocument.activeElement)`, after an `isConnected` guard. `contains()` covers the card itself and any focusable descendant (e.g., a link inside the card body), not just the card element.

The guard applies only while keyboard navigation is visibly active — `isKeyboardNavActive()`, read through `CardViewShared.isKeyboardNavVisible()`. `unmountVirtualItem` in both `grid-view.ts` and `masonry-view.ts` asks `CardViewShared.isCullExempt()` immediately after its null-`el` check, and returns before any other side effect when it holds; its first term is `isKeyboardNavVisible() && holdsFocus(el)`. The card stays mounted, so focus never drops at all, until focus moves elsewhere or the ring switches off, at which point the next `syncVirtualScroll` pass culls it normally. The [redraw restore](#focus-restore-after-a-redraw) covers only redraws, which replace the card anyway.

- **A ring-less focused card culls normally**: a card focused by a click, or handed focus by the image viewer's close, has no ring to lose, so it unmounts like any other and focus falls to `body`.
- **Why**: such a card otherwise stayed mounted indefinitely while its row unmounted, and on the way back it was already there, ahead of its row.
- **Cost**: a ring-less focused card scrolled away no longer anchors the next arrow key. With focus on `body`, the hover-to-start check (see [Activation flows](#activation-flows)) finds no focused card, so arrows do nothing until a card is hovered.

Grid's column-change remount-and-cull loop (`updateColumns()`) additionally strips `content-hidden` from any card the guard spared, so a focused card that was content-hidden does not reach the Phase 2 height measurement with its contents still suppressed.

## Key invariants

1. **Capture phase intercepts before card handlers.** `setupHoverKeyboardNavigation` binds in capture phase so it can activate focus state before the card's own keydown handler fires, and swallow the press that starts navigation from a hovered card.
2. **`setKeyboardNavActive()` is the only writer of nav state.** The `WeakMap` state and the container's `dynamic-views-keyboard-nav` class change together, so JS decisions and the ring never disagree. Readers go through `isKeyboardNavActive()`.
3. **Nav must be off after mouse interaction.** Mouse clicks do not activate visible focus — they set DOM focus only. Ensures focus rings only appear during keyboard navigation.
4. **The tab stop sits where Tab lands without scrolling.** Exactly one card carries `tabindex="0"`: the last-focused card while all of it shows in the pane, else the top-left card that shows whole, else the card that shows most, placed by `placeTabStopInPane()` from each idle record, the one at the end of every full render included, and again by each Tab press aimed at the view. See [Roving tabindex](#roving-tabindex).
5. **Virtual rects include unmounted items.** In Bases, `getVirtualRects()` returns positions for ALL items (mounted and unmounted), refreshing group offsets a layout left dirty first, in one array the view overwrites on each call. `handleArrowNavigation` calls `onMountItem()` to mount the target before focusing.
6. **Image viewer blocks arrow navigation.** When an image viewer is active, `isImageViewerBlockingNav()` prevents arrow keys from moving card focus.
7. **One visible-focus container at a time.** Case 3 in `setupHoverKeyboardNavigation` only switches nav on when the focused card is in THIS container (`focusedCardContainer === getContainerRef()`), preventing cross-view focus activation when multiple views exist.
8. **`content-hidden` is removed before focus.** Every path that moves focus onto a card — arrow navigation (through its `unhide` input), the delete restore and the redraw restore — calls `CardViewShared.unhideFocusTarget()` before `.focus()`. It goes through `unhideCard()`, the same un-hide both views' scroll syncs run: it removes `CONTENT_HIDDEN_CLASS` and the inline `contain-intrinsic-height`, so the focus target is visible, then redoes what a pass skipped while the card was hidden, in the views' order — the responsive classes (`hasStaleResponsiveClasses()`), the text preview clamp (`hasStaleTextPreviewClamp()`), the scroll gradients (`hasStaleScrollGradients()`), and the poster clip (`hasStalePosterClip()`) — so the card shows no stale stacking, clamp, row fades or unclipped poster. A card un-hidden by focus is no longer hidden when the next sync runs, so that sync would not catch it up.
9. **A focused card is never culled by virtual scroll while the ring shows.** `unmountVirtualItem` asks `isCullExempt()` (`isKeyboardNavVisible() && holdsFocus(el)`, among the resize anchors it also spares) immediately after its null-`el` guard, in both grid-view.ts and masonry-view.ts, and returns before any other side effect when the card (or a focusable descendant) holds DOM focus and the ring is showing. A ring-less focused card culls normally — see [Virtual scroll cull guard](#virtual-scroll-cull-guard).
10. **A delete's successor is focused without animation, and activation precedes focus.** `setKeyboardNavActive(..., { animate: false })` runs before `el.focus()`; the reverse order lets `handleFocusin` activate on the animated path first. See [Delete restore](#delete-restore).
11. **A delete never moves the pane.** Both scroll resets in `processDataUpdate` are gated on `deleteRender`, and the restore re-asserts the pre-delete `scrollTop`.
12. **Vertical bypass is capped, not unconditional.** For Up/Down, the relaxed any-column pass always runs alongside the strict same-column pass — see [Vertical bypass cap](#vertical-bypass-cap). The strict candidate wins only when its reach past the current card does not exceed the relaxed candidate's by more than the gap to that row, computed by `gapBelow()` rather than fixed or derived from card height.
13. **A held key's reveal never lags the focus.** A repeat press scrolls instantly in the same task as its `focus()`, and a two-frame reveal that a newer reveal has superseded stands down. See [Reveal](#reveal).
14. **A redraw puts back the focus it dropped, and never scrolls.** Both views' non-delete full render that keeps the pane (anchored, or a note-driven one left at the top edge) and `updateCardsInPlace` capture focus before their synchronous DOM work and restore it after, only when focus fell to `body`, so the ring and a control's own focus indicator come back exactly as they were. See [Focus restore after a redraw](#focus-restore-after-a-redraw).
