---
title: Doc index
description: Index of all project docs — when and why to read each one.
author: 🤖 Generated with Claude Code
updated: 2026-11-30
---
# Doc index

> [!important]
> While an effort is made to keep these docs continuously up to date, all content is generated with Claude Code and may contain inaccuracies — verify important information against source code.

Cross-plugin knowledge docs (platform quirks, Obsidian API gotchas, Electron/CSS rendering issues) live in a [shared repository](https://github.com/churnish/odkb).

| Doc | Read before |
|---|---|
| [overview.md](overview.md) | First time working on this codebase, or need a high-level understanding of the plugin's architecture and major systems. |
| [principles.md](principles.md) | Making trade-off decisions — what the plugin prioritizes and why. |
| [project-structure.md](project-structure.md) | Navigating the codebase, finding files, or understanding module responsibilities — documents the full directory tree with file descriptions. |
| [release-guide.md](release-guide.md) | Running a release, bumping versions, or troubleshooting the release pipeline — documents the full npm version lifecycle, GitHub Action build, and rollback procedures. |
| [screenshots/README.md](../screenshots/README.md) | Retaking or reprocessing screenshots for the README or the help pages — documents how they're captured (window size, shot) and the script that crops, resizes and compresses them, baking Obsidian Help's shadow into the README version. |

## arch/

Stable reference docs for system internals — data structures, render pipelines, invariants, and design decisions.

| Doc | Read before |
|---|---|
| [card-dom-structure.md](arch/card-dom-structure.md) | Working on card internals, card CSS selectors, property rows, the rows above the title (`.card-lead`), the URL button's place and its clearance marks, or `image()`, `icon()` and `html()` values drawn in property rows, list items and the subtitle — documents the full card hierarchy, class names, property row structure, the title line clamp, and the property image, icon and html DOM. |
| [config-reactivity.md](arch/config-reactivity.md) | Working on config-change propagation, render hash, dirty-checking, formula edits and `now()`/`this` results reaching the cards, `onDataUpdated`, stale config guards, CSS fast-path, plugin settings reactivity, incremental update paths, the settings template change event (`SETTINGS_TEMPLATE_CHANGE`), the render-path decision (`chooseRenderPath()`), an update or a group fold toggle arriving during a batch, an expand's load or a pending full render, Masonry's relayout after a `css-change`, where a view subscribes to events (`onload()`, never the constructor), or the views a plugin reload leaves stale (`stale-views.ts`) — documents the full pipeline from config change to re-render decision, and how and why stale views are rebuilt. |
| [drag-handlers.md](arch/drag-handlers.md) | Working on drag handlers, DataTransfer, drop behavior, hover suppression during drag, the WebKit card drag fade, or WebKit touch handling — documents the factory system, platform quirks (including what is established about `dragend` on WebKit touch drags), dataset freshness pattern, and drag ghost implementation. |
| [full-screen.md](arch/full-screen.md) | Working on full screen bar hide/show, spacer + scroll anchoring (Android), the lift layout and its idle settle (iOS), gradient swap mask-image, WAAPI animations, direction detection, height locking, tap shield, or platform-specific branches — documents the complete architecture, state model, settle sequences, and invariants. |
| [grid-layout.md](arch/grid-layout.md) | Working on grid layout, CSS Grid columns, content visibility, grid-specific resize/infinite scroll, or any compensating `scrollTop` write in either card view, or a group fold racing a full render, a batch or an expand — documents the full architecture, data structures, render pipeline, guard system, the scroll pin, the key-scroll guard, whole-pixel rows and estimates, and invariants. |
| [image-loading.md](arch/image-loading.md) | Working on image loading, caching, aspect ratios, broken URL tracking, the Icon property image's resolution and failure policy, property images (`image()` values in rows, lists and the subtitle: resolution, text fallback, release, and the batched follow-up after a load or failure), embed extraction, the content-loader dedup pipeline, pending external pictures (an unproven external picture parked in a hidden holder until the first-rows watch or its load proves it, the unpark pass, and why external ratios are never persisted), the downloads a view starts at open, releasing a discarded card's downloads, YouTube thumbnails (WebP serving, rung selection by target width, the stand-in check, the missing-rung memo, the step-down helper, the per-rung time limit and the hidden-until-proven class), or the reserve that refills a failed slot — documents the two-tier cache architecture, fallback chain, load handler wiring, and invariants. |
| [image-viewer.md](arch/image-viewer.md) | Working on the image viewer (`image-viewer.ts` and its `image-viewer-session.ts`, `image-viewer-pose.ts`, `image-viewer-open.ts`, `image-viewer-navigator.ts`, `image-viewer-keys.ts` and `image-viewer-gestures.ts` modules) — its gestures, keyboard handlers, arrow and swipe navigation (`viewer-navigation.ts`, the stepper in `multi-image/steps.ts`), desktop wheel/pointer gestures, mobile touch handling, the open animation, the session record and image viewer cleanup, the YouTube full-resolution upgrade, or considering hiding the card view under the image viewer — documents the module split, the gesture backend, keyboard handler map, navigable image set snapshot, the session record and its one unwind, and invariants. |
| [keyboard-nav.md](arch/keyboard-nav.md) | Working on keyboard focus management, arrow-key navigation, the reveal's scroll, hover-to-start or tab-to-start activation, roving tabindex and where the tab stop sits, the Mod+Arrow open, focus state, or focus restored after a delete or a redraw — documents the spatial navigation algorithm, the reveal, activation flows, per-container focus state, the delete and redraw focus restores, popout rebinding, and invariants. |
| [masonry-layout.md](arch/masonry-layout.md) | **Frozen** — not kept up to date due to extensive masonry work. Verify against source code. |
| [poster.md](arch/poster.md) | Working on poster static clipping, scroll reset, tap-to-reveal, hover intent, display mode switching, or the `interactToShowDetails` setting boundary — documents the clipping pipeline, reset lifecycle, interaction handlers, and invariants. |
| [property-layout.md](arch/property-layout.md) | Working on property pairing, paired widths, placement above and below the title (`.card-lead`) and the text preview, compact mode, truncated property values, the property name cap, the URL button's room beside a first row or pair, or property scroll gradients — documents the pairing algorithm and its cuts, the CSS-only paired layout, the gradient and truncation passes, CSS state classes, and invariants. |
| [scroll-position.md](arch/scroll-position.md) | Changing or debugging where a card view's pane lands after a render, a resize, a delete, a shuffle or back/forward navigation — maps every trigger to the scroll restore it runs, the precedence among restores in one render, and measured pitfalls of pixel restores. |
| [scss-organization.md](arch/scss-organization.md) | Working on SCSS partials, import order, adding new partials, or understanding stylesheet dependencies — documents the file categories, loading order rationale, and dependency relationships. |
| [settings-resolution.md](arch/settings-resolution.md) | Working on settings defaults, persistence, templates, sparse storage, the resolution chain, or any per-view marker in `.base` files — documents the three-layer merge pipeline, stale config guards, type coercion, the template toggle, the new-view marker and title seed (why a marker, and why replacing one is hazardous), the live template read behind Property color fallbacks, and invariants. |
| [image-navigation.md](arch/image-navigation.md) | Working on multi-image navigation (`src/core/multi-image/`), gesture detection, animation sequencing, the per-element frame record (`frame-state.ts`), image preloading, failed image recovery, the external image status probe (`probeExternalImageStatus`), or the multi-image corner icon's hidden state (`icon.ts`) — documents the navigator state machine, gesture boundary algorithm, undo window, why preloading preempts one card at a time, indicator exclusivity and its restore triggers, cleanup lifecycle, and invariants. |
| [write-path-safety.md](arch/write-path-safety.md) | Adding or modifying any file write operation — inventories all write paths, documents allowed/prohibited APIs, and lists invariants that prevent data corruption. |

## dev/

Empirical development artifacts — research logs, optimization tracking, and investigation records. Documents what was tried, measured, rejected, and learned.

| Doc | Read before |
|---|---|
| [card-views-roadmap.md](dev/card-views-roadmap.md) | Working on shared card views performance — card rendering, CardHandle cleanup, property measurement, forced reflow reduction, and status tracking. |
| [cls-elimination.md](dev/cls-elimination.md) | Working on post-resize scroll-idle CLS (#358) — documents the problem, proven constraints, all tried approaches with results, remaining candidates, and empirical findings. |
| [cls-reverse-placement.md](dev/cls-reverse-placement.md) | Continuing reverse masonry placement (#358) — documents the shared design, Phase 4 (reverse greedy) bugs and failure analysis, Phase 8 (directional flush stacking) implementation and bugs, and testing environment quirks. |
| [cls-source-isolation.md](dev/cls-source-isolation.md) | Investigating the actual source of visible CLS (#358) — diagnostic experiments, measurement methodology, Layout Shift API limitations, ruled-out sources, and remaining unknowns. |
| [embed-scroll-fade.md](dev/embed-scroll-fade.md) | Working on the embedded-view edge fade, or considering a CSS scroll-driven animation anywhere near the card views — documents the three rejected approaches with their on-device failure modes, why the native settings-pane fade does not transfer, and the constraints the CSS encodes. |
| [full-screen.md](dev/full-screen.md) | Working on full screen mobile scrolling — documents native Obsidian behavior, empirical findings, WebKit compositor constraints, CSS scroll-driven animation research, rejected approaches, Chrome/146 Android show flash (compositor render surface lifecycle, scrollTop tile re-rasterization, custom property inheritance cost), the space reclaim constraint, and `overflow-anchor`/`scroll-state()` platform timeline tracking. |
| [grid-roadmap.md](dev/grid-roadmap.md) | Working on Grid performance — documents virtual scroll committed-row lock, CSS Grid style recalc bottleneck, forced reflow reduction, rejected approaches, and status tracking. |
| [icon-alignment.md](dev/icon-alignment.md) | Working on icon vertical alignment with text — documents all failed approaches (CSS, canvas TextMetrics, offscreen DOM), Android text autosizing constraints, the offscreen measurement exemption, and the live DOM measurement solution. |
| [masonry-roadmap.md](dev/masonry-roadmap.md) | Working on masonry performance — documents all optimizations by system (scroll, resize, image loading, rendering, virtual scroll, grouped masonry), priority table from T1-T12 profiling, and status tracking. |
| [mobile-perf-roadmap.md](dev/mobile-perf-roadmap.md) | Working on iPhone 13 compositor or memory performance, or reading a Safari Timelines recording — documents empirical findings (Safari Timeline, memory audits), the 30fps cap shared with native, the memory-instrument precondition, prioritized optimization approaches, and status tracking. |

## patterns/

Reusable conventions and recipes — coding patterns, CSS quirks, and configuration guides that apply across the codebase.

| Doc | Read before |
|---|---|
| [css-variable-wrapping.md](patterns/css-variable-wrapping.md) | Adding, modifying, or locally overriding external Obsidian CSS variables, declaring a variable derived from one, or choosing a selector for a default-valued class (`:not()` exclusion, `:is()` over `[class*=]`) — documents the plugin-namespaced wrapper pattern, resolution semantics, the local override gotcha, and why card-scoped palettes require derived variables to be declared inside the card. |
| [eslint-config.md](patterns/eslint-config.md) | Modifying [eslint.config.js](../eslint.config.js), adding eslint overrides, or troubleshooting lint errors. |
| [hover-and-touch.md](patterns/hover-and-touch.md) | Adding, modifying, or debugging hover or touch press behavior — complete inventory of all hover and touch interactions, pointer type support (mouse/pen/touch), gating mechanisms (`canHover`, `isHoverPointer`, `isTouchPointer`, `@media (any-hover: hover)`), device behavior matrix, and touch press feedback architecture. |
| [view-navigation.md](patterns/view-navigation.md) | Probing, querying, or targeting Dynamic Views elements via CDP, WebKit Inspector, or DOM queries, driving an interaction with synthetic events, or setting up a probe whose result depends on mount state, a popout's realm, which window makes a network request and which CDP target holds it, which leaves a click opened, the current build, preloading, card colors and shadows read mid-transition, or image fixtures — documents the full view hierarchy, correct selectors, platform-specific probing patterns, probe preconditions, probe recipes (phone emulation on desktop, creating a base, attributing vault reads, card drops, stripped cards, memory and GC on desktop), and which gestures cannot be synthesized. |
| [popout-window-safety.md](patterns/popout-window-safety.md) | Using `getOwnerWindow(el)`, `el.ownerDocument`, or `getAllDocuments()` in code that may run in popout windows — documents the DOM-derived pattern, passing every open document to work with no element, safe exceptions, and common mistakes. |
| [scss-nesting-conventions.md](patterns/scss-nesting-conventions.md) | Adding or restructuring `.dynamic-views` selectors in SCSS partials — covers what to nest and what to leave flat. |
| [view-configuration.md](patterns/view-configuration.md) | Configuring per-view settings for Bases — setting keys, defaults, ranges, templates, workflows, and per-view CSS variable overrides via `cssClasses`. |
