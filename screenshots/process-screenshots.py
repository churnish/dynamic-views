#!/usr/bin/env python3
"""README screenshots: crop, resize, bake Obsidian Help's #interface shadow, compress. See screenshots/readme-screenshots.md."""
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
    sys.exit(f'{name} not found; see Requirements in screenshots/readme-screenshots.md')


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
