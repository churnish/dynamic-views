---
title: Property layout system
description: Property pairing, width measurement, scroll gradients, and vertical positioning inside cards for both backends.
author: 🤖 Generated with Claude Code
updated: 2026-09-27
---
# Property layout system

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md)

## Overview

The property layout system controls how property rows are arranged inside cards in Grid and Masonry views. It decides which properties are paired side-by-side, measures their widths to allocate space optimally, applies scroll gradients when content overflows, and splits properties into top/bottom containers around the text preview. The system spans five files: `src/core/property-measure.ts` (width measurement pipeline), `src/core/scroll-gradient.ts` (overflow gradient indicators), `src/core/property-helpers.ts` (`computeInvertPairs` algorithm and collapse logic), `src/bases/shared-renderer.ts` (property rendering and container classes), and `styles/_properties.scss` (CSS layout rules and state classes).

## Files

| File                             | Role                                                                   |
| -------------------------------- | ---------------------------------------------------------------------- |
| `src/core/property-measure.ts` | Batched width measurement pipeline (filter, read and write phases across a card batch). |
| `src/core/scroll-gradient.ts`  | Horizontal/vertical gradient indicators for overflowing content.       |
| `src/core/property-helpers.ts` | `computeInvertPairs()`, `shouldCollapseField()`, property type checks. |
| `src/bases/shared-renderer.ts`   | Property rendering, container class application, measurement.          |
| `src/core/property-mapping.ts`          | `parsePropertyList()` — comma-separated string to `Set<string>`.       |
| `styles/_properties.scss`        | All property CSS: pairs, measurement states, alignment, compact mode.  |

## Pairing logic

Properties can be displayed as unpaired full-width rows or as side-by-side pairs. Two modes control this.

### Two modes

- **`showPropertiesSideBySide=true`**: All consecutive properties are paired by default. The `invertPropertyPairing` string lists property names to **unpair** — any property named in the set stays full-width.
- **`showPropertiesSideBySide=false`** (default): All properties are unpaired by default. The `invertPropertyPairing` string lists property names to **pair** — named properties are paired with their neighbor.

### Parsing `invertPropertyPairing`

`parsePropertyList(csv)` in `src/core/property-mapping.ts` splits the comma-separated string, trims whitespace, and filters empty entries into a `Set<string>` for O(1) lookup. This set is called `invertPairingSet` in both renderers (the name reflects the `showPropertiesSideBySide=true` path; when `showPropertiesSideBySide=false`, the same set drives `computeInvertPairs`).

### `computeInvertPairs()` algorithm

Called only when `showPropertiesSideBySide=false`. Scans the full property array (not just visible props) and returns a `Map<number, number>` mapping left-index to right-index.

```ts
function computeInvertPairs(
  props: Array<{ name: string }>,
  invertPairingSet: Set<string>
): Map<number, number>;
```

For each unclaimed property `i` whose name is in `invertPairingSet`:

1. **First property** (`i === 0`): partner is always index 1.
2. **Otherwise**: if the next property (`i + 1`) is also in `invertPairingSet`, partner is `i + 1`. Otherwise partner is `i - 1`.
3. Both indices must be in bounds and unclaimed. The lower index becomes left, the higher becomes right. Both are marked as claimed.

### PropertySet data structure

The renderer groups visible properties into sets before rendering:

```ts
interface PropertySet {
  items: Array<{
    name: string;
    value: unknown;
    fieldIndex: number;
    originalIndex: number;
  }>;
  paired: boolean;
}
```

- **`paired=true`**: Two properties rendered inside a `.property-pair` wrapper with `.pair-left` and `.pair-right` position classes.
- **`paired=false`**: Single property rendered as a direct child of `.card-properties`.

The pairing decision walks visible properties sequentially. When `showPropertiesSideBySide=true`, two consecutive properties are paired unless either name is in `invertPairingSet`. When `showPropertiesSideBySide=false`, pairing only occurs if `invertPairs.get(current.fieldIndex - 1) === next.fieldIndex - 1` (note: `fieldIndex` is 1-based, so `fieldIndex - 1` recovers the 0-based index used by `computeInvertPairs`).

### Vertical position: top/bottom split

Properties are split into `.card-properties-top` (above text preview/thumbnail) and `.card-properties-bottom` (below).

Uses `textPreviewIndex` — properties whose `originalIndex < textPreviewIndex` go to top, the rest go to bottom. When no text preview property is set, all properties go to bottom.

```ts
const isAbove = settings.showPropertiesAbove
  ? !anyInvertedPosition
  : anyInvertedPosition;
```

## Width measurement pipeline

Paired property widths are measured by JavaScript to allocate space proportionally rather than using a fixed 50-50 split. Managed by `src/core/property-measure.ts`.

### Entry point

`measureCardPairsBatch(cards)` is the single entry point, called with every card that needs its property pairs measured — a fresh render, a resize batch, or an in-place content update. It takes an `Iterable<HTMLElement>` and returns `void`; there is no per-card return value and no `ResizeObserver` inside this file. Resize-triggered remeasurement is each view's own shared card-size observer (in `grid-view.ts`/`masonry-view.ts`), which calls back into `measureCardPairsBatch()` for the cards it batches. `remeasureCardPairs(cards)` is the forced re-measure built on top of it: it unmarks every pair's `.property-measured` class first, so `selectCardsToMeasure()`'s unchanged-width skip cannot apply and the whole batch re-reads its natural widths — the path a CSS-only style change that resizes property text in place takes, since no render follows and no card resizes to trigger a re-measure any other way.

The function runs six phases across the whole batch rather than card by card:

1. **Filter** — `collectPairedCards()` drops disconnected, compact-mode, content-hidden, and column-mode cards, and any card with no registered pairs.
2. **Read** — `selectCardsToMeasure()` reads each remaining card's `.card-properties` width against `cardWidthCache`.
3. **Write** — `prepareCards()` resets every pair's measured state, applies persistent-cache hits directly, and puts the rest into `.property-measuring`.
4. **Read** — `readPairAllocation()` reads each remaining pair's natural widths; the first read forces the one layout the whole batch shares.
5. **Write** — `applyAllocations()` applies the allocated widths and stores each card's persistent-cache entry.
6. Scroll positions reset, then a single batched `updateScrollGradients()` call runs over every affected field.

### Synchronous measurement

`collectPairedCards()` (phase 1) drops any card that is disconnected, in compact mode, content-hidden, or under column mode — the column-mode test is memoized once per `.dynamic-views` container rather than re-run per card. `selectCardsToMeasure()` (phase 2) then reads each surviving card's `.card-properties` width and skips it outright when that width is unchanged from `cardWidthCache` (0.5px `WIDTH_TOLERANCE`) and every pair already carries `.property-measured`.

Measurement itself is still synchronous — this replaced an earlier async queue system (`SETS_PER_FRAME = 5` per RAF, `IntersectionObserver` visibility gating). Virtual scrolling bounds the DOM-resident card count tightly enough that synchronous measurement completes within a single frame without perceptible jank. The async queue caused 2-3 frames of visible flicker as the unmeasured CSS state (`flex: 0 1 auto; max-width: 50%`) was painted before `.property-measured` was applied.

Batching goes a step further than per-card synchronous measurement: every pair across every card in the batch is put into the measuring state before any width is read, so the whole batch pays only one forced reflow — the first `.property-content` `scrollWidth` read in `readPairAllocation()` flushes layout for every pending pair at once, and every read after it is free.

### Two-tier width caching

Two caches prevent redundant measurement at different granularities:

- **`cardWidthCache`** (`WeakMap<HTMLElement, number>`): Prevents redundant measurement of the same live DOM element. Stores last measured `.card-properties` `clientWidth` per card. Measurements are skipped when width changes by less than 0.5px (`WIDTH_TOLERANCE`). Auto-cleans when card elements are garbage collected.
- **`persistentWidthCache`** (`Map<TFile, Map<string, CachedCardMeasurement>>`): Prevents forced reflows on re-mount of previously-measured files. Keyed by the file's own `TFile` object rather than a path string, so a rename — which mutates `TFile.path` in place — never orphans the entry. The inner key is a pair key: the paired property names in render order, joined into one string, so two views showing the same file with different visible or paired properties never cross-serve each other's widths. Stores `{ containerWidth, pairs[] }` where each pair has `field1`/`field2` width strings. On virtual scroll re-mount, cached widths are applied directly via `applyCachedWidths()` (CSS var set + class toggle) — zero forced reflows.

The whole cache is cleared by `resetPersistentWidthCache()`, called from the plugin-settings-change handler, gated to `WIDTH_AFFECTING_PLUGIN_KEYS` (defined in `src/bases/change-detection.ts`) — every plugin-level setting that changes the text measured into property widths, whether by changing what a date, list, tag or empty value prints, or by changing how one is styled. A single file+pair-key entry is instead deleted by `selectCardsToMeasure()`, when it finds a live card element at an unchanged width whose pairs are not all `.property-measured` — a fresh, unmeasured DOM rebuild reusing the same element, meaning the property values changed in place and the cached widths may no longer match.

The persistent cache lookup itself runs in `prepareCards()`, after `selectCardsToMeasure()`'s width-change check and before a pair is put into the measuring state. On a cache hit (same pair count, container width within tolerance), `applyCachedWidths()` applies the cached CSS vars and queues scroll resets and gradient targets — the pair never enters the measuring state. On a cache miss, the pair is queued as a measuring target, and its allocated widths are written back into the persistent cache once every pair in the batch has been read.

### Two-phase measurement

**Phase 1: `.property-measuring` state (CSS constraints removed)**

`prepareCards()` adds `.property-measuring` to every pair that missed the persistent cache, across every card in the batch, before any width is read:

```scss
.property-pair.property-measuring .property {
  width: auto !important;
  max-width: none !important;
  flex: 0 0 auto !important;
}
.property-pair.property-measuring .property-content-wrapper {
  width: auto !important;
  max-width: none !important;
  overflow-x: visible !important;
  flex: 0 1 auto !important;
}
.property-pair.property-measuring .property-content {
  width: max-content !important;
  max-width: none !important;
  min-width: 0 !important;
}
```

No call forces a reflow directly. `readPairAllocation()`'s first `.property-content` `scrollWidth` read is what flushes layout — because every pending pair in the batch already has its constraints removed by the time any one of them is read, that single flush covers the whole batch, however many cards it holds.

**Phase 2: Measure and allocate**

`readPairAllocation()` reads `content.scrollWidth` for each field's `.property-content`, then `allocatePairWidths()` computes the allocation; `applyAllocations()` applies it via CSS custom properties.

### Allocation algorithm

Uses the pair's own `.card-properties` container width (`setProps.clientWidth` — a card whose properties split into top/bottom containers measures each pair against its own). Subtracts the pair gap (`cachedFieldGap`, read from `getComputedStyle(set).gap`).

| Case                  | Condition                      | Field 1 width                    | Field 2 width                    |
| --------------------- | ------------------------------ | -------------------------------- | -------------------------------- |
| **Both fit**          | `width1 + width2 <= available` | `width1` (exact)                 | `available - width1` (remainder) |
| **Field 1 fits half** | `width1 <= available / 2`      | `width1` (exact)                 | `available - width1` (remainder) |
| **Field 2 fits half** | `width2 <= available / 2`      | `available - width2` (remainder) | `width2` (exact)                 |
| **Neither fits half** | Both > 50%                     | `available / 2`                  | `available / 2`                  |

### Empty field handling

When a field's `.property-content` has zero `scrollWidth`:

- Empty field gets `0px` width.
- Partner gets full `containerWidth` (no gap subtracted since the empty field is invisible).

### Label measurement

- **Inline names** (`.property-name-inline`): `width = content.scrollWidth + inlineLabel.scrollWidth + cachedLabelGap`.
- **Above names** (`.property-name`): `width = max(content.scrollWidth, aboveLabel.scrollWidth)`.

Gap values are read once from CSS and cached (with fallbacks for unparseable values):

- **`cachedFieldGap`**: `parseFloat(getComputedStyle(set).gap) || 8` — gap between paired fields.
- **`cachedLabelGap`**: `parseFloat(getComputedStyle(field).gap) || 4` — gap between inline label and content.

Gap values are Obsidian hardcoded constants (`--size-*` vars) — read once on first use and never reset.

### CSS custom properties

After measurement, applied on the `.property-pair` element:

- **`--field1-width`**: Width for `.pair-left` field.
- **`--field2-width`**: Width for `.pair-right` field.

### `.property-measured` state

After applying CSS vars, the set gets `property-measured` class. CSS switches from the default unmeasured flex rules to explicit widths:

```scss
.property-pair.property-measured .pair-left {
  width: var(--field1-width);
  flex: 0 0 auto;
  max-width: none;
}
.property-pair.property-measured .pair-right {
  width: var(--field2-width);
  flex: 0 0 auto;
  max-width: none;
}
```

## CSS state machine

| Class                 | Element      | Meaning                                                                      |
| --------------------- | ------------ | ---------------------------------------------------------------------------- |
| `.property-pair`      | Pair wrapper | Contains two `.property` children in side-by-side layout.                    |
| `.pair-left`          | Left field   | First property in a pair (`.property` child).                                |
| `.pair-right`         | Right field  | Second property in a pair (`.property` child).                               |
| `.property-measuring` | Pair wrapper | Transient: CSS constraints removed via `!important` for natural width reads. |
| `.property-measured`  | Pair wrapper | Widths allocated: fields use `--field1-width`/`--field2-width` CSS vars.     |
| `.property-collapsed` | Field        | Empty/missing field hidden (`display: none`).                                |
| `.is-scrollable`      | Field        | Content overflows wrapper width (set by scroll gradient system).             |
| `.compact-mode`       | Card         | Card below compact breakpoint — pairs stack vertically.                      |
| `.content-hidden`     | Card         | Off-screen card with `content-visibility: hidden` (measurement skipped).     |

**Default unmeasured state**: `.property-pair:not(.property-measured) { visibility: hidden }` hides pairs before measurement completes. Column mode and compact mode override this with `visibility: visible` since they skip JS measurement. Sync measurement applies `.property-measured` before first paint in normal flow, so the hidden state is never visible.

**State transitions**: unmounted → default (hidden via `visibility: hidden`) → `.property-measuring` → measure → `.property-measured` (CSS vars active, visible). Compact mode and column mode bypass measurement entirely (visible immediately).

**Collapsed pairs**: When one field has `.property-collapsed`, the visible partner expands (`max-width: 100%; flex: 1 1 auto`). When both are collapsed, the `.property-pair` wrapper gets `display: none`.

## Alignment modes

Controlled by the `rightSidePropertyPosition` view setting, which adds a class to the view container via `applyViewContainerStyles()`.

### Right

Class: `dynamic-views-paired-property-right`. This class is always applied by `applyViewContainerStyles()` for consistency/debuggability, but has no matching CSS selectors — right alignment is the CSS default without any class override.

- **`.pair-right` content**: Right-aligned via `justify-content: flex-end` on `.property-content` and `min-width: 100%`.
- **`.pair-right` wrapper**: `justify-content: flex-end` when not scrollable; flips to `flex-start` when `.is-scrollable` (scroll position starts at left edge).
- **Inline name order**: Label after content (`order: 2` on `.property-name-inline`).
- **Above label alignment**: `text-align: right`.

### Left

Class: `dynamic-views-paired-property-left`.

- Resets right-field alignment to `justify-content: flex-start` on wrapper and content.
- Resets inline label order to `order: 0` (label before content).
- Resets above label to `text-align: left`.

### Column (default)

Class: `dynamic-views-paired-property-column`.

- **Skips JS measurement entirely** — `collectPairedCards()` filters out every card under column mode before `measureCardPairsBatch()` reads or writes anything.
- CSS rule: `.property-pair .property { flex: 1 1 0 }` gives each field equal width.
- Left-alignment (same CSS overrides as left mode).

### Full-row alignment

`body.dynamic-views-full-row-align-right` makes inline-labeled unpaired properties right-align their value: `flex: 0 1 auto` + `margin-left: auto` on `.property-content-wrapper`. The `flex` override is essential — without it, the wrapper's default `flex: 1 1 0` would fill the container, making `margin-left: auto` a no-op.

## Scroll gradient integration

After measurement, fields that overflow their wrapper receive gradient indicators showing hidden content direction.

### When gradients are applied

`updateScrollGradient(field)` checks if `.property-content.scrollWidth > .property-content-wrapper.clientWidth`. If so, the field gets `.is-scrollable` and the wrapper gets a gradient class.

### Three gradient classes

| Class                   | Condition                        | Indicator  |
| ----------------------- | -------------------------------- | ---------- |
| `scroll-gradient-right` | At start, content extends right  | Right fade |
| `scroll-gradient-left`  | At end, content extends left     | Left fade  |
| `scroll-gradient-both`  | Middle position, both directions | Both fades |

Scroll position is compared against `SCROLL_TOLERANCE = 1` (unitless numeric, pixels in JS context) to determine edge state.

### `.is-scrollable` alignment flip

When a right-side field (`.pair-right`) gets `.is-scrollable`, its wrapper alignment flips from `justify-content: flex-end` to `flex-start`. This ensures the user sees content from the left edge and can scroll right to see more.

### Gradient application after measurement

Both the persistent-cache-hit path (`applyCachedWidths()`) and the freshly-measured path (`applyAllocations()`) queue their non-empty fields into a shared `PairScrollQueue` as they apply each pair's widths. Once every pair in the batch has been handled, `measureCardPairsBatch()` resets each queued wrapper's `scrollLeft` to 0, then calls `updateScrollGradients()` once over every queued field — the batched variant that reads every field before writing any, so the whole batch pays one layout for gradients too, not one per field.

### Masonry relayout after measurement

> For the full masonry layout guard system, see [masonry-layout.md](masonry-layout.md).

`measureCardPairsBatch()` does not signal its callers — it measures and returns. Property measurement can still change a card's height, so the callers that rebuild property DOM in place (the content-update passes in `grid-view.ts` and `masonry-view.ts`) capture each changed card's `offsetHeight` beforehand, compare it against the post-measurement height, and call `remeasureAndReposition()` directly when any card grew or shrank. Grid needs no equivalent call — its cards lay out via CSS Grid, which already reflows around a height change on its own.

### Initialization

`initializeScrollGradients(container)` runs batch gradient initialization after render using a read-then-write pattern:

1. **Phase 1** (read): Measure all wrapper/content dimensions.
2. **Phase 2** (write): Apply gradient classes and `.is-scrollable`.

Paired fields that haven't been measured yet (no `.property-measured` class) are skipped, unless in compact or column mode where JS measurement isn't needed.

## Compact mode

### Breakpoint

Plugin setting `compactBreakpoint`, default `390`. Set to 0 to disable. Read directly off `ResolvedSettings` — no CSS variable is involved. `syncResponsiveClasses()` reads the breakpoint and toggles `.compact-mode` on cards whose width falls below the threshold.

### Behavior

- **Unconditional stacking**: `.property-pair` switches to `flex-direction: column; flex-wrap: nowrap` — every pair in a compact card stacks vertically, with no content-based wrapping and no per-pair exceptions.
- **Width overrides**: `.property` gets `width: auto !important; max-width: 100% !important`. `.pair-left` gets `flex: 1 1 auto !important`; `.pair-right` gets `flex: 0 1 auto !important; margin-left: 0 !important` — both defeat the measured state's fixed flex basis and width. Left and column alignment modes get their own scoped overrides so `.pair-left`/`.pair-right` agree with these base compact rules; right mode needs none.
- **Measurement skipped**: `collectPairedCards()` filters out any card carrying `.compact-mode` — the same phase-1 filter that skips column mode and content-hidden cards.
- **Left-aligned**: Compact-mode `.pair-right` content resets to `justify-content: flex-start`, `order: 0` and `text-align: left`, unconditionally — right-alignment or reversed reading order on a stacked, full-width property would be visually inconsistent.

## Settings reference

> For the full settings resolution pipeline (three-layer merge, sparse storage, template system), see [settings-resolution.md](settings-resolution.md).

### View settings

| Key                      | Type                            | Default                                      | Description                                        | Consumed by                                                                                                                |
| ------------------------ | ------------------------------- | -------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `propertyNamePosition`          | `'hide' \| 'inline' \| 'above'` | `'inline'` (Bases)                            | Name display mode.                                 | Renderer, measurement (label width), CSS.                                                                                  |
| `showPropertiesSideBySide`         | `boolean`                       | `false`                                      | Whether properties pair by default.                | Renderer (pairing algorithm).                                                                                              |
| `rightSidePropertyPosition`  | `'left' \| 'column' \| 'right'` | `'column'`                                   | Right-side field alignment mode.                   | `applyViewContainerStyles()`, [_properties.scss](../../styles/_properties.scss), measurement skip in `measureCardPairsBatch()`'s `collectPairedCards()` filter. |
| `invertPropertyPairing`  | `string`                        | `''`                                         | Comma-separated names to invert pairing behavior.  | Renderer via `parsePropertyList()`.                                                                                        |

### Display settings

| Setting                                     | Type              | Default  | Description                                                                                                                       |
| ------------------------------------------- | ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `compactBreakpoint`          | `number` | `390`  | Card width threshold for compact mode. JS-read only — no CSS variable.                                                                                            |
| `fullRowPropertyAlignment` | `'left' \| 'right'`    | `left`   | Full-row property value alignment. Body class `dynamic-views-full-row-align-{left\|right}`.                                                                                   |

## Invariants

1. **Measurement requires DOM attachment.** `collectPairedCards()` skips any card that is not `.isConnected`; `prepareCards()` and `applyCachedWidths()` additionally skip any individual `.property-pair` set that is not connected. Measurement of disconnected elements produces zero widths.
2. **Column mode must not trigger JS measurement.** `collectPairedCards()` checks each card's `.dynamic-views` ancestor for `.dynamic-views-paired-property-column` (memoized once per container) and drops the card before any read or write phase runs. Column mode relies on `flex: 1 1 0` CSS only.
3. **Compact mode must not trigger JS measurement.** `collectPairedCards()` drops any card with `.compact-mode` in the same phase-1 filter as column mode and content-hidden cards — there is no second, per-pair guard downstream. CSS forces `max-width: 100% !important`.
4. **Gradients are updated only after every pair's width is applied.** Both the cache-hit path and the freshly measured path queue their fields into the same `PairScrollQueue`; `measureCardPairsBatch()` flushes it with one `updateScrollGradients()` call after the whole batch's widths are set, never per pair.
5. **Content-hidden cards must not be measured.** Reading dimensions on cards with `content-visibility: hidden` triggers Chromium console warnings and returns incorrect values. `collectPairedCards()` skips any card carrying `CONTENT_HIDDEN_CLASS` in the same phase-1 filter as compact and column mode.
6. **Gap values are read-once constants.** `cachedFieldGap` and `cachedLabelGap` are read from Obsidian's hardcoded `--size-*` CSS vars on first use and never reset.
7. **Unmeasured pairs are hidden via CSS.** `.property-pair:not(.property-measured) { visibility: hidden }` prevents flicker from the unmeasured flex state. Column mode and compact mode override with `visibility: visible` since they skip JS measurement.
8. **Width caches prevent redundant measurement.** `cardWidthCache` (WeakMap) prevents re-measuring the same live element; `persistentWidthCache` (Map, keyed by `TFile` then pair key) prevents forced reflows on re-mount of previously-measured files. Both use the 0.5px `WIDTH_TOLERANCE`. `resetPersistentWidthCache()` clears the whole persistent cache on a width-affecting plugin setting change; `selectCardsToMeasure()` deletes a single file+pair-key entry on an in-place card update that reused the element.
9. **Scroll position resets after measurement.** Both wrappers have `scrollLeft` reset to 0 after widths are applied, ensuring gradients start in the correct state.
10. **`property-measuring` is always removed.** The `finally` block in `measureCardPairsBatch()` guarantees every measuring pair's `.property-measuring` class is removed even if a read throws mid-batch.
11. **Compact-exit triggers property re-measurement.** `syncResponsiveClasses()` calls `measureCardPairsBatch()` on every card it is given, right after `syncCompactAndStackClasses()` toggles `.compact-mode` — so a card that just exited compact mode is measured in the same pass, since `collectPairedCards()` reads the class after the toggle already applied.
12. **In-place updates invalidate persistent cache.** When `selectCardsToMeasure()` finds a `cardWidthCache` hit (same element, unchanged width) whose pairs are not all `.property-measured` — a fresh, unmeasured DOM rebuild reusing the same element — it deletes that file's persistent-cache entry for the card's own pair key before the card proceeds to measurement. This prevents stale cached widths from being applied after property value changes.
13. **A card's row fades survive content-hiding.** Masonry fades a card's rows before anything can hide it: every sync runs the post-mount passes on the cards it mounted, before any of them can be content-hidden, and an appended batch runs the gradient and clamp passes before the sync that culls it. A gradient pass that later skips a content-hidden card — `initializeScrollGradients()`, `initializeScrollGradientsForCards()`, `updateScrollGradients()` or `updateScrollGradient()` — records it in a `WeakSet` that `hasStaleScrollGradients()` reads, and `initializeScrollGradientsForCards()` clears every card it reads. Both views' `syncVirtualScroll()` reveal re-runs pair measurement, then refreshes the recorded cards it revealed — in that order, since a paired field's fade is refreshed only once its pair is measured — and keyboard navigation refreshes a recorded card it reveals itself. A card revealed with no record costs a set lookup and no layout read. The text preview clamp, the poster clip and the title and subtitle fades keep no record, so a pass of theirs that a hidden card skipped is still never re-run on reveal.
