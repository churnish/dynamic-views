---
title: Full screen
description: Phone full screen for card views — the controller, its scroll rules, settle slot, band tap and press reveal; Android's spacer and WAAPI bars; the iOS lift layout; the system bars and Obsidian's navigation hide under Native interface; tab switches, the keyboard gate, the root mask swap, and invariants.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
---
# Full screen

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md), [`odkb/android-chromium-quirks.md`](https://github.com/churnish/odkb/blob/main/android-chromium-quirks.md)

On phone, with Obsidian's own Full screen setting on, Dynamic Views hides the view header, Bases toolbar, search row, navbar and the bars outside the page as a card view scrolls down, and brings them back as it scrolls up, on any press in the view, or when the leaf stops being the active one. The bars outside the page are the status bar and, with Obsidian's Native interface setting on, the native bars around the page, which only Obsidian's own navigation hide moves (see [Native interface](#native-interface)). Obsidian's own Full screen never toggles in a Bases view (measured: scrolling a Bases view never sets `is-hidden-nav` and makes no status bar call), so the plugin runs its own.

A controller decides when the bars toggle; a platform backend moves them. Android collapses the bars' block above the list, lets an in-flow spacer inside the list stand in for it, and moves the bars with WAAPI. iOS uses the lift layout: the list is laid out under the bars at full pane height for the whole mount, and a hide translates the list up and its content down by the same amount, so a toggle moves nothing on screen but the bars, never resizes the list and never writes `scrollTop`.

The bars' timings, curves and slide distances are the ones measured on Obsidian's own bars, except the iOS header, which lifts with the toolbar; when they toggle is the plugin's own rule (see [Scroll rules](#scroll-rules)). For native measurements, empirical research, rejected approaches and prototype history, see [full-screen.md](../dev/full-screen.md).

## UX requirements

Non-negotiable. Reject any implementation that violates these, regardless of technical convenience.

1. **No false top**: Scrolling up must reach the true top (`scrollTop=0`, no offset) in a single gesture. No wall, no pause, no hidden content above the pane.
2. **No false bottom**: Scrolling down must reach the true bottom. Last card and end indicator fully accessible.
3. **Atomic bar transitions**: All bar elements (header, toolbar, search row, navbar, mask-image gradient) must appear and disappear together. No delayed individual elements.
4. **No show jank**: Show transition must not produce visible jank — no white flash, no content jump, no dropped frames.
5. **No momentum kill**: Hide and show transitions must not interrupt scroll momentum on either platform.

## Files

| File | Role |
|---|---|
| `src/bases/full-screen/index.ts` | `createFullScreenController()` factory and its guards; re-exports `FullScreenController` |
| `src/bases/full-screen/controller.ts` | `FullScreenController`: mount and unmount, listeners, the toggle, press reveal, leaf changes, resize timers, scroll-past-end |
| `src/bases/full-screen/backend.ts` | `BarsHost` and `BarsBackend` contracts between the controller and the backends, `LeafElements`, `ENABLED_CLASS`, `setInline()` |
| `src/bases/full-screen/scroll-rules.ts` | `createScrollRules()`: the pure per-step hide and show decision |
| `src/bases/full-screen/settle-slot.ts` | `createSettleSlot()`: one pending cleanup job, run once the list has been still for a set time |
| `src/bases/full-screen/band-tap.ts` | `createBandTap()`: a tap in the band over the status bar and the hidden header |
| `src/bases/full-screen/system-chrome.ts` | The chrome around the leaf: the system bars (`createSystemBars()`: the status bar, or Obsidian's navigation under Native interface), `isNativeChrome()`, the root split mask (`createRootMask()`), body background inlines, navbar hidden inlines, `isKeyboardUp()` |
| `src/bases/full-screen/android-bars.ts` | `AndroidBars`: spacer, show overlays, WAAPI, hide settle, height lock, top resolve, search row sync |
| `src/bases/full-screen/ios-lift.ts` | `IosLift`: lift layout, cover and shield, SHIFT and PANE, shield and top-zone timers |
| `src/bases/full-screen/tuning.ts` | Every number the system runs on, grouped (see [Constants](#constants)) |
| `styles/_full-screen.scss` | Android: `full-screen-active`, `data-dynamic-views-show`, spacer, overlay, navbar and scrim rules. iOS: the `$ios-lift` block |
| `styles/_container.scss` | The room below the last card (`--dynamic-views-scroll-past-end`) on a container with `dynamic-views-full-screen-enabled` |
| `tests/bases/full-screen/factory.test.ts` | Factory guards, mount and unmount lifecycle, lift layout, Android header and settle |
| `tests/bases/full-screen/scroll-rules.test.ts` | Each scroll rule on its own |
| `tests/bases/full-screen/settle-slot.test.ts` | The settle slot's queue, rearm, stop and clear |
| `tests/bases/full-screen/system-chrome.test.ts` | The system bars' pairing: the navigation calls two frames out, the status bar at once, and what a show, a hide or `release()` drops or gives back while a navigation call waits |
| `tests/bases/full-screen-behavior.test.ts` | Behavior pins driven through DOM events only: scroll rules, press and band tap reveals, status bar, Native interface, mask, Android bars, resize, unmount, tab switch, keyboard, scroll-past-end, drop |
| `tests/helpers/full-screen-fixtures.ts` | Shared DOM stand-ins, the fake workspace, the Capacitor StatusBar stub, which a test file imports ahead of the controller, the navigation stub (`mobileNavigation`) and the Native interface switch (`setNativeChrome()`) |

## Debug access

Runtime path to the controller:

```js
leaf.view.controller.view.fullScreen
```

Where `leaf` is any Bases leaf from `app.workspace.iterateAllLeaves()`. It is null for a base in a note, which gets no controller, and on Android until `.mobile-navbar` exists.

## System overview

On phone, Bases card views have a fixed header, a static toolbar (`.bases-header`), an optional search row, and a fixed navbar.

### Bases vs Markdown constraint

Obsidian's own Full screen moves only the header and navbar, by transform: measured, the Read view scroller's top stays at 0 while the bars are hidden, and the note scrolls under the header. A Bases view also lays out two things in flow above the list:

1. **Toolbar and search row** — `.bases-header` and `.bases-search-row` are static flex siblings above `.bases-view`
2. **Top margin** — `.view-content` has a `margin-top` of the safe area, the header height and an 8px gap (measured), compensating for the fixed header

Collapsing them in flow is a layout change that resizes and moves the list mid-scroll, which conflicts with momentum scroll. Each platform keeps that layout change out of the toggle:

| Platform | How the toggle avoids moving the cards |
|---|---|
| **Android** | The collapse happens, in the same frame as an in-flow spacer inside the list that stands in for it |
| **iOS** | Nothing collapses: for the whole mount the toolbar and search row are absolute overlays, and the list sits under them at full pane height. A toggle changes only transforms and opacity |

### Native interface

**Observed**: 2026-12-03, Obsidian 1.16.0, Pixel 8a

With Obsidian's Native interface setting on (`has-native-chrome` on the body), the bars around the page are native, drawn outside the web page, and the DOM `.mobile-navbar` stays in the page at `visibility: hidden`. The native bars follow only `is-hidden-nav` on the body, which Obsidian's navigation hide (`app.mobileNavbar.hideNavigation()`) adds and `restoreNavigation(true)` removes. Measured, the navigation hide fades the status bar with the native bars and leaves the page's size unchanged. Obsidian runs it as a Markdown view scrolls, never for a Bases view, so under Native interface the controller's hide calls it (see [System bars](#system-bars)).

Measured on Android only. On iOS the same calls run, and a navigation hide that adds no `is-hidden-nav` falls back to the status bar.

| Bars | Moved by |
|---|---|
| View header, toolbar, search row | Dynamic Views, in every mode |
| DOM navbar | Dynamic Views, in every mode. Hidden under Native interface, so its animations and pins run unseen and ungated (measured: no visible difference) |
| Status bar, native bars | Native interface on: Obsidian's navigation hide. Off: the Capacitor status bar calls |

`is-hidden-nav` also restyles elements inside the page, and three of those rules meet the plugin's own:

- **The header's hidden rule** (specificity 0,3,0): kept off screen on both platforms. `is-hidden-nav` changes two frames after the toggle on both (see [System bars](#system-bars)):
  - **Android**: by then the header's WAAPI pair, started in the toggle's frame, holds the header, and an animation's effect outranks the rule. The tap shield and the show's inlines are `!important`.
  - **iOS**: the lift's own header rule (0,5,0) and its hidden rule (0,6,0) set the header's transform, and the hidden rule its opacity. Measured on an iPhone, the slide with the class two frames late looked right.
- **The header's `::after`**: reaches a header's height below where the hidden header would slide to. The Android header stays in place as the tap shield, so measured, that `::after` caught taps 64px into the list; the plugin sets it to `display: none` under `full-screen-active`. Measured after: while hidden, taps 130 and 160 CSS px down reach the card.
- **`--view-bottom-fade-mask`**: redefined to an opaque gradient. The root split's mask reads it, so the split's own gradient is captured ahead of the navigation hide (see [Root split mask](#root-split-mask)).

Further behavior:

- **Obsidian's own restores**: Obsidian removes `is-hidden-nav` by itself on any window `mousedown` (a press outside the leaf) and on other triggers of its own, the soft keyboard among them. Left alone, the native bars would come back over a still-hidden header and toolbar. While the system bars hold the navigation, the controller's `navigationObserver` watches the body's `class` and calls `requestShow()` when `is-hidden-nav` leaves while the bars are hidden.
- **Restyle cost**: each navigation toggle restyles the whole document, since the class's rules redefine inherited variables. Measured on the Pixel 8a, per toggle: 3.1ms median with 1,239 elements; 5.5ms median, 19.9ms max with 1,935; against 0.9–1.6ms for an inert body class. Measured on an iPhone (iOS 18.7, Obsidian 1.16.0, a poster base of about 2,900 elements): 90–125ms, one style recalculation per toggle, against 5–6ms for the lift's own class swap. The native bars follow only that class, so no cheaper route exists; the system bars run the toggle two frames after the view's own instead (see [System bars](#system-bars)).
- **Measured on Android, Grid and Masonry**: a hide takes away the status bar, every native bar, the header and the toolbar. A scroll-up show, a band tap and a press outside the leaf each bring everything back. A show mid-list restores the split's own fade inline. A tab change while hidden returns everything, and the return is clean.
- **Native interface off**: no `is-hidden-nav` at any point; the DOM navbar hides and returns by the plugin's motion alone.

## DOM structure

```
.workspace-leaf-content [data-type='bases']       ← leafContent
  .view-header                                    ← tap shield during hide (Android)
  .view-content                                   ← margin-top: safe area + header + 8px (0 under the iOS lift)
    .bases-header                                 ← toolbar
    .bases-search-row                             ← optional
    .bases-error
    .bases-view                                   ← scrollEl (the list)
      .dynamic-views-spacer                       ← Android only (in-flow)
      .dynamic-views-bases-container              ← container
  .dynamic-views-toolbar-bg                       ← Android only, during a show
  .dynamic-views-full-screen-cover                ← iOS only, shared by the leaf's views
  .dynamic-views-full-screen-shield               ← iOS only, shared by the leaf's views
```

| Zone | Element | Notes |
|---|---|---|
| **Status bar** | Safe area inset (`--safe-area-inset-top`) | `.app-container` background |
| **Header** | `.view-header` | `position: fixed` on floating-nav phones |
| **Toolbar** | `.bases-header` | Static flex sibling above the list; absolute overlay under the iOS lift |
| **Search row** | `.bases-search-row` | Optional, static flex sibling; absolute overlay under the iOS lift |
| **Content** | `.bases-view` | Scroll container; contains `.dynamic-views-bases-container` |
| **Navbar** | `.mobile-navbar` | `position: fixed` at bottom |

"Bars" = header + toolbar + search row + navbar (all elements that hide/show).

The controller resolves the leaf's parts once, in its constructor (`LeafElements`): the window and document, `leafContent` (`.view-content`'s parent), the header, toolbar and search row (queried in `leafContent`), the list, the container and the navbar. `createRootMask()` finds `.workspace-split.mod-root` then too. The background targets (`body`, `.app-container`, `.workspace`) are queried at each write.

**Bases view-header zero dimensions**: Unlike Markdown views, Bases `.view-header` children (header-left, title-container, view-actions) are empty and collapse to 0x0. Android's explicit `min-height: calc(safe-area-inset-top + view-header-height)` gives the header tap shield a layout box.

**Search row display:none default**: `.bases-search-row` has `display: none` when search is inactive, so its `offsetHeight` is 0 in the common case.

**The navbar on Android**: measured, the `.mobile-navbar` element is detached from the document while the soft keyboard is up, and the same element returns after, so the reference the controller resolved stays valid. The factory returns null while the navbar is absent, and the view tries again on its next data update.

## State model

### Controller (`FullScreenController`)

| Member | Purpose |
|---|---|
| `mounted` | Whether the controller is active |
| `hidden` | Whether the bars are hidden. Only `hide()`, `show()` and a leave without layout change it |
| `resizeSettling` | From a resize until its settled pass: steps are tracked, never judged |
| `resizeSettleTimer`, `resizeRecheckTimer` | The settled pass (500ms) and its recheck (2000ms later) |
| `resizeWin` | The window the resize listener went on, so it comes off the same one |
| `searchRowObserver` | `ResizeObserver` on the search row, calling `backend.onSearchRowResize()` |
| `navigationObserver` | `MutationObserver` on the body's `class`, only while the system bars hold Obsidian's navigation: shows the bars when Obsidian removes `is-hidden-nav` while they are hidden (see [Native interface](#native-interface)). Started by the system bars' `onNavigationHeld`. Disconnected by a show, a leave without layout and unmount |
| `drawerObserver` | `MutationObserver` on the sidebar drawers' `style`, only while hidden: shows the bars as a drawer opens (see [Sidebar drawers](#sidebar-drawers)). Disconnected by a show, a leave without layout and unmount |
| `leafChangeRef` | The `active-leaf-change` subscription, ended on unmount |
| `writtenScrollPastEnd` | Last value written to `--dynamic-views-scroll-past-end`: a write on the container restyles every card under it |
| `rules`, `settle`, `bandTap` | The scroll rules, settle slot and band tap, lent to the backend through `host` |
| `backend` | `AndroidBars` when the body has `is-android`, else `IosLift` |

### What the controller lends a backend (`BarsHost`)

| Member | Purpose |
|---|---|
| `settle`, `bandTap`, `rules`, `mask` | Shared helpers; `mask` is the root split mask (see [Root split mask](#root-split-mask)) |
| `systemBars` | The bars outside the page, which the controller hides and the backend gives back (see [System bars](#system-bars)) |
| `isHidden()`, `isResizeSettling()` | The controller's state |
| `requestShow()` | The normal show, toggle time included |
| `setScrollPastEnd(scrollerHeight)` | Writes half the height the list shows the cards in (see [Scroll-past-end](#scroll-past-end)) |
| `isActiveHider` | True while this view holds the mask and leaf state its hide took, so an unmount gives them back only then. The controller's hide sets it. Android clears it when the leaf is released (top resolve, leave, unmount), so it stays true while shown over the spacer; iOS clears it on show, so it is true exactly while hidden |

### Android (`AndroidBars`)

| Member | Purpose |
|---|---|
| `spacer`, `spacerActive` | The spacer element, and whether it is in use: from the first hide until the list rests at the top, across shows and hides |
| `headerToContentGap` | `.view-content`'s top margin less the safe area and header height (8px measured), read from computed styles with `full-screen-active` off and held while it is on |
| `programmaticScroll` | `blocksScroll`: true while the backend's own layout change moves `scrollTop`, which no step may read as the user's |
| `toggleFrame`, `statusBarFrame`, `searchSyncFrame` | Pending frames: a toggle, the system bars' show one frame after a show, a search row sync |
| `resolveTimer` | The 50ms top resolve |
| `barAnims` | Running WAAPI animations |
| `toolbarBg` | Opaque backing under the toolbar and search row while they fade in over the spacer |

### iOS (`IosLift`)

| Member | Purpose |
|---|---|
| `cover`, `shield` | The leaf-shared cover and shield divs |
| `shieldTimer`, `topZoneTimer` | Hide timers (see [iOS hide](#ios-hide)) |
| `viewContentObserver` | `ResizeObserver` on `.view-content`: activates the lift, or re-syncs its geometry |
| `writtenShift`, `writtenPane` | Last SHIFT and PANE written to the leaf, compared before each write: a write on the leaf restyles every card under it |
| `shift` | The last measured SHIFT: the hide floor and the top-zone timer's bound |

### Scroll rules (`createScrollRules()`)

Pure: the controller feeds each step's position and time and acts on the answer. It owns the previous `scrollTop`, the signed run (positive while the list runs down), the time of the last direction change, the time of the last toggle, and a resync flag. See [Scroll rules](#scroll-rules).

### Key measurements

| Value | Source | Use |
|---|---|---|
| Bars block (Android) | `readBarsBlock()`: top margin + toolbar `offsetHeight` + search row `offsetHeight`, read live at each use, never cached | Spacer height, toolbar backing height |
| Top margin (Android) | `readMarginTop()`: computed `margin-top` with the class off; under `full-screen-active`, which zeroes it, rebuilt from the live safe area and header height plus the held gap | Bars block |
| Height lock (Android) | `scrollEl.offsetHeight`, written inline (see [Height locking](#height-locking-android)) | Removed at the first hide |
| SHIFT (`--dynamic-views-full-screen-shift`) | iOS: layout bottom of the bars block within the leaf — the search row when it has height, else the toolbar — rounded | List `margin-top`, hide translate distance, extra bottom padding, hide floor |
| PANE (`--dynamic-views-full-screen-pane`) | iOS: `leafContent.clientHeight` | List height in every state; held while the soft keyboard is up |

A leaf can be measured without layout: measured, a view opened in a new tab mounts without layout, and a leaf in a background tab is `display: none` and reads every size as 0. Computed styles still resolve there, so the gap comes from styles; offset sizes read 0, so a mount without layout writes a 0 height lock and scroll-past-end until the leaf gets layout (see [Scroll-past-end](#scroll-past-end)), and the Android search row sync skips such a leaf.

### State transitions

```
                         mount()
                            │
                            ▼
                    ┌───────────────┐
                    │ BARS SHOWN    │  hidden=false
                    └───────┬───────┘
                            │ run down > 30px, at or past the hide floor, keyboard down
              ┌─────────────┴─────────────┐
              │ Android                   │ iOS
              ▼                           ▼
     ┌─────────────────┐        ┌───────────────────┐
     │ HIDDEN          │        │ HIDDEN            │  -hidden on leaf
     │ spacer in,      │        │ bars sliding      │
     │ bars sliding    │        │                   │
     └────────┬────────┘        └─────────┬─────────┘
              │ settle (500ms still)      │ shieldTimer (300ms)
              ▼                           ▼
     ┌─────────────────┐        ┌───────────────────┐
     │ HIDDEN          │        │ HIDDEN            │  -shielded on leaf
     │ header tap      │        │ shield grown      │
     │ shield          │        │                   │
     └────────┬────────┘        └─────────┬─────────┘
              │ run up > 20px, top zone, press, band tap, leaf change with layout,
              │ Obsidian's own navigation restore (Native interface)
              ▼                           ▼
     ┌─────────────────┐        ┌───────────────────┐
     │ SHOWN           │        │ SHOWN             │  lift stays on
     │ over the spacer │        │                   │
     └────────┬────────┘        └─────────┬─────────┘
              │ scrollTop ≤ 1             │ settle (2000ms still)
              ▼                           ▼
        resolveSpacer()          mask.clearIfRestored()
        → spacer, class, mask
          inline and lock go
        → SHOWN (clean)

  Hidden, the leaf leaves and has no layout (either platform):
  HIDDEN ──leaveHidden()──► SHOWN (clean), at once, with no frame or animation
```

## Factory function

`createFullScreenController()` is the entry point; `CardViewShared.initFullScreen()` calls it on phone from both views' load, and again from a data update while it is still null. It is never called for a base in a note: Obsidian's own Full screen follows the note's scroll.

```
createFullScreenController(scrollEl, containerEl, plugin, register)
  │
  ├── Find .view-content (ancestor of scrollEl)
  ├── Find .mobile-navbar (document query)
  │
  ├── If either missing → return null
  │
  ├── new FullScreenController({scrollEl, container, viewContent, navbar}, plugin.app.workspace, plugin.app.mobileNavbar)
  │
  ├── If plugin.persistenceManager.getPluginSettings().fullScreen
  │   └── controller.mount()
  │
  ├── register(() => controller.unmount())   (also ends the active-leaf-change listener)
  │
  └── return controller
```

The plugin's Full screen setting mounts or unmounts every controller when it changes (see [config-reactivity.md](config-reactivity.md)).

## Mount / unmount lifecycle

### Mount

1. **Guard**: Requires the `auto-full-screen` body class (Obsidian's own Full screen setting), whose fixed header and navbar the hide slides away. Idempotent.
2. **Enabled class**: `dynamic-views-full-screen-enabled` on the container, which gives it the scroll-past-end margin.
3. **Backend mount**:
   - **Android**: reads the top margin (and with it the gap), locks the list's height and writes scroll-past-end from the native layout (`relockHeight()`), and pre-promotes the navbar (`dynamic-views-navbar-animated`).
   - **iOS**: adds `dynamic-views-full-screen-mounted` on the leaf (`.view-content` `position: relative` for the whole mount: switching it on every show killed the fling's momentum), writes scroll-past-end from the native layout ahead of the lift, adopts or creates the cover and shield, activates the lift, and observes `.view-content` (see [Activation](#activation)).
4. **Reset**: shown, no resize settling, not the hider; `rules.syncTop(scrollTop)` and a fresh run.
5. **Listeners**: `scroll` (passive) and `touchstart` (passive) on the list; `mousedown` (capture) on `leafContent`; while the system bars hold the navigation, `mousedown` on the document for the image viewer's presses and a poster's details tap; while hidden, a `MutationObserver` on the sidebar drawers' `style`; `resize` on the window; `touchend` (non-passive) and `drop` on the header; a `ResizeObserver` on the search row; `active-leaf-change` on the workspace.

### Unmount

1. **Listeners**: all of the above come off, the search row, navigation and drawer observers disconnect, the workspace subscription ends, a pending band reveal and the resize timers are canceled.
2. **Enabled class**: removed ahead of the backend, whose leaf-shared state goes only once no container in the leaf carries it.
3. **Backend unmount**, passed `isActiveHider`: the mask and leaf state are given back only by the view that took them. With the bars shown, they belong to whoever hid them, such as another view.
   - **Android**: cancels its frames, a pending system bars show among them, and the top resolve; as the hider, releases the leaf (overlays, `full-screen-active`, body backgrounds, mask); then ends the animations and drops every bar inline, the spacer and the height lock. Removes `dynamic-views-navbar-animated` only when no container in the document still carries `dynamic-views-full-screen-enabled`: the navbar is shared by every mounted view, and measured, one view's unmount left the others' navbar unpromoted.
   - **iOS**: clears its timers, the shield listeners and the observer; removes `-hidden`, `-shielded` and `-instant`; with the leaf's last mounted view, also the mounted and lift classes, cover, shield, SHIFT and PANE; clears the navbar inlines. As the hider it clears the mask; otherwise, with a show's settle still pending, it clears the mask only if it still holds this view's restored gradient.
4. **System bars**: `systemBars.release()`, hider or not, gives back at once whatever this view's own hide took, a navigation restore still waiting for its frames included, and drops a pending navigation hide. The system bars hold only what this view's hide took, so with the bars shown they never give back what another view or Obsidian's own Full screen in a Markdown note hid.
5. **Controller state**: the settle slot is cleared, `--dynamic-views-scroll-past-end` removed, the bars marked shown.

## Scroll step

`onScroll()` runs each step in this order:

1. **Blocked**: nothing while the container is detached or the backend `blocksScroll` (an Android layout change of its own is moving `scrollTop`).
2. **Resize settling**: `rules.syncTop(top)` only, so the first step after the resize settles does not jump.
3. **Rules**: `rules.step()` returns the action and the step's `delta`.
4. **Band tap**: `bandTap.noteScrollStep(delta, now)`, cooldown steps included.
5. **Settle**: `settle.rearm()` restarts the pending job's wait.
6. **Backend**: `backend.onScrollStep(top)` — Android's top resolve; nothing on iOS.
7. **Toggle**: `hide(now)` or `show(now)`.

A `touchstart` on the list starts a new run (`rules.resetRun()`). Toggles never wait on a finger being down: WebKit sends no touch events for a flick that catches a running fling.

## Scroll rules

`createScrollRules().step()` judges each step in this order:

1. **Resync**: after `resyncOnNextStep()` (a return to the leaf), the step only records its position.
2. **Delta**: `top − previousTop`; the position is recorded.
3. **Cooldown**: within 300ms of a toggle, the run is dropped and nothing toggles. Checked ahead of the top zone: an Android hide can leave the list at `scrollTop` 0, which would show the bars again on the next step.
4. **Top zone**: at `top ≤ zone` the bars show if hidden and the step does not move down; a step down there does nothing, and no hide happens inside the zone. The zone is 50px, widened on iOS to the hide floor while hidden and the run is up: the hidden band there shows the list above `scrollTop`, which empties near the top.
5. **Direction**: a reversal drops the run and records the time.
6. **Run**: the delta adds to the run.
7. **Hold** (iOS only): nothing toggles until the direction has held for 80ms, which drops the brief reversals at a fling's end; the run is kept. An Android fling slows in one direction.
8. **Thresholds**: shown and a run down past 30px → hide, unless the step ends below the hide floor or `keyboardUp()` is true, which refuses it and drops the run. Hidden and a run up past 20px → show.

`keyboardUp` is asked only when a hide would fire, since it reads a computed style. The hide floor is the backend's: 0 on Android; on iOS SHIFT while the leaf has the lift class, else `Infinity`.

`syncTop(top)` takes a position without judging it, for moves the user did not make: the backend's own layout changes, resize settling, mount, and the view's own scroll writes. Both views call the controller's `noteViewScroll()` after a full render's scroll restore (the ephemeral restore, the redraw anchor, scroll preservation, a shuffle target), so the `scroll` event that follows the write steps by 0. Measured on Android: a switch to Grid from Cards restored the list 9,524px down a frame after mount, and without the sync that event hid the bars. `resetRun()` drops the run: a touch, the Android top resolve, the iOS top-zone timer.

These are the plugin's own rules. Obsidian's own bars judge each step alone, with no run (measured; see [full-screen.md](../dev/full-screen.md#native-vs-dynamic-views)).

## The toggle

- **Hide** (`hide(now)`), in this order:
  1. `hidden = true`, `noteToggle(now)`, `isActiveHider = true`.
  2. The active element is blurred only when it sits in the header, toolbar or search row (a focused card keeps its focus).
  3. `mask.capture()` takes the split's own gradient, ahead of the navigation hide that redefines it (see [Root split mask](#root-split-mask)).
  4. `systemBars.hide()` hides the status bar at once, or under Native interface asks for Obsidian's navigation hide, which runs two frames later (see [System bars](#system-bars)).
  5. The backend hides.
  6. The `navigationObserver` starts only once the system bars hold the navigation (`onNavigationHeld`): as the navigation hide takes it, or at once when a hide finds it still held. A hide whose navigation hide a show, a leave or unmount dropped starts none.
- **Show** (`show(now)`): `hidden = false`, `noteToggle(now)`, the `navigationObserver` stops, and the backend shows; the backend gives the system bars back.
- **One path**: every show goes through the controller's `show()` — a step's rule directly; a press, a band tap, the iOS top-zone timer, a leaf change with layout and Obsidian's own navigation restore through `requestShow()` — so every reveal sets the toggle time. Without it, the next step would fall outside the cooldown and could hide the bars again at once.

## Hide path

### Android

`hide()` first clears the top resolve and cancels a pending toggle frame and status bar frame (a quick show then hide). With the spacer already in use it re-hides (Case A). Otherwise it reads the bars block live — `full-screen-active` is off whenever no spacer is in, and the bars may have changed since any earlier read: measured, a height cached earlier moves the list by the difference at the first hide, 52px with the search row opened after the read, 18px after a rotation in a background tab — ends any show animations, clears the navbar and header inlines, and runs Case B.

#### Case B: first hide (no spacer)

```
Synchronous:
  ├── Pin the header (translateY(0), opacity 1), toolbar and search row (opacity 1) inline
  ├── Insert the spacer; programmaticScroll = true
  └── Remove the height lock and set the spacer to the live bars block, in the same task

Frame (rAF):
  ├── full-screen-active on the leaf; spacerActive = true
  ├── Show overlays, so the toolbar and search row read their heights under the class
  ├── Spacer and toolbar backing to the live block (the margin rebuilt under the class)
  ├── Body background inlines; mask opaque
  ├── programmaticScroll = false; rules.syncTop(scrollTop)
  ├── Hide WAAPI (header slide + fade, navbar slide + fade, navbar-hidden class), then cancel the old ones
  ├── Clear the overlays and header-show; cover the spacer
  └── Queue the hide settle

Settle (500ms still):
  └── settleHide() — end the WAAPI, navbar hidden inlines, tap shield on the header — then relockHeight()
```

- **Why the list stays still**: no paint falls between the synchronous part and the frame. Scroll anchoring does not absorb the spacer's insertion; measured, the height lock's removal alongside the insertion is what keeps the list still — with no inline height to remove, the first hide jumped by the bars' height.
- **Overlays in the frame**: applied only so the search row, which `full-screen-active` collapses to height 0, can be measured; they are cleared before the frame ends, so they never paint.

#### Case A: re-hide over the spacer

Spacer and `full-screen-active` already in place — no layout change.

```
Synchronous:
  ├── Mask opaque at once (a show's gradient left until the frame shows as a white strip)
  ├── programmaticScroll = true; the header's inline transform read as the slide's start
  └── Queue the hide settle

Frame (rAF):
  ├── programmaticScroll = false; rules.syncTop(scrollTop)
  ├── Hide WAAPI, then cancel the show's
  └── Clear the overlays (the toolbar and search row go at once, uncovering the scrim); cover the spacer
```

### iOS hide

```
Synchronous (one style recalc):
  ├── Remove -instant, add -hidden on leafContent
  │     header, toolbar, search row, cover → translateY(-SHIFT), opacity 0
  │     list → translateY(-SHIFT); container → translateY(+SHIFT)
  │     status bar scrim fades in
  ├── Clear the timers; arm shieldTimer and topZoneTimer
  ├── Navbar inlines: translate 0 NAVBAR_TRAVEL, opacity 0, pointer-events none
  ├── Mask opaque
  └── settle.clear() (drops a pending show settle)
```

- **Nothing on screen moves but the bars**: the list rises by SHIFT and its content drops by SHIFT, so the cards stay put and the vacated band shows the content that sat under the bars. The list's box does not change, so a coasting list keeps its momentum and its position.
- **No `scrollTop` write**: neither the hide nor the show writes it.
- **CSS transitions**: the bars, cover, list and container animate through the lift rules' transitions (transform 300ms, opacity 200ms). Obsidian's own transition on `.mobile-navbar` animates the navbar inlines.
- **Navbar pinned by `translate`**: measured on Obsidian 1.16.0, `.mobile-navbar` transitions `translate` (0.3s ease-out) and not `transform`, so a `transform` pin jumped. Before 1.16 (measured on 1.15.1) the navbar transitions `transform`, so on those versions the iPhone navbar jumps instead of sliding: accepted while `minAppVersion` predates 1.16.
- **`-instant` removed in the same tick**: a toggle landing within two frames of a SHIFT write would otherwise snap the list and container while the bars slide.
- **`shieldTimer`**: after 300ms (`BAR_MOTION.slideMs`), adds `-shielded` if the bars are still hidden, which grows the shield.
- **`topZoneTimer`**: after 300ms (`SCROLL_RULES.cooldownMs`), shows the bars and drops the run if they are still hidden, no resize is settling and `scrollTop < SHIFT`. A reversal that ends inside the hidden band during the cooldown would otherwise leave the band blank until the next step.
- **Hide floor**: no hide while `scrollTop < SHIFT` (hidden, the band above the list shows the SHIFT px above `scrollTop`, which are empty near the list's top) or before the lift is active.

## Show path

### Android

```
Synchronous:
  ├── Cancel a pending toggle frame; programmaticScroll = true
  ├── Header: inline opacity 0 and transform HEADER_OUT (!important), tap shield class off
  ├── Read the slide starts while the hide's fill still holds: navbar and header inline transform, else the hidden one
  └── Queue the show settle

Frame (rAF):
  ├── Uncover the spacer; show overlays (which also make the search row measurable)
  ├── Spacer and toolbar backing to the live block; mask restored
  ├── programmaticScroll = false; rules.syncTop(scrollTop)
  ├── Header WAAPI in, cancel the hide's, clear header inlines, then header-show + header-opaque
  ├── Navbar WAAPI in; navbar hidden inlines and class cleared; toolbar and search row fade in
  └── Next frame: systemBars.show() (Obsidian's navigation restore two frames after that)

Settle (500ms still):
  ├── scrollTop ≤ 1 → resolveSpacer()
  └── Else end the animations (a held fill blocks the CSS transitions on those elements); the spacer stays
```

- **No `scrollTop` write in the frame**: one there repaints the scroll layer, which flashes the workspace background on Android WebView.
- **System bars**: given back one frame after the show frame (see [System bars](#system-bars)).

### Top resolve

Shown over the spacer, `onScrollStep()` arms a 50ms timer at `scrollTop ≤ 1` (and clears it on any step above 1). If the list still rests there, it clears the settle slot and runs `resolveSpacer()`:

- **One block**: the leaf is released (overlays, `full-screen-active`, body backgrounds, mask, `isActiveHider`) and the bars cleared (animations, inlines, spacer, height lock). The spacer's removal lifts the cards by what the class's removal lowers the list by, so nothing moves.
- **Next frame**: `programmaticScroll` drops, `rules.syncTop()` and `resetRun()`, and `relockHeight()` locks the list again and writes scroll-past-end.

### iOS

```
Synchronous:
  ├── Clear the timers
  ├── Remove -hidden, -shielded, -instant (bars, cover, list and container slide back)
  ├── systemBars.show(), in the same tick (Obsidian's navigation restore two frames later)
  ├── Navbar inlines cleared — Obsidian's `.mobile-navbar` transition animates `translate` back
  ├── mask.restore(); isActiveHider = false
  └── Queue the show settle: mask.clearIfRestored()

Settle (2000ms still):
  └── mask.clearIfRestored()
```

- **No bottom gap**: the box is PANE tall in both states, so the slide never uncovers the bottom band.
- **Settle is geometry-free**: the restored gradient is the split's own, so removing the inline changes nothing on screen; left inline, it would override any later change to Obsidian's mask and outlive the view. It changes no geometry, so it needs no `-instant`.

## Press reveal

While hidden, any `mousedown` in the leaf brings the bars back, save the two exceptions below: one capture-phase listener on `leafContent` calls `requestShow()`. Capture, so a press still reveals where a child stops its propagation. The press goes on to do whatever it does — open the card, fold a group — since nothing is prevented.

- **The image viewer is an exception**: a press that opens it leaves the bars hidden, since the image viewer covers them at once, and its close returns to the hidden view. `isImageViewerOpenPress()` (`src/core/image-viewer.ts`) reads the opening press from the DOM: a primary press on a card's `.dynamic-views-image-embed`, with the Disable image viewer body class absent and the card not `no-valid-images`. `isImageViewerPress()` reads a press on the open image viewer, which sits outside the leaf on `body`. While the system bars hold the navigation, a bubble-phase `mousedown` listener on the document stops both kinds of press there, so Obsidian's own restore on the window never sees them; every element and document listener still gets the press. Without the stop, the native bars came back for the frames before the image viewer took them away, and a press that closed the image viewer brought every bar back (measured on Android). With Native interface off nothing outside the leaf reveals, so the close already returned to the hidden view.
- **A poster that shows its details on tap is the other**: a press on a card with `.image-format-poster.has-poster` leaves the bars hidden while the container lacks `poster-static` (which `shared-renderer.ts` puts on it while Interact to show details is off), since the tap shows or hides the poster's details and goes straight to the card. The same document listener stops such a press in this leaf from reaching the window, so Obsidian's restore does not bring the bars back through the `navigationObserver`. With `poster-static` on the container, a poster press reveals like any other.

- **Measured, Obsidian's own**: any `mousedown` dispatched on the window or the scroller brings the bars back; a `touchstart`, a touch `pointerdown` or a `click` alone does not.
- **A tap that stops a fling**: measured on Android, it fires no `mousedown`, so it leaves the bars hidden, in Obsidian's own Full screen and in Dynamic Views alike. Unmeasured on iOS.
- **Measured on Android**: a tap on a card while hidden shows the bars and opens the card. Which taps deliver a `mousedown` on iOS is unmeasured.
- **The band tap is separate**: its `touchend` calls `preventDefault()`, which keeps the tap's `mousedown` from following (see [Band tap](#band-tap)).
- **A press outside the leaf**: the plugin has no listener there. Under Native interface, Obsidian's own restore on that `mousedown` reaches the controller through the `navigationObserver`, so the whole view comes back (measured on Android); with Native interface off, the bars stay hidden.

## Band tap

When the bars are hidden, an invisible tap absorber covers the status bar and header band, and a tap there reveals them.

### Absorber

| Platform | Absorber | Applied |
|---|---|---|
| **Android** | `.view-header` with the `dynamic-views-tap-shield` class | `settleHide()`, the hide's settle |
| **iOS** | The leaf's `.dynamic-views-full-screen-shield` div, grown by `-shielded` | `shieldTimer`, 300ms after the hide |

Until the absorber is in place, a tap in the band reaches the list underneath and reveals through the press reveal.

### CSS effect (Android)

The class sets `transform: translateY(0) !important` (returns header from off-screen to natural position), `opacity: 0 !important` (invisible), `margin-top: 0 !important` (overrides Obsidian's safe-area margin), `z-index: 30 !important` (above `::before` scrim), and `pointer-events: auto !important`. Specificity: 0,6,0 (beats the 0,5,0 `full-screen-active` hide rules).

On iOS the shield is a separate absolute div at z-index 31, zero height until `-shielded` sets it to the safe area plus header height, with a capture `click` listener that eats its own synthesized click, so a reveal tap does nothing but reveal.

### Hit-testing

Chromium and WebKit hit-test `position: fixed` elements against their pre-transform layout box, not the visual rect. The Android header's layout box covers y=0 through ~90px regardless of any `transform`. Measured: Obsidian's own hidden header still catches taps the same way — `elementFromPoint` at y=20 hits `.view-header`, whose `pointer-events` stays `auto`.

### Handler (`createBandTap()`)

`onTouchEnd` listens (non-passive) on `.view-header` and, on iOS, on the shield. While hidden:

1. **Capture the target**: `currentTarget` is read at once, since it is null once dispatch ends, and the click eater belongs on the element tapped — an eater armed on the header after a shield tap would swallow the next real header tap.
2. **`preventDefault()`**: anything under the band is passing through, so the tap only reveals; it stops the click on the hidden header's title or menu button.
3. **Recency refusal**: within 200ms of a step of more than 3px down, the tap is refused and the next click on the target eaten. A touch stops a fling (`GestureFlingCancel` on Android), so the wait below would see no movement.
4. **Delayed reveal**: a 100ms timer; a step of more than 3px down inside it cancels it (`noteScrollStep()`). If it runs while still hidden, it eats the next click on the target and calls `requestShow()`.

The click eater is a `{ capture: true, once: true }` listener: a prevented `touchend` does not reliably stop the synthesized click on Android WebView (see `odkb/android-chromium-quirks.md`).

## Leaf changes

The controller listens to the workspace's `active-leaf-change`. A null leaf counts as no change.

### Return

When this leaf becomes active again:

- **`rules.resyncOnNextStep()`**: the next step only records its position. Measured, on Android a return restores `scrollTop` with no `scroll` event, and the view's own scroll restore may move the list after the return.
- **Android `returnToLeaf()`**: with `full-screen-active` off, relocks the height for the next first hide to remove and writes scroll-past-end from a pane that may have changed while away. A view mounted without layout gets its first real values here.
- **iOS `returnToLeaf()`**: nothing; the lift keeps its geometry, and its own observer writes any size that changed.

### Leave while hidden

When another leaf becomes active while this view is hidden:

- **The leaf still has layout** (`leafContent.offsetParent !== null`): `requestShow()`, the normal animated show. Measured, a touch inside a sidebar drawer makes the drawer's leaf active while this view stays on screen; on Android the bars slide back with the list unmoved.
- **No layout**: measured, on a root tab change the departed leaf is already `display: none` and reads `scrollTop` and every size as 0. So `hidden = false`, `noteToggle()`, the `navigationObserver` stops, and `backend.leaveHidden()` gives everything back at once, with no frame, animation or measurement:
  - **Android**: clears the settle slot, cancels its frames and the top resolve, drops the programmatic-scroll block, releases the leaf and clears the bars (spacer, height lock, inlines, animations), and gives the system bars back at once (`systemBars.release()`).
  - **iOS**: clears its timers and the settle slot, drops `-hidden`, `-shielded` and `-instant`, clears the navbar inlines and the mask at once (no scroll runs in a background leaf), and gives the system bars back at once (`systemBars.release()`).
  - **A navigation hide still waiting for its frames**: `release()` drops it, so a leave within two frames of the hide takes nothing.
- **Measured on Android**: a tab change while hidden brings back the navbar, the status bar, the mask and the body background in the next tab, and under Native interface the native bars too; the return is clean.

A shown view does nothing on a leave.

## Sidebar drawers

On a phone, a sidebar opens as a drawer over the view. Opening one while hidden brings the bars back, however it opens: an edge swipe sends no press, and the drawer's leaf turns active only on a touch inside it.

- **Measured on Android**: no workspace event fires as a drawer opens (`layout-change` and `resize` stay silent). The drawer element (`.workspace-drawer`) loses its inline `display: none` as it shows, at the start of a swipe or on `expand()`, and gets it back on close.
- **The observer**: from a hide until a show, a leave without layout or unmount, `drawerObserver` watches every `.workspace-drawer`'s `style`. On a change it reads the public `collapsed` of `workspace.leftSplit` and `rightSplit`, and calls `requestShow()` when either drawer is open. A close or any other style change while both are collapsed does nothing.
- **Native interface on**: Obsidian also removes `is-hidden-nav` within 50ms of a drawer opening, which the `navigationObserver` follows; the first show clears `hidden`, so the second does nothing.
- **Swipes on Android**: with the bars hidden, a swipe from the screen's left edge is the system back gesture. That also brings everything back, and shows "Press back again to exit".

## Soft keyboard

- **`isKeyboardUp()`**: reads `--keyboard-height`, which Obsidian sets on the document element while the soft keyboard is up.
- **No hide while it is up**: `rules.step()` refuses a hide while `keyboardUp()` is true. The hide's blur would close the keyboard of a search the user is typing in. Measured, Obsidian's own bars do not hide while it is up; on Android with this rule, scrolling with the base search focused and the keyboard up leaves the bars shown and the input focused.
- **iOS PANE held**: while the keyboard is up, PANE keeps its last keyboard-free value and the list's bottom padding and `scroll-padding-bottom` carry the keyboard height instead. Growing the box's height mid-coast pushes the scroll position.

## Settle slot

`createSettleSlot(delayMs)` holds one pending cleanup job, run once the list has been still for `delayMs` (Android 500ms, iOS 2000ms):

- **`queue(job)`**: replaces any pending job and starts its wait. Each toggle queues the cleanup its state needs.
- **`rearm()`**: restarts the wait, if a job is pending. Every unblocked step outside resize settling calls it.
- **`stopTimer()`**: stops the wait and keeps the job, for a later `rearm()`. A resize's start calls it on both platforms; the settled pass re-arms it. Measured: dropped instead, an Android resize 100ms after a hide left no tap shield, the header at `pointer-events: none` and the animations held, so no band tap could arrive.
- **`clear()`**: drops the job and its wait — an iOS hide, the Android top resolve, a leave, unmount.

| Job | Queued by | Runs |
|---|---|---|
| `settleHide()` + `relockHeight()` | Android hide (both cases) | End the WAAPI, navbar inlines, tap shield, relock |
| Show settle | Android show | `resolveSpacer()` at `scrollTop ≤ 1`, else end the animations |
| `mask.clearIfRestored()` | iOS show | Remove the restored gradient if it is still this view's |

Android's wait outlasts the 300ms slide, so a settle never cuts a running animation.

## Resize handling

```
onResize() (window resize)
  ├── Clear the resize timers; resizeSettling = true (steps tracked by syncTop, never judged)
  ├── backend.onResizeStart()
  │     Android: settle.stopTimer() (job kept); relockHeight(false) — no scroll-past-end
  │     iOS: settle.stopTimer() (job kept)
  │
  ├── 500ms: resizeSettling = false; backend.remeasure()
  │     Android: relockHeight() (scroll-past-end with the class off);
  │              shown over the spacer: spacer to the live block, toolbar backing rebuilt, overlays reapplied;
  │              settle.rearm()
  │     iOS: syncGeometry(); settle.rearm()
  │
  └── 2000ms later: backend.remeasure() again — the safe area variables can swing back after the first pass
```

- **Re-arm**: steps re-arm the settle only once the resize has settled, so a rotation with no scroll after it would otherwise never settle.
- **iOS PANE**: the `.view-content` observer already writes it in the frame the size changes; the remeasure is a second pass.
- **Toolbar positioning** (Android) uses CSS `calc()` with live CSS variables, so it needs no JS remeasure during rotation — the expressions resolve at paint time.

## Search row

- **Android**: shown over the spacer, the spacer follows the row opening or closing. `programmaticScroll` is set at once (scroll anchoring moves `scrollTop` as the spacer changes, which a step would read as a scroll down) and one frame re-reads the block, resizes the spacer and toolbar backing, and syncs the rules. Nothing while hidden, without a spacer, or in a leaf with no layout: measured, a background tab's row observer rewrote the spacer from 0 sizes, and the round trip moved the list 104px with the search row open. Opening the row while shown over the spacer does not hide the bars.
- **iOS**: with the lift active, `syncGeometry()` re-runs at once, shown or hidden, and leaves `scrollTop` alone. The cards move by the row's height, uncompensated, as native Bases moves them: iOS drops a `scrollTop` write that accompanies a frame change.

## Scroll-past-end

`--dynamic-views-scroll-past-end` on the container sets room below the last card, so a short list can still scroll the bars away. `setScrollPastEnd(scrollerHeight)` writes `round(0.5 × scrollerHeight)`, only when the value changes. Measured: Obsidian's Read view pads half the pane below a note's end (`.markdown-preview-sizer` `padding-bottom` 206px at a 411px pane).

| Platform | Height | Written |
|---|---|---|
| **Android** | The list's `clientHeight`, only with `full-screen-active` off — measured, it is then the leaf's height less the bars block (914 − 150 = 764) | `relockHeight()` at mount, in the top resolve's frame, at each settled resize pass and on a return |
| **iOS** | The list's `clientHeight` at mount, in the native layout; then PANE − SHIFT, since the lifted list runs SHIFT past the pane's bottom | Mount, and each `syncGeometry()` that changes SHIFT or PANE |

A view mounted without layout writes 0px; Android corrects it on the return to its leaf, iOS when the observer activates the lift.

## Lift layout (iOS)

### Activation

- **Cover and shield**: adopted from the leaf, or created on `leafContent`. Adopted because a Grid ↔ Masonry switch can mount the next view before the old one unmounts. The shield gets the band tap's non-passive `touchend` and the capture `click` eater.
- **`activate()`**: runs `syncGeometry()`, then adds `dynamic-views-full-screen-lift`. The class goes on only after SHIFT and PANE are written: before that, every `var()` in the lift rules is invalid and the list sizes to its content.
- **`viewContentObserver`**: a `ResizeObserver` on `.view-content`. Before activation it retries `activate()`, covering a mount without layout (a hidden tab, a stale-view rebuild) or with the keyboard up. After activation it re-runs `syncGeometry()`, so a rotation writes PANE in the frame the size changes rather than at the resize's settled pass.

### Geometry — `syncGeometry()`

- **SHIFT**: `offsetTopWithin(bars, leafContent) + bars.offsetHeight`, rounded, where `bars` is the search row when it has height, else the toolbar. Offset-based, so it reads the same numbers under the hidden transforms and in the native layout.
- **PANE**: `leafContent.clientHeight` — the leaf's own height, because `.view-content` shrinks by its top margin in the native layout.
- **No write**: returns false when the leaf has no layout, Bases hid the toolbar for a query error, or the keyboard is up before any PANE was written (a shortened PANE would count the keyboard twice with the padding; the leaf's resize when the keyboard closes runs it again).
- **Change-only writes**: SHIFT and PANE are compared with `writtenShift` and `writtenPane` first; a change also rewrites scroll-past-end.
- **SHIFT write under `-instant`**: the class turns transitions off on the list and container for two frames (`afterTwoFrames()`). Under `-hidden` the transforms would otherwise animate for 300ms while the margin and padding jump, uncovering up to the difference at the screen edge.

### Layout rules

| Element | Every lift state | Hidden (`-hidden`) |
|---|---|---|
| `.view-content` | `margin-top: 0`, `overflow: clip`, `position: relative` (mount class) | — |
| `.view-header` | `translateY(0)`, z-index 30 | `translateY(-SHIFT)`, opacity 0, no pointer events |
| `.bases-header`, `.bases-search-row` | Absolute over the list's top band, opaque background, z-index 29 | `translateY(-SHIFT)`, opacity 0, no pointer events |
| Cover | Paints the notch band and the gap above the toolbar (`--dynamic-views-view-top-spacing` tall), z-index 28 | `translateY(-SHIFT)`, opacity 0 |
| `.bases-view` | `flex: none`, `margin-top: SHIFT`, `height: PANE`, bottom padding + SHIFT + keyboard, `overflow-anchor: none` | `translateY(-SHIFT)` |
| `.dynamic-views-bases-container` | `translateY(0)` | `translateY(SHIFT)` |
| `::before` status bar scrim | Opacity 0, z-index 10 | Opacity 1 |
| Shield | Height 0, z-index 31 | Safe area + header height once `-shielded` |
| `.bases-error` | `margin-top: SHIFT` | — |

Why the rules are shaped this way:

- **PANE tall in every state**: while the bars show, the box runs SHIFT past the pane bottom, clipped by `.view-content`. Growing the height from PANE − SHIFT on each hide pushed a coasting list forward by about 0.7 × SHIFT, which growing the padding alone did not. The bottom padding grown by SHIFT keeps the list's end above the screen bottom in both states.
- **Shown `scroll-padding-bottom`**: adds SHIFT, so an `end` reveal does not land in the clipped band below the screen.
- **`overflow: clip`, not `hidden`**: as a scroll container, `.view-content` was itself scrolled by `scrollIntoView` in the overhang, dragging the list, toolbar and cover up for good.
- **`will-change` on every animated element**: WebKit keeps no compositing layer for an identity `translateY(0)`, so each slide created and dropped the layers and blanked the screen for a frame.
- **`overflow-anchor: none` on the list**: WebKit's scroll anchoring counts the container's running counter-slide as the anchor moving, so any layout mid-slide scrolled the view by the slide's progress. With it off, `scrollerAnchors()` in `src/bases/scroll-pin.ts` is false under the lift, and the views' own corrections run (see [scroll-position.md](scroll-position.md)).
- **Shield grows rather than toggling `pointer-events`**: WebKit's compositor touch routing ignores `pointer-events` changes. Zero height until the hide has settled, so it never blocks a tap on the shown header.
- **Scrim present for the whole lift**: faded by opacity, so no pseudo-element is created or destroyed mid-scroll.
- **`.bases-error` offset**: Obsidian shows it in place of the hidden `.bases-view`, as the first in-flow child of `.view-content`, which would otherwise put it under the cover and the toolbar.
- **Header lift**: the iOS header slides by SHIFT with the toolbar, not by `HEADER_TRAVEL`; only its navbar takes the measured travel.

## Spacer system (Android)

The spacer is an in-flow `<div>` inserted inside the list before the container, standing in for the bars' block `full-screen-active` collapses. For the card views' own scroll writes and restores, see [scroll-position.md](scroll-position.md).

```
.bases-view (scrollEl)
  ├── .dynamic-views-spacer    ← overflow-anchor: none (excluded from anchor selection)
  └── .dynamic-views-bases-container  ← anchor target
```

- **Anchoring**: scroll anchoring absorbs a height change of a spacer already in place (a show's resize, a search row change, a remeasure), holding the container still. It does not absorb the spacer's insertion; the first hide keeps the list still another way (see [Case B](#case-b-first-hide-no-spacer)).
- **Lifecycle**: `ensureSpacer()` creates it (built detached in the list's own window); `removeSpacer()` removes it and resets `spacerActive`. It persists across hides and shows until `resolveSpacer()`, a leave while hidden, or unmount.

### Show overlays

During a show, the toolbar and search row are `position: absolute` overlays on `leafContent` (which gets `position: relative` via `[data-dynamic-views-show]`). They cover the spacer area while fading in via WAAPI.

- **`applyShowOverlays()`**: adds the `.dynamic-views-show-overlay` class to the toolbar and search row, which handles the static properties (absolute positioning, z-index, pointer-events, padding, the search row's `height: auto`) at specificity 0,6,0. The `top` — a `calc()` of `--safe-area-inset-top`, `--view-header-height` and the gap — and the opacity stay inline. Creates `toolbarBg`, an opaque backing div (z-index 28) behind the toolbar and search row, so content never shows through during the fade.
- **`clearShowOverlays()`**: removes the overlay classes and inlines, `toolbarBg`, and the `data-dynamic-views-show` attribute.

### Hide spacer cover

While hidden, `coverSpacer()` adds `.dynamic-views-spacer-cover` to the spacer, giving it a background so the list does not show through it, and drops the show attribute and `toolbarBg` (whose z-index would paint it over the scrim). The `::before` scrim, outside the list, still paints over it. `uncoverSpacer()` removes the class.

### Gap and toolbar position

`headerToContentGap = margin-top − --safe-area-inset-top − --view-header-height`, all three read from `.view-content`'s computed styles, which resolve in a leaf without layout. Measured: a view opened in a new tab mounts without layout, where a gap taken from the header's offsets reads −39px instead of 8px and would put the show overlay 39px over the header.

## Height locking (Android)

`relockHeight()` writes the list's `offsetHeight` as an inline `height`:

- **What it does not do**: measured, the inline height changes no layout — `.bases-view` is `flex: 1 1 auto` — and it does not exist for the scroll indicator.
- **What it is for**: its removal at the first hide, in the same task as the spacer's insertion, keeps the list still; measured, with no inline height to remove, the first hide jumped by the bars' height.
- **Written**: at mount, by the hide settle, in the top resolve's frame, at a resize's start and settled passes, and on a return with `full-screen-active` off.
- **Removed**: at the first hide, and with the spacer by `resolveSpacer()`, a leave while hidden and unmount. A show's settle leaves it.
- **iOS**: never locks; the lift rules give the list `flex: none` and `height: PANE`.

## Root split mask

`.workspace-split.mod-root` carries a mask-image gradient that fades the list under the bars. Both platforms swap gradients rather than removing it: a gradient-to-gradient swap only updates the mask texture, while removing the mask recreates a render surface of about 66MB and rasterizes the whole subtree, past the frame budget of Android WebView's single-threaded compositor. Inline rather than a class: a class on the root split restyles far more than one property.

`createRootMask(doc)` returns:

- **`capture()`**: caches the split's own gradient, once. The controller's hide calls it ahead of the system bars' hide: measured, the split's mask reads `--view-bottom-fade-mask`, which Obsidian's navigation hide redefines to an opaque gradient, and a gradient taken after it was restored on the next show. The cache is taken at the first hide, not when the view is built: measured, a view built while another was hidden read that view's opaque swap. When the split already carries an inline mask (another view's swap — the opaque one reads back as `linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))`, not the constant's spelling), nothing is cached.
- **`makeOpaque()`**: calls `capture()`, then writes an opaque gradient (`linear-gradient(rgb(0,0,0),rgb(0,0,0))`) that masks nothing but keeps the render surface.
- **`restore()`**: writes the cached gradient back and records it as read back; with nothing cached, clears instead.
- **`clear()`**: removes the inline. A structural compositor change, so only where no scroll runs: the Android top resolve, a leave, unmount.
- **`clearIfRestored()`**: clears only while the inline is still this view's restored gradient, since another view may have made it opaque since. The iOS show settle uses it, and an iOS unmount with a show settle pending.

| Platform | Opaque | Restored | Cleared |
|---|---|---|---|
| **Android** | First hide's frame; at once on a re-hide | Show frame | `resolveSpacer()`, a leave, unmount as the hider |
| **iOS** | Hide | Show | Show settle (`clearIfRestored()`), a leave, unmount |

## System bars

`createSystemBars({ doc, win, navigation, isHidden, onNavigationHeld })` owns the bars outside the page: the status bar, and with Native interface on, the native bars around the page (see [Native interface](#native-interface)). `navigation` is `app.mobileNavbar`, null on desktop; `win` is the leaf's window, whose frames the navigation calls wait for.

- **Navigation calls two frames out**: Obsidian's navigation hide and restore run two animation frames after the call, out of the task of the view's own toggle. Measured on an iPhone (iOS 18.7, Obsidian 1.16.0, a poster base of about 2,900 elements): in the toggle's task, their whole-page restyle (90–125ms) held the first frame drawn after a show until the top bar was 57% of the way back, a snap, since the lift's transitions start at the last drawn frame's time. Two frames out, the first frame after a show came 60ms in with the bar 9% along, and the restyle landed a frame later while the compositor kept the slide running. The status bar calls stay immediate.
- **Hide** (`hide()`): with `navigation` and `has-native-chrome` on the body (`isNativeChrome()`), asks for the navigation hide. When it runs, it takes nothing if the view is no longer hidden (`isHidden()`); otherwise it calls `navigation.hideNavigation()` and, if the body then has `is-hidden-nav`, holds `'navigation'` and calls `onNavigationHeld()`. A navigation hide that added no class falls back to the status bar there. Otherwise — Native interface off, no `navigation` — it calls `StatusBar.hide()` with no options at once and holds `'status-bar'`. While the navigation is held, a restore waiting for its frames included, a hide drops that restore and calls `onNavigationHeld()` at once; it does nothing while it holds the status bar or a navigation hide is pending.
- **Show** (`show()`): gives back what the last hide took — `navigation.restoreNavigation(true)` two frames later, or `StatusBar.show({ animation: 'FADE' })` at once — and holds nothing once that runs. A navigation hide still waiting for its frames took nothing, so a show drops it and gives nothing back. Does nothing when nothing is held or a restore is already pending.
- **Release** (`release()`): gives back at once what the last hide took, a pending restore included, and drops any pending frame. A leave and unmount call it: no slide runs there, and no frame may outlive the view.
- **Why `isHidden()` is read**: on Android a show's `systemBars.show()` comes two frames after the show, too late to drop a navigation hide asked for just before it, which would otherwise hide the navigation under the shown bars and start the `navigationObserver` while shown.
- **Why it pairs**: a Native interface change between a hide and its show, or a navigation hide that added no class, still gives back exactly what was taken. A second show is a no-op, so an Android unmount after a show over the spacer calls neither restore.
- **Every show animates**: `restoreNavigation(true)`, as every status bar show passes `FADE`.
- **The status bar calls**: measured, the same calls Obsidian's own Full screen makes. The Capacitor plugin is captured when the module loads: Capacitor registers it before any community plugin loads.

| Platform | Hide | Show |
|---|---|---|
| **Android** | The controller's hide; the navigation two frames later | One frame after the show frame, the navigation two frames after that; at once on a leave and on unmount |
| **iOS** | The controller's hide; the navigation two frames later | In the show, the navigation two frames later; at once on a leave and on unmount |

## Body backgrounds (Android)

Three elements above the leaf (`body`, `.app-container`, `.workspace`) receive inline `background-color: var(--dynamic-views-background-primary)` (`setBodyBackgrounds()`) in the first hide's frame — the leaf-scoped `full-screen-active` class cannot reach these ancestors. `clearBodyBackgrounds()` removes them when the leaf is released.

## Slide distances

`HEADER_TRAVEL` and `NAVBAR_TRAVEL` are `calc()` strings built from Obsidian's own variables, so the bars travel as far as Obsidian's own: measured, hidden, `.view-header` sits at `translateY(-56px)` (`--view-header-height` 44px plus `--view-header-top-offset` 12px), and `.mobile-navbar` moves 76px (`--navbar-height` 52px plus `--navbar-bottom-offset` 24px) — by `transform` on Obsidian 1.15.1, by `translate: 0 calc(var(--navbar-height) + var(--navbar-bottom-offset))` on 1.16.0. Native interface on Android sets `--navbar-height` to 64px. Measured too: written as these expressions they resolve live as WAAPI keyframes, as a first keyframe read back from an inline style, and as an important inline transform, following the safe area change the status bar causes.

| Value | Uses |
|---|---|
| `translateY(calc(-1 * HEADER_TRAVEL))` (`HEADER_OUT`) | Android header: hide keyframes, the show's inline bridge and its fallback start |
| `translateY(NAVBAR_TRAVEL)` (`NAVBAR_OUT`) | Android navbar: hide keyframes, the show's fallback start, the hide settle's inline `transform` |
| `0 NAVBAR_TRAVEL` | iOS navbar: the hide's inline `translate` |

## CSS state classes

### On `leafContent` (`[data-type='bases']`)

| Class / Attribute | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `full-screen-active` | Android | First hide's frame | Leaf release: `resolveSpacer()`, a leave, unmount | Hides header/toolbar/search, collapses margins |
| `data-dynamic-views-show` | Android | `applyShowOverlays()` | `coverSpacer()`, `clearShowOverlays()` | Containing block for overlays, scrim/gradient CSS |
| `dynamic-views-full-screen-mounted` | iOS | Mount | Unmount of the leaf's last mounted view | `.view-content` `position: relative` |
| `dynamic-views-full-screen-lift` | iOS | `activate()`, once SHIFT and PANE are written | Unmount of the leaf's last mounted view | Scope of every lift rule |
| `dynamic-views-full-screen-hidden` | iOS | Hide | Show, a leave, unmount | Hidden transforms and opacity |
| `dynamic-views-full-screen-shielded` | iOS | `shieldTimer` | Show, a leave, unmount | Grows the shield |
| `dynamic-views-full-screen-instant` | iOS | A SHIFT write in `syncGeometry()` | Two frames later, the next toggle, a leave, unmount | `transition: none` on the list and container |

The iOS lift also writes `--dynamic-views-full-screen-shift` and `--dynamic-views-full-screen-pane` inline on `leafContent`.

### On `.view-header`

| Class | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `dynamic-views-tap-shield` | Android | Hide settle | Show (synchronous part), `clearHeaderInlines()` | Invisible tap absorber at natural position |
| `dynamic-views-header-show` | Android | `applyShowOverlays()`, show frame | `clearBarInlines()`, `clearHeaderInlines()` | `z-index: 30`, `min-height: 0` (collapses tap shield), `pointer-events: auto` |
| `dynamic-views-header-opaque` | Android | Show frame | `clearHeaderInlines()` | Opaque background through the show slide |

Under `full-screen-active`, the header's `::after` is `display: none` on Android: `is-hidden-nav` gives the hidden header an `::after` a header's height below where it would slide to, which caught taps in the list (see [Native interface](#native-interface)).

### On `.mobile-navbar`

| Class | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `dynamic-views-navbar-animated` | Android | Mount | Unmount of the document's last mounted view | `will-change: transform, opacity` (layer pre-promotion) |
| `dynamic-views-navbar-hidden` | Android | Hide frame, hide settle | `clearNavbarHidden()` | `pointer-events: none` |

The navbar also takes inline `opacity`, `pointer-events` and its slide property, all important (`pinNavbarHidden()`): on Android `transform`, from the hide settle — the property its WAAPI slide animates, which Obsidian does not transition; on iOS `translate`, in the hide — the property Obsidian 1.16.0's `.mobile-navbar` transition animates. `clearNavbarHidden()` removes both slide properties and the rest with the class.

### On `.bases-header` and `.bases-search-row`

| Class | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `dynamic-views-show-overlay` | Android | `applyShowOverlays()` | `clearBarInlines()` | Static overlay properties: absolute positioning, z-index 29, pointer-events, padding, border reset (specificity 0,6,0) |

### On `.dynamic-views-spacer`

| Class | When applied | When removed | Effect |
|---|---|---|---|
| `dynamic-views-spacer-cover` | `coverSpacer()` | `uncoverSpacer()` | Opaque background to prevent content showing through spacer during hide |

### On `.dynamic-views-bases-container`

| Class | When applied | When removed | Effect |
|---|---|---|---|
| `dynamic-views-full-screen-enabled` | Mount | Unmount | Marks a mounted controller and adds the scroll-past-end margin; the leaf-shared state is removed only when no container in the leaf carries it |

### Scrim pseudos (`::before` on `leafContent`)

| Variant | Z-index | Background | Pointer-events |
|---|---|---|---|
| Android hide (`full-screen-active`) | 10 | `linear-gradient(to bottom, bg 0, transparent safe-area)` | `none` |
| Android show (`[data-dynamic-views-show]`) | inherited (10) | `background-primary`, full margin-top height | `none` |
| iOS lift | 10 | Same gradient as Android hide; opacity 0, 1 under `-hidden` | `none` |

### Z-index stack (full screen mounted)

```
Android                                        iOS lift
10  ::before scrim                             10  ::before scrim
21  hovered card enlarge/elevate               21  hovered card enlarge/elevate
28  toolbarBg (opaque backing during show)     28  cover
29  toolbar/search overlays (show)             29  toolbar, search row
30  header during show animation / tap shield  30  header
                                               31  shield
```

## Pixel rounding

### Subpixel gap compensation

`--safe-area-inset-top` is non-integer (e.g., 46.095238px on Pixel 8a), so anything sized against it rounds independently of the scrim and can leave a 1px transparent stripe between the two.

### Obsidian hairline border

`--border-width: 0.5px` resolves to `1/devicePixelRatio` CSS pixels (0.380952px on Pixel 8a, DPR 2.625) = 1 physical pixel. `--tab-outline-width` and `--divider-width` also resolve to 0.5px.

## Constants

All in `src/bases/full-screen/tuning.ts`. "Measured" values follow Obsidian's own Full screen as observed at runtime (Obsidian 1.15.1, Pixel 8a; the navbar's moved property re-measured on 1.16.0); the rest are the plugin's own choices.

| Constant | Value | Source | Purpose |
|---|---|---|---|
| `SCROLL_RULES.hideAfterPx` | 30px | Plugin's own | A run down past it hides |
| `SCROLL_RULES.showAfterPx` | 20px | Plugin's own | A run up past it shows |
| `SCROLL_RULES.holdMs` | 80ms | Plugin's own | iOS: a direction must hold this long before it toggles |
| `SCROLL_RULES.cooldownMs` | 300ms | Plugin's own | No toggle within it of the last one; also the iOS `topZoneTimer` delay |
| `SCROLL_RULES.topZonePx` | 50px | Plugin's own | Top zone (iOS widens it to SHIFT while hidden and moving up) |
| `BAND_TAP.revealDelayMs` | 100ms | Plugin's own | Band tap's delayed reveal |
| `BAND_TAP.flingStepPx` | 3px | Plugin's own, near a measured step | A step down past it cancels a pending reveal and refuses the next band tap. Measured: a Read view step of about an eighth of a line toggles Obsidian's own bars (2.5px at 21px lines) |
| `BAND_TAP.flingRecentMs` | 200ms | Plugin's own | How recent a fling step refuses a band tap |
| `SETTLE.iosIdleMs` | 2000ms | Plugin's own | iOS settle wait |
| `SETTLE.androidIdleMs` | 500ms | Plugin's own | Android settle wait, past the slide |
| `SETTLE.androidTopResolveMs` | 50ms | Plugin's own | Confirms the list rests at the top |
| `RESIZE.settleMs` | 500ms | Plugin's own | Steps tracked, not judged, after a resize; then the first remeasure |
| `RESIZE.recheckMs` | 2000ms | Plugin's own | The second remeasure, after the first |
| `BAR_MOTION.slideMs` | 300ms | Measured | Slide duration (the navbar's `translate` on 1.16.0); Android toolbar/search fade; iOS `shieldTimer` |
| `BAR_MOTION.fadeMs` | 200ms | Measured | Opacity duration |
| `BAR_MOTION.headerCurve` | `ease-in-out` | Measured | Header slide |
| `BAR_MOTION.navbarCurve` | `ease-out` | Measured | Navbar slide |
| `BAR_MOTION.fadeCurve` | `ease-in-out` | Measured | Header and navbar fade; Android toolbar/search fade |
| `HEADER_TRAVEL` | `calc(var(--view-header-height, 44px) + var(--view-header-top-offset, 0px))` | Measured | Android header slide distance |
| `NAVBAR_TRAVEL` | `calc(var(--navbar-height, 52px) + var(--navbar-bottom-offset, 0px))` | Measured | Navbar slide distance |
| `SCROLL_PAST_END_FRACTION` | 0.5 | Measured | Share of the list's height left below the last card |

The lift's SCSS transitions (`$lift-bar-motion`, `$lift-scroller-motion`) repeat `slideMs` and `fadeMs`.

## WAAPI animation system (Android)

iOS animates the bars with CSS transitions in the lift rules, not WAAPI. Android uses `element.animate()`, which Android WebView's single-threaded compositor schedules better than CSS transitions.

### Options

| Constant | Duration | Easing | Targets |
|---|---|---|---|
| `HEADER_SLIDE` | 300ms | ease-in-out | Header transform |
| `NAVBAR_SLIDE` | 300ms | ease-out | Navbar transform |
| `BAR_FADE` | 200ms | ease-in-out | Header/navbar opacity |
| `OVERLAY_FADE` | 300ms | ease-in-out | Toolbar/search opacity on a show (the plugin's own) |

All use `fill: 'forwards'` to hold the final frame until canceled; one animation per property, since WAAPI has no per-property timing.

### Composite priority ordering

Show WAAPI animations are started BEFORE canceling old hide animations. Later-created animations have higher composite priority per WAAPI section 4.6 — canceling hide first would snap elements visible for one frame before show starts. The same pattern is used for re-hide from show mode (Case A).

### Android CSS cascade constraint

WAAPI animation effects are lower in the cascade than `!important` author declarations. Android header/navbar `transform` and `opacity` must NOT be in CSS `!important` rules — they are controlled entirely via WAAPI and inline styles. The navbar's hidden state during the slide is a class (`dynamic-views-navbar-hidden`, `pointer-events` only), not an inline, for the same reason.

### `fill:forwards` vs CSS opacity on Android WebView

When CSS sets `opacity: 0` (non-`!important`) with `will-change: opacity`, WAAPI `fill: forwards` holding `opacity: 1` is unreliable after animation completion — compositor may collapse back to CSS value. Two competing WAAPs resolve reliably via composite ordering (newer wins, WAAPI section 4.6). Rule: always ensure WAAPI exists on both hide and show paths for elements with CSS opacity rules.

## Platform branches

### iOS

- **Lift layout**: active for the whole mount; a toggle swaps classes on the leaf and the bars, cover, list and container animate through CSS transitions.
- **No `scrollTop` writes**: the hide, the show and a search row change all leave `scrollTop` alone. iOS drops a `scrollTop` write that accompanies a frame change.
- **No height lock**: the lift rules size the list.
- **Settle**: 2000ms, after a show only. It clears the inline mask and changes no geometry.
- **Hold**: 80ms on both directions.
- **Hide floor**: no hide while `scrollTop < SHIFT` or before the lift is active.
- **Mask**: restored synchronously in the show, cleared at the show settle, a leave or unmount.
- **System bars**: given back in the show, in the same tick `-hidden` goes; Obsidian's navigation restore two frames later.
- **Navbar pin**: inline `translate`, which Obsidian 1.16.0's own transition animates.

### Android

- **Spacer-based hide/show**: the spacer stands in for the collapsed bars. No `scrollTop` write in the show path.
- **WAAPI animations**: see above.
- **Show overlay class**: `applyShowOverlays()` adds `.dynamic-views-show-overlay` (static properties) and sets inline `top` calc expressions (dynamic values). The class uses specificity 0,6,0 to beat `full-screen-active` hide rules at 0,5,0 without `!important`.
- **`data-dynamic-views-show` attribute**: Set on `leafContent` for `::before`/`::after` pseudo CSS rules. Attribute selectors only recalc matching pseudos, not descendants. Chromium decomposes each selector into invalidation sets by feature (classes, attributes, IDs). When `data-dynamic-views-show` changes on leafContent, only selectors containing `[data-dynamic-views-show]` trigger recalc (2 pseudo rules). No descendant combinator uses it, so zero descendant invalidation. Fundamentally different from custom properties (inheritance propagation) and body class changes (hundreds of selectors).
- **Settle delay**: 500ms, past the 300ms slide, so WAAPI finishes before the settle runs.
- **No hold**: an Android fling slows in one direction.
- **Single-rAF**: Chromium does not collapse transitions in passive listeners.
- **`scrollTop` kills flings**: Any `scrollTop` write during an active Chromium compositor fling cancels it. Writes during active touch are safe.
- **`programmaticScroll` deadlock**: The flag blocks ALL scroll steps, including the settle's re-arm, so it must never outlive the frame of the change that set it.

### WebView compositor limitation

Android WebView uses a single-threaded (synchronous) compositor — the impl thread and UI thread share the same thread. CSS transitions during active scroll compete with scroll processing for the same thread, causing 30-55ms frame gaps. WAAPI gets better scheduling but does not fully eliminate contention.

## Invariants

1. **No `scrollTop` write (iOS)**: The lift never writes `scrollTop` — not on a hide, a show, a settle or a search row change.
2. **Constant list box (iOS)**: The list's `margin-top` (SHIFT), `height` (PANE) and padding never change on a toggle. A hide only translates the list by −SHIFT and the container by +SHIFT, in one recalc. Resizing the box mid-coast pushes the scroll position.
3. **Spacer anchor exclusion (Android)**: The spacer has `overflow-anchor: none` so the container is the anchor target when a spacer already in place changes height. Without it, anchoring could select the spacer itself, producing no compensation.
4. **Cooldown run reset**: The run is dropped on every step within the cooldown.
5. **Height lock lifecycle (Android)**: The lock is written at mount, by the hide settle, in the top resolve's frame, at resize passes and on a return with the class off; the first hide removes it in the same task as the spacer goes in. The inline height itself changes no layout. iOS never locks.
6. **Programmatic scroll guard (Android)**: The flag MUST be cleared in the next frame — blocking longer prevents the settle from re-arming.
7. **Instant layout only**: Layout mutations during scroll must not transition. Android's hide rules use `transition: none`. On iOS only a SHIFT write changes layout, and it runs under `-instant`; a toggle removes `-instant` in the same tick it swaps `-hidden`.
8. **Live bars block (Android)**: Every first hide, show frame, settled resize pass and search row sync reads the bars block live. No height is cached across toggles.
9. **No direct class removal on show (Android)**: `classList.remove('full-screen-active')` without restoring bars first causes a white flash. Always use `applyShowOverlays()` first. Class removal only happens when the leaf is released.
10. **No `!important` transform/opacity in CSS (Android)**: WAAPI effects are lower in the cascade than `!important` rules.
11. **WAAPI cancel ordering**: Start new animations BEFORE canceling old ones (WAAPI section 4.6 composite priority), on every hide→show and show→hide transition.
12. **Spacer lifecycle (Android)**: The spacer persists across hide/show cycles. It goes only at `resolveSpacer()` (`scrollTop ≤ 1` at the top resolve or the show settle), a leave while hidden, or unmount. Spacer removal + class removal must be synchronous — their visual effects cancel to net zero.
13. **Mask restored in the show path**: In the show frame (Android) or synchronously (iOS). Deferring to the settle violates UX requirement 3 (atomic bar transitions).
14. **`data-dynamic-views-show` selectors must terminate on pseudos**: Selectors using this attribute on `leafContent` MUST terminate on `::before`/`::after`. If they match real descendants, the attribute change triggers subtree-wide style recalc.
15. **Tap shield cleared before show WAAPI (Android)**: The class's `transform: translateY(0)` would be read as the animation start, producing a fade-only transition with no slide.
16. **State on leafContent, not body**: Both platforms put their state classes on `leafContent`. Scopes style invalidation to the leaf subtree (~360 elements) instead of the entire document (~3000+). Also prevents multi-controller races.
17. **CSS `calc()` for toolbar positioning (Android)**: `calc(var(--safe-area-inset-top) + var(--view-header-height) + headerToContentGap)` resolves at paint time with live CSS variable values, and the gap itself comes from computed styles, so a mount without layout places the toolbar correctly.
18. **Search row sync (Android)**: Only shown over the spacer, in a leaf with layout. iOS re-syncs SHIFT at once, shown or hidden, with no scroll compensation.
19. **Lift class after geometry (iOS)**: `dynamic-views-full-screen-lift` goes on only after SHIFT and PANE are written, since every lift `var()` is invalid before that.
20. **Leaf-shared lift state (iOS)**: The cover, shield, lift class, SHIFT and PANE belong to the leaf, not the view: adopted on mount, removed only with the leaf's last mounted view.
21. **PANE held while the keyboard is up (iOS)**: The padding carries the keyboard; PANE keeps its last keyboard-free value, and no PANE is written while the keyboard is up before the first one.
22. **Every toggle notes its time**: The controller's `hide()` and `show()`, and a leave without layout, call `noteToggle()`. A reveal that skipped it would let the next step hide the bars again at once.
23. **No hide with the keyboard up**: `rules.step()` refuses it on both platforms.
24. **Nothing measured in a leaf without layout**: A leave while hidden runs no frame, animation or measurement, and the Android search row sync returns there, since every size reads 0.
25. **Mask and leaf state given back only by their hider**: An unmount clears the mask and releases the leaf only while `isActiveHider` holds; a leave clears it. The system bars are released on every unmount, since they hold only what this view's own hide took.
26. **Mask captured before the system bars hide**: The controller's hide calls `mask.capture()` ahead of `systemBars.hide()`, since the navigation hide redefines the variable the split's mask reads.
27. **System bars given back once, by what took them**: `systemBars.show()` and `release()` give back exactly what the last hide took — the navigation or the status bar — and hold nothing after, so a second show, or a show with nothing held, calls neither restore. A navigation hide a show or `release()` drops took nothing and is given nothing back; a restore a hide drops leaves the navigation held.
28. **No native bars over hidden bars**: While the system bars hold Obsidian's navigation, the `navigationObserver` turns Obsidian's own removal of `is-hidden-nav` into a full show; a show, a leave without layout and unmount disconnect it. It starts only once the navigation is held, never for a navigation hide that was dropped.
29. **The image viewer reveals nothing**: A press `isImageViewerOpenPress()` accepts never calls `requestShow()`. While the system bars hold the navigation, it and every press on the open image viewer stop at the document, short of Obsidian's window restore; the document listener comes and goes with the `navigationObserver`.
30. **A drawer opening reveals**: While hidden, the `drawerObserver` turns a sidebar drawer opening into a full show in every mode; a show, a leave without layout and unmount disconnect it.
31. **A view's own scroll is no run**: A full render's scroll restore in either view ends with `noteViewScroll()`, so no restore hides the bars.
32. **Obsidian's navigation calls out of the toggle's task**: The system bars run `hideNavigation()` and `restoreNavigation(true)` two frames after the call, never in the task that swaps the view's own classes; a leave and unmount give back at once instead.
33. **A poster's details tap reveals nothing**: A press on `.image-format-poster.has-poster` never calls `requestShow()` while the container lacks `poster-static`; while the system bars hold the navigation, it stops at the document like the image viewer's presses.
