---
title: Config reactivity
description: How config changes propagate from onDataUpdated through dirty-checking, render hash comparison, and the CSS fast-path to re-render decisions — covers all hash inputs (formula edits included), the drawn fold set the surgical collapse and expand record and the heading toggles that wait for a load, formula results that change with no edit, stale config guards, incremental update paths, plugin settings reactivity, the updates that wait for a batch or a pending full render, Masonry's relayout after a CSS change, why a view subscribes only once loaded, and the rebuild of views a plugin reload leaves stale.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
---
# Config reactivity

See also: [`odkb/electron-popout-quirks.md`](https://github.com/churnish/odkb/blob/main/electron-popout-quirks.md)

The plugin's reactivity pipeline decides what to re-render when a config value, file content, or plugin setting changes. It separates instant CSS updates from expensive DOM rebuilds and uses a composite render hash to skip redundant work. Both Grid and Masonry views share the same pipeline structure — file paths below reference `grid-view.ts` but the Masonry equivalents are structurally identical. The pure computation steps (render hashes, entry mtime diffing, custom-class application, late-config rechecks) and the choice of render path (`chooseRenderPath()`) live in `change-detection.ts`; each path's body stays in the views.

## Pipeline overview

```
Obsidian fires onDataUpdated()
  │
  ├─ applyCssOnlySettings()          ← immediate, no throttle
  ├─ initializeTextPreviewClamp()    ← re-measure clamped text (textPreviewLines changed)
  │
  └─ queueMicrotask → processDataUpdate()
       │
       ├─ shouldProcessDataUpdate()  ← hybrid throttle (may reject)
       ├─ guards: !data              ← bail if no data yet
       ├─ guards: isLoading, fullRenderPending
       │                             ← wait: replayed once the batch or full render is done
       ├─ repairConfig()             ← first visible render of each config object
       ├─ readBasesSettings()        ← 3-layer merge + stale guards
       ├─ build renderHash           ← 9-component config composite
       ├─ detectEntryChanges()       ← entry adds/removes/reorders/edits
       │
       └─ chooseRenderPath()         ← change-detection.ts, first match wins
            │
            ├─ skip: renderHash unchanged + fold set drawn + entries unchanged + cards exist
            │    └─ EARLY RETURN (skip re-render)
            │
            ├─ in-place: changedPaths > 0 + renderHash unchanged + fold set drawn + order unchanged + groups kept
            │    └─ updateCardsInPlace()  ← incremental content update
            │
            ├─ reorder: only the property order moved
            │    └─ updatePropertyOrder() ← surgical property reorder
            │
            └─ full: otherwise
                 └─ FULL RE-RENDER
```

## Updates that wait

An update that reaches `processDataUpdate()` while a render is under way does not run: it sets `pendingDataUpdate` and returns, ahead of the hidden-pane check, the version bump and the abort. `consumePendingDataUpdate()` (`CardViewShared`) replays it through `onDataUpdated()`, with the throttle stamp zeroed so the replay is not rejected as a duplicate, and returns whether it replayed.

- **While a batch holds `isLoading`**: the batch replays the update when it settles or bails. A full render under it would corrupt the batch's state.
- **While a full render is pending (`renderState.fullRenderPending`)**: up from the render's hash claim until its content load returns and its tail begins drawing. The render's `finally` replays the update after the tail has drawn, or after a throw or the abort, unless unload aborted it.
- **Why the full render waits too**: it claims its hashes before `await loadContentForEntries()`. An update that ran during the load bumped `renderState.version`, which stopped the render at its post-await check, then matched the stopped render's claims and took the early return or the reorder fast path over cards that render never rebuilt, so its change was never drawn.
- **One replay**: the replay reads the current `this.data` against the claims of the render that just drew, so any number of waiting updates collapse into one replay of the latest state.
- **No claim over undrawn cards**: a render that throws past its claim un-claims its own hash (`invalidateRender()`), as the abort branch does, so the replay renders in full.
- **Heading toggles wait too**: a group heading toggled while a full render is pending, or while a batch or a surgical expand is loading, flips the fold state and its heading and sets `pendingDataUpdate` without reaching `processDataUpdate()`. The expand's load replays it when it ends, as a batch's settle does. A pending render's reload loop picks the flip up and its tail claims the live fold set, so the replay is a skip; after a batch or an expand, or a render that threw, the replay is the full render that draws the fold. See [grid-layout.md](grid-layout.md#folds-racing-loads).
- **No batch under a pending full render, nor under an expand's load**: `checkAndLoadMore()` returns while either is under way, since a batch bumps the version a pending render checks and moves the window an expand draws into. Grid's tail lowers the flag first, so the fill check at its end runs; Masonry's runs a frame later, from `setupInfiniteScroll()`. An expand's end runs the check it held back (`requestFillCheck()`).
- **A replay ends the batch chain**: the replay runs a microtask late, so the settle that replayed — a batch's, Masonry's per-group layout, an expand's end — skips its own same-task fill check, which would start a batch against cards drawn under the old fold set or result. Every path the replay can take ends in its own fill check: the full render's tail, `endSkipPath()`, and the ends of the in-place and reorder paths.
- **Scroll**: the tail records where it left the pane (`ScrollPreservation.recordCurrentPosition()`) as its last scroll step. The saved position otherwise follows a scroll a frame later, and a replay in the same task taking the early return or the reorder fast path, both of which restore the saved position, would put back the position from before the render.
- **Shuffle target**: the full render takes `pendingShuffleScroll` into a local before its load, so a shuffle made while it loads keeps its target for the replay.
- **Cost, accepted**: an update that needs a full render of its own no longer cuts a pending one short. It waits out that render's content load, the pending render draws its now-stale state, and the replay draws again — one extra full render per wait, however many updates waited. On a phone the wait is the cold load: about 9-11 ms per note not yet read this app session (344 ms for 40 notes, 2-3 s for 250).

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

`applyCssOnlySettings()` runs synchronously inside `onDataUpdated()`, before the microtask-deferred `processDataUpdate()`. This provides instant visual feedback for settings that only affect CSS custom properties. Both views run it through `CardViewShared.applyCssFastPath()`, which also runs the follow-up pass a changed write needs (the clamp below); Grid diffs the image ratio around that call for its row equalization.

**CSS-only settings** (`CSS_ONLY_SETTINGS_KEYS`, exported from `change-detection.ts`, built from `constants.ts`'s `NON_COLOR_CSS_ONLY_SETTINGS_KEYS`):

| Setting | CSS mechanism |
|---|---|
| `textPreviewLines` | `--dynamic-views-text-preview-lines` |
| `imageRatio` | `--dynamic-views-image-aspect-ratio` |
| `imageSize` | `--dynamic-views-thumbnail-size` |
| `imageDisplayMode` | `.poster-mode-fade` / `.poster-mode-overlay` class toggle |
| `tint` | `.tint-dark` / `.tint-light` / `.tint-adapt` class toggle |
| `imageFit` | `.image-fit-crop` / `.image-fit-contain` class toggle |
| `subtitlePosition` | `.dynamic-views-subtitle-position-above` / `-below` class toggle, which flips flex `order` inside `.card-title-block` |
| `showShadowOnHoverOnly` | `.dynamic-views-card-shadow-hover-only` class toggle, which drops the resting shadow from every card not interacting. The fast path tests the raw value against `true`, so an absent key writes the class off, the default |

These are excluded from the settings hash so they don't trigger a full DOM rebuild.

`applyCssOnlySettings()` also handles `titleLines` (sets `--dynamic-views-title-lines` + `title-single-line` class), `subtitleLines` (sets `--dynamic-views-subtitle-lines` + `subtitle-single-line` class) and `interactToShowDetails` (toggles `poster-static` class with clipping logic). These are NOT in `CSS_ONLY_SETTINGS_KEYS` — they remain in the render hash and trigger a full re-render too, but the CSS is applied eagerly for instant visual feedback.

**Enum keys take the default**: the four display-mode enums substitute the default for an absent key, where the color keys skip it and keep the previous class. Sparse storage drops a key set back to its default, and the poster re-clip keys off this function's writes, so a skipped key would leave the change to `applyViewContainerStyles()`, which does not run it. The cost is the default for one update on a stale duplicate read.

**Text preview clamp**: a `textPreviewLines` change re-runs `initializeTextPreviewClamp()` over the container in the same task (`applyCssFastPath()`), and any other fast-path update skips it. A clamp pass skips content-hidden cards, recording each whose preview holds paragraphs (`markStaleTextPreviewClamp()` in `content-visibility.ts`), and the card's reveal clamps it (`CardViewShared.unhideCard()`, then `catchUpRevealedPasses()`), ahead of its gradients and poster clip. The plugin settings path's `remeasureTextMetrics()` (below) is caught up the same way.

## Settings reading: `readBasesSettings()`

Called from `processDataUpdate()`. Merges settings from multiple layers (highest priority first):

```
config.get(key)  →  templateOverrides  →  VIEW_DEFAULTS (+ layout's minimumColumns default)  →  pluginSettings
```

See `settings-resolution.md` for the full merge pipeline and type coercion rules.

### Stale config guards

Obsidian fires duplicate `onDataUpdated()` callbacks ~150-200ms later with stale cached values. Two enum fields have fallback guards to prevent visual flicker:

- **`imageFormat`**: Validated against `['thumbnail', 'cover', 'poster', 'backdrop']`. If stale/invalid → falls back to `previousSettings.imageFormat`, then to the default.
- **`propertyNames`**: Validated against `['hide', 'inline', 'above']`. Same fallback chain.

The caller passes `this.lastRenderedSettings` as the fallback source, which stores the last successfully resolved settings.

## Render hash

The render hash is a 9-component string built from the **config-level** inputs that affect card DOM structure, computed by `computeRenderHashes()` in `change-detection.ts` (which also returns `settingsHash`, `propertySetHash`, `settingsHashExcludingOrder` and `renderHashExcludingOrder`). If the hash is unchanged AND the fold set is the one drawn AND the entry set is unchanged AND cards are already rendered, the view skips re-rendering entirely.

### Hash components

| # | Component | What it detects |
|---|---|---|
| 1 | `settingsHash` | Any non-CSS-only setting change |
| 2 | `groupByProperty` | Group-by property change or enable/disable |
| 3 | `sortMethod` | Entry-level sort field/direction change |
| 4 | `groupOrderHash` | Group sort order change (group key sequence) |
| 5 | `displayHash` | A change to a rendered display setting (`RENDERED_DISPLAY_KEYS`) |
| 6 | `colorPropertyHash` | A color setting entering, leaving or re-pointing Property mode — see below |
| 7 | `formulasKey` | An edit to any of the base's formulas — see below |
| 8 | `isShuffled` flag | Shuffle toggle |
| 9 | `shuffleGeneration` | A reshuffle — a count of shuffle-order writes, never the order itself, which would build a string of every path on every update |

`visibleProperties` is folded into `settingsHash` rather than appended separately, as are `sortMethod` and `groupByProperty`. The fold set is in no hash — see [The drawn fold set](#the-drawn-fold-set-lastdrawnfolds).

### Entries are NOT in the hash

The hash carries **no entry data** — no paths, no mtimes. Entry churn (additions, removals, reorders, content edits) is detected exclusively by `detectEntryChanges()`, which the view calls on every update cycle regardless. Embedding a `path:mtime` segment duplicated that work: building the string cost an O(n) map + join over every entry on every cycle, and at 5,000 entries dominated the hash block entirely.

Two consequences worth knowing:

- **The early-return guard must test entry state itself** — the hash no longer implies it. See below.
- **The hash can never be the empty string.** It always contains `settingsHash` (minimally `{}`) and the literal `\0\0` separators between its components, so the `lastRenderHash = ''` that `CardViewShared.invalidateRender()` writes remains an effective sentinel. Every forced full render goes through that method — a popout move, a hidden-view replay, fold-all, unfold-all, and an aborted or thrown render un-claiming its own hash — which also clears `lastRenderHashExcludingOrder`, so the reorder fast path cannot match either. It leaves the settings hashes alone, so a forced render is not read as a settings change and keeps scroll and the content caches. A fold set changed without being drawn needs no forcing: `lastDrawnFolds` catches it (see [The drawn fold set](#the-drawn-fold-set-lastdrawnfolds)).

### `settingsHash` internals

Built from all settings EXCEPT `CSS_ONLY_SETTINGS_KEYS`, `RENDER_INERT_PLUGIN_KEYS`, and every `DisplaySettings` key — both the CSS-only ones and the rendered ones, the latter reaching `renderHash` through `displayHash` instead. Also includes `visibleProperties`, `sortMethod`, and `groupByProperty` for redundancy (these affect both hash and settings).

`_displayNameMap` is excluded as well. It names every property present in the view's notes, so hashing it made a property appearing on or vanishing from any note pass for a settings change, which restarted a deep scroll from the first batch. The labels a render actually prints ride in `propertyLabels` instead: `propertyLabelsKey()` reads each shown property's display name, plus the group-by property's, from the base's config, sorted so a pure reorder still reaches the reorder fast path. A rename moves it, and so does a property shown or hidden, since it lists the shown set. It rides in `settingsHash` and `renderHashExcludingOrder`, never `settingsHashExcludingOrder`.

### `settingsHashExcludingOrder`

`settingsHash` without the property list — `visibleProperties` and `propertyLabels`: the same filtered settings, `sortMethod`, `groupByProperty` and ordering key. A reorder, a property shown or hidden, or a rename leaves it unchanged. No setting is derived from property positions any more — `titleProperty` and `subtitleProperty` are stored property names — so nothing else needs leaving out.

It decides whether a full render drops the text preview and image caches and, past the first batch, resets `virtualItemCount` and `scrollTop` to 0 (see [Full re-render](#full-re-render)), and so gates the formula-result comparison, whose per-file drops that supersedes (see [Formula results that change with no edit](#formula-results-that-change-with-no-edit)). Neither cache depends on which properties are shown, so the property list stays out. A property the order no longer holds still drops them when it was the text preview property: `readBasesSettings()` blanks that setting, which moves the settings JSON. The image property is never blanked, so hiding it from the order keeps both caches. The reorder fast path reads `renderHashExcludingOrder`, which is built on it.

### `renderHashExcludingOrder`

`settingsHashExcludingOrder` plus `propertyLabels`, components 4–9 above and the title split key: every render hash input except the property order, and of the order only which rows sit above the title and the text preview. A pure reorder within those moves `renderHash` but not this hash, which is how both views detect a reorder-only change (`renderState.lastRenderHashExcludingOrder`, recorded beside `lastSettingsHashExcludingOrder`). The labels ride here although `settingsHashExcludingOrder` leaves them out, so a rename sharing an update with a reorder keeps it off the reorder path.

**The title split key** (`titleSplitKey()`, appended to this hash only — `renderHash` already carries the whole order): from `titleSplitRow()`, the row names before `CardData.titleRow` without the subtitle's, sorted and joined with `\0`, or `''` when the title is first or absent; then `\0\0` and the row names before the text preview property's row, sorted, leaving out the title, subtitle and text preview properties, read off the settings (importing `getPropertiesRenderedElsewhere` from `shared-renderer.ts` would make an import cycle), `''` when the order holds no text preview property. A reorder within those sets keeps the fast path; one across the title or the text preview takes the full render:

- **Across the title**: `rerenderProperties()` neither creates nor removes `.card-lead` nor moves `.card-previews`, so the fast path would leave rows on the wrong side of the title. Moving the title itself, or a smart timestamp title across a row, changes the set too. The subtitle's place decides nothing, so moving it across the title keeps the fast path, while the text preview's name stays in, since it moves the previews into or out of the lead.
- **Across the text preview**: the move changes card height with side by side on (+24.9px measured), with a URL property at phone sizes, through the URL button's block reserve and the text preview rewrapping (0 or +15px), and with names above, where the body's 8px gap gives way to the container's 12px (4px, up to 19px at phone sizes with a URL). Unmounted cards would keep stale heights, and a full render for every such move is simpler than gating it.
- **Inverted properties** already keep every reorder off the fast path (`invertPairingForProperty`).

It replaced `settingsHashExcludingOrder` in that gate because `updatePropertyOrder()` redraws only the property rows of mounted cards and then claims `renderHash`. Gated on the settings hash alone, a reorder processed in the same update as a display setting, a Property color, a shuffle or a group order change — a throttle trailing call, a hidden-view or `isLoading` replay, a batched `.base` edit — took the reorder path, and the other change was lost. A forced full render (a popout move recreating observers, fold-all, unfold-all, a hidden-view replay) fails the gate too: `invalidateRender()` clears `lastRenderHashExcludingOrder`, so a reorder processed in the same update cannot downgrade it to a row rewrite. A fold set not drawn rides in no render hash, so the gate compares it on its own.

Both paths that draw — the full render and the reorder fast path — record all five hashes and the fold set (`lastDrawnFolds`, a copy of `collapsedGroups`) through `CardViewShared.claimRenderHashes()`, the full render recording `lastFormulasKey` beside it and claiming the fold set again as its tail begins drawing.

### The drawn fold set (`lastDrawnFolds`)

`renderState.lastDrawnFolds` is the fold set the cards show, as a set of collapse keys. Every update compares it with the live `collapsedGroups` through `sameFoldSet()` (`change-detection.ts`) beside the render hashes, but it is part of none of them. A set compares no encoding, so the order groups were folded in moves nothing, and a set holding only the empty-string key (a group value that serializes to `''`) differs from the empty set.

- **Why not in `renderHash`**: a group heading click on an idle view draws the fold surgically — `toggleGroupCollapse()` empties the group and its view's `evictGroupItems()` rebuilds `virtualItems`, the group index, the totals, `virtualItemCount`, `previousVirtualItemCount` and the offsets; `expandGroup()` loads the group's content and its view's `drawExpandedGroup()` builds and measures the group's cards — with no full render. Both handlers live on `CardViewShared`, each view supplying only those two hooks. In the hash, a surgical fold left `renderHash` apart from what the last full render claimed, so the next update after any fold or unfold — typically the user's next note edit — rebuilt every card instead of taking the in-place path, repairing nothing.
- **Who records it**: the full render and the reorder fast path through `claimRenderHashes()`, the whole set, copied from `collapsedGroups` in the task that compared it; the full render's tail again, a copy of the set it draws, since a heading toggled during the load moves it; a surgical collapse, a surgical expand that finished drawing, and an expand below a group the render budget cut short, which leaves its cards to the batches, through `CardViewShared.claimDrawnFoldSet()`, the one group. Before any render has claimed a set it claims nothing.
- **Why one group, not the current set**: `claimDrawnFoldSet()` adds or removes the toggled key in `lastDrawnFolds`. A snapshot of `collapsedGroups` marked every fold an earlier toggle had left to the next full render as drawn too, so after a bailed expand and a successful toggle of another group, the next update kept the stale groups.
- **What a mismatch does**: the early return, the in-place path and the reorder fast path each require `sameFoldSet(collapsedGroups, lastDrawnFolds)`, so a fold set changed without being drawn reaches the full render — unfold-all, a fold restore when a view switch loads the other view's folds, a heading toggle queued behind a load, an `expandGroup()` that returned before drawing (its group already holding drawn items, no matching group, no entries, or, once its content load returned, the render version moved, a new render replaced its group container, the group was folded again, or a toggle during the load queued an update), and a collapse whose heading had no group element to empty. Each stays mismatched until a full render draws it, whatever other groups are toggled meanwhile. The formula-result comparison and the cache drop do not read it: a fold changes no card's content.
- **One expand at a time**: a toggle during an expand's content load only flips the state and queues an update (`expandLoading` routes it). It moves no render version and detaches nothing, so the expand bails on finding `pendingDataUpdate` set instead, and its end replays the update. Drawing then would fill a group under a folded heading, or let two expands each draw into a window the other moved, leaving duplicate or misplaced items that every path short of a full render keeps.
- **Fold-all and unfold-all invalidate**: a heading flipped ahead of its cards — by an expand still loading, or by a toggle queued behind a batch or a pending render — can leave the live set equal to the one last drawn, which the comparison alone would pass, keeping that heading over the wrong cards.

### `colorPropertyHash`

A JSON array of `colorPropertyName()` (`view-colors.ts`) for every color setting: the picked property while the setting's dropdown reads `property`, else `''`. The dropdowns and their property keys are CSS-only, but the per-card colors a Property dropdown produces are resolved in `data-transform.ts`, which only the full render runs. The token moves on entering, leaving or re-pointing Property mode, and a color edit that changes neither moves nothing.

It is kept out of `settingsHash`, like `displayHash`: a settings change beyond the property list drops the text preview and image caches and, in a view scrolled past its first batch, resets `virtualItemCount` and `scrollTop` to 0, and no card color depends on either cache.

### `displayHash`

`JSON.stringify(RENDERED_DISPLAY_KEY_LIST.map((key) => settings[key]))` — a JSON array of the current value of every key in `RENDERED_DISPLAY_KEYS` (`change-detection.ts`), in `DisplaySettings` table order. These are the `DisplaySettings` keys a render actually reads — the text preview's omit-first-line mode, the list separator (property rows, the subtitle, and the list a title or text preview joins), the hide-missing and hide-empty modes, timestamp formatting (date, time and datetime formats, the two shortening toggles), image viewer disabled, image navigation disabling, letterbox bar trimming, and cover navigation mode. A change to any of them moves `displayHash`, and therefore `renderHash`, forcing a full re-render — but never `settingsHash`, so it skips the settings-changed branch that would otherwise drop every image outcome and, in a view scrolled past its first batch, reset `virtualItemCount` and `scrollTop` to 0.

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

A formula reading `now()`, `today()` or `this` changes its result with no edit to the formula and no note's mtime moving, so neither `formulasKey` nor `detectEntryChanges()` sees it. Native views redraw from the current entries on every update; the card views match that with `detectFormulaResultChanges()` (`change-detection.ts`), run through `CardViewShared.addFormulaResultChanges()` before the early-return guard whenever `formulasChanged` is false and `settingsHashExcludingOrder` has not moved. A settings change beyond the property list takes a full render that drops every cached text preview and image and rebuilds every card from the current entries, so the comparison would be discarded. Every other path keeps the caches and still runs it: a pure reorder, since `updatePropertyOrder()` redraws from each card's drawn entry, and a full render for a property shown or hidden, a display setting or a Property color, which needs the comparison's per-file cache drops. The gate reads the settings hash, not `renderHashExcludingOrder`, for that reason.

- **Why entry identity is the signal**: Bases caches each formula's result on the entry object, and builds new entry objects only when it re-runs the query — a filter edit, or the current file changing for `this`, which an unpinned standalone base does on every file open — or when the note itself changes. An unchanged entry object cannot have changed results, so it is skipped without evaluating anything.
- **What is compared**: for each loaded card (`virtualItems`) whose entry Bases replaced, the formulas the view reads (`shownFormulaIds()`: the shown properties, the properties the picker settings name, and the group-by property), between the entry the card was drawn from and the new one, with `Value.equals()`, which compares lists, objects, dates and links deeply. Bases evaluates a formula on its first read, so comparing an unshown one evaluated it for nothing — and a `now()` formula only another view of the base reads differed on every re-run, redrawing every loaded card.
- **What a difference does**: the path joins `changedPaths`, whose files' text preview and image caches `dropCachedContentFor()` drops, so the card redraws through `updateCardsInPlace()` like a note edit — scroll and batch kept, and only cards whose results differ redrawn. A re-run that changes no result redraws nothing.
- **Equal results**: every item of the path adopts the new entry, so the next update meets the same object and compares nothing. Without it a card kept the entry of the last full render, and every later update — a plain note edit included — compared its formulas again.
- **Cards past the window**: not compared. They are built from the current entry when a batch reaches them.

## Dirty-checking: early-return guard

The first arm of `chooseRenderPath()`:

```
renderHash === lastRenderHash
  && sameFoldSet(collapsedGroups, lastDrawnFolds)
  && orderUnchanged && changedPaths.size === 0
  && card container has children
→ SKIP re-render
```

The entry flags are collapsed into a local `entriesUnchanged`; `orderUnchanged` implies `pathsUnchanged` (same length, same path at every index), so it carries both. `detectEntryChanges()` runs before the guard, so they are always available. `pathsUnchanged` and `orderUnchanged` are load-bearing here — before entries were removed from the hash, an addition or reorder changed the hash implicitly; now nothing else would catch it.

When skipped, the view still:
- Restores CSS grid column count (may be lost on tab switch)
- Restores scroll position
- Checks if viewport is underfilled (CSS-only change may have changed card heights)

## Content-change detection

The `lastMtimes` map (`Map<string, number>`) tracks `file.path → file.stat.mtime` from the last render. On each update cycle (`detectEntryChanges()` + `commitMtimes()` in `change-detection.ts`):

1. Compare current mtimes against stored values
2. Files with changed mtimes → `changedPaths` set
3. Insertion order matches `allEntries` order (Bases sort order) — used for `orderUnchanged` check

`detectEntryChanges()` decides presence, position and mtime in a **single pass** over `allEntries`. The positional check walks the `lastMtimes` key iterator in lockstep instead of materializing a key array — the map's insertion order is the previous render's entry order by construction.

`commitMtimes()` runs only when the order or the path set changed (`!orderUnchanged`). Otherwise every key stays in place and `applyMovedMtimes()` writes only the mtimes that moved (`movedMtimes` from `detectEntryChanges()`), since `Map.set` on an existing key keeps its insertion position. `changedPaths` is not the source for this: formula-result paths join it with their mtime unmoved.

Two derived flags control the update path:

| Flag | Condition | Meaning |
|---|---|---|
| `pathsUnchanged` | Same set of file paths (any order) | No files added or removed |
| `orderUnchanged` | Same file paths in same positions | Sort order preserved |

## Update paths

### Full re-render

Triggered when settings changed, a formula changed, files were added/removed, or order changed. Clears all card DOM, rebuilds from scratch.

A re-render over cards already drawn shows each memory-cached picture in the render task that rebuilds its card, with no fade, so pictures already on screen stay visible through the rebuild — see [image-loading.md](image-loading.md#handleimageload).

The content caches and the batch reset follow `settingsHashExcludingOrder`, not `settingsHash`: only a settings change beyond the property list drops `contentCache.textPreviews` and `.images` and, in a view scrolled past its first batch, resets `virtualItemCount` and `scrollTop` to 0 (skipped for a delete). A reorder that reaches the full render — forced, or sharing its update with another change — and a property shown or hidden rebuild the cards with both caches and the scroll kept. A formula change drops the caches alone.

The end-of-view line goes in before the render restores scroll (`showEndIndicatorIfComplete()`): the rebuild dropped the old line, and a restore at the bottom edge against content short by its height clamps `scrollTop` a line up for good.

The pane returns to the top only when the user changed what the view shows (every other scroll restore, and their precedence in one render, is in [scroll-position.md](scroll-position.md)):

- **Sort or grouping**: `orderingChanged`.
- **The card set, through the query**: a search box change (`consumeSearchChange()`), or a filter edit or view switch (`consumeQueryScopeChange()`, keyed on the config object and both filter trees).

A change the notes alone made — a note created, deleted, edited into or out of the filters, or edited so the sort moves it, or a `this` filter following the open note — never goes to the top. Native Bases views keep only the pixel position there (their `onDataUpdated()` re-applies the previous scroll fraction), so a note landing above the visible cards shifts them down a slot. The card views go further and keep the cards on screen in place:

- **Anchored on a card the change left in place**: the same `redrawAnchor` a config change uses is captured, but `getScrollAnchor()` skips the cards the update moved or removed (`findMovedPaths()`: every previous card absent from the new entries, and every surviving card outside the longest run that kept its previous relative order), so it lands on the topmost card that stays put. `findMovedPaths()` runs only when this anchor will read it. The render restores that card to its old offset from the pane top, with `scrollTop` absorbing the difference.
- **Display index**: the window is expanded to hold the anchor from its position in display order (`displayIndexOf()`: collapsed groups skipped, shuffle order within each group), never its flat sort index, which in a grouped or shuffled view loaded hundreds of cards too many or none at all.
- **Moved, not changed**: skipping `changedPaths` instead fails whenever every card changes. A formula reading `this` does that on each `file-open` and on each rename of the open note — typing a new note's first line renames it once per keystroke under an auto-rename plugin — so no card was left to anchor on and the render fell back to the pixel position, which put a note landing above the pane 35 rows off in Grid.
- **Why not the pixel position**: a full render rebuilds the rows above at new heights. Measured in Grid before this anchor: an edit lifting a note from below the pane to the front of a modified-time sort kept `scrollTop` but landed 30 cards (6 rows) earlier.
- **Measured with it**: a note created above the pane, a note moving from below the pane to the front, and the top card itself moving to the front each kept the anchored card at its offset in both layouts (Grid 3000 → 3376 and 3000 → 3426, Masonry within 25px). In Grid the anchored card can move a column sideways, since every later card shifts a slot.
- **Not at the top edge**: there the pane stays at the top, and notes sorted to the front show, as in native Cards and Table and in a feed. `anchorsNoteDrivenRedraw()` drops the anchor when `scrollTop` is within a pixel of the top, unless a card holds focus as the update arrives: the focus restore never scrolls, so without the anchor that card would sit wherever the new notes pushed it. Anchoring there moved a Grid at the top 1139px down when 70 notes arrived at once, while native Cards and Table stayed at 0. See [scroll-position.md](scroll-position.md#native-bases-keeps-pixels-not-cards).
- **Keyboard delete**: keeps its own successor-focus restore (`deleteRender`), and any delete skips the batch reset through `takeDeletionOnlyChange()`.
- **Focus**: any other anchored render, this one or a config change's, puts back the focus its rebuild dropped — the card, its ring, or the control focused inside it — through `captureCardFocus()` and `restoreCardFocus()`, without scrolling. So does a note-driven render left at the top edge (`staysAtTop`), whose anchor decision precedes the content load, so a card focused during the load keeps its focus while the pane stays at the top. Any other render with no anchor moves the pane itself and restores nothing. See [keyboard-nav.md](keyboard-nav.md#focus-restore-after-a-redraw).

### Incremental content update (`updateCardsInPlace`)

**Conditions** (the second arm of `chooseRenderPath()`, which asks `changedCardsKeepGroups()` last, only once every other term holds): `changedPaths > 0` AND `renderHash === lastRenderHash` AND `sameFoldSet(collapsedGroups, lastDrawnFolds)` AND `!settingsChanged` AND `!formulasChanged` AND `orderUnchanged` AND `changedCardsKeepGroups()`.

- **Hash**: any other hash movement — a forced full render (`invalidateRender()`), a shuffle, a display setting, a group order change — takes the full render even when a note edit shares its update. The path claims no hash: the gate required it unchanged.
- **Fold set**: a fold set not drawn takes the full render too. A fold drawn surgically has been claimed, so the edit after it stays here.
- **Groups**: the flat order follows the sort alone, so a note edited into another group under a sort that ignores the group-by property keeps `orderUnchanged`. `changedCardsKeepGroups()` refuses it when a changed card left a group it is drawn in or joined a group with cards loaded.

Surgically updates only the changed cards:
1. The changed files' cache entries were already dropped by `dropCachedContentFor()`, which runs before every render path, since a full render reads the same caches
2. Async-load fresh text/image content for the changed files that have a card in the loaded window (`virtualItems`, mounted or not). A changed file past the window has nothing cached in the view any more, so it loads fresh when a batch reaches it
3. Rebuild `CardData` for each changed file in the window; an unmounted card keeps it for its next mount
4. If image changed → full card re-render (image layout affects card height)
5. If only text/properties changed → update title/subtitle/properties inline
6. Put back the focus steps 4 and 5 dropped by removing a focused card or property control, read after the load in step 2 (`captureCardFocus()`/`restoreCardFocus()`, see [keyboard-nav.md](keyboard-nav.md#focus-restore-after-a-redraw))

### Property reorder (`updatePropertyOrder`)

**Conditions** (the third arm of `chooseRenderPath()`): `settingsChanged` AND `propertySetUnchanged` AND `!settings.invertPairingForProperty` AND `orderUnchanged` AND `changedPaths.size === 0` AND `!formulasChanged` AND `sameFoldSet(collapsedGroups, lastDrawnFolds)` AND `renderHashExcludingOrder` unchanged.

The last two conditions keep every other render input that shares the update — a display setting, a Property color, a shuffle, a group order change, a fold set not drawn, a forced full render — on the full render, since this path redraws property rows alone and then claims `renderHash`. See [`renderHashExcludingOrder`](#renderhashexcludingorder).

`orderUnchanged`, not just the path set: the same notes in a new order with no mtime moved (a sort on a `this` or `now()` formula) would otherwise keep the cards where they are, and `commitMtimes()` has already recorded the new order, so no later update would see it.

The `invertPairingForProperty` guard is necessary because pairing inversion is position-dependent — reordering properties changes which pairs get inverted, affecting card height.

Rebuilds `CardData` for every loaded card and re-renders the property rows of mounted cards without full re-render — title and subtitle are left untouched, and card heights hold under a reorder within the rows above the title and within the rows above the text preview (when pairing inversion is off): a move across either takes the full render through the title split key (see [`renderHashExcludingOrder`](#renderhashexcludingorder)). After each card's rows, `resyncCardStructure()` re-derives its structural classes: the rebuild destroys the row carrying the URL clearance mark, and would leave `has-properties-bottom` as the old rows set it.

## Plugin settings reactivity

Display settings (a typed `DisplaySettings` slice of `PluginSettings` — see `types.ts`) reach the page and card rendering through two listeners on the same `PLUGIN_SETTINGS_CHANGE` workspace event, which `PersistenceManager.setPluginSettings()` fires after every sparse save. There are no `MutationObserver`s in this path — the plugin writes its own settings directly, through an event it controls, so there is nothing to observe for out-of-band DOM changes.

1. **Page-level (`main.ts`)**: registers its `PLUGIN_SETTINGS_CHANGE` listener before any Bases view type is registered, so `Events.trigger`, which calls listeners in registration order (Obsidian 1.14.2), always calls it before a view's own listener — a view's synchronous re-clip would otherwise measure the previous styles. On load and on every change, it calls `applyDisplayStyles()` (`display-styles.ts`) against every open document (main window and popouts) — never just the main window, because Obsidian mirrors main-body classes and inline styles into popouts only at the next microtask, which would leave an already-open popout measuring stale styles for one task.
2. **Render-level (`card-view-shared.ts`)**: `bindPluginSettingsListener()`, registered by `registerSharedListeners()`, which both views' `onload()` call at the same point, reacts to the same event:
   - Every changed key in `RENDER_INERT_PLUGIN_KEYS` (`allChangesRenderInert()`) → returns early, once the swipe-prevention and full-screen mount/unmount sync above it have run.
   - Every changed key CSS-only or render-inert (`allChangesCssOnlyOrRenderInert()`) in a hidden pane (`isPaneHidden()`) → records the keys in `pendingRevealCssChanges` and returns. No hash can move, so `onDataUpdated()` would only reach the hidden bail, whose replay runs a whole update pass at the reveal, and a hidden pane measures nothing. Each view's container observer runs `flushRevealCssChanges()` at the reveal when no hidden render replays — the re-measure and the truncation gradient pass below — then its underfill check (Masonry's a frame later). A replay forced to a full render clears the record, since it re-measures every card; a replay that keeps the cards runs `flushRevealCssChanges()` itself before its update (see `replayHiddenRender()` below).
   - A key in `RENDERED_DISPLAY_KEYS` (`anyChangeIsRenderedDisplay()`) → drops the cached text previews (`contentCache.textPreviews`), which carry formatted timestamps, the omit rule and the List separator a list text preview was joined with, since a rendered display key moves `renderHash` via `displayHash` alone, never a settings hash, whose change beyond the property list is what the cache wipe normally rides on.
   - A key in `CSS_ONLY_PLUGIN_KEYS` (`anyChangeIsCssOnly()`) → `remeasureTextMetrics()` (re-clamps text previews, then re-clips poster cards), since the page-level listener above has already written the new styles and no render will follow to pick up the moved metrics.
   - `onDataUpdated()` runs afterward in a shown pane — even for a CSS-only change, since that is what runs Masonry's underfill check (its scroll resize observer ignores height decreases).
   - `truncateLongProperties` → the gradient pass over the container, after the update.

### Template changes

A color setting on Property paints the cards its property leaves uncolored with the preset the layout's saved default settings give it (see [view-configuration.md](../patterns/view-configuration.md#color-settings)), read live from `getSettingsTemplate(viewKind)` by both `applyCssOnlySettings()` and `applyViewContainerStyles()`. Both views read it through `CardViewShared.readSettingsTemplate()`, so the two cannot paint different fallbacks. Nothing else re-runs either when a template changes, so `PersistenceManager` fires `SETTINGS_TEMPLATE_CHANGE` after every save that changed something: `setSettingsTemplate()` with its kind, skipping the save and the event when the new template equals the stored one, and `clearSettingsTemplates()` once per kind that held a template. A failed save fires nothing. `bindSettingsTemplateListener()`, registered by `registerSharedListeners()` beside `bindPluginSettingsListener()`, calls `applyCssOnlySettings()` with the fresh template when the kind is the view's own — not `onDataUpdated()`. The fast path alone re-applies the template: no card data or render hash depends on it, so a full update would only run a no-op pass, and in a hidden view it would set `pendingHiddenRender` and rebuild every card on reveal. The fast path writes a hidden container too, and in a view with no color setting on Property it re-applies the values already there, changing nothing.

`bindFontChangeRemeasure()` is unrelated to `PLUGIN_SETTINGS_CHANGE` — it listens for the workspace's own `css-change` event (font, theme and snippet changes) unfiltered, and re-clips posters on every firing. Another plugin's or a theme's own option change is still capable of firing `css-change`, which this listener still reacts to.

### Masonry relayout after a CSS change

A `css-change` can resize every card with no render to follow — a card padding snippet, a theme or font change. Grid's CSS grid reflows by itself; Masonry positions every card by hand, so the listener calls `relayoutAfterCssChange()` while the container is connected, after `invalidateCardMetrics()` and before the poster re-clip.

- **Why the card size observer is not enough**: it drops its delivery while `postResizeScrollActive` holds, which a resize correction raises for up to 2s, and a card pinned to an explicit height or content-hidden delivers no change at all. Measured in a desktop popout: a 28px card padding snippet applied inside that window left 28 of 40 mounted cards overlapping the next in their column by 24-41px, still after the window closed, until the base was reopened.
- **What runs**: `remeasureAndReposition()`, the pass the resize correction and the card size observer run, in `'ignore'` mode like content-update relayout. With no drift it stops at its drift check, so a `css-change` that moved nothing — a slider drag in another plugin's settings fires one about every 250ms — costs one layout read and the height reads (1.3-4.5ms measured on a 49-card view in a desktop popout).
- **Content-hidden cards**: `invalidateCardMetrics()` keeps their old layout height under the new padding, and the remeasure reads their real height under the measuring class, so when the cards moved it re-sizes their boxes to the new heights (`resizeContentHiddenCards()`), as it does after every relayout it runs, and the full-measure layout pass does too. Measured without it: 6 hidden cards stayed 32px taller than their slots after a padding snippet came off.
- **Unmounted items**: when the mounted cards moved, the same change resized the unmounted ones, so their measurements are cleared (`forgetUnmountedMeasurements()`) and each lays out at its old height as an estimate, the state a windowed render's unmounted items start in. The scroll sync then re-measures each in the frame it mounts. A `css-change` that moved no mounted card leaves them measured, so a scroll after it pays no extra remeasures.
- **When it waits** (`pendingCssRelayout`): a hidden pane is served by the container observer at its return, ahead of the card size observer's own pass a frame later, which would otherwise take the drift and leave the unmounted heights unforgotten. A pending batch or resize correction is retried by the scroll-idle timer in `'ignore'` mode, as an unpark is. A full render drops the request (`clearScrollIdleRemeasureTimer()`), since it measures every card afresh.
- **Fonts**: a `@font-face` file the change names starts loading at the layout the pass reads, and its reflow resizes cards again. When `document.fonts.status` reads `loading` after the pass, the pass runs once more on `fonts.ready`. Measured with a font served 1.5s late, landing inside the post-resize window: without the second pass 11 cards stayed overlapping the next by 9px; with it, none.

## Plugin reload rebuilds stale views

An in-place reload of the plugin — an update, its settings toggle, the CLI's `plugin:reload`, Restricted mode, a hot-reload plugin — re-evaluates `main.js` but leaves every open Bases view running the previous module's code, since nothing in Obsidian rebuilds a Bases view. See `odkb/obsidian-api-quirks.md` ("A plugin reload leaves its open Bases views running") for why, and for every trigger.

`rebuildStaleCardViews()` in `src/bases/stale-views.ts` replaces those views with ones the current module builds:

- **When**: on the first `app.plugins` `changed` after the module loads, subscribed from `onload` only when the workspace layout is already ready. At a normal app start community plugins load before the layout exists, so no card view can predate the module, and the walk is skipped. Not inside `onload` itself: Obsidian inserts the plugin's stylesheet only after `onload` resolves, and a view rebuilt before that renders unstyled — see the stylesheet timeline in `odkb/obsidian-api-quirks.md`.
- **Which views**: a walk down `_children` from every leaf's view, plus each canvas node's `child`, which a canvas's embeds hang off instead — see "Finding every controller" in `odkb/undocumented-obsidian-apis.md`. It collects every controller before changing any. A controller is stale when its view points back at it through `queryController`, has a Grid or Masonry type, and is not an instance of the current module's `CardViewShared`. Hidden controllers count: one behind Reading view is just as stale.
- **The swap**: `removeChild(view)`, `view = null`, `viewContainerEl.empty()`, `update()` — the order that rebuilds a view in place (see "Replacing a view in place" in `odkb/undocumented-obsidian-apis.md`), since `update()` builds a view only when the live one's type differs. Each step is guarded on its own, because `removeChild` runs the unloaded module's code, and one controller's failure must not strand the rest.
- **Unknown view type**: the same walk heals a controller stuck on Bases' "Unknown view type" error for a Grid or Masonry config (`error === 'view'` with no view), left by a base opened while the plugin was not registered. `clearError()`, then `update()`.

**Rebuilt views start at the top, by decision.** The swap carries no scroll position over. The stale view's scroll drifts while the stylesheet is gone — measured 1400px, then 3669px unstyled, then 1836px once restored — and Obsidian detaches the stylesheet before any of a plugin's own unload code runs, so a position read at unload or at the rebuild would restore the drift. Keeping the user's place was judged not worth a snapshot taken before the disable. Measured: a Masonry view at 1380px and a Grid at 1400px both came back at 0.

**A hidden view is rebuilt empty.** Bases feeds a view behind Reading view no data at all, so its rebuilt instance has `data` unset and renders nothing — Bases withholding data, not the plugin's `pendingHiddenRender` deferral, which stays false. Switching the note to Live Preview renders it.

## Invariants

- CSS-only settings NEVER trigger a full re-render — they're applied synchronously and excluded from the render hash.
- `queueMicrotask` delay between `onDataUpdated()` and `processDataUpdate()` is mandatory — `config.getOrder()` may return stale values without it.
- No update runs inside a render in progress: while a batch holds `isLoading` or a full render is pending, an update sets `pendingDataUpdate` and is replayed once the batch or the render is done. A heading toggle queues the same way, also while a surgical expand loads, and no batch starts while a full render is pending or an expand is loading. So nothing moves `renderState.version` under a pending full render, and only unload stops one.
- Which path an update takes is decided in one place, `chooseRenderPath()`. A new path condition goes there, never into one view's `processDataUpdate()`.
- `lastMtimes` insertion order MUST match `allEntries` order for `orderUnchanged` to work — `detectEntryChanges()` now reads that order directly from the map's key iterator.
- The render hash carries NO entry data. Any new early-exit condition MUST consult `detectEntryChanges()` output, never the hash, to learn about entry churn.
- A formula edit reaches `renderHash` through `formulasKey` only, never `settingsHash`, and drops the content caches without resetting the batch or scroll.
- A formula result that changes with no edit reaches the cards through `changedPaths`, never a hash — and only from an entry object Bases replaced, since results are cached per entry.
- Stale config guards only protect `imageFormat` and `propertyNames` — other enum settings are not known to produce stale callbacks.
- A rendered display key change reaches `renderHash` through `displayHash` only, never `settingsHash` — routing it through `settingsHash` instead would drop every image outcome and, in a view scrolled past its first batch, reset `virtualItemCount` and `scrollTop` to 0.
- A color setting's Property transition reaches `renderHash` through `colorPropertyHash` only, never `settingsHash`, for the same reason.
- `updatePropertyOrder()` runs only while `renderHashExcludingOrder` is unchanged: every render hash component except the property order MUST feed it, or a change sharing an update with a reorder is lost.
- `main.ts`'s `PLUGIN_SETTINGS_CHANGE` listener MUST be registered before `registerBasesView()` — registration order is dispatch order, and a view's own listener must never run against stale styles.
- A card view subscribes to workspace, vault and document events, and to listeners on Bases' scroller, only in its `onload()`, never its constructor. Bases can construct a view and drop it unloaded — measured: a popout closed while its base was opening left the dropped Grid and Masonry views subscribed — and `Component.unload()` returns at once for a component never loaded, so a constructor subscription outlives the view. Each later `css-change` then reached a view whose closed popout's `FontFaceSet` has no `ready`, and threw.
