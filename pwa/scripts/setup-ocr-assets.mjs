// Copy/download the OCR runtime into public/tesseract/ so the app never touches a CDN.
//
//   public/tesseract/worker.min.js                   <- node_modules/tesseract.js/dist (Apache-2.0)
//   public/tesseract/core/tesseract-core-*-lstm.wasm.js <- node_modules/tesseract.js-core (Apache-2.0)
//   public/tesseract/lang/pol.traineddata.gz         <- tesseract-ocr/tessdata_fast @ pinned commit (Apache-2.0)
//
// Every file is verified against a pinned SHA-256 before it is used. If the repository root
// already has ../.tessdata/pol.traineddata with the same checksum (scripts/fetch_tessdata.sh),
// it is reused instead of downloading.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const pwa = join(here, '..');
const nm = join(pwa, 'node_modules');
const dest = join(pwa, 'public', 'tesseract');

const TESSDATA_COMMIT = '923915d4ced2a7235221788285785a29c4a42d4a';
const POL_URL = `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${TESSDATA_COMMIT}/pol.traineddata`;

const FILES = [
  { src: 'tesseract.js/dist/worker.min.js', out: 'worker.min.js',
    sha256: '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d' },
  { src: 'tesseract.js-core/tesseract-core-lstm.wasm.js', out: 'core/tesseract-core-lstm.wasm.js',
    sha256: 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680' },
  { src: 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js', out: 'core/tesseract-core-simd-lstm.wasm.js',
    sha256: 'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38' },
  { src: 'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', out: 'core/tesseract-core-relaxedsimd-lstm.wasm.js',
    sha256: '861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3' },
];
const POL_SHA256 = 'c4476cdbc0e33d898d32345122b7be1cbf85ace15f920f06c7714756e1ef79b2';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function verify(buf, expected, label) {
  const got = sha256(buf);
  if (got !== expected) {
    throw new Error(`checksum mismatch for ${label}: expected ${expected}, got ${got}. ` +
      'If you upgraded tesseract.js, update the pinned checksums in scripts/setup-ocr-assets.mjs ' +
      'and the entries in ../3rdparty_licenses.md.');
  }
}

function write(rel, buf) {
  const p = join(dest, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, buf);
}

for (const f of FILES) {
  const buf = readFileSync(join(nm, f.src));
  verify(buf, f.sha256, f.src);
  write(f.out, buf);
  console.log(`ok  ${f.out}  (${(buf.length / 1e6).toFixed(1)} MB)`);
}

const polOut = join(dest, 'lang', 'pol.traineddata.gz');
const manifestPath = join(dest, 'manifest.json');
let polSource = 'existing';
if (!existsSync(polOut) || !existsSync(manifestPath) ||
    JSON.parse(readFileSync(manifestPath, 'utf8')).pol_sha256 !== POL_SHA256) {
  let pol;
  const local = join(pwa, '..', '.tessdata', 'pol.traineddata');
  if (existsSync(local) && sha256(readFileSync(local)) === POL_SHA256) {
    pol = readFileSync(local);
    polSource = local;
  } else {
    console.log(`downloading ${POL_URL}`);
    const res = await fetch(POL_URL);
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    pol = Buffer.from(await res.arrayBuffer());
    polSource = POL_URL;
  }
  verify(pol, POL_SHA256, 'pol.traineddata');
  write('lang/pol.traineddata.gz', gzipSync(pol, { level: 9 }));
}
console.log(`ok  lang/pol.traineddata.gz  (source: ${polSource})`);

writeFileSync(manifestPath, JSON.stringify({
  note: 'OCR runtime assets, copied by scripts/setup-ocr-assets.mjs. Licenses: see ../3rdparty_licenses.md',
  tessdata_fast_commit: TESSDATA_COMMIT,
  pol_sha256: POL_SHA256,
  files: Object.fromEntries(FILES.map((f) => [f.out, f.sha256])),
}, null, 2));
