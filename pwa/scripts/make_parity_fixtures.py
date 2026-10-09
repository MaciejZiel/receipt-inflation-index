"""Generate parity fixtures for the TypeScript port from the Python reference implementation.

Run from the repository root:

    uv run python pwa/scripts/make_parity_fixtures.py [--no-ocr]

Writes JSON files to pwa/tests/fixtures/ and the bundled SYNTHETIC demo receipts to
pwa/src/data/demo-receipts.json. The Vitest suite (pwa/tests/parity.test.ts) asserts that the
TypeScript parser, units, normalizer, fuzzy scorer and index reproduce these results.

With Tesseract available, the text that the Python extractor reads from the three bundled
sample images is included too, so the parser is also compared on real OCR noise.
"""

from __future__ import annotations

import argparse
import json
import random
import string
from datetime import date
from pathlib import Path

import pandas as pd
from rapidfuzz import fuzz

from receipt_index import db
from receipt_index.config import CATALOG_PATH, SAMPLES_DIR
from receipt_index.cpi import load_cached
from receipt_index.evaluation import HELDOUT_NAMES
from receipt_index.index import category_indices, expenditure_weights, personal_index, summary
from receipt_index.models import LineItem
from receipt_index.normalize import Catalog, clean_name
from receipt_index.parser import parse_date, parse_item_line, parse_receipt_text, strip_accents
from receipt_index.synthetic import PRODUCTS, generate, make_receipt, render_text
from receipt_index.units import base_quantity, parse_size

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / "pwa" / "tests" / "fixtures"
DEMO_OUT = ROOT / "pwa" / "src" / "data" / "demo-receipts.json"

PARSER_LINES = [
    "MLEKO UHT 3,2% 1L        2 x3,49   6,98C",
    "POMIDORY LUZ         0,734 x12,99  9,53C",
    "Chleb zytni 500g       1 * 4,99    4,99 C",
    "Masło Extra 200G 3 X7.49 22.47A",
    "WODA 1,5L   6 ×2,19  13,14B",
    "TWAROG 250G                  l x6,09 6,09C",
    'BANANY                  "0,901 x8,79 7,92C',
    "KAWA MIELONA 250G   1 x19,9O 19,9OC",
    "Jablka Gala luz          0,848: x4,49.3,81C",
    "JOGURT NATURALNY 400G        2 x3,79: 7.,58C:",
    "SER GOUDA 150G   2 5,99 11,98C",
    "JAJA L 10SZT   7 x10,99 21,98C",
    "SPRZEDAZ OPODATKOWANA C   45,67", "PTU C 5,00%   2,17", "2026-03-14   nr wydr. 0001", "", "-----",
    "| MLEKO 1L 1 x 3,49 3,49 C", "(SER ZOLTY 1 x5,99 5,99C", "Rabat -1,00C", "Bułka 3 x0,79 2,37",
    "CUKIER 1KG 1 x3,89 3,98C", "OLEJ 1L 1 x9,99 9,99Z", "ZIEMNIAKI 1,234 x2,99 3,69 c",
]


def item_dict(it: LineItem | None) -> dict | None:
    if it is None:
        return None
    return {"raw_name": it.raw_name, "quantity": it.quantity, "unit_price": it.unit_price,
            "total": it.total, "discount": it.discount, "ptu": it.ptu}


def receipt_dict(r) -> dict:
    return {"store": r.store, "purchase_date": r.purchase_date.isoformat() if r.purchase_date else None,
            "total": r.total, "items": [item_dict(i) for i in r.items], "n_warnings": len(r.warnings)}


def noisy_line(rng: random.Random, line: str) -> str:
    """Apply OCR-like corruptions so the parser's noise handling is exercised."""
    ops = rng.randint(1, 3)
    chars = list(line)
    for _ in range(ops):
        k = rng.randrange(6)
        i = rng.randrange(len(chars)) if chars else 0
        if k == 0 and chars:  # digit/letter confusion
            sub = {"0": "O", "1": "l", "5": "S", ",": ".", "x": "X", " ": "  "}
            chars[i] = sub.get(chars[i], chars[i])
        elif k == 1:  # stray punctuation
            chars.insert(i, rng.choice(".,:;'\"|-_`~"))
        elif k == 2 and chars:  # deletion
            del chars[i]
        elif k == 3:  # lost/garbled multiplication sign
            line2 = "".join(chars)
            chars = list(line2.replace(" x", rng.choice([" ", " *", " ×", "x", " X "]), 1))
        elif k == 4:  # leading junk
            chars.insert(0, rng.choice("([{.,:;'-_ "))
        else:  # double comma in total
            line2 = "".join(chars)
            chars = list(line2[::-1].replace(",", ",,", 1)[::-1])
    return "".join(chars)


def ocr_texts() -> list[dict]:
    try:
        from receipt_index.extractors import TesseractExtractor

        ext = TesseractExtractor()
        ext.check()
    except Exception as e:  # noqa: BLE001
        print("skipping OCR texts:", e)
        return []
    out = []
    for png in sorted(SAMPLES_DIR.glob("synthetic_receipt_*.png")):
        out.append({"name": png.stem, "text": ext.ocr(png.read_bytes())})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-ocr", action="store_true")
    args = ap.parse_args()
    FIX.mkdir(parents=True, exist_ok=True)
    DEMO_OUT.parent.mkdir(parents=True, exist_ok=True)
    rng = random.Random(20261009)
    catalog = Catalog.load(CATALOG_PATH)

    # ---------------------------------------------------------------- parser
    lines = list(PARSER_LINES)
    texts = []
    for k in range(40):
        day = date(2025, 9, 1) + pd.Timedelta(days=rng.randrange(360)).to_pytimedelta()
        r, _ = make_receipt(rng, day, date(2025, 9, 1), n_items=(3, 12))
        t = render_text(r, k + 1)
        texts.append({"name": f"rendered-{k}", "text": t})
        body = t.splitlines()
        lines += body
        lines += [noisy_line(rng, ln) for ln in body for _ in range(2)]
        if k % 4 == 0:
            noisy = "\n".join(noisy_line(rng, ln) if rng.random() < 0.4 else ln for ln in body)
            texts.append({"name": f"rendered-noisy-{k}", "text": noisy})
    if not args.no_ocr:
        texts += [{"name": f"ocr-{o['name']}", "text": o["text"]} for o in ocr_texts()]
    seen, uniq = set(), []
    for ln in lines:
        if ln not in seen:
            seen.add(ln)
            uniq.append(ln)
    parser_fx = {
        "item_lines": [{"line": ln, "expected": item_dict(parse_item_line(ln))} for ln in uniq],
        "receipts": [{"name": t["name"], "text": t["text"], "expected": receipt_dict(parse_receipt_text(t["text"]))}
                     for t in texts],
        "dates": [{"text": s, "expected": (d.isoformat() if (d := parse_date(s)) else None)}
                  for s in ["2026-03-14", "14.03.2026", "2026-02-30 2026-03-01", "31-12-2025", "x 2026/13/01",
                            "data 01.01.2027 godz", "brak daty"]],
        "strip_accents": [{"text": s, "expected": strip_accents(s)}
                          for s in ["ŁÓDŹ żółć", "Zażółć gęślą jaźń", "MASŁO", "ŻABKA"]],
    }
    (FIX / "parser.json").write_text(json.dumps(parser_fx, ensure_ascii=False, indent=1), encoding="utf-8")

    # ---------------------------------------------------------------- units
    size_names = sorted({n for p in PRODUCTS for n in p.names.values()} | {
        "RYZ PARAB. 4X100G", "WODA 6x0,5L", "JAJA 10SZT", "SOK 0,33 L", "MLEKO 1,5l", "KAWA 250 g", "CHLEB",
        "SER 0.15KG", "PIWO 4 x 500ML", "JAJA 6 SZ", "abc12g", "MLEKO 3,2% 1L"})
    units_fx = {
        "sizes": [{"name": n, "expected": (lambda s: None if s is None else {"value": s.value, "unit": s.unit})(
            parse_size(n))} for n in size_names],
        "base_quantity": [],
    }
    for qty in (1.0, 2.0, 0.734, 3.0):
        for name in ("MLEKO 1L", "SER 150G", "BANANY LUZ", "JAJA 10SZT", "WODA 6x0,5L"):
            for unit, size in (("l", 1.0), ("kg", 0.15), ("kg", None), ("szt", 1), (None, None)):
                s = parse_size(name)
                bq = base_quantity(qty, s, unit, size)
                units_fx["base_quantity"].append({"qty": qty, "name": name, "unit": unit, "size": size,
                                                  "expected": list(bq) if bq else None})
    (FIX / "units.json").write_text(json.dumps(units_fx, ensure_ascii=False, indent=1), encoding="utf-8")

    # ---------------------------------------------------------------- normalization + fuzz
    names = [n for p in PRODUCTS for n in p.names.values()] + [n for n, _ in HELDOUT_NAMES] + [
        "MLEKO UHT 3,2% 1L", "Łaciate 1L", "Jog. natur. 400g", "MLEK0 UHT 1L", "CZEKOLDA MLECZNA 100G",
        "TORBA FOLIOWA", "BATERIE AA 4SZT", "PŁYN DO NACZYŃ 1L", "", "123", "LUZ", "SOK JABŁKOWY 1L"]
    variants = []
    for n in list(names):
        for _ in range(3):
            chars = list(n)
            for _ in range(rng.randint(1, 2)):
                if not chars:
                    break
                i = rng.randrange(len(chars))
                k = rng.randrange(3)
                if k == 0:
                    del chars[i]
                elif k == 1:
                    chars[i] = rng.choice(string.ascii_uppercase + "0.,")
                else:
                    chars.insert(i, rng.choice(string.ascii_lowercase))
            variants.append("".join(chars))
    all_names = list(dict.fromkeys(names + variants))

    def match_dict(n: str) -> dict:
        m = catalog.match(n)
        return {"product_id": m.product.id if m.product else None, "method": m.method, "score": m.score}

    norm_fx = {
        "clean_name": [{"raw": n, "expected": clean_name(n)} for n in all_names],
        "match": [{"raw": n, "expected": match_dict(n)} for n in all_names],
    }
    (FIX / "normalize.json").write_text(json.dumps(norm_fx, ensure_ascii=False, indent=1), encoding="utf-8")

    choices = [a for a, _, _ in catalog._alias_index]
    queries = [clean_name(n) for n in all_names[:150]] + ["abc", "a", "kawa", "pomidory malinowe",
                                                         "jablka jablka", "x y z", "mleko mleko uht"]
    pairs = []
    for q in queries:
        for c in rng.sample(choices, 6):
            pairs.append((q, c))
    pairs += [("this is a test", "this is a test!"), ("fuzzy wuzzy was a bear", "wuzzy fuzzy was a bear"),
              ("new york mets", "new york meats"), ("ab", "abcdefghijklmnopqrstuvwxyz"),
              ("kawa", "kawa mielona jacobs kronung"), ("abcd", "dcba")]
    fuzz_fx = [{"a": a, "b": b, "WRatio": fuzz.WRatio(a, b), "ratio": fuzz.ratio(a, b),
                "partial_ratio": fuzz.partial_ratio(a, b), "token_set_ratio": fuzz.token_set_ratio(a, b),
                "token_sort_ratio": fuzz.token_sort_ratio(a, b),
                "partial_token_ratio": fuzz.partial_token_ratio(a, b)} for a, b in pairs]
    (FIX / "fuzz.json").write_text(json.dumps(fuzz_fx, ensure_ascii=False, indent=1), encoding="utf-8")

    # ---------------------------------------------------------------- python round()
    rounds = []
    for _ in range(400):
        x = rng.choice([rng.uniform(0, 100), rng.uniform(0, 2) / 3, rng.randint(0, 4000) / 1000,
                        rng.randint(0, 1000) / 8, rng.uniform(-50, 50)])
        nd = rng.choice([0, 2, 3, 4, 6])
        rounds.append({"x": x, "nd": nd, "expected": float(round(x, nd))})
    for x in (0.125, 0.375, 2.675, 1.005, 2.5, 3.5, -2.5, 1.125, 0.5, 1.5):
        for nd in (0, 2):
            rounds.append({"x": x, "nd": nd, "expected": float(round(x, nd))})
    (FIX / "pyround.json").write_text(json.dumps(rounds, indent=1), encoding="utf-8")

    # ---------------------------------------------------------------- demo data + index
    demo = []
    for r, ids in generate(months=12, seed=7):
        demo.append({"store": r.store, "purchase_date": r.purchase_date.isoformat(), "total": r.total,
                     "items": [item_dict(i) for i in r.items], "truth_product_ids": ids})
    DEMO_OUT.write_text(json.dumps({
        "synthetic": True,
        "note": "SYNTHETIC demo receipts generated by receipt_index.synthetic.generate(months=12, seed=7). "
                "Prices and trends are arbitrary generator parameters, not real prices.",
        "receipts": demo}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    rows = []
    for k, rec in enumerate(demo):
        for it in rec["items"]:
            li = LineItem(it["raw_name"], it["quantity"], it["unit_price"], it["total"], it["discount"], it["ptu"])
            rows.append({**db.enrich_item(li, catalog), "store": rec["store"], "purchase_date": rec["purchase_date"],
                         "receipt": k})
    # two manual overrides like the review table would produce
    li = LineItem("PRODUKT XYZ 1KG", 1, 10.0, 10.0)
    over = [db.enrich_item(li, catalog, "cukier"), db.enrich_item(li, catalog, db.NO_PRODUCT)]

    def index_case(name: str, rows_: list[dict], with_official: bool = True) -> dict:
        df = pd.DataFrame(rows_)
        df["purchase_date"] = pd.to_datetime(df["purchase_date"])
        idx = personal_index(df)
        cpi = load_cached()
        official = cpi.series("CP011", "I25") if (cpi and with_official) else None
        s = summary(idx, official)
        sub = category_indices(df, {p.id: p.coicop for p in catalog.products})
        w = expenditure_weights(df)

        def clean(v):
            return None if (v is None or (isinstance(v, float) and pd.isna(v))) else v

        return {
            "name": name,
            "items": [{k: r_[k] for k in ("product_id", "base_qty", "paid", "store", "purchase_date")} for r_ in rows_],
            "index": [{"month": str(m), "index": clean(r_["index"]), "coverage": clean(r_["coverage"]),
                       "n_products": int(r_["n_products"]), "mom_pct": clean(r_["mom_pct"]),
                       "yoy_pct": clean(r_["yoy_pct"])} for m, r_ in idx.iterrows()],
            "weights_by_product": {k: float(v) for k, v in w.items()},
            "category": {g: {str(m): clean(v) for m, v in sub[g].items() if clean(v) is not None} for g in sub.columns},
            "summary": {k: (str(v) if not isinstance(v, float) else v) for k, v in s.items()},
        }

    rng2 = random.Random(5)
    sparse = [r_ for r_ in rows if rng2.random() < 0.3]  # gaps -> carry-forward paths
    no_store = [{**r_, "store": None} if i % 3 == 0 else r_ for i, r_ in enumerate(rows[:200])]
    index_fx = {
        "enrich": [{"raw_name": r_["raw_name"], "quantity": r_["quantity"], "unit_price": r_["unit_price"],
                    "total": r_["total"], "discount": r_["discount"],
                    "expected": {k: r_[k] for k in ("product_id", "match_method", "match_score", "paid", "base_qty",
                                                    "base_unit", "price_per_unit")}} for r_ in rows[:400]],
        "overrides": [{"override": o, "expected": {k: e[k] for k in ("product_id", "match_method", "match_score",
                                                                      "base_qty", "price_per_unit")}}
                      for o, e in zip(["cukier", db.NO_PRODUCT], over)],
        "cases": [index_case("demo", rows), index_case("sparse", sparse), index_case("no_store", no_store, False)],
    }
    (FIX / "index.json").write_text(json.dumps(index_fx, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    print(f"wrote fixtures to {FIX.relative_to(ROOT)}: {len(parser_fx['item_lines'])} item lines, "
          f"{len(parser_fx['receipts'])} receipts, {len(all_names)} names, {len(fuzz_fx)} fuzz pairs, "
          f"{len(rows)} demo items; demo data -> {DEMO_OUT.relative_to(ROOT)} ({len(demo)} SYNTHETIC receipts)")


if __name__ == "__main__":
    main()
