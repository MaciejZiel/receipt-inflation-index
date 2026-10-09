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
| https://github.com/tesseract-ocr/tessdata_fast | pol.traineddata, eng.traineddata, osd.traineddata (downloaded by scripts/fetch_tessdata.sh, not committed) | Apache-2.0 | https://github.com/tesseract-ocr/tessdata_fast/blob/main/LICENSE |
| https://github.com/tesseract-ocr/tesseract | tesseract 5 OCR engine (system binary, invoked, not bundled) | Apache-2.0 | https://github.com/tesseract-ocr/tesseract/blob/main/LICENSE |
| https://dejavu-fonts.github.io/ | DejaVu Sans Mono (system font, used at runtime to render synthetic sample images, not bundled) | Bitstream-Vera | https://dejavu-fonts.github.io/License.html |

## Notes

- No copyleft (GPL/AGPL/LGPL/SSPL/MPL/EPL/CDDL) component is a direct dependency.
- Transitive dependency to be aware of: `certifi` (MPL-2.0) is pulled in indirectly by
  `requests` (via streamlit) and `httpx2` (via anthropic). It is used unmodified through its public
  interface; this repository does not vendor or modify it.
- Data sources (not code): Eurostat HICP (see README, "Data sources & reuse").
