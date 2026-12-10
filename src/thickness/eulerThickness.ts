/**
 * Eulerian cortical thickness (Yezzi & Prince, IEEE TMI 2003): with the unit tangent field T = ∇φ/|∇φ| of the
 * Laplace potential, the lengths L0 (from the inner boundary) and L1 (to the outer boundary) along the streamlines
 * solve the first-order PDEs  ∇L0·T = 1  and  −∇L1·T = 1 ; thickness = L0 + L1. Upwind differences, solved in
 * order of increasing (L0) or decreasing (L1) potential, then refined by Gauss–Seidel sweeps.
 *
 * Boundaries lie on the faces of the cortex voxels. A cortex voxel next to the inner (L0) or outer (L1) boundary
 * starts with the distance from its centre to the boundary face along the streamline's normal component,
 * (h/2)·max|Tₐ| over its boundary faces: exact for voxelised planes of any orientation (a staircase with normal n
 * lies (h/2)·|nₐ| from the centres of its first voxel layer). Upwinding from boundary nodes at −h/2 instead
 * underestimates oblique boundaries by 0.3–0.6 mm; see thickness.test.ts for the phantom accuracy.
 * A ridge voxel of merged sulcal banks (laplace.ts) is the virtual pial surface itself (node value 0), or half a
 * voxel before it if the ridge is two voxels wide (node value +h/2).
 */
import { type CortexDomain, cortexDomain, type Dims, INNER, laplacePotential, OUTER, RIDGE } from "./laplace";

export interface ThicknessResult {
  dims: Dims;
  /** Thickness in mm per cortex voxel (NaN elsewhere). */
  thickness: Float32Array;
  /** Laplace potential 0 (white matter) … 1 (pial) per cortex voxel (NaN elsewhere). */
  potential: Float32Array;
  /** 1 for cortex voxels on the mid-cortical layer (where φ crosses 0.5); used for surface-like averages. */
  midLayer: Uint8Array;
  /** Number of ridge voxels (buried sulcal banks). */
  ridgeVoxels: number;
}

export interface ThicknessOptions {
  spacing?: number;
  /** Upper limit (mm); FreeSurfer uses 5 mm. */
  maxMm?: number;
  detectRidges?: boolean;
  onProgress?: (fraction: number, stage: "laplace" | "streamlines") => void;
}

/** Unit tangent of the potential gradient per domain voxel (central differences, boundary values 0 / 1). */
function tangents(dom: CortexDomain, phi: Float32Array): Float32Array {
  const m = dom.vox.length;
  const T = new Float32Array(3 * m);
  const val = (c: number) => (c >= 0 ? phi[c] : c === INNER ? 0 : 1);
  for (let i = 0; i < m; i++) {
    const o = 6 * i;
    let gx = val(dom.nb[o + 1]) - val(dom.nb[o]);
    let gy = val(dom.nb[o + 3]) - val(dom.nb[o + 2]);
    let gz = val(dom.nb[o + 5]) - val(dom.nb[o + 4]);
    const g = Math.hypot(gx, gy, gz);
    if (g > 1e-12) {
      gx /= g;
      gy /= g;
      gz /= g;
    }
    T[3 * i] = gx;
    T[3 * i + 1] = gy;
    T[3 * i + 2] = gz;
  }
  return T;
}

/**
 * Solves one of the two length equations. `forward`: L0 (upwind neighbour against T, boundary INNER);
 * otherwise L1 (neighbour along T, boundaries OUTER and RIDGE).
 */
function streamLength(dom: CortexDomain, T: Float32Array, order: Int32Array, forward: boolean, ridgeValue: (i: number, q: number) => number): Float32Array {
  const m = dom.vox.length;
  const h = dom.spacing;
  const L = new Float32Array(m).fill(NaN);
  // start values next to the boundary
  const fixed = new Uint8Array(m);
  const start = forward ? INNER : OUTER;
  for (let i = 0; i < m; i++) {
    let best = -1;
    for (let q = 0; q < 6; q++) if (dom.nb[6 * i + q] === start) best = Math.max(best, Math.abs(T[3 * i + (q >> 1)]));
    if (best < 0) continue;
    L[i] = (h / 2) * best;
    fixed[i] = 1;
  }
  const sweep = () => {
    let maxDelta = 0;
    for (let r = 0; r < m; r++) {
      const i = order[r];
      if (fixed[i]) continue;
      let num = h;
      let den = 0;
      for (let a = 0; a < 3; a++) {
        const t = T[3 * i + a];
        if (t === 0) continue;
        // neighbour index q: 2a (−) or 2a+1 (+); L0 looks against T, L1 along T
        const q = 2 * a + ((t > 0) === forward ? 0 : 1);
        const c = dom.nb[6 * i + q];
        let lv: number;
        if (c >= 0) {
          lv = L[c];
          if (Number.isNaN(lv)) continue;
        } else if (!forward && c === RIDGE) lv = ridgeValue(i, q);
        else continue;
        const w = Math.abs(t);
        num += w * lv;
        den += w;
      }
      if (den === 0) continue;
      const next = num / den;
      const prev = L[i];
      L[i] = next;
      const d = Number.isNaN(prev) ? Infinity : Math.abs(next - prev);
      if (d > maxDelta) maxDelta = d;
    }
    return maxDelta;
  };
  for (let it = 0; it < 100; it++) if (sweep() < 1e-4) break;
  return L;
}

/** Cortical thickness from a label map (FreeSurfer labels; see laplace.ts for the boundary classes). */
export function corticalThickness(labels: ArrayLike<number>, dims: Dims, opt: ThicknessOptions = {}): ThicknessResult {
  const h = opt.spacing ?? 1;
  const maxMm = opt.maxMm ?? 5;
  const dom = cortexDomain(labels, dims, h, opt.detectRidges ?? true);
  opt.onProgress?.(0, "laplace");
  const phi = laplacePotential(dom);
  opt.onProgress?.(0.5, "streamlines");
  const T = tangents(dom, phi);
  const m = dom.vox.length;
  const up = Int32Array.from({ length: m }, (_, i) => i).sort((a, b) => phi[a] - phi[b]);
  const down = up.slice().reverse();
  const [nx, ny] = dims;
  const steps = [-1, 1, -nx, nx, -nx * ny, nx * ny];
  const ridgeValue = (i: number, q: number) => (dom.ridge[dom.vox[i] + steps[q]] === 2 ? h / 2 : 0);
  const L0 = streamLength(dom, T, up, true, ridgeValue);
  const L1 = streamLength(dom, T, down, false, ridgeValue);

  const total = dims[0] * dims[1] * dims[2];
  const thickness = new Float32Array(total).fill(NaN);
  const potential = new Float32Array(total).fill(NaN);
  const midLayer = new Uint8Array(total);
  for (let i = 0; i < m; i++) {
    const v = dom.vox[i];
    potential[v] = phi[i];
    const t = L0[i] + L1[i];
    if (Number.isFinite(t)) thickness[v] = Math.min(maxMm, Math.max(0, t));
    if (phi[i] >= 0.5)
      for (let q = 0; q < 6; q++) {
        const c = dom.nb[6 * i + q];
        if (c === INNER || (c >= 0 && phi[c] < 0.5)) {
          midLayer[v] = 1;
          break;
        }
      }
  }
  // Ridge voxels and voxels without a streamline: mean of the neighbouring cortex thickness (same hemisphere).
  let ridgeVoxels = 0;
  for (let v = 0; v < total; v++) if (dom.ridge[v]) ridgeVoxels++;
  for (let pass = 0; pass < 3; pass++) {
    const fill: [number, number][] = [];
    for (let v = 0; v < total; v++) {
      const isCtx = dom.index[v] >= 0 || dom.ridge[v] > 0;
      if (!isCtx || !Number.isNaN(thickness[v])) continue;
      let s = 0, n = 0;
      for (const st of steps) {
        const w = v + st;
        if (w < 0 || w >= total || Math.abs((w % nx) - (v % nx)) > 1) continue;
        const t = thickness[w];
        if (!Number.isNaN(t) && (dom.index[w] >= 0 || dom.ridge[w]) && (labels[w] >= 2000) === (labels[v] >= 2000)) {
          s += t;
          n++;
        }
      }
      if (n) fill.push([v, s / n]);
    }
    for (const [v, t] of fill) thickness[v] = t;
    if (!fill.length) break;
  }
  opt.onProgress?.(1, "streamlines");
  return { dims, thickness, potential, midLayer, ridgeVoxels };
}
