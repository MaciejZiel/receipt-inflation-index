# Receipt Inflation Index

**Your personal food inflation, computed from photos of Polish shopping receipts and compared with
official HICP food inflation for Poland.**

Photograph a Biedronka / Lidl / Żabka receipt. The app reads it with OCR, turns each line into a
structured item (name, quantity, unit price, total, discount, VAT letter), maps names that differ
by store (`MLEKO UHT 3,2% 1L`, `Mleko Pilos 3,2% 1l`, `ŁACIATE 3,2% 1L`) to one canonical product
(`mleko 1l`), and tracks the price per kg, litre or piece over time. From that it builds a
chain-linked price index weighted by **your own** spending and puts it next to the Eurostat HICP
series for food in Poland.

![Inflation index page](docs/screenshots/03_inflation_index.png)

| Scan & review | Price history |
|---|---|
| ![](docs/screenshots/01_scan_receipt.png) | ![](docs/screenshots/02_products_prices.png) |

> The screenshots use **synthetic demo data** (generated receipts, clearly flagged in the UI).
> The official series in them is the real Eurostat data.

## Quick start

Requirements: Python 3.12, [uv](https://docs.astral.sh/uv/), the `tesseract` 5 binary on PATH
(`apt install tesseract-ocr` / `brew install tesseract`). Polish language data does not need to be
installed system-wide.

```bash
uv sync                                   # install dependencies into .venv
./scripts/fetch_tessdata.sh               # download pol/eng/osd models into ./.tessdata (gitignored)
uv run python scripts/fetch_cpi.py        # refresh official HICP data (a cached CSV is committed)
uv run python scripts/load_demo.py        # optional: ~12 months of SYNTHETIC receipts
uv run streamlit run app.py --server.port 8511
```

Open http://localhost:8511. Other commands:

```bash
uv run pytest                                   # 65 tests: parser, normalization, index, DB, CPI parsing, mocked LLM
uv run python scripts/generate_samples.py       # re-render the 3 synthetic receipt images + ground truth
uv run python scripts/evaluate.py --stress 15   # OCR/extraction accuracy -> docs/eval_results.json
```

Optional Claude vision extractor: `export ANTHROPIC_API_KEY=...`. You can set the model with
`RII_ANTHROPIC_MODEL` (default `claude-opus-5-5`) and the effort with `RII_ANTHROPIC_EFFORT`
(default `medium`). Without a key the option stays hidden and the app works offline.

## Mobile app (on-device PWA)

**Live: <https://maciejziel.github.io/receipt-inflation-index/>** – open it in Chrome on Android and choose *Install app*.

[`pwa/`](pwa/README.md) is an installable Progressive Web App for Android phones with a Polish UI.
It runs the whole pipeline on the device: camera photo, canvas preprocessing, OCR with
tesseract.js and the Polish model in a Web Worker, receipt detection with perspective correction, an
editable review that learns from corrections, IndexedDB storage with backups, and the personal
index vs Eurostat HICP. It works offline after the first load and makes no network
requests. The parser, normalizer and index are TypeScript ports of this package. Parity tests
built from Python-generated fixtures check that they give the same results.

```bash
cd pwa && npm ci && npm test && npm run build && npm run preview   # http://localhost:5185
adb reverse tcp:5185 tcp:5185   # then open http://localhost:5185 in Chrome on the phone and install
```

## Pages

1. **Scan receipt**: upload a photo, or pick one of the bundled synthetic samples. Choose an
   extractor, then review the result in an editable table. You can fix any cell, add or delete
   rows, and change the canonical product mapping. A live check compares the sum of the items with
   the `SUMA PLN` total. Nothing is stored until you press *Save*.
2. **Products & prices**: per-product spend, first/last monthly unit price, price-history chart by
   store, and which raw names were mapped to each product (rule, fuzzy or manual).
3. **Inflation index**: your index next to HICP food (CP011), both rebased to your first month.
   Below it: spending shares by COICOP food group, and a per-group comparison (for example your
   dairy prices vs official CP0114).
4. **Method & accuracy**: methodology, data sources, and the latest evaluation results.

## Architecture

```
image ──► Extractor (pluggable) ──► Receipt{store, date, total, items[]} ──► review/edit (UI)
           ├─ TesseractExtractor: Pillow preprocessing → tesseract --psm 6, lang=pol
           │                       → parser.py (regex rules for Polish fiscal receipts)
           └─ ClaudeVisionExtractor (only if ANTHROPIC_API_KEY): image → JSON-schema
                                    structured output → Receipt
                                     │
                                     ▼
                normalize.py: rules (alias word sets, abbreviations) → rapidfuzz WRatio fallback
                units.py:     package size from name (1L, 500G, 6x0,5L, 10SZT), weighed items (0,734 kg)
                                     │
                                     ▼
                db.py (SQLite): receipts, items(+product_id, match method/score, price_per_unit)
                                     │
                                     ▼
                index.py: monthly prices per product×store → chain-linked index ◄── cpi.py (Eurostat API, CSV cache)
```

| Module | Responsibility |
|---|---|
| `src/receipt_index/parser.py` | Rule-based parser for item, discount (`Rabat`), total, date and store lines. It handles OCR noise: `x/×/*/X`, a lost `x`, `O`→`0`, `l x`→`1 x`, and stray punctuation between fields. It also checks `qty × unit price = total` and repairs the field that doesn't fit |
| `src/receipt_index/extractors.py` | `Extractor` protocol, Tesseract extractor with a project-local `--tessdata-dir` |
| `src/receipt_index/llm.py` | Claude vision extractor: Anthropic SDK, structured outputs (`output_config.format` JSON schema), server-side refusal fallback, typed error handling |
| `src/receipt_index/normalize.py` + `data/catalog.yaml` | 32-product canonical catalog with base unit, default size and ECOICOP v2 subgroup |
| `src/receipt_index/index.py` | Personal index (method below) |
| `src/receipt_index/cpi.py` | Eurostat JSON-stat 2.0 client and CSV cache. It never invents values |
| `src/receipt_index/synthetic.py` | Synthetic receipt generator and Pillow renderer (clean / photo / noisy / harsh) |
| `src/receipt_index/evaluation.py` | Item matching and field-level accuracy against ground truth |

### Index method

1. **Elementary items** are *(canonical product, store)* pairs. This is a like-for-like comparison,
   as statistical offices do with outlets, so a month with more convenience-store shopping does
   not count as inflation. There is a unit test for exactly this case.
2. **Monthly price** of an item = Σ paid / Σ quantity in base units (PLN per kg, l or piece), after
   discounts.
3. **Weights** = your expenditure share per item over the whole window (a fixed personal basket).
4. **Chain-linked Laspeyres-type index**: `I_t = I_{t-1} · Σ w_i (p_i,t / p_i,t-1) / Σ w_i` over the
   items priced in both months. A missing month is filled by carrying the last price forward for up
   to 2 months. Coverage (the share of weight used in each link) is shown in the table view.
5. Official HICP (index 2025 = 100) is **rebased** to the first month of your index, so both lines
   start at 100.

## Accuracy (measured)

Evaluated with `uv run python scripts/evaluate.py --stress 15` on **synthetic** receipts rendered
from known ground truth. These are not real photos, so read this as an upper bound.

**The 3 bundled sample images** (`data/samples/`, 24 line items, degradations clean / photo /
noisy):

| metric | value |
|---|---|
| line-item recall / precision | 100% / 100% |
| quantity, unit price, line total, discount accuracy | 100% each |
| fully correct items (all fields *and* exact name text) | 75% (name text has OCR artefacts such as `J0G.`, `lkg`, `TWAROG:`) |
| name character similarity | 98.4% |
| canonical product mapping (after OCR) | 100% |
| store / date / receipt total | 100% / 100% / 100% |

**Stress test** (15 random receipts × 4 degradation levels, 5 to 12 items each):

| degradation | item recall | fully correct items | line total acc. | product mapping | receipt total acc. |
|---|---|---|---|---|---|
| clean | 100.0% | 86.6% | 100.0% | 100.0% | 100.0% |
| photo (skew ±1.5°, blur, uneven light) | 100.0% | 88.2% | 100.0% | 100.0% | 100.0% |
| noisy (speckle, low contrast) | 96.9% | 67.7% | 100.0% | 96.9% | 93.3% |
| harsh (55% downscale, ±3° skew, strong blur) | 37.0% | 15.7% | 83.0% | 37.0% | 73.3% |

**Name normalization**: 100% on all 69 store-specific names in the generator, and 100% on 35
held-out names (including 3 non-food items that must stay unmatched). Caveat: the same author wrote
the aliases and both name sets, so expect lower numbers on real receipts. The obvious next step is
a labelled set of real receipt lines.

Tuning the parser for OCR noise raised noisy-level recall from 73% to 97%. The "harsh" level is
where Tesseract on its own fails. Use cases like that are why the Claude vision extractor exists,
but it has not been evaluated yet (no API key on the dev machine).

## Data sources & reuse

- **Official prices**: Eurostat, *HICP – ECOICOP ver.2 – indices and rates of change, monthly data*
  (dataset [`prc_hicp_minr`](https://ec.europa.eu/eurostat/databrowser/view/prc_hicp_minr/default/table)),
  geo = PL, COICOP `CP011` (Food) and subgroups `CP0111` to `CP0125`. The units used are the index
  (2025 = 100), the annual rate and the monthly rate. It is fetched through the Eurostat Statistics
  API (`https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr`).
  The HICP for Poland is compiled by **GUS (Statistics Poland)** and published by Eurostat.
  Reuse: © European Union, Eurostat. Eurostat data may be reused free of charge with
  acknowledgement of the source, under the
  [Eurostat copyright notice](https://ec.europa.eu/eurostat/about-us/policies/copyright)
  (Commission Decision 2011/833/EU on the reuse of Commission documents). Check the notice
  before republishing the data.
  The cache in `data/cpi/` was fetched on 2026-10-09 (Eurostat update 2026-10-02). For Poland it
  covers up to **2026-08**.
- **Why not the GUS national CPI directly?** The GUS BDL API
  (`bdl.stat.gov.pl/api/v1`) mostly serves annual and regional data. A variable search for monthly
  CPI ("wskaźnik cen towarów i usług konsumpcyjnych") returned no results, and the monthly CPI
  tables on stat.gov.pl have no stable machine-readable API. HICP differs from the national CPI in
  weights and coverage, but it is the harmonised monthly series that can be read reliably through
  an API. If a fetch fails, the UI says so and shows no official line. Values are never invented.
- **Demo data is SYNTHETIC.** Generated receipts are flagged with `is_synthetic=1` in the DB, show a
  banner in the UI, and carry a "SYNTHETIC RECEIPT – DEMO ONLY" header on the rendered images.
  Their price trends are arbitrary generator parameters. The gap between the synthetic personal
  index and HICP in the screenshots means nothing about real prices.

## Limitations

- OCR has only been tested on synthetic renders. Real thermal-paper photos (curl, fading, shadows,
  very low resolution) will be worse. Two examples: there is no perspective correction or
  deskewing, and `--psm 6` assumes one text block.
- The parser covers the common Polish receipt layout (one item per line). These are not handled
  yet: two-line items (name on one line, `qty x price` on the next), returns (`STORNO`), deposits
  (`kaucja`), and multi-buy promotions spread over several lines.
- The catalog is small (32 products). Anything else is stored but "untracked" and does not enter
  the index.
- Weights are a fixed basket over the whole window, so new products only enter from their first
  observation. Chain drift is possible with noisy monthly prices. There is no quality adjustment
  and no shrinkflation detection beyond what the package size in the name captures.
- The Claude extractor is unit-tested with a mocked client only. Its accuracy is not measured.
- Single-user, local SQLite, no authentication.

## Next steps

1. Collect 30 to 50 real receipts (anonymised) with hand-labelled ground truth, and report OCR vs
   Claude vs hybrid accuracy and cost per receipt on that set.
2. Hybrid extraction: send to Claude only the receipts where the `SUMA` check fails or OCR
   confidence is low.
3. Image preprocessing in the Python pipeline: the PWA already detects and crops the receipt and
   corrects perspective (`pwa/src/ocr/detect.ts`); port that and dewarping of curled paper.
4. Grow the catalog to about 150 products (the PWA already learns aliases from user corrections).
5. Shrinkflation detector: same product, smaller package, same price.
6. Show what drives the gap between the personal and official index (contribution of each group
   to the difference).

## Repository layout

```
app.py                      Streamlit UI (port 8511)
src/receipt_index/          library code (see Architecture)
data/catalog.yaml           canonical products + COICOP mapping
data/cpi/                   cached Eurostat CSV + metadata
data/samples/               3 synthetic receipt PNGs + ground-truth JSON
scripts/                    fetch_tessdata.sh, fetch_cpi.py, load_demo.py, generate_samples.py, evaluate.py
tests/                      pytest suite
.github/workflows/          CI (PWA tests + build, pytest) and the GitHub Pages deployment of pwa/
pwa/                        on-device PWA (TypeScript port, tesseract.js OCR, IndexedDB) – see pwa/README.md
docs/screenshots/           UI screenshots; docs/eval_results.json – latest evaluation
3rdparty_licenses.md        third-party components and licenses
```
