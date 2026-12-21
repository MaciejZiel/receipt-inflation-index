"""Score in-browser OCR results (from pwa/e2e/ocr-samples.js or pwa/e2e/ocr-eval.js) with the Python
evaluation code.

Usage (repository root):
    uv run python pwa/scripts/score_browser_ocr.py /tmp/rii-ocr.json [--out pwa/docs/browser_ocr_eval.json]
    uv run python pwa/scripts/score_browser_ocr.py /tmp/rii-eval.json --truth-dir pwa/eval/distorted \
        --out pwa/docs/crop_eval.json

Results that carry a `mode` (ocr-eval.js: "baseline" / "crop") are scored per mode, and the detected
corners are compared with the ground-truth corners (error as % of the photo diagonal).
"""

from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from datetime import date
from pathlib import Path

from receipt_index.config import SAMPLES_DIR
from receipt_index.evaluation import aggregate, score_receipt
from receipt_index.models import LineItem, Receipt


def corner_error(pred: list[list[float]], truth: list[list[float]], diag: float) -> float:
    return max(math.dist(p, t) for p, t in zip(pred, truth)) / diag * 100


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("results")
    ap.add_argument("--truth-dir", default=str(SAMPLES_DIR))
    ap.add_argument("--out")
    args = ap.parse_args()
    raw = json.loads(Path(args.results).read_text(encoding="utf-8"))
    data = json.loads(raw) if isinstance(raw, str) else raw
    truth_dir = Path(args.truth_dir)
    by_mode: dict[str, list] = defaultdict(list)
    rows = []
    for r in data["results"]:
        pred = Receipt(store=r["store"] or None,
                       purchase_date=date.fromisoformat(r["purchase_date"]) if r["purchase_date"] else None,
                       total=r["total"],
                       items=[LineItem(i["raw_name"], i["quantity"], i["unit_price"], i["total"], i["discount"])
                              for i in r["items"]])
        stem = Path(r["name"]).stem
        truth = json.loads((truth_dir / f"{stem}.json").read_text(encoding="utf-8"))
        s = score_receipt(pred, truth, name=stem)
        mode = r.get("mode", "default")
        by_mode[mode].append(s)
        # product mapping as shown in the review table (TS normalizer), vs ground truth
        ui_ok = sum(1 for d, t in zip(r["items"], truth["items"]) if d["product_id"] == t["product_id"])
        row = {"sample": stem, "mode": mode, "variant": truth.get("variant", "original"), "ocr_ms": r["ocr_ms"],
               "prep_ms": r["prep_ms"], "wall_ms": r["wall_ms"], "items_found": f"{s.n_matched}/{s.n_true}",
               "predicted": s.n_pred, "fully_correct": s.exact_items, "store_ok": s.store_ok, "date_ok": s.date_ok,
               "total_ok": s.receipt_total_ok, "ui_product_ok_in_order": ui_ok}
        det = r.get("detection")
        if det:
            row["detected"] = det["found"]
            row["detect_method"] = det["method"]
            row["cropped"] = r.get("cropped")
            if "corners" in truth:
                diag = math.hypot(*truth["photo_size"])
                row["corner_err_pct"] = round(corner_error(det["quad"], truth["corners"], diag), 2)
        rows.append(row)

    print("| sample | mode | OCR ms | prep ms | items found | fully correct | store/date/total | corner err % |")
    print("|---|---|---|---|---|---|---|---|")
    for r in rows:
        print(f"| {r['sample']} | {r['mode']} | {r['ocr_ms']} | {r['prep_ms']} | {r['items_found']} | "
              f"{r['fully_correct']} | {r['store_ok']}/{r['date_ok']}/{r['total_ok']} | "
              f"{r.get('corner_err_pct', '')} |")
    summary = {mode: aggregate(scores) for mode, scores in by_mode.items()}
    for mode, agg in summary.items():
        print(f"\n## {mode}")
        for k, v in agg.items():
            print(f"{k}: {v}")
    out = {"per_sample": rows, "summary": summary if len(summary) > 1 else next(iter(summary.values()))}
    if len(summary) == 1:
        out["details"] = [s.details for s in next(iter(by_mode.values()))]
    if args.out:
        Path(args.out).write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
