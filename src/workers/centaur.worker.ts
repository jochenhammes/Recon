import { type MrRouteOutput, centaurMrRoute } from "../centaur/mrRoute";
import { type PetRouteOutput, centaurPetRoute } from "../centaur/petRoute";
import type { Tracer } from "../centaur/centaur";
import type { CentaurRois } from "../centaur/rois";
import { t } from "../i18n";
import { BUNDLED_MNI, MNI_PROBSEG, fetchNifti } from "../normalization/templates";
import { type TargetGrid, resampleInto } from "../resample/resample";
import { worldToVoxelTransform } from "../core/geometry";
import { Volume3D } from "../viewer/volume";

/** A Volume3D after structured cloning (the class prototype is lost). */
export type VolumeMsg = Pick<Volume3D, "data" | "nx" | "ny" | "nz" | "voxelSpacingMm" | "geometry">;

export interface CentaurMrJob {
  route: "mr";
  pet: VolumeMsg;
  t1: VolumeMsg;
  labels: Int16Array;
  labelGrid: TargetGrid;
  rois: { volumes: Partial<Record<string, VolumeMsg>>; space?: CentaurRois["space"]; source: string };
  tracer: Tracer;
}

/** PET-only route: the mean tau-PET template of the tracer (MNI152 2009c 2 mm) instead of T1 and segmentation. */
export interface CentaurPetJob {
  route: "pet";
  pet: VolumeMsg;
  petTemplate: VolumeMsg;
  rois: CentaurMrJob["rois"];
  tracer: Tracer;
}

export type CentaurJob = CentaurMrJob | CentaurPetJob;

export type CentaurWorkerResult = MrRouteOutput | PetRouteOutput;

const vol = (v: VolumeMsg) => new Volume3D(v.data, v.nz, v.ny, v.nx, v.voxelSpacingMm, v.geometry);

const STAGES: Record<string, () => string> = {
  smooth: () => t("PET für die Registrierung glätten"),
  "PET → T1": () => t("PET → T1 coregistrieren"),
  affin: () => t("T1 → MNI (affin)"),
  "pet-affin": () => t("PET → Tau-PET-Vorlage (affin)"),
  "pet-template-grid": () => t("Vorlage auf das MNI152-2009c-Raster umrechnen"),
  nichtlinear: () => t("Verformung über die Gewebesegmentierung"),
  measure: () => t("ROIs im Probandenraum auswerten"),
};

self.onmessage = async (event: MessageEvent<CentaurJob>) => {
  const post = (m: unknown, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    const job = event.data;
    post({ type: "progress", stage: t("Vorlagen laden") });
    const rois: CentaurRois = { space: job.rois.space, source: job.rois.source, volumes: {} };
    for (const [k, v] of Object.entries(job.rois.volumes)) if (v) (rois.volumes as Record<string, Volume3D>)[k] = vol(v);
    const onStage = (s: string) => post({ type: "progress", stage: STAGES[s]?.() ?? s });
    if (job.route === "pet") {
      const mask = await fetchNifti(BUNDLED_MNI.mask);
      // The template on the grid of the MNI152 2009c brain mask (2 mm); another MNI grid (e.g. SPM, 91 × 109 × 91) is
      // resampled trilinearly, outside its field of view 0.
      const m = mask.volume;
      let tpl = vol(job.petTemplate);
      if (tpl.nx !== m.nx || tpl.ny !== m.ny || tpl.nz !== m.nz) {
        onStage("pet-template-grid");
        const d = resampleInto(tpl, worldToVoxelTransform(tpl.geometry), { nx: m.nx, ny: m.ny, nz: m.nz, geometry: m.geometry }, "linear");
        for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) d[i] = 0;
        tpl = new Volume3D(d, m.nz, m.ny, m.nx, m.voxelSpacingMm, m.geometry);
      }
      const brainMask = Float32Array.from(mask.volume.data, (v) => (v > 0.5 ? 1 : 0));
      const out = centaurPetRoute({ pet: vol(job.pet), petTemplate: tpl, brainMask, rois, tracer: job.tracer, onStage: (s) => onStage(s === "affin" ? "pet-affin" : s) });
      post({ type: "result", result: out }, [out.normalization.field.buffer]);
      return;
    }
    const [tpl, mask, gm, wm] = await Promise.all([fetchNifti(BUNDLED_MNI.t1), fetchNifti(BUNDLED_MNI.mask), fetchNifti(MNI_PROBSEG.gm), fetchNifti(MNI_PROBSEG.wm)]);
    const templateMask = Float32Array.from(mask.volume.data, (v) => (v > 0.5 ? 1 : 0));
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
      onStage,
    });
    post({ type: "result", result: out }, [out.normalization.field.buffer]);
  } catch (e) {
    post({ type: "error", error: e instanceof Error ? e.message : String(e) });
  }
};
