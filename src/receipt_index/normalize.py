"""Map raw receipt product names to the canonical catalog (rules first, then fuzzy)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import yaml
from rapidfuzz import fuzz, process

from .config import CATALOG_PATH
from .parser import strip_accents

FUZZY_CUTOFF = 80.0

_SIZE_TOKENS = re.compile(r"\d+(?:[.,]\d+)?\s*(?:%|kg|g|ml|l|szt|sz|x)?\b", re.IGNORECASE)
# store-specific noise that never identifies a product
_STOPWORDS = {"luz", "op", "opak", "szt", "promo", "pl", "kg", "bio", "eko", "duzy", "maly", "mini", "maxi",
              "a", "b", "c", "d"}


@dataclass(frozen=True)
class Product:
    id: str
    name: str
    unit: str
    coicop: str
    aliases: tuple[str, ...]
    size: float | None = None


@dataclass(frozen=True)
class Match:
    product: Product | None
    score: float
    method: str  # "rule" | "fuzzy" | "none"


class Catalog:
    def __init__(self, products: list[Product], coicop_groups: dict[str, str]):
        self.products = products
        self.by_id = {p.id: p for p in products}
        self.coicop_groups = coicop_groups
        self._alias_index: list[tuple[str, frozenset[str], Product]] = []
        for p in products:
            for alias in {clean_name(a) for a in (*p.aliases, p.name)}:
                if alias:
                    self._alias_index.append((alias, frozenset(alias.split()), p))
        self._alias_index.sort(key=lambda t: -len(t[0]))
        self._choices = [a for a, _, _ in self._alias_index]

    @classmethod
    def load(cls, path: Path = CATALOG_PATH) -> "Catalog":
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
        products = [
            Product(id=p["id"], name=p["name"], unit=p["unit"], coicop=p["coicop"],
                    aliases=tuple(p.get("aliases", [])), size=p.get("size"))
            for p in raw["products"]
        ]
        return cls(products, raw.get("coicop_groups", {}))

    def match(self, raw_name: str) -> Match:
        name = clean_name(raw_name)
        if not name:
            return Match(None, 0.0, "none")
        words = set(name.split())
        # 1) rules: every word of the alias present as a word of the name; longest alias wins
        for alias, alias_words, product in self._alias_index:
            if alias_words <= words:
                return Match(product, 100.0, "rule")
        # 1b) prefix rule for abbreviations such as "jog natur" / "pomid" (>= 4 chars)
        for alias, alias_words, product in self._alias_index:
            if all(any(len(w) >= 3 and a.startswith(w) for w in words) for a in alias_words):
                return Match(product, 95.0, "rule")
        # 2) fuzzy against all aliases
        best = process.extractOne(name, self._choices, scorer=fuzz.WRatio, score_cutoff=FUZZY_CUTOFF)
        if best is None:
            return Match(None, 0.0, "none")
        _, score, idx = best
        return Match(self._alias_index[idx][2], float(score), "fuzzy")


def clean_name(raw: str) -> str:
    s = strip_accents(raw).lower()
    s = re.sub(r"[.\-_/,;:()\"'*+]", " ", s)
    s = _SIZE_TOKENS.sub(" ", s)
    s = re.sub(r"[^a-z ]", " ", s)
    return " ".join(w for w in s.split() if w not in _STOPWORDS)


@lru_cache(maxsize=1)
def default_catalog() -> Catalog:
    return Catalog.load()
