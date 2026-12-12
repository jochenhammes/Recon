import { affineToTemplate } from "../centiloid/pipeline";
import { worldToVoxelTransform } from "../core/geometry";
import { IDENTITY_MAT4, type Mat4, multiply4, transformedWorldToVoxel } from "../core/transform";
import { type Normalization, fieldFromAffine, pullbackPositions } from "../normalization/model";
import { coregister } from "../registration/coregister";
import { resampleAtPoints } from "../resample/resample";
import { Volume3D } from "../viewer/volume";
import { ctCalibration } from "./calibrations";
import { type CentaurResult, type Tracer, centaurFromMeans } from "./centaur";
import { roisOnGrid } from "./petRoute";
import { type CentaurRois, type RoiMean, roiMeans } from "./rois";

/**
 * SPM-MNI world (space of the SPM12 PET/SPECT/transmission and the clinical CT templates, 91 × 109 × 91) → MNI152
 * 2009c world (the app's template space). Affine fitted between the two ROI sets of the GAAIN CenTauR package (original
 * set in SPM-MNI, "CenTauR_to_MNI_nLin" in 2009c; scripts/centaur/explore/spmBridge.test.ts): Dice of the mapped ROIs
 * 0,88–0,97 (identity 0,75–0,87). Mostly a 1–3 % enlargement, as expected for SPM's average brain vs 2009c.
 */
export const SPM_TO_MNI2009C: Mat4 = [1.02806, -0.00279, -0.00149, 1.19584, 0.00508, 1.02347, 0.00935, 0.36505, 0.00386, 0.00335, 1.01271, -0.26993, 0, 0, 0, 1];

/** HU range used for matching (metal and contrast outliers would dominate), as in the app's CT normalization. */
export const clampHu = (d: ArrayLike<number>) => Float32Array.from(d, (v) => Math.min(2000, Math.max(-1000, v)));

/**
 * The CenTauR CT route (CENTAUR-PLAN, Phase 3), for tau PET/CT without MRI:
 * 1. PET → CT: hardware registration of the PET/CT (`petToCt`), or rigid NMI when PET and CT come from different
 *    acquisitions (`coregisterPet`);
 * 2. CT (−1000…2000 HU) → CT template in SPM-MNI affine (NMI coarse search, then NCC), as in the app's CT
 *    normalization; composed with `SPM_TO_MNI2009C` onto the MNI152 2009c grid;
 * 3. PET pulled onto that grid (trilinear), ROI means there (uncut, the CT gives no grey/white matter);
 * 4. SUVR → Level-B link of the anatomical affine route (`ctCalibration`) → CTR.
 * Validation: the GAAIN data have no CT. The link comes from the same measurement after T1 → MNI affine
 * (Phase 1, variant "affine": leave-one-out R² 0,97–0,99), i.e. it assumes the CT finds the same affine as the T1. The
 * CT-specific registration error is only checked on phantoms.
 */
export interface CtRouteInput {
  pet: Volume3D;
  ct: Volume3D;
  /** PET world → CT world (hardware registration; identity when both share the frame of reference). */
  petToCt: Mat4;
  /** Refine `petToCt` by rigid NMI (PET and CT from different acquisitions). */
  coregisterPet?: boolean;
  /** CT template in SPM-MNI (e.g. SPM12 transmission). */
  ctTemplate: Volume3D;
  /** Any volume on the MNI152 2009c 2 mm grid (defines the measurement grid). */
  mniGrid: Volume3D;
  rois: CentaurRois;
  tracer: Tracer;
  onStage?: (stage: string) => void;
}

export interface CtRouteOutput {
  result: CentaurResult;
  means: RoiMean[];
  normalization: Normalization;
  /** PET world → CT world after the optional refinement. */
  petToSubject: Mat4;
}

const img = (v: Volume3D) => ({ data: v.data, dims: [v.nx, v.ny, v.nz] as [number, number, number], geometry: v.geometry });

export function centaurCtRoute(input: CtRouteInput): CtRouteOutput {
  const { pet, ct, mniGrid: m } = input;
  const ctClamped = ct.withData(clampHu(ct.data));
  let petToCt = input.petToCt;
  if (input.coregisterPet) {
    input.onStage?.("PET → CT");
    petToCt = coregister(img(ctClamped), img(pet), { dof: 6, cost: "nmi", levels: [8, 4, 2], coarseSearch: true, initial: petToCt }).matrix;
  }
  input.onStage?.("ct-affin");
  // CT world → SPM-MNI world, then → 2009c world.
  const reg = affineToTemplate(img(input.ctTemplate), img(ctClamped), undefined, "ncc");
  const affine = multiply4(SPM_TO_MNI2009C, reg.matrix);
  const grid = { nx: m.nx, ny: m.ny, nz: m.nz, geometry: m.geometry };
  const normalization: Normalization = {
    subjectId: "ct",
    templateName: "MNI152 2009c (CT)",
    grid,
    affine,
    field: fieldFromAffine(grid, affine),
    kind: "affine",
    cost: { name: "NCC", before: reg.before, after: reg.after },
  };
  input.onStage?.("measure");
  const w2v = transformedWorldToVoxel(worldToVoxelTransform(pet.geometry), petToCt);
  const d = resampleAtPoints(pet, w2v, pullbackPositions(normalization, IDENTITY_MAT4), "linear");
  const means = roiMeans(new Volume3D(d, m.nz, m.ny, m.nx, m.voxelSpacingMm, m.geometry), roisOnGrid(input.rois, m));
  const result = centaurFromMeans(means, input.tracer, "ct", ctCalibration(input.tracer));
  return { result, means, normalization, petToSubject: petToCt };
}
