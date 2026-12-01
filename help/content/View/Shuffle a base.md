---
permalink: shuffle
description: Put the results of the view you're on in random order, from the ribbon or with a command.
---
You can put the results of a view in a base in random order. Each time you shuffle, the results get a new random order.

%% TBA: Video %%

**Ribbon:**

- Select **Shuffle base** ![[lucide-shuffle.svg#icon]] in the [ribbon](https://obsidian.md/help/ribbon).

**Command palette:**

1. Open the [Command palette](https://obsidian.md/help/plugins/command-palette).
2. Select **Dynamic Views: Shuffle base**.

> [!tip]- Works in any view
> Shuffling works in every view of a base, whatever its layout, not just ![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry**.

The command is listed only while a base is open and visible. To run it with a keyboard shortcut, assign it a [hotkey](https://obsidian.md/help/hotkeys).

If the active tab isn't a base, the view that's shuffled is the first base that's visible, starting from the left.

The shuffled order isn't saved. It resets when you change how the view is sorted, switch to another view, or reopen the base.

> [!tip]- Shuffle each time the view loads
> To shuffle the results each time the view loads, sort the view by a formula property set to [`random()`](https://obsidian.md/help/bases/functions).
