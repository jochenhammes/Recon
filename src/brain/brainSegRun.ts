/**
 * Complete FastSurferVINN segmentation of a conformed volume, independent of the ONNX runtime: the caller supplies
 * the network per view (onnxruntime-web in the browser worker, onnxruntime-node in tests).
 */
import { addLogits, createAccumulator, finishAccumulator, headBox, N, type Plane, PLANES, SLICE_AXIS, THICK, thickSlices, VIEW_WEIGHT } from "./brainSeg";
import { cleanSegmentation, splitCortexLabels } from "./segPostprocess";

/** One view's network: logits [n, 79, 256, 256] for the input [n, 7, 256, 256]. */
export interface ViewNet {
  run(input: Float32Array, n: number): Promise<Float32Array>;
  close(): Promise<void>;
}

export interface BrainSegOptions {
  /** Slices per network call. */
  batch?: number;
  /** Classes kept per voxel when summing the views. */
  topK?: number;
  onProgress?: (done: number, total: number, plane: Plane | "post") => void;
  shouldStop?: () => boolean;
}

export interface BrainSegOutput {
  /** FreeSurfer label numbers (aparc.DKTatlas+aseg) on the conformed grid, after FastSurfer's post-processing. */
  labels: Int16Array;
  /** Probability 0–255 of cortex / cerebral white matter (0 outside the brain mask). */
  pCortex: Uint8Array;
  pWm: Uint8Array;
  /** Brain mask (1 inside). */
  mask: Uint8Array;
}

export async function segmentConformed(conf: Uint8Array, openView: (plane: Plane) => Promise<ViewNet>, opt: BrainSegOptions = {}): Promise<BrainSegOutput> {
  const batch = opt.batch ?? 4;
  const box = headBox(conf);
  const acc = createAccumulator(box, opt.topK ?? 3);
  const total = PLANES.reduce((s, p) => s + box.hi[SLICE_AXIS[p]] - box.lo[SLICE_AXIS[p]], 0);
  let done = 0;
  for (const plane of PLANES) {
    const net = await openView(plane);
    try {
      const ax = SLICE_AXIS[plane];
      for (let s = box.lo[ax]; s < box.hi[ax]; s += batch) {
        if (opt.shouldStop?.()) throw new DOMException("Segmentierung abgebrochen.", "AbortError");
        const n = Math.min(batch, box.hi[ax] - s);
        const logits = await net.run(thickSlices(conf, plane, s, n), n);
        if (logits.length !== n * 79 * N * N) throw new Error(`Unexpected network output (${logits.length} values for ${n}×${THICK} slices)`);
        addLogits(acc, plane, s, n, logits, VIEW_WEIGHT[plane]);
        done += n;
        opt.onProgress?.(done, total, plane);
      }
    } finally {
      await net.close();
    }
  }
  opt.onProgress?.(total, total, "post");
  const { labels, pCortex, pWm } = finishAccumulator(acc);
  const { seg, mask } = cleanSegmentation(splitCortexLabels(labels));
  for (let v = 0; v < mask.length; v++)
    if (!mask[v]) {
      pCortex[v] = 0;
      pWm[v] = 0;
    }
  return { labels: seg, pCortex, pWm, mask };
}
