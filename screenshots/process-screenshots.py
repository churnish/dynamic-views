#!/usr/bin/env python3
"""Screenshots for the README and Dynamic Views Help: crop, resize, convert to sRGB, round the corners,
bake Obsidian Help's #interface shadow into the README version, compress. See screenshots/README.md."""
import glob, io, os, subprocess, sys, tempfile
from PIL import Image, ImageCms, ImageDraw

WIDTH = 1676                     # every output is 1676 px wide: GitHub's widest README image (838 CSS px) at 2x
CANVAS_CSS = (838, 673)          # README file = 1676 x 1346 at 2x
WIN_CSS = (24, 12, 790, 617)     # README window left, top, width, height in CSS px
RADIUS_CSS = 13                  # macOS window corner: a 17 pt circle (34 px in a 2x capture), measured, at the README window's size
RING = 3                         # outer corner ring, in px at 1676 wide, that macOS's shadow darkens in the capture
SCALE = 2
README_BUTTONS = (64, 37, 166, 68)  # window buttons in the README image, with margin
HELP_BUTTONS = (16, 12, 126, 48)    # window buttons in the help image, with margin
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
    sys.exit(f'{name} not found; see Requirements in screenshots/README.md')


CHROME = find_tool(['~/.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-*/chrome-headless-shell'], 'chrome-headless-shell')
PNGQUANT = find_tool(['/Applications/ImageOptim.app/Contents/Frameworks/ImageOptimGPL.framework/Versions/A/Resources/pngquant',
                      '/opt/homebrew/bin/pngquant', '/usr/local/bin/pngquant'], 'pngquant')
SRGB = ImageCms.createProfile('sRGB')
SRGB_BYTES = ImageCms.ImageCmsProfile(SRGB).tobytes()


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


def rounded_mask(size, radius):
    """Anti-aliased rounded rectangle: drawn at 4x, then reduced."""
    w, h = size
    big = Image.new('L', (w * 4, h * 4), 0)
    ImageDraw.Draw(big).rounded_rectangle((0, 0, w * 4 - 1, h * 4 - 1), radius * 4, fill=255)
    return big.resize(size, Image.LANCZOS)


def clean_corners(rgb, radius):
    """Repaint the outer ring of each corner with the edge's own color from just past the curve.

    The capture's shadow darkens the window's outermost pixels where its edge starts to curve; the rounded
    mask keeps them, and they show as two short dark ticks per corner. Each ring pixel takes the pixel at the
    same depth from its nearer edge, a few px past the curve."""
    w, h = rgb.size
    px = rgb.load()
    reach = radius + 6
    for flip_x in (False, True):
        for flip_y in (False, True):
            for y in range(radius):
                for x in range(radius):
                    d = ((radius - x) ** 2 + (radius - y) ** 2) ** 0.5
                    if d <= radius - RING:
                        continue
                    sx, sy = (reach, y) if y <= x else (x, reach)
                    tx, ty = (w - 1 - x if flip_x else x), (h - 1 - y if flip_y else y)
                    fx, fy = (w - 1 - sx if flip_x else sx), (h - 1 - sy if flip_y else sy)
                    px[tx, ty] = px[fx, fy]


def compress(im, buttons, out, tmp):
    """pngquant at 80%, with the window buttons weighted so the palette keeps their colors."""
    w, h = im.size
    tile = im.crop(buttons)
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
    kw = {'optimize': True, 'icc_profile': SRGB_BYTES}
    if 'transparency' in q.info:
        kw['transparency'] = q.info['transparency']
    q.crop((0, 0, w, h)).save(out, **kw)


def main(src_dir, out_dir):
    for d in ('readme', 'help'):
        os.makedirs(f'{out_dir}/{d}', exist_ok=True)
    paths = sorted(glob.glob(f'{src_dir}/*.png'))
    if not paths:
        sys.exit(f'no PNG files in {src_dir}')
    x, y, w, h = (v * SCALE for v in WIN_CSS)
    readme_mask = rounded_mask((w, h), RADIUS_CSS * SCALE)
    with tempfile.TemporaryDirectory() as tmp:
        shadow, edge = render_layer(SHADOW, tmp, 'shadow'), render_layer(EDGE, tmp, 'edge')
        for path in paths:
            name = os.path.splitext(os.path.basename(path))[0]
            src = Image.open(path)
            icc = src.info.get('icc_profile')
            rgba = src.convert('RGBA')
            # 1. Crop off macOS's window shadow (keep the fully opaque area), resize to 1676 px, convert to sRGB
            win = rgba.crop(rgba.getchannel('A').point(lambda v: 255 if v == 255 else 0).getbbox())
            ww, wh = win.size
            rgb = win.resize((WIDTH, round(wh * WIDTH / ww)), Image.LANCZOS).convert('RGB')
            if icc:
                rgb = ImageCms.profileToProfile(rgb, ImageCms.ImageCmsProfile(io.BytesIO(icc)), SRGB,
                                                renderingIntent=ImageCms.Intent.PERCEPTUAL)
            help_radius = round(RADIUS_CSS * SCALE * WIDTH / w)
            clean_corners(rgb, help_radius)
            # 2. Help: the window alone, corners rounded, which removes the sliver of macOS shadow left outside each
            plain = rgb.convert('RGBA')
            plain.putalpha(rounded_mask(plain.size, help_radius))
            compress(plain, HELP_BUTTONS, f'{out_dir}/help/{name}.png', tmp)
            # 3. README: the window at 1580 px, shadow under and edge over
            shot = rgb.resize((w, h), Image.LANCZOS).convert('RGBA')
            shot.putalpha(readme_mask)
            readme = shadow.copy()
            readme.alpha_composite(shot, (x, y))
            readme.alpha_composite(edge)
            compress(readme, README_BUTTONS, f'{out_dir}/readme/{name}.png', tmp)
            print(f'{name}: readme {os.path.getsize(f"{out_dir}/readme/{name}.png") // 1024} KB, '
                  f'help {os.path.getsize(f"{out_dir}/help/{name}.png") // 1024} KB')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: process-screenshots.py <captures folder> <output folder>')
    main(sys.argv[1], sys.argv[2])
