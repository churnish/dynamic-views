---
permalink: date-and-time
description: Set how dates and times look on Grid and Masonry cards, choose created and modified time properties, and match timestamps to the sort.
---
![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry** cards show date and time values in the formats you choose. The settings for this are under **Settings → Dynamic Views → Date and time**, and apply to all views.

## Choose created and modified times

Dynamic Views keeps two timestamps for each note: when it was created and when it was last modified.

- **Created time property** — the property that holds the note's creation time. Leave it empty to use the file creation time.
- **Modified time property** — the property that holds the note's modification time. Leave it empty to use the file modification time.

When **[[Properties#Show property names|Property names]]** is set to **Hidden** in the [View settings](https://obsidian.md/help/bases/views#View+settings), a property row with a timestamp shows a calendar icon ![[lucide-calendar.svg#icon]] for the created time and a clock icon ![[lucide-clock.svg#icon]] for the modified time in place of the name.

## Set date and time formats

Under **Formats**, enter a [Moment](https://momentjs.com/docs/#/displaying/format/) format for each kind of value, for example `YYYY-MM-DD`. Leave a format empty to use the format of your language and region.

- **Date & time format** — for [date & time](https://obsidian.md/help/properties#Date+%26+time) properties.
- **Date format** — for [date](https://obsidian.md/help/properties#Date) properties.
- **Time format** — for timestamps shortened to their time. This setting appears when **Shorten recent timestamps** is on.

## Shorten timestamps

- **Shorten recent timestamps** — a timestamp from today shows only its time.
- **Shorten past timestamps** — a timestamp from before today shows only its date.

Shortening applies to the created and modified timestamps in property rows. The title, subtitle, and text preview always show the full date and time, and so does a timestamp in the future.

## Match timestamps to the sort order

With **Match timestamp to sort order** turned on, property rows show the timestamp that the view is sorted by. If you sort the view by created time, a property row that would show the modified time shows the created time in its place, and the other way around.

The setting follows these rules:

- Only the first [sort](https://obsidian.md/help/bases/views#Sort+and+group+results) in the ![[lucide-arrow-up-down.svg#icon]] **Sort** menu counts. When the view isn't sorted by created or modified time, nothing changes.
- The created and modified times are the ones you choose in [[#Choose created and modified times]].
- The [[Title, subtitle, and text preview|title, subtitle, and text preview]] always show the timestamp you chose for them.
- When the card already shows both timestamps, in its property rows, title, or subtitle, property rows don't switch.
