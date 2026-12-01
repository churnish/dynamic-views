---
permalink: images/thumbnail
description: Show a small image next to the text preview on Grid and Masonry cards, and set its size, shape, position, and fit.
---
With the **Thumbnail** format, each card shows its image as a small thumbnail next to its text preview. **Thumbnail** is the default format. To change the format, set **Format** in the **Image** section of the [View settings](https://obsidian.md/help/bases/views#View+settings) of a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view.

Property rows above and below the text preview stay above and below the thumbnail. A card with no text preview still shows its thumbnail, but a card with no image shows none.

%% TBA: Screenshot %%

To choose where images come from, refer to [[Image]].

## Settings

These settings appear below **Format** while it's set to **Thumbnail**.

### Size and Ratio

**Size** sets the width of the thumbnail. **Ratio** sets its height, as a multiple of its width. For example, at a **Size** of 80 and a **Ratio** of 1.5, a thumbnail is 80 pixels wide and 120 pixels tall.

| Setting | Range | Default |
| --- | --- | --- |
| **Size** | 64 to 128 pixels | 80 |
| **Ratio** | 0.25 to 2.5 | 1 |

### Position

- **Left** — to the left of the text preview.
- **Right** — to the right of the text preview. This is the default.
- **Top** — above the text preview.
- **Bottom** — below the text preview.

On a card without a text preview, a **Right** thumbnail sits on the right side of the card.

On narrow cards, a **Left** thumbnail moves above the text preview, and a **Right** thumbnail moves below it. Both then sit on the left side of the card.

### Fit

- **Crop** — the image fills the thumbnail, and the parts that don't fit are cut off. This is the default.
- **Contain** — the whole image shows inside the thumbnail, which can leave empty space around it.

## Flip through images

If a card has more than one image, you can flip through them in the thumbnail. An icon ![[lucide-copy-mirrored.svg#icon]] in the lower-left corner of the thumbnail shows that it has more than one image.

- With a mouse, a trackpad, or a hovering pen, move the pointer across the thumbnail. Its position from left to right picks the image. When the pointer leaves the thumbnail, it shows the first image again.
- On a touchscreen, swipe left or right across the thumbnail to move one image at a time. Swiping past the last image returns to the first.

By default, on mobile, swipes across cards don't open [sidebars](https://obsidian.md/help/sidebar), so swiping through images won't open a sidebar by accident. For more information, refer to [[Mobile#Stop swipes from opening sidebars|Stop swipes from opening sidebars]].

To keep thumbnails on one image, turn on **Disable image navigation** in **Settings → Dynamic Views → Images**. The thumbnail then shows the first image that loads.

## Open the image viewer

Select a thumbnail to view its image in full screen. For more information, refer to [[Image viewer]].
