---
title: Image loading and caching pipeline
description: Image URL resolution, two-tier dedup cache, broken URL tracking, the Icon property image's and property images' failure policy, aspect ratio caching, load handler wiring for both backends, the downloads a view starts at open, and the release of a discarded card's downloads.
author: 🤖 Generated with Claude Code
updated: 2026-11-27
---
# Image loading and caching pipeline

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md), [`odkb/android-chromium-quirks.md`](https://github.com/churnish/odkb/blob/main/android-chromium-quirks.md)

The image loading pipeline resolves property values and in-note embeds into renderable URLs, deduplicates concurrent loads via a two-tier cache, skips failed URLs within a draw and retries them on the card's next draw, caches aspect ratios to prevent layout flash, orchestrates fade-in transitions via a double-rAF pattern, and releases the downloads of cards it discards.

## Files

| File                           | Role                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `src/core/content-loader.ts` | Async image/text loading through one cache path: caller cache, loads in flight, module results. |
| `src/core/image-loader.ts`   | Image load/error handlers, aspect ratio caching, broken URL tracking, placeholder injection. |
| `src/core/image.ts`           | Image path processing, wikilink stripping, URL helpers (`isExternalUrl`, `isClearedImageSrc`, `toSerializedUrl`), and the inline image reference and its per-draw resolution (`toInlineImageReference`, `resolveInlineImageSrc`), shared by the Icon property's image and `image()` property values. |
| `src/core/visual-value.ts`    | `resolveVisualValue()`, the resolver the image property and the Icon property share: the value's Bases function decides first (`icon()`, `image()`, `html()`, a link), then a plain value tries color, icon, image reference and emoji or symbol text, and shows any other text unless it is a link or URL. |
| `src/core/image-extraction.ts` | In-note embed extraction (`extractImageEmbeds()`).                                          |
| `src/core/youtube-preview.ts` | YouTube video ID parsing, rung selection, thumbnail probes and their memo.                   |
| `src/core/opaque-scan.ts`     | Positions where Markdown syntax is literal — code and comments — plus cardlink block bodies. |
| `src/utils/image-release.ts`  | Strips `src`/`srcset` from a card's images as it unmounts, or after a grace delay once discarded. |
| `src/bases/shared-renderer.ts` | Imperative image load handler setup.                                                         |

## Two-tier deduplication

Two cache tiers stand between a card and a second read of its note: module channels shared by every view, and each view's own caller cache. `loadThroughCaches()` in `content-loader.ts` is the one path both loaders — `loadImageForEntry()` and `loadTextPreviewForEntry()` — take through them.

### Tier 1: Module channels (module-scoped)

One `ContentChannel` per kind of load, `imageChannel` and `textPreviewChannel`, shared by every view in every window.

| Structure        | Type                                   | Purpose |
| ---------------- | -------------------------------------- | ------- |
| `inFlight`       | `Map<TFile, Map<key, Promise<Cached>>>` | Loads under way. A second caller with the same key joins the load rather than repeating it. A load drops only its own registration as it settles |
| `cached`         | `Map<TFile, Map<key, Cached>>`          | Settled results, surviving view destruction. At most `MAX_CACHED_KEYS_PER_FILE` (2) keys per file, the least recently written dropped first |
| `generations`    | `WeakMap<TFile, number>`                | Bumped by every invalidation that names the file. A load whose file's count moved while it ran answers neither its caller nor the module cache |
| `promotionEpoch` | `number`                                | Bumped by an invalidation that cannot name the files it reaches. A load that sees it move still answers its caller, but is not promoted |

- **Keyed by `TFile`, then by a composite key.** Obsidian mutates `TFile.path` in place on rename, so a path key would orphan its entry and later serve it to whatever file takes the vacated path.
- **Image key**: `propertyKey|showFileImages|includeYoutube|includeCardLink|youtubeKey`. `propertyKey` is the image property values, each as `type:text` so `html("red")` and `"red"` never share an outcome, joined with NUL (`\x00`). A frontmatter string can hold a NUL (YAML `"\0"`), so only a value carrying one, which no editor writes, can make two lists share a key. `youtubeKey` is `youtubeRungKey(youtubeTargetWidth)` — the first rung of the ladder the width selects — and is empty while YouTube embeds are excluded. Keyed by the raw width, every card size change missed every file. Keyed while YouTube embeds are excluded, where the ladder changes nothing, a card size change across a rung boundary missed every file for nothing.
- **Text key**: `showNoteContent|omitFirstLine[|fileName|titleString]|preserveHeadings`, the name pair only under `omitFirstLine: 'ifMatchesTitle'`. Built only for a load that must read the note — see [Cache interaction](#cache-interaction) for the answers that need no key.
- **Every parameter affecting output is in the key.** The same file under different settings is a different entry.

The module entry of an image result (`CachedImageResult`) carries the outcome plus what later events are matched against, derived once as the load settles: the decoded paths of its resource URLs, the lowercased names its unresolved links point at, and whether a YouTube probe failed on the network (`transient`).

### Tier 2: Caller cache (per view)

`ContentCache` in [types.ts](../../src/types.ts), held by each view (`contentCache`).

| Structure      | Type                           | Purpose |
| -------------- | ------------------------------ | ------- |
| `images`       | `WeakMap<TFile, ImageOutcome>` | The file's resolved outcome: `images`, `hasImage`, `color`, `icon`, `emoji` (any text, whole), `html` (an `html()` value's raw HTML) |
| `textPreviews` | `WeakMap<TFile, string>`       | The file's resolved text preview |

A hit means this view already resolved the file, so the load returns before computing a key. Two maps rather than one, so a file resolved for one kind of content still loads the kind it misses. A view drops both when its settings change, both entries of a file an in-place update changed, and its text previews when a rendered display setting changes.

### Cache interaction

```
loadThroughCaches(channel, file, callerCache, plan)
  1. File in the caller cache? → return
  2. plan() answers at once (self-image; a text preview known without reading the note)? → caller cache, return
  3. A load in flight under the same key? → await it; keep its result unless an invalidation named the file meanwhile
  4. Module cache hit? → caller cache, return
  5. Register the load and await it (image: the value's function, then color, icon, image, emoji or symbol and text tests, property images, embeds)
  6. File's generation moved? → drop the result
     Else → caller cache, then promote while still the registered load, past no nameless invalidation, and canPromote
  7. Release the load's own registration
```

A text preview is answered at step 2 in three cases, checked in this order: a non-Markdown file, answered `''` whatever its property value; a text preview property value, answered trimmed; and `showNoteContent` off, answered `''`. None of them computes a key, joins or registers a load, or reaches the module cache — only the caller cache records the answer.

Every image outcome is a whole `ImageOutcome` built on `EMPTY_IMAGE_OUTCOME`, so each field the outcome did not produce is at its empty value. Replacing the whole record is what keeps `mails → photo.png → red` from leaving a stale icon or image behind.

An outcome with a transient YouTube miss (see [YouTube thumbnail extraction](#youtube-thumbnail-extraction)) answers its caller but is not promoted to the module cache (`canPromote` on the image channel).

### Invalidation

Registered in [main.ts](../../main.ts) on vault events.

| Event | Call | Effect |
| --- | --- | --- |
| Any file modified or deleted | `invalidateContentCacheForFile(file)` | Both channels drop the file's results and its load in flight, and bump its generation |
| Any file renamed | `invalidateImageResultsForFile(file)` | Image results only: embeds resolve against the note's folder, while text previews carry the name in their key wherever it changes the output |
| Image file modified, deleted, created or renamed (old and new path) | `invalidateImageResultsReferencing(path)` | Bumps `promotionEpoch`, then visits only the files the `filesByReferencedName` index files under the image's `pathFileNameKey()`, dropping each entry whose decoded paths match the file or whose unresolved link names match its name |

The create listener registers once the layout is ready, since the vault fires `create` for every existing file while it loads. An image file's modify also drops its measured aspect ratios (see [Aspect ratio caching](#aspect-ratio-caching)).

## Image path resolution

### Processing pipeline ([image.ts](../../src/core/image.ts))

| Step | Function                      | Sync/Async | What it does                                                                                     |
| ---- | ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------ |
| 1    | `processImagePaths()`         | Sync       | Strips wikilink syntax, validates extensions, separates internal vs external, skips YouTube page URLs |
| 2    | `resolveInternalImagePaths()` | Sync       | Resolves internal paths via `metadataCache.getFirstLinkpathDest()`, gets resource URLs           |
| 3    | Browser native                | Async      | External URLs passed through without validation (browser handles load/error at render time), each serialized once by `toSerializedUrl()` into the form `img.src` reads back — spaces and non-ASCII percent-encoded, the host lowercased. Step 1 does it for property values, and `resolveEmbedCandidate()` in `image-extraction.ts` for in-note embeds, because every broken-URL comparison matches an `img`'s `src` against these strings |

**Valid extensions**: avif, bmp, gif, jpeg, jpg, png, svg, webp.

### Fallback chain

Order in `loadImageForEntry()`: Per-caller cache check -> Self-image check (sync, short-circuits) -> `resolveVisualValue()` on the first value (its function first, then color, icon, image, emoji or symbol, text) -> Property image processing -> Embed extraction (async) -> Empty string.

The self-image check runs BEFORE property processing. When `showFileImages !== 'never'`, no property values exist, and the file itself is an image, it returns the file's resource path immediately — skipping property processing and embed extraction entirely.

### Five-way outcome: image, color, icon, html, or text

The image property does not have to name a path. `getAllPropertyValues()` ([property-extraction.ts](../../src/core/property-extraction.ts)) reads each value as a `PropertyValueItem`: its text and the Bases function that made it (`icon`, `image`, `html`, `link` for a wikilink or URL value, else null). Dates are read too, formatted with the plugin's date settings. `getFirstImageCandidate(values)` — the first item with non-empty text — goes through `resolveVisualValue()` ([visual-value.ts](../../src/core/visual-value.ts)) before anything is resolved as a path. The Icon property resolves its value through the same function, so the two properties accept the same values in the same order; each draws the result its own way. A color, an icon, an html or a text result short-circuits the whole pipeline: no path processing, no embed extraction, no aspect-ratio measurement, and `hasImage: false`. An image reference, or no result, sends the whole list on to the path pipeline, which also finds an image later in a list whose first entry resolves to nothing. Only items whose type is null, `image` or `link` become paths: an `icon()` or `html()` item never does, and a note's `[[cover.png]]` arrives as a link value.

| Order | Test | Detector | Result field | Carried on |
| --- | --- | --- | --- | --- |
| 1 | CSS color | `isCssColor()` ([css-color.ts](../../src/core/css-color.ts)) | `color` | `CardData.imageColor` |
| 2 | Lucide icon name | `resolveLucideIconName()` ([icon-name.ts](../../src/utils/icon-name.ts)) | `icon` | `CardData.imageIcon` |
| 3 | Image reference | `toInlineImageReference()` ([image.ts](../../src/core/image.ts)) | — (path pipeline) | `CardData.imageUrl` |
| 4 | Opens with an emoji or symbol | `resolveGlyphText()` ([emoji-value.ts](../../src/utils/emoji-value.ts)) | `emoji`, the whole text | `CardData.imageEmoji` |
| 5 | Any other text, unless a link or URL (`isLinkOrUrl()`) | `resolveVisualValue()` | `emoji`, the whole text | `CardData.imageEmoji` |

The tests run only for a plain value (type null). A value's function decides before them: `icon()` resolves only as an icon, `image()` and a link value only as an image reference, and `html()` to `html` (`CardData.imageHtml`), and only when its text is non-empty once its media is dropped (`analyzeHtmlValue()`, [html-value.ts](../../src/core/html-value.ts)). A media-only `html()` value is no outcome, so the card keeps its embeds.

Five details are load-bearing:

- **Colour is tested first, and that ordering is permanent.** Lucide gains icons steadily, so the overlap between icon names and CSS colour keywords only grows. Colour-first means a future addition can never change what an existing card renders; icon-first means shipping an icon named after a colour would silently flip existing cards from a swatch to a glyph. As of the bundled set the overlap is exactly `menu` and `wheat`.
- **`lucide-` is the escape hatch, and it needs no list.** `CSS.supports('color', 'lucide-…')` is false for every input, so a prefixed name always reaches the icon test. This holds for collisions that do not exist yet.
- **The decision lives here, not in `data-transform`.** Both caches already key on the joined value list; `data-transform` cannot see a comma-separated multi-property string.
- **The image test precedes the text test.** A path or URL can open with a symbol, such as `~` or `$`, so `~photo.png` would otherwise draw as text. Color, icon and image are disjoint for everything Obsidian ships: a Lucide id has no `.`, `/` or `:`, and no color ends in an image extension. `addIcon` stores ids verbatim with no sanitizing, so a plugin *could* register an id that also reads as an image or a glyph and have the icon test claim it — recorded rather than coded around.
- **Text is kept whole.** Any plain value left after the four tests is text, and the outcome holds the whole trimmed value: `★★★`, `🎉 🔥`, `★ Favorite`, `Favorite`, `N/A` and `x/y` each draw whole, where the Icon property draws only the first glyph at Left. A link or a URL (`isLinkOrUrl()`: a whole wikilink, embed or Markdown link, or text with a `://` scheme) is never text, so a missing note link never turns into words; a path with an image extension resolves as an image first, so a missing cover never does either. A glyph glued to a ZWJ is stored in emoji presentation, so a bare `❤‍🔥` combines; a lone `❤` stays as typed, a symbol; see [emoji-value.ts](../../src/utils/emoji-value.ts) for the VS16 rules.

The first candidate decides for the whole list — a list led by a color, an icon name, html or text ignores every path after it, and a list led by a path takes the multi-image route unchanged.

| `showFileImages` setting | Behavior                                             |
| -------------------------- | ---------------------------------------------------- |
| `'always'`                 | Property images + append in-note embeds              |
| `'if-unavailable'`         | Embeds only if property images array is empty        |
| `'never'`                  | Property images only, no embeds, no self-image check |

**Self-image**: Image files (extension in `VALID_IMAGE_EXTENSIONS`, Obsidian's image formats plus `.ico`) use themselves as card image when no property images exist. Gated on `showFileImages !== 'never'` AND `imagePropertyValues.length === 0`. Synchronous (`getResourcePath`), bypasses in-flight dedup.

## Embed extraction (`extractImageEmbeds()`)

Parses file content to find image references not declared in properties.

### Processing steps

1. Read file content via `vault.cachedRead()`, truncate at 100KB on line boundary
2. Strip frontmatter (handles Unix `\n` and Windows `\r\n` line endings)
3. Build an opaque scan of the content via `scanOpaque()` (see [Opaque regions](#opaque-regions))
4. Extract three embed types sequentially (cardlink, wikilink, markdown), collect with document positions, then sort by position, so extraction order never decides image order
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
- **A YouTube page is never an image, and one naming no video takes no slot.** `isYouTubePageUrl()` (`youtube-preview.ts`) matches `youtu.be` and every `youtube.com` host except `img.youtube.com`, with or without a video ID. `processImagePaths()` skips every such property value, and `resolveEmbedCandidate()` turns such an embed into a thumbnail probe only when it names a video and YouTube embeds are included — any other page fills no slot. `img.youtube.com` serves thumbnails, so its URLs pass as ordinary external images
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

The resolved-thumbnail memo (`thumbnailCache` in `resolveYouTubeThumbnail()`) is keyed by **video ID plus the rung ladder the target width selects** — `youtubeRungKey()`, the ladder's first rung. A width picks one of only four ladders, and every width that picks the same one probes the same rungs to the same answer; keyed by the raw width, each card size change re-probed every video. Keyed by ID alone, the first caller's rung would win for the whole session and a thumbnail-sized view would inherit a poster-sized view's 1280px image. The *resolved* rung cannot be the key -- it is unknown until the probe finishes. An omitted target, which is how the image viewer asks for full resolution, keys the maxres-first ladder. A `transient` result leaves the memo as it settles, only while the memo still holds that probe: callers already waiting on it share it, and the next caller probes afresh.

Probes are pre-started concurrently before the resolution loop, keyed by **video ID** so `youtu.be/X` and `watch?v=X` share one (upstream dedup is by path). `maxImages` is the slots left for embeds once the caller's own images are counted: `resolveImageOutcome()` in `content-loader.ts` passes `MAX_MULTI_IMAGES - validImages.length` under `'always'`, and the full `MAX_MULTI_IMAGES` under `'if-unavailable'`, which extracts only when the properties gave none. It bounds both the result and the probes: pre-starting stops once the slots earlier embeds fill for certain, plus the probes started, reach it. At most `maxImages` pre-start: a 100KB link dump admits thousands of YouTube embeds, and sequential requests for each would compete with real card images on a phone when only `maxImages` can be shown. Embeds past that bound resolve lazily inside the loop, which is reachable because a YouTube embed resolving to no thumbnail fills no result slot.

Each embed the loop reaches whose result is `transient` reports its video ID in the returned `transientYouTubeIds` (`ExtractedImageEmbeds`); a pre-started probe the loop never reaches reports nothing. `resolveImageOutcome()` gathers them, and a non-empty list marks the module entry `transient`, which `canPromote` refuses.

## Broken URL tracking

| Structure         | Type          | Scope  | Lifetime                               | Bounded by                                                          |
| ----------------- | ------------- | ------ | -------------------------------------- | ------------------------------------------------------------------- |
| `brokenImageUrls` | `Set<string>` | Module | Until the card that saw it draws again | Failures of cards drawn since plugin load that have not drawn again |

- `markImageBroken(url)`: Called on any load error
- `forgetBrokenUrls(urls)`: Called at the start of every card draw — a full render, an in-place replacement for an image change, or a virtual-scroll remount, in Grid and Masonry alike — which then tries each URL again. Native Cards view retries only when recycling redraws a card, see [Native comparison](#native-comparison)
- **Skip set within a draw**: scrub, Slide, preload and the image viewer read it. An `img` `error` cannot tell a broken picture from an unreachable host, so neither may outlive the card's next draw
- Cleared on plugin load and unload via `initImageCaches()` / `cleanupImageCaches()` in [multi-image/preload.ts](../../src/core/multi-image/preload.ts) (see [image-navigation.md](image-navigation.md#external-image-status-probe) for the external image status probe's lifecycle)

Accepted outcomes:

- **Retry points**: A failed picture retries when the base is reopened, the view redraws, the note's image changes, or its card scrolls back into view from beyond the mounted zone. A card that stays inside the mounted zone keeps its placeholder until one of those.
- **Broken pictures are retried**: A genuinely broken picture (HTTP error, bad file) is requested again on each draw of its card and shows the empty cover until its `error`. The cover then takes the placeholder's size, moving the cards below. On a scroll-back remount that move waits until scrolling settles, since a remounted card's height stays locked until then (`mountVirtualItem` in both views).
- **Shared addresses**: A card forgetting a URL also clears it for another card showing the same URL; that card's next Slide or image viewer step onto it tries it again. A card that spliced the URL out of its own frames (scrub frame recovery, the preload status probe's `broken`) keeps it out until its own next draw.

Rejected: retrying only on a full redraw, and retrying when the device comes back online — nothing listens for `online`. Both views draw a card afresh when it scrolls back from beyond the mounted zone, so the per-draw retry needs no mechanism of its own.

Three failure memories live outside this set:

- **`brokenStatusUrls`** in [multi-image/preload.ts](../../src/core/multi-image/preload.ts): a URL whose host answered the preload status probe with an HTTP error status answers `broken` for the plugin session, with no second request.
- **`transientStatusUrls`** in [multi-image/preload.ts](../../src/core/multi-image/preload.ts): a URL whose host answered the probe with a status below 400 — the image exists, but its native load failed — answers `transient` for the plugin session, with no second request. A network failure with no status is not remembered.
- **The YouTube `thumbnailCache`** in [youtube-preview.ts](../../src/core/youtube-preview.ts): a definitive miss, meaning every rung answered the placeholder, is memoised for the plugin session; a network failure is not (see [YouTube thumbnail extraction](#youtube-thumbnail-extraction)).

### Icon property images

The title icon's `img` ([card-dom-structure.md](card-dom-structure.md)) runs outside this pipeline: no cache, no `brokenImageUrls` entry, no placeholder. It follows the same retry policy by construction.

- **Resolved at each draw**: `CardData.iconImage` keeps the reference — a serialized URL or a vault link path, from `toInlineImageReference()` — and every render, remount and in-place update resolves it with `resolveInlineImageSrc()`. A file created after its note, renamed or modified (a new `?mtime` src) shows on the card's next draw, and a deleted one leaves no src and so no failed load. A card that stays mounted keeps what it drew.
- **A failure redraws without it**: the img's `error` calls `dropFailedIconImage()`, which redraws the slot from a copy of the card with `iconImage` cleared, then reruns the passes an in-place content change needs — structural classes, the text preview clamp, the poster clip, scroll gradients — since the card's outer box may not change. No empty box or empty marker row remains, and the card shows no icon.
- **Retried on the next draw**: `CardData` is not mutated, so the next draw tries the image again, as covers do.
- **Ignored errors**: an `error` on an img that is no longer connected, or whose `src` was cleared (`isClearedImageSrc()`), changes nothing.

### Property images

A Bases `image()` value in a property row, a list item or the subtitle draws as `img.property-image` ([card-dom-structure.md](card-dom-structure.md)). Like the Icon property's image it runs outside this pipeline: no cache, no `brokenImageUrls` entry, no placeholder, no aspect ratio.

- **The inline image reference**: `toInlineValueMarker()` ([inline-value-marker.ts](../../src/core/inline-value-marker.ts)) stores the value's `toInlineImageReference()` in its marker, and every draw of the row resolves it with `resolveInlineImageSrc()` against the card's note. The formats are the card image formats (`VALID_IMAGE_EXTENSIONS`), `.ico` included. A reference naming no file renders the value's text instead.
- **Differs from native**: native sets the value as the src, resolving a bare name from the vault root, and draws `file:///`, `data:` and `app://` values too. Here a bare name resolves from the card's note, as links in that note do, and only vault image files and http(s) URLs draw.
- **A failure falls back to its text**: the img's `error` replaces it with the value's text — a `div.text-wrapper` in `.property-content`, the list item's own text in a list — then queues the card for the follow-up below. It ignores an `error` on an img no longer connected, or whose `src` was cleared (`isClearedImageSrc()`). The next draw tries the image again.
- **Release**: the img is stripped on virtual-scroll unmount with the rest of the card, and when `rerenderProperties()` or `rerenderSubtitle()` rebuilds the row or subtitle in place (see [Releasing downloads](#releasing-downloads-image-releasets)).
- **Markdown image embeds download nothing**: an external `![](url)` in a value renders as a link, not a picture (see [card-dom-structure.md](card-dom-structure.md)). Only `image()` values draw here.

#### Batched follow-up (`queueImageChange()`)

A row image that is not `complete` at render is 0 wide until it loads, so the mount's gradient pass read a scrolling row as not scrollable; a fallback can change a row's width or a subtitle's line count the same way. Both queue the card on `SharedCardRenderer` for one pass per frame, `flushImageChanges()`:

| Queued from | Follow-up |
| --- | --- |
| A `.property` row | One `initializeScrollGradientsForCards()` over every queued card |
| The subtitle, clippable poster card (`isClippablePosterCard()`) | One `clipPosterStaticOverflowBatch()` |
| The subtitle, other poster card with a poster image | `updateVerticalScrollGradient()` on its `.card-content`, whose fade otherwise updates only on scroll |
| The subtitle, any other card | None: its height follows its content, and both views re-lay it out |

- **No listener for a complete img**: one already `complete` after `appendImage()` has its full width at once (measured), so the mount's own pass is correct.
- **Held while the tab is hidden**: a card that reads `clientWidth` 0 at the flush is in a hidden tab, whose fields the gradient pass skips, and neither view re-runs its passes when the tab returns at the same width. It moves to a held set that `refreshImageChangesWhileHidden()` flushes: Grid calls it in its container observer's return-from-zero branch, Masonry on every non-zero container resize. A content-hidden card is not zero wide, so it stays in the batch and the gradient pass records it for its reveal.
- **Dropped with the cards**: `cleanup()`, which every full render runs, cancels a pending frame on the window that issued it and empties every set.
- **Content-hidden poster cards**: a subtitle image that settles while its clippable poster card is content-hidden reaches the clip batch, which records the card rather than clipping it, and the card's reveal re-clips it (see [poster.md](poster.md#content-hidden-filter)). The Icon property image's failure path (`dropFailedIconImage()`) relies on the same record.

### Native comparison

**Observed**: 2026-09-26, Obsidian 1.14.2 — `app.js:182190-182240` (`updateVirtualDisplay`), `:181727` (`w8`).

Native Cards view retries a failed cover only as a side effect of recycling its card items:

- **Items are recycled, not redrawn.** `updateVirtualDisplay` keeps the item of an entry that stays visible, and draws an entering entry into an item popped from its unused pool, oldest first, or into a new one. The pool is capped at max(10, 2 × cards per row).
- **The same value never refetches.** `w8` writes the cover's `background-image` only when it differs from that item's last value. Measured in Obsidian's Chromium: re-setting a failed `background-image` to the same value fetches nothing, while switching through `none` or another URL first fetches it again.
- **So native retries by chance.** A card that scrolls out and back into an item that last showed another card retries its picture. One that stays on screen, or lands back in its own item, keeps the failure. Retrying on every draw is the deterministic superset.

## Aspect ratio caching

| Structure            | Type                                 | Scope  | Bounded by               |
| -------------------- | ------------------------------------ | ------ | ------------------------ |
| `imageMetadataCache` | `Map<url, { aspectRatio: number; decodedPath: string \| null }>` | Module | User's vault image count |

- **Default**: `DEFAULT_ASPECT_RATIO = 0.75` (4:3 landscape), used on error or invalid dimensions
- **Set in** `handleImageLoad()` when `naturalWidth >= 1px` and `naturalHeight >= 1px` — or earlier, at first rows, by the first-rows watch for a card not yet carrying `image-ratio-known` (see [First-rows watch](#first-rows-watch-watchfirstrows) below)
- **Applied pre-render** via `applyCachedImageMetadata()` -> sets `--actual-aspect-ratio` CSS variable
- **Invalidated** by `invalidateCacheForFile()` on an image file's modify. A file-name index (`FileNameIndex`, keyed by `pathFileNameKey()`, the path's last segment lowercased) names the candidate keys, and the decoded suffix match confirms each, so the event visits only entries that can match rather than the whole cache. Each entry's decoded path is stored at insertion, so invalidation never decodes
- **Lock flag**: `dataset.aspectRatioSet = '1'` prevents overwriting during multi-image navigation
- **Unbounded by design**: Entries ~20 bytes each; eviction cost (layout flash) outweighs growth

### Persisted store

`imageMetadataCache` is module-scoped, so it starts empty on every app launch and the first masonry layout of a session places cards against pre-image heights. A second, persisted store backs it.

| Aspect | Behavior |
| --- | --- |
| Storage | `app.saveLocalStorage()` / `app.loadLocalStorage()` under key `dynamic-views-aspect-ratios` (vault-namespaced by Obsidian) |
| Key | Image src with its trailing pure-numeric mtime query stripped — vault resource URLs only. External URLs with semantic queries and query-less srcs are not eligible |
| Value | Aspect ratio rounded to 3 decimals |
| Cap | 2000 entries; the serialized payload drops from the front (oldest first) |
| Save | Trailing debounce of 2000 ms, so a burst of image loads produces one write. Only a changed ratio or a removed entry arms it: every load and remount re-measures a stored ratio, and an unchanged one only moves its key to the newest end of the recency order (`persistOrderDirty`). `flushAspectRatioPersistence()` on plugin unload writes a pending save, or a recency order that moved without one |
| Hydration | Lazy — the store is parsed on first read or write, never at plugin load |
| Invalidation | `invalidateCacheForFile()` deletes matching persisted keys alongside in-memory ones, through a file-name index of its own and the same decoded suffix match |

- **IO injection**: `initAspectRatioPersistence({ load, save })` is called from [main.ts](../../main.ts) `onload`. `core/` never touches `app` directly — the store only ever sees two closures.
- **Read order**: `getCachedAspectRatio()` returns the in-memory entry when present (this session's measurement) and falls back to the persisted one. `applyCachedImageMetadata()` treats a persisted hit exactly like an in-memory hit: it sets `--actual-aspect-ratio` but not `image-ready`, so the fade still waits for the real load.
- **Malformed payloads** hydrate to an empty store rather than throwing.

## Image load event handlers

### `setupImageLoadHandler()`

> For multi-image navigation, preloading, and failed image recovery, see [image-navigation.md](image-navigation.md).

All three card loader entry points — `setupImageLoadHandler()`, `setupBackdropImageLoader()` and `setupSequentialFallback()` — take one options object (`CardImageOptions`: `signal`, `onLayoutUpdate`, `onFailed`) and return nothing. The render's `signal` is the whole teardown: every listener is bound to it, the first-rows watch stops on its `abort`, and a pending failure settle stands down once it has aborted.

1. Apply cached metadata upfront (`applyCachedImageMetadata`), unless the card is already `image-ready`
2. Check already-loaded state (`complete && naturalWidth > 0 && naturalHeight > 0 && !image-ready`)
3. If loaded: call `handleImageLoad()` at once — synchronously, inside `renderCard` — and return
4. Otherwise: register `load`/`error` listeners with `{ once: true, signal }`, and start a first-rows watch (`watchFirstRows()`)
5. On `load`: a remount whose ratio is already known bails through `handleKnownRatioRemountLoad()` (see the remount case below); any other load runs `handleImageLoad()`
6. On `error`: ignored after a measured load (`aspectRatioSet`) or for a cleared `src` (`isClearedImageSrc()`). Otherwise the URL is marked broken and, unless the surface settles its own failure (`framesSettleOwnFailure`, set for a multi-frame surface), `scheduleAllImagesFailed()` settles the card two frames out — standing down if the element's `src` has moved on since (`failedSrc`)

### First-rows watch (`watchFirstRows()`)

No event marks an image's first painted rows — `naturalWidth`/`naturalHeight` turn non-zero with them, well before `load`, in both Chromium and WebKit. `setupImageLoadHandler()`'s pending branch and `setupBackdropImageLoader()`'s pending branch (see [Backdrop multi-image fallback](#backdrop-multi-image-fallback-setupbackdropimageloader) below) both start a watch alongside their `load`/`error` listeners, so a still-downloading picture fades in and claims its known aspect ratio at first rows instead of waiting for `load`.

- **Marker class**: `image-has-pixels`, added to the card the moment `naturalWidth`/`naturalHeight` turn non-zero. Card cover, thumbnail, poster and backdrop images lift their opacity fade at the first of `image-has-pixels` or `image-ready` (`_cover-elements.scss`, `_previews.scss`, `_image.scss`).
- **Early ratio**: if the card does not yet carry `image-ratio-known`, the watch also calls `setKnownAspectRatio()` from the same first-rows measurement, caches the ratio in memory and in the persisted store as `handleImageLoad()` does, and runs the caller's `onLayoutUpdate`. On a first mount `load` writes the ratio again in `handleImageLoad()` — a harmless re-write of the same number — and it is the only write for a picture that arrives whole; the watch leaves `dataset.aspectRatioSet` to that load, since the flag marks a measured load, not first rows (see the remount case below).
- **A 100ms timer poll, not a frame loop**: one `setTimeout` poll serves every watched image in every window, and a watch started while a pass is pending joins that pass rather than scheduling a second timer. Measured in a desktop popout at 120Hz, the `requestAnimationFrame` loop this replaced cost 25–37ms of main-thread time per second, mostly the rendering pipeline each requested frame runs; the 100ms timer costs ~2ms, within idle noise. A lift at most 100ms late is hidden under the fade.
- **First check on the next pass**: there is no deferral counter, and this replaces the old one-frame deferral. A card built while its picture already streams — a re-render, or a second card sharing the same URL — reports `naturalWidth` at setup, and lifting then would drop the fade on the very frame it was set to `opacity: 0`, popping instead of fading. Every watch is first checked at least a full 100ms after it starts, by which time a visible window has styled the image at `opacity: 0`, so the fade ramps. The watch that starts the poll gets that from the timer itself. A watch that joins a pass already pending skips that pass (`skipFirstPass`), since it may come before the next frame, and is first checked on the one after.
- **Then a 1s poll**: an entry still unresolved after 300 checks (30 seconds at 100ms) moves to a 1-second poll, so a stalled download costs a tenth of the callbacks — Chromium never aborts a body stalled after its headers arrive, so a slow server can still take minutes to finish.
- **Main-window timers**: both polls run on the main window's `setTimeout`, never a popout's, per the timer rule in [popout-window-safety.md](../patterns/popout-window-safety.md) — a timer scheduled on a popout window is destroyed, silently, when that window closes.
- **Element-keyed, not `src`-keyed**: an entry follows the `<img>` element itself. A `src` rewritten inside an `error` handler (the backdrop's own multi-URL fallback, or the Slide navigator's recovery path) is picked up on the watch's next check with no special-case code — the element simply reports `complete: false` again once a new `src` is assigned.
- **Remount case**: a Masonry virtual-scroll remount or a Grid remount adds `image-ready` at mount, behind `skip-image-fade`, once `renderCard` returns — before any `load` or `error` event can fire. A card carrying `image-ready` without `image-ratio-known` is left watched: a streaming remount gets its ratio, cached, from the watch at first rows; one arriving whole gets it from `handleImageLoad()`. With both classes present, the asynchronous `load` bails through `handleKnownRatioRemountLoad()` — no re-measure, no relayout — but still marks the card measured (`aspectRatioSet`) when the picture decoded, so a later Slide step keeps the card's ratio and a later `error` stays ignored. The backdrop loader, which posters use too, runs the same guard (see [Guard conditions](#guard-conditions) below).
- **A memory-cached picture never reaches that bail**: a cover, poster or backdrop already `complete` when its loader runs is handled synchronously inside `renderCard`, before the view adds `image-ready`, so `handleImageLoad()` runs and calls the layout callback. The call costs no layout read: Masonry's layout function returns before reading geometry while any card is unmounted, and the card being remounted counts as unmounted until `renderCard` returns. In Grid the callback is a no-op, since Grid never sets a layout function.
- **Stops on**: disconnection, `image-has-pixels` already set, `image-ready` together with `image-ratio-known`, or `img.complete` becoming true (at which point the `load`/`error` handlers own the card).
- **Known exclusion**: a scrub frame gets no watch of its own. External scrub frames now stream into an emptied element, which the watch does not watch unless it is the watched element itself: a scrub during a first picture's download can move the watched element onto the scrubbed-to `src` and have the watch measure that frame instead, external or vault, which `load` later overwrites once its own image finishes.

### `handleImageLoad()`

Executed after successful image load.

1. Validate natural dimensions (>= 1px)
2. Cache `aspectRatio = naturalHeight / naturalWidth`
3. Set `--actual-aspect-ratio` CSS variable on card element
4. Lock `dataset.aspectRatioSet` flag
5. Fade-in: with a `.dynamic-views-redraw-no-fade` ancestor (`REDRAW_NO_FADE_CLASS`) (a full render redrawing cards already on screen, shuffle included) or the card's own `skip-image-fade` (a remount), add `image-ready` synchronously with no transition, which for a memory-cached picture is the render task itself; otherwise double-rAF pattern
6. Guard `isConnected` during both rAF callbacks
7. Call optional `onLayoutUpdate` callback (masonry reflow)

The loaded image is deliberately NOT copied anywhere — see [image-navigation.md](image-navigation.md#external-image-status-probe) for why.

### Double-rAF fade pattern

Single `requestAnimationFrame` can be batched with the initial render paint. Double-rAF guarantees a paint cycle between setting `opacity: 0` and adding `image-ready` (which transitions to `opacity: 1`).

```
rAF #1: Browser observes opacity:0 state
  rAF #2: Add image-ready class -> triggers CSS transition
```

Both callbacks guard `isConnected` to handle cards unmounted between frames.

## Backdrop multi-image fallback (`setupBackdropImageLoader()`)

Poster and backdrop images both load through `setupBackdropImageLoader()`, which falls back through the card's image set on error.

1. Apply cached metadata, and handle an already-loaded image synchronously, as `setupImageLoadHandler()` does
2. On `load`: stand down once the signal has aborted, bail through the remount guard (`handleKnownRatioRemountLoad()`), else run `handleImageLoad()`
3. On `error`: `setupSequentialFallback()` walks the set (below)
4. Start a [first-rows watch](#first-rows-watch-watchfirstrows), stopped by the signal's `abort` like every listener here

### Sequential fallback (`setupSequentialFallback()`)

Shared by the backdrop loader and by a cover or thumbnail with several images and no scrub surface (`renderImage`). It walks the set on one element, one entry per `error`, from entry 0, which the caller has already shown:

- **A cleared `src` is no failure.** An `error` on an img whose `src` attribute is empty or missing (`isClearedImageSrc()`) is ignored, since clearing a `src` fires `error` too.
- **Marked by set entry, not by `src`.** The failed entry goes into `brokenImageUrls`, the key every reader looks up. The element's `src` getter reads an entry back in serialized form, which one with a space or non-ASCII need not match.
- **The next entry goes through `show`.** The caller's `show(raw)` gives the element the next entry's raw URL: unhidden, for the backdrop loader, and through the frame record (`assignFrame`), which the image viewer reads its opening index from, for `renderImage`. Nothing is shown for an aborted signal or a disconnected element.
- **The last failure settles the card.** `scheduleAllImagesFailed()` then runs `handleAllImagesFailed()` two frames out, so a failed poster or backdrop loses its element like any other format (see below).

## Placeholder injection (`handleAllImagesFailed()`)

Called through `scheduleAllImagesFailed()` once every card image has failed at runtime. The schedule runs two frames out, the deferral the load path's fade uses, and re-checks in each frame that the signal has not aborted and that the card and img are still connected; given a `failedSrc`, it also stands down once the img has moved on to another source. It then hides the broken img, calls `handleAllImagesFailed()` and the caller's `onFailed`, and — unless an earlier image already measured the card — adds `image-ready` with the fallback ratio and relays out.

`handleAllImagesFailed()` first unconditionally adds `.no-valid-images` to the card element, then branches by image format:

| Image format | DOM mutation                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| Thumbnail    | Remove `.card-thumbnail`, inject `.card-thumbnail-placeholder` (removal ensures `:only-child` CSS collapse) |
| Cover        | Add `.card-cover-wrapper-placeholder` class, remove `.card-cover`, inject `.card-cover-placeholder`, and swap the card's `has-cover` for `has-cover-placeholder` + `has-cover-wrapper-placeholder`, the classes the render path gives an imageless cover |
| Poster       | Remove `.card-poster` and the card's `has-poster`. The fade gradient, poster background and overlay filter are scoped to `.card-poster`, so an element left behind would paint a fade over an empty box |
| Backdrop     | Remove `.card-backdrop` and the card's `has-backdrop` |

## Guard conditions

| Guard                     | Prevents                                             | Location                                              |
| ------------------------- | ---------------------------------------------------- | ----------------------------------------------------- |
| Per-caller cache hit      | Re-loading a file the view already resolved          | `loadThroughCaches()`                                 |
| In-flight dedup           | Concurrent same-config loads across views            | `loadThroughCaches()`                                 |
| Generation and epoch      | A result read before an invalidation landing in a cache after it | `loadThroughCaches()` (`generations`, `promotionEpoch`) |
| `isConnected` check       | DOM access on unmounted cards during rAF, or redrawing the icon slot or a property row of a card already torn down | `handleImageLoad()`, `scheduleAllImagesFailed()`, `setupSequentialFallback()`, the Icon property image's error listener (`fillTitleGlyph()`), the property image's error listener (`appendInlineValue()`), the follow-up flush (`flushImageChanges()`) |
| `image-ready` class guard | Double-processing prevention. The load handler bails on `image-ready` together with `image-ratio-known` (`handleKnownRatioRemountLoad()`), and the error handler on a measured load (`aspectRatioSet`), since a remount adds `image-ready` before any outcome. On a multi-frame surface (`framesSettleOwnFailure`), the error handler only marks, and the surface's own recovery settles the placeholder | `setupImageLoadHandler()`, `setupBackdropImageLoader()` |
| `AbortSignal` check       | Orphaned operations after teardown: every listener, the first-rows watch, a pending failure settle | All three loaders, `scheduleAllImagesFailed()` |
| Cleared `src`             | Taking the `error` a cleared `src` fires for a failure | `isClearedImageSrc()` in `setupImageLoadHandler()`, `setupSequentialFallback()`, the Icon property image's error listener (`fillTitleGlyph()`) and the property image's (`appendInlineValue()`) |
| URL match on error        | Settling a card whose img another handler has already advanced | `scheduleAllImagesFailed()` (`failedSrc`), passed by `setupImageLoadHandler()`'s error handler |
| Dimension validation      | Bad aspect ratios from corrupt/broken images (< 1px) | `handleImageLoad()`                                   |

## Invariants

1. `hasImage` is always set (never `undefined`) -- differentiates "no images" from "not yet loaded"
2. Composite key includes all output-affecting params -- immutable contract
3. Self-image short-circuits before property processing; `resolveVisualValue()` honors the value's function first, then tests a plain value for color, then icon, then image, then emoji or symbol text, then any text, and all of it precedes property images; property images checked before embed fallback
4. Embeds appended after property images, never prepended (in `'always'` mode)
5. YouTube URLs in properties skipped as non-images (thumbnails only extracted from embeds)
6. Frontmatter stripped before embed parsing
7. `aspectRatioSet` flag prevents aspect ratio updates during multi-image navigation after first successful load
8. Embed paths deduplicated -- no image loaded twice even if referenced multiple ways
9. `image-ready` class is the single source of truth for "image processing complete" -- both success and error paths set it. `image-has-pixels` is an earlier, partial signal from the first-rows watch (fade and ratio only) and never substitutes for it. A remount adds `image-ready` before any outcome arrives, so the load and error handlers key on the ratio (`image-ratio-known`) and on a measured load (`aspectRatioSet`) instead of on `image-ready` alone
10. The broken URL set is never persisted, and no `brokenImageUrls` entry hides a picture past its card's next draw
11. `skip-image-fade` (card-level, set inside `renderCard` before image handlers run) makes `handleImageLoad` add `image-ready` synchronously instead of deferring via double-rAF -- prevents re-fade on virtual scroll remount. `dynamic-views-redraw-no-fade` (`REDRAW_NO_FADE_CLASS`, exported from `image-loader.ts`) sits on the view container (`.dynamic-views`) during any full render that redraws existing cards, shuffle included -- `skipImageFadeForRedraw()` sets it before `empty()` when cards are present and lifts it two frames out. It suppresses image transitions only (`transition: none !important`), never forcing opacity, and `handleImageLoad` adds `image-ready` synchronously under it. A first render has no cards to redraw and keeps the fade; a picture still loading when the class lifts fades in as usual
12. A loaded card image is held at full opacity, unconditionally -- `_image.scss` forces `opacity: 1 !important` on every `:is(.image-ready, .image-has-pixels)` card's `img` (excluding the four multi-image enter/exit states, which keyframe their own opacity), so no theme's own image-dimming (e.g. Baseline's Dim media in dark mode, Minimal's image muting) ever reaches a card. `Dim images in dark mode` -- which dims the image's wrapper, never the `img` -- is therefore the only dimming control cards have. Any future opacity change on a loaded card image MUST target the wrapper, not the `img`, or this rule overrides it

## Reactive image updates (Bases)

When a file's content changes and the image URL differs between old and new `CardData`, the card views detect this via `SharedCardRenderer.hasImageChanged()`:

- Normalizes `imageUrl` (which may be `undefined`, `string`, or `string[]` for backdrop/multi-image covers) to arrays
- Compares length and element-wise equality

This drives the update strategy in `updateCardsInPlace`:
- **Image changed** → full card replacement via `renderCard` (image DOM is too intertwined with cover, multi-image and aspect-ratio wiring to patch). The old card's downloads are released after a grace delay, see [Releasing downloads](#releasing-downloads-image-releasets)
- **Image unchanged** → surgical `updateCardContent()` (title, subtitle, properties, text preview, URL button, structural classes)

## Releasing downloads (`image-release.ts`)

**Observed**: 2026-09-27, Electron 43; macOS Safari 27.

Removing an element does not abort its image request: a detached `img` keeps downloading to completion. Removing its `src` and `srcset` does abort it on Chromium, and hints WKWebView to release the decoded bitmap sooner. Both helpers remove the attributes rather than set them to `''`, since an empty `src` fires `error` and an absent one fires nothing.

| Helper | Used by | When |
| --- | --- | --- |
| `releaseCardImages(root)` | Virtual-scroll unmount (`unmountVirtualItem`, both views); an Icon property glyph replaced in its slot (`fillTitleGlyph()`); property rows and a subtitle rebuilt in place (`rerenderProperties()`, `rerenderSubtitle()`) | At once |
| `releaseDiscardedCardImages(root)` | A full redraw, just before the container is emptied; an in-place picture change (`updateCardsInPlace`, both views); a group collapse; view unload (`onunload`) | `DISCARDED_IMAGE_RELEASE_DELAY_MS` (2s) after the discard |

- **Discarded cards wait for their successors.** The cards that replace them ask for the same pictures 17–70ms after the discard, in a later task (measured on desktop), and a large base's content load takes longer. Released at discard time instead, a picture still downloading restarted from zero on Chromium, on a view switch and on a card-size redraw alike, and an uncacheable one downloaded twice on WebKit, where removal never aborts.
- **Measured with the delay**: one request serves both cards across a view switch or a redraw, and the old download aborts about 2.5s after a tab close, a picture change or a group collapse.
- **Unmounting keeps its immediate strip.** Only the discard paths above take the delay.
- **Main-window timer.** The delay runs on the main window's `setTimeout`, which outlives a closing popout, over the images collected at discard time, so the strip still reaches elements already detached.

## Downloads at open

A view opens with one batch — its column count × `ROWS_PER_COLUMN` (10), capped at `MAX_BATCH_SIZE` — and `checkAndLoadMore()` then keeps appending batches while the content ends less than `PANE_MULTIPLIER` (3) pane heights below the pane, in Grid and Masonry alike (see [grid-layout.md](grid-layout.md) and [masonry-layout.md](masonry-layout.md)). Short cards therefore open with more than one batch.

- **Every card in those batches loads its image at open.** Card images carry no `loading="lazy"`.
- **Measured** on the Mac with the pane at iPhone width: a two-column Masonry view of 226px thumbnail cards opened with 40 cards and 40 image loads, since its first 20 cards ended only about two panes down; a Grid of 555px cover cards stopped at 20.
- **No second download per card.** The render-time `requestUrl` copy of each loaded image is gone (see [image-navigation.md](image-navigation.md#external-image-status-probe)), so opening no longer starts a second download of each card's picture.
