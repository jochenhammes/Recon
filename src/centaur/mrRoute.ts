import { normalizePet } from "../centiloid/pipeline";
import { worldToVoxelTransform } from "../core/geometry";
import type { Mat4 } from "../core/transform";
import { gaussianSmooth } from "../edit/filters";
import type { Normalization } from "../normalization/model";
import { type TargetGrid, resampleInto } from "../resample/resample";
import { Volume3D } from "../viewer/volume";
import { mrCalibration } from "./calibrations";
import { type CentaurResult, type Tracer, centaurFromMeans } from "./centaur";
import { nativeRoiMeans } from "./native";
import type { CentaurRois, RoiMean } from "./rois";
import { tissueContrastFromLabels, tissueContrastTemplate, tissueFromLabels } from "./tissue";

/**
 * The validated CenTauR MR route (CENTAUR-PLAN, Phase 1; MK-6240 Level A, FTP Level B):
 * 1. PET → T1 rigid (NMI, coarse search), estimated on the PET smoothed with 7 mm FWHM;
 * 2. T1 → MNI152 2009c affine (NCC, brain mask);
 * 3. DCT warp on tissue contrast: FastSurfer labels (non-tissue 0, GM 0.5, WM 1) against 0.5·GM + WM of the template;
 * 4. ROI means in the subject's own space (`nativeRoiMeans`): ROIs through the inverse warp onto the conformed 1 mm grid
 *    of the segmentation, PET B-spline, target ROIs ∩ the subject's tissue, reference uncut;
 * 5. SUVR → [Level-B link for the tracer] → CTR (JPM equations).
 */
export const MR_ROUTE = { coregFwhmMm: 7, warpRegularization: 1 } as const;

export interface MrRouteInput {
  pet: Volume3D;
  t1: Volume3D;
  /** FastSurfer labels (aparc.DKTatlas+aseg) on the conformed grid of the T1. */
  labels: ArrayLike<number>;
  labelGrid: TargetGrid;
  /** MNI152 2009c T1 (2 mm) and its brain mask. */
  template: Volume3D;
  templateMask: Float32Array;
  /** GM and WM probability maps of the template (any grid of the template space). */
  gm: Volume3D;
  wm: Volume3D;
  rois: CentaurRois;
  tracer: Tracer;
  onStage?: (stage: string) => void;
}

export interface MrRouteOutput {
  result: CentaurResult;
  means: RoiMean[];
  normalization: Normalization;
  /** PET world → T1 world. */
  petToSubject: Mat4;
}

export function centaurMrRoute(input: MrRouteInput): MrRouteOutput {
  const { pet, t1, template } = input;
  const grid = { nx: template.nx, ny: template.ny, nz: template.nz, geometry: template.geometry };
  const onGrid = (v: Volume3D) => resampleInto(v, worldToVoxelTransform(v.geometry), grid, "linear");
  const asVolume = (data: Float32Array) => new Volume3D(data, template.nz, template.ny, template.nx, template.voxelSpacingMm, template.geometry);
  const tissueTemplate = asVolume(tissueContrastTemplate(onGrid(input.gm), onGrid(input.wm)));
  const contrast = tissueContrastFromLabels(input.labels, input.labelGrid);
  const tissue = tissueFromLabels(input.labels, input.labelGrid);

  input.onStage?.("smooth");
  const coregPet = new Volume3D(gaussianSmooth(pet, MR_ROUTE.coregFwhmMm), pet.nz, pet.ny, pet.nx, pet.voxelSpacingMm, pet.geometry);
  const out = normalizePet({
    pet,
    coregPet,
    t1,
    template,
    templateMask: input.templateMask,
    warp: { regularization: MR_ROUTE.warpRegularization },
    warpImages: { template: tissueTemplate, subject: contrast },
    onStage: input.onStage,
  });
  input.onStage?.("measure");
  const means = nativeRoiMeans(pet, out.petToSubject, out.normalization, input.rois, tissue);
  const result = centaurFromMeans(means, input.tracer, "mr", mrCalibration(input.tracer));
  return { result, means, normalization: out.normalization, petToSubject: out.petToSubject };
}
