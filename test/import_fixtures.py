from pathlib import Path
from sys import argv
import subprocess

from PIL import Image, ImageDraw, ImageFont
from anki.collection import Collection, DeckIdLimit, ExportAnkiPackageOptions

folder = Path(argv[1])
font_path, font_index = subprocess.check_output(["fc-match", "-f", "%{file}\n%{index}", "Noto Sans CJK SC"], text=True).splitlines()
font = ImageFont.truetype(font_path, 47, index=int(font_index))
image = Image.new("RGB", (1260, 430), "white")
draw = ImageDraw.Draw(image)
draw.text((70, 75), "Photosynthesis: plants capture energy from sunlight.", fill="black", font=font)
draw.text((70, 205), "学习目标：复习重要知识点。", fill="black", font=font)
image.save(folder / "study.png")
image.save(folder / "scanned.pdf", resolution=120)

lines = [
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
]
stream = b"BT /F1 24 Tf 52 700 Td (Velocity: distance divided by time.) Tj ET"
lines.append(f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream")
lines.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
doc = b"%PDF-1.4\n"
offsets = []
for num, obj in enumerate(lines, 1):
    offsets.append(len(doc))
    doc += f"{num} 0 obj\n".encode() + obj + b"\nendobj\n"
xref = len(doc)
doc += f"xref\n0 {len(offsets)+1}\n0000000000 65535 f \n".encode()
doc += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
doc += f"trailer << /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
(folder / "digital.pdf").write_bytes(doc)

collection = Collection(str(folder / "fixture.anki2"))
deck = collection.decks.id("English::Vocabulary")
model = collection.models.by_name("Basic")
note = collection.new_note(model)
note["Front"] = "allocate"
filename = collection.media.write_data("study.png", (folder / "study.png").read_bytes())
note["Back"] = f'分配<img src="{filename}">'
note.tags = ["english", "test"]
collection.add_note(note, deck)
for legacy, name in [(False, "modern.apkg"), (True, "legacy.apkg")]:
    collection.export_anki_package(
        out_path=str(folder / name), limit=DeckIdLimit(deck),
        options=ExportAnkiPackageOptions(with_scheduling=False, with_media=True, legacy=legacy),
    )
collection.close()
