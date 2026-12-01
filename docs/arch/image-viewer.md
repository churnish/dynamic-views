---
title: Image viewer
description: Full screen image viewer architecture — why the card view stays rendered underneath, the merged pointer-type-routed gesture backend, the safe-area media box, keyboard handler map (hotkeys first), focus and Tab, history back, arrow and swipe navigation, touch gating, opening on a picture still downloading, the open/close animation, close-mid-gesture handling, the three-stage close, the session record and its one unwind, and invariants.
author: 🤖 Generated with Claude Code
updated: 2026-12-02
---
# Image viewer

See also: [`odkb/electron-popout-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-popout-quirks.md)

`src/core/image-viewer.ts` implements a full screen zoom/pan image viewer overlay: the trigger, the open's wiring (building the clone, binding its input, registering its session), the three-stage close, and the public entry points. The pieces it wires live beside it:

| Module | Holds |
|---|---|
| `image-viewer-session.ts` | The `ViewerSession` record, one per open clone, the per-view `ViewerHost`, the `openSessions` registry and `disposeSession()` — see [Cleanup lifecycle](#cleanup-lifecycle) |
| `image-viewer-pose.ts` | The animation timing, the clone's class names, and the FLIP geometry the open and the close share (`computeViewerFlipPose`, `fadeOutViewerChrome`, `currentEmbedImage`) |
| `image-viewer-open.ts` | The open animation (`createOpenAnimation()`): the download wait, the mobile settle, `runOpen`, the bail and a step's cancel |
| `image-viewer-navigator.ts` | Navigation (`createViewerNavigator()`): `showFrame`, `showIndex`, the step, the open's own claim and the YouTube upgrade |
| `image-viewer-keys.ts` | The keymap `Scope` and the Space release listener (`createViewerKeyScope()`) |
| `image-viewer-gestures.ts` | The single gesture backend that pans, zooms and navigates |

`image-viewer.ts`'s public surface is seven functions and the `ViewerScrubHandle` type; everything else is private. A view holds its `ViewerHost` from `createViewerHost()`, imported from `image-viewer-session.ts`.

| Export | Role |
|---|---|
| `handleImageViewerTrigger()` | Entry point for card image clicks |
| `noteImageViewerTriggerPress()` | Records, on `pointerdown`, whether the press behind a card image click came from a hover pointer — the gate on that click's cursor seed |
| `setViewerImageSet()` | Registers a card's `PreloadState` at render time — its live `imageUrls` is the navigable image set |
| `setViewerScrubHandle()` | Registers a scrub surface's `{ resumeAt, reset }` at render time — what the close drives to resume or end the card's hover scrub |
| `cleanupAllViewers()` | Force teardown on view destruction |
| `closeAllViewers()` | Closes every open image viewer, wherever its owning view lives |
| `hasOpenViewer()` | O(1) "is any image viewer open" test, for hot keyboard paths |

**No image click travels past the card.** `handleImageViewerTrigger` stops every click it takes, keeping third-party image plugins (e.g., Image Toolkit) off image clicks. With the image viewer disabled it returns before that stop: the click reaches the card's own click handler, which stops it there, then opens the note through that handler's guards (context menu, long touch, poster reveal, drag-select) in the pane its modifier keys pick, or opens nothing when notes open from the title.

## Design principle: native parity takes priority

**When plugin behavior and Obsidian's native image viewer disagree, match native.** This outranks arguments from taste, convention, or platform guidelines. If native's choice looks wrong, reproduce it anyway and record the reasoning — do not "fix" it.

Two consequences worth stating outright:

- **Verify native before claiming it.** Native's behavior is frequently not where you expect: the drag cursor comes from a body class added during the drag, not from a rule on the native image viewer's own elements; the titlebar name comes from `img.alt` for wikilink embeds rather than URL derivation; the close button's hover lightens via svg opacity while its color stays fixed. Claims about native behavior have been wrong on first inspection because only one likely place was checked. Measure it at runtime.
- **Reproduce native's asymmetries too.** The close button is touch-sized and gets its background plate on `.is-phone` only, while its raised glass — blur, shadow and border — reaches tablets too under `.is-mobile.is-floating-nav`, and the titlebar reserves `--touch-size-m` of height across all of `.is-mobile` — so on tablets the titlebar reserves space the button never fills. That is native's inconsistency and it is mirrored deliberately. An earlier change extended the touch target to `.is-mobile` on accessibility grounds and was reverted under this principle.

Genuine divergences are kept to a short, deliberate list, each noted where it appears below: the plugin's own settings toggles, which native has no equivalent for; the history-back entry pinning to the main window's stack rather than `activeWindow`, so this image viewer does not ignore back in a focused popout the way native's does; an animated close arriving mid-exit being ignored outright rather than fought; a hidden titlebar not being re-animated on close, where native pops every chrome element to full opacity first; and the chrome opening at once over a picture still downloading, where native shows nothing until the picture's `load`.

## The single mount

**There is one display mode: full screen, on every platform.** The clone carries `.is-zoomed`, is appended to `body`, and is `position: fixed` over the whole window.

A second, pane-constrained mode existed until it was removed. It mounted the clone inside the owning `.workspace-leaf` at `position: absolute` with a ResizeObserver tracking the tab header inset, and brought a leaf-activity keyboard guard, a leaf-scoped keyboard-nav block, its own theme-colored chrome, a 90% size cap and the vault drag-out feature with it. Obsidian has no in-pane native image viewer, so removing it closed a divergence rather than dropping parity — do not reintroduce any half of it piecemeal.

The backdrop uses `--lightbox-background` (Obsidian's native image viewer variable, wrapped as `--dynamic-views-lightbox-background`) at 0.9 alpha, matching the native image viewer in both themes. The native image viewer class itself is not exported from the `obsidian` module, so it cannot be used directly (see [#419](https://github.com/churnish/dynamic-views/issues/419)).

The backdrop paints on a **child element**, not on the clone — see [Overlay chrome](#overlay-chrome).

Modals need no special handling, matching native — the native image viewer stays open behind a modal, and neither affects the other. Obsidian's `.modal-container` reads `z-index: var(--layer-modal)`, the same variable the image viewer reads, and is appended to `body` afterwards, so it stacks on top by DOM order and the image viewer stays open behind it. Keyboard precedence is handled separately, by the keymap scope — see [Keyboard handlers](#keyboard-handlers).

The overlay also opts out of the browser's default touch behaviors wholesale (`touch-action: none`, matching native's `.lightbox-media`). See [Touch](#touch).

### The card view stays rendered underneath

**The image viewer never hides or suspends the card view behind it, as native leaves the note behind its own.** Considered and rejected, for four reasons:

- **The show-through is native's.** Native paints its backdrop at 0.9 opacity, so the page behind shows through at 10%, and this image viewer's backdrop is the same 90% mix. Hiding the view would remove a show-through native has.
- **Two paths would have to undo it.** Drag-down dismiss fades the backdrop to reveal the view mid-gesture, and the close animation measures the card image to land on it (see [Geometry](#geometry)).
- **The overlay already carries native's compositing hints.** `will-change: transform` on the image (native's `.lightbox .media-wrapper img`) and `touch-action: none` on the overlay (native's `.lightbox-media`).
- **There was nothing measurable to gain.** On an iPhone 13 the two image viewers measured alike, both capped at 30fps — see [mobile-perf-roadmap.md](../dev/mobile-perf-roadmap.md#30fps-cap-shared-with-native).

One cost has no native counterpart: opening claims the card's preload (see [The navigable set](#the-navigable-set)), where native loads every image in its set through plain `<img>` elements. The workers load natively too; `requestUrl`, which on iOS moves each body across the native bridge as base64 (see `odkb/ios-webkit-quirks.md`), runs only after a native failure.

**Observed**: Obsidian 1.14.2 — the backdrop's opacity, the image's `will-change` and the media box's `touch-action`, on the native image viewer's live elements.

## Opening on a picture still downloading

**A press on a card image opens the image viewer whether or not its picture has arrived, for mouse, pen and touch alike.** A picture that has not arrived, a scrubbed-to frame still behind `scrub-loading`, a YouTube rung still hidden under `dynamic-views-rung-pending` (see [image-loading.md](image-loading.md#hidden-until-proven-dynamic-views-rung-pending)), and a card image still at `opacity: 0` all show the `zoom-in` cursor and open at once, like any other card image.

**The clone carries its own YouTube step-down.** `cloneNode` copies the card element's `src` attribute and its pending class but none of its listeners, so `buildViewerClone` installs the step-down on the clone's image through `watchFrameStepDown()` from `frame-state.ts`, the same callback `assignFrame` registers. Without it a stand-in the clone loads would never move on, and a real rung it loads would stay hidden; and the pending rule is unscoped, so it reaches the clone on `body` and keeps a dead video's stand-in hidden after the final `error`. The clone's request of a rung still running gets a time limit of its own (`armRungTimeout()`), since the card element's fires on the card element alone, so an unreachable host ends the open's wait through its error bail after `YOUTUBE_RUNG_TIMEOUT_MS` rather than 42–141s (see [image-loading.md](image-loading.md#rung-time-limit)). A step's source goes through `assignFrame` too — the ready branch of `showFrame` as well as `showFrameUnclaimed` — so a YouTube entry starts at its first rung not known missing and steps down in the image viewer as on the card.

**The clone drops `decoding`.** `cloneNode` also copies the `decoding="async"` a swipe in the Android app leaves on the frame it slid in (see [image-navigation.md](image-navigation.md#incoming-frame-decoding)), and `buildViewerClone` removes it: the image viewer's steps swap one `img` in place, where native builds one per picture, with `decoding: "async"`, and `async` on an element swapped in place would paint it blank for each decode.

**The image viewer never streams a picture, as native never does.** Native builds each picture with `decoding: "async"`, holds the one it opens on until `load`, and paints nothing of a picture stepped to mid-download until its file is complete. The image viewer shows a picture only once its file is complete too, on open and on every step, whatever the source: an external frame's raw URL, which a step receives while a card's worker is loading the frame or after a transient failure, and which can stream; a vault frame's raw URL (`app://` on desktop), which can stream too; or the card's own URL, still streaming. Cards are unaffected — they still stream their first picture, their vault frames and, into an emptied element, their external frames (see [image-loading.md](image-loading.md#first-rows-watch-watchfirstrows) and [image-navigation.md](image-navigation.md#streaming-into-an-emptied-element)).

**Measured, not inferred.** In a desktop popout, over a note in Reading view, native's open builds one `img` per image in the note, each with its `src` set, and holds only the one it opens on at opacity 0 until `load`. An arrow step onto a picture still streaming changed the title and showed an `img` reading `naturalWidth` 2400, `complete` false, opacity 1 and visible — yet it painted nothing, while the dimmed note behind showed that same picture's rows. So native streams pictures in notes and on Cards view cards, but never in its own image viewer, on open or on step.

**The one divergence: the chrome opens at once.** Native shows nothing at all until `load`, which here would leave an invisible overlay swallowing every click and cursor over the card for as long as the download takes. Instead the backdrop and titlebar are revealed the moment the image viewer opens, faded in on the normal open's keyframes and timing, and the close button, Escape and back work from then on. The picture waits under `.dynamic-views-viewer-loading`, the treatment a stepped-to frame downloads under, so the two look identical, and appears in place on its `load` — with no grow out of the card — with gestures attached then.

**Rejected on the way here**, in order: a press doing nothing, over an arrow cursor; a press passing through to the card and opening the note; nothing until first rows, then the whole native-style open; a blank picture-shaped box; and streaming the picture inside the image viewer, an interim fix that opened at first pixels.

**Observed**: 2026-09-25, Obsidian 1.14.2, desktop popout.

```
OpenAnimation.begin  (image-viewer-open.ts)
  ├─ awaits a frame ────────► chrome at once; the step path shows the frame on its load
  ├─ not complete ──────────► chrome at once, then wait
  │    ├─ load ─────────────► picture shown in place, gestures attached
  │    └─ error ────────────► bail
  │       (the first exit disarms the other)
  ├─ complete, pixels ──────► runOpenWhenSettled()
  └─ complete, no pixels ───► bail: reveal without animating
```

- **`load`, not pixels**: the wait ends on the picture's `load` or `error` — real events, so nothing polls. Rows decoded before `load` change nothing: a picture streaming when the image viewer opens on it waits exactly as one with no pixels yet does.
- **One exit wins**: `load` and `error` share an `AbortController` of their own (`downloadWait`), and whichever fires first aborts it, disarming the other.
- **Error while waiting**: the open's usual bail — reveal without animating, then `ensureGestures()`, which refuses a broken picture.
- **Awaited frame**: opening on a frame the card waits on (see [Index independence](#index-independence)) takes the same branch — the chrome opens at once, and the frame arrives through the step path, hidden until its `load`. A frame proving broken retries forward through that path, as a step's does.
- **Step while waiting**: an arrow key cancels the pending open through `cancelPendingOpen()` (the open animation's `cancelPending`), called first thing in the navigator's `showIndex`; swipes cannot arrive yet, since gestures attach only once a picture shows. It acts while the image still carries the measuring class — the normal open's mobile settle window and the frame between `runOpen`'s measurement and its animation included — or while the download wait is armed: it sets the one-shot flag, drops every scheduler and the wait's listeners, clears any card pose already written, and reveals whatever is still hidden without animating. The stepped-to frame then shows through the normal step path, and the open's own reveal never runs. Without it, the open would grow the card's pose over a different frame, or show the picture it waited on over the one stepped to.
- **Close while waiting**: every close path — Escape, the close button, history back, a press on the media box — fades the chrome out alone, then tears down. The loading class is a [close skip condition](#close-skip-conditions), so no FLIP runs on the unshown picture, and stage 1's `clearOpenSchedulers()` drops the wait's listeners.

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

- `pointer-events: none` is mandatory. `onOverlayClick` dismisses only when `e.target` is the media box (see [The media box](#the-media-box)), so a hit-testable backdrop would silently kill backdrop dismissal.
- DOM order is irrelevant. The clone's `contain: strict` makes it a stacking context, and `z-index: -1` paints the backdrop below the statically positioned `img` wherever it sits among the children — it is appended, like the other chrome.
- The `transition: background` that smooths theme changes moved with the background. Left on the clone it would style nothing.

The titlebar and close button replicate Obsidian's native image viewer declarations (`.lightbox-titlebar`, `.modal-close-button` + `.clickable-icon` + `.mod-raised`) rather than reusing those class names. Obsidian's internal class names carry no compatibility guarantee — the native image viewer itself is not part of the plugin API (see [#419](https://github.com/churnish/dynamic-views/issues/419)) — so borrowing them would couple the image viewer's appearance to private implementation detail. Theme customization still reaches these elements through the wrapped `--lightbox-titlebar-color` / `--lightbox-titlebar-display` variables, which is the supported surface.

The titlebar name resolves as `img.title || img.alt || getImageDisplayName(src)` — the same precedence the native image viewer shows, verified against Obsidian 1.13.5. Its `src` is `currentRawUrl`, never `imgEl.src` — see [The title must not come from `imgEl.src`](#the-title-must-not-come-from-imgelsrc).

Card images always carry `alt=""`, so in practice the name is the basename of the URL's decoded path, query string stripped — matching native for external images (`…/300` → `300`, `…demo.png?cachebust=99` → `demo.png`). Native shows a vault-relative path for `![[wikilink]]` embeds only because Obsidian sets `alt` to the link text there; that is the `alt` branch, not URL derivation.

The file name always shows, as in native; visibility is governed solely by the wrapped `--lightbox-titlebar-display` variable, which themes can still override. The titlebar fades out while the image is zoomed, matching native — keyed to `.is-pannable`, which both gesture backends maintain.

The close button needs no interaction guards of its own: `onOverlayClick` only fires when `e.target` is the media box, and the close button sits outside it.

Its chrome replicates native's `.modal-close-button` / `.clickable-icon` declarations: transparent background, white icon, `corner-shape` and `-webkit-app-region: no-drag` from `.clickable-icon`, sized on `--icon-m` (`--icon-l` under `.is-mobile`, where the icon color also re-points to `--text-normal`). `(hover: hover)` — native's own query, which reads the primary pointer so a tablet with a trackpad still gets hover styling — gates a background-modifier-hover backing plate and a brighter icon on `:hover`/`:active`; mobile presses dim the icon instead, through Obsidian's own tap recognizer, which the button opts into via the style-free `tappable` class and which then stamps `mobile-tap` on press. `.is-mobile.is-floating-nav` adds native's raised glass treatment (backdrop-filter, shadow, border, and an extra iOS mask edge), reaching tablets as well as phones; only the touch-sized target and its background plate stay phone-only. While `.is-dismissing` is set, a `body`-prefixed selector kills the icon's opacity transition outright, matching native — both gestures write the chrome's opacity once per frame to track the finger, and a transition would lag every one of those writes.

## Image sizing

The image itself still matches the native image viewer exactly: `max-width/max-height: 100%` of the media box, `padding: var(--size-4-2)` with `box-sizing: border-box`, and `width/height: auto` so images smaller than the box stay at natural size rather than upscaling. Measured against native at a 1100×800 viewport, an 800×600 image renders at 816×616 border-box in both.

There is no percentage cap anywhere. An earlier `90vh`/`90vw` desktop cap made large images visibly smaller than native and was removed, along with the `max-width`/`max-height` transition that existed only for the deleted maximize mode.

A second, outer layer of inset sits above that: the clone itself is padded by the four `--safe-area-inset-*` values, matching native's own `.lightbox` padding, so the whole media box clears a notch or the home indicator. See [The media box](#the-media-box).

## Dismissal

Six paths close the image viewer: the `x` button, a press on the media box outside the image, Escape, Space (on release, not press — see [Keyboard handlers](#keyboard-handlers)), drag-down dismiss or pinch-to-close (either, on every platform, since the touch route is no longer mobile-only), and a back press (see [History back](#history-back)). **Pressing the image itself never dismisses** — `onOverlayClick` requires `e.target` to be the media box, so image targets fall through. This matches the native image viewer, which closes on a click on its media box but not on the image. There is no longer a `dynamic-views-image-viewer-disable-dismiss-on-press` option; it existed solely to suppress image-press dismissal and became a no-op.

## History back

`src/core/history-back.ts`'s `registerHistoryBack(app, onBack)` lets a back press close the image viewer, as it closes the native image viewer — a mouse's back button, Android's back gesture, and Electron's `swipe`/`app-command` handlers all end up here. No API reaches Obsidian's history stack, so the only way onto it is an object Obsidian pushes itself: a `PopoverSuggest`-based entry (`HistoryBackEntry`, implementing `HistoryHandler`) whose `open()`/`close()` push and pop it, and whose `onHistoryBack()` is the hook a back press calls on the top entry.

The entry is pushed onto the **main window's** stack specifically, pinned there by writing `window.activeWindow = window` around `entry.open()` and restoring the previous value immediately after. Its own keymap scope — which would otherwise shadow the image viewer's Escape, arrow and `=`/`-` bindings — is popped at once, via `app.keymap.popScope(entry.scope)`.

**A deliberate improvement over native**, which pushes on `activeWindow` and so ignores back while a leaf popout is focused: every back feeder reachable while the image viewer is open reads the main window's stack, and a leaf popout forwards its own back gestures and mouse buttons to the main window rather than handling them itself. The accepted edge this trades in: with an image viewer open in a popout, a back press in the *main* window closes it instead of stepping the main window's own pane.

The release is the session's `historyRelease`, run by `disposeSession()` at **close stage 3, not stage 1** — a back press during the close animation still reaches the entry, which is swallowed there rather than cutting the animation short or navigating the pane behind it. `cleanupAllViewers()` and the setup `catch` run the same `disposeSession()`, so a torn-down view or a failed open never leaves an entry stranded on the stack.

## Open and close animation

The image grows out of the source card's rect on open and shrinks back into it on close, while the backdrop and titlebar cross-fade. An open on a picture still downloading runs the chrome's fade alone, and its picture appears unanimated once complete — see [Opening on a picture still downloading](#opening-on-a-picture-still-downloading). 200ms, `cubic-bezier(0.4, 0, 0.22, 1)` — native's own timing and easing for the same transition; recheck both on a new Obsidian version, as the gesture backend's own easing constants need too.

Two things native does **not** do, and neither does this: it does not skip mobile, and it does not consult `prefers-reduced-motion`.

### Geometry

**One helper computes the card-side pose, and both directions call it.** `computeViewerFlipPose(embedEl, imgEl, win)` returns a `{ transform, clipPath }` pair — the pose the image grows out of on open and shrinks back into on close — or `null` when the geometry is unusable, which sends each caller to its own no-animation path.

That sharing is the fix, not an incidental tidy-up. Native opens from an unclipped `<img>` in a note, where the element box and the rendered-image box are the same rect, so any scale between them is the same number. A card image is `object-fit`-ed, so the two diverge. With a larger scale on open and a smaller one on close, one measured card opened at `scale(0.2172)` and closed at `scale(0.1456)` — it grew out of one pose and shrank into a different, 33%-smaller one, reading as the image collapsing into a small box hovering over the card and then popping out of existence.

| Quantity | Value |
|---|---|
| Source rect `src` | The **card image's** rect, not the embed's. The embed is what was clicked; the image is what the animation has to land on |
| Rendered box | `k = min(cw / naturalW, ch / naturalH)`, then `naturalW × k` by `naturalH × k`, where `cw`/`ch` are `imgEl.offsetWidth`/`offsetHeight` minus `2 × paddingLeft`. The image viewer's image is `object-fit: contain` inside a padded `box-sizing: border-box` box, so neither its rect nor its content box is reliably the box its pixels occupy |
| Scale `s` | `min(src.w / shownW, src.h / shownH)` when the **card image's** own `object-fit` is `contain`, `max(...)` otherwise. The same expression at both ends |
| Offset | The card's **rendered-image center** — not `src`'s own center — minus `imgEl` rect center, on each axis. `object-position` places that center inside `src`: a percentage of the free space (`src.w − renderedW`, negative when the image overflows, as under `cover`), a length, or centered as the fallback |
| Clip | `inset(insetTop px insetRight px insetBottom px insetLeft px)` — a window placed by the same object-position offset rather than split evenly, so a top- or bottom-aligned crop lands on the rows the card shows |

Cards crop by default — `.card-thumbnail img` and `.card-cover img` are `object-fit: cover` until the container's `.image-fit-contain` class flips them (`styles/card/_previews.scss`, `styles/card/_cover-elements.scss`) — so `cover` is the common branch, not the exception.

`null` comes back when the card image is missing or zero-size, when `naturalWidth`/`naturalHeight` is 0 (never decoded), or when `k` or `s` is non-finite or non-positive. A degenerate value would otherwise land in a transform string, where a `NaN` invalidates the whole declaration and the write silently no-ops.

#### The clip is what makes a cropped card land correctly

Scale alone lands the whole letterboxed image on a card that shows only a crop of it. `clip-path` closes the gap: it resolves against the **border box** and **scales with the transform** — verified empirically, a 40px inset on a 200px element at `scale(0.5)` paints as a 20px screen inset. So the inset is written in untransformed pixels, and dividing the card's rect by the scale gives the window that lands exactly on it.

**One formula serves both fits — do not branch here.** On a 605×900 element with 8px padding, rendering 589×884, against a 128×128 card:

| Card fit | `s` | insetTop | insetRight | insetBottom | insetLeft | Result |
|---|---|---|---|---|---|---|
| `contain` | 0.1448 | 8 | 0 | 8 | 0 | Exactly the padding, which should never show |
| `cover` | 0.2172 | 155.5 | 8 | 155.5 | 8 | A 589×589 window scaling to the card's 128×128 crop |

The transform is written as `translate(dx px, dy px) scale(s)` and the clip as `inset(…)`, both on the image, and both animate to (open) or from (close) the identity pose — `translate(0px, 0px) scale(1)` and `inset(0px)`, held together in the `VIEWER_FLIP_IDENTITY` constant.

### Mechanism

**WAAPI, `fill: 'none'`, never `fill: 'forwards'`.** A forwards fill outranks inline style permanently, which would override every transform the gesture backends write for the rest of the image viewer's life.

`fill: 'none'` means the animation stops holding its end value the instant it ends, so **the underlying inline style is always made to equal the animation's end value** — for `clip-path` as well as `transform`, since the two are animated in a single call and revert together. The open clears both properties right after starting (its end state is the identity pose); the close writes both end values right after starting. Either way the revert is invisible whenever it happens, including when the fallback timer completes the open rather than `onfinish` — the open's finish handler clears both properties too.

Clearing goes through `imgEl.style.removeProperty('clip-path')`, not an assignment: `el.style.x = ''` trips `obsidianmd/no-static-styles-assignment` in this repo.

Completion is `animation.onfinish` **plus a `setTimeout` at duration + 50ms**, with an idempotent handler. `animation.finished` is unusable: the promise **rejects with `AbortError` on `cancel()`**, and every pre-empt, second close and `cleanupAllViewers` cancels — each would surface an unhandled rejection. `onfinish` does not fire on cancel either, which is why the cancel paths tear down explicitly rather than leaning on the timer.

### Open

`buildViewerClone()` in `image-viewer.ts` builds the clone; `createOpenAnimation()` in `image-viewer-open.ts` runs everything below once it mounts, from the picture's state to the reveal.

The hidden state is applied **at clone-build time**, synchronously, not after load — applying it after load would leave the backdrop fully opaque for the whole load window and then jump. The image gets `.dynamic-views-viewer-measuring` (written as `.is-zoomed img.dynamic-views-viewer-measuring`, (0,3,1), to beat `.is-zoomed img { opacity: 1 }`); the backdrop and titlebar get `.dynamic-views-viewer-hidden`. No inline opacity anywhere. An open on a picture still downloading clears all of it at once and hides the image under `.dynamic-views-viewer-loading` instead.

`runOpen` is one-shot, with the flag set as its first statement, before any bail. The error bail and a step's cancel (see [Opening on a picture still downloading](#opening-on-a-picture-still-downloading)) set the same flag, so no trigger firing after either can replay the open against a stale source rect.

It bails **on the clone first, then on the embed**. The embed outlives the image viewer in every close, so checking only the embed lets a dead clone through. The clone test is repeated as the first statement of the inner rAF, since a close can land between the measurement and the frame that starts the animations.

All three hidden states are cleared **in that rAF, not on finish** — under `fill: 'none'` the backdrop and titlebar would otherwise revert and vanish 200ms after every open. The fades use explicit `0 → 1` keyframes, which also sidestep the titlebar's own `transition: opacity`.

**Every failed first picture ends in the bail.** One already broken when the clone is taken (`complete` with no pixels) takes it at once: hidden states are applied at clone-build time, and with nothing to clear them the backdrop, titlebar and image all stay invisible while the clone still hit-tests and its pushed `Scope` still swallows every key — the user clicks, sees nothing, and lands on an invisible layer. One that fails while the image viewer waits on it takes the bail from the wait's `error` listener, which also ends the wait. `no-valid-images` covers neither: it fires only for all-broken cards, and indices 1+ are validated on hover or touch, so a first image can still fail here. The bail sets the one-shot flag, clears every hidden state, the loading class included, and calls `ensureGestures()`, which refuses the broken picture.

### Scheduling

**Only a complete picture with pixels schedules the normal open** (`imgEl.complete && imgEl.naturalWidth > 0`), and never YouTube's 120x90 stand-in, which reads complete before its `load` and which the clone copies: it opens as a picture still downloading, the clone's own step-down moves it to the next rung, and only a real rung's `load`, or the `error` of the last rung or of a rung past its time limit, ends the wait. A real rung's width ends the clone's pending class at open (`endRungPendingIfReal()`). Anything not yet complete, rows decoded or not, opens the chrome at once and waits for `load` instead — see [Opening on a picture still downloading](#opening-on-a-picture-still-downloading). **`complete` with no pixels takes the bail**: the card's image had already failed when the clone was taken, so neither `load` nor `error` will fire again and a listener would never reveal it.

Desktop then needs a single `requestAnimationFrame`. **Mobile defers until the visual viewport settles**: `resize` on both the owner window and `visualViewport`, each resize re-arming a 100ms timer, plus a 700ms backstop. The first to fire removes every listener, clears every timer, and runs one rAF.

### Tearing the deferred machinery down

The open path arms one of two sets of deferred triggers, depending on the picture: the download wait's `load` and `error` listeners, or the normal open's mobile settle timer, its backstop, their `resize` listeners and a rAF (the scheduler's, then `runOpen`'s own), then the animation's fallback timer. **An `AbortController` alone is not enough** — `signal` detaches listeners, but clears no `setTimeout` and cancels no `requestAnimationFrame`.

All of it is dropped by one function, `clearOpenSchedulers()` (the open animation's `clear`), which `createOpenAnimation()` pushes onto the session's `cleanups` the moment it builds the open — beside the gesture cleanup, the mobile long-press guard's abort and the `contextmenu` removal, never in place of them. Stage 1 of the close runs it, and so does `disposeSession()`, which the setup `catch` calls. Without it, closing during the mobile settle window leaves the 700ms backstop live, which then measures a removed clone and attaches wheel/pointer/touch listeners to it, and closing during the download wait leaves its `load` listener to attach them the moment the picture arrives.

### Gesture attachment is deferred

`setupImageViewerGestures()` runs synchronously, but attaches nothing — `ensureGestures()` is the **only** attachment path, called from the open's finish handler, from every bail, and from the `load` that shows a picture the image viewer waited on, the open's own wait or a step's. A gesture writes `imgEl.style.transform`, which a running animation outranks — an early write would be swallowed and then jump into effect the moment the animation ended. Double-attach is prevented by an `attached` flag closed over by `ensureGestures` itself, which also refuses to attach until the picture is complete (`imgEl.complete && imgEl.naturalWidth > 0`): the image viewer never shows a partial picture, so there is nothing on screen to pan or zoom before then, and a broken picture (`complete` with no pixels) never attaches.

### Close skip conditions

**An exit already carrying the clone away is checked first, before any of the above.** `getCloseState()` (see [Close mid-gesture](#close-mid-gesture)) reports `exiting: true` for the whole of a committed drag-down dismiss or pinch-to-close, and an animated `closeImageViewer()` call arriving in that window is a no-op — native ignores a close request during its own exits too. Only a teardown call (`animate: false`) proceeds regardless.

Past that gate, native animates the close only when it can land on the element it grew from. The animation is skipped, and the image viewer destroyed instantly, when any of these hold:

| Condition | Why |
|---|---|
| `animate === false` | Caller replaces the view in its next statement, or a committed exit has already animated the clone off screen itself (see [Close behavior](#close-behavior)) |
| Source embed missing or disconnected | Nothing to land on |
| `computeViewerFlipPose` returns `null` | Unusable geometry — a zero-size or missing card image, the image viewer's own undecoded image. The zero-size test lives here rather than on the embed's rect, since the embed is not the box being animated to |
| A close is already in flight on this clone | The second call finishes the first one's teardown instead |
| Navigated away from the opening image | The card is not showing this image |
| `getCloseState().zoom !== 1` | The shrink-to-card FLIP can only land where the card actually shows the image. Through the 250ms pinch spring-back the zoom is still under 1, while native already counts as back at 1x — a deliberate, accepted divergence: instant here, animated in native |
| An open animation is still in flight | |
| The image still carries the measuring class | The normal open has not revealed it, so there is no state to animate from |
| The image carries the loading class | Its file is still downloading, so it never showed and has no pose on screen to shrink from. On the image the image viewer opened with, the chrome fades out alone — see below |

**A close over a picture still downloading fades the chrome out alone.** While the image viewer is on the image it opened with (`data-navigated` unset) and that picture carries the loading class — the open's own wait included — the chrome is up with nothing under it, so an animated close fades the backdrop and titlebar through `fadeOutViewerChrome()`, the fade the full close runs too, and tears down when the backdrop's fade ends, with the same fallback timer, so no `data-closing` clone is ever left mounted. After a step the close stays instant, as native's is whenever it cannot land on the card. A plugin divergence by necessity: native never shows chrome over a picture it has not loaded, so it has no such close.

When the close does animate, it starts from wherever the chrome and image actually are, not from a fixed pose: the backdrop fades from its computed opacity — wherever a drag-down, or a fade-in still running, left it — the image's transform starts from its dragged pose, and a titlebar already hidden by a zoom or a dismiss is left alone rather than re-animated. This is a deliberate divergence — native's own close pops the backdrop, the titlebar and the image to their identity pose before fading, so every native close starts from the same place regardless of gesture state. The close button, in both, is never animated.

**The navigated test is two-way.** Native animates the close again once navigation returns to the opening image, so navigating away and back **re-arms** the animated close. A one-way "has navigated" latch would disable it permanently. `showIndex` sets or clears a `data-navigated` flag on the clone on every step, comparing against the index the image viewer opened at.

## Gesture system

Implemented in `src/core/image-viewer-gestures.ts` (`setupImageViewerGestures()`), called from `openImageViewer()` in `image-viewer.ts`.

| Parameter | What the image viewer passes |
|---|---|
| `imgEl` | The image the gestures transform |
| `container` | The clone, which carries `is-pannable`, `is-dismissing` and `is-grabbing` |
| `mediaEl` | The media box — see [The media box](#the-media-box) |
| `chrome` | `{ backdropEl, closeEl }`, the chrome drag-down dismiss and pinch-to-close fade by hand with the finger, as native fades its own backdrop and close button. The titlebar fades through CSS keyed on `.is-dismissing`, in both |
| `onDismiss` | The close, with `animate: false` — see [Close behavior](#close-behavior) |
| `onSwipeNavigate` | Steps the image viewer for a committed swipe; omitted for a single-image card — see [Swipe navigation](#swipe-navigation) |

**One backend, on every platform.** The former split — a hand-rolled desktop wheel/pointer backend and a separate native-style mobile touch backend, which never coexisted and attached by `Platform.isMobile` — is gone. `attachGestures()` is one closure holding one set of state (`scale`, `panX`, `panY`, `dismissTranslateY`, `swipeTranslateX`, and the touch/pinch/pen bookkeeping below), and input is routed by **pointer type**, not by platform: a mouse, trackpad or pen takes the pointer route wherever it is attached — a tablet with a trackpad included — and only finger touches reach the touch route.

Every path writes native's transform order, `translate(Ppx) scale(z)`, so pan is in screen pixels throughout and the pinch, pan and clamp behave as native's do — this was already true of the old split and is unchanged by the merge.

`ensureGestures()` is the **only** attachment path — there is no `autoAttach` parameter. See [Gesture attachment is deferred](#gesture-attachment-is-deferred) for when it is called and why nothing attaches synchronously.

### The media box

`.dynamic-views-viewer-media` (native's `.lightbox-media` and `.media-wrapper` in one box) wraps the image, and every gesture listens on and measures it rather than the clone. The clone itself is padded by the four `--safe-area-inset-*` values, matching native's own `.lightbox` padding, so the media box is inset from a notch or the home indicator; the backdrop, titlebar and close button are positioned against the clone's own padding box instead, so the dim stays full-bleed regardless. The live image is targeted as `.dynamic-views-viewer-media > img` specifically, since a running swipe's outgoing snapshot sits a level deeper (inside its own wrapper) and must never answer for it.

A click on the media box that misses the image closes the image viewer — `onOverlayClick` checks `e.target === mediaEl` — matching native's media box. A click in the safe-area padding lands on the clone itself and does nothing, also matching native. On desktop the insets are 0, so the media box covers the whole clone and the two cases coincide.

### Transform writes and clamping

`scheduleTransform()` is a single-slot `requestAnimationFrame`, so a burst of wheel, pointer or touch events costs one style write per frame. The callback reads the live state, so a reset issued mid-frame is picked up rather than queued behind a stale write. Scheduled and canceled through the clone's own window, never a bare global, which in a popout would schedule on the main window and silently no-op the cancel. The 1–10 zoom clamp lives in each caller, not in `scheduleTransform` itself — pinch-to-close drives zoom down to 0.1 on its way out and must not be clamped back up.

Clamping is against **live** dimensions: `panLimitX = max(0, (imgEl.offsetWidth * scale - mediaEl.offsetWidth) / 2)`, same for Y. Deliberately not cached — the media box resizes without a `load` event on every window resize, rotation and split view — and a cache would buy nothing anyway, since `imgEl.offsetWidth` is read in the same expression and the clone's `contain: strict` keeps the read cheap. At 1x the image never exceeds the box, so `panLimit` is 0 and pan is pinned with no separate flag — the same "no pan until zoomed" behavior native has.

`panBy(deltaX, deltaY, dt)` takes one sample of a per-axis exponential moving average (`panVelocityX = 0.5 * (dx/dt) + 0.5 * panVelocityX`), then the pan step. A zero `dt` — two events in the same tick, or a touch pan's arming frame — leaves the average untouched rather than dividing by zero. Both the pointer route and the touch route call it; only each caller's own anchors and scheduling differ. A single magnitude plus an `atan2` direction could not carry this average across a change of direction mid-flick, which is why velocity is tracked per axis rather than as a scalar speed.

### Wheel and double-click zoom

Three behaviors, as native's wheel has, on a `{ passive: false }` listener bound to the media box with no target check — the space around the image behaves the same as the image, on every platform, so a mouse or trackpad on a tablet zooms too:

| Condition | Behavior |
|---|---|
| `ctrlKey \|\| metaKey` | `preventDefault`, then zoom about the cursor |
| No modifier, scale > 1 | `preventDefault`, then pan |
| No modifier, scale = 1 | Ignored — **no `preventDefault`**, so normal scrolling is untouched |

**Zoom is additive, not multiplicative.** `deltaY` is normalized by `deltaMode` (`DOM_DELTA_LINE` ×40, `DOM_DELTA_PAGE` ×800), then the step is `-delta / 150`, doubled when `Platform.isMacOS && !Number.isInteger(e.deltaY)` — fractional deltas mean a trackpad. The result is added to the current scale and clamped to 1–10. Trackpad pinch synthesizes `ctrlKey` on every platform, so pinch lands in the zoom branch for free. **There is no `zoomSensitivity` setting any more** — the step matches native's, with no plugin multiplier.

- **Pan**: `panX -= 1.5 * deltaX`. Screen pixels, so travel is a flat 1.5 × delta at every zoom level with no scale division.
- **Focal zoom**: `pan' = (pan - f) * (zNew/zOld) + f`, where `f` is the cursor offset from the **media box** center.

Returning to 1x zeroes the pan explicitly, as native does, so zooming out after panning never strands the image off-screen.

**Double-click zoom** (`onDoubleClick`, bound to the media box) shares `computeDoubleTapZoomTarget` with the touch route's double-tap below: above 1x it is an absolute return to 1x with the pan dropped; below it, the image point under the tap is resolved in unscaled image space and re-centered at exactly 2.5x — `VIEWER_MAX_ZOOM` (10) never bounds it, and the wheel's additive step plays no part. It is rejected when the click is touch-synthesized — `isTouchSynthesizedMouseEvent()` in `hover-and-touch.ts`, which classes as native does a plain `MouseEvent` fired from a touch that already zoomed through the touch route, or from a Pencil — and for 300ms after the image viewer opens, so the click that opened it cannot pair with the next one and zoom immediately.

### Pointer drag pan

Every pointer that is **not** a finger — a mouse, a trackpad, or a pen — drags a zoomed image, on every platform, as a pen drags native's too. The listeners live on `imgEl` alone, so only the image starts a drag, and `setPointerCapture` retargets the rest of the stream to it — no document-level listener is needed, which is also why popouts need no special handling. Capture also lands the post-drag click on the image rather than the backdrop (measured), which is why native's swallowing of the post-drag click is not reproduced.

`pointerdown` arms only for the primary pointer's primary button on an image already zoomed past 1x (`e.isPrimary && e.button === 0 && scale > 1`); `pointermove` waits for 5px of travel before panning — a plain click on a zoomed image never pans or flashes the cursor — then applies the whole 5px in one step rather than trailing the pointer by it for the rest of the drag. Release (`pointerup`) coasts on the drag's momentum; cancel (`pointercancel`) does not. The listeners are permanently attached, so an id gate is what keeps a merely hovering pointer from panning: only moves carrying the pointer id captured at `pointerdown` are applied. **The `zoomSensitivity` setting and the earlier alt-drag gate on this route are both gone.**

**Cursor.** `.is-pannable` is toggled on the clone from inside `writeTransform`, guarded by a `wasPannable` boolean so an unchanged state writes no class (this runs every gesture frame, and the clone's `contain: strict` makes an unnecessary write costly). `is-grabbing` arms once the drag crosses its 5px threshold and clears on release or cancel — on the clone, never on `body` as native does. Native's own rule, `body.is-grabbing *:not(.workspace-leaf-resize-handle)`, is a universal descendant selector that restyles the whole document on every toggle: measured 5.5ms on add and 5.3ms on remove at 60 cards (~7,000 elements) — a dropped frame at each end of every drag — and, at the time, it also woke a body-class `MutationObserver` the plugin has since removed, which then had to bail. Scoping the identical rule to the clone is visually indistinguishable while the selector can only match its own handful of descendants; a first attempt still wrote the arm as a bare `.is-grabbing *` descendant selector, which sits in Blink's universal selector bucket and made every element of every unrelated restyle anywhere pay a fast reject against it — 12,788 rejects measured in one 100-card Grid re-render. The final form is three **keyed** selectors instead — the clone, the image and the close button — since `cursor` inherits and only the descendants that declare their own cursor need an arm.

### Touch: pinch, pan, momentum

Direct `touchstart`/`touchmove`/`touchend`/`touchcancel` listeners on the media box, restricted to finger contact by `fingerTouches()`: a touch is excluded when WebKit marks it `touchType: 'stylus'`, or when its identifier is in a set of ids Chromium's compatibility touches inherited from an active pen pointer — tracked because Chromium dispatches `pointerdown` before the paired `touchstart` (measured). Native keeps pen off its own touch path the same way; here a pen takes the pointer route above instead, and a finger landing while a pen is already down on Chromium is taken for the pen's until it lifts, an accepted edge.

- **Pan**: One-finger drag, screen pixels, no scale division, gated on the same 5px arming threshold the pointer route uses. `touchPanArmed` is the single authority behind three gates: the pan itself, momentum starting below, and a sub-threshold wiggle still counting as a tap for double-tap detection. Arming re-anchors the velocity clock so the idle time spent below the threshold cannot dilute the first sample, and applies the whole 5px in one step rather than trailing the finger by it for the rest of the drag.
- **Pinch zoom**: Two-finger gesture, anchored to the state captured **eagerly, the moment the second finger lands** (`beginPinch`) — not on the first two-finger *move* frame. A third finger arriving before any move freezes the gesture against that original anchor, and a later 3→2 drop resumes against the same anchor rather than a fresh one. Every later frame recomputes the zoom and pan from the captured anchor rather than a per-frame ratio, since accumulating a ratio lets rounding drift the zoom over a long gesture and never return to the start when the fingers do, and re-pins the image point that sat under the starting center. A zero anchor distance (two coincident touches) re-captures rather than dividing by zero.
- **Pinch-to-close**: Gated on the zoom captured at pinch start — a pinch begun while already zoomed in clamps at 1x and can never enter it. Pinching below 1x drives scale down to 0.1 (unclamped on the low end deliberately — pinch-to-close must be able to go there) and fades the chrome linearly with it. Release above 0.75 springs back to 1x and full chrome over 250ms; below it, the image shrinks to 25% scale and fades out, with the chrome, over 150ms before the close callback runs.
- **A pinch dropping back to one finger re-anchors the pan threshold** on whichever finger remains, as native does — the first finger's landing point is stale by then, and a promoted second finger was never there at all, so without this the next move would trip the threshold and jump the pan by that whole stale distance. Panning itself stays disarmed until a fresh single-finger press.
- **Momentum**: Half-life decay after release. Per frame, integrate (`panX += panVelocityX * frameDt`) *then* decay — decaying first would shorten every coast by roughly 5% and move where it comes to rest. The first frame assumes 60Hz, since it has no previous timestamp to subtract. A coast refuses to start below 0.03px/ms and stops below `(0.1/16)²`, both thresholds compared squared so no frame pays for a square root. `stopMomentumCoast` zeroes the velocities as well as canceling the frame — the moving average would otherwise seed the next gesture's first samples with the previous flick — and runs on every `touchstart` and from `resetZoom`.
- **A third finger freezes everything.** A third arms nothing on either route, as in native.
- **A canceled gesture never flings, but does unwind an in-progress dismiss or pinch-to-close.** `touchcancel` stops momentum outright rather than starting it, matching native. Unwinding a stranded `is-dismissing`/pinch-to-close state when the system takes the gesture over mid-close — WebKit's long-press image drag, a sidebar swipe, an incoming call — is a deliberate divergence: native leaves it stranded there, rare enough that native has never had to care and cheap enough here to rule out.
- **WebKit drag & drop**: the touch listeners are `{ passive: true }`; WebKit fires `touchcancel` when it takes the gesture over for a long-press drag, which the unwind above already covers.

### Drag-down dismiss

A one-finger drag arms a dismiss once it has traveled more than 20px, mostly downward (1.5× more vertical than horizontal travel) and only at 1x zoom — the horizontal swipe test runs first and, at 1x, always wins the arm before the dismiss test is even reached. Release commits (`playDismissExit`) on either a fling past 0.4px/ms or a drag past a third of the media box's height; otherwise the image springs back over 200ms and the titlebar returns with it. A commit slides the image past the bottom edge with the chrome fading to a floor of 0.1 opacity, over a duration that shortens with how far the finger already dragged (`computeExitDurationMs`, shared with the swipe exit below).

### Swipe navigation

Native's swipe thresholds, with the arm/edge/commit decisions factored into pure functions in `viewer-navigation.ts` (`classifyHorizontalDrag`, `getHorizontalEdges`, `decideSwipeCommit`) so they can be unit tested apart from the DOM. Runs on the same touch route as pan and pinch above — **on every platform, a desktop touchscreen included, not gated to mobile** — since the merged backend routes by pointer type rather than by platform.

- **Arming**: More than 20px of travel, and more horizontal than vertical by 2.5×. At 1x that is enough; zoomed in, the pan must also be within 10px of its bound in the drag's direction, so a zoomed image pans to its edge before it can swipe. A drag blocked this way still skips the dismiss test, as in native.
- **Commit**: A flick past 0.4px/ms commits in the direction of its velocity, even against the drag — zoomed in, only once it has also covered 10% of the media box's width. Otherwise the drag commits past 33% of the width.
- **Spring-back**: a swipe that does not commit, one that is canceled, and every committed swipe with **no `onSwipeNavigate` callback** ease back to center over 200ms, as native's do — a single-image card's image viewer passes no callback, and native arms and tracks a swipe on a single image too.
- **A second finger abandons the swipe without springing it back.** `beginPinch` clears the flag but leaves `swipeTranslateX` where it stood, since native's wrapper keeps its translate there too. Arming a dismiss instead zeroes it, since native's dismiss transform overwrites the wrapper's translate.
- **One composed transform.** `swipeTranslateX` and `dismissTranslateY` both join the pan in the single write `translate(panX + swipeTranslateX, panY + dismissTranslateY) scale(z)` — native translates an unscaled wrapper and zooms the image inside it, and composing the two offsets into the same expression is equivalent.

What a committed swipe does to the image DOM — the outgoing snapshot, its exit animation, and the incoming image's slide-in — is under [The swipe slide](#the-swipe-slide) in the Navigation section below. `settleSlide()` removes a still-running slide synchronously whenever a reset, a close, or the next commit needs the slot back: `Animation.finish()` would not do it synchronously (it dispatches `finish` only at the next frame) and `cancel()` queues no `finish` at all.

### Key and step zoom

`zoomByStep(direction)` zooms as native's `=`/`-` keys do (`computeKeyZoom` in `viewer-navigation.ts`): a 1.2x multiplicative step, rounded to one decimal away from the current zoom so repeated presses land on 1.2, 1.5, 1.8 rather than drifting on float noise, clamped to 1–10. Unanimated, and a no-op before gestures attach or during an exit. Reaching 1x again from the keys drops the pan, as the wheel does. See [Keyboard handlers](#keyboard-handlers) for how the key reaches it.

### Close mid-gesture

`getCloseState()` returns `{ zoom, exiting }` — the scale a close would animate from, and whether a drag-down or pinch-to-close exit is already carrying the clone off screen — read by `closeImageViewer()` **before** it tears the gestures down. See [Close skip conditions](#close-skip-conditions) for how both fields gate the close.

### Cleanup

`ViewerGestureControls.cleanup()` calls `finishSlide()` before `detach()` — settling any still-running slide before the tween it depends on is dropped, so a swipe cannot be caught mid-flight with the outgoing image stranded. `detach()` cancels the pending transform frame, removes every listener, stops momentum, drops the tween without settling it (settling would re-enter `onDismiss` on an image viewer that is already closing), releases pointer capture, and clears `is-grabbing` — the last of which matters because `pointerup` never fires once the clone is torn down mid-drag, and the clone stays mounted for the close animation regardless.

**No drag into the vault**: the overlay covers everything droppable, so a drag started on it has nowhere to land. `setupImageViewerGestures` writes `imgEl.draggable = false` once, at setup, because gestures never attach while the first image is broken and images are draggable by default. A `-webkit-user-drag: none` rule backs it up on non-mobile.

## Touch

Three mechanisms suppress the browser's own image-drag affordances, all unconditional now that the image viewer is always full screen.

| Mechanism | Governs | Scope |
|---|---|---|
| `imgEl.draggable = false` | The desktop HTML5 drag-and-drop path | Written once at gesture setup |
| `-webkit-user-drag: none` | The same desktop path, via CSS | Non-mobile |
| `touch-action: none` | Every default touch behavior, **including WebKit's long-press image drag** | The overlay, every platform |

**On WebKit, neither `draggable` nor `-webkit-user-drag` reaches the long-press affordance.** A press on an image with `draggable="false"` still starts a system drag, fires the drag-lift haptic, and then aborts with no payload. Only opting the region out with `touch-action: none` prevents it. Native does exactly this on `.lightbox-media`, and its image carries `draggable="false"` as well — the attribute alone is not what does the work there either. See `odkb/ios-webkit-quirks.md`.

The mobile `touchstart` stopPropagation that hides the press from Obsidian's long-press recognizer is unconditional for the same reason: nothing in the image viewer wants a long press any more.

### The title must not come from `imgEl.src`

Every image the image viewer shows holds a raw URL, but `imgEl.src` still does not name the frame on screen. The getter reads a raw URL back in serialized form, and a card scrubbed or Slide-stepped onto a frame still downloading carries the previous frame's source, or none, until that frame arrives — and the clone copies it. So anything needing the image's real address must read `currentRawUrl` instead — tracked from open and updated on every navigation step.

The titlebar name depends on this: read from the clone's `imgEl.src` while the card awaits a frame, it would name the frame the card left. `currentRawUrl` is derived from the matched entry in the navigable set, falling back to `imgEl.src` only for cards with no set. The YouTube upgrade reads and rewrites it too.

## YouTube resolution upgrade

Cards start at the first rung not known missing of the ladder their own display size selects, the narrowest that covers it, and step down past YouTube's stand-in from there (see [image-loading.md](image-loading.md#youtube-thumbnail-extraction)), so opening one would otherwise fill the screen with an image as narrow as 320px. `upgradeYouTubeResolution`, in `image-viewer-navigator.ts`, re-resolves the video at full resolution through `resolveYouTubeThumbnail()`, the one caller of the probe and its memo left, and swaps `imgEl.src` when it lands — the one write to the clone's `src` outside `frame-state.ts`'s writers.

Three things the obvious implementation gets wrong:

- **The image viewer has no video ID and cannot recover one with the forward parser.** `getYouTubeVideoId` returns null for a thumbnail URL — `vi` is not an ID-carrying path segment, and the WebP host is not a `youtube.com` name at all. `getVideoIdFromThumbnailUrl` is the reverse parser, deliberately limited to the two hosts the plugin emits.
- **Arrow navigation would revert it.** `showIndex` re-reads the card's raw URLs, so upgrading only at open lets a single `→` `←` round trip drop the image back to the card's rung permanently. The upgrade runs on **every index change**, not just at open.
- **The open path is synchronous and the probe is not.** By the time the probe answers, the image viewer may be closing, have closed, been torn down by `cleanupAllViewers`, or navigated elsewhere. The swap is guarded four ways: on `imgEl.isConnected`; on the clone not carrying `data-closing`, since a closing clone stays connected through its close animation, where a swap would change the picture mid-shrink and start a download for a clone about to go; on `currentIndex` not having moved since the probe started; and on `currentRawUrl` not having been superseded. None of the four subsumes the others.

A stepped-to frame, and a frame the open waits on, is probed only once its own source is applied: probed earlier, a quick answer would swap in the full resolution only for the frame's source to overwrite it. `currentRawUrl` is updated to the upgraded URL so a later probe can tell whether it has been superseded. The titlebar deliberately keeps the name it opened with — it is a label, not an address, and rewriting it mid-view to a different rung is visible noise.

## Keyboard handlers

Keyboard input runs through **one catch-all `Scope`** pushed onto Obsidian's keymap stack (`app.keymap.pushScope`), not through document listeners. `createViewerKeyScope()` in `image-viewer-keys.ts` builds it with the Space release listener; its `push()` runs once the clone has focus, and its `release()` is a member of the session's `cleanups`. A document listener cannot win against a modal: Obsidian's own keydown listener is capture-phase on `window` (`getEventListeners(window)` in the DevTools console lists it), so the capture path reaches Window before Document regardless of registration order. Escape closes a modal synchronously, and on desktop `.modal-container` is detached in the same tick, so by the time a document handler runs there is no modal left to detect. Checking keymap state instead is no better: the modal's scope is already popped by then.

A `Scope` removes the question. An open modal's `scope` sits on top of the keymap stack with **no parent**, and a key reaches only the top scope and its parents, so while a modal is up the image viewer's scope is never consulted at all — the first Escape closes the modal, the second reaches the image viewer.

**Observed**: 2026-09-24, Obsidian 1.14.2.

Registration is a catch-all `(null, null)`, the shape the hotkey catch-all on `app.scope` has too: an entry bound to a specific key swallows that key even when the callback declines, which would eat the arrow keys for the pane underneath on a single-image card, where the image viewer declines them. Returning `false` makes Obsidian's window listener call `preventDefault()` + `stopPropagation()`, which also keeps the event off the card's own keydown handler.

**Hotkeys claim the key first.** The catch-all hands every key to `app.scope.handleKey()` before touching it itself. Native listens on its own element, downstream of Obsidian's window keymap, so a matching hotkey always runs before it too — Cmd+Alt+→ runs `app:go-forward` rather than stepping the image. `app.scope` is the keymap root and holds the hotkey catch-all, and the image viewer's scope is parentless, so a key neither claims is not offered to the root twice. Only when `handleKey()` returns `undefined` does the image viewer's own dispatch run:

| Keys | Behavior |
|---|---|
| ArrowLeft, ArrowRight | Step through the card's navigable image set when it has more than one image; on a single-image card, reset zoom instead — native steps to the same image on a one-image set, which resets it too. See [Navigation](#navigation). |
| Escape | Close the image viewer. |
| Space | Armed on **keydown**, closes on **release** — a held Space (a repeat keydown) does not re-arm or close, matching native, which closes on the key's `keyup`. A document-level `keyup` listener on the owner window, capture phase, watches for the release wherever focus has moved to by then. |
| `=`, `-` | Zoom by one step, via `zoomByStep()`. See [Key and step zoom](#key-and-step-zoom). |

Every one of these returns `false`, so a key the image viewer handles never reaches the card's own keydown handler either. Anything else returns `undefined` and falls through to the parent scope. **The old mobile-only block list for Enter/R/ArrowDown is gone** — it existed to stop those keys re-activating the card underneath, and no longer applies now that the image viewer takes focus on every platform (see [Focus](#focus) below) rather than leaving it on the card.

**There is no leaf guard.** The clone covers the whole window and there is at most one open at a time, so "which pane owns these keys" cannot arise. The removed `isConstrainedViewerInactive()` existed solely because a leaf-mounted clone could sit in an inactive pane while another pane held focus.

### Focus

The clone takes focus (`tabindex="-1"`, `.focus({ preventScroll: true })`) **on every platform** — not desktop-only, as an earlier version of this document claimed. That is what routes keys to the clone rather than the card, whose own keydown listener never sees them and whose scope is popped on blur; the card also stops showing a `:focus-visible` ring while the image viewer is open. A capture-phase `pointerdown` on the clone re-focuses it after a tab switch.

**Tab is not trapped, as in native.** Tab is not one of the image viewer's keys, so the browser moves focus off the clone to the focusable elements behind the overlay, and the image viewer stays open. The native image viewer traps nothing either: measured with trusted keys in a desktop popout over a note in Reading view (Obsidian 1.14.2), focus left it for the view header's buttons and cycled through them, never returning, with the native image viewer still open.

- **A card Tab reaches draws its ring under the backdrop.** Accepted as native parity, where a focusable element behind the native image viewer shows its ring under the dim. The card reached is whichever holds the roving tabindex, not necessarily the source card.
- **The source card is the exception.** `.card.viewer-active:focus-visible::after` (`_image-viewer.scss`) resets its ring to the card's own border while its image viewer is open. It is keyed on the card's own `viewer-active` rather than a body class, so toggling it restyles that card alone, never every card in the view.

**Focus only returns to the card on desktop close** — mirroring native, which hands focus back to whatever opened the native image viewer on physical-keyboard devices. `Platform.hasPhysicalKeyboard` is not public, so this is gated on `!Platform.isMobile` instead. A `preempted` close — one image viewer pre-empting another — skips the return, since the new image viewer is about to take focus itself.

## Navigation

Two inputs step through the images a card can already navigate. Both go through the navigator's `step` (`createViewerNavigator()` in `image-viewer-navigator.ts`), and both exist only when the card registered a set of more than one image:

- **Arrow keys, on every platform.** ArrowLeft steps back, ArrowRight forward. There is no platform gate, matching native — a device without a keyboard cannot send an arrow key in the first place. It is deliberately not gated on `Platform.hasPhysicalKeyboard` either: gating on it left arrow navigation and the Escape close dead on tablets, and Obsidian 1.14.2 sets it on mobile only once, at startup, so a keyboard attached later never counts.
- **Swipes, on the touch route — every platform, a desktop touchscreen included.** Not gated to mobile: the merged gesture backend routes by pointer type rather than by `Platform.isMobile`, and native's own swipe is not touch-only either — its media box listens for the same pointer events the drag-pan route above uses. A committed swipe calls the `onSwipeNavigate` callback passed to `setupImageViewerGestures()`, which returns whether the image viewer moved to another image. Arming and commit are under [Swipe navigation](#swipe-navigation).

`resetZoom()` — called before every step, and exposed on `ViewerGestureControls` — zeroes `scale`/`panX`/`panY` and the swipe offset, cancels momentum, and removes any running slide, so a navigated image never inherits the previous zoom. Bounds need no extra handling beyond that: the `load` listener re-clamps the pan on every load, src swaps included, reading the image's live dimensions rather than any cached ones.

### The swipe slide

An arrow key swaps the image in place. A committed swipe slides instead, as native's does after a swipe. Two elements take part:

| Element | What it is | Motion |
|---|---|---|
| Outgoing | `.dynamic-views-viewer-slide`, a full-size centering box inserted just before `imgEl` inside the media box (native's `.media-wrapper.is-sliding`), holding a shallow clone of `imgEl` taken before navigating swaps its `src` — outgoing zoom and pan included | WAAPI, from the release offset to 50px past the **media box's** edge in the swipe's direction. 300ms from a standstill, shortening with the distance the finger already covered down to 80ms — `computeExitDurationMs`, sharing its formula (not its distance input) with the dismiss exit, which measures the clone's own height instead |
| Incoming | The live `imgEl`, already swapped to the new image at 1x | The gesture tween, 250ms, from 20% of the media box's width on the side opposite the exit to center, fading from 0 to 1 |

**A broken incoming image snaps.** `onNavError` retries through `showIndex()`, whose `resetZoom()` removes the outgoing slide and jumps the slide-in to its end, so the retry swaps in instantly. Native has no broken-image skip to compare against.

### The navigable set

`setViewerImageSet(embedEl, preloadState)` registers the card's `PreloadState` (`src/core/multi-image/preload.ts`), keyed in a module-scope `WeakMap` by the `.dynamic-views-image-embed` element — the same element `handleImageViewerTrigger` receives as `e.currentTarget`. The state's live `imageUrls` is what the image viewer may step through. DOM-keyed, so entries are collected when cards unmount; there is no explicit cleanup.

Two render sites in `shared-renderer.ts` populate it, both with a state built from the already-capped arrays:

| Site | Array | Cap |
|---|---|---|
| `renderSlideCover` | `imageUrls` (already `frameUrls`) | `MAX_MULTI_IMAGES` |
| `renderImage` | `scrubUrls`, when non-null | `MAX_MULTI_IMAGES` |

`scrubUrls` is capped and gated by the caller — thumbnails check their own scrubbing setting, covers check the navigation mode — so `renderImage` needs no extra condition. Every other format — Slide-mode covers aside, plus posters, backdrops, single-image thumbnails and single-image covers — registers nothing, and the image viewer is inert there.

**The image viewer steps a snapshot, not the live array.** The `WeakMap` stores the state the renderer passed, by reference; the copy is taken in `openImageViewer` (`state.imageUrls.slice()`). Taking it at open rather than at registration is both cheaper — cards whose image viewer never opens pay for no copy — and better ordered, since URLs at indices 1+ are validated only on hover or first touch and the broken ones are spliced out of this very array before the copy is made. Both source arrays are spliced in place by the card's broken-URL recovery while the image viewer may be open (a `createPreloadBrokenHandler` callback in both: called directly for Slide covers, and through `setupFrameRecovery` for scrubbable covers and thumbnails). Holding the live array would silently shift `currentIndex` mid-session and could shrink the set below the `length > 1` gate evaluated at open. Broken entries are still skipped — via the global `brokenImageUrls`, not via array mutation.

**Opening the image viewer claims the card's preload slot**, exactly like a hover session or a swipe, through `focusFrame` with the opened frame as focus. The claim runs only once setup has succeeded, just before the image viewer registers itself, so no failed open claims — whether it fails at an early bail or in the setup `catch`. A frame the card waits on is fetched through that same claim. Each arrow step or swipe claims again through `focusFrame` in `showFrame`, once the next index is known; a retry past a broken frame never claims. See [Preload scheduling](image-navigation.md#preload-scheduling).

### Index independence

The image viewer tracks its own `currentIndex`, resolved at open by `locateCardFrame()` from the card image's frame record (`frameRaw`, `src/core/multi-image/frame-state.ts` — see [Frame record](image-navigation.md#frame-record-frame-statets)). The record names the set entry whatever the element's `src` reads — a raw URL in its serialized form, or, while a scrub or Slide step waits on a download, the previous frame's source or none at all. It is read from the card's own element, never the clone, since the record is keyed by element.

Only an image whose record names no entry of the set — it has none, or the frame it names was spliced out as broken — falls back to matching its `src`, in two forms: the raw attribute and the resolved `src`. No match falls back to index 0.

**During a slide, the card's image is the frame coming in.** A Slide step, or a scrub surface's touch swipe, hands the current role over only when its slide lands, so for the length of one the `multi-image-frame-current` element is the frame sliding out. `currentEmbedImage()` reads the element carrying an enter class instead (`isSlidingIn()`, `steps.ts`), so an image viewer opened mid-slide opens on the frame the user stepped to — its index, its picture, and the clone keeps that element, dropping the other.

**A frame the card's image is waiting on outranks its `src`.** A scrub or Slide step onto a frame no worker has started loading yet — typically while both of the card's preload slots are busy — leaves the card's element awaiting that frame while it still holds the previous frame's `src` or has cleared it, so the `src` names the frame the card left, or nothing. When `awaitsFrame` holds for the card's own element — never the clone's, since frame state is keyed by element — the image viewer opens on the awaited frame instead: the clone's `src` is removed before it mounts, so the previous frame never paints, the frame is fetched through the same frame-scheduler path a step uses, carrying the open's claim, and it shows through that path too: hidden until its `load`, under the chrome the open revealed at once.

Navigating in the image viewer never advances the card underneath. Closing the image viewer leaves the card on whatever image it was showing.

### Stepping rules

`getNextImageIndex()` in `src/core/multi-image/steps.ts` is the pure stepper, extracted for testability. It shares its skip loop with `createSlideNavigator` and Scrub's first frame: all call `firstUnbrokenIndex()` in the same file, so they cannot drift apart:

- **Navigation always wraps** — past the last image returns to the first, and vice versa. There is no opt-out.
- **Broken entries are skipped**, each entry checked at most once, so a set that is all broken ends the scan.
- Returns `-1` for a set of one or none, when every entry is broken, or when the step lands back on `current`.

### Navigation errors

Each step arms its own `load` and `error` listeners on one `AbortController`, `navStep`, and the next step aborts it before arming its own. Reassigning `img.src` mid-load fires no `error` for the aborted request, so a superseded listener would otherwise survive and, on a later genuine failure, mark a different — valid — URL broken in the session-global `brokenImageUrls`.

- **Armed once the source is applied.** The listeners attach when the frame's source is assigned, not at step start: until then the element still holds the previous source, whose late `load` must not reveal the wrong picture.
- **One exit wins.** The step's `load` aborts its controller, disarming its `error`. The close aborts whatever step remains, through the navigator's `abort()` in the session's `cleanups`.
- **A pending frame found broken** — its worker load settled `broken` — takes the same error path with no `error` event.

On error the handler marks the URL broken and retries in the same direction through `showIndex()`, bounded by an `attempts` counter independent of the stepper's exhaustion guard. A retry is recovery, not navigation: it shows its frame through `showFrameUnclaimed()` and never claims the preload slot. `brokenImageUrls` is the shared skip set, and the only failure record: the Slide navigator keeps none of its own either.

**A step served raw that then fails is marked, never spliced.** A step handed its raw URL — while a card's worker loads the frame, or after a transient failure — shares that download and fails with it. `onNavError` marks the URL broken, and the card's worker leaves a failed load of a frame an element holds to that element, so the card's own set keeps the entry. See [image-navigation.md](image-navigation.md#failures).

### Zoom and gestures across steps

`showIndex` calls `gestures.resetZoom()` before swapping `src` so the incoming image starts at 1x. `.is-pannable` then clears the moment `writeTransform` next runs and sees the scale back at 1 — immediately for an arrow step, since `resetTransform` writes synchronously, or on the next scheduled frame for anything routed through `scheduleTransform`.

A swipe slide is the exception. Its snapshot keeps the outgoing zoom, and the backend holds `.is-pannable` (via `slideHoldsPannable`) until the incoming slide-in's tween completes, since native keeps its own zoom class until its incoming image's slide-in ends.

`ensureGestures()` closes a hole navigation opens: if the *first* image is broken, gestures never attached and nothing re-arms them. Without it, navigating to a valid image would leave that image with no pan, no wheel zoom, and no working `resetZoom` for the rest of the image viewer session. `showIndex` calls it on every successful load. It is also how the image viewer attaches gestures at all — see [Gesture attachment is deferred](#gesture-attachment-is-deferred).

### Titles

Titles after navigation use `getImageDisplayName(url)` only — not the `title || alt || basename` chain used at open. `title`/`alt` belong to the initially embedded image and must not be reapplied to a different one. Equivalent in practice today, since card images always carry `alt=""`.

## Cleanup lifecycle

### The session record

Every open clone has one `ViewerSession` (`image-viewer-session.ts`), created by `openImageViewer()` right after the clone is built, holding every piece of state its teardown must reach:

| Field | Holds |
|---|---|
| `host`, `clone`, `original` | The view's `ViewerHost`, the clone, and the card embed it opened from |
| `cleanups` | The stage-1 teardown members, in the order they are registered — see below |
| `gestures` | The gesture controls, so a close reads the zoom and exit state before stage 1 tears them down |
| `historyRelease` | The history entry's release — see [History back](#history-back) |
| `openAnimation` | The open animation while it runs: presence means an open is in flight, which stage 2 reads |
| `torndown` | The teardown latch |

`cleanups` holds, in registration order:

1. **The gesture cleanup**, returned by `setupImageViewerGestures()` in `image-viewer-gestures.ts` — the wheel, pointer and touch listeners, the pending transform frame, momentum.
2. **The input bindings' removals**, one per binding, from `bindViewerInput()`: the mobile long-press guard's abort (the clone's `touchstart` stopPropagation), the `contextmenu` removal, the touch counter's listeners and timeout, and the overlay and close button clicks.
3. **The open animation's schedulers**, `clearOpenSchedulers()` — the download wait's listeners, both settle timers and their listeners, the fallback timer, any pending rAF, and the animation itself.
4. **The keymap scope's release** with its Space release listener, and the navigation step in flight (`navStep`).
5. **A running close animation's cancel**, pushed by the close while it runs.

Members are **pushed, never replaced**, and every one is idempotent: the close runs them at stage 1 and again at stage 3, and a second close runs them once more. The focus-on-pointerdown and the hover tracker have no member — they go with the discarded clone.

### One unwind: `disposeSession()`

Every teardown ends in `disposeSession()` — close stage 3, `cleanupAllViewers()` and the setup `catch` alike. It runs the `cleanups` members, removes the clone, runs `historyRelease`, deletes the session from `openSessions`, and deletes it from its host's `sessions` only while it is still the registered entry, since a pre-empting image viewer may already have claimed it. It is latched on `torndown`: a second call does nothing, and a close's own stage 3 tests the latch first, so a close animation `cleanupAllViewers()` cut short never reaches the card afterwards.

### Two registries

- **`ViewerHost.sessions`**: one per Grid or Masonry view (the renderer's `viewerHost` field), keyed by card embed. The trigger reads it to tell an open from a close, and an open pre-empts every session in it.
- **`openSessions`**: module-scope, keyed by clone, shared by every view in every window. Backs the exported `closeAllViewers()`, which `main.ts` calls instead of stripping `is-zoomed`, and `hasOpenViewer()`, which lets `keyboard-nav/index.ts` skip a document-wide `.is-zoomed` query on every arrow keypress — sound because the clone is the only element that ever carries that class, so an empty map means the query would have found nothing in any document.

`registerSession()` writes both, as the open's last setup step; `disposeSession()` deletes from both.

**`openSessions` is pruned per session, never cleared, and that is load-bearing.** `cleanupAllViewers()` receives one view's host and disposes only that host's sessions. Clearing the shared registry from one view's teardown would drop another view's open image viewer from `closeAllViewers()` and `hasOpenViewer()` while its clone stays mounted and live.

### Error rollback

`openImageViewer()` creates the session before its try block and wraps the rest of setup in try-catch. On failure, `disposeSession()` unwinds whatever setup reached — the `cleanups` members registered so far, the clone's removal, and the history-back release if the entry was pushed — then `abandonViewerOpen()` runs. The session was never registered, so the next click on the embed opens an image viewer rather than closing a dead one. Prevents orphaned clones.

One mutation happens *before* the try block — `viewer-active` on the source card, set by the trigger. Every exit that leaves without an image viewer must roll it back, or the card keeps hover deactivation suppressed, and its focus ring with it (see [Focus](#focus)). `abandonViewerOpen()` is that rollback, shared by the catch block and by both early returns.

### Other module-scope state

- **`viewerCursorPositions`**: Last pointer position over each overlay, `WeakMap`-keyed by the source embed. Read on close to decide hover-intent restore and scrub resume.
- **`triggerPressFromHoverPointer`**: Whether the press that began the next click on each source embed came from a hover pointer, `WeakMap`-keyed by the embed. Written by `noteImageViewerTriggerPress()`, read and deleted by that click; only a `true` entry lets the click seed `viewerCursorPositions`.

The wheel listener needs no map: the gesture backend's `detach` removes it from the media box with the same `WHEEL_OPTIONS` object used to add it.

Because both registries hold the session until a teardown deletes it, a probe that removes a clone with `el.remove()` strands both entries, and the trigger then treats the image viewer as still open — the next click silently does nothing. Close image viewers the way the app does.

## Close behavior

`closeImageViewer()` runs in three stages. The clone stays mounted and visible for the length of the animation, but stops being live from the first stage onwards.

| Stage | What runs | Why here |
|---|---|---|
| 1. Immediately | `data-closing` on the clone; every member of the session's `cleanups` (which pop the keymap scope, remove the listeners, cancel any open animation and, through the gesture cleanup, drop `is-grabbing` from the clone) | Keys, clicks and gestures must not survive the frame the close starts on. The session stays registered |
| 2. Animate | The shrink back into the card, the chrome fading out alone over a picture still downloading, or nothing — see [Close skip conditions](#close-skip-conditions) | |
| 3. `runTeardown()` | `disposeSession()`: the stage-1 members re-run, then the clone's removal, the history-back release and deregistration from both registries; then `viewer-active` removal and the `data-viewer-dismissing` flag with its timer, which `isViewerDismissing()` reads for `setupTouchPress` and the keyboard-nav container's focusin handler; then the desktop focus return; then `restoreViewerSource()` | |

Two orderings inside stage 3 are load-bearing. Whether the clone held focus is read before the removal, which drops focus to the body, so the desktop return knows whether to hand it back. And the dismiss flag is armed here rather than at stage 1 so its window covers the moment the card becomes reachable again, not the moment the overlay started animating away.

**`runTeardown` is idempotent, and the latch lives on the session record** — its `torndown` field, not a closure flag. Each call to `closeImageViewer` builds its own `runTeardown` closing over its own `preempted`, so a closure-local flag would let a superseded close's fallback timer run a second teardown after a pre-empting close already finished: a double `restoreViewerSource()`, with the non-pre-empted variant firing while the pointer sits on a different card. `runTeardown` tests the latch before anything else, and `disposeSession()` sets it, so a teardown `cleanupAllViewers()` already ran also stops a close's stage 3 from touching the card.

**A second `closeImageViewer()` on an already-closing clone cancels the animation and tears down immediately** rather than returning early or animating again — the flag is read before it is written, precisely for that test.

**The close animation's cancel is pushed onto the session's `cleanups`, never stored in `openAnimation`.** That field's presence means "an open is in flight", which stage 2 reads. Both cancel paths reach the member: `cleanupAllViewers()` runs it through `disposeSession()`, and a second close runs it at stage 1. Without it, destroying a view mid-close leaves `runTeardown` and its 250ms fallback to fire ~200ms after the view is gone — running `restoreViewerSource()` against detached cards and arming a dismiss timer post-mortem.

`closeImageViewer()` takes its two flags as an options object, `{ preempted, animate }`. `preempted` is `true` from one call site, the pre-empt loop in `openImageViewer()`: the pointer is on the new card now and the new image viewer takes focus, so the close restores neither the source card's hover and scrub nor its focus. `animate` is `false` from three call sites. Two mutate the view in their next statement: the pre-empt loop in `openImageViewer()`, and `closeAllViewers()` itself, for shuffle and randomize. The third is the gesture backend's own `onDismiss` callback — a committed drag-down dismiss or pinch-to-close has already animated the clone off screen itself by the time it fires, so the FLIP shrink-back must not play on top of that exit. `cleanupAllViewers()` does not route through `closeImageViewer()` at all: it calls `disposeSession()` directly and needs no argument.

Card keyboard navigation reads a closing clone as closed: `isImageViewerBlockingNav()` matches `.dynamic-views-image-embed.is-zoomed:not([data-closing])`, since stage 1 cannot drop `.is-zoomed` without ending the animation.

Both post-close restorations are handed to `restoreViewerSource()`, a private helper in the same file:

- **Hover intent**: Restores `.interact` and `.interact-hover` on the original card to work around an Electron hit-testing issue where `:hover` and `mouseenter` are unreliable after clone overlay removal. Skipped when a new image viewer pre-empts the current one (`preempted`). When the cursor is outside the card the close ends the card's hover instead (`endCardHover`), as its leave would — the `pointerleave` that would normally do so already fired under the overlay and will not fire again. That releases the hover source, whose stranded `.interact-hover` would hold the image zoom open, and runs the card intent's end and its subscribers': keyboard navigation's hovered card is cleared and a Slide cover's wheel listener detaches. Gated on `canHoverInput`, matching the hover-intent wiring in `shared-renderer.ts`.
- **Scrub resume**: Tracks the hover pointer in the `viewerCursorPositions` `WeakMap`. On close, calls the surface's `ViewerScrubHandle` — `resumeAt(x, y)` to resume scrubbing if the pointer is still over a multi-image cover or thumbnail, and `reset()` if it is out of bounds or untracked. The renderer registers the handle per embed (`setViewerScrubHandle()`), backed by the same two functions its `pointermove` and `pointerleave` listeners call, so the contract is a call the type checker sees rather than an event shaped to reach those listeners.
- **What gets tracked**: Only hover pointers — a mouse, a trackpad, or an Apple Pencil in hover range — ever supply a position, so a finger never does:
  - The trigger seeds the click position, but only when the `pointerdown` that began the click came from a hover pointer. `noteImageViewerTriggerPress`, registered in the capture phase by `shared-renderer.ts`, records that per embed, and the click consumes it. WebKit reports every tap's `click` as `pointerType: 'mouse'`, and a trackpad iPad matches `any-hover`, so neither the click nor a media query can tell a tap from a trackpad click.
  - The overlay records `pointerover` and `pointermove` filtered through `isHoverPointer`. `pointerover` catches a Pencil already hovering where the overlay opens, which WebKit reports the moment it appears. `mousemove` is not used: its compatibility events carry no `pointerType`, so a Pencil and a finger look alike.
  - A hover-pointer `pointerleave` on the overlay drops the position. That covers a mouse leaving the window and a Pencil lifted out of range, which WebKit reports as a pen `pointerleave` at `-1, -1`. A Pencil tap fires one too, but its hover moves resume straight after.
- **Untracked pointer**: With no position left, the close counts as a leave. The card's hover ends, and the scrub's `reset()` returns a scrubbed multi-image surface to its first image, rewinding the touch-swipe index with it so the next swipe steps on from there.
- **Slid frame**: Scrub resets, slide keeps. A touch swipe marks its surface `data-slid-frame` when it slides a frame in, and the close skips both the resume and the reset for a marked surface, on every device and wherever the pointer rests; the swipe index stays with the frame. A hover scrub over the surface, or a hover leave's reset, clears the mark.

## Key types

```typescript
interface ViewerSession {
  host: ViewerHost;
  clone: HTMLElement;
  original: HTMLElement;
  cleanups: Array<() => void>;
  gestures: ViewerGestureControls | null;
  historyRelease: (() => void) | null;
  openAnimation: Animation | null;
  torndown: boolean;
}

interface ViewerHost {
  sessions: Map<HTMLElement, ViewerSession>;
}
```

One record per open clone, and one host per view, from `image-viewer-session.ts` — see [Cleanup lifecycle](#cleanup-lifecycle). `original` is the card embed the clone opened from, which the close lands on and restores. The open, navigation and input pieces share a `ViewerContext` beside it: the session, the clone's window, the elements `buildViewerClone()` makes, and the gesture controls typed non-null.

```typescript
interface ViewerGestureControls {
  cleanup: () => void;
  resetZoom: () => void;
  ensureGestures: () => void;
  zoomByStep: (direction: 1 | -1) => void;
  getCloseState: () => { zoom: number; exiting: boolean };
}
```

Returned by `setupImageViewerGestures()`. `resetZoom` is called only from navigation — arrow keys and swipes, on every platform. `ensureGestures` is called from there too, but is also the image viewer's **only** attachment path — see [Gesture attachment is deferred](#gesture-attachment-is-deferred). `zoomByStep` backs the `=`/`-` keys, and `getCloseState` is read by every close before gestures are torn down — see [Close mid-gesture](#close-mid-gesture).

The navigable set is the card's `PreloadState` (`src/core/multi-image/preload.ts`), registered by `setViewerImageSet()` from the renderer — its live `imageUrls` is the set. It carried a `format` discriminator until the two per-format looping settings it selected between were removed; navigation now always wraps. See [Navigation](#navigation).

## Invariants

1. **At most one image viewer open at a time.** `openImageViewer()` closes all others first.
2. **Every open clone has exactly one session, which names its source.** `session.original` is the card embed the clone opened from; the close lands on it and restores it, and the host is keyed by it.
3. **Gesture controls and listeners always cleaned up together.** Every teardown member lives in the one `cleanups` list, and every teardown runs the whole list — stage 1, then `disposeSession()`.
4. **Gesture attachment needs a complete picture.** Checks `imgEl.complete && imgEl.naturalWidth > 0`: a picture still downloading has nothing on screen to pan, and a `complete` one with `naturalWidth` 0 is broken and never attaches. After a normal open the wait is longer still — gestures attach only once the open animation ends or is skipped.
5. **Touch identifier matching is required.** The touch route tracks `prevTouch1/2` by `identifier` to distinguish finger lifts from new touches.
6. **Momentum animation frame must be canceled on all paths.** `momentumFrame` canceled on cleanup, on every `touchstart`, on `touchcancel`, from `resetZoom`, and by the coast's own stop threshold.
7. **Modals take keys, not the image viewer's existence.** A modal's parentless keymap scope shadows the image viewer's, so the image viewer stays open behind it and the first Escape closes only the modal. There is no DOM observation and no coupling in either direction — the earlier MutationObserver that closed image viewers on modal open was a plugin invention with no native counterpart.
8. **Focus on every platform, return on desktop only.** The clone gets `tabindex="-1"` and focus regardless of platform, and a capture-phase pointerdown re-focuses it on tab switch. Only the RETURN of focus to the card on close is desktop-only — see [Focus](#focus).
9. **The image viewer's image set is a snapshot.** Indices stay valid for the image viewer's lifetime even as the card splices broken URLs out of its own arrays.
10. **One navigation step's listeners at a time.** Each step aborts the previous step's controller (`navStep`) before arming its own `load` and `error`, which attach only once its source is applied; the close aborts whatever remains.
11. **`imgEl.src` is never a reliable address.** It reads a raw URL back in serialized form, and while a card awaits a frame it still names the frame the card left, or nothing. Read `currentRawUrl`.
12. **`openSessions` is pruned per session, never cleared.** It is shared across all card views; clearing it from one view's teardown drops another view's open image viewer from `closeAllViewers()` and `hasOpenViewer()` while its clone stays mounted and live.
13. **Every exit without an image viewer rolls back `viewer-active`.** Early returns and the setup catch share `abandonViewerOpen()`.
14. **The YouTube resolution upgrade runs on every index change, never only at open.** Applying it once lets one arrow round trip revert the image permanently, because `showIndex` re-reads the card's raw URLs.
15. **Every open reveals the chrome, and every path that skips or ends the open animation reveals the image viewer.** The hidden state is applied at clone-build time, so a path that leaves it on strands the user on an invisible layer that still hit-tests and still swallows every key. An open on a picture still downloading clears it at once; every other path clears it when its animation starts or the bail runs.
16. **Animations never use `fill: 'forwards'`, and the underlying inline style always matches the animation's end value.** A forwards fill outranks inline style permanently and would override every gesture transform for the rest of the image viewer's life; a mismatched underlying value flashes the pre-animation state when `fill: 'none'` stops holding the end. Covers `clip-path` as well as `transform` — both are animated in the same call, and both are matched and cleared together.
17. **Every deferred trigger the open arms is cancelable from one cleanup member.** An `AbortSignal` covers only the listeners — the timers and the rAF need explicit clearing, in the same member, `clearOpenSchedulers()`.
18. **Teardown runs at most once per session, latched on the session record.** A closure-local latch does not survive a second `closeImageViewer` call building a second `runTeardown`, and `disposeSession()` sets the same latch, so a view torn down mid-close stops that close's stage 3 too.
19. **The open and close FLIP poses come from one function.** `computeViewerFlipPose` is called by both directions, so the pose the image grows out of is the pose it shrinks back into. Writing the arithmetic twice — a larger scale on open and a smaller one on close — lets the two ends drift apart, and they did.
20. **The FLIP scale is derived from the rendered image and the card's own `object-fit`, never from element boxes alone.** The image viewer's image is `contain`-fitted in a padded box and the card image is usually `cover`-cropped, so element rects answer for boxes neither end actually shows.
21. **A picture shows only once its file is complete.** On open and on every step, whatever its source, a picture not yet complete stays under the loading class until its `load`, as native never paints a partial picture. The only thing the image viewer shows ahead of it is the chrome, at open.
