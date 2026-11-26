---
title: View configuration
description: Centralized reference for configuring Dynamic Views per-view settings — setting keys, workflows, and templates.
author: Generated with Claude Code
updated: 2026-11-24
---
# View configuration

Centralized reference for configuring Dynamic Views per-view settings for Bases. Interface-agnostic — the same settings apply whether accessed via CLI eval, Chrome DevTools MCP, Safari Inspector, or ADB.

See [view-navigation.md](view-navigation.md) for DOM hierarchy, selectors, and view identification.

## API

All programmatic access goes through the `persistenceManager` (pm):

```js
const pm = app.plugins.plugins['dynamic-views'].persistenceManager;
```

### Bases

Edit the `.base` file YAML via filesystem tools (Edit tool, `app.vault.adapter.write()`), then close the leaf and reopen it. `openFile` on the same leaf does NOT re-parse the YAML.

Bases UI state (collapsed groups) is **not** part of `pm`. Group folds live in per-device localStorage, one key per `.base` file, one entry per view name:

```js
app.loadLocalStorage('dynamic-views-group-fold-Folder/Books.base');
// { 'Grid': ['Fiction'], 'Masonry': [] }
app.saveLocalStorage('dynamic-views-group-fold-Folder/Books.base', {
  Grid: ['Fiction'],
});
```

- **Per device, never synced.** The store sits in localStorage rather than `data.json`, matching native Bases — folds survive reopening the view and restarting the app, but do not travel between devices.
- **Isolated from native Bases.** Native uses `bases-group-fold-<path>`; the plugin's own prefix keeps the two stores from ever mixing.
- **A renamed view starts unfolded.** Entries are keyed by view name, so a rename orphans the old one. Native behaves identically.
- **A code block persists nothing.** A ` ```base ` code block has no file path to key on, so its folds last only as long as the view stays open — again matching native.

### Templates

```js
// Save a settings snapshot as default for new views of a type
pm.setSettingsTemplate('grid', template);      // Bases Grid
pm.setSettingsTemplate('masonry', template);   // Bases Masonry

// Read
pm.getSettingsTemplate('grid');
```

**Check the active template before a template-sensitive probe.** Whichever template is currently saved for a kind changes what a repair produces: gap-fill seeds an uninitialized view from it, and the sparse pass keeps a key alive that would otherwise be dropped as default-equal, whenever the active template names that key explicitly. Call `pm.getSettingsTemplate(kind)` first to confirm what is actually active — a template left over from an earlier check otherwise makes an unrelated repair look wrong.

### Plugin-level settings

```js
pm.getPluginSettings();
pm.setPluginSettings(settings);  // Merges sparse — only non-default values persisted
pm.clearPluginSettings();  // Resets every plugin setting to its default in one save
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
| `titleProperty` | `string` | `''` | Property rendered as the card title. Blanked when absent from the view's property order. A new view is seeded with `file.name`; existing views are not |
| `titleLines` | `number` | `2` | 1–5 |
| `titleColor` | `string` | `'normal'` | `faint`, `muted`, `normal`, `accent`, 8 colours, `custom` |
| `titleColorCustom` | `string` | `''` | Any CSS colour. Shown only when `titleColor` is `custom` |
| `subtitleProperty` | `string` | `''` | Property rendered as the card subtitle. Blanked when absent from the view's property order, and whenever `titleProperty` resolves to empty — a subtitle never renders without a title |
| `subtitlePosition` | `string` | `'below'` | `above`, `below`. Both leave the subtitle a sibling of the title inside the title block and differ only by flex `order`, so the setting is CSS-only. Row hidden unless both `titleProperty` and `subtitleProperty` are set |
| `subtitleLines` | `number` | `2` | 1–5. Slider hidden unless both `titleProperty` and `subtitleProperty` are set |
| `subtitleColor` | `string` | `'faint'` | Same options as `titleColor` |
| `subtitleColorCustom` | `string` | `''` | Shown only when `subtitleColor` is `custom` |
| `iconProperty` | `string` | `''` | Property holding a CSS color, naming a Lucide icon or an image, or opening with an emoji or a Unicode symbol (`★`, `→`), rendered as the card's icon. Accepts the same values as `imageProperty`, through the same resolver and in the same order — see [Image property: path, colour, icon or emoji](#image-property-path-colour-icon-or-emoji). A color draws a filled circle of that color in the icon's box, and ignores `iconColor`. An emoji or symbol value draws whole where `iconPosition` resolves to `top` (`★★★`, `🎉 🔥`, `★ Favorite`), ending in an ellipsis where it is wider than the card, and only its first emoji or symbol at `title` and `left`: `🎉 🔥` draws `🎉`, `★ Favorite` draws `★`. Both `mails` and `lucide-mails` are accepted; an unknown or mixed-case name renders nothing, and a name that is also a color (`wheat`, `menu`) draws the color unless prefixed. An image is any card image format (Obsidian's image formats plus `.ico`), as a vault path, a wikilink or embed (`[[x.png]]`, `![[x.png\|cap]]`) or an `http(s)` URL; a YouTube page URL and an extension-less link render nothing. The image is resolved at each draw of the card, so a file created, renamed or modified later shows on its next draw. A failed image shows no icon, and is tried again on the card's next draw. A color, a Lucide icon, an emoji, a symbol and an image all draw in one box of the same size, and a whole value at `top` is that box's height and as wide as it draws; a symbol or letter takes `iconColor`, an emoji never does. Only the first entry of a list is tested. Must name a property the view displays, and choosing it hides that property's own row |
| `iconPosition` | `string` | `'top'` | `top` (Top), `left` (Left), `title` (Title). `Top` and `Left` move the glyph out of the title line and enlarge it to `--icon-xl`: `top` is a row above the card's text, `left` a gutter down its side, with the text indented to clear it and the glyph top-aligned to it. The extension badge never moves — the setting governs the Icon property's glyph only. An `iconProperty` value opening with an emoji or symbol draws whole at `top` and only its first glyph at `left` and `title`. Row hidden unless `iconProperty` is set. `Title` is not offered while the view renders no title, and a titleless card cannot honour it and falls back to `top`, where an emoji or symbol value draws whole. A stored `right` or `bottom`, both retired, reads as `top` |
| `iconColor` | `string` | `'normal'` | Same options as `titleColor`. Hidden unless `iconProperty` holds a value |
| `iconColorCustom` | `string` | `''` | Shown only when `iconColor` is `custom` |
| `iconColorProperty` | `string` | `''` | Shown only when `iconColor` is `property` |

### Text preview

| Key | Type | Default | Range | Notes |
|---|---|---|---|---|
| `textPreviewProperty` | `string` | `''` | — | Property for text preview content |
| `showNoteContent` | `boolean` | `true` | — | Fall back to file content when property is empty |
| `textPreviewLines` | `number` | `5` | 1–10 | CSS-only (no re-render) |
| `textPreviewColor` | `string` | `'muted'` | — | Same options as `titleColor` |
| `textPreviewColorCustom` | `string` | `''` | — | Shown only when `textPreviewColor` is `custom` |

### Image

| Key | Type | Default | Values | Notes |
|---|---|---|---|---|
| `imageProperty` | `string` | `''` | — | Property for card image. Accepts a path, a CSS color, a Lucide icon name, or text opening with an emoji or a symbol — see [Image property: path, colour, icon or emoji](#image-property-path-colour-icon-or-emoji). Must name a property the view displays, and choosing it hides that property's own row |
| `showFileImages` | `string` | `'always'` | `'always'`, `'if-unavailable'`, `'never'` | |
| `imageFormat` | `string` | `'thumbnail'` | `'thumbnail'`, `'cover'`, `'poster'`, `'backdrop'` | |
| `posterDisplayMode` | `string` | `'fade'` | `'fade'`, `'overlay'` | Only when `imageFormat` is `'poster'` |
| `tint` | `string` | `'adapt'` | `'dark'`, `'light'`, `'adapt'` | Poster fade/overlay and backdrop tint. Only when `imageFormat` is `'poster'` or `'backdrop'` |
| `posterInteractToShowDetails` | `boolean` | `false` | — | When ON: content hidden, revealed on hover (desktop) / press (mobile) |
| `thumbnailSize` | `number` | `80` | 64–128 | CSS-only |
| `imagePosition` | `string` | `'right'` | `'left'`, `'right'`, `'top'`, `'bottom'` | Thumbnail/cover position relative to content |
| `imageFit` | `string` | `'crop'` | `'crop'`, `'contain'` | CSS-only |
| `imageRatio` | `number` | `1.0` | 0.25–2.5 | CSS-only |

#### Image property: path, colour, icon or emoji

The image property's first non-empty value decides what the image box holds. All four outcomes occupy exactly the box an image would, in every format.

| Value | Renders |
|---|---|
| `[[photo.jpg]]`, `https://…/photo.png` | The image |
| `#e63946`, `rebeccapurple`, `rgb(34 139 230)`, `color-mix(…)`, `var(--color-accent)` | A flat block of that colour |
| `mails`, `lucide-star` | That Lucide glyph, in a darker shade of the card colour — lighter in dark themes |
| `🎉`, `🎉🔥✨`, `🎉 🔥`, `👨‍👩‍👧‍👦`, `👋🏽`, `🇯🇵`, `1️⃣`, `❤`, `★★★`, `★ Favorite`, `→` | The whole text on one row, centered: a short value scaled to the box's shorter edge, a longer one shrunk to fit its width. Symbols and letters take the Lucide glyph's color |
| Prose, a number, `Favorite ★`, empty, absent | Nothing — the card falls back to its normal imageless layout |

- **The first value decides for the whole list.** A list led by a color, an icon name or emoji or symbol text ignores every path after it; a list led by a path is a multi-image list as before.
- **An image path is tested before text.** A path can open with a symbol, such as `~photo.png`, and still reads as a path.
- **A colour beats an icon of the same name.** `wheat` and `menu` are both CSS colour keywords and Lucide icons, and both render the colour. Write `lucide-wheat` or `lucide-menu` to force the glyph — the prefix is never a valid colour, so it always reaches the icon test.
- **A bare name and its prefixed form are the same icon.** `star` and `lucide-star` render identically.
- **The glyph colour is not configurable.** It is derived from the card colour, so it follows every card colour preset and custom value. The Icon section's `Color` setting governs the title-adjacent glyph only, not this one.
- **A forced tint does not re-point text over an icon or emoji surface.** Such a card's surface is the plain card background rather than a tinted image, so `tint: dark` in a light theme (and the reverse) leaves its text at the theme's own colours. `adapt` — the default — is unaffected, and poster fade paints its own veil either way.

#### Emoji values

Both the image property and `iconProperty` accept emoji and symbols, and both apply the same rules.

- **The value must open with an emoji or a symbol.** Whatever follows is kept: the image property draws the whole value, `iconProperty` the whole value at `top` and only its first emoji or symbol at `title` and `left`. A value opening with a letter, digit or punctuation renders nothing — `1` is a digit, `1️⃣` is a keycap.
- **A text-presentation glyph is upgraded, not rejected.** `❤`, `⚠` and `✂` render as the emoji forms `❤️`, `⚠️` and `✂️`. The same upgrade is what makes bare `❤‍🔥` and bare `🏳‍🌈` work.
- **Emoji never take a color.** The upgrade above puts the glyph in emoji presentation, which the emoji font paints in its own colors. The Icon section's `Color` setting leaves a title emoji unchanged, and an Icon property image ignores it too. A symbol with no emoji form, such as `★`, stays text and takes the color: `iconColor` in the title, the Lucide glyph's color in the image area.
- **A title emoji is a calibrated glyph.** Each emoji draws as its own svg in the Lucide icon's box, sized by a measurement taken once per session, so its square fills the box edge to edge on every platform — Android's emoji font would otherwise draw it 10% larger.

### Properties

| Key | Type | Default | Values |
|---|---|---|---|
| `propertyNamePosition` | `string` | `'inline'` | `'hide'`, `'inline'`, `'above'` |
| `propertyNameColor` | `string` | `'faint'` | Same options as `titleColor`. Row hidden when `propertyNamePosition` is `'hide'` |
| `propertyNameColorCustom` | `string` | `''` | Shown only when `propertyNameColor` is `custom` |
| `propertyValueColor` | `string` | `'muted'` | Same options as `titleColor`. Applies whether or not names are shown |
| `propertyValueColorCustom` | `string` | `''` | Shown only when `propertyValueColor` is `custom` |
| `showPropertiesSideBySide` | `boolean` | `false` | — |
| `invertPropertyPairing` | `string` | `''` | Comma-separated property names |
| `rightSidePropertyPosition` | `string` | `'column'` | `'left'`, `'column'`, `'right'`. CSS-only. Row hidden where no pair can form — see [property-layout.md](../arch/property-layout.md#pair-widths) |
| `urlProperty` | `string` | `''` | URL for card click target |

**`Invert pairing for property` keeps its label, and `invertPropertyPairing` its key, by decision — do not reopen it.** The setting is an exception list that flips the side-by-side default per property: with `Show properties side by side` on, the named properties stay full-width, and with it off, they pair with their neighbor (see [property-layout.md](../arch/property-layout.md#two-modes)). "Invert" is the right verb in both states. The known costs are accepted: "pairing" is orphaned vocabulary now that the toggle reads `Show properties side by side`, and "for property" is a dangling singular over a comma-separated list. `Exceptions` and `Invert for these properties` were both proposed and declined.

### Card

| Key | Type | Default | Values |
|---|---|---|---|
| `cardBackgroundColor` | `string` | `'flat'` | `flat`, `subtle`, `strong`, `accent`, 8 colours, `custom` |
| `cardBackgroundColorCustom` | `string` | `''` | Shown only when `cardBackgroundColor` is `custom` |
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
| `minimumColumns` | `1 \| 2` | `1` | `2` | `1`, `2` | Bases YAML: `'one'`/`'two'` strings. A stored value is kept across a Grid ↔ Masonry switch; with nothing stored, a switch keeps the column count the view was showing |
| `cardGap` | `number` | `8` | `8` | 0–64 px | Gap between cards. Also sets the view edge inset, floored at 12px. Slider hidden on phone |
| `embeddedHeight` | `number` | `800` | `800` | Whole px, no ceiling | **Not** CSS-only. A text field, not a slider. Applies only in an embedded or code block base, never a Canvas node or a hover popover, and **caps** rather than fixes the height — a short list shrinks below it, a long one scrolls. The default `800` matches Obsidian's own cap on embedded search queries. A blank field, `0`, a negative number or free text all mean no cap, matching native Bases embeds, which carry none; the repair stores each as a blank field rather than deleting the key, which would read as `800` again. A trailing `px` and thousands separators are accepted. Written as `--dynamic-views-embedded-height-setting` on `.bases-view`; a snippet or a `cssclasses` class that sets `--dynamic-views-embedded-height` wins over it, and `none` there lifts the cap |
| `viewBackgroundColor` | `string` | `'default'` | `'default'` | `default`, `accent`, 8 colours, 8 named schemes, `custom` | Painted on `.bases-view`, standalone files only |
| `viewBackgroundColorCustom` | `string` | `''` | `''` | — | Shown only when `viewBackgroundColor` is `custom` |
| `cssclasses` | `string` | `''` | `''` | — | Comma-separated CSS classes |

The card gap is a desktop and tablet setting only. Phone uses a fixed 6px gap (`PHONE_CARD_GAP` in `src/core/constants.ts`), and the slider is hidden there — a phone pane is too narrow for the gap to be worth tuning. `cardGap` still persists in the `.base` YAML on every platform, so a phone editing a synced view leaves the desktop value alone.

## CSS-only settings

These only affect CSS custom properties — changing them does NOT trigger a card re-render:

`textPreviewLines`, `imageRatio`, `thumbnailSize`, `posterDisplayMode`, `tint`, `imageFit`, `subtitlePosition`, `rightSidePropertyPosition`, and all colour keys (`titleColor`, `iconColor`, `subtitleColor`, `textPreviewColor`, `propertyNameColor`, `propertyValueColor`, `cardBackgroundColor`, `cardBorderColor`, `cardShadowDepth`, `cardShadowDepthHover`, `cardShadowColor`, `viewBackgroundColor`, and each one's `*Custom` and `*Property` partners).

`iconProperty` and `iconPosition` are deliberately NOT in this set: both change card DOM, so they take the normal render path.

`embeddedHeight` is deliberately NOT in this set: although the cap is only a CSS variable, it resizes the pane, which Masonry's virtual scroll and Grid's content-visibility gating both read, so it takes the normal render path like `cardSize`.

## Colour settings

- **Presets are container classes.** `applyColorSetting()` writes `dynamic-views-{stem}-{value}` on the `.dynamic-views` container — or on `.bases-view` for `viewBackgroundColor`. Two views in one window can therefore carry different colours, which the previous body-class implementation could not do.
- **Custom colours are inline variables.** The `*Custom` string is trimmed, screened by `isCssColor()` (`CSS.supports`), and written as `--dynamic-views-{stem}-custom` on the same element only if it passes. Hex, named colours, `rgb()`, `hsl()`, `color-mix()`, `light-dark()` and `var(--token)` all pass, `var()` unvalidated.
- **A literal custom colour is one colour for both themes.** Use `var(--some-token)` or `light-dark(…)` to get per-theme adaptation.
- **Empty and unparseable values are removed, not written.** An empty custom property substitutes as nothing, which makes `var(--x, fallback)` invalid rather than triggering the fallback, and an unparseable one poisons its consumer at computed-value time. Removing the variable lets each arm's declared fallback render, which is the setting's default.
- **`property` writes its fallback's class.** `applyColorSetting()` resolves the fallback with `resolvePropertyFallback()` — the setting's value in the layout's saved default settings (`getSettingsTemplate(viewKind)`), unless it is absent, outside the option list or `property` itself, in which case `VIEW_DEFAULTS` — and writes that preset's class and custom color, plus a non-exclusive `dynamic-views-{stem}-property` class beside it. The fallback paints every card. A card whose property resolved a color carries `--dynamic-views-{stem}-property` and the `has-{stem}-property` marker, and only the Property arms, gated on both classes, recolor it. A note value naming an unresolvable `var()` passes the screen and marks the card, so the card background and border arms declare their setting's default as a fallback (Flat and Faint) and the shadow arm accent; the text arms degrade to a readable color by themselves. Every Grid and Masonry view reads its current layout's template, code blocks and switched layouts included.

## Per-view CSS variable overrides via `cssclasses`

The `cssclasses` setting adds classes to the view's `.bases-view` element, which encloses the `.dynamic-views` container. A CSS snippet can define helper classes that set CSS custom properties on this element, enabling per-view overrides of the plugin's own CSS variables — a value set there inherits down through the container to every card. Display settings write body classes rather than variables (read via `document.body.classList`), so they cannot be overridden per view this way.

**Card radius example** — a `radius-16` class in a CSS snippet:

```css
.radius-16 {
  --dynamic-views-card-border-radius: 16px;
}
```

**How it works**: CSS variables inherit through the DOM tree, so a value set on `.bases-view` is visible to every card below it and replaces the fallback the stylesheet reads the variable with.

**Limitations**: Only variables the plugin never writes on an element below `.bases-view` work with this pattern. One `applyViewContainerStyles()` writes inline on the container — the line counts, image ratio and card gap — is specified on the container itself, so the inherited value never reaches the cards. Display settings write body classes read via `document.body.classList`, which cannot be overridden per view.

**Embedded height example** — the cap rule reads `--dynamic-views-embedded-height` before the view's own Embedded height value, so a class that sets it caps one view whatever its option says, and `none` lifts the cap:

```css
.cap-400 {
  --dynamic-views-embedded-height: 400px;
}
```

**Card gap is no longer a `cssclasses` case**: `cardGap` is a per-view setting. `applyViewContainerStyles()` writes `--dynamic-views-card-spacing-desktop|-phone` as an inline style on the container, which beats any `cssclasses` helper class by specificity. Use the Card gap slider instead (desktop and tablet — the phone gap is fixed).

## Resolution order

Settings resolve through layered merges. Highest priority wins.

`config.get()` > `template` > `VIEW_DEFAULTS` (with the layout's own `minimumColumns` default) > `pluginSettings`

See [settings-resolution.md](../arch/settings-resolution.md) for the full pipeline, sparse storage, type coercion, and invariants.

## Trim letterbox bars

`Trim letterbox bars` is a plugin setting under both Images › Cover (`trimCoverBars`) and Images › Poster (`trimPosterBars`) — two independent settings, one per surface, each naming the views where that surface's contained image empty space is removed. Views a setting does not name keep the full height set by the image ratio slider.

Grid trims **per row**, not per card: the row resolves to its tallest image via `--row-cover-aspect-ratio` / `--row-poster-aspect-ratio`, so a shorter image beside a taller one still shows bars. Masonry trims per card, so bars disappear entirely there.

Crop fit produces no bars, so the setting is inert outside `Contain`.

## Caveats

- **Sparse storage**: A view key equal to its default is dropped from the `.base` file the next time the view is repaired — its first visible render after the file is opened — except `cardSize`, `imageFit`, `minimumColumns` and any key the active template names. Plugin settings and templates store only non-default values, and an empty template is dropped at load and leaves `data.json` on the next save — see [settings-resolution.md](../arch/settings-resolution.md#stored-template-cleanup).
- **No `getGlobalSettings`/`setGlobalSettings`**: These methods do NOT exist on `persistenceManager`. Use `getPluginSettings`/`setPluginSettings` instead.
- **Bases YAML re-parse**: Editing a `.base` file requires closing and reopening the leaf for changes to take effect. `openFile` on the same leaf does NOT re-parse.
- **minimumColumns coercion**: Bases YAML stores `'one'`/`'two'` strings; internal types use `1`/`2` numbers. A hand-written `1`/`2` is read too, and rewritten to the string on the view's next repair, since the dropdown shows only its own strings.
- **Qualified property ids**: `titleProperty`, `subtitleProperty`, `urlProperty`, `textPreviewProperty`, `imageProperty` and `iconProperty` are blanked unless their value is displayed, tested against `config.getOrder()` the way Obsidian's own `getAsPropertyId` reads a stored id: a value carrying a Bases prefix (`note.`, `file.`, `formula.`) as is, a bare `file` as the file itself, and any other bare name as the note property of that name. A bare `url` is therefore read as the displayed `note.url` property, not blanked — the property must still be present in `order` at all, but a hand-edited bare name resolves correctly rather than needing the qualified form. The Bases property picker in the settings panel does its own, separate lookup: it matches the stored value against its filtered candidates by exact id, and a bare value that misses shows as the raw name beside a question-mark icon rather than the correct selection — never blank — until the picker is used to re-select the property. This reading is resolution-time only; the `.base` file itself is never rewritten.
- **`urlProperty` pane targeting**: the URL button, and bare URLs rendered in property rows and subtitles, follow the same modifier keys as file opens — Mod for a new tab, Mod+Alt for a split, Mod+Alt+Shift for a new window — and land in the counterpart pane when the base's tab is pinned. Whether the click lands in an Obsidian pane at all, or falls through to the system browser, is decided by the Web viewer core plugin, not by this setting.
- **Stale config guards**: Obsidian fires duplicate `onDataUpdated()` callbacks with stale values. `imageFormat` and `propertyNamePosition` have guards — see [settings-resolution.md](../arch/settings-resolution.md).
- **One setting, one property**: `imageProperty` and `iconProperty` each name a single property. A picker only ever writes one; a comma in a hand-edited `.base` resolves to the first name and the rest are ignored, with no fall-through when that first property is empty.
- **One property, one text role**: `titleProperty`, `subtitleProperty`, `textPreviewProperty` and `urlProperty` each render the property's own text on the card, so the pickers are mutually exclusive — choosing a property for one removes it from the other three. A subtitle stored while the title is empty is inert and reserves nothing. A collision that reaches storage anyway — via that inert window, or a hand-edited `.base` — is resolved at read time in the fixed precedence title, subtitle, text preview, URL: the first role keeps the property, the later ones resolve to empty. The file is not rewritten.
- **Titleless views**: A card renders no title when `titleProperty` is cleared, or when the property it names is absent from the view's property order. The subtitle follows: it blanks with the title, so no card has a subtitle alone. `repairConfig()` seeds `titleProperty: file.name` on the first visible render that initializes a view — embedded or standalone, since the pass runs against the view's own config either way — marks it initialized in the same pass, and never seeds it again. A cleared title stays cleared: the seed runs only on a view that has never been initialized, and the view carries `newView: false` from then on.
