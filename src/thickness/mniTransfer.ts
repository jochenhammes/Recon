/**
 * Cortical thickness in the standard space (MNI152 2009c, 2 mm) for voxelwise normative comparison.
 *
 * The thickness exists only inside the cortex; interpolating it directly would mix it with zeros at the edge of the
 * ribbon. Instead it is smoothed by normalized convolution in the subject's conformed space – A = G∗(t·m),
 * B = G∗m with the cortex mask m and a Gaussian G (FWHM 8 mm) – and A and B are pulled into the template grid with
 * the normalization's deformation; the thickness there is A/B. B (the local cortex fraction) and the unsmoothed
 * cortex mask are kept for weighting and for the cortex frequency of the controls.
 */
import { IDENTITY_MAT4 } from "../core/transform";
import { worldToVoxelTransform } from "../core/geometry";
import { gaussian3d } from "../brain/segPostprocess";
import { type Normalization, pullbackPositions } from "../normalization/model";
import type { NormalizeOptions } from "../normalization/t1Normalize";
import { resampleAtPoints, type TargetGrid } from "../resample/resample";

/** Fixed normalization settings of the thickness pipeline (patients and normative controls alike). */
export const THICKNESS_NORMALIZATION: Pick<NormalizeOptions, "nonlinear" | "cost" | "regularization"> = { nonlinear: true, cost: "ncc", regularization: "medium" };
/** Smoothing of the thickness map before the transfer (FWHM, mm). */
export const THICKNESS_FWHM_MM = 8;
/** Minimum local cortex fraction B for a defined thickness in the template grid. */
export const MIN_CORTEX_WEIGHT = 0.05;

export interface TemplateThickness {
  /** Smoothed thickness (mm) on the template grid; NaN where the local cortex fraction is below MIN_CORTEX_WEIGHT. */
  thickness: Float32Array;
  /** Local cortex fraction B (smoothed mask) on the template grid. */
  weight: Float32Array;
  /** Cortex mask (0–1, trilinear) on the template grid. */
  cortex: Float32Array;
}

/**
 * Thickness map on the conformed grid (NaN outside the cortex) → template grid of `norm`.
 * `grid` is the conformed grid (256³, 1 mm) in the subject's patient coordinates (same world as the normalized T1).
 */
export function thicknessToTemplate(thickness: Float32Array, grid: TargetGrid, norm: Normalization, fwhmMm = THICKNESS_FWHM_MM): TemplateThickness {
  const n = thickness.length;
  const tm = new Float32Array(n);
  const m = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    const t = thickness[v];
    if (Number.isNaN(t)) continue;
    tm[v] = t;
    m[v] = 1;
  }
  const mask = Float32Array.from(m);
  const sigma = fwhmMm / (2 * Math.sqrt(2 * Math.log(2))) / grid.geometry.spacing[0];
  gaussian3d(tm, sigma);
  gaussian3d(m, sigma);
  const pos = pullbackPositions(norm, IDENTITY_MAT4);
  const w2v = worldToVoxelTransform(grid.geometry);
  const src = (data: Float32Array) => ({ nx: grid.nx, ny: grid.ny, nz: grid.nz, data, geometry: grid.geometry });
  const A = resampleAtPoints(src(tm), w2v, pos, "linear");
  const B = resampleAtPoints(src(m), w2v, pos, "linear");
  const cortex = resampleAtPoints(src(mask), w2v, pos, "linear");
  const out = new Float32Array(A.length);
  for (let i = 0; i < A.length; i++) out[i] = B[i] >= MIN_CORTEX_WEIGHT ? A[i] / B[i] : NaN;
  return { thickness: out, weight: B, cortex };
}
