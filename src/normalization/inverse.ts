/**
 * Inverse of a spatial normalization: for points in the subject's patient space (LPS, mm) the position in the
 * template (standard) space – the counterpart of SPM's iy_*.nii. Used to bring any standard-space dataset (z-maps,
 * SUVR, parametric maps, atlases) back onto a patient-space grid.
 *
 * The normalization stores the pull-back field y (template voxel → subject position). For a subject point p the
 * template point x with y(x) = p is found by a fixed-point iteration started at the affine estimate
 * (x ← x + L·(p − y(x)), L = linear part of subject → template), with step halving when the residual grows. The
 * inverse is computed once on a coarse helper grid (2 mm, axis-aligned in subject space, covering the template box
 * mapped into the subject) and stored as the residual against the affine part; any target grid then gets its
 * positions by trilinear interpolation of that smooth residual (as `resampleField` does forwards).
 */
import { type Vec3, voxelToWorld, worldToVoxelTransform } from "../core/geometry";
import { type Mat4, applyMat4, invert4 } from "../core/transform";
import type { TargetGrid } from "../resample/resample";
import type { Normalization } from "./model";

export interface InverseField {
  /** Coarse helper grid (subject / patient world, LPS, axis-aligned). */
  grid: TargetGrid;
  /** Template position minus affine estimate (xyz interleaved) per node; NaN = no inverse there. */
  residual: Float32Array;
  /** Subject → template world (affine part; estimated from the field for imported normalizations). */
  affine: Mat4;
  /** Share of nodes mapping into the template without a converged inverse (folding, invalid field values). */
  unresolvedFraction: number;
  /** |y(x) − p| of the converged nodes (mm). */
  residualMedianMm: number;
  residualP99Mm: number;
}

/** An inverse field loaded from a file (SPM / CAT12 iy_*.nii): kept in the project, it cannot be recomputed. */
export interface ImportedInverse {
  id: string;
  /** File name. */
  name: string;
  subjectId: string;
  templateName: string;
  inverse: InverseField;
}

export interface InverseOptions {
  /** Node spacing of the helper grid (mm). */
  spacingMm?: number;
  /** Margin around the template box mapped into the subject (mm). */
  marginMm?: number;
  /** Convergence tolerance and limit for "resolved" (mm). */
  toleranceMm?: number;
  acceptMm?: number;
  maxIterations?: number;
}

const DEFAULTS: Required<InverseOptions> = { spacingMm: 2, marginMm: 12, toleranceMm: 0.02, acceptMm: 0.5, maxIterations: 40 };

/** Positions this far out (imported fields mark voxels without a mapping like this) are not a valid mapping. */
const FAR = 1e6;

/**
 * Affine part of a normalization (subject → template world). For computed normalizations it is stored; for imported
 * fields (identity) it is fitted to the field by least squares: y(x) ≈ B·x + c over valid voxels, A = [B c]⁻¹.
 */
export function normalizationAffine(n: Normalization): Mat4 {
  return n.kind !== "imported" ? n.affine : invert4(fitAffine(n.grid, n.field));
}

/**
 * Least-squares affine fit of a position field over its valid voxels: field(w) ≈ B·w (w = voxel world). Used for the
 * affine part of imported y_ (subject ← template) and iy_ fields (template ← subject).
 */
export function fitAffine(grid: TargetGrid, field: Float32Array): Mat4 {
  const { nx, ny, nz, geometry } = grid;
  const step = Math.max(1, Math.round(Math.cbrt((nx * ny * nz) / 40000)));
  // normal equations: X = [x y z 1], targets y components
  const XtX = new Float64Array(16), XtY = new Float64Array(12);
  for (let k = 0; k < nz; k += step)
    for (let j = 0; j < ny; j += step)
      for (let i = 0; i < nx; i += step) {
        const o = 3 * ((k * ny + j) * nx + i);
        const fx = field[o], fy = field[o + 1], fz = field[o + 2];
        if (!(Math.abs(fx) < FAR && Math.abs(fy) < FAR && Math.abs(fz) < FAR)) continue;
        const w = voxelToWorld(geometry, i, j, k);
        const x = [w[0], w[1], w[2], 1];
        for (let a = 0; a < 4; a++) {
          for (let b = 0; b < 4; b++) XtX[4 * a + b] += x[a] * x[b];
          XtY[3 * a] += x[a] * fx;
          XtY[3 * a + 1] += x[a] * fy;
          XtY[3 * a + 2] += x[a] * fz;
        }
      }
  const coef = solve4(XtX, XtY); // 4×3: rows = x, y, z, 1
  return [coef[0], coef[3], coef[6], coef[9], coef[1], coef[4], coef[7], coef[10], coef[2], coef[5], coef[8], coef[11], 0, 0, 0, 1];
}

/**
 * Inverse field from an SPM / CAT12 iy_*.nii (parsed: grid in subject space, values = template positions, LPS):
 * stored like a computed inverse as the residual against its affine fit.
 */
export function inverseFromField(grid: TargetGrid, field: Float32Array): InverseField {
  const A = fitAffine(grid, field);
  const { nx, ny, nz, geometry } = grid;
  const residual = new Float32Array(field.length).fill(NaN);
  let invalid = 0;
  for (let k = 0, o = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++, o += 3) {
        if (!(Math.abs(field[o]) < FAR && Math.abs(field[o + 1]) < FAR && Math.abs(field[o + 2]) < FAR)) {
          invalid++;
          continue;
        }
        const a = applyMat4(A, voxelToWorld(geometry, i, j, k));
        residual[o] = field[o] - a[0];
        residual[o + 1] = field[o + 1] - a[1];
        residual[o + 2] = field[o + 2] - a[2];
      }
  return { grid, residual, affine: A, unresolvedFraction: invalid / (nx * ny * nz), residualMedianMm: NaN, residualP99Mm: NaN };
}

/** Solves the 4×4 system M·X = R for three right-hand sides (Gaussian elimination with pivoting). */
function solve4(M: Float64Array, R: Float64Array): number[] {
  const a = Array.from({ length: 4 }, (_, r) => [M[4 * r], M[4 * r + 1], M[4 * r + 2], M[4 * r + 3], R[3 * r], R[3 * r + 1], R[3 * r + 2]]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    if (Math.abs(a[c][c]) < 1e-12) throw new Error("singular field");
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      for (let k = c; k < 7; k++) a[r][k] -= f * a[c][k];
    }
  }
  const out: number[] = [];
  for (let r = 0; r < 4; r++) for (let k = 0; k < 3; k++) out.push(a[r][4 + k] / a[r][r]);
  return out;
}

/** Trilinear sampler of the pull-back field at template world positions (clamped to the grid). */
function fieldSampler(n: Normalization) {
  const { nx, ny, nz } = n.grid;
  const t = worldToVoxelTransform(n.grid.geometry);
  const m = t.m, [ox, oy, oz] = t.origin;
  const f = n.field;
  const out: Vec3 = [0, 0, 0];
  return {
    /** Sets `out` to y(x); returns false when x lies outside the grid by more than half a voxel. */
    sample(x: number, y: number, z: number): boolean {
      const px = x - ox, py = y - oy, pz = z - oz;
      let i = m[0] * px + m[1] * py + m[2] * pz;
      let j = m[3] * px + m[4] * py + m[5] * pz;
      let k = m[6] * px + m[7] * py + m[8] * pz;
      const inside = i >= -0.5 && j >= -0.5 && k >= -0.5 && i <= nx - 0.5 && j <= ny - 0.5 && k <= nz - 0.5;
      i = i < 0 ? 0 : i > nx - 1 ? nx - 1 : i;
      j = j < 0 ? 0 : j > ny - 1 ? ny - 1 : j;
      k = k < 0 ? 0 : k > nz - 1 ? nz - 1 : k;
      const i0 = Math.min(Math.floor(i), nx - 2 < 0 ? 0 : nx - 2), j0 = Math.min(Math.floor(j), ny - 2 < 0 ? 0 : ny - 2), k0 = Math.min(Math.floor(k), nz - 2 < 0 ? 0 : nz - 2);
      const i1 = Math.min(i0 + 1, nx - 1), j1 = Math.min(j0 + 1, ny - 1), k1 = Math.min(k0 + 1, nz - 1);
      const fx = i - i0, fy = j - j0, fz = k - k0;
      const b000 = 3 * ((k0 * ny + j0) * nx + i0), b100 = 3 * ((k0 * ny + j0) * nx + i1);
      const b010 = 3 * ((k0 * ny + j1) * nx + i0), b110 = 3 * ((k0 * ny + j1) * nx + i1);
      const b001 = 3 * ((k1 * ny + j0) * nx + i0), b101 = 3 * ((k1 * ny + j0) * nx + i1);
      const b011 = 3 * ((k1 * ny + j1) * nx + i0), b111 = 3 * ((k1 * ny + j1) * nx + i1);
      for (let c = 0; c < 3; c++) {
        const c00 = f[b000 + c] + (f[b100 + c] - f[b000 + c]) * fx;
        const c10 = f[b010 + c] + (f[b110 + c] - f[b010 + c]) * fx;
        const c01 = f[b001 + c] + (f[b101 + c] - f[b001 + c]) * fx;
        const c11 = f[b011 + c] + (f[b111 + c] - f[b011 + c]) * fx;
        const c0 = c00 + (c10 - c00) * fy, c1 = c01 + (c11 - c01) * fy;
        out[c] = c0 + (c1 - c0) * fz;
      }
      return inside;
    },
    out,
  };
}

/** Helper grid: axis-aligned (LPS) box in the subject covering the template box mapped by A⁻¹, plus a margin. */
function helperGrid(n: Normalization, A: Mat4, spacing: number, margin: number): TargetGrid {
  const { nx, ny, nz, geometry } = n.grid;
  const Ainv = invert4(A);
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const i of [-0.5, nx - 0.5])
    for (const j of [-0.5, ny - 0.5])
      for (const k of [-0.5, nz - 0.5]) {
        const p = applyMat4(Ainv, voxelToWorld(geometry, i, j, k));
        for (let c = 0; c < 3; c++) {
          lo[c] = Math.min(lo[c], p[c] - margin);
          hi[c] = Math.max(hi[c], p[c] + margin);
        }
      }
  const dims = [0, 1, 2].map((c) => Math.max(2, Math.ceil((hi[c] - lo[c]) / spacing) + 1));
  return { nx: dims[0], ny: dims[1], nz: dims[2], geometry: { origin: lo, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], spacing: [spacing, spacing, spacing] } };
}

/** Computes the inverse of a normalization on the coarse helper grid. */
export function invertNormalization(n: Normalization, options: InverseOptions = {}, onProgress?: (fraction: number) => void): InverseField {
  const o = { ...DEFAULTS, ...options };
  const A = normalizationAffine(n);
  const L = [A[0], A[1], A[2], A[4], A[5], A[6], A[8], A[9], A[10]];
  const grid = helperGrid(n, A, o.spacingMm, o.marginMm);
  const { nx, ny, nz } = grid;
  const residual = new Float32Array(nx * ny * nz * 3).fill(NaN);
  const s = fieldSampler(n);
  const y = s.out;
  const tw = worldToVoxelTransform(n.grid.geometry);
  const inTemplate = (x: Vec3) => {
    const v = [0, 1, 2].map((r) => tw.m[3 * r] * (x[0] - tw.origin[0]) + tw.m[3 * r + 1] * (x[1] - tw.origin[1]) + tw.m[3 * r + 2] * (x[2] - tw.origin[2]));
    return v[0] >= 0 && v[1] >= 0 && v[2] >= 0 && v[0] <= n.grid.nx - 1 && v[1] <= n.grid.ny - 1 && v[2] <= n.grid.nz - 1;
  };
  const errs: number[] = [];
  let considered = 0, unresolved = 0;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const p = voxelToWorld(grid.geometry, i, j, k);
        const a = applyMat4(A, p);
        let x0 = a[0], x1 = a[1], x2 = a[2];
        let ok = s.sample(x0, x1, x2);
        let dx = p[0] - y[0], dy = p[1] - y[1], dz = p[2] - y[2];
        let err = Math.hypot(dx, dy, dz);
        let step = 1;
        for (let it = 0; it < o.maxIterations && err > o.toleranceMm && Number.isFinite(err); it++) {
          const ux = L[0] * dx + L[1] * dy + L[2] * dz, uy = L[3] * dx + L[4] * dy + L[5] * dz, uz = L[6] * dx + L[7] * dy + L[8] * dz;
          // step halving: accept the update only if the residual shrinks
          let accepted = false;
          for (let h = 0; h < 6; h++) {
            const c0 = x0 + step * ux, c1 = x1 + step * uy, c2 = x2 + step * uz;
            const inside = s.sample(c0, c1, c2);
            const ex = p[0] - y[0], ey = p[1] - y[1], ez = p[2] - y[2];
            const e = Math.hypot(ex, ey, ez);
            if (e < err) {
              x0 = c0;
              x1 = c1;
              x2 = c2;
              dx = ex;
              dy = ey;
              dz = ez;
              err = e;
              ok = inside;
              accepted = true;
              step = Math.min(1, step * 2);
              break;
            }
            step /= 2;
          }
          if (!accepted) break;
        }
        // only points whose (approximate) solution lies inside the template count: outside it there are no data
        const inside = inTemplate([x0, x1, x2]);
        if (inside) considered++;
        if (ok && err <= o.acceptMm) {
          const q = 3 * ((k * ny + j) * nx + i);
          residual[q] = x0 - a[0];
          residual[q + 1] = x1 - a[1];
          residual[q + 2] = x2 - a[2];
          if (inside) errs.push(err);
        } else if (inside) unresolved++;
      }
    onProgress?.((k + 1) / nz);
  }
  errs.sort((p, q) => p - q);
  const pct = (f: number) => (errs.length ? errs[Math.min(errs.length - 1, Math.floor(f * errs.length))] : NaN);
  return { grid, residual, affine: A, unresolvedFraction: considered ? unresolved / considered : 0, residualMedianMm: pct(0.5), residualP99Mm: pct(0.99) };
}

/**
 * Template positions (xyz interleaved) for every voxel of a target grid in patient space. `targetToSubject` maps the
 * target's own world into the subject's native world (both placements in the reference world:
 * subjectMatrix⁻¹ · targetMatrix). Voxels without an inverse get NaN.
 */
export function inversePositions(inv: InverseField, target: TargetGrid, targetToSubject: Mat4, onProgress?: (fraction: number) => void): Float32Array {
  const { nx, ny, nz } = target;
  const out = new Float32Array(nx * ny * nz * 3);
  const at = inverseSampler(inv);
  const T = targetToSubject;
  let o = 0;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++, o += 3) at(applyMat4(T, voxelToWorld(target.geometry, i, j, k)), out, o);
    onProgress?.((k + 1) / nz);
  }
  return out;
}

/** Template positions for explicit subject points (xyz interleaved, subject native world); NaN without inverse. */
export function inverseAtPoints(inv: InverseField, points: Float32Array): Float32Array {
  const out = new Float32Array(points.length);
  const at = inverseSampler(inv);
  for (let o = 0; o < points.length; o += 3) at([points[o], points[o + 1], points[o + 2]], out, o);
  return out;
}

/** Evaluates the inverse at a subject point p: affine estimate plus the trilinear residual of the helper grid. */
function inverseSampler(inv: InverseField) {
  const g = inv.grid;
  const hw = worldToVoxelTransform(g.geometry);
  const r = inv.residual;
  const A = inv.affine;
  return (p: Vec3, out: Float32Array, o: number) => {
    const hx = hw.m[0] * (p[0] - hw.origin[0]) + hw.m[1] * (p[1] - hw.origin[1]) + hw.m[2] * (p[2] - hw.origin[2]);
    const hy = hw.m[3] * (p[0] - hw.origin[0]) + hw.m[4] * (p[1] - hw.origin[1]) + hw.m[5] * (p[2] - hw.origin[2]);
    const hz = hw.m[6] * (p[0] - hw.origin[0]) + hw.m[7] * (p[1] - hw.origin[1]) + hw.m[8] * (p[2] - hw.origin[2]);
    if (!(hx >= 0 && hy >= 0 && hz >= 0 && hx <= g.nx - 1 && hy <= g.ny - 1 && hz <= g.nz - 1)) {
      out[o] = out[o + 1] = out[o + 2] = NaN;
      return;
    }
    const x0 = Math.min(Math.floor(hx), g.nx - 2), y0 = Math.min(Math.floor(hy), g.ny - 2), z0 = Math.min(Math.floor(hz), g.nz - 2);
    const fx = hx - x0, fy = hy - y0, fz = hz - z0;
    // weighted mean over the valid corners (a missing corner only at the edge of the inverse's domain)
    let w = 0, sx = 0, sy = 0, sz = 0;
    for (let c = 0; c < 8; c++) {
      const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
      const q = 3 * (((z0 + dz) * g.ny + (y0 + dy)) * g.nx + (x0 + dx));
      if (Number.isNaN(r[q])) continue;
      const wc = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
      w += wc;
      sx += wc * r[q];
      sy += wc * r[q + 1];
      sz += wc * r[q + 2];
    }
    if (w < 0.5) {
      out[o] = out[o + 1] = out[o + 2] = NaN;
      return;
    }
    const a = applyMat4(A, p);
    out[o] = a[0] + sx / w;
    out[o + 1] = a[1] + sy / w;
    out[o + 2] = a[2] + sz / w;
  };
}
