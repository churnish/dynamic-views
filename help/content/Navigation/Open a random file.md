---
permalink: random-file
description: Open a random file from the results of the view you're on, from the ribbon or with a command.
---
You can open a random file from a view in a base, much like the [Random note](https://obsidian.md/help/plugins/random-note) core plugin opens a random note from your vault. The file is picked from the results of the view you're on.

**Ribbon:**

- Select **Open random file from base** ![[lucide-dices.svg#icon]] in the [ribbon](https://obsidian.md/help/ribbon).

**Command palette:**

1. Open the [Command palette](https://obsidian.md/help/plugins/command-palette).
2. Select **Dynamic Views: Open random file from base**.

> [!tip]- Works in any view
> Opening a random file works in every view of a base, whatever its layout, not just ![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry**.

The command is listed only while a base is open and visible. To run it with a keyboard shortcut, assign it a [hotkey](https://obsidian.md/help/hotkeys).

If the active tab isn't a base, the file is picked from the first base that's visible, starting from the left.

## Choose where the file opens

By default, the file opens in a new tab. To open it in the base's own tab instead, turn off **Open random file in new tab** under **Settings → Dynamic Views → Other**.

On desktop, hold `Ctrl` (Windows and Linux) or `Command` (macOS) when you select the [ribbon](https://obsidian.md/help/ribbon) button to do the opposite of the **Open random file in new tab** setting for that file. For other modifier keys, refer to [Open a link](https://obsidian.md/help/tabs#Open+a+link).

If the base's tab is pinned, the file opens in another [tab group](https://obsidian.md/help/tabs#Organize+your+tabs+and+windows) when one is open in the window, and otherwise in a new tab. To open random files next to a base, [pin](https://obsidian.md/help/tabs#Pin+a+tab) the base's tab and open another tab group beside it. Each random file then opens in the other tab group.
