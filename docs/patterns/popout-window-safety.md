---
title: Popout window safety
description: When and why to use getOwnerWindow(el) instead of bare window/document — covers cross-window pitfalls in Electron popout windows, the safe exceptions, and passing every open document to work that has no element to derive from.
author: 🤖 Generated with Claude Code
updated: 2026-12-02
---
# Popout window safety

Obsidian's "Open in new window" creates an Electron `BrowserWindow` with a separate `document` and `window` object (but sharing the same V8 isolate and JS heap). Plugin JS runs in the main window's context, but operates on DOM elements that may live in a popout's document. Bare `window`/`document` references always resolve to the main window — using them on popout elements causes silent failures: observers that never fire, `getComputedStyle` that reads the wrong stylesheet, `requestAnimationFrame` IDs that can't be canceled.

For the full list of cross-window pitfalls (silent observer failures, stale hit-testing, `instanceof` failures, RAF ID scoping, `defaultView` null after close), see `odkb/electron-popout-quirks.md`.

- **`instanceof` on popout nodes and events**: before Obsidian 1.16, `instanceof` against the module's node and event classes (`Node`, `HTMLElement`, `KeyboardEvent`) is false for a popout's nodes and events. From 1.16 it matches them, but other classes, such as `File` and `DOMRect`, still do not match across windows. The plugin keeps its duck-typed tests (`contains`, `classList`, `closest`) because `minAppVersion` predates 1.16.

## Core rule: derive from DOM

In `src/core/` and `src/bases/`, never use bare `document`, `window`, `new ResizeObserver`, `new IntersectionObserver`, `getComputedStyle`, `matchMedia`, `navigator`, or `document.createElement`. Always derive the correct window/document from the nearest DOM element.

Two patterns cover all cases:

| Pattern | When to use |
|---|---|
| `getOwnerWindow(el)` | Need the `Window` object (for constructors, `requestAnimationFrame`, `getComputedStyle`) |
| `el.ownerDocument` | Need the `Document` object (for `createElement`, `createRange`, `body`, `activeElement`, event dispatch) |

## `getOwnerWindow(el)`

Defined in `src/utils/owner-window.ts`:

```ts
export type OwnerWindow = Window & typeof window;

export function getOwnerWindow(el: Element | null | undefined): OwnerWindow {
  return el?.ownerDocument?.defaultView ?? window;
}
```

The exported `OwnerWindow` alias is the single definition of this intersection — annotate local window bindings and class fields with it (`const win: OwnerWindow = doc.defaultView ?? window;`) rather than spelling out `Window & typeof globalThis`, which trips `obsidianmd/no-global-this`.

Walks `el.ownerDocument.defaultView` to get the window that owns the element. Falls back to the main `window` when the element is null or its window has been closed (`defaultView` returns null after a popout closes).

### Usage categories

**Constructors** — observers created from the wrong window silently fail on popout elements:

```ts
const win = getOwnerWindow(scrollContainer);
new win.IntersectionObserver(callback, { root: scrollContainer });
new win.ResizeObserver(callback);
```

**`requestAnimationFrame`** — RAF IDs are scoped per window; canceling on the wrong window is a silent no-op:

```ts
getOwnerWindow(cardEl).requestAnimationFrame(() => { ... });
```

**`getComputedStyle`** — must read from the element's own window to get correct values:

```ts
getOwnerWindow(wrapper).getComputedStyle(wrapper).fontSize;
```

### Call sites

`getOwnerWindow` is used across the codebase:

| Directory | Files |
|---|---|
| `src/bases/` | `card-view-shared.ts`, `full-screen/controller.ts`, `full-screen/system-chrome.ts`, `grid-view.ts`, `masonry-view.ts`, `scroll-pin.ts`, `shared-renderer.ts`, `utils.ts` |
| `src/core/` | `color-scale-probe.ts`, `context-menu.ts`, `embed-scroll-fade.ts`, `emoji-glyph.ts`, `hover-and-touch.ts`, `icon-alignment.ts`, `image-loader.ts`, `image-viewer-gestures.ts`, `image-viewer.ts`, `keyboard-nav/card-reveal.ts`, `keyboard-nav/focus-state.ts`, `multi-image/steps.ts`, `poster.ts`, `scroll-gradient.ts`, `scroll-preservation.ts`, `text-preview-dom.ts`, `truncation-cut.ts` |
| `src/utils/` | `card-spacing.ts` |
| `src/` | `plugin-settings.ts` |

The image viewer's gesture modules in `viewer-gestures/` are not among them either: `image-viewer-gestures.ts` derives the clone's window once and passes it to the image stage, the frame tween and the exits, which schedule and cancel every gesture frame on it.

`multi-image/preload.ts` is not among them, though its preload workers need the card's window: `shared-renderer.ts` derives it with `getOwnerWindow(cardEl)` and passes it into `createPreloadState()`, which builds every worker `Image` on it.

## `el.ownerDocument`

Use when you need the `Document` rather than the `Window` — element creation, range creation, body class reads, event dispatch, or `activeElement` checks:

```ts
// Create elements in the correct document
const div = cardEl.ownerDocument.createElement('div');
const textNode = cardEl.ownerDocument.createTextNode(title);

// Read body classes from the correct document
const body = cardEl.ownerDocument.body;

// Dispatch events on the correct document
cardEl.ownerDocument.dispatchEvent(new CustomEvent(PROPERTY_MEASURED));

// Check active element in the correct window
const active = scrollEl.ownerDocument.activeElement;
```

When you need both `Document` and `Window`, use `ownerDocument` for document operations and `getOwnerWindow` for window operations — don't chain `ownerDocument.defaultView` manually (the utility handles the null fallback).

## `getAllDocuments()` — work spanning every window

Some work must reach every open document (main + popouts) but has no DOM element in scope to derive from. `main.ts` collects the documents and passes them in as an argument — `applyDisplayStyles()` and `clearDisplayStyles()` each take a `Document[]`:

```ts
applyDisplayStyles(this.getAllDocuments(), settings);
```

Work that nothing measures in the same task can write the main window's body alone and leave the popouts to Obsidian's body mirror, which copies every `--` inline property of the main body onto each popout's, adding, changing and removing as the main body does, a microtask later. `publishColorScales()` and `clearColorScales()` take the main `document` only for that reason: a popout probed directly would also read the previous theme, since its stylesheets arrive through the same mirror.

`getAllDocuments()` is a private wrapper, `[document, ...this.getAllPopoutDocuments()]`. `getAllPopoutDocuments()` walks Obsidian's undocumented `floatingSplit`, typed through the module augmentation in `src/obsidian-augments.d.ts`, to collect all popout documents:

```ts
getAllPopoutDocuments(): Document[] {
  return (
    this.app.workspace.floatingSplit?.children.map((popout) => popout.doc) ??
    []
  );
}
```

- **Read at each call.** The list is collected when the work runs, so a popout opened since is included and a closed one is not.
- **Only without an element.** If you have any element, prefer `getOwnerWindow(el)` or `el.ownerDocument`.

## Safe exceptions

These bare global usages are safe and do not need the DOM-derived pattern:

| Usage | Why it's safe |
|---|---|
| `document.body.classList` reads for config classes | Obsidian mirrors the main window's body classes and inline styles into popouts (at the next microtask); the plugin's own `applyDisplayStyles()` (`display-styles.ts`) also writes them directly to every open document, main and popouts alike, rather than waiting on that mirror. The main `document.body` is the canonical source — always available, no popout lifecycle dependency. |
| `window.setTimeout` / `window.setInterval` / `requestIdleCallback` | Process-level timers, not window-scoped. Fire regardless of which window scheduled them. |
| `new Image()` for YouTube thumbnail validation (`validateYouTubeThumbnail`) only | Never inserted into DOM — used only to read whether a thumbnail rung decodes and how wide it is, so no document context matters. A prefetch that must share its download with a card's element is **not** this case: build it on that element's window (`new win.Image()`, `win` from `getOwnerWindow`), because a download is shared only between clients of one document, never across windows (measured, Electron 43). |
| Offscreen `document.createElement('canvas')` for measurement | Would be safe if used (never inserted into a visible document), but the codebase currently uses the popout-safe `ownerDoc.createElement('canvas')` pattern instead. |
| `window.activeWindow = window` around `registerHistoryBack()`'s `entry.open()` call (`src/core/history-back.ts`) | The one place in the codebase that deliberately overrides `activeWindow` rather than deriving from a DOM element. The Obsidian API it wraps — a `PopoverSuggest`-based history-stack push — reads `activeWindow` internally to decide which window's stack to push onto, and every image viewer, wherever it opened, is meant to register on the **main** window's stack specifically: every back feeder reachable while it is open (mouse back button, Android back gesture, Electron `swipe`/`app-command`, and a leaf popout's own back gestures, which Obsidian forwards to the main window) reads that one stack. The write is synchronous, immediately followed by the single call that reads it, and unconditionally restored in a `finally` block even if that call throws — a narrow save-restore bracket, not a standing override. See [image-viewer.md](../arch/image-viewer.md#history-back). |

### Timers must be main-window timers

Bare `setTimeout` is still correct in principle — timers are process-level, not window-scoped. The codebase nonetheless writes them as `window.setTimeout` to satisfy the `obsidianmd/prefer-window-timers` lint rule.

`getOwnerWindow(el).setTimeout(...)` is **prohibited**. A timer scheduled on a popout window is destroyed when that window closes, so any deferred work silently never runs. That is a behavioral change, not a lint fix. Always schedule on the main `window`.

Two consequences for types:

- `window.setTimeout` returns `number`, not `NodeJS.Timeout`. Declare timer handles as `number | null`, not `ReturnType<typeof setTimeout> | null`.
- `window.clearTimeout` accepts `number`. Mixing the two handle types across a module boundary produces a TS2345 mismatch.

### `createEl` / `createDiv` always append

Obsidian's `createEl`, `createDiv`, and `createSpan` are declared on `Node` and **append** to the node they are called on. They are not detached factories.

This makes them a drop-in replacement for `ownerDocument.createElement` only when the element is unconditionally appended to a parent that is already in scope. Keep `ownerDocument.createElement` when:

- The element is inserted with `insertBefore`, `after`, or `before` rather than appended (`DomElementInfo.prepend` covers the insert-at-index-0 case only).
- The element is returned or stored detached and parented later.
- The append is conditional — `createDiv()` would leave empty elements in the DOM.

`doc.win.createDiv()` — the form the lint rule suggests — does **not** typecheck. `Window` carries no such method.

A binding typed `OwnerWindow` does typecheck: `win.createDiv(cls)` calls that window's own global `createDiv`, which builds a detached element in that window's document (see `odkb/electron-popout-quirks.md`), ready to insert with `before` or `after`. The image viewer's swipe slide wrapper is built this way (`viewer-gestures/exits.ts`).

## Common mistakes

- **`new ResizeObserver(cb).observe(popoutEl)`** — uses the main window's `ResizeObserver` constructor. The observer silently never fires. Use `new getOwnerWindow(popoutEl).ResizeObserver(cb)`.
- **`window.requestAnimationFrame(cb)` then `window.cancelAnimationFrame(id)`** — if the element is in a popout, the RAF runs in the main window's frame loop (wrong timing) and cancellation may target the wrong ID pool. Use `getOwnerWindow(el).requestAnimationFrame(cb)`.
- **`getComputedStyle(el)` without qualifying the window** — reads from the main window's style context, which may return different values if the popout has different viewport dimensions. Use `getOwnerWindow(el).getComputedStyle(el)`.
- **`document.createElement('div')` for visible DOM** — creates the element in the main window's document. Appending it to a popout element works but can cause `instanceof` failures (before Obsidian 1.16) and style resolution issues. Use `el.ownerDocument.createElement('div')`.
- **Canceling RAF after nullifying the window reference** — the `?? window` fallback targets the main window, making the cancel a no-op. Always cancel before clearing the reference. See `odkb/electron-popout-quirks.md` for details.
