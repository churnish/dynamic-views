---
permalink: properties
description: Arrange the properties on Grid and Masonry cards, show them side by side, and hide the ones without a value.
---
![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry** cards show the properties you select in the ![[lucide-list.svg#icon]] **Properties** menu at the top of the base. On phones, ![[lucide-list.svg#icon]] **Properties** is inside the ![[lucide-settings.svg#icon]] **Display** menu.

Each property shows as a row on the card, except the properties you choose for the card's [[Title, subtitle, and text preview|title, subtitle, or text preview]]. These show in their own place on the card instead.

To color property names and values, use **Property name color** and **Property value color** under **Properties** in the [View settings](https://obsidian.md/help/bases/views#View+settings). For more information, refer to [[Card colors]].

To show a button on each card that opens the URL in a property, refer to [[URL property]].

To configure how date and date & time properties appear, refer to [[Date and time]].

## Arrange properties

Property rows appear on the card in the same order as in the ![[lucide-list.svg#icon]] **Properties** menu. To move a property, drag it by its icon to a new position in the menu, or select it with the arrow keys and press `Alt+↑` or `Alt+↓` (Windows and Linux) or `Option+↑` or `Option+↓` (macOS).

The places of the **Title property** and the **Text preview property** in the menu decide which rows appear above the title and the text preview. For more information, refer to [[Title, subtitle, and text preview#Arrange the title and text preview]].

## Show property names

**Property names**, under **Properties** in the [View settings](https://obsidian.md/help/bases/views#View+settings), sets where each property row shows the property's name:

- **Above** — on its own line, above the value.
- **Inline** — before the value, on the same line. This is the default.
- **Hidden** — not shown, so the row shows only the value. By default, properties with an empty value are then hidden too. See [[#Hide properties without a value]].

Names appear as the base shows them, so a property you rename in the base shows its new name on the cards too.

## Check off checkbox properties

A [checkbox property](https://obsidian.md/help/properties#Checkbox) shows as a checkbox in its property row. Select it to check or uncheck it, and the change is saved to the note's properties.

## Show properties side by side

You can show two properties next to each other on one line. The settings for this are under **Properties** in the [View settings](https://obsidian.md/help/bases/views#View+settings).

- **Show properties side by side** — pairs each property with the next one, in the order of the ![[lucide-list.svg#icon]] **Properties** menu.
- **Invert pairing for property** — lists properties that pair differently from the rest. Enter the property names as the base shows them, separated by commas, for example `status, rating`.

**Invert pairing for property** works the opposite way depending on **Show properties side by side**:

| Show properties side by side | Inverted properties |
| --- | --- |
| On | Keep a line of their own. |
| Off | Pair with a neighboring property. Two inverted properties next to each other pair together. |

For example, to show a date and a folder side by side while tags keep a line of their own, [[#Arrange properties|position]] `tags` above or below the two other properties, turn on **Show properties side by side**, then enter `tags` in **Invert pairing for property**.

Properties above and below the title property or the text preview property in the ![[lucide-list.svg#icon]] **Properties** menu never pair with each other. To pair them, rearrange the **Properties** menu so both are on the same side of the title property and the text preview property.

Each pair splits its line into two equal halves, and the second property starts in the middle. A property without a partner uses only the left half of its line when a pair sits on the same side of the title and the text preview, so it lines up with the pairs.

When cards aren't wide enough, the two properties of each pair stack on top of each other.

These settings are hidden when:

- The view displays fewer than two properties besides the ones used for the title, subtitle, and text preview.
- **Card size**, **Minimum columns**, and **Card gap** keep every card too narrow to show two properties side by side.

## Hide properties without a value

Two settings in **Settings → Dynamic Views → Text** hide property rows that have no value to show. Like all settings there, they apply to all views.

Turn on **Hide missing properties** to hide a property that the note doesn't have.

**Hide empty properties** decides when to hide a property whose value is empty:

- **Always**
- **If property names hidden** — only when **Property names** is set to **Hidden** in the [View settings](https://obsidian.md/help/bases/views#View+settings). This is the default.
- **Never**

A property that the note doesn't have also counts as empty, so **Hide empty properties** can hide it even when **Hide missing properties** is off. A property row that isn't hidden shows an em dash (—) in place of the value.

Only [note properties](https://obsidian.md/help/bases/syntax#Note+properties) can be missing. [File properties](https://obsidian.md/help/bases/syntax#File+properties), [formulas](https://obsidian.md/help/formulas), and `tags` never count as missing, but **Hide empty properties** hides them when they're empty. An empty [checkbox property](https://obsidian.md/help/properties#Checkbox) shows a checkbox, and never counts as empty.

## Separate list items

**List separator**, in **Settings → Dynamic Views → Text**, sets what appears between the items of a [list property](https://obsidian.md/help/properties#List) in property rows, the subtitle, the title, and the text preview. Enter any text, such as `, ` or ` · `. Spaces before and after the text are kept. When the field is empty, which is the default, a space separates the items.

[Tags](https://obsidian.md/help/tags) in property rows show as separate tags, without a separator.

> [!tip]- Use a different separator for one property
> To give one list property its own separator, create a [formula](https://obsidian.md/help/formulas) that combines its items with the [`join()` function](https://obsidian.md/help/bases/functions#%60join()%60). For example, for a note whose `authors` property lists Ann and Ben, `authors.join(" & ")` shows `Ann & Ben`. Then select the formula in the ![[lucide-list.svg#icon]] **Properties** menu instead of the property. The combined items show as one piece of text, so the **List separator** doesn't apply between them.

## Scroll long properties

By default, a property value that's too long for its line scrolls sideways, and its edge fades out to show there's more. To scroll it, swipe left or right on it with two fingers on a trackpad or one finger on a touchscreen, or hold `Shift` while turning a mouse wheel.

To keep each value on one line and cut it off with an ellipsis (…), turn on **Truncate long properties** in **Settings → Dynamic Views → Text**.

By default, on mobile, swipes across cards don't open [sidebars](https://obsidian.md/help/sidebar), so scrolling a property won't open one by accident. For more information, refer to [[Mobile#Stop swipes from opening sidebars|Stop swipes from opening sidebars]].

## Show icons and images

A property row can show an icon or an image from a [formula](https://obsidian.md/help/formulas). Use the [`icon()` function](https://obsidian.md/help/bases/functions#%60icon()%60) with the name of a supported [Lucide](https://lucide.dev/icons/) icon, or the [`image()` function](https://obsidian.md/help/bases/functions#%60image()%60) with a file path or URL. See [[Image#Accepted file formats]].

For example, this formula shows a check mark for finished books, and an open book for all others:

```js
if(status == "Finished", icon("circle-check"), icon("book-open"))
```

This formula shows the image in the `cover` property, or an icon when a note has no cover:

```js
if(cover, image(cover), icon("image-off"))
```

To show a formula on cards, select it in the ![[lucide-list.svg#icon]] **Properties** menu, like any other property.

- Icons and images are as tall as the text.
- In a [list property](https://obsidian.md/help/properties#List), each item draws its own icon or image.
- The [[Title, subtitle, and text preview|subtitle]] shows icons and images the same way.
- If an image doesn't load, the row shows its text or link instead.

> [!tip]- Show another property beside an icon or image
> To show another property in the same row, put it in a list with the icon or image. For example, for notes with a `duration` property, `[icon("clock"), duration]` shows a clock icon, then the note's duration.

> [!tip]- Pick icons for your notes
> To pick an emoji or Lucide icon from a list and save it to a property, use a community plugin like [[Pretty Properties]] or [[Notebook Navigator#Show note icons and colors on cards|Notebook Navigator]]. Note that icon packs downloaded in Notebook Navigator won't work with Dynamic Views.

> [!tip]- Show elsewhere on the card
> To show an icon or image as the card's image instead, select its property in **Image property**. To show it as a small icon on the card, select it in **Icon property**. Both can read an icon name or an image link straight from a regular property, such as `book-open` or `[[cover.jpg]]`. For more information, refer to [[Image]] and [[Icon]].
