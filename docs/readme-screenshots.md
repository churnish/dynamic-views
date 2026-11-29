---
title: README screenshots
description: How the README screenshots are captured and processed — window size, demo bases, the crop, the baked-in Obsidian Help shadow, sRGB conversion and the 80% lossy compression — with the script that does it.
author: 🤖 Generated with Claude Code
updated: 2026-11-29
---
# README screenshots

The README shows four screenshots from `screenshots/`, in this order: `cover.png`, `thumbnail.png`, `poster.png`, `backdrop.png`. The README links them by relative path (`screenshots/cover.png`); GitHub resolves it, and the community plugin directory rewrites it to `https://raw.githubusercontent.com/churnish/dynamic-views/HEAD/screenshots/...`.

Each file is 1676 × 1346: GitHub's widest README image (838 CSS px) at 2x, so GitHub shows it 1:1 on Retina screens. It holds the Obsidian window at 1580 × 1234 with Obsidian Help's `#interface` shadow and 1px edge baked in, on a transparent background.

## Capture

- **Vault and bases**: the Dev vault, `dynamic-views/Marketing/Bases/Fashion/` — `Cover.base` (Masonry view), `Thumbnail.base` (Grid), `Poster.base` (Masonry), `Backdrop.base` (Grid). Each filters `dynamic-views/Marketing/Source notes/Fashion/` with `hide != true`: set `hide: true` (a boolean, never the string `"true"`) on notes to keep them out of a shot.
- **Window**: one Obsidian window, 1024 × 800 points (2048 × 1600 px on a Retina Mac), with the four bases open as tabs in the order Cover, Thumbnail, Poster, Backdrop, the active one selected.
- **Color scheme**: light for Cover and Thumbnail, dark for Poster and Backdrop.
- **Shot**: `Cmd+Shift+4`, then `Space`, then click the window. The capture keeps macOS's window shadow; the script crops it off. Name the files `cover.png`, `thumbnail.png`, `poster.png`, `backdrop.png`.

## Processing

The script below turns each capture into three files:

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

Save the script as `readme-screenshots.py` anywhere outside the repo, then:

```bash
python3 readme-screenshots.py ~/Desktop/captures ~/Desktop/out
```

The first argument is the folder holding the raw captures; the second receives `no-shadow/` and `with-shadow/`. Copy `with-shadow/*.png` (not `lossless/`) into `screenshots/`.

```python
#!/usr/bin/env python3
"""README screenshots: crop, resize, bake Obsidian Help's #interface shadow, compress. See docs/readme-screenshots.md."""
import glob, io, os, subprocess, sys, tempfile
from PIL import Image, ImageCms, ImageDraw

NAMES = ('cover', 'thumbnail', 'poster', 'backdrop')
CANVAS_CSS = (838, 673)          # file = 1676 x 1346 at 2x
WIN_CSS = (24, 12, 790, 617)     # window left, top, width, height in CSS px
RADIUS_CSS = 13
SCALE = 2
BUTTONS = (64, 37, 166, 68)      # window buttons in the final image, with margin
BUTTON_ROWS = 6
QUALITY = '0-80'

SHADOW = ('box-shadow:0 0.5px 0.9px rgba(0,0,0,0.021),0 1.3px 2.5px rgba(0,0,0,0.03),'
          '0 3px 6px rgba(0,0,0,0.039),0 10px 20px rgba(0,0,0,0.06)')
EDGE = 'box-shadow:inset 0 0 0 1px rgba(0,0,0,0.15)'


def find_tool(patterns, name):
    for p in patterns:
        hits = sorted(glob.glob(os.path.expanduser(p)))
        if hits:
            return hits[-1]
    sys.exit(f'{name} not found; see Requirements in docs/readme-screenshots.md')


CHROME = find_tool(['~/.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-*/chrome-headless-shell'], 'chrome-headless-shell')
PNGQUANT = find_tool(['/Applications/ImageOptim.app/Contents/Frameworks/ImageOptimGPL.framework/Versions/A/Resources/pngquant',
                      '/opt/homebrew/bin/pngquant', '/usr/local/bin/pngquant'], 'pngquant')


def render_layer(css, tmp, name):
    """Render one CSS box-shadow on a transparent page, at 2x."""
    x, y, w, h = WIN_CSS
    html = (f'<!DOCTYPE html><html><head><style>html,body{{margin:0;background:transparent}}'
            f'.f{{position:absolute;left:{x}px;top:{y}px;width:{w}px;height:{h}px;'
            f'border-radius:{RADIUS_CSS}px;{css}}}</style></head><body><div class="f"></div></body></html>')
    page, png = f'{tmp}/{name}.html', f'{tmp}/{name}.png'
    open(page, 'w').write(html)
    subprocess.run([CHROME, '--headless', '--hide-scrollbars', f'--force-device-scale-factor={SCALE}',
                    '--default-background-color=00000000', f'--window-size={CANVAS_CSS[0]},{CANVAS_CSS[1]}',
                    f'--screenshot={png}', f'file://{page}'], check=True, capture_output=True)
    return Image.open(png).convert('RGBA')


def compress(src, out, tmp):
    """pngquant at 80%, with the window buttons weighted so the palette keeps their colors."""
    im = Image.open(src)
    icc = im.info.get('icc_profile')
    im = im.convert('RGBA')
    w, h = im.size
    tile = im.crop(BUTTONS)
    tw, th = tile.size
    aug = Image.new('RGBA', (w, h + BUTTON_ROWS * th), (0, 0, 0, 0))
    aug.paste(im, (0, 0))
    for r in range(BUTTON_ROWS):
        for c in range(w // tw):
            aug.paste(tile, (c * tw, h + r * th))
    aug.save(f'{tmp}/aug.png')
    subprocess.run([PNGQUANT, f'--quality={QUALITY}', '--speed', '1', '--force',
                    '--output', f'{tmp}/aug-q.png', f'{tmp}/aug.png'], check=True)
    q = Image.open(f'{tmp}/aug-q.png')
    q.load()
    kw = {'optimize': True}
    if 'transparency' in q.info:
        kw['transparency'] = q.info['transparency']
    if icc:
        kw['icc_profile'] = icc
    q.crop((0, 0, w, h)).save(out, **kw)


def main(src_dir, out_dir):
    for d in ('no-shadow', 'with-shadow', 'with-shadow/lossless'):
        os.makedirs(f'{out_dir}/{d}', exist_ok=True)
    x, y, w, h = (v * SCALE for v in WIN_CSS)
    srgb = ImageCms.createProfile('sRGB')
    srgb_bytes = ImageCms.ImageCmsProfile(srgb).tobytes()
    big = Image.new('L', (w * 4, h * 4), 0)
    ImageDraw.Draw(big).rounded_rectangle((0, 0, w * 4 - 1, h * 4 - 1), RADIUS_CSS * SCALE * 4, fill=255)
    mask = big.resize((w, h), Image.LANCZOS)
    with tempfile.TemporaryDirectory() as tmp:
        shadow, edge = render_layer(SHADOW, tmp, 'shadow'), render_layer(EDGE, tmp, 'edge')
        for name in NAMES:
            path = f'{src_dir}/{name}.png'
            if not os.path.exists(path):
                print(f'skip {name}: no {path}')
                continue
            src = Image.open(path)
            icc = src.info.get('icc_profile')
            rgba = src.convert('RGBA')
            # 1. Crop off macOS's window shadow: keep the fully opaque area
            win = rgba.crop(rgba.getchannel('A').point(lambda v: 255 if v == 255 else 0).getbbox())
            ww, wh = win.size
            plain = win.resize((CANVAS_CSS[0] * SCALE, round(wh * CANVAS_CSS[0] * SCALE / ww)), Image.LANCZOS)
            plain.save(f'{out_dir}/no-shadow/{name}.png', icc_profile=icc)
            # 2. From the 1676 px file: sRGB, window size, rounded corners, shadow under and edge over
            rgb = plain.convert('RGB')
            if icc:
                rgb = ImageCms.profileToProfile(rgb, ImageCms.ImageCmsProfile(io.BytesIO(icc)), srgb,
                                                renderingIntent=ImageCms.Intent.PERCEPTUAL)
            shot = rgb.resize((w, h), Image.LANCZOS).convert('RGBA')
            shot.putalpha(mask)
            out = shadow.copy()
            out.alpha_composite(shot, (x, y))
            out.alpha_composite(edge)
            lossless = f'{out_dir}/with-shadow/lossless/{name}.png'
            out.save(lossless, icc_profile=srgb_bytes, optimize=True)
            # 3. 80% lossy with the window buttons weighted
            compress(lossless, f'{out_dir}/with-shadow/{name}.png', tmp)
            print(f'{name}: {out.size[0]} x {out.size[1]}, '
                  f'{os.path.getsize(f"{out_dir}/with-shadow/{name}.png") // 1024} KB')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: readme-screenshots.py <captures folder> <output folder>')
    main(sys.argv[1], sys.argv[2])
```

The window is 790 × 617 CSS px because the captures are 1024 × 800 points: scaled to 1580 px wide, a 1024 × 800 window is 1234 px tall. A capture at another size still works, but `WIN_CSS`, `CANVAS_CSS` and `BUTTONS` then need recomputing.
