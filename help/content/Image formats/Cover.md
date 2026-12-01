---
permalink: images/cover
description: Show an image along one edge of Grid and Masonry cards, set its shape and fit, and flip through a card's images.
---
With the **Cover** format, each card shows its image along one of its edges, from one side of the card to the other. To use it, set **Format** to **Cover** in the **Image** section of the [View settings](https://obsidian.md/help/bases/views#View+settings) of a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view.

%% TBA: Screenshot %%

In ![[lucide-grid-2x2.svg#icon]] **Grid**, a card with no image shows an empty space where its cover would be. In ![[lucide-panels-right-bottom.svg#icon]] **Masonry**, a card with no image has no cover.

To choose where images come from, refer to [[Image]].

## Settings

These settings appear below **Format** while it's set to **Cover**.

### Position

- **Left** — along the left side of the card, from top to bottom. The card content sits to the right of the cover.
- **Right** — along the right side of the card, from top to bottom. The card content sits to the left of the cover. This is the default.
- **Top** — above the card content, across the full width of the card.
- **Bottom** — below the card content, across the full width of the card.

### Fit

- **Crop** — the image fills the cover, and the parts that don't fit are cut off. This is the default.
- **Contain** — the whole image shows inside the cover, which can leave empty space around it.

With **Fit** set to **Contain**, an image wider than its cover leaves empty bars above and below it. **Trim letterbox bars** in **Settings → Dynamic Views → Images** shrinks these bars on covers at the top or bottom of the card. In ![[lucide-grid-2x2.svg#icon]] **Grid**, the covers in a row stay the same height, so the bars shrink only as far as the row's tallest image allows. By default, **Trim letterbox bars** includes ![[lucide-panels-right-bottom.svg#icon]] **Masonry** only.

%% TBA: Screenshot %%

### Ratio

**Ratio** ranges from 0.25 to 2.5, and is 1 by default.

With **Position** set to **Top** or **Bottom**, **Ratio** sets the height of the cover, as a multiple of its width. For example, at a **Ratio** of 0.5, a cover 300 pixels wide is 150 pixels tall.

With **Position** set to **Left** or **Right**, **Ratio** sets the width of the cover instead. At a **Ratio** of 1, the cover takes half the width of the card, and at a **Ratio** of 0.5, a third. The card's content sets the card's height, and the cover fills it from top to bottom. A card with a cover on its left or right is at least 150 pixels tall.

## Flip through images

If a card has more than one image, you can flip through them in the cover. An icon ![[lucide-copy-mirrored.svg#icon]] in the lower-left corner of the cover shows that it has more than one image.

On desktop, **Cover navigation mode** in **Settings → Dynamic Views → Images** decides how you flip through images with a mouse, trackpad, or hovering pen:

- **Scrub** — move the pointer across the cover. Its position from left to right picks the image. When the pointer leaves the cover, it shows the first image again. This is the default.
- **Slide** — hover over the card to show arrows on the left and right of the cover, then select an arrow to slide to the previous or next image. You can also swipe left or right with two fingers on a trackpad. Moving past the last image returns to the first.

On a touchscreen, swipe left or right across the cover to move one image at a time. Swiping past the last image returns to the first.

By default, on mobile, swipes across cards don't open [sidebars](https://obsidian.md/help/sidebar), so swiping through images won't open a sidebar by accident. For more information, refer to [[Mobile#Stop swipes from opening sidebars|Stop swipes from opening sidebars]].

To keep covers on one image, turn on **Disable image navigation** in **Settings → Dynamic Views → Images**. The cover then shows the first image that loads.

## Zoom on hover

On desktop, the cover zooms in slightly while you hover over the card. To keep the cover still, turn on **Disable hover zoom** in **Settings → Dynamic Views → Images**.

## Open the image viewer

Select a cover to view its image in full screen. For more information, refer to [[Image viewer]].
