---
title: Image navigation
description: Multi-image covers and thumbnails — Slide and Scrub navigation, gesture detection, animation, the per-element frame record and its YouTube start rung, native frame preloading with its HTTP status probe and the reasons behind its scheduling, failed image recovery and the reserve that refills a failed slot, and visibility reset.
author: 🤖 Generated with Claude Code
updated: 2026-12-04
---
# Image navigation

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md)

## Overview

Multi-image navigation steps through a card cover's or thumbnail's images in Grid and Masonry views. All four cover positions are eligible — top, bottom, left and right. It supports arrow clicks, trackpad/wheel gestures, and touch swipes with animated transitions between images. The system lives in `src/core/multi-image/`, split by what each part serves: `preload.ts` (preload scheduling for both modes, the display paths and the external image status probe), `steps.ts` (the frame steps both modes share — landing index, skip loop, step animation — and the visibility reset), `slide.ts` (Slide mode's navigator and gestures), `scrub.ts` (Scrub mode's touch swipe, hover scrub helpers, frame recovery and the surface wiring), `hover-zoom.ts` (cover hover zoom), `icon.ts` (the corner icon's hidden state) and `frame-state.ts` (the frame record). Hover intent comes from `src/core/hover-and-touch.ts`. The renderer (`src/bases/shared-renderer.ts`) wires these up and registers each multi-image surface with the shared visibility reset IntersectionObserver in `steps.ts`.

### Relationship to the image viewer

The image viewer has its own navigation over the same image sets — arrow keys and swipes, both on every platform, the latter through the gesture backend's touch route, which routes by pointer type rather than by platform — see [Navigation](image-viewer.md#navigation). Two boundaries matter:

- **Indices are independent.** The image viewer tracks its own index; stepping in the image viewer never advances the card's navigator, and closing the image viewer leaves the card where it was.
- **The image viewer holds a snapshot, not the card's live array.** `setViewerImageSet()` registers the card's live `PreloadState` at render time; the copy of its `imageUrls` is taken later, in `openImageViewer`, so the in-place splices this document's failed image handling performs cannot shift the image viewer's indices mid-session.

The two share the global `brokenImageUrls` skip set, the only record of failed frames either keeps. A card's next draw clears its own frames from it, so each draw tries them again.

## Files

| File                             | Role                                                                  |
| -------------------------------- | --------------------------------------------------------------------- |
| `src/core/multi-image/preload.ts`     | Preload scheduling, the display paths a navigated frame is shown through, external image status probe and its init and cleanup |
| `src/core/multi-image/steps.ts`       | Frame steps both modes share (landing index, skip loop, step classes, role swap, the step animation's lifecycle), visibility reset IO |
| `src/core/multi-image/slide.ts`       | Slide navigator, wheel and touch gesture detection |
| `src/core/multi-image/scrub.ts`       | Touch swipe-to-advance, hover scrub helpers, frame recovery, and `setupScrubSurface()`, which wires all but the hover listeners onto a surface |
| `src/core/multi-image/hover-zoom.ts`  | Cover hover zoom eligibility and cancel |
| `src/core/multi-image/icon.ts`        | Corner icon hidden state: exclusivity slot and restore, whole or scoped to one view |
| `src/core/multi-image/frame-state.ts` | Which frame each multi-image `<img>` shows or awaits; the one write path for scrub and Slide `src` — see [Frame record](#frame-record-frame-statets) |
| `src/core/hover-and-touch.ts`  | Hover and touch interaction utilities                                 |
| `styles/card/_multi-image.scss`    | Animation keyframes, nav arrows, cover icon, the glyph both indicators draw, their hide during a hover scrub, their hidden state after a swipe (`.dynamic-views-icon-hidden`), hover zoom cancel |
| `styles/card/_previews.scss`     | Thumbnail indicator: hidden by default, shown and positioned on a `.multi-image` thumbnail |
| `src/bases/utils.ts`             | `setupIndicatorRestoreTriggers()` — scroll, tap-elsewhere and focus-loss restore wiring |

## Cover navigation modes

Multi-image covers navigate in one of two modes, chosen by the plugin's **Cover navigation mode** setting (`coverNavigationMode`). All four cover positions honor both.

| Mode | Body class | Interaction | Engine |
|---|---|---|---|
| Scrub (default) | `dynamic-views-cover-navigation-scrub` | Pointer X position across the cover picks the frame; touch swipes advance one image | `multi-image/scrub.ts`, shared with thumbnails |
| Slide | `dynamic-views-cover-navigation-slide` | Hover arrows, wheel/trackpad gestures, touch swipe | `multi-image/slide.ts`, described by the rest of this document |

`shared-renderer.ts` reads `settings.coverNavigationMode === 'scrub'` directly — and unconditionally on mobile, regardless of the setting: Slide's hover arrows and wheel/trackpad gestures have no mobile equivalent, so the setting is desktop-only there too. `coverNavigationMode` is in `RENDERED_DISPLAY_KEYS`, so switching it re-renders cards.

Scrub mode reuses the thumbnail path wholesale: `renderCoverWrapper` creates a plain `.card-cover` and hands `renderImage` the capped URL array, which builds the dual `multi-image-frame` pair, wires its hover scrub listeners and `setupScrubSurface()` (frame recovery, touch swipe, visibility reset and teardown), and registers the surface with the image viewer (`setViewerImageSet`, `setViewerScrubHandle`). The cover gets `.multi-image` and, unless the icon is hidden, a `.multi-image-icon`. It does NOT get nav arrows or wheel gestures. It does get the hover zoom, applied as `scale` rather than `transform` so it cannot fight the frame slide animation, and only on the frame the hover started on — the first frame change cancels it.

The **Disable image navigation** setting (`disableImageNavigation`) still turns off both modes, on every platform: `shared-renderer.ts` reads it at render and wires no navigation, so no class is involved. The mode dropdown itself is hidden on every mobile device, not just phones, since the setting it controls no longer has any effect there — Scrub is what mobile always renders.

### URL button dead zone

The URL button is pinned to the card's top-right corner in every layout, so where the image reaches that corner (a top or right cover, a right thumbnail) the button sits directly in the pointer's path. `getDeadRect()`, inside `renderImage` ([shared-renderer.ts](../../src/bases/shared-renderer.ts)), carves out a rectangle around that button which the hover scrub ignores. The pointer is tested against it with `pointInRect()` ([point-in-rect.ts](../../src/utils/point-in-rect.ts)), an edge-inclusive test the image viewer's close restore shares.

- **Eligibility is an intersection test.** The button's rect is tested against the image's rect, and no zone exists when the two do not overlap. The layouts whose image does not reach the button's corner (a left or bottom cover, a left thumbnail) are exactly the ones that need no zone, so naming none of them keeps layouts nobody has thought of yet correct for free.
- **Geometry comes from live rects.** The zone is flush to the card's top and right edges, inset from the button on the left by the button's own right-hand gap and below it by the button's own top gap, then clipped to the image on every side. Card padding is a plugin setting slider and the button's box is bigger on mobile, so any literal would be wrong at most settings.
- **`pointermove` freezes the frame, it does not reset it.** While the pointer is inside the zone the handler returns before computing an index, so traveling to the button no longer drags the frame along with the pointer. The frame the user scrubbed to is still the one on screen when they come back.
- **A `pointerleave` inside the zone is not a leave.** The button is not a descendant of the image, so moving onto it fires `pointerleave` on the image. When the event's coordinates fall inside the zone the handler returns early: no reset to the first image, no `.scrub-hover` removal, no rect invalidation, and no touch state sync. Clipping the zone to the image is what tells the two exits apart — a pointer moving onto the button reports a point inside the image, while a geometric exit reports one outside it altogether.
- **The zone is measured once per hover.** `cachedDeadRect` is `undefined` until first needed and `null` for a card that has none. It is invalidated alongside `cachedRect` on `pointerenter` and on a real `pointerleave`, so a button that `updateUrlButton()` has added or removed since the last hover cannot leave a stale zone behind.
- **Measured by the first move, never by the entry.** A card scrolling under a stationary cursor fires `pointerenter` and `pointerleave` with no move, and a rect read there would force a style recalc mid-scroll for nothing. So `pointerenter` only invalidates, the first `pointermove` measures, and a `pointerleave` with no move since the entry (`cachedRect` still `null`) skips the zone test: nothing was scrubbed, so the leave is a real one.

### Image cap

Both covers and thumbnails cap at `MAX_MULTI_IMAGES` (10) from `src/core/constants.ts`. It is a compile-time constant, applied in `content-loader.ts` (embed limit + final slice), `image-extraction.ts` (where the slots end and the reserve begins), and at both `renderImage` call sites. There is no user-facing setting for it.

The pictures past the cap are not dropped: they form the card's reserve (`CardData.reserveImageUrls`, see [image-loading.md](image-loading.md#reserve)), which refills the slot of a frame that fails at runtime — see [Failures](#failures). A card whose 4th picture fails still shows 10 when the note holds more.

## Navigator state

`createSlideNavigator(opts)` returns `{ navigate, reset }` and closes over:

| Field                        | Type                                    | Purpose                                                                                     |
| ---------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------- |
| `currentIndex`               | `number`                                | The frame on screen's index as of the last step. A step starts from the frame on screen, found by value (`stepFromShownFrame`), so this is only the fallback once the set no longer holds that frame nor either of its neighbors |
| `currentNeighbors`           | `FrameNeighbors \| null`                | The entries either side of the frame on screen when it was shown. A splice below the frame shifts `currentIndex`, never these, so they place its successor once the frame itself is spliced out |
| `animation`                  | `FrameStepAnimation`                    | The cover's step animation (`createFrameStepAnimation()` in `steps.ts`): whether a slide runs, its timer and its classes — see [Animation sequencing](#animation-sequencing) |
| `lastWrapFromFirstTimestamp` | `number \| null`                        | Timestamp of last First-to-Last wrap (undo window)                                          |
| `activeNewIndex`             | `number`                                | Target index being animated toward                                                          |
| `activeNeighbors`            | `FrameNeighbors \| null`                | The target's neighbors, which become `currentNeighbors` when the slide finishes             |
| `stepsStarted`               | `number`                                | Steps started so far, so a frame that fails can tell whether a newer step has already left it |
| `pendingMoveOn`              | `{ timeoutId, hiddenEl } \| null`       | The move-on a failed incoming frame armed, and the element it hid. Only the latest step arms one, and every newer step, or a reset that finds a first frame, cancels it and unhides the element |
| `frameListeners`             | `Map<HTMLImageElement, AbortController>` | Each element's listeners for the frame it holds, on one controller per frame, so the listener of a pair that never fired cannot run on a later frame's events. Per element rather than per step: a frame keeps its listeners through its exit slide, where a failure must still be marked broken. The error listeners are not `once`: a step that finishes a running slide empties the outgoing element, its next incoming one, and the `error` that empty `src` fires while the new frame waits on a preload slot would use a `once` listener up, leaving the frame's own failure unheard |
| `pendingTimeouts`            | `Set<number>`                           | All pending timeouts for consolidated abort cleanup                                         |
| `animationDuration`          | `number`                                | `opts.animationDuration`, read by the renderer; `FRAME_STEP_ANIMATION_MS` (300ms) when omitted |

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
| `lastWheelTime`        | `number`                                | The last horizontal wheel event's `timeStamp`, which the next event reads to detect the quiet gap |
| `requiresHoverIntent`  | `boolean`                               | The render's `canHover()` (`(any-hover: hover)`), read once per render and passed in: when true, the wheel listener exists only while the card holds hover intent (parameter) |
| `cardEl`               | `HTMLElement`                           | Card whose hover intent (`setupCardHoverIntent`, wired by the renderer before this subscribes) attaches and detaches the wheel listener (parameter) |

See [hover-and-touch.md](../patterns/hover-and-touch.md) for the `canHover()` gating architecture this flag participates in.

## DOM structure

Dual stacked images with z-index layering:

```html
<div class="card-cover card-cover-slide">
  <div class="dynamic-views-image-embed">
    <img class="multi-image-frame multi-image-frame-current" />
    <!-- z-index: 2 -->
    <img class="multi-image-frame multi-image-frame-next" />
    <!-- z-index: 1 -->
  </div>
  <div class="slide-nav-left">...</div>
  <div class="slide-nav-right">...</div>
  <div class="multi-image-icon">...</div>
</div>
```

Next image is `visibility: hidden` when not animating (empty `src` would show broken icon).

## Frame record (`frame-state.ts`)

The Slide pair above, and a scrub surface's pair, reuse two `<img>` elements for every frame, so an element's `src` cannot say which entry of the image set it holds: a raw URL read back in its serialized form, a cleared `src`, and an element waiting on a download that still carries the previous frame's source all differ from the entry itself. `src/core/multi-image/frame-state.ts` keeps that answer in a module-scope `WeakMap` keyed by element, one `FrameEntry` per element:

| Field | Holds |
|---|---|
| `raw` | The image set's own entry — the frame the element shows or waits on |
| `shown` | The source the element holds for it. It equals `raw`, except for a YouTube entry shown from the first rung not known missing, or stepped down since. `awaitingFrame` sets it to `raw` |
| `awaiting` | Whether the frame still waits on its download, its source not yet given |

**The one write path for card picture `src`.** Every write to a scrub or Slide element's `src`, and to every other card picture's — single cover and thumbnail, sequential fallback, poster and backdrop — and the image viewer's, goes through three writers, which keep the record in step with it. The exceptions are listed in one place, `frame-state.ts`'s header: the image release that strips an unmounting or discarded card's pictures (`image-release.ts`), the YouTube step-down, which reports each rung it moves to, `streamFrame`'s emptying of an element (see below), the image viewer's removal of its clone's `src` when it opens on a frame the card still awaits, and the image viewer's full-resolution upgrade:

| Writer | Effect |
|---|---|
| `assignFrame(el, raw)` | Writes `startThumbnailUrl(raw)` — the raw URL itself, or for a YouTube entry its first rung not known missing — and records `{ raw, shown }`. For a ladder URL it adds `dynamic-views-rung-pending` unless the write left a real rung complete, and installs the step-down through `watchFrameStepDown()`; for any other URL it drops the class. An element already carrying the class has its `src` removed before the write, so a stand-in never paints until the new picture arrives. Unhides the element, and ends `scrub-loading` |
| `awaitingFrame(el, raw)` | Records the frame as awaiting and adds `scrub-loading`, leaving `src` alone |
| `clearFrame(el)` | Empties `src`, forgets the frame, and ends `scrub-loading` and the pending class. An element already empty is left alone, since rewriting an empty `src` fires another `error` |

**`watchFrameStepDown(el)`** installs the YouTube step-down with the callback that writes each rung into the record's `shown` (see [image-loading.md](image-loading.md#step-down-youtube-step-downts)). The callback closes over the element alone and reads the record at step time: the step-down installs once per element and keeps its first callback, while `assignFrame` and `awaitingFrame` replace the record on every frame of a reused element, so a callback closing over one record would write into a dead object from the second frame on. The image viewer installs it on its clone through this export, so the clone's callback is the one `assignFrame` would register.

`streamFrame`'s `removeAttribute('src')` is followed at once by `assignFrame` — see [Streaming into an emptied element](#streaming-into-an-emptied-element).

**Reads go through accessors, never through `src`:**

- **`frameRaw(el)`**: the entry the element holds or waits on.
- **`awaitsFrame(el, raw)`**: whether the element waits on that entry's download.
- **`heldFrame(el)`**: the entry the element holds, but only while it is not awaiting and the element still carries the source recorded for it — the image release's strip moves it on. It compares the `src` attribute with `shown`, and returns `raw`: the attribute reads back exactly what was assigned, never the getter's serialized form, and a stepped YouTube element holds a lower rung, so a comparison with `raw` would make Slide (`watchShownFrame`, `moveOnFromIncoming`) and scrub (`setupFrameRecovery`) ignore its final failure.
- **`roleElements(surface)`**: the two elements by role, current and next, re-read on every use because a finished slide swaps them. The role class names and the hidden class are exported beside it (`FRAME_CURRENT_CLASS`, `FRAME_NEXT_CLASS`, `HIDDEN_CLASS`).

The image viewer reads the record too, from the card's own element: `locateCardFrame()` resolves its opening index from `frameRaw`, and an open onto a frame the card still awaits checks `awaitsFrame` — see [Index independence](image-viewer.md#index-independence). The module stands alone because the display paths in `preload.ts`, the frame steps in `steps.ts` and both mode engines write through it or read it, while `steps.ts` depends on nothing else in the folder.

## Animation sequencing

Both engines — the Slide navigator and Scrub's touch swipe — run one `FrameStepAnimation` per surface (`createFrameStepAnimation()` in `steps.ts`), so every animation rule is written once:

| Member | Does |
|---|---|
| `start(currImg, nextImg, slideLeft, durationMs, onLanded?)` | Adds the step classes (`stepClassesFor()`), clears any timer a previous slide left armed, and arms the finish timer, which then runs `onLanded` |
| `finish()` | Snaps a running slide to its end state — see below. A no-op with no slide running |
| `abandon(currImg, nextImg)` | Drops the slide without finishing it: the outgoing frame keeps the current role, and the incoming element is emptied. Scrub's recovery from an incoming frame that failed |
| `halt()` | Stops counting the slide as running and drops its timer, leaving the elements — for a cover every frame failed on, which the renderer takes out whole |
| `isAnimating` | Whether a slide runs |

### Cancel-and-restart

A step taken while a slide is running calls `finish()` first, snapping that slide to its end state, then the new slide starts immediately.

### `finish()`

1. Clear the timer, the classes recorded and the running flag
2. Re-read the two elements by role; with either missing, stop here
3. `swapFrameRoles()`: remove the animation classes, swap the role classes (current becomes next, next becomes current), and clear `src` on the now-next element (`clearFrame()`)
4. Run the surface's `onFinish` with the outgoing element. The Slide navigator's drops that element's frame listeners and hidden state, since the frame it held is gone, and updates `currentIndex` to `activeNewIndex` and `currentNeighbors` to `activeNeighbors`

### Animation classes

| Class                   | Applied to | Direction           |
| ----------------------- | ---------- | ------------------- |
| `multi-image-exit-left`   | Current    | Next (direction 1)  |
| `multi-image-enter-left`  | Next       | Next (direction 1)  |
| `multi-image-exit-right`  | Current    | Prev (direction -1) |
| `multi-image-enter-right` | Next       | Prev (direction -1) |

Last-to-First wrap reversal: exit-right + enter-right (reversed direction to signal "rewind"). Controlled by `isWrapToFirst` detection.

### CSS animations

All four keyframes move only the transform: a frame slides in and out at full opacity, with no cross-fade, as Obsidian's own pictures in notes and in Cards view never fade in or out. They use `--dynamic-views-anim-duration-moderate` (plugin-derived variable, set to `var(--anim-duration-moderate, 300ms)` in [_variables.scss](../../styles/_variables.scss)) with `ease` timing and `forwards` fill mode. For timeout synchronization, the renderer reads the Obsidian variable `--anim-duration-moderate` once per render (`animDurationFor()`), from the first multi-image surface that asks — or its document's body, for a card built detached — and passes it in as `animationDuration`, to the Slide navigator and the scrub surface's touch swipe alike. An unset or non-positive value is passed as `undefined`, and the navigator falls back to `FRAME_STEP_ANIMATION_MS` (300ms); both resolve to the same value.

### Incoming frame decoding

**Observed**: 2026-12-01, desktop Obsidian 1.15.1 (Electron 43.8.4, Chrome 150) and a Pixel 8a (Obsidian 1.15.1).

In the Android app only (`Platform.isAndroidApp`), `commitSwipe` in `scrub.ts` gives the frame a touch swipe slides in the content attribute `decoding="async"` for that slide, so a swipe onto a large picture that preload downloaded but that was never painted no longer holds the frame for its decode: on a Pixel 8a, a swipe onto a never-painted 5800×3800 picture held the document timeline 340–355ms at the step, so the slide never played and the picture changed in one jump, while with the attribute the same cold swipe slid in 17ms frames, its picture showing in the incoming half of the thumbnail from the slide's second recorded frame, never the thumbnail's empty background. Only a slide's incoming frame takes it: an in-place swap under `async` paints the surface's empty background for the decode (≈80–170ms for 4000–6000px pictures, measured on desktop), where the default keeps the previous picture until the new one is decoded, so the hover scrub (`scrubAt` in `shared-renderer.ts`) removes the attribute from the element it writes, and cards render their frames without it — a card's first picture and every hover scrub paint as before. Desktop is unchanged because Chromium there paints a slide's incoming `async` frame empty until the decode lands, and iOS because WebKit ignores the attribute for an element that has painted before (source read). A picture past Chromium's decode cache cap (128MiB on Android, about 33.5MP), or on a WebView rastering in software, still decodes synchronously. The image viewer's clone drops the attribute, since its steps swap one image in place — see [image-viewer.md](image-viewer.md#opening-on-a-picture-still-downloading). For the engine behavior, see `odkb/image-loading-quirks.md`.

The attribute is not enough on a cover: there Chromium still decodes the incoming picture as a raster dependency of the frame and holds it (330–370ms for 5800×3800 on a Pixel 8a, the slide skipped). So in the Android app `commitSwipe` also hides a frame whose picture is already downloaded (`'ready' in` the `focusFrame` answer) behind `dynamic-views-decode-pending` (`visibility: hidden`, in [_multi-image.scss](../../styles/card/_multi-image.scss)) and shows it once `img.decode()` settles (`revealWhenDecoded()`): the frame slides in empty, with nothing to decode, while `decode()` unpacks the picture off the main thread, and the picture then paints with no hold. Measured on covers: the slide in 17ms frames from its first, the 5800×3800 picture shown 260–300ms after the swipe; a small picture shows within a frame. A rejected decode shows the frame at once. A frame still downloading is left out, since it has no picture yet (`decode()` on it rejects at once) and streams in as it downloads, as before. Each element keeps a token for its latest reveal, so a decode a later swipe overtook leaves the newer reveal pending, and `dropSwipeDecoding()` — called before the hover scrub or a reset swaps the element's picture in place — removes the class along with the attribute.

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

A horizontal wheel event arriving more than 150ms (`WHEEL_GESTURE_GAP_MS`) after the previous one resets all gesture state (`resetWheelGesture()`) before it is counted. The gap is read from the two events' `timeStamp`s rather than from a timer re-armed on every event: only the next event acts on it, and a trackpad swipe sends 60–120 events a second. Note: the quiet period reset does NOT clear `lastDeltaX`, so direction change detection works across gesture boundaries — a new gesture in the opposite direction still triggers a direction change reset.

### DevTools testing caveat

When testing wheel gestures via `dispatchEvent(new WheelEvent(...))` in DevTools, synchronous dispatches share gesture state — `navigatedThisGesture` persists across calls because their timestamps sit closer together than `WHEEL_GESTURE_GAP_MS`. Test navigation in isolation or add a 200ms delay between gesture sequences. Additionally, `e.defaultPrevented` is true for ALL horizontal wheel events the listener receives (not just navigated ones), so it is not a reliable proxy for "navigation happened." Check `src` changes or animation classes instead. On a hover-capable device the listener is attached only while the card holds hover intent, so a wheel event dispatched before hover intent arms reaches no listener at all.

## Looping

Navigation always wraps — forward past the last image returns to the first, backward past the first goes to the last. The skip loop for broken entries wraps the same way, bounded by an exhaustion guard. There is no opt-out: the former "Do not loop" toggles (cover and thumbnail) were removed, along with the boundary classes and dimmed-arrow styling that only existed to signal the clamped ends.

## Touch swipe

### Direction lock

Primary: `touch-action: pan-y` on `.card-cover-slide` (CSS, compositor-level). Browser handles vertical scroll natively, only horizontal gestures reach JS. Industry standard — used by Hammer.js, @use-gesture, Swiper.js.

Secondary: JS direction detection as fallback guard (see table below).

| Parameter           | Value                                 | Notes                                                                            |
| ------------------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| Swipe threshold     | 30px                                  | `TOUCH_SWIPE_THRESHOLD`                                                          |
| Direction detection | 16px                                  | `SWIPE_DETECT_THRESHOLD` — secondary JS guard, aligns with platform paging slop  |
| Direction lock      | First axis past the threshold wins    | Decided once for the touch, as Scrub's swipe decides it: a vertical lock keeps a scroll that later drifts sideways a scroll |
| Followed finger     | The touch that began alone            | Tracked by `identifier`, so a second finger landing neither restarts the touch nor moves its start point |
| Direction mapping   | Swipe right = prev, swipe left = next | OPPOSITE of trackpad (natural scrolling)                                         |
| One per swipe       | `touchNavigated` flag                 | Reset on `touchstart`                                                            |

Slide only renders on desktop, so these touch listeners serve a desktop touchscreen alone. They call `preventDefault()` on a horizontal `touchmove` to hold the page still, and stop nothing: Obsidian's sidebar swipe reader is registered only on mobile, so there is no drawer gesture to keep out.

### Indicator exclusivity and restore

`multi-image/icon.ts` holds the hidden indicator in one module-scope `activeIndicator`. `claimIndicator()` sets it, hides the icon (`dynamic-views-icon-hidden`), marks its `.card-cover` or `.card-thumbnail` with `dynamic-views-swiped`, and restores the previously hidden one, so at most one indicator is hidden at a time across every card and every open view. `restoreActiveIndicator()` is the argument-free counterpart — safe to call when nothing is hidden — and `restoreActiveIndicatorWithin(root)` restores it only when it sits inside `root`, so one view's scroll leaves an icon another open view hid alone. `releaseIndicator(el)` is the targeted form a surface's teardown uses: it always un-hides the element passed and clears its surface's mark, and clears the slot only if that element still holds it.

The surface mark is what **Dim images in dark mode** reads: a swiped cover or thumbnail stays at full strength until one of the triggers below brings its icon back, so the image and the icon always return together.

Only Scrub's touch swipe (`scrub.ts`) claims the slot now — Slide's own claim became unreachable once Slide moved to desktop-only, and `slide.ts` does not import from this module.

Four triggers bring the icon back:

| Trigger | Wired in | Gating |
|---|---|---|
| Another card's swipe claims the indicator | `claimIndicator()`, `icon.ts` | Ungated — reached only from the touch swipe path |
| Vertical scroll of `.bases-view` | `setupIndicatorRestoreTriggers()`, `src/bases/utils.ts` | Ungated, throttled to `SCROLL_THROTTLE_MS`, scoped to the view's own cards |
| Tap anywhere that is not a cover or thumbnail | `setupIndicatorRestoreTriggers()`, `src/bases/utils.ts` | Ungated — every platform |
| The view's pane stops being the active leaf | `setupIndicatorRestoreTriggers()`, `src/bases/utils.ts` | Ungated — every platform |

The visibility reset IntersectionObserver is **not** among them. `observeVisibilityReset` runs the `reset` of the handle `setupTouchSwipeNavigation` returns, which restores the image to frame 0 but never touches `activeIndicator` — a card that scrolls out and back gets its icon back through the scroll trigger it necessarily crossed, not through the observer.

The last three are wired once per view from the Grid and Masonry constructors, alongside the other container-level pointer wiring. They live for the view's lifetime rather than a render's: `containerEl` and `scrollEl` are created once and only emptied on re-render, so one listener of each kind covers every card without accumulating, and `register`/`registerEvent` tear them down with the view. One scroll listener per view, not one per surface: only the one hidden icon can be restored, so a per-surface callback walked every mounted surface on each scroll tick for nothing.

Two details are load-bearing. The tap listener uses **capture phase** — card handlers call `stopPropagation()`, so a bubble-phase listener on the container would never see a tap that landed on a card. And it listens for **`pointerdown`, not `click`**, so it also fires for a tap that turns into a scroll or a long press. Taps inside `.card-cover` or `.card-thumbnail` are skipped: the user may still be working that image.

None of the wiring is platform-gated. A touch swipe is the only thing that hides the icon, and `canPointerSwipe` admits one off mobile too — a desktop touchscreen, for instance — so a desktop build can hide the icon exactly as a phone or tablet can, and needs the same triggers to bring it back. `restoreActiveIndicator()` itself is platform-agnostic, so the existing paths can share it.

`setupTouchSwipeNavigation`'s `claimIndicator()` call is the only place in `src/` that hides an icon now that Slide is desktop-only — its own claim in `setupSwipeGestures` was always gated on the `is-mobile` body class, so it never had one to lose.

The gate lives at that one call site: scrub reaches the hide only through `canPointerSwipe(e, isMobile)` — a finger alone on mobile, where a mouse, trackpad or pen hover-scrubs the same surface, and `isTouchPointer(e)` elsewhere. `isMobile` is the renderer's `app.isMobile`, the same test that chose Scrub for the card. The shared module is deliberately platform-agnostic and imposes no gate of its own.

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

- **The skip loop.** `firstUnbrokenIndex()` (`steps.ts`) walks from the landing index in the step's direction, wrapping, past every entry `brokenImageUrls` holds. It gives up after checking every entry, or on landing back on the frame on screen.
- **Exhaustion.** `isExhausted()` holds once every entry of the set is in `brokenImageUrls`, and a failure or a recovery step then runs `onAllFailed()`. A user step that finds nothing else to show is not exhaustion.
- **Marked, then refilled.** A frame the navigator showed that then fails — slid in (`moveOnFromIncoming(true)`) or shown in place (`watchShownFrame`) — is marked broken, and gives its slot to the next reserve picture through the surface's refill, which the navigator shares with its preload broken handler. With nothing to refill from it stays a mark, skipped by the skip loop, and is never spliced. `moveOnFromIncoming(false)` runs after the worker's `reportBroken` already refilled the entry. `isExhausted()` and the `multi-image-single` count read after the replacement. Only a background prefetch failure splices a frame out, see [Failures](#failures). Entries another card or the image viewer marked stay skipped and get no refill until the next draw.
- **Landing on a replaced slot.** When the frame on screen was replaced rather than removed, `stepFromShownFrame` lands on the replaced index, forward and backward alike: with both neighbors found, the slot between them holds a replacement when `(indexOf(after) - indexOf(before)) mod length` is not 1, and the landing index is `indexOf(after) - 1` (mod length), so a set of one lands on 0. Without neighbors (scrub) the stored index stands, which is the slot itself. Otherwise a forward step would land one past it and skip the picture that took the slot until the next lap.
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
| First image fails         | `watchShownFrame()` marks it broken and refills its slot from the reserve, hides it and steps on in place — onto the picture that took the slot, if one did: `navigateFrame(1, false, skipAnimation = true, userInitiated = false)` |
| Image fails mid-animation | `moveOnFromIncoming()` marks it broken, refills its slot, and hides the incoming img. Unless a newer step has begun, it waits `animationDuration + MOVE_ON_MARGIN_MS` (50ms, so the exit keyframes finish first), then runs `navigateFrame(direction, honorGestureDirection, false, userInitiated = false)`, which lands on the picture that took the slot, if one did |
| Skip-animation failure    | `watchShownFrame()` again: `navigateFrame(direction, honorGestureDirection, true, false)`, same direction |
| All images exhausted      | `onAllFailed()`, which the renderer answers with `scheduleAllImagesFailed()`; an exhaustion mid-slide also halts the slide (`halt()`) |

### `multi-image-single` class

When broken images are detected and only 1 valid image remains, `.multi-image-single` is added to the cover, Slide or Scrub. CSS hides the multi-image icon and, on a Slide cover, both nav arrows.

## Preload scheduling

Each mounted multi-image card owns one `PreloadState` (`src/core/multi-image/preload.ts`), created once by `createPreloadState()` alongside its navigator or scrub handlers and handed the window its card lives in, `getOwnerWindow(cardEl)`. The handle carries only the card's live `imageUrls` and its render `signal`. The worker bookkeeping behind it, `PreloadWork`, is private to the module:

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
| `deferred` | Frames held back to the next claim that engages the card, retried after its other frames; a frame the user navigates to leaves it as the card's demand |
| `demands` | Display requests waiting for a worker to take their frame |
| `demandUrl` | The waiting frame on screen, taken ahead of anything in `pending` |
| `focus` | The frame the user last navigated to, and whether that navigation wraps |

Only one card's state may pull new downloads at a time, tracked by the module-scope `activePreload` reference. `claimPreload(state)` takes that slot unconditionally — even for a card with nothing left to fetch — because the interaction that calls it is itself the signal that the user has moved on to this card:

- **Preemption.** A card that loses the slot is not interrupted mid-load — a load in flight runs to its end, since its result is still used — but each worker checks `activePreload === state` between dequeues, so it stops pulling the *next* URL once preempted. Its demand, the frame on screen, is still taken.
- **Resume.** Each claim snapshots the frames cold at that moment — skipping warm, broken, in-flight, held and shown ones — and loads each once, nearest first. A frame whose native load fails while an element holds it, or whose status probe finds no HTTP error, is loaded again on the next claim that engages the card — see the snapshot bullet below.
- **Concurrency cap.** A card runs at most `PRELOAD_CONCURRENCY` (2) workers: `claimPreload` spawns at most `PRELOAD_CONCURRENCY - work.running` new ones, so a re-claim while a preempted worker is still finishing its current load never exceeds the cap. Two rather than the whole set, because starting every frame at once was measurably worse on a phone, where the frame the user is about to reach competes with all the others for the same radio: on an iPhone with an 8-image card, the swipe landed before index 1 had arrived and showed the placeholder.
- **Idempotent.** `claimPreload` returns whether it actually started new work. Claiming an already-saturated active card, or a state with nothing left to load, returns `false` — but the claim still takes the slot, so it still bumps the previous holder.
- **Stall release.** A load that outlives `PRELOAD_STALL_MS` (30s) frees its slot and keeps running, and a late result is still used. A popout closing mid-load leaves its `Image` unsettled, with neither `load` nor `error`: the stall frees that slot, while the card's `signal` aborts with the leaf.

### Why one card at a time

Scheduling is **preemption**, chosen on purpose: only the card most recently interacted with starts new downloads, a card left behind finishes its loads in flight and stops pulling, and re-engaging a card resumes where it stopped.

- **Motivation**: on a slow iPhone connection, a pair of workers per card split the bandwidth evenly, so the card on screen got half while the card the user had left kept fetching images they rarely return to.
- **Rejected alternatives**: a three-tier priority queue (in flight, most recent, the rest) and a standalone global cap on loads in flight. The tiers collapse — a load in flight is never canceled, since its result is still used, so "started wins" holds on its own — and ordering a queue presupposes a cap to create one. Preemption bounds the fan-out without either.
- **A snapshot, not a live scan**: each claim fetches the frames cold at that moment, once each, and keeps the outward order taken at the claim, which a live scan would re-anchor after a splice.
- **Held-back frames retry once per engagement**: a claim that engages the card — one that takes the slot from another holder, or the hover claim, which carries no focus — drains `deferred` into its snapshot, behind the rest, so each gets one retry while the claim's own transient failures wait for the next engagement. A focus move by the card already holding the slot does not: every hover scrub frame change is one, and retrying there re-requested every held-back frame on each change — natively, and through the status probe too for a failure with no status. A frame the user navigates to leaves `deferred` at once, as the card's demand, since no worker picks a held-back frame. It is not what stops a claim revisiting a frame: while the card holds the slot, every frame its loads settle stays unpickable — loaded, held in `nativeLoads`, deferred or broken.
- **Card-scoped, whole set**: `setupImagePreload()` takes the card element, so hovering anywhere on the card warms its set, and a claim warms the whole set rather than the next frame — two at a time, outward from the frame the user last navigated to (index 0 until then, and again after a reset), right then left at each distance (`outwardOrder()`), wrapping when that navigation wraps. Do not narrow it to the image, make it lazy, or drop hover intent's move requirement: entry alone is not intent, since a card scrolling under a stationary pointer fires `pointerenter` without the user aiming at anything (see [Hover intent integration](#hover-intent-integration)).

Verified on desktop in a popout by counting requests per card, when workers still fetched through `requestUrl`: two cold cards claimed in the same tick sent exactly 2 requests for the first and every frame of the second; hovering the first again sent its remaining frames, none repeated; a bare pointer move inside an already armed card sent none; and opening the image viewer on a never-hovered card, in the same tick as another card's hover claim, cut that card off after its 2 requests in flight with 3 frames left, and fetched the viewed card's whole set.

### What triggers a claim

Every claim but the hover one goes through `focusFrame()`, which claims the slot with the frame the user moved to as its focus.

| Trigger | Where |
|---|---|
| Hover session starts | `setupImagePreload()`'s `onActivate`, subscribed to the card's hover intent (`subscribeCardHoverIntent`) — wired only when the render's `canHoverInput()` holds |
| Hover scrub frame change | `applyScrubImage()` in `scrub.ts` |
| Arrow click, wheel gesture, or touch swipe (slide mode) | The navigator's own `navigate()`, which steps through `navigateFrame(…, userInitiated = true)` |
| Committed scrub frame change (touch) | `commitSwipe()`, from `setupTouchSwipeNavigation()`'s `pointermove` handler in `scrub.ts` |
| Opening the image viewer | The navigator's `claimOpening()` in `image-viewer-navigator.ts`, called by `openImageViewer()` once setup has succeeded, just before the image viewer registers itself |
| Each arrow step or swipe inside the image viewer | `showFrame()` in `image-viewer-navigator.ts`, once the next index is known |

**Touch claims on a committed frame change, never on the finger landing.** Touch has no hover, so the hover claim never fires on a phone, and the touch paths claim for themselves. `setupSwipeGestures` takes no preload option: on a Slide cover the claim sits in the navigator's user-initiated steps, and on a scrub surface in `commitSwipe()`, past its early return for a step that lands back on the frame on screen. A locked direction alone claims nothing, since a finger landing on a surface starts a vertical scroll flick as often as a swipe.

- **Measured** in a popout, under an earlier once-per-card guard with the same trigger points: 50 bare taps across 50 multi-image surfaces fired no preload, and a swipe that changed a frame on a cold card fired exactly one, with further swipes on it adding none.
- **Every commit claims now**, and the claim is idempotent, so a card already warming starts nothing new — nor retries its held-back frames, a focus move by the slot holder being no new engagement.
- **Accepted cost**: the first swipe of a never-touched card can land on a placeholder.

Automatic recovery never claims. The Slide navigator's recovery — the first-image-fails auto-advance, the mid-animation failure retry, and every skip-animation step — goes through `navigateFrame(…, userInitiated = false)`, which shows its frame through `showFrameUnclaimed()` rather than `focusFrame()`. A reset shows its first frame the same way, and releases the focus (`releaseFocus()`). A card whose first image fails at render time must not take the slot from the card the user is actively swiping. The image viewer's own recovery path is the same: its navigation-error retry calls `showIndex()` with a raised attempt count, which shows the frame through `showFrameUnclaimed()`, so it never claims either.

### Native loads

**Observed**: 2026-09-26, Electron 43; macOS Safari 27.

A worker loads every frame, vault or web, through an `Image` built on the card's own window (`loadNatively`). `requestUrl` only probes a frame's HTTP status after a native failure — see [Failures](#failures).

- **A YouTube frame loads its start rung.** The worker writes `startThumbnailUrl(url)`, the rung `assignFrame` gives the element shown it later, so the worker and the element ask for the same URL and share one download. For a ladder URL only, it installs the step-down on the worker `Image`, which then resolves `true` on a real rung and `false` on the last rung's stand-in, and arms the rung time limit, so a rung unanswered after `YOUTUBE_RUNG_TIMEOUT_MS` resolves `false` too, with nothing recorded missing: a network failure, deferred rather than reported (see [image-loading.md](image-loading.md#rung-time-limit)). The preload stubs settle by calling `onload`/`onerror` directly, so suites loading no YouTube frame are untouched.

- **Downloads are shared within one document only.** A detached `Image` and an attached `<img>` given the same URL share one request, and the `<img>` paints from it. Across windows they never share, even though every window runs in one renderer process: a main-window `Image` plus a popout `<img>` make two requests, while an `Image` built from the popout's own window makes one. Hence `win`.
- **The element joins the load.** A frame the user navigated to with no ready source becomes the card's demand. The worker that takes it settles the demand `native` the moment its load starts, and the element is handed the raw URL to stream that same download, rather than waiting for the file to finish.
- **Ready means held.** `isFrameReady` holds for a web frame once an element was given its raw URL (`native`) or a worker of the card holds a load of it (`nativeLoads`) — the element then fetches it itself, or shares that load. `focusFrame` answers such a frame `{ ready: true }`: every frame is shown from its raw URL, so there is no source to hand back.
- **Every raw hand-off is recorded.** `focusFrame` marks an external frame it answers ready, which covers `showRequestedFrame` and the image viewer's steps alike, and `markExternalShown` marks every external frame `showFrameUnclaimed` or a settled wait shows, a worker's load included. No worker picks a frame in `native`. Vault frames stay unmarked.

### Streaming into an emptied element

**Observed**: 2026-09-26, Electron 43; macOS Safari 27.

An `<img>` already showing a picture keeps painting it until the new `src` is complete, and never streams the new one, in Blink and WebKit alike. So `showRequestedFrame` empties the element before handing it an external raw URL — on `focusFrame`'s `{ ready: true }`, or a `native` or `transient` outcome, the only ways a frame is shown.

- **Empty, then assign.** `el.removeAttribute('src')` just before `assignFrame` fires no `error`. The emptied element paints the new picture's rows as they arrive, and a memory-cached URL still reads `complete` true synchronously. The removal is the one `src` write outside `frame-state.ts`'s writers.
- **No placeholder, except for a YouTube rung.** A streamed frame leaves `scrub-loading` off: its own first rows replace the previous picture. A YouTube frame is hidden under `dynamic-views-rung-pending` instead until its rung is proven real — at its first rows, through the first-rows watch, or its `load` — since YouTube's stand-in can paint before any listener sees it (see [image-loading.md](image-loading.md#hidden-until-proven-dynamic-views-rung-pending)).
- **Blank, never the previous picture, by design.** Until a navigated-to external frame's first rows arrive, its element shows the surface's empty background. This holds for a first fast scrub onto a broken frame not yet checked too: the element stays blank for 4–5 frames (about 74–84ms, measured in a desktop Grid) until the failure removes the frame from the set. Holding the previous picture until the next one loads was considered and rejected: a blank while a picture loads is the intended look. Do not add a hold.
- **Vault frames never wait.** A vault frame is always ready, so it never becomes a demand, and it is assigned its raw URL as it is.
- **Moving on cancels nothing the worker holds.** When an `<img>`'s `src` changes mid-download, Chromium aborts the old request unless another client in the document holds that URL — the worker's `Image` does — and WebKit never aborts it.

### Held loads

**Observed**: 2026-09-26, Electron 43; macOS Safari 27.

While an `Image` that loaded a URL is still referenced, an `<img>` in the same document given that URL reads `complete` true synchronously. Its first decode takes 15–33ms for a picture a few hundred pixels wide, the same as a `blob:` URL's (2026-09-26, Electron 43); a 4000–6000px picture takes ≈80–170ms on desktop and 340–355ms on a Pixel 8a (2026-12-01). There is no new request, even for a `no-store` response — through forced GCs too. Once nothing references it and a GC runs, a `no-store` URL is requested again, and a cacheable one comes from the HTTP cache, reading `complete` false synchronously.

- **Only the slot holder pins.** The card holding the slot keeps its frames' `Image`s in `nativeLoads`, so its swaps read complete at once. That is up to 9 encoded frames of one card (`MAX_MULTI_IMAGES - 1`), with no byte bound — phone photos can run 5–10MB each — but only one card is ever pinned.
- **Released on the next claim.** When another card claims, `claimPreload` drops the previous holder's entries whose `img.complete` is true: loaded, errored, or orphaned by a closed popout, which leaves the `Image` complete with `naturalWidth` 0 and no event. An entry still in flight, stalled ones included, is dropped as it settles. Abort drops them all.
- **After a release.** A frame never shown is pickable again, and a worker re-warms it on the card's next claim — from the HTTP cache, or anew for a `no-store` host. A frame an element was shown stays in `native` and unpickable, and its element re-fetches it on its next show, through the emptied-element path.

### Failures

A native `error` cannot tell a broken image from a dropped connection, so a worker's failed load decides nothing on its own:

| The failed frame | What follows |
|---|---|
| Held by an element (`native`) | Deleted from `native` and deferred, with no fetch. An element that reported the failure put the frame in `brokenImageUrls`, which pick and ready check first; one that moved on leaves it to a background retry on the next claim that engages the card. Neither depends on which `error` fires first |
| Held by no element | `probeExternalImageStatus` asks the host for its HTTP status — see [External image status probe](#external-image-status-probe): `broken` marks it broken and refills or splices it through `onBroken`, `transient` defers it. A YouTube frame skips the probe and splits on the missing-rung memo instead. A demand that arrived while the probe ran takes its outcome, and its element streams the raw URL unless it is `broken` |

- **Slide covers mark, they do not splice.** A frame given raw to a Slide cover's element that then fails is marked broken by the navigator (`moveOnFromIncoming`, `watchShownFrame`) and gives its slot to the next reserve picture, or stays in the set when the reserve has nothing left.
- **Where entries leave the set now: replaced from the reserve.** Every multi-image entry leaves through `createPreloadBrokenHandler`: background-prefetch failures (the status probe's `broken`, a known-dead YouTube video) through `reportBroken`, and scrub-surface frame recovery (`setupFrameRecovery`) through `spliceBroken`, for Slide and scrub covers alike. The handler replaces the entry at its index with the surface's refill (`nextReserveUrl()` over the card's reserve), and splices only when the refill returns null. Once one entry is left, it drops that one too when `brokenImageUrls` holds it — unless the surface's frame on screen holds it loaded: the broken set is every card's, and another card's failure of a shared picture says nothing about the copy this card shows, whose image viewer would otherwise refuse to open. The renderer builds one refill closure per surface (`createReserveRefill()`) and hands it to the broken handler and the navigator, so every site of one surface shares one bound of `MAX_MULTI_IMAGES` takes per draw.
- **Scrub's all-broken branch** (`showFirstFrame`): after passing each broken entry to `onFrameBroken`, it searches again for the first unbroken entry and shows it when the set is not empty. With replace-in-place the set no longer empties, so without this the surface showed nothing although it held loadable reserve pictures.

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

Each card runs one hover intent, `setupCardHoverIntent()` in [hover-and-touch.ts](../../src/core/hover-and-touch.ts), wired by the renderer before anything subscribes to it. It requires a `pointermove` after `pointerenter` to activate, both filtered through `isHoverPointer`, so a finger never activates it. Prevents false triggers when elements scroll under a stationary cursor. The multi-image surfaces subscribe to it (`subscribeCardHoverIntent`) rather than running hover intents of their own.

- **Wheel gesture guard**: On hover-capable devices (`requiresHoverIntent`, the render's `canHover()`), `setupSwipeGestures` subscribes to the card's hover intent and attaches its non-passive `wheel` listener only while that intent holds — added on activate, removed on deactivate. A non-passive wheel listener is a blocking scroll handler for its region, so a cover the pointer merely crosses must not carry one. Removing it resets all gesture state, so nothing accumulated in one hover session leaks into the next. The card intent ignores the leave the open image viewer's overlay fires (the card is `viewer-active`), so a wheel gesture right after the image viewer closes over the card still navigates. Closed with the cursor off the card, the image viewer ends the card's hover (`endCardHover`), which detaches the listener: a later sideways wheel over the cover waits for the pointer to re-enter and move. Touch-primary devices attach the listener for good.
- **Arrow visibility**: Hover-only, with no setting to change it — gated by the `.interact` class on the card (set by the shared hover intent system in both renderers)
- **Image preload**: Claims the card's preload slot on hover intent activation — see [Preload scheduling](#preload-scheduling)
- **Hover zoom eligibility**: `.hover-zoom-eligible` set on a hover pointer's `pointerenter` to the current image, cleared from all images on its `pointerleave` — pointer events rather than mouse events, since WebKit synthesizes a `mouseleave`/`mouseenter` pair from a finger tap — unless the card carries `viewer-active`, since the open image viewer overlay fires `pointerleave` on a card the pointer never left, and dropping eligibility there replays the zoom-in when the image viewer closes — cleared from old image (now `.multi-image-frame-next`) after animation completes via the `clearOnSlideEnd()` of the handle `setupHoverZoomEligibility()` returns. Covers only — thumbnails do not zoom — and the card, not the image, is the session boundary.
- **Zoom cancel**: a frame change drops the zoom outright instead of easing out of it. The handle's `cancelForFrameChange()` adds `.zoom-cancel` — which suppresses the scale transition — before removing `.hover-zoom-eligible`, so the scale lands back at 1 within a single recalc rather than animating a zoom-out over the frame the pointer just moved to. It cancels once per hover session: the module's own `pointerenter` re-arms it and strips `.zoom-cancel` from every frame in the same recalc that marks the current one eligible, so a fresh hover animates normally — except the entry that consumes the image viewer's resume marker, which continues the session the viewer interrupted. The hover-session state lives in `hover-zoom.ts` alone; the renderer only calls the handle.

## Visibility reset

One IntersectionObserver per window, in [steps.ts](../../src/core/multi-image/steps.ts), watches every Slide cover and scrub surface (threshold 0). Each surface is registered with its reset closure through `observeVisibilityReset()` — the navigator's `reset()` by the renderer, a scrub surface's touch swipe `reset` by `setupScrubSurface()` — and removed with `unobserveVisibilityReset()` when the card's signal aborts:

1. Track a per-element `wasHidden` flag (initially `false`)
2. On not intersecting: set `wasHidden = true`
3. On intersecting AND `wasHidden`: set `wasHidden = false`, run the reset closure

The observer is built from `getOwnerWindow(el).IntersectionObserver`, so a popout's surfaces are observed from their own window.

### `reset()` behavior

`reset()` returns early while a slide is running. Otherwise it finds the first non-broken image index, sets `currentIndex`, clears `lastWrapFromFirstTimestamp` and updates the current image `src`. It also fires the `onSlideChange` callback via a `load` event listener on the current image after setting the new `src`.

## External image status probe

A native image `error` cannot tell a dead image from a dropped connection. When a worker's native load of a frame no element holds fails, `probeExternalImageStatus` asks the host for the frame's HTTP status through `requestUrl` (Obsidian API, bypasses CORS), so background preloading can refill or splice a dead frame out of the card's set.

- **It never shows a frame.** A picture that will not load natively is not shown, as in Obsidian's own embeds. The probe once copied the image's bytes into a same-origin `blob:` URL instead; measured on desktop and Android across 20 hosts, that copy rescued no real image, and it was removed with its byte-capped cache.
- **HEAD first.** `requestUrl({ url, method: 'HEAD', throw: false })` learns the status without downloading the image. A host that answers HEAD with 405 or 501 does not support the method, which says nothing about the image, so the probe asks once more with GET and leaves its body unread.
- **`throw: false` returns the status.** Without it, Obsidian's `requestUrl` rejects every status of 400 or above with an Error carrying a numeric `status`; with it, the status comes back on the response. A network failure — timeout, dropped connection, DNS — rejects without a status either way (desktop rejects with a bare string). A rejection that does carry a status is still read as the host's answer.
- **Why a 2xx answer is not a verdict.** Some hosts refuse browser image requests yet answer `requestUrl`: browser image loads send `Sec-Fetch-Dest: image` and `Sec-Fetch-Site: cross-site`, `requestUrl` sends `Sec-Fetch-Dest: empty`, and neither sends `Referer` (measured). The image exists, but the engine will not load it.

**YouTube frames skip the probe.** `loadPreloadUrl` never probes a ladder URL: the probe would ask about the set entry's own rung, which answers 404 for a video lacking it, and record a transient failure as a dead picture for the session (`brokenStatusUrls`). The worker's `false` splits on the missing-rung memo instead. When `mqdefault` is recorded missing for the video (`isThumbnailKnownDead()`) — a video without it has no rung of the ladder (measured, one that exists but has no thumbnail at all included) — the video is dead and the worker calls `reportBroken`, as a dead external picture is reported ahead of the user. Otherwise it is a network failure, and the frame is deferred with nothing remembered.

| Answer | Outcome | What follows |
|---|---|---|
| Status 400 or above (after the GET retry for 405 and 501) | `broken` | Marked broken and refilled or spliced through `onBroken`; remembered for the plugin session |
| Status below 400 | `transient` | Deferred to the next claim that engages the card, which loads it natively again; remembered for the plugin session, so a probe after another failure answers `transient` without a request |
| Rejection with no status | `transient` | Deferred to the next claim that engages the card, which loads it natively again; nothing remembered, so a probe after another failure asks again, since the same request may succeed later |
| Probe after unload, or answered after it | `transient` | Nothing recorded |

| State | Type | Purpose |
|---|---|---|
| `pendingProbes` | `Map<string, Promise<ExternalImageStatus>>` | Deduplicates concurrent probes of one URL |
| `brokenStatusUrls` | `Set<string>` | URLs a probe found dead, answered `broken` for the plugin session without a request |
| `transientStatusUrls` | `Set<string>` | URLs whose host answered a probe with a status below 400, answered `transient` for the plugin session without a request: the image exists, so a card claimed again would otherwise ask the host the same question after every native failure |
| `isCleanedUp` | `boolean` | Set on unload, so a worker of the unloaded module sends no further request and a probe in flight records nothing |

`brokenStatusUrls` outlives `brokenImageUrls`: a card's next draw clears its frames from `brokenImageUrls` and tries each natively again, and a frame the host already called dead is refilled or spliced again with no second request. A URL in `transientStatusUrls` changes nothing a card shows: its frame is still deferred and retried natively on each claim, only without the request.

Only the workers call the probe, so it runs only for frames 1 onward whose native load failed — never for the image a card is already displaying, whose failure its element reports. Copying that image on every card load, before the probe existed, was measured and removed:

- **It duplicated what the engine already does.** Navigating back to the displayed image re-serves it from the engine's own cache: instant on iPhone, and on the Mac a scrub back to it cleared its loading state before the next painted frame.
- **On iOS it was a second full download.** `requestUrl` is a native request outside WKWebView's HTTP cache. Opening a 40-card view queued 40 such downloads, served about one at a time, and a swipe's preload waited behind them — none of its frames arrived within 33s, and in an earlier run they hit the 60s request timeout. Without the copy, the same swipe warmed a 9-image card in 11s.

## Cleanup

### Per-card (AbortSignal)

A Slide cover runs on its card's own render signal, as a scrub surface does, so the renderer keeps nothing per Slide cover. The signal belongs to the card's `AbortController` in the renderer's `cardAbortControllers`: the card's own cleanup aborts it when the card unmounts or is replaced, and the renderer's batch `cleanup()` aborts every card's at once.

Abort behavior:

- The navigator finishes any running slide (`animation.finish()`), clears all `pendingTimeouts`, and aborts every element's frame listeners (`frameListeners`)
- The renderer unobserves the cover from the shared visibility reset observer (`unobserveVisibilityReset()`)
- The card's preload state gives up the slot, resolves every waiting demand `transient`, and drops every held load
- All event listeners use the `{ signal }` option for automatic removal

### Global (plugin unload)

`cleanupStatusProbe()` (`preload.ts`):

- Sets `isCleanedUp = true`, so a worker still running in the unloaded module sends no further request and a probe in flight records nothing
- Clears `pendingProbes`, `brokenStatusUrls`, `transientStatusUrls`

`initStatusProbe()` on plugin load resets the `isCleanedUp` flag. `brokenImageUrls` is cleared on load and unload alike by `resetBrokenImageUrls()`, beside the set in `image-loader.ts`.

## Constants

| Constant                 | Value | Purpose                                           |
| ------------------------ | ----- | ------------------------------------------------- |
| `FRAME_STEP_ANIMATION_MS` | 300   | Animation fallback duration (ms)                  |
| `MAX_MULTI_IMAGES`       | 10    | Cap on images per multi-image cover or thumbnail  |
| `UNDO_WINDOW_MS`         | 2500  | First-to-Last-to-First undo detection window (ms) |
| `MOVE_ON_MARGIN_MS`      | 50    | Added to the slide's duration before a failed incoming frame's move-on, so the exit keyframes finish first (ms) |
| `WHEEL_SWIPE_THRESHOLD`  | 5     | Accumulated deltaX to trigger navigation          |
| `WHEEL_GESTURE_GAP_MS`   | 150   | Quiet period for gesture end detection (ms)       |
| `TOUCH_SWIPE_THRESHOLD`  | 30    | Touch distance to trigger navigation (px)         |
| `SWIPE_DETECT_THRESHOLD` | 16    | Minimum movement to classify swipe direction (px) |
| `WHEEL_DECAY_RATIO`      | 0.3   | Decay phase entry (30% of peak)                   |
| `WHEEL_DECAY_MIN_EVENTS` | 5     | Events before decay is confirmed                  |
| `WHEEL_RESUME_RATIO`     | 3     | Acceleration ratio for new gesture detection      |
| `WHEEL_RESUME_DELTA`     | 15    | Absolute acceleration threshold                   |
| `HEAD_UNSUPPORTED_STATUSES` | 405, 501 | Statuses a host that does not support HEAD answers it with; the probe retries them with GET |
| `PRELOAD_CONCURRENCY`    | 2     | Preload workers per card                          |
| `PRELOAD_STALL_MS`       | 30000 | Time a preload may hold its slot without a result (ms) |
| `SCROLL_THROTTLE_MS`     | 100   | Scroll event throttle for icon restore (ms)       |

## Invariants

1. **Single animation at a time.** A surface's `FrameStepAnimation` holds one running flag, not a counter. `finish()` is idempotent (returns early with no slide running), and `start()` clears any timer a previous slide left armed.
2. **Broken frames skipped before navigation.** `firstUnbrokenIndex()` reads `brokenImageUrls`, and gives up after checking every entry or on landing back on the frame on screen.
3. **Undo window cleared on any non-wrap navigation.** `lastWrapFromFirstTimestamp` is set only on First-to-Last wrap, nulled on all other navigations.
4. **A prefetch failure removes a frame only when its status probe finds the image unusable** — an HTTP error status — or, for a YouTube frame, when the missing-rung memo holds `mqdefault`. A timeout or dropped connection leaves it in place, and a failed load of a frame an element holds is that element's to report: the Slide navigator marks it broken and refills its slot, and a scrub surface's frame recovery refills or splices it. A removed frame's slot goes to the next reserve picture whenever the reserve has one.
5. **Current image always has higher z-index.** Role classes (and thus z-index) are swapped only when a slide finishes (`finish()`), never mid-animation.
6. **Gesture accumulation reset on direction change.** `sign(deltaX)` change triggers immediate full reset — always intentional.
7. **Decay phase recovery requires both 5+ events AND meaningful acceleration.** Both `WHEEL_DECAY_MIN_EVENTS` and `WHEEL_RESUME_RATIO`/`WHEEL_RESUME_DELTA` must be satisfied to detect a new gesture.
8. **Probe state cleared on unload.** `isCleanedUp` turns away every probe after cleanup, and a probe in flight records nothing once it answers.
9. **Touch direction mapping inverted vs trackpad.** Swipe right = previous (natural scrolling), positive deltaX = next (trackpad convention).
10. **Visibility reset only on hidden-to-visible transition.** `wasHidden` flag prevents reset on initial intersection or repeated visible states.
11. **On hover-capable devices the wheel listener lives only while the card holds hover intent.** `setupSwipeGestures` attaches it on the card's hover intent's activate and removes it on deactivate (a leave, or the image viewer closing with the cursor off the card); where `canHover()` is false it attaches for good.
12. **Gesture state resets when the wheel listener detaches.** `accumulatedDeltaX`, `navigatedThisGesture`, `lastDeltaX`, `lastWheelTime`, and decay state are all reset. Without this, state from one hover session would leak into the next accepted gesture.
13. **At most one indicator hidden at a time.** `activeIndicator` is a single module-scope reference, not a set — `claimIndicator()` restores the previous one before taking it. Calling `restoreActiveIndicator()` when nothing is hidden is a no-op.
14. **One `activeIndicator` in the codebase.** It lives only in `multi-image/icon.ts`; only Scrub mutates it now that Slide is desktop-only. A second copy would silently break exclusivity across cards.
15. **Worker loads are built on the card's own window.** `new work.win.Image()`, never the main window's: a download is shared between clients of one document only, so any other window's `Image` downloads the frame a second time.
16. **Only the slot holder keeps its loads.** Another card's claim drops the previous holder's complete entries, an entry in flight goes as it settles, and abort drops them all, so the frames pinned in memory are never more than one card's.
17. **An external raw URL handed to an element is always recorded in `native`.** `focusFrame` and `markExternalShown` both mark it, so no worker downloads the frame again and a worker's failure of it never reaches the status probe.
18. **The status probe never supplies a source.** `probeExternalImageStatus` runs only after a worker's native load of a frame no element holds has failed, and answers `broken` or `transient` alone: every frame an element shows is its raw URL.
