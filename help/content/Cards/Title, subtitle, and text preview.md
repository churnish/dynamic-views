---
permalink: card-text
description: Set up the title, subtitle, and text preview of Grid and Masonry cards, open files from the title, and show file types.
---
Each ![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry** card can show a title, a subtitle, and a text preview. You choose the property for each one in the [View settings](https://obsidian.md/help/bases/views#View+settings).

## Choose card text

- **Title** — select the property in **Title property**.
- **Subtitle** — select the property in **Subtitle property**. The **Subtitle** settings appear once the view has a title. Use **Position** to show the subtitle above or below the title.
- **Text preview** — select the property in **Text preview property**. By default, cards without a value for this property show the beginning of the note's content instead. Turn off **Show note content if property unavailable** to leave those cards without a text preview.

These settings only list properties that are selected in the ![[lucide-list.svg#icon]] **Properties** menu. To use a property, select it in the ![[lucide-list.svg#icon]] **Properties** menu first. If you later deselect it there, the cards stop showing it; select it again to show it in the same place.

Each property can fill only one of these places, so a property you select for one of them doesn't appear in the others.

The title, subtitle, and text preview each have a **Color** setting in their section. For more information, refer to [[Card colors]].

## Limit the number of lines

Under **Title**, **Subtitle**, and **Text preview**, use **Lines** to set the maximum number of lines each one shows. Text that doesn't fit is cut off.

| Text | Lines | Default |
| --- | --- | --- |
| Title | 1 to 5 | 2 |
| Subtitle | 1 to 5 | 2 |
| Text preview | 1 to 10 | 5 |

## Arrange the title and text preview

The title and the text preview appear on cards at the positions of the **Title property** and the **Text preview property** in the ![[lucide-list.svg#icon]] **Properties** menu. Properties above either one in the menu appear above it on cards, and properties below it appear below it.

To move a property in the ![[lucide-list.svg#icon]] **Properties** menu, drag it by its icon, or select it with the arrow keys and press `Alt+↑` or `Alt+↓` (Windows and Linux) or `Option+↑` or `Option+↓` (macOS).

Cards that show note content because their text preview property is empty or missing keep the text preview in the same position. In a view with no **Text preview property**, property rows appear below the note content, except rows above the title property, which still appear above the title.

The subtitle can only appear directly above or below the title, wherever its property is in the menu. To choose which, use **Position** under **Subtitle**.

## Omit the first line of note content

When the text preview shows the beginning of the note's content, **Omit first line in text preview** in **Settings → Dynamic Views → Text** decides whether it leaves out the first line of the note below its properties. Like all settings there, it applies to all views.

- **Always** — leaves out the first line.
- **If matches title** — leaves out the first line when it's the same as the note name or the card's title, ignoring formatting such as bold. This is the default.
- **Never** — keeps the first line.

A code block, math block, comment, footnote or link reference definition, or HTML block such as `<pre>` or `<script>` at the top of the note doesn't count as the first line. Neither does a line of HTML tags that show nothing on their own, such as `<div>`.

A text preview that shows the value of **Text preview property** always keeps its first line.

## Open files from the title

By default, selecting anywhere on a card opens its file. To open it in a new tab, select the card with the middle mouse button, or hold a [modifier key](https://obsidian.md/help/tabs#Open+a+link) while selecting it. To open files only from the card's title, turn on **Open files from title** in **Settings → Dynamic Views → Text**. You can then select text on the cards, for example to copy it.

[Page preview](https://obsidian.md/help/plugins/page-preview), the file's context menu, and [dragging](https://obsidian.md/help/drag-and-drop) the file work from the title instead of from the whole card.

In a view with no **Title property**, this setting has no effect, and selecting a card opens its file. A card whose **Title property** is empty or missing shows a dash as its title, and the dash opens the file.

## Show the file type

To show a label with the file extension, such as `PDF`, before the title of cards for files that aren't Markdown notes, such as PDFs, images, and canvases, turn on **Show file type badge** in **Settings → Dynamic Views → Text**. The label replaces the extension at the end of a `file name` title, and also shows when the title leaves the extension out, such as with `file base name`.

## Add line breaks

The title, subtitle, and text preview keep the line breaks in the value of a [text property](https://obsidian.md/help/properties#Text). To add line breaks to a value, edit the note's properties in [Source view](https://obsidian.md/help/edit-and-read#Source+mode). After the property name, enter `|` or `|-`, and then write each line of the value on its own indented line below it:

```yaml
---
subtitle: |-
  Second edition
  Translated from Japanese
summary: |-
  Notes from the first reading.

  Questions to bring to the book club.
---
```

On the card, each line break starts a new line and counts toward the **Lines** limit:

- **Title** and **Subtitle** — with **Lines** set to 1, they only show the text before the first line break.
- **Text preview** — an empty line starts a new paragraph. The space between two paragraphs takes up one line of the **Lines** limit, and several empty lines in a row leave the same space as one.

Line breaks only show when they come from the property value:

- When the text preview shows note content, the content appears as one continuous paragraph.
- Property rows show line breaks as spaces.
