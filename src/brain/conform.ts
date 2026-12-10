import { applyWorldToVoxel, type Vec3, type VolumeGeometry, volumeCenter, worldToVoxelTransform } from "../core/geometry";
import { resampleInto, type TargetGrid } from "../resample/resample";
import type { VoxelGrid } from "../viewer/types";

/**
 * "Conformed" brain grid as FastSurfer uses it (Henschel et al. 2020, Deep-MI/FastSurfer, Apache-2.0):
 * 256³ voxels of 1 mm in LIA orientation (index i → left, j → inferior, k → anterior), centred on the centre of
 * the input image, intensities linearly scaled to 0–255 (robust upper limit) and rounded to integers.
 */
export const CONFORM_SIZE = 256;

export interface Conformed {
  /** 256³ intensities 0–255, i fastest (index i + 256·(j + 256·k)). */
  data: Uint8Array;
  grid: TargetGrid;
  /** Intensity scaling that was applied: value = clip(round(scale · (x − srcMin)), 0, 255). */
  srcMin: number;
  scale: number;
}

/** Conformed grid (LPS world coordinates of this app) centred on `center`. */
export function conformedGrid(center: Vec3, size = CONFORM_SIZE): TargetGrid {
  // LIA: i → patient left (+x in LPS), j → inferior (−z), k → anterior (−y)
  const axes: [Vec3, Vec3, Vec3] = [
    [1, 0, 0],
    [0, 0, -1],
    [0, -1, 0],
  ];
  const h = (size - 1) / 2;
  const origin: Vec3 = [center[0] - h * (axes[0][0] + axes[1][0] + axes[2][0]), center[1] - h * (axes[0][1] + axes[1][1] + axes[2][1]), center[2] - h * (axes[0][2] + axes[1][2] + axes[2][2])];
  const geometry: VolumeGeometry = { origin, axes, spacing: [1, 1, 1] };
  return { nx: size, ny: size, nz: size, geometry };
}

/**
 * FastSurfer's robust intensity scaling (`getscale` in conform.py): 1000-bin histogram between the minimum and
 * maximum; the lower limit is the minimum (f_low = 0), the upper limit the bin edge below which all but 0.1 % of
 * the non-zero voxels lie (f_high = 0.999).
 */
export function robustScale(data: ArrayLike<number>, dstMax = 255, fHigh = 0.999): { srcMin: number; scale: number } {
  let mn = Infinity;
  let mx = -Infinity;
  let nonzero = 0;
  const n = data.length;
  for (let i = 0; i < n; i++) {
    const v = data[i];
    if (!Number.isFinite(v)) continue;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
    if (Math.abs(v) >= 1e-15) nonzero++;
  }
  if (!(mx > mn)) return { srcMin: mn, scale: 1 };
  const bins = 1000;
  const hist = new Float64Array(bins);
  const w = (mx - mn) / bins;
  for (let i = 0; i < n; i++) {
    const v = data[i];
    if (!Number.isFinite(v)) continue;
    // numpy.histogram: last bin is closed on the right
    hist[Math.min(bins - 1, Math.floor((v - mn) / w))]++;
  }
  const cum = new Float64Array(bins + 1);
  for (let b = 0; b < bins; b++) cum[b + 1] = cum[b] + hist[b];
  const upperCutoff = n - Math.trunc((1 - fHigh) * nonzero);
  let hi = -1;
  for (let b = 0; b <= bins; b++)
    if (cum[b] >= upperCutoff) {
      hi = b - 2;
      break;
    }
  // index −1 is the last edge (numpy semantics)
  const edge = (b: number) => mn + (b < 0 ? bins + 1 + b : b) * w;
  const srcMax = edge(hi);
  const srcMin = mn;
  return { srcMin, scale: srcMax === srcMin ? 1 : dstMax / (srcMax - srcMin) };
}

/** Resamples a T1 onto the conformed grid (trilinear) and scales it like FastSurfer. */
export function conformT1(t1: VoxelGrid, onProgress?: (f: number) => void): Conformed {
  const grid = conformedGrid(volumeCenter(t1.geometry, [t1.nx, t1.ny, t1.nz]));
  const w2v = worldToVoxelTransform(t1.geometry);
  const mapped = resampleInto(t1, w2v, grid, "linear", onProgress);
  const { srcMin, scale } = robustScale(t1.data);
  const data = new Uint8Array(mapped.length);
  // source voxel index of conformed voxel (i, j, k) = p0 + i·di + j·dj + k·dk
  const g = grid.geometry;
  const p0 = applyWorldToVoxel(w2v, g.origin);
  const step = (a: Vec3) => {
    const q = applyWorldToVoxel(w2v, [g.origin[0] + a[0], g.origin[1] + a[1], g.origin[2] + a[2]]);
    return [q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]];
  };
  const [di, dj, dk] = [step(g.axes[0]), step(g.axes[1]), step(g.axes[2])];
  const lim = [t1.nx - 1 + 1e-6, t1.ny - 1 + 1e-6, t1.nz - 1 + 1e-6];
  const S = CONFORM_SIZE;
  for (let k = 0, o = 0; k < S; k++)
    for (let j = 0; j < S; j++)
      for (let i = 0; i < S; i++, o++) {
        const m = mapped[o];
        // as scipy map_coordinates(mode="constant"): 0 outside the source grid [0, n−1]; voxels that interpolate
        // to (almost) 0 stay 0
        if (!(Math.abs(m) > 1e-8)) continue;
        let out = false;
        for (let a = 0; a < 3; a++) {
          const c = p0[a] + i * di[a] + j * dj[a] + k * dk[a];
          if (c < -1e-6 || c > lim[a]) out = true;
        }
        if (out) continue;
        const v = roundHalfEven(scale * (m - srcMin));
        data[o] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
  return { data, grid, srcMin, scale };
}

/** Rounding like numpy.rint (ties to even). */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
