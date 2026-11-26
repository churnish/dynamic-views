---
title: Config reactivity
description: How config changes propagate from onDataUpdated through dirty-checking, render hash comparison, and the CSS fast-path to re-render decisions — covers all hash inputs (formula edits included), formula results that change with no edit, stale config guards, incremental update paths, plugin settings reactivity, and the rebuild of views a plugin reload leaves stale.
author: 🤖 Generated with Claude Code
updated: 2026-11-26
---
# Config reactivity

See also: [`odkb/electron-popout-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-popout-quirks.md)

The plugin's reactivity pipeline decides what to re-render when a config value, file content, or plugin setting changes. It separates instant CSS updates from expensive DOM rebuilds and uses a composite render hash to skip redundant work. Both Grid and Masonry views share the same pipeline structure — file paths below reference `grid-view.ts` but the Masonry equivalents are structurally identical. The pure computation steps (render hashes, entry mtime diffing, custom-class application, late-config rechecks) live in `change-detection.ts`; dispatch decisions stay in the views.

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
| `layout-change` workspace event | View moves to/from popout window |
| `PLUGIN_SETTINGS_CHANGE` event | Plugin settings tab save |
| `SETTINGS_TEMPLATE_CHANGE` event | A layout's saved default settings saved or reset, for views of that layout only |
| `foldAllGroups()` / `unfoldAllGroups()` | Manual group collapse toggle |

**Why `queueMicrotask`**: Obsidian may fire `onDataUpdated()` before `config.getOrder()` reflects the new property order. The microtask delay gives Obsidian time to finish updating config state. The early-return guard also schedules delayed re-checks at 100/250/500ms (`scheduleLateConfigRechecks()` in `change-detection.ts`) as a safety net for late config updates.

## CSS fast-path

`applyCssOnlySettings()` runs synchronously inside `onDataUpdated()`, before the microtask-deferred `processDataUpdate()`. This provides instant visual feedback for settings that only affect CSS custom properties.

**CSS-only settings** (`CSS_ONLY_SETTINGS_KEYS`, exported from `change-detection.ts`, built from `constants.ts`'s `NON_COLOR_CSS_ONLY_SETTINGS_KEYS`):

| Setting | CSS mechanism |
|---|---|
| `textPreviewLines` | `--dynamic-views-text-preview-lines` |
| `imageRatio` | `--dynamic-views-image-aspect-ratio` |
| `thumbnailSize` | `--dynamic-views-thumbnail-size` |
| `posterDisplayMode` | `.poster-mode-fade` / `.poster-mode-overlay` class toggle |
| `tint` | `.tint-dark` / `.tint-light` / `.tint-adapt` class toggle |
| `imageFit` | `.image-fit-crop` / `.image-fit-contain` class toggle |
| `subtitlePosition` | `.dynamic-views-subtitle-position-above` / `-below` class toggle, which flips flex `order` inside `.card-title-block` |
| `rightSidePropertyPosition` | `.dynamic-views-paired-property-left` / `-column` / `-right` class toggle, which re-lays out every pair. Both views diff it across `applyCssOnlySettings()` and run a gradient pass when it moved, since no render follows to re-read which rows overflow |

These are excluded from the settings hash so they don't trigger a full DOM rebuild.

`applyCssOnlySettings()` also handles `titleLines` (sets `--dynamic-views-title-lines` + `title-single-line` class), `subtitleLines` (sets `--dynamic-views-subtitle-lines` + `subtitle-scroll` class) and `posterInteractToShowDetails` (toggles `poster-static` class with clipping logic). These are NOT in `CSS_ONLY_SETTINGS_KEYS` — they remain in the render hash and trigger a full re-render too, but the CSS is applied eagerly for instant visual feedback.

## Settings reading: `readBasesSettings()`

Called from `processDataUpdate()`. Merges settings from multiple layers (highest priority first):

```
config.get(key)  →  templateOverrides  →  VIEW_DEFAULTS (+ layout's minimumColumns default)  →  pluginSettings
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
| 5 | `displayHash` | A change to a rendered display setting (`RENDERED_DISPLAY_KEYS`) |
| 6 | `formulasKey` | An edit to any of the base's formulas — see below |
| 7 | `collapsedHash` | Group collapse/expand state |
| 8 | `isShuffled` flag | Shuffle toggle |
| 9 | `shuffledOrder` | Shuffle seed/sequence |

`visibleProperties` is folded into `settingsHash` rather than appended separately, as are `sortMethod` and `groupByProperty`.

### Entries are NOT in the hash

The hash carries **no entry data** — no paths, no mtimes. Entry churn (additions, removals, reorders, content edits) is detected exclusively by `detectEntryChanges()`, which the view calls on every update cycle regardless. Embedding a `path:mtime` segment duplicated that work: building the string cost an O(n) map + join over every entry on every cycle, and at 5,000 entries dominated the hash block entirely.

Two consequences worth knowing:

- **The early-return guard must test entry state itself** — the hash no longer implies it. See below.
- **The hash can never be the empty string.** It always contains `settingsHash` (minimally `{}`) plus six literal `\0\0` separators, so the eight `lastRenderHash = ''` invalidation sites across the views remain effective sentinels.

### `settingsHash` internals

Built from all settings EXCEPT `CSS_ONLY_SETTINGS_KEYS`, `RENDER_INERT_PLUGIN_KEYS`, and every `DisplaySettings` key — both the CSS-only ones and the rendered ones, the latter reaching `renderHash` through `displayHash` instead. Also includes `visibleProperties`, `sortMethod`, and `groupByProperty` for redundancy (these affect both hash and settings).

`_displayNameMap` is excluded as well. It names every property present in the view's notes, so hashing it made a property appearing on or vanishing from any note pass for a settings change, which restarted a deep scroll from the first batch. The labels a render actually prints ride in `propertyLabels` instead: `propertyLabelsKey()` reads each shown property's display name, plus the group-by property's, from the base's config, sorted so a pure reorder still reaches the reorder fast path. Only a rename moves it.

### `settingsHashExcludingOrder`

`settingsHash` without `visibleProperties`: the same filtered settings, `sortMethod`, `groupByProperty`, ordering key and `propertyLabels`, minus the property order. A pure reorder moves `settingsHash` but not this hash, which is how both views detect a reorder-only change. No setting is derived from property positions any more — `titleProperty` and `subtitleProperty` are stored property names — so nothing else needs leaving out.

### `displayHash`

`JSON.stringify(Array.from(RENDERED_DISPLAY_KEYS, (key) => settings[key]))` — a JSON array of the current value of every key in `RENDERED_DISPLAY_KEYS` (`change-detection.ts`), in that set's iteration order. These are the `DisplaySettings` keys a render actually reads — title/subtitle overflow scroll, text preview extraction (omit-first-line mode, preserve headings, preserve line breaks), timestamp formatting, property display (list separator, empty marker, hide-missing/hide-empty modes, tag hash prefix), compact breakpoint, image viewer disabled, poster/cover bar trimming, thumbnail/cover navigation disabling, cover navigation mode, and the embed scroll fade toggle. A change to any of them moves `displayHash`, and therefore `renderHash`, forcing a full re-render — but never `settingsHash`, so it skips the settings-changed branch that would otherwise drop every image outcome and, in a view scrolled past its first batch, reset `virtualItemCount` and `scrollTop` to 0.

The remaining `DisplaySettings` keys (`CSS_ONLY_PLUGIN_KEYS` — every key not in `RENDERED_DISPLAY_KEYS`) reach no hash at all: `display-styles.ts` writes them straight onto the page as body classes, and no card DOM depends on them.

**Adding a new display setting that affects rendering**: add its key to `RENDERED_DISPLAY_KEYS` (`change-detection.ts`). A key left off it, when it changes JS-relevant rendering behavior rather than pure CSS, will change the page's classes but never move `renderHash` — the change is silently swallowed until something else forces a re-render.

### `formulasKey`

`formulaDefinitionsKey()` (`change-detection.ts`), read through `CardViewShared.formulasKey()`: every formula's name and source text from `config.query.formulas`, sorted so reordering formulas in the file moves nothing. See `odkb/undocumented-obsidian-apis.md` ("Formula definitions") for the API.

A formula edit is invisible to everything else in the pipeline:

- **No mtime moves**: Bases hands the view new `entry.getValue('formula.x')` results, but no note changed, so `detectEntryChanges()` reports nothing and the early return would keep the old cards.
- **No setting moves**: the formula lives in the base's `formulas` block, outside any view's config.

What a change of the key does:

- **Full render, scroll kept**: it moves `renderHash` only. Keeping it out of `settingsHash` keeps the batch and the scroll position, which the settings-changed branch would reset; the config-change anchor restores the reading position as for any other full render.
- **Never in place**: both views compare it against `renderState.lastFormulasKey` (`formulasChanged`) and refuse `updateCardsInPlace()` and `updatePropertyOrder()` while it moved. A formula edit landing together with a note edit would otherwise take the in-place path and redraw only the edited note.
- **Content caches dropped**: `contentCache.textPreviews` and `.images` are keyed by file, and a formula-backed text preview or image property cached its old result there. A formula change drops both, as a settings change does, but leaves `virtualItemCount` and `scrollTop` alone.

### Formula results that change with no edit

A formula reading `now()`, `today()` or `this` changes its result with no edit to the formula and no note's mtime moving, so neither `formulasKey` nor `detectEntryChanges()` sees it. Native views redraw from the current entries on every update; the card views match that with `detectFormulaResultChanges()` (`change-detection.ts`), run through `CardViewShared.addFormulaResultChanges()` before the early-return guard whenever `formulasChanged` is false.

- **Why entry identity is the signal**: Bases caches each formula's result on the entry object, and builds new entry objects only when it re-runs the query — a filter edit, or the current file changing for `this`, which an unpinned standalone base does on every file open — or when the note itself changes. An unchanged entry object cannot have changed results, so it is skipped without evaluating anything.
- **What is compared**: for each loaded card (`virtualItems`) whose entry Bases replaced, every formula of the base, between the entry the card was drawn from and the new one, with `Value.equals()`, which compares lists, objects, dates and links deeply.
- **What a difference does**: the path joins `changedPaths` and the file's text preview and image caches are dropped, so the card redraws through `updateCardsInPlace()` like a note edit — scroll and batch kept, and only cards whose results differ redrawn. A re-run that changes no result redraws nothing.
- **Cards past the window**: not compared. They are built from the current entry when a batch reaches them.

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

Triggered when settings changed, a formula changed, files were added/removed, or order changed. Clears all card DOM, rebuilds from scratch.

A re-render over cards already drawn skips the image fade-in (`skipImageFadeForRedraw()`), so pictures already on screen stay visible through the rebuild — see [image-loading.md](image-loading.md#handleimageload).

The pane returns to the top only when the user changed what the view shows:

- **Sort or grouping**: `orderingChanged`.
- **The card set, through the query**: a search box change (`consumeSearchChange()`), or a filter edit or view switch (`consumeQueryScopeChange()`, keyed on the config object and both filter trees).

A change the notes alone made — a note created, deleted, edited into or out of the filters, or edited so the sort moves it, or a `this` filter following the open note — never goes to the top. Native Bases views keep only the pixel position there (their `onDataUpdated()` re-applies the previous scroll fraction), so a note landing above the visible cards shifts them down a slot. The card views go further and keep the cards on screen in place:

- **Anchored on a card the change left in place**: the same `configChangeAnchor` a config change uses is captured, but `getScrollAnchor()` skips the cards the update moved (`findMovedPaths()`: every surviving card outside the longest run that kept its previous relative order), so it lands on the topmost card that stays put. The render restores that card to its old offset from the pane top, with `scrollTop` absorbing the difference.
- **Moved, not changed**: skipping `changedPaths` instead fails whenever every card changes. A formula reading `this` does that on each `file-open` and on each rename of the open note — typing a new note's first line renames it once per keystroke under an auto-rename plugin — so no card was left to anchor on and the render fell back to the pixel position, which put a note landing above the pane 35 rows off in Grid.
- **Why not the pixel position**: a full render rebuilds the rows above at new heights. Measured in Grid before this anchor: an edit lifting a note from below the pane to the front of a modified-time sort kept `scrollTop` but landed 30 cards (6 rows) earlier.
- **Measured with it**: a note created above the pane, a note moving from below the pane to the front, and the top card itself moving to the front each kept the anchored card at its offset in both layouts (Grid 3000 → 3376 and 3000 → 3426, Masonry within 25px). In Grid the anchored card can move a column sideways, since every later card shifts a slot.
- **Keyboard delete**: keeps its own successor-focus restore (`deleteRenderPending`), and any delete skips the batch reset through `takeDeletionOnlyChange()`.

### Incremental content update (`updateCardsInPlace`)

**Conditions**: `changedPaths > 0` AND `!settingsChanged` AND `!formulasChanged` AND `pathsUnchanged` AND `orderUnchanged`.

Surgically updates only the changed cards:
1. Invalidate cache entries for changed files only
2. Async-load fresh text/image content for the changed files that have a card in the loaded window (`virtualItems`, mounted or not). A changed file past the window has nothing cached in the view any more, so it loads fresh when a batch reaches it
3. Rebuild `CardData` for each changed file in the window; an unmounted card keeps it for its next mount
4. If image changed → full card re-render (image layout affects card height)
5. If only text/properties changed → update title/subtitle/properties inline

### Property reorder (`updatePropertyOrder`)

**Conditions**: `settingsChanged` AND `propertySetUnchanged` AND `!settings.invertPropertyPairing` AND `pathsUnchanged` AND `changedPaths.size === 0` AND `!formulasChanged` AND `settingsHashExcludingOrder` unchanged.

The `invertPropertyPairing` guard is necessary because pairing inversion is position-dependent — reordering properties changes which pairs get inverted, affecting card height.

Rebuilds `CardData` and updates DOM title/subtitle/properties without full re-render — card heights are invariant under property reorder (when pairing inversion is off).

## Plugin settings reactivity

Display settings (a typed `DisplaySettings` slice of `PluginSettings` — see `types.ts`) reach the page and card rendering through two listeners on the same `PLUGIN_SETTINGS_CHANGE` workspace event, which `PersistenceManager.setPluginSettings()` fires after every sparse save. There are no `MutationObserver`s in this path — the plugin writes its own settings directly, through an event it controls, so there is nothing to observe for out-of-band DOM changes.

1. **Page-level (`main.ts`)**: registers its `PLUGIN_SETTINGS_CHANGE` listener before any Bases view type is registered, so `Events.trigger`'s registration-order dispatch (1.14.2 `app.js`) always calls it before a view's own listener — a view's synchronous re-clip would otherwise measure the previous styles. On load and on every change, it calls `applyDisplayStyles()` (`display-styles.ts`) against every open document (main window and popouts) — never just the main window, because Obsidian mirrors main-body classes and inline styles into popouts only at the next microtask, which would leave an already-open popout measuring stale styles for one task.
2. **Render-level (`card-view-shared.ts`)**: `bindPluginSettingsListener()`, registered once per view from each constructor, reacts to the same event:
   - Every changed key in `RENDER_INERT_PLUGIN_KEYS` (`allChangesRenderInert()`) → returns early, once the swipe-prevention and full-screen mount/unmount sync above it have run.
   - A key in `RENDERED_DISPLAY_KEYS` (`anyChangeIsRenderedDisplay()`) → drops the cached text previews (`contentCache.textPreviews`), since a rendered display key moves `renderHash` via `displayHash` alone, never `settingsHash`, which is what the cache wipe normally rides on.
   - A key in `CSS_ONLY_PLUGIN_KEYS` (`anyChangeIsCssOnly()`) → `remeasureTextMetrics()` (re-clamps text previews, then re-clips poster cards), since the page-level listener above has already written the new styles and no render will follow to pick up the moved metrics.
   - `onDataUpdated()` runs unconditionally afterward — even for a CSS-only change, since that is what runs Masonry's underfill check (its scroll resize observer ignores height decreases).

### Template changes

A color setting on Property paints the cards its property leaves uncolored with the preset the layout's saved default settings give it (see [view-configuration.md](../patterns/view-configuration.md#colour-settings)), read live from `getSettingsTemplate(viewKind)` by both `applyCssOnlySettings()` and `applyViewContainerStyles()`. Nothing else re-runs either when a template changes, so `PersistenceManager` fires `SETTINGS_TEMPLATE_CHANGE` after every save: `setSettingsTemplate()` with its kind, `clearSettingsTemplates()` once per kind. `bindPluginSettingsListener()` also registers a listener for it that calls `onDataUpdated()` when the kind is the view's own. The CSS fast path is what re-applies the classes; the full `onDataUpdated()` runs anyway, for parity with the settings listener, since a hidden view replays a full render on reveal and template saves are rare. An initialized view reads no other template value, so its render hash does not move and no re-render follows.

`bindFontChangeRemeasure()` is unrelated to `PLUGIN_SETTINGS_CHANGE` — it listens for the workspace's own `css-change` event (font and theme changes) unfiltered, and re-clips posters on every firing. Another plugin's or a theme's own option change is still capable of firing `css-change`, which this listener still reacts to.

## Plugin reload rebuilds stale views

An in-place reload of the plugin — an update, its settings toggle, the CLI's `plugin:reload`, Restricted mode, a hot-reload plugin — re-evaluates `main.js` but leaves every open Bases view running the previous module's code, since nothing in Obsidian rebuilds a Bases view. See `odkb/obsidian-api-quirks.md` ("A plugin reload leaves its open Bases views running") for why, and for every trigger.

`rebuildStaleCardViews()` in `src/bases/stale-views.ts` replaces those views with ones the current module builds:

- **When**: on the first `app.plugins` `changed` after the module loads, subscribed from `onload` only when the workspace layout is already ready. At a normal app start community plugins load before the layout exists, so no card view can predate the module, and the walk is skipped. Not inside `onload` itself: Obsidian inserts the plugin's stylesheet only after `onload` resolves, and a view rebuilt before that renders unstyled — see the stylesheet timeline in `odkb/obsidian-api-quirks.md`.
- **Which views**: a walk down `_children` from every leaf's view, plus each canvas node's `child`, which a canvas's embeds hang off instead — see "Finding every controller" in `odkb/undocumented-obsidian-apis.md`. It collects every controller before changing any. A controller is stale when its view points back at it through `queryController`, has a Grid or Masonry type, and is not an instance of the current module's `CardViewShared`. Hidden controllers count: one behind Reading view is just as stale.
- **The swap**: `removeChild(view)`, `view = null`, `viewContainerEl.empty()`, `update()` — the order Obsidian's own `selectView` uses, since `update()` builds a view only when the live one's type differs. Each step is guarded on its own, because `removeChild` runs the unloaded module's code, and one controller's failure must not strand the rest.
- **Unknown view type**: the same walk heals a controller stuck on Bases' "Unknown view type" error for a Grid or Masonry config (`error === 'view'` with no view), left by a base opened while the plugin was not registered. `clearError()`, then `update()`.

**Rebuilt views start at the top, by decision.** The swap carries no scroll position over. The stale view's scroll drifts while the stylesheet is gone — measured 1400px, then 3669px unstyled, then 1836px once restored — and Obsidian detaches the stylesheet before any of a plugin's own unload code runs, so a position read at unload or at the rebuild would restore the drift. Keeping the user's place was judged not worth a snapshot taken before the disable. Measured: a Masonry view at 1380px and a Grid at 1400px both came back at 0.

**A hidden view is rebuilt empty.** Bases feeds a view behind Reading view no data at all, so its rebuilt instance has `data` unset and renders nothing — Bases withholding data, not the plugin's `pendingHiddenRender` deferral, which stays false. Switching the note to Live Preview renders it.

## Invariants

- CSS-only settings NEVER trigger a full re-render — they're applied synchronously and excluded from the render hash.
- `queueMicrotask` delay between `onDataUpdated()` and `processDataUpdate()` is mandatory — `config.getOrder()` may return stale values without it.
- `lastMtimes` insertion order MUST match `allEntries` order for `orderUnchanged` to work — `detectEntryChanges()` now reads that order directly from the map's key iterator.
- The render hash carries NO entry data. Any new early-exit condition MUST consult `detectEntryChanges()` output, never the hash, to learn about entry churn.
- A formula edit reaches `renderHash` through `formulasKey` only, never `settingsHash`, and drops the content caches without resetting the batch or scroll.
- A formula result that changes with no edit reaches the cards through `changedPaths`, never a hash — and only from an entry object Bases replaced, since results are cached per entry.
- Stale config guards only protect `imageFormat` and `propertyNamePosition` — other enum settings are not known to produce stale callbacks.
- A rendered display key change reaches `renderHash` through `displayHash` only, never `settingsHash` — routing it through `settingsHash` instead would drop every image outcome and, in a view scrolled past its first batch, reset `virtualItemCount` and `scrollTop` to 0.
- `main.ts`'s `PLUGIN_SETTINGS_CHANGE` listener MUST be registered before `registerBasesView()` — registration order is dispatch order, and a view's own listener must never run against stale styles.
