---
title: View navigation
description: Definitive reference for navigating Dynamic Views plugin views and elements across platforms — view identification, DOM hierarchy, correct selectors, full-screen elements, platform-specific probing patterns, probe preconditions (mount state, popout realms, which window makes a request, which leaves a click opened), and which interactions synthetic events cannot drive.
author: 🤖 Generated with Claude Code
updated: 2026-09-28
---
# View navigation

Reference for navigating Dynamic Views plugin views and DOM elements via CDP (Chrome DevTools Protocol), WebKit Inspector, or direct DOM queries. Covers correct selectors and common pitfalls. All class names and paths verified empirically against live runtime.

See [view-configuration.md](view-configuration.md) for setting keys, defaults, and programmatic configuration.

For card internals (property rows, cover elements, header structure), see [`card-dom-structure.md`](../arch/card-dom-structure.md).

## View identification

Dynamic Views extends native Obsidian view types — it does NOT register custom leaf types.

| Leaf type | Filter expression |
|---|---|
| `bases` | `getLeavesOfType('bases').filter(l => l.view.containerEl.querySelector('.dynamic-views'))` |

**View mode** is determined by the container class on the layout element inside `.dynamic-views`:

| Mode | Class |
|---|---|
| Grid | `.dynamic-views-grid` |
| Masonry | `.dynamic-views-masonry` |

## DOM hierarchy

Bases views: `.view-content` contains `.bases-header`, `.bases-search-row`, `.bases-error`, and `.bases-view` as siblings. Only the card path (through `.bases-view`) is shown below — see [Toolbar structure](#toolbar-structure) for toolbar elements.

### Bases Grid (ungrouped)

```
leaf.view.containerEl
└── div.view-content
    └── div.bases-view                              ← scrollEl
        └── div.dynamic-views.dynamic-views-bases-container  ← container
            └── div.dynamic-views-grid
                └── div.dynamic-views-group-section
                    └── div.dynamic-views-group.bases-cards-group
                        ├── div.dynamic-views-card-slot
                        │   └── div.card
                        ├── div.dynamic-views-card-slot.dynamic-views-grid-placeholder  ← unmounted item, no child
                        └── ...
```

Ungrouped Grid wraps cards in a single implicit `.dynamic-views-group-section` → `.dynamic-views-group`. No group heading is rendered.

### Bases Grid (grouped)

```
leaf.view.containerEl
└── div.view-content
    └── div.bases-view.is-grouped                   ← scrollEl
        └── div.dynamic-views.dynamic-views-bases-container.is-grouped  ← container
            └── div.dynamic-views-grid.bases-cards-container
                ├── div.dynamic-views-group-section
                │   ├── div.bases-group-heading      ← group header
                │   └── div.dynamic-views-group.bases-cards-group
                │       ├── div.dynamic-views-card-slot
                │       │   └── div.card
                │       ├── div.dynamic-views-card-slot.dynamic-views-grid-placeholder  ← unmounted item, no child
                │       └── ...
                ├── div.dynamic-views-group-section
                │   └── ...
                └── ...
```

When grouped: `.is-grouped` is added to both `.bases-view` and `.dynamic-views`, `.bases-cards-container` is added to `.dynamic-views-grid`, and each section gets a `.bases-group-heading`.

### Bases Masonry (ungrouped)

```
leaf.view.containerEl
└── div.view-content
    └── div.bases-view                              ← scrollEl
        └── div.dynamic-views.dynamic-views-bases-container  ← container
            └── div.dynamic-views-masonry.masonry-container
                ├── div.dynamic-views-card-slot
                │   └── div.card.masonry-positioned
                └── ...
```

Ungrouped Masonry is flat — each card's slot is a direct child of `.dynamic-views-masonry.masonry-container`, and the card sits inside its slot. No group sections or wrappers.

### Bases Masonry (grouped)

```
leaf.view.containerEl
└── div.view-content
    └── div.bases-view.is-grouped                   ← scrollEl
        └── div.dynamic-views.dynamic-views-bases-container.is-grouped  ← container
            └── div.dynamic-views-masonry.bases-cards-container
                ├── div.dynamic-views-group-section
                │   ├── div.bases-group-heading      ← group header
                │   └── div.dynamic-views-group.bases-cards-group.masonry-container
                │       ├── div.dynamic-views-card-slot
                │       │   └── div.card.masonry-positioned
                │       └── ...
                └── ...
```

When grouped, `.masonry-container` moves from `.dynamic-views-masonry` to each `.dynamic-views-group` (each group is its own masonry container).

## Card selectors

The card class is `.card`.

**Count all visible cards:**
```js
document.querySelectorAll('.dynamic-views .card').length
```

**Scoped to a specific view:**
```js
leaf.view.containerEl.querySelectorAll('.dynamic-views .card').length
```

### Card modifier classes

| Class | Meaning |
|---|---|
| `image-format-thumbnail` | Thumbnail image format |
| `image-format-poster` | Poster image format |
| `card-thumbnail-right` | Thumbnail on right side |
| `clickable-card` | Card opens note on click |
| `has-card-content` | Card has text preview or thumbnail |
| `has-properties-bottom` | Properties rendered below content |
| `has-title-area` | Card has a title area (title/subtitle) |
| `has-url-icon` | Card renders a URL button in its title area |
| `has-title-block` | Card title area carries a title or subtitle, not just the URL button |
| `compact-mode` | Compact card layout |
| `compact-stacked` | Compact with stacked layout |
| `content-hidden` | Card content hidden (content-visibility) |
| `card-fade-in` | Fade-in animation class |
| `image-has-pixels` | The card image has painted its first rows; lifts the fade and sets the known ratio before `image-ready` |
| `image-ready` | Cover/thumbnail image loaded |
| `multi-image` | On `.card-cover`/`.card-thumbnail` — scrubbable multi-image surface |
| `subtitle-continued` | On `.card-subtitle` — inline subtitle measured onto the title's last line, indented by `--dynamic-views-subtitle-indent` on the same element |
| `masonry-positioned` | Absolutely positioned in masonry layout |

### Container modifier classes

| Class | Meaning |
|---|---|
| `dynamic-views-bases-container` | Bases backend container |
| `dynamic-views-paired-property-column` | Paired property column layout active |
| `poster-mode-fade` | Poster fade display mode |
| `poster-static` | Interact-to-reveal OFF — content is clipped to fit rather than scrollable |
| `image-fit-crop` | Image fit mode: crop |
| `image-fit-contain` | Image fit mode: contain |
| `is-grouped` | View has groupBy enabled |
| `title-single-line` | `titleLines` is 1 |
| `subtitle-scroll` | `subtitleLines` is 1 AND the Scroll one-line subtitles plugin setting (`subtitleOverflowScroll`) is on — gates both the scroll rules and their wrap counterparts |
| `dynamic-views-subtitle-position-{above\|below}` | Subtitle placement |

## Toolbar structure

Obsidian-owned elements:

```
div.bases-header
└── div.bases-toolbar
    ├── div.bases-toolbar-item.bases-toolbar-views-menu
    ├── div.bases-toolbar-item.bases-toolbar-results-menu
    ├── div.bases-toolbar-item.bases-toolbar-sort-menu
    ├── div.bases-toolbar-item.bases-toolbar-filter-menu
    ├── div.bases-toolbar-item.bases-toolbar-properties-menu
    ├── div.bases-toolbar-item.bases-toolbar-search
    └── div.bases-toolbar-item.bases-toolbar-new-item-menu
```

The search row is a sibling: `div.bases-search-row`.

## Full-screen controller elements

The `FullScreenController` (`src/bases/full-screen.ts`) targets these elements on mobile:

| Property | Selector | Discovery method |
|---|---|---|
| `scrollEl` | `.bases-view` | Passed via `FullScreenElements` interface |
| `container` | `.dynamic-views-bases-container` | Passed via `FullScreenElements` interface |
| `viewContent` | `.view-content` | Passed via `FullScreenElements` interface |
| `navbarEl` | `.mobile-navbar` | Passed via `FullScreenElements` interface |
| `viewHeaderEl` | `.view-header` | `viewContent.parentElement.querySelector('.view-header')` |
| `toolbarEl` | `.bases-header` | `leafContent.querySelector('.bases-header')` |
| `searchRowEl` | `.bases-search-row` | `leafContent.querySelector('.bases-search-row')` |

Note: `toolbarEl` targets `.bases-header` (the full header), NOT `.bases-toolbar` (the toolbar inside it).

### Full-screen CSS state classes

These classes are applied by the `FullScreenController` during bar hide/show transitions on mobile:

| Class | Element | When applied | Platform |
|---|---|---|---|
| `dynamic-views-tap-shield` | `.view-header` | After hide settle (both platforms) | Both |
| `dynamic-views-navbar-animated` | `.mobile-navbar` | At mount, removed at unmount | Android only |
| `dynamic-views-navbar-hidden` | `.mobile-navbar` | During hide rAF, removed by `clearNavbarInlines()` | Android only |
| `dynamic-views-navbar-show` | `.mobile-navbar` | During show path, removed by `clearNavbarInlines()` | iOS only |

## Embed wrappers

Both embed forms carry `.bases-embed` on the wrapper, verified against live DOM — so `.bases-embed` is the single correct embed predicate. `.internal-embed` misses the code-block form entirely.

| Form | Wrapper element |
|---|---|
| `![[File.base]]` | `div.internal-embed.bases-embed` |
| ` ```base ` code block | `div.block-language-base.bases-embed` |

Inside the wrapper, `.bases-header`, `.bases-search-row`, `.bases-error`, `.bases-view` and `.embed-actions` are siblings — the toolbar sits **above** the scroller, not inside it. `embed-actions` is not always present.

## Other structural elements

| Element | Selector | Notes |
|---|---|---|
| Card slot | `.dynamic-views-card-slot` | Each virtual item's permanent card parent, box-less while it holds the card; in Grid an empty slot carries `.dynamic-views-grid-placeholder` |
| End indicator | `.dynamic-views-end-indicator` | Appended to container when all cards are loaded |
| Group heading | `.bases-group-heading.mod-collapsible` | Only rendered when `groupBy` is set. Gains `.is-collapsed` when folded. Never sticky — it scrolls away with its group |
| View header | `.view-header` | Obsidian native — sibling of `.view-content` inside `.workspace-leaf-content` |
| Measure lane | `.dynamic-views-measure-lane` | Temporary element for column width measurement during re-render |
| Image viewer clone | `.dynamic-views-image-embed.is-zoomed` | The open image viewer. Always a child of `body` — never inside `.dynamic-views` |
| Image viewer media box | `.dynamic-views-viewer-media` | Child of the clone, wraps the `img`. The inset box (padded by the four `--safe-area-inset-*` values) the gesture backend listens on and measures — not the clone itself |
| Image viewer backdrop | `.dynamic-views-viewer-backdrop` | Child of the clone, paints the dim. `pointer-events: none`, so it is never an event target |

### Group heading structure

Matches native Bases minus the result count, which is the plugin's own. The whole heading is the click target, and the chevron is last:

```
div.bases-group-heading.mod-collapsible[.is-collapsed]
├── div.bases-group-property
├── div.bases-group-value
├── div.bases-group-count                            ← plugin-only
└── div.collapse-indicator.collapse-icon[.is-collapsed]
```

Both `.is-collapsed` classes move together — probe either, but never assume one without the other. `app.css` supplies the flex layout, padding, chevron size and rotation.

**A clone carrying `data-closing` is on its way out.** The close animation keeps it mounted for ~200ms after every listener, gesture and keymap scope is gone, so during that window it looks open to a selector and answers nothing. Probe `.is-zoomed:not([data-closing])` when the question is "is an image viewer open".

## Programmatic view instance access

The plugin's Grid/Masonry view instance is accessed through the Bases controller, NOT through Obsidian's `_children` array:

```js
// Get the DynamicViewsGridView or DynamicViewsMasonryView instance
const leaf = app.workspace.getLeavesOfType('bases')[0];
const view = leaf.view.controller.view;
```

The access path is `leaf.view.controller.view` where:
- `leaf.view` — Obsidian's `BasesView` instance
- `.controller` — the `QueryController` that manages the view lifecycle
- `.view` — the `DynamicViewsGridView` or `DynamicViewsMasonryView` instance

Useful properties on the view instance:

| Property | Type | Description |
|---|---|---|
| `view.type` | `string` | `'dynamic-views-grid'` or `'dynamic-views-masonry'` |
| `view.scrollEl` | `HTMLElement` | The `.bases-view` scroll container |
| `view.virtualItems` | `VirtualItem[]` | Masonry only — all cards (mounted and unmounted) |
| `view.isGrouped` | `boolean` | Whether groupBy is active |
| `view.lastRenderedSettings` | `object` | Current resolved settings |
| `view.cachedGroupOffsets` | `Map` | Masonry only — group Y offsets for absolute positioning |

**Multiple leaves**: When multiple Bases leaves are open, filter for the active one or the one with the expected view type:

```js
const leaves = app.workspace.getLeavesOfType('bases');
const masonryLeaf = leaves.find(l =>
  l.view.controller?.view?.type === 'dynamic-views-masonry'
);
```

## Platform-specific probing

### Desktop

Use **Obsidian CLI** (`obsidian eval`) or **Chrome DevTools MCP** (`evaluate_script`). See [View identification](#view-identification) for filter expressions and [Card selectors](#card-selectors) for card queries.

### Android (ADB + CDP)

Forward the debug port, then connect via WebSocket CDP.

```bash
adb forward tcp:9222 localabstract:chromium_devtools_remote
```

**Discover the vault path at runtime — do NOT hardcode:**
```js
app.vault.adapter.basePath
```

Android vault paths vary by device and sync method. Always query `basePath` first.
### iOS/iPadOS (Safari Web Inspector)

Manual console access only — no programmatic CDP connection. Queries run in Safari's Web Inspector console connected to the Obsidian WKWebView.

## Common pitfalls

1. **`.bases-card` does not exist** — the card class is `.card`. The name `.bases-card` is a hallucination derived from the parent `.bases-cards-group`. Every "0 cards found" conclusion from using `.bases-card` is wrong.
2. **Dynamic Views does not register custom leaf types** — it piggybacks on `bases`. Searching for Dynamic Views-specific leaf types will find nothing.
3. **Cards may be empty right after app restart** — Bases queries use Obsidian's `metadataCache`, which updates continuously but needs an initial indexing pass on startup. If a CDP query runs before `app.metadataCache.resolved === true`, results may be incomplete.
4. **Android vault path is not fixed** — the path varies by device and sync method. Always discover via `app.vault.adapter.basePath`, never hardcode.
5. **Ungrouped masonry is flat, grouped masonry has group wrappers** — ungrouped Masonry cards' slots are direct children of `.dynamic-views-masonry.masonry-container`, each card sitting inside its slot. When grouped, Masonry gets the same `.dynamic-views-group-section` → `.dynamic-views-group` structure as Grid, and `.masonry-container` moves from `.dynamic-views-masonry` to each `.dynamic-views-group`.
6. **A leaf that is not the active tab measures `0×0`** — every `getBoundingClientRect()` inside it returns zeros, which reads as "the element is not rendered". Call `setActiveLeaf` and `revealLeaf` before any geometry probe.
7. **A card's `parentElement` is its box-less slot** — its rect is all zeros in both views. Use `closest('.masonry-container, .bases-cards-group')` instead.

## Probe preconditions

**Observed**: 2026-09-26 to 2026-09-28, Electron 43.

Each of these reads as a broken feature, or as a passing check, when a probe misses its precondition.

### Mount state

- **Scroll anchors hold the top card mounted.** Neither view's `unmountVirtualItem` removes the card its scroll anchors record — `settleAnchorPath`, `idleTopLeftPath` or `motionTopLeftPath` — so the top-left card stays mounted through the scroll that carries it past the unmount zone. It unmounts on the first sync after the next scroll-idle pass records a new top-left card. Measured in Masonry; Grid carries the same guard.
  - **Precondition** for a probe that needs the top card unmounted: scroll far, wait for scrolling to go idle, then scroll again before checking. A check right after the first scroll reads the card as still mounted.
- **Masonry's initial remeasure runs hidden only in a narrow window.** The remeasure `INITIAL_REMEASURE_MS` (500ms) after a render meets its hidden-pane bail only when the tab is hidden after the view's first render and within that delay. Hidden sooner, the render itself waits for the reveal (`pendingHiddenRender`), and nothing runs hidden.
  - **Precondition** for a hidden-pane probe: poll for the first card, then hide.

### Popout realms

- **The path that drew a card decides its realm.** In a popout, a fresh draw and a virtual-scroll remount build a card from main-window elements — `instanceof HTMLElement` is true while `ownerDocument` is the popout's. Masonry's in-place replacement for a picture change builds popout-realm elements instead, since it renders into a scratch parent made by the popout window's own `createDiv()`.
  - **Precondition** for a popout probe of a cross-window `instanceof` test: say which path drew the card.

### Network requests

- **YouTube thumbnail probes run in the main window, even for a popout card.** `validateYouTubeThumbnail()` in `youtube-preview.ts` loads each rung through a bare `new Image()`, which is the main window's. CDP `Network.setBlockedURLs` with `*i.ytimg.com*` on the main page target blocks the probes (`blockedReason: inspector`); the popout's target sees only the card's own `img`. While blocked, every fresh load re-probes each rung of its ladder, since a network failure is never memoized. Once unblocked, the next fresh load — a view switch — resolves the first rung and the card shows it.
  - **Precondition** for a request-blocking probe: block on the target whose realm makes the request.
- **Holding the image viewer's YouTube upgrade.** Enable CDP `Fetch` for `*i.ytimg.com*` on the main page target, where the probes run, and on the popout target too, where the card's own `img` loads. Use a made-up video ID, fresh per run, and fulfill every held request with a local JPEG at least 320px wide — a narrower one reads as YouTube's placeholder — except the one the image viewer's open sends, which stays held until the step under test.
  - **Precondition**: a video ID the app has not resolved since it last started. The maxres-first result the image viewer asks for is memoized, so a second open of the same video answers from memory and holds nothing.
  - **Precondition**: a card that shows a rung below `maxresdefault`, or the upgrade has nothing to swap in. A cover's target of 2 × card size × DPR already selects `maxresdefault` at the default card size on a 2x display; a thumbnail card's 128px × DPR target selects `mqdefault` at a DPR of 2.5 or less.

### Opened notes

- **A leaf count misses split leaves opened in a popout.** Diffing `app.workspace.iterateAllLeaves` before and after a click counted 5 leaves both times, while four leaves showing the clicked note existed in the popout. `getLeavesOfType('markdown')` filtered by the note's path found them.
  - **Precondition** for a probe that asserts a click opened, or did not open, a note: find the note's leaves by type and path. For which pane it opened in, wrap `app.workspace.getLeaf` in a pass-through recorder and read its argument, since a new tab's tab group can differ from the clicked view's.

## Synthetic event limits

Several interactions cannot be driven from `eval`, and each fails by doing nothing rather than by erroring — which reads as a broken feature.

| Interaction | Works synthetically? | Notes |
|---|---|---|
| Keyboard shortcuts | Yes, **dispatched on `window`** | Obsidian's keymap listener is capture-phase on `window`. A `KeyboardEvent` dispatched on `document` never reaches it and the shortcut appears dead. |
| Card click, image-embed click | Yes | `el.click()` is enough to open the image viewer. |
| Hover-to-start keyboard nav | No | `mouseover`/`mouseenter` do not arm it; focus stays off the cards. |
| Multi-image scrub and swipe | Yes, **as `PointerEvent`s** | A `pointermove` carrying `pointerType: 'mouse'` advances the hover scrub, and a `pointerdown`/`pointermove`/`pointerup` sequence carrying `pointerType: 'touch'` advances the swipe. `mousemove` does nothing: the handlers listen for `pointermove` and filter on `pointerType`, so a mouse event never reaches them. |
| Long-press image drag | No | A WebKit affordance with no synthetic equivalent, and absent under desktop mobile emulation. Device only. |
| Card context menu | No | A `contextmenu` MouseEvent dispatched on `.card` leaves `defaultPrevented` false and opens no `.menu` in any document, even with `view`, `button: 2` and `buttons: 2` set. Obsidian wants a trusted event. Verify by hand. |
| Pointer capture / drag panning | No | Synthetic `PointerEvent`s create no active pointer, so `setPointerCapture` throws. Use a trusted-input driver. |
| Switching a view's layout via its settings menu | No, **replay the handler instead** | CDP clicks on the Layout dropdown's suggestion items time out as not interactive. Replay the menu's own handler to switch layout and persist it — see `odkb/undocumented-obsidian-apis.md`. |
| Changing a view option dropdown (e.g., Property name position) | Yes, **as a `change` on the `<select>`** | Open Configure view with a synthetic `contextmenu` on the views menu button (`controller.viewMenu.toolbarItem.button.buttonEl`), `click()` the group header so its rows render, then set the row's `<select>` `.value` and dispatch a bubbling `change`. Obsidian's own handler runs, so the value is set, saved and kept after reopening. The dropdown is a native `<select>`, unlike the Layout picker above, so no trusted input or screen automation is needed. |

**Trusted CDP input unlocks several of the "No" rows above.** Chrome DevTools Protocol's `Input.dispatchMouseEvent` (`button: 'back'` included, for the mouse back button), `Input.dispatchKeyEvent` and `Input.dispatchTouchEvent` are trusted at the browser level, unlike an `eval`-dispatched `PointerEvent`/`KeyboardEvent`/`TouchEvent`. That is what makes pointer capture and drag panning driveable at all (`setPointerCapture` no longer throws), lets a dispatched keyboard shortcut reach a popout window's own keymap scope, and lets a dispatched mouse-back or Android-style back event close the image viewer through browser history — see [image-viewer.md](../arch/image-viewer.md#history-back).

**Double-tap-to-zoom needs a trusted *touch*, specifically.** An in-page synthetic `dblclick`, or a synthetic pair of `pointerdown` events inside the double-tap window, dispatched via `eval` does **not** zoom the image viewer — the gesture backend's touch-synthesis test (`isTouchSynthesizedMouseEvent`) exists precisely to tell a real double-tap from a `MouseEvent` a touch already handled, and a fully synthetic event carries none of the state that test reads. A double-tap dispatched via CDP's `Input.dispatchTouchEvent` does zoom it.

**A popout's keymap needs a focus event first.** A keyboard probe against a popout window needs `window.dispatchEvent(new Event('focus'))` run from the popout's own page context before a dispatched key reaches its scope — check `window.opener.activeWindow === window` reads true first, or the popout's own keymap scope may not be the one a dispatched key event reaches.

Two rules follow. **Put each key in its own tick** — two synthetic key events dispatched in the same tick do not both take effect, so a modal-then-viewer Escape sequence must be split across calls. And **run a control before believing a negative result**: reproduce the same probe against a known-good state, since a null result is equally consistent with a broken probe and a broken feature.

**Never close an image viewer with `el.remove()`.** The clone's lifetime owns several module-scope registries keyed to it, all cleared only by the real close path. Detaching the element strands them, after which the trigger treats the image viewer as still open and the next click silently does nothing — indistinguishable from a regression. Dispatch Escape or click the close button.
