/**
 * OCR with tesseract.js running in a Web Worker. Every runtime file (worker script, WASM core,
 * Polish model) is served by this app from ./tesseract/ (copied by scripts/setup-ocr-assets.mjs)
 * and precached by the service worker, so no request ever leaves the device.
 */
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';

export interface OcrProgress {
  /** Polish status text for the UI */
  label: string;
  /** 0..1 */
  progress: number;
}

type Listener = (p: OcrProgress) => void;

const STATUS_PL: Record<string, string> = {
  'loading tesseract core': 'Ładowanie silnika OCR',
  'initializing tesseract': 'Uruchamianie silnika OCR',
  'initialized tesseract': 'Silnik OCR gotowy',
  'loading language traineddata': 'Ładowanie modelu języka polskiego',
  'loaded language traineddata': 'Model języka polskiego gotowy',
  'initializing api': 'Przygotowanie rozpoznawania',
  'initialized api': 'Przygotowanie rozpoznawania',
  'recognizing text': 'Rozpoznawanie tekstu',
};

let listener: Listener | null = null;
let workerPromise: Promise<Worker> | null = null;

function assetUrl(path: string): string {
  return new URL(`tesseract/${path}`, document.baseURI).href;
}

function getWorker(): Promise<Worker> {
  workerPromise ??= (async () => {
    const worker = await createWorker('pol', OEM.LSTM_ONLY, {
      workerPath: assetUrl('worker.min.js'),
      corePath: assetUrl('core/'),
      langPath: assetUrl('lang'),
      gzip: true,
      // the service worker already caches the model; no second copy in IndexedDB
      cacheMethod: 'none',
      workerBlobURL: false,
      logger: (m) => listener?.({ label: STATUS_PL[m.status] ?? m.status, progress: m.progress ?? 0 }),
      errorHandler: (e) => console.warn('tesseract worker:', e),
    });
    // same settings as the Python extractor: --psm 6 -c preserve_interword_spaces=1
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' });
    return worker;
  })();
  workerPromise.catch(() => {
    workerPromise = null;
  });
  return workerPromise;
}

/** Start loading the engine early (e.g. when the scan screen opens). */
export function warmUp(): void {
  void getWorker().catch(() => undefined);
}

export async function recognize(image: HTMLCanvasElement | Blob, onProgress?: Listener): Promise<{ text: string; confidence: number }> {
  listener = onProgress ?? null;
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(image);
    return { text: data.text, confidence: data.confidence };
  } finally {
    listener = null;
  }
}
