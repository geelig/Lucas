#!/usr/bin/env python3
"""Generate HAMEL's original icon; no external artwork is used."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SIZE = 1024
img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# Deep indigo glass tile.
tile = Image.new("RGBA", img.size)
pixels = tile.load()
for y in range(SIZE):
    for x in range(SIZE):
        t = (x + y) / (2 * SIZE)
        pixels[x, y] = (int(18 + 16*t), int(25 + 10*t), int(49 + 34*t), 255)
mask = Image.new("L", img.size)
ImageDraw.Draw(mask).rounded_rectangle((32, 32, 992, 992), radius=226, fill=255)
img.paste(tile, (0, 0), mask)

# Soft aurora lighting, deliberately abstract rather than a terminal screenshot.
glow = Image.new("RGBA", img.size)
gd = ImageDraw.Draw(glow)
gd.ellipse((60, 80, 620, 690), fill=(45, 226, 195, 112))
gd.ellipse((490, 280, 990, 950), fill=(141, 111, 255, 130))
glow = glow.filter(ImageFilter.GaussianBlur(120))
img.alpha_composite(Image.composite(glow, Image.new("RGBA", img.size), mask))

# Geometric H and a bright command cursor.
draw = ImageDraw.Draw(img)
draw.rounded_rectangle((238, 238, 340, 748), radius=48, fill=(244, 250, 255, 255))
draw.rounded_rectangle((684, 238, 786, 748), radius=48, fill=(244, 250, 255, 255))
draw.rounded_rectangle((302, 434, 722, 544), radius=48, fill=(244, 250, 255, 255))
draw.rounded_rectangle((778, 748, 898, 788), radius=20, fill=(90, 242, 207, 255))

out = ROOT / "build" / "appicon.png"
out.parent.mkdir(parents=True, exist_ok=True)
img.save(out)
print(out)
