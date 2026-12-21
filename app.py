"""Streamlit UI: scan receipts, browse prices, compare a personal food inflation index with HICP.

Run: uv run streamlit run app.py --server.port 8511
"""

from __future__ import annotations

import json
from datetime import date

import pandas as pd
import plotly.graph_objects as go
import streamlit as st

from receipt_index import cpi, db
from receipt_index.config import ANTHROPIC_MODEL, PROJECT_ROOT, SAMPLES_DIR
from receipt_index.extractors import ExtractorUnavailable, available_extractors, get_extractor
from receipt_index.index import category_indices, expenditure_weights, personal_index, rebase, summary
from receipt_index.models import LineItem, Receipt
from receipt_index.normalize import default_catalog
from receipt_index.synthetic import load_demo

st.set_page_config(page_title="Receipt inflation index", page_icon=":material/receipt_long:", layout="wide")

# Validated categorical slots 1-3 (blue, orange, aqua) – distinct for colour-blind readers.
SERIES = ["#2a78d6", "#eb6834", "#1baf7a"]
UNMATCHED = "(not tracked)"


@st.cache_resource
def get_conn():
    return db.connect()


def catalog():
    return default_catalog()


def plot_layout(fig: go.Figure, y_title: str, height: int = 420) -> go.Figure:
    fig.update_layout(
        height=height, margin=dict(l=10, r=10, t=30, b=10), hovermode="x unified",
        paper_bgcolor="rgba(0,0,0,0)", plot_bgcolor="rgba(0,0,0,0)",
        legend=dict(orientation="h", yanchor="bottom", y=1.02, x=0),
        yaxis_title=y_title, xaxis_title=None,
    )
    fig.update_xaxes(showgrid=False)
    fig.update_yaxes(gridcolor="rgba(128,128,128,0.15)", zeroline=False)
    return fig


def items_df() -> pd.DataFrame:
    return db.items_frame(get_conn(), include_synthetic=st.session_state.get("include_synth", True))


def synthetic_banner(df: pd.DataFrame) -> None:
    if not df.empty and df["is_synthetic"].astype(bool).any():
        share = df["is_synthetic"].astype(bool).mean()
        st.warning(f"**Synthetic demo data.** {share:.0%} of these line items are generated, not real purchases, "
                   "and their price trends are arbitrary. Untick *Include synthetic demo data* in the sidebar "
                   "to see only your own receipts.")


def sidebar() -> None:
    conn = get_conn()
    n, n_synth = db.count_receipts(conn)
    st.sidebar.markdown(f"**{n}** receipts stored" + (f", {n_synth} of them synthetic" if n_synth else ""))
    st.sidebar.checkbox("Include synthetic demo data", value=True, key="include_synth")
    if st.sidebar.button("Load demo data", help="Replace the demo set with ~12 months of SYNTHETIC receipts",
                         width="stretch"):
        with st.spinner("Generating synthetic receipts…"):
            k = load_demo(conn)
        st.sidebar.success(f"Loaded {k} synthetic receipts")
    if st.sidebar.button("Remove demo data", disabled=n_synth == 0, width="stretch",
                         help="Deletes only receipts flagged synthetic; your own receipts stay"):
        st.sidebar.info(f"Removed {db.delete_synthetic(conn)} synthetic receipts")
    st.sidebar.caption("Official data: Eurostat HICP (prc_hicp_minr), Poland, compiled by GUS.")


# ------------------------------------------------------------------ page: scan

def page_scan() -> None:
    st.title("Scan a receipt")
    st.caption("Read a photo, check every line, then save. Nothing is stored until you press *Save receipt*.")

    extractors = available_extractors()
    left, right = st.columns([1, 2.6])
    with left:
        src = st.radio("Image source", ["Upload a photo", "Bundled synthetic sample"], horizontal=True)
        image_bytes, image_name = None, None
        if src == "Upload a photo":
            up = st.file_uploader("Receipt image", type=["png", "jpg", "jpeg", "webp"])
            if up:
                image_bytes, image_name = up.getvalue(), up.name
        else:
            samples = sorted(SAMPLES_DIR.glob("synthetic_receipt_*.png"))
            if samples:
                pick = st.selectbox("Sample (SYNTHETIC)", samples, format_func=lambda p: p.stem)
                image_bytes, image_name = pick.read_bytes(), pick.name
            else:
                st.info("No bundled samples found. Run `uv run python scripts/generate_samples.py` to render them.")
        ext_name = st.radio("Extractor", list(extractors), format_func=extractors.get)
        if "claude" not in extractors:
            st.caption(f"Claude vision extractor ({ANTHROPIC_MODEL}) is disabled: set `ANTHROPIC_API_KEY` "
                       "to enable it.")
        go_btn = st.button("Extract", type="primary", disabled=image_bytes is None)
        manual_btn = st.button("Enter manually instead")
        if image_bytes:
            st.image(image_bytes, caption=image_name, width="stretch")

    with right:
        if go_btn and image_bytes:
            try:
                with st.spinner("Reading receipt…"):
                    st.session_state["receipt"] = get_extractor(ext_name).extract(image_bytes)
                    st.session_state["receipt_name"] = image_name
            except ExtractorUnavailable as e:
                st.error(f"Extractor unavailable: {e}. Pick another extractor or enter the receipt manually.")
        if manual_btn:
            st.session_state["receipt"] = Receipt(extractor="manual", items=[LineItem("", 1, 0.0, 0.0)])
            st.session_state["receipt_name"] = None

        receipt: Receipt | None = st.session_state.get("receipt")
        if receipt is None:
            st.markdown("#### Nothing to review yet")
            st.caption("Upload a photo or pick a bundled sample, then press **Extract**. "
                       "The lines it finds show up here as an editable table.")
            return
        review_receipt(receipt)


def review_receipt(receipt: Receipt) -> None:
    cat = catalog()
    names = {p.id: p.name for p in cat.products}
    options = [UNMATCHED] + list(names.values())
    st.subheader("Review extracted items")
    st.caption(f"Read by `{receipt.extractor}`. Edit any cell, add or delete rows, fix the product mapping.")
    for w in receipt.warnings:
        st.warning(w)

    c1, c2, c3 = st.columns(3)
    store = c1.text_input("Store", receipt.store or "")
    pdate = c2.date_input("Purchase date", receipt.purchase_date or date.today(), format="YYYY-MM-DD")
    total = c3.number_input("Receipt total (PLN)", value=float(receipt.total or 0.0), step=0.01, format="%.2f")

    rows = []
    for it in receipt.items:
        m = cat.match(it.raw_name)
        rows.append({"raw_name": it.raw_name, "product": m.product.name if m.product else UNMATCHED,
                     "match": f"{m.method} {m.score:.0f}" if m.product else "–",
                     "quantity": it.quantity, "unit_price": it.unit_price, "total": it.total,
                     "discount": it.discount, "ptu": it.ptu or "", "weighed": it.weighed})
    edited = st.data_editor(
        pd.DataFrame(rows), num_rows="dynamic", width="stretch", key=f"editor_{id(receipt)}",
        column_config={
            "raw_name": st.column_config.TextColumn("Name on receipt", required=True, width="medium"),
            "product": st.column_config.SelectboxColumn("Canonical product", options=options, required=True),
            "match": st.column_config.TextColumn("Auto match", disabled=True,
                                                 help="rule / fuzzy + score of the automatic mapping"),
            "quantity": st.column_config.NumberColumn("Qty", min_value=0.0, format="%.3f"),
            "unit_price": st.column_config.NumberColumn("Unit price", min_value=0.0, format="%.2f"),
            "total": st.column_config.NumberColumn("Line total", min_value=0.0, format="%.2f"),
            "discount": st.column_config.NumberColumn("Discount", min_value=0.0, format="%.2f"),
            "ptu": st.column_config.TextColumn("PTU", max_chars=1),
            "weighed": st.column_config.CheckboxColumn("By weight", help="Quantity is in kg (loose goods)"),
        },
    )
    edited = edited.dropna(subset=["raw_name"])
    paid = float((edited["total"].fillna(0) - edited["discount"].fillna(0)).sum())
    diff = paid - total
    (st.success if abs(diff) < 0.011 else st.warning)(
        f"Items after discounts: **{paid:.2f} PLN**, receipt total: **{total:.2f} PLN** (difference {diff:+.2f})"
    )
    with st.expander("Raw extractor output"):
        st.code(receipt.raw_text or "(none)", language="text")

    if st.button("Save receipt", type="primary"):
        name_to_id = {v: k for k, v in names.items()}
        items, overrides = [], []
        for r in edited.to_dict("records"):
            if not str(r["raw_name"]).strip():
                continue
            it = LineItem(str(r["raw_name"]).strip(), float(r["quantity"] or 0), float(r["unit_price"] or 0),
                          float(r["total"] or 0), float(r["discount"] or 0), (r.get("ptu") or None),
                          weighed=r.get("weighed") in (True, 1))  # new rows hold None or NaN
            items.append(it)
            auto = cat.match(it.raw_name).product
            chosen = name_to_id.get(r["product"])
            if chosen == (auto.id if auto else None):
                overrides.append(None)  # keep automatic mapping (and its method/score)
            else:
                overrides.append(chosen or db.NO_PRODUCT)
        rec = Receipt(store=store or None, purchase_date=pdate, total=total, items=items,
                      extractor=receipt.extractor)
        is_synth = (st.session_state.get("receipt_name") or "").startswith("synthetic_")
        rid = db.save_receipt(get_conn(), rec, product_overrides=overrides, is_synthetic=is_synth,
                              source_name=st.session_state.get("receipt_name"))
        st.success(f"Saved receipt #{rid} with {len(items)} items" + (" (flagged synthetic)" if is_synth else ""))
        del st.session_state["receipt"]


# ------------------------------------------------------------------ page: prices

def page_prices() -> None:
    st.title("Products & price history")
    df = items_df()
    if df.empty:
        st.info("No receipts yet. Scan one, or press **Load demo data** in the sidebar to try it on synthetic data.")
        return
    synthetic_banner(df)
    cat = catalog()
    tracked = df.dropna(subset=["product_id", "price_per_unit"])
    tracked = tracked.assign(month=tracked["purchase_date"].dt.to_period("M"))

    rows = []
    for pid, g in tracked.groupby("product_id"):
        p = cat.by_id[pid]
        monthly = g.groupby("month")[["paid", "base_qty"]].sum().pipe(lambda m: m["paid"] / m["base_qty"])
        rows.append({"product": p.name, "group": cat.coicop_groups.get(p.coicop, p.coicop),
                     "unit": f"PLN/{p.unit}", "purchases": len(g), "spend_PLN": round(g["paid"].sum(), 2),
                     "first_month_price": round(monthly.iloc[0], 2), "last_month_price": round(monthly.iloc[-1], 2),
                     "change_pct": round((monthly.iloc[-1] / monthly.iloc[0] - 1) * 100, 1), "id": pid})
    summary_df = pd.DataFrame(rows).sort_values("spend_PLN", ascending=False)
    st.dataframe(summary_df.drop(columns="id"), width="stretch", hide_index=True,
                 column_config={
                     "product": st.column_config.TextColumn("Product"),
                     "group": st.column_config.TextColumn("Food group"),
                     "unit": st.column_config.TextColumn("Unit"),
                     "purchases": st.column_config.NumberColumn("Lines"),
                     "spend_PLN": st.column_config.NumberColumn("Spent (PLN)", format="%.2f"),
                     "first_month_price": st.column_config.NumberColumn("First month", format="%.2f",
                                                                        help="Average over all stores"),
                     "last_month_price": st.column_config.NumberColumn("Last month", format="%.2f",
                                                                       help="Average over all stores"),
                     "change_pct": st.column_config.NumberColumn("Change %", format="%+.1f"),
                 })

    pid = st.selectbox("Price history for", summary_df["id"], format_func=lambda i: cat.by_id[i].name)
    p = cat.by_id[pid]
    g = tracked[tracked["product_id"] == pid]
    fig = go.Figure()
    for k, (store, gs) in enumerate(sorted(g.groupby("store", dropna=False), key=lambda t: str(t[0]))):
        fig.add_scatter(x=gs["purchase_date"], y=gs["price_per_unit"], mode="markers", name=str(store),
                        marker=dict(size=8, color=SERIES[k % 3], line=dict(width=1, color="white")),
                        customdata=gs[["raw_name"]],
                        hovertemplate="%{customdata[0]}: %{y:.2f}<extra>%{fullData.name}</extra>")
    m = g.groupby("month")[["paid", "base_qty"]].sum().pipe(lambda m: m["paid"] / m["base_qty"])
    fig.add_scatter(x=m.index.to_timestamp() + pd.Timedelta(days=14), y=m.values, mode="lines",
                    name="monthly average", line=dict(width=2, color="#52514e"),
                    hovertemplate="monthly avg: %{y:.2f}<extra></extra>")
    st.plotly_chart(plot_layout(fig, f"PLN per {p.unit}"), width="stretch")
    st.caption("The grey line pools all stores, so it also moves when you shop at a pricier store. "
               "The inflation index avoids that by comparing each product in each store with itself.")

    with st.expander("How raw receipt names were mapped to this product"):
        st.dataframe(g.groupby(["raw_name", "match_method"]).size().rename("lines").reset_index(),
                     width="stretch", hide_index=True)
    untracked = df[df["product_id"].isna()]
    if len(untracked):
        with st.expander(f"Untracked lines ({len(untracked)}) – not in the catalog or amount unknown"):
            st.dataframe(untracked[["purchase_date", "store", "raw_name", "paid"]], hide_index=True)
    with st.expander("Receipts"):
        st.dataframe(db.receipts_frame(get_conn()), width="stretch", hide_index=True)


# ------------------------------------------------------------------ page: index

@st.cache_data(ttl=3600)
def load_cpi_cached():
    return cpi.load_cached()


def page_index() -> None:
    st.title("Personal food inflation vs official HICP")
    df = items_df()
    data = load_cpi_cached()
    c1, c2 = st.columns([3, 1])
    if c2.button("Refresh official data", help="Download the latest series from the Eurostat API"):
        try:
            with st.spinner("Fetching from Eurostat…"):
                data = cpi.fetch()
            load_cpi_cached.clear()
            st.success("Official data updated.")
        except Exception as e:  # never fabricate: show the failure
            st.error(f"Could not fetch official data from Eurostat: {e}")
    if data is None:
        c1.error("No official CPI data available (no cache and no successful fetch). "
                 "Run `uv run python scripts/fetch_cpi.py` or press *Refresh official data*.")
    else:
        updated = str(data.meta.get("eurostat_updated", "?"))[:10]
        fetched = str(data.meta.get("fetched_at", "?"))[:10]
        c1.caption(f"Official series: {data.meta.get('source', cpi.SOURCE_LABEL)}. "
                   f"Eurostat update {updated}, fetched {fetched}.")

    if df.empty:
        st.info("No receipts yet. Scan one, or press **Load demo data** in the sidebar to try it on synthetic data.")
        return
    synthetic_banner(df)
    idx = personal_index(df)
    if len(idx) < 2:
        st.info(f"The index needs purchases in at least two different months; so far there is only {idx.index[0]}."
                if len(idx) else "None of the stored lines is a tracked product with a known amount yet.")
        return
    official = data.series("CP011", "I25") if data else None
    s = summary(idx, official)

    lines = [f"Your food prices: **{s['personal_change_pct']:+.1f}%** from {s['start']} to {s['end']} "
             f"({len(idx)} months, {int(df['product_id'].nunique())} tracked products, weighted by your spending)."]
    if "official_change_pct" in s:
        gap = s["personal_change_common_pct"] - s["official_change_pct"]
        lines.append(f"Official HICP food for Poland from {s['common_start']} to {s['common_end']}: "
                     f"**{s['official_change_pct']:+.1f}%**, against **{s['personal_change_common_pct']:+.1f}%** "
                     f"for you over the same months, a gap of **{gap:+.1f} pp**.")
    st.markdown("  \n".join(lines))

    base = idx.index[0]
    fig = go.Figure()
    fig.add_scatter(x=idx.index.to_timestamp(), y=idx["index"], name="Personal index", mode="lines+markers",
                    line=dict(width=2, color=SERIES[0]), marker=dict(size=8),
                    hovertemplate="personal: %{y:.1f}<extra></extra>")
    off_rebased = None
    if official is not None and base in official.index:
        off = official[official.index >= base]
        off_rebased = rebase(off, base)
        fig.add_scatter(x=off_rebased.index.to_timestamp(), y=off_rebased.values, mode="lines+markers",
                        name="Official HICP food (CP011), PL", line=dict(width=2, color=SERIES[1]),
                        marker=dict(size=8), hovertemplate="official: %{y:.1f}<extra></extra>")
    elif official is not None:
        st.warning(f"Official series does not cover the base month {base}; showing personal index only.")
    fig.add_hline(y=100, line=dict(width=1, color="rgba(128,128,128,0.5)", dash="dot"))
    st.plotly_chart(plot_layout(fig, f"Index, {base} = 100"), width="stretch")
    if official is not None and len(official) and official.index.max() < idx.index.max():
        st.caption(f"Official data currently ends at {official.index.max()}; later months are not yet published.")

    with st.expander("Table view"):
        t = idx[["index", "mom_pct", "coverage", "n_products"]].copy()
        if off_rebased is not None:
            t["official_rebased"] = off_rebased
        t.index = t.index.astype(str)
        st.dataframe(t.round(2), width="stretch")

    st.subheader("Where your money goes")
    cat = catalog()
    w = expenditure_weights(df)
    groups = (w.groupby(lambda pid: cat.by_id[pid].coicop).sum() * 100).sort_values()
    wfig = go.Figure(go.Bar(x=groups.values, y=[cat.coicop_groups.get(c, c) for c in groups.index],
                            orientation="h",
                            marker=dict(color=SERIES[0], cornerradius=4),
                            text=[f"{v:.1f}%" for v in groups.values], textposition="outside",
                            hovertemplate="%{y}: %{x:.1f}% of tracked spend<extra></extra>"))
    wfig.update_layout(hovermode="closest")
    st.plotly_chart(plot_layout(wfig, None, height=380).update_xaxes(title="share of tracked spending, %"),
                    width="stretch")

    st.subheader("By food group")
    sub = category_indices(df, {p.id: p.coicop for p in cat.products})
    if not sub.empty and data is not None:
        code = st.selectbox("COICOP subgroup", list(sub.columns),
                            format_func=lambda c: f"{c} – {cat.coicop_groups.get(c, c)}")
        gfig = go.Figure()
        gfig.add_scatter(x=sub.index.to_timestamp(), y=sub[code], name="Personal",
                         line=dict(width=2, color=SERIES[0]))
        og = data.series(code, "I25")
        if base in og.index:
            og = rebase(og[og.index >= base], base)
            gfig.add_scatter(x=og.index.to_timestamp(), y=og.values, name=f"Official HICP {code}",
                             line=dict(width=2, color=SERIES[1]))
        else:
            st.caption(f"No official series for {code} at {base}.")
        st.plotly_chart(plot_layout(gfig, f"Index, {base} = 100", height=340), width="stretch")


# ------------------------------------------------------------------ page: about

def page_about() -> None:
    st.title("Method, data sources & accuracy")
    st.markdown("""
**Pipeline.** Receipt photo → Tesseract 5 (Polish LSTM model) → rule-based parser for Polish fiscal
receipt lines (`NAME  QTY xPRICE  TOTAL PTU`, `Rabat` lines, `SUMA PLN`) → manual review → canonical
product via rules + fuzzy matching (rapidfuzz) → price per kg / l / piece → SQLite.
An optional Claude vision extractor returns schema-validated JSON when `ANTHROPIC_API_KEY` is set.

**Personal index.** Monthly spend-weighted unit price per product; chain-linked Laspeyres-type index
with weights = your own expenditure shares; missing months carried forward for up to two months.

**Official data.** Eurostat HICP, dataset `prc_hicp_minr` (ECOICOP ver.2), geo = PL, COICOP `CP011`
(Food) and subgroups, index 2025 = 100, rebased to your first month. HICP for Poland is compiled by
GUS (Statistics Poland). Source: © European Union, Eurostat – free reuse with source acknowledgement
(Eurostat copyright notice, Commission Decision 2011/833/EU).
Note HICP ≠ GUS national CPI (different weights/coverage), but it is the harmonised, API-accessible
monthly series for Polish food prices.
""")
    res = PROJECT_ROOT / "docs" / "eval_results.json"
    if res.exists():
        r = json.loads(res.read_text(encoding="utf-8"))
        st.subheader("Extraction accuracy on SYNTHETIC receipt images")
        summ = {k: v for k, v in r["summary"].items() if not k.endswith("errors")}
        st.dataframe(pd.Series(summ, name="value").to_frame(), width="stretch")
        if "stress" in r:
            st.markdown("Stress test (random synthetic receipts per image degradation level):")
            st.dataframe(pd.DataFrame(r["stress"]).T, width="stretch")
        st.caption("Synthetic images are rendered from known ground truth – real phone photos of thermal "
                   "paper are harder. See README for limitations.")


sidebar()
pg = st.navigation([
    st.Page(page_scan, title="Scan receipt", icon=":material/document_scanner:", default=True),
    st.Page(page_prices, title="Products & prices", icon=":material/sell:", url_path="prices"),
    st.Page(page_index, title="Inflation index", icon=":material/show_chart:", url_path="index"),
    st.Page(page_about, title="Method & accuracy", icon=":material/menu_book:", url_path="about"),
])
pg.run()
