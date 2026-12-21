"""Rule-based parser for the text of Polish fiscal receipts ("paragon fiskalny").

Typical item lines (Biedronka / Lidl / Żabka style)::

    MLEKO UHT 3,2% 1L        2 x3,49   6,98C
    Rabat                              -1,00C
    POMIDORY LUZ         0,734 x12,99  9,53C
    Chleb zytni 500g       1 * 4,99    4,99 C

The parser is tolerant to typical OCR noise: ``x``/``X``/``×``/``*`` as the
multiplication sign, dot or comma decimals, a space inside a price, a missing
space before the PTU (VAT) letter and a few letter/digit confusions in prices.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date

from .models import LineItem, Receipt
from .units import to_float

PRICE = r"-?\d{1,5}[.,]\s?\d{2}"
QTY = r"\d{1,4}(?:[.,]\d{1,3})?"
MUL = r"[x×X*]"

ITEM_RE = re.compile(
    rf"^(?P<name>.*?\S)\s+(?P<qty>{QTY})\s*(?P<qunit>szt\.?|kg|op\.?)?\s*{MUL}\s*"
    rf"(?P<up>{PRICE})\s+(?P<total>{PRICE})\s*(?P<ptu>[A-GZ])?\s*$",
    re.IGNORECASE,
)
# Fallback when the multiplication sign was lost by OCR: NAME QTY UNIT_PRICE TOTAL [PTU]
ITEM_LOOSE_RE = re.compile(
    rf"^(?P<name>.*?[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż].*?)\s+(?P<qty>{QTY})\s+(?P<up>{PRICE})\s+"
    rf"(?P<total>{PRICE})\s*(?P<ptu>[A-GZ])?\s*$",
)
# Punctuation-tolerant fallback: OCR often inserts '.', ':', '-', "'" between the fields.
ITEM_ROBUST_RE = re.compile(
    r"^(?P<name>.*?[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż].*?)\W{0,4}(?<![\d,])(?P<qty>\d{1,4}(?:,\d{1,3})?)\W{0,3}[x×X*]\W{0,2}"
    r"(?P<up>\d{1,5},\d{2})\W{1,3}(?P<total>\d{1,5}[.,]{1,2}\d{2})\W{0,2}(?P<ptu>[A-GZ])?\W*$",
)
DISCOUNT_RE = re.compile(
    rf"^(?:rabat|upust|opust|obni[zż]ka|promocja|zni[zż]ka)\b.*?(?P<amt>{PRICE})\s*(?P<ptu>[A-GZ])?\W*$",
    re.IGNORECASE,
)
TOTAL_RE = re.compile(
    r"^\W*(?:SUMA|RAZEM|DO\s+ZAP[LŁ]ATY)\W*(?:PLN)?\W*"
    r"(?P<amt>(?:\d{1,3}(?: \d{3})+|\d{1,5})[.,]{1,2}\s?\d{2})\b",  # "1 089,00" has a thousands space
    re.IGNORECASE,
)
DATE_RES = [
    re.compile(r"(?P<y>20\d{2})[-./](?P<m>\d{2})[-./](?P<d>\d{2})"),
    re.compile(r"(?P<d>\d{2})[-./](?P<m>\d{2})[-./](?P<y>20\d{2})"),
]
HEADER_END_RE = re.compile(r"PARAGON\W+FISKALNY", re.IGNORECASE)
FOOTER_START_RE = re.compile(
    r"^\s*(SPRZEDA[ZŻ]|SUMA|RAZEM|PTU\b|PODATEK|KWOTA|ROZLICZENIE|GOT[OÓ]WKA|KARTA|RESZTA|NIEFISKALNY)",
    re.IGNORECASE,
)

STORES = {
    "biedronka": "Biedronka", "jeronimo": "Biedronka", "lidl": "Lidl", "zabka": "Żabka",
    "kaufland": "Kaufland", "auchan": "Auchan", "carrefour": "Carrefour", "dino": "Dino",
    "netto": "Netto", "stokrotka": "Stokrotka", "lewiatan": "Lewiatan", "aldi": "Aldi",
    "rossmann": "Rossmann", "polomarket": "POLOmarket",
}

_CONFUSABLE = str.maketrans({"O": "0", "o": "0", "l": "1", "I": "1", "S": "5"})
_NUM_TOKEN_RE = re.compile(r"(?<![A-WYZa-wyz0-9,.])(-?)([\dOolIS]+)([.,])\s?([\dOo]{2})([A-GZ]?)(?!\w)")


def strip_accents(text: str) -> str:
    text = text.replace("ł", "l").replace("Ł", "L")
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def _fix_numbers(line: str) -> str:
    """Repair OCR letter/digit confusions inside price-like tokens (e.g. '6,9O' -> '6,90')."""
    def repl(m: re.Match) -> str:
        whole, frac = m[2], m[4]
        if not any(ch.isdigit() for ch in whole + frac):
            return m[0]
        return f"{m[1]}{whole.translate(_CONFUSABLE)},{frac.translate(_CONFUSABLE)}{m[5]}"
    return _NUM_TOKEN_RE.sub(repl, line)


def _clean_name(name: str) -> str:
    name = re.sub(r"\s{2,}", " ", name)
    name = re.sub(r"[^\w%)]+$", "", name)  # trailing OCR junk such as ' . *' or ':'
    return re.sub(r"^[^\w]+", "", name).strip()


_NOISE_RE = re.compile(r"[„“”\"|`~]")
_QTY_ONE_RE = re.compile(r"(?<=\s)[lI|!](?=\s*[x×X*]\s*\d)")


def _denoise(line: str) -> str:
    """Drop stray OCR punctuation (quotes, pipes, leading brackets) and fix 'l x3,49' -> '1 x3,49'."""
    line = _QTY_ONE_RE.sub("1", line)
    line = _NOISE_RE.sub(" ", line)
    return line.strip().lstrip("([{.,:;'-_ ").strip()


_LOOSE_RE = re.compile(r"\b(?:luz|waga|wag)\b", re.IGNORECASE)


def _printed_as_weight(m: re.Match, name: str) -> bool:
    """A quantity such as '2,000' is a weight only with more evidence: some tills print piece counts
    the same way. Accept it when 'kg' follows the quantity or the name marks loose goods ('LUZ')."""
    if not re.search(r"[.,]", m["qty"]):
        return False
    unit = (m.groupdict().get("qunit") or "").lower()
    return unit == "kg" or bool(_LOOSE_RE.search(strip_accents(name)))


def parse_item_line(line: str) -> LineItem | None:
    fixed = _fix_numbers(_denoise(line))
    m = ITEM_RE.match(fixed) or ITEM_LOOSE_RE.match(fixed) or ITEM_ROBUST_RE.match(fixed)
    if not m:
        return None
    try:
        qty = to_float(m["qty"])
        up = to_float(m["up"])
        total = to_float(re.sub(r"[.,]{2}", ",", m["total"]))
    except ValueError:
        return None
    if qty <= 0 or total <= 0:
        return None
    # Cross-check qty * unit price against the line total; repair one bad field.
    if abs(qty * up - total) > 0.011:
        q = total / up if up > 0 else 0
        if q > 0 and abs(q - round(q)) < 0.002:
            qty = float(round(q))  # misread count, e.g. '7 x10,99 21,98'
        elif q > 0 and abs(round(q, 3) * up - total) <= 0.011:
            qty = round(q, 3)  # misread weight
        elif qty > 0 and abs(round(total / qty, 2) * qty - total) <= 0.011:
            up = round(total / qty, 2)  # misread unit price
    name = _clean_name(m["name"])
    if not name or not re.search(r"[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]{2,}", name):
        return None
    return LineItem(raw_name=name, quantity=qty, unit_price=up, total=total,
                    ptu=(m["ptu"] or None) and m["ptu"].upper(), weighed=_printed_as_weight(m, name))


def parse_date(text: str) -> date | None:
    for rx in DATE_RES:
        for m in rx.finditer(text):
            try:
                return date(int(m["y"]), int(m["m"]), int(m["d"]))
            except ValueError:
                continue
    return None


def detect_store(text: str) -> str | None:
    head = strip_accents("\n".join(text.splitlines()[:10])).lower()
    for key, store in STORES.items():
        if key in head:
            return store
    return None


def parse_receipt_text(text: str) -> Receipt:
    lines = [ln.rstrip() for ln in text.splitlines()]
    receipt = Receipt(raw_text=text, extractor="tesseract+rules")
    receipt.store = detect_store(text)
    receipt.purchase_date = parse_date(text)

    start = 0
    for i, ln in enumerate(lines):
        if HEADER_END_RE.search(ln):
            start = i + 1
            break

    in_items = True
    for ln in lines[start:]:
        if not ln.strip():
            continue
        fixed = _fix_numbers(ln)
        tm = TOTAL_RE.match(fixed)
        if tm and receipt.total is None:
            receipt.total = abs(to_float(re.sub(r"[.,]{2}", ",", tm["amt"])))
        if not in_items:
            continue
        if FOOTER_START_RE.match(strip_accents(ln)):
            in_items = False
            continue
        dm = DISCOUNT_RE.match(strip_accents(fixed))
        if dm:
            if receipt.items:
                receipt.items[-1].discount = round(receipt.items[-1].discount + abs(to_float(dm["amt"])), 2)
            else:
                receipt.warnings.append(f"Discount without a preceding item: {ln!r}")
            continue
        item = parse_item_line(ln)
        if item:
            receipt.items.append(item)
        elif re.search(PRICE, fixed):
            receipt.warnings.append(f"Unparsed line: {ln.strip()!r}")

    if receipt.total is not None and receipt.total_matches() is False:
        receipt.warnings.append(
            f"Sum of items {receipt.items_sum:.2f} differs from receipt total {receipt.total:.2f}"
        )
    return receipt
