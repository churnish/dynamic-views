---
permalink: notebook-navigator
description: Reveal files, folders, and tags in Notebook Navigator, create bases from its folder menu, and show its note icons and colors on cards.
---
[Notebook Navigator](https://community.obsidian.md/plugins/notebook-navigator) is a community plugin that adds an alternative file browser for your vault. When Notebook Navigator is installed and enabled, Dynamic Views can work with it in the following ways.

## Reveal files, folders, and tags

By default, when you select a [tag](https://obsidian.md/help/tags), Dynamic Views opens vault search for that tag. When you select a folder or file name, Dynamic Views reveals it in the [File explorer](https://obsidian.md/help/plugins/file-explorer). To reveal them in Notebook Navigator instead, select what to reveal in **Reveal in Notebook Navigator**, under **Integrations** in **Settings → Dynamic Views → Other**:

- **Files and folders** — folder and file names in `file path` and `folder` properties.
- **Tags** — tags in `tags` and `file tags` properties.
- **Files, folders, and tags** — all of the above.
- **None** — nothing. This is the default.

If Notebook Navigator isn't enabled, Dynamic Views searches for tags and reveals files and folders in the File explorer as usual.

## Create a base from a folder

To create a base with a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view in a folder, open the folder's context menu in Notebook Navigator and select ![[lucide-grid-2x2.svg#icon]] **New Grid base** or ![[lucide-panels-right-bottom.svg#icon]] **New Masonry base**. The new view starts with your [[Default view settings]].

To remove these commands, turn off **Folder commands** in **Settings → Dynamic Views → Other**. This also removes them from the [File explorer](https://obsidian.md/help/plugins/file-explorer).

## Show note icons and colors on cards

Notebook Navigator can save the icon, color, and background color you set for a note as properties in that note. Cards can then show them.

1. In **Settings → Notebook Navigator → Frontmatter fields**, turn on **Use frontmatter metadata**. Notebook Navigator then saves the icons and colors you set to the properties named in **Icon field**, **Color field**, and **Background field**. By default, these are `icon`, `color`, and `background`.
2. In the [View settings](https://obsidian.md/help/bases/views#View+settings) of your ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view:
	- To show the icon, under **Icon**, set **Icon property** to the property with the icons.
	- To color the title, under **Title**, set **Color** to **Property**. Then set **Color property** to the property with the colors.
	- To color the card background, under **Card**, set **Background color** to **Property**. Then set **Background color property** to the property with the background colors.

For more on these settings, refer to [[Icon]] and [[Card colors#Color each card from a property]].
