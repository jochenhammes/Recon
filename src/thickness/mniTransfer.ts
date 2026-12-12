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
import { type InverseField, inverseAtPoints } from "../normalization/inverse";
import { voxelToWorld } from "../core/geometry";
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
  gaussian3d(tm, sigma, [grid.nx, grid.ny, grid.nz]);
  gaussian3d(m, sigma, [grid.nx, grid.ny, grid.nz]);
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

/**
 * z-map of the thickness in the patient space, along the subject's own cortical ribbon (conformed grid): the thickness
 * is smoothed in the cortex as for the template (normalized convolution, same FWHM), and the normative mean and SD maps
 * (template grid) are pulled back through the inverse deformation at every cortex voxel. NaN outside the cortex and
 * where the norm is undefined (no inverse, too few controls with cortex there).
 */
export function nativeThicknessZ(thickness: Float32Array, grid: TargetGrid, inverse: InverseField, mean: Float32Array, sd: Float32Array, templateGrid: TargetGrid, fwhmMm = THICKNESS_FWHM_MM): Float32Array {
  const n = thickness.length;
  const tm = new Float32Array(n);
  const m = new Float32Array(n);
  const cortex: number[] = [];
  for (let v = 0; v < n; v++) {
    const t = thickness[v];
    if (Number.isNaN(t)) continue;
    tm[v] = t;
    m[v] = 1;
    cortex.push(v);
  }
  const sigma = fwhmMm / (2 * Math.sqrt(2 * Math.log(2))) / grid.geometry.spacing[0];
  gaussian3d(tm, sigma, [grid.nx, grid.ny, grid.nz]);
  gaussian3d(m, sigma, [grid.nx, grid.ny, grid.nz]);
  // subject positions of the cortex voxels → template positions
  const pts = new Float32Array(cortex.length * 3);
  const { nx, ny } = grid;
  cortex.forEach((v, q) => {
    const i = v % nx, j = Math.floor(v / nx) % ny, k = Math.floor(v / (nx * ny));
    const w = voxelToWorld(grid.geometry, i, j, k);
    pts[3 * q] = w[0];
    pts[3 * q + 1] = w[1];
    pts[3 * q + 2] = w[2];
  });
  const pos = inverseAtPoints(inverse, pts);
  const w2v = worldToVoxelTransform(templateGrid.geometry);
  const src = (data: Float32Array) => ({ nx: templateGrid.nx, ny: templateGrid.ny, nz: templateGrid.nz, data, geometry: templateGrid.geometry });
  // the norm is undefined (NaN) outside its cortex-frequency mask: interpolate mean and SD only over defined voxels
  // (normalized interpolation; at least half of the interpolation weight must lie on defined voxels)
  const nt = mean.length;
  const valid = new Float32Array(nt), mv = new Float32Array(nt), sv = new Float32Array(nt);
  for (let i = 0; i < nt; i++)
    if (Number.isFinite(mean[i]) && sd[i] > 0) {
      valid[i] = 1;
      mv[i] = mean[i];
      sv[i] = sd[i];
    }
  const V = resampleAtPoints(src(valid), w2v, pos, "linear");
  const mu = resampleAtPoints(src(mv), w2v, pos, "linear");
  const sigmaN = resampleAtPoints(src(sv), w2v, pos, "linear");
  const z = new Float32Array(n).fill(NaN);
  cortex.forEach((v, q) => {
    if (Number.isNaN(pos[3 * q]) || !(m[v] >= MIN_CORTEX_WEIGHT) || !(V[q] >= 0.5)) return;
    const s = sigmaN[q] / V[q];
    if (s > 0) z[v] = (tm[v] / m[v] - mu[q] / V[q]) / s;
  });
  return z;
}
