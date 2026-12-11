/**
 * Projection of a standard-space volume onto the cortex surface: every vertex has its own path through the cortex
 * (white → pial vertex of the asset, optionally extended inwards/outwards); the volume is sampled at evenly spaced
 * points on that path and summarised per vertex. The values are the same whichever surface (white, mid, pial,
 * inflated) they are later shown on.
 *
 * NaN voxels (e.g. outside the cortex mask of a z-map) are ignored; trilinear sampling renormalises over the finite
 * corners, so values do not fade towards a NaN border. A vertex without any finite sample gets NaN (shown grey).
 */
import { applyWorldToVoxel, type Vec3, type WorldToVoxel, worldToVoxelTransform } from "../core/geometry";
import type { Volume3D } from "../viewer/volume";
import type { CortexSurfaceAsset, Hemisphere } from "./mesh";

export type ProjectionMode = "mean" | "max" | "min" | "absmax" | "mid" | "label";

export const PROJECTION_MODES: ProjectionMode[] = ["mean", "max", "min", "absmax", "mid", "label"];

export interface ProjectionOptions {
  mode: ProjectionMode;
  /** Sample points on the white → pial path (≥ 2). */
  samples?: number;
  /** Extension of the path below the white surface (mm). */
  innerMm?: number;
  /** Extension of the path beyond the pial surface (mm). */
  outerMm?: number;
}

/** A volume as sampled by the projection: voxel data (x fastest) and the world → voxel transform. */
export interface SampledVolume {
  data: ArrayLike<number>;
  nx: number;
  ny: number;
  nz: number;
  w2v: WorldToVoxel;
}

/** World → voxel of a dataset; `matrix` is its registration (world of the dataset → reference world), if any. */
export function sampledVolume(v: Volume3D, worldToData?: (p: Vec3) => Vec3): SampledVolume {
  const t = worldToVoxelTransform(v.geometry);
  if (!worldToData) return { data: v.data, nx: v.nx, ny: v.ny, nz: v.nz, w2v: t };
  // compose: reference world → dataset world → voxel (affine, so three points and the origin define it)
  const o = applyWorldToVoxel(t, worldToData([0, 0, 0]));
  const ex = applyWorldToVoxel(t, worldToData([1, 0, 0]));
  const ey = applyWorldToVoxel(t, worldToData([0, 1, 0]));
  const ez = applyWorldToVoxel(t, worldToData([0, 0, 1]));
  const m = [ex[0] - o[0], ey[0] - o[0], ez[0] - o[0], ex[1] - o[1], ey[1] - o[1], ez[1] - o[1], ex[2] - o[2], ey[2] - o[2], ez[2] - o[2]];
  // WorldToVoxel is voxel = m · (p − origin): solve origin from m · (0 − origin) = o
  const inv = invert(m);
  const origin: Vec3 = [-(inv[0] * o[0] + inv[1] * o[1] + inv[2] * o[2]), -(inv[3] * o[0] + inv[4] * o[1] + inv[5] * o[2]), -(inv[6] * o[0] + inv[7] * o[1] + inv[8] * o[2])];
  return { data: v.data, nx: v.nx, ny: v.ny, nz: v.nz, w2v: { m, origin } };
}

function invert(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** Trilinear sample at voxel coordinates; NaN corners are skipped (weights renormalised); outside → NaN. */
export function sampleLinear(vol: SampledVolume, x: number, y: number, z: number): number {
  const { nx, ny, nz, data } = vol;
  if (!(x >= -0.5 && y >= -0.5 && z >= -0.5 && x <= nx - 0.5 && y <= ny - 0.5 && z <= nz - 0.5)) return NaN;
  const cx = Math.min(Math.max(x, 0), nx - 1), cy = Math.min(Math.max(y, 0), ny - 1), cz = Math.min(Math.max(z, 0), nz - 1);
  const x0 = Math.floor(cx), y0 = Math.floor(cy), z0 = Math.floor(cz);
  const x1 = Math.min(x0 + 1, nx - 1), y1 = Math.min(y0 + 1, ny - 1), z1 = Math.min(z0 + 1, nz - 1);
  const fx = cx - x0, fy = cy - y0, fz = cz - z0;
  let s = 0, w = 0;
  const add = (i: number, j: number, k: number, wt: number) => {
    if (wt <= 0) return;
    const v = data[i + nx * (j + ny * k)];
    if (v === v) {
      s += wt * v;
      w += wt;
    }
  };
  add(x0, y0, z0, (1 - fx) * (1 - fy) * (1 - fz));
  add(x1, y0, z0, fx * (1 - fy) * (1 - fz));
  add(x0, y1, z0, (1 - fx) * fy * (1 - fz));
  add(x1, y1, z0, fx * fy * (1 - fz));
  add(x0, y0, z1, (1 - fx) * (1 - fy) * fz);
  add(x1, y0, z1, fx * (1 - fy) * fz);
  add(x0, y1, z1, (1 - fx) * fy * fz);
  add(x1, y1, z1, fx * fy * fz);
  return w > 1e-6 ? s / w : NaN;
}

export function sampleNearest(vol: SampledVolume, x: number, y: number, z: number): number {
  const { nx, ny, nz, data } = vol;
  const i = Math.round(x), j = Math.round(y), k = Math.round(z);
  if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return NaN;
  return data[i + nx * (j + ny * k)];
}

/** Values per vertex of one hemisphere. */
export function projectHemisphere(h: Hemisphere, vol: SampledVolume, opt: ProjectionOptions): Float32Array {
  if (!PROJECTION_MODES.includes(opt.mode)) throw new Error(`unknown projection mode: ${opt.mode}`);
  const nv = h.labels.length;
  const out = new Float32Array(nv);
  const W = h.surfaces.white, P = h.surfaces.pial, M = h.surfaces.mid;
  const { m, origin } = vol.w2v;
  const toVoxel = (x: number, y: number, z: number): Vec3 => {
    const px = x - origin[0], py = y - origin[1], pz = z - origin[2];
    return [m[0] * px + m[1] * py + m[2] * pz, m[3] * px + m[4] * py + m[5] * pz, m[6] * px + m[7] * py + m[8] * pz];
  };
  if (opt.mode === "mid") {
    for (let v = 0; v < nv; v++) out[v] = sampleLinear(vol, ...toVoxel(M[3 * v], M[3 * v + 1], M[3 * v + 2]));
    return out;
  }
  const n = Math.max(2, Math.round(opt.samples ?? 7));
  const inner = opt.innerMm ?? 0, outer = opt.outerMm ?? 0;
  const label = opt.mode === "label";
  const counts = new Map<number, number>();
  for (let v = 0; v < nv; v++) {
    const wx = W[3 * v], wy = W[3 * v + 1], wz = W[3 * v + 2];
    let dx = P[3 * v] - wx, dy = P[3 * v + 1] - wy, dz = P[3 * v + 2] - wz;
    const len = Math.hypot(dx, dy, dz);
    // path from white − inner·u to pial + outer·u (u = unit white → pial; medial wall: zero length, white point only)
    const ux = len > 1e-6 ? dx / len : 0, uy = len > 1e-6 ? dy / len : 0, uz = len > 1e-6 ? dz / len : 0;
    const sx = wx - inner * ux, sy = wy - inner * uy, sz = wz - inner * uz;
    dx += (inner + outer) * ux;
    dy += (inner + outer) * uy;
    dz += (inner + outer) * uz;
    let acc = opt.mode === "max" ? -Infinity : opt.mode === "min" ? Infinity : 0;
    let cnt = 0;
    counts.clear();
    for (let s = 0; s < n; s++) {
      const t = s / (n - 1);
      const [x, y, z] = toVoxel(sx + t * dx, sy + t * dy, sz + t * dz);
      const val = label ? sampleNearest(vol, x, y, z) : sampleLinear(vol, x, y, z);
      if (val !== val) continue;
      cnt++;
      switch (opt.mode) {
        case "mean":
          acc += val;
          break;
        case "max":
          if (val > acc) acc = val;
          break;
        case "min":
          if (val < acc) acc = val;
          break;
        case "absmax":
          if (Math.abs(val) > Math.abs(acc)) acc = val;
          break;
        case "label": {
          const l = Math.round(val);
          if (l !== 0) counts.set(l, (counts.get(l) ?? 0) + 1);
          break;
        }
      }
    }
    if (label) {
      let best = NaN, bestN = 0;
      for (const [l, c] of counts) if (c > bestN || (c === bestN && l < best)) [best, bestN] = [l, c];
      out[v] = best;
    } else out[v] = cnt === 0 ? NaN : opt.mode === "mean" ? acc / cnt : acc;
  }
  return out;
}

/** Values per vertex for every hemisphere of the asset. */
export function projectToSurface(asset: CortexSurfaceAsset, vol: SampledVolume, opt: ProjectionOptions): Float32Array[] {
  return asset.hemispheres.map((h) => projectHemisphere(h, vol, opt));
}

/**
 * Threshold for display: values with |v| < t (symmetric, for diverging scales such as z) or v < t become NaN.
 * t ≤ 0 or NaN keeps all values.
 */
export function applyThreshold(values: Float32Array, t: number, symmetric: boolean): Float32Array {
  if (!(t > 0)) return values;
  return values.map((v) => ((symmetric ? Math.abs(v) < t : v < t) ? NaN : v));
}

export type SpaceMatch = "exact" | "approx" | "none";

/**
 * Whether a dataset lives in the space of the surface asset (MNI152NLin2009cAsym): exact for the 2009c templates
 * and data transferred to them; approximate for other MNI/ICBM spaces (SPM, FSL); none for patient space.
 */
export function surfaceSpaceMatch(space: string | undefined): SpaceMatch {
  if (!space) return "none";
  const s = space.toLowerCase();
  if (s.includes("2009c")) return "exact";
  if (/mni|icbm|spm|fsl|nlin6|colin|talairach/.test(s)) return "approx";
  return "none";
}
