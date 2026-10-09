import pandas as pd
import pytest

from receipt_index.index import chain_index, expenditure_weights, monthly_prices, personal_index, rebase, summary


def _items(rows):
    df = pd.DataFrame(rows, columns=["purchase_date", "product_id", "paid", "base_qty"])
    df["purchase_date"] = pd.to_datetime(df["purchase_date"])
    return df


def test_monthly_price_is_spend_weighted():
    df = _items([("2026-01-03", "a", 10.0, 2.0), ("2026-01-20", "a", 6.0, 1.0)])
    assert monthly_prices(df).loc[pd.Period("2026-01"), "a"] == pytest.approx(16 / 3)


def test_two_product_chain_index_by_hand():
    # a: 2 -> 2.2 -> 2.2 (+10%, 0%); b: 10 -> 10 -> 12 (0%, +20%)
    df = _items([
        ("2026-01-05", "a", 2.0, 1), ("2026-02-05", "a", 2.2, 1), ("2026-03-05", "a", 2.2, 1),
        ("2026-01-05", "b", 10.0, 1), ("2026-02-05", "b", 10.0, 1), ("2026-03-05", "b", 12.0, 1),
    ])
    w = expenditure_weights(df)
    wa, wb = w["a"], w["b"]
    assert wa + wb == pytest.approx(1)
    idx = personal_index(df)
    i1 = 100 * (wa * 1.1 + wb * 1.0)
    i2 = i1 * (wa * 1.0 + wb * 1.2)
    assert idx["index"].tolist() == pytest.approx([100, i1, i2])
    assert idx["coverage"].iloc[1:].tolist() == pytest.approx([1, 1])


def test_missing_month_is_carried_forward():
    df = _items([("2026-01-05", "a", 2.0, 1), ("2026-03-05", "a", 2.4, 1)])
    idx = personal_index(df)
    assert list(idx.index.astype(str)) == ["2026-01", "2026-02", "2026-03"]
    assert idx["index"].tolist() == pytest.approx([100, 100, 120])


def test_carry_forward_limit():
    df = _items([("2026-01-05", "a", 2.0, 1), ("2026-06-05", "a", 4.0, 1)])
    idx = personal_index(df, max_carry=2)
    # after 2 imputed months the product drops out, so no link captures the jump
    assert idx["index"].iloc[-1] == pytest.approx(100)
    assert idx["coverage"].iloc[3] == 0


def test_identical_prices_give_flat_index():
    df = _items([(f"2026-{m:02d}-10", p, 5.0, 1) for m in range(1, 13) for p in "abc"])
    idx = personal_index(df)
    assert idx["index"].tolist() == pytest.approx([100] * 12)
    assert idx["yoy_pct"].isna().all()  # needs 13 months


def test_empty():
    assert chain_index(pd.DataFrame(), pd.Series(dtype=float)).empty


def test_rebase_and_summary():
    periods = pd.period_range("2026-01", periods=3, freq="M")
    official = pd.Series([98.0, 99.0, 100.94], index=periods)
    assert rebase(official, periods[0]).iloc[-1] == pytest.approx(103.0)
    personal = pd.DataFrame({"index": [100, 101, 105]}, index=periods)
    s = summary(personal, official)
    assert s["official_change_pct"] == pytest.approx(3.0)
    assert s["personal_change_common_pct"] == pytest.approx(5.0)


def test_store_mix_shift_is_not_inflation():
    # same prices in each store every month; only where the user shops changes
    rows = [("2026-01-05", "a", 3.0, 1, "Lidl"), ("2026-01-06", "a", 4.0, 1, "Zabka"),
            ("2026-02-05", "a", 4.0, 1, "Zabka"), ("2026-02-06", "a", 4.0, 1, "Zabka"),
            ("2026-02-07", "a", 3.0, 1, "Lidl")]
    df = pd.DataFrame(rows, columns=["purchase_date", "product_id", "paid", "base_qty", "store"])
    df["purchase_date"] = pd.to_datetime(df["purchase_date"])
    assert personal_index(df)["index"].tolist() == pytest.approx([100, 100])
    # pooled across stores the average price rises: that's the bias the default avoids
    assert personal_index(df, by_store=False)["index"].iloc[-1] > 100
