---
title: Card DOM structure
description: Card DOM hierarchy, class names, and property rows for Grid and Masonry views.
author: 🤖 Generated with Claude Code
updated: 2026-08-24
---
# Card DOM structure

Internal DOM hierarchy of cards in Grid and Masonry views.

## Rendering model

| Aspect | Implementation |
| --- | --- |
| **Method** | Imperative DOM (`createDiv`, `createEl`) via [shared-renderer.ts](../../src/bases/shared-renderer.ts) |
| **Container** | Cards appended directly to view-managed container |
| **Cleanup** | `AbortController` per card + class-level arrays |

## Card hierarchy

Both backends produce the same DOM structure with minor element-type differences noted below.

```
div.card                                    ← data-path="{path}"
│ [format classes: image-format-{cover|thumbnail|poster|backdrop}]
│ [position classes: card-cover-{top|bottom|left|right}, card-thumbnail-{position}]
│ [structural: has-card-content, has-title-area, has-title, has-title-block, has-url-icon, has-properties-bottom,
│              has-poster, has-backdrop, has-cover, has-cover-placeholder,
│              has-cover-wrapper-placeholder, has-image-icon, has-image-emoji]
│ [state: clickable-card, compact-mode, thumbnail-stack]
│ [transient: interact, poster-hover-active, poster-revealed]
│
├─ div.card-cover-wrapper                   ← cover format, position=top|left (before .card-content)
│   ├─ div.card-cover                       ← single image
│   │   └─ div.dynamic-views-image-embed → img
│   ├─ div.card-cover.image-color            ← image property held a CSS colour
│   ├─ div.card-cover.image-icon → svg       ← image property named a Lucide icon
│   ├─ div.card-cover.image-emoji            ← image property held an emoji
│   │   └─ span.dynamic-views-image-emoji    ← query container (abspos, inset: 0)
│   │       └─ span                          ← the emoji; font-size: 55cqmin
│   ├─ div.card-cover.multi-image           ← Scrub mode, ≥2 images (default; see `image-navigation.md`)
│   │   ├─ div.dynamic-views-image-embed
│   │   │   ├─ img.slideshow-img.slideshow-img-current
│   │   │   └─ img.slideshow-img.slideshow-img-next
│   │   └─ div.slideshow-icon               ← Lucide icon; omitted when "Hide icon" is on
│   ├─ div.card-cover.card-cover-slideshow  ← Slide mode, ≥2 images
│   │   ├─ div.dynamic-views-image-embed
│   │   │   ├─ img.slideshow-img.slideshow-img-current
│   │   │   └─ img.slideshow-img.slideshow-img-next
│   │   ├─ div.slideshow-icon               ← Lucide icon
│   │   ├─ div.slideshow-nav-left           ← setIcon('lucide-chevron-left')
│   │   └─ div.slideshow-nav-right          ← setIcon('lucide-chevron-right')
│   └─ div.card-cover-placeholder           ← no image fallback
│
├─ div.card-poster → img                    ← poster format (absolute, fills card)
│   └─ div.poster-gradient                  ← fade veil; built for image, colour and icon alike
├─ div.card-backdrop → img                  ← backdrop format (absolute, fills card)
│  [.image-color on either: flat colour fill, no img]
│  [.image-icon on either: centred svg, no img]
│  [.image-emoji on either: centred two-span emoji, no img]
│
├─ div.card-content                          ← poster format: scroll container (overflow-y: auto)
│   ├─ div.card-title-area                      ← present when title, subtitle, promoted markers, or URL button exist
│   │   ├─ div.card-title-block
│   │   │   ├─ div.card-title-markers       ← promoted glyph row, `iconPosition: top` only; first child of the block
│   │   │   │                                  (Left/Right hang it off .card-content, or off .card-body on a
│   │   │   │                                   titleless card; Bottom off .card-content, last child)
│   │   │   ├─ div.card-title               ← tabIndex=-1
│   │   │   │   ├─ [openOnTitle on]:
│   │   │   │   │   └─ a.internal-link.card-title-text ← clickable link; tabIndex=-1
│   │   │   │   │       ├─ span.card-title-icon     ← file-type icon (Icon mode), or [.is-custom] the Icon property's icon
│   │   │   │   │       ├─ span.card-title-emoji    ← the Icon property's emoji; replaces .card-title-icon
│   │   │   │   │       ├─ span.card-title-ext      ← format badge (Flair mode); data-ext="{ext}"
│   │   │   │   │       ├─ (text: title)
│   │   │   │   │       └─ span.card-title-ext-suffix   ← ".ext" (Extension mode)
│   │   │   │   ├─ [openOnTitle off]:
│   │   │   │   │   └─ span.card-title-text
│   │   │   │   │       ├─ span.card-title-icon | span.card-title-emoji
│   │   │   │   │       ├─ span.card-title-ext
│   │   │   │   │       ├─ (text: title)
│   │   │   │   │       └─ span.card-title-ext-suffix
│   │   │   │   ├─ (text: " ")           ← subtitlePosition: inline ONLY; collapsible gap + wrap opportunity
│   │   │   │   └─ div.card-subtitle        ← subtitlePosition: inline ONLY
│   │   │   └─ div.card-subtitle            ← subtitlePosition: above | below
│   │   └─ a.card-title-url-icon            ← .text-icon-button.svg-icon; URL button; href, aria-label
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
└─ div.card-cover-wrapper                   ← cover format, position=bottom|right (after .card-content)
```

**Title icon note**: `.card-title-icon` hosts two different icons. Without an `iconProperty` it carries the file-type icon, shown only when the File type indicator style setting is on `Icon`. With one, the resolved Lucide icon **replaces** it — never sits beside it — and the span gains `.is-custom`, which shows it regardless of that style setting. The id is resolved by `resolveLucideIconName()` ([icon-name.ts](../../src/utils/icon-name.ts)) and carried on `CardData.icon`; a value naming no registered icon leaves no span at all, since an empty one still carries its margin.

**Title emoji note**: An `iconProperty` holding an emoji builds `.card-title-emoji` **instead of** `.card-title-icon`, and suppresses the file-type icon along with it — the whole icon chain is gated on `CardData.emoji` being absent, so a non-Markdown file with an emoji shows one marker, not two. A distinct class rather than a modifier: `.card-title-icon` carries `float: inline-start`, `margin-right` and svg sizing, none of which apply to text, and unsetting four properties would be a specificity fight. `.card-title-emoji` has no rules at all — it inherits the title's font, size and line height, which is the entire requirement. The span holds the emoji plus one trailing space; the space lives **inside** it because `updateTitleText` overwrites the first direct text-node child of `.card-title-text`. Two consequences follow from not floating, both accepted as what a typed emoji does: a long unbreakable title token still strands the emoji on its own line (the #418 mechanism the Lucide arm escapes by floating), and under Flair the floated extension badge renders to the left of the emoji whatever the DOM order.

**Promoted marker note**: A card can move its leading glyph out of the title line and into a `div.card-title-markers`. Two ways in, both answered by `resolvePromotedMarkers()`: a card that renders no title has only one place the glyph can go, and any `iconPosition` other than `title` moves it there even when a title is present. `.card-title-markers` is itself a row flex, which makes the markers' `float: inline-start` inert without an override.

Where the row hangs is `ensureMarkerRow()`'s decision, and the four promoting positions differ:

| `iconPosition` | Parent | In flow? |
| --- | --- | --- |
| `top` | `.card-title-block`, first child | Yes — the block's column flex stacks row, title, subtitle, and the three **coexist** |
| `bottom` | `.card-content`, last child | Yes |
| `left`, `right` | `.card-content`, or `.card-body` on a titleless card whose body has visible content | No — absolutely positioned into the gutter |

The `left`/`right` parent is chosen by `resolveMarkerHost()` and is the box whose padding box starts where the card's **first text** does, because the row is pinned one cap clamp below that top and nothing else. `.card-content` answers for a card with a title, whose title area is its first child and shares its top. `.card-body` answers when there is none: a title area holding only the URL button is 20px of header the content box's top no longer describes, and a row left on `.card-content` floats that far above the first text. Neither the title area nor the title block can host — the area is the containing block a cover card's absolutely positioned URL button resolves against, and the block sits inside the area, which poster clips. `syncStructuralClasses()` marks the chosen parent `marker-host`, which is what carries the glyph's height reservation.

Only the **glyph** promotes. `appendTitleMarkers()` takes an `includeGlyph` flag, so the row gets `.card-title-emoji` or `.card-title-icon[.is-custom]` and no badge, while the title keeps its `.card-title-ext` badge and no glyph — exactly one container holds the glyph at a time, in the render path and in `updateTitleIcon()` alike. A text badge annotating a filename reads as debris on a row of its own, and a titleless card has no filename for it to annotate.

The elements are the **same ones** the title carries, so the three File type indicator modes gate them through the rules they already have, and only the Lucide glyph and the emoji are enlarged to `--icon-xl`. The row is built only when a marker will actually show: `resolvePromotedMarkers()` reads the File type indicator mode, because a file-type glyph shows only in `Icon`, and an all-hidden header would be a phantom gap that also suppresses the cover-only padding reset. An Icon property value shows in every mode and is never gated. A marker-only card sets `has-title-block` but not `has-title`; a card whose glyph sits above a real title sets both.

**Subtitle placement note**: `.card-subtitle` has **two** possible parents, decided by `subtitlePosition`. `above` and `below` leave it a sibling of `.card-title` inside `.card-title-block` and differ only by flex `order`. `inline` moves it **inside** `.card-title`, after `.card-title-text` and separated from it by a single space text node, so the two share one inline formatting context. After that element and never inside it: `.card-title-text` **is** the `<a>` under open-on-title, so a subtitle within it would inherit the link's hover fade, click target and drag handle. The class stays `.card-subtitle` in every position and `renderSubtitleContent()` emits the same subtree, so every colour, font and tag rule keyed on it still applies; only the parent changes.

Under `inline` both boxes start **atomic and independently clamped**. Each is a `-webkit-inline-box` — inline-level and a block container at once — so `titleLines` clamps `.card-title-text` and `subtitleLines` clamps `.card-subtitle`, each counting only its own line boxes. `.card-title` drops its `max-height` here: a cap on the pair could not attribute lines to either box, and would clip a subtitle that has moved to the line below. The subtitle's three wrappers (`.property-content-wrapper`, `.property-content`, `.text-wrapper`) go to `display: contents` in this mode — each otherwise establishes its own formatting context, whose lines an ancestor clamp cannot count.

The space text node is load-bearing three times over: it renders as the gap between the boxes on a shared line, it collapses away at a line end so a dropped subtitle sits flush left, and it is the soft-wrap opportunity that lets the subtitle move to its own line without dragging the title's last word with it. It is a child of `.card-title`, not of `.card-title-text`, so `updateTitleText()` — which rewrites the first text node of the latter — never touches it. `rerenderSubtitle()` adds and removes it alongside the subtitle.

**Ragged continuation** lifts the atomic arm's main cost. A subtitle that does not fit the title's last line whole would otherwise drop to the next line entire, and a **wrapped** title would always send it there, because a wrapping inline-block's shrink-to-fit width resolves to the full container and leaves no line end to sit at. `core/subtitle-continuation.ts` measures the title's last visible line end and, when the first word of the subtitle fits after it, adds `subtitle-continued` to `.card-subtitle` with a `--dynamic-views-subtitle-indent`. The CSS arm then swaps the box to a block-level `-webkit-box`, pulls it up by `-1lh` and indents its first line — so the subtitle begins on the title's last line and wraps below it, still under its own clamp.

The class is written **only** after a successful measurement, so an unmeasured card renders exactly as the atomic arm does. A **truncated** title is excluded by design: Blink paints the clamp ellipsis after the last range rect, so an indent computed from that rect would land the subtitle on the "…".

`core/poster.ts` treats an inline subtitle as an ordinary clip target in either state — its rect is real and it reads `--dynamic-views-subtitle-lines` — and measures the title clip against `.card-title-text` rather than `.card-title`, which in this mode also boxes the subtitle.

**Image marker note**: When the image property resolves to something other than a path, the surface element — `.card-cover`, `.card-thumbnail`, `.card-poster` or `.card-backdrop` — carries one extra class instead of an embed. `.image-color` paints `--dynamic-views-image-color` as a flat fill; `.image-icon` holds a `setIcon()` SVG sized and centred against the same box; `.image-emoji` holds the two-span emoji structure below. None of them builds a `div.dynamic-views-image-embed`, an `img`, a multi-image corner icon or a viewer trigger, so every img-scoped affordance is inert by construction rather than by suppression. The card also gains `has-image-icon` or `has-image-emoji`: the forced-tint text overrides in [_poster.scss](../../styles/card/_poster.scss) and [_backdrop.scss](../../styles/card/_backdrop.scss) key on the card class alone, and neither surface is a tinted image, so they need a card-level class to exclude — `:has()` is barred on card-quantity selectors. See [_image-color.scss](../../styles/card/_image-color.scss).

**Image emoji note**: The emoji surface holds **two** elements, and that is measured rather than stylistic. `container-type: size` on the surface itself resolves `cqmin` to `0px`, because `.card-cover` is padding-driven (`height: 0` plus `padding-top`) and its content box has no height. An absolutely positioned `inset: 0` child does get the full box — 68px on a cover measured at 67.67px padding-top — so that child is the query container and its own child carries `font-size: 55cqmin`. The icon arm needs only one element because an SVG sizes on `width`/`height` percentages instead. The emoji arm declares no `color`: the detector normalises to emoji presentation, where CSS `color` is inert, and the `--dynamic-views-image-icon-color` rule selects `.image-icon svg`, which this arm has neither of.

**Poster format note**: In poster format, `.card-content` is the scroll container (not `.card-body`). Both `.card-title-area` and `.card-body` are direct children of `.card-content` and scroll together when content overflows.

**Image viewer note**: Opening a `.dynamic-views-image-embed` deep-clones it out of the card and mounts the copy on `body` or on the `.workspace-leaf`. The copy grows three children the card's own embed never has — `.dynamic-views-viewer-backdrop`, `.dynamic-views-viewer-titlebar` and `.dynamic-views-viewer-close` — so a search that finds those class names has left the card DOM. See [image-viewer.md](image-viewer.md).

## Property rows

> For the full measurement pipeline, pairing logic, width allocation, and alignment modes, see [property-layout.md](property-layout.md).

Inside `.card-properties-top` or `.card-properties-bottom`:

```
[Unpaired]:
div.property.property-{N}
  ├─ div.property-name                      ← above mode
  ├─ span.property-name-inline              ← inline mode
  └─ div.property-content-wrapper           ← scrollable; tabIndex=-1
      └─ div.property-content
          ├─ span.empty-value-marker
          ├─ span.timestamp-icon + text     ← timestamp properties
          ├─ div.tags-wrapper → a.tag (×N)  ← tag properties
          ├─ div.path-wrapper               ← file.path / file.folder
          │   └─ span.path-segment-wrapper (×N)
          │       ├─ span.path-segment.{folder|filename}-segment
          │       └─ span.path-separator
          ├─ span.list-wrapper              ← array properties
          │   └─ span → span.list-item + span.list-separator (×N)
          ├─ input.metadata-input-checkbox  ← checkbox properties
          └─ span (text + links)            ← generic properties

[Paired]:
div.property-pair.property-pair-{N}
  ├─ div.property.property-{N}.pair-left
  └─ div.property.property-{N+1}.pair-right
```

**Subtitles use the same renderer**: `.card-subtitle` is filled by `renderPropertyContent` with property names forced to `hide`, so it hosts the same subtree as an unpaired property row — including `span.list-wrapper` for list values, `span.date-wrapper` for date values, and styled `a.tag` pills for tag properties. Tag pills in the subtitle take their chrome (border, radius, padding, background) from the Tags style settings but every typographic trait from Subtitle; see [styles/_tags.scss](../../styles/_tags.scss).

## Structural content classes

Classes that replace `:has()` selectors (see AGENTS.md constraint). All of them are derived from the card's current DOM by `syncStructuralClasses()` in [shared-renderer.ts](../../src/bases/shared-renderer.ts), which runs at render time and again at the end of every `updateCardContent()` — so they re-derive on in-place updates too, not only on a full render. Every toggle is `classList.toggle(name, condition)`, making the function idempotent and able to clear a class as readily as set it.

Both backends use the shared `VISIBLE_BODY_SELECTOR` module-level constant:

```
.card-properties-top, .card-properties-bottom, .card-previews:not(.thumbnail-placeholder-only)
```

| Class | Element | Selector | CSS effect |
|---|---|---|---|
| `has-title-area` | `.card` | `.card-title-area` exists | Prevents cover-only padding reset from zeroing padding on title-only cards |
| `has-url-icon` | `.card` | `URL_ICON_SELECTOR` (`.card-title-url-icon`) exists | Gates the poster header's `padding-block-end` strip (and the card/body rules that hand the 4px back), which contain the icon's hover halo where it bleeds past the header |
| `has-card-content` | `.card` | `VISIBLE_BODY_SELECTOR` on card descendants | Drives title divider border and cover-only padding resets |
| `has-body-content` | `.card-body` | `VISIBLE_BODY_SELECTOR` on body children | Without it, `card-body` is `display: none` (collapses to avoid gap from `card-content` flex layout) |
| `has-properties-bottom` | `.card` | `.card-properties-bottom` exists | Gates rules that need to know a bottom property row is present |
| `has-title-block` | `.card` | `.card-title-block` exists | Gates the URL button's cover overlay; distinguishes a button-only header from one carrying text or promoted markers |
| `has-title` | `.card` | `.card-title` exists | Gates all four title divider rules — the divider must follow the title element, not the block, so a marker-only card draws no line while a promoted glyph above a real title still draws one |

`has-url-icon` is derived from the DOM rather than from `CardData.hasValidUrl`: the class must track the icon, and a valid URL on a card with no `.card-content` renders no icon at all.

Both exclude `.card-previews.thumbnail-placeholder-only` — a previews container with only a thumbnail placeholder, hidden by CSS when the "Show thumbnail placeholder" style setting is off. The CSS rule scoping (`body:not(.dynamic-views-show-thumbnail-placeholder)`) ensures `card-body` is never hidden when placeholders are visible.

For the full interaction gating architecture (pointer type filtering, `canHover`, touch press feedback), see [hover-and-touch.md](../patterns/hover-and-touch.md).

## Spacing

`.card-content` and `.card-body` use separate gaps declared in [styles/card/_core.scss](../../styles/card/_core.scss):

- `.card-content` (header↔body): `gap: var(--size-2-3)`
- `.card-body` (propsTop↔previews↔propsBottom): `gap: var(--size-4-2)`
- `.card-properties` (between property rows): `gap: var(--size-4-2)`, or `var(--size-4-3)` when `.names-above` is present

Key behaviors:

- **`margin-top: auto`**: Works with gap — gap provides the minimum, auto absorbs remaining space. Used on `.card-properties-bottom` in Grid (fixed-height cards) to push it to the bottom.
- **`display: none` children**: Gap automatically skips them — no compensation rules needed for hidden placeholders.
- **No owl selectors**: The previous `> * + *:not(:empty)` approach required 7+ scattered padding/margin compensation rules across [_grid-view.scss](../../styles/_grid-view.scss), [_masonry-view.scss](../../styles/_masonry-view.scss), and [_cover-elements.scss](../../styles/card/_cover-elements.scss). Gap eliminated all of them.

