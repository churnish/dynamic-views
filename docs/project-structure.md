---
title: Project structure
description: Maps every source, test, and stylesheet file in the Dynamic Views plugin to its responsibility.
author: 🤖 Generated with Claude Code
updated: 2026-12-03
---
# Project structure

```
dynamic-views/
├── .github/                          # CI workflows (tests, release, help site), issue templates
│   └── ...
├── archive/                          # Preserved deprecated code
│   └── ...
├── docs/                             # Project docs
│   └── ...
├── help/                             # Dynamic Views Help site source, built by Quartz in CI (see help/AGENTS.md). The Quartz setup lives in the quartz-help-kit repository and is edited only there; custom.css, plugins/, both scripts, publish-theme.md and quartz.config.yaml exist here only for help.yml until it builds through the kit, never edited apart from the sidebar order list; previews go through the kit
│   ├── content/                      # Help pages
│   ├── root/                         # Files published at the site root under their exact names (Google Search Console's verification file); help.yml copies them into the built site, since Quartz drops the .html extension from files in content/
│   ├── plugins/
│   │   ├── code-blocks/              # Local Quartz transformer plugin: builds code blocks as Obsidian Help does, in place of Quartz's highlighter: colored by Prism, Help's highlighter, so custom.css can color each token as Help does, with Help's copy button
│   │   ├── graph-neighbors/          # Local Quartz component plugin: marks pages with no links to or from other pages, whose graph the stylesheet hides
│   │   ├── explorer-menu-width/      # Local Quartz component plugin: closes the phone menu on narrowing to phone width and shows the page list on widening, which Quartz decides only at page load
│   │   ├── explorer-folds/           # Local Quartz component plugin: opens only the folder holding the current page and folds the rest, as Obsidian Help's sidebar does (Quartz cannot find a page's folder through its permalink), keeping the page list's place across page changes and the current page's row in view, and marks that row for custom.css
│   │   ├── graph-look/               # Local Quartz component plugin: draws the local graph (in the sidebar or enlarged) and the global graph as Obsidian Help draws its own (sizes, colors, label font, hover highlighting, eased fades, the global graph's layout, recoloring on a theme change instead of redrawing), hooked into Quartz's graph by patch-quartz.sh
│   │   ├── graph-resize/             # Local Quartz component plugin: resizes the local graph, or the open global or enlarged local graph, with its box, keeping the layout, as when the window is resized
│   │   ├── heading-link-copy/        # Local Quartz component plugin: a heading's link button copies its link instead of scrolling to it
│   │   ├── image-viewer/             # Local Quartz component plugin: Obsidian Help's image viewer for pictures in the page text (grows out of the picture, steps through the page's pictures, zoom, pan, touch gestures), its styles in the component's own CSS
│   │   ├── inline-icons/             # Local Quartz transformer plugin: writes each interface icon into the page as its own <svg> at build time, so icons appear with the page text, and marks each paragraph holding an interface screenshot for custom.css
│   │   ├── language-switcher/        # Local Quartz component plugin: Obsidian Help's language menu (English only), hand-written dist/index.js
│   │   ├── math/                     # Local Quartz transformer plugin: renders math as Obsidian Help does, in place of Quartz's math plugin: formulas marked up as Help's at build time, then typeset in the browser with MathJax 4 (HTML output, TeX font)
│   │   ├── not-found/                # Local Quartz component plugin: the 404 page's message as Obsidian Help shows it (a Lucide page drawing with "404", "Not found", "This page does not exist"), rendered on the 404 page only
│   │   ├── outline-current/          # Local Quartz component plugin: marks the outline entry for the section being read and flashes the heading an entry jumps to
│   │   ├── search-dropdown/          # Local Quartz component plugin: closes the search results card on a click outside it, and gives each result Obsidian Help's excerpts (up to three around the matched words) and folder
│   │   └── task-items/               # Local Quartz transformer plugin: removes the space between a task's checkbox and its text, as on Obsidian Help, and marks checked task items for custom.css, at build time and as the reader checks or clears a box
│   ├── custom.css                    # Styles matching Obsidian Help's look, copied over Quartz's custom.scss
│   ├── icon.svg                      # The browser tab's icon (Lucide database-zap in the site name's color, switching with the browser's light or dark theme), copied into Quartz's static/ and drawn into its icon.png by patch-quartz.sh
│   ├── patch-quartz.sh               # Applies the site to an untouched Quartz checkout: copies custom.css in, rewrites plugin strings, hooks the graph into graph-look, adds the local graph's Expand button, draws the tab icon; every rewrite must find its text exactly once
│   ├── prepare-quartz.sh             # Prepares a Quartz checkout to build the site: installs the local plugins' extra packages (refractor, remark-math), restores the checkout's untouched files, then runs patch-quartz.sh
│   ├── publish-theme.md              # Log of how the site recreates Obsidian Help's Publish look on Quartz: every change to Quartz's defaults and what it looks like now (developer file, not published)
│   ├── quartz.config.yaml            # Quartz site settings
│   ├── site.css                      # The site's own styles, loaded after quartz-help-kit's stylesheet: the light last word of the site name, regular-looking unresolved links on the formatting test pages
│   └── site.yaml                     # The site's quartz-help-kit settings: title, address, icon, stylesheet, sidebar order
├── screenshots/                      # README screenshots
│   ├── process-screenshots.py        # Crops, resizes and compresses screenshots for the README (with Obsidian Help's shadow baked in) and the help pages
│   └── README.md                     # How the screenshots are captured and processed
├── src/
│   ├── bases/                        # Bases backend (Obsidian native API)
│   │   ├── batch-slicing.ts          # Pure per-group range computation for the masonry infinite-scroll append window
│   │   ├── card-view-shared.ts       # CardViewShared abstract class: group collapse and expand (the views draw and evict the cards through two hooks), full screen, template toggle, end indicator, ephemeral scroll intake, popout document change, config repair, group fold load, new-view template overrides, embed-context record, the replay of an update that waited (consumePendingDataUpdate) and of a render the hidden pane skipped (replayHiddenRender), keyboard navigation wiring both views share (hover-to-start, container focus, virtual rects, cull exemption, delete and redraw focus restores)
│   │   ├── change-detection.ts       # Shared render-pipeline change detection: hashes, the drawn fold set comparison, entry diffing, the render-path decision (chooseRenderPath), custom classes, config rechecks
│   │   ├── correction-guards.ts      # Masonry correction guard state + isCorrectionBlocked authority
│   │   ├── grid-equalize.ts          # Grid row height equalization for contain-fit covers/posters: every card in a row takes the tallest image ratio in the row
│   │   ├── full-screen/              # Phone full screen: hides and shows the bars as a card view scrolls; one controller, one backend per platform
│   │   │   ├── android-bars.ts       # AndroidBars: spacer, show overlays, WAAPI bar motion, hide settle, height lock, top resolve, search row sync
│   │   │   ├── backend.ts            # BarsHost and BarsBackend contracts, LeafElements, ENABLED_CLASS, setInline()
│   │   │   ├── band-tap.ts           # createBandTap(): a tap in the band over the status bar and hidden header, its delayed reveal, fling refusal and click eater
│   │   │   ├── controller.ts         # FullScreenController: mount and unmount, listeners, the toggle, press reveal, leaf changes, resize timers, scroll-past-end
│   │   │   ├── index.ts              # createFullScreenController() factory and its guards
│   │   │   ├── ios-lift.ts           # IosLift: the lift layout, cover and shield, SHIFT and PANE, shield and top-zone timers
│   │   │   ├── scroll-rules.ts       # createScrollRules(): the pure per-step hide and show decision
│   │   │   ├── settle-slot.ts        # createSettleSlot(): one pending cleanup job, run once the list has been still
│   │   │   ├── system-chrome.ts      # System bars (createSystemBars(): the status bar, or Obsidian's navigation under Native interface, hidden and restored two frames after the call), root split mask (createRootMask()), body backgrounds, navbar hidden inlines, isKeyboardUp()
│   │   │   └── tuning.ts             # Every full screen number: scroll rules, band tap, settle and resize waits, bar motion, slide distances, scroll-past-end fraction
│   │   ├── grid-view.ts              # Grid layout view
│   │   ├── masonry-view.ts           # Masonry layout view
│   │   ├── scroll-pin.ts             # Scroll pin: samples the on-screen cards before a layout pass and measures how far the first unresized one drifted, plus the native scroll anchoring feature test
│   │   ├── shared-renderer.ts        # Shared card rendering (deduplicates grid/masonry)
│   │   ├── stale-views.ts            # Rebuilds card views a previous module load created, on the first plugin reload after
│   │   ├── utils.ts                  # Context menus, toolbar, property management
│   │   └── view-config-repair.ts     # `planViewConfigRepair()` — pure `.base` view config repair-patch computation: retired-marker mapping, template gap-fill, title seeding, key/type/enum cleanup, `embeddedHeight` normalization
│   │
│   ├── core/                         # Core logic (shared across views)
│   │   ├── base-file.ts              # `.base` file a view config is saved into + the shared uninitialized-view predicate both the render path and the settings schema read
│   │   ├── card-data.ts              # CardData + CardHandle type definitions
│   │   ├── color-scale-probe.ts      # Reads both themes off hidden probes; publishes the --color-base-* rungs the over-image text colors and the veil title icon ladders read, and both themes' hue colors and accent for the veil preset palettes
│   │   ├── constants.ts              # Infinite scroll, throttling, batch size constants
│   │   ├── content-loader.ts         # Async image/text loading with dedup
│   │   ├── content-visibility.ts     # `CONTENT_HIDDEN_CLASS`, the class both views' scroll syncs give a card scrolling away, and the records of cards whose responsive classes or text preview clamp a pass skipped while hidden
│   │   ├── context-menu.ts           # Right-click menus for cards/links
│   │   ├── css-color.ts              # CSS color detection for property values that may hold a color (memoized CSS.supports)
│   │   ├── data-transform.ts         # Normalizes Bases data -> CardData, URI validation, where the title cuts the rows (titleSplitRow)
│   │   ├── display-styles.ts         # Writes DisplaySettings onto the page as body classes the stylesheet already reads, per-document (main + popouts)
│   │   ├── drag.ts                   # Drag handler factories (tag, card, link, URL button)
│   │   ├── embed-scroll-fade.ts      # Edge fade opacity for embedded views: pure progress math + scroll/resize driver
│   │   ├── emoji-glyph.ts            # The title icon slot's emoji (a calibrated svg glyph: per-session canvas measurement of the reference square) and symbol (text in the title font), the Icon property's whole text or html value at Top and Title as one run in the calibrated font, and the canvas width of the image area's text in that font
│   │   ├── file.ts                   # File timestamps + path resolution
│   │   ├── group-fold-store.ts       # Per-device group fold persistence in localStorage, keyed by base path and view name
│   │   ├── history-back.ts           # Registers a PopoverSuggest-based entry on the main window's history stack so a back press closes the image viewer
│   │   ├── html-value.ts             # html() values: cleaning before the sanitizer (dropped elements, media, word breaks), memoized text and media analysis, and the cached sanitized render into span.dynamic-views-html-value
│   │   ├── hover-and-touch.ts        # Shared hover and touch interaction utilities
│   │   ├── icon-alignment.ts         # Timestamp icon optical vertical alignment (live DOM measurement + boost ratio)
│   │   ├── image.ts                  # Image path processing, wikilink stripping, URL validation
│   │   ├── image-extraction.ts       # Image embed extraction from file content (wikilinks, Markdown, cardlink); which files can hold embeds
│   │   ├── image-loader.ts           # Image load/error handlers, aspect ratio caching (external ratios in memory only) + fallbacks, the park decision for an unproven external picture and its proof
│   │   ├── image-viewer.ts           # Image viewer trigger, clone build, input binding, the open's wiring and session registration, the three-stage close, public entry points
│   │   ├── image-viewer-gestures.ts  # Image viewer gestures: assembles viewer-gestures/ behind setupImageViewerGestures, with the controls (zoom reset, key step, close state) and teardown
│   │   ├── image-viewer-keys.ts      # Image viewer's catch-all keymap Scope (hotkeys first, arrows, Escape, Space release, =/-) and its Space release listener
│   │   ├── image-viewer-navigator.ts # Image viewer navigation: arrow and swipe steps, the open's own frame claim, navigation errors, the YouTube full-resolution upgrade
│   │   ├── image-viewer-open.ts      # Image viewer open animation: download wait, mobile settle, the FLIP grow, the bail and a step's cancel
│   │   ├── image-viewer-pose.ts      # Image viewer timing, class names and FLIP geometry the open and the close share
│   │   ├── image-viewer-session.ts   # Image viewer session record (one per open clone), per-view host, the open-session registry, the one teardown unwind
│   │   ├── inline-value-marker.ts    # Sentinel-prefixed JSON markers for Bases image(), icon() and html() values, which property rows, list items and the subtitle draw as an image, a Lucide icon or formatted text
│   │   ├── keyboard-nav/             # Keyboard focus management for cards
│   │   │   ├── card-reveal.ts        # Brings a navigation target into view: landing edge, scroll of the port and the scrollers above it, smooth-scroll report, drift correction, the in-flight reveal token
│   │   │   ├── delete-successor.ts   # Pure resolvers for the card that takes a deleted card's place
│   │   │   ├── focus-state.ts        # Per-container keyboard-nav state (ring, fade, delete hold) in a WeakMap, held ring, focus listeners, focus-holding test
│   │   │   ├── index.ts              # Arrow navigation, hover-to-start, modal and image viewer guards; re-exports what the views and the card renderer use
│   │   │   ├── nav-target.ts         # Pure target math: navigation rects, which card an arrow key moves to, arrow key test
│   │   │   └── selectors.ts          # Card selectors more than one module above matches against
│   │   ├── markdown-parsing/         # Markdown syntax scanning the embed extractor and the text preview stripper share
│   │   │   ├── blocks.ts             # Quote-, list- and comment-aware line scan for hidden blocks (fenced and indented code, block math, block comments, hidden raw HTML blocks), shown raw HTML blocks, list item and quote extents, and where an unclosed block ends; comment delimiters and the line and paragraph tests the inline scans share
│   │   │   ├── definitions.ts        # Footnote and link reference definitions cut for the text preview, and reference links resolved to their text
│   │   │   ├── emphasis.ts           # Code spans and wikilinks an emphasis opened before them closes inside, which the text preview leaves in place so its patterns pair that emphasis as Read view does
│   │   │   ├── headings.ts           # Setext headings (a line of paragraph text over a run of = or -) cut for the text preview, as # headings are
│   │   │   ├── hidden-elements.ts    # Content Read view hides inside a closed <details> or <dialog>, an element that sits inside a paragraph (<video>, <audio>, <canvas>, <noscript>…) or a raw text element (<title>, <iframe>, <script>, <style>…), cut for the text preview, list-, quote-, paragraph- and block-aware
│   │   │   ├── inline-code.ts        # Inline code spans (backtick runs paired by length, escape-aware openers), shared by every inline scan
│   │   │   ├── inline-math.ts        # Inline math ($…$, $$…$$) cut for the text preview, quote- and list-aware
│   │   │   ├── inline-syntax.ts      # Regex atoms for inline syntax (link labels, wikilinks, inline footnotes, HTML tags, autolinks) shared by the inline math cut and the text preview stripper
│   │   │   ├── opaque-scan.ts        # Lazy per-note scan of regions where syntax is literal (fenced/indented/inline code, block math, raw HTML blocks, comments; block regions from blocks.ts) + cardlink block bodies, whether a span crosses a table cell's end or sits in a cell the table drops, and the text with them and hidden element content cut out
│   │   │   └── tables.ts             # Tables (header and delimiter row, rows to the first line that is no row), quote- and list-aware: cut whole for the text preview, read by hidden-elements.ts to end an element with its table cell, and by opaque-scan.ts to skip an embed a cell's end splits or a cell past the delimiter row's count holds
│   │   ├── multi-image/              # Multi-image covers and thumbnails in Slide and Scrub mode, split by what each part serves
│   │   │   ├── frame-state.ts        # Which frame each multi-image <img> shows or awaits, and the source each card picture holds (a YouTube entry's start rung); the one write path for card picture src
│   │   │   ├── hover-zoom.ts         # Cover hover zoom: eligibility for the frame a hover starts on, canceled on the first frame change
│   │   │   ├── icon.ts               # Multi-image corner icon hidden state: exclusivity slot and restore, whole or scoped to one view
│   │   │   ├── preload.ts            # Preload scheduling (one card at a time), the display paths a navigated frame is shown through, external image status probe and its init and cleanup
│   │   │   ├── scrub.ts              # Scrub mode: touch swipe navigation, hover scrub helpers (computeScrubIndex, applyScrubImage), the one frame recovery path (setupFrameRecovery), and the surface wiring the renderer and the suites share (setupScrubSurface)
│   │   │   ├── slide.ts              # Slide mode: the Slide navigator (createSlideNavigator) and its wheel and touch gestures
│   │   │   └── steps.ts              # Frame steps both modes share (stepFromShownFrame, stepClassesFor, swapFrameRoles), the step animation's lifecycle (createFrameStepAnimation), the skip loop the image viewer's steps share (firstUnbrokenIndex, getNextImageIndex) + shared visibility reset IO
│   │   ├── notebook-navigator.ts     # Notebook Navigator plugin integration
│   │   ├── open-file-action.ts       # Per-view open file action classes (open on title vs on card), set on the view container
│   │   ├── pane-target.ts            # Owning-leaf lookup, pinned-aware pane type resolution for file and URL opens, web viewer routing
│   │   ├── pending-picture.ts        # Pending external pictures: the imageless structure the failure path and parking share, the per-document hidden holder a parked picture loads in, park/restore/drop/discard records, unload cleanup
│   │   ├── poster.ts                 # Poster format utilities (static clipping, scroll reset)
│   │   ├── preset-values.ts          # Preset option lists — the single source every string-preset view setting's type, validation and schema options derive from
│   │   ├── property-display.ts       # Property display names, settings normalization
│   │   ├── property-extraction.ts    # Bases entry value extraction (first/all property values)
│   │   ├── property-helpers.ts       # Type-checking for tags, timestamps, checkboxes; compact wrapping detection
│   │   ├── property-mapping.ts       # Display name ↔ syntax name bidirectional maps
│   │   ├── randomize.ts              # Randomization, shuffle, active/visible Bases view lookup
│   │   ├── render-utils.ts           # Date/timestamp/property rendering functions
│   │   ├── scroll-gradient.ts        # Horizontal scroll gradients for properties, and the view's one capturing scroll listener for its rows
│   │   ├── scroll-preservation.ts    # Per-view scroll position save/restore (tab switch, unchanged render)
│   │   ├── settings-schema.ts        # Universal settings schema parser
│   │   ├── text-preview-dom.ts       # DOM updates for card text previews
│   │   ├── text-preview.ts           # Markdown stripping for card previews
│   │   ├── text-selection.ts         # Confines drag text selection to the card it started in
│   │   ├── truncation-cut.ts         # Which link a truncated property value's ellipsis cuts, read from layout and written as the class the stylesheet colors the ellipsis by
│   │   ├── url-value.ts              # The link a Bases URL value draws, read through its renderTo() rather than its data, which Frontmatter Markdown Links fills with a placeholder address; the same read for a list's raw items, plain-text data and the Markdown link a row parses
│   │   ├── user-scroll-intent.ts     # Watches an element for the first genuine user scroll input (wheel, touch, pointer, unconsumed scroll key), once
│   │   ├── view-colors.ts            # Per-view color settings: preset class swap + custom color write
│   │   ├── view-context.ts           # Per-config record of whether a view last rendered in an embed, and which layout (Grid or Masonry) it last rendered as — the settings schema cannot see either for itself, and the latter lets a layout switch carry `minimumColumns` over
│   │   ├── view-validation.ts        # ViewDefaults validation + cleanup
│   │   ├── viewer-dismissal.ts       # The marks an image viewer leaves on its card: the viewer-active class while it is open, and the flag a closing one leaves, so hover-and-touch and keyboard-nav read the dismissal's own input as such
│   │   ├── viewer-gestures/          # The image viewer's gesture modules, input routed by pointer type, not platform
│   │   │   ├── drag-intent.ts        # Pure: what a one-finger drag means (swipe, dismiss, held), the swipe and drag-down commit tests, the chrome fades
│   │   │   ├── exits.ts              # Animated hand-offs: double-click and double-tap zoom, spring-backs, the swipe slide, the drag-down and pinch-to-close exits
│   │   │   ├── finger-tracker.ts     # Pure: a touch gesture's two fingers across events by identifier, the second promoted when the first lifts
│   │   │   ├── frame-tween.ts        # Single-slot tween on the clone's animation frames over the viewer curve: play, finish now, drop
│   │   │   ├── image-stage.ts        # The image's pose (zoom, pan, swipe and drag-down offsets), chrome fade, exit latch, the coalesced transform write, pan velocity and the coast
│   │   │   ├── input-census.ts       # Capture-phase count of every contact on the clone: touches down and last lift, pen pointers, Chromium's pen touches
│   │   │   ├── motion.ts             # Pure: release velocity average, coast frames and thresholds, exit duration, the viewer curve
│   │   │   ├── pointer-route.ts      # Wheel zoom and pan, double-click zoom, mouse, trackpad and pen drag pan
│   │   │   ├── tap-pairs.ts          # Pure: pairs released taps into a double-tap
│   │   │   ├── touch-route.ts        # Finger touches: pan, pinch, swipe, drag-down dismiss, pinch-to-close, double-tap
│   │   │   ├── tuning.ts             # Every measured gesture constant, and the viewer curve the open and close animations share
│   │   │   └── zoom-math.ts          # Pure: zoom clamp, wheel step, focal and pinch pan, double-tap target, key step, pan bounds
│   │   ├── virtual-scroll.ts         # Virtual scrolling: VirtualItem, syncVisibleItems
│   │   ├── visual-value.ts           # The resolver the Icon property and the image property share: the value's function first (icon(), image(), html(), link), then color, Lucide icon, image reference, emoji or symbol, or any text that is not a link or URL; plus each text's lead glyph
│   │   ├── youtube-preview.ts        # YouTube video ID extraction (forward + reverse), WebP rung ladder (build, recognize, next rung), target-width rung selection, stand-in check, missing-rung memo, the image viewer's thumbnail validation
│   │   └── youtube-step-down.ts      # The step-down every element given a YouTube rung carries: past the 120x90 stand-in to the next rung, or an error after the last; the per-rung time limit; the hidden-until-proven class
│   │
│   ├── utils/                        # Pure utility functions
│   │   ├── after-two-frames.ts       # Runs work two animation frames out, standing it down when a caller-supplied guard finds it stale in either frame
│   │   ├── bases-embed.ts            # The `.bases-embed` wrapper an element sits inside, covering both embed forms
│   │   ├── body-class.ts             # Main-window body class reads for app-wide state (`is-mobile`, `is-phone`)
│   │   ├── card-spacing.ts           # Card gap reads for the layout math, cached per view container
│   │   ├── class-swap.ts             # Swap one class out of a mutually exclusive group, comparing first so unchanged updates leave the tree clean
│   │   ├── css-time.ts               # CSS time value parsing: `300ms` or `0.3s` to milliseconds, null for anything else
│   │   ├── editable-target.ts        # Whether a key event's target edits text (input, textarea, contenteditable, CodeMirror), shared by the key-scroll guard and the hover keyboard handler
│   │   ├── emoji-value.ts            # Text opening with an emoji or a Unicode symbol: the whole value with VS16 added only to glyphs glued to a ZWJ, and its first glyph (v-flag, feature-detected once)
│   │   ├── file-extension.ts         # File format + extension detection
│   │   ├── icon-name.ts              # Lucide icon name validation against the memoized getIconIds() registry
│   │   ├── image-release.ts          # Strips src/srcset from every img under a root: at once for an unmount, after a grace delay for discarded cards (parked pictures included) so their successors can join downloads in flight
│   │   ├── link-parser.ts            # Frontmatter link parsing (internal/external); the Markdown destination reading the embed extractor shares
│   │   ├── load-slice.ts             # runInLoadSlice(): one clock every view's content loading shares, running work at once until a run passes LOAD_SLICE_MS and in a later task after
│   │   ├── masonry-layout.ts         # Pure masonry positioning calculations
│   │   ├── median.ts                 # Median of a list of numbers, sorting a copy so live arrays keep their order
│   │   ├── note-content.ts           # Frontmatter strip + line-boundary truncation shared by the text preview and the embed extractor
│   │   ├── note-read.ts              # cachedRead with in-flight joining, so the text preview and image passes reading one note start one disk read
│   │   ├── notice.ts                 # Notice creation with the detached-container re-attach workaround
│   │   ├── owner-window.ts           # Popout-safe window reference from DOM element
│   │   ├── plain-record.ts           # Plain-object guard for untrusted stored data (data.json, localStorage)
│   │   ├── point-in-rect.ts          # Edge-inclusive point-in-rect test for client coordinates (scrub dead zone, image viewer close restore)
│   │   ├── sanitize.ts               # Control character removal (localStorage safety)
│   │   └── view-scope.ts             # Whether a view scope setting (`both`, `none` or one view) applies to a given card view, as the trim-bars settings read it
│   │
│   ├── constants.ts                  # Default settings, view defaults, the Grid/Masonry card view table
│   ├── obsidian-augments.d.ts        # Obsidian module augmentations for undocumented APIs
│   ├── persistence.ts                # Plugin data persistence and settings resolution
│   ├── plugin-settings.ts            # Plugin settings tab UI
│   └── types.ts                      # Core interfaces: settings, view defaults, resolved settings
│
├── styles/                           # SCSS source (compiled to styles.css)
│   ├── card/                         # Card internals
│   │   ├── _backdrop.scss            # Backdrop image format
│   │   ├── _border-colors.scss       # Card border color presets, gated on the view container
│   │   ├── _core.scss                # Card container, borders, backgrounds, border/background color presets
│   │   ├── _cover-elements.scss      # Cover element styling, hover zoom, cover-content border, crop/fit/background
│   │   ├── _cover-placeholders.scss  # Placeholder/skeleton styles and visibility
│   │   ├── _cover-side.scss          # Side cover layout adjustments
│   │   ├── _cover.scss               # Cover flexbox system, wrapper positioning, masonry cover height overrides
│   │   ├── _title-area.scss          # Title, subtitle, Icon property glyph, extension badge
│   │   ├── _image-color.scss         # Color-filled cover/thumbnail/poster/backdrop: background rule + poster/backdrop tint arms; icon-filled arm: background suppression, card-derived glyph color, one absolute layout rule
│   │   ├── _image.scss               # Shared image styles across all formats (load gate, full-opacity hold, dim, fullbleed img)
│   │   ├── _multi-image.scss         # Multi-image frames: frame step animations, Slide nav arrows, multi-image icon, both indicators' hide during a hover scrub and hidden state after a swipe, single-image degrade, hover zoom cancel
│   │   ├── _poster.scss              # Poster image format
│   │   ├── _previews.scss            # Thumbnail sizing, text preview, position layouts
│   │   ├── _url-button.scss          # URL button: glyph, pinned position on .card, the first element's clearance (url-clear marks), over-image look, hover background
│   │   └── _url-button-selectors.scss # Shared URL button selector variables for cards whose corner is on an image (emits no CSS)
│   │
│   ├── _color-presets.scss           # Shared color preset list for the card background, shadow color and view background loops; the dark-veil and light-veil card selectors (one per format, shared with the tint-dark and tint-light text arms); palette-color(), a probed preset color of either theme with its stock value, which the card preset palette re-points with; scale-rung(), a probed --color-base-* rung with its stock value
│   ├── _compact.scss                 # Narrow pane breakpoints, compact toolbar
│   ├── _container.scss               # Container queries, width system, scroll fade
│   ├── _focus.scss                   # Focus rings, focus-visible
│   ├── _full-screen.scss             # Phone full screen: hides the view header, Bases toolbar and search row while bars are hidden
│   ├── _grid-masonry-shared.scss     # Shared card views layout: groups, group headings, card foundation, content-visibility
│   ├── _grid-view.scss               # Grid: CSS Grid columns, subgrid, grid spacing
│   ├── _hover-and-touch.scss          # Hover and touch visual feedback, cursor gating
│   ├── _ink-bleed.scss               # Ink bleed mixin: room past a clip or scroll boundary for focus rings and tag borders, cancelled by a negative margin (emits no CSS)
│   ├── _image-viewer.scss            # Image viewer overlay, chrome, cursor rules
│   ├── _masonry-view.scss            # Masonry: absolute positioning, container rules, transitions
│   ├── _properties.scss              # Property row system, labels, timestamps, paths, paired property layout
│   ├── _property-colors.scss         # Color presets for labels, text, subtitle, title, title icon; the card preset palette's veil re-points
│   ├── _scroll-gradient.scss         # Horizontal/vertical gradient masks for scrollable content
│   ├── _selectors.scss               # Shared structural selectors — the two ancestor chains that scope rules to this plugin's views
│   ├── _tags.scss                    # Tag styles (outline/fill/plaintext/theme)
│   ├── _text-selection.scss          # Text selectability + cursor rules (open-on-title, poster-revealed)
│   ├── _utilities.scss               # Utility classes
│   ├── _variables.scss               # Derived CSS custom properties
│   └── main.scss                     # Entry point — @use's all partials in order
│
├── tests/                            # Mirrors src/ structure
│   ├── __mocks__/
│   │   └── obsidian.ts
│   ├── bases/
│   │   ├── batch-slicing.test.ts
│   │   ├── card-keyboard.test.ts
│   │   ├── card-view-shared.test.ts
│   │   ├── change-detection.test.ts
│   │   ├── correction-guards.test.ts
│   │   ├── full-screen/
│   │   │   ├── factory.test.ts
│   │   │   ├── scroll-rules.test.ts
│   │   │   ├── settle-slot.test.ts
│   │   │   └── system-chrome.test.ts
│   │   ├── full-screen-behavior.test.ts
│   │   ├── grid-cold-start.test.ts
│   │   ├── grid-equalize.test.ts
│   │   ├── grid-row-equalize-schedule.test.ts
│   │   ├── grid-scroll-pin.test.ts
│   │   ├── grid-scroll.test.ts
│   │   ├── group-heading.test.ts
│   │   ├── hidden-render-replay.test.ts
│   │   ├── key-scroll-guard.test.ts
│   │   ├── masonry-css-relayout.test.ts
│   │   ├── masonry-reveal.test.ts
│   │   ├── masonry-unpark.test.ts
│   │   ├── mount-roundtrip.test.ts
│   │   ├── property-color-fallback.test.ts
│   │   ├── proportional-layout.test.ts
│   │   ├── reclamp-resized-text-previews.test.ts
│   │   ├── render-path-choice.test.ts
│   │   ├── scroll-pin.test.ts
│   │   ├── shared-renderer.test.ts
│   │   ├── stale-views.test.ts
│   │   ├── sync-responsive-classes.test.ts
│   │   ├── update-cards-in-place.test.ts
│   │   ├── utils.test.ts
│   │   ├── view-config-repair.test.ts
│   │   └── view-load-subscriptions.test.ts
│   ├── core/
│   │   ├── base-file.test.ts
│   │   ├── color-scale-probe.test.ts
│   │   ├── constants.test.ts
│   │   ├── content-loader.test.ts
│   │   ├── content-visibility.test.ts
│   │   ├── context-menu.test.ts
│   │   ├── css-color.test.ts
│   │   ├── data-transform.test.ts
│   │   ├── display-styles.test.ts
│   │   ├── drag.test.ts
│   │   ├── embed-scroll-fade.test.ts
│   │   ├── emoji-glyph.test.ts
│   │   ├── file.test.ts
│   │   ├── group-fold-store.test.ts
│   │   ├── history-back.test.ts
│   │   ├── html-value.test.ts
│   │   ├── hover-and-touch.test.ts
│   │   ├── image-extraction.test.ts
│   │   ├── image-invert-scope.test.ts
│   │   ├── image-loader.test.ts
│   │   ├── image-viewer-gestures.test.ts
│   │   ├── image-viewer-hover.test.ts
│   │   ├── image-viewer-lifecycle.test.ts
│   │   ├── image-viewer-preload.test.ts
│   │   ├── image.test.ts
│   │   ├── inline-value-marker.test.ts
│   │   ├── keyboard-nav-arrows.test.ts
│   │   ├── keyboard-nav-container-focus.test.ts
│   │   ├── keyboard-nav-cull-guard.test.ts
│   │   ├── keyboard-nav-delete-focus.test.ts
│   │   ├── keyboard-nav-delete-hold.test.ts
│   │   ├── keyboard-nav-held-reveal.test.ts
│   │   ├── keyboard-nav-hover-attach.test.ts
│   │   ├── keyboard-nav-hover-guards.test.ts
│   │   ├── keyboard-nav-hover-takeover.test.ts
│   │   ├── keyboard-nav-masonry-groups.test.ts
│   │   ├── keyboard-nav-reveal-plan.test.ts
│   │   ├── keyboard-nav-ring.test.ts
│   │   ├── keyboard-nav-scroll-cancel.test.ts
│   │   ├── keyboard-nav-scroll-correction.test.ts
│   │   ├── keyboard-nav-unhide.test.ts
│   │   ├── markdown-parsing/
│   │   │   ├── blocks.test.ts
│   │   │   ├── definitions.test.ts
│   │   │   ├── emphasis.test.ts
│   │   │   ├── hidden-elements.test.ts
│   │   │   ├── inline-code.test.ts
│   │   │   ├── inline-math.test.ts
│   │   │   ├── opaque-scan.test.ts
│   │   │   └── tables.test.ts
│   │   ├── multi-image/
│   │   │   ├── frame-state.test.ts
│   │   │   ├── hover-zoom.test.ts
│   │   │   ├── icon.test.ts
│   │   │   ├── preload.test.ts
│   │   │   ├── scrub.test.ts
│   │   │   ├── slide-navigator.test.ts
│   │   │   ├── slide-wheel-guard.test.ts
│   │   │   └── status-probe.test.ts
│   │   ├── open-file-action.test.ts
│   │   ├── pane-target.test.ts
│   │   ├── pending-picture.test.ts
│   │   ├── poster-paragraph-clamp.test.ts
│   │   ├── poster.test.ts
│   │   ├── preset-values.test.ts
│   │   ├── property-display.test.ts
│   │   ├── property-extraction.test.ts
│   │   ├── property-helpers.test.ts
│   │   ├── property-mapping.test.ts
│   │   ├── randomize.test.ts
│   │   ├── render-utils.test.ts
│   │   ├── scroll-gradient.test.ts
│   │   ├── scroll-preservation.test.ts
│   │   ├── settings-schema.test.ts
│   │   ├── text-preview-dom.test.ts
│   │   ├── text-preview.test.ts
│   │   ├── text-selection.test.ts
│   │   ├── truncation-cut.test.ts
│   │   ├── url-value.test.ts
│   │   ├── user-scroll-intent.test.ts
│   │   ├── viewer-dismissal.test.ts
│   │   ├── viewer-gestures/
│   │   │   ├── drag-intent.test.ts
│   │   │   ├── finger-tracker.test.ts
│   │   │   ├── motion.test.ts
│   │   │   ├── tap-pairs.test.ts
│   │   │   └── zoom-math.test.ts
│   │   ├── view-colors.test.ts
│   │   ├── view-validation.test.ts
│   │   ├── virtual-scroll.test.ts
│   │   ├── visual-value.test.ts
│   │   ├── youtube-preview.test.ts
│   │   └── youtube-step-down.test.ts
│   ├── helpers/                      # Shared test fixture factories
│   │   ├── async.ts                  # flushMicrotasks — drains microtasks, fake timers or not; deferred — a promise the test settles
│   │   ├── bases-config.ts           # createBasesConfigStub() — minimal BasesViewConfig stand-in
│   │   ├── card-view-harness.ts      # CardViewHarness — the minimal constructed CardViewShared; contentHiddenReveal — the shared content-hidden reveal methods for a plain view stub
│   │   ├── frame-queue.ts            # installFakeRaf — a manual rAF queue a suite flushes frame by frame
│   │   ├── full-screen-fixtures.ts   # Phone full screen fixtures: the Capacitor StatusBar stub installed at import (statusBar), the navigation stub (mobileNavigation), setNativeChrome, makeDOM, makePlugin, the fake workspace (activateLeaf, resetWorkspace, leafChangeListenerCount), stubLiftLayout, addSearchRow, addMaskedRootSplit, setKeyboardHeight, deliverResize, scrollListTo, mousedown, touch
│   │   ├── multi-image-fixtures.ts   # Shared multi-image suite fixtures: firePointer, fireTouch, flushMicrotasks (re-exported from async.ts), mountDualImageEmbed
│   │   ├── preload-fixtures.ts       # Preload worker and status probe stubs: the Image stubs (LoadingImage, HttpFailingImage, DeferredImage), usePreloadStubs, mockStatus, requestedUrls, deferred (re-exported from async.ts)
│   │   ├── resize-observer.ts        # InertResizeObserver, RecordingResizeObserver, StubResizeObserver — the ResizeObserver stand-ins jsdom lacks: one that never delivers, one recording each instance with spies and its callback, one recording what it observes and delivering a content-box entry
│   │   ├── scroll-port.ts            # rect, makeScrollPort, makeCard, stubFocusVisible — a jsdom scroll port keyboard navigation's findScrollPort accepts, stubbed-rect cards inside it, and the keyboard-or-click :focus-visible answer jsdom cannot give
│   │   ├── thumbnail-urls.ts         # youtubeThumbnailUrl — the YouTube rung URL written out independently, so suites pin its format
│   │   ├── url-values.ts             # placeholderAddress, PlaceholderUrlValue, placeholderList — URL values as Frontmatter Markdown Links leaves them: a placeholder address on data, the real link on the first drawing only
│   │   ├── view-stub.ts              # createViewStub — a Grid or Masonry view off its prototype for driving processDataUpdate and onDataUpdated, its render state from CardViewShared's own initializer, and haltAtSort, which stops a full render at RENDER_HALT; createFastPathStub — the same view driven through onDataUpdated, its queued render a spy
│   │   ├── viewer-fixtures.ts        # Shared image viewer test harness: makeApp, buildCard, triggerClick, lastScopeHandler, a recording Element.animate stub (installAnimateRecorder) + completeRecordedAnimations, setup/teardown
│   │   └── virtual-card-rects.ts     # makeGridRects, makeMasonryRects, buildCardsAndRects, pressArrow — mounted cards with the VirtualCardRects a view's getVirtualRects would hand over, and one arrow press through handleArrowNavigation
│   ├── utils/
│   │   ├── after-two-frames.test.ts
│   │   ├── card-spacing.test.ts
│   │   ├── class-swap.test.ts
│   │   ├── css-time.test.ts
│   │   ├── editable-target.test.ts
│   │   ├── emoji-value.test.ts
│   │   ├── file-extension.test.ts
│   │   ├── icon-name.test.ts
│   │   ├── image-release.test.ts
│   │   ├── link-parser.test.ts
│   │   ├── load-slice.test.ts
│   │   ├── masonry-layout.test.ts
│   │   ├── median.test.ts
│   │   ├── note-content.test.ts
│   │   ├── note-read.test.ts
│   │   ├── point-in-rect.test.ts
│   │   ├── sanitize.test.ts
│   │   └── view-scope.test.ts
│   ├── constants.test.ts
│   ├── main.test.ts
│   ├── persistence.test.ts
│   ├── plugin-settings.test.ts
│   ├── setup.ts
│   └── version-bump.test.ts          # Synced from plugins/local/shared/; edit the source there
│
├── AGENTS.md                         # AI agent instructions
├── CLAUDE.md                         # AI agent instructions (pointer)
├── esbuild.config.mjs                # Build config (JS/TS only)
├── eslint.config.js                  # Lint rules (obsidianmd plugin)
├── main.ts                           # Plugin entry point — registers views, commands, API
├── manifest.json                     # Obsidian plugin manifest
├── package.json                      # Dependencies, scripts, metadata
├── styles.css                        # Compiled CSS (build artifact, gitignored)
├── tsconfig.json                     # TypeScript compiler options
├── version-bump.mjs                  # Release preflight gates + version bump (synced from plugins/local/shared/)
└── vitest.config.ts                  # Test config (vitest, jsdom)
```
