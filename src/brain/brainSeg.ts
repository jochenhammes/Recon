/**
 * Brain segmentation with FastSurferVINN (Henschel et al., NeuroImage 2022; Deep-MI/FastSurfer, Apache-2.0;
 * weights Zenodo 10.5281/zenodo.10390573, Apache-2.0), exported to ONNX for the browser.
 *
 * The three 2-D networks (coronal, axial, sagittal) each see 7 neighbouring slices of the conformed 256³ volume
 * (see conform.ts) and segment the middle one into 79 classes (aparc.DKTatlas+aseg). As in FastSurfer the
 * logits of the three views are summed with weights 0.4 / 0.4 / 0.2 and the class with the largest sum wins.
 *
 * Memory: a full logit sum would need 79 values per voxel (> 5 GB). Instead a per-voxel top-K list of
 * (class, summed logit) is kept: classes already in the list get their exact sum; a class entering later gets
 * the new view's logit plus an upper bound for its earlier views (the sum of the earlier views' K-th largest
 * logits). With K = 3 the result matched the full sum in testing (see brainSeg.test.ts).
 */
import type { Vec3 } from "../core/geometry";

export type Plane = "coronal" | "axial" | "sagittal";
export const PLANES: Plane[] = ["coronal", "axial", "sagittal"];
export const VIEW_WEIGHT: Record<Plane, number> = { coronal: 0.4, axial: 0.4, sagittal: 0.2 };
export const N = 256;
export const CLASSES = 79;
export const THICK = 7;

/** FastSurfer_ColorLUT.tsv: network class index → FreeSurfer label number and name. */
export const FASTSURFER_LUT: [number, string][] = [
  [0, "Background"],
  [2, "Left-Cerebral-White-Matter"],
  [4, "Left-Lateral-Ventricle"],
  [5, "Left-Inf-Lat-Vent"],
  [7, "Left-Cerebellum-White-Matter"],
  [8, "Left-Cerebellum-Cortex"],
  [10, "Left-Thalamus"],
  [11, "Left-Caudate"],
  [12, "Left-Putamen"],
  [13, "Left-Pallidum"],
  [14, "3rd-Ventricle"],
  [15, "4th-Ventricle"],
  [16, "Brain-Stem"],
  [17, "Left-Hippocampus"],
  [18, "Left-Amygdala"],
  [24, "CSF"],
  [26, "Left-Accumbens-area"],
  [28, "Left-VentralDC"],
  [31, "Left-choroid-plexus"],
  [41, "Right-Cerebral-White-Matter"],
  [43, "Right-Lateral-Ventricle"],
  [44, "Right-Inf-Lat-Vent"],
  [46, "Right-Cerebellum-White-Matter"],
  [47, "Right-Cerebellum-Cortex"],
  [49, "Right-Thalamus"],
  [50, "Right-Caudate"],
  [51, "Right-Putamen"],
  [52, "Right-Pallidum"],
  [53, "Right-Hippocampus"],
  [54, "Right-Amygdala"],
  [58, "Right-Accumbens-area"],
  [60, "Right-VentralDC"],
  [63, "Right-choroid-plexus"],
  [77, "WM-hypointensities"],
  [1002, "ctx-lh-caudalanteriorcingulate"],
  [1003, "ctx-lh-caudalmiddlefrontal"],
  [1005, "ctx-lh-cuneus"],
  [1006, "ctx-lh-entorhinal"],
  [1007, "ctx-lh-fusiform"],
  [1008, "ctx-lh-inferiorparietal"],
  [1009, "ctx-lh-inferiortemporal"],
  [1010, "ctx-lh-isthmuscingulate"],
  [1011, "ctx-lh-lateraloccipital"],
  [1012, "ctx-lh-lateralorbitofrontal"],
  [1013, "ctx-lh-lingual"],
  [1014, "ctx-lh-medialorbitofrontal"],
  [1015, "ctx-lh-middletemporal"],
  [1016, "ctx-lh-parahippocampal"],
  [1017, "ctx-lh-paracentral"],
  [1018, "ctx-lh-parsopercularis"],
  [1019, "ctx-lh-parsorbitalis"],
  [1020, "ctx-lh-parstriangularis"],
  [1021, "ctx-lh-pericalcarine"],
  [1022, "ctx-lh-postcentral"],
  [1023, "ctx-lh-posteriorcingulate"],
  [1024, "ctx-lh-precentral"],
  [1025, "ctx-lh-precuneus"],
  [1026, "ctx-lh-rostralanteriorcingulate"],
  [1027, "ctx-lh-rostralmiddlefrontal"],
  [1028, "ctx-lh-superiorfrontal"],
  [1029, "ctx-lh-superiorparietal"],
  [1030, "ctx-lh-superiortemporal"],
  [1031, "ctx-lh-supramarginal"],
  [1034, "ctx-lh-transversetemporal"],
  [1035, "ctx-lh-insula"],
  [2002, "ctx-rh-caudalanteriorcingulate"],
  [2005, "ctx-rh-cuneus"],
  [2010, "ctx-rh-isthmuscingulate"],
  [2012, "ctx-rh-lateralorbitofrontal"],
  [2013, "ctx-rh-lingual"],
  [2014, "ctx-rh-medialorbitofrontal"],
  [2016, "ctx-rh-parahippocampal"],
  [2017, "ctx-rh-paracentral"],
  [2021, "ctx-rh-pericalcarine"],
  [2022, "ctx-rh-postcentral"],
  [2023, "ctx-rh-posteriorcingulate"],
  [2024, "ctx-rh-precentral"],
  [2025, "ctx-rh-precuneus"],
  [2028, "ctx-rh-superiorfrontal"],
];

/** Cortical parcels the network predicts for the left label only; FastSurfer splits them by hemisphere. */
export const SPLIT_CORTEX = [1003, 1006, 1007, 1008, 1009, 1011, 1015, 1018, 1019, 1020, 1025, 1026, 1027, 1028, 1029, 1030, 1031, 1034, 1035];

/**
 * Labels of the post-processed segmentation (aparc.DKTatlas+aseg, 96 labels incl. background): the 79 network
 * classes plus the right-hemisphere parcels created by splitting the left-only classes.
 */
export function brainLabelMap(): Map<number, string> {
  const m = new Map<number, string>(FASTSURFER_LUT);
  for (const l of SPLIT_CORTEX) m.set(l + 1000, (m.get(l) ?? "").replace("ctx-lh-", "ctx-rh-"));
  m.delete(0);
  return new Map([...m].sort((a, b) => a[0] - b[0]));
}

export const isCortex = (label: number) => label >= 1000 && label < 3000;
export const isCerebralWm = (label: number) => label === 2 || label === 41 || label === 77;

/** Index (i, j, k) of the conformed volume for pixel (h, w) of slice `s` in a view. */
export function viewToIjk(plane: Plane, s: number, h: number, w: number): Vec3 {
  if (plane === "coronal") return [h, w, s];
  if (plane === "axial") return [w, s, h];
  return [s, w, h];
}

/** Axis of the conformed volume along which a view's slices run. */
export const SLICE_AXIS: Record<Plane, 0 | 1 | 2> = { coronal: 2, axial: 1, sagittal: 0 };

/** Bounding box (inclusive start, exclusive end per axis) of the non-zero voxels with a margin. */
export function headBox(conf: Uint8Array, margin = 2): { lo: Vec3; hi: Vec3 } {
  const lo: Vec3 = [N, N, N];
  const hi: Vec3 = [-1, -1, -1];
  for (let k = 0, o = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++, o++)
        if (conf[o]) {
          if (i < lo[0]) lo[0] = i;
          if (i > hi[0]) hi[0] = i;
          if (j < lo[1]) lo[1] = j;
          if (j > hi[1]) hi[1] = j;
          if (k < lo[2]) lo[2] = k;
          if (k > hi[2]) hi[2] = k;
        }
  if (hi[0] < 0) return { lo: [0, 0, 0], hi: [0, 0, 0] };
  return { lo: [Math.max(0, lo[0] - margin), Math.max(0, lo[1] - margin), Math.max(0, lo[2] - margin)], hi: [Math.min(N, hi[0] + 1 + margin), Math.min(N, hi[1] + 1 + margin), Math.min(N, hi[2] + 1 + margin)] };
}

/**
 * Network input for slices s0 … s0+n−1 of a view: [n, 7, 256, 256], intensities / 255, neighbouring slices at the
 * volume border repeated (FastSurfer pads with the edge slice).
 */
export function thickSlices(conf: Uint8Array, plane: Plane, s0: number, n: number): Float32Array {
  const out = new Float32Array(n * THICK * N * N);
  const P = N * N;
  for (let b = 0; b < n; b++)
    for (let c = 0; c < THICK; c++) {
      const s = Math.min(N - 1, Math.max(0, s0 + b + c - (THICK >> 1)));
      const base = (b * THICK + c) * P;
      for (let h = 0; h < N; h++)
        for (let w = 0; w < N; w++) {
          const [i, j, k] = viewToIjk(plane, s, h, w);
          out[base + h * N + w] = conf[i + N * (j + N * k)] / 255;
        }
    }
  return out;
}

/** Fixed-point scale of the accumulated logits (Int16). */
const Q = 64;

export interface LogitAccumulator {
  k: number;
  lo: Vec3;
  dims: Vec3;
  cls: Uint8Array;
  val: Int16Array;
  /** Upper bound of the summed logits of a class not in the list (sum of the views' K-th largest logits). */
  floor: Int16Array;
  /** Number of views added so far per voxel. */
  views: Uint8Array;
}

export function createAccumulator(box: { lo: Vec3; hi: Vec3 }, k = 3): LogitAccumulator {
  const dims: Vec3 = [box.hi[0] - box.lo[0], box.hi[1] - box.lo[1], box.hi[2] - box.lo[2]];
  const n = dims[0] * dims[1] * dims[2];
  return { k, lo: box.lo, dims, cls: new Uint8Array(n * k), val: new Int16Array(n * k), floor: new Int16Array(n), views: new Uint8Array(n) };
}

const clamp16 = (v: number) => (v > 32767 ? 32767 : v < -32768 ? -32768 : Math.round(v));

/**
 * Adds the logits [n, 79, 256, 256] of slices s0 … s0+n−1 of one view (weight `alpha`) to the accumulator.
 * Only voxels inside the accumulator box are touched.
 */
export function addLogits(acc: LogitAccumulator, plane: Plane, s0: number, n: number, logits: Float32Array, alpha: number): void {
  const K = acc.k;
  const [bx, by, bz] = acc.dims;
  const [lx, ly, lz] = acc.lo;
  const P = N * N;
  const topC = new Int32Array(K + K);
  const topV = new Float64Array(K + K);
  const viewC = new Int32Array(K);
  const viewL = new Float64Array(K);
  for (let b = 0; b < n; b++) {
    const s = s0 + b;
    for (let h = 0; h < N; h++)
      for (let w = 0; w < N; w++) {
        const [i, j, kk] = viewToIjk(plane, s, h, w);
        const x = i - lx, y = j - ly, z = kk - lz;
        if (x < 0 || y < 0 || z < 0 || x >= bx || y >= by || z >= bz) continue;
        const vox = x + bx * (y + by * z);
        const base = b * CLASSES * P + h * N + w;
        // this view's K largest logits
        viewL.fill(-Infinity);
        for (let c = 0; c < CLASSES; c++) {
          const l = logits[base + c * P];
          if (l <= viewL[K - 1]) continue;
          let p = K - 1;
          while (p > 0 && viewL[p - 1] < l) {
            viewL[p] = viewL[p - 1];
            viewC[p] = viewC[p - 1];
            p--;
          }
          viewL[p] = l;
          viewC[p] = c;
        }
        const o = vox * K;
        let m = 0;
        if (acc.views[vox] === 0) {
          for (let q = 0; q < K; q++) {
            topC[m] = viewC[q];
            topV[m++] = alpha * viewL[q];
          }
        } else {
          const floor = acc.floor[vox] / Q;
          for (let q = 0; q < K; q++) {
            const c = acc.cls[o + q];
            topC[m] = c;
            topV[m++] = acc.val[o + q] / Q + alpha * logits[base + c * P];
          }
          for (let q = 0; q < K; q++) {
            const c = viewC[q];
            let known = false;
            for (let r = 0; r < K; r++) if (acc.cls[o + r] === c) known = true;
            if (known) continue;
            topC[m] = c;
            topV[m++] = floor + alpha * viewL[q];
          }
        }
        // keep the K largest
        for (let q = 0; q < K; q++) {
          let best = q;
          for (let r = q + 1; r < m; r++) if (topV[r] > topV[best]) best = r;
          const tc = topC[q], tv = topV[q];
          topC[q] = topC[best];
          topV[q] = topV[best];
          topC[best] = tc;
          topV[best] = tv;
          acc.cls[o + q] = topC[q];
          acc.val[o + q] = clamp16(topV[q] * Q);
        }
        acc.floor[vox] = clamp16(acc.floor[vox] + alpha * viewL[K - 1] * Q);
        acc.views[vox]++;
      }
  }
}

export interface AccumulatedLabels {
  /** FreeSurfer label numbers on the full 256³ conformed grid (0 outside the box). */
  labels: Int16Array;
  /** Probability (0–255) of cortex and of cerebral white matter, softmax over the kept classes. */
  pCortex: Uint8Array;
  pWm: Uint8Array;
}

/** Winning class per voxel → FreeSurfer labels, plus cortex / white-matter probabilities. */
export function finishAccumulator(acc: LogitAccumulator): AccumulatedLabels {
  const K = acc.k;
  const [bx, by, bz] = acc.dims;
  const [lx, ly, lz] = acc.lo;
  const total = N * N * N;
  const labels = new Int16Array(total);
  const pCortex = new Uint8Array(total);
  const pWm = new Uint8Array(total);
  const ids = FASTSURFER_LUT.map((e) => e[0]);
  for (let z = 0; z < bz; z++)
    for (let y = 0; y < by; y++)
      for (let x = 0; x < bx; x++) {
        const vox = x + bx * (y + by * z);
        const o = vox * K;
        const g = x + lx + N * (y + ly + N * (z + lz));
        labels[g] = ids[acc.cls[o]];
        let sum = 0, ctx = 0, wm = 0;
        const top = acc.val[o] / Q;
        for (let q = 0; q < K; q++) {
          const e = Math.exp(acc.val[o + q] / Q - top);
          sum += e;
          const id = ids[acc.cls[o + q]];
          if (isCortex(id)) ctx += e;
          else if (isCerebralWm(id)) wm += e;
        }
        pCortex[g] = Math.round((255 * ctx) / sum);
        pWm[g] = Math.round((255 * wm) / sum);
      }
  return { labels, pCortex, pWm };
}
