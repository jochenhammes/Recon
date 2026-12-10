import { type NormalizeInput, type NormalizeOutput, normalizePet } from "../centiloid/pipeline";
import { worldToVoxelTransform } from "../core/geometry";
import { IDENTITY_MAT4 } from "../core/transform";
import { type Normalization, pullbackPositions } from "../normalization/model";
import { resampleAtPoints } from "../resample/resample";
import type { Volume3D } from "../viewer/volume";
import { type CentaurResult, type Route, type RouteCalibration, type Tracer, centaurFromMeans } from "./centaur";
import { type CentaurRois, roiMeans } from "./rois";

/**
 * Synchronous CenTauR pipeline for scripts and tests. Same normalization as Centiloid (`normalizePet`):
 * - route "mr": PET → T1 rigid, T1 → MNI affine [+ nonlinear];
 * - route "pet": PET directly onto a tau-PET template (optionally adaptive components);
 * - route "ct": the CT takes the place of the T1 (the caller passes a CT template and the PET in the CT's frame).
 * Then ROI means on the template grid → SUVR (inferior cerebellar GM) → [Level-B link] → CTR.
 */
export interface CentaurInput extends NormalizeInput {
  rois: CentaurRois;
  tracer: Tracer;
  route: Route;
  calibration?: RouteCalibration;
  /** GM+WM mask on the template grid (> 0.5 = tissue); cuts the target ROIs. */
  parenchyma?: Float32Array;
  /**
   * Tissue mask of the subject (0/1 or probability, in the subject's world – the T1 or CT frame), e.g. from
   * `tissueFromLabels`. Carried onto the template grid through the normalization and thresholded at 0.5; takes
   * precedence over `parenchyma`.
   */
  subjectTissue?: Volume3D;
}

export interface CentaurOutput extends NormalizeOutput {
  result: CentaurResult;
}

export function runCentaurPipeline(input: CentaurInput): CentaurOutput {
  const out = normalizePet(input);
  const gate = input.subjectTissue ? tissueOnTemplate(input.subjectTissue, out.normalization) : input.parenchyma;
  const means = roiMeans(out.petStd, input.rois, gate);
  return { ...out, result: centaurFromMeans(means, input.tracer, input.route, input.calibration) };
}

/** GM + WM probability maps of the template → binary parenchyma mask (sum ≥ threshold). */
export function parenchymaMask(gm: Float32Array, wm: Float32Array, threshold = 0.5): Float32Array {
  const out = new Float32Array(gm.length);
  for (let i = 0; i < gm.length; i++) out[i] = gm[i] + wm[i] >= threshold ? 1 : 0;
  return out;
}

/** A subject-space tissue map on the template grid (linear interpolation, ≥ 0.5 → 1). */
export function tissueOnTemplate(tissue: Volume3D, n: Normalization): Float32Array {
  const v = resampleAtPoints(tissue, worldToVoxelTransform(tissue.geometry), pullbackPositions(n, IDENTITY_MAT4), "linear");
  for (let i = 0; i < v.length; i++) v[i] = v[i] >= 0.5 ? 1 : 0;
  return v;
}
