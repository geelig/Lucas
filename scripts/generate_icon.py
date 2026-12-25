#!/usr/bin/env python3
"""Generate LucasTerm's app icon: a minimal terminal prompt on a dark gradient."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SIZE = 1024
SCALE = 4


def gradient(size, top, bottom):
    column = Image.new("RGB", (1, size))
    top_px = column.load()
    for y in range(size):
        t = y / (size - 1)
        top_px[0, y] = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return column.resize((size, size))


def draw_prompt(draw, size):
    draw.line(
        (size * .29, size * .30, size * .49, size * .50, size * .29, size * .70),
        fill=(255, 255, 255, 255),
        width=int(size * .105),
        joint="curve",
    )
    draw.line(
        (size * .55, size * .70, size * .76, size * .70),
        fill=(184, 239, 98, 255),
        width=int(size * .09),
    )


def main():
    canvas = Image.new("RGBA", (SIZE * SCALE, SIZE * SCALE), (0, 0, 0, 0))
    fill = gradient(SIZE * SCALE, (10, 15, 28), (20, 34, 66))
    mask = Image.new("L", (SIZE * SCALE, SIZE * SCALE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (32 * SCALE, 32 * SCALE, (SIZE - 32) * SCALE, (SIZE - 32) * SCALE),
        radius=228 * SCALE,
        fill=255,
    )
    canvas.paste(fill, (0, 0), mask)

    draw = ImageDraw.Draw(canvas)
    draw_prompt(draw, SIZE * SCALE)
    draw.rounded_rectangle(
        (32 * SCALE, 32 * SCALE, (SIZE - 32) * SCALE, (SIZE - 32) * SCALE),
        radius=228 * SCALE,
        outline=(255, 255, 255, 28),
        width=2 * SCALE,
    )

    canvas = canvas.resize((SIZE, SIZE), Image.LANCZOS).filter(ImageFilter.SMOOTH_MORE)
    out = ROOT / "build" / "appicon.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out)
    print(out)


if __name__ == "__main__":
    main()
