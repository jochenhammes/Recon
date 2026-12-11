import { withLang } from "../i18n/lang";
import type { SurfaceProjectionJob } from "../workers/surface.worker";
import type { CortexSurfaceAsset } from "./mesh";
import type { ProjectionOptions, SampledVolume } from "./project";

/**
 * Projects a volume onto the cortex surface in a worker; returns the values per hemisphere (asset order).
 * The surfaces and the volume are copied; a newer call does not cancel an older one (the caller keeps the latest).
 */
export function runSurfaceProjection(asset: CortexSurfaceAsset, volume: SampledVolume, options: ProjectionOptions): Promise<Float32Array[]> {
  return new Promise((resolve, reject) => {
    const worker = withLang(new Worker(new URL("../workers/surface.worker.ts", import.meta.url), { type: "module" }));
    worker.onmessage = (e: MessageEvent<{ type: string; values?: Float32Array[]; error?: string }>) => {
      worker.terminate();
      if (e.data.type === "result" && e.data.values) resolve(e.data.values);
      else reject(new Error(e.data.error ?? "Projektion fehlgeschlagen."));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "Projektion fehlgeschlagen."));
    };
    const job: SurfaceProjectionJob = {
      hemispheres: asset.hemispheres.map((h) => ({ name: h.name, labels: h.labels, surfaces: { white: h.surfaces.white, mid: h.surfaces.mid, pial: h.surfaces.pial, inflated: new Float32Array(0) } })),
      volume: { ...volume, data: volume.data instanceof Float32Array ? volume.data : Float32Array.from(volume.data) },
      options,
    };
    worker.postMessage(job);
  });
}
