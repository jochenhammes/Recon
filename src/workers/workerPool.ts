import type { ReconParams } from "../recon/volume";
import { sliceSinogramRows, type Sinogram } from "../recon/sinogram";
import type { ReconstructRequestMessage, WorkerResponseMessage } from "./types";

import { withLang } from "../i18n/lang";
import { t } from "../i18n";
export interface ReconstructedVolumeData {
  data: Float32Array;
  rows: number;
  cols: number;
}

const MAX_WORKERS = 8;

function makeWorker(): Worker {
  return withLang(new Worker(new URL("./reconstruction.worker.ts", import.meta.url), { type: "module" }));
}

/**
 * Reconstructs the full volume by splitting axial slices across a small pool of workers.
 * Resolves with a flat [rows, cols, cols] Float32Array volume (slice-major).
 */
export function reconstructVolume(
  sino: Sinogram,
  params: ReconParams,
  onProgress?: (fractionDone: number) => void,
  signal?: AbortSignal,
): Promise<ReconstructedVolumeData> {
  const { rows, cols } = sino;
  const concurrency = Math.max(1, Math.min(MAX_WORKERS, navigator.hardwareConcurrency || 4, rows));
  const chunkSize = Math.ceil(rows / concurrency);
  const chunks: { zStart: number; zEnd: number }[] = [];
  for (let z = 0; z < rows; z += chunkSize) {
    chunks.push({ zStart: z, zEnd: Math.min(z + chunkSize, rows) });
  }

  return new Promise((resolve, reject) => {
    const volume = new Float32Array(rows * cols * cols);
    const sliceSize = cols * cols;
    const doneSlicesByChunk = new Array(chunks.length).fill(0);
    const totalSlicesByChunk = chunks.map((c) => c.zEnd - c.zStart);
    let completedChunks = 0;
    const workers: Worker[] = [];

    const cleanup = () => {
      for (const w of workers) w.terminate();
    };

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal.addEventListener("abort", () => {
        cleanup();
        reject(new DOMException("Aborted", "AbortError"));
      });
    }

    const reportProgress = () => {
      if (!onProgress) return;
      const totalDone = doneSlicesByChunk.reduce((a, b) => a + b, 0);
      onProgress(totalDone / rows);
    };

    chunks.forEach((chunk, chunkIndex) => {
      const worker = makeWorker();
      workers.push(worker);
      const chunkSino = sliceSinogramRows(sino, chunk.zStart, chunk.zEnd);

      worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
        const msg = event.data;
        if (msg.type === "progress") {
          doneSlicesByChunk[chunkIndex] = msg.doneSlices;
          reportProgress();
        } else if (msg.type === "result") {
          volume.set(msg.data, chunk.zStart * sliceSize);
          doneSlicesByChunk[chunkIndex] = totalSlicesByChunk[chunkIndex];
          reportProgress();
          worker.terminate();
          completedChunks++;
          if (completedChunks === chunks.length) {
            resolve({ data: volume, rows, cols });
          }
        } else if (msg.type === "error") {
          cleanup();
          reject(new Error(msg.message));
        }
      };
      worker.onerror = (ev) => {
        cleanup();
        reject(new Error(t("Worker-Fehler: {message}", { message: ev.message })));
      };

      const request: ReconstructRequestMessage = { type: "reconstruct", sino: chunkSino, zOffset: chunk.zStart, params };
      worker.postMessage(request, [chunkSino.data.buffer, chunkSino.anglesDeg.buffer]);
    });
  });
}

/**
 * Chang correction factors for a body mask (slice-major, `nz` slices of `n × n`), slices split across workers.
 * Reports the fraction of finished chunks.
 */
export function changFactorsParallel(
  mask: Uint8Array,
  n: number,
  nz: number,
  pixelCm: number,
  mu: number,
  numDirections: number,
  onProgress?: (fractionDone: number) => void,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const concurrency = Math.max(1, Math.min(MAX_WORKERS, navigator.hardwareConcurrency || 4, nz));
  const chunkSize = Math.ceil(nz / concurrency);
  const plane = n * n;
  return new Promise((resolve, reject) => {
    const out = new Float32Array(plane * nz);
    const workers: Worker[] = [];
    const cleanup = () => workers.forEach((w) => w.terminate());
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    });
    let done = 0, total = 0;
    for (let z = 0; z < nz; z += chunkSize) {
      const z1 = Math.min(nz, z + chunkSize);
      total++;
      const worker = withLang(new Worker(new URL("./attenuation.worker.ts", import.meta.url), { type: "module" }));
      workers.push(worker);
      worker.onmessage = (ev: MessageEvent<{ type: "result"; factors: Float32Array } | { type: "error"; message: string }>) => {
        const msg = ev.data;
        if (msg.type === "error") {
          cleanup();
          reject(new Error(msg.message));
          return;
        }
        out.set(msg.factors, z * plane);
        worker.terminate();
        done++;
        onProgress?.(done / total);
        if (done === total) resolve(out);
      };
      worker.onerror = (ev) => {
        cleanup();
        reject(new Error(t("Worker-Fehler: {message}", { message: ev.message })));
      };
      const slab = mask.slice(z * plane, z1 * plane);
      worker.postMessage({ mask: slab, n, nz: z1 - z, pixelCm, mu, numDirections }, [slab.buffer]);
    }
  });
}
