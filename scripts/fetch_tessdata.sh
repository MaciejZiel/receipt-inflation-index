#!/usr/bin/env bash
# Download Polish (and English) Tesseract LSTM models from tesseract-ocr/tessdata_fast
# (Apache-2.0) into a project-local .tessdata/ directory. The app points
# TESSDATA_PREFIX at this directory, so no system-wide install is needed.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/.tessdata"
BASE="https://github.com/tesseract-ocr/tessdata_fast/raw/main"
mkdir -p "$DEST"
for lang in pol eng osd; do
  if [[ -s "$DEST/$lang.traineddata" ]]; then
    echo "already present: $lang.traineddata"
    continue
  fi
  echo "downloading $lang.traineddata ..."
  curl -fsSL --retry 3 -o "$DEST/$lang.traineddata.part" "$BASE/$lang.traineddata"
  mv "$DEST/$lang.traineddata.part" "$DEST/$lang.traineddata"
done
ls -l "$DEST"
