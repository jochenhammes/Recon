import { type NormalizeInput, type NormalizeOutput, normalizePet } from "../centiloid/pipeline";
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
}

export interface CentaurOutput extends NormalizeOutput {
  result: CentaurResult;
}

export function runCentaurPipeline(input: CentaurInput): CentaurOutput {
  const out = normalizePet(input);
  const means = roiMeans(out.petStd, input.rois, input.parenchyma);
  return { ...out, result: centaurFromMeans(means, input.tracer, input.route, input.calibration) };
}

/** GM + WM probability maps of the template → binary parenchyma mask (sum ≥ threshold). */
export function parenchymaMask(gm: Float32Array, wm: Float32Array, threshold = 0.5): Float32Array {
  const out = new Float32Array(gm.length);
  for (let i = 0; i < gm.length; i++) out[i] = gm[i] + wm[i] >= threshold ? 1 : 0;
  return out;
}
