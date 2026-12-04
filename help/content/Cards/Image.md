---
permalink: images
description: Choose where Grid and Masonry card images come from, which values they accept, and where they sit on the card.
---
The **Image** section of the [View settings](https://obsidian.md/help/bases/views#View+settings) of a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view decides what each card shows as its image.

## Choose where images come from

**Image property** sets the property that holds each note's images, such as a link to a local [attachment](https://obsidian.md/help/attachments) or an external link (URL). For every value it accepts, refer to [[#Accepted values]]. A [list property](https://obsidian.md/help/properties#List) can hold several images.

- The setting lists your properties and [formulas](https://obsidian.md/help/formulas), whether or not they're selected in the ![[lucide-list.svg#icon]] **Properties** menu.
- If the property is selected in the ![[lucide-list.svg#icon]] **Properties** menu, the card also shows it as a property row. To show it only as the image, deselect it there.

**Show file images** decides when images [embedded](https://obsidian.md/help/embeds#Embed+an+image+in+a+note) in the note appear:

- **Always** — show the images from the property, followed by the images embedded in the note.
- **If property unavailable** — show the images embedded in the note only when the image property has no images or a note does not have it.
- **Never** — show only the images from the property.

A card shows up to 10 images. When the base lists an image file rather than a note, its card shows that image, unless **Show file images** is **Never**.

An image embedded with `#invert`, such as `![[Drawing.png#invert]]`, appears inverted on cards while Obsidian uses a dark [color scheme](https://obsidian.md/help/appearance#Color+scheme), as it does in the note.

> [!info]+ Card links and YouTube videos
> Images embedded in the note include the images of [[Link Embed and Auto Card Link|card links]] and the thumbnails of embedded [[YouTube]] videos, unless **Show card link images** or **Show YouTube thumbnails** is turned off in **Settings → Dynamic Views → Other**.

## Choose an image format

**Format** decides where the image sits on the card, and which settings appear below it. **Thumbnail** is the default.

| Format | Description |
| --- | --- |
| [[Image formats/Thumbnail\|Thumbnail]] | A small image next to the text preview |
| [[Image formats/Cover\|Cover]] | Along the top, bottom, left, or right edge of the card |
| [[Image formats/Poster\|Poster]] | Fills the whole card, which is sized to the image, with the card's text over it |
| [[Image formats/Backdrop\|Backdrop]] | Fills the whole card, which is sized to its text, behind the text |

**Format** and the settings below it are hidden while no card can show an image: when **Image property** is empty and **Show file images** is **Never**.

## Accepted values

All [[#Choose an image format|image formats]] can display attachments, external images, colors, icons, and text.

A [formula](https://obsidian.md/help/formulas) can return any of these values.

If the property holds a list, the card shows up to 10 of its images. If the list starts with a color, icon, or text, the card shows only that first value instead.

A color, icon, or text replaces the images [embedded](https://obsidian.md/help/embeds#Embed+an+image+in+a+note) in the note even when **Show file images** is **Always**.

> [!tip]- Show elsewhere on the card
> To show any of these values as a small icon on the card instead, refer to [[Icon]]. To show an icon or image in a property row, refer to [[Properties#Show icons and images]].

### Attachments

A link to a local [attachment](https://obsidian.md/help/attachments), such as `[[sunset.jpg]]`, or its path, such as `Attachments/sunset.jpg`, shows the image. See [[#Accepted file formats]].

A Markdown link to an image, such as `![Cover](cover.jpg)` or `[Cover](cover.jpg)`, shows the image only while [[Frontmatter Markdown Links]] is enabled.

### External images

An external link (URL), such as `https://obsidian.md/images/banner.png`, shows the image. A Markdown link to an external image, such as `[Banner](https://obsidian.md/images/banner.png)`, shows it only while [[Frontmatter Markdown Links]] is enabled. See [[#Accepted file formats]].

### Colors

A color, such as `#ffc0cb`, `pink`, or `rgb(255 192 203)`, fills the card image's place.

### Icons

One or more emoji, such as `📚`, or the name of a supported [Lucide](https://lucide.dev/icons/) icon.

> [!tip]- Pick icons for your notes
> To pick an emoji or Lucide icon from a list and save it to a property, use a community plugin like [[Pretty Properties]] or [[Notebook Navigator#Show note icons and colors on cards|Notebook Navigator]]. Note that icon packs downloaded in Notebook Navigator won't work with Dynamic Views.

### Text

Text, such as `★★★★★`, `2026`, or `Draft`, shows as written, and can include [[#Icons|emoji]].

Links and URLs don't show as text. A color name, such as `Gold`, shows the [[#Colors|color]], and an icon name, such as `star`, shows the [[#Icons|icon]]. To show the word instead, use [`html("Gold")`](https://obsidian.md/help/bases/functions#%60html()%60) in a formula.

## Accepted file formats

Attachments and external images can be `.avif`, `.bmp`, `.gif`, `.jpeg`, `.jpg`, `.png`, `.svg`, `.webp`, and `.ico` files.

## Dim images in dark mode

To make card images less bright while Obsidian uses a dark [color scheme](https://obsidian.md/help/appearance#Color+scheme), turn on **Dim images in dark mode** in **Settings → Dynamic Views → Images**. Thumbnail, cover, and poster images fade, and return to full brightness while you hover over or press the card. Backdrops, which are already tinted, and colors, icons, and text don't change.

## Speed up views with large images

Large photos, such as those taken with a phone camera, can make a view with many images slow to load and scroll. To speed it up, show smaller copies of your images.

> [!tip]- Resize images
> The [Featured Image](https://community.obsidian.md/plugins/featured-image) community plugin can save a resized copy of the first image in each note, and store its path in a property. Set up Featured Image to save resized images, then select the property that holds their paths as the **Image property**.
