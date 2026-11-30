---
title: Settings resolution pipeline
description: Three-layer merge of defaults, templates, and per-view config into resolved settings. Covers sparse storage, type coercion, stale guards, the template toggle's cooldown, and the new-view gate — including why it needs a marker and why replacing one is hazardous.
author: 🤖 Generated with Claude Code
updated: 2026-11-28
---
# Settings resolution pipeline

See also: [`odkb/obsidian-api-quirks.md`](https://github.com/churnish/odkb/blob/main/obsidian-api-quirks.md)

The settings resolution pipeline merges static defaults, template overrides, and per-view config into fully resolved settings objects for Bases. Covers the three-layer resolution chain, sparse storage pattern, order-set blanking of property settings, stale config guards, type coercion, the template system, and the one-shot new-view gate. For the user-facing setting keys, defaults, ranges, and programmatic API, see [view-configuration.md](../patterns/view-configuration.md).

## Files

| File                            | Role                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/constants.ts`              | Static defaults (`VIEW_DEFAULTS`, `PLUGIN_SETTINGS`); `getMinimumColumnsDefault()`, the kind's `minimumColumns` default (Masonry `2`, Grid `1`) and its single source of truth; `effectiveViewDefaults()`, which layers that default on top; the other `minimumColumns` helpers (`carriedMinimumColumnsKind()`, `toMinimumColumnsYaml()`, `fromMinimumColumnsYaml()`) |
| `src/types.ts`                  | `ViewDefaults`, `PluginSettings`, `ResolvedSettings`                                                          |
| `src/persistence.ts`            | `PersistenceManager` — sparse storage, sanitization, template CRUD                                      |
| `src/core/settings-schema.ts` | `readBasesSettings()`, `extractBasesTemplate()`, `getBasesViewOptions()` schema builder                            |
| `src/core/view-validation.ts` | `VALID_VIEW_VALUES`, `VIEW_DEFAULTS_TYPES` — shared validation constants for YAML cleanup, template cleanup, and runtime enum validation |
| `src/bases/base-file.ts`        | `isUninitializedViewRecord()` / `isUninitializedViewConfig()` — the single new-view predicate, and the `.base` file lookup its fileless guard reads; `newViewOverridesFor()` — the overrides an uninitialized view renders with, shared by the settings menu and the render path |
| `src/bases/view-config-repair.ts` | `planViewConfigRepair()` — pure repair-patch computation: retired-marker mapping, template gap-fill, title seeding, `minimumColumns` carry-over, retired-key/type/enum/sparse cleanup, `embeddedHeight` normalization; the `RETIRED_VIEW_KEYS` denylist |
| `src/bases/view-context.ts`     | `recordConfigKind()` / `lastRenderedKind()` — the layout a config last rendered as, read to carry `minimumColumns` across a layout switch |
| `src/bases/card-view-shared.ts` | `repairConfig()` — applies the repair patch to a config object, once per config, on its first visible render; `readCurrentSettings()` — the render path's settings read |

## Core data structures

### PluginSettings (`src/types.ts`)

Plugin-level settings from the settings tab. Not per-view.

| Field                       | Type                                              | Purpose                               |
| --------------------------- | ------------------------------------------------- | ------------------------------------- |
| `matchTimestampToSortOrder` | `boolean`                                         | Switch timestamp rows to the sort     |
| `createdTimeProperty`       | `string`                                          | Property name for created time        |
| `modifiedTimeProperty`      | `string`                                          | Property name for modified time       |
| `openFilesFromTitle`        | `boolean`                                         | Title, rather than card, opens files  |
| `disableSidebarSwipe`       | `boolean`                                         | Prevent sidebar swipe on mobile       |
| `revealInNotebookNavigator` | `'disable' \| 'files-folders' \| 'tags' \| 'all'` | Notebook Navigator integration        |
| `showYouTubeThumbnails`     | `boolean`                                         | Fetch YouTube thumbnails              |
| `showCardLinkImages`        | `boolean`                                         | Fetch card link cover images          |
| `folderCommands`            | `boolean`                                         | Show folder commands in context menus |
| `fullScreen`                | `boolean`                                         | Hide interface on scroll (phone)      |
| `openRandomFileInNewTab`    | `boolean`                                         | Open random file in new tab           |

**Not in this table**: `omitFirstLineInTextPreview` is a `DisplaySettings` field, inherited via `PluginSettings extends DisplaySettings` — the table above lists only `PluginSettings`' own added fields, not the 17 inherited `DisplaySettings` ones (configured in the plugin's settings tab; see `types.ts`, `constants.ts`).

### ViewDefaults (`src/types.ts`)

Per-view visual settings. 62 fields covering card size, title, text preview, properties, image, card appearance, and layout.

| Field                     | Type                            | Default         | Notes                                                                               |
| ------------------------- | ------------------------------- | --------------- | ----------------------------------------------------------------------------------- |
| `cardSize`                | `number`                        | `300`           | Card width in pixels                                                                |
| `titleProperty`           | `string`                        | `''`            | Blanked when absent from `getOrder()`. Seeded `file.name` on an uninitialized view whose key is absent |
| `subtitleProperty`        | `string`                        | `''`            | Blanked when absent from `getOrder()`, and whenever `titleProperty` is empty        |
| `propertyNames`           | `'hide' \| 'inline' \| 'above'` | `'inline'`      | Has stale config guard                                                              |
| `minimumColumns`          | `1 \| 2`                        | `1`             | Masonry default is `2` (view-type-specific, via `effectiveViewDefaults()`)          |
| `imageFormat`             | enum                            | `'thumbnail'`   | Has stale config guard                                                              |
| `titleColor`              | enum                            | `'normal'`      | Preset class on `.dynamic-views`; CSS-only                                          |
| `subtitleColor`           | enum                            | `'faint'`       | CSS-only                                                                            |
| `textPreviewColor`        | enum                            | `'muted'`       | CSS-only                                                                            |
| `propertyNameColor`       | enum                            | `'faint'`       | CSS-only                                                                            |
| `propertyValueColor`      | enum                            | `'muted'`       | CSS-only. Replaced the with-names/without-names split                               |
| `cardBackgroundColor`     | enum                            | `'flat'`        | CSS-only                                                                            |
| `cardBorderColor`         | enum                            | `'faint'`       | CSS-only                                                                            |
| `cardShadowDepth`         | enum                            | `'none'`        | CSS-only                                                                            |
| `showShadowOnHoverOnly`   | `boolean`                       | `false`         | CSS-only: toggles `dynamic-views-card-shadow-hover-only` on the container             |
| `cardShadowColor`         | enum                            | `'default'`     | CSS-only                                                                            |
| `viewBackgroundColor`     | enum                            | `'default'`     | Preset class on `.bases-view`, not the container; CSS-only                          |
| Custom colors (×10)       | `string`                        | `''`            | The `CustomColorSettingKey` keys (`titleCustomColor`, `customBorderColor` and the rest). Free-form CSS color, written inline as `--dynamic-views-{stem}-custom`; CSS-only    |
| `embeddedHeight`          | `number`                        | `800`           | Text field, no ceiling; `800` matches Obsidian's cap on embedded search queries, and `0`, stored as a blank field, means no cap. Written as `--dynamic-views-embedded-height-setting` on `.bases-view`, which a snippet's `--dynamic-views-embedded-height` overrides. NOT CSS-only — resizes the pane, so it takes the render path |

### Resolved types

| Type                    | Definition                                                                       | Used by                     |
| ----------------------- | -------------------------------------------------------------------------------- | --------------------------- |
| `ResolvedSettings` | `PluginSettings & ViewDefaults` + `_displayNameMap?` | Bases rendering pipeline    |

### PluginData (`src/types.ts`)

Top-level persisted structure.

| Field            | Type                                                          | Purpose                                      |
| ---------------- | ------------------------------------------------------------- | -------------------------------------------- |
| `pluginSettings` | `Partial<PluginSettings>`                                     | Sparse plugin-level settings                 |
| `templates`      | `Partial<Record<'grid' \| 'masonry', SettingsTemplate>>`      | Settings snapshots stamped into a view when it is initialized |

`data.json` holds settings only. Group fold state is per-device and lives in localStorage — see [group-fold-store.ts](../../src/core/group-fold-store.ts) and write path 6 in [write-path-safety.md](write-path-safety.md).

## Resolution chains

### Bases path

`readBasesSettings(config, pluginSettings, viewType, { previousSettings, templateOverrides })` in [settings-schema.ts](../../src/core/settings-schema.ts). Called on every `onDataUpdated()`, through `readCurrentSettings()`.

```
1. VIEW_DEFAULTS                      (static)
2. getMinimumColumnsDefault(viewType) (view-type-specific: masonry=2, grid=1)
3. templateOverrides                  (title seed + saved template, uninitialized views only)
   ─── merged into `defaults` ───
4. config.get(key)                    (per-view Bases YAML values override defaults)
5. pluginSettings                     (spread into final object alongside view settings)
```

Precedence (highest wins): `config.get()` -> `templateOverrides` -> the kind's `minimumColumns` default -> `VIEW_DEFAULTS`. Plugin-level fields come from `pluginSettings` without overlap (different key sets). Both options are optional: `previousSettings` is the stale config fallback (see [Stale config guards](#stale-config-guards)), and `templateOverrides` comes from `newViewOverridesFor()`.

Return type: `ResolvedSettings`.

### Schema defaults path

`getBasesViewOptions()` in [settings-schema.ts](../../src/core/settings-schema.ts). Called when the **settings panel is opened**, NOT on view creation or file open. Populates dropdown defaults and option lists.

```
1. VIEW_DEFAULTS                               (static)
2. getMinimumColumnsDefault(viewType)          (view-type-specific: masonry=2, grid=1)
3. carried minimumColumns                      (the layout just left's default, while nothing is stored)
4. newViewOverridesFor() (if uninitialized)    (title seed, then template; Object.assign onto merged defaults)
```

New view detection: `!config || isUninitializedViewConfig(config)`. `repairConfig()` writes `newView: false` the first time it initializes a view, so any other value — absent or `true` — means the view has never been initialized. A missing config is Obsidian asking for plain schema defaults, which takes the new-view answer.

Steps 1–2 here and in the Bases path above are the same `effectiveViewDefaults(viewType)` helper in `constants.ts` — `{ ...VIEW_DEFAULTS, minimumColumns: getMinimumColumnsDefault(viewType) }` — which `extractBasesTemplate()` also compares against, so the three cannot drift apart. Step 3 has no counterpart in the Bases path: by the time the view renders, `repairConfig()` has written the carried value into the config — see [Type coercion: minimumColumns](#type-coercion-minimumcolumns).

## Resolution algorithm

`readBasesSettings()` is the single entry point for resolving per-view settings — it has exactly one caller in the codebase. That caller is `CardViewShared.readCurrentSettings()`, the render path's own way to read settings: it calls `readBasesSettings()`, then normalizes property names and de-duplicates the three text roles (`claimTextRoles()`), both before the result is used. `readBasesSettings()` itself runs on every `onDataUpdated()` call, by way of that wrapper (see [config-reactivity.md](config-reactivity.md) for the full trigger pipeline).

### Merge sequence

```
 ┌─────────────────────────────────────────────────────────────┐
 │  readBasesSettings()                                        │
 │  1. Build defaults object                                   │
 │     { ...effectiveViewDefaults(viewType),                   │
 │       ...templateOverrides }                                │
 │                                                             │
 │  2. For each ViewDefaults key:                              │
 │     value = config.get(key) ?? defaults[key]                │
 │     (type-checked: getString, getBool, getNumber,           │
 │      or getValidEnum with stale config fallback)            │
 │                                                             │
 │  3. Filter hidden properties against getOrder()             │
 │     (titleProperty / subtitleProperty /                     │
 │      textPreviewProperty cleared if not in the visible      │
 │      order set; imageProperty / iconProperty /              │
 │      urlProperty reduced to their first name, not cleared)  │
 │                                                             │
 │  4. Blank subtitleProperty when titleProperty is empty      │
 │     (after step 3, so a hidden title takes its subtitle)    │
 │                                                             │
 │  5. Merge: { ...pluginSettings, ...viewSettings }           │
 │                                                             │
 │  readCurrentSettings(), on that result                      │
 │  6. Normalize property names (toBasesPropertyId)            │
 │                                                             │
 │  7. De-duplicate the three text roles, in the precedence    │
 │     title → subtitle → textPreview                          │
 │     (a later role holding a claimed id resolves to '')      │
 │     → returns ResolvedSettings                              │
 └─────────────────────────────────────────────────────────────┘
```

### Type-safe config getters

`createConfigGetters(config)` returns three functions that read from `config.get()` with type validation and fallback to defaults:

| Getter | Accepts | Fallback rule |
|---|---|---|
| `getString(key, fallback)` | `string` (including `""`) | Non-string or `undefined`/`null` → fallback |
| `getBool(key, fallback)` | `boolean` | Non-boolean → fallback |
| `getNumber(key, fallback)` | `number` (finite only) | Non-number or `NaN`/`Infinity` → fallback |

Enum fields (`imageFormat`, `propertyNames`, `showFileImages`, etc.) use `getValidEnum()` instead. It validates against `VALID_VIEW_VALUES` and optionally falls back to `previousSettings` before the default — this is the stale config guard mechanism.

### When each layer is consulted

| Layer | First render | Subsequent renders | New view | Existing view |
|---|---|---|---|---|
| `VIEW_DEFAULTS` | Always | Always | Always | Always |
| `templateOverrides` | Only if uninitialized | Never | Merged into defaults | Skipped |
| `config.get()` | Always (returns `undefined` for every key the YAML does not carry) | Always (authoritative) | Reads template-injected values, or nothing | Reads user-set values |
| `pluginSettings` | Always (separate key namespace) | Always | Always | Always |
| `previousSettings` | Not available (no prior render) | Stale enum fallback only | Not available | From `staleConfigFallback()` — the last rendered settings, only when they were resolved for this same config |

On first render of a **new view**, the `.base` YAML carries only what the user set — Obsidian does not seed schema defaults into it (see [Obsidian does not pre-populate schema defaults](#obsidian-does-not-pre-populate-schema-defaults)). `repairConfig()` applies the repair patch — including template gap-fill — to the live config via `config.set()` before settings are read, so `config.get()` already returns the template-injected values directly. `templateOverrides` in `readBasesSettings()` is now normally a no-op for a `.base`-backed view: it matters only for a config `repairConfig()` has not reached yet — a group expansion that runs between a config swap and the next full update, for instance. A ` ```base ` code block never reaches this fallback either: it is fileless, so `isUninitializedViewConfig()` always reads it as already initialized, and `newViewOverridesFor()` returns no overrides for it.

On first render of an **existing view** (app restart), `config.get()` returns the user's saved YAML values directly. No template overrides are applied — the view is not uninitialized, because it already carries `newView: false`.

## Config repair lifecycle

`planViewConfigRepair()` in [view-config-repair.ts](../../src/bases/view-config-repair.ts) is the pure function that computes what a view's config needs; `CardViewShared.repairConfig()` in [card-view-shared.ts](../../src/bases/card-view-shared.ts) applies the result. Together they replace the old file-wide YAML cleanup pass: repair now runs against one config object at a time, through `config.set()`, and never reads or writes the `.base` file's text directly.

### When it runs

Grid and Masonry both call `repairConfig()` from `processDataUpdate()`, immediately after the hidden-pane bail and before settings are read. The gate is the view's `repairedConfig` field — the config object the last run handled, recorded before planning. A render whose config is that same object skips the pass. A config with no backing `.base` file — a ` ```base ` code block — is skipped outright: any `config.set()` there rewrites the host note's code block text on a 100ms debounce, an automatic write to a note.

The gate is **per config object, not per file or per view name**. Consequences:

| Situation | Behavior |
|---|---|
| Same config re-renders | Skipped — it is already the view's `repairedConfig` |
| A sibling view in the same `.base` that has never rendered | Repaired on its own first visible render, not when another view in the file renders — the two views hold different config objects |
| A config swapped out from under a view (e.g., an outside file reload) | The new config object has never been repaired, so the pass runs again for it, independently of what the previous config held |

Re-running the pass on an already-initialized config is harmless regardless of the gate: the uninitialized-branch logic re-checks `newView` every time, so seeding and gap-fill are self-guarding, not merely gate-dependent.

A standalone tab and a visible embed of the same file can each hold a different config object and run their own repair pass independently; see [write-path-safety.md](write-path-safety.md) (write path 1) for the measured concurrency numbers.

### What it does (in order)

1. **Read the current record**: `readViewConfigRecord(config)` calls `config.getAll?.()` — undocumented, but present in Obsidian 1.14.2, and the plugin's minimum app version is 1.14.0. There is no `config.get()` fallback: when `getAll()` is unavailable the function returns `undefined`, and `repairConfig()` skips the repair outright rather than reconstructing the record key by key.
2. **`planViewConfigRepair(record, viewKind, template, previousKind)`** runs, purely, against a clone of that record (`previousKind` is `lastRenderedKind(config)`):
   - **Retired marker mapping**: a view still carrying the retired `id` field, or `_dynamic-views-initialized: true`, is mapped to `newView: false` — transitional, and deletable once views written before `newView` have been opened by a build that persists the stamp (see [Retired marker mapping](#retired-marker-mapping-planviewconfigrepair)).
   - **Uninitialized branch** (`isUninitializedViewRecord()` reads the record as not yet initialized): gap-fills the template's keys the record does not already carry, seeds `titleProperty: file.name` when that key is absent, and marks `newView: false`. A template's numeric `minimumColumns` goes in as is; the `minimumColumns` rule below rewrites it to `'one'`/`'two'`. A duplicated view carries `newView: false` forward with the rest of its copied record, so it keeps the settings it was duplicated from instead of being re-detected as new.
   - **Title seeding** tests key **presence, not value** — it fills `titleProperty` only when the key is absent from the record entirely, so a template naming a title still wins by having filled the key first during gap-fill. This is where clearing a property picker now matters: `config.set(key, undefined)` assigns `undefined` rather than deleting the key, so a record read via `config.getAll()` sees the key as present, just `undefined` — which blocks both the template's value and the title seed. The old file-based pass read a cleared key as absent instead, because YAML serialization drops an `undefined` value on the way to disk. The user's clear now beats the template.
   - **`minimumColumns` carry-over**: when the record stores no `minimumColumns` and `previousKind` names the other layout, the record gets that layout's default — the value the view was showing before the switch (see [Type coercion: minimumColumns](#type-coercion-minimumcolumns)).
   - **`repairViewSettingsRecord()`** (`store: 'yaml'`) deletes only this plugin's own `RETIRED_VIEW_KEYS` — never a broader allowlist — so no key outside `VIEW_DEFAULTS` is ever touched: Obsidian's own layout settings and other plugins' Bases view keys survive a switch to Grid or Masonry and back. Then it settles `minimumColumns` by its own rule, deletes wrong-typed values, resets invalid enums to `VIEW_DEFAULTS[key]`, drops `VIEW_DEFAULTS`-equal keys with the exemptions listed under [Legacy YAML cleanup](#legacy-yaml-cleanup-planviewconfigrepair), and normalizes `embeddedHeight` (the `normalizeEmbeddedHeight` option): a cap becomes the whole pixel count the text field can show, a default-equal one is dropped like any other key, and no cap becomes a blank field rather than being deleted, since a deleted key reads as the `800` default again. A string is exempt from the type check on this side only, because the text control writes one; a hand-edited `null` or list is still deleted, and `readBasesSettings()` reads it as absent.
   - Returns a `Map<string, unknown>` diff against the original record: a changed or added key maps to its new value, a removed key maps to `null`, and a key that would have been removed but was already `undefined` is skipped.
3. **`repairConfig()`** applies that diff to the live config with `config.set(key, value)` per entry, in patch order, persisting it through the owning instance's own save (see `odkb/obsidian-api-quirks.md` for the save/reload model of each open `.base` form). One public `set()` per key rather than a batch written through the live `getAll()` object: a batch would save a few milliseconds once per new view, and bypass any check a later Obsidian adds to `set()`.
4. **Record the kind**: `recordConfigKind(config, viewKind)`, after the patch lands, so the next layout switch's repair — a new view instance holding the same config object — reads what this render showed.

## Role of view-validation.ts

[view-validation.ts](../../src/core/view-validation.ts) exports two shared validation constants consumed by both `cleanupTemplateSettings()` (persistence) and `planViewConfigRepair()` (`.base` view repair):

| Export | Type | Purpose |
|---|---|---|
| `VALID_VIEW_VALUES` | `Partial<Record<keyof ViewDefaults, readonly string[]>>` | Valid enum values for string-enum fields. Used by `getValidEnum()` in settings reading, `planViewConfigRepair()` for enum reset, and `cleanupTemplateSettings()` for template enum reset. |
| `VIEW_DEFAULTS_TYPES` | `Record<string, string>` | Expected `typeof` for each `VIEW_DEFAULTS` key (computed at module load from `VIEW_DEFAULTS`). Used by `planViewConfigRepair()` and `cleanupTemplateSettings()` to delete wrong-typed values. |

These constants are extracted into a shared module to ensure that config repair, template cleanup, and runtime config reading all validate against the same set of valid values and types. Without this, adding a new enum option would require updating multiple files.

`VIEW_DEFAULTS_RANGES` sits alongside them and must agree with the schema's slider bounds — a hand-edited `.base` file can carry any number. `embeddedHeight` is deliberately absent: it is a text field with no ceiling, and `parseEmbeddedHeight()` reads any whole pixel count of 1 or more as the cap and everything else — blank, `0`, negative, free text — as no cap. `formatEmbeddedHeight()` writes the text field's form of a cap, the one the repair stores and the settings menu shows as its default: the pixel count, or blank for no cap.

`repairEnumValue()` resets an invalid enum value straight to `VIEW_DEFAULTS[key]`, never to `validValues[0]` — array order carries no meaning. `imagePosition`, `iconPosition`, `subtitlePosition` and `rightSidePropertyPosition` all lead with something other than their own default, and one text color list serves fields with different defaults (`titleColor` `normal`, `subtitleColor` `faint`). In a view's config the sparse pass then usually drops the repaired key, so an invalid value is observed as an absent key rather than a rewritten one — except for the keys the sparse pass keeps when default-equal (see [Legacy YAML cleanup](#legacy-yaml-cleanup-planviewconfigrepair)), which are observed rewritten.

## Sparse storage pattern

Only non-default values are persisted. This keeps `data.json` minimal and ensures new defaults propagate to existing installations.

### Where sparse filtering occurs

Group folds are absent from this table: they no longer live in `data.json` at all. `saveGroupFolds()` applies the same sparse discipline to its localStorage record — an unfolded view drops its entry, and a file whose every view is unfolded drops the whole key.

| Location                 | What it filters        | Comparison target                            | Special handling                                                                                               |
| ------------------------ | ---------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `setPluginSettings()`    | Plugin settings        | `PLUGIN_SETTINGS`                            | Shallow sanitize before compare; dispatches `PLUGIN_SETTINGS_CHANGE` via `app.workspace.trigger()` after saving     |
| `extractBasesTemplate()` | Template values        | `effectiveViewDefaults(viewType)`            | Only non-default pairs retained                                                                                |
| `cleanupTemplateSettings()` | Stored template values | `VIEW_DEFAULTS`; `minimumColumns` against the template's own view type default | See [Stored template cleanup](#stored-template-cleanup) |
| `planViewConfigRepair()` | A view's config record | `VIEW_DEFAULTS`                              | Skips `minimumColumns`, keys the active template names, and `cardSize`/`imageFit` — see [Legacy YAML cleanup](#legacy-yaml-cleanup-planviewconfigrepair) |
| `save()`                 | Top-level keys         | Empty object check                           | Skips empty sub-objects entirely                                                                               |

### Stored template cleanup

`PersistenceManager.load()` runs `cleanupTemplateSettings()` — `repairViewSettingsRecord()` with `store: 'template'` — on each stored template, which:

1. Deletes keys not in `VIEW_DEFAULTS`
2. Deletes a `minimumColumns` other than `1`/`2`, or equal to the template's own view type default
3. Deletes values whose type doesn't match the expected defaults type
4. Clamps out-of-range numbers to the slider bounds, rounding all but `imageRatio`
5. Resets stale enum values to `VIEW_DEFAULTS[key]`, the field's own default
6. Deletes values matching `VIEW_DEFAULTS`

An empty template — emptied by this cleanup, or saved empty from all-default settings — is dropped from memory at load, since it overrides nothing. It leaves `data.json` only on the next save: at once when the cleanup changed anything, since `load()` then saves, and otherwise with whatever save comes next, since an already-empty template marks nothing dirty.

## Order-set blanking

Three settings name a property whose **text** the card renders in place of its row: `titleProperty`, `subtitleProperty` and `textPreviewProperty`, the text roles. All three are blanked when the property they name is absent from `config.getOrder()` — hiding a property from the view is therefore a second route to a titleless card, alongside clearing the picker.

Only the text roles are gated on the displayed set. `imageProperty`, `iconProperty` and `urlProperty` accept any property, displayed or not: `readBasesSettings()` reduces each to its first name and never blanks it, and the card keeps that property's row whenever the order holds it, so one property both shows as a row and drives the image, glyph or URL button. Bases' search box matches only displayed properties, so it does not find a value an undisplayed one supplies — accepted. Their values resolve through the same readers as before: `entry.getValue()` returns note properties and formulas absent from `config.getOrder()` (measured, Obsidian 1.15.1).

The membership test, `isDisplayedProperty()` (`settings-schema.ts`), reads a bare stored name the way Obsidian's own `getAsPropertyId` reads one: a value carrying a Bases prefix (`note.`, `file.`, `formula.`) as is, a bare `file` as the file itself, and any other bare name as the note property of that name — never a file or formula property that happens to share it. A hand-edited `url` therefore tests against the displayed `note.url` entry rather than failing a raw string compare against `getOrder()`'s qualified spelling.

### Subtitle gating order

`readBasesSettings()` blanks `subtitleProperty` whenever `titleProperty` is empty, as the **last** step, after the order-set blanking above. The order is load-bearing: gating the subtitle at read time instead would let a title that is stored but hidden from the view blank itself afterwards while the subtitle survived, and `renderCard` would then build a subtitle-only header.

### Role de-duplication

The pickers cannot prevent every collision, so `readCurrentSettings()` de-duplicates as well, through `claimTextRoles()`, after property names are normalized — a bare and a qualified spelling of one property compare unequal before that. Two paths reach a collision no filter sees:

- **An inert subtitle reserves nothing**, so while the title is empty the title picker offers a property the subtitle already stores. Set it there and restore the title, and both roles hold the same id.
- **A hand-edited `.base`** never passes through a picker at all.

The first role to claim an id keeps it; any later role holding the same id resolves to `''`. Precedence is fixed — `titleProperty`, `subtitleProperty`, `textPreviewProperty`, the order the rows are declared in the schema — because `claimTextRoles()` sees only stored values, never the order they were set in, so there is no "most recently chosen" to prefer.

**Resolution-time only.** The correction is never written back with `config.set()`: that would be a write to a user's file from a render path.

### Mutual exclusivity

The three roles are mutually exclusive — one property can fill only one of them. `getBasesViewOptions()` enforces this with a single filter factory, `roleFilter(self)`, shared by all three pickers. It applies three rules:

| Rule | Why |
|---|---|
| Property must be in `getOrder()` | Mirrors the blanking above — a hidden property is a setting with no effect |
| Reject a property held by another **live** role | One property, one role |
| Never reject `self`'s own current value | Obsidian seeds each control from `config.get(key) ?? default` and then runs that control's filter over the value; a rejected value drops out of the filtered candidate list, and the picker shows it as an unknown property — the raw stored name beside a question-mark icon — rather than blank |

`isRoleInert(key)` decides "live": only `subtitleProperty` can be inert, and only while the title is empty. An inert role reserves nothing — a subtitle that cannot render must not lock its property away from the other two, nor out of the property rows.

`getDisplayablePropertyCount()` excludes the same set (`getTextRoleProps()` with no `self`) under the same inertness rule, or the pairing gates open one property too early.

`imageProperty`, `iconProperty`, `urlProperty` and the color properties stay out of this, and out of the row-suppression set: none renders the property's text in place of its row. The color properties and `urlProperty` take `freeTextPropertyFilter` (text, list and formula properties, looked up in the property registry by the lowercased name); `imageProperty` and `iconProperty` take `drawableAnyFilter`, which rejects only `file.file` and `file.backlinks`, the two that never draw. Because `urlProperty` is no text role, `getDisplayablePropertyCount()` counts its property as a row.

## Stale config guards

Obsidian fires duplicate `onDataUpdated()` callbacks ~150-200ms after the correct call with stale cached config values. Two fields have guards in `readBasesSettings()`:

| Field            | Guard behavior                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `imageFormat`    | Validate against `'thumbnail' \| 'cover' \| 'poster' \| 'backdrop'`. If invalid: fall back to `previousSettings.imageFormat`, then to `defaults.imageFormat`. |
| `propertyNames`  | Validate against `'hide' \| 'inline' \| 'above'`. If invalid: fall back to `previousSettings.propertyNames`, then to `defaults.propertyNames`.                 |

The `previousSettings` parameter is passed from the view class — it stores the last successfully resolved settings. Without these guards, stale config would revert user settings to defaults on every duplicate callback.

## Type coercion: minimumColumns

Bases YAML stores dropdown values as strings (`"one"`, `"two"`), but `ViewDefaults.minimumColumns` is typed as `1 | 2`. Coercion is required at every boundary.

| Location                    | Direction               | Coercion                                                                            |
| --------------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `readBasesSettings()`       | YAML value -> number    | `fromMinimumColumnsYaml()`: `'one'`/`1` -> `1`, `'two'`/`2` -> `2`, anything else -> the default |
| `extractBasesTemplate()`    | YAML value -> number    | Same reader, stores the number in the template                                      |
| `cleanupTemplateSettings()` | Template number         | `repairMinimumColumns()`, template store: keeps `1`/`2` unless equal to the template's own view type default, deletes anything else |
| `getBasesViewOptions()`     | Number -> YAML string   | Schema `default` uses `'one'`/`'two'` (`toMinimumColumnsYaml()`) for the dropdown   |
| `planViewConfigRepair()`    | Stored value -> YAML string | `repairMinimumColumns()`, YAML store: keeps `'one'`/`'two'`; rewrites `1`/`2` — hand-edited, or a template number just gap-filled — to them, because the dropdown shows only its own strings; deletes anything else, since unlike other enums there is no per-field default to reset it to |
| View-type-specific default  | Masonry: `2`, Grid: `1` | Via `getMinimumColumnsDefault(viewType)` — single source of truth                   |

**Never dropped as default-equal, and carried across a layout switch.** A valid `minimumColumns` in a view's config is never stripped by the sparse pass, even when it matches the layout's own default: a stored value is always a deliberate choice (the dropdown, a template, or a carry-over), and since the default differs per layout, stripping it would change the column count after a switch. When nothing is stored and a config switches between Grid and Masonry, `carriedMinimumColumnsKind()` names the layout just left, and the repair writes that layout's default — the value the view was showing. The layout just left is `lastRenderedKind()` from `view-context.ts`, which `repairConfig()` records per config object — a layout switch keeps the config object and changes only its `type`. `getBasesViewOptions()` asks the same question, because the settings menu redraws for the new layout before the new view instance has run its repair. Templates are unaffected by carry-over: `extractBasesTemplate()` and `cleanupTemplateSettings()` still drop a `minimumColumns` equal to their own view type's default.

## Template system

### Saving a template

1. User toggles `saveAsDefaultSettings` ON in Bases view settings.
2. `extractBasesTemplate()` reads all config values with same coercion as `readBasesSettings()`, compares against `effectiveViewDefaults(viewType)` (`VIEW_DEFAULTS`, then the kind's `minimumColumns` default), returns only non-default pairs. `titleProperty` is compared against `SEEDED_TITLE_PROPERTY` instead, the title a new view starts with: a cleared title extracts as `''` and is kept, so new views from the template stay titleless instead of taking the seed, and the stored-template cleanup (`repairViewSettingsRecord`, `store: 'template'`) keeps that `''` although it equals `VIEW_DEFAULTS.titleProperty`.
3. `PersistenceManager.setSettingsTemplate()` stores the sparse template keyed by view type.

`CardViewShared.handleTemplateToggle()`, run from every `onDataUpdated()`, carries out steps 2 and 3. The toggle is one-shot: it resets `saveAsDefaultSettings` (`config.set('saveAsDefaultSettings', null)`) in the same call that saves.

- **The notice follows the save.** "Saved as default settings" shows once `setSettingsTemplate()` resolves, and a rejected save shows a failure notice instead, since the toggle is user-initiated. The Reset button (`clearSettingsTemplates()`) does the same.
- **A failed save leaves memory matching disk.** `setSettingsTemplate()` and `clearSettingsTemplates()` restore the templates they replaced when `save()` throws, then reject, so new views keep taking what `data.json` holds. Each restores only a slot no overlapping call has written since. An unchanged template skips the save altogether, and so does a reset with neither layout holding one.

- **A 3s cooldown follows each save** (`TEMPLATE_TOGGLE_COOLDOWN_MS`). Bases' debounced config write racing a file-watcher reload can fire the toggle again with the settings just saved, so a toggle inside the cooldown saves only when the extracted settings differ from the snapshot the cooldown began with — a real "Enable again to update". A save starts a fresh cooldown, and a failed save ends its own, since there is no saved snapshot for a phantom re-fire to reproduce: the retry the failure notice invites is saved.
- **The first call resets a stale toggle without saving.** A toggle left ON by an earlier run of the app, or carried in by a duplicated file, is cleared on the view's first visible update, and that reset's cooldown carries no snapshot, so it suppresses every toggle until it ends.
- **No write from a hidden pane or a code block.** With the toggle ON, a hidden pane returns before any write, since an embed's hidden Live Preview instance holds its own copy of the query and a write would flush it. A ` ```base ` code block returns first of all — its settings panel hides the toggle, and it has no `.base` file for the write to land in.

### Applying a template to new views

**Schema defaults** (GUI population): `getBasesViewOptions()` applies `newViewOverridesFor()`'s overrides — the title seed, then the template on top — via `Object.assign(d, overrides)` before building the schema. Only applies to an uninitialized view — `!config || isUninitializedViewConfig(config)`.

**Template gap-fill** (`planViewConfigRepair()` in [view-config-repair.ts](../../src/bases/view-config-repair.ts)): When `isUninitializedViewRecord()` reads the record as uninitialized (`newView` not `false`, and no legacy `id`), template values are written into a clone of the config's record, **filling only the keys the view does not carry** — the result is diffed against the original and applied to the live config with `config.set()`:

```ts
for (const [key, value] of Object.entries(template)) {
  if (!(key in clone)) {
    clone[key] = value;
  }
}
```

A template's numeric `minimumColumns` is injected as is; the repair's `minimumColumns` rule rewrites it to `'one'`/`'two'` in the same pass.

### Obsidian does not pre-populate schema defaults

Verified against Obsidian 1.14.2: `addView` constructs the view with no data, and `display()` only reads `config.get(key) ?? default`. The schema's defaults therefore live in the settings GUI, never in the `.base` YAML — a new view's file carries only what was written into it.

For a genuinely new view — one added through Add view — this makes gap-fill and overwrite identical: the generic serializer emits only Bases-native keys, so every template key is absent from the record `repairConfig()` first sees, and gap-fill therefore writes all of them.

A view created through the plugin's own "New Grid/Masonry base" command skips that step entirely: `createBaseFile()` plans the whole repair at creation time — `planViewConfigRepair()` runs against a `{ newView: true }` seed and the resulting patch is folded in with `applyViewConfigPatch()` before `vault.create()` writes the file. Such a file already carries its title seed, its template's gap-filled keys and `newView: false`, so the first render's `repairConfig()` finds nothing left to patch.

Gap-fill still fills gaps rather than overwriting, because **uninitialized is not the same as new**. An uninitialized view can already carry keys of its own — a hand-edited file, or a picker cleared before the first visible render reached the view — and those are its user's choices, which overwriting would discard. Gap-fill also aligns the YAML with the reader, which has always been `config.get(key) ?? defaults`.

**Config fallbacks** (`readBasesSettings()`): `templateOverrides` are spread into `defaults` so config reads fall back to template values before static defaults.

### Template cleanup on load

`PersistenceManager.load()` runs `cleanupTemplateSettings()` on each stored template. This removes stale keys from older plugin versions before any view renders. See [Stored template cleanup](#stored-template-cleanup) under sparse storage for the full cleanup steps.

### Template interaction with the resolution chain

Templates participate in the resolution chain at three points, each serving a different purpose:

| Point | Function | Purpose |
|---|---|---|
| Schema defaults | `getBasesViewOptions()` | Populates the settings GUI with template values for new views |
| Template gap-fill | `planViewConfigRepair()` (applied via `repairConfig()`) | Writes template values into the live config through `config.set()` |
| Config fallback | `readBasesSettings()` | Ensures `config.get()` falls back to template values before static defaults |

All three use the same new-view detection (`isUninitializedViewRecord()`, through `isUninitializedViewConfig()` for a live config) and the same template source (`persistenceManager.getSettingsTemplate()`). The redundancy is intentional — template gap-fill is the primary mechanism, and by the time settings are read it has already written through `config.set()`, so `config.get()` already carries the template's values. Config fallback in `readBasesSettings()` is now normally a no-op for the same reason — it matters only for a `.base`-backed config `repairConfig()` has not reached yet, such as a group expansion between a config swap and the next full update. A ` ```base ` code block never benefits from it: being fileless, it never reads as uninitialized, so it never receives template overrides through this path either.

### Property color fallback

A fourth reader sits outside the resolution chain and ignores new-view detection: a color setting on `property` paints the cards its property leaves uncolored with that setting's value in the layout's template (`resolvePropertyFallback()` in [view-colors.ts](../../src/core/view-colors.ts)), falling back to `VIEW_DEFAULTS` when the template omits the key, holds a value outside the option list, or holds `property` itself. Both `applyCssOnlySettings()` and `applyViewContainerStyles()` read `getSettingsTemplate(viewKind)` live on every pass, so it reaches initialized views and ` ```base ` code blocks alike, and follows a layout switch to the new layout's template. On a save or reset, `SETTINGS_TEMPLATE_CHANGE` re-runs `applyCssOnlySettings()`, which repaints the fallback; the next full render's `applyViewContainerStyles()` reads the same template — see [config-reactivity.md](config-reactivity.md#template-changes).

### New view detection

`!config || isUninitializedViewConfig(config)` — `repairConfig()` writes `newView: false` the first time it initializes a view, so any other value means the view has never been initialized. The `!config` guard handles the case where Obsidian doesn't pass config.

The predicate itself lives in `base-file.ts` and is shared by all three call sites. Its config-shaped form adds a guard the plain-record form does not need: a view whose config resolves to no `.base` file — a ```base code block — reads as NOT new. Before the guard was shared, the settings panel read a code block as new while the render path read it as existing, so the panel offered a seeded title and the template's values for settings the cards never received.

#### Why a marker, not a default

The title seed and the template stamp must run once per view, ever, so something durable has to record that a view has had them. No choice of defaults can:

- **A property picker cannot store a cleared value.** Its clear button writes `config.set(key, undefined)`, and the YAML dumper drops an `undefined` value on save (see `odkb/obsidian-api-quirks.md`). `getString()` does return a stored `''` rather than its fallback, but only a `text` control can store one — never a picker.
- **So on disk, cleared and never set are one state.** Until the file reloads, a cleared key is present with an `undefined` value (see title seeding under [What it does](#what-it-does-in-order)). From then on it is absent, and so is a key never set, since sparse storage writes no default: the two read the same. That holds for every property picker, `titleProperty`, `subtitleProperty`, `imageProperty`, `iconProperty`, `urlProperty` and `textPreviewProperty` among them.
- **Changing a default does not help.** Moving a default so the cleared value no longer equals it leaves nothing to compare, since the picker writes no value at all.

Hence a per-view marker in the `.base` file itself: `newView: false`, stamped by the repair that first initializes a view. Beyond keying fold state, the retired `id` field did the same job.

## Migration

### Retired marker mapping (`planViewConfigRepair()`)

A view written before `newView` carries the retired `id` field, and that is the only evidence it was already initialized. `isUninitializedViewRecord()` reads it as initialized, and `planViewConfigRepair()` stamps `newView: false`, so no existing view is re-seeded or re-stamped on upgrade. The `id` itself stays: it is not on `RETIRED_VIEW_KEYS`, because another plugin's view could use the name for its own data, and a stale one is inert. Those two lines are the only transitional code, and both are deletable once views written before `newView` have been opened by a build that persists the stamp — the `id` is no longer deleted, so its presence cannot tell which views remain.

`_dynamic-views-initialized: true`, the marker `newView` replaced, is mapped to `newView: false` the same way — and, unlike `id`, it is one of the keys `RETIRED_VIEW_KEYS` deletes outright in the same pass. It was removed without a mapping in `c0adf0ba`.

**Replacing a per-view marker is a data-loss hazard, not a rename.** Every existing view carries the old marker and none carries the new one, so a bare `newView !== false` test reads the whole vault as new and re-runs everything the marker gates, silently and once per view:

- **The title seed** puts back every title a user cleared.
- **Gap-fill** stamps the saved template onto each view. It fills only absent keys, but the sparse pass drops a setting its view holds at the default, keeping it only when the template named it at the view's last repair — so a view set up before its template takes the template's values wherever they differ.

A replacement must therefore recognize the old marker in the same pass that strips it, as the `_dynamic-views-initialized` mapping does — `id`, recognized the same way, is never stripped at all. An empty template hides half the hazard: gap-fill then has nothing to stamp, and only the re-seeded titles show it.

There is no migration for the collapsed-group state the `id` used to key. It moved from synced `data.json` to per-device localStorage, and a stale `basesStates` key in `data.json` is simply never read again and drops on the next save.

### Legacy YAML cleanup (`planViewConfigRepair()`)

One cleanup mechanism: the **`RETIRED_VIEW_KEYS` denylist** removes only keys this plugin itself wrote in an earlier version and no longer reads. Dropping a key from `VIEW_DEFAULTS` does not strip it from any `.base` file by itself — a retired setting needs its own entry added to `RETIRED_VIEW_KEYS`, or it lingers in any file that already stored it. A test in `tests/bases/view-config-repair.test.ts` holds a hand-frozen list of every key `VIEW_DEFAULTS` has shipped with, and fails when one leaves `VIEW_DEFAULTS` without a `RETIRED_VIEW_KEYS` entry, or when a new key is not added to the list. The denylist exists because a view's config record is not this plugin's alone: Obsidian round-trips unknown view keys, so the record also carries Obsidian's own Table/Cards/List/Kanban settings and other plugins' Bases view keys (a Maps view's `center`, `defaultZoom` and `mapTiles`, for instance) — all of which survive a switch to Grid or Masonry and back. `id` and `ctime` are deliberately left off the denylist, since another plugin's view could use either name for its own data. The `displayFirstAsTitle` / `displaySecondAsSubtitle` toggles left this way under the **old** allowlist regime, with no migration: every pre-existing view lost its title on upgrade and recovered per view by setting `Title property`.

Invalid enum values are reset directly to `VIEW_DEFAULTS[key]` — the field's own default — never to `VALID_VIEW_VALUES`'s first entry, whose array order carries no meaning for the repair.

**Sparse cleanup**: After the above, `planViewConfigRepair()` runs a sparse pass that deletes YAML keys matching `VIEW_DEFAULTS`, except:

- **`minimumColumns`**: settled by its own rule — see [Type coercion: minimumColumns](#type-coercion-minimumcolumns).
- **Keys the active template names**: when a template overrides a `VIEW_DEFAULTS` value, the `VIEW_DEFAULTS` value becomes a meaningful user choice (it differs from the effective default).
- **`cardSize` and `imageFit`** (`KEYS_SHARED_WITH_NATIVE_VIEWS`): Obsidian's own Cards view reads both keys from the same view data, and its Kanban view reads `imageFit`, with defaults of their own — Cards sizes cards at 200, this plugin at 300 — so a Cards view sized 300, switched to Grid and back, would otherwise come back at 200. Both native views render every `imageFit` but `contain` as cover (their cover option stores `''`), so a value the enum repair resets to `'crop'` still shows cover after switching back.

## Key invariants

1. **Template is read-only until explicitly toggled.** The `saveAsDefaultSettings` toggle is the only way to snapshot current settings as a template. Templates are never auto-updated.
2. **New view detection is one predicate, read three times.** `isUninitializedViewRecord()` answers for the record `planViewConfigRepair()` computes against; `isUninitializedViewConfig()` answers for a live config in both `CardViewShared` and `getBasesViewOptions()`, adding the fileless guard. Config fallbacks in `readBasesSettings()` follow from that same config-shaped check, not from a value `planViewConfigRepair()` returns — its return is a patch `Map`, not an `isNew` flag.
3. **One property, one text role.** `titleProperty`, `subtitleProperty` and `textPreviewProperty` are de-duplicated in that fixed precedence at resolution, so no id is ever held by two roles — `getPropertiesRenderedElsewhere()` would otherwise suppress one row against two claims.
4. **A subtitle never renders without a title.** `readBasesSettings()` blanks `subtitleProperty` whenever `titleProperty` is empty, as the last step after order-set blanking, so `hasTitle === false` implies `hasSubtitle === false`.
5. **A title is seeded only where there is no `titleProperty` key at all.** `planViewConfigRepair()`'s patch stamps `newView: false` on first render, so an initialized view is never revisited; and within the uninitialized branch the seed tests key presence, so a title cleared before the first repair — a picker assigns `undefined`, which still counts as present — is not re-seeded either.
6. **Stale config guards prevent reverts from duplicate callbacks.** `imageFormat` and `propertyNames` fall back to `previousSettings` when config returns invalid values.
7. **`minimumColumns` requires coercion at every boundary.** Bases YAML stores `"one"`/`"two"` strings; internal types use `1 | 2` numbers. Masonry defaults to `2`, Grid to `1`. All sites use `getMinimumColumnsDefault(viewType)` as single source of truth. A view's stored value is never dropped as default-equal, and a layout switch with nothing stored carries the previous layout's default over.
8. **Sparse storage ensures new defaults propagate.** Only non-default values are persisted, so adding a new default or changing an existing one automatically applies to all users who haven't overridden it — except for a view's keys the sparse pass keeps when default-equal (see [Legacy YAML cleanup](#legacy-yaml-cleanup-planviewconfigrepair)).
9. **Template cleanup runs on every plugin load.** Stale keys, wrong types, and invalid enum values are removed from templates before use.
10. **Template injection fills gaps, never overwrites.** Obsidian does NOT pre-populate schema defaults into new `.base` YAML, so a genuinely new view is unaffected — every template key is absent. The guard exists for a view that is uninitialized without being new — a hand-edited file, or a picker cleared before the first visible render reached the view. A key the user cleared through a picker counts as present, not absent — `config.set()` assigns `undefined` rather than deleting the key, so gap-fill and the title seed both skip it. The user's clear beats the template.
11. **`getBasesViewOptions()` is NOT called on view creation.** Only called when the settings panel is opened. Template gap-fill for new views happens in `planViewConfigRepair()`, not via schema defaults.
12. **`repairConfig()` runs once per config object, not per view name.** A config with no `.base` file (a ` ```base ` code block) is skipped entirely rather than patched, since its own save rewrites the host note's code block text on a short debounce after any `config.set()`. The gate is the view's `repairedConfig` field — the config object the last run handled — so a sibling view in the same file that has never rendered is repaired on its own first visible render, not when another view's render already ran the pass.
13. **`VALID_VIEW_VALUES` and `VIEW_DEFAULTS_TYPES` are the single source of truth for validation.** `VALID_VIEW_VALUES` is shared by `planViewConfigRepair()`, `cleanupTemplateSettings()`, and `getValidEnum()`. `VIEW_DEFAULTS_TYPES` is shared by `planViewConfigRepair()` and `cleanupTemplateSettings()` (not used by `getValidEnum()`). Adding a new enum option or field type requires updating only `view-validation.ts` and `constants.ts`.
14. **Templates participate at three resolution points.** Schema defaults (GUI), template gap-fill (`planViewConfigRepair`), and config fallbacks (`readBasesSettings`). All three use the same new-view detection and template source. The redundancy is a safety net — template gap-fill is primary, since it patches the live config via `config.set()` before settings are read. Outside the chain, the Property color fallback reads the template live for every view, initialized or not — see [Property color fallback](#property-color-fallback).
