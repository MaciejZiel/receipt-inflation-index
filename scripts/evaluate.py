"""Evaluate OCR + parsing on the SYNTHETIC sample receipts against their ground truth.

Usage: uv run python scripts/evaluate.py [--verbose]
Writes docs/eval_results.json and prints a Markdown table.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from receipt_index.config import PROJECT_ROOT, SAMPLES_DIR
from receipt_index.evaluation import (aggregate, heldout_normalization, load_truth, normalization_accuracy,
                                     score_receipt)
from receipt_index.extractors import TesseractExtractor


def stress(ext: TesseractExtractor, n: int) -> dict:
    """Render n random synthetic receipts per degradation level (in memory) and score them."""
    import io
    import random
    from datetime import date, timedelta

    from receipt_index.synthetic import make_receipt, render_image, render_text, ground_truth

    keys = ["item_recall_pct", "fully_correct_items_pct", "line_total_acc_pct", "quantity_acc_pct",
            "name_char_similarity_pct", "product_mapping_acc_pct", "receipt_total_acc_pct", "date_acc_pct"]
    out = {}
    print(f"\nStress test: {n} receipts per degradation level")
    print("| degradation | " + " | ".join(keys) + " |\n|---|" + "---|" * len(keys))
    for level in ("clean", "photo", "noisy", "harsh"):
        rng = random.Random(1000 + n)
        scores = []
        for k in range(n):
            day = date(2025, 9, 1) + timedelta(days=rng.randrange(360))
            r, ids = make_receipt(rng, day, date(2025, 9, 1), n_items=(5, 12))
            buf = io.BytesIO()
            render_image(render_text(r, k + 1), degrade=level, seed=k).save(buf, format="PNG")
            scores.append(score_receipt(ext.extract(buf.getvalue()), ground_truth(r, ids), name=f"{level}-{k}"))
        agg = aggregate(scores)
        out[level] = agg
        print(f"| {level} | " + " | ".join(str(agg[k]) for k in keys) + " |")
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--verbose", action="store_true")
    ap.add_argument("--stress", type=int, default=0,
                    help="also render N extra synthetic receipts per degradation level and score them")
    args = ap.parse_args()

    ext = TesseractExtractor()
    scores = []
    for png in sorted(SAMPLES_DIR.glob("synthetic_receipt_*.png")):
        pred = ext.extract(png.read_bytes())
        s = score_receipt(pred, load_truth(png), name=png.stem)
        scores.append(s)
        print(f"{png.stem}: {s.n_matched}/{s.n_true} items found, {s.exact_items} fully correct, "
              f"store={s.store_ok} date={s.date_ok} total={s.receipt_total_ok}")
        if args.verbose:
            for d in s.details:
                print("   ", d)
            for w in pred.warnings:
                print("    warning:", w)

    agg = aggregate(scores)
    norm_acc, norm_errors = normalization_accuracy()
    agg["normalization_acc_on_all_synthetic_names_pct"] = norm_acc
    agg["normalization_errors"] = norm_errors
    h_acc, h_errors = heldout_normalization()
    agg["normalization_acc_heldout_names_pct"] = h_acc
    agg["normalization_heldout_errors"] = h_errors

    print("\n| metric | value |\n|---|---|")
    for k, v in agg.items():
        if not k.endswith("errors"):
            print(f"| {k} | {v} |")
    if norm_errors:
        print("\nnormalization errors:", norm_errors)
    result = {"summary": agg, "per_receipt": [s.__dict__ for s in scores]}
    if args.stress:
        result["stress"] = stress(ext, args.stress)
    out = PROJECT_ROOT / "docs" / "eval_results.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(result, indent=2, ensure_ascii=False, default=str), encoding="utf-8")
    print(f"\nwrote {out.relative_to(PROJECT_ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
