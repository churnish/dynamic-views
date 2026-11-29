---
title: README screenshots
description: How the README screenshots are captured and processed — window size, the crop, the baked-in Obsidian Help shadow, sRGB conversion and the 80% lossy compression — with the script that does it.
author: 🤖 Generated with Claude Code
updated: 2026-11-29
---
# README screenshots

The README's screenshots live in `screenshots/`.

Each file is 1676 × 1346: GitHub's widest README image (838 CSS px) at 2x, so GitHub shows it 1:1 on Retina screens. It holds the Obsidian window at 1580 × 1234 with Obsidian Help's `#interface` shadow and 1px edge baked in, on a transparent background.

## Capture

- **Window**: one Obsidian window, 1024 × 800 points (2048 × 1600 px on a Retina Mac): the size of a window opened with **New window** in the command palette.
- **Shot**: capture the window with CleanShot X, with its shadow and padding turned off. The script still crops to the window's opaque area and rounds the corners, which removes the sliver of macOS shadow left in each corner. Name the files `cover.png`, `thumbnail.png`, `poster.png`, `backdrop.png`.

## Processing

[`screenshots/process-screenshots.py`](../screenshots/process-screenshots.py) turns each capture into three files:

| Output | What it is |
| --- | --- |
| `no-shadow/<name>.png` | The window alone: cropped to its opaque area, resized to 1676 px wide (Lanczos), display color profile kept |
| `with-shadow/lossless/<name>.png` | The `no-shadow` file converted to sRGB, resized to 1580 px wide, corners rounded (26 px), on Obsidian Help's shadow and edge, tagged sRGB |
| `with-shadow/<name>.png` | The lossless file at 80% lossy quality (pngquant): the one that goes in `screenshots/` |

Why each step exists:

- **sRGB conversion**: macOS saves captures with the display's profile (`Color LCD`). Without converting, browsers read the raw values as sRGB and the screenshot looks washed out.
- **Lanczos resizing in Pillow, not in Chromium**: Chromium's resampling blurs text noticeably at this scale.
- **Shadow drawn by Chromium**: the shadow and edge are Help's exact CSS (`publish.css`, `span.image-embed[src$="#interface"]`), rendered by headless Chromium on a transparent page and composited under and over the screenshot. Shadow is painted only outside the window, as CSS does. Radius 13 CSS px matches the macOS window corner at this size.
- **Weighted window buttons**: lossy PNG keeps 256 colors, and in photo-heavy shots the photos take nearly all of them, turning the red, yellow and green window buttons dull. The script appends six rows of copies of the buttons below the image before compressing, so the palette keeps their colors, then crops the strip off.

## Requirements

- Python 3 with Pillow (`pip3 install pillow`)
- `chrome-headless-shell`, from `npx @puppeteer/browsers install chrome-headless-shell@stable` (lands under `~/.cache/puppeteer/chrome-headless-shell/`)
- `pngquant`: ImageOptim bundles it at `/Applications/ImageOptim.app/Contents/Frameworks/ImageOptimGPL.framework/Versions/A/Resources/pngquant`; Homebrew's works too

## Run

From the repo root:

```bash
python3 screenshots/process-screenshots.py <path/to/captures> <path/to/output>
```

The first argument is the folder holding the raw captures; the second receives `no-shadow/` and `with-shadow/`. Copy `with-shadow/*.png` (not `lossless/`) into `screenshots/`.

The window is 790 × 617 CSS px because the captures are 1024 × 800 points: scaled to 1580 px wide, a 1024 × 800 window is 1234 px tall. A capture at another size still works, but `WIN_CSS`, `CANVAS_CSS` and `BUTTONS` then need recomputing.
