---
title: CSS variable wrapping
description: Plugin-namespaced CSS variable wrappers, variable catalog, JS-set variables, resolution semantics, and default-class selector techniques.
author: 🤖 Generated with Claude Code
updated: 2026-09-26
---
# CSS variable wrapping

All external Obsidian CSS variables are read through plugin-namespaced wrappers defined in [_variables.scss](../../styles/_variables.scss). ~78 wrappers follow the pattern:

```scss
body {
  --dynamic-views-text-normal: var(--text-normal, #222222);
}
```

Obsidian defines all CSS variables on `body` (`.theme-dark`/`.theme-light`), not `:root`. Wrappers live on `body` so `var()` references resolve against the correct element. Usage sites reference `var(--dynamic-views-text-normal)` instead of bare `var(--text-normal)`. This provides:

- **Consistent fallbacks**: Each external var has a single fallback value (Obsidian default light theme), declared once.
- **Namespace isolation**: Grepping `--dynamic-views-` shows all plugin-owned references. Bare external vars only appear in [_variables.scss](../../styles/_variables.scss) wrappers.

## Variable catalog

[_variables.scss](../../styles/_variables.scss) is the canonical catalog of all CSS custom properties the plugin defines on `body`. Variables fall into three categories.

### 1. Wrapped Obsidian variables

These mirror an Obsidian variable with a plugin-namespaced name and a hardcoded fallback (default light theme value). The fallback ensures the plugin works correctly if a custom theme removes the variable.

```scss
--dynamic-views-text-normal: var(--text-normal, #222222);
--dynamic-views-anim-duration-fast: var(--anim-duration-fast, 140ms);
--dynamic-views-radius-s: var(--radius-s, 4px);
```

Organized into groups: Typography, Border radius, Icons, Animation, Shadows, Layout, Colors, Backgrounds, Text, Links, Interactive.

### 2. Derived/computed variables

These do not wrap an Obsidian variable. They compute a value from other `--dynamic-views-*` variables using `calc()`, `clamp()`, `color-mix()`, or `hsl()`.

- **None on `body` today**: [_variables.scss](../../styles/_variables.scss) declares no derived variable. The last one, a custom tag colour composed from HSL components, was retired with the tag colour option.
- **Derived values live beside their consumers**: for example, the per-view text colours' custom values arrive as a whole colour string written inline on `.dynamic-views` by `applyColorSetting()`, so there is nothing to compose — the hover derivation is a `color-mix()` in `hover-color-vars` (`_property-colors.scss`), scoped to `.card` for the reason given under [Second-order case](#second-order-case-variables-derived-from-wrappers).

### 3. Plugin-owned variables (SCSS string values)

These define string tokens consumed via CSS `content:` or `counter-style` patterns, with no Obsidian counterpart.

- **None on `body` today**: the list separator and empty-value marker were the only examples. Both are now typed plugin settings (`listSeparator`, `emptyValueMarker`) read directly by JS (`resolveListSeparator()`/`resolveEmptyValueMarker()` in `shared-renderer.ts`) and written straight into the DOM as text content — no CSS variable involved.

## Exempt variables

Plugin-internal variables are NOT wrapped — they're defined by the plugin itself:

- Layout: `--card-bg`, `--field1-width`, `--field2-width`, `--cover-inner-radius`, `--cover-non-edge-radius`, `--side-cover-*`, `--masonry-height`, `--masonry-reposition-duration`
- Interaction: `--hover-scale-*`, `--cover-inset-*`
- Structure: `--card-border-*`, `--poster-inset`, `--backdrop-inset`, `--tag-text-color`

`--size-*` variables (Obsidian spacing tokens) are also exempt per [AGENTS.md](../../AGENTS.md) — they're used without fallbacks or wrappers.

## JS-set CSS variables

Some `--dynamic-views-*` variables are set at runtime from JavaScript rather than SCSS. These interact with SCSS-defined variables in two ways: container-scoped inline styles from view settings, and body-level reads for layout computation.

### `applyCssOnlySettings()` (per-view container)

Defined in `shared-renderer.ts`. Called on every `onDataUpdated()` callback, outside the render throttle, for instant slider feedback. Sets inline `style` properties on the `.dynamic-views-bases-container` element:

| Variable | Source | Notes |
|---|---|---|
| `--dynamic-views-text-preview-lines` | `config.get('textPreviewLines')` | Consumed by `-webkit-line-clamp` |
| `--dynamic-views-title-lines` | `config.get('titleLines')` | Also toggles `title-single-line` class |
| `--dynamic-views-subtitle-lines` | `config.get('subtitleLines')` | Consumed by `max-height`, not `-webkit-line-clamp` — see `card-dom-structure.md`. Also toggles `subtitle-scroll` class |
| `--dynamic-views-image-aspect-ratio` | `config.get('imageRatio')` | Consumed directly by the cover, poster, and thumbnail height calcs |
| `--dynamic-views-thumbnail-size` | `config.get('thumbnailSize')` | Set with `px` unit |

`applyViewContainerStyles()` (same file, called from the render pass rather than the CSS fast-path) sets one more container variable:

| Variable | Source | Notes |
|---|---|---|
| `--dynamic-views-card-spacing-desktop` / `-phone` | `settings.cardGap` / the fixed `PHONE_CARD_GAP` constant | Only the current platform's variable is written (`Platform.isPhone`). Feeds both the `gap` rules in `_grid-view.scss` and `getCardSpacing()`. Written only when the value changes, because each write must be followed by `clearCardSpacingCache()` |

These are per-view — each Bases leaf's container gets its own values. `textPreviewLines`, `imageRatio`, and `thumbnailSize` are in `CSS_ONLY_SETTINGS_KEYS` (excluded from the render hash — CSS-only changes skip full DOM rebuild). `titleLines` and `subtitleLines` are NOT in that set — they also trigger a full re-render because they toggle the `title-single-line` and `subtitle-scroll` classes, which affect card layout and, for the subtitle, which scroll gradients get wired up at render time. The function also toggles classes for `posterDisplayMode` (`poster-mode-fade`/`poster-mode-overlay`), `imageFit` (`image-fit-crop`/`image-fit-contain`) and `subtitlePosition` (`dynamic-views-subtitle-position-above`/`-below`), which are in `CSS_ONLY_SETTINGS_KEYS` despite being class toggles rather than CSS variables.

### `card-spacing.ts` (body/container-level read)

`getCardSpacing()` is the one remaining function that reads a `--dynamic-views-*` variable via `getComputedStyle()` for a JS layout calculation — it reads `--dynamic-views-card-spacing-desktop` or `--dynamic-views-card-spacing-phone`. The container element is authoritative: `applyViewContainerStyles()` writes the per-view gap setting (desktop and tablet) or the fixed `PHONE_CARD_GAP` constant (phone) there as an inline style, so the container read comes first and wins everywhere — including embeds, where the CSS `gap` rules also apply. Only when the container carries no value does it fall back to `--size-4-2` (inside `.internal-embed`) or to the `body`-level value.

The compact breakpoint, the date/time/datetime formats, the list separator and the empty-value marker are typed `DisplaySettings` fields read directly off `ResolvedSettings` — `settings.compactBreakpoint`, `format.dateFormat`/`timeFormat`/`datetimeFormat` (`render-utils.ts`), `resolveListSeparator()`/`resolveEmptyValueMarker()` (`shared-renderer.ts`) — never a CSS variable or a `getComputedStyle()` call.

`getCardSpacing()`'s own result is cached per container (`containerSpacingCache` in `card-spacing.ts`), cleared by `clearCardSpacingCache()` to avoid layout thrashing from repeated `getComputedStyle()` calls.

### Other JS-set variables (element-scoped)

A few variables are set on individual elements rather than the container:

- `--hover-scale-x`, `--hover-scale-y` — set per-card in `grid-view.ts` and `masonry-view.ts` for hover enlarge transforms. Written only where the enlarge rule can read them — skipped when the body carries `is-mobile` and for a base in a note (embedded or code block), both of which the rule is scoped out of (`cardReadsHoverScale` in `src/core/hover-and-touch.ts`).
- `--field1-width`, `--field2-width` — set per property-set in `property-measure.ts` for paired property column widths.

These are exempt from the wrapping convention because they are scoped to individual DOM elements, not inherited from `body`.

## When to wrap, use directly, or create new

| Scenario | Action |
|---|---|
| **Using an Obsidian theme variable** (e.g., `--text-muted`, `--color-red`) | Wrap it in `_variables.scss` with a `--dynamic-views-` prefix and fallback. Reference the wrapper in SCSS. |
| **Using `--size-*` spacing tokens** | Use directly — exempt from wrapping per AGENTS.md. |
| **Need a computed value from existing variables** | Add a derived variable in `_variables.scss` using `calc()`, `clamp()`, or `hsl()`. |
| **Adding a display setting** | Add the field to `DisplaySettings` (`types.ts`), its default in `DISPLAY_SETTINGS` (`constants.ts`), and — if the stylesheet needs it — an entry in `DISPLAY_STYLE_OUTPUTS` (`display-styles.ts`), which writes it as a body class or CSS variable. JS reads the typed field directly; it never reads the class or variable back. |
| **Adding a per-element layout value from JS** | Use a short, unprefixed name (e.g., `--field1-width`) set via `el.style.setProperty()`. No wrapper needed. |
| **Adding a string token consumed by CSS** | Define in `_variables.scss` as a plugin-owned variable. No current example — the list separator and empty-value marker are now typed settings read directly by JS instead. |

## Resolution gotcha: local overrides don't propagate

CSS spec §2.2: "The computed value of a custom property is the specified value with any `var()` functions substituted." Substitution happens at the element where the custom property is **defined**, not where it's consumed.

```scss
// Wrapper defined on body — var(--text-normal) resolves to #222222 HERE
body {
  --dynamic-views-text-normal: var(--text-normal, #222222);
}

// Local override on a card — does NOT affect --dynamic-views-text-normal
.card.image-format-poster {
  --text-normal: #fafafa;  // Only affects bare var(--text-normal) on this element
}
```

The wrapper `--dynamic-views-text-normal` was computed on `body` and the resolved value (`#222222` or whatever `--text-normal` is on `body`) is inherited down. The local `--text-normal: #fafafa` override on the card does NOT cause the wrapper to re-resolve.

### Fix: redefine wrappers at override sites

Wherever bare `--text-*` overrides are set (poster text, backdrop text), also set the `--dynamic-views-text-*` wrappers:

```scss
// Backdrop dark overlay — light text
.dynamic-views.tint-dark .card.image-format-backdrop.has-backdrop {
  --text-normal: #fafafa;
  --text-muted: #f5f5f5;
  --text-faint: color-mix(in srgb, #f5f5f5 60%, transparent);
  // Must also set wrappers — they won't pick up the bare overrides above
  --dynamic-views-text-normal: #fafafa;
  --dynamic-views-text-muted: #f5f5f5;
  --dynamic-views-text-faint: color-mix(in srgb, #f5f5f5 60%, transparent);
}
```

### Second-order case: variables derived from wrappers

Redefining the wrappers at the override site fixes anything that reads `var(--dynamic-views-text-*)` **at an element inside the card**. It does not fix a variable that was itself derived from a wrapper somewhere else.

A preset resolver declared on `body` computes its value on `body`, so it captures the theme's token and inherits that fixed color into every card — including cards whose palette was replaced:

```scss
// Declared on the container — resolves to the THEME's --dynamic-views-text-normal
.dynamic-views.dynamic-views-property-value-color-muted {
  --dynamic-views-property-value-color-hover-color: var(
    --dynamic-views-text-normal
  );
}
```

On a poster card the resting text is `#fafafa` (set at the card) but this hover color stays at the theme's near-black — the symptom is text that reads correctly until it is hovered, then jumps to the wrong end of the contrast range.

**Rule**: a variable whose value references a `--dynamic-views-text-*` wrapper, and which is consumed inside cards, must be declared at or below `.card` — not on `body` and not on `.dynamic-views`. The semantic and custom arms of `hover-color-vars` (`_property-colors.scss`) are scoped to `.dynamic-views… .card` for this reason.

Named-color presets are exempt: they resolve to literal palette colors that are card-independent by design, so they stay at the container. The same split already exists on the non-hover side — `color-setting` applies its semantic arm as a `color` declaration on the target element, which is why resting colors were never affected. It is also why moving the preset classes from `body` to the container changed nothing here: the container is above `.card` just as `body` was.

Tag colors show the correct shape from the other direction: `--tag-text-color` is declared on the property-row `.tag` itself, and every tag color, hover included, derives from it at the element. Subtitle tags render as plain list text instead and take the subtitle's own colors.

### Override sites

Six sites currently redefine both bare and wrapped variables:

- [_poster.scss](../../styles/card/_poster.scss) — fade mode (light text), overlay light-theme (dark text), overlay dark-theme (light text)
- [_backdrop.scss](../../styles/card/_backdrop.scss) — dark overlay (light text), light overlay (dark text)
- [_grid-masonry-shared.scss](../../styles/_grid-masonry-shared.scss) — `--bases-view-padding` on plugin view types (Obsidian sets this on `.workspace-leaf-content`, not `body`, so the `body`-level wrapper resolves to the fallback; the redefinition on `.bases-view[data-view-type]` provides the correct inherited value)

## Selector techniques for default-valued classes

`display-styles.ts` writes every display setting's class unconditionally: a `select`-kind setting always has exactly one of its option classes present on `body`, and a `toggle`-kind setting's class is present only when true — there is no longer a state where a whole group of classes is absent. Two selector techniques that predate this are still worth using on their own merits, independent of anything a class-writer does or does not guarantee.

### Inverted toggle: match the default by class absence

When a toggle's default is ON, name the class as a "disable" switch and gate its effect behind the class's absence rather than adding a class for the enabled state:

```scss
/* absence of the class = the image viewer is enabled (the default) */
body:not(.dynamic-views-image-viewer-disabled) .dynamic-views-image-embed.is-zoomed {
  /* enabled-state rules */
}
```

This keeps the common case free of any class at all — `dynamic-views-image-viewer-disabled` (`_image-viewer.scss`) is a current example, gating a large block of rules this way.

### Prefer `:is()` enumeration over `[class*=]`

`[class*='dynamic-views-{prefix}-']` is a substring attribute selector — the browser must re-evaluate every rule using `[class*=]` on an element whenever *any* class on it changes, which is unnecessary invalidation cost on `body`. When every preset class is known at authorship time, enumerate them with `:is()` instead:

```scss
/* Enumeration — invalidates only when one of these two specific classes changes */
body:is(
    .dynamic-views-trim-poster-bars-masonry,
    .dynamic-views-trim-poster-bars-none
  )
  .dynamic-views
  .dynamic-views-grid
  .card.image-format-poster {
  aspect-ratio: 1 / var(--dynamic-views-image-aspect-ratio);
}
```

`[class*=]` remains appropriate for an open-ended, user-extensible set of classes, or on a non-`body` element with infrequent class mutations.

## When adding a new wrapper

1. Define `--dynamic-views-foo: var(--foo, <default-theme-value>)` in [_variables.scss](../../styles/_variables.scss) `body` block.
2. Replace all bare `var(--foo)` references across SCSS with `var(--dynamic-views-foo)`.
3. If any SCSS rule locally overrides `--foo` (e.g., text color overrides on poster/backdrop), also set `--dynamic-views-foo` at that same site.
4. If a new variable is *derived* from `--dynamic-views-foo` and read inside cards, declare it at or below `.card` — see [Second-order case](#second-order-case-variables-derived-from-wrappers).
