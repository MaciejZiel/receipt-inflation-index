from datetime import date

import pandas as pd
import pytest

from receipt_index import db
from receipt_index.cpi import parse_jsonstat
from receipt_index.models import LineItem, Receipt


def test_save_and_load_with_normalization(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    r = Receipt(store="Biedronka", purchase_date=date(2026, 3, 1), total=13.51, items=[
        LineItem("MLEKO UHT 3,2% 1L", 2, 3.49, 6.98, discount=1.0, ptu="C"),
        LineItem("POMIDORY LUZ", 0.5, 12.0, 6.0, ptu="C"),
        LineItem("TORBA", 1, 0.53, 0.53, ptu="A"),
    ])
    db.save_receipt(conn, r, product_overrides=[None, None, None])
    df = db.items_frame(conn).set_index("raw_name")
    assert df.loc["MLEKO UHT 3,2% 1L", "product_id"] == "mleko_1l"
    assert df.loc["MLEKO UHT 3,2% 1L", "price_per_unit"] == pytest.approx(5.98 / 2)  # per litre
    assert df.loc["POMIDORY LUZ", "price_per_unit"] == pytest.approx(12.0)  # per kg
    assert pd.isna(df.loc["TORBA", "product_id"])
    assert db.count_receipts(conn) == (1, 0)


def test_manual_override_and_synthetic_cleanup(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    r = Receipt(store="X", purchase_date=date(2026, 3, 1), items=[LineItem("COS DZIWNEGO 1KG", 1, 5.0, 5.0)])
    db.save_receipt(conn, r, product_overrides=["cukier"], is_synthetic=True)
    df = db.items_frame(conn)
    assert df.loc[0, "product_id"] == "cukier" and df.loc[0, "match_method"] == "manual"
    assert db.items_frame(conn, include_synthetic=False).empty
    assert db.delete_synthetic(conn) == 1 and db.count_receipts(conn) == (0, 0)


def test_receipt_without_date_is_rejected(tmp_path):
    with pytest.raises(ValueError):
        db.save_receipt(db.connect(tmp_path / "t.db"), Receipt(items=[]))


def test_parse_jsonstat_fixture():
    # shape of Eurostat's JSON-stat 2.0 response (values here are illustrative, not real data)
    doc = {
        "id": ["freq", "unit", "coicop18", "geo", "time"], "size": [1, 2, 1, 1, 2],
        "value": {"0": 1.0, "1": 2.0, "3": 4.0},
        "dimension": {
            "freq": {"category": {"index": {"M": 0}}},
            "unit": {"category": {"index": {"I25": 0, "RCH_A": 1}}},
            "coicop18": {"category": {"index": {"CP011": 0}}},
            "geo": {"category": {"index": {"PL": 0}}},
            "time": {"category": {"index": {"2026-01": 0, "2026-02": 1}}},
        },
    }
    df = parse_jsonstat(doc)
    assert df.to_dict("records") == [
        {"coicop": "CP011", "unit": "I25", "period": "2026-01", "value": 1.0},
        {"coicop": "CP011", "unit": "I25", "period": "2026-02", "value": 2.0},
        {"coicop": "CP011", "unit": "RCH_A", "period": "2026-02", "value": 4.0},
    ]


def test_parse_jsonstat_error():
    with pytest.raises(ValueError):
        parse_jsonstat({"error": [{"status": 400}]})


def test_parse_jsonstat_rejects_inconsistent_sizes():
    # a size that disagrees with the category list would silently shift every value
    doc = {"id": ["unit", "time"], "size": [1, 3], "value": [1.0, 2.0],
           "dimension": {"unit": {"category": {"index": {"I25": 0}}},
                         "time": {"category": {"index": {"2026-01": 0, "2026-02": 1}}}}}
    with pytest.raises(ValueError, match="sizes"):
        parse_jsonstat(doc)


def test_whole_kilograms_of_loose_goods_get_a_price(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    r = Receipt(store="Lidl", purchase_date=date(2026, 3, 1),
                items=[LineItem("JABLKA LUZ", 2.0, 4.99, 9.98, weighed=True)])
    db.save_receipt(conn, r)
    row = db.items_frame(conn).iloc[0]
    assert row["product_id"] == "jablka" and row["price_per_unit"] == pytest.approx(4.99)
