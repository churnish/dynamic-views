# Dynamic Views

Elegant grid and masonry card views for [Bases](https://help.obsidian.md/bases).

<img src="https://github.com/user-attachments/assets/e4aae73c-4388-4cc9-88e7-1d6798ebc05c" />

<img src="https://github.com/user-attachments/assets/d367680e-9857-4d28-8a8a-ce7c279d02a2" />

<img src="https://github.com/user-attachments/assets/5eda2513-c0dc-4d08-975d-931eb3afb99d" />

<img src="https://github.com/user-attachments/assets/f811aec9-8885-4783-afa6-c937f3617b98" />

## Features

- Display note images as thumbnails, covers, posters, or card backdrops
- Slide through images
- Open images in full screen
- Show text previews from note content
- Wrap long titles
- Scroll long properties horizontally
- Hide menus when scrolling on phone
- Customize everything

### Extras

- Position card images on top, bottom, left or right of text
- Position property names above, inline, or hide them
- Display properties stacked or side-by-side
- Select card text
- Fold sections when grouping by property
- Interactive checkbox properties
- Full keyboard navigation
- “Open URL ↗” card button
- “Open random file” and “Shuffle view” ribbon buttons
- Configure default view settings
- Customize typography, images, cards, dates and more from the plugin's own settings tab
- Apply [CSS snippets](https://obsidian.md/help/snippets#Writing+CSS+for+Obsidian:~:text=CSS%20classes) to individual views

And numerous other quality‑of‑life improvements over the default Bases Cards layout.

### Integrations

- Reveal files, folders and tags in [Notebook Navigator](https://community.obsidian.md/plugins/notebook-navigator)
- Show YouTube thumbnails
- Show [Auto Card Link](https://community.obsidian.md/plugins/auto-card-link) or [Link Embed](https://community.obsidian.md/plugins/obsidian-link-embed) images

### Network use

Dynamic Views requests images from the web only when a note's image or icon property names an `http(s)` URL or the note embeds one, plus YouTube thumbnails for videos a note embeds. Nothing else leaves the device.

## Styling

A [CSS snippet](https://obsidian.md/help/snippets#Writing+CSS+for+Obsidian:~:text=CSS%20classes) can target these classes to restyle card text and properties:

- `.card-title`, `.card-subtitle`, `.card-text-preview`
- `.property-name`, `.property-content`
- `.tag`
- `.bases-group-*` (group heading elements)

Scope a snippet to a single view by adding a class through its CSS classes setting — the class lands on the view's own container:

```css
.my-view .card-title {
  font-family: serif;
}
```

## Perfect for

- Mood boards
- Media libraries
- Image galleries
- Everyday notes
- [Web Clipper](https://obsidian.md/clipper)

## Installation

> **NOTE:** The plugin is in beta — things can break, or change drastically between releases. Please ensure your vault is regularly [backed up](https://help.obsidian.md/backup).

1. [Open **Dynamic Views** in Obsidian](https://churnish.github.io/http-protocol-redirector?r=obsidian://show-plugin?id=dynamic-views), or go to Settings → Community plugins → Browse and search for **Dynamic Views**.
2. Select “Install”, then “Enable”.

<details><summary>Install manually</summary>

Note: To get updates for **Dynamic Views**, you will have to check for and install them manually.

1. Download `manifest.json`, `main.js` and `styles.css` from the `Assets` of the [latest release](https://github.com/churnish/dynamic-views/releases).
2. Open the vault folder in the system file manager.
3. Navigate to your Obsidian config folder (`.obsidian` by default, hidden on most OSes).
4. Navigate to the `plugins` folder.
5. Create a folder titled `dynamic-views`.
6. Place the three files you downloaded in the new folder.
7. Reload plugins or app.
8. Enable **Dynamic Views** in Obsidian settings → Community plugins → Installed plugins.

</details>

## Support

- Have a question? [Start a discussion](https://github.com/churnish/dynamic-views/discussions).
- Have a feature request or found a bug? [Open an issue](https://github.com/churnish/dynamic-views/issues).
- [Contributors welcome](https://github.com/churnish/dynamic-views#contributing-ov-file).

## Credits

The theme in the screenshots is [Cupertino](https://community.obsidian.md/themes/cupertino).
