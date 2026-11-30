---
permalink: cardlinks
description: Show the images of Link Embed and Auto Card Link previews on Grid and Masonry cards.
---
[Link Embed](https://community.obsidian.md/plugins/obsidian-link-embed) and [Auto Card Link](https://community.obsidian.md/plugins/auto-card-link) are community plugins that turn a web link in a note into a preview of the web page. Both save the preview in the note as a [code block](https://obsidian.md/help/syntax#Code+blocks), called a card link. Dynamic Views can show their images on ![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry** cards.

For example, Auto Card Link saves a card link like this:

````md
```cardlink
url: https://obsidian.md/
title: "Obsidian - Sharpen your thinking"
description: "The free and flexible app for your private thoughts."
host: obsidian.md
favicon: https://obsidian.md/favicon.ico
image: https://obsidian.md/images/banner.png
```
````

In the note, it shows like this:

![[Card link.png]]

## Show card link images

To show card link images on cards:

1. In **Settings → Dynamic Views → Other**, make sure **Show card link images** is on.
2. In the [View settings](https://obsidian.md/help/bases/views#View+settings), under **Image**, set **Show file images** to **Always**. With **If property unavailable**, card link images show only on cards whose **Image property** has no images.

Cards show a card link image like any other image [embedded](https://obsidian.md/help/embeds#Embed+an+image+in+a+note) in the note. For more information, refer to [[Image#Choose where images come from]].

The card link's `image` field can hold the URL of an image on the web, or a link to an image in your vault, such as `"[[banner.png]]"`.

The text of a card link, such as its title and description, doesn't appear in the card's [[Title, subtitle, and text preview|text preview]].

## Turn off card link images

To stop showing card link images on cards, turn off **Show card link images** in **Settings → Dynamic Views → Other**.
