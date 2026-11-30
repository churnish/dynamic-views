---
permalink: view-appearance
description: Set the card size, columns, card gap, background color, and height in notes of Grid and Masonry views.
---
These settings lay out the cards of a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view. **Card size** is at the top of the [View settings](https://obsidian.md/help/bases/views#View+settings), and the rest are in its **View** section.

## Set card size and columns

**Card size** sets the narrowest a card can be, from 50 to 800 pixels. The view fits as many columns of that width as it can, and then widens the cards to fill the row.

**Minimum columns** keeps the view from showing fewer columns than you choose, even when the cards become narrower than **Card size**:

- **One** — the default for ![[lucide-grid-2x2.svg#icon]] **Grid**.
- **Two** — the default for ![[lucide-panels-right-bottom.svg#icon]] **Masonry**.

When you switch a view between ![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry**, it keeps the number of columns it was showing, unless you've chosen **Minimum columns** yourself.

## Set the gap between cards

On desktop and tablet, **Card gap** sets the space between cards, from 0 to 64 pixels. The default is 8. It also sets the space between the cards and the edges of the view, which is never less than 12 pixels.

## Limit the height of a base in a note

**Embedded height** sets the maximum height of the view when the base is [embedded in a note](https://obsidian.md/help/bases/create-base#Embed+a+base), as a `.base` file or as a code block. The default is 800 pixels.

When the cards need more space, you scroll inside the view. To remove the limit, clear the field or enter `0`.

## Set a background color

**Background color** colors the area behind the cards:

- **Default** — your [theme](https://obsidian.md/help/themes)'s background.
- **Accent** or a theme color, such as **Red** or **Blue**.
- A named color scheme: **Flexoki**, **Ayu**, **Catppuccin**, **Everforest**, **Gruvbox**, **Nord**, **Rosé Pine**, or **Solarized**.
- **Custom** — a color of your choice, entered in **Custom background color**. It accepts the same values as the other custom color fields. For more information, refer to [[Card colors#Use a custom color]].

**Background color** has no effect on a base in a note, so the setting doesn't appear there.

## Other settings in the View section

- **CSS classes** — refer to [[CSS snippets#Style a single view]].
- **Save as default settings** — refer to [[Default view settings]].
