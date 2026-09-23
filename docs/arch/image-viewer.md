---
title: Image viewer
description: Full screen image viewer architecture — gesture systems (hand-rolled desktop wheel/pointer, native mobile touch), keyboard handler map, arrow and swipe navigation, touch gating, the open/close animation, the three-stage close, cleanup lifecycle, and invariants.
author: 🤖 Generated with Claude Code
updated: 2026-09-23
---
# Image viewer

See also: [`odkb/electron-popout-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-popout-quirks.md)

`src/core/image-viewer.ts` implements a full screen zoom/pan image viewer overlay with two gesture backends and platform-aware keyboard handling. Its public surface is five functions; everything else, including the `CloneElement` expando type, is private.

| Export | Role |
|---|---|
| `handleImageViewerTrigger()` | Entry point for card image clicks |
| `setViewerImageSet()` | Registers a card's `PreloadState` at render time — its live `imageUrls` is the navigable image set |
| `cleanupAllViewers()` | Force teardown on view destruction |
| `closeAllViewers()` | Closes every open viewer, wherever its owning view lives |
| `hasOpenViewer()` | O(1) "is any viewer open" test, for hot keyboard paths |

## Design principle: native parity takes priority

**When plugin behaviour and Obsidian's native lightbox disagree, match native.** This outranks arguments from taste, convention, or platform guidelines. If native's choice looks wrong, reproduce it anyway and record the reasoning — do not "fix" it.

Two consequences worth stating outright:

- **Verify native before claiming it.** Native's behaviour is frequently not where you expect: the drag cursor is a body class set from JS, not a rule in the lightbox CSS block; the titlebar name comes from `img.alt` for wikilink embeds rather than URL derivation; the close button's hover lightens via svg opacity while its colour stays fixed. Several claims in this session were wrong on first inspection because only one likely location was searched. Read the extracted renderer, and measure at runtime where possible.
- **Reproduce native's asymmetries too.** The close button is touch-sized and gets a raised backing plate on `.is-phone` only, while the titlebar reserves `--touch-size-m` of height across all of `.is-mobile` — so on tablets the titlebar reserves space the button never fills. That is native's inconsistency and it is mirrored deliberately. An earlier change extended the touch target to `.is-mobile` on accessibility grounds and was reverted under this principle.

Genuine divergences are limited to things native has no equivalent for — the plugin's Style Settings toggles. Each is noted where it appears below.

## The single mount

**There is one display mode: full screen, on every platform.** The clone carries `.is-zoomed`, is appended to `body`, and is `position: fixed` over the whole window.

A second, pane-constrained mode existed until it was removed. It mounted the clone inside the owning `.workspace-leaf` at `position: absolute` with a ResizeObserver tracking the tab header inset, and brought a leaf-activity keyboard guard, a leaf-scoped keyboard-nav block, its own theme-coloured chrome, a 90% size cap and the vault drag-out feature with it. Obsidian has no in-pane lightbox, so removing it closed a divergence rather than dropping parity — do not reintroduce any half of it piecemeal.

The backdrop uses `--lightbox-background` (Obsidian's native lightbox variable, wrapped as `--dynamic-views-lightbox-background`) at 0.9 alpha, matching the native lightbox in both themes. The native lightbox class itself is not exported from the `obsidian` module, so it cannot be used directly (see [#419](https://github.com/churnish/dynamic-views/issues/419)).

The backdrop paints on a **child element**, not on the clone — see [Overlay chrome](#overlay-chrome).

Modals need no special handling, matching native — nothing in the renderer couples the lightbox to the modal system. Obsidian's `.modal-container` reads `z-index: var(--layer-modal)`, the same variable the viewer reads, and is appended to `body` afterwards, so it stacks on top by DOM order and the viewer stays open behind it. Keyboard precedence is handled separately, by the keymap scope — see [Keyboard handlers](#keyboard-handlers).

The overlay also opts out of the browser's default touch behaviours wholesale (`touch-action: none`, matching native's `.lightbox-media`). See [Touch](#touch).

## Overlay chrome

The clone carries three chrome elements, all absolutely positioned against it (the clone's `contain: strict` gives it layout containment, making it their containing block):

```
.dynamic-views-image-embed.is-zoomed
├── img
├── .dynamic-views-viewer-backdrop        ← z-index: -1, pointer-events: none
├── .dynamic-views-viewer-titlebar        ← pointer-events: none
│   └── .dynamic-views-viewer-titlebar-text
└── .dynamic-views-viewer-close           ← setIcon(el, 'x')
```

**The dim is painted by the backdrop element, never by the clone.** The open and close animations fade it while transforming the image at the same time, which a background on the clone could not express — one element, one opacity. Three consequences:

- `pointer-events: none` is mandatory. `onOverlayClick` dismisses only when `e.target === cloneEl`, so a hit-testable backdrop would silently kill backdrop dismissal.
- DOM order is irrelevant. The clone's `contain: strict` makes it a stacking context, and `z-index: -1` paints the backdrop below the statically positioned `img` wherever it sits among the children — it is appended, like the other chrome.
- The `transition: background` that smooths theme changes moved with the background. Left on the clone it would style nothing.

The titlebar and close button replicate Obsidian's native lightbox declarations (`.lightbox-titlebar`, `.modal-close-button` + `.clickable-icon` + `.mod-raised`) rather than reusing those class names. Obsidian's internal class names carry no compatibility guarantee — the lightbox itself is not part of the plugin API (see [#419](https://github.com/churnish/dynamic-views/issues/419)) — so borrowing them would couple the viewer's appearance to private implementation detail. Theme customization still reaches these elements through the wrapped `--lightbox-titlebar-color` / `--lightbox-titlebar-display` variables, which is the supported surface.

The titlebar name resolves as `img.title || img.alt || getImageDisplayName(src)` — the same chain the native lightbox uses, verified against Obsidian 1.13.5. It must be computed **before** `getCachedBlobUrl()` swaps external `src` values for `blob:` URLs, which have no usable basename.

Card images always carry `alt=""`, so in practice the name is the basename of the URL's decoded path, query string stripped — matching native for external images (`…/300` → `300`, `…demo.png?cachebust=99` → `demo.png`). Native shows a vault-relative path for `![[wikilink]]` embeds only because Obsidian sets `alt` to the link text there; that is the `alt` branch, not URL derivation.

The file name always shows, as in native; visibility is governed solely by the wrapped `--lightbox-titlebar-display` variable, which themes can still override. The titlebar fades out while the image is zoomed, matching native — keyed to `.is-pannable`, which both gesture backends maintain.

The close button needs no interaction guards: `onOverlayClick` only fires when `e.target === cloneEl`, and `setupTouchInterceptAll` intercepts `touchmove` only without calling `preventDefault()`.

## Image sizing

The viewer image matches the native lightbox exactly: `max-width/max-height: 100%` of the overlay, `padding: var(--size-4-2)` with `box-sizing: border-box`, and `width/height: auto` so images smaller than the overlay stay at natural size rather than upscaling. Measured against native at a 1100×800 viewport, an 800×600 image renders at 816×616 border-box in both.

There is no percentage cap anywhere. An earlier `90vh`/`90vw` desktop cap made large images visibly smaller than native and was removed, along with the `max-width`/`max-height` transition that existed only for the deleted maximize mode.

## Dismissal

Five paths close the viewer: the `x` button, a press on the backdrop, Escape or Space on every platform, and — in the mobile gesture backend — drag-down dismiss and pinch-to-close. **Pressing the image itself never dismisses** — `onOverlayClick` requires `e.target === cloneEl`, so image targets fall through. This matches the native lightbox, whose media-container click handler closes only when the target is not an `HTMLImageElement`. There is no longer a `dynamic-views-image-viewer-disable-dismiss-on-press` Style Setting; it existed solely to suppress image-press dismissal and became a no-op.

## Open and close animation

The image grows out of the source card's rect on open and shrinks back into it on close, while the backdrop and titlebar cross-fade. 200ms, `cubic-bezier(0.4, 0, 0.22, 1)` — both read off the native lightbox's own `animate()` calls.

Two things native does **not** do, and neither does this: it does not skip mobile, and it does not consult `prefers-reduced-motion`.

### Geometry

**One helper computes the card-side pose, and both directions call it.** `computeViewerFlipPose(embedEl, imgEl, win)` returns a `{ transform, clipPath }` pair — the pose the image grows out of on open and shrinks back into on close — or `null` when the geometry is unusable, which sends each caller to its own no-animation path.

That sharing is the fix, not an incidental tidy-up. Native uses `Math.max` on open and `Math.min` on close, and the asymmetry is invisible there because its source is an unclipped `<img>` in a note, where the element box and the rendered-image box are the same rect and both calls return the same number. A card image is `object-fit`-ed, so the two diverge. Ported verbatim, one measured card opened at `scale(0.2172)` and closed at `scale(0.1456)` — it grew out of one pose and shrank into a different, 33%-smaller one, reading as the image collapsing into a small box hovering over the card and then popping out of existence.

| Quantity | Value |
|---|---|
| Source rect `src` | The **card image's** rect, not the embed's. The embed is what was clicked; the image is what the animation has to land on |
| Rendered box | `k = min(cw / naturalW, ch / naturalH)`, then `naturalW × k` by `naturalH × k`, where `cw`/`ch` are `imgEl.offsetWidth`/`offsetHeight` minus `2 × paddingLeft`. The viewer image is `object-fit: contain` inside a padded `box-sizing: border-box` box, so neither its rect nor its content box is reliably the box its pixels occupy |
| Scale `s` | `min(src.w / shownW, src.h / shownH)` when the **card image's** own `object-fit` is `contain`, `max(...)` otherwise. The same expression at both ends |
| Offset | `src` centre minus `imgEl` rect centre, on each axis |
| Clip | `inset(insetY px insetX px)`, with `insetX = max(0, (offsetWidth − src.w / s) / 2)` and the same for Y |

Cards crop by default — `.card-thumbnail img` and `.card-cover img` are `object-fit: cover` until the container's `.image-fit-contain` class flips them (`styles/card/_previews.scss`, `styles/card/_cover-elements.scss`) — so `cover` is the common branch, not the exception.

`null` comes back when the card image is missing or zero-size, when `naturalWidth`/`naturalHeight` is 0 (never decoded), or when `k` or `s` is non-finite or non-positive. A degenerate value would otherwise land in a transform string, where a `NaN` invalidates the whole declaration and the write silently no-ops.

#### The clip is what makes a cropped card land correctly

Scale alone lands the whole letterboxed image on a card that shows only a crop of it. `clip-path` closes the gap: it resolves against the **border box** and **scales with the transform** — verified empirically, a 40px inset on a 200px element at `scale(0.5)` paints as a 20px screen inset. So the inset is written in untransformed pixels, and dividing the card's rect by the scale gives the window that lands exactly on it.

**One formula serves both fits — do not branch here.** On a 605×900 element with 8px padding, rendering 589×884, against a 128×128 card:

| Card fit | `s` | insetX | insetY | Result |
|---|---|---|---|---|
| `contain` | 0.1448 | 0 | 8 | Exactly the padding, which should never show |
| `cover` | 0.2172 | 8 | 155.5 | A 589×589 window scaling to the card's 128×128 crop |

**Known limitation**: splitting the inset evenly assumes `object-position: center`, which the stylesheet sets for every card image today. A non-centred crop would need the inset distributed by that position instead of halved.

The transform is written as `translate(dx px, dy px) scale(s)` and the clip as `inset(…)`, both on the image, and both animate to (open) or from (close) the identity pose — `translate(0px, 0px) scale(1)` and `inset(0px)`, held together in the `VIEWER_FLIP_IDENTITY` constant.

### Mechanism

**WAAPI, `fill: 'none'`, never `fill: 'forwards'`.** A forwards fill outranks inline style permanently, which would override every transform the gesture backends write for the rest of the viewer's life.

`fill: 'none'` means the animation stops holding its end value the instant it ends, so **the underlying inline style is always made to equal the animation's end value** — for `clip-path` as well as `transform`, since the two are animated in a single call and revert together. The open clears both properties right after starting (its end state is the identity pose); the close writes both end values right after starting. Either way the revert is invisible whenever it happens, including when the fallback timer completes the open rather than `onfinish` — the open's finish handler clears both properties too.

Clearing goes through `imgEl.style.removeProperty('clip-path')`, not an assignment: `el.style.x = ''` trips `obsidianmd/no-static-styles-assignment` in this repo.

Completion is `animation.onfinish` **plus a `setTimeout` at duration + 50ms**, with an idempotent handler. `animation.finished` is unusable: the promise **rejects with `AbortError` on `cancel()`**, and every pre-empt, second close and `cleanupAllViewers` cancels — each would surface an unhandled rejection. `onfinish` does not fire on cancel either, which is why the cancel paths tear down explicitly rather than leaning on the timer.

### Open

The hidden state is applied **at clone-build time**, synchronously, not after load — applying it after load would leave the backdrop fully opaque for the whole load window and then jump. The image gets `.dynamic-views-viewer-measuring` (written as `.is-zoomed img.dynamic-views-viewer-measuring`, (0,3,1), to beat `.is-zoomed img { opacity: 1 }`); the backdrop and titlebar get `.dynamic-views-viewer-hidden`. No inline opacity anywhere.

`runOpen` is one-shot, with the flag set as its first statement, before any bail: `{ once: true }` removes only the listener that fired, so after an `error` the `load` listener survives, and a later navigation load would otherwise replay the open against a stale source rect.

It bails **on the clone first, then on the embed**. The embed outlives the viewer in every close, so checking only the embed lets a dead clone through. The clone test is repeated as the first statement of the inner rAF, since a close can land between the measurement and the frame that starts the animations.

All three hidden states are cleared **in that rAF, not on finish** — under `fill: 'none'` the backdrop and titlebar would otherwise revert and vanish 200ms after every open. The fades use explicit `0 → 1` keyframes, which also sidestep the titlebar's own `transition: opacity`.

**The `error` listener is not optional.** Hidden states are applied at clone-build time, so a first image that fails to load with nothing to clear them leaves the backdrop, titlebar and image all invisible while the clone still hit-tests and its pushed `Scope` still swallows every key — the user clicks, sees nothing, and lands on an invisible layer. `no-valid-images` does not cover it: that fires only for all-broken cards, and indices 1+ are validated on hover or touch, so a first image can still fail here. The bail sets the one-shot flag, clears all three hidden states, and calls `ensureGestures()`.

### Scheduling

`complete && naturalWidth > 0` schedules immediately — a `cloneNode` of an already-decoded card image is complete, which is the common case — otherwise the schedule waits for `load`. **`complete` with no pixels takes the bail instead of the wait**: the card's image had already failed when the clone was taken, so neither `load` nor `error` will fire again and a listener would never reveal it.

Desktop then needs a single `requestAnimationFrame`. **Mobile defers until the visual viewport settles**: `resize` on both the owner window and `visualViewport`, each resize re-arming a 100ms timer, plus a 700ms backstop. The first to fire removes every listener, clears every timer, and runs one rAF.

### Tearing the deferred machinery down

The open path arms five deferred triggers: the `load` listener, the `error` listener, the mobile settle timer and its backstop, and a rAF (the scheduler's, then `runOpen`'s own). **An `AbortController` alone is not enough** — `signal` detaches listeners, but clears no `setTimeout` and cancels no `requestAnimationFrame`.

All of it is composed into the clone's `viewerCleanupFns` entry — composed, never overwritten; that entry also holds the gesture cleanup, the mobile swipe abort and the `contextmenu` removal. Stage 1 of the close runs it, and `openImageViewer`'s setup `catch` already invokes it. Closing during the mobile settle window without it leaves the 700ms backstop live, which then measures a removed clone and attaches wheel/pointer/touch listeners to it.

### Gesture attachment is deferred

`setupImageViewerGestures()` still runs synchronously; its `autoAttach` parameter suppresses the internal attach, and `ensureGestures()` is called from the open's finish handler and from every bail. A gesture writes `imgEl.style.transform`, which a running animation outranks — an early write would be swallowed and then jump into effect the moment the animation ended. Double-attach is already prevented by the existing `desktopAttached`/`mobileTouchHandler` sentinel inside `ensureGestures`.

### Close skip conditions

Native animates the close only when it can land on the element it grew from. The animation is skipped, and the viewer destroyed instantly, when any of these hold:

| Condition | Why |
|---|---|
| `animate === false` | Caller replaces the view in its next statement (see [Close behavior](#close-behavior)) |
| Source embed missing or disconnected | Nothing to land on |
| `computeViewerFlipPose` returns `null` | Unusable geometry — a zero-size or missing card image, an undecoded viewer image. The zero-size test lives here rather than on the embed's rect, since the embed is not the box being animated to |
| A close is already in flight on this clone | The second call finishes the first one's teardown instead |
| Navigated away from the opening image | The card is not showing this image |
| Still zoomed (`.is-pannable`) | Native requires zoom exactly 1 |
| An open animation is still in flight | |
| The image still carries the measuring class | The open never ran, so there is no state to animate from |

**The navigated test is two-way.** Native compares the current index against the opening index, so navigating away and back **re-arms** the animated close. A one-way "has navigated" latch would disable it permanently. `showIndex` sets or clears a `data-navigated` flag on the clone on every step, comparing against the index the viewer opened at.

## Gesture system

Implemented in `src/core/image-viewer-gestures.ts`, called from `openImageViewer()` in `image-viewer.ts`.

```
GestureMode = 'mobile' | 'desktop'
```

Mobile (phone or tablet, `Platform.isMobile`) always uses `'mobile'`. Desktop only uses `'desktop'`. The mode determines which gesture backend attaches — they never coexist. This is a **platform** split, unrelated to the deleted display mode.

### Desktop: hand-rolled wheel + pointer

No library. `attachDesktopGestures()` owns three numbers — `scale`, `panX`, `panY` — and writes them as **native's transform order**: `translate(panXpx, panYpx) scale(scale)`. Translate applies after the scale, so the pan is in **screen pixels**. `@panzoom/panzoom` was removed once the wheel handler was ported; the workarounds it needed (container reparenting for its module-scope `isAttached`, four rebound pointer listeners for popouts, an `!important` cursor override, `is-grabbing` listeners, `{ animate: false }` on every reset) all disappeared with it.

- **Transform writes are coalesced.** `applyDesktopTransform()` schedules a single-slot `requestAnimationFrame` (`if (rafId) return`), matching native's `applyZoom`. A burst of wheel or pointer events produces one style write per frame; the callback reads the live state, so a reset issued mid-frame is picked up by the pending callback rather than queuing a second one. Scheduled and cancelled through `gestureWin` — never a bare global, which in a popout would schedule on the main window and silently no-op the cancel.
- **Clamping is against live dimensions**, exactly as native's `getMaxPanBounds`: `maxPanX = max(0, (imgEl.offsetWidth * scale - container.offsetWidth) / 2)`, same for Y. Deliberately not cached — the container resizes on every window resize, which fires no `load`. A cache would also buy nothing, since `imgEl.offsetWidth` is read in the same expression; the clone's `contain: strict` keeps the read cheap. At 1x the image never exceeds the container, so `maxPan` is 0 and pan is pinned — the same "no pan until zoomed" behaviour native has, with no separate flag.
- **Pointer drag pan**: `pointerdown`/`pointermove`/`pointerup`/`pointercancel`, all four on `imgEl`. `setPointerCapture` retargets the stream to the capture element, so document-level listeners are unnecessary and container-level ones would never fire — which is also why popouts need no special handling. `pointerdown` bails unless `e.button === 0 && scale > 1` (native's `handleMouseDown`) and alt-drag is off; `pointermove` bails unless the pointer id matches the captured one, since the listeners are permanently attached and hovering a zoomed image would otherwise pan it. Movement is added in screen pixels with no scale division.
- **Cursor**: `.is-pannable` is toggled on the container from inside the rAF, guarded by a `wasPannable` boolean so an unchanged state writes no class (the container has `contain: strict`, and this runs every gesture frame). SCSS gives `.is-zoomed.is-pannable img` `cursor: grab`, matching native's `.lightbox.is-zoomed .media-wrapper img`; at 1x the image inherits `cursor: default` from the overlay. `pointerdown`/`pointerup` add and remove `is-grabbing` **on the clone**, not on `body` as native does: native's rule is `body.is-grabbing *:not(.workspace-leaf-resize-handle)` (app.css:3244), a universal descendant selector that restyles the whole document on every toggle — ~11ms per gesture at 60 cards. The clone covers the viewport, so a clone-scoped copy of the same declaration is visually identical over a handful of elements. Gesture cleanup removes the class unconditionally: `pointerup` never fires if the viewer is torn down mid-drag, and the clone stays mounted for the close animation.
- **No maximize mode**: there is no fill-the-container state, no `.is-maximized` class, and no keyboard or right-click zoom reset. Space closes the viewer (see [Keyboard handlers](#keyboard-handlers)); right-click on the image is suppressed by `onContextMenu` in `openImageViewer`.
- **No drag into the vault**: the overlay covers everything droppable, so a drag started on it has nowhere to land. `setupImageViewerGestures` writes `imgEl.draggable = false` once, at setup rather than per backend, because neither backend attaches when the first image is broken and images are draggable by default. A `-webkit-user-drag: none` rule backs it up on non-mobile.

#### Scope wiring

`resetZoom` lives on the object returned by `setupImageViewerGestures()` and cannot see `attachDesktopGestures`'s locals. Three bindings in the outer closure bridge the gap, mirroring the existing `mobileResetTransform` pattern: `desktopResetTransform`, `desktopCleanup`, and a `desktopAttached` boolean.

`desktopAttached` replaces the old `panzoomInstance` null-check in both `ensureGestures()` (whose guard is `if (desktopAttached || mobileTouchHandler) return`) and `cleanup()`. It is set immediately after the wheel listener registers, not at the end of the function: a throw in between would otherwise make cleanup skip desktop teardown and leak the listener. Without the sentinel, `ensureGestures` would attach a second wheel and pointer set on every navigation load, leaking the first.

The four pointer listeners share one `AbortController`; `desktopCleanup` aborts it and cancels any pending rAF.

### Wheel behaviour

Replicates native's `handleWheelZoom` exactly. Three branches, on a `{ passive: false }` listener attached to the container — native binds to its whole viewer with no target check, so the backdrop behaves like the image.

| Condition | Behaviour |
|---|---|
| `ctrlKey \|\| metaKey` | `preventDefault`, then zoom about the cursor |
| No modifier, scale > 1 | `preventDefault`, then pan |
| No modifier, scale = 1 | Ignored — **no `preventDefault`**, so normal scrolling is untouched |

**Zoom is additive, not multiplicative.** `deltaY` is normalised by `deltaMode` (`DOM_DELTA_LINE` ×40, `DOM_DELTA_PAGE` ×800), then the step is `-delta / 150`, doubled when `Platform.isMacOS && !Number.isInteger(e.deltaY)` — fractional deltas mean a trackpad. The result is added to the current scale and clamped to 1–10. Trackpad pinch synthesises `ctrlKey` on every platform, so pinch lands in the zoom branch for free. The plugin's `zoomSensitivity` setting is applied as a *relative* multiplier (`step *= sensitivity / 0.08`) so its default reproduces native exactly.

Because the desktop backend now uses native's transform order, both branches are native's arithmetic verbatim:

- **Pan**: `panX -= 1.5 * deltaX`. Screen pixels, so travel is a flat 1.5 × delta at every zoom level with no scale division.
- **Focal zoom**: `pan' = (pan - f) * (zNew/zOld) + f`, where `f` is the cursor offset from the **container** centre (not the element's — the image is centred in a full-window container, so an element-relative focal drifts on whichever axis the image does not fill).

Returning to 1x zeroes the pan explicitly, as native does, so zooming out after panning never strands the image off-screen.

### Mobile: native touch handler

Direct `touchstart`/`touchmove`/`touchend` listeners on the container. Behavior modeled after Obsidian's native `mobile-image-viewer`.

**The mobile backend uses native's transform order too** — `translate(panXpx, panYpx) scale(scale)`, so its pan is in screen pixels, exactly like the desktop backend. It previously wrote the opposite order (`scale(s) translate(x, y)`, pre-scale pan); that divergence blocked porting native's pinch and clamp formulas, and was removed rather than kept.

- **Pinch zoom**: Two-finger gesture, **anchored to the state the pinch started from** rather than to the previous frame — native's `startPinch`/`handlePinchMove`. `initialPinchDistance`, `initialPinchZoom`, `initialPinchCenter` and `initialPinchPan` are captured on the first two-finger frame, then every later frame recomputes `zoom = clamp(initialPinchZoom * currentDistance / initialPinchDistance, 1, 10)` and re-pins the image point that sat under the starting centre. Accumulating a per-frame ratio instead let rounding drift the zoom over a long gesture and never returned to the starting zoom when the fingers did. The centre is `container.getBoundingClientRect()`'s rather than the window's.
- **A zero `initialPinchDistance` bails.** Two coincident touches give `0/0 → NaN`, and a NaN in the transform string makes the write silently no-op, permanently stranding `panX`/`scale`. Native guards the same condition. The anchors stay at zero so the capture re-arms on the next frame, once the fingers separate, and they are cleared as soon as the gesture drops below two fingers so a second pinch never inherits the first one's anchors.
- **Pan**: One-finger drag, in screen pixels with no scale division (native's `applyPanMove`). Clamped against live dimensions with the same `getMaxPanBounds` expression the desktop backend uses, read fresh every frame — a cached size would strand the pan after a rotation or split-view resize, neither of which fires `load`. The old `imgDim * (scale-1) / scale / 2` bound went with the pre-scale pan; it also over-permitted, allowing empty space whenever the image was narrower than the container.
- **Zoom ceiling is a flat 1–10**, native's range on every path. The former ceiling scaled with the image's natural resolution (`2 * max(naturalW/w, naturalH/h)`); native has no such resolution awareness.
- **Pan threshold**: The pan stays put until the finger has travelled 5px from where the gesture started (native's `panThresholdMet`). `panThresholdMet` is the single authority behind three gates — the pan itself, the momentum start below, and the fact that a sub-threshold wiggle at zoom > 1 still counts as a tap. Arming re-anchors `lastMoveTime` so the idle time spent below the threshold cannot dilute the first velocity sample, and it leaves the pan's anchor at the gesture start, so the whole 5px is applied in one step instead of the image trailing the finger by that much for the rest of the drag. **A pinch dropping back to one finger re-anchors the threshold** on whichever finger remains, as native's `endPinch` does — the first finger's landing point is stale by then, and a promoted second finger was never there at all, so the next move would trip the threshold and jump the pan by that whole distance.
- **Velocity**: Per-axis exponential moving average on every move, native's `applyPanMove` verbatim — `velocityX = 0.5 * (dx / dt) + 0.5 * velocityX`, timed off `e.timeStamp`. A single magnitude plus an `atan2` direction cannot carry an average across a change of direction mid-flick, which is why the pair replaced the former scalar `velocity`/`direction`. Both are screen px/ms, derived from raw client deltas and integrated straight into `panX`/`panY`, so a fling covers the same on-screen distance at every zoom level.
- **Momentum**: Half-life decay after touch release, native's `startMomentum`. Per frame, **in native's order**: integrate (`panX += velocityX * frameDt`), *then* decay (`velocityX *= Math.pow(0.5, frameDt / 200)`), then clamp, write, and test for the stop. Decaying first would shorten every coast by roughly 5% and move where it comes to rest, so the order is not cosmetic. The first frame has no previous timestamp to subtract and assumes 16ms. A coast refuses to start below 0.03 px/ms and stops below `(0.1/16)²` — both thresholds compared **squared**, so no frame pays for a square root. The scale check moved from per-frame to the release gate (`panThresholdMet && scale > 1`), where native keeps it.
- **A cancelled gesture never flings.** `touchcancel` shares the touch handler, so the split lives at the release gate: native's `handlePointerCancel` calls `stopMomentum` and never starts it. Without it, WebKit taking the gesture over for a long-press image drag would fling on a release that never happened.
- **`stopMomentum` zeroes the velocities, not just the frame.** The moving average carries across events, so cancelling the rAF alone would let the previous flick seed the next gesture's first samples. It runs on every `touchstart` (native runs it on every touch pointerdown) and from `mobileResetTransform`.
- **Swipe navigation**: Native's `detectGesture` horizontal branch and `commitHorizontalSwipe`, with the decisions factored into pure functions in `viewer-navigation.ts` (`classifyHorizontalDrag`, `getHorizontalEdges`, `decideSwipeCommit`). What the commit does to the image is under [The swipe slide](#the-swipe-slide).
  - **Arming**: A one-finger drag arms a swipe once it has traveled more than 20px horizontally and more than 2.5× its vertical travel. Arming ends any pan.
  - **The edge rule**: At 1x that is enough. Zoomed in, the pan must also be within 10px of its bound in the drag's direction (native's `checkEdges`), so a zoomed image pans to its edge first and only then swipes. A horizontal drag refused this way still skips the dismiss test, as native's `else` does.
  - **Commit**: On release, a flick faster than 0.4px/ms commits in the direction of its velocity, even against the drag — zoomed in, only once it has also covered 10% of the container width. Otherwise the drag commits past 33% of the width. A finger moving left steps forward, right steps back.
  - **Spring-back**: A swipe that does not commit, one that is canceled (`touchcancel`), and every swipe on a single-image card — whose viewer passes no `onSwipeNavigate` — ease back to center over 200ms, as native's `resetSwipeTransform` does. Native arms and tracks on a single image too.
  - **One composed transform**: `swipeOffset` joins the pan in `translate(panX + swipeOffset, panY + dismissOffset) scale(z)`. Native translates an unscaled wrapper and zooms the image inside it; composing is equivalent, as it already was for the dismiss offset.
  - **A second finger abandons the swipe without springing it back.** `startPinch` clears the flag but keeps `swipeOffset`, because native's wrapper keeps its translate there. Arming a dismiss zeroes it, because native's dismiss transform overwrites the wrapper's translate.
  - **Paint order**: The outgoing wrapper sits before `imgEl` in the DOM, and `will-change: transform` puts the live image in the positioned layer, so the incoming image paints above the outgoing one and both paint below the chrome — native's DOM order. Measured by hit-testing.
  - **A close tears the slide down synchronously.** The gesture cleanup — stage 1 of every close — runs `mobileFinishSlide` before dropping the tween. It removes the outgoing wrapper at once: `Animation.finish()` would dispatch `finish` only at the next frame, after stage 2's `cloneEl.querySelector('img')` had already found the snapshot. It also returns the live image to center at full opacity, since dropping the tween skips the slide-in's completion and the close animation would otherwise measure a shifted, part-faded image. An exit animation already running is left as it is.
- **WebKit drag & drop**: Touch handler uses `{ passive: true }`. WebKit fires `touchcancel` when it takes over for drag, cleaning up handler state. At scale=1, maxPan=0 so microtremor during long-press hold is clamped.

## Touch

Three mechanisms suppress the browser's own image-drag affordances, all unconditional now that the viewer is always full screen.

| Mechanism | Governs | Scope |
|---|---|---|
| `imgEl.draggable = false` | The desktop HTML5 drag-and-drop path | Written once at gesture setup |
| `-webkit-user-drag: none` | The same desktop path, via CSS | Non-mobile |
| `touch-action: none` | Every default touch behaviour, **including WebKit's long-press image drag** | The overlay, every platform |

**On WebKit, neither `draggable` nor `-webkit-user-drag` reaches the long-press affordance.** A press on an image with `draggable="false"` still starts a system drag, fires the drag-lift haptic, and then aborts with no payload. Only opting the region out with `touch-action: none` prevents it. Native does exactly this on `.lightbox-media` (`app.css:8624-8633`) and additionally sets `draggable="false"` at element creation (`app.js:95278-95282`) — the attribute alone is not what does the work there either. See `odkb/ios-webkit-quirks.md`.

The mobile `touchstart` stopPropagation that hides the press from Obsidian's long-press recogniser is unconditional for the same reason: nothing in the viewer wants a long press any more.

### The title must not come from `imgEl.src`

External card images are blob-cached, and the viewer swaps its own `img.src` to the cached blob at open. A card that was scrubbed or slideshow-stepped before opening is *already* showing a blob. So `imgEl.src` is unreliable at every point in the viewer's life, and anything needing the image's real address must read `currentRawUrl` instead — tracked from open and updated on every navigation step.

The titlebar name depends on this: reading `imgEl.src` produces the blob's UUID instead of a filename. `currentRawUrl` is derived from the matched entry in the navigable set, falling back to `imgEl.src` only for cards with no set, whose src is never swapped. The YouTube upgrade reads and rewrites it too.

## YouTube resolution upgrade

Cards fetch the narrowest YouTube rung that covers their own display size (see [image-loading.md](image-loading.md)), so opening one would otherwise fill the screen with a 320px image. `upgradeYouTubeResolution` re-resolves the video at full resolution and swaps `imgEl.src` when it lands.

Three things the obvious implementation gets wrong:

- **The viewer has no video ID and cannot recover one with the forward parser.** `getYouTubeVideoId` returns null for a thumbnail URL — `vi` is not an ID-carrying path segment, and the WebP host is not a `youtube.com` name at all. `getVideoIdFromThumbnailUrl` is the reverse parser, deliberately limited to the two hosts the plugin emits.
- **Arrow navigation would revert it.** `showIndex` re-reads the card's raw URLs, so upgrading only at open lets a single `→` `←` round trip drop the image back to the card's rung permanently. The upgrade runs on **every index change**, not just at open.
- **The open path is synchronous and the probe is not.** By the time the probe answers, the viewer may have closed, been torn down by `cleanupAllViewers`, or navigated elsewhere. The swap is guarded on `imgEl.isConnected`, on `currentIndex` not having moved since the probe started, and on `currentRawUrl` not having been superseded. None of the three subsumes the others.

`currentRawUrl` is updated to the upgraded URL so a later probe can tell whether it has been superseded. The titlebar deliberately keeps the name it opened with — it is a label, not an address, and rewriting it mid-view to a different rung is visible noise.

## Keyboard handlers

Keyboard input runs through **one catch-all `Scope`** pushed onto Obsidian's keymap stack (`app.keymap.pushScope`), not through document listeners. A document listener cannot win against a modal: Obsidian's own keydown listener is capture-phase on `window` (`app.js:59501-59504`), so the capture path reaches Window before Document regardless of registration order, and a modal's Escape handler closes synchronously and detaches `.modal-container` in the same tick on desktop (`app.js:63741`, `:63699`). Any DOM-presence test for "is a modal open" therefore reads false by the time a document handler runs.

`Modal.open` pushes a **parentless** scope (`app.js:63628`, `:63493`) and `Scope.handleKey` only walks `parent` (`app.js:59475`), so while a modal is up the viewer's scope is never consulted — the first Escape closes the modal, the second reaches the viewer.

**Observed**: 2026-08-10, Obsidian 1.13.6. All `app.js`/`app.css` line numbers in this doc are read against that version — re-resolve by symbol rather than trusting the number.

Registration is a catch-all `(null, null)`, the shape Obsidian's own HotkeyManager uses (`app.js:65672`): an entry bound to a specific key swallows that key even when the callback declines (`app.js:59471-59472`), which would eat the arrow keys for the pane underneath on a single-image card, where the viewer declines them. Returning `false` makes Obsidian `preventDefault()` + `stopPropagation()` at the window listener (`app.js:59570-59571`), which also keeps the event off the card's own keydown handler.

The callback dispatches in this order:

| Order | Keys | Platform | Behaviour |
|---|---|---|---|
| 1 | ArrowLeft, ArrowRight | All | Step through the card's navigable image set. Only when the card registered a set of more than one image. See [Navigation](#navigation). Tested first so the mobile block list below cannot shadow it on mobile. |
| 2 | Escape, Space | All | Close the viewer. Space would otherwise scroll the pane or re-activate the card underneath. |
| 3 | Enter, R, ArrowDown | Mobile | Consumed, preventing underlying card/link activation. Returning `false` does the blocking that a hand-rolled `stopPropagation()` used to. |

Anything else returns `undefined` and falls through to the parent scope.

**There is no leaf guard.** The clone covers the whole window and there is at most one open at a time, so "which pane owns these keys" cannot arise. The removed `isConstrainedViewerInactive()` existed solely because a leaf-mounted clone could sit in an inactive pane while another pane held focus.

## Navigation

Two inputs step through the images a card can already navigate. Both go through `stepImage`, and both exist only when the card registered a set of more than one image:

- **Arrow keys, on every platform.** ArrowLeft steps back, ArrowRight forward. There is no platform gate, matching native's keydown handler — a device without a keyboard cannot send an arrow key in the first place. It is deliberately not gated on `Platform.hasPhysicalKeyboard` either: gating on it left arrow navigation and the Escape close dead on tablets, and Obsidian 1.14.2 sets it on mobile only once, at startup, from the Capacitor Keyboard plugin, so a keyboard attached later never counts.
- **Swipes, in the mobile gesture backend** — phones and tablets alike. The desktop backend has none, as native's swipe is touch-only. A committed swipe calls the `onSwipeNavigate` callback passed to `setupImageViewerGestures()`, which returns whether the viewer moved to another image. Arming and commit are under [Mobile: native touch handler](#mobile-native-touch-handler).

Phones and tablets run the **mobile** gesture backend, so `desktopResetTransform` is null. `resetZoom()` therefore also calls `mobileResetTransform()`, exposed from the mobile gesture closure, to zero `scale`/`panX`/`panY` and the swipe offset, cancel momentum, and remove any running slide — otherwise a navigated image would inherit the previous zoom. Bounds need no extra handling: `mobileLoadHandler` re-clamps the pan on every load, src swaps included, and the clamp reads the image's live dimensions rather than any cached ones.

### The swipe slide

An arrow key swaps the image in place. A committed swipe slides instead, as native's `navigateMedia` does whenever it has a swipe offset to start from. Two elements take part:

| Element | What it is | Motion |
|---|---|---|
| Outgoing | `.dynamic-views-viewer-slide`, a full-size centering box inserted just before `imgEl` (native's `.media-wrapper.is-sliding`), holding a shallow clone of `imgEl` taken before navigating swaps its `src` — outgoing zoom and pan included | WAAPI, from the release offset to 50px past the container edge in the swipe's direction. 300ms from a standstill, shortening with the distance the finger already covered down to 80ms — `computeExitDurationMs`, shared with the dismiss exit |
| Incoming | The live `imgEl`, already swapped to the new image at 1x | The viewer tween, 250ms, from 20% of the container width on the side opposite the exit to center, fading from 0 to 1 |

**A broken incoming image snaps.** `onNavError` retries through `showIndex()`, whose `resetZoom()` removes the outgoing slide and jumps the slide-in to its end, so the retry swaps in instantly. Native has no broken-image skip to compare against.

### The navigable set

`setViewerImageSet(embedEl, preloadState)` registers the card's `PreloadState` (`src/core/slideshow.ts`), keyed in a module-scope `WeakMap` by the `.dynamic-views-image-embed` element — the same element `handleImageViewerTrigger` receives as `e.currentTarget`. The state's live `imageUrls` is what the viewer may step through. DOM-keyed, so entries are collected when cards unmount; there is no explicit cleanup.

Two render sites in `shared-renderer.ts` populate it, both with a state built from the already-capped arrays:

| Site | Array | Cap |
|---|---|---|
| `renderSlideshow` | `imageUrls` (already `slideshowUrls`) | `MAX_MULTI_IMAGES` |
| `renderImage` | `scrubUrls`, when non-null | `MAX_MULTI_IMAGES` |

`scrubUrls` is capped and gated by the caller — thumbnails check their own scrubbing setting, covers check the navigation mode — so `renderImage` needs no extra condition. Every other format — Slide-mode covers aside, plus posters, backdrops, single-image thumbnails and single-image covers — registers nothing, and the viewer is inert there.

**The viewer steps a snapshot, not the live array.** The `WeakMap` stores the state the renderer passed, by reference; the copy is taken in `openImageViewer` (`state.imageUrls.slice()`). Taking it at open rather than at registration is both cheaper — cards whose viewer never opens pay for no copy — and better ordered, since URLs at indices 1+ are validated only on hover or first touch and the broken ones are spliced out of this very array before the copy is made. Both source arrays are spliced in place by the card's broken-URL recovery while the viewer may be open (`createPreloadBrokenHandler` for slideshows, the `tryNextImage` and `nextImg` error handlers for scrubbable covers and thumbnails). Holding the live array would silently shift `currentIndex` mid-session and could shrink the set below the `length > 1` gate evaluated at open. Broken entries are still skipped — via the global `brokenImageUrls`, not via array mutation.

**Opening the viewer claims the card's preload slot**, exactly like a hover session or a swipe — the claim runs immediately after the snapshot above, past both `abandonViewerOpen` bails, so a failed open never claims. Each arrow step or swipe claims again, before computing the next index, mirroring `userNavigate` in `renderSlideshow`. See [Preload scheduling](image-navigation.md#preload-scheduling).

### Index independence

The viewer tracks its own `currentIndex`, resolved at open by matching the clicked image against the set. Card images render with raw `src`, but a slideshow or scrub step may already have swapped in a `blob:` URL, and `imgEl.src` returns the resolved percent-encoded form — so four forms are matched (raw attribute, resolved `src`, and each through `getCachedBlobUrl`). No match falls back to index 0.

Navigating in the viewer never advances the card underneath. Closing the viewer leaves the card on whatever image it was showing.

### Stepping rules

`getNextImageIndex()` in `src/core/viewer-navigation.ts` is the pure stepper, extracted for testability. It mirrors `createSlideshowNavigator`'s rules:

- **Navigation always wraps** — past the last image returns to the first, and vice versa. There is no opt-out.
- **Broken entries are skipped**, guarded by `skipped < urls.length`.
- Returns `-1` when exhausted or when the step lands back on `current`.

### Navigation errors

Navigation carries its own error handling. The gesture module's `errorHandler` cannot be reused: it exists only when the image was not already complete at open, it is `{ once: true }`, and its sole job is cancelling initial gesture attachment.

Reassigning `img.src` mid-load fires no `error` for the aborted request, so superseded listeners would survive. A single `pendingNavError` slot holds at most one navigation error listener; each step removes the previous one before arming its own. Without that, stale listeners accumulate and all fire on a later genuine 404, each marking a different — valid — URL broken in the session-global `brokenImageUrls`.

On error the handler marks the URL broken and retries in the same direction, bounded by an `attempts` counter independent of the stepper's exhaustion guard. `slideshow.ts`'s per-navigator `failedIndices` is closure-private and deliberately not replicated; `brokenImageUrls` is the shared skip set.

### Zoom and gestures across steps

`showIndex` calls `gestureControls.resetZoom()` before swapping `src` so the incoming image starts at 1x. `.is-pannable` then clears once `applyDesktopTransform` (on the next frame) or the mobile `applyTransform` (at once) sees the scale back at 1.

A swipe slide is the exception. Its snapshot keeps the outgoing zoom, and the backend holds `.is-pannable` until the incoming animation ends, since native toggles its zoom class only in the reset that ends `navigateMedia`'s incoming animation.

`ensureGestures()` closes a hole navigation opens: if the *first* image is broken, gestures never attached and nothing re-arms them. Without it, navigating to a valid image would leave that image with no pan, no wheel zoom, and no working `resetZoom` for the rest of the viewer session. `showIndex` calls it on every successful load. It is also how the viewer attaches gestures at all — see [Gesture attachment is deferred](#gesture-attachment-is-deferred).

### Titles

Titles after navigation use `getImageDisplayName(url)` only — not the `title || alt || basename` chain used at open. `title`/`alt` belong to the initially embedded image and must not be reapplied to a different one. Equivalent in practice today, since card images always carry `alt=""`.

## Cleanup lifecycle

### Two-level tracking

1. **`viewerCleanupFns`** (passed in from caller): Gesture cleanup, returned by `setupImageViewerGestures()` in `image-viewer-gestures.ts` — desktop wheel/pointer listeners and pending rAF, mobile touch handlers, momentum `cancelAnimationFrame()` — composed with the mobile swipe abort, the `contextmenu` removal, and the open animation's schedulers (abort + both settle timers + the fallback timer + any pending rAF + the animation itself).
2. **`viewerListenerCleanups`** (module-scope Map, owned by `image-viewer.ts`): Listener cleanup — all keyboard, click, pointer and touch handlers. Timeout cleanup. A close animation composes its own cancel into this entry while it runs.

Both entries are **composed, never overwritten**, and every member is idempotent — the close runs them at stage 1 and may run them again on a second call.

`viewerCleanupFns` is keyed by clone element. `viewerClones` (the caller-provided map) is keyed by original embed element (original → clone mapping). Deletion happens in pairs in `closeImageViewer()`'s teardown and in `cleanupAllViewers()`.

**The two levels have different ownership, and that asymmetry is load-bearing.** `viewerCleanupFns` and `viewerClones` are per-renderer instance fields — one pair per card view. `viewerListenerCleanups` and `openViewerClosers` are module-scope and shared by every view in every window. `cleanupAllViewers()` receives only one view's maps, so it must **prune the module-scope maps per clone**, never clear them: clearing tears down a viewer still open in a different view, popping its keymap scope and dropping its closer while its clone stays mounted. That leaves an overlay with every close path dead at once — Escape, the backdrop, the close button and `closeAllViewers()` — and the source card unreachable underneath it.

### Error rollback

`openImageViewer()` wraps listener setup in try-catch. On failure, cleanup runs in reverse order: gesture → listeners → observers → DOM removal. Prevents orphaned clones.

Two mutations happen *before* the try block — the body zoom class, and `viewer-active` on the source card, set by the trigger. Every exit that leaves without a viewer must roll both back, or the body class suppresses card focus rings for the rest of the session and the card keeps hover deactivation suppressed. `abandonViewerOpen()` is that rollback, shared by the catch block and by both early returns.

### Module-scope maps

- **`viewerListenerCleanups`**: Keyboard/click/touch listener cleanup. Pruned per clone by `cleanupAllViewers()`.
- **`openViewerClosers`**: One closer per open viewer, keyed by clone. Backs the exported `closeAllViewers()`, which `main.ts` calls instead of stripping `is-zoomed`. Also backs `hasOpenViewer()`, which lets `keyboard-nav.ts` skip a document-wide `.is-zoomed` query on every arrow keypress — sound because the clone is the only element that ever carries that class, so an empty map means the query would have found nothing in any document.
- **`viewerCursorPositions`**: Last pointer position over each overlay, `WeakMap`-keyed by the source embed. Read on close to decide hover-intent restore and scrub resume.

The wheel listener needs no map: it is removed inside `desktopCleanup`, which closes over both the handler and the container, with the same `WHEEL_OPTIONS` object used to add it.

Because these maps are module-scope, a probe that removes a clone with `el.remove()` strands every entry keyed to it, and the trigger then treats the viewer as still open — the next click silently does nothing. Close viewers the way the app does.

## Close behavior

`closeImageViewer()` runs in three stages. The clone stays mounted and visible for the length of the animation, but stops being live from the first stage onwards.

| Stage | What runs | Why here |
|---|---|---|
| 1. Immediately | `data-closing` on the clone; the `viewerListenerCleanups` entry; the composed `viewerCleanupFns` entry (which cancels any open animation and, through the gesture cleanup, drops `is-grabbing` from the clone) | Keys, clicks and gestures must not survive the frame the close starts on. Map entries are **not** deleted yet |
| 2. Animate | The shrink back into the card, or nothing — see [Close skip conditions](#close-skip-conditions) | |
| 3. `runTeardown()` | `cloneEl.remove()`; **then** `dropZoomedBodyClass()`; then `viewer-active` removal and the `data-viewer-dismissing` flag with its timer; then the map deletions; then `restoreViewerSource()` | |

Two orderings inside stage 3 are load-bearing. `dropZoomedBodyClass()` queries for a still-present `.is-zoomed`, so running it before the removal finds this very clone and strands the body class. And the dismiss flag is armed here rather than at stage 1 so its window covers the moment the card becomes reachable again, not the moment the overlay started animating away.

**`runTeardown` is idempotent, and the latch lives on the clone** — a module `WeakSet`, not a closure flag. Each call to `closeImageViewer` builds its own `runTeardown` closing over its own `restoreHoverIntent`, so a closure-local flag would let a superseded close's fallback timer run a second teardown after a pre-empting close already finished: a double `restoreViewerSource()`, with the `restoreHoverIntent = true` variant firing while the pointer sits on a different card. The clone's `viewerClones` entry is deleted only when it is still the registered one, since a pre-empting viewer may already have claimed it.

**A second `closeImageViewer()` on an already-closing clone cancels the animation and tears down immediately** rather than returning early or animating again — the flag is read before it is written, precisely for that test.

**The close animation's handle is registered in `viewerListenerCleanups`, not in the open-animation `WeakMap`.** That map's `has()` means "an open is in flight", which stage 2 reads. Both cancel paths reach the listener entry: `cleanupAllViewers()` runs it per clone, and a second close runs it at stage 1. Without it, destroying a view mid-close leaves `runTeardown` and its 250ms fallback to fire ~200ms after the view is gone — running `restoreViewerSource()` against detached cards and arming a dismiss timer post-mortem.

`animate` is `false` from two call sites, both of which mutate the view in their next statement: the pre-empt loop in `openImageViewer()`, and the closer registered in `openViewerClosers` (what `closeAllViewers()` invokes, for shuffle and randomize). `cleanupAllViewers()` does not route through `closeImageViewer()` at all and needs no argument.

Card keyboard navigation reads a closing clone as closed: `isImageViewerBlockingNav()` matches `.dynamic-views-image-embed.is-zoomed:not([data-closing])`, since stage 1 cannot drop `.is-zoomed` without ending the animation.

Both post-close restorations are handed to `restoreViewerSource()`, a private helper in the same file:

- **Hover intent**: Restores `.interact` and `.interact-hover` on the original card to work around an Electron hit-testing issue where `:hover` and `mouseenter` are unreliable after clone overlay removal. The `restoreHoverIntent` parameter (default `true`) is `false` when a new viewer pre-empts the current one. When the cursor is outside the card both classes are removed instead — the `pointerleave` that would normally clear them already fired under the overlay and will not fire again, and a stranded `.interact-hover` holds the image zoom open. Gated on `canHoverInput`, matching the hover-intent wiring in `shared-renderer.ts`.
- **Scrub resume**: Tracks the hover pointer in the `viewerCursorPositions` `WeakMap`. On close, dispatches a synthetic `pointermove` to resume scrubbing if the pointer is still over a multi-image cover or thumbnail, and a `pointerleave` if it is out of bounds or untracked. Both must be `PointerEvent`s carrying `pointerType: 'mouse'` — the scrub handlers bind `pointermove`/`pointerleave` and gate on `isHoverPointer`, so a `MouseEvent` reaches no listener and fails silently.
- **What gets tracked**: Only hover pointers — a mouse, a trackpad, or an Apple Pencil in hover range — ever supply a position, so a finger never does:
  - The trigger seeds the click position, but only on a `canHover` device. WebKit reports every tap's `click` as `pointerType: 'mouse'`, so the event cannot say what made it.
  - The overlay records `pointerover` and `pointermove` filtered through `isHoverPointer`. `pointerover` catches a Pencil already hovering where the overlay opens, which WebKit reports the moment it appears. `mousemove` is not used: its compatibility events carry no `pointerType`, so a Pencil and a finger look alike.
  - A hover-pointer `pointerleave` on the overlay drops the position. That covers a mouse leaving the window and a Pencil lifted out of range, which WebKit reports as a pen `pointerleave` at `-1, -1`. A Pencil tap fires one too, but its hover moves resume straight after.
- **Untracked pointer**: With no position left, the close counts as a leave. The hover source is released, and the `pointerleave` returns a multi-image surface to its first image, rewinding the touch-swipe index with it so the next swipe steps on from there. A finger-only device always takes this path.

## Key types

```typescript
type CloneElement = HTMLElement & { __originalEmbed?: HTMLElement };
```

Stores reference to the original embed element for O(1) cleanup lookup and leaf detection.

```typescript
interface ViewerGestureControls {
  cleanup: () => void;
  resetZoom: () => void;
  ensureGestures: () => void;
}
```

Returned by `setupImageViewerGestures()`. `resetZoom` is called only from navigation — arrow keys and swipes, on every platform. `ensureGestures` is called from there too, but is also the viewer's **only** attachment path, since the viewer passes `autoAttach: false`.

The navigable set is the card's `PreloadState` (`src/core/slideshow.ts`), registered by `setViewerImageSet()` from the renderer — its live `imageUrls` is the set. It carried a `format` discriminator until the two per-format looping settings it selected between were removed; navigation now always wraps. See [Navigation](#navigation).

## Invariants

1. **At most one viewer open at a time.** `openImageViewer()` closes all others first.
2. **`CloneElement.__originalEmbed` always points to source.** Used for cleanup lookup and leaf detection.
3. **Gesture controls and listeners always cleaned up together.** `viewerCleanupFns` and `viewerListenerCleanups` deletion happens in pairs.
4. **Image load must be awaited before gesture attachment.** Checks `imgEl.complete && imgEl.naturalWidth > 0` (catches broken images where `complete` is true but decode failed); otherwise waits for `load` event. In the viewer the wait is longer still — gestures attach only once the open animation ends.
5. **Touch identifier matching is required.** Mobile handler tracks `prevTouch1/2` by `identifier` to distinguish finger lifts from new touches.
6. **Momentum animation frame must be canceled on all paths.** `mobileAnimFrame` canceled on cleanup, on every `touchstart`, on `touchcancel`, from `mobileResetTransform`, and by the coast's own stop threshold.
7. **Modals take keys, not the viewer's existence.** A modal's parentless keymap scope shadows the viewer's, so the viewer stays open behind it and the first Escape closes only the modal. There is no DOM observation and no coupling in either direction — the earlier MutationObserver that closed viewers on modal open was a plugin invention with no native counterpart.
8. **Desktop focus management.** Clone gets `tabindex="-1"` and focus. Capture-phase pointerdown re-focuses on tab switch. No focus on mobile (prevents keyboard interference).
9. **The viewer's image set is a snapshot.** Indices stay valid for the viewer's lifetime even as the card splices broken URLs out of its own arrays.
10. **At most one pending navigation error listener.** Each step clears `pendingNavError` before arming the next; cleanup removes whatever remains.
11. **`imgEl.src` is never the image's address.** It is a `blob:` URL for any external image, both after the viewer's own swap at open and, for a scrubbed or stepped card, before it. Read `currentRawUrl`.
12. **Module-scope registries are pruned per clone, never cleared.** They are shared across every card view; clearing them from one view's teardown strands another view's open viewer with no close path.
13. **Every exit without a viewer rolls back the body class and `viewer-active`.** Early returns and the setup catch share `abandonViewerOpen()`.
14. **The YouTube resolution upgrade runs on every index change, never only at open.** Applying it once lets one arrow round trip revert the image permanently, because `showIndex` re-reads the card's raw URLs.
15. **Every path that skips or ends the open animation reveals the viewer.** The hidden state is applied at clone-build time, so a path that leaves it on strands the user on an invisible layer that still hit-tests and still swallows every key. The `error` listener exists for exactly this.
16. **Animations never use `fill: 'forwards'`, and the underlying inline style always matches the animation's end value.** A forwards fill outranks inline style permanently and would override every gesture transform for the rest of the viewer's life; a mismatched underlying value flashes the pre-animation state when `fill: 'none'` stops holding the end. Covers `clip-path` as well as `transform` — both are animated in the same call, and both are matched and cleared together.
17. **Every deferred trigger the open arms is cancellable from one composed cleanup.** An `AbortSignal` covers only the listeners — the timers and the rAF need explicit clearing, in the same entry.
18. **Teardown runs at most once per clone, latched on the clone itself.** A closure-local latch does not survive a second `closeImageViewer` call building a second `runTeardown`.
19. **The open and close FLIP poses come from one function.** `computeViewerFlipPose` is called by both directions, so the pose the image grows out of is the pose it shrinks back into. Writing the arithmetic twice — which is what porting native's `Math.max`/`Math.min` asymmetry amounted to — lets the two ends drift apart, and they did.
20. **The FLIP scale is derived from the rendered image and the card's own `object-fit`, never from element boxes alone.** The viewer image is `contain`-fitted in a padded box and the card image is usually `cover`-cropped, so element rects answer for boxes neither end actually shows.
