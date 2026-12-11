import { type MrRouteOutput, centaurMrRoute } from "../centaur/mrRoute";
import type { Tracer } from "../centaur/centaur";
import type { CentaurRois } from "../centaur/rois";
import { t } from "../i18n";
import { BUNDLED_MNI, MNI_PROBSEG, fetchNifti } from "../normalization/templates";
import type { TargetGrid } from "../resample/resample";
import { Volume3D } from "../viewer/volume";

/** A Volume3D after structured cloning (the class prototype is lost). */
export type VolumeMsg = Pick<Volume3D, "data" | "nx" | "ny" | "nz" | "voxelSpacingMm" | "geometry">;

export interface CentaurJob {
  pet: VolumeMsg;
  t1: VolumeMsg;
  labels: Int16Array;
  labelGrid: TargetGrid;
  rois: { volumes: Partial<Record<string, VolumeMsg>>; space?: CentaurRois["space"]; source: string };
  tracer: Tracer;
}

export type CentaurWorkerResult = MrRouteOutput;

const vol = (v: VolumeMsg) => new Volume3D(v.data, v.nz, v.ny, v.nx, v.voxelSpacingMm, v.geometry);

const STAGES: Record<string, () => string> = {
  smooth: () => t("PET für die Registrierung glätten"),
  "PET → T1": () => t("PET → T1 coregistrieren"),
  affin: () => t("T1 → MNI (affin)"),
  nichtlinear: () => t("Verformung über die Gewebesegmentierung"),
  measure: () => t("ROIs im Probandenraum auswerten"),
};

self.onmessage = async (event: MessageEvent<CentaurJob>) => {
  const post = (m: unknown, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    const job = event.data;
    post({ type: "progress", stage: t("Vorlagen laden") });
    const [tpl, mask, gm, wm] = await Promise.all([fetchNifti(BUNDLED_MNI.t1), fetchNifti(BUNDLED_MNI.mask), fetchNifti(MNI_PROBSEG.gm), fetchNifti(MNI_PROBSEG.wm)]);
    const templateMask = Float32Array.from(mask.volume.data, (v) => (v > 0.5 ? 1 : 0));
    const rois: CentaurRois = { space: job.rois.space, source: job.rois.source, volumes: {} };
    for (const [k, v] of Object.entries(job.rois.volumes)) if (v) (rois.volumes as Record<string, Volume3D>)[k] = vol(v);
    const out = centaurMrRoute({
      pet: vol(job.pet),
      t1: vol(job.t1),
      labels: job.labels,
      labelGrid: job.labelGrid,
      template: tpl.volume,
      templateMask,
      gm: gm.volume,
      wm: wm.volume,
      rois,
      tracer: job.tracer,
      onStage: (s) => post({ type: "progress", stage: STAGES[s]?.() ?? s }),
    });
    post({ type: "result", result: out }, [out.normalization.field.buffer]);
  } catch (e) {
    post({ type: "error", error: e instanceof Error ? e.message : String(e) });
  }
};
