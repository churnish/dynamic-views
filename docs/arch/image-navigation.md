---
title: Image navigation
description: Card cover image slideshow — navigation, gesture detection, animation, the per-element frame record, native frame preloading with its blob fallback and the reasons behind its scheduling, failed image recovery, and visibility reset.
author: 🤖 Generated with Claude Code
updated: 2026-11-23
---
# Image navigation

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md)

## Overview

The slideshow system enables multi-image navigation on card covers in Grid and Masonry views. All four cover positions are eligible — top, bottom, left and right. It supports arrow clicks, trackpad/wheel gestures, and touch swipes with animated transitions between images. The system spans two files: `src/core/slideshow.ts` (navigator, gesture detection, animation, preload, external blob cache) and `src/core/hover-and-touch.ts` (hover and touch interaction utilities). The renderer (`src/bases/shared-renderer.ts`) wires up the shared slideshow functions and registers each multi-image surface with the shared visibility reset IntersectionObserver in `src/core/multi-image-nav.ts`.

### Relationship to the image viewer

The image viewer has its own navigation over the same image sets — arrow keys and swipes, both on every platform, the latter through the touch route of the merged gesture backend rather than a mobile-only one — see [Navigation](image-viewer.md#navigation). Two boundaries matter:

- **Indices are independent.** The image viewer tracks its own index; stepping in the image viewer never advances the card's navigator, and closing the image viewer leaves the card where it was.
- **The image viewer holds a snapshot, not the card's live array.** `setViewerImageSet()` registers the card's live `PreloadState` at render time; the copy of its `imageUrls` is taken later, in `openImageViewer`, so the in-place splices this document's failed image handling performs cannot shift the image viewer's indices mid-session.

The two share the global `brokenImageUrls` skip set, the only record of failed frames either keeps. A card's next draw clears its own frames from it, so each draw tries them again.

## Files

| File                             | Role                                                                  |
| -------------------------------- | --------------------------------------------------------------------- |
| `src/core/slideshow.ts`        | Navigator, gesture detection, animation, preload, external blob cache |
| `src/core/multi-image-nav.ts`  | Touch swipe-to-advance, hover scrub helpers, visibility reset IO |
| `src/core/multi-image-icon.ts` | Corner icon hidden state: exclusivity slot, restore, shared scroll listener |
| `src/core/frame-state.ts`      | Which frame each multi-image `<img>` shows or awaits; the one write path for scrub and Slide `src` — see [Frame record](#frame-record-frame-statets) |
| `src/core/hover-and-touch.ts`  | Hover and touch interaction utilities                                 |
| `styles/card/_slideshow.scss`    | Animation keyframes, nav arrows, cover icon, the glyph both indicators draw, their hidden state after a swipe (`.dynamic-views-icon-hidden`), hover zoom cancel |
| `styles/card/_previews.scss`     | Thumbnail indicator: hidden by default, shown and positioned on a `.multi-image` thumbnail, hidden during a hover scrub |
| `src/bases/utils.ts`             | `setupIndicatorRestoreTriggers()` — tap-elsewhere and focus-loss restore wiring |

## Cover navigation modes

Multi-image covers navigate in one of two modes, chosen by the plugin's **Cover navigation mode** setting (`coverNavigation`). All four cover positions honour both.

| Mode | Body class | Interaction | Engine |
|---|---|---|---|
| Scrub (default) | `dynamic-views-cover-navigation-scrub` | Pointer X position across the cover picks the frame; touch swipes advance one image | `multi-image-nav.ts`, shared with thumbnails |
| Slide | `dynamic-views-cover-navigation-slide` | Hover arrows, wheel/trackpad gestures, touch swipe | `slideshow.ts`, described by the rest of this document |

`shared-renderer.ts` reads `settings.coverNavigation === 'scrub'` directly — and unconditionally on mobile, regardless of the setting: Slide's hover arrows and wheel/trackpad gestures have no mobile equivalent, so the setting is desktop-only there too. `coverNavigation` is in `RENDERED_DISPLAY_KEYS`, so switching it re-renders cards.

Scrub mode reuses the thumbnail path wholesale: `renderCoverWrapper` creates a plain `.card-cover` and hands `renderImage` the capped URL array, which builds the dual `slideshow-img` pair, wires hover scrub and `setupTouchSwipeNavigation`, and calls `setViewerImageSet`. The cover gets `.multi-image` and, unless the icon is hidden, a `.slideshow-icon`. It does NOT get nav arrows or wheel gestures. It does get the hover zoom, applied as `scale` rather than `transform` so it cannot fight the frame slide animation, and only on the frame the hover started on — the first frame change cancels it.

The **Disable image navigation** setting (`disableImageNavigation`) still turns off both modes, on every platform: `shared-renderer.ts` reads it at render and wires no navigation, so no class is involved. The mode dropdown itself is hidden on every mobile device, not just phones, since the setting it controls no longer has any effect there — Scrub is what mobile always renders.

### URL button dead zone

Some layouts park the URL button over the image, where it sits directly in the pointer's path. `getDeadRect()`, inside `renderImage` ([shared-renderer.ts](../../src/bases/shared-renderer.ts)), carves out a rectangle around that button which the hover scrub ignores. The pointer is tested against it with `pointInRect()` ([point-in-rect.ts](../../src/utils/point-in-rect.ts)), an edge-inclusive test the image viewer's close restore shares.

- **Eligibility is an intersection test.** The button's rect is tested against the image's rect, and no zone exists when the two do not overlap. The layouts that keep the button in the header away from the image are exactly the ones that need no zone, so naming none of them keeps layouts nobody has thought of yet correct for free.
- **Geometry comes from live rects.** The zone is flush to the card's top and right edges, inset from the button on the left by the button's own right-hand gap and below it by the button's own top gap, then clipped to the image on every side. Card padding is a plugin setting slider and the button's box is bigger on mobile, so any literal would be wrong at most settings.
- **`pointermove` freezes the frame, it does not reset it.** While the pointer is inside the zone the handler returns before computing an index, so travelling to the button no longer drags the frame along with the pointer. The frame the user scrubbed to is still the one on screen when they come back.
- **A `pointerleave` inside the zone is not a leave.** The button is not a descendant of the image, so moving onto it fires `pointerleave` on the image. When the event's coordinates fall inside the zone the handler returns early: no reset to the first image, no `.scrub-hover` removal, no rect invalidation, and no touch state sync. Clipping the zone to the image is what tells the two exits apart — a pointer moving onto the button reports a point inside the image, while a geometric exit reports one outside it altogether.
- **The zone is measured once per hover.** `cachedDeadRect` is `undefined` until first needed and `null` for a card that has none. It is invalidated alongside `cachedRect` on `pointerenter` and on a real `pointerleave`, so a button that `updateUrlButton()` has added or removed since the last hover cannot leave a stale zone behind.

### Image cap

Both covers and thumbnails cap at `MAX_MULTI_IMAGES` (10) from `src/core/constants.ts`. It is a compile-time constant, applied in `content-loader.ts` (embed limit + final slice), `image-extraction.ts` (probe and result bounds), and at both `renderImage` call sites. There is no user-facing setting for it.

## Navigator state

`createSlideshowNavigator(opts)` returns `{ navigate, reset }` and closes over:

| Field                        | Type                                    | Purpose                                                                                     |
| ---------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------- |
| `currentIndex`               | `number`                                | The frame on screen's index as of the last step. A step starts from the frame on screen, found by value (`stepFromShownFrame`), so this is only the fallback once the set no longer holds that frame nor either of its neighbors |
| `currentNeighbors`           | `FrameNeighbors \| null`                | The entries either side of the frame on screen when it was shown. A splice below the frame shifts `currentIndex`, never these, so they place its successor once the frame itself is spliced out |
| `isAnimating`                | `boolean`                               | Active animation flag                                                                       |
| `lastWrapFromFirstTimestamp` | `number \| null`                        | Timestamp of last First-to-Last wrap (undo window)                                          |
| `activeAnimationTimeout`     | `number \| null`                        | setTimeout ID for animation completion                                                      |
| `activeExitClass`            | `string`                                | Exit animation CSS class currently applied                                                  |
| `activeEnterClass`           | `string`                                | Enter animation CSS class currently applied                                                 |
| `activeNewIndex`             | `number`                                | Target index being animated toward                                                          |
| `activeNeighbors`            | `FrameNeighbors \| null`                | The target's neighbors, which become `currentNeighbors` when the slide finishes             |
| `stepsStarted`               | `number`                                | Steps started so far, so a frame that fails can tell whether a newer step has already left it |
| `pendingMoveOn`              | `{ timeoutId, hiddenEl } \| null`       | The move-on a failed incoming frame armed, and the element it hid. Only the latest step arms one, and every newer step, or a reset that finds a first frame, cancels it and unhides the element |
| `frameListeners`             | `Map<HTMLImageElement, AbortController>` | Each element's listeners for the frame it holds, on one controller per frame, so the listener of a pair that never fired cannot run on a later frame's events. Per element rather than per step: a frame keeps its listeners through its exit slide, where a failure must still be marked broken |
| `pendingTimeouts`            | `Set<number>`                           | All pending timeouts for consolidated abort cleanup                                         |
| `animationDuration`          | `number`                                | `opts.animationDuration`, read by the renderer; `SLIDESHOW_ANIMATION_MS` (300ms) when omitted |

## Gesture state (wheel/trackpad)

`setupSwipeGestures()` closes over:

| Field                  | Type                                    | Purpose                                        |
| ---------------------- | --------------------------------------- | ---------------------------------------------- |
| `accumulatedDeltaX`    | `number`                                | Horizontal scroll accumulation during gesture  |
| `lastDeltaX`           | `number`                                | Previous deltaX for direction change detection |
| `navigatedThisGesture` | `boolean`                               | One navigation per gesture flag                |
| `peakSinceNav`         | `number`                                | Peak \|deltaX\| since last navigation          |
| `inDecayPhase`         | `boolean`                               | Currently in velocity decay detection          |
| `decayEventCount`      | `number`                                | Wheel events since entering decay phase        |
| `minSinceDecay`        | `number`                                | Minimum \|deltaX\| during current decay phase  |
| `gestureResetTimeout`  | `ReturnType<typeof setTimeout> \| null` | Quiet period timeout for gesture end           |
| `requiresHoverIntent`  | `boolean`                               | The render's `canHover()` (`(any-hover: hover)`), read once per render and passed in: when true, the wheel listener exists only while the card holds hover intent (parameter) |
| `cardEl`               | `HTMLElement`                           | Card whose hover intent attaches and detaches the wheel listener (parameter) |

See [hover-and-touch.md](../patterns/hover-and-touch.md) for the `canHover()` gating architecture this flag participates in.

## DOM structure

Dual stacked images with z-index layering:

```html
<div class="card-cover card-cover-slideshow">
  <div class="dynamic-views-image-embed">
    <img class="slideshow-img slideshow-img-current" />
    <!-- z-index: 2 -->
    <img class="slideshow-img slideshow-img-next" />
    <!-- z-index: 1 -->
  </div>
  <div class="slideshow-nav-left">...</div>
  <div class="slideshow-nav-right">...</div>
  <div class="slideshow-icon">...</div>
</div>
```

Next image is `visibility: hidden` when not animating (empty `src` would show broken icon).

## Frame record (`frame-state.ts`)

The Slide pair above, and a scrub surface's pair, reuse two `<img>` elements for every frame, so an element's `src` cannot say which entry of the image set it holds: a blob URL, a raw URL read back in its serialized form and a cleared `src` all differ from the entry itself. `src/core/frame-state.ts` keeps that answer in a module-scope `WeakMap` keyed by element, one `FrameEntry` per element:

| Field | Holds |
|---|---|
| `raw` | The image set's own entry — the frame the element shows or waits on |
| `src` | Exactly what the element was given for it, a blob URL or the raw URL — or `null` while the frame waits on its download |

**The one write path for scrub and Slide `src`.** Every write to those elements' `src` goes through three writers, which keep the record in step with it:

| Writer | Effect |
|---|---|
| `assignFrame(el, raw, src, { keepLoading })` | Sets `src` and records the frame, unhides the element, and ends `scrub-loading` unless `keepLoading` leaves it for the caller's own `load` listener |
| `awaitingFrame(el, raw)` | Records the frame with `src: null` and adds `scrub-loading`, leaving `src` alone |
| `clearFrame(el)` | Empties `src`, forgets the frame and ends `scrub-loading`. An element already empty is left alone, since rewriting an empty `src` fires another `error` |

The one exception is `streamFrame`'s `removeAttribute('src')`, followed at once by `assignFrame` — see [Streaming into an emptied element](#streaming-into-an-emptied-element).

**Reads go through accessors, never through `src`:**

- **`frameRaw(el)`**: the entry the element holds or waits on.
- **`awaitsFrame(el, raw)`**: whether the element waits on that entry's download.
- **`heldFrame(el)`**: the record, but only while the element still carries the source recorded for it. It compares the `src` attribute, which reads back exactly what was assigned, never the getter's serialized form.
- **`roleElements(surface)`**, **`slideshowElementsOf(embed)`**: the two elements by role, current and next, re-read on every use because a finished slide swaps them.

The image viewer reads the record too, from the card's own element: `locateCardFrame()` resolves its opening index from `frameRaw`, and an open onto a frame the card still awaits checks `awaitsFrame` — see [Index independence](image-viewer.md#index-independence). The module stands alone because `slideshow.ts` and `multi-image-nav.ts` both write through it, and `multi-image-nav.ts` already imports `slideshow.ts`.

## Animation sequencing

### Cancel-and-restart

If `isAnimating` when `navigate()` is called, `finishAnimation()` snaps the current animation to its end state, then the new animation starts immediately.

### `finishAnimation()`

1. Clear `activeAnimationTimeout`
2. Remove animation classes from both images
3. Swap role classes: current becomes next, next becomes current (`swapSlideshowRoles()`)
4. Clear `src` on the now-next element (`clearFrame()`)
5. Drop that element's frame listeners and hidden state, since the frame it held is gone
6. Update `currentIndex` to `activeNewIndex` and `currentNeighbors` to `activeNeighbors`
7. Set `isAnimating = false`

### Animation classes

| Class                   | Applied to | Direction           |
| ----------------------- | ---------- | ------------------- |
| `slideshow-exit-left`   | Current    | Next (direction 1)  |
| `slideshow-enter-left`  | Next       | Next (direction 1)  |
| `slideshow-exit-right`  | Current    | Prev (direction -1) |
| `slideshow-enter-right` | Next       | Prev (direction -1) |

Last-to-First wrap reversal: exit-right + enter-right (reversed direction to signal "rewind"). Controlled by `isWrapToFirst` detection.

### CSS animations

All four keyframes use `--dynamic-views-anim-duration-moderate` (plugin-derived variable, set to `var(--anim-duration-moderate, 300ms)` in [_variables.scss](../../styles/_variables.scss)) with `ease` timing and `forwards` fill mode. For timeout synchronization, the renderer reads the Obsidian variable `--anim-duration-moderate` once per render (`animDurationFor()`), from the first multi-image surface that asks — or its document's body, for a card built detached — and passes it in as `animationDuration`, to the Slide navigator and the scrub surface's touch swipe alike. An unset or non-positive value is passed as `undefined`, and the navigator falls back to `SLIDESHOW_ANIMATION_MS` (300ms); both resolve to the same value.

## Gesture boundary detection (peak + decay)

### Problem

Trackpad wheel events have decaying deltas at the end of a gesture. A new gesture also starts with rising deltas. Without boundary detection, the system cannot distinguish "gesture ending" from "new gesture starting" since both are continuous wheel event streams.

### Algorithm

1. Track `peakSinceNav = max(peakSinceNav, |deltaX|)` across all wheel events
2. Enter decay phase when `|deltaX| < peakSinceNav * 0.3` (`WHEEL_DECAY_RATIO`)
3. Track `minSinceDecay` as the minimum `|deltaX|` seen during decay
4. **Brief fluctuation recovery**: if `|deltaX| >= decayThreshold` within first 5 events (`WHEEL_DECAY_MIN_EVENTS`), exit decay (false alarm from sustained swipe)
5. **New gesture detected** when all three conditions met:
   - `decayEventCount >= 5` (`WHEEL_DECAY_MIN_EVENTS`)
   - `|deltaX| >= minSinceDecay * 3` (`WHEEL_RESUME_RATIO`)
   - `|deltaX| >= 15` (`WHEEL_RESUME_DELTA`)
6. On new gesture: reset `accumulatedDeltaX`, `navigatedThisGesture`, and all decay state

### Direction change

Immediate full reset if `sign(deltaX)` changes. Always intentional.

### Navigation trigger

`|accumulatedDeltaX| >= 5` (`WHEEL_SWIPE_THRESHOLD`). One navigation per gesture via `navigatedThisGesture` flag. Positive deltaX = next slide (trackpad convention).

### Quiet period fallback

150ms (`WHEEL_GESTURE_GAP_MS`) timeout with no wheel events resets all gesture state. Note: the quiet period reset does NOT clear `lastDeltaX`, so direction change detection works across gesture boundaries. This appears intentional — a new gesture in the opposite direction should still trigger a direction change reset.

### DevTools testing caveat

When testing wheel gestures via `dispatchEvent(new WheelEvent(...))` in DevTools, synchronous dispatches share gesture state — `navigatedThisGesture` persists across calls because the 150ms `gestureResetTimeout` never fires between them. Test navigation in isolation or add a 200ms delay between gesture sequences. Additionally, `e.defaultPrevented` is true for ALL horizontal wheel events the listener receives (not just navigated ones), so it is not a reliable proxy for "navigation happened." Check `src` changes or animation classes instead. On a hover-capable device the listener is attached only while the card holds hover intent, so a wheel event dispatched before hover intent arms reaches no listener at all.

## Looping

Navigation always wraps — forward past the last image returns to the first, backward past the first goes to the last. The skip loop for broken entries wraps the same way, bounded by an exhaustion guard. There is no opt-out: the former "Do not loop" toggles (cover and thumbnail) were removed, along with the boundary classes and dimmed-arrow styling that only existed to signal the clamped ends.

## Touch swipe

### Direction lock

Primary: `touch-action: pan-y` on `.card-cover-slideshow` (CSS, compositor-level). Browser handles vertical scroll natively, only horizontal gestures reach JS. Industry standard — used by Hammer.js, @use-gesture, Swiper.js.

Secondary: JS direction detection as fallback guard (see table below).

| Parameter           | Value                                 | Notes                                                                            |
| ------------------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| Swipe threshold     | 30px                                  | `TOUCH_SWIPE_THRESHOLD`                                                          |
| Direction detection | 16px                                  | `SWIPE_DETECT_THRESHOLD` — secondary JS guard, aligns with platform paging slop  |
| Horizontal test     | \|deltaX\| > \|deltaY\|               | Only after detection threshold                                                   |
| Direction mapping   | Swipe right = prev, swipe left = next | OPPOSITE of trackpad (natural scrolling)                                         |
| One per swipe       | `touchNavigated` flag                 | Reset on `touchstart`                                                            |

Slide only renders on desktop, so these touch listeners serve a desktop touchscreen alone. They call `preventDefault()` on a horizontal `touchmove` to hold the page still, and stop nothing: Obsidian's sidebar swipe reader is registered only on mobile, so there is no drawer gesture to keep out.

### Indicator exclusivity and restore

`multi-image-icon.ts` holds the hidden indicator in one module-scope `activeIndicator`. `claimIndicator()` sets it, hides the icon (`dynamic-views-icon-hidden`), marks its `.card-cover` or `.card-thumbnail` with `dynamic-views-swiped`, and restores the previously hidden one, so at most one indicator is hidden at a time across every card and every open view. `restoreActiveIndicator()` is the argument-free counterpart — safe to call when nothing is hidden. `releaseIndicator(el)` is the targeted form used by the scroll trigger: it always un-hides the element passed and clears its surface's mark, and clears the slot only if that element still holds it.

The surface mark is what **Dim images in dark mode** reads: a swiped cover or thumbnail stays at full strength until one of the triggers below brings its icon back, so the image and the icon always return together.

Only Scrub's touch swipe (`multi-image-nav.ts`) claims the slot now — Slide's own claim became unreachable once Slide moved to desktop-only, and `slideshow.ts` no longer imports from this module.

Four triggers bring the icon back:

| Trigger | Wired in | Gating |
|---|---|---|
| Another card's swipe claims the indicator | `claimIndicator()`, `multi-image-icon.ts` | Ungated — reached only from the touch swipe path |
| Vertical scroll of `.bases-view` | `addScrollIndicatorRestore()`, `multi-image-icon.ts` | Ungated, throttled to `SCROLL_THROTTLE_MS` |
| Tap anywhere that is not a cover or thumbnail | `setupIndicatorRestoreTriggers()`, `src/bases/utils.ts` | Ungated — every platform |
| The view's pane stops being the active leaf | `setupIndicatorRestoreTriggers()`, `src/bases/utils.ts` | Ungated — every platform |

The visibility reset IntersectionObserver is **not** among them. `observeVisibilityReset` runs the reset closure `setupTouchSwipeNavigation` returns, which restores the image to frame 0 but never touches `activeIndicator` — a card that scrolls out and back gets its icon back through the scroll trigger it necessarily crossed, not through the observer.

The last two are called once per view from the Grid and Masonry constructors, alongside the other container-level pointer wiring. They live for the view's lifetime rather than a render's: `containerEl` is created once and only emptied on re-render, so one delegated listener covers every card without accumulating, and `register`/`registerEvent` tear both down with the view.

Two details are load-bearing. The tap listener uses **capture phase** — card handlers call `stopPropagation()`, so a bubble-phase listener on the container would never see a tap that landed on a card. And it listens for **`pointerdown`, not `click`**, so it also fires for a tap that turns into a scroll or a long press. Taps inside `.card-cover` or `.card-thumbnail` are skipped: the user may still be working that image.

None of the wiring is platform-gated. A touch swipe is the only thing that hides the icon, and `canPointerSwipe` admits one off mobile too — a desktop touchscreen, for instance — so a desktop build can hide the icon exactly as a phone or tablet can, and needs the same triggers to bring it back. `restoreActiveIndicator()` itself is platform-agnostic, so the existing paths can share it.

`setupTouchSwipeNavigation`'s `claimIndicator()` call is the only place in `src/` that hides an icon now that Slide is desktop-only — its own claim in `setupSwipeGestures` was always gated on the `is-mobile` body class, so it never had one to lose. It also registers its restore through `addScrollIndicatorRestore()`.

The gate lives at that one call site: scrub reaches the hide only through `canPointerSwipe(e, isMobile)` — a finger alone on mobile, where a mouse, trackpad or pen hover-scrubs the same surface, and `isTouchPointer(e)` elsewhere — and registers its scroll restore unconditionally. The shared module is deliberately platform-agnostic and imposes no gate of its own.

## Undo window (First-to-Last-to-First)

### Problem

User rapidly navigates backward past the first image (First-to-Last wrap), then immediately navigates forward (Last-to-First wrap). The second wrap is accidental undo, not intentional — but the wrap reversal logic would reverse its animation direction, creating a confusing visual.

### Solution

- Track `lastWrapFromFirstTimestamp` when a First-to-Last wrap occurs (direction -1, currentIndex 0, newIndex last)
- Within `UNDO_WINDOW_MS` (2500ms), suppress `isWrapToFirst` reversal on the next Last-to-First navigation — treat it as normal forward navigation
- Requires 3+ images (2-image alternating direction feels glitchy)
- Not applied when `honorGestureDirection=true` (scroll/swipe always use gesture direction directly)
- Cleared on any non-wrap navigation

## Failed image handling

### Skipping broken frames

The navigator keeps no failure record of its own. Every step reads the global broken set below:

- **The skip loop.** `firstUnbrokenIndex()` (`viewer-navigation.ts`) walks from the landing index in the step's direction, wrapping, past every entry `brokenImageUrls` holds. It gives up after checking every entry, or on landing back on the frame on screen.
- **Exhaustion.** `isExhausted()` holds once every entry of the set is in `brokenImageUrls`, and a failure or a recovery step then runs `onAllFailed()`. A user step that finds nothing else to show is not exhaustion.
- **Marked, not spliced.** A frame the navigator showed that then fails — slid in (`moveOnFromIncoming`) or shown in place (`watchShownFrame`) — is marked broken and stays in the set. Only a background prefetch failure splices a frame out, see [Failures](#failures).
- **A single frame still navigates.** `navigateFrame` returns early only for an empty set, never for a set of one, because recovery after a splice must be able to land on the one frame left. A step from the frame on screen lands back on it, which the skip loop reports as `-1`, so a user step there does nothing.

### Global tracking (`brokenImageUrls` in [image-loader.ts](../../src/core/image-loader.ts))

> For the full broken URL tracking lifecycle, two-tier dedup cache, and aspect ratio caching, see [image-loading.md](image-loading.md).

- Module-scoped `Set<string>`, shared across cards/navigators
- `markImageBroken(url)` on load error
- `forgetBrokenUrls(urls)` at the start of every card draw, which then tries each of the card's frames again
- The only failure record the skip loop and `isExhausted()` read

### Error recovery flows

| Scenario                  | Behavior                                                                    |
| ------------------------- | --------------------------------------------------------------------------- |
| First image fails         | `watchShownFrame()` marks it broken, hides it and steps on in place: `navigateFrame(1, false, skipAnimation = true, userInitiated = false)` |
| Image fails mid-animation | `moveOnFromIncoming()` marks it broken and hides the incoming img. Unless a newer step has begun, it waits `animationDuration + 50ms`, then runs `navigateFrame(direction, honorGestureDirection, false, userInitiated = false)` |
| Skip-animation failure    | `watchShownFrame()` again: `navigateFrame(direction, honorGestureDirection, true, false)`, same direction |
| All images exhausted      | `onAllFailed()`, which the renderer answers with `scheduleAllImagesFailed()`; an exhaustion mid-slide also clears `isAnimating` |

### `slideshow-single` class

When broken images are detected and only 1 valid image remains, `.slideshow-single` is added to the slideshow wrapper. CSS hides the slideshow icon and both nav arrows.

## Preload scheduling

Each mounted multi-image card owns one `PreloadState` (`src/core/slideshow.ts`), created once by `createPreloadState()` alongside its navigator or scrub handlers and handed the window its card lives in, `getOwnerWindow(cardEl)`. The handle carries only the card's live `imageUrls` and its render `signal`. The worker bookkeeping behind it, `PreloadWork`, is private to the module:

| Field | Holds |
|---|---|
| `win` | The card's window, whose `Image` every worker load is built on |
| `pending` | The frames cold when the latest claim began, nearest the focus first, consumed front-first |
| `running` | Workers alive for this card, counted toward the cap |
| `inFlight` | Frames a worker has taken and neither settled nor stalled on |
| `loaded` | Vault frames whose load succeeded |
| `native` | Frames an element was given the raw URL of, seeded with the first frame |
| `nativeLoads` | Each web frame's worker `Image`, in flight or done, while the card holds the slot |
| `stalled` | Frames whose load outlived `PRELOAD_STALL_MS` |
| `deferred` | Frames held back to the next claim, retried after its other frames |
| `demands` | Display requests waiting for a worker to take their frame |
| `demandUrl` | The waiting frame on screen, taken ahead of anything in `pending` |
| `focus` | The frame the user last navigated to, and whether that navigation wraps |

Only one card's state may pull new downloads at a time, tracked by the module-scope `activePreload` reference. `claimPreload(state)` takes that slot unconditionally — even for a card with nothing left to fetch — because the interaction that calls it is itself the signal that the user has moved on to this card:

- **Preemption.** A card that loses the slot is not interrupted mid-load — a load in flight runs to its end, since its result is still used — but each worker checks `activePreload === state` between dequeues, so it stops pulling the *next* URL once preempted. Its demand, the frame on screen, is still taken.
- **Resume.** Each claim snapshots the frames cold at that moment — skipping warm, broken, in-flight, held and shown ones — and loads each once, nearest first. A frame that fails without an HTTP status, or natively while an element holds it, or whose fallback blob is evicted, during a claim is loaded on the next claim.
- **Concurrency cap.** A card runs at most `PRELOAD_CONCURRENCY` (2) workers: `claimPreload` spawns at most `PRELOAD_CONCURRENCY - work.running` new ones, so a re-claim while a preempted worker is still finishing its current load never exceeds the cap. Two rather than the whole set, because starting every frame at once was measurably worse on a phone, where the frame the user is about to reach competes with all the others for the same radio: on an iPhone with an 8-image card, the swipe landed before index 1 had arrived and showed the placeholder.
- **Idempotent.** `claimPreload` returns whether it actually started new work. Claiming an already-saturated active card, or a state with nothing left to load, returns `false` — but the claim still takes the slot, so it still bumps the previous holder.
- **Stall release.** A load that outlives `PRELOAD_STALL_MS` (30s) frees its slot and keeps running, and a late result is still used. A popout closing mid-load leaves its `Image` unsettled, with neither `load` nor `error`: the stall frees that slot, while the card's `signal` aborts with the leaf.

### Why one card at a time

Scheduling is **preemption**, chosen on purpose: only the card most recently interacted with starts new downloads, a card left behind finishes its loads in flight and stops pulling, and re-engaging a card resumes where it stopped.

- **Motivation**: on a slow iPhone connection, a pair of workers per card split the bandwidth evenly, so the card on screen got half while the card the user had left kept fetching images they rarely return to.
- **Rejected alternatives**: a three-tier priority queue (in flight, most recent, the rest) and a standalone global cap on loads in flight. The tiers collapse — a load in flight is never canceled, since its result is still used, so "started wins" holds on its own — and ordering a queue presupposes a cap to create one. Preemption bounds the fan-out without either.
- **A snapshot, not a live scan**: each claim fetches the frames cold at that moment, once each. A frame the blob fallback cached can be evicted by the same card's later fallbacks, and picking until nothing is cold would download it again on every claim.
- **Card-scoped, whole set**: `setupImagePreload()` takes the card element, so hovering anywhere on the card warms its set, and a claim warms the whole set rather than the next frame — two at a time, outward from the frame the user last navigated to (index 0 until then, and again after a reset), right then left at each distance (`outwardOrder()`), wrapping when that navigation wraps. Do not narrow it to the image, make it lazy, or drop hover intent's move requirement: entry alone is not intent, since a card scrolling under a stationary pointer fires `pointerenter` without the user aiming at anything (see [Hover intent integration](#hover-intent-integration)).

Verified on desktop in a popout by counting requests per card, when workers still fetched through `requestUrl`: two cold cards claimed in the same tick sent exactly 2 requests for the first and every frame of the second; hovering the first again sent its remaining frames, none repeated; a bare pointer move inside an already armed card sent none; and opening the image viewer on a never-hovered card, in the same tick as another card's hover claim, cut that card off after its 2 requests in flight with 3 frames left, and fetched the viewed card's whole set.

### What triggers a claim

Every claim but the hover one goes through `focusFrame()`, which claims the slot with the frame the user moved to as its focus.

| Trigger | Where |
|---|---|
| Hover session starts | `setupImagePreload()`'s `onActivate`, via `setupHoverIntent` — wired only when the render's `canHoverInput()` holds |
| Hover scrub frame change | `applyScrubImage()` in `multi-image-nav.ts` |
| Arrow click, wheel gesture, or touch swipe (slide mode) | The navigator's own `navigate()`, which steps through `navigateFrame(…, userInitiated = true)` |
| Committed scrub frame change (touch) | `commitSwipe()`, from `setupTouchSwipeNavigation()`'s `pointermove` handler in `multi-image-nav.ts` |
| Opening the image viewer | `openImageViewer()` in `image-viewer.ts`, once setup has succeeded, just before the image viewer registers itself |
| Each arrow step or swipe inside the image viewer | `showFrame()` in `image-viewer.ts`, once the next index is known |

**Touch claims on a committed frame change, never on the finger landing.** Touch has no hover, so the hover claim never fires on a phone, and the touch paths claim for themselves. `setupSwipeGestures` takes no preload option: on a Slide cover the claim sits in the navigator's user-initiated steps, and on a scrub surface in `commitSwipe()`, past its early return for a step that lands back on the frame on screen. A locked direction alone claims nothing, since a finger landing on a surface starts a vertical scroll flick as often as a swipe.

- **Measured** in a popout, under an earlier once-per-card guard with the same trigger points: 50 bare taps across 50 multi-image surfaces fired no preload, and a swipe that changed a frame on a cold card fired exactly one, with further swipes on it adding none.
- **Every commit claims now**, and the claim is idempotent, so a card already warming starts nothing new.
- **Accepted cost**: the first swipe of a never-touched card can land on a placeholder.

Automatic recovery never claims. The Slide navigator's recovery — the first-image-fails auto-advance, the mid-animation failure retry, and every skip-animation step — goes through `navigateFrame(…, userInitiated = false)`, which shows its frame through `showFrameUnclaimed()` rather than `focusFrame()`. A reset shows its first frame the same way, and releases the focus (`releaseFocus()`). A card whose first image fails at render time must not take the slot from the card the user is actively swiping. The image viewer's own recovery path is the same: its navigation-error retry calls `showIndex()` with a raised attempt count, which shows the frame through `showFrameUnclaimed()`, so it never claims either.

### Native loads

**Observed**: 2026-09-26, Electron 43; macOS Safari 27.

A worker loads every frame, vault or web, through an `Image` built on the card's own window (`loadNatively`). `requestUrl` is only the fallback after a native failure — see [Failures](#failures).

- **Downloads are shared within one document only.** A detached `Image` and an attached `<img>` given the same URL share one request, and the `<img>` paints from it. Across windows they never share, even though every window runs in one renderer process: a main-window `Image` plus a popout `<img>` make two requests, while an `Image` built from the popout's own window makes one. Hence `win`.
- **The element joins the load.** A frame the user navigated to with no ready source becomes the card's demand. The worker that takes it settles the demand `native` the moment its load starts, and the element is handed the raw URL to stream that same download, rather than waiting for the file to finish.
- **Ready means held.** `readyFrameSrc` answers a web frame's raw URL once an element was given it (`native`) or a worker of the card holds a load of it (`nativeLoads`) — the element then fetches it itself, or shares that load.
- **Every raw hand-off is recorded.** `focusFrame` marks an external raw `{ src }` it answers, which covers `showRequestedFrame` and the image viewer's steps alike, and `unclaimedSrc` marks every external raw URL it returns, a worker's load included. No worker picks a frame in `native`. Vault frames stay unmarked.

### Streaming into an emptied element

**Observed**: 2026-09-26, Electron 43; macOS Safari 27.

An `<img>` already showing a picture keeps painting it until the new `src` is complete, and never streams the new one, in Blink and WebKit alike. So `showRequestedFrame` empties the element before handing it an external raw URL — from `focusFrame`'s `{ src }`, or a `native` or `transient` outcome.

- **Empty, then assign.** `el.removeAttribute('src')` just before `assignFrame` fires no `error`. The emptied element paints the new picture's rows as they arrive, and a memory-cached URL still reads `complete` true synchronously. The removal is the one `src` write outside `frame-state.ts`'s writers.
- **No placeholder.** A streamed frame leaves `scrub-loading` off: its own first rows replace the previous picture.
- **Blobs still wait.** A `cached` outcome arrives whole, so it keeps `scrub-loading` until its `load`, as before. Vault frames keep their own path.
- **Moving on cancels nothing the worker holds.** When an `<img>`'s `src` changes mid-download, Chromium aborts the old request unless another client in the document holds that URL — the worker's `Image` does — and WebKit never aborts it.

### Held loads

**Observed**: 2026-09-26, Electron 43; macOS Safari 27.

While an `Image` that loaded a URL is still referenced, an `<img>` in the same document given that URL reads `complete` true synchronously. Its first decode takes 15–33ms, the same as a blob, and there is no new request, even for a `no-store` response — through forced GCs too. Once nothing references it and a GC runs, a `no-store` URL is requested again, and a cacheable one comes from the HTTP cache, reading `complete` false synchronously.

- **Only the slot holder pins.** The card holding the slot keeps its frames' `Image`s in `nativeLoads`, so its swaps read complete at once. That is up to 9 encoded frames of one card (`MAX_MULTI_IMAGES - 1`), with no byte bound — phone photos can run 5–10MB each. The blob cache had a 64MB mobile / 256MB desktop ceiling, but only one card is ever pinned.
- **Released on the next claim.** When another card claims, `claimPreload` drops the previous holder's entries whose `img.complete` is true: loaded, errored, or orphaned by a closed popout, which leaves the `Image` complete with `naturalWidth` 0 and no event. An entry still in flight, stalled ones included, is dropped as it settles. Abort drops them all.
- **After a release.** A frame never shown is pickable again, and a worker re-warms it on the card's next claim — from the HTTP cache, or anew for a `no-store` host. A frame an element was shown stays in `native` and unpickable, and its element re-fetches it on its next show, through the emptied-element path.

### Failures

A native `error` cannot tell a broken image from a dropped connection, so a worker's failed load decides nothing on its own:

| The failed frame | What follows |
|---|---|
| Held by an element (`native`) | Deleted from `native` and deferred, with no fetch. An element that reported the failure put the frame in `brokenImageUrls`, which pick and ready check first; one that moved on leaves it to a background retry on the next claim. Neither depends on which `error` fires first |
| Held by no element | `getExternalBlobUrl` fetches it through `requestUrl`: `broken` marks it broken and splices it through `onBroken`, `cached` warms the blob, `transient` defers it. A demand that arrived while the fallback ran takes its outcome |

- **Slide covers mark, they do not splice.** A frame given raw to a Slide cover's element that then fails is marked broken by the navigator (`moveOnFromIncoming`, `watchShownFrame`) and stays in the set.
- **Where splices come from now.** Background-prefetch failures, through the fallback's `broken`, and scrub-surface frame recovery (`setupFrameRecovery`).

## Navigation methods

| Trigger                | Direction | `honorGestureDirection` | `skipAnimation` |
| ---------------------- | --------- | ----------------------- | --------------- |
| Arrow left click       | -1        | false                   | false           |
| Arrow right click      | 1         | false                   | false           |
| Wheel/trackpad         | +/-1      | true                    | false           |
| Touch swipe            | +/-1      | true                    | false           |
| First image fails      | 1         | false                   | true            |
| Mid-animation failure  | same      | same                    | false           |
| Skip-animation failure | same      | same                    | true            |

## Hover intent integration

`setupHoverIntent()` in [hover-and-touch.ts](../../src/core/hover-and-touch.ts) requires a `pointermove` after `pointerenter` to activate, both filtered through `isHoverPointer`, so a finger never activates it. Prevents false triggers when elements scroll under a stationary cursor.

- **Wheel gesture guard**: On hover-capable devices (`requiresHoverIntent`, the render's `canHover()`), `setupSwipeGestures` runs its own `setupHoverIntent` on the card and attaches its non-passive `wheel` listener only while hover intent holds — added on activate, removed on deactivate. A non-passive wheel listener is a blocking scroll handler for its region, so a cover the pointer merely crosses must not carry one. Removing it resets all gesture state, so nothing accumulated in one hover session leaks into the next. A deactivate while the card is `viewer-active` is ignored, so a wheel gesture right after the image viewer closes still navigates. Touch-primary devices attach the listener for good.
- **Arrow visibility**: Hover-only, with no setting to change it — gated by the `.interact` class on the card (set by the shared hover intent system in both renderers)
- **Image preload**: Claims the card's preload slot on hover intent activation — see [Preload scheduling](#preload-scheduling)
- **Hover zoom eligibility**: `.hover-zoom-eligible` set on a hover pointer's `pointerenter` to the current image, cleared from all images on its `pointerleave` — pointer events rather than mouse events, since WebKit synthesizes a `mouseleave`/`mouseenter` pair from a finger tap — unless the card carries `viewer-active`, since the open image viewer overlay fires `pointerleave` on a card the pointer never left, and dropping eligibility there replays the zoom-in when the image viewer closes — cleared from old image (now `.slideshow-img-next`) after animation completes via the callback returned by `setupHoverZoomEligibility()`. Covers only — thumbnails do not zoom — and the card, not the image, is the session boundary.
- **Zoom cancel**: a frame change drops the zoom outright instead of easing out of it. `cancelHoverZoom()` adds `.zoom-cancel` — which suppresses the scale transition — before removing `.hover-zoom-eligible`, so the scale lands back at 1 within a single recalc rather than animating a zoom-out over the frame the pointer just moved to. The next `pointerenter` strips `.zoom-cancel` from every frame in the same recalc that marks the current one eligible, so a fresh hover animates normally.

## Visibility reset

One IntersectionObserver per window, in [multi-image-nav.ts](../../src/core/multi-image-nav.ts), watches every Slide cover and scrub surface (threshold 0). The renderer registers each surface with its reset closure — the navigator's `reset()`, or the touch swipe's `reset` for a scrub surface — through `observeVisibilityReset()`, and removes it with `unobserveVisibilityReset()` when the card's signal aborts:

1. Track a per-element `wasHidden` flag (initially `false`)
2. On not intersecting: set `wasHidden = true`
3. On intersecting AND `wasHidden`: set `wasHidden = false`, run the reset closure

The observer is built from `getOwnerWindow(el).IntersectionObserver`, so a popout's surfaces are observed from their own window.

### `reset()` behavior

`reset()` returns early if `isAnimating` is true. Otherwise it finds the first non-broken image index, sets `currentIndex`, clears `lastWrapFromFirstTimestamp` and updates the current image `src`. It also fires the `onSlideChange` callback via a `load` event listener on the current image after setting the new `src`.

## External blob cache

The blob cache holds only the frames whose native load failed and `requestUrl` (Obsidian API, bypasses CORS) then served, each as a same-origin `blob:` URL. The warm frames a swap reads at once are the [held loads](#held-loads) instead.

- **Why the fallback is `requestUrl`.** It answers what a native `error` cannot: it tells a broken image (an HTTP status) from a dropped connection, and it reaches hosts that refuse browser image requests. `requestUrl` sends `Sec-Fetch-Dest: empty`; browser image loads send `Sec-Fetch-Dest: image` and `Sec-Fetch-Site: cross-site`; neither sends `Referer` (measured).
- **Not a re-download guard.** A repeat `<img>` load of the same cross-origin URL completes in ~0ms with no network request at all, so the browser already caches it; the once-claimed `Cache-Control: no-cache` behavior does not hold up under measurement.

| State                  | Type                                        | Purpose                                            |
| ---------------------- | -------------------------------------------- | -------------------------------------------------- |
| `externalBlobCache`    | `Map<string, CachedBlob>`                    | Original URL to blob URL mapping; entries carry byte size for eviction |
| `pendingFetches`       | `Map<string, Promise<ExternalBlobResult>>`   | Deduplicates concurrent fetch requests             |
| `failedValidationUrls` | `Set<string>`                                | URLs that failed image validation (no retry)       |
| `isCleanedUp`          | `boolean`                                    | Prevents orphaned blob URLs from in-flight fetches |

`getExternalBlobUrl` returns a discriminated `ExternalBlobResult` rather than a bare blob URL: `{ kind: 'cached', blobUrl }` for a hit or a non-external URL, `{ kind: 'broken' }` when the image itself is unusable, and `{ kind: 'transient' }` for a failure worth retrying on the next preload claim.

Only the workers' fallback fills the cache, so it holds frames 1 onward whose native load failed — never the image a card is already displaying. Copying that image too, on every card image load, was measured and removed:

- **It duplicated what the engine already does.** Navigating back to the displayed image re-serves it from the engine's own cache: instant on iPhone, and on the Mac a scrub back to it cleared its loading state before the next painted frame.
- **On iOS it was a second full download.** `requestUrl` is a native request outside WKWebView's HTTP cache. Opening a 40-card view queued 40 such downloads, served about one at a time, and a swipe's preload waited behind them — none of its frames arrived within 33s, and in an earlier run they hit the 60s request timeout. Without the copy, the same swipe warmed a 9-image card in 11s.

The same second download no longer arises for preloads either: a worker's load is an ordinary image request in the card's own document, which the element shown the frame shares, and `requestUrl` runs only after it fails.

Eviction runs when admitting a blob would take the cache past `BLOB_CACHE_LIMIT` (150) entries or its byte ceiling (64MB mobile, 256MB desktop), and frees it down to `BLOB_CACHE_LOW_WATER` (80%) of both — under 120 entries, with the incoming blob's bytes counted against 80% of the byte ceiling:

- **Oldest first, displayed ones skipped.** One query per open document collects every `blob:` `src` an `<img>` carries, then a single walk of the cache, in insertion order, revokes each blob not among them until the incoming one fits.
- **Why a low-water mark.** Freeing only what the incoming blob needed left the cache at its ceiling, so every fetch after the first eviction queried every open document again.
- **Overshoot over blanking.** If what remains is all on screen, or the incoming blob alone exceeds the ceiling, the cache overshoots rather than revoke a URL a card is displaying.

## Cleanup

### Per-card (AbortSignal)

A Slide cover runs on its card's own render signal, as a scrub surface does, so the renderer keeps nothing per slideshow. The signal belongs to the card's `AbortController` in the renderer's `cardAbortControllers`: the card's own cleanup aborts it when the card unmounts or is replaced, and the renderer's batch `cleanup()` aborts every card's at once.

Abort behavior:

- The navigator runs `finishAnimation()`, clears all `pendingTimeouts`, and aborts every element's frame listeners (`frameListeners`)
- The renderer unobserves the cover from the shared visibility reset observer (`unobserveVisibilityReset()`)
- The card's preload state gives up the slot, resolves every waiting demand `transient`, and drops every held load
- All event listeners use the `{ signal }` option for automatic removal

### Global (plugin unload)

`cleanupImageCaches()`:

- Sets `isCleanedUp = true` (prevents orphaned blob URLs from in-flight fetches completing after cleanup)
- Resets the document provider
- Revokes all blob URLs via `URL.revokeObjectURL()`
- Clears `externalBlobCache`, `pendingFetches`, `failedValidationUrls`, `brokenImageUrls`

`initImageCaches()` on plugin load: resets the `isCleanedUp` flag and the document provider, and clears `brokenImageUrls`.

## Constants

| Constant                 | Value | Purpose                                           |
| ------------------------ | ----- | ------------------------------------------------- |
| `SLIDESHOW_ANIMATION_MS` | 300   | Animation fallback duration (ms)                  |
| `MAX_MULTI_IMAGES`       | 10    | Cap on images per multi-image cover or thumbnail  |
| `UNDO_WINDOW_MS`         | 2500  | First-to-Last-to-First undo detection window (ms) |
| `WHEEL_SWIPE_THRESHOLD`  | 5     | Accumulated deltaX to trigger navigation          |
| `WHEEL_GESTURE_GAP_MS`   | 150   | Quiet period for gesture end detection (ms)       |
| `TOUCH_SWIPE_THRESHOLD`  | 30    | Touch distance to trigger navigation (px)         |
| `SWIPE_DETECT_THRESHOLD` | 16    | Minimum movement to classify swipe direction (px) |
| `WHEEL_DECAY_RATIO`      | 0.3   | Decay phase entry (30% of peak)                   |
| `WHEEL_DECAY_MIN_EVENTS` | 5     | Events before decay is confirmed                  |
| `WHEEL_RESUME_RATIO`     | 3     | Acceleration ratio for new gesture detection      |
| `WHEEL_RESUME_DELTA`     | 15    | Absolute acceleration threshold                   |
| `BLOB_CACHE_LIMIT`       | 150   | Max external blob URL cache entries               |
| `BLOB_CACHE_LOW_WATER`   | 0.8   | Share of both ceilings eviction frees the cache down to |
| `PRELOAD_CONCURRENCY`    | 2     | Preload workers per card                          |
| `PRELOAD_STALL_MS`       | 30000 | Time a preload may hold its slot without a result (ms) |
| `SCROLL_THROTTLE_MS`     | 100   | Scroll event throttle for icon restore (ms)       |

## Invariants

1. **Single animation at a time.** `isAnimating` is a boolean, not a counter. `finishAnimation()` is idempotent (returns early if `!isAnimating`).
2. **Broken frames skipped before navigation.** `firstUnbrokenIndex()` reads `brokenImageUrls`, and gives up after checking every entry or on landing back on the frame on screen.
3. **Undo window cleared on any non-wrap navigation.** `lastWrapFromFirstTimestamp` is set only on First-to-Last wrap, nulled on all other navigations.
4. **A prefetch failure removes a frame only when its fallback finds the image unusable** — failed decoding or an HTTP error status. A timeout or dropped connection leaves it in place, and a failed load of a frame an element holds is that element's to report: the Slide navigator marks it broken without splicing, and a scrub surface's frame recovery splices it.
5. **Current image always has higher z-index.** Role classes (and thus z-index) are swapped only in `finishAnimation()`, never mid-animation.
6. **Gesture accumulation reset on direction change.** `sign(deltaX)` change triggers immediate full reset — always intentional.
7. **Decay phase recovery requires both 5+ events AND meaningful acceleration.** Both `WHEEL_DECAY_MIN_EVENTS` and `WHEEL_RESUME_RATIO`/`WHEEL_RESUME_DELTA` must be satisfied to detect a new gesture.
8. **Blob URLs revoked and caches cleared on unload.** `isCleanedUp` flag prevents orphaned blob URLs from completing fetches after cleanup.
9. **Touch direction mapping inverted vs trackpad.** Swipe right = previous (natural scrolling), positive deltaX = next (trackpad convention).
10. **Visibility reset only on hidden-to-visible transition.** `wasHidden` flag prevents reset on initial intersection or repeated visible states.
11. **On hover-capable devices the wheel listener lives only while the card holds hover intent.** `setupSwipeGestures` attaches it on its own hover intent's activate and removes it on deactivate; where `canHover()` is false it attaches for good.
12. **Gesture state resets when the wheel listener detaches.** `accumulatedDeltaX`, `navigatedThisGesture`, `lastDeltaX`, `gestureResetTimeout`, and decay state are all reset. Without this, state from one hover session would leak into the next accepted gesture.
13. **At most one indicator hidden at a time.** `activeIndicator` is a single module-scope reference, not a set — `claimIndicator()` restores the previous one before taking it. Calling `restoreActiveIndicator()` when nothing is hidden is a no-op.
14. **One `activeIndicator` in the codebase.** It lives only in `multi-image-icon.ts`; only Scrub mutates it now that Slide is desktop-only. A second copy would silently break exclusivity across cards.
15. **Worker loads are built on the card's own window.** `new work.win.Image()`, never the main window's: a download is shared between clients of one document only, so any other window's `Image` downloads the frame a second time.
16. **Only the slot holder keeps its loads.** Another card's claim drops the previous holder's complete entries, an entry in flight goes as it settles, and abort drops them all, so the frames pinned in memory are never more than one card's.
17. **An external raw URL handed to an element is always recorded in `native`.** `focusFrame` and `unclaimedSrc` both mark it, so no worker downloads the frame again and a worker's failure of it never reaches the fallback.
18. **The blob cache holds fallback frames only.** `getExternalBlobUrl` runs only after a worker's native load of a frame no element holds has failed.
