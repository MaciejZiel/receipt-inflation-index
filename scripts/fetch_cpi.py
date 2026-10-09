"""Fetch official HICP food data for Poland from Eurostat and cache it to data/cpi/.

Usage: uv run python scripts/fetch_cpi.py [--since 2018-01]
"""

from __future__ import annotations

import argparse
import sys

from receipt_index import cpi


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--since", default="2018-01")
    args = ap.parse_args()
    try:
        data = cpi.fetch(since=args.since)
    except Exception as e:  # network / API failure: report, never fabricate
        print(f"FAILED to fetch Eurostat data: {e}", file=sys.stderr)
        return 1
    food = data.series("CP011", "I25")
    yoy = data.series("CP011", "RCH_A")
    print(f"Source: {data.meta['source']}")
    print(f"Eurostat last update: {data.meta['eurostat_updated']}; rows cached: {data.meta['rows']}")
    print(f"CP011 index (2025=100): {food.index.min()} .. {food.index.max()}, last = {food.iloc[-1]:.2f}")
    print(f"CP011 annual rate, last 3 months: {yoy.tail(3).to_dict()}")
    print(f"Cached to {cpi.CACHE_CSV}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
