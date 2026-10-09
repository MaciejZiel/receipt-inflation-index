/**
 * Main-thread client for vision.worker.ts. Falls back to running the same pure functions on the
 * main thread if the worker cannot be started.
 */
import { detectReceipt, type Detection } from './detect';
import { warpGray, type Quad } from './geometry';

export type VisionRequest =
  | { id: number; type: 'detect'; gray: Uint8ClampedArray; w: number; h: number }
  | { id: number; type: 'warp'; gray: Uint8ClampedArray; w: number; h: number; quad: Quad; ow: number; oh: number };

export type VisionResponse =
  | { id: number; type: 'detect'; detection: Detection }
  | { id: number; type: 'warp'; gray: Uint8ClampedArray }
  | { id: number; type: 'error'; message: string };

let worker: Worker | null | undefined;
let nextId = 1;
const pending = new Map<number, { resolve: (r: VisionResponse) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<VisionResponse>) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (!p) return;
      if (e.data.type === 'error') p.reject(new Error(e.data.message));
      else p.resolve(e.data);
    };
    worker.onerror = (e) => {
      console.warn('vision worker failed, using the main thread', e.message);
      for (const p of pending.values()) p.reject(new Error(e.message || 'vision worker error'));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  } catch (e) {
    console.warn('vision worker unavailable, using the main thread', e);
    worker = null;
  }
  return worker;
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

function call(req: WithoutId<VisionRequest>, transfer: Transferable[]): Promise<VisionResponse> | null {
  const w = getWorker();
  if (!w) return null;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ ...req, id }, transfer);
  });
}

export async function detectInWorker(gray: Uint8ClampedArray, w: number, h: number): Promise<Detection> {
  try {
    const r = await call({ type: 'detect', gray, w, h }, []);
    if (r?.type === 'detect') return r.detection;
  } catch (e) {
    console.warn(e);
  }
  return detectReceipt(gray, w, h);
}

export async function warpInWorker(gray: Uint8ClampedArray, w: number, h: number, quad: Quad, ow: number, oh: number): Promise<Uint8ClampedArray> {
  try {
    const r = await call({ type: 'warp', gray, w, h, quad, ow, oh }, []);
    if (r?.type === 'warp') return r.gray;
  } catch (e) {
    console.warn(e);
  }
  return warpGray(gray, w, h, quad, ow, oh);
}
