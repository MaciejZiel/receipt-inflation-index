"""Extraction accuracy against ground truth (used on the SYNTHETIC sample images)."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from rapidfuzz.distance import Levenshtein

from .models import Receipt
from .normalize import Catalog, default_catalog

NAME_MATCH_MIN = 0.6  # normalized similarity needed to pair a predicted line with a true line


@dataclass
class ReceiptScore:
    name: str
    n_true: int
    n_pred: int
    n_matched: int = 0
    exact_items: int = 0  # name, qty, unit price, total, discount all correct
    qty_ok: int = 0
    unit_price_ok: int = 0
    total_ok: int = 0
    discount_ok: int = 0
    name_sim_sum: float = 0.0
    product_ok: int = 0  # canonical product id correct (OCR name -> catalog)
    store_ok: bool = False
    date_ok: bool = False
    receipt_total_ok: bool = False
    details: list[dict] = field(default_factory=list)


def _sim(a: str, b: str) -> float:
    return Levenshtein.normalized_similarity(a.casefold(), b.casefold())


def score_receipt(pred: Receipt, truth: dict, name: str = "", catalog: Catalog | None = None) -> ReceiptScore:
    catalog = catalog or default_catalog()
    t_items = truth["items"]
    s = ReceiptScore(name=name, n_true=len(t_items), n_pred=len(pred.items))
    s.store_ok = pred.store == truth["store"]
    s.date_ok = pred.purchase_date is not None and pred.purchase_date.isoformat() == truth["purchase_date"]
    s.receipt_total_ok = pred.total is not None and abs(pred.total - truth["total"]) < 0.005
    used: set[int] = set()
    for t in t_items:
        best, best_sim = None, NAME_MATCH_MIN
        for j, p in enumerate(pred.items):
            if j in used:
                continue
            sim = _sim(p.raw_name, t["raw_name"])
            if abs(p.total - t["total"]) < 0.005:
                sim += 0.2  # same line total is strong evidence of the same line
            if sim > best_sim:
                best, best_sim = j, sim
        if best is None:
            s.details.append({"true": t["raw_name"], "pred": None})
            continue
        used.add(best)
        p = pred.items[best]
        s.n_matched += 1
        name_sim = _sim(p.raw_name, t["raw_name"])
        ok = {
            "qty": abs(p.quantity - t["quantity"]) < 1e-6,
            "unit_price": abs(p.unit_price - t["unit_price"]) < 0.005,
            "total": abs(p.total - t["total"]) < 0.005,
            "discount": abs(p.discount - t["discount"]) < 0.005,
        }
        pid = catalog.match(p.raw_name).product
        product_ok = pid is not None and pid.id == t["product_id"]
        s.qty_ok += ok["qty"]
        s.unit_price_ok += ok["unit_price"]
        s.total_ok += ok["total"]
        s.discount_ok += ok["discount"]
        s.name_sim_sum += name_sim
        s.product_ok += product_ok
        s.exact_items += all(ok.values()) and name_sim == 1.0
        s.details.append({"true": t["raw_name"], "pred": p.raw_name, "name_sim": round(name_sim, 3),
                          **ok, "product_ok": product_ok})
    return s


def aggregate(scores: list[ReceiptScore]) -> dict:
    n_true = sum(s.n_true for s in scores)
    n_pred = sum(s.n_pred for s in scores)
    m = sum(s.n_matched for s in scores)
    pct = lambda a, b: round(100 * a / b, 1) if b else None  # noqa: E731
    return {
        "receipts": len(scores),
        "true_items": n_true,
        "item_recall_pct": pct(m, n_true),
        "item_precision_pct": pct(m, n_pred),
        "fully_correct_items_pct": pct(sum(s.exact_items for s in scores), n_true),
        "quantity_acc_pct": pct(sum(s.qty_ok for s in scores), m),
        "unit_price_acc_pct": pct(sum(s.unit_price_ok for s in scores), m),
        "line_total_acc_pct": pct(sum(s.total_ok for s in scores), m),
        "discount_acc_pct": pct(sum(s.discount_ok for s in scores), m),
        "name_char_similarity_pct": pct(sum(s.name_sim_sum for s in scores), m),
        "product_mapping_acc_pct": pct(sum(s.product_ok for s in scores), n_true),
        "store_acc_pct": pct(sum(s.store_ok for s in scores), len(scores)),
        "date_acc_pct": pct(sum(s.date_ok for s in scores), len(scores)),
        "receipt_total_acc_pct": pct(sum(s.receipt_total_ok for s in scores), len(scores)),
    }


def normalization_accuracy(catalog: Catalog | None = None) -> tuple[float, list[tuple[str, str, str | None]]]:
    """Map every store-specific synthetic product name to the catalog; return accuracy + errors."""
    from .synthetic import PRODUCTS

    catalog = catalog or default_catalog()
    total, errors = 0, []
    for p in PRODUCTS:
        for raw in p.names.values():
            total += 1
            got = catalog.match(raw).product
            if got is None or got.id != p.product_id:
                errors.append((raw, p.product_id, got.id if got else None))
    return round(100 * (total - len(errors)) / total, 1), errors


def load_truth(png: Path) -> dict:
    return json.loads(png.with_suffix(".json").read_text(encoding="utf-8"))


# Held-out raw names written AFTER the catalog was frozen; never used to tune aliases.
HELDOUT_NAMES: list[tuple[str, str | None]] = [
    ("MLEKO SWIEZE 2% 1L", "mleko_1l"), ("Mleko zagęszcz. 3,2% 1l", "mleko_1l"),
    ("MASLO OSELKA 300G", "maslo"), ("JAJA Z WOLN.WYB. L 10", "jaja"),
    ("SER TYLZYCKI PLAST 150G", "ser_zolty"), ("TWAR.CHUDY 200G", "twarog"),
    ("JOGURT GRECKI 400G", "jogurt_naturalny"), ("SMIET. 18% 400ML", "smietana"),
    ("CHLEB RAZOWY KROJ. 400G", "chleb"), ("BULKA GRAHAM", "bulka"),
    ("MAK. SWIDERKI 400G", "makaron"), ("RYZ PARAB. 4X100G", "ryz"),
    ("MAKA TORTOWA 1KG", "maka"), ("PLATKI OWS. GORSKIE 500G", "platki_owsiane"),
    ("PIERS Z KURCZ. LUZ", "kurczak_filet"), ("SCHAB B/K LUZ", "schab"),
    ("KIELB. SLASKA LUZ", "kielbasa"), ("LOSOS WEDZ. PLASTRY 100G", "losos"),
    ("OLEJ SLONECZ. 1L", "olej"), ("JABLKA CHAMPION LUZ", "jablka"),
    ("BANAN EKO", "banany"), ("POMIDOR GALAZKA", "pomidory"),
    ("ZIEMN. JADALNE 2KG", "ziemniaki"), ("CEBULA CZERW. LUZ", "cebula"),
    ("MARCHEW MYTA 1KG", "marchew"), ("OGOREK SZKLARN.", "ogorki"),
    ("CUKIER TRZCIN. 500G", "cukier"), ("CZEK. GORZKA 70% 100G", "czekolada"),
    ("KAWA ZIARN. 500G", "kawa"), ("HERB. CZARNA 25T", "herbata"),
    ("SOK MULTIWIT. 1L", "sok"), ("WODA GAZ. 1,5L", "woda"),
    ("TORBA PAPIEROWA", None), ("PLYN DO PLUK. 1L", None), ("PAPIER TOAL. 8 ROLEK", None),
]


def heldout_normalization(catalog: Catalog | None = None) -> tuple[float, list[tuple[str, str | None, str | None]]]:
    catalog = catalog or default_catalog()
    errors = []
    for raw, expected in HELDOUT_NAMES:
        got = catalog.match(raw).product
        got_id = got.id if got else None
        if got_id != expected:
            errors.append((raw, expected, got_id))
    return round(100 * (len(HELDOUT_NAMES) - len(errors)) / len(HELDOUT_NAMES), 1), errors
