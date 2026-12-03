---
permalink: icon
description: Show a Lucide icon, color, text, or small image on Grid and Masonry cards, from a property of each note.
---
Cards in a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view can show a small icon, taken from a property. You set this up in the **Icon** section of the [View settings](https://obsidian.md/help/bases/views#View+settings).

**Icon property** sets the property that holds each note's icon: a Lucide icon, text, image, or color. For every value and how it shows, refer to [[#Accepted values]]. If the property holds a list, the icon comes from its first item.

**Icon property** lists your properties and [formulas](https://obsidian.md/help/formulas), whether or not they're selected in the ![[lucide-list.svg#icon]] **Properties** menu. If the property is selected in the ![[lucide-list.svg#icon]] **Properties** menu, the card also shows it as a property row. To show it only as the icon, deselect it there.

- **Position** places the icon. **Title** is available only when the view shows a title. If it's still missing after you set one, reopen the view settings.
- **Color** applies to Lucide icons and text; emoji keep their own colors. To learn about **Custom** and **Property** colors, refer to [[Card colors]].

## Accepted values

The icon can display attachments, external images, colors, icons, and text.

A [formula](https://obsidian.md/help/formulas) can return any of these values.

> [!tip]- Show elsewhere on the card
> To show any of these values as the card's image instead, refer to [[Image]]. To show an icon or image in a property row, refer to [[Properties#Show icons and images]].

### Attachments

A link to a local [attachment](https://obsidian.md/help/attachments), such as `[[rocket.svg]]`, or its path, such as `Attachments/rocket.svg`, shows the image at icon size.

A Markdown link to an image, such as `![Rocket](rocket.svg)` or `[Rocket](rocket.svg)`, shows the image at icon size only while [[Frontmatter Markdown Links]] is enabled.

The following file types are supported: `.avif`, `.bmp`, `.gif`, `.jpeg`, `.jpg`, `.png`, `.svg`, `.webp`, and `.ico`.

### External images

An external link (URL), such as `https://obsidian.md/favicon.ico`, shows the image at icon size. A Markdown link to an external image, such as `[Favicon](https://obsidian.md/favicon.ico)`, shows it only while [[Frontmatter Markdown Links]] is enabled.

The same file types are supported as for [[#Attachments|attachments]].

### Colors

A color, such as `#ffc0cb`, `pink`, or `rgb(255 192 203)`, shows as a circle filled with the color.

### Icons

One or more emoji, such as `📚`, or a [Lucide](https://lucide.dev/icons/) icon name, such as `book-open` or `lucide-book-open`, shows the icon.

> [!tip]- Pick icons for your notes
> To pick an emoji or Lucide icon from a list and save it to a property, use a community plugin like [[Pretty Properties]] or [[Notebook Navigator#Show note icons and colors on cards|Notebook Navigator]]. Note that icon packs downloaded in Notebook Navigator won't work with Dynamic Views.

### Text

Text, such as `★★★★★`, `2026`, or `Draft`, shows as written, and can include [[#Icons|emoji]]. At **Top** and **Title**, the card shows the whole text, ending in an ellipsis (…) if it's too long. At **Left**, it shows only the first character or emoji.

Links and URLs don't show as text. A color name, such as `Gold`, shows the [[#Colors|color]], and an icon name, such as `star`, shows the [[#Icons|icon]]. To show the word instead, use [`html("Gold")`](https://obsidian.md/help/bases/functions#%60html()%60) in a formula.
