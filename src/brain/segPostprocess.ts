/**
 * Post-processing of the FastSurferVINN segmentation on the conformed 256³ grid, ported from FastSurfer
 * (Deep-MI/FastSurfer, Apache-2.0): `split_cortex_labels` (data_utils.py) and `clean_segmentation`
 * (reduce_to_aseg.py: brain mask from dilation/erosion, removal of labels outside it, flipping of
 * white-matter islands on the wrong hemisphere).
 *
 * Volumes are indexed i + 256·(j + 256·k); connectivity is 26 everywhere, as in skimage `label`.
 */
import { connectedComponents } from "../tumor/segment";
import { N, SPLIT_CORTEX } from "./brainSeg";

const TOTAL = N * N * N;

/** 26-connected components of `inside`; returns component ids (0 = outside) and voxel counts per id. */
function components(inside: (v: number) => boolean): { ids: Int32Array; count: number; sizes: Int32Array } {
  const ids = new Int32Array(TOTAL);
  const count = connectedComponents(N, N, N, inside, ids);
  const sizes = new Int32Array(count + 1);
  for (let v = 0; v < TOTAL; v++) sizes[ids[v]]++;
  return { ids, count, sizes };
}

function largestId(sizes: Int32Array): number {
  let best = 0;
  for (let c = 1; c < sizes.length; c++) if (sizes[c] > (best ? sizes[best] : 0)) best = c;
  return best;
}

/** Centroid (i, j, k) of the largest 26-connected component of `label`, or null if the label is absent. */
function largestCentroid(seg: Int16Array, label: number): [number, number, number] | null {
  const { ids, sizes } = components((v) => seg[v] === label);
  const id = largestId(sizes);
  if (!id) return null;
  let si = 0, sj = 0, sk = 0;
  for (let v = 0; v < TOTAL; v++)
    if (ids[v] === id) {
      si += v % N;
      sj += Math.floor(v / N) % N;
      sk += Math.floor(v / (N * N));
    }
  const n = sizes[id];
  return [si / n, sj / n, sk / n];
}

/**
 * Separable Gaussian (σ in voxels, kernel truncated at 4σ, edge voxels repeated, as in scipy/skimage with
 * mode "nearest"). Works in place; dims default to the conformed 256³ grid.
 */
export function gaussian3d(data: Float32Array, sigma: number, dims: [number, number, number] = [N, N, N]): Float32Array {
  const r = Math.ceil(4 * sigma);
  const kern = new Float64Array(2 * r + 1);
  let ks = 0;
  for (let t = -r; t <= r; t++) ks += kern[t + r] = Math.exp(-(t * t) / (2 * sigma * sigma));
  for (let t = 0; t < kern.length; t++) kern[t] /= ks;
  const line = new Float64Array(Math.max(...dims));
  const strides = [1, dims[0], dims[0] * dims[1]];
  for (let axis = 0; axis < 3; axis++) {
    const st = strides[axis];
    const L = dims[axis];
    const [sa, sb] = strides.filter((_, a) => a !== axis);
    const [na, nb] = dims.filter((_, a) => a !== axis);
    for (let a = 0; a < na; a++)
      for (let b = 0; b < nb; b++) {
        const base = a * sa + b * sb;
        let any = false;
        for (let t = 0; t < L; t++) {
          line[t] = data[base + t * st];
          if (line[t] !== 0) any = true;
        }
        if (!any) continue;
        for (let t = 0; t < L; t++) {
          let s = 0;
          for (let q = -r; q <= r; q++) {
            const u = t + q;
            s += kern[q + r] * line[u < 0 ? 0 : u >= L ? L - 1 : u];
          }
          data[base + t * st] = s;
        }
      }
  }
  return data;
}

/**
 * FastSurfer `split_cortex_labels`: the network predicts 19 cortical parcels only with their left-hemisphere
 * label. Each connected piece is assigned to the hemisphere whose (largest) white matter centroid is nearer;
 * four parcels near the midline (lateral occipital, pars orbitalis, rostral anterior cingulate, superior
 * parietal) are then re-assigned voxel by voxel to the side with more nearby white matter (Gaussian σ = 3).
 */
export function splitCortexLabels(seg: Int16Array): Int16Array {
  const cR = largestCentroid(seg, 41);
  const cL = largestCentroid(seg, 2);
  if (!cR || !cL) return seg;
  const d2 = (p: number[], q: number[]) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  for (const lab of SPLIT_CORTEX) {
    const { ids, count, sizes } = components((v) => seg[v] === lab);
    if (!count) continue;
    const sum = new Float64Array(3 * (count + 1));
    for (let v = 0; v < TOTAL; v++) {
      const c = ids[v];
      if (!c) continue;
      sum[3 * c] += v % N;
      sum[3 * c + 1] += Math.floor(v / N) % N;
      sum[3 * c + 2] += Math.floor(v / (N * N));
    }
    const right = new Uint8Array(count + 1);
    for (let c = 1; c <= count; c++) {
      const p = [sum[3 * c] / sizes[c], sum[3 * c + 1] / sizes[c], sum[3 * c + 2] / sizes[c]];
      right[c] = d2(p, cR) < d2(p, cL) ? 1 : 0;
    }
    for (let v = 0; v < TOTAL; v++) if (ids[v] && right[ids[v]]) seg[v] = lab + 1000;
  }
  const lh = new Float32Array(TOTAL);
  const rh = new Float32Array(TOTAL);
  for (let v = 0; v < TOTAL; v++) {
    if (seg[v] === 2) lh[v] = 1000;
    else if (seg[v] === 41) rh[v] = 1000;
  }
  gaussian3d(lh, 3);
  gaussian3d(rh, 3);
  for (const l of [1011, 1019, 1026, 1029])
    for (let v = 0; v < TOTAL; v++)
      if (seg[v] === l || seg[v] === l + 1000) seg[v] = rh[v] > lh[v] ? l + 1000 : l;
  return seg;
}

/** Binary dilation (`grow` = true) or erosion with a (2r+1)³ box; voxels outside the volume count as 0. */
function boxMorph(mask: Uint8Array, r: number, grow: boolean): Uint8Array {
  let src = mask;
  const line = new Uint8Array(N);
  const strides = [1, N, N * N];
  for (let axis = 0; axis < 3; axis++) {
    const out = new Uint8Array(TOTAL);
    const st = strides[axis];
    const [sa, sb] = strides.filter((_, a) => a !== axis);
    for (let a = 0; a < N; a++)
      for (let b = 0; b < N; b++) {
        const base = a * sa + b * sb;
        // running count of ones in the window [t−r, t+r]
        let ones = 0;
        for (let t = 0; t < N; t++) line[t] = src[base + t * st];
        for (let t = 0; t <= r && t < N; t++) ones += line[t];
        for (let t = 0; t < N; t++) {
          out[base + t * st] = grow ? (ones > 0 ? 1 : 0) : ones === 2 * r + 1 ? 1 : 0;
          if (t - r >= 0) ones -= line[t - r];
          if (t + r + 1 < N) ones += line[t + r + 1];
        }
      }
    src = out;
  }
  return src;
}

const FRONTAL = new Set([1012, 2012, 1019, 2019]);

/**
 * FastSurfer `create_mask(seg, 5, 4)`: all labels except the lateral orbitofrontal and pars orbitalis parcels,
 * dilated 5× and eroded 4× with a 3³ box, largest connected component, then the frontal parcels added back.
 */
export function brainMask(seg: Int16Array): Uint8Array {
  const m = new Uint8Array(TOTAL);
  for (let v = 0; v < TOTAL; v++) m[v] = seg[v] > 0 && !FRONTAL.has(seg[v]) ? 1 : 0;
  const closed = boxMorph(boxMorph(m, 5, true), 4, false);
  const { ids, count, sizes } = components((v) => closed[v] === 1);
  const keep = count > 1 ? largestId(sizes) : 1;
  const out = new Uint8Array(TOTAL);
  for (let v = 0; v < TOTAL; v++) out[v] = (count ? ids[v] === keep : false) || FRONTAL.has(seg[v]) ? 1 : 0;
  return out;
}

/** FastSurfer `flip_wm_islands`: white-matter islands lying in the other hemisphere get that hemisphere's label. */
export function flipWmIslands(seg: Int16Array): Int16Array {
  const islands = (lab: number) => {
    const { ids, sizes } = components((v) => seg[v] === lab);
    const id = largestId(sizes);
    return (v: number) => ids[v] !== 0 && ids[v] !== id;
  };
  const lhIsland = islands(2);
  const rhIsland = islands(41);
  const side = new Float32Array(TOTAL);
  for (let v = 0; v < TOTAL; v++) {
    const l = seg[v];
    if (l === 2 || (l >= 1000 && l < 2000) || l === 3) side[v] = -1;
    else if (l === 41 || l >= 2000 || l === 42) side[v] = 1;
  }
  gaussian3d(side, 1.5);
  const out = seg.slice();
  for (let v = 0; v < TOTAL; v++) {
    if (side[v] < 0 && rhIsland(v)) out[v] = 2;
    else if (side[v] > 0 && lhIsland(v)) out[v] = 41;
  }
  return out;
}

/** FastSurfer `clean_segmentation`: labels outside the brain mask are removed, then white-matter islands flipped. */
export function cleanSegmentation(seg: Int16Array): { seg: Int16Array; mask: Uint8Array } {
  const mask = brainMask(seg);
  const masked = seg.slice();
  for (let v = 0; v < TOTAL; v++) if (!mask[v]) masked[v] = 0;
  return { seg: flipWmIslands(masked), mask };
}
