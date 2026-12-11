/**
 * Cortex surfaces from a FastSurfer label map and the Laplace potential of the cortex (src/thickness):
 *
 *  1. white surface per hemisphere: isosurface of the (hole-filled, slightly smoothed) mask of white matter and the
 *     deep structures it encloses, largest component, Taubin smoothing, quadric decimation;
 *  2. mid-cortical and pial surface: every white vertex follows the gradient of the potential φ (0 at the white
 *     matter, 1 outside the cortex) to φ = 0.5 and φ = 0.95 – the same streamlines that define the thickness, so the
 *     three surfaces share the vertex order and each vertex has its own path through the cortex;
 *  3. DKT label per vertex (0 = medial wall / not cortex) and the inflated surface with sulcal depth.
 */
import { applyWorldToVoxel, type VolumeGeometry, voxelToWorld, worldToVoxelTransform } from "../core/geometry";
import { isCortexLabel, isInnerLabel } from "../thickness/laplace";
import { surfaceNets } from "./isosurface";
import type { Hemisphere, Mesh } from "./mesh";
import { vertexNormals } from "./mesh";
import { decimate, inflate, largestComponent, taubinSmooth } from "./meshOps";

type Dims = [number, number, number];

/** FreeSurfer labels of the left / right hemisphere among the inner-boundary labels; others (14, 77) by position. */
const LEFT = new Set([2, 4, 5, 10, 11, 12, 13, 17, 18, 26, 28, 31]);
const RIGHT = new Set([41, 43, 44, 49, 50, 51, 52, 53, 54, 58, 60, 63]);

export interface CortexSurfaceOptions {
  /** Vertices per hemisphere after decimation. */
  targetVertices?: number;
  /** Gaussian σ (voxels) of the white-matter mask before the isosurface. */
  sigma?: number;
  smoothIterations?: number;
  inflateIterations?: number;
  onProgress?: (stage: string) => void;
}

export function cortexSurfaces(labels: ArrayLike<number>, potential: ArrayLike<number>, dims: Dims, geometry: VolumeGeometry, opt: CortexSurfaceOptions = {}): Hemisphere[] {
  const [nx, ny, nz] = dims;
  const total = nx * ny * nz;
  // full potential field: 0 in white matter (and enclosed structures), φ in the cortex, 1 elsewhere
  const phi = new Float32Array(total);
  for (let v = 0; v < total; v++) {
    const l = labels[v];
    phi[v] = isInnerLabel(l) ? 0 : isCortexLabel(l) ? (Number.isFinite(potential[v]) ? potential[v] : 1) : 1;
  }
  const out: Hemisphere[] = [];
  for (const name of ["left", "right"] as const) {
    opt.onProgress?.(`${name}: white surface`);
    const left = name === "left";
    const mask = new Uint8Array(total);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const v = i + nx * (j + ny * k);
          const l = labels[v];
          if (!isInnerLabel(l)) continue;
          // LPS: +x = patient left
          const side = LEFT.has(l) ? true : RIGHT.has(l) ? false : voxelToWorld(geometry, i, j, k)[0] > 0;
          if (side === left) mask[v] = 1;
        }
    if (!mask.includes(1)) continue;
    fillHoles(mask, dims);
    const field = gaussian(mask, dims, opt.sigma ?? 0.75);
    let white: Mesh = largestComponent(surfaceNets(field, dims, 0.5, geometry)).mesh;
    white = { positions: taubinSmooth(white, opt.smoothIterations ?? 10), triangles: white.triangles };
    opt.onProgress?.(`${name}: decimation`);
    white = decimate(white, opt.targetVertices ?? 40000);
    opt.onProgress?.(`${name}: mid and pial surface`);
    const { mid, pial } = pushThroughCortex(white, phi, dims, geometry);
    const smooth = (p: Float32Array) => taubinSmooth({ positions: p, triangles: white.triangles }, 3);
    const midS = smooth(mid);
    const pialS = smooth(pial);
    opt.onProgress?.(`${name}: labels and inflation`);
    const vlabels = vertexLabels(midS, labels, dims, geometry, left);
    const { inflated, depth } = inflate({ positions: midS, triangles: white.triangles }, opt.inflateIterations ?? 200);
    out.push({ name, surfaces: { white: white.positions, mid: midS, pial: pialS, inflated }, triangles: white.triangles, labels: vlabels, depth });
  }
  return out;
}

/** Fills cavities: everything not reachable from the grid border through non-mask voxels becomes mask. */
export function fillHoles(mask: Uint8Array, [nx, ny, nz]: Dims) {
  const total = nx * ny * nz;
  const reached = new Uint8Array(total);
  const stack: number[] = [];
  const seed = (v: number) => {
    if (!mask[v] && !reached[v]) {
      reached[v] = 1;
      stack.push(v);
    }
  };
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) seed(i + nx * (j + ny * k));
  while (stack.length) {
    const v = stack.pop()!;
    const i = v % nx, j = Math.floor(v / nx) % ny, k = Math.floor(v / (nx * ny));
    if (i > 0) seed(v - 1);
    if (i < nx - 1) seed(v + 1);
    if (j > 0) seed(v - nx);
    if (j < ny - 1) seed(v + nx);
    if (k > 0) seed(v - nx * ny);
    if (k < nz - 1) seed(v + nx * ny);
  }
  for (let v = 0; v < total; v++) if (!reached[v]) mask[v] = 1;
}

/** Separable Gaussian (σ in voxels) of a binary mask. */
export function gaussian(mask: ArrayLike<number>, [nx, ny, nz]: Dims, sigma: number): Float32Array {
  let a = Float32Array.from(mask);
  if (sigma <= 0) return a;
  const r = Math.ceil(3 * sigma);
  const w = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const s = w.reduce((x, y) => x + y, 0);
  for (let i = 0; i < w.length; i++) w[i] /= s;
  const strides = [1, nx, nx * ny], sizes = [nx, ny, nz];
  for (let ax = 0; ax < 3; ax++) {
    const b = new Float32Array(a.length);
    const st = strides[ax], n = sizes[ax];
    for (let v = 0; v < a.length; v++) {
      const c = Math.floor(v / st) % n;
      let acc = 0;
      for (let d = -r; d <= r; d++) {
        const cc = c + d;
        if (cc < 0 || cc >= n) continue;
        acc += w[d + r] * a[v + d * st];
      }
      b[v] = acc;
    }
    a = b;
  }
  return a;
}

/** Trilinear value of a grid field at continuous voxel coordinates (clamped; outside = 1). */
function trilinear(f: Float32Array, [nx, ny, nz]: Dims, x: number, y: number, z: number): number {
  if (x < 0 || y < 0 || z < 0 || x > nx - 1 || y > ny - 1 || z > nz - 1) return 1;
  const i = Math.min(Math.floor(x), nx - 2), j = Math.min(Math.floor(y), ny - 2), k = Math.min(Math.floor(z), nz - 2);
  const fx = x - i, fy = y - j, fz = z - k;
  const o = i + nx * (j + ny * k), sy = nx, sz = nx * ny;
  const c00 = f[o] * (1 - fx) + f[o + 1] * fx;
  const c10 = f[o + sy] * (1 - fx) + f[o + sy + 1] * fx;
  const c01 = f[o + sz] * (1 - fx) + f[o + sz + 1] * fx;
  const c11 = f[o + sy + sz] * (1 - fx) + f[o + sy + sz + 1] * fx;
  return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
}

/**
 * Moves every vertex along ∇φ (gradient ascent, step 0.1 voxel, at most 7 mm) and records where φ crosses 0.5
 * (mid) and 0.95 (pial). Where the gradient vanishes the vertex normal is followed. Vertices that never reach a
 * level keep the last position (medial wall: mid = pial = white).
 */
export function pushThroughCortex(white: Mesh, phi: Float32Array, dims: Dims, geometry: VolumeGeometry, levels: [number, number] = [0.5, 0.95]): { mid: Float32Array; pial: Float32Array } {
  const w2v = worldToVoxelTransform(geometry);
  const nW = vertexNormals(white);
  const nv = white.positions.length / 3;
  const mid = new Float32Array(3 * nv), pial = new Float32Array(3 * nv);
  const step = 0.1, maxSteps = 70, h = 0.5;
  for (let v = 0; v < nv; v++) {
    const pw: [number, number, number] = [white.positions[3 * v], white.positions[3 * v + 1], white.positions[3 * v + 2]];
    let [x, y, z] = applyWorldToVoxel(w2v, pw);
    // normal direction in voxel coordinates
    const tip = applyWorldToVoxel(w2v, [pw[0] + nW[3 * v], pw[1] + nW[3 * v + 1], pw[2] + nW[3 * v + 2]]);
    let nx0 = tip[0] - x, ny0 = tip[1] - y, nz0 = tip[2] - z;
    const nl = Math.hypot(nx0, ny0, nz0) || 1;
    nx0 /= nl;
    ny0 /= nl;
    nz0 /= nl;
    let f = trilinear(phi, dims, x, y, z);
    let px = x, py = y, pz = z, pf = f;
    let midP: number[] | null = f >= levels[0] ? [x, y, z] : null;
    let pialP: number[] | null = f >= levels[1] ? [x, y, z] : null;
    for (let s = 0; s < maxSteps && !pialP; s++) {
      let gx = trilinear(phi, dims, x + h, y, z) - trilinear(phi, dims, x - h, y, z);
      let gy = trilinear(phi, dims, x, y + h, z) - trilinear(phi, dims, x, y - h, z);
      let gz = trilinear(phi, dims, x, y, z + h) - trilinear(phi, dims, x, y, z - h);
      const g = Math.hypot(gx, gy, gz);
      // follow the gradient, but never move against the surface normal (avoids crossing to the opposite bank)
      if (g < 1e-4 || (gx * nx0 + gy * ny0 + gz * nz0) / g < 0) [gx, gy, gz] = [nx0, ny0, nz0];
      else [gx, gy, gz] = [gx / g, gy / g, gz / g];
      px = x;
      py = y;
      pz = z;
      pf = f;
      x += step * gx;
      y += step * gy;
      z += step * gz;
      f = trilinear(phi, dims, x, y, z);
      const cross = (level: number) => {
        const t = f > pf ? (level - pf) / (f - pf) : 1;
        return [px + t * (x - px), py + t * (y - py), pz + t * (z - pz)];
      };
      if (!midP && f >= levels[0]) midP = cross(levels[0]);
      if (!pialP && f >= levels[1]) pialP = cross(levels[1]);
    }
    const end = [x, y, z];
    const m = voxelToWorld(geometry, ...((midP ?? pialP ?? end) as [number, number, number]));
    const p = voxelToWorld(geometry, ...((pialP ?? end) as [number, number, number]));
    mid.set(m, 3 * v);
    pial.set(p, 3 * v);
  }
  return { mid, pial };
}

/** DKT label of the cortex at each vertex: the voxel at the vertex, else the nearest cortex voxel of the same hemisphere within 2 voxels. */
export function vertexLabels(positions: Float32Array, labels: ArrayLike<number>, [nx, ny, nz]: Dims, geometry: VolumeGeometry, left: boolean): Int16Array {
  const w2v = worldToVoxelTransform(geometry);
  const nv = positions.length / 3;
  const out = new Int16Array(nv);
  const ok = (l: number) => isCortexLabel(l) && (l < 2000) === left;
  for (let v = 0; v < nv; v++) {
    const [x, y, z] = applyWorldToVoxel(w2v, [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]]);
    let best = 0, bestD = Infinity;
    for (let dz = -2; dz <= 2; dz++)
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const i = Math.round(x) + dx, j = Math.round(y) + dy, k = Math.round(z) + dz;
          if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
          const l = labels[i + nx * (j + ny * k)];
          if (!ok(l)) continue;
          const d = (i - x) ** 2 + (j - y) ** 2 + (k - z) ** 2;
          if (d < bestD) [best, bestD] = [l, d];
        }
    out[v] = best;
  }
  return out;
}
