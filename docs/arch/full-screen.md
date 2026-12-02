---
title: Full screen
description: Spacer + scroll anchoring (Android) and the lift layout (iOS) for hiding and showing bars during scroll, gradient swap mask-image management, direction detection, tap shields, and platform-specific branches.
author: 🤖 Generated with Claude Code
updated: 2026-12-02
---
# Full screen

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md), [`odkb/android-chromium-quirks.md`](https://github.com/churnish/odkb/blob/main/android-chromium-quirks.md)

Hides Obsidian UI bars on downward scroll in Dynamic Views card views on phone. Bar animations match native Obsidian full screen. Android uses an in-flow spacer with `overflow-anchor` for scroll-safe height changes + WAAPI animations. iOS uses the lift layout: the scroller is laid out under the bars at full pane height for the whole mount, and a hide translates the scroller up and its content down by the same amount, so a toggle moves nothing on screen but the bars, never resizes the scroller and never writes `scrollTop`.

For empirical research, rejected approaches, and prototype history, see [full-screen.md](../dev/full-screen.md).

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
| `src/bases/full-screen.ts` | `FullScreenController` class + `createFullScreenController()` factory |
| `src/core/constants.ts` | Tuning constants (`FULL_SCREEN_*`) |
| `styles/_full-screen.scss` | Android: `full-screen-active`, `data-dynamic-views-show`, spacer, overlay, navbar and scrim rules. iOS: the `$ios-lift` block |
| `tests/bases/full-screen-factory.test.ts` | Factory guard tests (missing DOM elements, mount/unmount lifecycle) |
| `tests/bases/full-screen-behavior.test.ts` | Behavior pins driven through DOM events only: scroll rules, tap and band tap reveals, status bar, mask, Android bars, resize, unmount, drop |
| `tests/helpers/full-screen-fixtures.ts` | Shared DOM stand-ins and the Capacitor StatusBar stub, which a test file imports ahead of `full-screen.ts` |

## Debug access

Runtime path to the controller:

```js
leaf.view.controller.view.fullScreen
```

Where `leaf` is any Bases leaf from `app.workspace.iterateAllLeaves()`.

## System overview

On phone, Bases card views have a fixed header, a static toolbar (`.bases-header`), an optional search row, and a fixed navbar. Native Obsidian full screen works in Markdown views but not in Bases views — scrolling a Bases view never toggles the bars. The plugin implements its own scroll-driven bar management.

### Bases vs Markdown constraint

Native `is-hidden-nav` handles header and navbar hide/show for both view types. Bases views additionally lay out two things in flow above the scroller:

1. **Toolbar and search row** — `.bases-header` and `.bases-search-row` are static flex siblings above `.bases-view`
2. **~99px margin-top** — `.view-content` has ~99px `margin-top` compensating for the fixed header

Collapsing them in flow is a layout change that resizes and moves the scroller mid-scroll, which conflicts with momentum scroll. Markdown views do not need it — content reflow is minimal (just header/navbar transform). Each platform keeps that layout change out of the toggle:

| Platform | How the toggle avoids moving the cards |
|---|---|
| **Android** | The collapse happens, and an in-flow spacer inside the scroller absorbs it through `overflow-anchor` |
| **iOS** | Nothing collapses: for the whole mount the toolbar and search row are absolute overlays, and the scroller sits under them at full pane height. A toggle changes only transforms and opacity |

## DOM structure

```
.workspace-leaf-content [data-type='bases']       ← leafContent / classTarget
  .view-header                                    ← tap shield during hide (Android)
  .view-content                                   ← margin-top: ~99px (0 under the iOS lift)
    .bases-header                                 ← toolbar
    .bases-search-row                             ← optional
    .bases-error
    .bases-view                                   ← scrollEl
      .dynamic-views-spacer                       ← Android only (in-flow)
      .dynamic-views-bases-container              ← container
  .dynamic-views-full-screen-cover                ← iOS only, shared by the leaf's views
  .dynamic-views-full-screen-shield               ← iOS only, shared by the leaf's views
```

| Zone | Element | Notes |
|---|---|---|
| **Status bar** | Safe area inset (`--safe-area-inset-top`) | `.app-container` background |
| **Header** | `.view-header` | `position: fixed` on floating-nav phones |
| **Toolbar** | `.bases-header` | Static flex sibling above scroll container; absolute overlay under the iOS lift |
| **Search row** | `.bases-search-row` | Optional, static flex sibling; absolute overlay under the iOS lift |
| **Content** | `.bases-view` | Scroll container; contains `.dynamic-views-bases-container` |
| **Navbar** | `.mobile-navbar` | `position: fixed` at bottom |

"Bars" = header + toolbar + search row + navbar (all elements that hide/show).

Additional cached references (constructor):

| Field | Selector | Purpose |
|---|---|---|
| `workspaceSplitEl` | `.workspace-split.mod-root` | Mask-image gradient swap target |
| `appContainerEl` | `.app-container` | Background inline (ancestor above leaf, Android) |
| `workspaceEl` | `.workspace` | Background inline (ancestor above leaf, Android) |

## State model

### Flags

| Flag | Type | Purpose |
|---|---|---|
| `mounted` | `boolean` | Whether the controller is active |
| `barsHidden` | `boolean` | Whether bars are currently hidden |
| `settled` | `boolean` | Android only: set once a hide's spacer state is in place, reset by `commitSpacerResolve()`. Narrows the adaptive auto-show zone and gates the resize settle re-queue. iOS never sets it |
| `spacerActive` | `boolean` | Whether the Android spacer is in use (persists across hide/show) |
| `totalShiftMeasured` | `boolean` | Short-circuit for `measureTotalShift()` after first valid measurement. `syncLiftGeometry()` sets it on iOS |
| `safeAreaSettling` | `boolean` | True during orientation change debounce — suppresses show/hide decisions |
| `isActiveHider` | `boolean` | Whether this controller instance initiated the hide (prevents cross-controller cleanup). On iOS `showLift()` resets it, so it is true exactly while hidden |
| `programmaticScroll` | `boolean` | Android: blocks the scroll handler while spacer changes move `scrollTop`. iOS never sets it |
| `pendingLayout` | `(() => void) \| null` | Idle work queued for scroll-idle: Android hide settle or show resolve; iOS `settleAfterShow()` |
| `lastFastScrollTime` | `number` | Timestamp of last scroll event with `delta > REVEAL_CANCEL_DELTA` — used by recency check in `onHeaderTap()` |
| `writtenShift`, `writtenPane` | `number` | iOS: last SHIFT and PANE written to the leaf, compared before each write — a write on the leaf restyles every card under it |
| `shieldTimer`, `topZoneTimer` | `number \| null` | iOS hide timers (see [iOS hide](#ios--hidelift)), cleared by `clearLiftTimers()` |

### Key measurements

| Field | Source | Purpose |
|---|---|---|
| `totalShift` | Android: `scrollEl.getBoundingClientRect()` delta with/without `full-screen-active`. iOS: SHIFT from `syncLiftGeometry()` | Android: spacer height. iOS: the expanded auto-show zone, the hide gate and `topZoneTimer` |
| `originalMarginTop` | `getComputedStyle(viewContent).marginTop` | Pre-hide margin-top (~99px) — component of Android's `totalShift` and CSS calc inputs |
| `headerShift` | `viewHeaderEl.offsetHeight` | Header height (~44px) — Android WAAPI transform target |
| `navbarHeight` | `navbarEl.offsetHeight` | Navbar height (~52px) — navbar hide transform on both platforms |
| `headerToContentGap` | `originalMarginTop - headerShift - safeAreaAtMount` | Constant 8px gap between header bottom and viewContent start — used in CSS `calc()` for Android toolbar overlay positioning |
| `lockedScrollHeight` | `scrollEl.offsetHeight` | Android only: locked scroll container height — prevents flex layout from resizing during transitions |
| SHIFT (`--dynamic-views-full-screen-shift`) | iOS: layout bottom of the bars block within the leaf — the search row when shown, else the toolbar — rounded | Scroller `margin-top`, hide translate distance, extra bottom padding |
| PANE (`--dynamic-views-full-screen-pane`) | iOS: `leafContent.clientHeight` | Scroller height in every state; held while the soft keyboard is up |

**Bases view-header zero dimensions**: Unlike Markdown views, Bases `.view-header` children (header-left, title-container, view-actions) are empty and collapse to 0x0. Android's explicit `min-height: calc(safe-area-inset-top + view-header-height)` gives the header tap shield a layout box.

**Search row display:none default**: `.bases-search-row` has `display: none` when search is inactive. `measureTotalShift()` gets `offsetHeight = 0` in the common case, and `syncLiftGeometry()` measures from the toolbar instead.

### State transitions

```
                         mount()
                            │
                            ▼
                    ┌───────────────┐
                    │ BARS VISIBLE  │  barsHidden=false
                    └───────┬───────┘
                            │ scroll down > HIDE_DEAD_ZONE
              ┌─────────────┴─────────────┐
              │ Android                   │ iOS
              ▼                           ▼
     ┌─────────────────┐        ┌───────────────────┐
     │ HIDDEN          │        │ HIDDEN            │  -hidden on leaf
     │ spacer active   │        │ bars sliding      │
     │ settled=true    │        │                   │
     └────────┬────────┘        └─────────┬─────────┘
              │ idle 500ms                │ shieldTimer (300ms)
              ▼                           ▼
     ┌─────────────────┐        ┌───────────────────┐
     │ HIDDEN          │        │ HIDDEN            │  -shielded on leaf
     │ header tap      │        │ shield grown      │
     │ shield          │        │                   │
     └────────┬────────┘        └─────────┬─────────┘
              │ scroll up > SHOW_DEAD_ZONE, tap, or top zone
              ▼                           ▼
     ┌─────────────────┐        ┌───────────────────┐
     │ BARS VISIBLE    │        │ BARS VISIBLE      │  lift stays on
     │ spacer active   │        │                   │
     └────────┬────────┘        └─────────┬─────────┘
              │ scrollTop ≤ 1             │ idle 2000ms
              ▼                           ▼
     commitSpacerResolve()         settleAfterShow()
     → spacer removed              → inline mask cleared
     → full-screen-active
       removed
     → BARS VISIBLE (clean)
```

## Factory function

`createFullScreenController()` is the entry point used by both `grid-view.ts` and `masonry-view.ts`.

```
createFullScreenController(scrollEl, containerEl, plugin, register, isImageViewerDisabled)
  │
  ├── Find .view-content (ancestor of scrollEl)
  ├── Find .mobile-navbar (document query)
  │
  ├── If either missing → return null
  │
  ├── new FullScreenController({scrollEl, container, viewContent, navbarEl}, isImageViewerDisabled)
  │
  ├── If plugin.persistenceManager.getPluginSettings().fullScreen
  │   └── controller.mount()
  │
  ├── register(() => controller.unmount())
  │
  └── return controller
```

**Guards**: Returns `null` if `.view-content` or `.mobile-navbar` is missing (Android FUSE filesystem delays can cause `.mobile-navbar` to be absent at construction time).

## Mount / unmount lifecycle

### Mount

1. **Guard**: Requires `auto-full-screen` body class (Obsidian mobile full-screen setting). Idempotent — no-op if already mounted.
2. **Mount classes**: `dynamic-views-full-screen-enabled` on the container. iOS also adds `dynamic-views-full-screen-mounted` on `leafContent`, which gives `.view-content` `position: relative` for the whole mount — switching `position` on the scroller's parent on every show killed the fling's momentum.
3. **Measure**: Cache `originalMarginTop`, `navbarHeight`, `headerShift`, `headerToContentGap`. Android measures `totalShift` via getBoundingClientRect delta (toggle `full-screen-active` temporarily); iOS measures SHIFT in `syncLiftGeometry()`.
4. **Lock height** (Android): Set inline `height` on `scrollEl` to decouple `clientHeight` from flex layout changes. iOS never locks the height: the lift rules size the scroller themselves.
5. **Scroll-past-end**: Set the `--dynamic-views-scroll-past-end` CSS variable to half the pane height. On iOS it reads the native layout, ahead of `activateLift()`.
6. **Pre-promote** (Android): Add `dynamic-views-navbar-animated` class on navbar (`will-change: transform, opacity`).
7. **Attach listeners**: `scroll` (passive), `touchstart`/`touchend` (passive) on scrollEl, `touchend` (non-passive) on viewHeaderEl, `resize` on window, `drop` on viewHeaderEl (blocks Obsidian's workspace drop handling from opening files when the header tap shield intercepts native drag events). Set up a `ResizeObserver` on the search row: Android calls `syncShowLayoutForSearch()` (coalesced via `searchSyncRafId` rAF), iOS calls `onSearchRowResizeLift()`.
8. **Lift** (iOS): `mountLift()` — see [Lift layout (iOS)](#lift-layout-ios).

### Unmount

1. **Remove listeners**: All event listeners and ResizeObservers.
2. **Cancel timers**: `scrollIdleTimer`, `spacerResolveTimer`, `pendingRevealTimer`, `resizeDebounceTimer`, `resizeVerifyTimer`, the lift timers (`clearLiftTimers()`), pending rAFs.
3. **Restore state**: If `isActiveHider`, Android removes overlays, the spacer cover, `full-screen-active` and the background inlines; both platforms clear the mask-image inline and show the Capacitor status bar. On iOS with the bars shown but a show settle still pending, the mask-image inline is cleared too — `showLift()` leaves the cached gradient inline for that settle.
4. **Leaf classes**: `dynamic-views-full-screen-mounted` goes only when no other mounted view remains in the leaf (a layout switch may mount the next view before this one unmounts). iOS runs `unmountLift()`.
5. **Clean up DOM**: Remove spacer, unlock height, clear `--dynamic-views-scroll-past-end`, clear inline styles on navbar/header.
6. **Cancel WAAPI**: Cancel all running animations.

## Hide path

### Common preamble

`hideBarsUI()` blurs the active element only when it sits inside the header, toolbar or search row: that dismisses the soft keyboard of a search input the hide takes off screen, while a focused card keeps its focus. It also cancels a pending show rAF and a pending Capacitor status bar show rAF (rapid show→hide). Except on an Android re-hide, it cancels animations, clears navbar/header inlines and runs `measureTotalShift()`. Then it hides the Capacitor status bar on both platforms.

### Android — spacer + overflow-anchor

Two cases depending on whether a spacer already exists from a previous hide/show cycle.

#### Case B: first hide (no spacer)

Two-frame approach — spacer expands in frame 1, `overflow-anchor` fires between frames, class applies in frame 2.

```
Frame 1 (synchronous):
  ├── Pin bars at visible position (inline styles)
  ├── Insert spacer at totalShift, unlock scroll height
  └── programmaticScroll = true
                        │
        overflow-anchor fires between frames
        (browser adjusts scrollTop to keep container anchored)
                        │
Frame 2 (rAF):
  ├── Apply full-screen-active + spacer state
  ├── Position overlays (applyShowOverlays, effectiveShift, toolbarBg)
  ├── Background + mask-image inlines
  ├── Hide WAAPI (header + navbar), cancel old show
  └── Clean up overlays, apply spacer cover

Idle (500ms):
  └── settleAndroidSpacerHide() — cancel WAAPI, persist inlines, tap shield, relock
```

#### Case A: re-hide from show mode (spacer already active)

Spacer and `full-screen-active` already in place — no layout change needed. WAAPI-fade bars out.

```
Synchronous:
  └── Swap mask-image, programmaticScroll, read WAAPI "from" values

rAF:
  ├── Hide WAAPI (header + navbar), cancel old show
  └── Clean up overlays, apply spacer cover

Idle (500ms):
  └── settleAndroidSpacerHide()
```

### iOS — `hideLift()`

```
Synchronous (one style recalc):
  ├── Remove -instant, add -hidden on leafContent
  │     header, toolbar, search row, cover → translateY(-SHIFT), opacity 0
  │     scroller → translateY(-SHIFT); container → translateY(+SHIFT)
  │     status bar scrim fades in
  ├── clearLiftTimers(); arm shieldTimer and topZoneTimer
  ├── Navbar inlines: translateY(navbarHeight), opacity 0, pointer-events none
  ├── Mask-image → opaque
  └── pendingLayout = null (drops a pending show settle)
```

- **Nothing on screen moves but the bars**: the scroller rises by SHIFT and its content drops by SHIFT, so the cards stay put and the vacated band shows the content that sat under the bars. The scroller's box does not change, so a coasting list keeps its momentum and its position.
- **No `scrollTop` write**: neither the hide nor the show writes it.
- **CSS transitions**: the bars, cover, scroller and container animate through the lift rules' transitions (transform 300ms, opacity 200ms). Obsidian's own transition on `.mobile-navbar` animates the navbar inlines.
- **`-instant` removed in the same tick**: a toggle landing within two frames of a SHIFT write would otherwise snap the scroller and container while the bars slide.
- **`shieldTimer`**: after `FULL_SCREEN_ANIM_MS`, adds `-shielded` if the bars are still hidden, which grows the shield.
- **`topZoneTimer`**: after `FULL_SCREEN_TOGGLE_COOLDOWN_MS`, shows the bars if they are still hidden, the safe area is not settling and `scrollTop < totalShift`. It mirrors `onScroll`'s auto-show: a reversal that ends inside the top band during the cooldown would otherwise leave the band blank until the next scroll.
- **Hide gate**: `onScroll` refuses an iOS hide while `scrollTop < totalShift` (hidden, the band above the scroller shows the SHIFT px above `scrollTop`, which are empty near the list's top) or before the lift is active.

## Show path

### Android — spacer-based show

```
Synchronous:
  ├── programmaticScroll = true
  ├── Replace tap-shield with inline hidden state (opacity:0 + transform)
  └── Read WAAPI "from" values (fill:forwards still active)

rAF:
  ├── Clear hide state (spacer cover)
  ├── Position overlays (applyShowOverlays, effectiveShift, toolbarBg)
  ├── Restore mask-image gradient
  ├── Show WAAPI: header → cancel old hide → header-show + header-opaque classes → navbar → toolbar/search fade
  └── Deferred: Capacitor status bar show (next rAF)

Idle (500ms):
  ├── If scrollTop ≤ 1 → commitSpacerResolve() (full cleanup)
  └── Else → cancelAnimations() only (spacer persists)
```

### iOS — `showLift()`

```
Synchronous:
  ├── clearLiftTimers()
  ├── Remove -hidden, -shielded, -instant (bars, cover, scroller and container slide back)
  ├── Capacitor status bar show ({ animation: 'FADE' }, as when Obsidian brings its own bars back)
  ├── clearNavbarInlines() — Obsidian's `.mobile-navbar` transition animates the return
  ├── restoreMaskImage() (cached gradient)
  ├── isActiveHider = false
  └── pendingLayout = settleAfterShow, armIdleSettle()

Idle (2000ms):
  └── settleAfterShow() → clearMaskImageInline()
```

- **No bottom gap**: the box is PANE tall in both states, so the slide never uncovers the bottom band.
- **Settle is geometry-free**: the cached gradient restored on show is the rule's own, so removing the inline changes nothing on screen. Left inline, it would override any later change to Obsidian's mask and outlive the view, since `isActiveHider` is already false. It changes no geometry, so it needs no `-instant`.

## Lift layout (iOS)

### Activation

- **`mountLift()`**: adopts the leaf's cover and shield divs, or creates them on `leafContent`. Adopted because a Grid ↔ Masonry switch can mount the next view before the old one unmounts. The shield gets a non-passive `touchend` (`onHeaderTap()`) and a capture `click` listener that eats its own synthesized click, so a reveal tap does nothing but reveal.
- **`activateLift()`**: runs `syncLiftGeometry()`, then adds `dynamic-views-full-screen-lift`. The class goes on only after SHIFT and PANE are written: before that, every `var()` in the lift rules is invalid and the scroller sizes to its content.
- **`viewContentRO`**: a `ResizeObserver` on `.view-content`. Before activation it retries `activateLift()`, covering a mount without layout (a hidden tab, a stale-view rebuild) or with the keyboard up. After activation it re-runs `syncLiftGeometry()`, so rotation writes PANE in the frame the size changes rather than 500ms later.

### Geometry — `syncLiftGeometry()`

- **SHIFT**: `offsetTopWithin(bars, leafContent) + bars.offsetHeight`, rounded, where `bars` is the search row when it has height, else the toolbar. Offset-based, so it reads the same numbers under the hidden transforms and in the native layout.
- **PANE**: `leafContent.clientHeight` — the leaf's own height, because `.view-content` shrinks by its top margin in the native layout.
- **No write**: returns false when the leaf has no layout, Bases hid the toolbar for a query error, or the keyboard is up before any PANE was written (a shortened PANE would count the keyboard twice with the padding; the leaf's resize when the keyboard closes runs it again).
- **Change-only writes**: SHIFT and PANE are compared with `writtenShift` and `writtenPane` first.
- **SHIFT write under `-instant`**: the class turns transitions off on the scroller and container for two frames (`afterTwoFrames()`). Under `-hidden` the transforms would otherwise animate for 300ms while the margin and padding jump, uncovering up to the difference at the screen edge.
- **Side effect**: sets `totalShift = SHIFT` and `totalShiftMeasured`.

### Keyboard

- **`isKeyboardUp()`**: reads `--keyboard-height`, which Obsidian sets on the document element as the soft keyboard opens and clears as it closes.
- **PANE held**: while the keyboard is up, PANE keeps its last keyboard-free value and the scroller's bottom padding and `scroll-padding-bottom` carry the keyboard height instead. Growing the box's height mid-coast pushes the scroll position, and the hide's blur closes the keyboard mid-coast.

### Layout rules

| Element | Every lift state | Hidden (`-hidden`) |
|---|---|---|
| `.view-content` | `margin-top: 0`, `overflow: clip`, `position: relative` (mount class) | — |
| `.view-header` | `translateY(0)`, z-index 30 | `translateY(-SHIFT)`, opacity 0, no pointer events |
| `.bases-header`, `.bases-search-row` | Absolute over the scroller's top band, opaque background, z-index 29 | `translateY(-SHIFT)`, opacity 0, no pointer events |
| Cover | Paints the notch band and the gap above the toolbar (`--dynamic-views-view-top-spacing` tall), z-index 28 | `translateY(-SHIFT)`, opacity 0 |
| `.bases-view` | `flex: none`, `margin-top: SHIFT`, `height: PANE`, bottom padding + SHIFT + keyboard, `overflow-anchor: none` | `translateY(-SHIFT)` |
| `.dynamic-views-bases-container` | `translateY(0)` | `translateY(SHIFT)` |
| `::before` status bar scrim | Opacity 0, z-index 10 | Opacity 1 |
| Shield | Height 0, z-index 31 | Safe area + header height once `-shielded` |
| `.bases-error` | `margin-top: SHIFT` | — |

Why the rules are shaped this way:

- **PANE tall in every state**: while the bars show, the box runs SHIFT past the pane bottom, clipped by `.view-content`. Growing the height from PANE − SHIFT on each hide pushed a coasting list forward by about 0.7 × SHIFT, which growing the padding alone did not. The bottom padding grown by SHIFT keeps the list's end above the screen bottom in both states.
- **Shown `scroll-padding-bottom`**: adds SHIFT, so an `end` reveal does not land in the clipped band below the screen.
- **`overflow: clip`, not `hidden`**: as a scroll container, `.view-content` was itself scrolled by `scrollIntoView` in the overhang, dragging the scroller, toolbar and cover up for good.
- **`will-change` on every animated element**: WebKit keeps no compositing layer for an identity `translateY(0)`, so each slide created and dropped the layers and blanked the screen for a frame.
- **`overflow-anchor: none` on the scroller**: WebKit's scroll anchoring counts the container's running counter-slide as the anchor moving, so any layout mid-slide scrolled the view by the slide's progress. With it off, `scrollerAnchors()` in `src/bases/scroll-pin.ts` is false under the lift, and the views' own corrections run (see [scroll-position.md](scroll-position.md)).
- **Shield grows rather than toggling `pointer-events`**: WebKit's compositor touch routing ignores `pointer-events` changes. Zero height until the hide has settled, so it never blocks a tap on the shown header.
- **Scrim present for the whole lift**: faded by opacity, so no pseudo-element is created or destroyed mid-scroll.
- **`.bases-error` offset**: Obsidian shows it in place of the hidden `.bases-view`, as the first in-flow child of `.view-content`, which would otherwise put it under the cover and the toolbar.

### Search row (iOS)

`onSearchRowResizeLift()` re-runs `syncLiftGeometry()` at once, shown or hidden, and leaves `scrollTop` alone. The cards move by the row's height, uncompensated, as native Bases moves them: iOS drops a `scrollTop` write that accompanies a frame change.

### Unmount — `unmountLift()`

- **Per view**: removes the shield listeners, disconnects `viewContentRO`, removes `-hidden`, `-shielded` and `-instant`.
- **Per leaf**: the lift class, cover, shield, SHIFT and PANE go only with the last mounted view in the leaf (no `.dynamic-views-full-screen-enabled` container left).

## Spacer system (Android)

The spacer is an in-flow `<div>` inserted inside `scrollEl` before the container. Its height changes are absorbed by `overflow-anchor`, which adjusts `scrollTop` to keep the container (the anchor target) at the same visual position. For the card views' own scroll writes and restores, see [scroll-position.md](scroll-position.md).

```
.bases-view (scrollEl)
  ├── .dynamic-views-spacer    ← overflow-anchor: none (excluded from anchor selection)
  └── .dynamic-views-bases-container  ← anchor target
```

### Lifecycle

- **`ensureSpacerChrome()`**: Creates and inserts the spacer div. Idempotent.
- **`clearSpacerChrome()`**: Removes the spacer, resets `spacerActive`.
- **`commitSpacerResolve()`**: Collapses spacer + removes `full-screen-active` in one synchronous block. Spacer removal (content moves up) is canceled by class removal (margin + toolbar restore, scrollEl moves down). Net visual effect: zero.

### Show overlays

During show mode, toolbar and search row are positioned as `position: absolute` overlays on `leafContent` (which gets `position: relative` via `[data-dynamic-views-show]`). They cover the spacer area while fading in via WAAPI.

- **`applyShowOverlays()`**: Adds the `.dynamic-views-show-overlay` CSS class to toolbar/search, which handles static properties (absolute positioning, z-index, pointer-events, padding, etc.) at specificity 0,6,0. Dynamic values — the `top` calc expression using live CSS variables (`--safe-area-inset-top`, `--view-header-height`, `headerToContentGap`) and WAAPI `opacity` fallback — remain inline. Creates `toolbarBgEl` — an opaque backing div (z-index 28) behind toolbar/search to prevent content showing through during the WAAPI opacity fade.
- **`clearShowOverlays()`**: Removes absolute positioning, toolbarBgEl, and the `data-dynamic-views-show` attribute.

### Hide spacer cover

During hide with spacer active, `applyHideSpacerCover()` adds the `.dynamic-views-spacer-cover` CSS class to the spacer, giving it a background color so content below isn't visible through it. The `::before` scrim (on `leafContent`, outside the scroll container) paints above the spacer naturally. `clearHideSpacerCover()` removes the class.

### Spacer resolve

When the user scrolls to `scrollTop ≤ 1` during show mode (spacer active, bars visible), a 50ms timer (`FULL_SCREEN_SPACER_RESOLVE_DELAY_MS`) schedules `commitSpacerResolve()` for full cleanup. This is a visual no-op — the spacer height is already compensated by the margin/toolbar restoration when `full-screen-active` is removed.

### `computeEffectiveShift()`

Returns `{shift, toolbarH, searchH}` — one layout read. `shift = originalMarginTop + toolbarH + searchH`. Callers reuse the component heights to avoid redundant forced layouts (e.g., `syncToolbarBgHeight()` accepts pre-read heights).

## Pixel rounding

### Subpixel gap compensation

`--safe-area-inset-top` is non-integer (e.g., 46.095238px on Pixel 8a), so anything sized against it rounds independently of the scrim and can leave a 1px transparent stripe between the two.

### Obsidian hairline border

`--border-width: 0.5px` resolves to `1/devicePixelRatio` CSS pixels (0.380952px on Pixel 8a, DPR 2.625) = 1 physical pixel. `--tab-outline-width` and `--divider-width` also resolve to 0.5px.

## Tap shield

When bars are hidden, an invisible tap absorber covers the status bar and header band. Tapping this zone reveals bars.

### Setup

| Platform | Absorber | Applied |
|---|---|---|
| **Android** | `.view-header` with the `dynamic-views-tap-shield` class | `settleAndroidSpacerHide()`, from `pendingLayout` on the 500ms scroll idle timer |
| **iOS** | The leaf's `.dynamic-views-full-screen-shield` div, grown by `-shielded` | `shieldTimer`, `FULL_SCREEN_ANIM_MS` after the hide |

### CSS effect (Android)

The class sets `transform: translateY(0) !important` (returns header from off-screen to natural position), `opacity: 0 !important` (invisible), `margin-top: 0 !important` (overrides Obsidian's safe-area margin), `z-index: 30 !important` (above `::before` scrim), and `pointer-events: auto !important`. Specificity: 0,6,0 (beats the 0,5,0 `full-screen-active` hide rules).

On iOS the shield is a separate absolute div at z-index 31, zero height until `-shielded` sets it to the safe area plus header height.

### Hit-testing

Chromium and WebKit hit-test `position: fixed` elements against their pre-transform layout box, not the visual rect. The Android header's layout box covers y=0 through ~90px regardless of any `transform`.

### Header tap handler

`onHeaderTap()` listens for `touchend` (non-passive) on `.view-header` and, on iOS, on the shield. It captures the element the tap landed on (`tapTarget`) up front: `currentTarget` is null once dispatch ends, and an eater armed on the header after a shield tap would swallow the next real header tap. It uses a two-layer momentum guard plus deferred reveal:

1. **`preventDefault()`** — suppresses click synthesis on header children.
2. **Recency check** — if `Date.now() - lastFastScrollTime < FULL_SCREEN_REVEAL_RECENCY_MS` (200ms), the tap is rejected outright. `lastFastScrollTime` is updated in `onScroll()` whenever `delta > FULL_SCREEN_REVEAL_CANCEL_DELTA`. Needed because mobile browsers kill fling momentum on touch contact (`GestureFlingCancel` on Android), zeroing the delta that the deferred timer's scroll-delta check would see. On rejection, registers a `{ capture: true, once: true }` click listener on `tapTarget` to suppress the synthesized click Android WebView fires ~300ms after `touchend` despite `preventDefault()` (see `odkb/android-chromium-quirks.md`).
3. **Deferred timer** — starts a 100ms timer (`FULL_SCREEN_REVEAL_DEFER_MS`). If `onScroll` receives a delta > 3px (`FULL_SCREEN_REVEAL_CANCEL_DELTA`) during that window, the timer is canceled (fast momentum suppresses reveal). If no significant scroll arrives, bars show.
4. **Click-eater** — on successful reveal, registers a one-time capture click listener on `tapTarget` to suppress the synthesized click from the triggering touch.

## Resize handling

Orientation changes require remeasuring the orientation-dependent values: `totalShift`, `originalMarginTop`, `headerShift`, `navbarHeight`, and `lockedScrollHeight` on Android; SHIFT and PANE on iOS.

```
onResize()
  ├── safeAreaSettling = true (suppress scroll decisions)
  ├── Cancel the idle timer
  │     Android: drop pendingLayout (stale values)
  │     iOS: keep pendingLayout (the lift settle reads no geometry)
  ├── Immediate: update headerShift/navbarHeight; Android relocks scrollHeight
  │
  ├── setTimeout 500ms:
  │   ├── safeAreaSettling = false
  │   └── remeasureAfterResize()
  │       ├── iOS: syncLiftGeometry(), armIdleSettle()
  │       └── Android:
  │           ├── Re-measure totalShift via GBR technique (visibility:hidden guard)
  │           ├── Relock scroll height
  │           ├── Re-sync spacer + overlays if active
  │           └── Re-queue canceled settle
  │
  └── setTimeout 2500ms → remeasureAfterResize() (verification pass)
      └── CSS safe area variables can oscillate back after initial settling
```

- **iOS re-arm**: `onResize`'s timer clear dropped any armed settle, and `onScroll` re-arms only once `safeAreaSettling` drops, so a rotation with no scroll after it would otherwise never settle.
- **iOS PANE**: `viewContentRO` already writes it in the frame the size changes; the remeasure is a second pass.
- **Toolbar positioning** (Android) uses CSS `calc()` with live CSS variables, so it needs no JS remeasure during rotation — the expressions resolve at paint time.

## Mask-image gradient swap

Both platforms use a gradient swap on `.workspace-split.mod-root` to avoid destroying the compositor render surface during transitions.

- **Constructor**: Caches Obsidian's mask-image gradient via `getComputedStyle` into `cachedMaskImage`.
- **Hide** (`hideBarsUI`): Sets `OPAQUE_MASK` — a fully-opaque gradient (`linear-gradient(rgb(0,0,0),rgb(0,0,0))`) that produces no visual masking but keeps the render surface allocated.
- **Show** (`restoreMaskImage`): Swaps back to `cachedMaskImage`. Gradient-to-gradient swap — compositor updates the mask texture without recreating the surface. Safe during momentum scroll.
- **Cleanup** (`clearMaskImageInline`): Fully removes the inline properties. Structural compositor change — only safe when not scroll-concurrent. Called from: unmount, iOS show idle (`settleAfterShow()`), `commitSpacerResolve()` (Android), and as fallback inside `restoreMaskImage()` when no cached gradient exists.

Without the gradient swap, removing mask-image (`none` → CSS gradient) destroys and recreates the ~66MB render surface, forcing full subtree rasterization.

## CSS state classes

### On `leafContent` (`[data-type='bases']`)

| Class / Attribute | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `full-screen-active` | Android | First hide rAF | `commitSpacerResolve()` or unmount | Hides header/toolbar/search, collapses margins |
| `data-dynamic-views-show` | Android | `applyShowOverlays()` | `clearShowOverlays()` / `applyHideSpacerCover()` | Containing block for overlays, scrim/gradient CSS |
| `dynamic-views-full-screen-mounted` | iOS | Mount | Unmount of the leaf's last mounted view | `.view-content` `position: relative` |
| `dynamic-views-full-screen-lift` | iOS | `activateLift()`, once SHIFT and PANE are written | `unmountLift()` of the leaf's last mounted view | Scope of every lift rule |
| `dynamic-views-full-screen-hidden` | iOS | `hideLift()` | `showLift()`, `unmountLift()` | Hidden transforms and opacity |
| `dynamic-views-full-screen-shielded` | iOS | `shieldTimer` | `showLift()`, `unmountLift()` | Grows the shield |
| `dynamic-views-full-screen-instant` | iOS | A SHIFT write in `syncLiftGeometry()` | Two frames later, or the next toggle | `transition: none` on the scroller and container |

The iOS lift also writes `--dynamic-views-full-screen-shift` and `--dynamic-views-full-screen-pane` inline on `leafContent`.

### On `.view-header`

| Class | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `dynamic-views-tap-shield` | Android | After hide settle | Before show WAAPI / `clearHeaderInlines()` | Invisible tap absorber at natural position |
| `dynamic-views-header-show` | Android | Show path | `clearBarInlines()` / `clearHeaderInlines()` | `z-index: 30`, `min-height: 0` (collapses tap shield), `pointer-events: auto` |
| `dynamic-views-header-opaque` | Android | Show rAF | `clearHeaderInlines()` | Opaque background through the show slide |

### On `.mobile-navbar`

| Class | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `dynamic-views-navbar-animated` | Android | Mount | Unmount | `will-change: transform, opacity` (layer pre-promotion) |
| `dynamic-views-navbar-hidden` | Android | Hide rAF | `clearNavbarInlines()` | `pointer-events: none` |

On iOS the navbar takes inline `transform`, `opacity` and `pointer-events` in `hideLift()`, cleared by `clearNavbarInlines()` in `showLift()`.

### On `.bases-header` and `.bases-search-row`

| Class | Platform | When applied | When removed | Effect |
|---|---|---|---|---|
| `dynamic-views-show-overlay` | Android | `applyShowOverlays()` | `clearBarInlines()` | Static overlay properties: absolute positioning, z-index 29, pointer-events, padding, border reset (specificity 0,6,0) |

### On `.dynamic-views-spacer`

| Class | When applied | When removed | Effect |
|---|---|---|---|
| `dynamic-views-spacer-cover` | `applyHideSpacerCover()` | `clearHideSpacerCover()` | Opaque background to prevent content showing through spacer during hide |

### On `.dynamic-views-bases-container`

| Class | When applied | When removed | Effect |
|---|---|---|---|
| `dynamic-views-full-screen-enabled` | Mount | Unmount | Marks a mounted controller; the leaf-shared state is removed only when no container in the leaf carries it |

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
28  toolbarBgEl (opaque backing during show)   28  cover
29  toolbar/search overlays (show)             29  toolbar, search row
30  header during show animation / tap shield  30  header
                                               31  shield
```

## Direction detection

### Temporal-spatial hybrid algorithm

1. **Compute** `delta = currentScrollTop - previousScrollTop`
2. **Direction change**: If delta reverses, reset `accumulatedDelta = 0`, record `directionChangeTime`
3. **Accumulate**: `accumulatedDelta += delta`
4. **Check thresholds**: Hide if `accumulatedDelta > HIDE_DEAD_ZONE`, show if `accumulatedDelta < -SHOW_DEAD_ZONE`

### Constants

| Constant | Value | Purpose |
|---|---|---|
| `FULL_SCREEN_HIDE_DEAD_ZONE` | 30px | Accumulated downward delta to trigger hide |
| `FULL_SCREEN_SHOW_DEAD_ZONE` | 20px | Accumulated upward delta to trigger show |
| `FULL_SCREEN_SHOW_SUSTAIN_MS` | 80ms | Minimum sustained direction before toggling (iOS) |
| `FULL_SCREEN_TOP_ZONE` | 50px | Auto-show zone near top (expands to `totalShift` while hidden and scrolling up — on Android only while unsettled) |
| `FULL_SCREEN_TOGGLE_COOLDOWN_MS` | 300ms | Minimum interval between transitions; also the iOS `topZoneTimer` delay |
| `FULL_SCREEN_SCROLL_IDLE_MS` | 2000ms | iOS idle settle debounce (`settleAfterShow()`) |
| `FULL_SCREEN_SCROLL_IDLE_ANDROID_MS` | 500ms | Android settle debounce |
| `FULL_SCREEN_ANIM_MS` | 300ms | Header/navbar slide + toolbar/search fade duration; also the iOS `shieldTimer` delay. The lift's transform transitions match it |
| `FULL_SCREEN_FADE_MS` | 200ms | Header/navbar opacity fade duration. The lift's opacity transitions match it |
| `FULL_SCREEN_SPACER_RESOLVE_DELAY_MS` | 50ms | Spacer resolve timer at top |
| `FULL_SCREEN_REVEAL_DEFER_MS` | 100ms | Header-tap deferred reveal window |
| `FULL_SCREEN_REVEAL_CANCEL_DELTA` | 3px | Per-event scroll delta to cancel reveal |
| `FULL_SCREEN_REVEAL_RECENCY_MS` | 200ms | Pre-tap momentum detection window — if last fast scroll event within this window, header tap is rejected |
| `FULL_SCREEN_TAP_MAX_DISTANCE` | 10px | Max movement for tap detection |
| `FULL_SCREEN_TAP_MAX_DURATION_MS` | 300ms | Max duration for tap detection |

### Sustain gate

Prevents false triggers from deceleration bounce (brief delta reversals at fling end). Applied to both hide and show on iOS. Skipped on Android — Chromium fling decelerates monotonically.

### Adaptive auto-show zone

When bars are hidden and the user scrolls upward, the auto-show zone expands from `FULL_SCREEN_TOP_ZONE` (50px) to `totalShift` (~150px). The expansion only activates during upward scroll to avoid hide-then-auto-show cycling.

| Platform | When it expands | Why |
|---|---|---|
| **Android** | Hidden, unsettled, scrolling up | Keeps the spacer gap from becoming visible |
| **iOS** | Hidden, scrolling up (no settled state) | Hidden, the band above the scroller shows the `totalShift` px above `scrollTop`, which empties as the list nears its top |

### Cooldown accumulator reset

During the 300ms cooldown, `accumulatedDelta` resets to 0 on every scroll event. Layout-induced deltas and deceleration bounce would otherwise trigger the opposite transition immediately. The cooldown is checked before the auto-show: on short views, the Android spacer-based hide can adjust `scrollTop` to 0, which would trigger auto-show on the very next event.

## Tap-to-reveal

When bars are hidden, tapping the scroll area reveals them. The `onTouchEnd` handler detects taps (< 10px movement, < 300ms duration) and decides whether to show bars.

### Exemptions

| Target | Selector | Reason |
|---|---|---|
| **Group heading** | `.bases-group-heading` | Triggers fold/unfold |
| **Cover image** | `.card-cover` | Opens image viewer |
| **Thumbnail** | `.card-thumbnail` | Opens image viewer |
| **Poster card with image** | `.image-format-poster.has-poster` | Toggles poster-revealed |

Cover/thumbnail exemption has one exception: if image viewer is disabled AND open action is "press on title", the image tap is non-interactive, so bars reveal.

### Reveal conditions

After exemptions, bars show when:

- **Tap outside a card** — `!target.closest('.card')`
- **Open-on-title mode, non-title tap** — card body is non-interactive, so tap reveals bars. Title link taps (`.card-title a`) are exempt.

In open-on-card mode, card body taps do not reveal bars.

### `lastToggleTime` on all reveal paths

`onTouchEnd`, `onHeaderTap` and the iOS `topZoneTimer` must set `lastToggleTime = Date.now()` before calling `showBarsUI()`. Without it, the next scroll event fires without cooldown and immediately re-hides bars, causing flicker.

## WAAPI animation system (Android)

iOS animates the bars with CSS transitions in the lift rules, not WAAPI.

### Options

| Constant | Duration | Easing | Targets |
|---|---|---|---|
| `HEADER_SLIDE_OPTS` | 300ms | ease-in-out | Header transform |
| `NAVBAR_SLIDE_OPTS` | 300ms | ease-out | Navbar transform |
| `BAR_FADE_OPTS` | 200ms | ease-in-out | Header/navbar opacity |
| `UI_FADE_OPTS` | 300ms | ease-in-out | Toolbar/search opacity |

All use `fill: 'forwards'` to hold the final frame until canceled.

### Composite priority ordering

Show WAAPI animations are started BEFORE canceling old hide animations. Later-created animations have higher composite priority per WAAPI section 4.6 — canceling hide first would snap elements visible for one frame before show starts. The same pattern is used for re-hide from show mode (Case A).

### Android CSS cascade constraint

WAAPI animation effects are lower in the cascade than `!important` author declarations. Android header/navbar `transform` and `opacity` must NOT be in CSS `!important` rules — they are controlled entirely via WAAPI and inline styles.

### `fill:forwards` vs CSS opacity on Android WebView

When CSS sets `opacity: 0` (non-`!important`) with `will-change: opacity`, WAAPI `fill: forwards` holding `opacity: 1` is unreliable after animation completion — compositor may collapse back to CSS value. Two competing WAAPs resolve reliably via composite ordering (newer wins, WAAPI section 4.6). Rule: always ensure WAAPI exists on both hide and show paths for elements with CSS opacity rules.

## Height locking (Android)

Scroll container height is locked via inline `style.height` to prevent `clientHeight` from changing during `full-screen-active`. Without locking, flex layout changes (margin removal, toolbar collapse) resize the scroll container, causing the scroll indicator to teleport. iOS never locks the height: the lift rules give the scroller `flex: none` and `height: PANE`.

### Unlock-measure-relock pattern

1. **Unlock**: Remove inline `height`
2. **Mutate**: Collapse the spacer and remove `full-screen-active` (`commitSpacerResolve()`)
3. **Measure**: Read `offsetHeight` (browser's authoritative flex-calculated value) in the next rAF
4. **Relock**: Set inline `height` to the measured value

The hide settle and `remeasureAfterResize()` also relock from a fresh `offsetHeight`.

### `flex: 1` override behavior

The locked `height` does not truly constrain the scroll container because `.bases-view` has `flex: 1`. The inline `height` acts as a `flex-basis` hint. True locking with `flex: 0 0 auto` was rejected — it creates a visible gap at the bottom.

### Android height lock persistence

On Android, the height lock is NOT unlocked during show idle. Unlocking triggers scroll layer raster invalidation that flashes on Chrome/146. The stale height lock persists until the next hide cycle or unmount.

## Background inlines (Android)

Three elements above the leaf (`body`, `.app-container`, `.workspace`) receive inline `background-color` via `applyBackgroundInlines()` in the first hide — the leaf-scoped `full-screen-active` class cannot reach these ancestors. Uses `var(--dynamic-views-background-primary)`. Cleared by `clearBackgroundInlines()`.

## Platform branches

### iOS

- **Lift layout**: active for the whole mount; a toggle swaps classes on the leaf and the bars, cover, scroller and container animate through CSS transitions.
- **No `scrollTop` writes**: the hide, the show and a search row change all leave `scrollTop` alone. iOS drops a `scrollTop` write that accompanies a frame change.
- **No height lock**: the lift rules size the scroller.
- **Idle settle**: 2000ms, after a show only. It clears the inline mask and changes no geometry.
- **Sustain gate**: 80ms on both directions.
- **Hide gate**: no hide while `scrollTop < totalShift` or before the lift is active.
- **Mask-image**: `restoreMaskImage()` synchronous in show. `clearMaskImageInline()` at show idle or unmount.
- **Status bar**: `StatusBar.show()` takes `{ animation: 'FADE' }`, so the status bar fades back as it does when Obsidian brings its own bars back.

### Android

- **Spacer-based hide/show**: `overflow-anchor` absorbs height changes. No `scrollTop` write in the show path.
- **WAAPI animations**: `element.animate()` gets better compositor scheduling on the single-threaded WebView compositor than CSS transitions.
- **Show overlay class**: `applyShowOverlays()` adds `.dynamic-views-show-overlay` (static properties) and sets inline `top` calc expressions (dynamic values). The class uses specificity 0,6,0 to beat `full-screen-active` hide rules at 0,5,0 without `!important`.
- **`data-dynamic-views-show` attribute**: Set on `leafContent` for `::before`/`::after` pseudo CSS rules. Attribute selectors only recalc matching pseudos, not descendants. Chromium decomposes each selector into invalidation sets by feature (classes, attributes, IDs). When `data-dynamic-views-show` changes on leafContent, only selectors containing `[data-dynamic-views-show]` trigger recalc (2 pseudo rules). No descendant combinator uses it, so zero descendant invalidation. Fundamentally different from custom properties (inheritance propagation) and body class changes (hundreds of selectors).
- **Settle delay**: 500ms. Must exceed `FULL_SCREEN_ANIM_MS` (300ms) so WAAPI finishes before idle fires.
- **Sustain gate**: Skipped. Chromium fling decelerates monotonically.
- **Single-rAF**: Chromium does not collapse transitions in passive listeners.
- **`scrollTop` kills flings**: Any `scrollTop` write during an active Chromium compositor fling cancels it. Writes during active touch are safe.
- **`programmaticScroll` deadlock**: The flag blocks ALL scroll events. If not cleared via rAF, the idle timer never fires and `pendingLayout` never runs.

### WebView compositor limitation

Android WebView uses a single-threaded (synchronous) compositor — the impl thread and UI thread share the same thread. CSS transitions during active scroll compete with scroll processing for the same thread, causing 30-55ms frame gaps. WAAPI gets better scheduling but does not fully eliminate contention.

## Invariants

1. **No `scrollTop` write (iOS)**: The lift never writes `scrollTop` — not on a hide, a show, a settle or a search row change.
2. **Constant scroller box (iOS)**: The scroller's `margin-top` (SHIFT), `height` (PANE) and padding never change on a toggle. A hide only translates the scroller by −SHIFT and the container by +SHIFT, in one recalc. Resizing the box mid-coast pushes the scroll position.
3. **Spacer anchor exclusion (Android)**: The spacer has `overflow-anchor: none` so the container is the anchor target. Without this, `overflow-anchor` would select the spacer itself, producing no scroll compensation.
4. **Cooldown accumulator reset**: `accumulatedDelta` must be reset to 0 on every scroll event during cooldown.
5. **Height lock lifecycle (Android)**: Lock at mount; relock at hide settle and after `commitSpacerResolve()`. The lock persists through show — only unlocked at the next first hide, `commitSpacerResolve()`, or unmount. iOS never locks.
6. **Programmatic scroll guard (Android)**: Flag MUST be cleared in the next rAF — blocking longer prevents the idle timer from firing `pendingLayout`.
7. **Instant layout only**: Layout mutations during scroll must not transition. Android's hide rules use `transition: none`. On iOS only a SHIFT write changes layout, and it runs under `-instant`; a toggle removes `-instant` in the same tick it swaps `-hidden`.
8. **`measureTotalShift()` before hide (Android)**: Mount-time `getBoundingClientRect` may return 0 if CSS selectors don't match at construction time. Short-circuits via `totalShiftMeasured` flag. Note: mount uses GBR delta (class toggle), `measureTotalShift()` uses component sum (`originalMarginTop + toolbarH + searchH`) — these can diverge if search row visibility changes between mount and first hide. On iOS `syncLiftGeometry()` sets the flag, so `measureTotalShift()` is a no-op.
9. **Android: no direct class removal on show**: `classList.remove('full-screen-active')` without restoring bars first causes a white flash. Always use `applyShowOverlays()` first. Class removal only happens at `commitSpacerResolve()`.
10. **Android: no `!important` transform/opacity in CSS**: WAAPI effects are lower in the cascade than `!important` rules.
11. **WAAPI cancel ordering**: Start new animations BEFORE canceling old ones (WAAPI section 4.6 composite priority). Exception: none — this applies to all hide→show and show→hide transitions.
12. **Spacer lifecycle (Android)**: Spacer persists across hide/show cycles. Only resolved at `commitSpacerResolve()` (scrollTop ≤ 1 at idle) or unmount. Spacer removal + class removal must be synchronous — their visual effects cancel to net zero.
13. **`restoreMaskImage()` in show path**: Runs in show rAF (Android) or synchronously (iOS). Deferring to idle violates UX requirement 3 (atomic bar transitions).
14. **`data-dynamic-views-show` selectors must terminate on pseudos**: Selectors using this attribute on `leafContent` MUST terminate on `::before`/`::after`. If they match real descendants, the attribute change triggers subtree-wide style recalc.
15. **Tap shield cleared before show WAAPI (Android)**: The class's `transform: translateY(0)` would be read as the animation start, producing a fade-only transition with no slide.
16. **State on leafContent, not body**: Both platforms put their state classes on `leafContent`. Scopes style invalidation to the leaf subtree (~360 elements) instead of the entire document (~3000+). Also prevents multi-controller races.
17. **CSS `calc()` for toolbar positioning (Android)**: Uses `calc(var(--safe-area-inset-top) + var(--view-header-height) + headerToContentGap)` — resolves at paint time with live CSS variable values. Eliminates JS/CSS mismatch during Android orientation changes where `env(safe-area-inset-top)` oscillates.
18. **Search row ResizeObserver**: Android: `syncShowLayoutForSearch()` re-syncs the spacer height and toolbarBg during active show mode, setting `programmaticScroll` synchronously and coalescing the write into one rAF. iOS: `onSearchRowResizeLift()` re-syncs SHIFT at once, shown or hidden, with no scroll compensation.
19. **Lift class after geometry (iOS)**: `dynamic-views-full-screen-lift` goes on only after SHIFT and PANE are written, since every lift `var()` is invalid before that.
20. **Leaf-shared lift state (iOS)**: The cover, shield, lift class, SHIFT and PANE belong to the leaf, not the view: adopted on mount, removed only with the leaf's last mounted view.
21. **PANE held while the keyboard is up (iOS)**: The padding carries the keyboard; PANE keeps its last keyboard-free value, and no PANE is written while the keyboard is up before the first one.
