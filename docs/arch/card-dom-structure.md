---
title: Card DOM structure
description: Card DOM hierarchy, class names, and property rows for Grid and Masonry views.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
---
# Card DOM structure

Internal DOM hierarchy of cards in Grid and Masonry views.

## Rendering model

| Aspect | Implementation |
| --- | --- |
| **Method** | Imperative DOM (`createDiv`, `createEl`) via [shared-renderer.ts](../../src/bases/shared-renderer.ts) |
| **Container** | Each card sits in its item's permanent slot inside the view-managed container; the slot is `display: contents` while it holds the card |
| **Cleanup** | `AbortController` per card + class-level arrays |

## Card hierarchy

Both backends produce the same DOM structure with minor element-type differences noted below.

```
div.card                                    ← data-path="{path}"
│ [format classes: image-format-{cover|thumbnail|poster|backdrop}]
│ [position classes: card-cover-{top|bottom|left|right}, card-thumbnail-{position}]
│ [structural: has-card-content, has-title, has-title-block, has-url-icon, has-properties-bottom,
│              has-promoted-markers, has-poster, has-backdrop, has-cover, has-cover-placeholder,
│              has-cover-wrapper-placeholder, has-image-icon, has-image-text]
│ [URL clearance: url-previews-first, url-previews-thumb — see the structural class table]
│ [state: clickable-card, compact-mode, thumbnail-stack]
│ [color markers: has-{stem}-property, one per Property color setting the card resolved a color for]
│ [transient: interact, poster-hover-active, poster-revealed]
│ [pending: image-pending — the picture box waits in the body-level holder; see the pending picture note]
│
├─ div.card-cover-wrapper                   ← cover format, position=top|left (before .card-content)
│   ├─ div.card-cover                       ← single image
│   │   └─ div.dynamic-views-image-embed → img
│   ├─ div.card-cover.image-color            ← image property held a CSS color
│   ├─ div.card-cover.image-icon → svg       ← image property named a Lucide icon
│   ├─ div.card-cover.image-text            ← image property held text, or an html() value
│   │   └─ span.dynamic-views-image-text    ← query container (abspos, inset: 0)
│   │       └─ span                          ← the whole text (an html value inside span.dynamic-views-html-value); font-size: min(55cqmin × scale, 72cqw ÷ measured width), floored at 1em on a cover, poster or backdrop ≥ 120px wide
│   ├─ div.card-cover.multi-image           ← Scrub mode, ≥2 images (default; see `image-navigation.md`)
│   │   ├─ div.dynamic-views-image-embed
│   │   │   ├─ img.multi-image-frame.multi-image-frame-current
│   │   │   └─ img.multi-image-frame.multi-image-frame-next
│   │   └─ div.multi-image-icon               ← Lucide icon; omitted when "Hide icon" is on
│   ├─ div.card-cover.card-cover-slide  ← Slide mode, ≥2 images
│   │   ├─ div.dynamic-views-image-embed
│   │   │   ├─ img.multi-image-frame.multi-image-frame-current
│   │   │   └─ img.multi-image-frame.multi-image-frame-next
│   │   ├─ div.multi-image-icon               ← Lucide icon
│   │   ├─ div.slide-nav-left           ← setIcon('lucide-chevron-left')
│   │   └─ div.slide-nav-right          ← setIcon('lucide-chevron-right')
│   └─ div.card-cover-placeholder           ← no image fallback
│
├─ div.card-poster → img                    ← poster format (absolute, fills card)
│   └─ div.poster-gradient                  ← fade veil; built for image, color and icon alike
├─ div.card-backdrop → img                  ← backdrop format (absolute, fills card)
│  [.image-color on either: flat color fill, no img]
│  [.image-icon on either: centered svg, no img]
│  [.image-text on either: centered two-span text, no img]
│
├─ div.card-content                          ← poster format: scroll container (overflow-y: auto)
│   ├─ div.card-title-markers               ← `iconPosition: top` on a card with a .card-lead: first child, ahead of the lead
│   ├─ div.card-lead                        ← the rows above the title in the Properties menu (card.titleRow);
│   │   │                                      absent when the title is first, or with no Title property
│   │   ├─ div.card-properties.card-properties-top [.names-above]
│   │   ├─ div.card-previews                ← only when the text preview property is above the title too
│   │   └─ div.card-properties.card-properties-bottom [.names-above]   ← rows between the text preview and the title
│   │
│   ├─ div.card-title-area                      ← present when a title, a subtitle or a Top marker row exists
│   │   ├─ div.card-title-block
│   │   │   ├─ div.card-title-markers       ← promoted glyph row, `iconPosition: top` on a card without a lead; first child
│   │   │   │                                  of the block (Left, and Top above a lead, hang it off .card-content); holds the one
│   │   │   │                                   span.card-title-icon, which at Top may hold
│   │   │   │                                   span.dynamic-views-glyph-run instead of an svg
│   │   │   ├─ div.card-title               ← tabIndex=-1; the -webkit-box line-clamp host
│   │   │   │   ├─ [openFilesFromTitle on]:
│   │   │   │   │   └─ a.internal-link.card-title-text ← clickable link; tabIndex=-1; a plain block inside the clamp
│   │   │   │   │       ├─ span.card-title-icon     ← data-glyph="{kind}:{value}"; the Icon property's glyph
│   │   │   │   │       │   └─ svg (Lucide) | svg.dynamic-views-emoji-glyph | svg.dynamic-views-icon-swatch | img
│   │   │   │   │       ├─ span.card-title-ext      ← extension badge, shown while Show file type badge is on; data-ext="{ext}"
│   │   │   │   │       ├─ (text: title)
│   │   │   │   │       └─ span.card-title-ext-suffix   ← ".ext" when the title is file.name or file.fullname; hidden while the badge shows
│   │   │   │   └─ [openFilesFromTitle off]:
│   │   │   │       └─ span.card-title-text      ← a plain block inside the clamp
│   │   │   │           ├─ span.card-title-icon
│   │   │   │           ├─ span.card-title-ext
│   │   │   │           ├─ (text: title)
│   │   │   │           └─ span.card-title-ext-suffix
│   │   │   └─ div.card-subtitle            ← subtitlePosition: above | below; stays here wherever its property sits in the menu
│   │
│   └─ div.card-body
│       ├─ div.card-properties.card-properties-top [.names-above]
│       │   └─ (property rows — see below)
│       ├─ div.card-previews
│       │   ├─ div.card-text-preview-wrapper
│       │   │   └─ div.card-text-preview
│       │   │       ├─ span.card-text-preview-text    ← default (single block)
│       │   │       └─ p (×N)                         ← "Preserve line breaks" active + text has \n
│       │   └─ div.card-thumbnail [.multi-image]
│       │       └─ div.dynamic-views-image-embed → img
│       │       OR div.card-thumbnail-placeholder
│       └─ div.card-properties.card-properties-bottom [.names-above]
│
├─ a.card-url-button                    ← .text-icon-button.svg-icon; URL button; href, aria-label;
│                                              a child of .card in every format, pinned to its top-right corner
│
└─ div.card-cover-wrapper                   ← cover format, position=bottom|right (after .card-content)
```

**Title position note**: The Title property's place in the Properties menu decides where the title sits, as the text preview property's place decides where the text preview sits. `titleSplitRow()` ([data-transform.ts](../../src/core/data-transform.ts)) counts the rows above the title into `CardData.titleRow`, a cut rather than the title's own row: with Match timestamp to sort order on, the title's row can be swapped for a plain timestamp row, which renders below the title. `renderCard()` builds `.card-lead` ahead of the title area when a row the card does not show elsewhere, or the text preview, sits above the cut (`leadNeeded()`), and `previewsHostFor()` builds `.card-previews` in the lead when the text preview property is above the title. The subtitle stays in `.card-title-block` beside the title, and its own place decides nothing. A reorder across the title or the text preview takes the full render (`titleSplitKey()` in [change-detection.ts](../../src/bases/change-detection.ts)), since `rerenderProperties()` neither builds nor removes the lead and never moves the previews. See [property-layout.md](property-layout.md#placement) for the rows.

**URL button note**: The button is a child of `.card` in every format (`createUrlIcon()`), pinned at the card's top-right corner (`inset-inline-end`, so top-left in a right-to-left interface), so it never moves with the title and no title area exists for it alone. Not inside `.card-content`: a poster's content carries the reveal slide's transform, which would make it the button's containing block. The card's first visible element reserves room beside it, through the URL clearance marks `syncUrlClearanceMarks()` writes (see the structural class table), except where the corner is on an image — see [_url-button.scss](../../styles/card/_url-button.scss).

**Pending picture note**: A card whose first picture is an external URL not yet proven draws the structure a card whose pictures all failed draws, without `no-valid-images`, and carries `image-pending` (`parkPicture()` in [pending-picture.ts](../../src/core/pending-picture.ts)). Its picture box — `.card-cover`, `.card-thumbnail`, `.card-poster` or `.card-backdrop` — waits, still loading, in the document's holder, outside every view:

```
body
└─ div.dynamic-views-pending-pictures[hidden]   ← one per document, created on the first park
    └─ div.card-cover | div.card-thumbnail | div.card-poster | div.card-backdrop   (one per parked card)
```

At proof the box returns to its saved place, the placeholder the swap added goes, and the swap's class changes revert. No rule or code reads `image-pending`. See [image-loading.md](image-loading.md#pending-external-pictures-pending-picturets).

**Title icon note**: `.card-title-icon` is the one slot every title glyph draws into, and it holds only the Icon property's glyph: a card whose Icon property resolves to nothing gets no span, so a span that exists always shows. Every kind shares the span and its box, 1em × 1lh in the title and `--icon-xl` square in the marker row — except a text run, which is one line tall and as wide as it draws. The Icon property's value resolves through `resolveVisualValue()` ([visual-value.ts](../../src/core/visual-value.ts)), the resolver the image property shares, so both accept the same values in the same order — the value's function first (`icon()`, `image()`, `html()`), then for a plain value color, Lucide icon, image, emoji or symbol, then any text that is not a link or URL:

| Kind | `CardData` field | Child |
| --- | --- | --- |
| Color | `iconSwatch` | `svg.dynamic-views-icon-swatch`, a filled circle |
| Lucide icon | `icon` | `setIcon()` svg |
| Image | `iconImage` | `img`, `alt=""`, `object-fit: contain`, its reference resolved by `resolveInlineImageSrc()` at each draw ([image.ts](../../src/core/image.ts)) |
| Text | `iconText` | At Left, the first glyph: one `svg.dynamic-views-emoji-glyph` for an emoji, one `svg.dynamic-views-emoji-glyph.dynamic-views-symbol-glyph` for a symbol or letter. At Top and Title, the whole text as one `span.dynamic-views-glyph-run` (slot class `is-run`), unless the value is that one glyph |
| Html | `iconHtml` | At Top and Title, `span.dynamic-views-glyph-run` (slot class `is-run`) holding `span.dynamic-views-html-value`, the value's formatted text without media (`renderHtmlValue()`, [html-value.ts](../../src/core/html-value.ts)). At Left, the first glyph of its text, as for text |

- **One resolver, one writer**: `resolveTitleGlyph()` picks the glyph a draw shows at the card's resolved position, or none, and `fillTitleGlyph()` writes it. The writer keys the slot by `data-glyph` (`lucide:<id>`, `emoji:<value>`, `symbol:<value>`, `run:<text>`, `html:<value>`, `color:<value>`, `image:<src>`), so the key names what is drawn — `★★★` keys `run:★★★` at Top and Title and `symbol:★` at Left — and `is-run` is toggled ahead of the key test, since the slot span is reused when the glyph changes kind — and an unchanged glyph keeps its elements — the same `img` included — and any change empties the slot first, since Obsidian's `setIcon()` removes only the first child. An outgoing `img` is released (`releaseCardImages()`) before it leaves.
- **An image resolves at each draw**: `CardData` keeps the reference (URL or link path), and every render, remount and in-place update resolves it through the vault again. A file created after its note, renamed or modified (a new `?mtime` src) shows on the card's next draw. A reference naming no file draws no span.
- **A failed image leaves nothing behind**: its `error` redraws the slot from a copy of the card without `iconImage` (`dropFailedIconImage()`), so no empty box or empty row remains, and the card shows no icon until its next draw tries the image again. See [image-loading.md](image-loading.md#icon-property-images).
- **No span for nothing**: a value resolving to nothing (a link, a URL, empty) leaves no span at all, since an empty one still carries its margin.

**Title emoji note**: An emoji draws as svg glyphs, not as text, so it fills exactly the box a Lucide icon does on every platform. Emoji fonts disagree on how much of the em they ink: Apple Color Emoji draws 🟥 (U+1F7E5, the font's full design square) at exactly 1.00em, Noto Color Emoji at 1.10em, so a text emoji on Android drew larger than its box.

- **Calibrated once per session**: `getEmojiGlyphGeometry()` ([emoji-glyph.ts](../../src/core/emoji-glyph.ts)) draws 🟥 on a canvas at 100px in the body's `--font-interface` stack and turns its ink box into the font size and origin that land the square exactly on a 100-unit cell. Fonts are process-wide, so the result is cached at module scope. With no 2D context or no ink, desktop Chromium's measured geometry stands in.
- **First glyph at Left, whole text at Top and Title**: `CardData.iconText` keeps the whole value and its first glyph (`leadGlyph()` in [visual-value.ts](../../src/core/visual-value.ts): the emoji or symbol `resolveGlyphText()` finds, else the first grapheme, so `école` leads with `é`), and `resolveTextGlyph()` picks between them at each draw from the position `resolveIconPosition()` resolved, never the stored setting. Left holds one glyph, so `🎉 🔥` draws `🎉` and `Favorite` draws `F`; `appendEmojiGlyph()` draws an emoji as one svg, a 100-unit cell. Top and Title draw the whole text (see the title text run note). A value that is one glyph draws as its svg at every position.
- **Font pinned per svg**: each svg carries the calibrated `font-family`, so the emoji font that draws is the measured one whatever font the title inherits. `fill: currentColor` gives a glyph the color font lacks the slot's color.
- **Floats with the slot**: the emoji sits inside the floated `.card-title-icon`, so it shortens the first line rather than being stranded by a long unbreakable title token (#418), and it orders against the extension badge exactly as the Lucide icon does. The float works in WebKit only because `.card-title-text` is a plain block inside the `-webkit-box` clamp on `.card-title`: as a direct child of a `-webkit-box`, WebKit's legacy box made the float an item on its own row, pushing the title to line two and blanking a one-line title (measured in macOS Safari 27.2).
- **No line for WebKit's clamp to take**: WebKit's legacy clamp on `.card-title` paints its `…` on the last allowed line provisionally, then looks up the block holding the last formatted line to take it back off a title that fits. That lookup (`blockContainerForLastFormattedLine`) walks render children, last first, and descends into the floated marker before the title's own lines, so it took a line inside the marker for the title's last line, the take-back never ran, and a title that exactly filled its line limit kept a stray `…` (measured on macOS system WebKit 22625.2.8.11.9, Safari 27.2; Chromium never does). Each marker in the title leaves it nothing to take ([_title-area.scss](../../styles/card/_title-area.scss)):
  - **A glyph**: the slot's svg or img is a block in the title, so the float holds no line.
  - **A run or the badge**: the run's slot (`.card-title-icon.is-run`) and the badge (`.card-title-ext`) are `display: table`, and a table's section is not a block container, so the walk stops there. The run and the badge's `::before` pill each carry a one-line `-webkit-box` clamp of their own, so their line stays out of the title's line budget: without it, at one line the run's line became the clamped one and got a second `…`, and a title beside the badge came out 17.25px tall for 19.5px. The run's clamp is also its `…` at the 60% cap (`white-space: normal` and `word-break: break-all`, since a table never shrinks below its content's minimum width), and an html run's inner block keeps no formatting context of its own (`overflow: visible`), which Chromium's clamp does not enter. The badge's top padding centers the pill in the line, as its former `align-items` did, and the poster's bordered pill takes 1px back for its border.
  - **WebKit `main`**: the lookup there reads an inline container's own line boxes instead and no longer descends into floats. No Safari release carrying it has been tested.
  - **Known limit**: at Title lines 1, WebKit drops the genuine `…` on some over-long titles beside a marker (13 of 42 measured: runs, html runs, the badge, a Lucide glyph), identical before and after these rules; Chromium keeps it.

**Title symbol note**: A lead glyph that is not an emoji — a Unicode symbol (`\p{S}`, such as `★` or `→`), a lone text-presentation `❤`, or the first letter of plain text (`F`) — draws through `appendSymbolGlyph()` as text in a 100-unit cell: the title's own font at 1em, centered with `dominant-baseline: central`. The svg carries `.dynamic-views-emoji-glyph` as well as `.dynamic-views-symbol-glyph`, so `fill: currentColor` gives it the slot's color, the Icon color, as a Lucide icon has.

**Title text run note**: At Top and Title, a text value longer than one glyph draws through `appendGlyphRun()` ([emoji-glyph.ts](../../src/core/emoji-glyph.ts)) as one `span.dynamic-views-glyph-run` of HTML text in the slot: `★★★`, `🎉 🔥`, `★ Favorite`, `Favorite`. An `html()` value draws through the same call, filled with the value's formatted text instead: the run's font and scale come from the calibration alone, so either kind fills it after they are written. The bullets below describe Top; at Title the run takes the title line's font size and line height and the title font, and the floated slot is capped at 60% of the title's width (`.card-title-icon.is-run`), so one- and two-line titles still start on line one beside it.

- **One glyph's height**: `line-height` is `--dynamic-views-icon-xl` and the font size is that times `--dynamic-views-emoji-scale`, the calibrated scale, so an emoji in the run is as large as the svg glyph and a row holding a run is as tall as one holding a glyph.
- **Measured font**: the span draws in `--dynamic-views-glyph-run-font`, the calibrated font family, so the emoji font the scale describes is the one that draws.
- **Its own width, no measurement**: HTML text, as the image area draws its text, so the run takes its layout width. `measureTextAdvance()` is not used: nothing is divided down to fit.
- **Color**: the span inherits the slot's Icon color, so symbols and letters draw in it, as `appendSymbolGlyph()` and the image area's text do; emoji keep their own colors.
- **Bounded html content**: inside a Top run, `span.dynamic-views-html-value` is a block exactly one line tall with the run's ellipsis and ink padding, so a heading or a list in the value never grows the row.
- **Ellipsis, not scaling**: a run wider than the row ends in an ellipsis. The row is the title block's width, and `.card-title-markers .card-title-icon` sets `min-width: 0` so the slot can shrink to it — a flex item's automatic minimum is its content's width, all of a nowrap run. Scaling down would draw the glyph at different heights across one Grid row, and a 62-character value on a 250px card under 10px tall. `overflow: hidden` clips at the padding box, and a line box exactly one glyph tall is shorter than the ink of a descender or an accented capital, so `padding-block: 0.25em` gives that ink room and the matching negative margin takes it back out of layout.
- **A position change redraws**: `iconPosition` is not a CSS-only key, so a change rebuilds the cards, and the slot's `data-glyph` key names what is drawn, so an in-place update that lands the glyph at another position redraws it too.

**Title color note**: A CSS color draws through `appendColorSwatch()` as an svg on a 24-unit grid, as Lucide's, with a `circle` of radius 12 that fills it edge to edge, so the swatch takes the whole slot as an emoji or an image does (not a Lucide icon's 20-unit live area), and the slot's svg rules size it. The color reaches the circle as `--dynamic-views-icon-swatch-color` on the svg, read by `fill`, as the image property's color fill reads `--dynamic-views-image-color`; a `var()` the theme does not define, which passes the color screen, falls back to the slot's color (`currentColor`) rather than the svg default black. The Icon color setting does not reach it.

**Promoted marker note**: A card can move its leading glyph out of the title line and into a `div.card-title-markers`. Two ways in, both answered by `resolvePromotedMarkers()`, which also resolves the glyph drawn at the position it settles on: a card that renders no title has only one place the glyph can go, and any `iconPosition` other than `title` moves it there even when a title is present. `.card-title-markers` is itself a row flex, which makes the markers' `float: inline-start` inert without an override.

Where the row hangs is `ensureMarkerRow()`'s decision, and the two promoting positions differ:

| `iconPosition` | Parent | In flow? |
| --- | --- | --- |
| `top`, no lead | `.card-title-block`, first child | Yes — the block's column flex stacks row, title, subtitle, and the three **coexist** |
| `top`, with a lead | `.card-content`, first child, ahead of `.card-lead` | Yes — a `.card-content` flex item like the lead, the title area and the body |
| `left` | `.card-content`, appended after the body | No — absolutely positioned into the gutter |

The `left` parent is `.card-content`, the box whose padding box starts where the card's **first text** does, because the row is pinned one cap clamp below that top and nothing else. Its first child — the title area, the `.card-lead` holding the rows above the title, or on a titleless card the `.card-body` (the URL button sits on `.card`, so no title area exists for it alone) — shares its top, so the glyph pins beside the title, the lead's first row or the body's first text. The clamp is tuned to the title font, so beside a row it may sit a few px off: accepted. `ensureMarkerRow()` appends the row, so a titleless card's body stays `.card-content`'s first child, which the stylesheet's bottom-row rule keys on; and since the row never sits inside the body, a body that empties in place (its only thumbnail fails, a reorder removes its last row) leaves the glyph visible where a glyph-only card puts it. Neither the title area nor the title block can host — the block sits inside the area, which poster clips.

A `top` row is the first thing on the card's text side: no row above the title, text preview or thumbnail in the lead may sit above it. The lead precedes the title area, so a row inside the title area would sit under the lead; on a card with a lead, `ensureMarkerRow()` hangs the row on `.card-content` right before the `.card-lead` instead, and moves a row it finds elsewhere there, so the render path and the in-place update path place it alike. It keys on the lead's element, not on whether it shows: a lead whose rows all collapse is `display: none` and keeps its row ahead of it for the update that shows them. A card without a lead keeps the row in the title block.

The glyph keeps 16px on both sides wherever the row hangs ([_title-area.scss](../../styles/card/_title-area.scss)): above, the card's edge, through the row's top padding of `--size-4-4` less the card padding; below, either the title, across the block's no gap, through a `--size-4-4` bottom padding, or a `.card-content` sibling — the lead, the title area while the lead shows nothing, or a titleless card's body — across `.card-content`'s `--size-2-3` gap, through a bottom padding of what is left of `--size-4-4` after it. Measured in Grid: 16px from the card's edge to the glyph and 16px from the glyph to the lead's first row, as from the glyph to the title on a card without a lead.

Only the **glyph** promotes. `renderCard()` resolves the glyph once and hands `appendTitleMarkers()` either that glyph or `null`, so the row gets `.card-title-icon` and no badge, while the title keeps its `.card-title-ext` badge and no glyph — exactly one container holds the glyph at a time, in the render path and in `updateTitleIcon()` alike. A text badge annotating a filename reads as debris on a row of its own, and a titleless card has no filename for it to annotate.

The elements are the **same ones** the title carries, and only the glyph, of any kind, is enlarged to `--icon-xl`. The row is built only when a marker will actually show: `resolvePromotedMarkers()` tests the glyph it resolved and promotes only an Icon property glyph, never the extension badge, which Show file type badge hides while off — an all-hidden header would be a phantom gap that also suppresses the cover-only padding reset. An image reference naming no file resolves to nothing, so it never builds an empty row. A marker-only card sets `has-title-block` but not `has-title`; a card whose glyph sits above a real title sets both.

**Subtitle placement note**: `.card-subtitle` has one parent — it is a sibling of `.card-title` inside `.card-title-block`. `above` and `below` differ only by flex `order`. The class stays `.card-subtitle` in both positions and `renderSubtitleContent()` emits the same subtree, so every color, font and tag rule keyed on it still applies; only the order changes.

`core/poster.ts` treats the subtitle as an ordinary clip target — its rect is real and it reads `--dynamic-views-subtitle-lines` — and measures the title clip against `.card-title-text` rather than `.card-title`.

**Image marker note**: When the image property resolves to something other than a path, the surface element — `.card-cover`, `.card-thumbnail`, `.card-poster` or `.card-backdrop` — carries one extra class instead of an embed. `.image-color` paints `--dynamic-views-image-color` as a flat fill; `.image-icon` holds a `setIcon()` SVG sized and centered against the same box; `.image-text` holds the two-span text structure below, for any text value, drawn whole, and for an `html()` value, whose formatted text (`renderHtmlValue()` with no media: the surface's `img` rules would hide or blow up a picture) fills the inner span. None of them builds a `div.dynamic-views-image-embed`, an `img`, a multi-image corner icon or an image viewer trigger, so every img-scoped affordance is inert by construction rather than by suppression. The card also gains `has-image-icon` or `has-image-text` (an html value maps to `image-text` and `has-image-text` too): the poster's forced-tint text overrides in [_poster.scss](../../styles/card/_poster.scss) key on the card class alone, and the poster's tint filters only an img, so neither surface is tinted there and they need a card-level class to exclude — `:has()` is barred on card-quantity selectors. A backdrop instead puts the same scrim filter on the icon or text surface itself, so the value sits behind the card's text as an image does, and its text overrides apply to every backdrop card ([_backdrop.scss](../../styles/card/_backdrop.scss)). See [_image-color.scss](../../styles/card/_image-color.scss).

**Image text note**: The text surface holds **two** elements, and that is measured rather than stylistic. `container-type: size` on the surface itself resolves `cqmin` to `0px`, because `.card-cover` is padding-driven (`height: 0` plus `padding-top`) and its content box has no height. An absolutely positioned `inset: 0` child does get the full box — 68px on a cover measured at 67.67px padding-top — so that child is the query container and its own child carries the font size. The icon arm needs only one element because an SVG sizes on `width`/`height` percentages instead.

- **Whole text, one row**: the value draws whole — `🎉 🔥`, `★★★`, `★ Favorite`, `Favorite` — at `min(55cqmin × --dynamic-views-emoji-scale, 72cqw ÷ --dynamic-views-image-text-advance)`, with `white-space: nowrap`. A short value takes the 55% the Lucide glyph takes; a longer one is divided down so it spans at most 72% of the width.
- **Floor and cap**: on a cover, poster or backdrop whose text box is at least 120px wide, the size never drops below `1em`, the card's own text size; the span is capped at 90% of the box and ends in an ellipsis past it, with `padding-block: 0.25em` and the matching negative margin giving descenders room inside the clip. Thumbnails and narrower boxes keep the divided size alone, where the floor would cut values that fit.
- **Measured width**: the advance is the text's own width in ems, from a canvas `measureText()` at 100px (`measureTextAdvance()` in [emoji-glyph.ts](../../src/core/emoji-glyph.ts)), so emoji, symbols, letters and spaces each count at their real width with no layout read. It is cached per text for the session, except while a font is still loading, and floored at 1, below which the height term always wins. Without a 2D context it falls back to one em per code point. macOS system fonts draw wider per em at small sizes than at the 100px reference (measured: `★ Favorite` 11% wider at 12px and 17% at 8px, Apple Color Emoji `🎉 🔥` 27% at 8px), so text in an 80px thumbnail spans up to 80% of the box rather than 72%; the 28% left free absorbs that, and the text never overflows.
- **Measured font**: the span draws in `--dynamic-views-image-text-font`, the calibrated font family (see the title emoji note above), so the text that draws is the text that was measured whatever font the card inherits.
- **Calibrated emoji**: `--dynamic-views-emoji-scale`, the calibrated font size over the reference size, applies to the height term only, so Noto's 1.10em square comes down to the 55% the Lucide glyph takes. The width term needs none: the measurement already holds the emoji font's real width.
- **Color**: the span takes `--dynamic-views-image-icon-color`, the Lucide glyph's color, so symbols and letters draw in the same ink as an icon. Emoji keep their own colors.
- **Html metrics match the measurement**: the html value's `code`, `kbd`, `small`, `sup`, headings and similar elements inherit the span's font family, size and line height and drop their padding and border in the image area, so the text drawn is the text `measureTextAdvance()` measured.

**Color marker note**: A color setting on **Property** writes its per-card color as `--dynamic-views-{stem}-property` inline on `.card`, and `applyCardColorOverrides()` ([view-colors.ts](../../src/core/view-colors.ts)) toggles the matching `has-{stem}-property` marker with it, on every render and every in-place update. The marker is what separates a card that resolved a color from one whose property is missing, empty or not a color: the container carries the fallback preset's class for every card (see [view-configuration.md](../patterns/view-configuration.md#color-settings)), and the Property arms gate on the marker, so an unmarked card keeps the fallback. A class rather than `:has()` or a test on the variable, since CSS cannot select on whether a custom property is set.

**Poster format note**: In poster format, `.card-content` is the scroll container (not `.card-body`). `.card-lead`, `.card-title-area` and `.card-body` are direct children of `.card-content` and scroll together when content overflows; the URL button, a child of `.card`, stays pinned.

**Image viewer note**: Opening a `.dynamic-views-image-embed` deep-clones it out of the card and mounts the copy on `body`. The copy grows a `.dynamic-views-viewer-media` wrapper around the image — the inset box the gesture backend listens on and measures — plus three sibling children the card's own embed never has: `.dynamic-views-viewer-backdrop`, `.dynamic-views-viewer-titlebar` and `.dynamic-views-viewer-close`. A search that finds any of those class names has left the card DOM. See [image-viewer.md](image-viewer.md).

## Property rows

> For the full measurement pipeline, pairing logic, width allocation, and alignment modes, see [property-layout.md](property-layout.md).

Inside `.card-properties-top` or `.card-properties-bottom`:

```
[Unpaired]:
div.property.property-{N}
  ├─ div.property-name-above                      ← above mode
  ├─ span.property-name-inline              ← inline mode
  └─ div.property-value-wrapper           ← scrollable; tabIndex=-1
      └─ div.property-value
          ├─ span.empty-value-marker
          ├─ span.timestamp-icon + text     ← timestamp properties
          ├─ div.tags-wrapper → a.tag (×N)  ← tag properties
          ├─ div.path-wrapper               ← file.path / file.folder
          │   └─ span.path-segment-wrapper (×N)
          │       ├─ span.path-segment.{folder|filename}-segment
          │       └─ span.path-separator
          ├─ span.list-wrapper              ← array properties
          │   └─ span[.list-entry-picture-gap] (×N)  ← one per item
          │       ├─ span.list-item         ← text + links, or one img.property-image / span.property-icon
          │       └─ span.list-separator    ← only between two text items: omitted on either side of a picture
          ├─ input.metadata-input-checkbox  ← checkbox properties; disabled="true" for a formula or file property
          ├─ img.property-image             ← image() value
          ├─ span.property-icon → svg       ← icon() value
          └─ div.text-wrapper → span (text + links)  ← generic properties

[Paired]:
div.property-pair.property-pair-{N}
  ├─ div.property.property-{N}.pair-left
  └─ div.property.property-{N+1}.pair-right
```

**Property image note**: A Bases `image()` value draws as `img.property-image`, and an `icon()` value as `span.property-icon` holding a `setIcon()` svg, directly in `.property-value` or in a list item, in rows and the subtitle alike. An `html()` value draws in rows and list items as `span.dynamic-views-html-value` (`renderHtmlValue()`, [html-value.ts](../../src/core/html-value.ts)), and the subtitle shows its plain text.

- **Carried as markers**: `resolveBasesProperty()` turns each value, and each list item holding one, into a JSON marker (`toInlineValueMarker()` in [inline-value-marker.ts](../../src/core/inline-value-marker.ts)), and `renderPropertyContent()` parses it back (`parseInlineValueMarker()`). Only `ImageValue`, `IconValue` and `HTMLValue` count: a plain link or URL to an image stays a link. Every marker opens with `MARKER_SENTINEL` (NUL), and plain strings and list items have every NUL stripped, so a note's text shaped like a marker shows as typed.
- **What draws**: an image whose reference resolves to a vault image file or an http(s) URL, and an icon whose name `resolveLucideIconName()` accepts. Anything else renders its text exactly as it did before values were drawn, in the generic branch's `div.text-wrapper` or as the list item's text.
- **Markdown image embeds stay links**: an external `![](url)` in a value carries no marker and draws nothing. `renderTextWithLinks()` hands it to `renderLink()`, which renders the same `a.external-link` a Markdown link to its URL gets, captioned with the embed's caption or, when that is empty, the URL — so in a list it takes separators, not the picture gap. An internal `![](path)` stays a `span.internal-embed` with its caption as text.
- **Inert img**: the img carries `alt=""`, `draggable="false"` and `pointer-events: none`, so a press lands on the row and opens the note, and a long press lifts the card. It is built outside any `.dynamic-views-image-embed`, so no image viewer trigger is wired.
- **A picture-only row keeps its content**: the inline branch returns before the closing check that removes a `.property-value` whose `textContent` is blank, and a list returns before it too. That check keeps a value holding a link, so the empty link `[[note|]]` draws keeps the row's height, as in Bases Cards.
- **Html value**: cleaned before the sanitizer (`cleanHtml()` removes scripts, frames, media players, form controls and other dropped elements, so nothing downloads), links and summaries taken out of the Tab order, `app.fixFileLinks()` pointing vault images at their files. The row's `.property-value` gains `has-html-value`, which holds it to one line, and the stylesheet flattens blocks, tables and headings inline. Its links keep the sanitizer's `target="_blank"` and get no row link styling or drag wiring, as in Obsidian's table.
- **Picture gap**: an item that drew a picture — an `image()` or `icon()` value — carries no `span.list-separator` on either side, whether its neighbor is a picture or text; the earlier item's wrapper span of each such pair gets `list-entry-picture-gap`, a trailing `var(--size-2-2)` margin. A separator stays only between two text items, an `html()` item counting as text, so a formula that wants punctuation beside a picture puts it in the list as a text item. An image that later fails and becomes text keeps the gap.
- **Sized to the row**: both are exactly the property box tall (`$property-value-height` in `_properties.scss`), never growing the row. See [image-loading.md](image-loading.md#property-images) for loading, failure and release.

**Checkbox note**: A boolean value draws as `input.metadata-input-checkbox`, in rows and the subtitle alike. Only a note property's checkbox writes back: a click sets the key in the note's properties through `processFrontMatter()` (see [write-path-safety.md](write-path-safety.md)). A formula or file property has no key there, so its checkbox is read-only, built as native Bases draws a Boolean value — `disabled="true"`, with no listener.

- **The attribute value matters**: Obsidian's `app.css` matches `input[type=checkbox][disabled=true]` to give it `pointer-events: none`, so a click falls through to `.property-value` and the card, as on any other property text. A bare `disabled` attribute misses that rule.
- **Same look**: `app.css` draws no disabled state for a checkbox, so a read-only one shows the same border, fill and check as an editable one, without its hover border.

**Subtitles use the same renderer**: `.card-subtitle` is filled by `renderPropertyContent` with property names forced to `hide`, so it hosts the same subtree as an unpaired property row — including `span.list-wrapper` for list values and `span.date-wrapper` for date values. Tag properties are the one difference: a subtitle tag list renders through that same `span.list-wrapper` structure — `span.list-item` per tag, `span.list-separator` between them, from `resolveListSeparator()` — rather than through `.tags-wrapper`/`a.tag`. The items are plain text, not anchors, so a subtitle tag carries no click-to-search, drag, link cursor or hover styling, and it takes the subtitle's own color, font and weight. In multi-line mode a list subtitle wraps to the line limit — `.list-wrapper` is set back to `white-space: normal`, since `.property-value` keeps the rows' `nowrap` — and is held to one line in one-line mode. A plain-text subtitle is split at its first line break (`renderSubtitleText`): everything from the break on goes in `span.subtitle-more-lines`, and the `.text-wrapper` takes `.has-more-lines`, so one-line mode hides the rest and shows an ellipsis after the first line, as a one-line title does. `renderPropertyContent`'s `role` argument selects this branch for `'subtitle'`; property-row tags keep the interactive `a.tag` anchors, and Show tag hash applies to them only — see [styles/_tags.scss](../../styles/_tags.scss). The title and text preview show a list as one line of plain text, its items joined by the List separator property rows print (`resolveListSeparator()` in [render-utils.ts](../../src/core/render-utils.ts)), so a tag property reads `#alpha #beta` with the default separator: neither strips the hash nor renders anchors.

## Structural content classes

Classes that replace `:has()` selectors (see AGENTS.md constraint). All of them are derived from the card's current DOM by `syncStructuralClasses()` in [shared-renderer.ts](../../src/bases/shared-renderer.ts), which runs at render time and again at the end of every `updateCardContent()` — so they re-derive on in-place updates too, not only on a full render. Every toggle is `classList.toggle(name, condition)`, making the function idempotent and able to clear a class as readily as set it.

Both backends use the shared `VISIBLE_BODY_SELECTOR` module-level constant:

```
.card-properties-top, .card-properties-bottom, .card-previews:not(.thumbnail-placeholder-only)
```

| Class | Element | Selector | CSS effect |
|---|---|---|---|
| `has-url-icon` | `.card` | `URL_ICON_SELECTOR` (`.card-url-button`) exists | Gates the URL clearance rules and the over-image glyph selectors in [_url-button.scss](../../styles/card/_url-button.scss) |
| `has-card-content` | `.card` | `VISIBLE_BODY_SELECTOR` on card descendants | With `has-title-block` and `has-promoted-markers`, marks a cover-only card: the cover-only padding reset ([_cover.scss](../../styles/card/_cover.scss)), Grid's slider ratio for an unknown cover ([_grid-view.scss](../../styles/_grid-view.scss)), and the URL button's over-cover look |
| `has-body-content` | `.card-body`, `.card-lead` | `VISIBLE_BODY_SELECTOR` on that container's descendants | Without it, the container is `display: none` (collapses to avoid a gap from `card-content` flex layout) |
| `has-properties-bottom` | `.card` | `.card-body > .card-properties-bottom` exists | Grid's cover-top bottom-row alignment (`margin-top: auto`). The body's only: a lead's bottom rows sit above the title |
| `has-title-block` | `.card` | `.card-title-block` exists | A title, a subtitle or a Top marker row: keeps the cover-only padding reset and the URL button's over-cover look off the card |
| `has-title` | `.card` | `.card-title` exists | The Top marker row's block-end padding on a titleless card (`.card:not(.has-title) .card-title-markers`) — the row's neighbor below is then the body, not the title, so a marker-only card sets `has-title-block` without it |
| `has-promoted-markers` | `.card` | `.card-title-markers` exists | The Left gutter arms, and a Left glyph's card keeping its cover-only padding |
| `url-clear` | the title area, a Top marker row above a lead, a row, or a text wrapper | First visible element of a card with a URL button (below) | Reserves room beside the button |
| `url-clear-pair` | `.property-pair` | Same, when it is a pair | Reserves room inside the field beside the button |
| `url-previews-first`, `url-previews-thumb` | `.card` | Same, when it is a `.card-previews`; `-thumb` when the previews' host holds a `.card-thumbnail` | Zero or keep the text wrapper's reserve by thumbnail position and `thumbnail-stack`; over an unstacked right thumbnail, the over-image glyph |

`has-url-icon` is derived from the DOM rather than from `CardData.hasValidUrl`, so it tracks the icon `updateUrlButton()` adds and removes in place.

`VISIBLE_BODY_SELECTOR` excludes `.card-previews.thumbnail-placeholder-only` — a previews container with only a thumbnail placeholder, which CSS always hides (`.card-previews.thumbnail-placeholder-only { display: none }` in `_previews.scss`): thumbnail placeholders never show.

**URL clearance marks**: `syncUrlClearanceMarks()` clears the four marks, then, when the card has a URL button, marks the first in DOM order of a Top marker row hung above a lead (`.card-content`'s first child; a Left row comes after the body and sits out of flow, so it is never marked), the title area, the first row or pair of the first property container in a `.card-lead` or `.card-body` with `has-body-content`, and a `.card-previews` that is not `thumbnail-placeholder-only`. A previews box marks the card (`url-previews-first`, plus `url-previews-thumb`) and its text wrapper (`url-clear`). The marks read structure only, never layout or a layout class: the stylesheet decides what each reserves from the classes it already reads (`compact-mode`, `thumbnail-stack`), so the five `compact-mode` writers, which re-render nothing, need no resync. Marking one element rather than whole containers by selector keeps a hidden placeholder, a title under a lead and a stacked thumbnail out of the reserve. When the poster clip hides the lead, the stylesheet gives the title area the reserve the lead's marked row held, unless a Top row above the lead holds the mark (`.card-lead.poster-clip-hidden:first-child + .card-title-area`). The marks change only with structure, which every `syncStructuralClasses()` call site and both views' `updatePropertyOrder()` (through `resyncCardStructure()`) cover.

For the full interaction gating architecture (pointer type filtering, `canHover`, touch press feedback), see [hover-and-touch.md](../patterns/hover-and-touch.md).

## Spacing

`.card-content`, `.card-body` and `.card-lead` use gaps declared in [styles/card/_core.scss](../../styles/card/_core.scss):

- `.card-content` (Top marker row above a lead↔lead↔header↔body): `gap: var(--size-2-3)`
- `.card-body` and `.card-lead` (propsTop↔previews↔propsBottom): `gap: var(--size-4-2)`
- `.card-properties` (between property rows): `gap: var(--size-4-2)`, or `var(--size-4-3)` when `.names-above` is present

Key behaviors:

- **`margin-top: auto`**: Works with gap — gap provides the minimum, auto absorbs remaining space. Used on `.card-properties-bottom` in Grid (fixed-height cards) to push it to the bottom. The lead takes no flex-grow and no `min-height`, so its own bottom rows have no slack to spend and stay right above the title.
- **`display: none` children**: Gap automatically skips them — no compensation rules needed for hidden placeholders.
- **No owl selectors**: The previous `> * + *:not(:empty)` approach required 7+ scattered padding/margin compensation rules across [_grid-view.scss](../../styles/_grid-view.scss), [_masonry-view.scss](../../styles/_masonry-view.scss), and [_cover-elements.scss](../../styles/card/_cover-elements.scss). Gap eliminated all of them.

