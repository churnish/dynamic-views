---
title: Embed scroll fade
description: Why the embedded-view edge fade is driven by a scroll listener rather than a CSS scroll-driven animation — three rejected approaches with their on-device failure modes.
author: 🤖 Generated with Claude Code
updated: 2026-09-02
---
# Embed scroll fade

A soft fade at the top and bottom edge of an embedded view while there is scrollable content past that edge, so a height-capped embed reads as scrollable rather than cut off.

Implemented in [embed-scroll-fade.ts](../../src/core/embed-scroll-fade.ts) and the fade block in [_grid-masonry-shared.scss](../../styles/_grid-masonry-shared.scss).

## Rejected approaches

All three were established on-device before the feature shipped. **Do not retry them.**

| Approach | Failure |
|---|---|
| `animation-timeline` / `scroll-timeline` on `.bases-view` | Breaks card rendering outright on Chromium **and** WebKit when present from initial page load. Any ancestor of Masonry/Grid's `position: absolute` cards does it. |
| Timeline hosted off `.bases-view` (`timeline-scope`, sibling host) | Cards survive, but the positioned pseudo-elements never paint on WebKit/iOS despite computing the correct opacity. A paint bug, confirmed on-device across three separate CSS-only redesigns. |
| CSS `transition` on the fade opacity | Lags behind the scroll it is meant to track, because JS already writes a new value on every scroll event. |

The survivor is a scroll listener writing a custom property, reusing each view's existing throttled scroll pipeline rather than adding a second raw listener.

## Why the native mechanism does not transfer

Obsidian's own settings-pane fade is not a gradient. `.setting-page-titlebar` is an opaque sticky bar casting a same-colour `box-shadow`:

```css
.setting-page-titlebar {
  position: sticky;
  top: 0;
  z-index: 1;
  background-color: var(--settings-background);
  box-shadow: 0 var(--size-4-2) var(--size-4-2) 0 var(--settings-background);
}
```

The bar is a **child of the scroller**, so its shadow always lands on the scrolling content. An embed's `.bases-header` is a **sibling above** `.bases-view` instead, which rules the mechanism out three ways:

- A shadow cast from the toolbar could only fade the **top** edge. Nothing sits below `.bases-view` to cast an upward one — `embed-actions` is present on some embeds and absent on others.
- A `box-shadow` is always on. Gating it on scroll position means animating its alpha from JS anyway, at which point one sticky-pseudo mechanism covering both edges is simpler.
- Mixing mechanisms — shadow at the top, pseudo-element at the bottom — would need the two to match visually under every theme.

So the implementation takes the *look*, not the implementation.

## Constraints the CSS encodes

- **`z-index: 2`, not `1`.** `.bases-view` establishes no stacking context — `container-type: inline-size` does not create one (probed in Chromium 150); `contain: layout style` does. In a Grid embed the pseudo therefore shares a stacking context with `.card { position: relative; z-index: 1 }`, ties, and loses on tree order, painting the top fade *under* the cards. Masonry escapes only because `.masonry-container` carries `contain: layout style`. `2` puts the fade above resting cards, which is the right order. It was also ordered below a stuck group heading (20, `.stuck` 24) — headings no longer stick, and that half of the reasoning is dead.
- **A plain `top: 0` / `bottom: 0`, never a negative offset.** `--bases-embed-padding` can resolve as a two-value shorthand, which makes `calc(-1 * var(--bases-embed-padding))` invalid and silently drops the sticky offset.
- **The inset is zeroed by re-pointing core's own variables**, not by overriding `padding-block` / `border-block` on `.bases-embed > .bases-view`. The property override would strip a native Cards embed's padding and delete an embedded Table's top and bottom borders, which app.css draws via `--bases-embed-border-width`.
- **`pointer-events: none`** — without it the two strips swallow clicks on the cards beneath.
- **`:not(.is-being-dragged-over)`** — app.css defines `.bases-view.is-being-dragged-over:after` as a full-bleed accent drop tint at `--layer-cover`. The fade `::after` outranks it and would replace the drop tint mid-drag.
- **Every rule is scoped to the two plugin view types.** An unqualified `.bases-embed .bases-view` hits embedded Table, Cards and List views too.

## Known pre-existing defect

> **Resolved by removal**: group headings are no longer sticky anywhere, so nothing pins above the embed's edge. Kept for the variable-coupling note in the second paragraph, which still holds.

A stuck group heading in a grouped embed is clipped above the edge. `--dynamic-views-bases-view-padding` is the full-tab chrome inset (12px) that the sticky heading offsets against, but an embed paints `--bases-embed-padding` — 4px before this feature, 0 after — so the clip widens from 8px to 12px.

Re-pointing that variable in embeds is **not** a one-line fix: [_grid-masonry-shared.scss](../../styles/_grid-masonry-shared.scss) also feeds it into the group heading's width and negative-margin math, the same arithmetic that overflowed a heading 51px per side at gap 64.
