---
title: Mobile performance roadmap
description: iPhone 13 compositor and memory optimization options — empirical findings, the 30fps cap shared with native, prioritized approaches, and status tracking for low-end WKWebView devices.
author: 🤖 Generated with Claude Code
updated: 2026-09-29
---
# Mobile performance roadmap

See also: [`odkb/ios-webkit-quirks.md`](https://github.com/churnish/odkb/blob/main/ios-webkit-quirks.md), [`odkb/webkit-compositor-constraints.md`](https://github.com/churnish/odkb/blob/main/webkit-compositor-constraints.md)

Optimization options for Masonry views with poster images on low-end iOS devices (iPhone 13 — 4GB RAM, A15 GPU). Findings are from empirical Safari Timeline profiling and on-device memory audits. iPad M3 and Pixel 8a are unaffected due to 8GB RAM and faster GPUs.

## Problem summary

| Issue | Metric | Healthy |
|---|---|---|
| Compositor bottleneck | 60-96ms per composite | <4ms |
| Frame drops (14s recording) | 297/479 at 60fps, 104 at 30fps | 0 |
| WKWebView memory | 659MB (page=343MB, js=256MB) | <500MB |
| WKWebView hard limit | ~1-1.5GB | — |
| Decoded image bitmaps | 119MB (15 images × ~8MB) | — |
| Mounted cards | 34 / 300 virtual items | — |

## Approaches

### 1. Remove `will-change: transform` from idle poster images

**Status**: Done

Every poster `<img>` had `will-change: transform` for the reveal zoom animation. This pre-promoted each image to its own GPU compositor layer — 15+ full-resolution decoded bitmap textures permanently in VRAM. The A15 GPU can't composite this many layers during full-screen hide/reveal, causing 60-96ms composites.

**Fix**: Move `will-change` to active states only (`.poster-revealed` for tap, `.poster-hover-active` for desktop hover). One-time layer promotion cost on first interaction is negligible vs permanent GPU overhead during scroll.

**Impact**: Compositing — removes ~15 GPU layers from the compositor tree during normal scrolling.

### 2. `createImageBitmap` with `resizeWidth` for poster images

**Status**: Not started

Poster images decode at native resolution (e.g., 3000×2000 = 24MB RGBA). Max display size on iPhone 13 is ~390px × 3 DPR = 1170px. Everything wider wastes decoded memory.

`createImageBitmap(blob, { resizeWidth: 1170, resizeQuality: 'medium' })` decodes AND downscales off the main thread. Supports Safari 15+ (verify on target iOS version). Falls back to canvas if unavailable.

**Estimated savings**: 15 images from 119MB → 52MB (at 3× DPR) or 24MB (at 2× DPR).

**Integration point**: Intercept image URL before setting `img.src` in the image load pipeline. For `app://` URLs (local vault images), use `fetch()` + `createImageBitmap()`.

**Tradeoff**: Adds async processing to the image load path. Canvas fallback needed for older Safari. Poster zoom may show lower-resolution image momentarily.

### 3. Clear `img.src` on unmount

**Status**: Done

When virtual scroll unmounts a card, the `<img>` element is removed from the DOM — but WKWebView may keep the decoded bitmap in its image cache. Setting `img.src = ''` before removal forces the browser to release the decoded bitmap.

**Integration point**: In the virtual scroll unmount path, before `item.el.remove()`.

**Impact**: Low-effort, potentially medium memory savings from WKWebView's decoded image cache eviction.

### 4. Tighten mount zone for poster format on iOS

**Status**: Not started

Current mount zone on mobile: viewport ± 1× pane height. With poster images as the dominant memory consumer, reduce to ± 0.5× pane when `imageFormat === 'poster'` and `Platform.isIosApp`.

Reduces mounted cards from ~34 to ~20-24, cutting decoded image memory proportionally.

**Tradeoff**: More visible card pop-in during fast scroll. Poster cards already have fade-in animation, so visual impact may be minimal.

### 5. JS-computed visibility tiers (replace broken IO)

**Status**: Not started

`content-visibility: hidden` IntersectionObserver is disabled on iOS due to infinite reflow loop (WebKit re-evaluates IO entries when geometry changes from cv:hidden, creating a cycle). The alternative: skip IO entirely and compute visibility from scroll position in JS.

Masonry already has position + height for every virtual item via `syncVirtualScroll`. Add a third tier:

```
Tier 0: In viewport         → fully visible
Tier 1: mount zone, not VP  → mounted, visibility: hidden
Tier 2: outside mount zone  → unmounted (current behavior)
```

`visibility: hidden` prevents painting but maintains layout geometry — no IO re-fire. Since masonry cards are absolutely positioned with JS-computed dimensions, `contain: strict` can isolate them further.

**Impact**: Reduces painting cost for off-screen-but-mounted cards. Does NOT reduce compositing as aggressively as `content-visibility: hidden`, but avoids the reflow loop.

**Note**: `visibility: hidden` still paints to a transparent buffer. For GPU composite reduction, this is less effective than `content-visibility: hidden` but safe on WebKit.

### 6. `contain: strict` on iOS poster cards

**Status**: Not started

Add `contain: strict` (currently `contain: layout style paint`) to poster cards on iOS. The `size` component tells the browser that the card's internal rendering is unaffected by ancestor geometry changes (e.g., full-screen class toggle).

```scss
body.is-ios .dynamic-views-masonry .card.image-format-poster.masonry-positioned {
  contain: strict;
}
```

**Caveat**: `contain: size` means the element contributes 0px to intrinsic sizing. Since masonry cards are absolutely positioned with explicit inline widths/heights, this should be safe. Verify that `aspect-ratio` still works correctly under `contain: size`.

### 7. Detach full-screen from body class

**Status**: Done

`body.classList.add('full-screen-active')` triggers subtree-wide style invalidation across the entire document. Android's show path already avoids body-class invalidation by using inline styles (documented in `full-screen.ts`). iOS hide path still uses the body class.

**Fix**: Move `full-screen-active` from body to leafContent (`[data-type='bases']`) on iOS. CSS selectors split into Android (body class) and iOS (leaf class) variants. Only background-color on body/app-container/workspace uses inline styles (unreachable from leaf).

**Tradeoff**: CSS selectors are more verbose (dual Android/iOS variants for shared rules). Lower risk than full inline replacement — CSS rules remain the source of truth.

### Rejected: gate `checkAndLoadMore` during momentum

Gating `checkAndLoadMore()` during WebKit momentum coasting prevented infinite scroll from loading new batches. The user scrolls to the content boundary, hits a hard wall, can't load more until touching the screen. Worse UX than the original momentum kills. Only gate expensive operations (`remeasureAndReposition`), not content loading.

## Verified results

Post-fix Safari Timeline recording (approaches #1, #3, #7 all applied):

| Metric | Pre-fix | Post-fix |
|---|---|---|
| Composite max | 96ms | 56ms |
| Composites <4ms (healthy) | low | 79% (680/861) |
| Style recalc max | 23ms | 5ms |
| Decoded image memory | 119MB sustained | Transient 0–16MB |

Remaining 21% composites >4ms may be A15 hardware-bound. iPad M3 and Pixel 8a unaffected.

## 30fps cap, shared with native

**Observed**: 2026-09-23, iPhone 13 with Low Power Mode off — Safari Timelines recordings of this plugin's image viewer and of Obsidian's native one.

**Both image viewers render at exactly 30fps, idle included.** Composite gaps inside touches had a median of 33.0ms in the plugin's image viewer and 32.8ms in native's.

- **Not the plugin's cap.** It is Obsidian's or the device's: after a restart with every community plugin off, native's image viewer still looked capped.
- **Not WebKit's Low Power Mode throttle** (WebKit bugs 168837 and 169138), with Low Power Mode off.
- **Cause unknown**, and outside the plugin. Thermal mitigation is unconfirmed.

With the cap equal, the two measured alike:

- **Finger move to next frame**: a median of 14.2ms in the plugin's image viewer and 10.8ms in native's.
- **Everything else stayed small** across the recordings: touch handlers under 0.1ms at p95, a few ms of main-thread time per gesture, composites of 1.2ms at p95, and no style recalc over 10ms.
- **The image cannot trail the finger through a transition.** On the Mac, writing a new transform to an open image viewer's image started no CSS transition.
- **Rejected on this data: suspending the card view under the image viewer.** Nothing measurable came from it — see "The card view stays rendered underneath" in [image-viewer.md](../arch/image-viewer.md#the-card-view-stays-rendered-underneath).

## Priority

| # | Approach | Target | Impact | Effort | Risk |
|---|---|---|---|---|---|
| 1 | Remove `will-change` from idle posters | Compositing | High | Low | Low |
| 2 | `createImageBitmap` resizeWidth | Memory | Very high | Medium | Medium |
| 3 | Clear `img.src` on unmount | Memory | Medium | Low | Low |
| 4 | Tighter mount zone for poster on iOS | Memory | Medium | Low | Low |
| 5 | JS-computed visibility tiers | Compositing + Memory | Medium | Medium | Low |
| 6 | `contain: strict` on iOS poster cards | Compositing | Medium | Low | Medium |
| 7 | Detach full-screen from body class | Compositing | High | Medium | Medium |

## Empirical context

- **Safari Timeline profiling** works on WKWebView over USB — Layout & Rendering, Memory, and Frames instruments are available. No flame chart (open WebKit bug since 2012). Exported as JSON, parseable with Python for automated analysis.
- **An export holds only the instruments switched on while recording.** Memory can be off where it is expected on: one scroll recording's `recording.instrumentTypes` held only layout and rendering-frame, with no memory snapshots at all.
  - **Precondition** for any memory conclusion: `recording.instrumentTypes` includes memory.
  - **Keep recordings short**: start just before the gesture under test. That recording ran 22 minutes because it started long before the scroll.
- **Virtual scroll is working correctly**: 34/300 cards mounted, 266 unmounted. No blob URL leaks. Images only exist on mounted cards.
- **659MB total memory**: page=343MB (DOM tree, layout tree, render tree for entire workspace), js=256MB (Obsidian core + all plugins + metadata cache), other=60MB. Not a plugin leak — it's the full app footprint on a 4GB device.
- **`performance.now()` on iOS Safari has 1ms resolution** — limits profiling precision.
- **`performance.mark()`/`performance.measure()`** work in WKWebView iOS 11+.
