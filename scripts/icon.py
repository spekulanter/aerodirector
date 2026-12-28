"""Draw the program's icon from its mark: a horizon seen from a drone that banks.

    python scripts/icon.py            writes apps/desktop/icons/icon.ico
    python scripts/icon.py sheet.png  also a sheet with every size

Small sizes get thicker lines, so the mark stays readable in the taskbar.
Needs Pillow.
"""

import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

SIZES = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
TOP, BOTTOM = (38, 48, 58), (13, 14, 16)
SKY, SKY_LOW = (24, 78, 112), (91, 184, 232)
LAND = (18, 24, 29)
INK = (232, 234, 237)
TILT = math.radians(22.2)


def shade(size, top, bottom):
    column = Image.new("RGB", (1, size))
    for y in range(size):
        part = y / (size - 1)
        column.putpixel((0, y), tuple(round(a + (b - a) * part) for a, b in zip(top, bottom)))
    return column.resize((size, size))


def draw(size):
    n = 2048 if size > 64 else 1024
    small = size <= 32
    tile = Image.new("L", (n, n), 0)
    edge = 0 if small else round(n * 0.03)
    ImageDraw.Draw(tile).rounded_rectangle((edge, edge, n - 1 - edge, n - 1 - edge), round(n * 0.22), fill=255)
    picture = shade(n, TOP, BOTTOM)

    middle, radius = n / 2, n * (0.36 if small else 0.32)
    line = n * {16: 0.085, 20: 0.08, 24: 0.075, 32: 0.066}.get(size, 0.05)
    disc = Image.new("L", (n, n), 0)
    ImageDraw.Draw(disc).ellipse((middle - radius, middle - radius, middle + radius, middle + radius), fill=255)
    picture.paste(shade(n, SKY, SKY_LOW), mask=disc)

    along, across = (math.cos(TILT), -math.sin(TILT)), (math.sin(TILT), math.cos(TILT))
    at = lambda a, b: (middle + along[0] * a + across[0] * b, middle + along[1] * a + across[1] * b)
    land = Image.new("L", (n, n), 0)
    ImageDraw.Draw(land).polygon([at(-n, 0), at(n, 0), at(n, n), at(-n, n)], fill=255)
    picture.paste(LAND, mask=ImageChops.multiply(land, disc))
    if not small:
        glow = Image.new("L", (n, n), 0)
        ImageDraw.Draw(glow).line([at(-radius, 0), at(radius, 0)], fill=150, width=round(line * 1.6))
        picture.paste((190, 228, 248), mask=ImageChops.multiply(glow.filter(ImageFilter.GaussianBlur(n * 0.03)), disc))

    pen = ImageDraw.Draw(picture)
    pen.line([at(-radius, 0), at(radius, 0)], fill=INK, width=round(line * 0.9))
    out = radius + line / 2
    pen.ellipse((middle - out, middle - out, middle + out, middle + out), outline=INK, width=round(line))

    picture = picture.convert("RGBA")
    picture.putalpha(tile)
    return picture.resize((size, size), Image.LANCZOS)


def main():
    pictures = [draw(size) for size in SIZES]
    target = Path(__file__).resolve().parent.parent / "apps/desktop/icons/icon.ico"
    pictures[-1].save(target, sizes=[(s, s) for s in SIZES], append_images=pictures[:-1])
    if len(sys.argv) > 1:
        sheet = Image.new("RGB", (sum(SIZES) + 12 * (len(SIZES) + 1), 2 * 280), (32, 32, 32))
        sheet.paste((243, 243, 243), (0, 280, sheet.width, 560))
        x = 12
        for picture in pictures:
            for row in (0, 280):
                sheet.paste(picture, (x, row + 12), picture)
            x += picture.width + 12
        sheet.save(sys.argv[1])


main()
