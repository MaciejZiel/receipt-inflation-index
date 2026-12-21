"""SQLite storage for receipts and normalized line items."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path

import pandas as pd

from .config import DB_PATH
from .models import LineItem, Receipt
from .normalize import Catalog, default_catalog
from .units import base_quantity, parse_size

SCHEMA = """
CREATE TABLE IF NOT EXISTS receipts (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    store         TEXT,
    purchase_date TEXT NOT NULL,
    total         REAL,
    extractor     TEXT NOT NULL,
    is_synthetic  INTEGER NOT NULL DEFAULT 0,
    source_name   TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS items (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_id     INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
    raw_name       TEXT NOT NULL,
    product_id     TEXT,
    match_method   TEXT,
    match_score    REAL,
    quantity       REAL NOT NULL,
    unit_price     REAL NOT NULL,
    total          REAL NOT NULL,
    discount       REAL NOT NULL DEFAULT 0,
    paid           REAL NOT NULL,
    ptu            TEXT,
    base_qty       REAL,
    base_unit      TEXT,
    price_per_unit REAL
);
CREATE INDEX IF NOT EXISTS ix_items_product ON items(product_id);
CREATE INDEX IF NOT EXISTS ix_receipts_date ON receipts(purchase_date);
"""


def connect(path: Path | str = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    return conn


NO_PRODUCT = "__none__"  # explicit "not a tracked product" chosen by the user


def enrich_item(item: LineItem, catalog: Catalog, product_id: str | None = None) -> dict:
    """Attach canonical product and price per base unit (kg / l / szt)."""
    if product_id == NO_PRODUCT:
        product, method, score = None, "manual", 0.0
    elif product_id:
        product, method, score = catalog.by_id.get(product_id), "manual", 100.0
    else:
        m = catalog.match(item.raw_name)
        product, method, score = m.product, m.method, m.score
    row = {**item.to_dict(), "paid": item.paid, "product_id": product.id if product else None,
           "match_method": method, "match_score": score,
           "base_qty": None, "base_unit": None, "price_per_unit": None}
    if product:
        bq = base_quantity(item.quantity, parse_size(item.raw_name), product.unit, product.size, item.weighed)
        if bq and bq[0] > 0:
            row["base_qty"], row["base_unit"] = round(bq[0], 4), bq[1]
            row["price_per_unit"] = round(item.paid / bq[0], 4)
    return row


def save_receipt(conn: sqlite3.Connection, receipt: Receipt, *, product_overrides: list[str | None] | None = None,
                 is_synthetic: bool = False, source_name: str | None = None,
                 catalog: Catalog | None = None) -> int:
    if receipt.purchase_date is None:
        raise ValueError("purchase date is required")
    catalog = catalog or default_catalog()
    overrides = product_overrides or [None] * len(receipt.items)
    with conn:
        cur = conn.execute(
            "INSERT INTO receipts(store, purchase_date, total, extractor, is_synthetic, source_name)"
            " VALUES (?,?,?,?,?,?)",
            (receipt.store, receipt.purchase_date.isoformat(), receipt.total, receipt.extractor,
             int(is_synthetic), source_name),
        )
        rid = cur.lastrowid
        rows = [enrich_item(it, catalog, pid) for it, pid in zip(receipt.items, overrides)]
        conn.executemany(
            "INSERT INTO items(receipt_id, raw_name, product_id, match_method, match_score, quantity,"
            " unit_price, total, discount, paid, ptu, base_qty, base_unit, price_per_unit)"
            " VALUES (:rid,:raw_name,:product_id,:match_method,:match_score,:quantity,:unit_price,:total,"
            " :discount,:paid,:ptu,:base_qty,:base_unit,:price_per_unit)",
            [{**r, "rid": rid} for r in rows],
        )
    return rid


def items_frame(conn: sqlite3.Connection, include_synthetic: bool = True) -> pd.DataFrame:
    q = """
        SELECT i.*, r.store, r.purchase_date, r.is_synthetic, r.extractor
        FROM items i JOIN receipts r ON r.id = i.receipt_id
    """
    if not include_synthetic:
        q += " WHERE r.is_synthetic = 0"
    df = pd.read_sql_query(q, conn)
    df["purchase_date"] = pd.to_datetime(df["purchase_date"])
    return df


def receipts_frame(conn: sqlite3.Connection) -> pd.DataFrame:
    return pd.read_sql_query(
        "SELECT r.id, r.purchase_date, r.store, r.total, r.extractor, r.is_synthetic, COUNT(i.id) AS n_items"
        " FROM receipts r LEFT JOIN items i ON i.receipt_id = r.id GROUP BY r.id ORDER BY r.purchase_date DESC",
        conn,
    )


def delete_synthetic(conn: sqlite3.Connection) -> int:
    with conn:
        return conn.execute("DELETE FROM receipts WHERE is_synthetic = 1").rowcount


def count_receipts(conn: sqlite3.Connection) -> tuple[int, int]:
    with closing(conn.execute("SELECT COUNT(*), COALESCE(SUM(is_synthetic),0) FROM receipts")) as cur:
        n, s = cur.fetchone()
    return int(n), int(s)


def parse_iso(d: str | date | None) -> date | None:
    if d is None or isinstance(d, date):
        return d
    return date.fromisoformat(str(d)[:10])
