---
title: CSS variable wrapping
description: Plugin-namespaced CSS variable wrappers, variable catalog, JS-set variables, resolution semantics, and default-class selector techniques.
author: 🤖 Generated with Claude Code
updated: 2026-12-01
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

- **None on `body` today**: [_variables.scss](../../styles/_variables.scss) declares no derived variable. The last one, a custom tag color composed from HSL components, was retired with the tag color option.
- **Derived values live beside their consumers**: for example, the per-view text colors' custom values arrive as a whole color string written inline on `.dynamic-views` by `applyColorSetting()`, so there is nothing to compose — the hover derivation is a `color-mix()` in `hover-color-vars` (`_property-colors.scss`), scoped to `.card` for the reason given under [Second-order case](#second-order-case-variables-derived-from-wrappers).

### 3. Plugin-owned variables (SCSS string values)

These define string tokens consumed via CSS `content:` or `counter-style` patterns, with no Obsidian counterpart.

- **None on `body` today**: the list separator and empty-value marker were the only examples. The separator is now a typed plugin setting (`listSeparator`) read directly by JS (`resolveListSeparator()` in `render-utils.ts`), and the marker a constant (`EMPTY_VALUE_MARKER` in `core/constants.ts`); both are written straight into the DOM as text content — no CSS variable involved.

## Exempt variables

Plugin-internal variables are NOT wrapped — they're defined by the plugin itself:

- Layout: `--card-bg`, `--cover-inner-radius`, `--cover-non-edge-radius`, `--side-cover-*`, `--masonry-height`, `--masonry-reposition-duration`
- Interaction: `--hover-scale-*`, `--cover-inset-*`
- Structure: `--card-border-*`, `--poster-inset`, `--backdrop-inset`, `--tag-text-color`

`--size-*` variables (Obsidian spacing tokens) are also exempt per [AGENTS.md](../../AGENTS.md) — they're used without fallbacks or wrappers.

## JS-set CSS variables

Some `--dynamic-views-*` variables are set at runtime from JavaScript rather than SCSS. These interact with SCSS-defined variables in three ways: container-scoped inline styles from view settings, body-level reads for layout computation, and body-level theme values the hidden theme probe publishes.

### `applyCssOnlySettings()` (per-view container)

Defined in `shared-renderer.ts`. Called on every `onDataUpdated()` callback, outside the render throttle, for instant slider feedback. Sets inline `style` properties on the `.dynamic-views-bases-container` element:

| Variable | Source | Notes |
|---|---|---|
| `--dynamic-views-text-preview-lines` | `config.get('textPreviewLines')` | Consumed by `-webkit-line-clamp` |
| `--dynamic-views-title-lines` | `config.get('titleLines')` | Also toggles `title-single-line` class |
| `--dynamic-views-subtitle-lines` | `config.get('subtitleLines')` | Consumed by `max-height`, not `-webkit-line-clamp` — see `card-dom-structure.md`. Also toggles `subtitle-single-line` class |
| `--dynamic-views-image-aspect-ratio` | `config.get('imageRatio')` | Consumed directly by the cover, poster, and thumbnail height calcs |
| `--dynamic-views-thumbnail-size` | `config.get('imageSize')` | Set with `px` unit |

`applyViewContainerStyles()` (same file, called from the render pass rather than the CSS fast-path) sets one more container variable:

| Variable | Source | Notes |
|---|---|---|
| `--dynamic-views-card-spacing-desktop` / `-phone` | `settings.cardGap` / the fixed `PHONE_CARD_GAP` constant | Only the current platform's variable is written (`Platform.isPhone`). Feeds both the `gap` rules in `_grid-view.scss` and `getCardSpacing()`. Written only when the value changes, because each write must be followed by `clearCardSpacingCache()` |

These are per-view — each Bases leaf's container gets its own values. `textPreviewLines`, `imageRatio`, and `imageSize` are in `CSS_ONLY_SETTINGS_KEYS` (excluded from the render hash — CSS-only changes skip full DOM rebuild). `titleLines` and `subtitleLines` are NOT in that set — they also trigger a full re-render because they toggle the `title-single-line` and `subtitle-single-line` classes, which affect card layout and, for the subtitle, which scroll gradients get wired up at render time. The function also toggles classes for `imageDisplayMode` (`poster-mode-fade`/`poster-mode-overlay`), `imageFit` (`image-fit-crop`/`image-fit-contain`) `subtitlePosition` (`dynamic-views-subtitle-position-above`/`-below`), `rightSidePropertyPosition` (`dynamic-views-paired-property-left`/`-column`/`-right`) and `showShadowOnHoverOnly` (`dynamic-views-card-shadow-hover-only`), which are in `CSS_ONLY_SETTINGS_KEYS` despite being class toggles rather than CSS variables.

### `card-spacing.ts` (body/container-level read)

`getCardSpacing()` is the one remaining function that reads a `--dynamic-views-*` variable via `getComputedStyle()` for a JS layout calculation — it reads `--dynamic-views-card-spacing-desktop` or `--dynamic-views-card-spacing-phone`. The container element is authoritative: `applyViewContainerStyles()` writes the per-view gap setting (desktop and tablet) or the fixed `PHONE_CARD_GAP` constant (phone) there as an inline style, so the container read comes first and wins everywhere — including embeds, where the CSS `gap` rules also apply. Only when the container carries no value does it fall back to `--size-4-2` (inside `.internal-embed`) or to the `body`-level value.

The compact breakpoint, the date/time/datetime formats and the list separator are typed settings read directly off `ResolvedSettings` — `settings.compactBreakpoint`, `format.dateFormat`/`timeFormat`/`dateTimeFormat` and `resolveListSeparator()` (`render-utils.ts`) — and the empty-value marker is the `EMPTY_VALUE_MARKER` constant, never a CSS variable or a `getComputedStyle()` call.

`getCardSpacing()`'s own result is cached per container (`containerSpacingCache` in `card-spacing.ts`), cleared by `clearCardSpacingCache()` to avoid layout thrashing from repeated `getComputedStyle()` calls.

### `color-scale-probe.ts` (body-level, both themes)

`publishColorScales()` reads values off a hidden `theme-light` and a hidden `theme-dark` probe element and writes them inline on the main window's `body` — at load, on `css-change` (a theme switch) and on the vault's `config-changed` event with `accentColor` (an accent change fires no `css-change`). It exists because only one theme's palette is live on `body` at a time, while an over-image card needs the other theme's values.

- **Popouts through Obsidian's body mirror**: Obsidian copies every `--` inline property of the main body onto each popout's body a microtask later, adding, changing and removing as the main body does (Obsidian 1.15.1), so a popout, one opened later included, gets the values without a probe of its own. A popout probed directly at `css-change` would read the previous theme anyway: its stylesheets arrive through the same mirror.
- **One forced style recalculation per call**: both probes are inserted and read before anything is written, so a write cannot dirty `body` between the two reads.

| Variable | Probe read | Consumers |
|---|---|---|
| `--dynamic-views-scale-{light,dark}-{10,30}` | `--color-base-10`, `--color-base-30` | Over-image text colors (`overlay-text-colors()` in `_backdrop.scss`, which the backdrop arms and the poster Fade and Overlay arms include), read through `scale-rung()` in `_color-presets.scss` |
| `--dynamic-views-scale-{light,dark}-{50,70}` | `--color-base-50`, `-70` | The title icon's Muted and Faint on a veil of that theme in the other mode, dark-veil cards in light mode and light-veil cards in dark mode (`_property-colors.scss`); its Normal reads base-10 of the opposite scale, the title's Normal there |
| `--dynamic-views-{light,dark}-color-{red,orange,yellow,green,cyan,blue,purple,pink}` | `--color-{hue}` | The card preset palette's veil re-points (see [Card preset palette](#card-preset-palette-and-the-veil-re-points)) |
| `--dynamic-views-dark-text-accent` | `--text-accent`, dark probe | Same |
| `--dynamic-views-light-text-accent` | `--color-accent`, light probe | Same. Not `--text-accent`: Obsidian declares light mode's `--text-accent: var(--color-accent)` on `body`, where it substitutes against the live theme, and only `.theme-dark` re-declares it, so in dark mode a `theme-light` probe inherits the dark value (`app.css` 1.15.1) |

- **Eight rungs and eighteen palette values**: twenty-six properties on the main body. Their stock fallbacks live in `$stock-scale` and `$stock-palette` (`_color-presets.scss`), read through `scale-rung()` and `palette-color()`. A scale with any empty rung keeps all its previous rungs, and an empty palette read keeps that value, so the SCSS fallbacks render only before the first successful read.
- **The theme's text tokens cannot be probed**: `--text-normal` and its siblings are declared on `body` and substitute there, so a probe of the other theme reads the live value. The icon's Muted and Faint therefore come from the base scale (`--text-muted` = base-70, `--text-faint` = base-50, measured in Obsidian 1.15.1).
- **Removed on unload**: `clearColorScales()` removes all twenty-six from the main body, and the mirror removes the popouts' copies.

### Other JS-set variables (element-scoped)

A few variables are set on individual elements rather than the container:

- `--dynamic-views-embed-chrome` — set on the `.bases-embed` wrapper of an embedded view by `measureEmbedChrome()` (`shared-renderer.ts`): the height of the toolbar, search row and error row above the scroller, which the drop tint's `top` reads (`_grid-masonry-shared.scss`). Measured on each `dragenter` the view's `.bases-view` receives, through a capture listener (`bindEmbedChromeMeasure()` in `card-view-shared.ts`) that runs before the bubbling one Obsidian's drag manager adds `is-being-dragged-over` from, so the two rect reads never force the restyle and relayout that class sets off. Not measured per render, where the reads come after Bases has refreshed the embed and can force a layout of the hosting note on every update. Removed by `clearViewContainerStyles()`.
- `--hover-scale-x`, `--hover-scale-y` — set per-card in `grid-view.ts` and `masonry-view.ts` for hover enlarge transforms. Written only where the enlarge rule can read them — skipped when the body carries `is-mobile` and for a base in a note (embedded or code block), both of which the rule is scoped out of (`cardReadsHoverScale` in `src/core/hover-and-touch.ts`).

These are exempt from the wrapping convention because they are scoped to individual DOM elements, not inherited from `body`.

## When to wrap, use directly, or create new

| Scenario | Action |
|---|---|
| **Using an Obsidian theme variable** (e.g., `--text-muted`, `--color-red`) | Wrap it in `_variables.scss` with a `--dynamic-views-` prefix and fallback. Reference the wrapper in SCSS. |
| **Using `--size-*` spacing tokens** | Use directly — exempt from wrapping per AGENTS.md. |
| **Need a computed value from existing variables** | Add a derived variable in `_variables.scss` using `calc()`, `clamp()`, or `hsl()`. |
| **Adding a display setting** | Add the field to `DisplaySettings` (`types.ts`), its default in `DISPLAY_SETTINGS` (`constants.ts`), and — if the stylesheet needs it — an entry in `DISPLAY_STYLE_OUTPUTS` (`display-styles.ts`), which writes it as a body class. JS reads the typed field directly; it never reads the class back. |
| **Adding a per-element layout value from JS** | Use a short, unprefixed name (e.g., `--hover-scale-x`) set via `el.style.setProperty()`. No wrapper needed. |
| **Adding a string token consumed by CSS** | Define in `_variables.scss` as a plugin-owned variable. No current example — the list separator is now a typed setting read directly by JS instead, and the empty-value marker a constant. |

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
// Backdrop dark overlay — light text (overlay-text-colors('dark') in _backdrop.scss)
.dynamic-views.tint-dark .card.image-format-backdrop.has-backdrop {
  --text-normal: var(--dynamic-views-scale-light-10, #fafafa);
  --text-muted: var(--dynamic-views-scale-light-30, #e4e4e4);
  --text-faint: color-mix(in srgb, var(--dynamic-views-scale-light-30, #e4e4e4) 70%, transparent);
  // Must also set wrappers — they won't pick up the bare overrides above
  --dynamic-views-text-normal: var(--dynamic-views-scale-light-10, #fafafa);
  --dynamic-views-text-muted: var(--dynamic-views-scale-light-30, #e4e4e4);
  --dynamic-views-text-faint: color-mix(in srgb, var(--dynamic-views-scale-light-30, #e4e4e4) 70%, transparent);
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

**Rule**: a variable whose value references a `--dynamic-views-text-*` wrapper, and which is consumed inside cards, must be declared at or below `.card` — not on `body` and not on `.dynamic-views` — unless every card that re-points the wrappers declares that variable itself.

- **The one exception, `hover-color-vars`** (`_property-colors.scss`): its semantic and Custom arms are declared on the container, as the example above is. Every card that re-points the text tokens is a poster or backdrop over an image, and those cards declare both hover variables themselves, as the tinted dim in `_poster.scss`, at (0,4,0) over the value the container hands down by inheritance. A card-level re-point of the text tokens added anywhere else must come with the same cover, or its hover jumps to the theme's near-black (#400).
- **Named-color presets** need no exception: they resolve to literal palette colors, so their `hover-color-vars` mix stays at the container. Their resting value is declared at the card (see [Card preset palette](#card-preset-palette-and-the-veil-re-points)), which the application rules inherit; the gate-level `--dynamic-views-{stem}-value` the container hover mix reads exists only for the two settings with a hover mix, Subtitle and Property value (`$container-hues`).
- **Resting semantic colors** were never affected: `color-setting` applies them as a `color` declaration on the target element.

### Card preset palette and the veil re-points

A dark veil — a poster in Fade or Overlay with Tint Dark, or a backdrop with Tint Dark — needs dark-theme preset colors when the app is in light mode, and a light veil — the same formats with Tint Light — needs light-theme preset colors when the app is in dark mode. A gate-level `--dynamic-views-{stem}-value: var(--dynamic-views-color-red)` substitutes at the container against the live palette, beyond any card's reach. So the six text color settings (Title, Icon, Subtitle, Text preview, Property name, Property value) resolve their accent and hue presets at the card, from a palette only those veil cards declare, falling back to the live palette ([_property-colors.scss](../../styles/_property-colors.scss)):

```scss
.dynamic-views.dynamic-views-title-color-red .card {
  --dynamic-views-title-color-value: var(
    --dynamic-views-preset-red,
    var(--dynamic-views-color-red)
  );
}
```

Every other card declares no `--dynamic-views-preset-*`, so the fallback resolves the live palette at the card, and no card pays for nine palette declarations it never reads.

- **The re-points**: one `veil-palette()` mixin, included twice. Under `body.theme-light`, the three `$dark-veil-cards` selectors ([_color-presets.scss](../../styles/_color-presets.scss)) re-declare every `--dynamic-views-preset-*` as `var(--dynamic-views-dark-color-{hue}, <stock dark>)` and `var(--dynamic-views-dark-text-accent, <stock dark>)`; under `body.theme-dark`, the three `$light-veil-cards` selectors re-declare them from `--dynamic-views-light-*` with the stock light values. Both are the probe's values (see [color-scale-probe.ts](#color-scale-probets-body-level-both-themes)), read through `palette-color()`. The same blocks re-declare the title icon's ladder: `--dynamic-views-title-icon-normal` from base-10 of the scale opposite the veil (the title's Normal over that veil, so a Normal icon contrasts as strongly as a Normal title), and `-muted` and `-faint` from the veil theme's own base-70 and base-50, keeping three distinct steps. Each selector list is the one the tint-dark or tint-light text re-point arms in `_poster.scss` and `_backdrop.scss` interpolate, so the two cannot drift apart.
- **Only where veil and mode differ**: a dark veil under `body.theme-dark` or a light veil under `body.theme-light` already resolves the live palette to its own theme's values, and `tint-adapt` always matches the mode.
- **Override point on veil cards**: a per-view `--dynamic-views-color-*` override (a `cssClasses` helper class) still reaches every other card, but not preset text on a re-pointed veil card. Override `--dynamic-views-{dark,light}-color-*` / `--dynamic-views-{dark,light}-text-accent` there instead, or `--dynamic-views-preset-*` in a rule that outranks the re-point. Declared on an ancestor, `--dynamic-views-preset-*` reaches every card of it, veil or not, since only the re-points declare it on a card.
- **Unchanged**: Custom and Property values resolve against the app's live theme, so a `var(--color-red)` value shows the live theme's red. Background, Border and Shadow color presets keep the live palette.

Tag colors show the correct shape from the other direction: `--tag-text-color` is declared on the property-row `.tag` itself, and every tag color, hover included, derives from it at the element. Subtitle tags render as plain list text instead and take the subtitle's own colors.

### Override sites

Seven sites currently redefine both bare and wrapped variables, all but the last through `overlay-text-colors()` in [_backdrop.scss](../../styles/card/_backdrop.scss):

- [_poster.scss](../../styles/card/_poster.scss) — fade dark tint (light text), fade light tint (dark text), overlay light tint (dark text), overlay dark tint (light text)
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
