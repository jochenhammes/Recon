import { t } from "../i18n";
import type { Normalization } from "../normalization/model";
import type { TargetGrid } from "../resample/resample";
import { corticalThickness } from "../thickness/eulerThickness";
import type { Dims } from "../thickness/laplace";
import { nativeThicknessZ, thicknessToTemplate } from "../thickness/mniTransfer";
import type { InverseField } from "../normalization/inverse";
import { regionalThickness } from "../thickness/regional";

/** Thickness of a label map (FreeSurfer labels on a 1 mm grid). */
export interface ThicknessJob {
  kind: "thickness";
  labels: Int16Array;
  dims: Dims;
  spacing: number;
}

/** Smoothed thickness map → template grid of a normalization (src/thickness/mniTransfer.ts). */
export interface ThicknessTransferJob {
  kind: "transfer";
  thickness: Float32Array;
  grid: TargetGrid;
  norm: Normalization;
}

/** z-map in the patient space through the inverse deformation (src/thickness/mniTransfer.ts). */
export interface ThicknessNativeZJob {
  kind: "nativeZ";
  thickness: Float32Array;
  grid: TargetGrid;
  inverse: InverseField;
  mean: Float32Array;
  sd: Float32Array;
  templateGrid: TargetGrid;
}

self.onmessage = (event: MessageEvent<ThicknessJob | ThicknessTransferJob | ThicknessNativeZJob>) => {
  const post = (m: unknown, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    const job = event.data;
    if (job.kind === "nativeZ") {
      post({ type: "progress", fraction: 0.1, stage: t("z-Karte im Patientenraum") });
      const z = nativeThicknessZ(job.thickness, job.grid, job.inverse, job.mean, job.sd, job.templateGrid);
      post({ type: "result", z }, [z.buffer]);
      return;
    }
    if (job.kind === "transfer") {
      post({ type: "progress", fraction: 0.1, stage: t("Glätten und in den MNI-Raum übertragen") });
      const r = thicknessToTemplate(job.thickness, job.grid, job.norm);
      post({ type: "result", ...r }, [r.thickness.buffer, r.weight.buffer, r.cortex.buffer]);
      return;
    }
    const { labels, dims, spacing } = job;
    const res = corticalThickness(labels, dims, {
      spacing,
      onProgress: (f, stage) => post({ type: "progress", fraction: f, stage: stage === "laplace" ? t("Laplace-Potential im Kortex") : t("Weglängen entlang der Feldlinien") }),
    });
    const summary = regionalThickness(res, labels, spacing ** 3 / 1000);
    post({ type: "result", thickness: res.thickness, midLayer: res.midLayer, ridgeVoxels: res.ridgeVoxels, summary }, [res.thickness.buffer, res.midLayer.buffer]);
  } catch (e) {
    post({ type: "error", error: e instanceof Error ? e.message : String(e) });
  }
};
