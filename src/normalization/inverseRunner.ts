import type { Mat4 } from "../core/transform";
import { withLang } from "../i18n/lang";
import type { TargetGrid } from "../resample/resample";
import type { InverseJob } from "../workers/inverse.worker";
import { type InverseField, type InverseOptions, inversePositions, invertNormalization } from "./inverse";
import type { Normalization } from "./model";

type Result = { inverse?: InverseField; positions?: Float32Array };

/** Runs one inverse job in a worker; synchronous fallback without workers or when the worker dies. */
function run(job: InverseJob, inline: () => Result, onProgress?: (f: number) => void): Promise<Result> {
  const fallback = () => Promise.resolve().then(inline);
  if (typeof Worker === "undefined") return fallback();
  let worker: Worker;
  try {
    worker = withLang(new Worker(new URL("../workers/inverse.worker.ts", import.meta.url), { type: "module" }));
  } catch {
    return fallback();
  }
  return new Promise((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<{ type: string; fraction?: number; error?: string } & Result>) => {
      const m = e.data;
      if (m.type === "progress") onProgress?.(m.fraction ?? 0);
      else if (m.type === "result") {
        worker.terminate();
        resolve(m);
      } else if (m.type === "error") {
        worker.terminate();
        reject(new Error(m.error));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      console.warn("Inverse worker failed, retrying on the main thread", e.message);
      e.preventDefault?.();
      fallback().then(resolve, reject);
    };
    worker.postMessage(job);
  });
}

/** Inverse of a normalization on the coarse helper grid (worker). */
export async function runInvertNormalization(n: Normalization, options?: InverseOptions, onProgress?: (f: number) => void): Promise<InverseField> {
  const r = await run({ type: "invert", normalization: n, options }, () => ({ inverse: invertNormalization(n, options, onProgress) }), onProgress);
  return r.inverse!;
}

/** Template positions for every voxel of a patient-space grid (worker). */
export async function runInversePositions(inverse: InverseField, target: TargetGrid, targetToSubject: Mat4, onProgress?: (f: number) => void): Promise<Float32Array> {
  const r = await run({ type: "positions", inverse, target, targetToSubject }, () => ({ positions: inversePositions(inverse, target, targetToSubject, onProgress) }), onProgress);
  return r.positions!;
}
