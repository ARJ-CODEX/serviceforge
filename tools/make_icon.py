#!/usr/bin/env python3
"""ServiceForge icon: flat 2D gold gear with red play core on glossy black.
Transparent outside the frame, frame inset to ~75% for launcher masks,
no white anywhere. Owner: A.R.J."""
import math
from PIL import Image, ImageDraw

S = 1024
BLACK = (10, 10, 12, 255)
PANEL = (18, 18, 22, 255)
GOLD = (232, 185, 62, 255)
GOLD_LIGHT = (255, 217, 112, 255)
RED = (224, 35, 46, 255)
RED_LIGHT = (255, 75, 85, 255)


def gear_points(cx, cy, r_outer, r_root, teeth=8):
    pts = []
    step = 2 * math.pi / teeth
    for i in range(teeth):
        a = i * step - math.pi / 2
        # root arc, rise, tooth top, fall
        for frac, r in [(0.00, r_root), (0.18, r_root), (0.30, r_outer),
                        (0.58, r_outer), (0.70, r_root), (1.00, r_root)]:
            ang = a + frac * step
            pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    return pts


def draw(size=1024):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = size / S
    # Frame inset: 128..896 = 75% of canvas, transparent outside.
    d.rounded_rectangle([128*k, 128*k, 896*k, 896*k], radius=180*k,
                        fill=BLACK, outline=GOLD, width=max(2, int(14*k)))
    # Glossy sheen: subtle dark panel diagonal (still near-black, no white).
    d.rounded_rectangle([150*k, 150*k, 874*k, 520*k], radius=160*k, fill=PANEL)
    cx = cy = 512*k
    # Gear in gold.
    d.polygon(gear_points(cx, cy, 252*k, 196*k), fill=GOLD)
    # Inner hub: black disc, gold ring.
    d.ellipse([cx-150*k, cy-150*k, cx+150*k, cy+150*k], fill=BLACK,
              outline=GOLD_LIGHT, width=max(2, int(10*k)))
    # Red play triangle (service running) with lighter top edge.
    tri = [(cx-58*k, cy-86*k), (cx-58*k, cy+86*k), (cx+96*k, cy)]
    d.polygon(tri, fill=RED)
    d.line([tri[0], tri[2]], fill=RED_LIGHT, width=max(2, int(12*k)))
    # Small gold status dot at lower right of hub.
    d.ellipse([cx+86*k, cy+86*k, cx+128*k, cy+128*k], fill=GOLD_LIGHT,
              outline=BLACK, width=max(1, int(6*k)))
    return img


def contact_sheet(icon):
    bg = (32, 32, 38, 255)
    cell, pad = 220, 16
    cols, rows = 4, 3
    sheet = Image.new("RGBA", (cols*cell+pad, rows*cell+pad), bg)
    d = ImageDraw.Draw(sheet)
    masks = ["circle", "squircle", "rounded", "square"]
    for i, name in enumerate(masks):
        thumb = icon.resize((cell-pad*2, cell-pad*2), Image.LANCZOS)
        mask = Image.new("L", thumb.size, 0)
        md = ImageDraw.Draw(mask)
        w, h = thumb.size
        if name == "circle":
            md.ellipse([0, 0, w, h], fill=255)
        elif name == "squircle":
            md.rounded_rectangle([0, 0, w, h], radius=int(w*0.38), fill=255)
        elif name == "rounded":
            md.rounded_rectangle([0, 0, w, h], radius=int(w*0.18), fill=255)
        else:
            md.rectangle([0, 0, w, h], fill=255)
        out = Image.new("RGBA", thumb.size, (0, 0, 0, 0))
        out.paste(thumb, (0, 0), mask)
        x, y = pad + i*cell, pad
        sheet.paste(out, (x, y), out)
        d.text((x+6, y+cell-pad*2+2), name, fill=(220, 214, 200, 255))
    for i, sz in enumerate([96, 64, 48, 32]):
        thumb = icon.resize((sz, sz), Image.LANCZOS)
        x, y = pad + i*cell + (cell-sz)//2, cell + pad + 40
        sheet.paste(thumb, (x, y), thumb)
        d.text((pad + i*cell + 6, y + sz + 8), f"{sz}px", fill=(220, 214, 200, 255))
    # Checkerboard row to prove transparency outside frame.
    y0 = 2*cell + pad
    for yy in range(y0, y0+cell-pad*2, 20):
        for xx in range(pad, pad+cell-pad*2, 20):
            shade = (70, 70, 78, 255) if ((xx//20 + yy//20) % 2) else (46, 46, 54, 255)
            d.rectangle([xx, yy, xx+20, yy+20], fill=shade)
    thumb = icon.resize((cell-pad*2, cell-pad*2), Image.LANCZOS)
    sheet.paste(thumb, (pad, y0), thumb)
    d.text((pad+6, y0+cell-pad*2+2), "transparent outside", fill=(220, 214, 200, 255))
    return sheet


if __name__ == "__main__":
    import os
    root = os.path.join(os.path.dirname(__file__), "..")
    icon = draw(1024)
    for name, sz in [("icon-1024.png", 1024), ("icon-512.png", 512),
                     ("icon-192.png", 192), ("apple-touch-icon.png", 180)]:
        icon.resize((sz, sz), Image.LANCZOS).save(os.path.join(root, name))
    # Maskable: extra padding so safe zone holds under aggressive masks.
    maskable = Image.new("RGBA", (512, 512), BLACK)
    inner = icon.resize((400, 400), Image.LANCZOS)
    maskable.paste(inner, (56, 56), inner)
    maskable.save(os.path.join(root, "icon-maskable-512.png"))
    contact_sheet(icon).save(os.path.join(root, "icon-contact-sheet.png"))
    # Assertions: no white/off-white, transparent corners, frame ~75%.
    px = icon.load()
    assert px[4, 4][3] == 0, "corner must be transparent"
    for y in range(0, 1024, 7):
        for x in range(0, 1024, 7):
            r, g, b, a = px[x, y]
            assert not (a > 0 and r > 235 and g > 235 and b > 235), \
                f"white pixel at {x},{y}"
    bbox = icon.getbbox()
    width_ratio = (bbox[2]-bbox[0]) / 1024
    assert 0.72 <= width_ratio <= 0.78, width_ratio
    print(f"icon ok bbox={bbox} width_ratio={width_ratio:.3f}")
