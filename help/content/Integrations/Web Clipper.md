---
permalink: web-clipper
description: Show the web pages you save with Obsidian Web Clipper as Grid and Masonry cards, with their links, favicons, descriptions, site names, and images.
---
[Obsidian Web Clipper](https://obsidian.md/clipper) saves web pages as notes, and a base of clipped pages makes a good ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view. If your Web Clipper [template](https://obsidian.md/help/web-clipper/templates) saves a page's details as properties, its card can show them:

%% TBA: Screenshot %%

| Page detail | Template variable | View setting | Shows as |
| --- | --- | --- | --- |
| Address | `{{url}}` | **URL property** | A button that opens the page. See [[URL property]]. |
| Favicon | `{{favicon}}` | **Icon property** | The card's icon. See [[Icon]]. |
| Description | `{{description}}` | **Text preview property** | The card's text preview. See [[Title, subtitle, and text preview]]. |
| Site name | `{{site}}` | **Subtitle property** | The card's subtitle. See [[Title, subtitle, and text preview]]. |
| Share image | `{{image}}` | **Image property** | The card's image. See [[Image]]. |

By default, when a page has no description, the text preview shows the start of the page's content (`{{content}}`) in the note instead.

To show the favicon in a property row or the subtitle instead, add a [formula](https://obsidian.md/help/formulas) such as `image(favicon)`, and select it in the ![[lucide-list.svg#icon]] **Properties** menu.

For other page details you can save, refer to [Variables](https://obsidian.md/help/web-clipper/variables).

> [!tip] To open clipped pages inside Obsidian, next to the base, use [[Web viewer]].

## Show the page's images

A clipped note keeps the images in the note's content. When **Show file images** is **Always**, the card shows them after the image from **Image property**, up to 10 images in all. For more information, refer to [[Image#Choose where images come from]].

## Mark pages as read

Add a [checkbox property](https://obsidian.md/help/properties#Checkbox), such as `read`, to your template, and select it in the ![[lucide-list.svg#icon]] **Properties** menu. Select the checkbox on a card to mark the page as read without opening its note.

%% TBA: Screenshot %%
