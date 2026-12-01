# Publish theme

How Dynamic Views Help recreates the Obsidian Publish look of Obsidian Help (obsidian.md/help) on Quartz: every change made to Quartz's default look and behavior, and what each looks like now.

## Page frame

- **Background**: White in light mode, near-black (#101010) in dark mode.
- **Top spacing**: Site name, page title and right sidebar all start about 32px from the top. The same holds in a window 751–1000px wide.
- **Column positions**: From 1001 to 1360px wide: search box and page list 18px from the window's left edge, page text starting at 328px, right sidebar content 24px right of the text column (its left edge at 701px at 1001px). Wider: both side columns grow equally, the search box and page list staying 280px wide against the text column (at 1600px: search 119px in, text at 448px, right content 300px wide at 1224px).
- **Phone layout boundary**: At 750px wide and below, the 60px phone header with ☰ shows; at 751px the left column is back, 280px wide, with search 18px in and the page text at 328px, as on Help.
- **Right column boundary**: At 1001px wide the right column with theme switch, graph and outline appears, with search still 18px in and text at 328px. At 1000px it's gone and the language button and switch sit at the top right, 24px from the top and right edges. Widening across 1001px, the search box and page list stay put.
- **Text width**: Page text runs up to 704px wide, in an 800px column centered between the sidebars.
- **Margins between phone and desktop**: At 751–1000px wide, on both sites: the left column runs from the window's edge, 280px wide, its search field 18px in; the page text starts at 328px and stops 48px before the right edge, and nothing scrolls sideways.
- **Margins on phones**: At 390px wide: page text 24px from each side; the title starts 32px below the 60px header (92px from the top) and the first paragraph 32px below the title.
- **Graph on narrow windows**: At 1000px wide and below the graph disappears instead of moving under the page text, as Help hides its right column.
- **Scrolling past the ends**: Scrolling past the top or bottom of a page with a trackpad leaves the page and both sidebars in place, as on Help. On Help the page text still springs back inside its own box; here nothing moves. *(Differs from Obsidian Help.)*
- **Opening another page**: Opening another page from the sidebar after scrolling down a long page shows the new page already at its top, with no scroll-up animation, as on Help.
- **Narrowing the window**: A page loaded wide stays within the window when the window is narrowed.
- **Resizing the window**: A page loaded in a window 1000px wide or less shows the graph drawn at full size, not as an empty box, when the window is widened past 1000px. Resizing the window resizes the graph with its box, the enlarged graph included, and the dots stay where they are, recentered, with no new layout, as on Help; Quartz kept the width the graph was drawn at.

## Text

- **Fonts**: System fonts (San Francisco on Mac), no web fonts loading in. On a Mac, text looks as light as Help's (grayscale smoothing), not heavier.
- **Body text**: 16px, 1.5 line height, #222222 in light mode, #dadada in dark mode.
- **Page title**: 41.6px bold, 34.4px from the top, with 41.6px between it and the first paragraph (32px at 750px wide or less), as on Help; first paragraph starts at 126px.
- **Page title on narrow windows**: At 750px wide or less, where the left sidebar gives way to the phone header, the page title drops to 32px (38.4px line), as Help's does; H2 and smaller headings keep their sizes.
- **Headings**: H1–H6 sizes, weights and letter spacing match Obsidian's.
- **Heading link button**: Hovering an H2–H6 shows an 18px link icon after it at once, in faint gray (#ababab / #666666); hovering the icon turns it the accent purple. It hides at once when the pointer leaves. Clicking it copies the heading's link without scrolling the page or changing the address, and shows “Link copied to your clipboard” at the top right for 6 seconds: black at 90%, near-white 13px text, 8px corners, as on Help.
- **Space under headings**: A paragraph, list or callout starts 16px below any heading. A table starts further down, as on Help's Editing shortcuts page: 21.3px below an H3 and 27.7px below an H2.
- **H1 and H2 divider**: A thin gray line under each H1 and H2 in the page text, half the heading's size below its text.
- **Space above headings**: As on Help, 40px above a heading that follows a paragraph, list, quote, code block, diagram or table. After a callout, horizontal rule, display math or another heading: 1.5em above an H1 or H2 (35.1px for H2), 1.25em above an H3 or H4 (26.4px, 23.8px), 1em above an H5 and 16px above an H6. Headings written on consecutive lines with no blank line between get these smaller spaces between them, where Help, which keeps such a run in one block, puts 40px above each when the run follows a paragraph; no help page has such a run. *(Differs from Obsidian Help.)*
- **Inline code**: 14px in the system monospace font, on a #fafafa background (#232323 dark), 8px corners. Like the rest of the page text, it breaks inside a word only when that word alone is wider than the line.
- **Code blocks**: Code blocks, as on CSS snippets, match Help's Style guide page: the same #fafafa background (#232323 dark), 8px corners, no line numbers, no border. Hovering a block shows its copy button at once, and leaving hides it at once, with no fade.
- **Long lines in code**: Wrap at the code block's edge, as on Help, instead of scrolling sideways; a word wider than the block breaks.
- **Code spacing**: As on Help, the code sits 12px from the block's top and bottom and 16px from its sides, in 24px rows: a one-line block is 48px tall.
- **Copy button**: In the code block's top right corner, 6px in: a 34 by 30px button with no border or fill and an 18px two-squares copy icon in muted gray (#5c5c5c / #b3b3b3), plain arrow cursor. Hovering the button tints it 6.7% black (white in dark mode) at once. Clicking it turns the icon into a green check (#08b94e / #44cf6e) for 1 second, shown even if the pointer leaves the block, then back to the copy icon, as on Help.
- **Syntax colors**: Code is split into tokens by Prism, as on Help, and colored by Obsidian's token rules in Help's palette, so every language, Markdown included, matches Help's coloring instead of GitHub's: in CSS, selectors green (#08b94e / #44cf6e dark), property names cyan (#00bfbc / #53dfdd), values purple (#7852ee / #a882ff), punctuation gray (#5c5c5c / #b3b3b3); comments faint, keywords pink, strings green, functions yellow.
- **Formula colors**: Formulas on Image and Card colors are colored as on Help's Formulas page: `if` pink, `==` red, function names such as `icon` yellow, strings green, commas and parentheses muted gray (#5c5c5c / #b3b3b3), property names such as `status` and `cover` in the text color (#222222 / #dadada).
- **Tables**: Tables, as on CSS snippets, match Obsidian Help's Views page: thin gray border around every cell, 4px by 8px cell padding, 30px header row, headers semi-bold, text at the top of each cell. Body rows alternate: the first and every other one filled #fafafa (#232323 dark), the rest clear; rows keep still under the pointer, and the header row stays clear. Columns divide the table's width as on Help (on Basic formatting syntax, the style table's columns are 135, 106, 210 and 152px wide): every cell is at least 6 characters wide counting its padding (60.5px, 64px for headers), keeps the spaces in its text, and cuts off anything wider than itself. In a callout, body cells are bordered in the callout's color at 25% over the page background at 50%, as on Help; the header row keeps the gray border.
- **View names**: As on Help's Cards view page, Grid and Masonry are bold on Create a Grid or Masonry view, each after its 18px icon (a 2x2 grid; a panel split bottom-right), sitting on the text's bottom edge about 3px before the word; icons turn white in dark mode. Icons appear with the page text, never after it. Titles, headings and links stay plain.
- **Images**: As on Help, pictures sit inline in their paragraph with 4px rounded corners: alone in a paragraph, 16px below the text above and 22px above the text below. Interface screenshots, such as the home page's, sit on a line of their own 32px from the text above and below, with 8px corners, like the picture on Help's Introduction to Bases page.
- **Interface screenshots**: An image written as `![alt](attachments/file.png#interface)` gets the shadow and edge of Help's `#interface` images, as on Introduction to Bases: a soft drop shadow and a 1px outline of black at 15%, in dark mode too, on top of the 8px corners. The wikilink form `![[file.png#interface]]` loses its anchor in Quartz, so it shows no shadow.
- **Bold text**: Weight 500, not heavy bold.
- **Selected text**: Selecting text tints it with the accent purple: #9873f7 at 20% in light mode, #8a5cf5 at 33% in dark mode; the text keeps its color.
- **Highlighted text**: ==Highlighted== text matches Help's Basic formatting syntax page: Obsidian's yellow at 30% (the search-match yellow), square corners, no padding, text color unchanged.
- **List markers**: Bullets and numbers in light gray (#ababab, #666666 in dark mode), item text in the normal text color. Bullets stay filled dots at every nesting level, as on Help, not hollow circles or squares.
- **List spacing**: As on Help: list items 3ch in (30.2px), 26.4px tall for one line (1.2px above and below the 24px line), 28.8px (2.4px) at phone widths; a list nested in one of its own kind (bullets in bullets, numbers in numbers) indents 36px, a mixed pair 30.2px; task checkboxes 24px left of the text with 8px between, their top 5.9px below the item's; inline code padded 2.1px by 4.2px.

## Links

- **Link look**: Body text color, weight 500, underlined, no shaded background. Links take the line height of the text around them, so a footnote number or a link in a table cell leaves its line as tall as on Help.
- **Unresolved links**: As on Help, a link to a page that doesn't exist shows in muted gray (#5c5c5c / #b3b3b3) at 70%, underlined in the accent purple at 30%, turning the accent purple at full strength on hover at once. On the local-only formatting test pages, whose links point to Obsidian Help pages this site lacks, they show like any other link.
- **Underline color**: Help's purple: #8a5cf5 in light mode, #a68af9 in dark mode.
- **Jump to a heading**: Clicking an outline entry or a heading link, or opening a heading's address, scrolls the heading to 11px below the top of the window, as on Help.
- **Reload, Back and Forward**: Each opens the page at the heading its address names, or at the top, as on Help; none returns a page to where it was left.
- **Hover**: Hovering a link changes it to the accent color at once, with no fade; the same goes for sidebar and footer links changing color.
- **External link icon**: Links to other sites end in a small gray (#888888) box-with-arrow outline, about 13px, sitting just after the text; same gray in dark mode. It is Lucide's external-link (rounded corners), not Obsidian's own square-cornered icon. *(Differs from Obsidian Help.)*

## Left sidebar

- **Site name**: 22px, weight 600, stays text-colored on hover. Above 750px wide, the name and its icon are centered 44.5px from the top, level with the middle of Help's logo, with the search box below at 85.2px on both.
- **Site icon**: Lucide database-zap icon left of the name, same height and color. *(Differs from Obsidian Help.)*
- **Left column stays put**: When a long page scrolls, the site name, search box and page list stay where they are while the text scrolls; a long page list scrolls by itself. A freshly opened tab starts at the top of the page.
- **Search box**: 32px pill, 1px gray border, white (#2e2e2e dark) fill, 18px search icon, 14px gray “Search page or heading...”.
- **Search box focus**: Tabbing into the search box, or closing the search window, leaves the box with its plain gray border (#e4e4e4 / #333333) with no colored focus ring, as on Help.
- **Search width**: 243px from 751px to about 1360px wide, where the page list is 261px; 262px in wider windows, where the list is 280px. It always ends 18px short of the page list's right edge, as on Help.
- **No “Explorer” heading**: Folders listed directly under the search box.
- **Page list under the search box**: The first folder sits 12px below the search box, and the list scrolls right up to the search box's bottom edge, with no strip between them where rows disappear early.
- **Search to list gap**: At 1440 by 900, the search box spans 85.2–117.2px from the top and the first page row starts 12px below it, at 129.2px, as on Help.
- **Folder click**: Clicking a folder name only folds or unfolds it, without opening a page; a folded folder leaves no extra gap below it. The fold takes about 150ms, easing out, with the chevron turning in the same time, as fast as Help's.
- **Folders open on a page**: Only the folder holding the page you're on is open; every other folder is folded, on each page you open, as on Help. The folders appear that way at once, with no fold animation, including when selecting the site name; folding or unfolding a folder yourself still animates. Opening or reloading a page leaves the page where it was; only the page list scrolls, at once, if the current page's row is out of its view, and opening another page from the list leaves the list where it was. Folders you unfold yourself stay unfolded until you open another page. Quartz instead reopened every folder ever unfolded in the browser, and never found a page's own folder through its short address.
- **Whole rows clickable**: Every page and folder row in the page list takes a click and shows the pointer across its full width and height (its 5px above and below included), as on Help, where Quartz made only the name, the chevron and the folder button clickable-looking and a page link only as wide as its text.
- **Folder chevrons**: Thin, light gray (#ababab light, #666666 dark), 9px wide and 4.5px tall with a 1.5px line, as Help's; points right when closed, down when open. It is Lucide's chevron-down, not Obsidian's own icon. *(Differs from Obsidian Help.)*
- **Top-level pages**: In the sidebar, CSS snippets and Home start their text 3.3px right of the folder names (1px left of them in the phone menu, where the chevrons sit on the right), as on Help.
- **Page order**: Folders first: Getting started, Cards, Image formats, View, Navigation, Integrations; then the top-level pages CSS snippets and Home at the bottom. Inside Cards: Title, subtitle, and text preview, Image, Properties, URL property, Icon, Card appearance, Card colors, Date and time; inside Image formats: Thumbnail, Cover, Poster, Backdrop; inside View: View appearance, Groups, End-of-view line, Default view settings, Shuffle a base; inside Navigation: Keyboard navigation, Mobile, Image viewer, Open a random file; inside Integrations: alphabetical, since its pages are left out of the explorer's order list.
- **Rows**: 14px; pages inside folders gray at 400 (#5c5c5c / #b3b3b3), folders and top-level pages (CSS snippets, Home) text-colored at 500 (#222222 / #dadada); 28px rows, 2px apart.
- **Phone menu rows**: At 750px wide or less, as on Help's phone menu: 15px text in 35.5px rows (8px above and below), folders and top-level pages at the list's left edge with the folder's chevron at the row's right end (the same 12px gray chevron as on desktop, 18px from the window's right edge, pointing right when folded, down when open), a folder's pages along a 1px divider-gray line at the list's left edge, their names 20px right of it and the rows touching, 12px below the last; the open page's darkened row starts on the line; rows end 18px from the window's right edge.
- **Site name weight**: In the site name at the top left, "Help" is light weight (300) while "Dynamic Views" stays semibold (600), as Obsidian Help's logo sets "Help" lighter than "Obsidian". Same on phones.
- **Phone header**: On a phone, the header is one 60px row with a 1px divider below it: the site name on one line at 18px and a 24px ☰ button as Help's (three lines about 21.6px long, 7px apart and 2px thick, in the muted gray, #5c5c5c / #b3b3b3) 5% of the window's width from the right edge, as Help's (18.75px at 375px wide, 35px at 700px), with the language button 16px left of it; the site name starts 5% of the width from the left edge, where Help's logo does (it lines up with the page text's 24px edge only at 480px wide, as Help's does). It stays at the top while scrolling. Search is no longer in the header.
- **Crossing phone width**: A page loaded in a window 750px wide or less lists the folders and pages in the left sidebar when the window is widened past 750px, as on a page loaded wide. A page loaded wide keeps the ☰ menu closed until it's tapped when the window is narrowed to 750px or less.
- **Phone menu**: The ☰ menu opens below the header, which stays visible. From the top: the theme switch (16px below the header, 24px from the left), the search field (full width, 24px margins) and the page list, 12px below the search, as on Help. Searching from the menu types in its search field, and the results card drops 5px below it inside the menu; the field shows only while the menu is open, so narrowing the window with the field focused leaves the page title clear, as on Help; switching themes keeps the menu open. The last page (Home) no longer fades out. The menu shows and hides at once, with no slide, and stays hidden as a page opens until ☰ is pressed; the page behind it doesn't move.
- **Graph buttons**: Two 18px icons in the graph's top-right corner, 5px below the box's top edge (inside its border), in muted gray (#5c5c5c / #b3b3b3, fully opaque) with a pointer cursor: Global Graph (Lucide git-fork) 25px from the right and Expand (Lucide arrow-up-right) 5px from it, as on Help. On hover each turns the accent color with no background.
- **Indentation guides**: A 1px divider-colored line (#e4e4e4 / #333333) runs down an open folder's pages under its chevron, with page names 20px right of it. In the outline, each nested heading level gets a 1px line at 12% black (12% white in dark mode) where the level above starts, with its text 19px right of it. No pages have nested headings yet, so the outline lines appear only once one does.
- **Sidebar hover**: Hovering a gray page link or outline entry turns it the text color, no background; hovering a folder darkens its chevron. The open page keeps its darkened row. Hovering a top-level row (a folder, or the CSS snippets or Home page) also fades it to 85% at once; the open page stays at full strength.
- **Open page**: The page you're on shows in the text color at 500 on a slightly darkened row (6.7% black, 6.7% white in dark mode) with 8px corners, the shading starting 16px left of the text, as on Help.

## Right sidebar

- **Right column stays put**: At 1001px and wider, scrolling down a long page (Properties) leaves the theme switch, graph and “On this page” where they are while the text scrolls, as on Help. In a short window, scrolling over the column scrolls it by itself, without moving the page (over the graph, the wheel zooms the graph instead).
- **Language menu off**: No language button shows while the help pages exist only in English; the theme switch stands alone where the row was. The menu is turned off for now, not removed; the three language entries below describe how it looks when turned back on.
- **Language button**: Top of the right column: an “English” button with a 14px globe before it and a 12px down chevron after it, 14px medium text, 26px tall, 8px corners, pointer cursor. The theme switch sits 8px to its right. Hover tints it 6.7% black (white in dark mode) at once.
- **Language menu**: Clicking the button opens a 220px menu 4px below it, right edges aligned: #f6f6f6 (#282828 dark), 1px #e4e4e4 (#333333) border, 12px corners, the hover-preview shadow. A faint search icon and “Switch language...” field (focused with a mouse, no focus ring), then “English” at 13px medium on the 6.7% tint. Typing “zz” shows only “No results”. Escape, Enter, clicking English or clicking outside closes it; Escape returns focus to the button.
- **Language button on tablet and phone**: Tablet (751–1000px on both): button and theme switch together at the top right of the page, the button 24px from the top and the switch's right edge 24px from the window's; the page title starts below them at 68.7px. Phone: in the header, 16px left of ☰, a 32px-tall muted button with a 20px globe and “EN” in small caps; tapping opens the same menu without the keyboard. Below about 358px wide the whole site name shrinks to fit, icon included, as Help's logo does (about 14px text at 320px, 10px at 280px), never cut off with “…”, ending 16–18px before the button.
- **Theme switch**: Top right, in one row with the language button, 8px right of it: a 50 by 22px pill with a white knob; sun on the right in light mode, knob slides right and a moon shows on the left in dark mode, the pill filling gray.
- **Graph box**: Shown with no “Graph View” label above it, 20px below the theme switch: 252 by 260px with a 1px #e4e4e4 / #333333 border and 8px corners, the graph inset 4px inside.
- **Graph nodes and lines**: Every page is a gray dot, #5c5c5c / #b3b3b3, the open page included: the open page 11.8px across, the others 5.7px, whatever their link counts. Lines are hairlines in #dadada / #3f3f3f from dot edge to dot edge. Linked pages settle 55–80px from the open page; no tag dots.
- **Graph labels**: Every page shows its title centered under its dot, 5.7px (6.4px for the open page) in #222222 / #dadada, in the system sans-serif font at regular weight, as on Help; labels fade out as you zoom out to half size.
- **Graph on theme switch**: Switching between light and dark keeps every page in both graphs (small and enlarged) in place, along with the zoom and pan: page and line colors fade to the new theme's over about a third of a second, and labels switch color at once.
- **Graph zoom limits**: In both graphs, scrolling zooms out to 1/64 of the starting size and in to 16 times, no further, as on Help.
- **Enlarged graph box**: The graph button opens the enlarged graph at once, with no fade: a box 90% of the window's width and height, centered, with 8px corners, a 1px #e4e4e4 / #333333 border, a white / #101010 background, no shadow and the graph inset 4px. Behind it the page is covered, unblurred, in 40% light gray (40% near-black in dark mode). Clicking outside the box or on a page closes it; Escape and Cmd/Ctrl+G do nothing, as on Help.
- **Enlarged local graph**: The Expand button opens the page's local graph in the same box as the enlarged graph (same size, border, background and cover; closes the same way). It shows the open page and its linked pages, drawn as the small graph draws them (the open page larger, labels, hover), at the small graph's zoom, as on Help. Ours settles into the same compact cluster as the small graph, in the middle of the box; Help's spreads its pages further apart, as its small graph does.
- **Enlarged graph pages**: Pages grow with their number of links, from 2.8px up to 10.6px radius; the open page looks like any other; no tag dots. They settle in about 2 seconds into a compact cluster about 260px across in the middle. Hover works as in the small graph.
- **Graph cursor**: A pointer over a page and while dragging one, a closed hand while dragging the background to pan, the arrow otherwise, as on Help. A press opens or drags a page only on its drawn dot (within about 4px), at any zoom; anywhere else it pans.
- **Graph hover**: Hovering a dot fills it purple (#9873f7 / #8a5cf5) with a thin #8a5cf5 / #a68af9 ring; its label grows to 8px and slides 7.5px down; its lines turn purple, its linked pages stay as they are, and every other dot, label and line fades to 20%. It eases in over about 0.2s (0.35s on a 60Hz screen) and back out when the pointer leaves.
- **Graph load**: When the graph draws, its dots and labels fade in from nothing and its lines from faint.
- **Graph on unlinked pages**: Open URL button or Open a random file, pages with no links to or from other pages: no graph at all, nothing under the theme switch but the outline when the page has one. Pages with links (e.g., Image viewer) keep the graph, also when you move between the two kinds from the sidebar.
- **“On this page” label**: 14px, weight 500, text color; no arrow, clicking does nothing; first entry 30px below it.
- **Outline entries**: 14px, gray, weight 400, rows touching. On a long page, entries stay at full strength whether or not their section is on screen, with no fading. The entry for the section being read turns the text color (#222222 / #dadada), the others staying gray, and follows as you scroll, as on Help; only entries the outline lists are marked, and after a jump, the entry clicked is. Clicking an entry jumps straight to its heading with no scrolling animation, as on Help. The heading then flashes pale yellow across the text width (the search-match yellow, square corners): it fades in over a quarter second, holds, and clears at once 3 seconds after the click. A page opened at a heading, from an address ending in `#section` typed in or followed from another page, flashes that heading the same way, as Help does on load.

## Page bottom

- **Links to this page**: On Create a Grid or Masonry view, below the text, not in the sidebar: divider line, 14px heading at 500, one underlined link per line; hovering a link turns it the accent purple at once.
- **One divider**: Only one line between the page text and the footer.
- **Footer**: Above 750px wide, on every page, the “Powered by Quartz” line (no version number or year), worded as Help's badge, stays fixed in the bottom-right corner where Help shows its “Powered by Obsidian Publish” badge: 18px from the right edge, 16px from the bottom, a 24px-tall box with 4px padding, 12px text at weight 500, all faint gray (#ababab / #666666) with no underline; the whole line is one link, and hovering anywhere on it turns all of it the accent purple at once, as Help's does. At 750px wide and below it's hidden, as Help hides its badge. *(Differs from Obsidian Help.)*
- **Space at the page end**: At the bottom of a long page, about 100px of empty space under the last link above 750px wide, 45px on phones, as on Help.

## Home page

- **Title**: The page title reads “Dynamic Views Help” in the usual title style (41.6px, 34.4px from the top, the welcome paragraph 91.5px below its top), as Help's reads “Obsidian Help”; the browser tab and the sidebar entry still say “Home” on both.
- **Beta warning**: Right below the first paragraph, no fold arrow, no border, 8px corners (all callouts).
- **Task text**: Starts right after the checkbox's 8px margin, with no space before it, as on Help.
- **Done tasks**: Only a task marked x is struck through in muted gray, as on Help; tasks marked with other characters, such as ? or -, show a checked box beside plain text.
- **Task checkboxes**: As on Help: 16px with 4px corners and a 1px faint gray border, muted gray under the pointer; checked, filled with the accent purple (#9873f7, #8a5cf5 dark; #a68af9 under the pointer) with Obsidian's white check (the page background in dark mode). Quartz's box had 3px corners in its gray and filled with the text color. Tasks separated by blank lines get the same checkboxes, with no bullets.
- **Horizontal rules**: A 2px line in the divider gray (#e4e4e4 / #333333), 32px from the text above and below, as on Help.
- **Footnotes**: As on Help: under the page's rule alone, no heading, the notes at 14px on 21px lines with faint numbers; footnote links not underlined, and the arrow back to the reference 4px after the note in faint gray, turning the accent purple under the pointer.
- **Math**: Formulas render as on Help, with MathJax 4 in the TeX font: inline math at the text's size (e^{2iπ} = 1 is 54.2 by 20px), display math centered with 16px above and below. They appear a moment after the page, as on Help.
- **Diagrams**: Mermaid diagrams drawn as on Help: light gray boxes (#f6f6f6 / #282828) with a light gray edge (#dadada / #3f3f3f), 8px corners, labels in the page's font, the accent purple and Help's chart colors. No button enlarges a diagram, as on Help. Linked boxes are labeled like links in the text: weight 500, underlined in the accent purple.
- **Quotes and apostrophes**: Stay straight as typed, as on Help.
- **Text rendering**: Kerning and ligatures on (optimizeLegibility) across the page, as on Help.
- **Blockquotes**: As on Help: a 2px bar in the accent purple (#9873f7, #8a5cf5 dark) with the text 24px from it, and no space above the first paragraph or below the last. Quartz's bar was 3px in the text color, 16px from the text, with the paragraphs' 16px margins inside it.
- **Callouts**: As on Help's Basic formatting syntax page: 12px inside (24px on the left), the title at 16px on a 20.8px line with a 16px icon 4px before it and the 18px fold arrow 4px after it, and the text 16px below the title; a callout with only its title is 44.8px tall. A foldable callout shows the pointer anywhere on its title row, and its fold arrow is drawn at full strength. Blocks inside a callout sit 16px apart, where Quartz's put 32px between them. Each type in Help's color, its background that color at 10%: note, info and todo #086ddd (#027aff dark), tip and abstract #00bfbc (#53dfdd), warning, question and faq #ec7500 (#e9973f), example #7852ee (#a882ff), success #08b94e (#44cf6e), failure, danger and bug #e93147 (#fb464c), quote #9e9e9e. Each type has Help's icon: note a pencil, abstract a clipboard list, info an i in a circle, todo a check in a circle, tip a flame, success a check, question a question mark in a circle, warning a triangle, failure an x, danger a lightning bolt, bug a bug, example a list, quote quotation marks.
- **Screenshot**: The README's Dynamic Views screenshot sits under the welcome paragraph, full text width, above the beta warning.
- **Sections**: Get started list, then Support with three links.

## 404 page

- **404 frame**: The normal page frame: site name, search and page list on the left, language button and theme switch top right, no graph, outline or “Links to this page”.
- **404 placement**: The message is centered in a box as wide as the text column (up to 800px, from the left column's edge) and 90% of the window's height (90% of the height below the 60px header on phones). At 1098 by 994 the drawing's top is 336px down, “Not found” 492px and the description 533px.
- **404 drawing**: A 103 by 132px page outline with a folded top-right corner in a 0.5px light divider gray (#e4e4e4 / #333333), with “404” in thin 44px muted gray digits inside, 12px above the title. Help's is its own art with a torn bottom edge and stays a white sheet in dark mode; ours is drawn from Lucide's file icon and follows the theme. *(Differs from Obsidian Help.)*
- **404 text**: “Not found” at 24.27px bold in the text color (#222222 / #dadada) with 12px margins, then “This page does not exist” at 19.77px regular in muted gray (#5c5c5c / #b3b3b3).
- **404 footer**: The page never scrolls, with the credit line in the bottom-right corner as on every page.
- **404 tab title**: The browser tab reads “Not found - Dynamic Views Help”. Help redirects to /help/404 and names the tab after the address typed; ours keeps the address typed. *(Differs from Obsidian Help.)*

## Image viewer

- **Opening**: Selecting a picture (the home page screenshot; on Help, a picture on its Obsidian for iOS and iPadOS page) grows it from its place to fill the window over 200ms while a 90% black backdrop and the title bar fade in; the close button (white x, top right) shows at once.
- **Title bar**: The picture's alt text or file name in 13px white, 6px below the top of a 30px band fading from 40% black to clear; it fades out over 0.15s when zoomed.
- **Close button**: A 24px square 8px from the top and 12px from the right, 4px corners, 18px white x; on hover a 6.7% tint and the x turns #222222 (light) or #dadada (dark), as on Help.
- **Picture**: 8px clear on every side, 4px corners, never shown larger than its own size.
- **Closing**: Escape, the close button, a click beside the picture, or releasing Space shrinks it back into the page over 200ms, always starting from full size with the backdrop at full strength, even mid-open or mid-gesture; clicking the picture itself does nothing. After zooming or stepping to another picture, closing is instant.
- **Zoom**: = steps through 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 4, 4.8, 5.8, 7, 8.4 and 10x, − back to 1x; Ctrl/Cmd+scroll or a trackpad pinch zooms toward the pointer (1x to 10x); a plain scroll pans only when zoomed; double-click toggles 2.5x over 250ms.
- **Panning**: When zoomed, an open hand over the picture and a closed hand while dragging; the picture follows and coasts briefly after release.
- **Moving between pictures**: Left and right arrows step through every picture on the page, wrapping at both ends, with the title changing each time (needs a page with several pictures).
- **Phones**: Swipe sideways to step, drag down past a third of the screen or pinch in to close as the backdrop fades, double-tap to zoom to 2.5x.
- **While open**: The page behind doesn't scroll, and following a link closes the viewer at once.
- **Keyboard**: As on Help: Tab doesn't reach the page's pictures or the viewer's close button, and Cmd/Ctrl with = or − zooms the picture instead of the page.

## Card lists

- **Cards**: On a page with the `list-cards` class, as on Help's home page, each bulleted list shows as two columns of cards 8px apart, 16px above and below. Each card has 8px corners on #fafafa (#232323 dark), no border or shadow, its link at 14.9px weight 500 in the text color with no underline, and a muted gray 14.9px description below. Cards are 348px wide at 1600px.
- **Card hover**: Hovering a card fades its background to #f6f6f6 (#282828 dark) over 0.15s; the link keeps its color, and clicking anywhere on the card opens the page.
- **Cards on phones**: At 750px and below the cards stack in one full-width column (702px at 750px); at 751–1000px they stay two columns (183.5px each at 751px).
- **Numbered list stays a list**: The Get started numbered list stays plain, with faint gray numbers, as Help's does.

## Overlays

- **Search in place**: Clicking the search box or pressing Ctrl/Cmd+K puts typing in the sidebar box itself, which stays where it was (85.2px from the top on desktop). Nothing covers, dims or blurs the page. The focused box's border turns #bdbdbd (#555555 dark) with a 2px ring of the same gray, fading in over 0.14s; typed text is 16px.
- **Search card**: Typing “image” drops results down in a card 5px below the box, left edges aligned, 400px wide (356px at 390px wide), up to 600px tall and scrolling, ending at least 10px above the window's bottom. Page background, 1px divider-gray border, 8px corners, a soft shadow, 6px padding, drawn over the page text. Nothing shows while the box is empty.
- **Search results**: Up to 30 results. Each: the page title, then up to 3 text excerpts in 12px muted gray with a 1px divider under each, then the folder in 11.2px muted gray (none for top-level pages). The selected result has a 6.7% black (white in dark mode) tint, and pointing at a result selects it. Help also lists headings with an “H” badge; ours lists pages only. *(Differs from Obsidian Help.)*
- **Opening a result**: Opening Create a Grid or Masonry view from a search for “Notebook Navigator” shows the page at its top, with nothing highlighted, as on Help.
- **No search shortcut**: Ctrl/Cmd+K does nothing on the page, as on Help, where Quartz would open search with it (and tag search with Ctrl/Cmd+Shift+K); the browser keeps both keys. Search opens from its box only.
- **Closing search**: Escape, a click outside the box and card, or opening a result closes the card. Ours empties the box and returns focus to it, where Help keeps the text; arrow keys stop at the first and last result, where Help wraps around. *(Differs from Obsidian Help.)*
- **Search placeholder**: The open search field's “Search page or heading...” is the same faint gray as the sidebar search box's (#ababab light, #666666 dark).
- **Match highlight**: In a search for “grid”, matched words in excerpts get a pale yellow background with square corners (Obsidian's yellow at 30%), text color unchanged; matched words in titles are bold, with no yellow.
- **Result titles**: In a search for “grid”, result titles are 14px on an 18px line in the text color (#222222 / #dadada), semibold where Help's are regular. *(Differs from Obsidian Help.)*
- **No results**: Searching for nonsense shows only “No results found.”, no hint line under it.
- **Full graph overlay**: Shown at once, with no fade, as on Help. It stays open as the window narrows, phone width included, at 90% of the window (338 by 731px at 375 by 812), though the sidebar graph hides at 1000px and below, as on Help.
- **Hover previews off**: Hovering a link to another page shows no preview, as on Help, which turns page previews off too. Previews are turned off for now; the three preview entries below describe how they look once they're back on.
- **Same-page links flash**: On Image, selecting “image formats” in Accepted values jumps to Choose an image format, and the heading flashes pale yellow, as when selecting an outline entry.
- **Heading link button and previews**: With previews on, hovering the link button beside a heading opens no preview, as on Help.
- **Hover preview**: Hovering a link to a whole page shows a preview starting with its text, no H1 title; hovering a link to a heading (e.g., “Create a base from a folder” on Create a Grid or Masonry view) keeps the title.
- **Hover preview size**: The preview box matches a page preview in the Obsidian app: 452px wide (450px inside its 1px border) and at most 402px tall, with 32px padding all round and the first line of text starting right at the padding.
- **Hover preview frame**: The frame matches a preview on docs.obsidian.md (a link on its Theme guidelines page): 8px rounded corners, thin gray border, soft shadow all around, darker in dark mode.

## Removed Quartz extras

- **No breadcrumbs**: No “Home › …” trail above the title.
- **No dates**: No date or reading time under the title.
- **No properties panel**: No property box above the text.
- **No reading mode button**: Nothing next to the search box but the theme toggle.
- **No H1 copy-link**: Hovering the home page's H1 shows no link button.
- **No tag index**: No “Tag Index” page, which listed no tags and came first in a search for “tag”. Quartz's tag, canvas, base and encrypted page plugins are off, since no page uses them.
- **Tab titles**: Browser tabs read “Page name - Dynamic Views Help”.
- **Tab icon**: The browser tab shows the site name's database-zap icon in the name's own color: #222222 when the browser is in light mode, #dadada in dark mode (Firefox and Chromium; Safari shows the light one). Help shows its purple Obsidian logo. *(Differs from Obsidian Help.)*

## Dark mode

- **Colors in dark mode**: Background, text, gray sidebar text, divider lines and search box all match Obsidian Help's dark versions.
