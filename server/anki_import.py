"""Render an Anki package as portable, inert flashcard content."""
import base64
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from urllib.parse import unquote
from zipfile import ZipFile

from anki.collection import Collection, ImportAnkiPackageOptions, ImportAnkiPackageRequest

MEDIA_TYPES = {
    ".png": ("image", "image/png"), ".jpg": ("image", "image/jpeg"),
    ".jpeg": ("image", "image/jpeg"), ".gif": ("image", "image/gif"),
    ".webp": ("image", "image/webp"), ".mp3": ("audio", "audio/mpeg"),
    ".ogg": ("audio", "audio/ogg"), ".wav": ("audio", "audio/wav"),
    ".m4a": ("audio", "audio/mp4"),
}
BLOCKS = {"br", "p", "div", "li", "tr", "ul", "ol", "h1", "h2", "h3", "blockquote", "hr"}
HIDDEN = {"script", "style", "template"}
ANSWER_SEPARATOR = re.compile(r'<hr\b(?=[^>]*\bid\s*=\s*["\']?answer(?:["\'\s/>]))[^>]*>', re.I)


class CardMedia:
    def __init__(self, folder, budget):
        self.folder = folder
        self.budget = budget
        self.items = []
        self.references = {}

    def marker(self, raw_name):
        name = unquote(raw_name or "")
        if name in self.references:
            return self.references[name]
        path = self.folder / name
        media_type = MEDIA_TYPES.get(path.suffix.lower())
        if not name or Path(name).name != name or not media_type or not path.is_file():
            self.budget["skipped"] += 1
            return f"［附件 {Path(name).name or '未命名'}］"
        size = path.stat().st_size
        if size > 5_000_000 or size > self.budget["bytes"]:
            self.budget["skipped"] += 1
            return f"［附件 {name}］"
        kind, mime = media_type
        data = base64.b64encode(path.read_bytes()).decode("ascii")
        self.budget["bytes"] -= size
        marker = f"[[anki-media:{len(self.items)}]]"
        self.items.append({"kind": kind, "name": name, "src": f"data:{mime};base64,{data}"})
        self.references[name] = marker
        return marker


class CardMarkup(HTMLParser):
    def __init__(self, media):
        super().__init__(convert_charrefs=True)
        self.media = media
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in HIDDEN:
            self.hidden += 1
        if self.hidden:
            return
        if tag in BLOCKS:
            self.parts.append("\n")
        if tag == "img":
            self.parts.append(self.media.marker(dict(attrs).get("src")))
        if tag in {"strong", "b"}:
            self.parts.append("**")
        if tag in {"em", "i"}:
            self.parts.append("*")
        if tag == "code":
            self.parts.append("`")

    def handle_endtag(self, tag):
        if self.hidden:
            if tag in HIDDEN:
                self.hidden -= 1
            return
        if tag in BLOCKS:
            self.parts.append("\n")
        delimiters = {"strong": "**", "b": "**", "em": "*", "i": "*", "code": "`"}
        if tag in delimiters:
            self.parts.append(delimiters[tag])

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)

    def text(self, source, audio_tags):
        self.feed(source)
        self.close()
        self.parts.extend("\n" + self.media.marker(tag.filename) for tag in audio_tags if hasattr(tag, "filename"))
        return re.sub(r'\n\s*\n\s*\n+', "\n\n", "".join(self.parts)).strip()


def import_package(path):
    with ZipFile(path) as archive:
        names = set(archive.namelist())
        if not names.intersection({"collection.anki2", "collection.anki21", "collection.anki21b"}):
            raise ValueError("找不到 Anki 集合文件。")
        if sum(info.file_size for info in archive.infolist()) > 256_000_000:
            raise ValueError("解压后的 Anki 包过大，请分批导出。")

    collection = Collection(str(path.parent / "import.anki2"))
    try:
        collection.import_anki_package(ImportAnkiPackageRequest(
            package_path=str(path),
            options=ImportAnkiPackageOptions(merge_notetypes=True, with_scheduling=False, with_deck_configs=False),
        ))
        card_ids = collection.find_cards("")
        if len(card_ids) > 5000:
            raise ValueError("每个 Anki 包最多导入 5000 张卡，请分批导出。")
        items = []
        budget = {"bytes": 20_000_000, "skipped": 0}
        media_folder = path.parent / "import.media"
        skipped = 0
        for card_id in card_ids:
            card = collection.get_card(card_id)
            media = CardMedia(media_folder, budget)
            front = CardMarkup(media).text(card.question(), card.question_av_tags())
            answer_html = ANSWER_SEPARATOR.split(card.answer(), maxsplit=1)[-1]
            back = CardMarkup(media).text(answer_html, card.answer_av_tags())
            if not front or not back:
                skipped += 1
                continue
            subject = collection.decks.name(card.did, default=False).replace("::", " / ").strip()
            items.append({
                "front": front, "back": back, "subject": subject or "Anki",
                "tags": list(card.note().tags), "media": media.items,
            })
        if not items:
            raise ValueError("该 Anki 包中没有可导入的卡片。")
        return {"items": items, "skipped": skipped, "skippedMedia": budget["skipped"]}
    finally:
        collection.close()


if __name__ == "__main__":
    try:
        print(json.dumps(import_package(Path(sys.argv[1]).resolve()), ensure_ascii=True))
    except ValueError as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=True))
    except Exception:
        print(json.dumps({"error": "无法读取这份 Anki 卡包，请检查文件是否完整。"}, ensure_ascii=True))
