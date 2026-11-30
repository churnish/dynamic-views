---
title: Property layout system
description: Property pairing, the CSS-only paired layout, placement above and below the title and the text preview, compact stacking, truncated values, the property name cap, the URL button's room beside a pair, and scroll gradients inside cards for both views.
author: 🤖 Generated with Claude Code
updated: 2026-11-30
---
# Property layout system

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md)

## Overview

The property layout system arranges property rows inside Grid and Masonry cards. It decides which properties pair side by side, places the rows above or below the title and above or below the text preview, stacks pairs on narrow cards, and marks rows whose value overflows — with an edge fade, or with an ellipsis when truncation is on.

Pair widths are pure CSS, chosen by the view's right-side property position: Column splits every pair's line into two equal halves, and Left and Right size each field to its value on a two-column grid. No JavaScript reads or allocates a property width. JavaScript runs at render time (pairing, the top/bottom split, structural classes), on card width changes (compact mode), and in the gradient passes, which read each row's overflow.

For the full row DOM (names, wrappers, value spans), see [card-dom-structure.md](card-dom-structure.md).

## Files

| File | Role |
| --- | --- |
| `src/core/data-transform.ts` | `titleSplitRow()` — the rows and `CardData.titleRow`, where the title cuts them. |
| `src/bases/shared-renderer.ts` | `renderProperties()` (pairing walk, lead and body placement, top/bottom split, `.has-pairs`, empty-field handling), `rerenderProperties()`, `invertPairsFor()`, `leadNeeded()`, `syncResponsiveClasses()` and the card size observer (compact mode). |
| `src/core/property-helpers.ts` | `computeInvertPairs()`, `shouldCollapseField()`, property type checks. |
| `src/core/property-display.ts` | `parsePropertyList()` — comma-separated setting to `Set<string>`. |
| `src/core/scroll-gradient.ts` | Gradient passes: the three gradient classes, the cut-link classes, and the record of cards a pass skipped while content-hidden. |
| `src/core/truncation-cut.ts` | `readCutLinkKind()` and `applyCutLinkKind()` — which link a truncated value's ellipsis cuts, written as a `cut-in-*` class. |
| `src/core/constants.ts` | `COMPACT_BREAKPOINT`, `SCROLL_TOLERANCE`. |
| `styles/_properties.scss` | Column's pair halves, the Left and Right pair grid and Right's mirrored field, unpaired rows beside pairs, compact stacking, the property name cap, truncation rules. |
| `styles/card/_url-button.scss` | The URL button's reserve beside a marked first row or pair. |
| `styles/_scroll-gradient.scss` | Edge-fade masks on `.property-value-wrapper`, switched off under truncation. |

## DOM shape

```
.card-content
├─ .card-title-markers                       (the Top icon row, ahead of a lead: see card-dom-structure.md)
├─ .card-lead                                (rows above the title, when any)
│  ├─ .card-properties.card-properties-top
│  ├─ .card-previews                         (when the text preview property is above the title)
│  └─ .card-properties.card-properties-bottom
├─ .card-title-area
└─ .card-body
   ├─ .card-properties.card-properties-top [.names-above] [.has-pairs]
   │  ├─ .property-pair.property-pair-{N}
   │  │  ├─ .property.property-{K}.pair-left
   │  │  └─ .property.property-{K}.pair-right
   │  └─ .property.property-{K}                (unpaired row)
   ├─ .card-previews
   └─ .card-properties.card-properties-bottom [.names-above] [.has-pairs]
```

- **`property-{K}`**: `K` is the property's 1-based index in the view's full property list (`fieldIndex`), not its position among visible rows.
- **`property-pair-{N}`**: Pairs are numbered across every container in DOM order — lead top, lead bottom, body top, body bottom.
- **Each `.property`**: An optional name (`.property-name-above` above, or `.property-name-inline` beside), then `.property-value-wrapper` (the scroller and gradient target) holding `.property-value` (the value). `.has-name-above` or `.has-name-inline` on the field records which name mode it rendered.

## Pairing logic

Properties display as unpaired full-width rows or as side-by-side pairs. Two settings control this.

### Two modes

- **`showPropertiesSideBySide=true`**: All consecutive visible properties pair by default. `invertPairingForProperty` lists property names to **unpair** — a pair forms only when neither name is in the set.
- **`showPropertiesSideBySide=false`** (default): All properties are unpaired by default. `invertPairingForProperty` lists property names to **pair** — named properties pair with a neighbor, chosen by `computeInvertPairs()`.

### Parsing `invertPairingForProperty`

`parsePropertyList(csv)` in `src/core/property-display.ts` splits the comma-separated string through `splitPropertyNames()` (trim, drop empties) into a `Set<string>`. The set is parsed once per render into the shared `CardRenderContext` (`invertPairingSet`), not once per card.

### `computeInvertPairs()` algorithm

Called only when `showPropertiesSideBySide=false`. Pairs over the rows a card actually draws — not the full property array — and returns a `Map<number, number>` from left position to right position among them.

```ts
function computeInvertPairs(
  names: readonly string[],
  invertPairingSet: Set<string>,
  cuts: readonly number[] = []
): Map<number, number>;
```

`names` are the drawn rows' names, in order. A cut at `c` forbids any pair `(i, j)` with `i < c <= j`, so the cuts split the list into runs, each paired as if it were the whole list (see [Pairing runs](#pairing-runs)). A cut at 0 or at `names.length` changes nothing.

For each unclaimed row `i` whose name is in `invertPairingSet`:

1. **First row of its run** (`i === 0`, or `i` at a cut): partner is always `i + 1`.
2. **Otherwise**: if the next row (`i + 1`) is in the same run and in `invertPairingSet`, partner is `i + 1`. Otherwise partner is `i - 1`.
3. Both positions must be in the same run and unclaimed. The lower becomes left, the higher becomes right. Both are marked claimed.

**Over drawn rows**: rows that are not drawn — the title, the subtitle, the text preview, a collapsed (hidden-empty or hidden-missing) row — once kept their indices in the list, and one could take an inverted row's partner: in `[title, a, b]` (`a` inverted) the title took `a`, which rendered unpaired, and in `[a, m, b]` (`b` inverted, `m` collapsed) `a b` rendered unpaired. Over the drawn rows the helper's own rule applies to what shows, which also re-partners some pairs, such as `[title, r0*, r1, r2*]`, from `r0, r1|r2` to `r0|r1, r2`. With Hide empty or Hide missing, an inverted row's partner can differ between cards of one view, as with side by side on.

`invertPairsFor()` maps each cut (a property index) to the number of drawn rows before it, and caches the result on the render context with the drawn names and the original cuts it was computed for, reused while a card's match — every card in a render normally carries the same list.

### The pairing walk

`renderProperties()` first filters the card's properties into `visibleProps`, dropping padding slots (empty names), properties rendered elsewhere on the card (the title, subtitle and text preview properties, from `getPropertiesRenderedElsewhere()`; the image, icon and URL properties keep their rows), and fields `shouldCollapseField()` hides. It then walks `visibleProps` in order and groups them into sets:

```ts
{
  items: Array<{ name; value; isDate?; fieldIndex; originalIndex }>;
  paired: boolean;
}
```

- **Side by side on**: `current` and `next` pair when neither name is in `invertPairingSet` and no cut falls between them (`current.originalIndex < c && next.originalIndex >= c` for a cut `c`). Because the walk runs over visible properties, a hidden property never blocks its neighbors from pairing — but the text preview property and the title, though hidden from the rows, cut.
- **Side by side off**: they pair only when `invertPairs.get(i) === i + 1`, `i` being `current`'s position among the visible rows, the positions `computeInvertPairs()` paired over.
- **`paired=true`**: Two `.property` fields inside a `.property-pair`, with `.pair-left` and `.pair-right`.
- **`paired=false`**: One `.property` as a direct child of `.card-properties`.

### Pairing runs

The text preview property and the title each end one pairing run and start the next, in both modes: the cuts are `[textPreviewIndex, card.titleRow]`, filtered to those at 0 or above, whether or not the card has a lead. The properties on either side of a cut pair only among themselves, so the property just above it never pairs with the one just below it, and a pair never has to choose between two containers; to pair them, the user moves one of them across it in the menu. With neither, there is one run.

The title's cut is `CardData.titleRow`, a count of the rows above the title (`titleSplitRow()`), not necessarily the title's own row: with Match timestamp to sort order on, the row at the cut can be a plain timestamp row standing where the title's timestamp was, which renders below the title and can pair with the row after it, never upward. With `[note.a, file.ctime, note.b]`, Title `file.ctime` and a sort by modified time, the rows are `[note.a, file.mtime, note.b]` and the cut is 1.

### Placement

The Title property's place in the Properties menu decides which rows render above the title, as the text preview property's place decides which render above the text preview. No set straddles either (see [Pairing runs](#pairing-runs)), so every set lies wholly on one side of each.

- **The lead**: `renderCard()` builds `.card-lead` ahead of the title area when `card.titleRow` is above 0 and a row the card does not show elsewhere, or the text preview property, sits above it (`leadNeeded()`). Collapsed rows still count, since an in-place update can show them, and a lead left with nothing visible is hidden (`has-body-content`). A view whose title is first in the menu, or with no Title property, gets no lead.
- **Lead sets**: with a lead, a set whose every item's `originalIndex` is below `titleRow` goes in the lead. Within the lead it is `.card-properties-bottom` only when the text preview property is above the title too and every item is past it; otherwise `.card-properties-top`. The text preview then sits in the lead between the two (`previewsHostFor()`).
- **Body sets**: every other set goes in the body by the text preview rule: `.card-properties-top` when every item's `originalIndex` is below `textPreviewIndex`, the text preview property's index in the card's rows, else `.card-properties-bottom`. With no text preview property, or one the card's list does not hold, `textPreviewIndex` is `-1` and every body set goes to the bottom.
- **No lead**: `titleRow` places nothing; it only cuts pairing.
- **The subtitle**: stays in `.card-title-block` beside the title; its own place decides nothing.
- **Container classes**: Containers are created only when they receive a set, and removed again if they end up empty. All get `.names-above` when `propertyNames` is `'above'`, which widens the row gap from `--size-4-2` to `--size-4-3`.
- **DOM order on re-render**: `rerenderProperties()` removes the lead's and the body's containers and re-runs `renderProperties()`, which appends them at the end of each. It then prepends each `.card-properties-top` to its container — the top rows are the first child in every layout, ahead of a stacked thumbnail too. It neither builds nor removes the lead, nor moves `.card-previews`, which is why a reorder across the title or the text preview takes the full render (see [config-reactivity.md](config-reactivity.md)). Both views' `updatePropertyOrder()` run `resyncCardStructure()` after it, since the rebuild destroys the row carrying the URL clearance mark.

### Empty fields

Every rendered field has content. `renderProperties()` drops a property before pairing when `shouldCollapseField()` says the empty or missing rules hide it, using the inputs `renderPropertyContent()` reads, and `renderPropertyContent()` always adds a `.property-value-wrapper`. A shown empty value renders its empty-value marker there. So a pair always has two visible fields, and no row is removed after rendering.

## Pair widths

The stylesheet alone sizes pairs, from the view's right-side property position (`rightSidePropertyPosition`), which both container style writers put on the view container as `.dynamic-views-paired-property-{left|column|right}`. No class marks a pair as measured or pending, and nothing hides a pair before first paint.

| Position | Pair layout | Right-hand field |
| --- | --- | --- |
| Column (default) | Two equal halves: `.property-pair .property { flex: 1 1 0; max-width: 50% }`, inside a row flex container with `gap: var(--size-4-3)`. | Starts at the half line, name before value. |
| Left | The grid split below, `justify-content: start`. | Sits right after the left field, name before value. |
| Right | The grid split below, `justify-content: space-between`. | Sits against the card edge, mirrored: value, then inline name; a name above is right-aligned. |

- **Grid split (Left, Right)**: `.property-pair` becomes `display: grid; grid-template-columns: repeat(2, minmax(0, max-content)); column-gap: var(--size-4-3)`, and its fields drop the half cap (`max-width: none`). Each track may shrink to zero but grows only to its field's natural width, and the grid shares free space equally, freezing a track once its field fits. So:
  - **Both fields fit**: each takes its natural width, with the free space after the pair (Left) or between the fields (Right).
  - **One fits in half the line**: it takes its natural width, and the other takes the rest.
  - **Both need more than half**: 50/50.
- **Wide cards only**: The grid and mirror rules are scoped to `.card:not(.compact-mode)`, so a compact card stacks its pairs the same way in every position — names before values, left-aligned (see [Compact mode](#compact-mode)).
- **Right-hand value under Right**: A value narrower than its field (a wider name above it) hugs the edge through `margin-left: auto` on `.property-value`, not `justify-content: flex-end` on the wrapper, which would push an overflowing value's start out of scroll reach; the margin collapses to 0 when the value overflows.
- **Unpaired rows beside pairs**: Under Column, `.dynamic-views-paired-property-column .card:not(.compact-mode) .card-properties.has-pairs > .property { max-width: calc((100% - var(--size-4-3)) / 2) }` holds an unpaired row to the left half, the pair gap subtracted, so it lines up with the pairs in the same container. Left and Right pairs have no fixed half line, so an unpaired row beside them keeps the full width. The renderer adds `.has-pairs` to a container when it creates the first pair in it — a render-time class rather than a `:has()` selector, as card selectors require. Without the gate, every row would be held to half width with pairing off.
- **Inline names**: `.property.has-name-inline` lays the name and the wrapper out in a row with `gap: var(--size-2-2)`; the wrapper takes the remaining space (`flex: 1 1 0`). See [Property name cap](#property-name-cap) for the name's width.
- **Names above**: `.property.has-name-above` stacks the name over the wrapper (`flex-direction: column`), and the name never scrolls.
- **Alignment**: Every value but a Right-position right-hand one is left-aligned (`justify-content: flex-start` on `.pair-left .property-value` and on unpaired rows' `.property-value`).

## Property name cap

A very long property name can no longer push its value off the card or run under the URL button ([_properties.scss](../../styles/_properties.scss)).

- **Inline names**: `.property.has-name-inline > .property-name-inline` takes at most 80% of its row and ends in an ellipsis (`max-width: 80%`, `overflow-x: clip`, `text-overflow: ellipsis`).
  - **A block, not a flex box**: on a flex label `text-overflow` draws no ellipsis, its text being an anonymous flex item. `align-content: center` keeps the vertical centering.
  - **(0,4,0)**: it must outrank the Open files from title rule in `_text-selection.scss` (`width: fit-content; max-width: 100%`, (0,3,0)), or the cap never arrives in that mode.
  - **`overflow-x: clip`, not `hidden`**: a hidden box is a scroll container, and a selection drag scrolled the name sideways. Inline axis only: clipping both axes cut ink above and below the line box (`﷽`, Tibetan stacks, stacked combining marks).
  - **`dir="auto"`**: `renderPropertyContent()` builds the label with it, so a right-to-left name in the row's `direction: ltr` keeps its start and the ellipsis cuts its end in Chromium and WebKit alike. `unicode-bidi: plaintext` alone fixes Chromium only.
- **Left and Right pairs**: their fields are sized to their content (`minmax(0, max-content)`), and a percentage cap applies after that sizing, so 80% cut names that fit. Under those positions on a wide card the label drops the cap and shrinks to its field instead (`max-width: none; flex-shrink: 1; min-width: 0`, (0,6,0)): ordinary names keep their width, and a long name ends 4px short of its field's edge. A name longer than its whole field still leaves the value's wrapper 0px wide.
- **Names above**: `.property.has-name-above .property-name-above` takes at most the whole row (`max-width: 100%; overflow-x: clip`), so the name rule's `text-overflow: ellipsis` shows. Right-to-left names above lose their start at the clip, as before the cap.
- **Readers**: colors, hover, text selection and the poster clip's `TEXT_TARGET_SELECTOR` select the label itself, and are unchanged.

## URL button reserve

The card's first visible element reserves room beside the URL button (see [card-dom-structure.md](card-dom-structure.md#structural-content-classes) for the marks). For rows ([_url-button.scss](../../styles/card/_url-button.scss)):

- **Unpaired row** (`url-clear`): `.property` is `direction: ltr` but its container follows the card, so the row is narrowed by the reserve and set to the container's start (`width: calc(100% - reserve); align-self: flex-start`).
- **Pair** (`url-clear-pair`): the pair inherits the card's direction and takes the reserve as `padding-inline-end`. Under Column on a wide card, `.pair-left` takes `flex: 0 0 calc((100% + reserve - var(--size-4-3)) / 2)`, so the marked pair's half line matches the pairs below it, and both fields drop the half cap.
- **Column-capped row**: an unpaired row beside pairs is already capped to the left half, away from the button, so a marked one keeps its width.
- **Block reserve**: at phone sizes a marked row or pair is at least as tall as the button's box reaches (32px), so the next element starts below it, and `flex-wrap: wrap; align-content: flex-start` keeps its single line packed at the top with its own centering.
- **Zeroed** where the corner is on an image, through the two reserve variables.

## Compact mode

### Breakpoint

`COMPACT_BREAKPOINT = 390` in `src/core/constants.ts`. It is not a setting: `readBasesSettings()` writes it onto `ResolvedSettings.compactBreakpoint` so the renderers' existing plumbing reads it. A card enters compact mode when its `offsetWidth` is below it. A zero breakpoint turns compact mode off in code, but the resolved value is always 390.

### Who writes `.compact-mode`

- **`syncResponsiveClasses(cards, breakpoint, hiddenReadable?)`**: Read-then-write across a batch (`syncCompactAndStackClasses()`): every card width and thumbnail width is read before any class is written. It skips content-hidden cards unless `hiddenReadable` is set by a Masonry pass that has just turned measuring on, and returns the cards whose classes changed.
- **The card size observer** (`handleCardResize()`): Writes compact mode on every width delivery. A content-hidden card is written from the entry's border-box width, rounded like `offsetWidth`, with no layout read. A hidden card whose thumbnail was never read gets its compact class written but its thumbnail stacking deferred and recorded (`markStaleResponsiveClasses()`), for a later pass or the view's reveal to finish.

### Behavior

- **Unconditional stacking**: `.card.compact-mode .property-pair` switches to `flex-direction: column; flex-wrap: nowrap`, with the container's `--size-4-2` gap. Every pair in a compact card stacks.
- **Full-width fields**: `.card.compact-mode .property-pair .property` gets `width: auto !important; max-width: 100% !important`, overriding the halves.
- **Unpaired rows**: Column's `.has-pairs` half-width rule is scoped to `.card:not(.compact-mode)`, so stacked cards have no halves to line up with.
- **Settings visibility**: `showPropertiesSideBySide` and `invertPairingForProperty` are hidden (`sideBySideHidden()` in `settings-schema.ts`) when the view shows at most one property outside the text roles (`getDisplayablePropertyCount()`), or when `pairsAlwaysStack()` finds the card size, minimum columns and card gap keep every card at or below the breakpoint at every pane width. `rightSidePropertyPosition` sits below them, since a row revealed above the invert field while typing in it would push the field down, and hides in the same cases plus one (`pairPositionHidden()`): side by side off with `invertPairingForProperty` naming no property, read through `parsePropertyList()` as the renderer reads it, since no pair can form then.

## Scroll gradients

A row whose value overflows its wrapper scrolls sideways and shows an edge fade on the side with hidden content.

### Classes

| Class | Element | Condition |
| --- | --- | --- |
| `scroll-gradient-right` | `.property-value-wrapper` | At start, content extends right. |
| `scroll-gradient-left` | `.property-value-wrapper` | At end, content extends left. |
| `scroll-gradient-both` | `.property-value-wrapper` | Scrolled into the middle. |

Edge state compares `scrollLeft` against `SCROLL_TOLERANCE = 1` (px). `setGradientClasses()` caches each wrapper's current class in a `WeakMap` and skips writes that change nothing.

### Passes

- **Batch passes**: `initializeScrollGradients(container)` and `initializeScrollGradientsForCards(cards)` both feed `initializeGradientFields()`, which reads every field (wrapper width, content `scrollWidth`, `scrollLeft`, and under truncation the cut-link rects) before writing any class — one forced layout per pass.
- **User scroll**: `setupScrollGradients()`, called at the end of `renderProperties()`, attaches a scroll listener to each field's wrapper that runs `updateScrollGradient(field)` at most once per animation frame. This per-field path writes the gradient class only.
- **Skipped fields**: A field whose wrapper or content reads zero width is left as it is, so invalid reads never clear an existing fade.

### When a batch pass runs

| Trigger | Pass |
| --- | --- |
| Initial render, group render | Grid: `syncResponsiveClasses()`, then `initializeScrollGradients()` on the feed or group. Masonry: the layout closure's measuring phase syncs responsive classes, and for a render that is not windowed, `initializeScrollGradients()` runs over the container a frame later. |
| Batch append, mount and remount | The deferred mount passes (Grid's mount remeasure, Masonry's `processNewlyMountedCards()`): `syncResponsiveClasses()`, then `initializeScrollGradientsForCards()`, then the text preview clamp. |
| In-place content update | `updateCardsInPlace` runs `initializeScrollGradientsForCards()` on the rebuilt cards, after the text preview clamp and poster clip. |
| Property reorder fast path | `updatePropertyOrder()` re-renders each mounted card's properties, then runs `initializeScrollGradients()` on the view. |
| Pane resize | Grid: `syncResponsiveClasses()` then `initializeScrollGradients()`, on a column change and in a frame after a same-column width change. Masonry: `initializeScrollGradientsForCards()` a frame after the post-resize correction. |
| Reveal of a recorded card | Both views' `syncVirtualScroll()` and keyboard navigation — see the invariants. |
| `truncateLongProperties` toggle | `initializeScrollGradients()` on the view container, since truncation changes no card width and no other pass would re-read which rows overflow. |
| `rightSidePropertyPosition` change | Both views' `onDataUpdated()` diff `readPairedPropertyPosition()` across `applyCssOnlySettings()` and run `initializeScrollGradients()` on the view container when it moved. The change is CSS-only, so no render follows to re-read which rows overflow; the pass runs in the same task as the class swap, whose new field widths its layout read already sees. |
| Property image load or failure | `flushImageChanges()`: one `initializeScrollGradientsForCards()` a frame later over every card whose row image loaded after render or failed and became text, an `img` inside an `html()` value included (its `load` queues the card the same way). A card in a hidden tab is held for `refreshImageChangesWhileHidden()`, which both views call when the pane returns from zero width. See [image-loading.md](image-loading.md#property-images). |
| Parked picture returned | The unpark pass, which `flushImageChanges()` runs first in the same frame: `initializeScrollGradientsForCards()` over the cards whose parked picture returned, after their responsive pass, clamp and poster clip, and the property-row pass then skips them. A card in a hidden tab waits in a third held set, `unparkedCardsWhileHidden`, which `refreshImageChangesWhileHidden()` returns with the other two. See [image-loading.md](image-loading.md#unpark-pass-rununparkpass). |

## Truncated values

The `truncateLongProperties` plugin setting (**Truncate long properties**) writes the body class `dynamic-views-truncate-property-values` through `DISPLAY_STYLE_OUTPUTS`. Under it, a value that does not fit stops at the field's edge with an ellipsis instead of scrolling. Every rule is scoped to `.card-properties`, so the subtitle, which reuses the row structure, keeps its own rules.

- **The clipping box**: `.property-value` becomes a block with `overflow: hidden; text-overflow: ellipsis`. The wrapper stops scrolling (`overflow-x: visible`), and its fade mask is removed in `_scroll-gradient.scss`.
- **Inline value pieces**: `.text-wrapper`, `.path-wrapper` and path segment groups become `display: inline`, so the ellipsis lands at the true end of a mixed value rather than hiding an atomic box whole. Tag pills stay atomic and clip with no ellipsis.
- **Timestamps with an icon**: The icon wrapper stays `inline-flex` (the optical offset is measured against that layout), and the date inside it carries its own ellipsis.
- **Ellipsis color**: The ellipsis paints with the clipping block's text fill. When a batch pass finds an overflowing field under truncation, `readCutLinkKind()` probes 1em inside the block's right edge against the rects of its links, and `applyCutLinkKind()` writes `cut-in-internal-link`, `cut-in-external-link` or `cut-in-unresolved-link`. The stylesheet sets `-webkit-text-fill-color` from that class; over a poster or backdrop image, the fill follows the card's text color instead. A value without links skips the style and rect reads.

## CSS state classes

| Class | Element | Set by | Meaning |
| --- | --- | --- | --- |
| `.property-pair` | Pair wrapper | Renderer | Two fields in one row. |
| `.pair-left`, `.pair-right` | Field | Renderer | Position within the pair. |
| `.dynamic-views-paired-property-{left\|column\|right}` | View container (`.dynamic-views`) | `applyViewContainerStyles()`, `applyCssOnlySettings()` | The right-side property position, which picks the pair layout. |
| `.has-pairs` | `.card-properties` | Renderer | The container holds a pair; under Column, unpaired rows hold to the left half. |
| `.names-above` | `.card-properties` | Renderer | Names render above values; wider row gap. |
| `.compact-mode` | Card | `syncResponsiveClasses()`, card size observer | Card narrower than `COMPACT_BREAKPOINT`; pairs stack. |
| `.scroll-gradient-*` | Wrapper | Gradient passes | Which edge fades. |
| `.cut-in-*-link` | `.property-value` | Batch gradient passes | Under truncation, the link kind the ellipsis cuts. |
| `.has-html-value` | `.property-value` | Renderer (`appendInlineValue()`) | The row or a list item draws an `html()` value; holds the row to one property line (`overflow-y: clip`, not `hidden`, which would make a scroll container). The value's own span is exempt from the `.cut-in-*` link fill, so a cut in one of its links colors only the ellipsis. |
| `.content-hidden` | Card | Views' scroll syncs | Off-screen card with `content-visibility: hidden`; gradient passes skip it. |

## Settings reference

> For the full settings resolution pipeline (three-layer merge, sparse storage, template system), see [settings-resolution.md](settings-resolution.md).

### View settings

| Key | Type | Default | Consumed by |
| --- | --- | --- | --- |
| `propertyNames` | `'hide' \| 'inline' \| 'above'` | `'inline'` | Renderer (name elements, `.names-above`), `shouldCollapseField()`, CSS. |
| `showPropertiesSideBySide` | `boolean` | `false` | Renderer (pairing walk). |
| `rightSidePropertyPosition` | `'left' \| 'column' \| 'right'` | `'column'` | View container class through the CSS fast path, no re-render; see [Pair widths](#pair-widths). |
| `invertPairingForProperty` | `string` | `''` | Renderer via `parsePropertyList()` and `computeInvertPairs()`. A non-empty value also disables both views' property-reorder fast path, since it makes pairing depend on position. |
| `textPreviewProperty` | `string` | `''` | Renderer (top/bottom split, a pairing cut, and whether the text preview sits in the lead). |
| `titleProperty` | `string` | `''` | Its place in the order: `CardData.titleRow` (`titleSplitRow()`), the lead and a pairing cut. |

### Plugin settings

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `truncateLongProperties` | `boolean` | `false` | Body class `dynamic-views-truncate-property-values`; see [Truncated values](#truncated-values). |

## Invariants

1. **Pair widths are CSS only.** No code reads or writes a property width. Column's equal halves come from `flex: 1 1 0; max-width: 50%`, and Left and Right's split from the two-column `minmax(0, max-content)` grid, so a pair needs no measurement pass after insert, resize, reveal or a position change, and paints at its final width on first paint.
2. **Pairing classes are render-time.** `.has-pairs` is written by the renderer as it builds the rows, never derived with `:has()`, which would invalidate upward across every card.
3. **Compact mode reads the rounded border box.** Both writers compare `offsetWidth` (or the observer entry's border-box width, rounded the same way) against the breakpoint. Comparing the content-box `contentRect.width` instead disagrees at boundary widths and toggles the class in a loop.
4. **Gradient passes never read a content-hidden card.** A dimension read there forces layout of a subtree the browser skipped and raises Chromium's `content-visibility` warning. `initializeScrollGradients()`, `initializeScrollGradientsForCards()` and `updateScrollGradient()` skip such a card and record it in a `WeakSet` that `hasStaleScrollGradients()` reads; `initializeScrollGradientsForCards()` clears every card it reads.
5. **A compact toggle changes field widths.** Stacking or unstacking a pair resizes its fields, so overflow read before the toggle is stale. Each trigger in [When a batch pass runs](#when-a-batch-pass-runs) runs its gradient pass after its responsive sync, and the reveal paths add every card whose classes changed to their gradient batch. The card size observer writes `.compact-mode` without a gradient pass of its own.
6. **A card's row fades survive content-hiding.** Masonry runs the post-mount passes on the cards a sync mounted before any of them can be content-hidden, and an appended batch runs the gradient and clamp passes before the sync that culls it. Both views' `syncVirtualScroll()` reveal goes through `CardViewShared.unhideCard()`, then `catchUpResponsiveClasses()` re-syncs the responsive classes of cards recorded by `markStaleResponsiveClasses()` and adds every card whose classes changed to the cards `hasStaleScrollGradients()` flagged, and `catchUpRevealedPasses()` first clamps the text previews of cards `hasStaleTextPreviewClamp()` recorded, then runs one `initializeScrollGradientsForCards()` over the gradient cards; Masonry runs `processNewlyMountedCards()` between the two. A card focus reveals — arrow navigation, the delete and redraw restores — goes through the same steps in `CardViewShared.unhideFocusTarget()`. A card revealed with no record costs a set lookup and no layout read. The text preview clamp keeps a record of its own: `collectPreviews()` records a content-hidden card whose preview holds paragraphs and clears the record when a pass visits the card visible, and the reveal clamps it ahead of the gradients, since the clamp rewrites a poster's paragraph budget. The poster clip keeps one too and is re-run on reveal after the gradient pass (see [poster.md](poster.md#content-hidden-filter)). The title and subtitle fades keep none, so a pass of theirs that a hidden card skipped is not re-run on reveal.
7. **Truncation keeps `scrollWidth` honest.** `.property-value` clips and the wrapper does not, so `scrollWidth` still reports the whole value and the row's fade is correct when truncation is turned off. The icon timestamp is the one exception: its date clips below `.property-value`, so a pass run under truncation marks it not scrollable, and the pass the settings listener runs when truncation is turned off restores its fade.
