"""Pluggable receipt extractors: image -> Receipt.

* ``TesseractExtractor`` – offline default (Tesseract 5 + Polish model + rule parser)
* ``ClaudeVisionExtractor`` – optional, only when ANTHROPIC_API_KEY is set (see llm.py)
"""

from __future__ import annotations

import io
import os
import shutil
from typing import Protocol

from PIL import Image, ImageOps

from .config import TESSDATA_DIR, TESSERACT_LANG, anthropic_api_key_present
from .models import Receipt
from .parser import parse_receipt_text


class Extractor(Protocol):
    name: str

    def extract(self, image_bytes: bytes) -> Receipt: ...


class ExtractorUnavailable(RuntimeError):
    pass


def preprocess(img: Image.Image) -> Image.Image:
    """Grayscale, fix EXIF rotation, upscale small images, stretch contrast."""
    img = ImageOps.exif_transpose(img).convert("L")
    if img.width < 1200:
        scale = 1200 / img.width
        img = img.resize((int(img.width * scale), int(img.height * scale)), Image.LANCZOS)
    return ImageOps.autocontrast(img, cutoff=1)


class TesseractExtractor:
    name = "tesseract"

    def __init__(self, lang: str = TESSERACT_LANG, tessdata_dir=TESSDATA_DIR, psm: int = 6):
        self.lang = lang
        self.tessdata_dir = tessdata_dir
        self.psm = psm

    def check(self) -> None:
        if shutil.which("tesseract") is None:
            raise ExtractorUnavailable("tesseract binary not found on PATH")
        model = self.tessdata_dir / f"{self.lang.split('+')[0]}.traineddata"
        if not model.exists():
            raise ExtractorUnavailable(
                f"{model} missing – run scripts/fetch_tessdata.sh to download the Polish model"
            )

    def ocr(self, image_bytes: bytes) -> str:
        import pytesseract

        self.check()
        os.environ["TESSDATA_PREFIX"] = str(self.tessdata_dir)
        img = preprocess(Image.open(io.BytesIO(image_bytes)))
        config = f'--tessdata-dir "{self.tessdata_dir}" --psm {self.psm} -c preserve_interword_spaces=1'
        return pytesseract.image_to_string(img, lang=self.lang, config=config)

    def extract(self, image_bytes: bytes) -> Receipt:
        receipt = parse_receipt_text(self.ocr(image_bytes))
        receipt.extractor = "tesseract+rules"
        return receipt


def available_extractors() -> dict[str, str]:
    """name -> human label, with availability notes."""
    out = {"tesseract": "Tesseract OCR + rule parser (offline)"}
    if anthropic_api_key_present():
        out["claude"] = "Claude vision (ANTHROPIC_API_KEY set)"
    return out


def get_extractor(name: str) -> Extractor:
    if name == "tesseract":
        return TesseractExtractor()
    if name == "claude":
        from .llm import ClaudeVisionExtractor

        return ClaudeVisionExtractor()
    raise ValueError(f"unknown extractor {name!r}")
