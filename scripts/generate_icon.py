#!/usr/bin/env python3
"""Generate Nexio's world-class app icon: a bold white rounded N on a deep gradient."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SIZE = 1024


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_gradient(size, top, bottom):
    """Vertical dark gradient with no noise or shadow."""
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        t = y / (size - 1)
        color = lerp(top, bottom, t)
        for x in range(size):
            px[x, y] = color
    return img


def rounded_rect_mask(size, box, radius):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    return mask


def main():
    top = (11, 18, 32)       # #0B1220
    bottom = (23, 37, 84)    # #172554
    img = make_gradient(SIZE, top, bottom)

    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    canvas.paste(img, (0, 0), rounded_rect_mask(SIZE, (24, 24, 1000, 1000), 224))
    edge = ImageDraw.Draw(canvas)
    edge.rounded_rectangle((25, 25, 999, 999), radius=223, outline=(255, 255, 255, 34), width=2)

    white = (255, 255, 255, 255)
    stroke = 104
    draw = ImageDraw.Draw(canvas)
    draw.rectangle((300, 288, 300 + stroke, 736), fill=white)
    draw.rectangle((724 - stroke, 288, 724, 736), fill=white)
    draw.polygon([(330, 288), (724, 736), (724 - stroke, 736), (330 - stroke, 288)], fill=white)

    node_radius = 64
    node_box = (724 - 52, 288 - 52, 724 + 52, 288 + 52)
    node = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ImageDraw.Draw(node).ellipse(node_box, fill=(94, 234, 212, 255))
    node = node.filter(ImageFilter.GaussianBlur(0.4))
    canvas.alpha_composite(node)

    out = ROOT / "build" / "appicon.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out)
    print(out)


if __name__ == "__main__":
    main()
