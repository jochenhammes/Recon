import { type ProjectionOptions, projectHemisphere, type SampledVolume } from "../surface/project";
import type { Hemisphere } from "../surface/mesh";

/** Projection of a volume onto the cortex surface (src/surface/project.ts). */
export interface SurfaceProjectionJob {
  /** Per hemisphere: white, mid and pial positions (the paths through the cortex). */
  hemispheres: Pick<Hemisphere, "name" | "labels" | "surfaces">[];
  volume: SampledVolume & { data: Float32Array };
  options: ProjectionOptions;
}

self.onmessage = (event: MessageEvent<SurfaceProjectionJob>) => {
  const post = (m: unknown, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    const { hemispheres, volume, options } = event.data;
    const values = hemispheres.map((h) => projectHemisphere(h as Hemisphere, volume, options));
    post({ type: "result", values }, values.map((v) => v.buffer));
  } catch (e) {
    post({ type: "error", error: e instanceof Error ? e.message : String(e) });
  }
};
