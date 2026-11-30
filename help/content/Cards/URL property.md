---
permalink: url-button
description: Show a button on each card that opens the URL stored in a property of its note.
---
If your notes store URLs in a property, such as the address of a web page, each card can show a button that opens its note's URL.

%% TBA: Screenshot %%

In the [View settings](https://obsidian.md/help/bases/views#View+settings), under **Properties**, set **URL property** to the property that holds the URLs. Once you set it, each card shows a URL button ![[lucide-arrow-up-right.svg#icon]] in its upper-right corner. To turn the button off, clear **URL property**.

A card shows the button only when the property holds a full URL, such as `https://obsidian.md` rather than `obsidian.md`. If the property holds a list, the button uses the first item.

> [!tip]- Open more than web pages
> The URL doesn't have to point to a web page. For example, an [Obsidian URI](https://obsidian.md/help/uri) such as `obsidian://search?vault=Notes&query=tag%3A%23recipes` searches your vault for every note tagged `#recipes`.

## Use the URL button

- **Open the URL** — select the button. If the [[Web viewer]] core plugin is enabled and its **Open external links** setting is on, a web page opens in Web viewer. Otherwise, it opens in your web browser.
- **See the URL** — hover over the button.
- **Drag the URL** — drag the button to drop its URL, for example into a note.
- **Show more actions** — open the button's context menu to show Obsidian's actions for the URL, along with the menu for the card's file.

In Web viewer, a web page opens in a new tab. You can hold the [modifier keys for links](https://obsidian.md/help/tabs#Open+a+link) to open it in a new [tab group](https://obsidian.md/help/tabs#Organize+your+tabs+and+windows) or a new [window](https://obsidian.md/help/pop-out-windows) instead. If the base's tab is pinned and you hold no modifier key, the web page opens in another tab group when one is open in the window, and otherwise in a new tab.
