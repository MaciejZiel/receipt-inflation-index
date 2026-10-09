"""Paths and environment-driven settings."""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = PROJECT_ROOT / "data"
CATALOG_PATH = DATA_DIR / "catalog.yaml"
CPI_CACHE_DIR = DATA_DIR / "cpi"
SAMPLES_DIR = DATA_DIR / "samples"

DB_PATH = Path(os.environ.get("RII_DB_PATH", PROJECT_ROOT / "local.db"))
TESSDATA_DIR = Path(os.environ.get("RII_TESSDATA_DIR", PROJECT_ROOT / ".tessdata"))
TESSERACT_LANG = os.environ.get("RII_TESSERACT_LANG", "pol")

# Claude vision extractor (optional). The model is configurable; the default is
# the current Claude Opus model id.
ANTHROPIC_MODEL = os.environ.get("RII_ANTHROPIC_MODEL", "claude-opus-5-5")
ANTHROPIC_EFFORT = os.environ.get("RII_ANTHROPIC_EFFORT", "medium")


def anthropic_api_key_present() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY"))
