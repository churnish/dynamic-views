---
title: Write path safety
description: Inventories all file write operations, documents allowed APIs, and lists invariants that prevent data corruption.
author: 🤖 Generated with Claude Code
updated: 2026-09-22
---
# Write path safety

See also: [`odkb/obsidian-api-quirks.md`](https://github.com/churnish/odkb/blob/main/obsidian-api-quirks.md)

All file write operations in Dynamic Views, the APIs they use, and the invariants that prevent data corruption. Consult before adding new write paths or modifying existing ones.

## Allowed write APIs

| API                                            | Use case                                             | Safety                                |
| ---------------------------------------------- | ---------------------------------------------------- | ------------------------------------- |
| `vault.process()`                              | Atomic read-modify-write for `.base` and `.md` files | Atomic, serialized                    |
| `processFrontMatter()`                         | YAML property changes in `.md` files                 | Atomic, Obsidian-managed YAML         |
| `Plugin.saveData()`                            | Plugin config (`data.json`)                          | Obsidian-managed                      |
| `app.saveLocalStorage()`                       | Per-device UI state and caches (no file touched)     | Obsidian-managed, vault-scoped        |
| `vault.create()`                               | New file creation only                               | Collision-safe via `getAvailablePath` |
| `config.set()`                                 | Bases-native YAML keys in `.base` files              | Delegates to Obsidian's writer, but per-instance and debounced — see path 5 |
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

### 1. `.base` file cleanup — `vault.process()` + `stringifyYaml()`

- **Location**: [src/bases/utils.ts](../../src/bases/utils.ts), `cleanUpBaseFile()`
- **Trigger**: Automatic on the first render of each view name a view instance serves (`cleanUpForView()` in `card-view-shared.ts`)
- **Target**: `getConfigBaseFile(this.config)` — the `.base` the view's own config is saved into, NOT the file the rendering leaf owns. For an embed those differ: the leaf owns the host note, and the view initializes only because the pass follows the config. A ` ```base ` code block resolves to `null` and is rejected on the function's first line
- **Scope**: Parses `.base` YAML, removes stale Dynamic Views keys, resets invalid enums, and — for a view not yet marked initialized — fills absent keys from the template, seeds `titleProperty` when that key too is absent, and stamps `newView: false`, then re-serializes
- **Guards**: `try/catch` on `parseYaml` returns original content; `changeCount === 0` skips rewrite; caller-view guard prevents race with an unflushed new view
- **Concurrency**: One `![[file.base]]` line yields several live view instances, each running its own pass against the same file. `vault.process()` is a read-modify-write on a single serialized adapter queue, so they converge — the first writes and the rest find nothing to do
- **Accepted risk**: `ALLOWED_VIEW_KEYS` allowlist strips unrecognized keys — forward-compatibility risk if Obsidian adds new Bases-native view keys, accepted to prevent stale key accumulation

### 2. Markdown checkbox toggle — `processFrontMatter()`

- **Location**: [src/bases/shared-renderer.ts](../../src/bases/shared-renderer.ts)
- **Trigger**: User clicks a checkbox property on a card
- **Scope**: Sets a single boolean in the note's YAML frontmatter
- **Guards**: `instanceof TFile` check before write
- **Mitigation**: `.catch()` logs errors to console, preventing silent UI/data desync

### 3. Plugin data — `Plugin.saveData()`

- **Location**: [src/persistence.ts](../../src/persistence.ts), `PersistenceManager.save()`
- **Trigger**: Any plugin settings or template change
- **Scope**: Writes sparse plugin config to `data.json` — `pluginSettings` and `templates` only. Per-view UI state moved out to localStorage (path 6)
- **Guards**: Input sanitization via `sanitizeObject`; `searchQuery` truncated to 500 chars

### 4. New file creation — `vault.create()`

- **Location**: [main.ts](../../main.ts) (commands)
- **Trigger**: User invokes create command
- **Scope**: Creates new `.md` or `.base` files with template content
- **Guards**: `getAvailablePath` / `getAvailableBasePath` prevents name collisions; `try/catch` with Notice

### 5. Bases config — `config.set()`

- **Location**: [src/bases/utils.ts](../../src/bases/utils.ts), `handleTemplateToggle()`
- **Trigger**: Template toggle reset on render, user toggle
- **Scope**: Sets `isTemplate` key in `.base` YAML — the only remaining `config.set()` writer
- **Why only one**: `config.set()` does not write a key. Each live instance holds its own config and its own 1000ms-debounced `requestSave`, which serializes the whole-file query object that instance captured — so a flush lands a pre-change snapshot over anything written meanwhile, including path 1's marker, seed and template. Measured: a `cardSize` set 503ms after a `vault.process()` pass was gone by the time the debounce flushed at 1005ms. An `embeddedHeight` normalizer that wrote through `config.set()` on the same file in the same render was deleted for exactly this; `cleanUpBaseFile()`'s sparse pass already normalizes that key

### 6. Per-device state — `app.saveLocalStorage()`

Two stores, neither of which touches a file. Both are vault-scoped by Obsidian and never sync.

| Store | Key | Location | Trigger | Scope |
|---|---|---|---|---|
| Group folds | `dynamic-views-group-fold-<base path>` | [src/core/group-fold-store.ts](../../src/core/group-fold-store.ts), `saveGroupFolds()` | Group collapse toggle, fold all, unfold all | `{ [viewName]: string[] }` — the collapsed group keys of every view in one `.base` file |
| Image aspect ratios | `dynamic-views-aspect-ratios` | [main.ts](../../main.ts) wires the IO; [src/core/image-loader.ts](../../src/core/image-loader.ts) owns the store | Debounced after an image resolves, and after eviction | `{ [src]: ratio }`, capped at `MAX_PERSISTED_RATIOS` newest entries |

- **Guards**: both stores validate the loaded shape and fall back to empty rather than throwing — `loadLocalStorage()` is typed `any` and the data is user-editable. `saveGroupFolds()` is a no-op without a base path, so a ` ```base ` code block persists nothing.
- **Native key isolation**: native Bases keeps its own folds under `bases-group-fold-<path>`. The plugin's prefix differs, so the two stores never read or overwrite each other.

### 7. Editor insertion — `editor.replaceRange()` / `replaceSelection()`

- **Location**: [main.ts](../../main.ts)
- **Trigger**: User insert command, card drag-and-drop into editor
- **Scope**: Inserts query template or wiki link at cursor position

## Invariants

1. **All writes to user `.md` files MUST be user-initiated.** No automatic background writes to notes.
2. **`parseYaml` failures MUST return original content unchanged.** Never propagate parse errors into file writes.
3. **Fire-and-forget writes MUST have `.catch()` handlers** to prevent silent UI/data desync.
