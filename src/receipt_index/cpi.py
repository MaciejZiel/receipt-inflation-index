"""Official food price statistics for Poland: Eurostat HICP (ECOICOP ver.2).

Source: Eurostat dataset ``prc_hicp_minr`` – "HICP - ECOICOP ver.2 - indices and
rates of change, monthly data", geo=PL, via the Eurostat Statistics API (JSON-stat 2.0):
https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr
HICP for Poland is compiled by GUS (Statistics Poland) and published by Eurostat.

Data is cached to CSV under data/cpi/. Nothing here ever fabricates values: if the
fetch fails and no cache exists, callers get ``None`` and must say so.
"""

from __future__ import annotations

import json
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import product
from pathlib import Path

import pandas as pd

from .config import CPI_CACHE_DIR

API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
DATASET = "prc_hicp_minr"
GEO = "PL"
COICOP_CODES = ["CP01", "CP011", "CP0111", "CP0112", "CP0113", "CP0114", "CP0115", "CP0116",
                "CP0117", "CP0118", "CP0119", "CP0121", "CP0122", "CP0123", "CP0125"]
UNITS = ["I25", "RCH_A", "RCH_M"]
SOURCE_LABEL = ("Eurostat HICP, dataset prc_hicp_minr (ECOICOP ver.2), Poland, "
                "COICOP CP011 'Food' – compiled by GUS, published by Eurostat")
CACHE_CSV = CPI_CACHE_DIR / f"eurostat_{DATASET}_{GEO}.csv"
CACHE_META = CPI_CACHE_DIR / f"eurostat_{DATASET}_{GEO}.meta.json"


@dataclass
class CpiData:
    frame: pd.DataFrame  # columns: coicop, unit, period (Period[M]), value
    meta: dict

    def series(self, coicop: str = "CP011", unit: str = "I25") -> pd.Series:
        df = self.frame[(self.frame.coicop == coicop) & (self.frame.unit == unit)]
        return df.set_index("period")["value"].sort_index()


def build_url(since: str = "2018-01") -> str:
    params = [("geo", GEO), ("sinceTimePeriod", since), ("format", "JSON"), ("lang", "EN")]
    params += [("coicop18", c) for c in COICOP_CODES] + [("unit", u) for u in UNITS]
    return f"{API}/{DATASET}?{urllib.parse.urlencode(params)}"


def parse_jsonstat(doc: dict) -> pd.DataFrame:
    """Flatten a JSON-stat 2.0 dataset into long format."""
    if "error" in doc:
        raise ValueError(f"Eurostat error: {doc['error']}")
    ids, sizes = doc["id"], doc["size"]
    cats = []
    for dim in ids:
        index = doc["dimension"][dim]["category"]["index"]
        cats.append(sorted(index, key=index.get))
    if [len(c) for c in cats] != sizes:
        raise ValueError(f"JSON-stat sizes {sizes} do not match the category lists")
    values = doc.get("value", {})
    rows = []
    for flat, combo in enumerate(product(*cats)):
        v = values.get(str(flat)) if isinstance(values, dict) else values[flat]
        if v is not None:
            rows.append({**dict(zip(ids, combo)), "value": float(v)})
    df = pd.DataFrame(rows)
    if df.empty:
        return pd.DataFrame(columns=["coicop", "unit", "period", "value"])
    df = df.rename(columns={"coicop18": "coicop", "time": "period"})
    return df[["coicop", "unit", "period", "value"]]


def fetch(since: str = "2018-01", timeout: float = 30.0) -> CpiData:
    url = build_url(since)
    req = urllib.request.Request(url, headers={"User-Agent": "receipt-inflation-index/0.1"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        doc = json.loads(resp.read().decode("utf-8"))
    df = parse_jsonstat(doc)
    meta = {
        "source": SOURCE_LABEL,
        "dataset": DATASET,
        "url": url,
        "eurostat_updated": doc.get("updated"),
        "fetched_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "rows": len(df),
    }
    CPI_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    df.to_csv(CACHE_CSV, index=False)
    CACHE_META.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return _as_cpi(df, meta)


def _as_cpi(df: pd.DataFrame, meta: dict) -> CpiData:
    df = df.copy()
    df["period"] = pd.PeriodIndex(df["period"].astype(str), freq="M")
    return CpiData(df, meta)


def load_cached(path: Path = CACHE_CSV, meta_path: Path = CACHE_META) -> CpiData | None:
    if not path.exists():
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    return _as_cpi(pd.read_csv(path), meta)
