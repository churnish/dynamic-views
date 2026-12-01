---
title: Write path safety
description: Inventories all file write operations, documents allowed APIs, and lists invariants that prevent data corruption.
author: 🤖 Generated with Claude Code
updated: 2026-12-02
---
# Write path safety

See also: [`odkb/obsidian-api-quirks.md`](https://github.com/churnish/odkb/blob/main/obsidian-api-quirks.md)

All file write operations in Dynamic Views, the APIs they use, and the invariants that prevent data corruption. Consult before adding new write paths or modifying existing ones.

## Allowed write APIs

| API                                            | Use case                                             | Safety                                |
| ---------------------------------------------- | ---------------------------------------------------- | ------------------------------------- |
| `processFrontMatter()`                         | YAML property changes in `.md` files                 | Atomic, Obsidian-managed YAML         |
| `Plugin.saveData()`                            | Plugin config (`data.json`)                          | Obsidian-managed                      |
| `app.saveLocalStorage()`                       | Per-device UI state and caches (no file touched)     | Obsidian-managed, vault-scoped        |
| `vault.create()`                               | New file creation only                               | Collision-safe via `getAvailablePath` |
| `config.set()`                                 | Bases-native YAML keys in `.base` files              | Delegates to Obsidian's writer, but per-instance and debounced — see paths 1 and 5 |
| `editor.replaceRange()` / `replaceSelection()` | Cursor-position insertions                           | Reversible via undo                   |

## Prohibited APIs

### Obsidian plugin guidelines

Required by Obsidian's plugin review process:

- `FileSystemAdapter` direct access without `instanceof` guard — crashes on mobile (`CapacitorAdapter`)
- `vault.adapter.*` over `vault.*` — Vault API has caching and serial operation safety
- Manual YAML parsing of `.md` frontmatter — use `processFrontMatter()` instead
- Manual plugin data I/O — use `Plugin.loadData()` / `Plugin.saveData()` instead

### Self-imposed

Not required by Obsidian guidelines, but enforced in this plugin for safety:

- `vault.modify()` — non-atomic, races with `vault.process()`
- `vault.adapter.write()` / `adapter.writeBinary()` / `adapter.append()` — raw filesystem, bypasses caching
- `vault.delete()` / `vault.trash()` / `vault.rename()` — the plugin must NEVER delete, trash, or rename user files

## Write path inventory

### 1. `.base` view initialization and repair — `config.set()`

- **Location**: [src/bases/view-config-repair.ts](../../src/bases/view-config-repair.ts), `planViewConfigRepair()`; applied by [src/bases/card-view-shared.ts](../../src/bases/card-view-shared.ts), `CardViewShared.repairConfig()`
- **Trigger**: The first visible render of each config object — Grid and Masonry both call `repairConfig()` from `processDataUpdate()` right after the hidden-pane bail, before settings are read
- **Target**: The live config object, patched key by key with `config.set(key, value)` and persisted through the owning instance's own save — never an outside write to the file it lives in. An outside write makes Obsidian reload the open file into a new query (see `odkb/obsidian-api-quirks.md`): unsaved edits are replaced rather than merged, and the view settings menu keeps writing to the config it was opened with, restoring the old query on its next edit. Measured as lost initialization, a cleared title returning, and a first change snapping back. Skipped for a config with no `.base` file backing it — a ` ```base ` code block, whose own save rewrites the host note's code block text 100ms after any `set`, an automatic write to a note that invariant 1 forbids
- **Scope**: `planViewConfigRepair()` runs, purely, against a clone of the config's current record: maps the retired `id` marker and `_dynamic-views-initialized: true` to `newView: false`; for a still-uninitialized record, gap-fills absent template keys, seeds `titleProperty: file.name` when that key is absent, and marks `newView: false`; on a Grid ↔ Masonry switch with no `minimumColumns` stored, writes the value the view was showing; then deletes this plugin's own retired keys (`RETIRED_VIEW_KEYS`) and wrong-typed values, rewrites a numeric `minimumColumns` to `'one'`/`'two'`, resets invalid enums, drops default-equal keys, and normalizes `embeddedHeight`. Only `VIEW_DEFAULTS` keys are ever type-, enum- or default-checked. The returned diff (changed/added key → value, removed key → `null`) is applied to the live config in order
- **Guards**: skipped for a fileless config, and when the config exposes no `getAll()`; applied once per config object (field `repairedConfig`); only reachable from a visible render
- **Scope is per config, not per file**: a sibling card view in the same `.base` that has never rendered is initialized and repaired on its own first visible render, not when another view in the file renders
- **Concurrency**: measured residual — a standalone tab and a visible embed opened together on a view that is uninitialized on disk both initialize it (the embed's hidden Live Preview instance is skipped by the visible-render guard). A `cardSize` edit made in the tab at +825ms was lost when the embed's flush at +1375ms, carrying only the embed's own initialization, reloaded the tab. Needs two visible instances initializing the same view together plus an edit inside the embed's flush window; no human-paced flow reaches it. A first-come-first-served claim — the first instance to render an uninitialized view writes, the others stand down — was measured and does not remove this residual: it keeps an edit in the tab when the tab renders first, still loses it when the embed renders first, and makes a title cleared in the stand-down instance come back. Which instance renders first is not controllable
- **Behavior change from the old file-wide pass**: a picker-cleared key — present in the live config with value `undefined` — now counts as present, so on an uninitialized view it blocks both its template value and the title seed. The user's clear beats the template
- **Accepted risk**: the `RETIRED_VIEW_KEYS` denylist only ever deletes this plugin's own historically-retired keys — Obsidian's own layout keys and other plugins' Bases view keys are never deleted, so there is no forward-compatibility risk from Obsidian adding new Bases-native view keys. A native key that shares a Dynamic Views name (`cardSize`, `imageFit`) is type- and enum-checked like the plugin's own, and never dropped as default-equal. The accepted risk is narrower: a key this plugin retires in a future version needs its own entry added to the denylist, or it lingers in any `.base` file that already stored it

### 2. Markdown checkbox toggle — `processFrontMatter()`

- **Location**: [src/bases/shared-renderer.ts](../../src/bases/shared-renderer.ts)
- **Trigger**: User clicks a checkbox property on a card
- **Scope**: Sets a single boolean in the note's YAML frontmatter, under the property name with its `note.` prefix stripped
- **Guards**: only a note property's checkbox gets the listener (`isNoteProperty()` in [property-helpers.ts](../../src/core/property-helpers.ts)): a `formula.` or `file.` value has no key in the note's properties, and writing one would add a stray key such as `formula.done`, so its checkbox is disabled and read-only. `instanceof TFile` check before write
- **Mitigation**: `.catch()` logs errors to console, preventing silent UI/data desync

### 3. Plugin data — `Plugin.saveData()`

- **Location**: [src/persistence.ts](../../src/persistence.ts), `PersistenceManager.save()`
- **Trigger**: Any plugin settings or template change
- **Scope**: Writes sparse plugin config to `data.json` — `pluginSettings` and `templates` only. Per-view UI state moved out to localStorage (path 6)
- **Guards**: Input sanitization via `sanitizeObject`; `searchQuery` truncated to 500 chars. An unchanged plugin settings or template write is skipped, and a failed template save restores the in-memory templates it replaced before rejecting, so memory matches `data.json`

### 4. New file creation — `vault.create()`

- **Location**: [main.ts](../../main.ts) (commands)
- **Trigger**: User invokes create command
- **Scope**: Creates new `.md` or `.base` files with template content. A new `.base` is written complete: `createBaseFile()` folds `planViewConfigRepair()`'s patch — title seed, template gap-fill, `newView: false` — into the view before `vault.create()`, so its first render has nothing to set (path 1)
- **Guards**: `getAvailablePath` / `getAvailableBasePath` prevents name collisions; `try/catch` with Notice

### 5. Bases config — `config.set()`

- **Location**: [src/bases/card-view-shared.ts](../../src/bases/card-view-shared.ts), `CardViewShared.handleTemplateToggle()`
- **Trigger**: Template toggle reset on render, user toggle
- **Scope**: Sets `saveAsDefaultSettings` key in `.base` YAML — one of two `config.set()` writers left in the plugin, alongside the view repair patch in path 1
- **Guards**: writes only from a visible pane — with the toggle ON, `isPaneHidden()` returns before any write, since an embed's hidden Live Preview instance holds its own copy of the query and a write would flush it, the same reason the repair in path 1 runs only from a visible render. A ` ```base ` code block, which has no `.base` file, returns before that. A 3s cooldown after each transition keeps a phantom re-fire from saving the template twice — see "Saving a template" in [settings-resolution.md](settings-resolution.md#saving-a-template)
- **Save model**: A standalone `.base` tab debounces its save 2000ms from the first pending change and, at flush, serializes whatever its query currently holds — a `set()` reaches disk only if it is still live in that query when the debounce fires. An embedded view (`![[file.base]]`) debounces 1000ms and writes the query object its last change belonged to — even after a write from elsewhere has reloaded it into a newer one — and reloads on every change to the file, its own writes included. See `odkb/obsidian-api-quirks.md` for the full save/reload model of each open form
- **Concurrency**: measured residual — two visible instances of the same file, both initializing at once, each flush on their own schedule; an edit in one can be reloaded away by the other's earlier flush before its own debounce fires. See path 1 for the measured numbers

### 6. Per-device state — `app.saveLocalStorage()`

Two stores, neither of which touches a file. Both are vault-scoped by Obsidian and never sync.

| Store | Key | Location | Trigger | Scope |
|---|---|---|---|---|
| Group folds | `dynamic-views-group-fold-<base path>` | [src/core/group-fold-store.ts](../../src/core/group-fold-store.ts), `saveGroupFolds()` | Group collapse toggle, fold all, unfold all | `{ [viewName]: string[] }` — the collapsed group keys of every view in one `.base` file |
| Image aspect ratios | `dynamic-views-aspect-ratios` | [main.ts](../../main.ts) wires the IO; [src/core/image-loader.ts](../../src/core/image-loader.ts) owns the store | Debounced after an image resolves, and after eviction | `{ [src]: ratio }`, capped at `MAX_PERSISTED_RATIOS` newest entries |

- **Guards**: both stores validate the loaded shape and fall back to empty rather than throwing — `loadLocalStorage()` is typed `any` and the data is user-editable. `saveGroupFolds()` is a no-op without a base path, so a ` ```base ` code block persists nothing.
- **Native key isolation**: native Bases keeps its own folds under `bases-group-fold-<path>`. The plugin's prefix differs, so the two stores never read or overwrite each other.
- **Orphan sweep**: fold keys are path-scoped, so a deleted or renamed `.base` would leave its record behind forever. `pruneGroupFolds()` (`group-fold-store.ts`) runs once, from `main.ts`'s `onLayoutReady` callback, and removes every key starting with `<appId>-dynamic-views-group-fold-` whose remaining path fails `vault.getFileByPath()` — matching native, which sweeps its own `bases-group-fold-` keys at `onLayoutReady` the same way.
  - **Layout-ready, not `onload`**: asking whether a stored path resolves needs the file index populated.
  - **A startup sweep, not a `delete` listener**: a sync client delivers a rename as delete-then-create, so a delete event cannot be trusted to mean the file is gone, while asking whether the path resolves right now needs no such trust.
  - **Through `window.localStorage`**: `app.loadLocalStorage()`/`saveLocalStorage()` address one key at a time and cannot enumerate, and the lint config restricts the bare `localStorage` global. The sweep builds its prefix from `app.appId` as that pair does, so it stays vault-scoped.
  - **Verified across a restart**: a planted orphan was removed; a live record and an unrelated key of the plugin's own were kept; native's own orphan was cleared by Obsidian itself, not by this sweep.

### 7. Editor insertion — `editor.replaceRange()` / `replaceSelection()`

- **Location**: [main.ts](../../main.ts)
- **Trigger**: User insert command, card drag-and-drop into editor
- **Scope**: Inserts query template or wiki link at cursor position

## Invariants

1. **All writes to user `.md` files MUST be user-initiated.** No automatic background writes to notes.
2. **Fire-and-forget writes MUST have `.catch()` handlers** to prevent silent UI/data desync.
