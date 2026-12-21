"""Personal inflation index.

Method (documented in README):

1. Elementary items are (canonical product, store) pairs – like-for-like price comparison,
   as statistical offices do with outlets, so a month with more convenience-store shopping
   does not show up as "inflation". Monthly unit price per item = sum(paid) / sum(base qty).
2. Missing months are imputed by carrying the last observed price forward for at most
   ``max_carry`` months (standard "carry-forward" imputation); products enter the index
   from their first observation.
3. Weights w_i = the user's own expenditure share of item i over the whole window
   (a fixed personal basket).
4. Chain-linked Laspeyres-type index: I_0 = 100,
   I_t = I_{t-1} * sum_i w_i (p_i,t / p_i,t-1) / sum_i w_i  over products priced in t and t-1.
   ``coverage`` reports the weight share actually used in each link.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


def _with_key(items: pd.DataFrame, by_store: bool) -> pd.DataFrame:
    df = items.dropna(subset=["product_id", "base_qty"])
    df = df[df["base_qty"] > 0]
    if by_store and "store" in df.columns:
        key = df["product_id"] + "@" + df["store"].fillna("?").astype(str)
    else:
        key = df["product_id"]
    return df.assign(key=key)


def monthly_prices(items: pd.DataFrame, by_store: bool = True) -> pd.DataFrame:
    """Wide frame: index = month (Period[M]), columns = item key, values = price per base unit."""
    df = _with_key(items, by_store)
    if df.empty:
        return pd.DataFrame()
    df = df.assign(month=df["purchase_date"].dt.to_period("M"))
    g = df.groupby(["month", "key"]).agg(paid=("paid", "sum"), qty=("base_qty", "sum"))
    prices = (g["paid"] / g["qty"]).unstack("key").sort_index()
    # A month where the item was only got for free is not a price observation; treat it as missing
    # so it is carried forward instead of turning the price relative into 0.
    prices = prices.where(prices > 0)
    full = pd.period_range(prices.index.min(), prices.index.max(), freq="M")
    return prices.reindex(full)


def expenditure_weights(items: pd.DataFrame, by_store: bool = False) -> pd.Series:
    """Expenditure share per product (or per product@store item when by_store=True)."""
    df = _with_key(items, by_store)
    spend = df.groupby("key")["paid"].sum()
    spend = spend[spend > 0]
    return spend / spend.sum() if len(spend) else spend


def chain_index(prices: pd.DataFrame, weights: pd.Series, max_carry: int = 2) -> pd.DataFrame:
    if prices.empty:
        return pd.DataFrame(columns=["index", "coverage", "n_products"])
    p = prices.ffill(limit=max_carry)
    w = weights.reindex(p.columns).fillna(0.0)
    values, coverage, n = [100.0], [np.nan], [int(p.iloc[0].notna().sum())]
    for t in range(1, len(p)):
        prev, cur = p.iloc[t - 1], p.iloc[t]
        ok = prev.notna() & cur.notna() & (prev > 0) & (w > 0)
        wsum = w[ok].sum()
        if wsum == 0:
            link = 1.0
        else:
            link = float((w[ok] * (cur[ok] / prev[ok])).sum() / wsum)
        values.append(values[-1] * link)
        coverage.append(float(wsum))
        n.append(int(ok.sum()))
    out = pd.DataFrame({"index": values, "coverage": coverage, "n_products": n}, index=p.index)
    out["mom_pct"] = out["index"].pct_change() * 100
    out["yoy_pct"] = (out["index"] / out["index"].shift(12) - 1) * 100
    return out


def personal_index(items: pd.DataFrame, max_carry: int = 2, by_store: bool = True) -> pd.DataFrame:
    return chain_index(monthly_prices(items, by_store), expenditure_weights(items, by_store), max_carry=max_carry)


def category_indices(items: pd.DataFrame, product_to_group: dict[str, str]) -> pd.DataFrame:
    """One chain index per COICOP subgroup (columns), same method as the headline index."""
    out = {}
    df = items.assign(group=items["product_id"].map(product_to_group))
    for group, sub in df.dropna(subset=["group"]).groupby("group"):
        idx = personal_index(sub)
        if not idx.empty:
            out[group] = idx["index"]
    return pd.DataFrame(out)


def rebase(series: pd.Series, base) -> pd.Series:
    """Rebase an index series so that ``series[base] == 100``."""
    if base not in series.index or pd.isna(series.loc[base]):
        raise KeyError(f"base period {base} not in series")
    return series / series.loc[base] * 100


def summary(personal: pd.DataFrame, official: pd.Series | None) -> dict:
    """Cumulative change over the common window (personal vs official, rebased)."""
    res: dict = {}
    if personal.empty:
        return res
    res["start"], res["end"] = personal.index[0], personal.index[-1]
    res["personal_change_pct"] = personal["index"].iloc[-1] - 100
    if official is not None and len(official):
        common = personal.index.intersection(official.index)
        if len(common) >= 2:
            off = rebase(official.loc[common], common[0])
            pers = rebase(personal.loc[common, "index"], common[0])
            res["common_start"], res["common_end"] = common[0], common[-1]
            res["official_change_pct"] = float(off.iloc[-1] - 100)
            res["personal_change_common_pct"] = float(pers.iloc[-1] - 100)
    return res
