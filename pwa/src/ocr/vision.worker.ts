/// <reference lib="webworker" />
/** Web Worker for the CPU-heavy image steps: receipt detection and perspective warp. */
import { detectReceipt } from './detect';
import { warpGray } from './geometry';
import type { VisionRequest, VisionResponse } from './vision';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<VisionRequest>) => {
  const req = e.data;
  try {
    let res: VisionResponse;
    if (req.type === 'detect') {
      res = { id: req.id, type: 'detect', detection: detectReceipt(req.gray, req.w, req.h) };
      ctx.postMessage(res);
    } else {
      const gray = warpGray(req.gray, req.w, req.h, req.quad, req.ow, req.oh);
      res = { id: req.id, type: 'warp', gray };
      ctx.postMessage(res, [gray.buffer]);
    }
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: (err as Error).message } satisfies VisionResponse);
  }
};
