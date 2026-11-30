---
permalink: default-settings
description: Save view settings as the starting point for new Grid or Masonry views, and reset them to the built-in defaults.
---
You can save the [View settings](https://obsidian.md/help/bases/views#View+settings) of a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view as default settings. New views with the same layout then start with those settings instead of the built-in defaults.

![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry** each have their own default settings. Saving the settings of a view only changes the default settings for new views of the same layout.

## Save default settings

In the [View settings](https://obsidian.md/help/bases/views#View+settings), under **View**, turn on **Save as default settings**.

The settings are saved, and a notice confirms it. The next time you open the view settings, **Save as default settings** is off again. To save the view settings again after you change them, turn it on again. Each save replaces the default settings for that layout.

**Save as default settings** isn't available for a base written in a note as a [code block](https://obsidian.md/help/bases/create-base#Embed+a+base+as+a+code+block).

## What default settings include

Default settings include the [View settings](https://obsidian.md/help/bases/views#View+settings) Dynamic Views adds, such as card size, title, text preview, properties, image, icon, card, and view settings. They don't include:

- Bases settings, such as filters, sort, group, and the properties a view shows.
- Plugin settings in **Settings → Dynamic Views**, which already apply to every view.

## How new views use default settings

A view starts with your default settings the first time it becomes a ![[lucide-grid-2x2.svg#icon]] **Grid** or ![[lucide-panels-right-bottom.svg#icon]] **Masonry** view, whether it's a new view or an existing view whose layout you change. To learn how to create a view or change its layout, refer to [[Create a Grid or Masonry view]].

After that, the view keeps its own settings. Saving or [[#Reset default settings|resetting]] default settings doesn't change them, and switching it between ![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry** doesn't apply the other layout's default settings.

A setting that picks a property to show as the card's [[Title, subtitle, and text preview|title, subtitle, or text preview]], such as **Title property**, takes effect only when the new view shows that property. To show a property, add it in the ![[lucide-list.svg#icon]] **Properties** menu of the [base's toolbar](https://obsidian.md/help/bases/views#Toolbar).

Default settings don't apply to bases written in a note as a [code block](https://obsidian.md/help/bases/create-base#Embed+a+base+as+a+code+block).

## Reset default settings

To go back to the built-in defaults for new views, select **Reset** next to **Reset default settings** in **Settings → Dynamic Views → Other**.

This removes the default settings for both ![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry**. Views that already exist keep their own settings.
