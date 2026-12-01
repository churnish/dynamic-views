---
title: Poster image format
description: Poster image format architecture — static content clipping, scroll reset, tap-to-reveal, hover intent, display mode switching, and the CSS-only vs full-render setting boundary.
author: 🤖 Generated with Claude Code
updated: 2026-12-01
---
# Poster image format

The poster image format positions a full-bleed background image behind card content. Two interaction modes control how content is presented: **static** (always visible, JS-clipped to fit) and **interactive** (hidden by default, revealed on hover/tap). The core logic lives in `src/core/poster.ts` with wiring in `src/bases/shared-renderer.ts`.

## Display modes

Poster cards have two visual display modes controlled by the `imageDisplayMode` setting:

| Mode | Container class | Content layout | Image treatment |
|---|---|---|---|
| **Fade** | `poster-mode-fade` | Bottom-aligned, `max-height: 70%`, lower under a URL button (see below) | Gradient overlay from bottom |
| **Overlay** | `poster-mode-overlay` | Full card height | Image dimmed via `filter: brightness()` |

Both modes are purely CSS. Switching between them changes the available content area, which affects static clipping calculations. The URL button is a child of `.card` in both, pinned to its top-right corner, so a switch moves nothing; on an Overlay poster with an image and Interact to show details on, a revealed card's content scrolls under the pinned button (accepted).

**Fade URL button cap**: a Fade poster with an image counts its corner as on the image, so its URL clearance reserves are zeroed, and the 70% cap alone let bottom-aligned content reach the button box (measured: a lead row or the title under the glyph in 64 of 464 states). On a card with a URL button (`has-url-icon`), [_url-button.scss](../../styles/card/_url-button.scss) caps `.card-content` at `min(70%, max(100% − the button box's block extent, one title line))`: states already clear keep 70%, the content top stays at or below the box's bottom (`--dynamic-views-url-button-box-block`, 32px desktop and 40px mobile from the card's top), and the one-line floor keeps a title on cards 47–57px tall, where `clampToFit()` would otherwise leave a 0px content box or a title sliver. No JS changes: `clipPosterStaticOverflowBatch()`, `clipLeadsPushingOutTitle()` and the revealed scroll read the content box. Residue, never more than before the cap: cards under ~60px tall (desktop) or ~66px (mobile) can still meet the box, and on Left-glyph cards under ~77px tall (desktop) or ~85px (mobile) the gutter's `min-height` on `.card-content` outranks `max-height`.

### Fade tint

The fade gradient is a real DOM element (`.poster-gradient`) created in `shared-renderer.ts` — not an `::after` pseudo-element, which forces async compositor layer creation and a 1-3 frame blank flash on WebKit virtual scroll remount.

Its color comes from the per-view `tint` setting, which `applyLineAndModeVariables()` writes onto the `.dynamic-views` container as exactly one `tint-*` class. The same setting governs the overlay tint and the backdrop tint — one key, three rule sets, disambiguated by the container's `poster-mode-*` class and the card's `image-format-*` class:

| Value | Container class | `--dynamic-views-poster-fade-rgb` | Text |
|---|---|---|---|
| Dark | `tint-dark` | `0 0 0` | `--dynamic-views-scale-light-10` / `-30` (fallbacks `#fafafa` / `#e4e4e4`) |
| Light | `tint-light` | `255 255 255` | `--dynamic-views-scale-dark-10` / `-30` (fallbacks `#232323` / `#333333`) |
| Adapt to color scheme (default) | `tint-adapt` | follows `body.theme-dark` / `body.theme-light` | follows |

JS always writes one of the three classes, so every card always carries a tint class — there is no untinted state to guard against. Each palette rule is two selectors: the explicit tint, plus the `tint-adapt` arm gated on `body.theme-dark` or `body.theme-light`.

The gradient stops read these variables, and the same two rules re-point the text (`--text-normal`, `--text-muted`, `--text-faint` and their `--dynamic-views-*` twins) through `overlay-text-colors()` ([_backdrop.scss](../../styles/card/_backdrop.scss)), as the overlay and backdrop arms do, so light fade flips the text dark in the rule that whitens the gradient. Both are set on `.card.image-format-poster.has-poster`, and the variables inherit down to `.poster-gradient`. The text rungs are `--color-base-10` and `--color-base-30` of the scale opposite the veil (the light scale for Dark, the dark scale for Light), published on `body` by [color-scale-probe.ts](../../src/core/color-scale-probe.ts); the hex fallbacks render before its first run.

Preset text colors follow the veil too: in light mode, a Fade or Overlay poster with Tint Dark re-points the card preset palette to the dark theme's hue colors and accent, so a text color setting on Red or Accent shows the dark-mode value over the dark veil; in dark mode, one with Tint Light re-points it to the light theme's — see [Card preset palette](../patterns/css-variable-wrapping.md#card-preset-palette-and-the-veil-re-points).

`tint` is in `CSS_ONLY_SETTINGS_KEYS` — a repaint-only setting that changes the container class without re-rendering cards or resetting scroll.

## Static vs interactive

The `interactToShowDetails` setting controls the interaction model:

| Value | Container class | Behavior |
|---|---|---|
| `false` (default) | `poster-static` | Content always visible, JS clips overflow |
| `true` | *(none)* | Content hidden, revealed on hover (desktop) or tap (mobile) |

**This setting is NOT CSS-only** — toggling it requires a full re-render because interactive mode depends on render-time event handler setup (the poster reveal's subscription to the card's hover intent for desktop hover, `isPosterClickReveal` for mobile tap). The container-level `poster-static` class toggle alone is insufficient. See [hover-and-touch.md](../patterns/hover-and-touch.md) for the pointer type filtering and hover intent gating architecture.

## Static clipping pipeline

`clipPosterStaticOverflowBatch(cards)` measures card content and hides elements that don't fit. Internally decomposed into **five phases** — three writes and two reads — run across every card in the batch; a single card is a one-element batch. Two of the phases exist solely to fold the per-paragraph text preview clamp into the same read/write separation.

```
clipPosterStaticOverflowBatch(cards)  — the only entry point (2 reflows total, not 2 per card)
│
├── 1. clearPosterClipState(cardEl) → PosterClipPrepared | null           [WRITE]
│      ├── Card is content-hidden → record as stale, return null (see Content-hidden filter)
│      ├── Otherwise drop any stale record
│      ├── Remove .poster-clip-hidden from all elements
│      ├── Reset --dynamic-views-title-lines on .card-title
│      ├── Reset --dynamic-views-subtitle-lines on .card-subtitle
│      ├── Reset --dynamic-views-text-preview-lines on .card-text-preview
│      ├── clearParagraphClampState() → <p> children, if .has-paragraphs
│      ├── No .card-content, or nothing clippable and no title → return null
│      └── Returns { contentEl, leadEl, titleEl, titleTextEl, subtitleEl, clippable[],
│                    textPreviewEl, textPreviewWrapper, paragraphs[] }
│
├── 2. measurePreparedParagraphClamp(prepared)                            [READ]
│      → ParagraphClampMeasurement | null
│      └── measureParagraphClamp(): line height, inherited budget,
│          unclamped <p> heights
│
├── 3. applyParagraphClamp(clamp)                                         [WRITE]
│      └── Clamps <p>s to the container's line budget
│
├── 4. measurePosterClipGeometry(cardEl, prepared, caps)                  [READ]
│      → PosterClipMeasured | null
│      ├── scrollHeight <= clientHeight (no overflow) → return null
│      ├── getBoundingClientRect() for all clippable elements + .card-title-text
│      ├── getComputedStyle().lineHeight for text preview, subtitle, title
│      ├── Rects are re-expressed in layout px from .card-content's top, so an ancestor transform such as the Enlarge scale does not change clip decisions
│      └── caps from readPosterLineCaps() — one container read, not one per card
│
├── 5. applyPosterClipDecisions(prepared, measured, paragraphClamp)       [WRITE]
│      ├── Element fully below clip boundary → add .poster-clip-hidden
│      ├── Element partially visible:
│      │   ├── Text preview → clampToFit() → fitted line count
│      │   │   └── fitted > 0 → applyParagraphClamp(clamp, fitted)
│      │   └── Subtitle → clampToFit() with --dynamic-views-subtitle-lines
│      └── Title (never hidden) → clampToFit() with --dynamic-views-title-lines
│
└── clipLeadsPushingOutTitle() — second batch, only for cards whose lead pushed the title out
       ├── Collect cards with a .card-lead whose titleRect.top + titleLineHeight > clipBottom
       ├── clearPosterClipState(), then .poster-clip-hidden on the .card-lead itself        [WRITE]
       ├── Lead items removed from clippable (index-coupled with rects)
       ├── measurePreparedParagraphClamp → applyParagraphClamp                              [READ, WRITE]
       ├── measurePosterClipGeometry                                                        [READ]
       └── applyPosterClipDecisions                                                         [WRITE]
```

**Why paragraph clamping sits inside the poster pipeline**: unclamped `<p>` text inflates `.card-content`'s `scrollHeight` and shifts every rect below the preview, so phase 4 would decide to hide elements that in fact fit. The clamp must be applied before the geometry read, and its own inputs must be read before that — hence the extra read/write pair rather than a call to `applyPerParagraphClamp` from inside phase 1.

**Why phase 5 needs no re-measure**: `ParagraphClampMeasurement.heights` are recorded unclamped, so they stay valid at any budget. Phase 5 re-runs `applyParagraphClamp` with the reduced fitted count using the same heights, keeping the write phase read-free.

**Batch variant**: `clipPosterStaticOverflowBatch` runs each phase across every card before moving to the next — all clears, then all paragraph reads, then all paragraph clamps, then all geometry reads, then all clip writes. Two forced reflows total regardless of card count, plus two for the second batch when some card needs it.

**Second batch — the title outranks the lead**: the rows above the title (`.card-lead`) sit above it, and the bottom-up loop hides everything below the title first, so one pass can leave the title wholly below the clip edge — against the invariant that the title is never hidden. `clipLeadsPushingOutTitle()` takes the cards whose title's first line does not fit (`titleRect.top + titleLineHeight > clipBottom`), clears them, and hides the `.card-lead` element itself, after the clear, since `clearClipOverrides()` removes the class from the whole card. Hiding the lead's items instead left its containers' gaps above the title (measured 6–22px). The clear reset the paragraph clamp, so its read and write run again; the lead's items leave each prepared `clippable` before the geometry read, since `clippable[i]` and `rects[i]` are index-coupled; then the decisions apply. A lead the clip hid leaves the title as the first visible text, so the stylesheet gives that title the URL button's reserve, unless a Top marker row hangs above the lead: that row stays the first visible element, keeps the mark and is 16px from the title, across `.card-content`'s gap.

**Container caps in the batch**: caps are memoized per `.dynamic-views` container rather than read once off the first card. A compact-stacked batch is collected per document and can span two views with different line settings.

### Content-hidden filter

`clearPosterClipState` returns `null` for any card inside a `content-visibility: hidden` subtree, so every entry point inherits the filter — callers do not repeat it. Such cards measure at zero height, making clip work meaningless.

- **Stale clip kept**: a hidden card keeps whatever clip state it had rather than having it cleared. Stale clipping is the cheaper of the two wrong states, which is why the guard sits before the clear rather than after it.
- **Recorded for the reveal**: the guard adds the card to a module-level `WeakSet` that `hasStalePosterClip()` reads, and a batch that reaches a visible card drops it. It mirrors the stale gradient record in `scroll-gradient.ts` (see [property-layout.md](property-layout.md)), for the same reason: a reveal need not resize the card, so the size-guarded clip in the card size observer need not run.
- **Hidden cards still reach the batch**: the card size observer reads no size of a content-hidden card, but passes one whose width changed to the batch, and `clipPosterCards()` passes its hidden cards on while seeding no clip size from them, so both get recorded.
- **Re-clipped on reveal**: Grid's `runVirtualScrollSync()` and Masonry's `syncVirtualScroll()` collect the cards they reveal that `hasStalePosterClip()` reports, and run one batch over those still clippable (`isClippablePosterCard()`), after the text preview clamp catch-up, which rewrites the paragraph budget the clip reads, and the gradient catch-up. Both run it through `CardViewShared.catchUpRevealedPasses()`, which a card focus reveals — arrow navigation, the delete and redraw restores — reaches too, through `CardViewShared.unhideFocusTarget()`. A card revealed with no record costs a set lookup.

**Why it matters**: measured before the record existed, 5 of 12 revealed clippable poster cards whose subtitle grew one line while hidden overflowed their content box by 1.6 to 15.7 px until a clip ran.

### Clippable elements (DOM order)

The bottom-up loop stops at the first element that fits, so the list must match visual order:

1. For `.card-lead`: children of its own `.card-properties-top`, its `.card-text-preview-wrapper` when it holds it, then children of its own `.card-properties-bottom`
2. `.card-subtitle` (from `.card-title-area`)
3. The same three for `.card-body`

Title is handled separately — it is never hidden, only line-clamped. The URL button is never clippable: a child of `.card` in every format, out of flow and pinned to the corner, it neither competes for content height nor can be clipped away.

**No URL button strips**: the poster `.card-content` and title area once carried padding strips with equal negative margins, and the Fade content cap a `--size-2-2` compensation (`calc(70% + …)`), to give the in-header button's hover background room inside the clip. With the button on `.card`, all three are gone (measured to net zero), the cap is `max-height: 70%` (lower under a URL button — see the Fade URL button cap), and the top scroll mask is back to the bottom mask's stops.

### Line clamp pattern

All three clampable text elements (title, subtitle, text preview) use CSS variables set via `setCssProps()`:
- `--dynamic-views-title-lines`
- `--dynamic-views-subtitle-lines`
- `--dynamic-views-text-preview-lines`

All three elements carry their own clamp in base CSS, so poster only overwrites the variable. The subtitle's clamp lives on its `.property-value-wrapper` rather than on `.card-subtitle` itself, since the subtitle is a flex item and cannot host a `-webkit-box`. The variable is written on `.card-subtitle` and inherits down.

The **title** clamp sits on `.card-title` itself, where the variable goes, with `.card-title-text` a plain block inside it; the rect it is fitted against comes from `.card-title-text`, which WebKit and Chromium both give the clamped height. The clamp moved up from `.card-title-text` because WebKit made the floated title icon, a direct child of the `-webkit-box`, an item on its own row (see [card-dom-structure.md](card-dom-structure.md)).

`clampToFit()` never raises a line count: it caps its result at the container's value for that variable, read once per container during the measure phase. Poster reduces to fit, it does not override the per-view setting.

It returns **the applied line count**, or `0` when not even one line fits. The text preview branch needs the number, not a yes/no — the fitted count becomes the budget for the paragraph re-clamp in phase 5. Callers that only care whether the element survived compare the return against `0`.

### Call sites

| Context | Caller | Variant | Notes |
|---|---|---|---|
| Grid initial render | `clipPosterCards` | Batch | Last in Grid's post-insert pass, over the clippable cards. Masonry defers to the card RO — cards have no final size at render time |
| Card ResizeObserver | `shared-renderer.ts` | Batch | Clippable cards (`isClippablePosterCard`). Size-guarded (`lastClipWidth`/`lastClipHeight`); a content-hidden card whose width changed joins the batch only to be recorded |
| Reveal | Both views' scroll sync, `keyboard-nav/index.ts` | Batch | Recorded cards still clippable, after the clamp and gradient catch-ups |
| Picture unpark | `runUnparkPass()` (`shared-renderer.ts`) | Batch | Poster cards whose parked picture returned (see [image-loading.md](image-loading.md#unpark-pass-rununparkpass)): clippable ones clipped, after the pass's clamp, and the rest reset with `resetPosterClipping()` unless content-hidden. The card's `lastClipWidth`/`lastClipHeight` take the pass's reads. A parked Grid poster was clipped as imageless for a taller content box, and its card stays the same size, so no size delivery redoes the clip |
| `textPreviewLines` change | `applyCssOnlySettings` | Batch | Gated by `lastClippedTextPreviewLines` so an unchanged value fires nothing. Imageless Grid cards are included regardless of static mode |
| Static mode toggled ON | `applyCssOnlySettings` | Batch | Cards with an image only — static mode does not change the imageless content area |
| Display mode changed | `applyCssOnlySettings` | Batch | Deferred via `requestAnimationFrame` (CSS needs one frame to recalculate layout after class swap) |
| Compact-stacked settling | `processCompactStackedBatch` | Batch | Poster-static cards plus imageless Grid cards, after stacking changes property heights |

Every entry point above goes through `clearPosterClipState`, so none of them needs to filter out content-hidden cards. Choosing *which* cards to pass is still the caller's job. The batch sites select `.card.image-format-poster`, except the static-mode transition, which stays on `.has-poster`.

**Why imageless cards clip unconditionally in Grid**: their height is constrained by `aspect-ratio` like every other poster card in the row, so content overflows with no reveal interaction to recover it. The clip is therefore not tied to `interactToShowDetails`. Masonry is excluded — it writes an explicit per-card height and never applies the ratio to imageless cards.

`resetPosterClipping(cards: HTMLElement[])` exists as a standalone function for the transition-to-interactive path (static mode toggled OFF) and for a returned picture's poster card that is not clippable (the unpark pass). It takes an **array**, not a single card: restoring the container's line budget means re-measuring paragraph heights, so a per-card variant would cost one reflow per card. It runs its own three phases — clear every card's clip state and paragraph clamp, read paragraph metrics at the restored budget, re-clamp — for one reflow total.

## Display mode re-clip

When `imageDisplayMode` changes while in static mode, content area size differs (fade constrains to `max-height: 70%`, lower under a URL button, overlay uses full height). `applyCssOnlySettings` detects the mode change via a tri-state `prevMode`:

- `'overlay'` — container had `poster-mode-overlay`
- `'fade'` — container had `poster-mode-fade`
- `null` — first call (neither class present)

Re-clip only fires when `prevMode !== null && imageDisplayMode !== prevMode && isStatic`. The `null` guard prevents a spurious rAF re-clip on initial render.

## Scroll reset

`resetPosterScroll(cardEl)` resets vertical and horizontal scroll positions after the exit transition finishes (poster content fading out).

- Listens for `transitionend` on `.card-content` with a computed-duration fallback timeout (+50ms margin).
- Uses manual `removeEventListener` instead of `{ once: true }` — child transitions bubble up, pass the `e.target` guard (returning early), but `once` still removes the listener prematurely.
- `settled` flag prevents double-fire from the event + timeout race.

Called on: unhover (desktop), untap (mobile), dismiss-other (revealing card B dismisses card A).

## Tap-to-reveal

`handlePosterTapReveal(e, cardEl, openFilesFromTitle)` handles tap reveal/dismiss. Returns `true` if the event was consumed.

### Reveal (card not yet revealed)

1. `preventDefault()` + `stopPropagation()`
2. Dismiss any previously revealed card in the same `.dynamic-views` container (remove `poster-revealed` + `interact`, call `resetPosterScroll`)
3. Add `poster-revealed` + `interact` to the clicked card

### Dismiss (card already revealed, non-interactive area clicked)

1. `stopPropagation()` (no `preventDefault`)
2. Remove `poster-revealed` + `interact`
3. Call `resetPosterScroll`

### Passthrough (returns `false`)

- No `.card-poster` element in the card
- Click landed on an interactive element (`a`, `button`, `.tag`, etc.)
- Text is selected (prevents double-click word selection from being swallowed)
- Click landed on a text-target element when `openFilesFromTitle` is on

**A poster card without `.card-poster` opens like any card**: its picture failed, or waits unproven in the holder (see [image-loading.md](image-loading.md#pending-external-pictures-pending-picturets)), so there is nothing to reveal. Where `isPosterClickReveal` would skip the card-level open, the card click runs it once the card holds no `.card-poster`.

## Hover intent

Desktop poster hover rides the card's hover intent — it requires a pointer move after entry before activating. This prevents scroll-triggered false activations (mouse stationary, viewport scrolls card under cursor).

The card runs one hover intent, `setupCardHoverIntent` (`hover-and-touch.ts`), and the poster reveal subscribes to it:
1. **Card intent** — claims the hover source (cursor styles, link hover effects), records the hovered card for keyboard nav
2. **Poster reveal subscriber** (`subscribeCardHoverIntent`, only where `canPrimaryHover()` holds and `interactToShowDetails` is on) — adds `poster-hover-active` on activate, removing it from any other card first; removes it and calls `resetPosterScroll` on deactivate

One set of pointer listeners and one `hasMoved` latch serve both, canceled together by the card's `AbortController` signal on unmount. The subscriber needs no `viewer-active` check of its own: the card intent ignores the overlay's leave, and a poster card has no image viewer trigger anyway.

## `.interact` class lifecycle

This class gates ~60 CSS rules (hover colors, cursors, Slide nav arrows). It must be managed on ALL poster state transitions. Poster image zoom is NOT among them — it keys on `interact-hover`, which only hover input sets, so a tap never zooms. Tap reveal has its own zoom, keyed on `poster-revealed`.

| Transition | Action |
|---|---|
| Tap reveal | Add to revealed card |
| Tap dismiss | Remove from dismissed card |
| Dismiss-other (reveal card B) | Remove from card A |
| Hover activate | *(managed by the card's hover intent, `setupCardHoverIntent`, not poster-specific)* |
| Touch press | *(managed by setupTouchPress, not poster-specific)* |

Leaking it on dismissed cards causes stale hover effects, particularly visible on iPad with pointer input.

## Card height in Grid

Poster card height in Grid always follows the image aspect ratio — imageless cards included. The three Grid `aspect-ratio` rules in `card/_poster.scss` (fixed height on, dynamic, dynamic + contain) all select `.card.image-format-poster` with no `.has-poster` qualifier, so every card in a row resolves to the same ratio-derived height with no JS stretching involved.

On Chromium that height is rounded to a whole pixel (`height: calc-size(auto, round(nearest, size, 1px))`), so a poster row matches the whole-pixel height Grid records for it. See [Whole pixels](grid-layout.md#whole-pixels).

`overflow: hidden` on `.card.image-format-poster` is load-bearing: it zeroes the Grid automatic minimum size, letting `aspect-ratio` win over content height. Overflowing content is hidden by the clipping pipeline above.

**Masonry is excluded.** Its four `aspect-ratio` rules keep `.has-poster` — Masonry sizes each card individually and writes an explicit inline height, so applying the ratio to imageless cards would clip content with no row uniformity to gain.

Masonry pins a remounted card at its stored whole-pixel height until the scroll-idle pass (`mountVirtualItem` in [masonry-view.ts](../../src/bases/masonry-view.ts)), except a ratio-sized poster (`isRatioSizedPoster` in [poster.ts](../../src/core/poster.ts)), whose fractional ratio height would move its bottom-aligned text when the pin is released. The same exception applies in `proportionalResizeLayout` and `eagerPreMeasure`.

On Chromium, Masonry rounds its posters' ratio height to a whole pixel as Grid does. That makes each card's recorded `offsetHeight` match its real height, so the gap below every poster stays exact: gaps measured 7.5–8.5px against an 8px setting without the rounding, and exactly 8px with it. WebKit drops the declaration, which leaves the `isRatioSizedPoster` exception as the fix there.

**Row equalization**: when Trim letterbox bars (`trimLetterboxBars`) names Grid and the fit is Contain, the Grid view's `equalizeRowHeights()` runs the shared pass `equalizeRowRatios()` ([grid-equalize.ts](../../src/bases/grid-equalize.ts)) with `POSTER_ROW_EQUALIZE`, writing `--row-poster-aspect-ratio` so every card in a row matches the tallest image. With trimming off in Grid or a Crop fit, the pass removes the variable instead, since a value left behind would cap the height once trimming or Contain came back. Its `matchCard` selects all poster cards, but the ratio *read* is gated on `has-poster` (`hasRatio` in the config). That gate is load-bearing, not an optimization: `scheduleAllImagesFailed()` in `image-loader.ts` writes the fallback `--actual-aspect-ratio: 0.75` in the same callback where `handleAllImagesFailed()` drops `has-poster`, so a failed-image card is imageless *and* carries a real ratio that would otherwise poison the row max. A card whose picture waits unproven lacks `has-poster` too, so it takes the row's ratio, or natural height when no row mate has one. The write loop is ungated — an all-imageless row writes `0`, and `aspect-ratio: 1 / 0` degenerates to natural height. Skipping the write instead would leave a stale ratio from a previous row composition, since row membership shifts with column count and virtual-scroll re-indexing.

## Invariants

1. `clipPosterStaticOverflowBatch` always clears stale state before clipping — callers never need to call `resetPosterClipping` first.
2. `interactToShowDetails` is excluded from `CSS_ONLY_SETTINGS_KEYS` — toggling triggers a full re-render.
3. `imageDisplayMode` IS in `CSS_ONLY_SETTINGS_KEYS` — changes are instant CSS class swaps with deferred re-clip.
4. `transitionend` listeners in `resetPosterScroll` use manual removal, not `{ once: true }`.
5. `.interact` must be removed on ALL dismiss paths.
6. Batch reads (rects + lineHeights) happen before writes — no read-write interleaving within a single card. The batch variant extends this across multiple cards: all clears → all reads (one reflow) → all writes.
7. Display mode re-clip uses a `null`-guarded tri-state to skip the first call.
8. Loop call sites MUST pass every card to one `clipPosterStaticOverflowBatch` call — a one-card batch per loop iteration causes O(K) forced reflows.
9. `clearPosterClipState` does NOT guard on `has-poster` — callers are responsible for passing the right cards.
10. A new display setting that affects poster rendering MUST be classified correctly in `change-detection.ts` — added to `RENDERED_DISPLAY_KEYS` if it changes card DOM (so it reaches `renderHash` via `displayHash`), or left CSS-only otherwise (so the plugin-settings listener's `remeasureTextMetrics()` reclips posters instead). Misclassifying it silently drops the change.
11. `clampToFit` MUST NOT exceed the container's line-count value. The cap is read in the measure phase, never in the write phase — a `getComputedStyle` call during writes would break invariant 6 and force one style recalc per card in the batch path.
12. Content is only scrollable outside `poster-static`. Scrolling is gated behind interact-to-reveal on every platform, not just touch, so poster cards do not behave differently by input device — see the rationale comment in `card/_poster.scss`.
13. A clip that skips a content-hidden card records it, and every path that reveals a card — both views' scroll sync and keyboard navigation — re-clips a recorded card that is still clippable, after its clamp and gradient catch-ups. A new reveal path MUST un-hide through `CardViewShared.unhideCard()` and run its catch-ups, which do this.
