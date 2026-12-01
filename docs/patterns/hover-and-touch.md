---
title: Hover and touch interactions
description: Complete inventory of all hover and touch interactions, their gating mechanism, pointer type support, and CSS/JS implementation — reference for adding, modifying, or debugging hover/touch behavior.
author: Generated with Claude Code
updated: 2026-12-01
---
# Hover and touch interactions

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md)

Complete inventory of all hover and touch interactions in Dynamic Views — what each does, which pointer types trigger it, and where the gating lives. Use this when adding new hover/touch behavior, debugging interaction on a specific device, or planning pointer support changes.

## Gating architecture

Two mechanisms — the JS gates `canHoverInput()`, `canHover()` and `canPrimaryHover()`, and CSS `@media (any-hover: hover)`.

Both use `any-hover`, which does NOT include an Apple Pencil on iPad: with only a Pencil connected, `(any-hover: hover)` is false while the Pencil still sends `pen` hover events and `(any-pointer: fine)` is true (measured on-device). Card hover intent is therefore wired through `canHoverInput()`, which adds the fine-pointer clause.

```
canHoverInput(el?)                   <- (any-hover: hover) OR (any-pointer: fine) -- adds the Apple Pencil
    |
    +- setupCardHoverIntent()        <- the card's one intent: setupHoverIntent(), pointer events + isHoverPointer() filter
    |   +- setInteractSource(el, 'hover', ...)
    |   |   +- .interact-hover       <- source flag (hover input only)
    |   |   +- .interact             <- derived union
    |   +- subscribers (subscribeCardHoverIntent)
    |       +- hover-intent preloading
    |       +- Slide cover wheel listener   <- only where canHover() holds
    |       +- poster reveal                <- only where canPrimaryHover() holds

canHover(el?)                        <- matchMedia('(any-hover: hover)')
    |
    +- title precise hover
    +- Slide cover wheel gestures wait for the card's hover intent

canPrimaryHover(el?)                 <- matchMedia('(hover: hover)') -- mouse/trackpad only
    +- subscribeCardHoverIntent()
        +- .poster-hover-active      <- class on card (too transient for pen)

scrub surface                        <- render-time: multi-image and (mobile or scrub navigation), no hover gate
    +- onPointerEnter/Move/Leave + isHoverPointer() filter
```

```
setupTouchPress()                    <- pointer events, isTouchPointer() filter
+- setInteractSource(el, 'press', ...)
    +- .interact-press              <- source flag
    +- .interact                    <- derived union (never .interact-hover)
```

```
@media (any-hover: hover)         <- CSS gate: cursor gating, Slide nav arrows, non-card UI
    +- .interact scoped            <- compound selector (JS class + browser state)
```

## `.interact` and its source classes

`.interact` means "the user is engaging this card". Three independent interactions can say so, and each owns a flag class:

| Source | Flag class | Set by |
| --- | --- | --- |
| `'hover'` | `.interact-hover` | `setupCardHoverIntent` (`hover-and-touch.ts`, wired by `shared-renderer.ts`), the image viewer close, released by `drag.ts` |
| `'press'` | `.interact-press` | `setupTouchPress` (`shared-renderer.ts`) |
| `'reveal'` | `.interact-reveal` | `handlePosterTapReveal` (`poster.ts`) |

`.interact` is **derived** — it is the union of the three flags, recomputed by `setInteractSource(el, source, active)` in `hover-and-touch.ts`. Nothing writes `.interact` directly.

### Why the union exists

The sources run concurrently. A tablet with a trackpad wires hover intent *and* touch press to the same card, so a finger tap and a stationary trackpad pointer can hold it at once. When each source wrote `.interact` itself, every exit was unconditional: the tap's release stripped the class while the pointer still hovered, and the card could not recover — `setupHoverIntent`'s `hasMoved` latch only re-arms on a `pointerleave`/`pointerenter` round trip, so only leaving and re-entering the card fixed it.

Deriving `.interact` from the flags makes each exit answer for its own source only.

`.interact-restore` is **not** a source. It sets `transition: none` and is added and removed around a forced reflow inside one synchronous block in `closeImageViewer` — a transition suppressor, nothing more.

The image viewer is not a source either. `viewer-active` makes the card hover intent's deactivation (`setupCardHoverIntent`) early-return, so the real `pointerleave` is swallowed under the overlay and never fires again; the image viewer's close is standing in for that missing exit. Of the three sources it moves the **hover** source only, and with the cursor off the card it ends the card's whole hover as a leave would (`endCardHover`): keyboard navigation's hovered card and a Slide cover's wheel listener go with it.

### `.interact` vs `.interact-hover` in CSS

| | `.interact` | `.interact-hover` |
| --- | --- | --- |
| Set by `setupCardHoverIntent` | Yes (via the union) | Yes |
| Set by `setupTouchPress` | Yes (via the union) | **No** |
| Meaning | Hover OR touch press OR poster reveal | Hover input only (mouse, trackpad, pen in hover range) |
| Gates | Hover colors, card background, elevation, cursors, Slide nav arrows | Cover and poster image zoom (desktop only — see below) |

`interact-hover` is always a subset of `interact` — nothing sets it alone. Selectors that should answer both a mouse and a finger keep using `interact`; only effects that must never fire from a finger use `interact-hover`. The same split holds in JS: the Slide navigator's wheel guard never reads the union, which would let a finger press unlock a trackpad gesture. It subscribes to the card's hover intent instead (`subscribeCardHoverIntent`), which filters on `isHoverPointer`, and keeps its wheel listener attached only while that hover intent holds.

### Why `interact-hover` exists

Image zoom on a touch press looks like a glitch, but no device-level test alone can tell a hovering pointer from a finger on the same device. `@media (any-hover: hover)` and `Platform.isMobile` describe the *device*, and a touchscreen laptop is simultaneously hover-capable and touch-capable — a device test either kills the zoom for the trackpad or keeps it for the finger.

The correct predicate is the input that produced the event, and `setupHoverIntent` already applies it: every listener is filtered through `isHoverPointer()`, which rejects touch and pressured pen. `interact-hover` simply publishes that filter's verdict as a class the CSS can read.

That predicate is not the whole gate for cover and poster zoom, though: those rules also require `body:not(.is-mobile)`, so the zoom is desktop-only regardless of input — on an iPad, neither a trackpad move nor a finger press zooms, even though the trackpad still sets `interact-hover`. `interact-hover` remains load-bearing on desktop, where it is what keeps a touchscreen laptop's finger press from zooming an image a mouse would, and it still gates the other `interact-hover`-only effects (title accent, URL button hover background, the multi-image indicators' hide during a hover scrub) on mobile.

### Write sites

Every one of these goes through `setInteractSource`. A stranded `interact-hover` holds a card zoomed after the pointer has gone, so the hover source needs an exit on every path where `pointerleave` will not arrive:

| Site | Source | What it does |
| --- | --- | --- |
| `setupCardHoverIntent` activate/deactivate (`hover-and-touch.ts`) | `hover` | Claims on the first `pointermove`, releases on `pointerleave` (after the `viewer-active` early return) |
| `shared-renderer.ts` touch press activate/deactivate | `press` | Claims on `pointerdown`, releases on that press's own `pointerup`, `pointercancel` or `pointerleave`, or on a `dragstart` from the card, after the min-visible window. The leave is for a pen: a finger is captured by the card it presses, so its lift always arrives there, but a pen is not, and one slid off the card and lifted elsewhere sends the card no `pointerup`. A drag takes the pen outright: Chromium then sends the card none of the three, so `dragstart` ends the press |
| `poster.ts` `handlePosterTapReveal` | `reveal` | Claims on the revealing tap, releases on the dismissing tap and when another card takes the reveal |
| `image-viewer.ts` close, tracked cursor over card | `hover` | Re-claims — standing in for the `pointerenter` the overlay ate. Hover only, never press or reveal |
| `image-viewer.ts` close, cursor outside card or untracked | `hover` | Ends the card's hover through `endCardHover`, as its leave would — `pointerleave` already fired under the overlay and will not fire again |
| `drag.ts` card, tag and property-link dragstart | `hover` | Releases on dragstart — a drag captures the pointer, so no `pointerleave` arrives |
| `drag.ts` URL button dragstart | `hover` | Releases synchronously (`poster-hover-active` stays deferred) |

Drag start releases the hover source alone, not the card's whole hover: keyboard navigation's hovered card and a Slide cover's wheel listener wait for the card's next leave. The URL button's drag must defer the `poster-hover-active` removal — removing it synchronously aborts the drag — and an `endCardHover` there would run the poster reveal's deactivate at once.

The image viewer's close is gated on `canHoverInput(embedEl)`, the same test that wires the card's hover intent, not on `Platform` — a tablet with a trackpad or an Apple Pencil is `Platform.isMobile` **and** hover-capable, and gating on the platform left exactly those devices holding state with no path out of it.

The close trusts only a hover pointer's position: a mouse, a trackpad, or a Pencil in hover range, tracked over the overlay and dropped when it leaves. A finger never supplies one, so with no hover pointer left over the card the close releases. See [image-viewer.md](../arch/image-viewer.md) for what the tracker records.

`setupTouchPress` and `handlePosterTapReveal` never touch the hover source. Releasing it from a tap would snap the zoom off mid-hover on a hybrid device, and `setupHoverIntent`'s `hasMoved` latch would not re-arm until the pointer left and re-entered.

## Pointer type support

`isHoverPointer(e)` in `hover-and-touch.ts` filters pointer events:


| `pointerType`        | Accepted | Why                                      |
| -------------------- | -------- | ---------------------------------------- |
| `mouse`              | Yes      | Mouse/trackpad always hovers             |
| `pen` (pressure 0)   | Yes      | Pen in hover range (not touching screen) |
| `pen` (pressure > 0) | No       | Pen contact = tap/draw, not hover        |
| `touch`              | No       | Finger has no hover state                |


`isTouchPointer(e)` in `hover-and-touch.ts` filters for touch press:


| `pointerType`        | Accepted | Why                                 |
| -------------------- | -------- | ----------------------------------- |
| `touch`              | Yes      | Finger press = touch interaction    |
| `pen` (pressure > 0) | Yes      | Pen contact = a press               |
| `pen` (pressure 0)   | No       | Pen in hover range uses hover path  |
| `mouse`              | No       | Mouse uses hover path               |


Pressure is only checked for `pen` — mouse and touch are filtered by `pointerType` alone.

## Device behavior matrix


| Device                            | `canHover()` | Hover styles parsed | Hover activates    | Touch press |
| --------------------------------- | ------------ | ------------------- | ------------------ | ----------- |
| Desktop (mouse/trackpad)          | Yes          | Yes                 | Yes (mouse)        | --          |
| iPad + Magic Keyboard             | Yes          | Yes                 | Yes (trackpad)     | Yes         |
| iPad + Apple Pencil (no trackpad) | No           | No                  | Yes (pen hover, via `canHoverInput()`) | Yes |
| iPad + both                       | Yes          | Yes                 | Yes (trackpad+pen) | Yes         |
| iPad (touch only)                 | No           | No                  | No                 | Yes         |
| iPhone (touch only)               | No           | No                  | No                 | Yes         |
| Android + S Pen                   | Yes          | Yes                 | Yes (pen hover)    | Yes         |
| Android (touch only)              | No           | No                  | No                 | Yes         |


## Interaction inventory


| Interaction                                                                | Pointer (mouse/trackpad)                          | Pen (hover)                                          | Touch (press)                         |
| -------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------- | ------------------------------------- |
| **Card hover/touch intent** -- `.interact` class, gates all card effects   | `setupCardHoverIntent` via `canHoverInput`        | `setupCardHoverIntent` via `canHoverInput` + `isHoverPointer` | `setupTouchPress` via `isTouchPointer` |
| **Card hover-input intent** -- `.interact-hover` class, gates image zoom    | `setupCardHoverIntent` via `canHoverInput`        | `setupCardHoverIntent` via `canHoverInput` + `isHoverPointer` | -- (never set by touch)               |
| **Title accent** (open-on-title)                                           | CSS `.interact-hover .card-title a.is-title-hover-hit` | Same (class set by pen hover)                    | -- (touch gets `:active` opacity)   |
| **File path segment hover color** (subtitle + property values)             | CSS `.interact` scoped                            | Same                                                 | `.interact`                          |
| **Card background hover** (hardcoded strengthen)                           | CSS `.interact`                                    | Same                                                 | `.interact`                          |
| **Card elevation + enlarge** (scale/translate)                             | CSS `.interact`                                    | Same                                                 | `.interact`                          |
| **Card border hover**; **Show shadow on hover only** (`dynamic-views-card-shadow-hover-only` drops the resting shadow on `.card:not(.interact)`) | CSS `.interact` scoped                            | Same                                                 | `.interact` (the shadow shows while a card is pressed or its poster revealed) |
| **Cover hover zoom**                                                       | CSS `.interact-hover` scoped, desktop only (`body:not(.is-mobile)`) | No — mobile is gated off regardless of pen hover | --                                   |
| **Poster image zoom**                                                      | CSS `.interact-hover` scoped, desktop only (`body:not(.is-mobile)`) | No — mobile is gated off regardless of pen hover | -- (tap-to-reveal uses `.poster-revealed`) |
| **Tag hover colors** (property-row tags only; subtitle tags are plain text and have no hover) | CSS `.interact .card-properties .tag:is(:hover, :active)` | Same                                         | `.interact` + `:active`             |
| **Property link hover**                                                    | CSS `.interact .property a:is(:hover, :active)`   | Same                                                 | `.interact` + `:active`             |
| **URL button hover bg** (on the card's surface, no image behind it)         | CSS `.card.interact-hover .card-url-button:is(:hover, :active)` | Same                                | -- (never set by touch)             |
| **URL button hover bg** (over a cover, an unstacked right thumbnail, a poster or a backdrop) | CSS `.interact` scoped, one arm per image format  | Same                                                 | `.interact` + `:active`             |
| **Title link press opacity** (open-on-title)                               | CSS `.card-title a:active` (brief flash on click)  | Same                                                 | CSS `.card-title a:active` (sustained on press) |
| **Pointer cursor gating**                                                  | CSS `.interact` scoped (hover-only)               | Same                                                 | --                                   |
| **Poster content scroll** -- `overflow-y: auto` on hover                   | CSS `.poster-hover-active`, subscribed to the card's hover intent via `canPrimaryHover` | No (tap-to-reveal)                                   | --                                   |
| **Poster overlay reveal**                                                  | CSS `.poster-hover-active` via `canPrimaryHover`  | No (tap-to-reveal)                                   | --                                   |
| **Poster content display reveal**                                          | CSS `.poster-hover-active` via `canPrimaryHover`  | No (tap-to-reveal)                                   | --                                   |
| **Slide nav arrow reveal**                                                 | CSS `.interact` scoped (hover-only)               | Same                                                 | --                                   |
| **Dark-mode image dim reveal** (Dim images in dark mode setting) -- opacity to 1 | CSS `.interact` class (no media query); `.viewer-active` while the image viewer is open | Same                                                 | `.interact`; `.dynamic-views-swiped` after a swipe |
| **Cover/thumbnail scrubbing** (hover)                                      | `onPointerMove` + `isHoverPointer`                | Same                                                 | --                                   |
| **Cover/thumbnail scrubbing** (touch)                                      | --                                                 | --                                                    | `.swipe-active` (horizontal swipe > 10px) |
| **Slide wheel gesture guard**                                              | `requiresHoverIntent` flag via `canHover`, subscribed to the card's hover intent | Same                                  | --                                   |
| **Image preload on hover** (Slide covers + scrubbing images)              | Subscribed to the card's hover intent via `canHoverInput` | Same                                         | --                                   |
| **Hover state restore after closing image viewer**                         | Re-claims the `hover` source on dismiss over the card; ends the card's hover (`endCardHover`) off it | Same | --                                   |
| **Drag hover cleanup** -- releases the `hover` source and strips `.poster-hover-active` on drag start | Reactive cleanup (not a gate)   | Same                                                 | --                                   |
| **Keyboard nav activation** -- hover-to-start                              | `setupCardHoverIntent` via `canHoverInput`        | Same                                                 | --                                   |
| **Card container z-index stacking** -- `.has-hover-card`                   | `setupCardHoverIntent` (Bases only)               | Same                                                 | `setupTouchPress` (Bases only)       |
| **Non-card UI hovers** (plugin settings)                                   | CSS bare `:hover` in `@media (any-hover: hover)`  | CSS `:hover` fires for pen proximity                 | system `:active`                     |

The row above is gated by `.interact` because it is the plugin's own **Dim images in dark mode** setting revealing on hover/touch. The dim reaches pictures only, in covers, thumbnails and posters: a color, icon or text surface is not an image and never dims, and a backdrop never dims because its overlay already darkens the picture. Two more states hold an image at full strength:

- **`.viewer-active` on the card**: the image viewer's source card stays at full strength while the viewer is open. The close teardown removes the class in the same task as the viewer's own full-strength image, so the card fades down to the dim rather than switching.
- **`.dynamic-views-swiped` on a `.card-cover` or `.card-thumbnail`**: a surface a touch swipe navigated stays at full strength until its multi-image icon returns — scroll, a tap elsewhere, the pane losing focus, or another card's swipe. `claimIndicator()` sets both marks and every restore clears both; see [image-navigation.md](../arch/image-navigation.md#indicator-exclusivity-and-restore).

A theme's own image dimming is suppressed separately and unconditionally — not by any interaction class — see [image-loading.md](../arch/image-loading.md#invariants) invariant 12.


## JS call sites


| File                 | What                                    | Gate                                     |
| -------------------- | --------------------------------------- | ---------------------------------------- |
| `shared-renderer.ts` | Card hover intent (Bases), `setupCardHoverIntent` — wired before every subscriber below, since a subscription made earlier is dropped | `context.canHoverInput` — the render's `canHoverInput()`, read once per render |
| `shared-renderer.ts` | Card touch press (Bases)                | Always (pointer events filter internally). With Open file on title on mobile, a filter accepts only a press inside `.card-title` or on the URL button: the button is actionable too, and without it its press never set `interact`, so its touch background never showed. A press on it gives the card the effects a title press does (border step, image dim lift, over-image link dims), by design |
| `hover-and-touch.ts` | Card touch press suppression on a swipe surface | `closest(SWIPE_SURFACE_SELECTOR)` -- `.card-thumbnail.multi-image, .card-cover.multi-image, .card-cover-slide` |
| `shared-renderer.ts` | Poster reveal (Bases), subscribed to the card's hover intent | `context.canPrimaryHover` — the render's `canPrimaryHover()`, which implies the card intent's gate |
| `shared-renderer.ts` | Scrubbing gate, covers + thumbnails (Bases) | No gate (multi-image + setting/mode)  |
| `shared-renderer.ts` | Hover scrub handlers (Bases)            | `isHoverPointer(e)`                      |
| `multi-image/scrub.ts` | Touch scrub handlers (shared)       | `canPointerSwipe(e, isMobile)`: a finger alone on mobile, `isTouchPointer(e)` elsewhere. `isMobile` is the renderer's `app.isMobile`, the test that chose Scrub |
| `multi-image/steps.ts` | Visibility reset IO (shared) — registered by `setupScrubSurface()` for a scrub surface's touch swipe `reset`, and by `shared-renderer.ts` for the Slide navigator's `reset()` | Shared per-window IO via `getOwnerWindow`|
| `multi-image/slide.ts` | Wheel gesture hover guard, subscribed to the card's hover intent | `requiresHoverIntent`, the render's `canHover()` passed in by the renderer; the wheel listener then lives only while the card's hover intent holds |
| `multi-image/preload.ts` | Image preload on hover, subscribed to the card's hover intent | `hoverCapable`, the render's `canHoverInput()` passed in — `setupImagePreload()` wires nothing without it |
| `image-viewer.ts` | Close with the cursor off the card ends the card's hover (`endCardHover`) | `canHoverInput(original)` |


## CSS files with `@media (any-hover: hover)`


| File                          | Scope                                                            |
| ----------------------------- | ---------------------------------------------------------------- |
| `_hover-and-touch.scss`       | Cursor gating (card-level effects are unwrapped)                 |
| `_tags.scss`                  | List tag hover (card tag hover unwrapped)                        |
| `_properties.scss`            | List/heading segment hover (card hover unwrapped)                |
| `_utilities.scss`             | Embed block hover (suppresses box-shadow + edit button) |
| `card/_core.scss`             | (Card border hover and the hover-only shadow rule unwrapped)     |
| `card/_url-button.scss`       | URL button pointer-events gating, drag suppression (the hover background is unwrapped, keyed on `.interact-hover`) |
| `card/_cover-elements.scss`   | Cover hover zoom transition (trigger unwrapped)                  |
| `card/_poster.scss`           | Content scroll, overlay reveal, content display, will-change     |
| `card/_multi-image.scss`        | Nav arrows, cover image transition, hover zoom cancel (the hide of both multi-image indicators is unwrapped, keyed on `.interact-hover`) |



## Adding a new hover/touch interaction

1. **Card-scoped (hover + touch)**: Place CSS OUTSIDE `@media (any-hover: hover)`. Use `.interact` as the card-level gate. For child elements, use `:is(:hover, :active)` to cover both hover and touch press.
2. **Card-scoped (hover only, by device)**: Place CSS inside `@media (any-hover: hover)`. Use `.interact` as part of the selector. Keep cursor gating, Slide nav arrows, and other hover-only features here.
3. **Card-scoped (hover only, by input)**: Use `.interact-hover` with no media query, for effects that must never fire from a finger on a device that also has a trackpad or pen. Keep the transition and `will-change` declarations OUTSIDE that gate — transitions are bidirectional, and one that exists only while the class is present animates in and snaps out.
4. **Non-card UI**: Add CSS inside `@media (any-hover: hover)` with bare `:hover`. No JS changes needed.
5. **JS-gated behavior**: Check `canHover(el)` before attaching hover listeners. Use `isHoverPointer(e)` inside pointer event handlers to filter touch and pen contact.
6. **New pointer event listeners**: Use `pointerenter`/`pointermove`/`pointerleave` -- never `mouseenter`/`mousemove`/`mouseleave`.
7. **Touch press feedback**: Touch press is handled automatically by `setupTouchPress()`, which claims and releases the `press` source on `pointerdown`/`pointerup`. No per-interaction JS is needed -- just ensure the CSS responds to `.interact`.
8. **A new source of `.interact`**: Add it to `InteractSource` in `hover-and-touch.ts` and write it through `setInteractSource()`. NEVER add or remove `.interact` directly -- an unconditional write strips the class while another source still holds it, and hover intent cannot re-arm without a pointer round trip.
9. **Something that waits on a card's hover intent**: Subscribe with `subscribeCardHoverIntent(cardEl, { onActivate, onDeactivate })` after the renderer's `setupCardHoverIntent`, never a second `setupHoverIntent` on the card. One intent per card keeps one set of pointer listeners and one first-move check, and the exits that produce no leave (the image viewer close) reach every subscriber through `endCardHover`.
