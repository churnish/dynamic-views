---
title: Settings resolution pipeline
description: Three-layer merge of defaults, templates, and per-view config into resolved settings. Covers sparse storage, type coercion, stale guards, and the new-view gate.
author: 🤖 Generated with Claude Code
updated: 2026-09-26
---
# Settings resolution pipeline

See also: [`odkb/obsidian-api-quirks.md`](https://github.com/churnish/odkb/blob/main/obsidian-api-quirks.md)

The settings resolution pipeline merges static defaults, template overrides, and per-view config into fully resolved settings objects for Bases. Covers the three-layer resolution chain, sparse storage pattern, order-set blanking of property settings, stale config guards, type coercion, the template system, and the one-shot new-view gate. For the user-facing setting keys, defaults, ranges, and programmatic API, see [view-configuration.md](../patterns/view-configuration.md).

## Files

| File                            | Role                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/constants.ts`              | Static defaults (`VIEW_DEFAULTS`, `BASES_DEFAULTS`, `PLUGIN_SETTINGS`)                                             |
| `src/types.ts`                  | `ViewDefaults`, `PluginSettings`, `ResolvedSettings`, `BasesDefaults`                                         |
| `src/persistence.ts`            | `PersistenceManager` — sparse storage, sanitization, template CRUD                                      |
| `src/core/settings-schema.ts` | `readBasesSettings()`, `extractBasesTemplate()`, `getBasesViewOptions()` schema builder                            |
| `src/core/view-validation.ts` | `VALID_VIEW_VALUES`, `VIEW_DEFAULTS_TYPES` — shared validation constants for YAML cleanup, template cleanup, and runtime enum validation |
| `src/bases/base-file.ts`        | `isUninitializedViewRecord()` / `isUninitializedViewConfig()` — the single new-view predicate, and the `.base` file lookup its fileless guard reads |
| `src/bases/view-config-repair.ts` | `planViewConfigRepair()` — pure repair-patch computation: retired-marker mapping, template gap-fill, title seeding, key/type/enum cleanup, `embeddedHeight` normalization |
| `src/bases/card-view-shared.ts` | `repairConfig()` — applies the repair patch to a config object, once per config, on its first visible render |

## Core data structures

### PluginSettings (`src/types.ts`)

Plugin-level settings from the settings tab. Not per-view.

| Field                       | Type                                              | Purpose                               |
| --------------------------- | ------------------------------------------------- | ------------------------------------- |
| `smartTimestamp`            | `boolean`                                         | Use relative timestamps               |
| `createdTimeProperty`       | `string`                                          | Property name for created time        |
| `modifiedTimeProperty`      | `string`                                          | Property name for modified time       |
| `randomizeAction`           | `string`                                          | Shuffle/randomize behavior            |
| `openOnTitle`               | `boolean`                                         | Title, rather than card, opens files  |
| `preventSidebarSwipe`       | `boolean`                                         | Prevent sidebar swipe on mobile       |
| `revealInNotebookNavigator` | `'disable' \| 'files-folders' \| 'tags' \| 'all'` | Notebook Navigator integration        |
| `showYoutubeThumbnails`     | `boolean`                                         | Fetch YouTube thumbnails              |
| `showCardLinkCovers`        | `boolean`                                         | Fetch card link cover images          |
| `folderCommands`            | `boolean`                                         | Show folder commands in context menus |
| `fullScreen`                | `boolean`                                         | Hide interface on scroll (phone)      |
| `openRandomInNewTab`        | `boolean`                                         | Open random file in new tab           |

**Not in this table**: `omitFirstLine` is a `DisplaySettings` field, inherited via `PluginSettings extends DisplaySettings` — the table above lists only `PluginSettings`' own added fields, not the 69 inherited `DisplaySettings` ones (configured in the plugin's settings tab; see `types.ts`, `constants.ts`).

### ViewDefaults (`src/types.ts`)

Per-view visual settings. 50 fields covering card size, title, text preview, image, properties, card appearance, and layout.

| Field                     | Type                            | Default         | Notes                                                                               |
| ------------------------- | ------------------------------- | --------------- | ----------------------------------------------------------------------------------- |
| `cardSize`                | `number`                        | `300`           | Card width in pixels                                                                |
| `titleProperty`           | `string`                        | `''`            | Blanked when absent from `getOrder()`. Seeded `file.name` on an uninitialized view whose key is absent |
| `subtitleProperty`        | `string`                        | `''`            | Blanked when absent from `getOrder()`, and whenever `titleProperty` is empty        |
| `propertyNamePosition`           | `'hide' \| 'inline' \| 'above'` | `'hide'`        | Overridden by `BASES_DEFAULTS` (`'inline'`). Has stale config guard                 |
| `minimumColumns`          | `1 \| 2`                        | `1`             | Masonry default is `2` (view-type-specific, not in `BASES_DEFAULTS`)                |
| `imageFormat`             | enum                            | `'thumbnail'`   | Has stale config guard                                                              |
| `titleColor`              | enum                            | `'normal'`      | Preset class on `.dynamic-views`; CSS-only                                          |
| `subtitleColor`           | enum                            | `'faint'`       | CSS-only                                                                            |
| `textPreviewColor`        | enum                            | `'muted'`       | CSS-only                                                                            |
| `propertyNameColor`       | enum                            | `'faint'`       | CSS-only                                                                            |
| `propertyValueColor`      | enum                            | `'muted'`       | CSS-only. Replaced the with-names/without-names split                               |
| `cardBackgroundColor`               | enum                            | `'subtle'`      | CSS-only                                                                            |
| `cardBorderColor`         | enum                            | `'faint'`       | CSS-only                                                                            |
| `cardShadowDepth`         | enum                            | `'none'`        | CSS-only                                                                            |
| `cardShadowDepthHover`    | enum                            | `'none'`        | CSS-only                                                                            |
| `cardShadowColor`         | enum                            | `'default'`     | CSS-only                                                                            |
| `viewBackgroundColor`          | enum                            | `'default'`     | Preset class on `.bases-view`, not the container; CSS-only                          |
| `*Custom` (×9)            | `string`                        | `''`            | Free-form CSS colour, written inline as `--dynamic-views-{stem}-custom`; CSS-only   |
| `embeddedHeight`          | `number`                        | `0`             | Text field, no ceiling; `0` means no cap. NOT CSS-only — resizes the pane, so it takes the render path |

### BasesDefaults (`src/types.ts`)

Bases-only overrides that shadow `ViewDefaults` fields.

| Field           | Type                            | Default    | Shadows                      |
| --------------- | ------------------------------- | ---------- | ---------------------------- |
| `propertyNamePosition` | `'hide' \| 'inline' \| 'above'` | `'inline'` | `ViewDefaults.propertyNamePosition` |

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

`readBasesSettings()` in [settings-schema.ts](../../src/core/settings-schema.ts). Called on every `onDataUpdated()`.

```
1. VIEW_DEFAULTS                    (static)
2. BASES_DEFAULTS                   (static, overrides VIEW_DEFAULTS)
3. templateOverrides                (sparse user template, fallback for new views)
   ─── merged into `defaults` ───
4. config.get(key)                  (per-view Bases YAML values override defaults)
5. pluginSettings                   (spread into final object alongside view settings)
```

Precedence (highest wins): `config.get()` -> `templateOverrides` -> `BASES_DEFAULTS` -> `VIEW_DEFAULTS`. Plugin-level fields come from `pluginSettings` without overlap (different key sets).

Return type: `ResolvedSettings`.

### Schema defaults path

`getBasesViewOptions()` in [settings-schema.ts](../../src/core/settings-schema.ts). Called when the **settings panel is opened**, NOT on view creation or file open. Populates dropdown defaults and option lists.

```
1. VIEW_DEFAULTS + BASES_DEFAULTS              (static merge)
2. getMinimumColumnsDefault(viewType)          (view-type-specific: masonry=2, grid=1)
3. template (if uninitialized view)            (Object.assign onto merged defaults)
```

New view detection: `!config || isUninitializedViewConfig(config)`. `repairConfig()` writes `newView: false` the first time it initializes a view, so any other value — absent or `true` — means the view has never been initialized. A missing config is Obsidian asking for plain schema defaults, which takes the new-view answer.

## Resolution algorithm

`readBasesSettings()` is the single entry point for resolving per-view settings. It runs on every `onDataUpdated()` call (see [config-reactivity.md](config-reactivity.md) for the full trigger pipeline).

### Merge sequence

```
 ┌─────────────────────────────────────────────────────────────┐
 │  1. Build defaults object                                   │
 │     { ...VIEW_DEFAULTS,                                     │
 │       ...BASES_DEFAULTS,                                    │
 │       minimumColumns: getMinimumColumnsDefault(viewType),   │
 │       ...templateOverrides }                                │
 │                                                             │
 │  2. For each ViewDefaults key:                              │
 │     value = config.get(key) ?? defaults[key]                │
 │     (type-checked: getString, getBool, getNumber,           │
 │      or getValidEnum with stale config fallback)            │
 │                                                             │
 │  3. Filter hidden properties against getOrder()             │
 │     (titleProperty / subtitleProperty /                     │
 │      textPreviewProperty / urlProperty cleared if not in    │
 │      the visible order set)                                 │
 │                                                             │
 │  4. Blank subtitleProperty when titleProperty is empty      │
 │     (after step 3, so a hidden title takes its subtitle)    │
 │                                                             │
 │  5. Merge: { ...pluginSettings, ...viewSettings }           │
 │                                                             │
 │  readCurrentSettings(), on that result                      │
 │  6. Normalize property names (toBasesPropertyId)            │
 │                                                             │
 │  7. De-duplicate the four text roles, in the precedence     │
 │     title → subtitle → textPreview → url                    │
 │     (a later role holding a claimed id resolves to '')      │
 │                                                             │
 │  6. Hardcoded fields bypass config entirely:                │
 │     showPropertiesAbove = defaults.showPropertiesAbove      │
 │     invertPropertyPosition = defaults.invertPropertyPosition│
 │                                                             │
 │  7. Merge: { ...pluginSettings, ...viewSettings }           │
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

Enum fields (`imageFormat`, `propertyNamePosition`, `showFileImages`, etc.) use `getValidEnum()` instead. It validates against `VALID_VIEW_VALUES` and optionally falls back to `previousSettings` before the default — this is the stale config guard mechanism.

### When each layer is consulted

| Layer | First render | Subsequent renders | New view | Existing view |
|---|---|---|---|---|
| `VIEW_DEFAULTS` | Always | Always | Always | Always |
| `BASES_DEFAULTS` | Always (overrides `VIEW_DEFAULTS`) | Always | Always | Always |
| `templateOverrides` | Only if `isNewView` | Never | Merged into defaults | Skipped |
| `config.get()` | Always (returns `undefined` for every key the YAML does not carry) | Always (authoritative) | Reads template-injected values, or nothing | Reads user-set values |
| `pluginSettings` | Always (separate key namespace) | Always | Always | Always |
| `previousSettings` | Not available (no prior render) | Stale enum fallback only | Not available | Passed from `lastRenderedSettings` |

On first render of a **new view**, the `.base` YAML carries only what the user set — Obsidian does not seed schema defaults into it (see [Obsidian does not pre-populate schema defaults](#obsidian-does-not-pre-populate-schema-defaults)). `repairConfig()` applies the repair patch — including template gap-fill — to the live config via `config.set()` before settings are read, so `config.get()` already returns the template-injected values directly. `templateOverrides` in `readBasesSettings()` is now only a fallback for a config `repairConfig()` has not processed — a ` ```base ` code block, which the repair pass skips because it has no `.base` file to patch safely.

On first render of an **existing view** (app restart), `config.get()` returns the user's saved YAML values directly. No template overrides are applied — `isNew` is `false` because the view already carries `newView: false`.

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

1. **Read the current record**: `readViewConfigRecord(config)` calls `config.getAll()` (undocumented; the plugin augments it as an optional method) when available, falling back to `config.get()` over the known keys — the fallback loses the ability to strip a key the repair logic does not itself recognize.
2. **`planViewConfigRepair(record, viewKind, template)`** runs, purely, against a clone of that record:
   - **Retired marker mapping**: a view still carrying the retired `id` field, or `_dynamic-views-initialized: true`, is mapped to `newView: false` — transitional and deletable once no `.base` file in the wild carries either marker.
   - **Uninitialized branch** (`isUninitializedViewRecord()` reads the record as not yet initialized): gap-fills the template's keys the record does not already carry — including the `minimumColumns` `1 | 2` → `'one' | 'two'` conversion — seeds `titleProperty: file.name` when that key is absent, and marks `newView: false`. A duplicated view carries `newView: false` forward with the rest of its copied record, so it keeps the settings it was duplicated from instead of being re-detected as new.
   - **Title seeding** tests key **presence, not value** — it fills `titleProperty` only when the key is absent from the record entirely, so a template naming a title still wins by having filled the key first during gap-fill. This is where clearing a property picker now matters: `config.set(key, undefined)` assigns `undefined` rather than deleting the key, so a record read via `config.getAll()` sees the key as present, just `undefined` — which blocks both the template's value and the title seed. The old file-based pass read a cleared key as absent instead, because YAML serialization drops an `undefined` value on the way to disk. The user's clear now beats the template.
   - **`repairViewSettingsRecord()`** (`store: 'yaml'`) strips keys outside `ALLOWED_VIEW_KEYS`, deletes wrong-typed values, resets invalid enums, preserves keys the active template overrides, and normalizes `embeddedHeight` (the `normalizeEmbeddedHeight` option).
   - Returns a `Map<string, unknown>` diff against the original record: a changed or added key maps to its new value, a removed key maps to `null`, and a key that would have been removed but was already `undefined` is skipped.
3. **`repairConfig()`** applies that diff to the live config with `config.set(key, value)` per entry, in patch order, persisting it through the owning instance's own save (see `odkb/obsidian-api-quirks.md` for the save/reload model of each open `.base` form).

## Role of view-validation.ts

[view-validation.ts](../../src/core/view-validation.ts) exports two shared validation constants consumed by both `cleanupTemplateSettings()` (persistence) and `planViewConfigRepair()` (`.base` view repair):

| Export | Type | Purpose |
|---|---|---|
| `VALID_VIEW_VALUES` | `Partial<Record<keyof ViewDefaults, readonly string[]>>` | Valid enum values for string-enum fields. Used by `getValidEnum()` in settings reading, `planViewConfigRepair()` for enum reset, and `cleanupTemplateSettings()` for template enum reset. |
| `VIEW_DEFAULTS_TYPES` | `Record<string, string>` | Expected `typeof` for each `VIEW_DEFAULTS` key (computed at module load from `VIEW_DEFAULTS`). Used by `planViewConfigRepair()` and `cleanupTemplateSettings()` to delete wrong-typed values. |

These constants are extracted into a shared module to ensure that config repair, template cleanup, and runtime config reading all validate against the same set of valid values and types. Without this, adding a new enum option would require updating multiple files.

`VIEW_DEFAULTS_RANGES` sits alongside them and must agree with the schema's slider bounds — a hand-edited `.base` file can carry any number. `embeddedHeight` is deliberately absent: it is a text field with no ceiling, and `parseEmbeddedHeight()` reads any whole pixel count of 1 or more as the cap and everything else — blank, `0`, negative, free text — as no cap.

The colour entries lead with their own default because `planViewConfigRepair()` resets an invalid enum to `validValues[0]`. Since that value IS the default, the sparse pass immediately drops the key — so an invalid colour is observed as an absent key, not as a rewritten one.

## Sparse storage pattern

Only non-default values are persisted. This keeps `data.json` minimal and ensures new defaults propagate to existing installations.

### Where sparse filtering occurs

Group folds are absent from this table: they no longer live in `data.json` at all. `saveGroupFolds()` applies the same sparse discipline to its localStorage record — an unfolded view drops its entry, and a file whose every view is unfolded drops the whole key.

| Location                 | What it filters        | Comparison target                            | Special handling                                                                                               |
| ------------------------ | ---------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `setPluginSettings()`    | Plugin settings        | `PLUGIN_SETTINGS`                            | Shallow sanitize before compare; dispatches `PLUGIN_SETTINGS_CHANGE` via `app.workspace.trigger()` after saving     |
| `extractBasesTemplate()` | Template values        | `VIEW_DEFAULTS` merged with `BASES_DEFAULTS` | Only non-default pairs retained                                                                                |
| `save()`                 | Top-level keys         | Empty object check                           | Skips empty sub-objects entirely                                                                               |

### Stored template cleanup

`PersistenceManager.load()` runs `cleanupTemplateSettings()` on each stored template to remove:

1. Keys not in `VIEW_DEFAULTS`
2. Values whose type doesn't match the expected defaults type
3. Stale enum values (reset to first valid value)
4. Values matching `VIEW_DEFAULTS` (for Bases: skips keys where `BASES_DEFAULTS` overrides `VIEW_DEFAULTS`)

Empty templates after cleanup are deleted entirely.

## Order-set blanking

Four settings name a property whose **text** the card renders somewhere: `titleProperty`, `subtitleProperty`, `textPreviewProperty` and `urlProperty`. All four are blanked when the property they name is absent from `config.getOrder()` — hiding a property from the view is therefore a second route to a titleless card, alongside clearing the picker.

The membership test, `isDisplayedProperty()` (`settings-schema.ts`), reads a bare stored name the way Obsidian's own `getAsPropertyId` reads one: a value carrying a Bases prefix (`note.`, `file.`, `formula.`) as is, a bare `file` as the file itself, and any other bare name as the note property of that name — never a file or formula property that happens to share it. A hand-edited `url` therefore tests against the displayed `note.url` entry rather than failing a raw string compare against `getOrder()`'s qualified spelling.

### Subtitle gating order

`readBasesSettings()` blanks `subtitleProperty` whenever `titleProperty` is empty, as the **last** step, after the order-set blanking above. The order is load-bearing: gating the subtitle at read time instead would let a title that is stored but hidden from the view blank itself afterwards while the subtitle survived, and `renderCard` would then build a subtitle-only header.

### Role de-duplication

The pickers cannot prevent every collision, so `readBasesSettings()` de-duplicates as well, immediately after the subtitle gate. Two paths reach a collision no filter sees:

- **An inert subtitle reserves nothing**, so while the title is empty the title picker offers a property the subtitle already stores. Set it there and restore the title, and both roles hold the same id.
- **A hand-edited `.base`** never passes through a picker at all.

The first role to claim an id keeps it; any later role holding the same id resolves to `''`. Precedence is fixed — `titleProperty`, `subtitleProperty`, `textPreviewProperty`, `urlProperty`, the order the rows are declared in the schema — because `readBasesSettings()` sees only stored values, never the order they were set in, so there is no "most recently chosen" to prefer.

**Resolution-time only.** The correction is never written back with `config.set()`: that would be a write to a user's file from a render path.

### Mutual exclusivity

The four roles are mutually exclusive — one property can fill only one of them. `getBasesViewOptions()` enforces this with a single filter factory, `roleFilter(self)`, shared by all four pickers. It applies three rules:

| Rule | Why |
|---|---|
| Property must be in `getOrder()` | Mirrors the blanking above — a hidden property is a setting with no effect |
| Reject a property held by another **live** role | One property, one role |
| Never reject `self`'s own current value | Obsidian seeds each control from `config.get(key) ?? default` and then runs that control's filter over the value; a rejected value drops out of the filtered candidate list, and the picker shows it as an unknown property — the raw stored name beside a question-mark icon — rather than blank |

`isRoleInert(key)` decides "live": only `subtitleProperty` can be inert, and only while the title is empty. An inert role reserves nothing — a subtitle that cannot render must not lock its property away from the other three, nor out of the property rows.

`getDisplayablePropertyCount()` excludes the same set (`getTextRoleProps()` with no `self`) under the same inertness rule, or the pairing gates open one property too early.

`imageProperty`, `iconProperty` and the colour properties stay out of this: they take `freeTextPropertyFilter`, none renders the property's text, and the image property is deliberately outside the row-suppression set (#437).

## Stale config guards

Obsidian fires duplicate `onDataUpdated()` callbacks ~150-200ms after the correct call with stale cached config values. Two fields have guards in `readBasesSettings()`:

| Field            | Guard behavior                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `imageFormat`    | Validate against `'thumbnail' \| 'cover' \| 'poster' \| 'backdrop'`. If invalid: fall back to `previousSettings.imageFormat`, then to `defaults.imageFormat`. |
| `propertyNamePosition`  | Validate against `'hide' \| 'inline' \| 'above'`. If invalid: fall back to `previousSettings.propertyNamePosition`, then to `defaults.propertyNamePosition`.                 |

The `previousSettings` parameter is passed from the view class — it stores the last successfully resolved settings. Without these guards, stale config would revert user settings to defaults on every duplicate callback.

## Type coercion: minimumColumns

Bases YAML stores dropdown values as strings (`"one"`, `"two"`), but `ViewDefaults.minimumColumns` is typed as `1 | 2`. Coercion is required at every boundary.

| Location                    | Direction               | Coercion                                                                            |
| --------------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `readBasesSettings()`       | YAML string -> number   | `"one"` -> `1`, `"two"` -> `2`                                                      |
| `extractBasesTemplate()`    | YAML string -> number   | Same coercion, stores number in template                                            |
| `cleanupTemplateSettings()` | Skip type check         | `minimumColumns` excluded from type validation (YAML string !== default number)     |
| `getBasesViewOptions()`     | Number -> YAML string   | Schema `default` uses `'one'`/`'two'` strings for the dropdown                      |
| `planViewConfigRepair()` cleanup | YAML string validation  | Enum validation via `VALID_VIEW_VALUES` (compares against `['one', 'two']` strings) |
| `planViewConfigRepair()` inject  | Template number -> YAML | `1` -> `'one'`, `2` -> `'two'` when gap-filling template into an uninitialized view's record |
| View-type-specific default  | Masonry: `2`, Grid: `1` | Via `getMinimumColumnsDefault(viewType)` — single source of truth                   |

## Template system

### Saving a template

1. User toggles `isTemplate` ON in Bases view settings.
2. `extractBasesTemplate()` reads all config values with same coercion as `readBasesSettings()`, compares against merged defaults (`{...VIEW_DEFAULTS, ...BASES_DEFAULTS}`), returns only non-default pairs.
3. `BASES_DEFAULTS` values serve as the comparison target for those keys — no keys are skipped from the sparse filter.
4. `PersistenceManager.setSettingsTemplate()` stores the sparse template keyed by view type.

### Applying a template to new views

**Schema defaults** (GUI population): `getBasesViewOptions()` applies template values via `Object.assign(d, template)` before building the schema. Only applies when `isNewView` (`!config || config.get('newView') !== false`).

**Template gap-fill** (`planViewConfigRepair()` in [view-config-repair.ts](../../src/bases/view-config-repair.ts)): When an uninitialized view is detected (`newView` absent or `true`), template values are written into a clone of the config's record, **filling only the keys the view does not carry** — the result is diffed against the original and applied to the live config with `config.set()`:

```ts
for (const [key, value] of Object.entries(template)) {
  const yamlValue =
    key === 'minimumColumns' && typeof value === 'number'
      ? value === 1 ? 'one' : 'two'
      : value;
  if (!(key in viewObj)) {
    viewObj[key] = yamlValue;
    changeCount++;
  }
}
```

### Obsidian does not pre-populate schema defaults

Verified against Obsidian 1.14.2: `addView` constructs the view with no data, and `display()` only reads `config.get(key) ?? default`. The schema's defaults therefore live in the settings GUI, never in the `.base` YAML — a new view's file carries only what was written into it.

For a genuinely new view this makes gap-fill and overwrite identical: `createBaseFile()` writes only `type`, `name` and `newView: true`, `addView` writes no setting keys, and the generic serializer emits only Bases-native keys — so every template key is absent and gap-fill writes all of them.

Injection nonetheless fills gaps rather than overwriting, because **uninitialized is not the same as new**. A view only ever rendered inside a note stays uninitialized for as long as it is never opened standalone — Obsidian's own "Insert new base" creates exactly that — and the keys it carries by then are its user's own, set through the embed toolbar. Overwriting would discard them on the first standalone open. Gap-fill also aligns the YAML with the reader, which has always been `config.get(key) ?? defaults`.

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

All three use the same new-view detection (`newView` not `false`) and the same template source (`persistenceManager.getSettingsTemplate()`). The redundancy is intentional — template gap-fill is the primary mechanism, and by the time settings are read it has already written through `config.set()`, so `config.get()` already carries the template's values. Config fallback in `readBasesSettings()` now matters only for a config `repairConfig()` has not processed — a ` ```base ` code block, which the repair pass skips because it has no `.base` file to patch safely.

### New view detection

`!config || isUninitializedViewConfig(config)` — `repairConfig()` writes `newView: false` the first time it initializes a view, so any other value means the view has never been initialized. The `!config` guard handles the case where Obsidian doesn't pass config.

The predicate itself lives in `base-file.ts` and is shared by all three call sites. Its config-shaped form adds a guard the plain-record form does not need: a view whose config resolves to no `.base` file — a ```base code block — reads as NOT new. Before the guard was shared, the settings panel read a code block as new while the render path read it as existing, so the panel offered a seeded title and the template's values for settings the cards never received.

## Migration

### Retired marker mapping (`planViewConfigRepair()`)

A view written before `newView` carries the retired `id` field, and that is the only evidence it was already initialized. `isUninitializedViewRecord()` reads it as initialized, and `planViewConfigRepair()` stamps `newView: false` in the same pass that strips the key, so no existing view is re-seeded or re-stamped on upgrade. Those two lines are the only transitional code, and both are deletable once no `.base` file in the wild carries an `id`.

`_dynamic-views-initialized: true`, the marker `newView` replaced, is mapped to `newView: false` the same way — and, like the `id` strip, the allowlist deletes the key in the same pass. It was removed without a mapping in `c0adf0ba`. Gap-fill protects such a view's settings on its own, but not a title its user cleared by deleting the key, which the seed would otherwise put back.

There is no migration for the collapsed-group state the `id` used to key. It moved from synced `data.json` to per-device localStorage, and a stale `basesStates` key in `data.json` is simply never read again and drops on the next save.

### Legacy YAML cleanup (`planViewConfigRepair()`)

One cleanup mechanism: the **ALLOWED_VIEW_KEYS filter** removes keys not in the allowed set, which is spread from `Object.keys(VIEW_DEFAULTS)`. A retired setting therefore needs no per-key deletion block — dropping it from `VIEW_DEFAULTS` is what strips it from every `.base` file. This is how the `displayFirstAsTitle` / `displaySecondAsSubtitle` toggles left, with **no migration**: every pre-existing view loses its title on upgrade and recovers per view by setting `Title property`.

Invalid enum values are reset to the first valid value from `VALID_VIEW_VALUES`.

**Hardcoded Bases fields**: `showPropertiesAbove` and `invertPropertyPosition` bypass `config.get()` in `readBasesSettings()` and always use the static default. They have no schema entries in `getBasesViewOptions()`, making them invisible to Bases users.

**Template-aware sparse cleanup**: After the above, `planViewConfigRepair()` runs a sparse pass that deletes YAML keys matching `VIEW_DEFAULTS`. However, when a template overrides a `VIEW_DEFAULTS` value, the `VIEW_DEFAULTS` value becomes a meaningful user choice (differs from the effective default). These keys are preserved — the sparse pass skips deletion when the key exists in the active template.

## Key invariants

1. **Template is read-only until explicitly toggled.** The `isTemplate` toggle is the only way to snapshot current settings as a template. Templates are never auto-updated.
2. **New view detection is one predicate, read three times.** `isUninitializedViewRecord()` answers for the record `planViewConfigRepair()` computes against; `isUninitializedViewConfig()` answers for a live config in both `CardViewShared` and `getBasesViewOptions()`, adding the fileless guard. Config fallbacks in `readBasesSettings()` follow from that same config-shaped check, not from a value `planViewConfigRepair()` returns — its return is a patch `Map`, not an `isNew` flag.
3. **One property, one text role.** `titleProperty`, `subtitleProperty`, `textPreviewProperty` and `urlProperty` are de-duplicated in that fixed precedence at resolution, so no id is ever held by two roles — `getPropertiesRenderedElsewhere()` would otherwise suppress one row against two claims.
4. **A subtitle never renders without a title.** `readBasesSettings()` blanks `subtitleProperty` whenever `titleProperty` is empty, as the last step after order-set blanking, so `hasTitle === false` implies `hasSubtitle === false`.
5. **A title is seeded only where there is no `titleProperty` key at all.** `planViewConfigRepair()`'s patch stamps `newView: false` on first render, so an initialized view is never revisited; and within the uninitialized branch the seed tests key presence, so a title cleared before the first repair — a picker assigns `undefined`, which still counts as present — is not re-seeded either.
6. **Stale config guards prevent reverts from duplicate callbacks.** `imageFormat` and `propertyNamePosition` fall back to `previousSettings` when config returns invalid values.
7. **`minimumColumns` requires coercion at every boundary.** Bases YAML stores `"one"`/`"two"` strings; internal types use `1 | 2` numbers. Masonry defaults to `2`, Grid to `1`. All sites use `getMinimumColumnsDefault(viewType)` as single source of truth.
8. **Sparse storage ensures new defaults propagate.** Only non-default values are persisted, so adding a new default or changing an existing one automatically applies to all users who haven't overridden it.
9. **Template cleanup runs on every plugin load.** Stale keys, wrong types, and invalid enum values are removed from templates before use.
10. **Template injection fills gaps, never overwrites.** Obsidian does NOT pre-populate schema defaults into new `.base` YAML, so a genuinely new view is unaffected — every template key is absent. The guard exists for a view that is uninitialized without being new — a hand-edited file, or a picker cleared before the first visible render reached the view. A key the user cleared through a picker counts as present, not absent — `config.set()` assigns `undefined` rather than deleting the key, so gap-fill and the title seed both skip it. The user's clear beats the template.
11. **`getBasesViewOptions()` is NOT called on view creation.** Only called when the settings panel is opened. Template gap-fill for new views happens in `planViewConfigRepair()`, not via schema defaults.
12. **`repairConfig()` runs once per config object, not per view name.** A config with no `.base` file (a ` ```base ` code block) is skipped entirely rather than patched, since its own save rewrites the host note's code block text on a short debounce after any `config.set()`. The gate is the view's `repairedConfig` field — the config object the last run handled — so a sibling view in the same file that has never rendered is repaired on its own first visible render, not when another view's render already ran the pass.
13. **`VALID_VIEW_VALUES` and `VIEW_DEFAULTS_TYPES` are the single source of truth for validation.** `VALID_VIEW_VALUES` is shared by `planViewConfigRepair()`, `cleanupTemplateSettings()`, and `getValidEnum()`. `VIEW_DEFAULTS_TYPES` is shared by `planViewConfigRepair()` and `cleanupTemplateSettings()` (not used by `getValidEnum()`). Adding a new enum option or field type requires updating only `view-validation.ts` and `constants.ts`.
14. **Templates participate at three resolution points.** Schema defaults (GUI), template gap-fill (`planViewConfigRepair`), and config fallbacks (`readBasesSettings`). All three use the same new-view detection and template source. The redundancy is a safety net — template gap-fill is primary, since it patches the live config via `config.set()` before settings are read.
