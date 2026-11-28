---
title: Property layout system
description: Property pairing, the CSS-only paired layout, placement above and below the text preview, compact stacking, truncated values, and scroll gradients inside cards for both views.
author: 🤖 Generated with Claude Code
updated: 2026-11-27
---
# Property layout system

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md)

## Overview

The property layout system arranges property rows inside Grid and Masonry cards. It decides which properties pair side by side, splits the rows into a container above and a container below the text preview, stacks pairs on narrow cards, and marks rows whose value overflows — with an edge fade, or with an ellipsis when truncation is on.

Pair widths are pure CSS, chosen by the view's right-side property position: Column splits every pair's line into two equal halves, and Left and Right size each field to its value on a two-column grid. No JavaScript reads or allocates a property width. JavaScript runs at render time (pairing, the top/bottom split, structural classes), on card width changes (compact mode), and in the gradient passes, which read each row's overflow.

For the full row DOM (names, wrappers, value spans), see [card-dom-structure.md](card-dom-structure.md).

## Files

| File | Role |
| --- | --- |
| `src/bases/shared-renderer.ts` | `renderProperties()` (pairing walk, top/bottom split, `.has-pairs`, empty-field handling), `rerenderProperties()`, `invertPairsFor()`, `syncResponsiveClasses()` and the card size observer (compact mode). |
| `src/core/property-helpers.ts` | `computeInvertPairs()`, `shouldCollapseField()`, property type checks. |
| `src/core/property-display.ts` | `parsePropertyList()` — comma-separated setting to `Set<string>`. |
| `src/core/scroll-gradient.ts` | Gradient passes: the three gradient classes, the cut-link classes, and the record of cards a pass skipped while content-hidden. |
| `src/core/truncation-cut.ts` | `readCutLinkKind()` and `applyCutLinkKind()` — which link a truncated value's ellipsis cuts, written as a `cut-in-*` class. |
| `src/core/constants.ts` | `COMPACT_BREAKPOINT`, `SCROLL_TOLERANCE`. |
| `styles/_properties.scss` | Column's pair halves, the Left and Right pair grid and Right's mirrored field, unpaired rows beside pairs, compact stacking, truncation rules. |
| `styles/_scroll-gradient.scss` | Edge-fade masks on `.property-content-wrapper`, switched off under truncation. |

## DOM shape

```
.card-body
├─ .card-properties.card-properties-top [.names-above] [.has-pairs]
│  ├─ .property-pair.property-pair-{N}
│  │  ├─ .property.property-{K}.pair-left
│  │  └─ .property.property-{K}.pair-right
│  └─ .property.property-{K}                (unpaired row)
├─ .card-previews
└─ .card-properties.card-properties-bottom [.names-above] [.has-pairs]
```

- **`property-{K}`**: `K` is the property's 1-based index in the view's full property list (`fieldIndex`), not its position among visible rows.
- **`property-pair-{N}`**: Pairs are numbered across both containers — the bottom container continues from the top container's count.
- **Each `.property`**: An optional name (`.property-name` above, or `.property-name-inline` beside), then `.property-content-wrapper` (the scroller and gradient target) holding `.property-content` (the value). `.has-name` or `.has-name-inline` on the field records which name mode it rendered.

## Pairing logic

Properties display as unpaired full-width rows or as side-by-side pairs. Two settings control this.

### Two modes

- **`showPropertiesSideBySide=true`**: All consecutive visible properties pair by default. `invertPropertyPairing` lists property names to **unpair** — a pair forms only when neither name is in the set.
- **`showPropertiesSideBySide=false`** (default): All properties are unpaired by default. `invertPropertyPairing` lists property names to **pair** — named properties pair with a neighbor, chosen by `computeInvertPairs()`.

### Parsing `invertPropertyPairing`

`parsePropertyList(csv)` in `src/core/property-display.ts` splits the comma-separated string through `splitPropertyNames()` (trim, drop empties) into a `Set<string>`. The set is parsed once per render into the shared `CardRenderContext` (`invertPairingSet`), not once per card.

### `computeInvertPairs()` algorithm

Called only when `showPropertiesSideBySide=false`. Scans the full property array — not just visible properties — and returns a `Map<number, number>` from left index to right index.

```ts
function computeInvertPairs(
  props: Array<{ name: string }>,
  invertPairingSet: Set<string>,
  boundaryIndex = -1
): Map<number, number>;
```

`boundaryIndex` is the text preview property's index (`textPreviewIndex`), or `-1`. It pairs with nothing and splits the list into two runs — the properties before it and the properties after it — each paired as if it were the whole list (see [Pairing runs](#pairing-runs)).

For each unclaimed property `i` whose name is in `invertPairingSet`, other than the boundary:

1. **First property of its run** (`i === 0`, or `i` just after the boundary): partner is always `i + 1`.
2. **Otherwise**: if the next property (`i + 1`) is in the same run and in `invertPairingSet`, partner is `i + 1`. Otherwise partner is `i - 1`.
3. Both indices must be in the same run and unclaimed. The lower index becomes left, the higher becomes right. Both are marked claimed.

`invertPairsFor()` caches the result on the render context with the property names and boundary it was computed for, and reuses it while a card's property names match — every card in a render normally carries the same list.

### The pairing walk

`renderProperties()` first filters the card's properties into `visibleProps`, dropping padding slots (empty names), properties rendered elsewhere on the card (the title, subtitle and text preview properties, from `getPropertiesRenderedElsewhere()`; the image, icon and URL properties keep their rows), and fields `shouldCollapseField()` hides. It then walks `visibleProps` in order and groups them into sets:

```ts
{
  items: Array<{ name; value; isDate?; fieldIndex; originalIndex }>;
  paired: boolean;
}
```

- **Side by side on**: `current` and `next` pair when neither name is in `invertPairingSet` and they are on the same side of the text preview property. Because the walk runs over visible properties, a hidden property never blocks its neighbors from pairing — but the text preview property, though hidden from the rows, does.
- **Side by side off**: they pair only when `invertPairs.get(current.fieldIndex - 1) === next.fieldIndex - 1` (`fieldIndex` is 1-based, so `fieldIndex - 1` recovers the 0-based index `computeInvertPairs()` used). Since the map covers the full property list, a listed property whose computed partner is hidden stays unpaired.
- **`paired=true`**: Two `.property` fields inside a `.property-pair`, with `.pair-left` and `.pair-right`.
- **`paired=false`**: One `.property` as a direct child of `.card-properties`.

### Pairing runs

The text preview property ends one pairing run and starts the next, in both modes: the properties before it in the Properties menu and the properties after it pair only among themselves. The property just above it never pairs with the one just below it, so a pair never has to choose between the two containers; to pair them, the user moves one of them across it in the menu. With no text preview property, or one the card's list does not hold, there is one run, as before.

### Top/bottom split

Sets are split between `.card-properties-top` (above the text preview and thumbnail) and `.card-properties-bottom` (below).

- **Rule**: a set goes to the top only when every item's `originalIndex` is below `textPreviewIndex`, the text preview property's index in the full property list. No pair straddles the text preview property (see [Pairing runs](#pairing-runs)), so every set lies wholly above or below it.
- **No text preview property**: `textPreviewIndex` is `-1`, so every set goes to the bottom. The same holds when the named property is not in the card's list.
- **Container classes**: Containers are created only when they receive a set, and removed again if they end up empty. Both get `.names-above` when `propertyNamePosition` is `'above'`, which widens the row gap from `--size-4-2` to `--size-4-3`.
- **DOM order on re-render**: `rerenderProperties()` removes both containers and re-runs `renderProperties()`, which appends them at the end of `.card-body`; it then moves `.card-properties-top` back before `.card-previews`.

### Empty fields

Every rendered field has content. `renderProperties()` drops a property before pairing when `shouldCollapseField()` says the empty or missing rules hide it, using the inputs `renderPropertyContent()` reads, and `renderPropertyContent()` always adds a `.property-content-wrapper`. A shown empty value renders its empty-value marker there. So a pair always has two visible fields, and no row is removed after rendering.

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
- **Right-hand value under Right**: A value narrower than its field (a wider name above it) hugs the edge through `margin-left: auto` on `.property-content`, not `justify-content: flex-end` on the wrapper, which would push an overflowing value's start out of scroll reach; the margin collapses to 0 when the value overflows.
- **Unpaired rows beside pairs**: Under Column, `.dynamic-views-paired-property-column .card:not(.compact-mode) .card-properties.has-pairs > .property { max-width: calc((100% - var(--size-4-3)) / 2) }` holds an unpaired row to the left half, the pair gap subtracted, so it lines up with the pairs in the same container. Left and Right pairs have no fixed half line, so an unpaired row beside them keeps the full width. The renderer adds `.has-pairs` to a container when it creates the first pair in it — a render-time class rather than a `:has()` selector, as card selectors require. Without the gate, every row would be held to half width with pairing off.
- **Inline names**: `.property.has-name-inline` lays the name and the wrapper out in a row with `gap: var(--size-2-2)`; the wrapper takes the remaining space (`flex: 1 1 0`) and the name never shrinks.
- **Names above**: `.property.has-name` stacks the name over the wrapper (`flex-direction: column`), and the name never scrolls.
- **Alignment**: Every value but a Right-position right-hand one is left-aligned (`justify-content: flex-start` on `.pair-left .property-content` and on unpaired rows' `.property-content`).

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
- **Settings visibility**: `showPropertiesSideBySide` and `invertPropertyPairing` are hidden (`sideBySideHidden()` in `settings-schema.ts`) when the view shows at most one property outside the text roles (`getDisplayablePropertyCount()`), or when `pairsAlwaysStack()` finds the card size, minimum columns and card gap keep every card at or below the breakpoint at every pane width. `rightSidePropertyPosition` sits below them, since a row revealed above the invert field while typing in it would push the field down, and hides in the same cases plus one (`pairPositionHidden()`): side by side off with `invertPropertyPairing` naming no property, read through `parsePropertyList()` as the renderer reads it, since no pair can form then.

## Scroll gradients

A row whose value overflows its wrapper scrolls sideways and shows an edge fade on the side with hidden content.

### Classes

| Class | Element | Condition |
| --- | --- | --- |
| `scroll-gradient-right` | `.property-content-wrapper` | At start, content extends right. |
| `scroll-gradient-left` | `.property-content-wrapper` | At end, content extends left. |
| `scroll-gradient-both` | `.property-content-wrapper` | Scrolled into the middle. |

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
| `truncatePropertyValues` toggle | `initializeScrollGradients()` on the view container, since truncation changes no card width and no other pass would re-read which rows overflow. |
| `rightSidePropertyPosition` change | Both views' `onDataUpdated()` diff `readPairedPropertyPosition()` across `applyCssOnlySettings()` and run `initializeScrollGradients()` on the view container when it moved. The change is CSS-only, so no render follows to re-read which rows overflow; the pass runs in the same task as the class swap, whose new field widths its layout read already sees. |
| Property image load or failure | `flushImageChanges()`: one `initializeScrollGradientsForCards()` a frame later over every card whose row image loaded after render or failed and became text, an `img` inside an `html()` value included (its `load` queues the card the same way). A card in a hidden tab is held for `refreshImageChangesWhileHidden()`, which both views call when the pane returns from zero width. See [image-loading.md](image-loading.md#property-images). |

## Truncated values

The `truncatePropertyValues` plugin setting (**Truncate long properties**) writes the body class `dynamic-views-truncate-property-values` through `DISPLAY_STYLE_OUTPUTS`. Under it, a value that does not fit stops at the field's edge with an ellipsis instead of scrolling. Every rule is scoped to `.card-properties`, so the subtitle, which reuses the row structure, keeps its own rules.

- **The clipping box**: `.property-content` becomes a block with `overflow: hidden; text-overflow: ellipsis`. The wrapper stops scrolling (`overflow-x: visible`), and its fade mask is removed in `_scroll-gradient.scss`.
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
| `.cut-in-*-link` | `.property-content` | Batch gradient passes | Under truncation, the link kind the ellipsis cuts. |
| `.has-html-value` | `.property-content` | Renderer (`appendInlineValue()`) | The row or a list item draws an `html()` value; holds the row to one property line (`overflow-y: clip`, not `hidden`, which would make a scroll container). The value's own span is exempt from the `.cut-in-*` link fill, so a cut in one of its links colors only the ellipsis. |
| `.content-hidden` | Card | Views' scroll syncs | Off-screen card with `content-visibility: hidden`; gradient passes skip it. |

## Settings reference

> For the full settings resolution pipeline (three-layer merge, sparse storage, template system), see [settings-resolution.md](settings-resolution.md).

### View settings

| Key | Type | Default | Consumed by |
| --- | --- | --- | --- |
| `propertyNamePosition` | `'hide' \| 'inline' \| 'above'` | `'inline'` | Renderer (name elements, `.names-above`), `shouldCollapseField()`, CSS. |
| `showPropertiesSideBySide` | `boolean` | `false` | Renderer (pairing walk). |
| `rightSidePropertyPosition` | `'left' \| 'column' \| 'right'` | `'column'` | View container class through the CSS fast path, no re-render; see [Pair widths](#pair-widths). |
| `invertPropertyPairing` | `string` | `''` | Renderer via `parsePropertyList()` and `computeInvertPairs()`. A non-empty value also disables both views' property-reorder fast path, since it makes pairing depend on position. |
| `textPreviewProperty` | `string` | `''` | Renderer (top/bottom split). |

### Plugin settings

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `truncatePropertyValues` | `boolean` | `false` | Body class `dynamic-views-truncate-property-values`; see [Truncated values](#truncated-values). |

## Invariants

1. **Pair widths are CSS only.** No code reads or writes a property width. Column's equal halves come from `flex: 1 1 0; max-width: 50%`, and Left and Right's split from the two-column `minmax(0, max-content)` grid, so a pair needs no measurement pass after insert, resize, reveal or a position change, and paints at its final width on first paint.
2. **Pairing classes are render-time.** `.has-pairs` is written by the renderer as it builds the rows, never derived with `:has()`, which would invalidate upward across every card.
3. **Compact mode reads the rounded border box.** Both writers compare `offsetWidth` (or the observer entry's border-box width, rounded the same way) against the breakpoint. Comparing the content-box `contentRect.width` instead disagrees at boundary widths and toggles the class in a loop.
4. **Gradient passes never read a content-hidden card.** A dimension read there forces layout of a subtree the browser skipped and raises Chromium's `content-visibility` warning. `initializeScrollGradients()`, `initializeScrollGradientsForCards()` and `updateScrollGradient()` skip such a card and record it in a `WeakSet` that `hasStaleScrollGradients()` reads; `initializeScrollGradientsForCards()` clears every card it reads.
5. **A compact toggle changes field widths.** Stacking or unstacking a pair resizes its fields, so overflow read before the toggle is stale. Each trigger in [When a batch pass runs](#when-a-batch-pass-runs) runs its gradient pass after its responsive sync, and the reveal paths add every card whose classes changed to their gradient batch. The card size observer writes `.compact-mode` without a gradient pass of its own.
6. **A card's row fades survive content-hiding.** Masonry runs the post-mount passes on the cards a sync mounted before any of them can be content-hidden, and an appended batch runs the gradient and clamp passes before the sync that culls it. Both views' `syncVirtualScroll()` reveal goes through `CardViewShared.unhideCard()`, then `catchUpResponsiveClasses()` re-syncs the responsive classes of cards recorded by `markStaleResponsiveClasses()` and adds every card whose classes changed to the cards `hasStaleScrollGradients()` flagged, and `catchUpRevealedPasses()` runs one `initializeScrollGradientsForCards()` over them; Masonry runs `processNewlyMountedCards()` between the two. A card focus reveals — arrow navigation, the delete and redraw restores — goes through the same steps in `CardViewShared.unhideFocusTarget()`. A card revealed with no record costs a set lookup and no layout read. The poster clip keeps a record of its own and is re-run on reveal after this pass (see [poster.md](poster.md#content-hidden-filter)). The text preview clamp and the title and subtitle fades keep none, so a pass of theirs that a hidden card skipped is not re-run on reveal.
7. **Truncation keeps `scrollWidth` honest.** `.property-content` clips and the wrapper does not, so `scrollWidth` still reports the whole value and the row's fade is correct when truncation is turned off. The icon timestamp is the one exception: its date clips below `.property-content`, so a pass run under truncation marks it not scrollable, and the pass the settings listener runs when truncation is turned off restores its fade.
