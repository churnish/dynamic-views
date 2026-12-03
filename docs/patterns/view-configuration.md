---
title: View configuration
description: Centralized reference for configuring Dynamic Views per-view settings — setting keys, workflows, and templates.
author: Generated with Claude Code
updated: 2026-12-03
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
| `titleProperty` | `string` | `''` | Property rendered as the card title. Blanked when absent from the view's property order. A new view is seeded with `file.name`; existing views are not. Its place in the order decides where the title sits: properties above it, the text preview property included, render above the title in `.card-lead`, and the subtitle stays beside the title. With the title first, every row renders below it |
| `titleLines` | `number` | `2` | 1–5 |
| `titleColor` | `string` | `'normal'` | `faint`, `muted`, `normal`, `accent`, 8 colors, `custom` |
| `titleCustomColor` | `string` | `''` | Any CSS color. Shown only when `titleColor` is `custom` |
| `subtitleProperty` | `string` | `''` | Property rendered as the card subtitle. Blanked when absent from the view's property order, and whenever `titleProperty` resolves to empty — a subtitle never renders without a title |
| `subtitlePosition` | `string` | `'below'` | `above`, `below`. Both leave the subtitle a sibling of the title inside the title block and differ only by flex `order`, so the setting is CSS-only. Row hidden unless both `titleProperty` and `subtitleProperty` are set |
| `subtitleLines` | `number` | `2` | 1–5. Slider hidden unless both `titleProperty` and `subtitleProperty` are set |
| `subtitleColor` | `string` | `'faint'` | Same options as `titleColor` |
| `subtitleCustomColor` | `string` | `''` | Shown only when `subtitleColor` is `custom` |
| `iconProperty` | `string` | `''` | Property holding a CSS color, naming a Lucide icon or an image, or holding text, rendered as the card's icon; a formula's `icon()`, `image()` and `html()` values draw only as an icon, an image and formatted text. Accepts the same values as `imageProperty`, through the same resolver and in the same order — see [Image property: path, color, icon or emoji](#image-property-path-color-icon-or-emoji). A color draws a filled circle of that color in the icon's box, and ignores `iconColor`. A text or `html()` value draws whole where `iconPosition` resolves to `top` or `title` (`★★★`, `★ Favorite`, `Favorite`), ending in an ellipsis where it is wider than the card or, at `title`, 60% of the title, and only its first character or emoji at `left`: `🎉 🔥` draws `🎉`, `Favorite` draws `F`. Both `mails` and `lucide-mails` are accepted; an unknown or mixed-case name renders nothing, and a name that is also a color (`wheat`, `menu`) draws the color unless prefixed. An image is any card image format (Obsidian's image formats plus `.ico`), as a vault path, a wikilink or embed (`[[x.png]]`, `![[x.png\|cap]]`) or an `http(s)` URL, or, while Frontmatter Markdown Links is enabled, a Markdown link or embed to one (`[x](x.png)`, `![x](https://…/x.png)`); a YouTube page URL and an extension-less link render nothing. The image is resolved at each draw of the card, so a file created, renamed or modified later shows on its next draw. A failed image shows no icon, and is tried again on the card's next draw. A color, a Lucide icon, an emoji, a symbol and an image all draw in one box of the same size, and a whole value at `top` is that box's height and as wide as it draws; a symbol or letter takes `iconColor`, an emoji never does. Only the first entry of a list is tested. Accepts any property, displayed or not and of any type, `file.*` included except `file.file` and `file.backlinks`, which never draw. A property in the view's order also shows as its own row |
| `iconPosition` | `string` | `'top'` | `top` (Top), `left` (Left), `title` (Title). `Top` and `Left` move the glyph out of the title line and enlarge it to `--icon-xl`: `top` is a row above the title, and above any rows the Properties menu puts above the title, so the glyph is the first thing on the card's text side, `left` a gutter down its side, with the text indented to clear it and the glyph top-aligned to it. The extension badge never moves — the setting governs the Icon property's glyph only. An `iconProperty` text value draws whole at `top` and `title` and only its first glyph at `left`. Row hidden unless `iconProperty` is set. `Title` is not offered while the view renders no title, and a titleless card cannot honor it and falls back to `top`, where a text value draws whole. A stored `right` or `bottom`, both retired, reads as `top` |
| `iconColor` | `string` | `'normal'` | Same options as `titleColor`. Hidden unless `iconProperty` holds a value |
| `iconCustomColor` | `string` | `''` | Shown only when `iconColor` is `custom` |
| `iconColorProperty` | `string` | `''` | Shown only when `iconColor` is `property` |

### Text preview

| Key | Type | Default | Range | Notes |
|---|---|---|---|---|
| `textPreviewProperty` | `string` | `''` | — | Property for text preview content |
| `showNoteContentIfPropertyUnavailable` | `boolean` | `true` | — | Fall back to file content when property is empty |
| `textPreviewLines` | `number` | `5` | 1–10 | CSS-only (no re-render) |
| `textPreviewColor` | `string` | `'muted'` | — | Same options as `titleColor` |
| `textPreviewCustomColor` | `string` | `''` | — | Shown only when `textPreviewColor` is `custom` |

### Properties

| Key | Type | Default | Values |
|---|---|---|---|
| `propertyNames` | `string` | `'inline'` | `'hide'`, `'inline'`, `'above'` |
| `propertyNameColor` | `string` | `'faint'` | Same options as `titleColor`. Row hidden when `propertyNames` is `'hide'` |
| `customPropertyNameColor` | `string` | `''` | Shown only when `propertyNameColor` is `custom` |
| `propertyValueColor` | `string` | `'muted'` | Same options as `titleColor`. Applies whether or not names are shown |
| `customPropertyValueColor` | `string` | `''` | Shown only when `propertyValueColor` is `custom` |
| `showPropertiesSideBySide` | `boolean` | `false` | — |
| `invertPairingForProperty` | `string` | `''` | Comma-separated property names |
| `urlProperty` | `string` | `''` | URL for card click target, drawn as a button pinned to the card's top-right corner in every format (top-left in a right-to-left interface); the card's first visible element leaves room beside it. Accepts a text, list or formula property, displayed or not — the picker shares `freeTextPropertyFilter` with the color property pickers. Not a text role, so it may name the same property as the title, subtitle or text preview. A property in the view's order also shows as its own row; deselecting it in the Properties menu hides the row and keeps the button |

**`Invert pairing for property`, stored as `invertPairingForProperty`, keeps its label by decision — do not reopen it.** The setting is an exception list that flips the side-by-side default per property: with `Show properties side by side` on, the named properties stay full-width, and with it off, they pair with their neighbor (see [property-layout.md](../arch/property-layout.md#two-modes)). "Invert" is the right verb in both states. The known costs are accepted: "pairing" is orphaned vocabulary now that the toggle reads `Show properties side by side`, and "for property" is a dangling singular over a comma-separated list. `Exceptions` and `Invert for these properties` were both proposed and declined.

### Image

| Key | Type | Default | Values | Notes |
|---|---|---|---|---|
| `imageProperty` | `string` | `''` | — | Property for card image. Accepts a path, a CSS color, a Lucide icon name, any text, or a formula's `icon()`, `image()` or `html()` value — see [Image property: path, color, icon or emoji](#image-property-path-color-icon-or-emoji). Accepts any property, displayed or not and of any type, `file.*` included except `file.file` and `file.backlinks`, which never draw. A property in the view's order also shows as its own row |
| `showFileImages` | `string` | `'always'` | `'always'`, `'if-unavailable'`, `'never'` | |
| `imageFormat` | `string` | `'thumbnail'` | `'thumbnail'`, `'cover'`, `'poster'`, `'backdrop'` | |
| `imageDisplayMode` | `string` | `'fade'` | `'fade'`, `'overlay'` | Only when `imageFormat` is `'poster'` |
| `tint` | `string` | `'adapt'` | `'dark'`, `'light'`, `'adapt'` | Poster fade/overlay and backdrop tint. Only when `imageFormat` is `'poster'` or `'backdrop'` |
| `interactToShowDetails` | `boolean` | `false` | — | When ON: content hidden, revealed on hover (desktop) / press (mobile) |
| `imageSize` | `number` | `80` | 64–128 | CSS-only |
| `imagePosition` | `string` | `'right'` | `'left'`, `'right'`, `'top'`, `'bottom'` | Thumbnail/cover position relative to content |
| `imageFit` | `string` | `'crop'` | `'crop'`, `'contain'` | CSS-only |
| `imageRatio` | `number` | `1.0` | 0.25–2.5 | CSS-only |

#### Image property: path, color, icon or emoji

The image property's first non-empty value decides what the image box holds. A formula value's Bases function decides first: `icon()` only ever draws an icon (`icon("wheat")` is the glyph, never the color), `image()` only an image, and `html()` draws its text with its formatting (bold, color, `kbd`) and no pictures, so `html("red")` is the word. A plain value goes through the table below. Every outcome occupies exactly the box an image would, in every format.

| Value | Renders |
|---|---|
| `[[photo.jpg]]`, `https://…/photo.png` | The image |
| `[Cover](photo.jpg)`, `![Cover](https://…/photo.png)` | The image while Frontmatter Markdown Links is enabled, which hands Bases a wikilink value or a URL value for a Markdown link (a URL value is read as the address it draws: [url-value.ts](../../src/core/url-value.ts)); without it, nothing |
| `#e63946`, `rebeccapurple`, `rgb(34 139 230)`, `color-mix(…)`, `var(--color-accent)` | A flat block of that color |
| `mails`, `lucide-star` | That Lucide glyph, in a darker shade of the card color — lighter in dark themes |
| `🎉`, `🎉 🔥`, `👨‍👩‍👧‍👦`, `❤`, `★ Favorite`, `Favorite`, `N/A`, `x/y`, `5`, a date | The whole text on one row, centered: a short value scaled to the box's shorter edge, a longer one shrunk to fit its width, never below the card's text size on a cover, poster or backdrop at least 120px wide, ending in … past 90% of the box. Symbols and letters take the Lucide glyph's color. A date follows the plugin's date settings |
| `[[Reading list]]`, `obsidian://…`, `https://…` with no image extension, empty, absent | Nothing — the card falls back to its embeds or its normal imageless layout |

- **The first value decides for the whole list.** A list led by a color, an icon name, html or text ignores every path after it; a list led by a path is a multi-image list as before.
- **An image path is tested before text.** A path can open with a symbol, such as `~photo.png`, and still reads as a path.
- **A color beats an icon of the same name.** `wheat` and `menu` are both CSS color keywords and Lucide icons, and both render the color. Write `lucide-wheat` or `lucide-menu` to force the glyph — the prefix is never a valid color, so it always reaches the icon test.
- **A bare name and its prefixed form are the same icon.** `star` and `lucide-star` render identically.
- **The glyph color is not configurable.** It is derived from the card color, so it follows every card color preset and custom value. The Icon section's `Color` setting governs the title-adjacent glyph only, not this one.
- **A backdrop scrims an icon or text surface as it does an image.** The backdrop tint's filter covers the whole surface, the dimmed background with the value drawn on it, so the value sits behind the card's text and the text re-points as over an image, under a forced tint too.
- **A forced poster overlay tint does not re-point text over an icon or text surface.** The poster's tint filters only an img, so such a card's surface stays the plain card background, and `tint: dark` in a light theme (and the reverse) leaves its text at the theme's own colors. `adapt` — the default — is unaffected, and poster fade paints its own veil either way.

#### Text and emoji values

Both the image property and `iconProperty` accept text, emoji and symbols, and both apply the same rules.

- **Any plain text shows, unless it is a link or URL.** The image property draws the whole value, `iconProperty` the whole value at `top` and `title` and only its first character or emoji at `left` (`Favorite` → `F`, `école` → `é`). A whole wikilink, embed or Markdown link, or text with a `://` scheme, renders nothing. Icon pack ids from other plugins (`ph-folder`, `LiHome`) name no registered icon, so they show as text.
- **A text-presentation glyph stays as typed, unless glued.** `❤`, `⚠` and `✂` are symbols and draw as text; `❤️` draws as the emoji. Only a glyph glued to a ZWJ is upgraded, which is what makes bare `❤‍🔥` and bare `🏳‍🌈` combine.
- **Emoji never take a color.** The emoji font paints an emoji in its own colors. The Icon section's `Color` setting leaves a title emoji unchanged, and an Icon property image ignores it too. A symbol with no emoji form, such as `★`, stays text and takes the color: `iconColor` in the title, the Lucide glyph's color in the image area.
- **A title emoji is a calibrated glyph.** Each emoji draws as its own svg in the Lucide icon's box, sized by a measurement taken once per session, so its square fills the box edge to edge on every platform — Android's emoji font would otherwise draw it 10% larger.

### Card

| Key | Type | Default | Values |
|---|---|---|---|
| `cardBackgroundColor` | `string` | `'flat'` | `flat`, `subtle`, `strong`, `accent`, 8 colors, `custom` |
| `cardCustomBackgroundColor` | `string` | `''` | Shown only when `cardBackgroundColor` is `custom` |
| `cardBorderColor` | `string` | `'faint'` | Same options as `titleColor` |
| `customBorderColor` | `string` | `''` | Shown only when `cardBorderColor` is `custom` |
| `cardShadowDepth` | `string` | `'none'` | `none`, `subtle`, `soft`, `dramatic` |
| `showShadowOnHoverOnly` | `boolean` | `false` | On: the `cardShadowDepth` shadow shows only while a card is hovered, pressed or its poster revealed (`.interact`); off: at rest and while hovered. CSS-only, the `dynamic-views-card-shadow-hover-only` container class. Row hidden while `cardShadowDepth` is `none` and in an embed |
| `cardShadowColor` | `string` | `'default'` | `default`, `accent`, 8 colors, `custom` |
| `customShadowColor` | `string` | `''` | Shown only when `cardShadowColor` is `custom` |

Shadows apply in standalone `.base` files only — an embed's `overflow: hidden` clips them.

### Layout

| Key | Type | Default (Grid) | Default (Masonry) | Values | Notes |
|---|---|---|---|---|---|
| `minimumColumns` | `1 \| 2` | `1` | `2` | `1`, `2` | Bases YAML: `'one'`/`'two'` strings. A stored value is kept across a Grid ↔ Masonry switch; with nothing stored, a switch keeps the column count the view was showing |
| `cardGap` | `number` | `8` | `8` | 0–64 px | Gap between cards. Also sets the view edge inset, floored at 12px. Slider hidden on phone |
| `embeddedHeight` | `number` | `800` | `800` | Whole px, no ceiling | **Not** CSS-only. A text field, not a slider. Applies only in an embedded or code block base, never a Canvas node or a hover popover, and **caps** rather than fixes the height — a short list shrinks below it, a long one scrolls. The default `800` matches Obsidian's own cap on embedded search queries. A blank field, `0`, a negative number or free text all mean no cap, matching native Bases embeds, which carry none; the repair stores each as a blank field rather than deleting the key, which would read as `800` again. A trailing `px` and thousands separators are accepted. Written as `--dynamic-views-embedded-height-setting` on `.bases-view`; a snippet or a `cssClasses` class that sets `--dynamic-views-embedded-height` wins over it, and `none` there lifts the cap |
| `viewBackgroundColor` | `string` | `'default'` | `'default'` | `default`, `accent`, 8 colors, 8 named schemes, `custom` | Painted on `.bases-view`, standalone files only |
| `viewCustomBackgroundColor` | `string` | `''` | `''` | — | Shown only when `viewBackgroundColor` is `custom` |
| `cssClasses` | `string` | `''` | `''` | — | Comma-separated CSS classes |

The card gap is a desktop and tablet setting only. Phone uses a fixed 6px gap (`PHONE_CARD_GAP` in `src/utils/card-spacing.ts`), and the slider is hidden there — a phone pane is too narrow for the gap to be worth tuning. `cardGap` still persists in the `.base` YAML on every platform, so a phone editing a synced view leaves the desktop value alone.

## CSS-only settings

These only affect CSS custom properties — changing them does NOT trigger a card re-render:

`textPreviewLines`, `imageRatio`, `imageSize`, `imageDisplayMode`, `tint`, `imageFit`, `subtitlePosition`, `showShadowOnHoverOnly`, and all color keys (`titleColor`, `iconColor`, `subtitleColor`, `textPreviewColor`, `propertyNameColor`, `propertyValueColor`, `cardBackgroundColor`, `cardBorderColor`, `cardShadowDepth`, `cardShadowColor`, `viewBackgroundColor`, and each one's custom color and `*Property` partners).

`iconProperty` and `iconPosition` are deliberately NOT in this set: both change card DOM, so they take the normal render path.

`embeddedHeight` is deliberately NOT in this set: although the cap is only a CSS variable, it resizes the pane, which Masonry's virtual scroll and Grid's content-visibility gating both read, so it takes the normal render path like `cardSize`.

## Color settings

- **Presets are container classes.** `applyColorSetting()` writes `dynamic-views-{stem}-{value}` on the `.dynamic-views` container — or on `.bases-view` for `viewBackgroundColor`. Two views in one window can therefore carry different colors, which the previous body-class implementation could not do.
- **Custom colors are inline variables.** The custom color string is trimmed, screened by `isCssColor()` (`CSS.supports`), and written as `--dynamic-views-{stem}-custom` on the same element only if it passes. Hex, named colors, `rgb()`, `hsl()`, `color-mix()`, `light-dark()` and `var(--token)` all pass, `var()` unvalidated.
- **A literal custom color is one color for both themes.** Use `var(--some-token)` or `light-dark(…)` to get per-theme adaptation.
- **Veil cards take the veil theme's presets.** In light mode, a poster in Fade or Overlay with `tint: dark` (an icon or text poster in Overlay excepted, as above) and a backdrop with `tint: dark` show the six text color settings' Accent and hue presets in the dark theme's values, the Icon color's Normal as bright as the title's Normal, and its Muted and Faint in the dark theme's values. In dark mode, the same cards with `tint: light` mirror this with the light theme's values, the Icon color's Normal as dark as the title's Normal. Custom and Property values still resolve against the live theme (see [Card preset palette](css-variable-wrapping.md#card-preset-palette-and-the-veil-re-points)).
- **Empty and unparseable values are removed, not written.** An empty custom property substitutes as nothing, which makes `var(--x, fallback)` invalid rather than triggering the fallback, and an unparseable one poisons its consumer at computed-value time. Removing the variable lets each arm's declared fallback render, which is the setting's default.
- **`property` writes its fallback's class.** `applyColorSetting()` resolves the fallback with `resolvePropertyFallback()` — the setting's value in the layout's saved default settings (`getSettingsTemplate(viewKind)`), unless it is absent, outside the option list or `property` itself, in which case `VIEW_DEFAULTS` — and writes that preset's class and custom color, plus a non-exclusive `dynamic-views-{stem}-property` class beside it. The fallback paints every card. A card whose property resolved a color carries `--dynamic-views-{stem}-property` and the `has-{stem}-property` marker, and only the Property arms, gated on both classes, recolor it. A note value naming an unresolvable `var()` passes the screen and marks the card, so the card background and border arms declare their setting's default as a fallback (Flat and Faint) and the shadow arm accent; the text arms degrade to a readable color by themselves. Every Grid and Masonry view reads its current layout's template, code blocks and switched layouts included.

## Per-view CSS variable overrides via `cssClasses`

The `cssClasses` setting adds classes to the view's `.bases-view` element, which encloses the `.dynamic-views` container. A CSS snippet can define helper classes that set CSS custom properties on this element, enabling per-view overrides of the plugin's own CSS variables — a value set there inherits down through the container to every card. Display settings write body classes rather than variables (read via `document.body.classList`), so they cannot be overridden per view this way.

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

**Card gap is no longer a `cssClasses` case**: `cardGap` is a per-view setting. `applyViewContainerStyles()` writes `--dynamic-views-card-spacing-desktop|-phone` as an inline style on the container, which beats any `cssClasses` helper class by specificity. Use the Card gap slider instead (desktop and tablet — the phone gap is fixed).

## Resolution order

Settings resolve through layered merges. Highest priority wins.

`config.get()` > `template` > `VIEW_DEFAULTS` (with the layout's own `minimumColumns` default) > `pluginSettings`

See [settings-resolution.md](../arch/settings-resolution.md) for the full pipeline, sparse storage, type coercion, and invariants.

## Trim letterbox bars

`Trim letterbox bars` (`trimLetterboxBars`) is a plugin setting on the Images page, naming the views where the empty space above and below contained cover and poster images is removed. Views it does not name keep the full height set by the image ratio slider.

Grid trims **per row**, not per card: the row resolves to its tallest image via `--row-cover-aspect-ratio` / `--row-poster-aspect-ratio`, so a shorter image beside a taller one still shows bars. Masonry trims per card, so bars disappear entirely there.

Crop fit produces no bars, so the setting is inert outside `Contain`.

## Caveats

- **Sparse storage**: A view key equal to its default is dropped from the `.base` file the next time the view is repaired — its first visible render after the file is opened — except `cardSize`, `imageFit`, `minimumColumns` and any key the active template names. Plugin settings and templates store only non-default values, and an empty template is dropped at load and leaves `data.json` on the next save — see [settings-resolution.md](../arch/settings-resolution.md#stored-template-cleanup).
- **No `getGlobalSettings`/`setGlobalSettings`**: These methods do NOT exist on `persistenceManager`. Use `getPluginSettings`/`setPluginSettings` instead.
- **Bases YAML re-parse**: Editing a `.base` file requires closing and reopening the leaf for changes to take effect. `openFile` on the same leaf does NOT re-parse.
- **minimumColumns coercion**: Bases YAML stores `'one'`/`'two'` strings; internal types use `1`/`2` numbers. A hand-written `1`/`2` is read too, and rewritten to the string on the view's next repair, since the dropdown shows only its own strings.
- **Qualified property ids**: `titleProperty`, `subtitleProperty` and `textPreviewProperty` are blanked unless their value is displayed, tested against `config.getOrder()` the way Obsidian's own `getAsPropertyId` reads a stored id: a value carrying a Bases prefix (`note.`, `file.`, `formula.`) as is, a bare `file` as the file itself, and any other bare name as the note property of that name. A bare `summary` is therefore read as the displayed `note.summary` property, not blanked — the property must still be present in `order` at all, but a hand-edited bare name resolves correctly rather than needing the qualified form. The Bases property picker in the settings panel does its own, separate lookup: it matches the stored value against its filtered candidates by exact id, and a bare value that misses shows as the raw name beside a question-mark icon rather than the correct selection — never blank — until the picker is used to re-select the property. This reading is resolution-time only; the `.base` file itself is never rewritten.
- **`urlProperty` pane targeting**: the URL button, and bare URLs rendered in property rows and subtitles, follow the same modifier keys as file opens — Mod for a new tab, Mod+Alt for a split, Mod+Alt+Shift for a new window — and land in the counterpart pane when the base's tab is pinned. Whether the click lands in an Obsidian pane at all, or falls through to the system browser, is decided by the Web viewer core plugin, not by this setting.
- **Stale config guards**: Obsidian fires duplicate `onDataUpdated()` callbacks with stale values. `imageFormat` and `propertyNames` have guards — see [settings-resolution.md](../arch/settings-resolution.md).
- **One setting, one property**: `imageProperty`, `iconProperty` and `urlProperty` each name a single property. A picker only ever writes one; a comma in a hand-edited `.base` resolves to the first name and the rest are ignored, with no fall-through when that first property is empty.
- **One property, one text role**: `titleProperty`, `subtitleProperty` and `textPreviewProperty` each render the property's own text on the card in place of its row, so the pickers are mutually exclusive — choosing a property for one removes it from the other two. A subtitle stored while the title is empty is inert and reserves nothing. A collision that reaches storage anyway — via that inert window, or a hand-edited `.base` — is resolved at read time in the fixed precedence title, subtitle, text preview: the first role keeps the property, the later ones resolve to empty. The file is not rewritten. `urlProperty` is not a text role, and may share its property with any of the three.
- **Image, icon and URL properties accept any property**: only the text roles are gated on the view displaying their property. `imageProperty`, `iconProperty` and `urlProperty` read their property whether or not it is in `config.getOrder()`, and never drop its row — a property in the order shows as a row and also drives the image, glyph or URL button. Bases' search box matches only displayed properties, so it does not find a value an undisplayed one supplies.
- **Titleless views**: A card renders no title when `titleProperty` is cleared, or when the property it names is absent from the view's property order. The subtitle follows: it blanks with the title, so no card has a subtitle alone. `repairConfig()` seeds `titleProperty: file.name` on the first visible render that initializes a view — embedded or standalone, since the pass runs against the view's own config either way — marks it initialized in the same pass, and never seeds it again. A cleared title stays cleared: the seed runs only on a view that has never been initialized, and the view carries `newView: false` from then on.
