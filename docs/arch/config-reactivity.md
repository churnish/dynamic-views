---
title: Config reactivity
description: How config changes propagate from onDataUpdated through dirty-checking, render hash comparison, and the CSS fast-path to re-render decisions — covers all hash inputs, stale config guards, incremental update paths, and Style Settings reactivity.
author: 🤖 Generated with Claude Code
updated: 2026-09-25
---
# Config reactivity

See also: [`odkb/electron-popout-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-popout-quirks.md)

The plugin's reactivity pipeline decides what to re-render when a config value, file content, or Style Settings option changes. It separates instant CSS updates from expensive DOM rebuilds and uses a composite render hash to skip redundant work. Both Grid and Masonry views share the same pipeline structure — file paths below reference `grid-view.ts` but the Masonry equivalents are structurally identical. The pure computation steps (render hashes, entry mtime diffing, custom-class application, late-config rechecks) live in `change-detection.ts`; dispatch decisions stay in the views.

## Pipeline overview

```
Obsidian fires onDataUpdated()
  │
  ├─ applyCssOnlySettings()          ← immediate, no throttle
  ├─ initializeTextPreviewClamp()    ← re-measure clamped text
  │
  └─ queueMicrotask → processDataUpdate()
       │
       ├─ shouldProcessDataUpdate()  ← hybrid throttle (may reject)
       ├─ guards: !data, isLoading   ← bail if no data yet
       ├─ repairConfig()             ← first visible render of each config object
       ├─ readBasesSettings()        ← 3-layer merge + stale guards
       ├─ build renderHash           ← 9-component config composite
       ├─ detectEntryChanges()       ← entry adds/removes/reorders/edits
       │
       ├─ renderHash unchanged + entries unchanged + cards exist?
       │    └─ EARLY RETURN (skip re-render)
       │
       ├─ changedPaths > 0 + settings stable + order unchanged?
       │    └─ updateCardsInPlace()  ← incremental content update
       │
       ├─ settings changed + only property order differs?
       │    └─ updatePropertyOrder() ← surgical property reorder
       │
       └─ otherwise
            └─ FULL RE-RENDER
```

## Trigger: `onDataUpdated()`

Obsidian calls `onDataUpdated()` on the view instance whenever the `.base` file config changes, query results update, or file metadata changes. The callback receives no arguments — it reads state from `this.config`, `this.data`, and `this.containerEl`.

**Additional trigger sources** (plugin-internal):

| Source | When |
|---|---|
| `setupStyleSettingsObserver()` callback | Style Settings class or CSS variable changes |
| `layout-change` workspace event | View moves to/from popout window |
| `PLUGIN_SETTINGS_CHANGE` event | Plugin settings tab save |
| `foldAllGroups()` / `unfoldAllGroups()` | Manual group collapse toggle |

**Why `queueMicrotask`**: Obsidian may fire `onDataUpdated()` before `config.getOrder()` reflects the new property order. The microtask delay gives Obsidian time to finish updating config state. The early-return guard also schedules delayed re-checks at 100/250/500ms (`scheduleLateConfigRechecks()` in `change-detection.ts`) as a safety net for late config updates.

## CSS fast-path

`applyCssOnlySettings()` runs synchronously inside `onDataUpdated()`, before the microtask-deferred `processDataUpdate()`. This provides instant visual feedback for settings that only affect CSS custom properties.

**CSS-only settings** (defined in `CSS_ONLY_SETTINGS_KEYS`, `constants.ts`):

| Setting | CSS mechanism |
|---|---|
| `textPreviewLines` | `--dynamic-views-text-preview-lines` |
| `imageRatio` | `--dynamic-views-image-aspect-ratio` |
| `thumbnailSize` | `--dynamic-views-thumbnail-size` |
| `posterDisplayMode` | `.poster-mode-fade` / `.poster-mode-overlay` class toggle |
| `imageFit` | `.image-fit-crop` / `.image-fit-contain` class toggle |
| `subtitlePosition` | `.dynamic-views-subtitle-position-above` / `-below` class toggle, which flips flex `order` inside `.card-title-block` |

These are excluded from the settings hash so they don't trigger a full DOM rebuild.

`applyCssOnlySettings()` also handles `titleLines` (sets `--dynamic-views-title-lines` + `title-single-line` class), `subtitleLines` (sets `--dynamic-views-subtitle-lines` + `subtitle-scroll` class) and `posterInteractToShowDetails` (toggles `poster-static` class with clipping logic). These are NOT in `CSS_ONLY_SETTINGS_KEYS` — they remain in the render hash and trigger a full re-render too, but the CSS is applied eagerly for instant visual feedback.

## Settings reading: `readBasesSettings()`

Called from `processDataUpdate()`. Merges settings from multiple layers (highest priority first):

```
config.get(key)  →  templateOverrides  →  BASES_DEFAULTS  →  VIEW_DEFAULTS  →  pluginSettings
```

See `settings-resolution.md` for the full merge pipeline and type coercion rules.

### Stale config guards

Obsidian fires duplicate `onDataUpdated()` callbacks ~150-200ms later with stale cached values. Two enum fields have fallback guards to prevent visual flicker:

- **`imageFormat`**: Validated against `['thumbnail', 'cover', 'poster', 'backdrop']`. If stale/invalid → falls back to `previousSettings.imageFormat`, then to the default.
- **`propertyNamePosition`**: Validated against `['hide', 'inline', 'above']`. Same fallback chain.

The caller passes `this.lastRenderedSettings` as the fallback source, which stores the last successfully resolved settings.

## Render hash

The render hash is a 9-component string built from the **config-level** inputs that affect card DOM structure, computed by `computeRenderHashes()` in `change-detection.ts` (which also returns `settingsHash`, `propertySetHash`, and `settingsHashExcludingOrder`). If the hash is unchanged AND the entry set is unchanged AND cards are already rendered, the view skips re-rendering entirely.

### Hash components

| # | Component | What it detects |
|---|---|---|
| 1 | `settingsHash` | Any non-CSS-only setting change |
| 2 | `groupByProperty` | Group-by property change or enable/disable |
| 3 | `sortMethod` | Entry-level sort field/direction change |
| 4 | `groupOrderHash` | Group sort order change (group key sequence) |
| 5 | `styleSettingsHash` | Style Settings changes affecting rendering |
| 6 | `styleSettingsLayoutHash` | Style Settings values that change layout geometry or card DOM structure |
| 7 | `collapsedHash` | Group collapse/expand state |
| 8 | `isShuffled` flag | Shuffle toggle |
| 9 | `shuffledOrder` | Shuffle seed/sequence |

`visibleProperties` is folded into `settingsHash` rather than appended separately, as are `sortMethod` and `groupByProperty`.

### Entries are NOT in the hash

The hash carries **no entry data** — no paths, no mtimes. Entry churn (additions, removals, reorders, content edits) is detected exclusively by `detectEntryChanges()`, which the view calls on every update cycle regardless. Embedding a `path:mtime` segment duplicated that work: building the string cost an O(n) map + join over every entry on every cycle, and at 5,000 entries dominated the hash block entirely.

Two consequences worth knowing:

- **The early-return guard must test entry state itself** — the hash no longer implies it. See below.
- **The hash can never be the empty string.** It always contains `settingsHash` (minimally `{}`) plus five literal `\0\0` separators, so the eight `lastRenderHash = ''` invalidation sites across the views remain effective sentinels.

### `settingsHash` internals

Built from all settings EXCEPT `CSS_ONLY_SETTINGS_KEYS` and `RENDER_INERT_PLUGIN_KEYS`. Also includes `visibleProperties`, `sortMethod`, and `groupByProperty` for redundancy (these affect both hash and settings).

`_displayNameMap` is excluded as well. It names every property present in the view's notes, so hashing it made a property appearing on or vanishing from any note pass for a settings change, which restarted a deep scroll from the first batch. The labels a render actually prints ride in `propertyLabels` instead: `propertyLabelsKey()` reads each shown property's display name, plus the group-by property's, from the base's config, sorted so a pure reorder still reaches the reorder fast path. Only a rename moves it.

### `settingsHashExcludingOrder`

`settingsHash` without `visibleProperties`: the same filtered settings, `sortMethod`, `groupByProperty`, ordering key and `propertyLabels`, minus the property order. A pure reorder moves `settingsHash` but not this hash, which is how both views detect a reorder-only change. No setting is derived from property positions any more — `titleProperty` and `subtitleProperty` are stored property names — so nothing else needs leaving out.

### `styleSettingsHash`

Computed by `getStyleSettingsHash()` in `style-settings.ts`. Captures JS-readable Style Settings values that affect card rendering:

- Timestamp formatting (recent/older format toggles, datetime/date/time format strings)
- Property display (list separator, empty marker, hide-empty mode, tag hash prefix)
- Property display (hide-missing-properties mode)
- Slideshow (enabled, thumbnail scrubbing disabled, max images)
- Layout (compact breakpoint, title/subtitle overflow scroll body classes)
- Text preview content (keep headings, keep newlines, omit-first-line mode)

### `styleSettingsLayoutHash`

Computed by `getStyleSettingsLayoutHash()` in `style-settings.ts`, which regex-matches `document.body.className` against `LAYOUT_HASH_CLASS_PATTERN`. One setting qualifies:

- **File type indicator** (`dynamic-views-file-type-*`) — it decides whether a titleless card builds its promoted marker row at all, so a mode switch changes card DOM. It belongs here rather than in `getStyleSettingsHash()` because that hash gates the text preview cache wipe, and no card's extracted text changes with the mode.

**Adding new body-class toggles**: Any `class-toggle` that affects rendering (JS behavior, not just CSS) MUST be added to `getStyleSettingsHash()` via `hasBodyClass()`. The body class observer detects the `dynamic-views-*` class change but uses hash-based deduplication — if the hash doesn't change, `onStyleChange()` never fires and the re-render pipeline is never triggered.

## Dirty-checking: early-return guard

```
renderHash === lastRenderHash
  && pathsUnchanged && orderUnchanged && changedPaths.size === 0
  && card container has children
→ SKIP re-render
```

The three entry flags are collapsed into a local `entriesUnchanged`. `detectEntryChanges()` runs before the guard, so they are always available. `pathsUnchanged` and `orderUnchanged` are load-bearing here — before entries were removed from the hash, an addition or reorder changed the hash implicitly; now nothing else would catch it.

When skipped, the view still:
- Restores CSS grid column count (may be lost on tab switch)
- Restores scroll position
- Checks if viewport is underfilled (CSS-only change may have changed card heights)

## Content-change detection

The `lastMtimes` map (`Map<string, number>`) tracks `file.path → file.stat.mtime` from the last render. On each update cycle (`detectEntryChanges()` + `commitMtimes()` in `change-detection.ts`):

1. Compare current mtimes against stored values
2. Files with changed mtimes → `changedPaths` set
3. Insertion order matches `allEntries` order (Bases sort order) — used for `orderUnchanged` check

`detectEntryChanges()` decides presence, position and mtime in a **single pass** over `allEntries`. The positional check walks the `lastMtimes` key iterator in lockstep instead of materialising a key array — the map's insertion order is the previous render's entry order by construction.

`commitMtimes()` is **skipped** when `pathsUnchanged && orderUnchanged && changedPaths.size === 0`. Under those three conditions the rebuild would reproduce the map key for key in the same order, so the clear-and-refill is pure waste.

Two derived flags control the update path:

| Flag | Condition | Meaning |
|---|---|---|
| `pathsUnchanged` | Same set of file paths (any order) | No files added or removed |
| `orderUnchanged` | Same file paths in same positions | Sort order preserved |

## Update paths

### Full re-render

Triggered when settings changed, files were added/removed, or order changed. Clears all card DOM, rebuilds from scratch.

The pane returns to the top only when the card set changed or the view's own sort or grouping did (`orderingChanged`). A reorder the data alone caused, such as an edit lifting its note to the front of a modified-time sort, keeps the scroll position, as native Bases does. A delete keeps it too. In a grouped view, when the card set changed because the search box query changed — narrowing, widening or clearing alike — the render ends at the top of the group that was topmost before the change instead of the view top. That target falls back to the ordinary view-top reset when the group no longer has cards, or when `orderingChanged` is also true.

### Incremental content update (`updateCardsInPlace`)

**Conditions**: `changedPaths > 0` AND `!settingsChanged` AND `pathsUnchanged` AND `orderUnchanged`.

Surgically updates only the changed cards:
1. Invalidate cache entries for changed files only
2. Async-load fresh text/image content for changed files
3. Rebuild `CardData` for each changed file
4. If image changed → full card re-render (image layout affects card height)
5. If only text/properties changed → update title/subtitle/properties inline

### Property reorder (`updatePropertyOrder`)

**Conditions**: `settingsChanged` AND `propertySetUnchanged` AND `!settings.invertPropertyPairing` AND `pathsUnchanged` AND `changedPaths.size === 0` AND `settingsHashExcludingOrder` unchanged.

The `invertPropertyPairing` guard is necessary because pairing inversion is position-dependent — reordering properties changes which pairs get inverted, affecting card height.

Rebuilds `CardData` and updates DOM title/subtitle/properties without full re-render — card heights are invariant under property reorder (when pairing inversion is off).

## Style Settings reactivity

`setupStyleSettingsObserver()` in `style-settings.ts` watches two mutation sources:

1. **Body class mutations**: `MutationObserver` on `document.body` with `attributeFilter: ['class']`. Detects `class-toggle` and `class-select` changes (body classes prefixed with `dynamic-views-*`).
2. **Stylesheet mutations**: `MutationObserver` on `<head>`, filtered to the `#css-settings-manager` style element. Detects changes to any setting that writes a CSS variable — `variable-text`, `variable-number-slider` and `variable-themed-color` alike.

The **body class observer** uses hash-based deduplication: filters for `dynamic-views-*` class changes, then calls `clearStyleSettingsCache()` and compares `getStyleSettingsHash()` plus `getStyleSettingsLayoutHash()` against the previous pair. Only fires `onDataUpdated()` if JS-relevant values actually changed. Title and subtitle hyphenation (`TEXT_METRICS_CLASS_PATTERN`) sits in neither hash: a change to it fires `onMeasureOnlyChange` instead, which re-clips poster cards without a render.

The **stylesheet observer** snapshots every `--dynamic-views-*` declaration in the style element's text and fires `onDataUpdated()` only when that snapshot changes. Style Settings rewrites the whole element on every write of any plugin or theme, so a presence check would re-run the pipeline on unrelated writes. It watches `<head>` rather than the element because a popout's copy is replaced on every write.

**Popout safety**: Observers derive `MutationObserver` from `containerEl.ownerDocument.defaultView` so popout windows observe their own body, not the main window's.

## Invariants

- CSS-only settings NEVER trigger a full re-render — they're applied synchronously and excluded from the render hash.
- `queueMicrotask` delay between `onDataUpdated()` and `processDataUpdate()` is mandatory — `config.getOrder()` may return stale values without it.
- `lastMtimes` insertion order MUST match `allEntries` order for `orderUnchanged` to work — `detectEntryChanges()` now reads that order directly from the map's key iterator.
- The render hash carries NO entry data. Any new early-exit condition MUST consult `detectEntryChanges()` output, never the hash, to learn about entry churn.
- Stale config guards only protect `imageFormat` and `propertyNamePosition` — other enum settings are not known to produce stale callbacks.
- Body class observer hash deduplication prevents observer storms when Style Settings writes multiple class changes in rapid succession. The stylesheet observer deduplicates by diffing the Dynamic Views declarations in the stylesheet text.
