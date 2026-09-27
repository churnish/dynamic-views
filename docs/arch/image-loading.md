---
title: Image loading and caching pipeline
description: Image URL resolution, two-tier dedup cache, broken URL tracking, aspect ratio caching, and load handler wiring for both backends.
author: 🤖 Generated with Claude Code
updated: 2026-09-26
---
# Image loading and caching pipeline

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md), [`odkb/android-chromium-quirks.md`](https://github.com/churnish/odkb/blob/main/android-chromium-quirks.md)

The image loading pipeline resolves property values and in-note embeds into renderable URLs, deduplicates concurrent loads via a two-tier cache, skips failed URLs within a draw and retries them on the card's next draw, caches aspect ratios to prevent layout flash, and orchestrates fade-in transitions via a double-rAF pattern.

## Files

| File                           | Role                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `src/core/content-loader.ts` | Async image/text loading with two-tier dedup (in-flight + per-caller).                       |
| `src/core/image-loader.ts`   | Image load/error handlers, aspect ratio caching, broken URL tracking, placeholder injection. |
| `src/core/image.ts`           | Image path processing, embed extraction, YouTube thumbnail validation.                       |
| `src/core/opaque-scan.ts`     | Positions where Markdown syntax is literal — code and comments — plus cardlink block bodies. |
| `src/bases/shared-renderer.ts` | Imperative image load handler setup.                                                         |

## Two-tier deduplication

Two independent cache layers prevent redundant image loads.

### Tier 1: In-flight dedup (module-scoped)

Prevents concurrent requests for the same image with the same configuration across all views.

| Structure              | Type                                          | Scope  | Lifetime                            |
| ---------------------- | --------------------------------------------- | ------ | ----------------------------------- |
| `inFlightImages`       | `Map<compositeKey, Promise<ImageLoadResult>>` | Module | Entry deleted after Promise settles |
| `inFlightTextPreviews` | `Map<compositeKey, Promise<string>>`          | Module | Entry deleted after Promise settles |

**Composite key format** (image): `path|showFileImages|includeYoutube|includeCardLink|youtubeTargetWidth|maxImages`
**Composite key format** (text): `path|showNoteContent|omitFirstLine|hasTextPreview[|fileName|titleString]|preserveHeadings|preserveNewlines`

Every parameter affecting output is encoded in the key. Same path with different config generates different entries.

### Tier 2: Per-caller cache (caller-scoped)

Deduplicates within a single batch. Each caller passes its own cache objects.

| Structure          | Type                               | Key    | Purpose                                                                                               |
| ------------------ | ---------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| `hasImageCache`    | `Record<path, boolean>`            | `path` | Tracks load completion per path — key present = attempted, `true` = images found, `false` = no images |
| `imageCache`       | `Record<path, string \| string[]>` | `path` | Resolved image URL(s)                                                                                 |
| `textPreviewCache` | `Record<path, string>`             | `path` | Resolved text preview                                                                                 |

Per-caller caches use plain `path` (not composite key) because each caller has unique cache objects.

### Cache interaction

```
loadImageForEntry(path, ...)
  1. Check per-caller cache (path in hasImageCache?) → return if hit
  2. Self-image check (sync) → return if image file with no property values
  3. Check in-flight map (compositeKey in inFlightImages?) → await if hit, assign to caller cache
  4. Create Promise, store in inFlightImages
  5. Colour test, then icon test, then emoji test, then property images, then embeds → assign to caller cache
  6. Delete from inFlightImages
```

Every outcome writes all four caller records — `imageCache`/`hasImageCache`, `imageColorCache`, `imageIconCache`, `imageEmojiCache` — clearing the ones it did not produce. Overwriting rather than only setting is what keeps `mails → photo.png → red` from leaving a stale entry behind.

An outcome with a transient YouTube miss (see [YouTube thumbnail extraction](#youtube-thumbnail-extraction)) answers its caller but is not promoted to the module cache (`canPromote` on the image channel).

## Image path resolution

### Processing pipeline ([image.ts](../../src/core/image.ts))

| Step | Function                      | Sync/Async | What it does                                                                                     |
| ---- | ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------ |
| 1    | `processImagePaths()`         | Sync       | Strips wikilink syntax, validates extensions, separates internal vs external, skips YouTube URLs |
| 2    | `resolveInternalImagePaths()` | Sync       | Resolves internal paths via `metadataCache.getFirstLinkpathDest()`, gets resource URLs           |
| 3    | Browser native                | Async      | External URLs passed through directly (browser handles load/error at render time)                |

**Valid extensions**: avif, bmp, gif, jpeg, jpg, png, svg, webp.

### Fallback chain

Order in `loadImageForEntry()`: Per-caller cache check -> Self-image check (sync, short-circuits) -> Colour test -> Icon test -> Emoji test -> Property image processing -> Embed extraction (async) -> Empty string.

The self-image check runs BEFORE property processing. When `showFileImages !== 'never'`, no property values exist, and the file itself is an image, it returns the file's resource path immediately — skipping property processing and embed extraction entirely.

### Four-way outcome: image, colour, icon, or emoji

The image property does not have to name a path. `getFirstImageCandidate(values)` — the first non-empty string in the value list — is tested three times before anything is resolved as a path, and any of those tests short-circuits the whole pipeline: no path processing, no embed extraction, no aspect-ratio measurement, and `hasImage: false`.

| Test | Detector | Result field | Carried on |
| --- | --- | --- | --- |
| CSS colour | `isCssColor()` ([css-color.ts](../../src/core/css-color.ts)) | `color` | `CardData.imageColor` |
| Lucide icon name | `resolveLucideIconName()` ([icon-name.ts](../../src/utils/icon-name.ts)) | `icon` | `CardData.imageIcon` |
| Emoji | `resolveEmojiValue()` ([emoji-value.ts](../../src/utils/emoji-value.ts)) | `emoji` | `CardData.imageEmoji` |

Four details are load-bearing:

- **Colour is tested first, and that ordering is permanent.** Lucide gains icons steadily, so the overlap between icon names and CSS colour keywords only grows. Colour-first means a future addition can never change what an existing card renders; icon-first means shipping an icon named after a colour would silently flip existing cards from a swatch to a glyph. As of the bundled set the overlap is exactly `menu` and `wheat`.
- **`lucide-` is the escape hatch, and it needs no list.** `CSS.supports('color', 'lucide-…')` is false for every input, so a prefixed name always reaches the icon test. This holds for collisions that do not exist yet.
- **The decision lives here, not in `data-transform`.** Both caches already key on the joined value list; `data-transform` cannot see a comma-separated multi-property string.
- **Emoji is tested last, and the ordering against the icon test is free.** `getIconIds()` returns Lucide keys plus the built-in set, and no id in either block is non-ASCII, so no value can satisfy both detectors. `addIcon` stores ids verbatim with no sanitising, so a plugin *could* register an emoji id and have the icon test claim it — recorded rather than coded around. The emoji detector returns the **normalised** string, so a bare `❤` is stored as `❤️`; see [emoji-value.ts](../../src/utils/emoji-value.ts) for the VS16 rules.

The first candidate decides for the whole list — a list led by a colour or an icon name ignores every path after it, and a list led by a path takes the multi-image route unchanged.

| `showFileImages` setting | Behavior                                             |
| -------------------------- | ---------------------------------------------------- |
| `'always'`                 | Property images + append in-note embeds              |
| `'if-unavailable'`         | Embeds only if property images array is empty        |
| `'never'`                  | Property images only, no embeds, no self-image check |

**Self-image**: Image files (extension in `VALID_IMAGE_EXTENSIONS`) use themselves as card image when no property images exist. Gated on `showFileImages !== 'never'` AND `imagePropertyValues.length === 0`. Synchronous (`getResourcePath`), bypasses in-flight dedup.

## Embed extraction (`extractImageEmbeds()`)

Parses file content to find image references not declared in properties.

### Processing steps

1. Read file content via `vault.cachedRead()`, truncate at 100KB on line boundary
2. Strip frontmatter (handles Unix `\n` and Windows `\r\n` line endings)
3. Build an opaque scan of the content via `scanOpaque()` (see [Opaque regions](#opaque-regions))
4. Extract three embed types sequentially (wikilink, markdown, cardlink), collect with document positions
5. Sort by document position, deduplicate by path
6. Resolve internal paths, validate YouTube thumbnails, limit to `maxImages`

### Opaque regions

`src/core/opaque-scan.ts` answers a single question for both the extractor and the text preview stripper: does syntax at this position render at all? Regions where it does not are "opaque" — fenced code, indented code, inline code, and comments (`%%` and `<!-- -->`). Embeds inside one are skipped, because Obsidian renders nothing there.

| Member | Used by | Purpose |
| --- | --- | --- |
| `isOpaque(position)` | `extractImageEmbeds()` | Skip a wikilink or Markdown embed found inside code or a comment |
| `cutComments()` | `stripMarkdownSyntax()` | Drop comment spans before Markdown patterns run |
| `cardlinkBlocks` | `extractImageEmbeds()` | Cardlink fence bodies to read `image:` from, minus any that are commented out |

Every pass is lazy and memoized — the scan runs per card, and most notes never need all of it.

Two details are load-bearing:

- **Cardlink fences are transparent to `isOpaque`, opaque to the comment scan.** The `image:` field is read from the block's own body by regex and never consults a position predicate, so transparency does not protect it — its only effect is that an `![[...]]` written in a cardlink body is extracted. The comment scan needs the opposite: a `%%` in a cardlink title or description is literal text, and reading it as an opener would start a comment that never closes and hide every image after it.
- **Comments have an inline form and a block form.** An opener with text before it on its line must close on that same line, or it is not a comment and renders literally. An opener that starts its own line, with nothing on the rest of it that could close it, opens a block comment whose closer may be anywhere — unclosed, it hides the remainder of the note.
- **Openers respect inline code, closers do not.** This is why `stripMarkdownSyntax()` cuts comments *before* it sets code spans aside: the scan must see the real backticks. Cutting a comment that ends inside a span leaves that span's opening backtick unpaired and visible, which is what the renderer does too.

### Embed types

| Type     | Pattern                        | Source                                  |
| -------- | ------------------------------ | --------------------------------------- |
| Wikilink | `![[path]]`, `![[path\|cap]]`  | Content outside code blocks             |
| Markdown | `![alt](url)`, `![](url "t")`  | Content outside code blocks             |
| Cardlink | `image: url` in cardlink fence | Inside `cardlink`/`embed` fenced blocks |

### YouTube thumbnail extraction

- Triggered for YouTube URLs in embeds (not in properties -- YouTube URLs in properties are skipped as non-images)
- Served as WebP from `i.ytimg.com/vi_webp`, roughly half the bytes of the JPEG at identical pixels
- Rungs, widest first: `maxresdefault` (1280x720) -> `sddefault` (640x480) -> `hqdefault` (480x360) -> `mqdefault` (320x180)
- Each rung validated with 5s timeout, `naturalWidth >= 320px` check (placeholders are 120x90)
- **Result kinds**: `resolveYouTubeThumbnail()` answers `found` at the first valid rung. A definitive miss (`none`) is every rung answering the placeholder, and is memoised for the session. A network `error` or timeout on any rung, with none valid, makes the result `transient`: neither memoised nor promoted to the module cache, so the next fresh load (base reopened, view switched, a rendered setting changed, or the note edited) retries it
- **Accepted limits**: a scroll-back, or a redraw that reuses the view's own loaded results (`contentCache.images`, kept across a sort, a search, or a file added or removed), does not re-resolve a transient miss. While offline, each fresh load re-probes every YouTube embed a card reaches, bounded by the `maxImages` pre-starts and the 5s timeout per rung

#### Rung selection

Selection starts at the **narrowest rung that covers the card's target width**, then descends. `mq`/`hq` exist for every live video; `sd`/`maxres` are conditional, which is what makes descent mandatory rather than an optimisation. A target wider than every rung uses the full ladder.

Targets come from **stable upper bounds, never live values** (`getYouTubeTargetWidth`):

| Format | Target (CSS px) |
| --- | --- |
| `thumbnail` | `128` (the slider maximum) x DPR |
| `cover` / `poster` / `backdrop` | `2 x cardSize` x DPR |

`thumbnailSize` is a CSS-only setting, so changing it re-renders nothing and re-extracts nothing -- a target read from its live value would be permanently stale. `cardSize` is a *minimum* column width, and a pane resize moves the rendered width with no settings change at all. Both bounds over-fetch slightly, which costs a rung at worst and can never go blurry.

DPR is read **in the view** via `getOwnerWindow(containerEl)` and threaded down as a number: bare `window` is prohibited in `src/core/` and `src/bases/`, and a popout on a differently-scaled monitor genuinely has a different ratio.

The `MIN_THUMBNAIL_WIDTH` check is load-bearing and applies on both hosts. A missing rung answers **HTTP 404 carrying a decodable 120x90 grey image**, and `<img>` decides load-vs-error by whether the bytes decode, not by status -- so the placeholder fires `onload` and only the width check rejects it.

The resolved-thumbnail memo is keyed by **video ID plus requested target width**. Keyed by ID alone, the first caller's rung would win for the whole session and a thumbnail-sized view would inherit a poster-sized view's 1280px image. The *resolved* rung cannot be the key -- it is unknown until the probe finishes. A `transient` result leaves the memo as it settles, only while the memo still holds that probe: callers already waiting on it share it, and the next caller probes afresh.

Probes are pre-started concurrently before the resolution loop, keyed by **video ID** so `youtu.be/X` and `watch?v=X` share one (upstream dedup is by path). At most `maxImages` pre-start: a 100KB link dump admits thousands of YouTube embeds, and sequential requests for each would compete with real card images on a phone when only `maxImages` can be shown. Embeds past that bound resolve lazily inside the loop, which is reachable because a YouTube embed resolving to no thumbnail fills no result slot.

Each embed the loop reaches whose result is `transient` reports its video ID through the `transientYouTubeIds` out-parameter; a pre-started probe the loop never reaches reports nothing.

## Broken URL tracking

| Structure         | Type          | Scope  | Lifetime                               | Bounded by                                                          |
| ----------------- | ------------- | ------ | -------------------------------------- | ------------------------------------------------------------------- |
| `brokenImageUrls` | `Set<string>` | Module | Until the card that saw it draws again | Failures of cards drawn since plugin load that have not drawn again |

- `markImageBroken(url)`: Called on any load error
- `forgetBrokenUrls(urls)`: Called at the start of every card draw — a full render, an in-place replacement for an image change, or a virtual-scroll remount, in Grid and Masonry alike — which then tries each URL again. Native Cards view parity: `w8` in app.js 1.14.2 sets a card's cover picture again whenever it draws the card into an item that last showed another value, and nothing there hides a picture that failed on an earlier draw
- **Skip set within a draw**: scrub, Slide, preload and the image viewer read it. An `img` `error` cannot tell a broken picture from an unreachable host, so neither may outlive the card's next draw
- Cleared on plugin load and unload via `initImageCaches()` / `cleanupImageCaches()` in [slideshow.ts](../../src/core/slideshow.ts) (see [image-navigation.md](image-navigation.md) for the external blob cache lifecycle)

Accepted outcomes:

- **Retry points**: A failed picture retries when the base is reopened, the view redraws, the note's image changes, or its card scrolls back into view from beyond the mounted zone. A card that stays inside the mounted zone keeps its placeholder until one of those.
- **Broken pictures are retried**: A genuinely broken picture (HTTP error, bad file) is requested again on each draw of its card and shows the empty cover until its `error`. The cover then takes the placeholder's size, moving the cards below. On a scroll-back remount that move waits until scrolling settles, since a remounted card's height stays locked until then (`mountVirtualItem` in both views).
- **Shared addresses**: A card forgetting a URL also clears it for another card showing the same URL; that card's next Slide or image viewer step onto it tries it again. A card that spliced the URL out of its own frames (scrub frame recovery, the preload fallback's `broken`) keeps it out until its own next draw.

Two failure memories live outside this set:

- **`failedValidationUrls`** in [slideshow.ts](../../src/core/slideshow.ts): a `requestUrl` fallback whose bytes failed validation answers `broken` for the plugin session.
- **The YouTube `thumbnailCache`** in [youtube-preview.ts](../../src/core/youtube-preview.ts): a definitive miss, meaning every rung answered the placeholder, is memoised for the plugin session; a network failure is not (see [YouTube thumbnail extraction](#youtube-thumbnail-extraction)).

## Aspect ratio caching

| Structure            | Type                                 | Scope  | Bounded by               |
| -------------------- | ------------------------------------ | ------ | ------------------------ |
| `imageMetadataCache` | `Map<url, { aspectRatio?: number }>` | Module | User's vault image count |

- **Default**: `DEFAULT_ASPECT_RATIO = 0.75` (4:3 landscape), used on error or invalid dimensions
- **Set in** `handleImageLoad()` when `naturalWidth >= 1px` and `naturalHeight >= 1px` — or earlier, at first rows, by the first-rows watch for a card not yet carrying `image-ratio-known` (see [First-rows watch](#first-rows-watch-watchfirstrows) below)
- **Applied pre-render** via `applyCachedImageMetadata()` -> sets `--actual-aspect-ratio` CSS variable
- **Invalidated** on file modify via suffix matching decoded URL paths (`invalidateCacheForFile()`)
- **Lock flag**: `dataset.aspectRatioSet = '1'` prevents overwriting during slideshow navigation
- **Unbounded by design**: Entries ~20 bytes each; eviction cost (layout flash) outweighs growth

### Persisted store

`imageMetadataCache` is module-scoped, so it starts empty on every app launch and the first masonry layout of a session places cards against pre-image heights. A second, persisted store backs it.

| Aspect | Behavior |
| --- | --- |
| Storage | `app.saveLocalStorage()` / `app.loadLocalStorage()` under key `dynamic-views-aspect-ratios` (vault-namespaced by Obsidian) |
| Key | Image src with its trailing pure-numeric mtime query stripped — vault resource URLs only. External URLs with semantic queries and query-less srcs are not eligible |
| Value | Aspect ratio rounded to 3 decimals |
| Cap | 2000 entries; the serialized payload drops from the front (oldest first) |
| Save | Trailing debounce of 2000 ms, so a burst of image loads produces one write. `flushAspectRatioPersistence()` writes a pending save immediately on plugin unload |
| Hydration | Lazy — the store is parsed on first read or write, never at plugin load |
| Invalidation | `invalidateCacheForFile()` deletes matching persisted keys alongside in-memory ones, using the same decoded suffix match |

- **IO injection**: `initAspectRatioPersistence({ load, save })` is called from [main.ts](../../main.ts) `onload`. `core/` never touches `app` directly — the store only ever sees two closures.
- **Read order**: `getCachedAspectRatio()` returns the in-memory entry when present (this session's measurement) and falls back to the persisted one. `applyCachedImageMetadata()` treats a persisted hit exactly like an in-memory hit: it sets `--actual-aspect-ratio` but not `image-ready`, so the fade still waits for the real load.
- **Malformed payloads** hydrate to an empty store rather than throwing.

## Image load event handlers

### `setupImageLoadHandler()`

> For slideshow-specific image navigation, preloading, and failed image recovery, see [image-navigation.md](image-navigation.md).

1. Apply cached metadata upfront (`applyCachedImageMetadata`)
2. Check already-loaded state (`complete && naturalWidth > 0 && naturalHeight > 0 && !image-ready`)
3. If loaded: force reflow (unless `skip-cover-fade`), call `handleImageLoad()` immediately
4. Otherwise: register `load`/`error` listeners with `{ once: true }`, and start a first-rows watch (`watchFirstRows()`)
5. Return cleanup function for listener removal (also stops the watch)

### First-rows watch (`watchFirstRows()`)

No event marks an image's first painted rows — `naturalWidth`/`naturalHeight` turn non-zero with them, well before `load`, in both Chromium and WebKit. `setupImageLoadHandler()`'s pending branch and `setupBackdropImageLoader()`'s pending branch (see [Backdrop multi-image fallback](#backdrop-multi-image-fallback-setupbackdropimageloader) below) both start a watch alongside their `load`/`error` listeners, so a still-downloading picture fades in and claims its known aspect ratio at first rows instead of waiting for `load`.

- **Marker class**: `image-has-pixels`, added to the card the moment `naturalWidth`/`naturalHeight` turn non-zero. Card cover, thumbnail, poster and backdrop images lift their opacity fade at the first of `image-has-pixels` or `image-ready` (`_cover-elements.scss`, `_previews.scss`, `_image.scss`).
- **Early ratio**: if the card does not yet carry `image-ratio-known`, the watch also calls `setKnownAspectRatio()` from the same first-rows measurement, caches the ratio in memory and in the persisted store as `handleImageLoad()` does, and runs the caller's `onLayoutUpdate`. On a first mount `load` writes the ratio again in `handleImageLoad()` — a harmless re-write of the same number — and it is the only write for a picture that arrives whole; the watch leaves `dataset.aspectRatioSet` to that load, since the flag marks a measured load, not first rows (see the remount case below).
- **A 100ms timer poll, not a frame loop**: one `setTimeout` poll serves every watched image in every window, and a watch started while a pass is pending joins that pass rather than scheduling a second timer. Measured in a desktop popout at 120Hz, the `requestAnimationFrame` loop this replaced cost 25–37ms of main-thread time per second, mostly the rendering pipeline each requested frame runs; the 100ms timer costs ~2ms, within idle noise. A lift at most 100ms late is hidden under the fade.
- **First check on the next pass**: there is no deferral counter, and this replaces the old one-frame deferral. A card built while its picture already streams — a re-render, or a second card sharing the same URL — reports `naturalWidth` at setup, and lifting then would drop the fade on the very frame it was set to `opacity: 0`, popping instead of fading. Every watch is first checked at least a full 100ms after it starts, by which time a visible window has styled the image at `opacity: 0`, so the fade ramps. The watch that starts the poll gets that from the timer itself. A watch that joins a pass already pending skips that pass (`skipFirstPass`), since it may come before the next frame, and is first checked on the one after.
- **Then a 1s poll**: an entry still unresolved after 300 checks (30 seconds at 100ms) moves to a 1-second poll, so a stalled download costs a tenth of the callbacks — Chromium never aborts a body stalled after its headers arrive, so a slow server can still take minutes to finish.
- **Main-window timers**: both polls run on the main window's `setTimeout`, never a popout's, per the timer rule in [popout-window-safety.md](../patterns/popout-window-safety.md) — a timer scheduled on a popout window is destroyed, silently, when that window closes.
- **Element-keyed, not `src`-keyed**: an entry follows the `<img>` element itself. A `src` rewritten inside an `error` handler (the backdrop's own multi-URL fallback, or the Slide navigator's recovery path) is picked up on the watch's next check with no special-case code — the element simply reports `complete: false` again once a new `src` is assigned.
- **Remount case**: a Masonry virtual-scroll remount or a Grid remount adds `image-ready` at mount, behind `skip-image-fade`, before any `load` or `error` can fire. A card carrying `image-ready` without `image-ratio-known` is left watched: a streaming remount gets its ratio, cached, from the watch at first rows, after which its `load` bails on the two classes; one arriving whole gets it from the load handler, which bails only once both classes are present (see [Guard conditions](#guard-conditions) below). A remount whose ratio is cached still bails on `load`, so scrolling adds no relayout per remount.
- **Stops on**: disconnection, `image-has-pixels` already set, `image-ready` together with `image-ratio-known`, or `img.complete` becoming true (at which point the `load`/`error` handlers own the card).
- **Known exclusion**: a scrub frame gets no watch of its own. External scrub frames now stream into an emptied element, which the watch does not watch unless it is the watched element itself: a scrub during a first picture's download can move the watched element onto the scrubbed-to `src` and have the watch measure that frame instead, external or vault, which `load` later overwrites once its own image finishes.

### `handleImageLoad()`

Executed after successful image load.

1. Validate natural dimensions (>= 1px)
2. Cache `aspectRatio = naturalHeight / naturalWidth`
3. Set `--actual-aspect-ratio` CSS variable on card element
4. Lock `dataset.aspectRatioSet` flag
5. Fade-in: if `.skip-cover-fade` ancestor, add `image-ready` immediately (no transition); otherwise double-rAF pattern
6. Guard `isConnected` during both rAF callbacks
7. Call optional `onLayoutUpdate` callback (masonry reflow)

The loaded image is deliberately NOT copied into the external blob cache — see [image-navigation.md](image-navigation.md#external-blob-cache) for why.

### Double-rAF fade pattern

Single `requestAnimationFrame` can be batched with the initial render paint. Double-rAF guarantees a paint cycle between setting `opacity: 0` and adding `image-ready` (which transitions to `opacity: 1`).

```
rAF #1: Browser observes opacity:0 state
  rAF #2: Add image-ready class -> triggers CSS transition
```

Both callbacks guard `isConnected` to handle cards unmounted between frames.

## Backdrop multi-image fallback (`setupBackdropImageLoader()`)

Backdrop format supports multiple image URLs with sequential fallback on error.

1. Apply cached metadata, check already-loaded state
2. On error: mark broken, advance `currentIndex`, set next URL as `imgEl.src`
3. Repeat until success or all URLs exhausted
4. All listeners bound to `AbortSignal` for cleanup — the [first-rows watch](#first-rows-watch-watchfirstrows) is stopped the same way, via the signal's `abort` event
5. Double-rAF pattern on final failure (all images broken)

**No placeholder injection**: Unlike cover/thumbnail, backdrop failure does NOT call `handleAllImagesFailed()`. The `<img>` is hidden and `image-ready` is added, but the backdrop wrapper remains without placeholder elements.

## Placeholder injection (`handleAllImagesFailed()`)

Called when all card images fail to load at runtime. First unconditionally adds `.no-valid-images` to the card element, then branches by image format:

| Image format | DOM mutation                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| Thumbnail    | Remove `.card-thumbnail`, inject `.card-thumbnail-placeholder` (removal ensures `:only-child` CSS collapse) |
| Cover        | Add `.card-cover-wrapper-placeholder` class, remove `.card-cover`, inject `.card-cover-placeholder`, and swap the card's `has-cover` for `has-cover-placeholder` + `has-cover-wrapper-placeholder`, the classes the render path gives an imageless cover |

## Guard conditions

| Guard                     | Prevents                                             | Location                                              |
| ------------------------- | ---------------------------------------------------- | ----------------------------------------------------- |
| Per-caller cache hit      | Re-loading already-resolved path within a batch      | `loadImageForEntry()`                                 |
| In-flight dedup           | Concurrent same-config loads across views            | `loadImageForEntry()`                                 |
| `isConnected` check       | DOM access on unmounted cards during rAF             | `handleImageLoad()`, error handlers                   |
| `image-ready` class guard | Double-processing prevention. The load handler bails on `image-ready` together with `image-ratio-known`, and the error handler on a measured load (`aspectRatioSet`), since a remount adds `image-ready` before any outcome. On a multi-frame surface (`framesSettleOwnFailure`), the error handler only marks, and the surface's own recovery settles the placeholder | `setupImageLoadHandler()`                              |
| `AbortSignal` check       | Orphaned operations after teardown                   | `setupBackdropImageLoader()`                          |
| URL match on error        | Stale error handler after slideshow src swap         | `setupImageLoadHandler()` error                       |
| Dimension validation      | Bad aspect ratios from corrupt/broken images (< 1px) | `handleImageLoad()`                                   |

## Invariants

1. `hasImage` is always set (never `undefined`) -- differentiates "no images" from "not yet loaded"
2. Composite key includes all output-affecting params -- immutable contract
3. Self-image short-circuits before property processing; the colour test precedes the icon test, which precedes the emoji test, and all three precede property images; property images checked before embed fallback
4. Embeds appended after property images, never prepended (in `'always'` mode)
5. YouTube URLs in properties skipped as non-images (thumbnails only extracted from embeds)
6. Frontmatter stripped before embed parsing
7. `aspectRatioSet` flag prevents aspect ratio updates during slideshow navigation after first successful load
8. Embed paths deduplicated -- no image loaded twice even if referenced multiple ways
9. `image-ready` class is the single source of truth for "image processing complete" -- both success and error paths set it. `image-has-pixels` is an earlier, partial signal from the first-rows watch (fade and ratio only) and never substitutes for it. A remount adds `image-ready` before any outcome arrives, so the load and error handlers key on the ratio (`image-ratio-known`) and on a measured load (`aspectRatioSet`) instead of on `image-ready` alone
10. The broken URL set is never persisted, and no `brokenImageUrls` entry hides a picture past its card's next draw
11. `skip-image-fade` (card-level, set inside `renderCard` before image handlers run) makes `handleImageLoad` add `image-ready` synchronously instead of deferring via double-rAF -- prevents re-fade on virtual scroll remount. `skip-cover-fade` (container-level, transient during shuffle) uses `transition: none !important` + `opacity: 1 !important` to suppress ALL image transitions during rearrange
12. A loaded card image is held at full opacity, unconditionally -- `_image.scss` forces `opacity: 1 !important` on every `:is(.image-ready, .image-has-pixels)` card's `img` (excluding the four slideshow enter/exit states, which keyframe their own opacity), so no theme's own image-dimming (e.g. Baseline's Dim media in dark mode, Minimal's image muting) ever reaches a card. `Dim images in dark mode` -- which dims the image's wrapper, never the `img` -- is therefore the only dimming control cards have. Any future opacity change on a loaded card image MUST target the wrapper, not the `img`, or this rule overrides it

## Reactive image updates (Bases)

When a file's content changes and the image URL differs between old and new `CardData`, the card views detect this via `SharedCardRenderer.hasImageChanged()`:

- Normalizes `imageUrl` (which may be `undefined`, `string`, or `string[]` for backdrop/slideshow) to arrays
- Compares length and element-wise equality

This drives the update strategy in `updateCardsInPlace`:
- **Image changed** → full card replacement via `renderCard` (image DOM is too intertwined with cover/slideshow/aspect-ratio to patch)
- **Image unchanged** → surgical `updateCardContent()` (title, subtitle, properties, text preview, URL button, structural classes)
