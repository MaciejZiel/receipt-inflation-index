"""Load ~12 months of SYNTHETIC demo receipts into the local SQLite DB (replaces earlier synthetic rows)."""

from receipt_index import db
from receipt_index.config import DB_PATH
from receipt_index.synthetic import load_demo

if __name__ == "__main__":
    conn = db.connect()
    n = load_demo(conn)
    print(f"inserted {n} SYNTHETIC receipts into {DB_PATH}")
