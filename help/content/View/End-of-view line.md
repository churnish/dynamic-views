---
permalink: end-of-view-line
description: Learn when the line below the last batch of cards in a Grid or Masonry view appears.
---
![[lucide-grid-2x2.svg#icon]] **Grid** and ![[lucide-panels-right-bottom.svg#icon]] **Masonry** views load cards in batches as you scroll. When a view has loaded all of its cards, a horizontal line appears below the last batch to show that there are no more cards to load.

%% TBA: Screenshot %%

The line doesn't appear in a [base you place in a note](https://obsidian.md/help/bases/create-base#Embed+a+base).

> [!tip]- Hide the line
> To hide the line in every view, add a [[CSS snippets|CSS snippet]] with this rule:
>
> ```css
> .dynamic-views-end-indicator {
>   display: none;
> }
> ```
