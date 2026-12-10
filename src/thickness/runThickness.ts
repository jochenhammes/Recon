import { withLang } from "../i18n/lang";
import type { ThicknessJob } from "../workers/thickness.worker";
import type { Dims } from "./laplace";
import type { ThicknessSummary } from "./regional";

export interface ThicknessRunResult {
  /** Thickness in mm per voxel of the label grid (NaN outside the cortex). */
  thickness: Float32Array;
  midLayer: Uint8Array;
  ridgeVoxels: number;
  summary: ThicknessSummary;
}

/** Cortical thickness of a FreeSurfer label map in a worker (the labels are copied). */
export function runThickness(labels: Int16Array, dims: Dims, spacing: number, onProgress?: (fraction: number, stage: string) => void): Promise<ThicknessRunResult> {
  return new Promise((resolve, reject) => {
    const worker = withLang(new Worker(new URL("../workers/thickness.worker.ts", import.meta.url), { type: "module" }));
    worker.onmessage = (e: MessageEvent<{ type: string; fraction?: number; stage?: string; error?: string } & Partial<ThicknessRunResult>>) => {
      const m = e.data;
      if (m.type === "progress") onProgress?.(m.fraction ?? 0, m.stage ?? "");
      else if (m.type === "result" && m.thickness && m.midLayer && m.summary) {
        worker.terminate();
        resolve({ thickness: m.thickness, midLayer: m.midLayer, ridgeVoxels: m.ridgeVoxels ?? 0, summary: m.summary });
      } else if (m.type === "error") {
        worker.terminate();
        reject(new Error(m.error));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "Kortexdicke fehlgeschlagen."));
    };
    const job: ThicknessJob = { labels, dims, spacing };
    worker.postMessage(job);
  });
}
