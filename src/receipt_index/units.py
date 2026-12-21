"""Package-size parsing and conversion to base units (kg, l, szt)."""

from __future__ import annotations

import re
from dataclasses import dataclass

BASE_UNITS = ("kg", "l", "szt")

# number followed by a unit, e.g. "1L", "0,5 l", "500G", "500GR", "25DAG", "200ML", "10SZT", "1KG"
_SIZE_RE = re.compile(
    r"(?<![\w,.])(?P<num>\d+(?:[.,]\d+)?)\s*(?P<unit>kg|dag|gr|g|ml|l|szt|sz)\b",
    re.IGNORECASE,
)
_MULTI_RE = re.compile(r"(?P<n>\d+)\s*[x×]\s*(?P<num>\d+(?:[.,]\d+)?)\s*(?P<unit>kg|dag|gr|g|ml|l)\b", re.I)

_TO_BASE = {"kg": ("kg", 1.0), "dag": ("kg", 0.01), "gr": ("kg", 0.001), "g": ("kg", 0.001), "l": ("l", 1.0), "ml": ("l", 0.001),
            "szt": ("szt", 1.0), "sz": ("szt", 1.0)}


@dataclass(frozen=True)
class Size:
    value: float  # in base unit
    unit: str  # one of BASE_UNITS


def to_float(s: str) -> float:
    return float(s.replace(",", ".").replace(" ", ""))


def parse_size(name: str) -> Size | None:
    """Extract package size from a product name, converted to base units."""
    m = _MULTI_RE.search(name)
    if m:
        base, factor = _TO_BASE[m["unit"].lower()]
        return Size(round(int(m["n"]) * to_float(m["num"]) * factor, 6), base)
    for m in _SIZE_RE.finditer(name):
        base, factor = _TO_BASE[m["unit"].lower()]
        return Size(round(to_float(m["num"]) * factor, 6), base)
    return None


def is_weighed(quantity: float) -> bool:
    """Fractional quantities on Polish receipts mean the item was sold by weight (kg)."""
    return abs(quantity - round(quantity)) > 1e-9


def base_quantity(quantity: float, size: Size | None, catalog_unit: str | None,
                  catalog_size: float | None, weighed: bool = False) -> tuple[float, str] | None:
    """Total amount bought expressed in the catalog's base unit.

    Priority: weighed items (qty in kg) > size parsed from the name > catalog default size.
    ``weighed`` says the receipt printed the quantity as a weight (``2,000``) even though it is a
    whole number; it is only used when nothing else gives the amount, so a piece count printed with
    decimals by some tills cannot override a package size.
    Returns None when the amount cannot be determined in the catalog's unit.
    """
    unit = catalog_unit
    if is_weighed(quantity) and unit in (None, "kg"):
        return quantity, "kg"
    if size is not None and (unit is None or size.unit == unit):
        return quantity * size.value, size.unit
    if unit == "szt":
        return quantity, "szt"
    if catalog_size and unit:
        return quantity * catalog_size, unit
    if weighed and unit in (None, "kg"):
        return quantity, "kg"
    return None
