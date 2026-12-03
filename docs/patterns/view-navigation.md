---
title: View navigation
description: Definitive reference for navigating Dynamic Views plugin views and elements across platforms — view identification, DOM hierarchy, correct selectors, full-screen elements, platform-specific probing patterns, probe preconditions (mount state, popout realms, which window makes a request and which CDP target holds it, which leaves a click opened, the current build, preload probes, computed colors and shadows mid-transition, image fixtures, pending external pictures), probe recipes (phone emulation, base creation, vault read attribution, card drops, stripped cards, memory), and which interactions synthetic events cannot drive.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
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
| `has-properties-bottom` | The body holds bottom properties (a `.card-lead`'s bottom rows do not count) |
| `has-url-icon` | Card renders a URL button (a child of `.card`) |
| `has-title-block` | Card has a title block: a title, a subtitle or a Top marker row |
| `url-previews-first`, `url-previews-thumb` | URL clearance marks: previews are the card's first visible element, beside a thumbnail for `-thumb` (the first row carries `url-clear`, a first pair `url-clear-pair`) |
| `compact-mode` | Compact card layout |
| `compact-stacked` | Compact with stacked layout |
| `content-hidden` | Card content hidden (content-visibility) |
| `image-has-pixels` | The card image has painted its first rows; shows the picture and sets the known ratio before `image-ready` |
| `image-ready` | Cover/thumbnail image loaded |
| `image-pending` | The card's external picture is not yet proven: its picture box waits in the body-level holder, and the card draws its failure structure (see [Pending pictures](#pending-pictures)) |
| `multi-image` | On `.card-cover`/`.card-thumbnail` — scrubbable multi-image surface |
| `masonry-positioned` | Absolutely positioned in masonry layout |

### Container modifier classes

| Class | Meaning |
|---|---|
| `dynamic-views-bases-container` | Bases backend container |
| `poster-mode-fade` | Poster fade display mode |
| `poster-static` | Interact-to-reveal OFF — content is clipped to fit rather than scrollable |
| `image-fit-crop` | Image fit mode: crop |
| `image-fit-contain` | Image fit mode: contain |
| `is-grouped` | View has groupBy enabled |
| `title-single-line` | `titleLines` is 1 |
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

The `FullScreenController` (`src/bases/full-screen/controller.ts`) resolves these elements once, into `LeafElements`, on phone:

| Property | Selector | Discovery method |
|---|---|---|
| `scrollEl` | `.bases-view` | Passed via `FullScreenElements` interface |
| `container` | `.dynamic-views-bases-container` | Passed via `FullScreenElements` interface |
| `viewContent` | `.view-content` | Passed via `FullScreenElements` interface |
| `navbar` | `.mobile-navbar` | Passed via `FullScreenElements` interface |
| `leafContent` | `.workspace-leaf-content` | `viewContent.parentElement` |
| `viewHeader` | `.view-header` | `leafContent.querySelector('.view-header')` |
| `toolbar` | `.bases-header` | `leafContent.querySelector('.bases-header')` |
| `searchRow` | `.bases-search-row` | `leafContent.querySelector('.bases-search-row')` |

Note: `toolbar` targets `.bases-header` (the full header), NOT `.bases-toolbar` (the toolbar inside it). On Android, `.mobile-navbar` is detached from the document while the soft keyboard is up, and the same element returns after.

### Full-screen CSS state classes

These classes are applied by the full screen backends during bar hide/show transitions on phone (the full list, leaf classes included, is in [full-screen.md](../arch/full-screen.md#css-state-classes)):

| Class | Element | When applied | Platform |
|---|---|---|---|
| `dynamic-views-tap-shield` | `.view-header` | At the hide's settle, removed on show | Android only |
| `dynamic-views-navbar-animated` | `.mobile-navbar` | At mount, removed with the document's last mounted view: the navbar is shared by every view | Android only |
| `dynamic-views-navbar-hidden` | `.mobile-navbar` | In the hide frame, removed by `clearNavbarHidden()` | Android only |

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
| Rows above the title | `.card-content > .card-lead` | Only when a row or the text preview sits above the title in the Properties menu; holds `.card-properties-top`, `.card-previews` and `.card-properties-bottom` like the body |
| URL button | `.card > .card-url-button` | A child of the card in every format, pinned to its top-right corner — never inside `.card-title-area` |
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
| `view.virtualItems` | `VirtualItem[]` | Both views, declared on `CardViewShared` — every card in the loaded window, mounted or not. Not the whole query result: later batches add to it |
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

**An embed can build several views, and only one is live.** A base embedded in a note open in Reading view had three Grid instances in its `_children` tree: two hidden, never initialized and without `data`, and the visible one. Reach an embed's views by walking `_children` (see "Finding every controller" in `odkb/undocumented-obsidian-apis.md`), and check `view.data` before trusting what a probe reads from one.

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

- **The path that drew a card decides its realm.** In a popout, a fresh draw and a virtual-scroll remount build a card from main-window elements, whose prototypes are the main window's while `ownerDocument` is the popout's. Masonry's in-place replacement for a picture change builds popout-realm elements instead, since it renders into a scratch parent made by the popout window's own `createDiv()`. An `instanceof` test against a node class matches a card from either path, against either window's class.
  - **Precondition** for a popout probe whose result depends on a card's realm, such as which document `createEl()` on it builds in (see `odkb/electron-popout-quirks.md`) or a prototype comparison: say which path drew the card.

### Network requests

- **Card pictures load in the card's own document; only the image viewer's full-resolution upgrade probes from the main window.** A card's picture is its own `img`, in the card's document — and, for a multi-image card, its preload worker's `Image`, built on the card's window. `validateYouTubeThumbnail()` in `youtube-preview.ts`, which only `upgradeYouTubeResolution` reaches, loads each rung through a bare `new Image()`, which is the main window's.
- **Popout card pictures are held on the main page target.** The window that builds an element does not decide which CDP target intercepts its request. Measured twice on desktop (Electron 43.8.4), a CDP `Fetch` hold on the main page target paused every popout card picture (40 of 40, then 48 of 48). The popout's own page target logged the same requests as sent, but its hold paused none.
  - **`Network.setBlockedURLs`**: on the main page target, `*i.ytimg.com*` blocks the upgrade's probes (`blockedReason: inspector`). Whether it also reaches popout card pictures is unmeasured.
  - **Precondition** for a probe that holds or blocks requests: hold or block on the main page target, popout card or not, and confirm it catches the requests with a paused-request count before relying on it (for `Network.setBlockedURLs`, a count of requests failed with a `blockedReason`).
- **Holding the image viewer's YouTube upgrade.** Enable CDP `Fetch` for `*i.ytimg.com*` on the main page target, which holds the upgrade's probes and a popout card's own `img` alike. Use a made-up video ID, fresh per run, and fulfill every held request with a local JPEG at least 320px wide — a narrower one reads as YouTube's placeholder — except the one the image viewer's open sends, which stays held until the step under test.
  - **Precondition**: a video ID the app has not resolved since it last started. The maxres-first result the image viewer asks for is memoized, so a second open of the same video answers from memory and holds nothing.
  - **Precondition**: a card that shows a rung below `maxresdefault`, or the upgrade has nothing to swap in. A cover's target of 2 × card size × DPR already selects `maxresdefault` at the default card size on a 2x display; a thumbnail card's 128px × DPR target selects `mqdefault` at a DPR of 2.5 or less.

### Opened notes

- **A leaf count misses split leaves opened in a popout.** Diffing `app.workspace.iterateAllLeaves` before and after a click counted 5 leaves both times, while four leaves showing the clicked note existed in the popout. `getLeavesOfType('markdown')` filtered by the note's path found them.
  - **Precondition** for a probe that asserts a click opened, or did not open, a note: find the note's leaves by type and path. For which pane it opened in, wrap `app.workspace.getLeaf` in a pass-through recorder and read its argument, since a new tab's tab group can differ from the clicked view's.

### Current build

- **A view open across a plugin reload is rebuilt, not reused.** An in-place reload leaves open Bases views running the previous module's code (see `odkb/obsidian-api-quirks.md`), so the plugin rebuilds every card view it can reach on the first `changed` after it loads — see [config-reactivity.md](../arch/config-reactivity.md#plugin-reload-rebuilds-stale-views). A view still on old code is expected only where that walk may not reach, such as a hover popover, or after a load that fired no `changed`.
  - **Precondition** for trusting a probe after a reload: every card view reachable from the leaves shares one parent class — `Object.getPrototypeOf(Object.getPrototypeOf(view)).constructor` is the same `CardViewShared` for all of them.
  - **Not a test**: `view.plugin === app.plugins.plugins['dynamic-views']` always holds, since `CardViewShared.plugin` is a live getter over that same lookup.

### Preload probes

Multi-image preloading claims one card at a time — see [image-navigation.md](../arch/image-navigation.md#preload-scheduling).

- **Where the requests show.** A worker loads each frame through an `Image` built on the card's own window, so its request appears in that window's page target's network log — a popout's own target for a popout card — though a hold or block for it goes on the main page target (see [Network requests](#network-requests)). `requestUrl` runs only as the fallback after a native failure, and the desktop request log in `odkb/undocumented-obsidian-apis.md` ("`requestUrl` on desktop") sees those fallbacks alone, settle times included.
- **A warm card reads as a dead trigger.** A probe that swipes a card the live cursor has drifted over sees no new preload and looks like a regression: 8 of 50 surfaces in one popout were already warm from the cursor alone. Synthetic `pointerType: 'touch'` events never warm anything through the hover path, since `isHoverPointer` rejects them, so any hover warming in such a run came from the real pointer.
  - **Precondition** for concluding a touch trigger did not fire: no request for that card's frames since the page loaded.
- **Re-claiming by synthetic hover.** Dispatch `pointerenter` on the `.card` element itself, then a `pointermove`. `pointerenter` does not bubble, and until one reaches the card its hover session stays armed, so a `pointermove` claims nothing.
- **A hover scrub has no no-preload control.** Every committed frame change claims the card, so a scrub starts the preload even without a card `pointerenter`.
- **A hover scrub cannot test a preempted card's demand.** A card that loses the slot still fetches the frame on screen it waits on, but moving the pointer to another card fires `pointerleave` on the first, which returns it to its first frame and releases its focus, so no demand survives to test. Use Slide arrows or a touch swipe, which keep their frame on leave.
- **Time-to-show on the Mac is network noise.** The same frame took 0.6–3.2s across four runs, so bandwidth contention between the frame on screen and the preload cannot be separated there.

### Computed colors and shadows

**Observed**: 2026-11-25, Electron 43.8.4.

- **A card's shadow and background read mid-transition.** `.card` transitions `box-shadow` and `background-color` over `--dynamic-views-anim-duration-fast`, so `getComputedStyle(card)` read right after a class change — a color preset swap, or `theme-light` ↔ `theme-dark` on the body — returns the interpolated start value. A dark-mode shadow read at once showed the light-mode alpha and looked like a missed dark rule.
  - **Precondition** for reading `boxShadow` or `backgroundColor` after a change: wait out the transition, or set `transition: none` on the probed cards first. Custom properties don't transition, so `--card-bg`, `--card-shadow-color` and the `--dynamic-views-shadow-*` tiers read their new values at once.

### Image fixtures

- **Cold frames.** Give each web image in a fixture note a unique query string (`…jpg?probe=<id>`). Extraction accepts it, since web URLs get no extension check, and a host that ignores the query serves the same file, so every frame starts cold in both the page's HTTP cache and `requestUrl`'s.
  - **Precondition**: a host that serves the file whatever the query.
- **Frames that must prove missing.** Only an HTTP error status, or bytes that fail to decode, lets the preload fallback mark a frame broken and splice it. A DNS failure, a refused connection or a timeout is transient and keeps the frame, so a `.invalid` host or a dead port never degrades a card through preloading. A nonexistent path under `raw.githubusercontent.com` answered 404 in 0.4–0.9s across five requests, and with such 404s a scrub surface's first touch swipe degraded a card to its one good image in 1.5–1.8s.
  - **Precondition** for reusing those timings: the Mac's network. A phone's will differ.
- **A local image server with switchable answers** reproduces what web fixtures cannot: an image that loaded on one card and later 404s for another card's preload, or a first frame that fails after a chosen delay. Give it a plain image route, a delayed-404 route and a route an admin endpoint flips between answers, and have it log every request.
  - **Precondition**: every response carries `Cache-Control: no-store`, or repeat loads come from the HTTP cache and never reach its log.
- **A 404 mid-slide.** Set `--anim-duration-moderate: 3000ms` on the popout's `body` before the render — the renderer reads it once per render — then step while a delayed-404 first frame is still loading.
- **Web hosts stall.** One fixture host settled four requests of a run only after 27s, and a `curl` minutes later took 60s and returned nothing while a sibling request took 2.4s.
  - **Precondition** for any timing conclusion from web fixtures: a `curl` of one frame returns within a few seconds just before the run, and a run whose requests all settle together, late, is repeated.

### Pending pictures

- **A parked card reads as pictureless.** A card whose first picture is external and unproven keeps its picture box in `body > .dynamic-views-pending-pictures`, outside the view, so `card.querySelector('img')`, `.card-cover` and the other picture selectors find nothing, and the card shows its failure structure without `no-valid-images`. `image-pending` on `.card` marks it; the box is in the holder of the card's own document. See [image-loading.md](../arch/image-loading.md#pending-external-pictures-pending-picturets).
- **A picture proven since the last plugin load never parks.** Its ratio sits in the in-memory cache, which a plugin reload empties; the persisted ratio store holds vault pictures only. An element that already reports a width when its card draws (memory-cached, or streaming for another card) never parks either.
  - **Precondition** for a probe of a pending card: reload the plugin, hold the pictures' requests (CDP `Fetch`, on the main page target even for a popout card) with the cache disabled (`Network.setCacheDisabled`), confirm the hold catches them by counting paused requests, and assert `image-pending` on the cards before reading their look.

## Probe recipes

**Observed**: Obsidian 1.14.2, desktop on macOS.

### Phone emulation on desktop

Exercises the plugin's own phone branches without a device.

1. **Emulate mobile.** `app.emulateMobile(true)` reloads the app with `Platform.isMobile` and the `is-mobile` body class both set, so a `Platform.isMobile` gate and a body-class gate agree — they diverge only when a probe toggles the class by hand. See "Safe-area insets and mobile emulation" in `odkb/obsidian-ui-behavior.md` for the other flags emulation sets.
2. **Narrow the main page.** Override the main window's viewport to under 600px wide — a CDP device-metrics override at 390×844, without touch emulation. `Platform.isPhone` and `body.is-phone` follow the main window's width, so an override on a popout alone leaves `isPhone` false. A popout's body copies the main body's classes.
3. **Open popouts afterwards.** They still open under emulation — `Platform.isDesktopApp` stays true — but the reload in step 1 restores none, so open the emulated popout after it.
4. **Undo.** Clear the viewport override, then run `app.emulateMobile(false)`, which reloads and restores popouts from the saved layout. Leaf references taken before either reload are stale, so find a leftover popout again by the file it shows.

- **Synthetic touches need real time between them.** `TouchEvent.timeStamp` is fixed when the event is constructed, and its init key is ignored, so build each `touchmove` after a real-time wait. A sequence built in one task has a `dt` of 0 and a velocity that stays 0, which reads as a broken flick.
- **Precondition**: this exercises the plugin's phone branches only. Touch delivery, compositing and WKWebView behavior still need the device.

### Creating a base in a probe

The **Create new Grid base** and **Create new Masonry base** commands (`dynamic-views:create-grid-base`, `dynamic-views:create-masonry-base`) put the new file where Obsidian's new-file location puts one created from the active file (`fileManager.getNewFileParent()` — the active file's folder under "Same folder as current file"). They open it with `workspace.getLeaf(false)`, which replaces what the most recently active leaf shows.

- **Precondition**: the probe's own leaf is the most recently active one. Focus it, and make its window `activeWindow`, before running the command.
- **Afterwards**, check where the file landed. If it replaced a view it should not have, `leaf.history.back()` restores that leaf; then move the probe file to the trash.

### Attributing vault reads to the plugin

Wrap `app.vault.cachedRead` and `app.vault.read` in pass-through recorders and test `new Error().stack` for `dynamic-views`: a read whose stack names the plugin's bundle is the plugin's.

- **Precondition**: desktop only. Safari prints plugin frames without a URL (see [Telling a stripped card from a re-rendered one](#telling-a-stripped-card-from-a-re-rendered-one)), so on iOS the stack never names the plugin.

### Driving a card drop into an editor

A card drag carries its note as an `obsidian://` URL, which the plugin's own `editor-drop` handler in `main.ts` turns into a link at the cursor. To replay one faithfully:

1. Build a `dragstart` `DragEvent` carrying a fresh `DataTransfer`, and pass it to `app.dragManager.dragLink(event, path, '')`, as the card's own drag handler does (`createCardDragHandler()` in `drag.ts`). That fills the `DataTransfer` with the card's `obsidian://` URL. See `odkb/undocumented-obsidian-apis.md` for `dragLink`.
2. Hand a `drop` event carrying the same `DataTransfer` to the handler: `app.workspace.trigger('editor-drop', dropEvent, editor, view)`.
3. Clear `app.dragManager.draggable` afterwards.

### Telling a stripped card from a re-rendered one

A multi-image card whose frames prove broken down to one is stripped in place, not redrawn: `markSingle` (`shared-renderer.ts`) keeps the two-`img` scrub pair, removes `multi-image` and, on a cover, adds `multi-image-single`. A card drawn single from scratch has one `img` and no `multi-image-single`.

- **Timing the change on a device**: a `MutationObserver` over `.dynamic-views` with `attributeOldValue` on `class`, plus a temporary `DOMTokenList.prototype.add`/`remove` wrapper that captures `new Error().stack`, timed a degrade to the same millisecond as the class that began the swipe (`swipe-active` now, `scrub-hover` when measured).
- **Safari stacks**: plugin frames print as a bare `@` with no URL, so a captured stack identifies the path only through the Obsidian frames around them.

### Memory on desktop

- **Per-process working sets**: `require('@electron/remote').app.getAppMetrics()`. Popouts share the main renderer process — the same OS pid — so the renderer figure is the whole app, and only its change over a run means anything.
  - **Precondition**: pin the measured window on top first (`require('@electron/remote').getCurrentWindow().setAlwaysOnTop(true, 'screen-saver')`, unpinned after). An occluded window skips raster and under-reports GPU memory.
- **Forcing a full GC**: `require('v8').setFlagsFromString('--expose_gc')`, then `require('vm').runInNewContext('gc')` returns a working `gc()`, and `require('v8').getHeapStatistics().used_heap_size` reads the heap precisely. Desktop renderer only, since it needs Node integration.
  - **Not a test**: `performance.memory`. Chromium caches it, and it did not move across a forced collection that freed 37MB.
- **Leak check**: force a GC, read the heap, run a scroll round trip, force a GC, read again. Compare the second and third trips — the first legitimately loads new batches.
- **Measured**: a 67-card Grid of covers, scrolled top to bottom and back with no pointer over the cards and no prefetch requests. The renderer read 724MB at open, 682–738MB throughout and 682MB back at the top; the JS heap stayed near 160MB; GPU memory rose from 100MB to 210MB while scrolling and fell to 98MB at rest. Nothing accumulated.
- **iOS is different.** WebKit manages image memory differently, so desktop numbers do not transfer to the phone: record Safari's Timelines with the memory instrument on, which breaks out an Images category (see [mobile-perf-roadmap.md](../dev/mobile-perf-roadmap.md#empirical-context) for its precondition). `console.takeHeapSnapshot()` is unusable at Obsidian's size — it closed the Web Inspector window outright, twice, while Obsidian kept running and logged no `JetsamEvent`, so the inspector failed rather than the app. Settle leak questions on the Mac when the code path is shared.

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

**A synthetic `dblclick` zooms, a synthetic pointer double-tap does not.** An `eval`-dispatched `dblclick` on the image zooms the image viewer once 300ms have passed since it opened (measured, Obsidian 1.15.1 desktop popout): with no touch down and none lifted in the last 400ms, the input census reads it as a mouse's. A synthetic pair of `pointerdown` events does not, since the touch route listens to `TouchEvent`s, not pointer events. A double-tap dispatched via CDP's `Input.dispatchTouchEvent` zooms it.

**A popout's keymap needs a focus event first.** A keyboard probe against a popout window needs `window.dispatchEvent(new Event('focus'))` run from the popout's own page context before a dispatched key reaches its scope — check `window.opener.activeWindow === window` reads true first, or the popout's own keymap scope may not be the one a dispatched key event reaches.

**The image viewer's scope lands on whichever window is `activeWindow` when it opens.** Obsidian keeps one keymap scope stack per window: `app.keymap.pushScope` pushes onto `activeWindow`'s stack, and a key is dispatched through the stack of the window that is `activeWindow` at key time. An image viewer opened by a scripted `embed.click()` in a popout pushes its scope onto the main window's stack, since nothing made the popout active. Later synthetic touches in the popout make it `activeWindow`, and arrow keys then reach a stack without the viewer's scope and look dead. **Precondition** for a keyboard probe of an image viewer in a popout: make the popout `activeWindow` before opening the viewer, as a real tap there does.

Two rules follow. **Put each key in its own tick** — two synthetic key events dispatched in the same tick do not both take effect, so a modal-then-viewer Escape sequence must be split across calls. And **run a control before believing a negative result**: reproduce the same probe against a known-good state, since a null result is equally consistent with a broken probe and a broken feature.

**Never close an image viewer with `el.remove()`.** The clone's lifetime owns several module-scope registries keyed to it, all cleared only by the real close path. Detaching the element strands them, after which the trigger treats the image viewer as still open and the next click silently does nothing — indistinguishable from a regression. Dispatch Escape or click the close button.
