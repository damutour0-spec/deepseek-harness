from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
source = root / "ui-validation"
files = sorted(source.glob("[0-9][0-9]-*.png"))
thumb_w, thumb_h, label_h = 500, 281, 32
font = ImageFont.load_default(size=16)

for sheet_index in range((len(files) + 8) // 9):
    batch = files[sheet_index * 9:(sheet_index + 1) * 9]
    sheet = Image.new("RGB", (thumb_w * 3, (thumb_h + label_h) * 3), "#dfe2e5")
    draw = ImageDraw.Draw(sheet)
    for index, file in enumerate(batch):
        with Image.open(file) as image:
            image = image.convert("RGB")
            image.thumbnail((thumb_w, thumb_h), Image.Resampling.LANCZOS)
            x = (index % 3) * thumb_w
            y = (index // 3) * (thumb_h + label_h)
            sheet.paste(image, (x + (thumb_w - image.width) // 2, y))
            draw.rectangle((x, y + thumb_h, x + thumb_w, y + thumb_h + label_h), fill="#ffffff")
            draw.text((x + 10, y + thumb_h + 7), file.stem, fill="#181818", font=font)
    output = source / f"contact-sheet-{sheet_index + 1}.jpg"
    sheet.save(output, quality=88, optimize=True)
    print(f"{output.name}: {output.stat().st_size} bytes, {len(batch)} pages")
