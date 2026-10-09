# Third-party components

Direct dependencies and downloaded files used by this repository. Licenses were verified from
installed package metadata (`importlib.metadata`, License-Expression / License fields) and, for
GitHub-hosted files, from the upstream repository's LICENSE via the GitHub API (2026-10-09).

| source | name | license type | license link |
|---|---|---|---|
| https://pypi.org/project/streamlit/ | streamlit 1.65.0 | Apache-2.0 | https://github.com/streamlit/streamlit/blob/develop/LICENSE |
| https://pypi.org/project/pandas/ | pandas 3.0.6 | BSD-3-Clause | https://github.com/pandas-dev/pandas/blob/main/LICENSE |
| https://pypi.org/project/plotly/ | plotly 7.1.0 | MIT | https://github.com/plotly/plotly.py/blob/main/LICENSE.txt |
| https://pypi.org/project/pytesseract/ | pytesseract 0.3.13 | Apache-2.0 | https://github.com/madmaze/pytesseract/blob/master/LICENSE |
| https://pypi.org/project/pillow/ | pillow 12.3.0 | MIT-CMU | https://github.com/python-pillow/Pillow/blob/main/LICENSE |
| https://pypi.org/project/RapidFuzz/ | rapidfuzz 3.14.6 | MIT | https://github.com/rapidfuzz/RapidFuzz/blob/main/LICENSE |
| https://pypi.org/project/PyYAML/ | pyyaml 6.0.3 | MIT | https://github.com/yaml/pyyaml/blob/main/LICENSE |
| https://pypi.org/project/anthropic/ | anthropic 1.13.0 | MIT | https://github.com/anthropics/anthropic-sdk-python/blob/main/LICENSE |
| https://pypi.org/project/pytest/ | pytest 9.1.1 (dev only) | MIT | https://github.com/pytest-dev/pytest/blob/main/LICENSE |
| https://pypi.org/project/uv-build/ | uv_build (build backend only) | MIT OR Apache-2.0 | https://github.com/astral-sh/uv/blob/main/LICENSE-MIT |
| https://github.com/tesseract-ocr/tessdata_fast | pol.traineddata, eng.traineddata, osd.traineddata (downloaded by scripts/fetch_tessdata.sh, not committed); the PWA serves pol.traineddata from commit 923915d4ced2a7235221788285785a29c4a42d4a, SHA-256 c4476cdb…ef79b2, gzipped into pwa/public/tesseract/lang/ by pwa/scripts/setup-ocr-assets.mjs, not committed | Apache-2.0 | https://github.com/tesseract-ocr/tessdata_fast/blob/main/LICENSE |
| https://github.com/tesseract-ocr/tesseract | tesseract 5 OCR engine (system binary, invoked, not bundled) | Apache-2.0 | https://github.com/tesseract-ocr/tesseract/blob/main/LICENSE |
| https://dejavu-fonts.github.io/ | DejaVu Sans Mono (system font, used at runtime to render synthetic sample images, not bundled) | Bitstream-Vera | https://dejavu-fonts.github.io/License.html |
| https://www.npmjs.com/package/tesseract.js | tesseract.js 7.0.0 (PWA runtime dependency; dist/worker.min.js copied to pwa/public/tesseract/) | Apache-2.0 | https://github.com/naptha/tesseract.js/blob/master/LICENSE.md |
| https://www.npmjs.com/package/tesseract.js-core | tesseract.js-core 7.0.0 (PWA, transitive via tesseract.js; tesseract-core-*-lstm.wasm.js copied to pwa/public/tesseract/core/) | Apache-2.0 | https://github.com/naptha/tesseract.js-core/blob/master/LICENSE |
| https://www.npmjs.com/package/vite | vite 7.3.6 (PWA build tool, dev only) | MIT | https://github.com/vitejs/vite/blob/main/LICENSE.md |
| https://www.npmjs.com/package/typescript | typescript 5.9.3 (PWA, dev only) | Apache-2.0 | https://github.com/microsoft/TypeScript/blob/main/LICENSE.txt |
| https://www.npmjs.com/package/vitest | vitest 4.1.11 (PWA tests, dev only) | MIT | https://github.com/vitest-dev/vitest/blob/main/LICENSE.md |
| https://www.npmjs.com/package/yaml | yaml 2.9.1 (PWA build script: catalog.yaml to JSON, dev only) | ISC | https://github.com/eemeli/yaml/blob/main/LICENSE |
| https://www.npmjs.com/package/fake-indexeddb | fake-indexeddb 6.2.5 (PWA storage tests, dev only) | Apache-2.0 | https://github.com/dumbmatter/fakeIndexedDB/blob/master/LICENSE |
| https://github.com/actions/checkout | actions/checkout v7.0.1 (GitHub Actions, CI and Pages workflows; pinned to commit 3d3c42e5aac5ba805825da76410c181273ba90b1) | MIT | https://github.com/actions/checkout/blob/main/LICENSE |
| https://github.com/actions/setup-node | actions/setup-node v7.0.0 (GitHub Actions; pinned to commit 820762786026740c76f36085b0efc47a31fe5020) | MIT | https://github.com/actions/setup-node/blob/main/LICENSE |
| https://github.com/actions/configure-pages | actions/configure-pages v6.0.0 (GitHub Actions, Pages workflow; pinned to commit 45bfe0192ca1faeb007ade9deae92b16b8254a0d) | MIT | https://github.com/actions/configure-pages/blob/main/LICENSE |
| https://github.com/actions/upload-pages-artifact | actions/upload-pages-artifact v5.0.0 (GitHub Actions, Pages workflow; pinned to commit fc324d3547104276b827a68afc52ff2a11cc49c9) | MIT | https://github.com/actions/upload-pages-artifact/blob/main/LICENSE |
| https://github.com/actions/deploy-pages | actions/deploy-pages v5.0.1 (GitHub Actions, Pages workflow; pinned to commit 368f82528645a54fb793d4d04e342629a3f51346) | MIT | https://github.com/actions/deploy-pages/blob/main/LICENSE |
| https://github.com/astral-sh/setup-uv | astral-sh/setup-uv v10.2.0 (GitHub Actions, CI Python job; pinned to commit c18668ad3cf93ea998bef934396af7bb5c839dc7) | MIT | https://github.com/astral-sh/setup-uv/blob/main/LICENSE |
| https://github.com/rapidfuzz/RapidFuzz | rapidfuzz `fuzz.WRatio` / `process.extractOne` algorithm, reimplemented in TypeScript in pwa/src/core/fuzz.ts (no code vendored; results checked against rapidfuzz in parity tests) | MIT | https://github.com/rapidfuzz/RapidFuzz/blob/main/LICENSE |

## Notes

- No copyleft (GPL/AGPL/LGPL/SSPL/MPL/EPL/CDDL) component is a direct dependency.
- Transitive dependency to be aware of: `certifi` (MPL-2.0) is pulled in indirectly by
  `requests` (via streamlit) and `httpx2` (via anthropic). It is used unmodified through its public
  interface; this repository does not vendor or modify it.
- Data sources (not code): Eurostat HICP (see README, "Data sources & reuse").
- GitHub Actions (CI and the Pages deployment, `.github/workflows/`): licenses read from each
  repository's LICENSE via the GitHub API on 2026-10-10. Every action is pinned to the commit of a
  release published at least two weeks earlier (newest: setup-uv v10.2.0, 2026-09-21).
- The PWA's receipt detection, perspective warp, onboarding illustrations and icons are written
  for this repository (no third-party code or assets).
- PWA (`pwa/`, npm): versions pinned exactly and resolved with `npm install --before=2026-09-25`
  (all releases at least two weeks old at the time of adding). Licenses were read from each
  installed `package.json`. A scan of all 58 installed packages (direct and transitive,
  `pwa/node_modules`) on 2026-10-10 found MIT 46, Apache-2.0 7, ISC 3, BSD-3-Clause 1,
  BSD-2-Clause 1 and no copyleft license. Vite 8 is deliberately not used because it depends on
  `lightningcss` (MPL-2.0); Vite 7 lists it only as an optional peer dependency, which is not
  installed.
- Runtime code shipped by the PWA from tesseract.js: `worker.min.js` bundles bmp-js (MIT),
  idb-keyval (Apache-2.0), is-url (MIT), wasm-feature-detect (Apache-2.0), zlibjs (MIT),
  regenerator-runtime (MIT), buffer/ieee754 (MIT/BSD-3-Clause); see
  `node_modules/tesseract.js/dist/worker.min.js.LICENSE.txt`.
- The tesseract.js-core WASM files compile in, besides Tesseract (Apache-2.0): Leptonica
  (BSD-2-Clause text; GitHub reports NOASSERTION), libjpeg (IJG), giflib (MIT), libpng (Libpng),
  libtiff (libtiff), libwebp (BSD-3-Clause), zlib (Zlib) and openlibm (MIT/BSD/ISC; its LGPL test
  files are not part of the library). All permissive; used unmodified as distributed on npm.
- PWA icons (`pwa/public/icons/`) are drawn by `pwa/scripts/make_icons.py`; no third-party artwork.
