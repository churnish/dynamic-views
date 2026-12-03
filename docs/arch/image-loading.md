---
title: Image loading and caching pipeline
description: Image URL resolution, two-tier dedup cache, YouTube thumbnails (the ladder's first rung, the missing-rung memo, the step-down past YouTube's stand-in, the per-rung time limit and the hidden-until-proven class), the reserve that refills a failed slot, broken URL tracking, the Icon property image's and property images' failure policy, aspect ratio caching, load handler wiring for both backends, pending external pictures (parked until proven, then the unpark pass), the downloads a view starts at open, and the release of a discarded card's downloads.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
---
# Image loading and caching pipeline

See also: [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md), [`odkb/android-chromium-quirks.md`](https://github.com/churnish/odkb/blob/main/android-chromium-quirks.md)

The image loading pipeline resolves property values and in-note embeds into renderable URLs, deduplicates concurrent loads via a two-tier cache, skips failed URLs within a draw and retries them on the card's next draw, caches aspect ratios to prevent layout flash, holds back an unproven external picture's area until the picture proves itself, shows each card picture as it loads with no fade, as Obsidian shows its own, and releases the downloads of cards it discards.

## Files

| File                           | Role                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `src/core/content-loader.ts` | Async image/text loading through one cache path: caller cache, loads in flight, module results. |
| `src/core/image-loader.ts`   | Image load/error handlers, aspect ratio caching, broken URL tracking, the park decision for an unproven external picture and its proof. |
| `src/core/pending-picture.ts` | The imageless structure the failure path and parking share (`applyImagelessStructure()`), the per-document hidden holder, and the parked picture records. |
| `src/core/image.ts`           | Image path processing, wikilink stripping, URL helpers (`isExternalUrl`, `isClearedImageSrc`, `toSerializedUrl`), the `#invert` embed constants (`INVERT_EMBED_SUFFIX`, `INVERTED_IMAGE_URL_FRAGMENT`) and `stripInvertMarker()`, and the inline image reference and its per-draw resolution (`toInlineImageReference`, `resolveInlineImageSrc`), shared by the Icon property's image and `image()` property values. |
| `src/core/visual-value.ts`    | `resolveVisualValue()`, the resolver the image property and the Icon property share: the value's Bases function decides first (`icon()`, `image()`, `html()`, a link), then a plain value tries color, icon, image reference and emoji or symbol text, and shows any other text unless it is a link or URL. |
| `src/core/image-extraction.ts` | In-note embed extraction (`extractImageEmbeds()`), and which files can hold embeds at all (`canHoldImageEmbeds()`). |
| `src/core/youtube-preview.ts` | YouTube video ID parsing, rung selection, ladder URLs (build, recognize, next rung), the stand-in check, the missing-rung memo, and the image viewer's thumbnail probes and their memo. |
| `src/core/youtube-step-down.ts` | The step-down every element given a ladder URL carries, the per-rung time limit, and the hidden-until-proven class (`dynamic-views-rung-pending`). |
| `src/core/markdown-parsing/blocks.ts` | Hidden block ranges (fenced and indented code, block math, block comments, hidden raw HTML blocks), the raw HTML blocks shown as text, and where an unclosed one ends, by quote and list item. |
| `src/core/markdown-parsing/inline-code.ts` | Inline code spans (`findInlineCodeSpans()`), read by the opaque scan, the inline math cut and the text preview stripper alike. |
| `src/core/markdown-parsing/inline-syntax.ts` | Regex atoms for inline syntax (link labels and destinations, wikilinks, inline footnotes, HTML tags, autolinks) that the inline math cut and the text preview stripper share. |
| `src/core/markdown-parsing/opaque-scan.ts` | Positions where Markdown syntax is literal — code, block math, raw HTML blocks and comments — plus cardlink block bodies, whether a span crosses a table cell's end or sits in a cell the table drops, and the text with every hidden region cut out. |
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
- **Text key**: `showNoteContentIfPropertyUnavailable|omitFirstLineInTextPreview[|fileName|titleString]`, the name pair only under `omitFirstLineInTextPreview: 'ifMatchesTitle'`. Built only for a load that must read the note — see [Cache interaction](#cache-interaction) for the answers that need no key.
- **Every parameter affecting output is in the key.** The same file under different settings is a different entry.

The module entry of an image result (`CachedImageResult`) carries the outcome plus what later events are matched against, derived once as the load settles: the decoded paths of its resource URLs and of its reserve's vault images (see [Reserve](#reserve)), and the lowercased names its unresolved links point at. The reserve's external URLs stay out: they never match a vault event, and an uncapped reserve would fill the index with them.

### Tier 2: Caller cache (per view)

`ContentCache` in [types.ts](../../src/types.ts), held by each view (`contentCache`).

| Structure      | Type                           | Purpose |
| -------------- | ------------------------------ | ------- |
| `images`       | `WeakMap<TFile, ImageOutcome>` | The file's resolved outcome: `images`, `reserveImages` (the pictures past the cap), `hasImage`, `color`, `icon`, `text` (any text, whole), `html` (an `html()` value's raw HTML) |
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
     Else → caller cache, then promote while still the registered load and past no nameless invalidation
  7. Release the load's own registration
```

A text preview is answered at step 2 in three cases, checked in this order: a non-Markdown file, answered `''` whatever its property value; a text preview property value, answered trimmed; and `showNoteContentIfPropertyUnavailable` off, answered `''`. None of them computes a key, joins or registers a load, or reaches the module cache — only the caller cache records the answer.

Every image outcome is a whole `ImageOutcome` built on `EMPTY_IMAGE_OUTCOME`, so each field the outcome did not produce is at its empty value. Replacing the whole record is what keeps `mails → photo.png → red` from leaving a stale icon or image behind.

Every settled outcome is promoted the same way. Extraction no longer waits on YouTube, so no outcome lacks a thumbnail only for now (see [YouTube thumbnail extraction](#youtube-thumbnail-extraction)).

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

The image property does not have to name a path. `getAllPropertyValues()` ([property-extraction.ts](../../src/core/property-extraction.ts)) reads each value as a `PropertyValueItem`: its text and the Bases function that made it (`icon`, `image`, `html`, `link` for a wikilink or URL value, else null). Dates are read too, formatted with the plugin's date settings. `getFirstImageCandidate(values)` — the first item with non-empty text — goes through `resolveVisualValue()` ([visual-value.ts](../../src/core/visual-value.ts)) before anything is resolved as a path. The Icon property resolves its value through the same function, so the two properties accept the same values in the same order; each draws the result its own way. A color, an icon, an html or a text result short-circuits the whole pipeline: no path processing, no embed extraction, no aspect-ratio measurement, and `hasImage: false`. An image reference, or no result, sends the whole list on to the path pipeline, which also finds an image later in a list whose first entry resolves to nothing. Only items whose type is null, `image` or `link` become paths: an `icon()` or `html()` item never does, and a note's `[[cover.png]]` arrives as a link value. A URL value's text is the address it draws through its own `renderTo()`, not its `data` (`readUrlValueLink()` in [url-value.ts](../../src/core/url-value.ts)): Frontmatter Markdown Links hands Bases a placeholder address for a Markdown link to a web page, such as `[Cover](https://…/cover.png)`, and puts the real address on the link only as the value draws, while it turns a Markdown link to a vault file into a link value. A link value holds its link text before any alias as written, `#` fragment and an escaping backslash included, so its text is read to the file path the metadata cache links (`readWikilinkPath()` in [image.ts](../../src/core/image.ts)): `[[x.png#h]]` and `[[x.png\|100]]` both name `x.png`, as the same link in a list does.

| Order | Test | Detector | Result field | Carried on |
| --- | --- | --- | --- | --- |
| 1 | CSS color | `isCssColor()` ([css-color.ts](../../src/core/css-color.ts)) | `color` | `CardData.imageColor` |
| 2 | Lucide icon name | `resolveLucideIconName()` ([icon-name.ts](../../src/utils/icon-name.ts)) | `icon` | `CardData.imageIcon` |
| 3 | Image reference | `toInlineImageReference()` ([image.ts](../../src/core/image.ts)) | — (path pipeline) | `CardData.imageUrl` |
| 4 | Opens with an emoji or symbol | `resolveGlyphText()` ([emoji-value.ts](../../src/utils/emoji-value.ts)) | `text`, the whole text | `CardData.imageText` |
| 5 | Any other text, unless a link or URL (`isLinkOrUrl()`) | `resolveVisualValue()` | `text`, the whole text | `CardData.imageText` |

The tests run only for a plain value (type null). A value's function decides before them: `icon()` resolves only as an icon, `image()` and a link value only as an image reference, and `html()` to `html` (`CardData.imageHtml`), and only when its text is non-empty once its media is dropped (`analyzeHtmlValue()`, [html-value.ts](../../src/core/html-value.ts)). A media-only `html()` value is no outcome, so the card keeps its embeds.

Five details are load-bearing:

- **Color is tested first, and that ordering is permanent.** Lucide gains icons steadily, so the overlap between icon names and CSS color keywords only grows. Color-first means a future addition can never change what an existing card renders; icon-first means shipping an icon named after a color would silently flip existing cards from a swatch to a glyph. As of the bundled set the overlap is exactly `menu` and `wheat`.
- **`lucide-` is the escape hatch, and it needs no list.** `CSS.supports('color', 'lucide-…')` is false for every input, so a prefixed name always reaches the icon test. This holds for collisions that do not exist yet.
- **The decision lives here, not in `data-transform`.** Both caches already key on the joined value list; `data-transform` cannot see a comma-separated multi-property string.
- **The image test precedes the text test.** A path or URL can open with a symbol, such as `~` or `$`, so `~photo.png` would otherwise draw as text. Color, icon and image are disjoint for everything Obsidian ships: a Lucide id has no `.`, `/` or `:`, and no color ends in an image extension. `addIcon` accepts any id as given, so a plugin *could* register an id that also reads as an image or a glyph and have the icon test claim it — recorded rather than coded around.
- **Text is kept whole.** Any plain value left after the four tests is text, and the outcome holds the whole trimmed value: `★★★`, `🎉 🔥`, `★ Favorite`, `Favorite`, `N/A` and `x/y` each draw whole, where the Icon property draws only the first glyph at Left. A link or a URL (`isLinkOrUrl()`: a whole wikilink, embed or Markdown link, or text with a `://` scheme) is never text, so a missing note link never turns into words; a path with an image extension resolves as an image first, so a missing cover never does either. A glyph glued to a ZWJ is stored in emoji presentation, so a bare `❤‍🔥` combines; a lone `❤` stays as typed, a symbol; see [emoji-value.ts](../../src/utils/emoji-value.ts) for the VS16 rules.

The first candidate decides for the whole list — a list led by a color, an icon name, html or text ignores every path after it, and a list led by a path takes the multi-image route unchanged.

| `showFileImages` setting | Behavior                                             |
| -------------------------- | ---------------------------------------------------- |
| `'always'`                 | Property images + append in-note embeds              |
| `'if-unavailable'`         | Embeds only if property images array is empty        |
| `'never'`                  | Property images only, no embeds, no self-image check |

**Self-image**: Image files (extension in `VALID_IMAGE_EXTENSIONS`, Obsidian's image formats plus `.ico`) use themselves as card image when no property images exist. Gated on `showFileImages !== 'never'` AND `imagePropertyValues.length === 0`. Synchronous (`getResourcePath`), bypasses in-flight dedup.

**Files that hold no embeds**: a file that is neither Markdown nor a canvas, whose text nodes hold Markdown (`canHoldImageEmbeds()`), is never read: a PDF or video read as text costs a full read and decode for nothing. With no image property value it is answered empty at step 2, right after the self-image test, as a text preview answers a non-Markdown file; with property values they still resolve, and `extractImageEmbeds()` answers such a file empty without reading it.

## Embed extraction (`extractImageEmbeds()`)

Parses file content to find image references not declared in properties.

### Processing steps

1. Answer a file that cannot hold embeds (`canHoldImageEmbeds()`) empty, without reading it
2. Read file content via `vault.cachedRead()`, strip frontmatter (handles Unix `\n` and Windows `\r\n` line endings), then truncate at 100KB on a line boundary: the text preview's order, so the cap counts body only and a frontmatter block longer than the cap is still closed
3. Build an opaque scan of the content via `scanOpaque()` (see [Opaque regions](#opaque-regions))
4. Extract three embed types sequentially (cardlink, wikilink, markdown), collect with document positions, then sort by position, so extraction order never decides image order. A Markdown destination goes through `splitMarkdownDestination()` in `link-parser.ts`, which reads it as a property link's `normalizeMarkdownDestination()` does — title and angle brackets off, and a vault path's encoding decoded, a URL's never — and splits a vault path's fragment off first
5. Sort by document position, deduplicate by path
6. Resolve every embed to a URL — an internal path through the metadata cache, a YouTube video to its ladder's first rung — and deduplicate by resolved URL, the invert marker ignored, against the caller's own property images too (`seenUrls`)
7. Fill the first `maxImages` slots in document order; every image past them goes to the `reserve`, uncapped

- **`#invert` embeds**: a wikilink whose link text before `|`, trimmed, ends in `#invert`, or a Markdown embed whose destination's fragment does, gets `INVERTED_IMAGE_URL_FRAGMENT` (`#dynamic-views-invert`) appended to its resource URL. A Markdown destination is split at its first literal `#` before decoding (`splitMarkdownDestination()`), so the fragment never reaches `getFirstLinkpathDest()` and an encoded `%23` stays in the file name. `styles/card/_image.scss` keys on the marker, inverting every card img that draws the picture under a dark color scheme — card formats and multi-image frames — and the poster and backdrop overlay filters prepend the same value. External URLs, cardlink images and property images are never marked, as Obsidian inverts none of them. The image viewer clone carries the marker but sits outside `.dynamic-views`, so it shows the picture uninverted, as Obsidian's own image viewer does.

### Reserve

`ExtractedImageEmbeds.reserve` holds every image past the slots, so a slot whose picture fails at runtime takes the next picture the note holds. Extraction already reads every embed in the first 100,000 characters with no count cap; a 100KB link dump of 8,000 embeds resolves in 42ms on desktop (measured), and a typical note holds a handful.

- **Deduplicated by URL**, the invert marker ignored: two paths to one picture (`youtu.be/X` beside `watch?v=X`, `![[a.png]]` beside `![](a.png)` or `![[a.png#invert]]`) take one slot, the first in document order deciding whether it is inverted, and an embed repeating a property image takes none, so the next picture takes the other slot instead of the renderer's own dedup showing one fewer. `resolveImageOutcome()` deduplicates the property images among themselves the same way.
- **Unresolved links past the last slot are not reported**: an image created under such a name could only reach the reserve.
- **The outcome's reserve** (`ImageOutcome.reserveImages`, null when empty): the property images past the cap first, then the embed reserve. With 10 or more property images under `'always'` extraction never runs, so the reserve holds property images only. It reaches the card as `CardData.reserveImageUrls`, set by `basesEntryToCardData()` and carried by every place that rebuilds `CardData` (`transformBasesEntries()`, both views' `updateCardsInPlace()`, the `mountVirtualItem()` back-fill and both views' `updatePropertyOrder()`).
- **Not drawn**: neither the render hash nor `hasImageChanged()` reads it.
- **Refilled per surface**: the renderer builds one `createReserveRefill()` closure per image surface and draw, which `nextReserveUrl()` serves: the first reserve URL neither marked broken nor already in the surface's live set. Each surface takes at most `MAX_MULTI_IMAGES` reserve URLs per draw, since where a host is unreachable every refill fails too. Nothing is removed from the reserve, which is shared through the module cache. Scrub and Slide refill in place (see [image-navigation.md](image-navigation.md#failures)); the sequential fallback takes from it once the set is exhausted (see [Sequential fallback](#sequential-fallback-setupsequentialfallback)); the single-image path never refills, since a set of one leaves the reserve empty.
- **Accepted limit**: a failed property image under `if-unavailable` still does not fall back to the note's embeds, since extraction does not run there.

### Opaque regions

`src/core/markdown-parsing/opaque-scan.ts` answers a single question for both the extractor and the text preview stripper: does syntax at this position render at all? Regions where it does not are "opaque" — fenced code, indented code, block math, raw HTML blocks, inline code, and comments (`%%` and `<!-- -->`, block and inline). Embeds inside one are skipped, because Obsidian renders nothing there.

- **Hidden raw HTML blocks** open at `<pre>`, `<script>`, `<style>` or `<textarea>` (to the line holding any of their closing tags), a processing instruction `<?` (to `?>`), a declaration `<!` and a letter (to `>`) or a CDATA section (to `]]>`). Reading view hides their text, so the text preview cuts them.
- **Shown raw HTML blocks** open at a block-level tag such as `<div>`, or at a lone tag (`<span>`, `</script>`) where no paragraph is open, and end at a line of spaces. The text after a hidden raw HTML block's or `<!--` comment's closer on its line is one too. Reading view shows their text but parses no Markdown in it, so they are opaque without being cut: an embed there is skipped, and a `%%` there is literal text, while an HTML comment inside one is still cut, to its `-->` or, with none, to the end of the block.
- **Hidden element content**: Reading view shows only the first `<summary>` of a `<details>` without `open`, and no text of a `<dialog>` without `open`, an element that sits inside a paragraph (`<video>`, `<audio>` and `<canvas>`, whose fallback text it hides, `<meter>`, `<progress>`, `<datalist>`, `<rp>` and `<noscript>`) or a raw text element such as `<title>`, `<iframe>`, `<script>` or `<style>`. A `<noscript>` that is the first node of a top-level raw HTML block, after nothing but end tags, comments and whitespace, shows its content. `findHiddenElementRanges()` in `hidden-elements.ts` finds that content, inline or in a raw HTML block, to the element's end tag or, with none, to the end of its block, since Reading view renders each top-level block on its own, and `cutHidden()` cuts it with the inline comments. An element in a table cell, which `findTables()` in `tables.ts` finds, ends with its cell. A whole list or quote is one block, so inside one an element runs across blank lines and code: a raw text element to the end of the whole list or quote, a `<details>` or `<dialog>` to the end of its list item or quote. An element that sits inside a paragraph ends with its paragraph instead wherever Reading view wraps that in a `<p>` (at the top level, in a quote, in a loose list's item), where a tag that closes the paragraph, such as `<div>` or `</p>`, ends it too; in a tight list's item it runs to the end of the item. Inside a `<ruby>`, an `<rp>` also ends at the next annotation's open tag or the ruby's end. It is not opaque, so an embed inside a closed `<details>` within a paragraph is still extracted.

- **Block regions come from `findHiddenBlocks()` in `blocks.ts`**, which tracks quotes and list items: an unclosed fence or comment hides embeds to the end of its quote, list item or note. An unclosed `<!--`, `<script>`, `<style>` or `<textarea>` in a list or quote runs on to its first later closer, wherever it sits, or the end of the whole top-level list or quote, which the browser reads as one piece of HTML.
- **Inline code spans come from `findInlineCodeSpans()` in `inline-code.ts`**, the one reading of backtick runs the inline math cut and the text preview stripper share: a run closes only at a run of its own length, gives up one backtick at a time when none follows, and a backslash escapes an opener but not a closer.
- **Table cells**: Reading view ends a table cell at every unescaped pipe, so an embed holding one, or one running past its row's line break, shows as literal text. `crossesTableCell()` reads the tables `findTables()` in `tables.ts` finds and skips such an embed, while an escaped `\|` ends no cell, so `![[x.png\|100]]` in a cell still renders and is extracted. Reading view also drops every cell past the delimiter row's count, the header row's included, so `isInDroppedTableCell()` skips an embed in one.
- **Accepted limitation**: inline math is not an opaque region for the extractor, so `a $$![[x.png]]$$ b` still yields the image.

| Member | Used by | Purpose |
| --- | --- | --- |
| `isOpaque(position)` | `extractImageEmbeds()` | Skip a wikilink or Markdown embed found inside code, block math, a raw HTML block or a comment |
| `cutHidden()` | `stripMarkdownSyntax()` | Replace each hidden block with an empty line, so text on either side never joins, and drop each inline comment and the content Reading view hides inside an HTML element, before Markdown patterns run; a shown raw HTML block stays |
| `crossesTableCell(start, end)` | `extractImageEmbeds()` | Skip a wikilink or Markdown embed a table cell's end splits |
| `isInDroppedTableCell(position)` | `extractImageEmbeds()` | Skip a wikilink or Markdown embed in a cell past the delimiter row's count |
| `cardlinkBlocks` | `extractImageEmbeds()` | Cardlink fence bodies to read `image:` from; the block scan opens none inside a block comment |

Every pass is lazy and memoized — the scan runs per card, and most notes never need all of it.

Three details are load-bearing:

- **Cardlink fences are transparent to `isOpaque` only.** The `image:` field is read from the block's own body by regex and never consults a position predicate, so transparency does not protect it — its only effect is that an `![[...]]` written in a cardlink body is extracted. The comment scan skips a cardlink fence as it skips every hidden block: a `%%` in a cardlink title or description is literal text, and reading it as an opener would start a comment that never closes and hide every image after it.
- **Comments have a block form and an inline form.** A `<!--` at the start of a line's content, or a `%%` there with no `%` later on its line, opens a block comment from `blocks.ts`: it closes at the first later closer, or unclosed ends with its quote, list item or note. Any other opener is inline: an inline `%%` closes on its own line, an inline `<!--` within its paragraph, and one with no closer renders literally. An inline `<!--` closes only at its first `--`, and only where `>` follows it, so `a <!-- x -- y --> b` and `a <!--> b` show as text, while a block comment, or one inside a shown raw HTML block, follows the browser's comment rules, where `<!-->` is an empty comment.
- **`stripMarkdownSyntax()` cuts in a fixed order.** Hidden blocks and inline comments go first, in one `cutHidden()` pass over the raw text — the scan the extractor reads, so the two consumers cannot disagree. The raw text keeps the `>` prefixes that mark quotes and the real backslashes and backticks the comment scan reads: an escaped opener is literal while a closer ignores escapes, and openers respect inline code while closers do not. Cutting a comment that ends inside a span leaves that span's opening backtick unpaired and visible, which is what Obsidian shows too. Escapes outside inline code, autolinks and wikilinks then become placeholders, so a backslash inside code or a wikilink stays literal, all but an escaped pipe, which the table cut reads as a pipe; block IDs, hard-break backslashes and footnote and link reference definitions are cut while the `>` prefixes still mark quote depth; tables are cut whole by `cutTables()` in `tables.ts`, after the leading lines that show nothing are dropped, so a table opening the note still counts as its first line; setext headings are cut by `cutSetextHeadings()` in `headings.ts`, as the heading pattern drops `#` headings; and inline math is cut next, before the `>` prefixes are stripped, so a change of quote depth still ends a closer search. Code spans, autolinks and wikilinks are then set aside so the emphasis patterns never read their text, except a code span, autolink, wikilink or Markdown link that an emphasis opened before it closes inside: Reading view lets the construct that opens first take the text, so `dropSpansBrokenByEmphasis()` in `emphasis.ts` leaves that span in place and the patterns pair the emphasis across it, setting aside only a broken autolink's `<` or link's `[`, so no later pattern reads what is left of it as a tag or link. The full order and the reason for each step are in the `stripMarkdownSyntax()` doc comment.

### Embed types

| Type     | Pattern                        | Source                                  |
| -------- | ------------------------------ | --------------------------------------- |
| Wikilink | `![[path]]`, `![[path\|cap]]`  | Content outside [opaque regions](#opaque-regions) |
| Markdown | `![alt](url)`, `![](url "t")`  | Content outside [opaque regions](#opaque-regions) |
| Cardlink | `image: url` in cardlink fence | Inside `cardlink`/`embed` fenced blocks |

### YouTube thumbnail extraction

- Triggered for YouTube URLs in embeds (not in properties -- YouTube URLs in properties are skipped as non-images)
- **A YouTube page is never an image, and one naming no video takes no slot.** `isYouTubePageUrl()` (`youtube-preview.ts`) matches `youtu.be` and every `youtube.com` host except `img.youtube.com`, with or without a video ID. `processImagePaths()` skips every such property value, and `resolveEmbedCandidate()` turns such an embed into a thumbnail only when it names a video and YouTube embeds are included — any other page fills no slot. `img.youtube.com` serves thumbnails, so its URLs pass as ordinary external images
- **An ID outside `[A-Za-z0-9_-]` takes no slot either** (`isYouTubeVideoId()`). `getYouTubeVideoId()` returns whatever text the URL carries (`youtu.be/abc/def`, `watch?v=ID?t=10`), whose built URL answers the stand-in (measured) and could not be recognized as a rung. The builder and the recognizer (`buildThumbnailUrl()`, `isYouTubeThumbnailUrl()`) are therefore exact inverses
- **Cards wait on nothing**: an embed fills its slot at once, in document order, with the first rung of the ladder the card's target width selects — `buildThumbnailUrl(videoId, youtubeRungKey(youtubeTargetWidth))`, a stable set entry. No `Image` is built and no probe runs during extraction. Before, a view whose notes embed YouTube links showed no card until each thumbnail was checked: 9–10s where YouTube is blocked (Pixel, measured)
- Served as WebP from `i.ytimg.com/vi_webp`, roughly half the bytes of the JPEG at identical pixels
- Rungs, widest first, measured 2026-11-29:

| Rung | Size | Shape | Exists |
|---|---|---|---|
| `maxresdefault` | 1280×720 | 16:9 | Some videos |
| `sddefault` | 640×480 | 4:3, letterboxed | Some videos |
| `hqdefault` | 480×360 | 4:3, letterboxed | Every video that has any thumbnail |
| `mqdefault` | 320×180 | 16:9 | Every video that has any thumbnail |
| Missing | 120×90 | — | HTTP 404, decodes |

- **Accepted slot change**: a dead video keeps its slot until it fails at runtime, where the reserve refills it (see [Reserve](#reserve))

#### Rung selection

The set entry is the **narrowest rung that covers the card's target width**. A target wider than every rung starts at `maxresdefault`.

Targets come from **stable upper bounds, never live values** (`getYouTubeTargetWidth`):

| Format | Target (CSS px) |
| --- | --- |
| `thumbnail` | `128` (the slider maximum) x DPR |
| `cover` / `poster` / `backdrop` | `2 x cardSize` x DPR |

`imageSize` is a CSS-only setting, so changing it re-renders nothing and re-extracts nothing -- a target read from its live value would be permanently stale. `cardSize` is a *minimum* column width, and a pane resize moves the rendered width with no settings change at all. Both bounds over-fetch slightly, which costs a rung at worst and can never go blurry.

DPR is read **in the view** via `getOwnerWindow(containerEl)` and threaded down as a number: bare `window` is prohibited in `src/core/` and `src/bases/`, and a popout on a differently-scaled monitor genuinely has a different ratio.

#### The stand-in

A missing rung answers **HTTP 404 carrying a decodable 120x90 gray image**, and `<img>` decides load-vs-error by whether the bytes decode, not by status -- so the stand-in fires `load` (46 of 46 loads, measured) and only the width tells it apart. `isThumbnailStandIn(img)` holds when the element's `src` attribute is a ladder URL and `0 < naturalWidth < MIN_THUMBNAIL_WIDTH` (320). Both states occur before `load`: `complete` at width 120 in 46 of 46 loads, and incomplete at 120 in 2 of 40.

#### Missing-rung memo

`missingRungs` in `youtube-preview.ts`, keyed by video ID, holds the rung names that answered the stand-in, for the plugin session (`clearYouTubeThumbnailCache()` clears it too).

- **Only a stand-in `load` records** (`recordMissingRung()`), never an `error`: an error is a network failure and says nothing about the rung.
- **`startThumbnailUrl(entry)`** maps a set entry to the first rung, from the entry's own rung down, not in the memo — the source `assignFrame` and the preload worker give an element. Never above the entry's rung, so a narrow view never asks for more than its card needs, and a rung recorded through one ladder applies to every other ladder of the video. With every rung from there down recorded, it answers `mqdefault`, so a dead video costs one round trip per draw rather than four. A URL off the ladder is unchanged.
- **`nextUnknownThumbnailUrl()`**: the next smaller rung not in the memo, or null once every smaller rung is recorded — the step-down's shortcut. **`isThumbnailKnownDead()`**: `mqdefault` recorded for the video, which the preload worker reads (see [image-navigation.md](image-navigation.md#external-image-status-probe)).
- **Why a memo**: without it every draw, remount and reopen asks for the same missing rung again, and the stand-in carries `cache-control: max-age=30`, so each step is a round trip (55–282ms on desktop).
- **No found-rung memo**: a found rung recorded by a narrow view would hand a wide cover a 320px picture.

#### Step-down (`youtube-step-down.ts`)

`watchThumbnailStepDown(img, onStep)` sits on every element given a ladder URL: `assignFrame` installs it through `watchFrameStepDown()` (see [image-navigation.md](image-navigation.md#frame-record-frame-statets)), the image viewer on its clone, and the preload worker on its `Image`. Idempotent per element (a module `WeakSet`), keeping the first callback.

- **One capture-phase `load` listener.** At the target, capture listeners run before `onload` and before every non-capture listener, `{ once: true }` ones included, which a stopped event does not consume (measured). It acts only on a ladder `src`.
- **Real rung** (`naturalWidth >= 320`): removes the pending class, ends the rung's wait (see [Rung time limit](#rung-time-limit)) and lets the event through.
- **Stand-in with a next rung**: records the rung, `stopImmediatePropagation()`, `removeAttribute('src')`, writes the next rung not in the memo and calls `onStep(next)`, so the caller records the source the element now holds.
- **Stand-in on the last rung**, or with every smaller rung already recorded: records it, `stopImmediatePropagation()`, then `dispatchEvent(new Event('error'))`. The synthetic `error` reaches every `error` listener synchronously, and every existing handler's guards pass it, so the existing broken-picture path runs.
- **One capture-phase `error` listener**, which only ends the rung's wait: a network `error` passes through untouched, as for any external image. Both listeners stop the late outcome of a request the time limit abandoned.

#### Rung time limit

Where YouTube is unreachable (the Pixel with its VPN off), an `<img>` request to `i.ytimg.com` fires `error` only after 42–141s (measured), all that time an empty, hidden picture area, where a picture on a host that answers settles at once. The removed pre-draw probe gave up after 5s a rung. So every element waits `YOUTUBE_RUNG_TIMEOUT_MS` (5000, `src/core/constants.ts`) on each rung, then fails it.

- **Armed** by `armRungTimeout()` whenever an element is given a ladder URL whose request is still running (not `complete`): in `syncRungPending()`, so at the same writes that add the pending class (`assignFrame`, the step, which re-arms it for the next rung), plus the image viewer's clone at open and the preload worker's `Image`. A complete element has its answer already; a stand-in among them steps on at its `load` and arms the next rung.
- **One main-window timer per element** (`window.setTimeout`), whichever window holds it: a popout's timer dies with the popout (see [popout-window-safety.md](../patterns/popout-window-safety.md)). The wait lives in a module `WeakMap` keyed by the element.
- **Cleared** by a real `load`, by the final `error` (the last rung's stand-in, or a network `error`), by a first-rows width of 320 or more (`endRungPendingIfReal()`: a proven rung streams on past the limit), by `clearFrame`, and by every later write through the frame record, ladder or not (`syncRungPending()` replaces it, `endRungPending()` ends it).
- **At the limit**, when the element still holds that URL with no decoded width and no network `error`: a network failure for this draw. No rung is recorded missing, so the next draw asks for it again. The step-down dispatches the same synthetic `error` the last rung's stand-in uses, so every existing error handler runs: the sequential fallback, the single image's settle (`handleAllImagesFailed()`), scrub and Slide recovery, the image viewer's error bail and its step recovery. The pending class stays, so nothing paints. A decoded width at the limit is an answer: a real rung streaming, or the stand-in, whose `load` steps on.
- **The abandoned request keeps running**, and its own late outcome must reach no handler: a late real `load` would run `handleImageLoad()` on a card already settled as failed, and a late `error` would run the failure handlers a second time. Unless a handler moved the element on during the dispatch, the wait is marked abandoned; both capture listeners then stop that request's `load` or `error` (`stopImmediatePropagation()`), and `endRungPendingIfReal()` leaves its pending class. Any later write clears the mark.
- **The preload worker** resolves `false` at the same limit, with nothing recorded missing, so `loadPreloadUrl` takes it as a network failure and defers it rather than reporting it (see [image-navigation.md](image-navigation.md#native-loads)).
- **A parked card shows no change at the limit**: a card whose rung is not proven this session already draws its failure look while the element waits in the holder (see [Pending external pictures](#pending-external-pictures-pending-picturets)), so the failure path the limit runs only releases the parked picture, or moves the element on to the set's next entry.

#### Hidden until proven (`dynamic-views-rung-pending`)

A rendering update can land between a picture completing and its `load`, so the stand-in can paint before any listener runs: on a visible card it painted in 15 of 51 trials even with the attribute cleared first, and with a plain write it stayed until the next rung completed (6 of 6). Hidden with `visibility: hidden` while it holds a rung not yet proven real, it painted in 0 of 70 trials on desktop and 0 of 14 on the Pixel.

- **The rule**: `img.dynamic-views-rung-pending { visibility: hidden; }` in `styles/card/_image.scss`, at the top level. Unscoped, so it reaches poster and backdrop images and the image viewer's clone, which sits on `body` outside `.dynamic-views`.
- **Added** where a ladder URL is written (`assignFrame`, the step), through `syncRungPending()`, unless the write left the element `complete` with `naturalWidth >= 320`: a memory-cached real rung reads complete at once (160 of 160, measured), and hiding it would blank one frame of every hover-scrub step onto a loaded frame. `complete` and the width are tested together: on Chromium a write of an uncached URL over a complete real picture still reads the old picture's width until the next microtask (12 of 12, measured). A stand-in still held in the document's memory cache reads complete at 120 and keeps the class.
- **Removed** by the step-down on a real `load`, and by the [first-rows watch](#first-rows-watch-watchfirstrows) the moment it reads `naturalWidth >= 320`, which a real rung reports well before `load` on a slow connection (measured) and the stand-in never does.
- **Kept through the final `error`**: the element still holds the decoded stand-in, and emptying it would break the readers of its `src` attribute (`heldFrame`, `isClearedImageSrc`, `scheduleAllImagesFailed`). A native network `error` or the [time limit](#rung-time-limit) on a pending rung leaves the class too, which the element's next `assignFrame` ends.
- **`assignFrame` on an element carrying the class** removes its `src` before the write, so the stand-in leaves the element, then the class follows the new source: kept or re-added for a ladder URL, dropped for any other. `clearFrame` drops it too.

## Broken URL tracking

| Structure         | Type          | Scope  | Lifetime                               | Bounded by                                                          |
| ----------------- | ------------- | ------ | -------------------------------------- | ------------------------------------------------------------------- |
| `brokenImageUrls` | `Set<string>` | Module | Until the card that saw it draws again | Failures of cards drawn since plugin load that have not drawn again |

- `markImageBroken(url)`: Called on any load error
- `forgetBrokenUrls(urls)`: Called at the start of every card draw — a full render, an in-place replacement for an image change, or a virtual-scroll remount, in Grid and Masonry alike — for the card's set and its reserve (`CardData.reserveImageUrls`), so the draw tries each URL again, a reserve picture that failed refilling a slot included. Native Cards view retries only when recycling redraws a card, see [Native comparison](#native-comparison)
- **Skip set within a draw**: scrub, Slide, preload and the image viewer read it. An `img` `error` cannot tell a broken picture from an unreachable host, so neither may outlive the card's next draw
- Cleared on plugin load and unload via `resetBrokenImageUrls()`, beside the set in [image-loader.ts](../../src/core/image-loader.ts) (see [image-navigation.md](image-navigation.md#external-image-status-probe) for the external image status probe's lifecycle, reset beside it by `initStatusProbe()` / `cleanupStatusProbe()`)

Accepted outcomes:

- **Retry points**: A failed picture retries when the base is reopened, the view redraws, the note's image changes, or its card scrolls back into view from beyond the mounted zone. A card that stays inside the mounted zone keeps its placeholder until one of those.
- **Broken pictures are retried**: A genuinely broken picture (HTTP error, bad file) is requested again on each draw of its card. A vault picture, or an external one measured earlier in the session, shows the empty cover until its `error`; any other external picture draws its failure look from the start (see [Pending external pictures](#pending-external-pictures-pending-picturets)). An unreachable host gives no `error` for 42–141s (measured); a YouTube rung gives up after `YOUTUBE_RUNG_TIMEOUT_MS` (5s) instead (see [Rung time limit](#rung-time-limit)), while any other external picture still waits on the engine's own `error`. The cover then takes the placeholder's size, moving the cards below. On a scroll-back remount that move waits until scrolling settles, since a remounted card's height stays locked until then (`mountVirtualItem` in both views).
- **Shared addresses**: A card forgetting a URL also clears it for another card showing the same URL; that card's next Slide or image viewer step onto it tries it again. A card that refilled or spliced the URL out of its own frames (scrub frame recovery, the preload status probe's `broken`, a known-dead YouTube video) keeps it out until its own next draw.

Rejected: retrying only on a full redraw, and retrying when the device comes back online — nothing listens for `online`. Both views draw a card afresh when it scrolls back from beyond the mounted zone, so the per-draw retry needs no mechanism of its own.

Four failure memories live outside this set:

- **`brokenStatusUrls`** in [multi-image/preload.ts](../../src/core/multi-image/preload.ts): a URL whose host answered the preload status probe with an HTTP error status answers `broken` for the plugin session, with no second request.
- **`transientStatusUrls`** in [multi-image/preload.ts](../../src/core/multi-image/preload.ts): a URL whose host answered the probe with a status below 400 — the image exists, but its native load failed — answers `transient` for the plugin session, with no second request. A network failure with no status is not remembered.
- **The missing-rung memo** (`missingRungs`) in [youtube-preview.ts](../../src/core/youtube-preview.ts): each rung that answered YouTube's stand-in, for the plugin session; a network failure records nothing (see [Missing-rung memo](#missing-rung-memo)).
- **The YouTube `thumbnailCache`** in [youtube-preview.ts](../../src/core/youtube-preview.ts), which only the image viewer's full-resolution upgrade reads: a definitive miss, meaning every rung answered the placeholder, is memoized for the plugin session; a network failure is not (see [image-viewer.md](image-viewer.md#youtube-resolution-upgrade)).

### Icon property images

The title icon's `img` ([card-dom-structure.md](card-dom-structure.md)) runs outside this pipeline: no cache, no `brokenImageUrls` entry, no placeholder. It follows the same retry policy by construction.

- **Resolved at each draw**: `CardData.iconImage` keeps the reference — a serialized URL or a vault link path, from `toInlineImageReference()` — and every render, remount and in-place update resolves it with `resolveInlineImageSrc()`. A file created after its note, renamed or modified (a new `?mtime` src) shows on the card's next draw, and a deleted one leaves no src and so no failed load. A card that stays mounted keeps what it drew.
- **A failure redraws without it**: the img's `error` calls `dropFailedIconImage()`, which redraws the slot at once from a copy of the card with `iconImage` cleared, then queues the card for the [unpark pass](#unpark-pass-rununparkpass), whose passes are the ones an in-place content change needs — structural classes, the text preview clamp, the poster clip, scroll gradients — since the card's outer box may not change. Batched into the next frame with every other failure and unpark, so a burst of failures (one unreachable icon URL a template shares across many notes) costs one set of layouts rather than two or three per card. No empty box or empty marker row remains, and the card shows no icon.
- **Retried on the next draw**: `CardData` is not mutated, so the next draw tries the image again, as covers do.
- **Ignored errors**: an `error` on an img that is no longer connected, or whose `src` was cleared (`isClearedImageSrc()`), changes nothing.

### Property images

A Bases `image()` value in a property row, a list item or the subtitle draws as `img.property-image` ([card-dom-structure.md](card-dom-structure.md)). Like the Icon property's image it runs outside this pipeline: no cache, no `brokenImageUrls` entry, no placeholder, no aspect ratio.

- **The inline image reference**: `toInlineValueMarker()` ([inline-value-marker.ts](../../src/core/inline-value-marker.ts)) stores the value's `toInlineImageReference()` in its marker, and every draw of the row resolves it with `resolveInlineImageSrc()` against the card's note. The formats are the card image formats (`VALID_IMAGE_EXTENSIONS`), `.ico` included. A reference naming no file renders the value's text instead.
- **Differs from native**: native sets the value as the src, resolving a bare name from the vault root, and draws `file:///`, `data:` and `app://` values too. Here a bare name resolves from the card's note, as links in that note do, and only vault image files and http(s) URLs draw.
- **A failure falls back to its text**: the img's `error` replaces it with the value's text — a `div.text-wrapper` in `.property-value`, the list item's own text in a list — then queues the card for the follow-up below. It ignores an `error` on an img no longer connected, or whose `src` was cleared (`isClearedImageSrc()`). The next draw tries the image again.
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
- **One frame with the unpark pass**: `queueUnparkedCard` requests the same frame (`requestImageChangeFrame()`), and `flushImageChanges()` runs the unpark pass first, ahead of the row pass, which skips the cards it covered, and of the subtitle pass (see [Unpark pass](#unpark-pass-rununparkpass)).
- **Dropped with the cards**: `cleanup()`, which every full render runs, cancels a pending frame on the window that issued it and empties every set.
- **Content-hidden poster cards**: a subtitle image that settles while its clippable poster card is content-hidden reaches the clip batch, which records the card rather than clipping it, and the card's reveal re-clips it (see [poster.md](poster.md#content-hidden-filter)). The Icon property image's failure path (`dropFailedIconImage()`) relies on the same record.

### Native comparison

**Observed**: 2026-09-26, Obsidian 1.14.2.

Native Cards view retries a failed cover only as a side effect of recycling its card items:

- **Items are recycled, not redrawn.** Native keeps the item of an entry that stays visible, and draws an entering entry into an item popped from its unused pool, oldest first, or into a new one. The pool is capped at max(10, 2 × cards per row).
- **The same value never refetches.** An item writes the cover's `background-image` only when it differs from that item's last value. Measured in Obsidian's Chromium: re-setting a failed `background-image` to the same value fetches nothing, while switching through `none` or another URL first fetches it again.
- **So native retries by chance.** A card that scrolls out and back into an item that last showed another card retries its picture. One that stays on screen, or lands back in its own item, keeps the failure. Retrying on every draw is the deterministic superset.

## Aspect ratio caching

| Structure            | Type                                 | Scope  | Bounded by               |
| -------------------- | ------------------------------------ | ------ | ------------------------ |
| `imageMetadataCache` | `Map<url, { aspectRatio: number; decodedPath: string \| null }>` | Module | User's vault image count |

- **Keyed by the set entry the element holds**: `handleImageLoad()`, the first-rows watch and `applyCachedImageMetadata()` all read the key as `heldFrame(img) ?? img.src` (`ratioKeyOf()`), the entry every reader of the cache already uses (Masonry's estimate, `grid-equalize.ts`). A YouTube entry is shown from a lower rung or stepped down, so its `src` would file the ratio where its own card never finds it. `heldFrame`, not `frameRaw`: an element awaiting its next frame still shows and measures the previous picture, which `frameRaw` would file under the awaited entry. An element with no frame record falls back to its `src`
- **Never a stand-in's ratio**: the step-down stops a stand-in `load` before `handleImageLoad()` sees it, and the first-rows watch and the already-loaded check both skip an element holding one, so YouTube's 120x90 never caches its 0.75 as the card's ratio. (A ratio of 0.75 alone proves nothing: `hqdefault` is 480x360.)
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
| Key | Image src with its trailing invert marker and pure-numeric mtime query stripped, so plain and inverted embeds of one file share an entry — vault resource URLs only. An external URL is never written or read, a `?<digits>` cache-buster included, and query-less srcs are not eligible |
| Value | Aspect ratio rounded to 3 decimals |
| Cap | 2000 entries; the serialized payload drops from the front (oldest first) |
| Save | Trailing debounce of 2000 ms, so a burst of image loads produces one write. Only a changed ratio or a removed entry arms it: every load and remount re-measures a stored ratio, and an unchanged one only moves its key to the newest end of the recency order (`persistOrderDirty`). `flushAspectRatioPersistence()` on plugin unload writes a pending save, or a recency order that moved without one |
| Hydration | Lazy — the store is parsed on first read or write, never at plugin load |
| Invalidation | `invalidateCacheForFile()` deletes matching persisted keys alongside in-memory ones, through a file-name index of its own and the same decoded suffix match |

- **IO injection**: `initAspectRatioPersistence({ load, save })` is called from [main.ts](../../main.ts) `onload`. `core/` never touches `app` directly — the store only ever sees two closures.
- **Read order**: `getCachedAspectRatio()` returns the in-memory entry when present (this session's measurement) and falls back to the persisted one, for a non-external key only.
- **External ratios live in memory only**: the store answers any URL ending in `?<digits>`, an external cache-buster included, so a ratio from an earlier app session would keep a picture's area open on a host that may no longer answer. `getCachedAspectRatio()` answers an external key from `imageMetadataCache` alone, and `persistAspectRatio()` writes only a non-external src; external entries already on disk age out of the recency order. One rule then serves every reader: the park test (see [Pending external pictures](#pending-external-pictures-pending-picturets)), Grid's mount seed (`rowRatioFromModel()` → `firstCachedRatio()` in `grid-equalize.ts`), Grid equalize's unmounted row mates and Masonry's cover estimate. A persisted ratio read for a parked card would have Grid's seed open its placeholder at the row height until the next equalize.
- **Pre-render hit**: `applyCachedImageMetadata()` treats a persisted hit exactly like an in-memory hit: it sets `--actual-aspect-ratio` but not `image-ready`, so the picture still shows only at its first rows or its load.
- **Malformed payloads** hydrate to an empty store rather than throwing.

## Image load event handlers

### `setupImageLoadHandler()`

> For multi-image navigation, preloading, and failed image recovery, see [image-navigation.md](image-navigation.md).

All three card loader entry points — `setupImageLoadHandler()`, `setupBackdropImageLoader()` and `setupSequentialFallback()` — take one options object (`CardImageOptions`: `signal`, `onLayoutUpdate`, `onFailed`) and return nothing. The render's `signal` is the whole teardown: every listener is bound to it, the first-rows watch stops on its `abort`, and a pending failure settle stands down once it has aborted.

1. Apply cached metadata upfront (`applyCachedImageMetadata`), unless the card is already `image-ready`
2. Check already-loaded state (`complete && naturalWidth > 0 && naturalHeight > 0 && !image-ready`), never for an element holding YouTube's stand-in (`isThumbnailStandIn()`), which reads complete at 120 wide before its `load`: the step-down takes that `load`
3. If loaded: call `handleImageLoad()` at once — synchronously, inside `renderCard` — and return
4. Otherwise: register `load`/`error` listeners with `{ once: true, signal }`, and start a first-rows watch (`watchFirstRows()`)
5. On `load`: a remount whose ratio is already known bails through `handleKnownRatioRemountLoad()` (see the remount case below); any other load runs `handleImageLoad()`
6. On `error`: ignored after a measured load (`aspectRatioSet`) or for a cleared `src` (`isClearedImageSrc()`). Otherwise the set entry the element holds, `heldFrame(img) ?? img.src`, is marked broken — a stepped YouTube element's final failure marks its entry, never the rung — and, unless the surface settles its own failure (`framesSettleOwnFailure`, set for a multi-frame surface), `scheduleAllImagesFailed()` settles the card two frames out — standing down if `heldFrame(img) ?? img.src` has moved on from that entry since (`failedSrc`). Not `frameRaw`: while the element awaits its next frame, `frameRaw` names the awaited entry, which never failed
   - **Accepted**: for a frame failing while its element awaits another, `heldFrame` answers undefined and the mark falls back to `img.src`, a rung URL no set holds for a YouTube frame. The failed entry is then neither marked nor refilled until the next step onto it walks to the final `error` again

### First-rows watch (`watchFirstRows()`)

No event marks an image's first painted rows — `naturalWidth`/`naturalHeight` turn non-zero with them, well before `load`, in both Chromium and WebKit. `setupImageLoadHandler()`'s pending branch and `setupBackdropImageLoader()`'s pending branch (see [Backdrop multi-image fallback](#backdrop-multi-image-fallback-setupbackdropimageloader) below) both start a watch alongside their `load`/`error` listeners, so a still-downloading picture shows and claims its known aspect ratio at first rows instead of waiting for `load`.

- **Marker class**: `image-has-pixels`, added to the card in the pass that reads `naturalWidth`/`naturalHeight` non-zero, an unparked card included (see [Proof](#proof)). Card cover, thumbnail, poster and backdrop images stay at `opacity: 0` until the first of `image-has-pixels` or `image-ready`, then show at once, with no transition (`_cover-elements.scss`, `_previews.scss`, `_image.scss`).
- **Early ratio**: if the card does not yet carry `image-ratio-known`, the watch also calls `setKnownAspectRatio()` from the same first-rows measurement, caches the ratio in memory and in the persisted store as `handleImageLoad()` does, and runs the caller's `onLayoutUpdate`. A parked card always takes this branch, since it never has a ratio, and unparks between the ratio write and `onLayoutUpdate`. On a first mount `load` writes the ratio again in `handleImageLoad()` — a harmless re-write of the same number — and it is the only write for a picture that arrives whole; the watch leaves `dataset.aspectRatioSet` to that load, since the flag marks a measured load, not first rows (see the remount case below).
- **A 100ms timer poll, not a frame loop**: one `setTimeout` poll serves every watched image in every window, and a watch started while a pass is pending joins that pass rather than scheduling a second timer. Measured in a desktop popout at 120Hz, the `requestAnimationFrame` loop this replaced cost 25–37ms of main-thread time per second, mostly the rendering pipeline each requested frame runs; the 100ms timer costs ~2ms, within idle noise. The cost is a picture's first rows showing up to 100ms after they arrive.
- **First check on the next pass**: a watch that joins a pass already pending is checked on it, and the watch that starts the poll 100ms out, so a card built while its picture already streams — a re-render, or a second card sharing the same URL, which reports `naturalWidth` at setup — shows it within one interval. Never at setup itself: the check can unpark the card, and `renderCard` parks only after its loaders are set up.
- **Then a 1s poll**: an entry still unresolved after 300 checks (30 seconds at 100ms) moves to a 1-second poll, so a stalled download costs a tenth of the callbacks — Chromium never aborts a body stalled after its headers arrive, so a slow server can still take minutes to finish.
- **Main-window timers**: both polls run on the main window's `setTimeout`, never a popout's, per the timer rule in [popout-window-safety.md](../patterns/popout-window-safety.md) — a timer scheduled on a popout window is destroyed, silently, when that window closes.
- **Element-keyed, not `src`-keyed**: an entry follows the `<img>` element itself. A `src` rewritten inside an `error` handler (the backdrop's own multi-URL fallback, or the Slide navigator's recovery path) is picked up on the watch's next check with no special-case code — the element simply reports `complete: false` again once a new `src` is assigned.
- **Remount case**: a Masonry virtual-scroll remount or a Grid remount adds `image-ready` at mount, once `renderCard` returns, so the picture shows as it loads — before any `load` or `error` event can fire. A card carrying `image-ready` without `image-ratio-known` is left watched: a streaming remount gets its ratio, cached, from the watch at first rows; one arriving whole gets it from `handleImageLoad()`. With both classes present, the asynchronous `load` bails through `handleKnownRatioRemountLoad()` — no re-measure, no relayout — but still marks the card measured (`aspectRatioSet`) when the picture decoded, so a later Slide step keeps the card's ratio and a later `error` stays ignored. The backdrop loader, which posters use too, runs the same guard (see [Guard conditions](#guard-conditions) below).
- **A memory-cached picture never reaches that bail**: a cover, poster or backdrop already `complete` when its loader runs is handled synchronously inside `renderCard`, before the view adds `image-ready`, so `handleImageLoad()` runs and calls the layout callback. The call costs no layout read: Masonry's layout function returns before reading geometry while any card is unmounted, and the card being remounted counts as unmounted until `renderCard` returns. In Grid it schedules one row equalize for the next frame (`scheduleRowEqualize()`), reading no layout in the task.
- **YouTube's stand-in is skipped**: an element where `isThumbnailStandIn()` holds stays watched, complete or not, and neither shows the picture nor gives the card a ratio, so the next rung the step-down gives the element is caught at its own first rows.
- **Ends the hidden state**: reading `naturalWidth >= 320` on an element carrying `dynamic-views-rung-pending` proves the rung real at its first rows, so the watch removes the class (`endRungPendingIfReal()`) and the picture shows as it streams, as any picture does (see [Hidden until proven](#hidden-until-proven-dynamic-views-rung-pending)).
- **Stops on**: disconnection, `image-has-pixels` already set, `image-ready` together with `image-ratio-known`, or `img.complete` becoming true on anything but a stand-in (at which point the `load`/`error` handlers own the card).
- **Known exclusion**: a scrub frame gets no watch of its own. External scrub frames now stream into an emptied element, which the watch does not watch unless it is the watched element itself: a scrub during a first picture's download can move the watched element onto the scrubbed-to `src` and have the watch measure that frame instead, external or vault, which `load` later overwrites once its own image finishes.

### `handleImageLoad()`

Executed after successful image load.

1. Return for an empty `src`
2. Unpark a parked card (`unparkForProof()`), so the ratio and the relayout size the card with its picture (see [Proof](#proof))
3. Validate natural dimensions (>= 1px)
4. Cache `aspectRatio = naturalHeight / naturalWidth` and lock the `dataset.aspectRatioSet` flag
5. Set `--actual-aspect-ratio` CSS variable on card element, the fallback ratio for invalid dimensions
6. Call optional `onLayoutUpdate` callback, in the ratio write's own task, so Grid's row variable lands in the frame the cover opens
7. Add `image-ready` in the same task, with no fade: a card picture shows the moment it loads, as Obsidian shows its own pictures. For a memory-cached picture, handled inside `renderCard`, that is the render task itself, so a full render over cards already on screen, shuffle included, shows the picture in the same frame as its rebuilt card

The loaded image is deliberately NOT copied anywhere — see [image-navigation.md](image-navigation.md#external-image-status-probe) for why.

## Backdrop multi-image fallback (`setupBackdropImageLoader()`)

Poster and backdrop images both load through `setupBackdropImageLoader()`, which falls back through the card's image set on error. The renderer gives their first entry through `assignFrame`, as every other card picture, so a YouTube entry starts at its first rung not known missing and steps down.

1. Apply cached metadata, and handle an already-loaded image synchronously, as `setupImageLoadHandler()` does
2. On `load`: stand down once the signal has aborted, bail through the remount guard (`handleKnownRatioRemountLoad()`), else run `handleImageLoad()`
3. On `error`: `setupSequentialFallback()` walks the set (below)
4. Start a [first-rows watch](#first-rows-watch-watchfirstrows), stopped by the signal's `abort` like every listener here

### Sequential fallback (`setupSequentialFallback()`)

Shared by the backdrop loader and by a cover or thumbnail with several images and no scrub surface (`renderImage`). It walks the set on one element, one entry per `error`, from entry 0, which the caller has already shown, then the [reserve](#reserve):

- **A cleared `src` is no failure.** An `error` on an img whose `src` attribute is empty or missing (`isClearedImageSrc()`) is ignored, since clearing a `src` fires `error` too.
- **Marked by set entry, not by `src`.** The failed entry goes into `brokenImageUrls`, the key every reader looks up. The element's `src` getter reads an entry back in serialized form, which one with a space or non-ASCII need not match.
- **The next entry goes through `show`.** The caller's `show(raw)` gives the element the next entry through the frame record (`assignFrame`), which unhides it, starts a YouTube entry at its first rung not known missing, and is what the image viewer reads its opening index from. Nothing is shown for an aborted signal or a disconnected element.
- **The set first, then the reserve.** Only once every entry of the set has failed does it take from the surface's refill, one reserve picture per `error`, each marked by its own URL, before settling the card. A poster whose note holds 10 broken pictures and then a good 11th shows the 11th.
- **The last failure settles the card.** `scheduleAllImagesFailed()` then runs `handleAllImagesFailed()` two frames out, so a failed poster or backdrop loses its element like any other format (see below).

## Placeholder injection (`handleAllImagesFailed()`)

Called through `scheduleAllImagesFailed()` once every card image has failed at runtime. The schedule runs two frames out and re-checks in each frame that the signal has not aborted and that the card and img are still connected; given a `failedSrc`, it also stands down once the img has moved on to another source in that time. It then hides the broken img, calls `handleAllImagesFailed()` and the caller's `onFailed`, and — unless an earlier image already measured the card — adds `image-ready` with the fallback ratio and relays out.

`handleAllImagesFailed()` first unconditionally adds `.no-valid-images` to the card element. A card whose picture is parked already draws the imageless structure, so its picture is only released (`dropParkedPicture()`, see [Pending external pictures](#pending-external-pictures-pending-picturets)). Any other card goes through `applyImagelessStructure()` in [pending-picture.ts](../../src/core/pending-picture.ts), the one structure parking draws too, so the two looks cannot drift apart. It branches by image format:

| Image format | DOM mutation                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| Thumbnail    | Remove `.card-thumbnail`, inject `.card-thumbnail-placeholder` (removal ensures `:only-child` CSS collapse), and mark the previews box `thumbnail-placeholder-only` when it holds no text preview |
| Cover        | Add `.card-cover-wrapper-placeholder` class, remove `.card-cover`, inject `.card-cover-placeholder`, and swap the card's `has-cover` for `has-cover-placeholder` + `has-cover-wrapper-placeholder`, the classes the render path gives an imageless cover |
| Poster       | Remove `.card-poster` and the card's `has-poster`. The fade gradient, poster background and overlay filter are scoped to `.card-poster`, so an element left behind would paint a fade over an empty box |
| Backdrop     | Remove `.card-backdrop` and the card's `has-backdrop` |

## Pending external pictures (`pending-picture.ts`)

**Observed**: 2026-11-30, Electron 43.8.4; iOS 27.2 (Simulator).

A card whose first picture is an external URL (`isExternalUrl()`: http or https, not Android's `/_capacitor_file_/` path) not yet proven draws exactly as it would after that picture failed: text only, or Grid's cover placeholder. Its picture box waits, still loading, in a hidden holder in the card's own document. Once the [first-rows watch](#first-rows-watch-watchfirstrows) or `handleImageLoad()` proves the picture, the box moves back, the card takes its normal picture structure, and a batched pass redoes its measured state.

- **Why**: an area reserved for a picture that never arrives shows empty until the `error`, which an unreachable host gives only after 42–141s (measured), and then collapses, moving the cards below.
- **One structure**: parking draws the failure path's structure (`applyImagelessStructure()`, see [Placeholder injection](#placeholder-injection-handleallimagesfailed)), so a pending card and a failed one look the same.

```
renderCard ── parkCardPictureIfUnproven ── unproven external? ──no──▶ normal card
                                                │ yes
                                                ▼
              imageless structure + box in body > .dynamic-views-pending-pictures[hidden]
                                                │
             ┌──────────────────────────────────┼─────────────────────────────┐
             ▼                                  ▼                             ▼
   first rows or load (proof)         every picture failed         unmount / discard / unload
   restore box, queue unpark pass     dropParkedPicture()          drop, discard or remove holder
```

### Park rule (`parkCardPictureIfUnproven()`)

`renderCard()` calls it after the card's image handlers and `observeCardSize()` are set up, and re-derives the structural classes (`syncStructuralClasses()`) when it parks. It reads the card's picture img — a cover's first frame, or the thumbnail, poster or backdrop img; a stand-in or an imageless card has none — under its ratio key (`ratioKeyOf()`).

- **Parks** when the key is external, the element reports no real width (or holds YouTube's stand-in), and `getCachedAspectRatio(key)` answers nothing.
- **Never parks** a vault picture; a picture whose element reports a real width at the park test (memory-cached, or streaming for another element); or a picture whose ratio was measured this session, which `getCachedAspectRatio()` answers from memory only for an external key (see [Persisted store](#persisted-store)).
- **No ratio class on a parked card**: `applyCachedImageMetadata()` reads the same function under the same key on the same element, so a card that parks never got `image-ratio-known` from it, and the remount exits keyed on `image-ready` with `image-ratio-known` (`checkFirstRowsEntry()`, `handleKnownRatioRemountLoad()`) never meet one.
- **Size state**: the park runs after `observeCardSize()`, so `CardSizeState.thumbnailEl` holds the real `.card-thumbnail`. In the holder it stays connected and reads 0 wide, which decides no stacking, as a placeholder does.

### Holder

- **One per document**: `div.dynamic-views-pending-pictures`, a direct child of `body` with the `hidden` attribute, found by a `:scope >` query and created on the first park in the card's `ownerDocument`.
- **`hidden`, not a class**: it keeps the holder `display: none` with no stylesheet, as when Obsidian detaches the plugin stylesheet before unload code runs. Measured on desktop and Android: it computes `display: none`, and its pictures load, one request each.
- **Connected, never detached**: a detached element trips the `!imgEl.isConnected` stand-downs in `image-loader.ts` — the failure schedule, the first-rows watch and the sequential fallback — so proof would never come, and the card would stay text-only. In the holder, every listener the loaders bound keeps working.
- **The move keeps the download**: moving the element mid-download does not restart it (one request each on WebKit, Chromium and Android WebView).

### Park and restore

`parkPicture()` runs `applyImagelessStructure()`, moves the swap's picture box (`.card-cover`, `.card-thumbnail`, `.card-poster` or `.card-backdrop`) into the holder, adds `image-pending` to the card, and stores a record — the swap and the card's unpark follow-up — in a module `WeakMap`. Nothing is removed beyond the swap: the card keeps any ratio class or variable it holds.

- **`image-pending`**: a marker for probes, tests and docs. No rule or code reads it; `isPictureParked()` reads the record map.
- **The swap's way back** (`ImagelessSwap.restore()`): removes the placeholder the swap added, re-inserts the box before its saved next sibling in its saved parent, or appends it when that sibling has left the parent, then reverts exactly the class changes the swap made, through `classList`, and takes `thumbnail-placeholder-only` off the previews box.
- **The saved parent**: the box's real `parentElement`, which for a stacked thumbnail is the previews' host, not the previews box.
- **Never a `className` snapshot**: proof writes `image-ratio-known` just before the restore, and other passes toggle `content-hidden`, hover and responsive classes while the picture waits.
- **`thumbnail-placeholder-only` is taken off, never recomputed**: the failure toggle would hide a box holding a real thumbnail with no text preview.
- **What a pending card lacks**: the scrub, Slide, swipe and image viewer listeners sit on elements inside the parked box, so the card takes none of them. A poster card holding no `.card-poster` opens on a card click (see [poster.md](poster.md#tap-to-reveal)).
- **Masonry's batch image wait** finds no picture in a parked card, so it waits on none: the card's geometry is final until proof.

### Proof

Both proof paths run `unparkForProof()`: take the record, remove `image-pending`, `restore()`, then the card's follow-up (`queueUnparkedCard`).

| Path | Order |
| --- | --- |
| First-rows watch (`checkFirstRowsEntry()`) | `endRungPendingIfReal()`; then, since a parked card has no `image-ratio-known`: cache the ratio, `setKnownAspectRatio()`, unpark, `onLayoutUpdate`; then `image-has-pixels` |
| `handleImageLoad()` | Past its empty-`src` return: unpark; then the ratio, `onLayoutUpdate` and `image-ready`, as for any load |

- **Proof rides the existing watch and load handler**, so the ratio is always measured before the card unparks. A proof poll of its own could unpark ahead of the watch, which would then stop on `image-has-pixels` before measuring, leaving a Masonry cover or poster collapsed and a YouTube rung hidden until `load`.
- **Shown in the restoring pass**: `image-has-pixels` and the load path's `image-ready` land in the same task as the restore, so the picture shows at once, as at any card's first rows or load.

### Unpark pass (`runUnparkPass()`)

`queueUnparkedCard` adds the card to `unparkedCards` on `SharedCardRenderer` and requests the image-change frame (`requestImageChangeFrame()`, shared with the [batched follow-up](#batched-follow-up-queueimagechange)). `flushImageChanges()` runs the unpark pass first, ahead of the property-row pass, which skips the cards it covered, and of the subtitle pass.

- **Also the Icon property image's failures**: `dropFailedIconImage()` queues its card here after redrawing the slot (see [Icon property images](#icon-property-images)).
- **Batched**: a load-path proof runs per card in its own task, so a pass per card would force, with each card's reads, the layout the previous card's growth dirtied (measured: 6.5 ms per card vs 2.0 ms batched, for 60 Grid cards).
- **Held while hidden**: `takeMeasurableCards()` moves a card reading `clientWidth` 0 to `unparkedCardsWhileHidden`, the third held set `refreshImageChangesWhileHidden()` returns and flushes. A card proven in a hidden tab measures zero geometry, so its clamp would count every paragraph as one line and its poster clip would measure nothing (measured: card `clientWidth` 0, paragraph `offsetHeight` 0).
- **Dropped with the cards**: `cleanup()` empties both sets.

All reads come before all writes, with structure, clamp, clip and gradients in the order both views' `updateCardsInPlace` run them:

| # | Step | Why |
| --- | --- | --- |
| 1 | `resyncCardStructure()` per card | The restored box changes what the structural classes derive from |
| 2 | Responsive pass: read card width, thumbnail width and, for a clippable poster card, `offsetHeight`; then `writeResponsiveClasses()` and `lastThumbnailWidth`. A content-hidden card is not read: `markStaleResponsiveClasses()`, and `lastThumbnailWidth` null, so a later hidden delivery keeps the mark | The size observer delivers only when the card's box changes, and a height-locked Grid card's does not, so a narrow card would never stack its restored thumbnail, and a later hidden delivery would write from the parked 0 width |
| 3 | `initializeTextPreviewClampForCards()` | The mount's clamp ran on the parked, full-width layout, and a restored thumbnail or side cover narrows the paragraphs. A content-hidden card is recorded for its reveal (`markStaleTextPreviewClamp()`, see [property-layout.md](property-layout.md#invariants)) |
| 4 | Poster cards only: `clipPosterStaticOverflowBatch()` over clippable cards, else `resetPosterClipping()` over cards not content-hidden; then `lastClipWidth`/`lastClipHeight` from step 2's reads | A parked Grid poster was clipped as imageless for a taller content box than the restored poster allows, and its card stays the same size (measured: 328 px either way), so no size delivery redoes the clip |
| 5 | `initializeScrollGradientsForCards()` | A Masonry side cover narrows the content at unpark with the card width unchanged, leaving stale gradient and truncation classes |
| 6 | `updateLayoutRef.current('picture-unpark')`, once | The views relay out |

- **Grid** answers `'picture-unpark'` as every layout request, with `scheduleRowEqualize()`, which defers rather than drops.
- **Masonry** answers it first in its layout closure, ahead of the batch-pending return and the unmounted-items guard, both of which drop an `'image-load'` request. It raises `pendingUnparkRemeasure` and arms the scroll-idle remeasure unless one is pending; that pass runs in `'ignore'` mode, as content-update relayout does, and only it retries while blocked. The flag's lifecycle and its re-arm after a hidden pane are documented in `masonry-view.ts` (`masonry-layout.md` is frozen).

### Failure, unmount, discard and unload

| Event | Path | Release |
| --- | --- | --- |
| Every picture failed | `handleAllImagesFailed()` adds `no-valid-images`, then `dropParkedPicture()`: the card already draws the imageless structure | At once |
| Unmount | Both views' `unmountVirtualItem()` call `dropParkedPicture()` after the cull-exempt return, before `handle.cleanup()`, whose first act aborts the card signal | At once; the abort then finds no record |
| Discard: full render, group removal or collapse, view unload, in-place picture change | The card signal's abort runs `discardParkedPicture()`, which takes the box out of the holder | `releaseDiscardedCardImages()`, after the discard grace delay; the detached img keeps its download meanwhile, as every discarded card's does |
| Plugin unload | `onunload` runs `removePendingHolders()` over every document | At once, every holder. It also sets a module flag that makes `parkPicture()` return false, since open views outlive `onunload` (`stale-views.ts`) |

- **Discard waits**: a redraw aborts every card signal, and stripping at once would restart the successor card's download from zero, the cost the grace delay exists to avoid (see [Releasing downloads](#releasing-downloads-image-releasets)).
- **A dead first picture with a live fallback**: the sequential fallback shows the next entry on the same element, in the holder, so such a card parks on every draw and unparks when the fallback's frame loads.

### Accepted costs

- **Every unproven external picture grows in**: a card whose external picture is neither memory-cached nor measured this session draws without its picture area, then grows when the picture arrives, even when the host answers quickly.
- **iOS queues hidden pictures**: a hidden picture's request waits while visible pictures from the same host are still downloading; with only hidden pictures in flight, all start at once.
- **Masonry relays out at scroll idle**: an unpark relays out `SCROLL_IDLE_SYNC_MS` (150 ms) after scrolling or mounting settles, not in the next frame.
- **Masonry, desktop**: a content-hidden card with a paragraph-split preview that unparks is measured with its stale clamp until its reveal re-clamps it.

## Guard conditions

| Guard                     | Prevents                                             | Location                                              |
| ------------------------- | ---------------------------------------------------- | ----------------------------------------------------- |
| Per-caller cache hit      | Re-loading a file the view already resolved          | `loadThroughCaches()`                                 |
| In-flight dedup           | Concurrent same-config loads across views            | `loadThroughCaches()`                                 |
| Generation and epoch      | A result read before an invalidation landing in a cache after it | `loadThroughCaches()` (`generations`, `promotionEpoch`) |
| `isConnected` check       | DOM access on unmounted cards during rAF, or redrawing the icon slot or a property row of a card already torn down. A parked picture's element stays connected in its holder, so these stand-downs leave it loading | `handleImageLoad()`, `scheduleAllImagesFailed()`, `setupSequentialFallback()`, the first-rows watch, the Icon property image's error listener (`fillTitleGlyph()`), the property image's error listener (`appendInlineValue()`), the follow-up flush (`flushImageChanges()`) |
| `image-ready` class guard | Double-processing prevention. The load handler bails on `image-ready` together with `image-ratio-known` (`handleKnownRatioRemountLoad()`), and the error handler on a measured load (`aspectRatioSet`), since a remount adds `image-ready` before any outcome. On a multi-frame surface (`framesSettleOwnFailure`), the error handler only marks, and the surface's own recovery settles the placeholder | `setupImageLoadHandler()`, `setupBackdropImageLoader()` |
| `AbortSignal` check       | Orphaned operations after teardown: every listener, the first-rows watch, a pending failure settle | All three loaders, `scheduleAllImagesFailed()` |
| Cleared `src`             | Taking the `error` a cleared `src` fires for a failure | `isClearedImageSrc()` in `setupImageLoadHandler()`, `setupSequentialFallback()`, the Icon property image's error listener (`fillTitleGlyph()`) and the property image's (`appendInlineValue()`) |
| URL match on error        | Settling a card whose img another handler has already advanced | `scheduleAllImagesFailed()` (`failedSrc`, compared as `heldFrame(img) ?? img.src`, the key the mark used), passed by `setupImageLoadHandler()`'s error handler |
| YouTube stand-in          | A 120x90 "missing" answer read as a picture: shown, measured or cached as the card's ratio | The step-down's capture-phase `load` listener (`watchThumbnailStepDown()`), ahead of every other `load` handler; `isLoadedUnhandled()` and the first-rows watch (`isThumbnailStandIn()`); the pending class (`dynamic-views-rung-pending`) for a paint before any listener runs |
| Abandoned YouTube rung    | A request the time limit already failed re-showing its settled card with a late `load`, or running the failure handlers twice with a late `error` | The step-down's capture-phase `load` and `error` listeners (`stopImmediatePropagation()`), and `endRungPendingIfReal()`, which keeps its pending class (see [Rung time limit](#rung-time-limit)) |
| Dimension validation      | Bad aspect ratios from corrupt/broken images (< 1px) | `handleImageLoad()`                                   |
| Unproven external picture | An empty picture area held open for a picture that may never arrive | `parkCardPictureIfUnproven()`, from `renderCard()` (see [Park rule](#park-rule-parkcardpictureifunproven)) |
| External key in the persisted store | A ratio from an earlier app session opening a picture area, or exempting a picture from parking | `getCachedAspectRatio()`, `persistAspectRatio()` (`isExternalUrl()`) |
| Unload flag               | A view still running the unloaded module parking a picture into a holder already removed | `parkPicture()`, set by `removePendingHolders()` |

## Invariants

1. `hasImage` is always set (never `undefined`) -- differentiates "no images" from "not yet loaded"
2. Composite key includes all output-affecting params -- immutable contract
3. Self-image short-circuits before property processing; `resolveVisualValue()` honors the value's function first, then tests a plain value for color, then icon, then image, then emoji or symbol text, then any text, and all of it precedes property images; property images checked before embed fallback
4. Embeds appended after property images, never prepended (in `'always'` mode)
5. YouTube URLs in properties skipped as non-images (thumbnails only extracted from embeds)
6. Frontmatter stripped before embed parsing, and before the size cap
7. `aspectRatioSet` flag prevents aspect ratio updates during multi-image navigation after first successful load
8. Embeds deduplicated by resolved URL with the invert marker ignored, against the property images too -- no picture takes two slots, whichever paths or URL forms name it, inverted or not
9. `image-ready` class is the single source of truth for "image processing complete" -- both success and error paths set it. `image-has-pixels` is an earlier, partial signal from the first-rows watch (showing the picture and its ratio only) and never substitutes for it. A remount adds `image-ready` before any outcome arrives, so the load and error handlers key on the ratio (`image-ratio-known`) and on a measured load (`aspectRatioSet`) instead of on `image-ready` alone
10. The broken URL set is never persisted, and no `brokenImageUrls` entry hides a picture past its card's next draw
11. A card picture shows the moment its first rows or its load arrive, as Obsidian shows its own pictures: `image-has-pixels` and `image-ready` are added in the task that observes them, and no card picture's `img` transitions or animates its opacity -- not at load, not when it goes away, and not on a multi-image frame step, whose keyframes move only the transform. The image viewer's clone is not a card picture
12. A loaded card image is held at full opacity, unconditionally -- `_image.scss` forces `opacity: 1 !important` on every `:is(.image-ready, .image-has-pixels)` card's `img`, multi-image frames included, so no theme's own image-dimming (e.g., Baseline's Dim media in dark mode, Minimal's image muting) ever reaches a card. `Dim images in dark mode` -- which dims the image's wrapper, never the `img` -- is therefore the only dimming control cards have. Any future opacity change on a loaded card image MUST target the wrapper, not the `img`, or this rule overrides it
13. An element holding a YouTube rung not yet proven real carries `dynamic-views-rung-pending` and is hidden: from the write of a ladder URL that did not leave a real rung complete, until a real `load` or a first-rows width of 320 or more. It keeps the class through the final `error`
14. No element waits on one YouTube rung longer than `YOUTUBE_RUNG_TIMEOUT_MS`: a request still running then fails through the synthetic `error`, recording nothing, and its own late outcome reaches no handler
15. A card whose first picture is external and not proven this session draws the failure structure, minus `no-valid-images`, until proof, its picture element connected in its document's holder. Proof measures the ratio before the unpark, and every unpark's follow-up runs in one batched pass per frame, held while the tab is hidden
16. No external ratio is written to or read from the persisted store

## Reactive image updates (Bases)

A content change re-resolves a card's image and redraws it in place: the note's mtime moves, which puts its path in `changedPaths` (see [config-reactivity.md](config-reactivity.md#content-change-detection)).

The card views detect that the image URL differs between old and new `CardData` via `SharedCardRenderer.hasImageChanged()`:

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
| `releaseCardImages(root)` | Virtual-scroll unmount (`unmountVirtualItem`, both views); an Icon property glyph replaced in its slot (`fillTitleGlyph()`); property rows and a subtitle rebuilt in place (`rerenderProperties()`, `rerenderSubtitle()`); a parked picture dropped at unmount or failure (`dropParkedPicture()`), and every holder at plugin unload (`removePendingHolders()`) | At once |
| `releaseDiscardedCardImages(root)` | A full redraw, just before the container is emptied; an in-place picture change (`updateCardsInPlace`, both views); a group collapse; view unload (`onunload`); a discarded card's parked picture (`discardParkedPicture()`) | `DISCARDED_IMAGE_RELEASE_DELAY_MS` (2s) after the discard |

- **Discarded cards wait for their successors.** The cards that replace them ask for the same pictures 17–70ms after the discard, in a later task (measured on desktop), and a large base's content load takes longer. Released at discard time instead, a picture still downloading restarted from zero on Chromium, on a view switch and on a card-size redraw alike, and an uncacheable one downloaded twice on WebKit, where removal never aborts.
- **Measured with the delay**: one request serves both cards across a view switch or a redraw, and the old download aborts about 2.5s after a tab close, a picture change or a group collapse.
- **Unmounting keeps its immediate strip.** Only the discard paths above take the delay.
- **Main-window timer.** The delay runs on the main window's `setTimeout`, which outlives a closing popout, over the images collected at discard time, so the strip still reaches elements already detached.

## Downloads at open

A view opens with one batch — its column count × `ROWS_PER_COLUMN` (10), capped at `MAX_BATCH_SIZE` — and `checkAndLoadMore()` then keeps appending batches while the content ends less than `PANE_MULTIPLIER` (3) pane heights below the pane, in Grid and Masonry alike (see [grid-layout.md](grid-layout.md) and [masonry-layout.md](masonry-layout.md)). Short cards therefore open with more than one batch.

- **Every card in those batches loads its image at open.** Card images carry no `loading="lazy"`.
- **Measured** on the Mac with the pane at iPhone width: a two-column Masonry view of 226px thumbnail cards opened with 40 cards and 40 image loads, since its first 20 cards ended only about two panes down; a Grid of 555px cover cards stopped at 20.
- **No second download per card.** The render-time `requestUrl` copy of each loaded image is gone (see [image-navigation.md](image-navigation.md#external-image-status-probe)), so opening no longer starts a second download of each card's picture.
