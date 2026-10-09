"""Score in-browser OCR results (from pwa/e2e/ocr-samples.js) with the Python evaluation code.

Usage (repository root):
    uv run python pwa/scripts/score_browser_ocr.py /tmp/rii-ocr.json [--out pwa/docs/browser_ocr_eval.json]
"""

from __future__ import annotations

import argparse
import json
from datetime import date
from pathlib import Path

from receipt_index.config import SAMPLES_DIR
from receipt_index.evaluation import aggregate, load_truth, score_receipt
from receipt_index.models import LineItem, Receipt


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("results")
    ap.add_argument("--out")
    args = ap.parse_args()
    raw = json.loads(Path(args.results).read_text(encoding="utf-8"))
    data = json.loads(raw) if isinstance(raw, str) else raw
    scores, rows = [], []
    for r in data["results"]:
        pred = Receipt(store=r["store"] or None,
                       purchase_date=date.fromisoformat(r["purchase_date"]) if r["purchase_date"] else None,
                       total=r["total"],
                       items=[LineItem(i["raw_name"], i["quantity"], i["unit_price"], i["total"], i["discount"])
                              for i in r["items"]])
        stem = Path(r["name"]).stem
        truth = load_truth(SAMPLES_DIR / r["name"])
        s = score_receipt(pred, truth, name=stem)
        # product mapping as shown in the review table (TS normalizer), vs ground truth
        ui_ok = sum(1 for d, t in zip(r["items"], truth["items"]) if d["product_id"] == t["product_id"])
        scores.append(s)
        rows.append({"sample": stem, "ocr_ms": r["ocr_ms"], "prep_ms": r["prep_ms"], "wall_ms": r["wall_ms"],
                     "items_found": f"{s.n_matched}/{s.n_true}", "predicted": s.n_pred, "fully_correct": s.exact_items,
                     "store_ok": s.store_ok, "date_ok": s.date_ok, "total_ok": s.receipt_total_ok,
                     "ui_product_ok_in_order": ui_ok})
    agg = aggregate(scores)
    print("| sample | OCR ms | prep ms | items found | fully correct | store/date/total |\n|---|---|---|---|---|---|")
    for r in rows:
        print(f"| {r['sample']} | {r['ocr_ms']} | {r['prep_ms']} | {r['items_found']} | {r['fully_correct']} | "
              f"{r['store_ok']}/{r['date_ok']}/{r['total_ok']} |")
    print()
    for k, v in agg.items():
        print(f"{k}: {v}")
    if args.out:
        Path(args.out).write_text(json.dumps({"per_sample": rows, "summary": agg,
                                              "details": [s.details for s in scores]}, indent=2, ensure_ascii=False),
                                  encoding="utf-8")


if __name__ == "__main__":
    main()
