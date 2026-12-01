---
title: SCSS organization
description: SCSS partial structure, loading order rationale, dependency relationships, and file categories — documents the stylesheet architecture and why partials are organized as they are.
author: 🤖 Generated with Claude Code
updated: 2026-12-01
---
# SCSS organization

The plugin's styles are authored as SCSS partials compiled via Dart Sass (`npm run css`) into a single `styles.css` output. The entry point is [main.scss](../../styles/main.scss), which loads 30 partials in a strict order. A handful of partials also `@use` each other for shared Sass values and mixins — see [Sass module dependency](#sass-module-dependency) — but every other inter-file dependency is CSS cascade-based, meaning a partial's rules must appear after the rules it overrides or the variables it consumes.

## Import order

[main.scss](../../styles/main.scss) groups imports into eight categories. The order is intentional — each group builds on what the previous groups established.

```
 1. Foundation                 _variables, _focus, _container
 2. View layout                _grid-masonry-shared, _full-screen, _grid-view
 3. Overlays                   _image-viewer
 4. Card internals             card/_core, card/_border-colors, card/_previews,
                               card/_title-area, card/_url-button
 5. Image formats              card/_cover, card/_cover-elements, card/_cover-placeholders,
                               card/_cover-side, card/_image, card/_backdrop,
                               card/_poster, card/_image-color, card/_multi-image
 6. Data display               _properties, _property-colors, _tags, _hover-and-touch,
                               _text-selection, _scroll-gradient
 7. View types                  _masonry-view
 8. Overrides                  _compact, _utilities
```

### Why this sequence matters

1. **`_variables` must precede all consumers.** It declares ~78 plugin-namespaced CSS variable wrappers on `body` (e.g., `--dynamic-views-text-normal: var(--text-normal, #222222)`) plus a handful of plugin-owned tokens (separator spacing, card shadow reach and the like). Nearly every other partial references these wrappers. See [css-variable-wrapping.md](../patterns/css-variable-wrapping.md) for the wrapping pattern.

2. **`_focus` and `_container` establish core element rules.** `_focus` normalizes focus rings and box-shadow resets. `_container` sets the `.dynamic-views` width system, embed padding, phone bottom spacing, and full-screen scroll range.

3. **View layout before card internals.** `_grid-masonry-shared` sets `container-type: inline-size` on `.bases-view` (enabling container queries used by `_compact`) and declares shared group/heading styles. `_grid-view` defines CSS Grid column layout, spacing, and subgrid. These structural rules must exist before card-level rules can position within them.

4. **Card internals before image formats.** `_core` establishes card structure (flexbox, padding, backgrounds, borders, animations). `_cover` and its siblings layer format-specific rules on top — they override `_core` values for cover positioning, aspect ratios, and placeholders.

5. **Image formats are ordered by dependency.** `_cover` defines the flexbox system and wrapper positioning. `_cover-elements` adds hover zoom and border. `_cover-placeholders` and `_cover-side` handle Grid-specific placeholder visibility and side layout adjustments. `_image` provides shared styles across all formats. `_backdrop` and `_poster` are self-contained full-bleed formats that build on `_core` card rules. `_multi-image` adds the frame step animation layers, Slide nav arrows and the multi-image icon on top of cover elements.

6. **Data display after card structure.** Properties, tags, and interaction styles reference card dimensions and wrapper variables. `_property-colors` uses a Sass mixin to generate color preset rules for labels, text, subtitles, and titles — it depends on the `.card` and `.card-properties` selectors established earlier.

7. **View types specialize layout.** `_masonry-view` overrides Grid-oriented defaults with masonry-specific rules (absolute positioning, `overflow: clip`).

8. **Overrides are last.** `_compact` uses `@container` queries (requiring `container-type` from step 3) to override card layout at narrow widths. `_utilities` provides one-off utility classes and programmatic state classes that may override rules from any earlier partial.

## File categories

### Foundation (`_variables`, `_focus`, `_container`)

Plugin-wide CSS custom property declarations, focus ring normalization, and the `.dynamic-views` container sizing system. These partials define the vocabulary that all other partials consume.

### View layout (`_grid-masonry-shared`, `_full-screen`, `_grid-view`)

Structural rules for view containers: container queries, view padding, group headings, phone full-screen bar hide/show, and CSS Grid column layout. `_grid-masonry-shared` handles rules common to both Grid and Masonry. `_grid-view` is Grid-specific. Masonry-specific overrides live in `_masonry-view` (loaded later in the override group).

### Overlays (`_image-viewer`)

The image viewer overlay — fixed-position, full-screen, appended to `body`. Loaded between view layout and card internals because it sits above the card layer but below Obsidian's notice layer.

### Card internals (`card/_core`, `card/_border-colors`, `card/_previews`, `card/_title-area`, `card/_url-button`)

Card container structure: flexbox layout, padding, backgrounds, borders, content spacing (the lead above the title included), thumbnail sizing, text preview truncation, and header layout. `card/_border-colors` holds the card border color presets, gated on the view container. These are format-agnostic — they apply to all cards regardless of image format.

`card/_url-button` carries everything that paints, positions or makes room for the URL button: its glyph, its pinned position on `.card`, and the reserve the card's first visible element takes beside it (the URL clearance marks), zeroed where the corner is on an image. The title area carries no URL layout: the button is a child of `.card`, so no title area exists for it, and the old icon strip and `.card-body` give-backs are gone. `card/_url-button` loads after `card/_title-area` to keep the two adjacent; none of its rules ties with a title-area rule on a property both set, so their order is not load-bearing.

### Image formats (`card/_cover*`, `card/_image`, `card/_backdrop`, `card/_poster`, `card/_image-color`, `card/_multi-image`)

Format-specific styling for the four image formats (cover, backdrop, poster, thumbnail). The cover subsystem is split across five files by concern: flexbox system (`_cover`), element styling and hover zoom (`_cover-elements`), placeholder/skeleton visibility (`_cover-placeholders`), side-cover Grid adjustments (`_cover-side`), and shared cross-format image rules (`_image`). `card/_image-color` handles the color-filled, icon-filled and text-filled image outcomes, and loads after `_poster` because its color-fill rule only ties with the poster background variants on specificity.

### Data display (`_properties`, `_property-colors`, `_tags`, `_hover-and-touch`, `_text-selection`, `_scroll-gradient`)

Property row layout, paired column measurement, color presets (generated via Sass mixin), tag styles (outline/fill/plaintext/theme), hover feedback, touch press states, text selectability, cursor rules, and horizontal/vertical gradient masks.

### View types (`_masonry-view`)

`_masonry-view` converts Grid-oriented card rules to masonry absolute positioning, container sizing, and `overflow: clip`. Loaded after data display so it can override card layout rules established in earlier groups.

### Overrides (`_compact`, `_utilities`)

Final rules that override or specialize earlier declarations. `_compact` applies narrow-pane breakpoints via `@container` queries. `_utilities` collects one-off utility classes, programmatic state classes, and embed overrides.

## Dependency relationships

### CSS custom properties (cascade dependency)

`_variables.scss` is the source of all `--dynamic-views-*` wrapper variables. 26 of 30 partials reference at least one wrapper variable — making `_variables` the most depended-on file. The four exceptions are `_hover-and-touch` and `_text-selection` (use only body classes, not CSS variables), `_compact` (uses container queries, not variables directly), and `_scroll-gradient` (uses only hardcoded values and body classes).

### Plugin-written body classes (runtime dependency)

Many partials contain selectors gated on `body.dynamic-views-*` classes. These are runtime dependencies — the CSS rules exist in the output regardless, but only activate when the corresponding body class is present. `display-styles.ts` is what writes these classes now, unconditionally reflecting the plugin's own settings tab (`plugin-settings.ts`) — they no longer depend on any third-party plugin at all.

### Sass module dependency

Several partials `@use` one another for shared Sass values and mixins, alongside the built-in `sass:list`/`sass:map`/`sass:string` modules `_property-colors.scss` imports for its `@mixin color-setting()` generator and card preset palette:

- `_color-presets.scss` — the shared `$preset-colors` list, plus the per-format dark-veil selectors (`$dark-veil-poster-fade`, `$dark-veil-poster-overlay`, `$dark-veil-backdrop`, together `$dark-veil-cards`) and their light-veil mirrors (`$light-veil-*`, together `$light-veil-cards`), `palette-color()`, a probed preset color of either theme with its stock value from `$stock-palette`, which the card preset palette in `_property-colors.scss` re-points veil cards with, and `scale-rung()`, a probed `--color-base-*` rung with its stock value from `$stock-scale` — is used by `_property-colors.scss`, `_grid-masonry-shared.scss`, `card/_core.scss`, `card/_border-colors.scss`, `card/_backdrop.scss` (`overlay-text-colors()` and the tint-dark and tint-light text arms) and `card/_poster.scss` (the tint-dark and tint-light text arms).
- `_selectors.scss` — the shared `plugin-view` mixin and `$bases-leaf` selector — is used by `_container.scss`, `_hover-and-touch.scss`, `_grid-masonry-shared.scss`, `_masonry-view.scss` and `card/_core.scss`.
- `card/_url-button-selectors.scss` — the shared URL button selector variables, marking the cards whose corner is on an image — is used by `card/_url-button.scss`.
- `card/_backdrop.scss` exports `@mixin overlay-text-colors()`, reused by `card/_poster.scss` for its own tint text colors.

`_color-presets.scss`, `_selectors.scss` and `card/_url-button-selectors.scss` emit no CSS of their own, so `@use`-ing them cannot disturb the cascade order `main.scss` establishes. `card/_backdrop.scss` does emit CSS, but `main.scss` already loads it before `card/_poster.scss`, so the `@use` inside `_poster.scss` pulls in the mixin only — the module's own CSS keeps the position `main.scss` gave it.

### Container query dependency

`_grid-masonry-shared` sets `container-type: inline-size` on `.bases-view`. `_compact` uses unnamed `@container` queries that resolve against this container. `_grid-view` also sets `container-type` on `.dynamic-views-grid .card` for subgrid column queries. These `@container` consumers must load after the `container-type` declarations.

## Cross-references

- [css-variable-wrapping.md](../patterns/css-variable-wrapping.md) — the `--dynamic-views-*` wrapper pattern, resolution gotcha, override sites, and default-class selector techniques (`:not()` exclusion, `:is()` over `[class*=]`).
- [scss-nesting-conventions.md](../patterns/scss-nesting-conventions.md) — when to nest under `.dynamic-views {}` vs. leave flat.
- [card-dom-structure.md](card-dom-structure.md) — the DOM hierarchy that SCSS selectors target.
