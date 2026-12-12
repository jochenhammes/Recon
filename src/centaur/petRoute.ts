import { affineToTemplate } from "../centiloid/pipeline";
import { worldToVoxelTransform } from "../core/geometry";
import { IDENTITY_MAT4 } from "../core/transform";
import { t } from "../i18n";
import { type Normalization, fieldFromAffine, pullbackPositions } from "../normalization/model";
import { resampleAtPoints, resampleInto } from "../resample/resample";
import { Volume3D } from "../viewer/volume";
import type { NiftiAll } from "../viewer/volumeLoader";
import { petCalibration } from "./calibrations";
import { type CentaurResult, type Tracer, centaurFromMeans, tracerFromName } from "./centaur";
import { type CentaurRois, type MaskName, type RoiMean, roiMeans } from "./rois";

/**
 * The CenTauR PET-only route (CENTAUR-PLAN, Phase 2; variant "affine-all-nmi", cross-validated on the GAAIN data):
 * 1. PET → tau-PET template affine: NMI coarse search, then NMI in the MNI brain mask (`affineToTemplate`);
 *    the template is the mean SUVR image of all subjects of the tracer (negatives and positives), MNI152 2009c 2 mm;
 * 2. PET pulled onto the template grid (trilinear), ROI means there (target ROIs uncut, reference uncut);
 * 3. SUVR → Level-B link of the PET-only route for the tracer (`petCalibration`) → CTR (JPM equations).
 * A nonlinear warp on PET intensity was tested and rejected: it pulls the tau pattern of positives towards the
 * template and overestimates (R² ≈ 0,83 vs 0,98 for MK-6240).
 */
export interface PetRouteInput {
  pet: Volume3D;
  /** Mean tau-PET template of the tracer (SUVR), defines the grid (MNI152 2009c 2 mm). */
  petTemplate: Volume3D;
  /** MNI brain mask on the template grid (> 0.5 = brain). */
  brainMask: Float32Array;
  rois: CentaurRois;
  tracer: Tracer;
  onStage?: (stage: string) => void;
}

export interface PetRouteOutput {
  result: CentaurResult;
  means: RoiMean[];
  normalization: Normalization;
}

export function centaurPetRoute(input: PetRouteInput): PetRouteOutput {
  const { pet, petTemplate: tpl } = input;
  const grid = { nx: tpl.nx, ny: tpl.ny, nz: tpl.nz, geometry: tpl.geometry };
  const img = (v: Volume3D) => ({ data: v.data, dims: [v.nx, v.ny, v.nz] as [number, number, number], geometry: v.geometry });
  input.onStage?.("affin");
  const reg = affineToTemplate(img(tpl), img(pet), input.brainMask, "nmi");
  const normalization: Normalization = {
    subjectId: "pet",
    templateName: "CenTauR PET",
    grid,
    affine: reg.matrix,
    field: fieldFromAffine(grid, reg.matrix),
    kind: "affine",
    cost: { name: "NMI", before: reg.before, after: reg.after },
  };
  input.onStage?.("measure");
  const d = resampleAtPoints(pet, worldToVoxelTransform(pet.geometry), pullbackPositions(normalization, IDENTITY_MAT4), "linear");
  const means = roiMeans(new Volume3D(d, tpl.nz, tpl.ny, tpl.nx, tpl.voxelSpacingMm, tpl.geometry), roisOnGrid(input.rois, tpl));
  const result = centaurFromMeans(means, input.tracer, "pet", petCalibration(input.tracer));
  return { result, means, normalization };
}

/** ROI masks on the template grid (the GAAIN MNI-2009c masks already are; others nearest-neighbour). */
export function roisOnGrid(rois: CentaurRois, tpl: Volume3D): CentaurRois {
  const grid = { nx: tpl.nx, ny: tpl.ny, nz: tpl.nz, geometry: tpl.geometry };
  const volumes: CentaurRois["volumes"] = {};
  for (const [k, v] of Object.entries(rois.volumes) as [MaskName, Volume3D | undefined][]) {
    if (!v) continue;
    const a = v.geometry, b = tpl.geometry;
    const close = (x: readonly number[], y: readonly number[]) => x.every((xi, i) => Math.abs(xi - y[i]) < 1e-3);
    const same = v.nx === tpl.nx && v.ny === tpl.ny && v.nz === tpl.nz && close(a.origin, b.origin) && close(a.spacing, b.spacing) && a.axes.every((ax, i) => close(ax, b.axes[i]));
    volumes[k] = same ? v : new Volume3D(resampleInto(v, worldToVoxelTransform(v.geometry), grid, "nearest"), tpl.nz, tpl.ny, tpl.nx, tpl.voxelSpacingMm, tpl.geometry);
  }
  return { ...rois, volumes };
}

export interface CentaurPetTemplate {
  volume: Volume3D;
  /** Tracer named in the file name or NIfTI description, if any. */
  tracer: Tracer | null;
  /** How the mean was formed (for display). */
  note: string;
}

/**
 * The route's template from a NIfTI file: a 3D file is the mean itself; a 4D file with two volumes (negatives,
 * positives, as written by scripts/centaur/buildPetTemplate.test.ts) is combined into the mean of all subjects,
 * weighted by the group sizes "n=<neg>/<pos>" in the description (equal weights if absent).
 */
export function centaurPetTemplate(all: NiftiAll, fileName: string): CentaurPetTemplate {
  const [nx, ny, nz] = all.dims;
  const nvox = nx * ny * nz;
  const volumes = Math.max(1, Math.floor(all.data.length / nvox));
  if (volumes > 2) throw new Error(t("Die CenTauR-PET-Vorlage hat {v} Volumen – erwartet wird ein Mittelbild oder zwei (negativ, positiv).", { v: volumes }));
  let data: Float32Array, note: string;
  if (volumes === 1) {
    data = all.data.slice(0, nvox);
    note = t("Mittelbild");
  } else {
    const m = /n=(\d+)\/(\d+)/.exec(all.description);
    const [a, b] = m ? [Number(m[1]), Number(m[2])] : [1, 1];
    data = new Float32Array(nvox);
    for (let i = 0; i < nvox; i++) data[i] = (a * all.data[i] + b * all.data[nvox + i]) / (a + b);
    note = m ? t("Mittel aller Probanden aus negativ/positiv (n = {a}/{b})", { a, b }) : t("Mittel aus negativ/positiv, gleich gewichtet (Gruppengrößen nicht angegeben)");
  }
  const g = all.geometry;
  const volume = new Volume3D(data, nz, ny, nx, [g.spacing[2], g.spacing[1], g.spacing[0]], g);
  return { volume, tracer: tracerFromName(fileName) ?? tracerFromName(all.description), note };
}
