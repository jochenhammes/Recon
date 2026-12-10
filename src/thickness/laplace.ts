/**
 * Laplace method for cortical thickness (Jones et al., Hum Brain Mapp 2000): the potential φ solves ∇²φ = 0 in
 * the cortex with φ = 0 on the inner (white matter) and φ = 1 on the outer (CSF/pial) boundary. Its normalised
 * gradient gives the streamlines across the cortex along which eulerThickness.ts measures the thickness.
 *
 * Voxel grid with isotropic spacing (the conformed 1 mm grid), index x + nx·(y + ny·z), 6-neighbourhood.
 *
 * Buried sulci: where the banks of a sulcus touch without visible CSF, the segmentation shows one thick cortex
 * between two white-matter surfaces. The distance to the white matter then has a ridge inside the cortex
 * (the "skeleton" of the merged banks, cf. Hutton et al., NeuroImage 2008; CAT12 projection-based thickness);
 * ridge voxels are used as additional outer boundary so each bank is measured on its own.
 */
import { distanceMap } from "../segmentation/metrics";

export type Dims = [number, number, number];

/** Neighbour codes in `nb` for voxels outside the cortex domain. */
export const INNER = -1;
export const OUTER = -2;
/** Ridge (virtual pial surface) inside merged sulcal banks. */
export const RIDGE = -3;

/** FreeSurfer labels counted as inner boundary: white matter and the deep structures it encloses. */
const INNER_LABELS = new Set([2, 41, 77, 4, 5, 43, 44, 10, 11, 12, 13, 49, 50, 51, 52, 26, 58, 28, 60, 31, 63, 17, 18, 53, 54, 14]);
export const isInnerLabel = (l: number) => INNER_LABELS.has(l);
export const isCortexLabel = (l: number) => l >= 1000 && l < 3000;
const hemi = (l: number) => (l >= 2000 ? 1 : 0);

export interface CortexDomain {
  dims: Dims;
  spacing: number;
  /** Voxel index of every cortex voxel (domain order). */
  vox: Int32Array;
  /** Domain index per voxel (−1 outside). */
  index: Int32Array;
  /** 6 neighbours per domain voxel: domain index ≥ 0, or INNER / OUTER / RIDGE. Order −x, +x, −y, +y, −z, +z. */
  nb: Int32Array;
  /** Ridge voxels (part of the cortex but used as outer boundary); value 1, or 2 if the ridge is 2 voxels wide. */
  ridge: Uint8Array;
}

/**
 * Cortex domain from a label map. Cortex = labels 1000–2999; inner boundary = white matter and enclosed deep
 * structures; everything else (background, CSF, cerebellum, brain stem, cortex of the other hemisphere) is outer.
 */
export function cortexDomain(labels: ArrayLike<number>, dims: Dims, spacing = 1, detectRidges = true): CortexDomain {
  const [nx, ny, nz] = dims;
  const total = nx * ny * nz;
  const steps = [-1, 1, -nx, nx, -nx * ny, nx * ny];
  const inBounds = (v: number, d: number) => {
    const x = v % nx, y = Math.floor(v / nx) % ny, z = Math.floor(v / (nx * ny));
    return d === 0 ? x > 0 : d === 1 ? x < nx - 1 : d === 2 ? y > 0 : d === 3 ? y < ny - 1 : d === 4 ? z > 0 : z < nz - 1;
  };
  const ctx = new Uint8Array(total);
  let n = 0;
  for (let v = 0; v < total; v++)
    if (isCortexLabel(labels[v])) {
      ctx[v] = 1;
      n++;
    }

  // Ridges of the distance to the inner boundary inside the cortex (merged sulcal banks).
  const ridgeAt = new Uint8Array(total);
  if (detectRidges && n) {
    const inner = new Uint8Array(total);
    for (let v = 0; v < total; v++) inner[v] = isInnerLabel(labels[v]) ? 1 : 0;
    const d = distanceMap(inner, dims, [spacing, spacing, spacing]);
    const touchesOuter = (v: number) => {
      for (let q = 0; q < 6; q++) {
        if (!inBounds(v, q)) return true;
        const w = v + steps[q];
        if (!ctx[w] && !inner[w]) return true;
        if (ctx[w] && hemi(labels[w]) !== hemi(labels[v])) return true;
      }
      return false;
    };
    // A ridge is a 1-D maximum of the distance profile along a grid axis (plateaus of two voxels allowed) that
    // drops by at least 0.8 voxel two steps away on both sides; this ignores the small ripples of the distance
    // map along voxelised (convex) boundaries.
    const at = (v: number, a: number, k: number) => {
      const x = v % nx, y = Math.floor(v / nx) % ny, z = Math.floor(v / (nx * ny));
      const c = [x, y, z];
      c[a] += k;
      if (c[a] < 0 || c[a] >= dims[a]) return -1;
      return v + k * [1, nx, nx * ny][a];
    };
    for (let v = 0; v < total; v++) {
      if (!ctx[v] || d[v] < 1.5 * spacing || touchesOuter(v)) continue;
      for (let a = 0; a < 3; a++) {
        const p = at(v, a, -1), q = at(v, a, 1);
        if (p < 0 || q < 0 || !ctx[p] || !ctx[q]) continue;
        if (!(d[v] >= d[p] && d[v] >= d[q] && (d[v] > d[p] || d[v] > d[q]))) continue;
        // drop two steps beyond v, or beyond the plateau partner on a two-voxel plateau
        const far = (k: number, near: number) => at(v, a, d[near] === d[v] ? 3 * k : 2 * k);
        const fp = far(-1, p), fq = far(1, q);
        if (fp < 0 || fq < 0) continue;
        const drop = 0.8 * spacing;
        if (d[v] - d[fp] >= drop && d[v] - d[fq] >= drop) {
          ridgeAt[v] = a + 1;
          break;
        }
      }
    }
  }

  // Domain = cortex without ridge voxels.
  const index = new Int32Array(total).fill(-1);
  let m = 0;
  for (let v = 0; v < total; v++) if (ctx[v] && !ridgeAt[v]) index[v] = m++;
  const vox = new Int32Array(m);
  for (let v = 0; v < total; v++) if (index[v] >= 0) vox[index[v]] = v;
  const nb = new Int32Array(6 * m);
  for (let i = 0; i < m; i++) {
    const v = vox[i];
    for (let q = 0; q < 6; q++) {
      let code = OUTER;
      if (inBounds(v, q)) {
        const w = v + steps[q];
        const l = labels[w];
        if (index[w] >= 0) code = hemi(l) === hemi(labels[v]) ? index[w] : OUTER;
        else if (ridgeAt[w]) code = RIDGE;
        else if (isInnerLabel(l)) code = INNER;
      }
      nb[6 * i + q] = code;
    }
  }
  // Ridge width: a ridge voxel with a ridge neighbour across the ridge (along its axis) lies half a voxel before
  // the virtual pial surface.
  const ridge = new Uint8Array(total);
  for (let v = 0; v < total; v++)
    if (ridgeAt[v]) {
      const a = ridgeAt[v] - 1;
      const pair = (inBounds(v, 2 * a) && ridgeAt[v + steps[2 * a]] > 0) || (inBounds(v, 2 * a + 1) && ridgeAt[v + steps[2 * a + 1]] > 0);
      ridge[v] = pair ? 2 : 1;
    }
  return { dims, spacing, vox, index, nb, ridge };
}

/**
 * Laplace potential in the domain (successive over-relaxation, Gauss–Seidel order); 0 at INNER, 1 at OUTER and
 * RIDGE neighbours. Iterates until the largest change is below `tol` or `maxIter` is reached.
 */
export function laplacePotential(dom: CortexDomain, opt: { tol?: number; maxIter?: number; omega?: number } = {}): Float32Array {
  const { nb } = dom;
  const m = dom.vox.length;
  const tol = opt.tol ?? 1e-4;
  const maxIter = opt.maxIter ?? 2000;
  const omega = opt.omega ?? 1.8;
  const phi = new Float32Array(m).fill(0.5);
  // constant part (boundary neighbours) per voxel
  const bsum = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    let s = 0;
    for (let q = 0; q < 6; q++) {
      const c = nb[6 * i + q];
      if (c === OUTER || c === RIDGE) s += 1;
    }
    bsum[i] = s;
  }
  for (let it = 0; it < maxIter; it++) {
    let maxDelta = 0;
    for (let i = 0; i < m; i++) {
      let s = bsum[i];
      const o = 6 * i;
      for (let q = 0; q < 6; q++) {
        const c = nb[o + q];
        if (c >= 0) s += phi[c];
      }
      const next = phi[i] + omega * (s / 6 - phi[i]);
      const delta = Math.abs(next - phi[i]);
      if (delta > maxDelta) maxDelta = delta;
      phi[i] = next;
    }
    if (maxDelta < tol) break;
  }
  return phi;
}
