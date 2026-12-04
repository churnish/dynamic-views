---
permalink: images/poster
description: Fill Grid and Masonry cards with an image, show the card's text over it, and set the height of Poster cards.
---
With the **Poster** format, the image fills the whole card, and the card content shows over it, either always or only when you [[#Interact to show details|interact with the card]]. The card is sized to the image, not to its content. To use it, set **Format** to **Poster** in the **Image** section of the [View settings](https://obsidian.md/help/bases/views#View+settings) of a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view.

%% TBA: Screenshot %%

To choose where images come from, refer to [[Image]].

## Settings

These settings appear below **Format** while it's set to **Poster**.

### Display mode

- **Fade** — a gradient rises from the bottom of the card, and the text sits at the bottom. This is the default.
- **Overlay** — the whole image is tinted and slightly blurred, and the text starts at the top of the card.

%% TBA: Screenshot %%

### Tint

**Tint** sets the color of the gradient or overlay, and the text on the card changes color to stand out against it.

- **Dark** — a dark gradient or overlay, with light text.
- **Light** — a light gradient or overlay, with dark text.
- **Adapt to color scheme** — **Dark** when Obsidian uses a dark [color scheme](https://obsidian.md/help/appearance#Color+scheme), and **Light** when it uses a light one. This is the default.

### Interact to show details

By default, **Interact to show details** is off, and the card content always shows, along with the gradient or overlay. Content that doesn't fit in a card is hidden.

When it's on, the card shows only its image until you interact with it:

- On desktop, hover over the card to show its content.
- On mobile, tap the card. Once its content shows, tap the title to open the note. If the card has no title, touch and hold it, and then select **Open link** on a phone or **Open in new tab** on a tablet. To hide the content again, tap the card. Showing the content of another card in the view hides it on the first.

Content that doesn't fit in the card scrolls once it shows.

In ![[lucide-grid-2x2.svg#icon]] **Grid**, a card with no image always shows its content, and hides content that doesn't fit, whether this setting is on or off.

### Fit

- **Crop** — the image fills the card, and the parts that don't fit are cut off. This is the default.
- **Contain** — the whole image shows inside the card, which can leave empty space around it.

With **Fit** set to **Contain**, an image wider than the card leaves empty bars above and below it. **Trim letterbox bars** in **Settings → Dynamic Views → Images** shrinks these bars. In ![[lucide-grid-2x2.svg#icon]] **Grid**, the cards in a row stay the same height, so the bars shrink only as far as the row's tallest image allows.

### Ratio

The **Ratio** slider sets the height of every Poster card, as a multiple of its width. For example, at a **Ratio** of 1.5, a card 200 pixels wide is 300 pixels tall. **Ratio** ranges from 0.25 to 2.5, and is 1 by default.

In ![[lucide-grid-2x2.svg#icon]] **Grid**, cards with no image also take the height **Ratio** sets, so rows stay even. In ![[lucide-panels-right-bottom.svg#icon]] **Masonry**, a card with no image is as tall as its content.

## Zoom on hover

On desktop, the poster zooms in slightly while you hover over the card. To keep the poster still, turn on **Disable hover zoom** in **Settings → Dynamic Views → Images**.
