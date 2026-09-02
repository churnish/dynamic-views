---
title: View configuration
description: Centralized reference for configuring Dynamic Views per-view settings — setting keys, workflows, and templates.
author: Generated with Claude Code
updated: 2026-09-02
---
# View configuration

Centralized reference for configuring Dynamic Views per-view settings for Bases. Interface-agnostic — the same settings apply whether accessed via CLI eval, Chrome DevTools MCP, Safari Inspector, or ADB.

See [plugin-view-navigation.md](plugin-view-navigation.md) for DOM hierarchy, selectors, and view identification.

## API

All programmatic access goes through the `persistenceManager` (pm):

```js
const pm = app.plugins.plugins['dynamic-views'].persistenceManager;
```

### Bases

Edit the `.base` file YAML via filesystem tools (Edit tool, `app.vault.adapter.write()`), then close the leaf and reopen it. `openFile` on the same leaf does NOT re-parse the YAML.

Bases UI state (collapsed groups):

```js
pm.getBasesState(viewId);   // { collapsedGroups: [...] }
pm.setBasesState(viewId, { collapsedGroups: ['Group A'] });
```

### Templates

```js
// Save a settings snapshot as default for new views of a type
pm.setSettingsTemplate('grid', template);      // Bases Grid
pm.setSettingsTemplate('masonry', template);   // Bases Masonry

// Read
pm.getSettingsTemplate('grid');
```

### Plugin-level settings

```js
pm.getPluginSettings();
pm.setPluginSettings(settings);  // Merges sparse — only non-default values persisted
```

## View settings

`ViewDefaults` — set as YAML keys in `.base` files.

### Card size

| Key | Type | Default | Range |
|---|---|---|---|
| `cardSize` | `number` | `300` | 50–800 px |

### Title

| Key | Type | Default | Notes |
|---|---|---|---|
| `titleProperty` | `string` | `'file.name'` | Position-derived when `displayFirstAsTitle` is ON |
| `titleLines` | `number` | `2` | 1–5 |
| `titleColor` | `string` | `'normal'` | `faint`, `muted`, `normal`, `accent`, 8 colours, `custom` |
| `titleColorCustom` | `string` | `''` | Any CSS colour. Shown only when `titleColor` is `custom` |
| `subtitleProperty` | `string` | `'file.folder'` | Position-derived when `displaySecondAsSubtitle` is ON |
| `subtitleLines` | `number` | `2` | 1–5. Slider hidden unless both `displayFirstAsTitle` and `displaySecondAsSubtitle` are ON |
| `subtitleColor` | `string` | `'faint'` | Same options as `titleColor` |
| `subtitleColorCustom` | `string` | `''` | Shown only when `subtitleColor` is `custom` |
| `displayFirstAsTitle` | `boolean` | `true` | Derives title from first property in order |
| `displaySecondAsSubtitle` | `boolean` | `false` | Derives subtitle from second property |

### Text preview

| Key | Type | Default | Range | Notes |
|---|---|---|---|---|
| `textPreviewProperty` | `string` | `''` | — | Property for text preview content |
| `fallbackToContent` | `boolean` | `true` | — | Fall back to file content when property is empty |
| `textPreviewLines` | `number` | `5` | 1–10 | CSS-only (no re-render) |
| `textPreviewColor` | `string` | `'muted'` | — | Same options as `titleColor` |
| `textPreviewColorCustom` | `string` | `''` | — | Shown only when `textPreviewColor` is `custom` |

### Image

| Key | Type | Default | Values | Notes |
|---|---|---|---|---|
| `imageProperty` | `string` | `''` | — | Property for card image |
| `showFileImages` | `string` | `'always'` | `'always'`, `'if-unavailable'`, `'never'` | |
| `imageFormat` | `string` | `'thumbnail'` | `'thumbnail'`, `'cover'`, `'poster'`, `'backdrop'` | |
| `posterDisplayMode` | `string` | `'fade'` | `'fade'`, `'overlay'` | Only when `imageFormat` is `'poster'` |
| `tint` | `string` | `'adapt'` | `'dark'`, `'light'`, `'adapt'` | Poster fade/overlay and backdrop tint. Only when `imageFormat` is `'poster'` or `'backdrop'` |
| `posterInteractToReveal` | `boolean` | `false` | — | When ON: content hidden, revealed on hover (desktop) / press (mobile) |
| `thumbnailSize` | `number` | `80` | 64–128 | CSS-only |
| `imagePosition` | `string` | `'right'` | `'left'`, `'right'`, `'top'`, `'bottom'` | Thumbnail/cover position relative to content |
| `imageFit` | `string` | `'crop'` | `'crop'`, `'contain'` | CSS-only |
| `imageRatio` | `number` | `1.0` | 0.25–2.5 | CSS-only |

### Properties

| Key | Type | Default | Values |
|---|---|---|---|
| `propertyNames` | `string` | `'inline'` | `'hide'`, `'inline'`, `'above'` |
| `propertyNameColor` | `string` | `'faint'` | Same options as `titleColor`. Row hidden when `propertyNames` is `'hide'` |
| `propertyNameColorCustom` | `string` | `''` | Shown only when `propertyNameColor` is `custom` |
| `propertyValueColor` | `string` | `'muted'` | Same options as `titleColor`. Applies whether or not names are shown |
| `propertyValueColorCustom` | `string` | `''` | Shown only when `propertyValueColor` is `custom` |
| `pairProperties` | `boolean` | `false` | — |
| `rightPropertyPosition` | `string` | `'column'` | `'left'`, `'column'`, `'right'` |
| `invertPropertyPairing` | `string` | `''` | Comma-separated property names |
| `showPropertiesAbove` | `boolean` | `false` | Hardcoded (no UI) |
| `invertPropertyPosition` | `string` | `''` | Hardcoded (no UI) |
| `urlProperty` | `string` | `''` | URL for card click target |

### Card

| Key | Type | Default | Values |
|---|---|---|---|
| `cardColor` | `string` | `'subtle'` | `flat`, `subtle`, `strong`, `accent`, 8 colours, `custom` |
| `cardColorCustom` | `string` | `''` | Shown only when `cardColor` is `custom` |
| `cardBorderColor` | `string` | `'faint'` | Same options as `titleColor` |
| `cardBorderColorCustom` | `string` | `''` | Shown only when `cardBorderColor` is `custom` |
| `cardShadowDepth` | `string` | `'none'` | `none`, `subtle`, `soft`, `dramatic` |
| `cardShadowDepthHover` | `string` | `'none'` | Same options as `cardShadowDepth` |
| `cardShadowColor` | `string` | `'default'` | `default`, `accent`, 8 colours, `custom` |
| `cardShadowColorCustom` | `string` | `''` | Shown only when `cardShadowColor` is `custom` |

Shadows apply in standalone `.base` files only — an embed's `overflow: hidden` clips them.

### Layout

| Key | Type | Default (Grid) | Default (Masonry) | Values | Notes |
|---|---|---|---|---|---|
| `minimumColumns` | `1 \| 2` | `1` | `2` | `1`, `2` | Bases YAML: `'one'`/`'two'` strings |
| `cardGapDesktop` | `number` | `8` | `8` | 0–64 px | Gap between cards. Also sets the view edge inset, floored at 12px. Slider hidden on phone |
| `embeddedHeight` | `number` | `0` | `0` | 0–1000 px, step 10 | **Not** CSS-only. Applies only inside `.bases-embed`, and **caps** rather than fixes the height — a short list shrinks below it, a long one scrolls. `0` is the no-limit position and the default: the cap is cleared rather than set to zero, matching native Bases embeds, which carry no cap at all |
| `viewBackground` | `string` | `'default'` | `'default'` | `default`, `accent`, 8 colours, 8 named schemes, `custom` | Painted on `.bases-view`, standalone files only |
| `viewBackgroundCustom` | `string` | `''` | `''` | — | Shown only when `viewBackground` is `custom` |
| `cssclasses` | `string` | `''` | `''` | — | Comma-separated CSS classes |

The card gap is a desktop and tablet setting only. Phone uses a fixed 6px gap (`PHONE_CARD_GAP` in `src/core/constants.ts`), and the slider is hidden there — a phone pane is too narrow for the gap to be worth tuning. `cardGapDesktop` still persists in the `.base` YAML on every platform, so a phone editing a synced view leaves the desktop value alone.

## CSS-only settings

These only affect CSS custom properties — changing them does NOT trigger a card re-render:

`textPreviewLines`, `imageRatio`, `thumbnailSize`, `posterDisplayMode`, `tint`, `imageFit`, and all 20 colour keys (`titleColor`, `subtitleColor`, `textPreviewColor`, `propertyNameColor`, `propertyValueColor`, `cardColor`, `cardBorderColor`, `cardShadowDepth`, `cardShadowDepthHover`, `cardShadowColor`, `viewBackground`, and each one's `*Custom` partner).

`embeddedHeight` is deliberately NOT in this set: it resizes the pane, which Masonry's virtual scroll and Grid's content-visibility gating both read, so it takes the normal render path like `cardSize`.

## Colour settings

- **Presets are container classes.** `applyColorSetting()` writes `dynamic-views-{stem}-{value}` on the `.dynamic-views` container — or on `.bases-view` for `viewBackground`. Two views in one window can therefore carry different colours, which the previous body-class implementation could not do.
- **Custom colours are inline variables.** The `*Custom` string is trimmed and written verbatim as `--dynamic-views-{stem}-custom` on the same element. CSS is the only validator, so hex, named colours, `rgb()`, `hsl()`, `color-mix()`, `light-dark()` and `var(--token)` all work; anything unparseable is invalid at computed-value time and the element simply inherits.
- **A literal custom colour is one colour for both themes.** Use `var(--some-token)` or `light-dark(…)` to get per-theme adaptation.
- **Empty is the one rejected value.** An empty custom property substitutes as nothing, which makes `var(--x, fallback)` invalid rather than triggering the fallback, so the property is removed instead of written empty.

## Per-view CSS variable overrides via `cssclasses`

The `cssclasses` setting adds classes to the `.dynamic-views` container. A CSS snippet can define helper classes that set CSS custom properties on this element, enabling per-view overrides of Style Settings values.

**Card radius example** — a `radius-16` class in a CSS snippet:

```css
.radius-16 {
  --dynamic-views-card-border-radius: 16px;
}
```

**How it works**: CSS variables inherit through the DOM tree, so a value set on the container is visible to every card below it and overrides the Style Settings value declared on `body`.

**Limitations**: Only `variable-number-slider` Style Settings options work with this pattern — they use CSS variables that inherit through the DOM. `class-toggle` and `class-select` options use body classes read via `document.body.classList`, which cannot be overridden per-container.

**Card gap is no longer a `cssclasses` case**: `cardGapDesktop` is a per-view setting. `applyViewContainerStyles()` writes `--dynamic-views-card-spacing-desktop|-phone` as an inline style on the container, which beats any `cssclasses` helper class by specificity. Use the Card gap slider instead (desktop and tablet — the phone gap is fixed).

## Resolution order

Settings resolve through layered merges. Highest priority wins.

`config.get()` > `template` > `BASES_DEFAULTS` > `VIEW_DEFAULTS` > `pluginSettings`

See [settings-resolution.md](../arch/settings-resolution.md) for the full pipeline, sparse storage, type coercion, and invariants.

## Trim letterbox bars

The `Trim letterbox bars` style setting (Cover and Poster sections) names the views where a contained image's empty space is removed. Views it does not name keep the full height set by the image ratio slider.

Grid trims **per row**, not per card: the row resolves to its tallest image via `--row-cover-aspect-ratio` / `--row-poster-aspect-ratio`, so a shorter image beside a taller one still shows bars. Masonry trims per card, so bars disappear entirely there.

Crop fit produces no bars, so the setting is inert outside `Contain`.

## Caveats

- **Sparse storage**: Setting a key to its default value removes it from storage. Setting ALL keys to defaults deletes the entire state entry.
- **No `getGlobalSettings`/`setGlobalSettings`**: These methods do NOT exist on `persistenceManager`. Use `getPluginSettings`/`setPluginSettings` instead.
- **Bases YAML re-parse**: Editing a `.base` file requires closing and reopening the leaf for changes to take effect. `openFile` on the same leaf does NOT re-parse.
- **minimumColumns coercion**: Bases YAML stores `'one'`/`'two'` strings; internal types use `1`/`2` numbers. Set the string value when editing YAML directly.
- **Qualified property ids**: `urlProperty` and `textPreviewProperty` are blanked unless their value appears in `config.getOrder()`, which reports frontmatter properties **qualified** (`note.url`). Write the qualified form when editing YAML directly — a bare `url` resolves to nothing, silently, and the property picker shows the row as empty. Obsidian normalizes `order` entries back to the bare form on save, so the file and the runtime disagree on purpose; the property must also be present in `order` at all.
- **`urlProperty` pane targeting**: the URL button, and bare URLs rendered in property rows and subtitles, follow the same modifier keys as file opens — Mod for a new tab, Mod+Alt for a split, Mod+Alt+Shift for a new window — and land in the counterpart pane when the base's tab is pinned. Whether the click lands in an Obsidian pane at all, or falls through to the system browser, is decided by the Web viewer core plugin, not by this setting.
- **Stale config guards**: Obsidian fires duplicate `onDataUpdated()` callbacks with stale values. `imageFormat` and `propertyNames` have guards — see [settings-resolution.md](../arch/settings-resolution.md).
- **Hardcoded fields**: `showPropertiesAbove` and `invertPropertyPosition` bypass `config.get()` and always use static defaults. They have no schema entries, making them invisible to users.
- **Position-derived title/subtitle**: When `displayFirstAsTitle` is ON, `titleProperty` and `subtitleProperty` are derived from property order — setting them directly in the YAML has no effect. They are also cleaned up (deleted) from the YAML by `cleanUpBaseFile()`.
