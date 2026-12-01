---
title: Drag handlers
description: Drag handler factory system, platform quirks, hover suppression strategy, the WebKit card drag fade, dataset freshness pattern for stale closures, and the drop tint over a view.
author: 🤖 Generated with Claude Code
updated: 2026-12-02
---
# Drag handlers

See also: [`odkb/electron-css-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-css-quirks.md)

The plugin supports four drag types, all implemented as factory functions in [`drag.ts`](../../src/core/drag.ts). Each factory returns an event handler (or handler set) wired up by the renderer. A `DataTransfer.prototype.getData` patch (`installDropTextPatch`) suppresses Chromium's platform-level `text/uri-list` for plugin-initiated drags.

## Factory functions

| Factory | Drag source | DataTransfer content | Notes |
|---|---|---|---|
| `createTagDragHandler` | Tag | `text/plain`: `#tag` | Nullifies `app.dragManager.draggable` so editor's dragover accepts via else-path |
| `createCardDragHandler` | Card / title | Obsidian link drag | Delegates to `app.dragManager.dragLink`. On WebKit, marks a dragged card for the [card drag fade](#webkit-card-drag-fade) |
| `createExternalLinkDragHandler` | External link `<a>` | `text/plain`: URL, or `[caption](url)` when caption differs from URL | Uses `DRAG_MARKER` MIME for `text/uri-list` suppression |
| `createUrlButtonDragHandlers` | URL button `<a>` | `text/plain`: URL | Returns `{ onDragStart, onDragEnd, onTouchStart }` + registers mousedown internally |

## DataTransfer and drop behavior

Native `<a href>` drag auto-populates `text/uri-list`, `text/html`, and `text/plain`. Obsidian's drop handler prefers `text/uri-list` and wraps as `[url](url)`. To insert plain URL text:

1. `clearData()` strips all native types (does NOT affect the drag ghost — ghost uses `textContent`)
2. `setData(DRAG_MARKER, '')` marks the drag as plugin-initiated
3. `setData('text/plain', url)` sets the drop text

The `getData` patch returns `''` for `text/uri-list` when `DRAG_MARKER` is present, causing Obsidian to skip wrapping and let CodeMirror's native handler insert `text/plain` directly. The patch must be applied per-window (each Electron `BrowserWindow` has its own `DataTransfer.prototype`). See [`odkb/electron-popout-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-popout-quirks.md).

### `effectAllowed`

`effectAllowed = 'copyLink'` allows both copy and link operations. `'link'` alone rejects drops into CodeMirror (uses `dropEffect = 'copy'`). The `copy` bit re-enables the macOS `+` badge (see platform quirks below), but working drops are more important than cosmetic suppression.

## Hover suppression on dragstart

Three JS-toggled classes control hover effects: `interact`, `interact-hover` (the hover-input-only half — see [hover-and-touch.md](../patterns/hover-and-touch.md)), and `poster-hover-active`. All are removed on dragstart, but with constraints:

**Card-level handlers** (`createCardDragHandler`, Bases `handleDrag`): remove all three synchronously via `clearCardHoverState()`.

**URL button handlers** (`createUrlButtonDragHandlers`): remove `interact` and `interact-hover` synchronously, but **defer** `poster-hover-active` removal via `setTimeout(0)`. This is because `poster-hover-active` controls `pointer-events: auto` on `.card-content` — synchronous removal sets `pointer-events: none`, aborting the drag before the drag system takes over. The deferred removal runs after dragstart completes.

The deferred `setTimeout(0)` also sets `pointer-events: none` on the icon itself, clearing the stuck `:hover` pseudo-class (Chromium keeps `:hover` on the drag source throughout the drag operation — see platform quirks).

## WebKit touch handling

WebKit native touch drags only partly follow the HTML5 DnD API. Whether `dragend` reaches the URL button in Obsidian's WKWebView is unchecked (see [`dragend` on WebKit touch drags](#dragend-on-webkit-touch-drags)), so the cleanup in `onDragEnd` (tooltip removal, pointer-events restore, body class removal) also runs from a `drop` fallback.

`dragstart` **does** fire for the URL button. Measured on iPadOS, the sequence is `touchstart` → `touchcancel` at ~165ms (the system drag taking the gesture over) → `dragstart` at ~321ms. What never fires for a drag gesture is `touchend`.

**`onTouchStart` fallback**: Registers a once-only document-level `drop` listener that runs the same `cleanup` function as `onDragEnd`. It listens in the capture phase, so a drop target that stops the event's propagation cannot hide it, and every removal passes `capture: true` as well, since `removeEventListener` matches on it. `cleanup` sets `cleanedUp`, so when both `drop` and `dragend` arrive the second call is a no-op. A `touchend` listener (also `{ once: true }`) removes the `drop` listener if the touch ends without initiating a drag — safe precisely because `touchend` is absent once a drag starts.

**Long-press context menu (`Platform.isIosApp` only)**: `onDragStart` additionally calls `app.dragManager.onDragStart()`. WebKit dispatches no `contextmenu` for a touch long press; Obsidian's `DragManager.onDragEnd` synthesizes one when a *registered* drag ends without having moved more than 5px, so registering here is what makes the card menu reachable from the URL button (#430). Gated to WebKit: on desktop the registration would replace the native two-line link drag ghost that the handler's `DataTransfer` setup exists to produce.

**Deferred tooltip interception**: Obsidian creates a `.tooltip` element from the icon's `aria-label` ~1-2s after native drag ends — well after `drop` fires. The `cleanup` function installs a MutationObserver on `document.body` that watches for tooltip creation, scoped to `urlValue` text match to avoid removing unrelated tooltips. The observer disconnects after 3 seconds.

**Click handler tooltip removal**: The `click` handler also removes `.tooltip` synchronously. This covers the iPad scenario where pressing the button opens Safari, and the tooltip persists when switching back to Obsidian.

## WebKit card drag fade

WebKit fades a drag source's text but not its backgrounds or pictures (see [WebKit drag source fade](#webkit-drag-source-fade)). A dragged card would otherwise show faded text beside full-strength image area backgrounds, so the plugin fades those backgrounds to match.

- **Class on**: `createCardDragHandler` adds `dynamic-views-drag-source` (`DRAG_SOURCE_CLASS` in `drag.ts`) to the card on `dragstart`, only when `Platform.isIosApp` is true and the drag source is the card itself. The same handler on the title link, draggable when the view opens files on the title, adds nothing: WebKit fades only the link's text there.
- **Class off**: `clearDragSourceOnDragEnd()` removes it on whichever arrives first of a `dragend` on the card and a `drop` in the card's own document (`card.ownerDocument`, popout-safe), then removes both listeners, so the later signal runs nothing. `dragend` alone would do where it fires, but whether it reaches the card in Obsidian's WKWebView is unchecked (see [`dragend` on WebKit touch drags](#dragend-on-webkit-touch-drags)), so the `drop` stands in, as it does for the URL button. Like the URL button's, the `drop` listener is in the capture phase, so a drop target that stops the event's propagation cannot hide it.
- **Neither arrives**: a drag that ends with no drop and no `dragend` leaves the class, and its listeners, until the next `drop` anywhere in the document. A later drag of the same card adds its own pair, and both pairs clear on that drag's end.
- **Stylesheet**: `card/_cover-placeholders.scss` sets `--dynamic-views-image-background-alpha: 0.25` on `.dynamic-views .card.dynamic-views-drag-source`.
- **What fades**: every `--dynamic-views-image-background-dimmed` definition reads that alpha (default `1`) — the resting ones in `_grid-masonry-shared.scss` and the hover ones in `_hover-and-touch.scss`. The cover, thumbnail, poster, backdrop and cover placeholder backgrounds all read the dimmed color, so they fade with the text.
- **What does not**: the card's own background, its borders and its `<img>` pictures stay as WebKit paints them, at full strength.
- **Android**: no class. Android's WebView shows no fade.

## Platform quirks

### WebKit drag source fade

**Observed**: 2026-11-29, iOS 27.2.

- **Text only**: for the whole drag, WebKit paints the drag source's text at 0.25 alpha through a DraggedContent document marker. Backgrounds, borders and `<img>` pictures keep full strength. Measured in Mobile Safari in the iOS Simulator, on a standalone page.
- **Invisible to CSS**: the source's computed `opacity`, `filter` and `color` are unchanged, and `:-webkit-drag` never matches. No selector can follow the fade, so the source needs a class set from JavaScript.
- **Android**: Obsidian's Android WebView shows no fade.

### `dragend` on WebKit touch drags

**Observed**: 2026-12-02, iOS 27.2.

- **Fires in Mobile Safari**: measured in Mobile Safari in the iOS Simulator, `dragend` fired on the drag source after a drop, and after a press that lifted the source and was then released without a drop.
- **Unchecked in Obsidian**: not measured in Obsidian's WKWebView, nor on an `<a>` drag source such as the URL button. The URL button and the card drag fade therefore both clean up on a `drop` as well, whichever of the two arrives first.
- **No `touchend` either way**: a drag gesture ends its touch with `touchcancel`, never `touchend` (measured on iPadOS, see [WebKit touch handling](#webkit-touch-handling)), so the `drop` fallback's `touchend` disarm holds whether or not `dragend` fires.

### Chromium drag source resolution

When both parent (`draggable="true"`) and child (`<a href>`, natively draggable) exist, Chromium picks the drag source BEFORE dispatching `dragstart`. `stopPropagation()` can't change the source — the browser has already decided. Fix: ensure only one draggable element exists (e.g., remove parent's `draggable` attribute for poster cards).

### Synchronous `pointer-events: none` aborts drag

Removing a class during `dragstart` that causes `pointer-events: none` on the drag source aborts the drag immediately (dragstart → dragend, no drag events). Style recalc from class removal is synchronous within the event handler. The browser checks `pointer-events` after `dragstart` completes and aborts if `none`. Hover class removal on dragstart is only safe for elements that DON'T have `pointer-events` gated by the class being removed.

### `:hover` persists during drag

Chromium keeps `:hover` on the drag source element throughout the drag operation. `pointer-events: none` via `setTimeout(0)` removes the element from hit-testing, which eventually clears the pseudo-class — but NOT immediately. The pseudo-class persists until the next hit-test triggered by actual mouse movement.

### macOS `+` badge flash (Chromium bug 40860622)

macOS calls `sourceOperationMaskForDraggingContext:` BEFORE Chromium dispatches the JS `dragstart` event. `effectAllowed: "uninitialized"` maps to `NSDragOperationEvery`, showing the `+` (copy) badge. ALL JS-level fixes exhausted: `effectAllowed` variations (`copyLink`, `link`, capture-phase `move`), `stopPropagation` removal, `-webkit-user-drag: none` (breaks drag entirely). VS Code has the same limitation.

## Drag ghost

URL button uses the native `<a href>` ghost (Chromium renders a 2-line ghost: title + URL). A hidden `<span class="dynamic-views-drag-text">` provides `textContent` for the ghost. Uses sr-only pattern (`clip: rect(0,0,0,0)`, `position: absolute`, 1×1px) — NOT `display:none`/`visibility:hidden` which exclude from ghost capture. The ghost text is refreshed on re-render via `dragText.textContent = card.urlValue`.

## Drop tint

**Observed**: 2026-12-02, Obsidian 1.15.1, Electron 43.

While a note is dragged over a Bases view, Obsidian's drag manager gives the view's `.bases-view` the `is-being-dragged-over` class, and `app.css` paints an accent tint on its `::after` (`position: absolute; inset: 0`) while making the view `position: relative`.

- **The tint scrolls away**: `.bases-view` is the scroll container, so a tint positioned against it pins to the top of the content. Measured on a standalone Grid 782px tall: at `scrollTop` 0 the tint matched the pane, at 1500 it sat 1500px above it. Native Cards does the same.
- **Re-anchored off the scroller** (`_grid-masonry-shared.scss`): for this plugin's views the drop class leaves `.bases-view` static, so the tint resolves against the nearest positioned ancestor — the embed wrapper (made `relative` under the `dynamic-views-embed` marker) or a standalone base's `.workspace-leaf-content`. It keeps `app.css`'s own color and alpha.
- **Offset by the chrome**: both ancestors also span the chrome above the scroller (toolbar, search row, error row, and a standalone leaf's view header). `measureDropTintTop()` writes the scroller's `offsetTop` as `--dynamic-views-drop-top` on each `dragenter`, before the drag manager's own listener adds the class (see [css-variable-wrapping.md](../patterns/css-variable-wrapping.md)).
- **Where the scroller stays the containing block**: a `transform` or paint containment on `.bases-view` makes it the tint's containing block whatever its `position`. Android Grid's `contain: paint` is lifted for the drag. The iOS full screen lift's `transform` cannot be, so the re-anchoring rules skip `.dynamic-views-full-screen-lift` and the tint there scrolls as in native views.
