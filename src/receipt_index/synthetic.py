"""SYNTHETIC demo data: receipts with made-up prices, plus rendered receipt images.

Everything produced here is fictional and labelled as such (``is_synthetic=1`` in the
DB, a "SYNTHETIC" banner on every rendered receipt). Price trends are arbitrary
parameters of the generator, NOT estimates of real Polish prices.
"""

from __future__ import annotations

import json
import random
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from .models import LineItem, Receipt

STORE_MULT = {"Biedronka": 1.00, "Lidl": 0.98, "Żabka": 1.22}
STORE_HEADER = {"Biedronka": "BIEDRONKA", "Lidl": "LIDL sp. z o.o. sp.k.", "Żabka": "ŻABKA"}


@dataclass(frozen=True)
class SynthProduct:
    product_id: str
    base_price: float  # PLN per package, or per kg when weighed
    drift: float  # arbitrary annual price drift used by the generator
    names: dict[str, str]  # store -> name as printed on that store's receipt
    weighed: bool = False
    max_qty: int = 2


# Store-specific spellings deliberately differ from the catalog aliases so that
# normalization is actually exercised (abbreviations, brands, sizes, diacritics).
PRODUCTS: list[SynthProduct] = [
    SynthProduct("mleko_1l", 3.49, 0.04, {"Biedronka": "MLEKO UHT 3,2% 1L", "Lidl": "Mleko Pilos 3,2% 1l",
                                          "Żabka": "ŁACIATE 3,2% 1L"}, max_qty=3),
    SynthProduct("maslo", 7.49, -0.06, {"Biedronka": "MASŁO EXTRA 200G", "Lidl": "Maslo Pilos 82% 200g",
                                        "Żabka": "MASŁO POLSKIE 200G"}),
    SynthProduct("jaja", 10.99, 0.09, {"Biedronka": "JAJA L 10SZT", "Lidl": "Jaja ściółkowe M 10szt",
                                       "Żabka": "JAJKA WOLNY WYBIEG 6SZT"}, max_qty=1),
    SynthProduct("ser_zolty", 5.99, 0.05, {"Biedronka": "SER GOUDA PLASTRY 150G", "Lidl": "Ser edamski plast.150g",
                                           "Żabka": "SER GOUDA 150G"}),
    SynthProduct("twarog", 4.79, 0.03, {"Biedronka": "TWARÓG PÓŁTŁUSTY 250G", "Lidl": "Twarog polttl. 250g",
                                        "Żabka": "TWAROG 250G"}),
    SynthProduct("jogurt_naturalny", 2.99, 0.02, {"Biedronka": "JOG.NATURALNY 400G", "Lidl": "Jogurt nat. Pilos 400g",
                                                  "Żabka": "JOGURT NATURALNY 400G"}),
    SynthProduct("chleb", 4.99, 0.06, {"Biedronka": "CHLEB ŻYTNI 500G", "Lidl": "Chleb wiejski 500g",
                                       "Żabka": "CHLEB PSZENNY 500G"}),
    SynthProduct("bulka", 0.69, 0.07, {"Biedronka": "BUŁKA KAJZERKA", "Lidl": "Kajzerka 50g",
                                       "Żabka": "BUŁKA PSZENNA"}, max_qty=6),
    SynthProduct("makaron", 4.49, -0.02, {"Biedronka": "MAKARON SPAGHETTI 500G", "Lidl": "Makaron penne 500g",
                                          "Żabka": "SPAGHETTI 500G"}),
    SynthProduct("ryz", 5.99, -0.03, {"Biedronka": "RYŻ BIAŁY 1KG", "Lidl": "Ryz basmati 1kg",
                                      "Żabka": "RYŻ 1KG"}),
    SynthProduct("kurczak_filet", 22.99, 0.05, {"Biedronka": "FILET Z KURCZAKA LUZ",
                                                "Lidl": "Filet z piersi kurczaka", "Żabka": "FILET Z KURCZAKA"},
                 weighed=True),
    SynthProduct("szynka", 6.49, 0.04, {"Biedronka": "SZYNKA WĘDZONA 100G", "Lidl": "Szynka konserw. 100g",
                                        "Żabka": "SZYNKA PLASTRY 100G"}),
    SynthProduct("olej", 9.99, -0.05, {"Biedronka": "OLEJ RZEPAKOWY 1L", "Lidl": "Olej rzepak. 1l",
                                       "Żabka": "KUJAWSKI OLEJ 1L"}),
    SynthProduct("jablka", 4.49, 0.12, {"Biedronka": "JABŁKA LUZ", "Lidl": "Jablka Gala luz",
                                        "Żabka": "JABŁKA"}, weighed=True),
    SynthProduct("banany", 6.99, 0.03, {"Biedronka": "BANANY LUZ", "Lidl": "Banany luz", "Żabka": "BANANY"},
                 weighed=True),
    SynthProduct("pomidory", 11.99, 0.08, {"Biedronka": "POMIDORY MALINOWE LUZ", "Lidl": "Pomidory luz",
                                           "Żabka": "POMIDORY"}, weighed=True),
    SynthProduct("ziemniaki", 2.99, -0.04, {"Biedronka": "ZIEMNIAKI LUZ", "Lidl": "Ziemniaki mlode luz",
                                            "Żabka": "ZIEMNIAKI"}, weighed=True),
    SynthProduct("cebula", 3.49, 0.02, {"Biedronka": "CEBULA ŻÓŁTA LUZ", "Lidl": "Cebula luz",
                                        "Żabka": "CEBULA"}, weighed=True),
    SynthProduct("cukier", 3.99, -0.10, {"Biedronka": "CUKIER BIAŁY 1KG", "Lidl": "Cukier krysztal 1kg",
                                         "Żabka": "CUKIER 1KG"}),
    SynthProduct("czekolada", 5.49, 0.14, {"Biedronka": "CZEKOLADA MLECZNA 100G", "Lidl": "Czekolada gorzka 100g",
                                           "Żabka": "MILKA ALPINE MILK 100G"}),
    SynthProduct("kawa", 19.99, 0.16, {"Biedronka": "KAWA MIELONA 250G", "Lidl": "Kawa mielona Bellarom 250g",
                                       "Żabka": "JACOBS KRONUNG 250G"}),
    SynthProduct("sok", 5.49, 0.05, {"Biedronka": "SOK POMARAŃCZOWY 1L", "Lidl": "Sok jablkowy 1l",
                                     "Żabka": "TYMBARK SOK JABŁKOWY 1L"}),
    SynthProduct("woda", 2.19, 0.03, {"Biedronka": "WODA NIEGAZOWANA 1,5L", "Lidl": "Woda mineralna 1,5l",
                                      "Żabka": "ŻYWIEC ZDRÓJ 1,5L"}, max_qty=6),
]

PTU_C = "C"  # most food is 5% VAT (PTU C) in Poland


def _psych(price: float) -> float:
    """Round to a typical shelf price ending in 9."""
    return max(0.29, round(int(price * 10) / 10 + 0.09, 2))


def price_at(p: SynthProduct, store: str, months: float, rng: random.Random) -> float:
    return _psych(p.base_price * (1 + p.drift) ** (months / 12) * STORE_MULT[store] * rng.uniform(0.97, 1.03))


def make_receipt(rng: random.Random, day: date, start: date, store: str | None = None,
                 n_items: tuple[int, int] = (4, 10)) -> tuple[Receipt, list[str]]:
    store = store or rng.choices(list(STORE_MULT), weights=[5, 4, 2])[0]
    months = (day - start).days / 30.44
    chosen = rng.sample(PRODUCTS, rng.randint(*n_items))
    items, truth_ids = [], []
    for p in chosen:
        unit = price_at(p, store, months, rng)
        if p.weighed:
            qty = round(rng.uniform(0.25, 1.6), 3)
        else:
            qty = rng.randint(1, p.max_qty)
        total = round(qty * unit, 2)
        discount = round(rng.choice([0.5, 1.0, 1.5]), 2) if (rng.random() < 0.12 and total > 3) else 0.0
        items.append(LineItem(p.names[store], qty, unit, total, discount, PTU_C))
        truth_ids.append(p.product_id)
    r = Receipt(store=store, purchase_date=day, items=items, extractor="synthetic")
    r.total = r.items_sum
    return r, truth_ids


def generate(months: int = 12, end: date = date(2026, 8, 31), per_week: float = 2.0,
             seed: int = 7) -> list[tuple[Receipt, list[str]]]:
    rng = random.Random(seed)
    m0 = end.year * 12 + end.month - 1 - (months - 1)
    start = date(m0 // 12, m0 % 12 + 1, 1)
    out, day = [], start
    while day <= end:
        if rng.random() < per_week / 7:
            out.append(make_receipt(rng, day, start))
        day += timedelta(days=1)
    return out


# --------------------------------------------------------------------- rendering

WIDTH = 42


def _money(x: float) -> str:
    return f"{x:.2f}".replace(".", ",")


def _qty(q: float) -> str:
    return str(int(q)) if abs(q - round(q)) < 1e-9 else f"{q:.3f}".replace(".", ",")


def _lr(left: str, right: str, width: int = WIDTH) -> str:
    room = width - len(right) - 1
    return left[:room].ljust(room) + " " + right


def render_text(r: Receipt, receipt_no: int = 1) -> str:
    lines = [
        "*** SYNTHETIC RECEIPT - DEMO ONLY ***".center(WIDTH),
        STORE_HEADER[r.store].center(WIDTH),
        "ul. Przykładowa 1, 00-000 Miasto".center(WIDTH),
        "NIP 000-000-00-00".center(WIDTH),
        _lr(r.purchase_date.isoformat(), f"nr wydr. {receipt_no:04d}"),
        "PARAGON FISKALNY".center(WIDTH),
    ]
    for it in r.items:
        right = f"{_qty(it.quantity)} x{_money(it.unit_price)} {_money(it.total)}{it.ptu or ''}"
        lines.append(_lr(it.raw_name, right))
        if it.discount:
            lines.append(_lr("Rabat", f"-{_money(it.discount)}{it.ptu or ''}"))
    total = r.items_sum
    vat = round(total * 5 / 105, 2)
    lines += [
        "-" * WIDTH,
        _lr("SPRZEDAZ OPODATKOWANA C", _money(total)),
        _lr("PTU C 5,00%", _money(vat)),
        _lr("SUMA PTU", _money(vat)),
        _lr("SUMA PLN", _money(total)),
        _lr("Karta płatnicza", _money(total)),
        "",
        "NIEFISKALNY".center(WIDTH),
    ]
    return "\n".join(lines)


FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansMono-Regular.ttf",
    "/Library/Fonts/Courier New.ttf",
    "C:/Windows/Fonts/cour.ttf",
]


def _font(size: int) -> ImageFont.ImageFont:
    for f in FONT_CANDIDATES:
        if Path(f).exists():
            return ImageFont.truetype(f, size)
    return ImageFont.load_default(size)


def render_image(text: str, degrade: str = "clean", seed: int = 0) -> Image.Image:
    """Render receipt text to a thermal-paper-like image.

    degrade: "clean" | "photo" (slight rotation + blur + uneven light) | "noisy" (speckle + low contrast)
    """
    rng = random.Random(seed)
    font = _font(22)
    lines = text.splitlines()
    lh, margin = 30, 30
    w = int(font.getlength("M" * WIDTH)) + 2 * margin
    h = lh * len(lines) + 2 * margin
    img = Image.new("L", (w, h), 250)
    d = ImageDraw.Draw(img)
    for i, ln in enumerate(lines):
        d.text((margin, margin + i * lh), ln, fill=25, font=font)
    if degrade == "photo":
        grad = Image.linear_gradient("L").resize((w, h)).point(lambda v: 255 - v // 5)
        img = Image.composite(img, Image.new("L", (w, h), 200), grad)
        img = img.rotate(rng.uniform(-1.5, 1.5), resample=Image.BICUBIC, expand=True, fillcolor=120)
        img = img.filter(ImageFilter.GaussianBlur(0.9))
    elif degrade == "noisy":
        px = img.load()
        for _ in range(w * h // 60):
            x, y = rng.randrange(w), rng.randrange(h)
            px[x, y] = rng.choice((90, 160, 220))
        img = img.point(lambda v: 70 + int(v * 0.6))
        img = img.filter(ImageFilter.GaussianBlur(0.6))
    elif degrade == "harsh":
        # low-resolution phone photo: downscale, stronger skew and blur, speckle, dim light
        img = img.resize((int(w * 0.55), int(h * 0.55)), Image.BILINEAR)
        px = img.load()
        for _ in range(img.width * img.height // 40):
            px[rng.randrange(img.width), rng.randrange(img.height)] = rng.choice((60, 140, 200))
        img = img.rotate(rng.uniform(-3, 3), resample=Image.BICUBIC, expand=True, fillcolor=110)
        img = img.point(lambda v: 50 + int(v * 0.65)).filter(ImageFilter.GaussianBlur(1.0))
    return img.convert("RGB")


def ground_truth(r: Receipt, truth_ids: list[str]) -> dict:
    return {
        "synthetic": True,
        "store": r.store,
        "purchase_date": r.purchase_date.isoformat(),
        "total": r.items_sum,
        "items": [{**it.to_dict(), "product_id": pid} for it, pid in zip(r.items, truth_ids)],
    }


def write_samples(out_dir: Path, seed: int = 2024) -> list[Path]:
    """Render 3 synthetic receipt images (+ ground-truth JSON) with increasing degradation."""
    out_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(seed)
    specs = [("Biedronka", "clean", date(2026, 3, 14)), ("Lidl", "photo", date(2026, 5, 22)),
             ("Żabka", "noisy", date(2026, 7, 3))]
    paths = []
    for k, (store, degrade, day) in enumerate(specs, start=1):
        r, ids = make_receipt(rng, day, date(2025, 9, 1), store=store, n_items=(7, 10))
        img = render_image(render_text(r, receipt_no=k), degrade=degrade, seed=k)
        stem = f"synthetic_receipt_{k}_{store.lower().replace('ż', 'z')}_{degrade}"
        img.save(out_dir / f"{stem}.png")
        (out_dir / f"{stem}.json").write_text(json.dumps(ground_truth(r, ids), ensure_ascii=False, indent=2),
                                              encoding="utf-8")
        paths.append(out_dir / f"{stem}.png")
    return paths


def load_demo(conn, months: int = 12, seed: int = 7) -> int:
    """Insert generated SYNTHETIC receipts into the DB (flagged is_synthetic=1)."""
    from . import db

    db.delete_synthetic(conn)
    n = 0
    for r, ids in generate(months=months, seed=seed):
        db.save_receipt(conn, r, is_synthetic=True, source_name="synthetic-generator")
        n += 1
    return n
