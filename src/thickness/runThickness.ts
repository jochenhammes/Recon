import { withLang } from "../i18n/lang";
import type { Normalization } from "../normalization/model";
import type { TargetGrid } from "../resample/resample";
import type { ThicknessJob, ThicknessNativeZJob, ThicknessTransferJob } from "../workers/thickness.worker";
import type { InverseField } from "../normalization/inverse";
import type { Dims } from "./laplace";
import type { TemplateThickness } from "./mniTransfer";
import type { ThicknessSummary } from "./regional";

export interface ThicknessRunResult {
  /** Thickness in mm per voxel of the label grid (NaN outside the cortex). */
  thickness: Float32Array;
  midLayer: Uint8Array;
  ridgeVoxels: number;
  summary: ThicknessSummary;
}

type Msg = { type: string; fraction?: number; stage?: string; error?: string } & Record<string, unknown>;

function runJob<T>(job: ThicknessJob | ThicknessTransferJob | ThicknessNativeZJob, transfer: Transferable[], onProgress?: (fraction: number, stage: string) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = withLang(new Worker(new URL("../workers/thickness.worker.ts", import.meta.url), { type: "module" }));
    worker.onmessage = (e: MessageEvent<Msg>) => {
      const m = e.data;
      if (m.type === "progress") onProgress?.(m.fraction ?? 0, m.stage ?? "");
      else if (m.type === "result") {
        worker.terminate();
        resolve(m as unknown as T);
      } else if (m.type === "error") {
        worker.terminate();
        reject(new Error(m.error));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "Kortexdicke fehlgeschlagen."));
    };
    worker.postMessage(job, transfer);
  });
}

/** Cortical thickness of a FreeSurfer label map in a worker (the labels are copied). */
export function runThickness(labels: Int16Array, dims: Dims, spacing: number, onProgress?: (fraction: number, stage: string) => void): Promise<ThicknessRunResult> {
  return runJob<ThicknessRunResult>({ kind: "thickness", labels, dims, spacing }, [], onProgress);
}

/** Thickness map (conformed grid) → template grid of `norm`, smoothed by normalized convolution, in a worker. */
export function runThicknessTransfer(thickness: Float32Array, grid: TargetGrid, norm: Normalization, onProgress?: (fraction: number, stage: string) => void): Promise<TemplateThickness> {
  return runJob<TemplateThickness>({ kind: "transfer", thickness, grid, norm }, [], onProgress);
}

/** z-map of the thickness on the conformed grid (patient space) from the template mean/SD maps, in a worker. */
export async function runThicknessNativeZ(thickness: Float32Array, grid: TargetGrid, inverse: InverseField, mean: Float32Array, sd: Float32Array, templateGrid: TargetGrid, onProgress?: (fraction: number, stage: string) => void): Promise<Float32Array> {
  const r = await runJob<{ z: Float32Array }>({ kind: "nativeZ", thickness, grid, inverse, mean, sd, templateGrid }, [], onProgress);
  return r.z;
}
