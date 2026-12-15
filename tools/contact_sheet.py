from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1] / "lab"
shots = root / "shots"
cell_w, cell_h = 960, 540
canvas = Image.new("RGB", (cell_w * 2, cell_h * 2), (2, 3, 5))

font_path = "C:/Windows/Fonts/segoeui.ttf"
font_label = ImageFont.truetype(font_path, 30)

states = [
    ("idle", "IDLE", (120, 180, 190)),
    ("thinking", "THINKING", (150, 150, 255)),
    ("streaming", "STREAMING", (80, 230, 230)),
    ("done", "DONE", (110, 220, 170)),
]

for i, (key, label, accent) in enumerate(states):
    img = Image.open(shots / f"final-{key}.png").convert("RGB")
    img = img.resize((cell_w, cell_h), Image.LANCZOS)
    x = (i % 2) * cell_w
    y = (i // 2) * cell_h
    canvas.paste(img, (x, y))

overlay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
draw = ImageDraw.Draw(overlay)

for i, (key, label, accent) in enumerate(states):
    x = (i % 2) * cell_w
    y = (i // 2) * cell_h
    draw.rounded_rectangle(
        [x + 24, y + cell_h - 76, x + 24 + 230, y + cell_h - 24],
        radius=11,
        fill=(2, 7, 11, 160),
        outline=(255, 255, 255, 18),
        width=1,
    )
    draw.ellipse(
        [x + 42, y + cell_h - 57, x + 54, y + cell_h - 45],
        fill=accent + (255,),
    )
    draw.text((x + 66, y + cell_h - 66), label, font=font_label, fill=(238, 246, 250, 255))

# hairline separators
draw.line([(cell_w, 0), (cell_w, cell_h * 2)], fill=(255, 255, 255, 14), width=1)
draw.line([(0, cell_h), (cell_w * 2, cell_h)], fill=(255, 255, 255, 14), width=1)

out = Image.alpha_composite(canvas.convert("RGBA"), overlay).convert("RGB")
out.save(shots / "states-2x2.png")
print(shots / "states-2x2.png")
