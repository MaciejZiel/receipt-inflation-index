// Convert the repository's data files into JSON modules bundled with the PWA.
//   ../data/catalog.yaml                      -> src/generated/catalog.json
//   ../data/cpi/eurostat_prc_hicp_minr_PL.csv  -> src/generated/cpi.json
//   ../data/samples/synthetic_receipt_*.png   -> public/samples/ (SYNTHETIC try-it images)
// The YAML and CSV stay the single source of truth; src/generated/ is gitignored.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const out = join(here, '..', 'src', 'generated');
mkdirSync(out, { recursive: true });

// ------------------------------------------------------------------ catalog
const raw = parse(readFileSync(join(repo, 'data', 'catalog.yaml'), 'utf8'));
const catalog = {
  coicop_groups: raw.coicop_groups ?? {},
  products: raw.products.map((p) => ({
    id: String(p.id),
    name: String(p.name),
    unit: String(p.unit),
    coicop: String(p.coicop),
    aliases: (p.aliases ?? []).map(String),
    size: p.size ?? null,
  })),
};
writeFileSync(join(out, 'catalog.json'), JSON.stringify(catalog, null, 1));

// ------------------------------------------------------------------ official CPI (Eurostat HICP)
const csvPath = join(repo, 'data', 'cpi', 'eurostat_prc_hicp_minr_PL.csv');
const metaPath = join(repo, 'data', 'cpi', 'eurostat_prc_hicp_minr_PL.meta.json');
const lines = readFileSync(csvPath, 'utf8').trim().split(/\r?\n/);
const header = lines.shift().split(',');
const col = Object.fromEntries(header.map((h, i) => [h, i]));
const series = {};
for (const line of lines) {
  const f = line.split(',');
  const unit = f[col.unit];
  if (unit !== 'I25' && unit !== 'RCH_A') continue;
  const coicop = f[col.coicop];
  const v = Number(f[col.value]);
  if (!Number.isFinite(v)) continue;
  ((series[coicop] ??= {})[unit] ??= {})[f[col.period]] = v;
}
const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
writeFileSync(join(out, 'cpi.json'), JSON.stringify({
  source: meta.source,
  dataset: meta.dataset,
  eurostat_updated: meta.eurostat_updated,
  fetched_at: meta.fetched_at,
  series,
}));

// ------------------------------------------------------------------ synthetic sample images
const samplesOut = join(here, '..', 'public', 'samples');
mkdirSync(samplesOut, { recursive: true });
const samples = readdirSync(join(repo, 'data', 'samples')).filter((f) => /^synthetic_receipt_.*\.png$/.test(f));
for (const f of samples) copyFileSync(join(repo, 'data', 'samples', f), join(samplesOut, f));

console.log(`generated catalog.json (${catalog.products.length} products) and cpi.json (${Object.keys(series).length} COICOP codes), copied ${samples.length} sample images`);
