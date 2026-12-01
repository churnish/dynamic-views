---
title: Screenshots
description: How screenshots for the README and the help pages are captured and processed — window size, the crop, sRGB conversion, rounded corners, the shadow baked into the README version and the 80% lossy compression — with the script that does it.
author: 🤖 Generated with Claude Code
updated: 2026-11-29
---
# Screenshots

The README's screenshots live in `screenshots/`, the help pages' in `help/content/Attachments/`. Both are 1676 px wide: GitHub's widest README image (838 CSS px) at 2x, so GitHub shows a README screenshot 1:1 on Retina screens.

A README screenshot holds the Obsidian window at 1580 × 1234 with Obsidian Help's `#interface` shadow and 1px edge baked in, on a transparent background, since GitHub can't draw the shadow. A help page screenshot is the window alone: the help site's CSS draws the same shadow around it.

## Capture

- **Window**: one Obsidian window, 1024 × 800 points (2048 × 1600 px on a Retina Mac): the size of a window opened with **New window** in the command palette.
- **Shot**: a window screenshot with macOS's window shadow left in, as macOS's own screenshot tool saves it (`Cmd+Shift+4`, then `Space`, then click the window). The script crops the shadow off and rounds the corners.

## Processing

[`process-screenshots.py`](process-screenshots.py) turns each capture into two files, both 1676 px wide and compressed at 80%:

| Output | What it is | Goes in |
| --- | --- | --- |
| `readme/<name>.png` | The window at 1580 × 1234 on Obsidian Help's shadow and edge, 1676 × 1346 in all | `screenshots/` |
| `help/<name>.png` | The window alone, corners rounded | `help/content/Attachments/`, embedded as `![alt](attachments/<name>.png#interface)` so the site's CSS draws the shadow |

Both start the same way: crop to the window's opaque area, resize to 1676 px wide (Lanczos), convert to sRGB.

Why each step exists:

- **sRGB conversion**: macOS saves captures with the display's profile (`Color LCD`). Without converting, browsers read the raw values as sRGB and the screenshot looks washed out.
- **Rounded corners**: the crop keeps a sliver of macOS's window shadow in each corner, outside the rounded window. Rounding the corners at the window's own radius, a 17 pt circle measured from a capture, removes it. The shadow also darkens the window's outermost pixels where the edge starts to curve, which would show as two short dark ticks per corner, so the script repaints that 3 px ring with the edge's color from just past the curve.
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

The first argument is the folder holding the raw captures: the script processes every PNG in it and keeps each file's name. The second receives `readme/` and `help/`.

The window is 790 × 617 CSS px because the captures are 1024 × 800 points: scaled to 1580 px wide, a 1024 × 800 window is 1234 px tall. A capture at another size still works, but `WIN_CSS`, `CANVAS_CSS`, `README_BUTTONS` and `HELP_BUTTONS` then need recomputing.
