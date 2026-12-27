#!/usr/bin/env python3
"""Build a labeled contact sheet from launch stills (Pillow fallback for Bloodshot CLI)."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

stills_dir, out_path, tile_w = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
names = ["hero", "invariants", "guard-sweep", "comparison", "evidence", "cta"]
cols = 3
rows = 2
label_h = 28
gap = 12
pad = 18

samples = []
for name in names:
    img = Image.open(stills_dir / f"{name}.png").convert("RGB")
    tile_h = round(img.height * tile_w / img.width)
    samples.append((name, img.resize((tile_w, tile_h), Image.Resampling.LANCZOS)))

th = samples[0][1].height
W = pad * 2 + cols * tile_w + (cols - 1) * gap
H = pad * 2 + rows * (label_h + th) + (rows - 1) * gap
sheet = Image.new("RGB", (W, H), (230, 235, 231))
draw = ImageDraw.Draw(sheet)
font_path = "/System/Library/Fonts/Menlo.ttc"
font = ImageFont.truetype(font_path, 14) if Path(font_path).exists() else ImageFont.load_default()

for i, (name, img) in enumerate(samples):
    r, c = divmod(i, cols)
    x = pad + c * (tile_w + gap)
    y = pad + r * (label_h + th + gap)
    draw.text((x, y + 6), name.upper(), fill=(15, 26, 23), font=font)
    sheet.paste(img, (x, y + label_h))

out_path.parent.mkdir(parents=True, exist_ok=True)
sheet.save(out_path)
print(f"wrote {out_path}")
