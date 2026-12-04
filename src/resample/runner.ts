import type { WorldToVoxel } from "../core/geometry";
import type { Volume3D } from "../viewer/volume";
import type { ResampleJob } from "../workers/resample.worker";
import { type Interpolation, type TargetGrid, resampleAtPoints, resampleInto } from "./resample";

import { withLang } from "../i18n/lang";
import { t } from "../i18n";
/** Resamples onto a grid (or at explicit world positions) in a worker; synchronous fallback without workers. */
export function runResample(
  source: Volume3D,
  w2v: WorldToVoxel,
  target: TargetGrid | Float32Array,
  method: Interpolation,
  onProgress?: (f: number) => void,
): Promise<Float32Array> {
  const points = target instanceof Float32Array ? target : undefined;
  const grid = target instanceof Float32Array ? undefined : target;
  const inline = () => Promise.resolve().then(() => (points ? resampleAtPoints(source, w2v, points, method, onProgress) : resampleInto(source, w2v, grid!, method, onProgress)));
  if (typeof Worker === "undefined") return inline();
  let worker: Worker;
  try {
    worker = withLang(new Worker(new URL("../workers/resample.worker.ts", import.meta.url), { type: "module" }));
  } catch {
    return inline();
  }
  return new Promise((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<{ type: string; fraction?: number; data?: Float32Array; error?: string }>) => {
      const m = e.data;
      if (m.type === "progress") onProgress?.(m.fraction ?? 0);
      else if (m.type === "result" && m.data) {
        worker.terminate();
        resolve(m.data);
      } else if (m.type === "error") {
        worker.terminate();
        reject(new Error(m.error));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      // The worker died without a message (typically out of memory: the volume is copied into it, or the worker
      // could not start). Retry on the main thread, which works on the volume in place.
      console.warn("Resampling worker failed, retrying on the main thread", e.message);
      e.preventDefault?.();
      inline()
        .then(resolve)
        .catch((err: unknown) => reject(new Error(err instanceof Error && err.message ? t("Resampling fehlgeschlagen ({v}) – vermutlich zu wenig Arbeitsspeicher; nicht benötigte Datensätze schließen.", { v: err.message }) : t("Resampling fehlgeschlagen."))));
    };
    const job: ResampleJob = { source: { nx: source.nx, ny: source.ny, nz: source.nz, data: source.data, geometry: source.geometry }, w2v, target: grid, points, method };
    worker.postMessage(job);
  });
}
