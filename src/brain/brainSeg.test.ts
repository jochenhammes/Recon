import { describe, expect, it } from "vitest";
import { addLogits, CLASSES, createAccumulator, FASTSURFER_LUT, finishAccumulator, headBox, N, type Plane, PLANES, SLICE_AXIS, SPLIT_CORTEX, THICK, thickSlices, VIEW_WEIGHT, viewToIjk } from "./brainSeg";
import { conformedGrid, robustScale } from "./conform";
import { brainMask, flipWmIslands, splitCortexLabels } from "./segPostprocess";

const idx = (i: number, j: number, k: number) => i + N * (j + N * k);

/** Deterministic pseudo-random numbers (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("conform", () => {
  it("robustScale matches FastSurfer getscale", () => {
    const d = new Float32Array(20000);
    for (let t = 0; t < 15000; t++) d[5000 + t] = (t % 1500) * 0.7 + 3;
    d.set([5000, 6000, 7000, 8000, 9000], 19995);
    // reference value from FastSurfer's getscale (numpy)
    const { srcMin, scale } = robustScale(d);
    expect(srcMin).toBe(0);
    expect(scale).toBeCloseTo(0.2463768115942029, 10);
  });

  it("conformed grid is LIA, 1 mm, centred", () => {
    const g = conformedGrid([10, -20, 30]).geometry;
    expect(g.axes).toEqual([
      [1, 0, 0],
      [0, 0, -1],
      [0, -1, 0],
    ]);
    // voxel centre (127.5, 127.5, 127.5) lies on the requested centre
    const c = [0, 1, 2].map((a) => g.origin[a] + 127.5 * (g.axes[0][a] + g.axes[1][a] + g.axes[2][a]));
    expect(c[0]).toBeCloseTo(10);
    expect(c[1]).toBeCloseTo(-20);
    expect(c[2]).toBeCloseTo(30);
  });
});

describe("views", () => {
  it("LUT has 79 classes and the split parcels are left-hemisphere classes", () => {
    expect(FASTSURFER_LUT.length).toBe(CLASSES);
    const ids = new Set(FASTSURFER_LUT.map((e) => e[0]));
    for (const l of SPLIT_CORTEX) expect(ids.has(l)).toBe(true);
    // 14 right-hemisphere parcels are network classes of their own
    expect(FASTSURFER_LUT.filter((e) => e[0] >= 2000).length).toBe(14);
  });

  it("view index mapping is a bijection with the slice along SLICE_AXIS", () => {
    for (const p of PLANES) {
      const [i, j, k] = viewToIjk(p, 5, 7, 11);
      expect([i, j, k][SLICE_AXIS[p]]).toBe(5);
      expect(new Set([i, j, k])).toEqual(new Set([5, 7, 11]));
    }
  });

  it("thick slices hold neighbouring slices, edge slice repeated", () => {
    const conf = new Uint8Array(N * N * N);
    for (let s = 0; s < N; s++) conf[idx(...viewToIjk("axial", s, 3, 4))] = s % 256;
    const x = thickSlices(conf, "axial", 0, 2);
    const at = (b: number, c: number) => x[(b * THICK + c) * N * N + 3 * N + 4] * 255;
    // slice 0: channels are slices −3…3 → clamped 0,0,0,0,1,2,3
    expect([0, 1, 2, 3, 4, 5, 6].map((c) => Math.round(at(0, c)))).toEqual([0, 0, 0, 0, 1, 2, 3]);
    expect([0, 1, 2, 3, 4, 5, 6].map((c) => Math.round(at(1, c)))).toEqual([0, 0, 0, 1, 2, 3, 4]);
  });

  it("headBox encloses the non-zero voxels with a margin", () => {
    const conf = new Uint8Array(N * N * N);
    conf[idx(10, 20, 30)] = 1;
    conf[idx(40, 50, 60)] = 1;
    expect(headBox(conf, 2)).toEqual({ lo: [8, 18, 28], hi: [43, 53, 63] });
  });
});

describe("top-K logit accumulator", () => {
  /** Logits of 3 views for the voxels of a small box; returns the accumulator result and the exact argmax. */
  function run(k: number, seed: number, peaked: boolean) {
    const box = { lo: [100, 110, 120] as [number, number, number], hi: [104, 114, 124] as [number, number, number] };
    const r = rng(seed);
    const nv = 64;
    // per voxel a "true" class; views agree on it more or less
    const truth = Array.from({ length: nv }, () => Math.floor(r() * CLASSES));
    const exact = new Float64Array(nv * CLASSES);
    const acc = createAccumulator(box, k);
    const P = N * N;
    const buf = new Float32Array(CLASSES * P);
    for (const plane of PLANES as Plane[]) {
      const ax = SLICE_AXIS[plane];
      for (let s = box.lo[ax]; s < box.hi[ax]; s++) {
        buf.fill(0);
        for (let h = 0; h < N; h++)
          for (let w = 0; w < N; w++) {
            const [i, j, kk] = viewToIjk(plane, s, h, w);
            const x = i - box.lo[0], y = j - box.lo[1], z = kk - box.lo[2];
            if (x < 0 || y < 0 || z < 0 || x >= 4 || y >= 4 || z >= 4) continue;
            const v = x + 4 * (y + 4 * z);
            const alt = (truth[v] + 1 + Math.floor(r() * 3)) % CLASSES;
            for (let c = 0; c < CLASSES; c++) {
              let l = 4 * (r() - 0.5);
              if (peaked && c === truth[v]) l += 6 + 4 * r();
              if (peaked && c === alt) l += 5 + 4 * r();
              buf[c * P + h * N + w] = l;
              exact[v * CLASSES + c] += VIEW_WEIGHT[plane] * l;
            }
          }
        addLogits(acc, plane, s, 1, buf, VIEW_WEIGHT[plane]);
      }
    }
    const res = finishAccumulator(acc);
    const ids = FASTSURFER_LUT.map((e) => e[0]);
    let agree = 0;
    for (let v = 0; v < nv; v++) {
      let best = 0;
      for (let c = 1; c < CLASSES; c++) if (exact[v * CLASSES + c] > exact[v * CLASSES + best]) best = c;
      const x = v % 4, y = Math.floor(v / 4) % 4, z = Math.floor(v / 16);
      if (res.labels[idx(box.lo[0] + x, box.lo[1] + y, box.lo[2] + z)] === ids[best]) agree++;
    }
    return { agree: agree / nv, res, box };
  }

  it("keeping all classes reproduces the exact weighted sum", () => {
    expect(run(CLASSES, 1, false).agree).toBeGreaterThanOrEqual(0.95); // only fixed-point ties may differ
  });

  it("top-3 matches the exact sum for network-like (peaked) logits", () => {
    expect(run(3, 2, true).agree).toBe(1);
  });

  it("probabilities are bounded and voxels outside the box stay background", () => {
    const { res, box } = run(3, 3, true);
    const g = idx(box.lo[0], box.lo[1], box.lo[2]);
    expect(res.pCortex[g] + res.pWm[g]).toBeLessThanOrEqual(256);
    expect(res.labels[idx(0, 0, 0)]).toBe(0);
  });
});

// 256³ phantoms: a few seconds per test, more on a busy machine
describe("post-processing", { timeout: 30_000 }, () => {
  /** Two hemispheres (LIA: left = large i) with white matter, cortex and stray voxels. */
  function phantom() {
    const seg = new Int16Array(N * N * N);
    const ball = (c: [number, number, number], r: number, l: number) => {
      for (let k = c[2] - r; k <= c[2] + r; k++)
        for (let j = c[1] - r; j <= c[1] + r; j++)
          for (let i = c[0] - r; i <= c[0] + r; i++) if ((i - c[0]) ** 2 + (j - c[1]) ** 2 + (k - c[2]) ** 2 <= r * r) seg[idx(i, j, k)] = l;
    };
    ball([160, 128, 128], 20, 2); // left WM
    ball([96, 128, 128], 20, 41); // right WM
    for (let i = 96; i <= 160; i++) for (let j = 126; j <= 130; j++) for (let k = 126; k <= 130; k++) if (!seg[idx(i, j, k)]) seg[idx(i, j, k)] = 4; // bridge
    ball([160, 128, 152], 3, 1008); // left parcel near left WM
    ball([96, 128, 152], 3, 1008); // same parcel predicted near right WM
    ball([96, 108, 128], 1, 2); // left-WM island on the surface of the right white matter
    seg[idx(128, 20, 230)] = 17; // isolated voxel far outside the brain
    return seg;
  }

  it("split cortex assigns the right-hemisphere piece to ctx-rh", () => {
    const seg = splitCortexLabels(phantom());
    expect(seg[idx(160, 128, 152)]).toBe(1008);
    expect(seg[idx(96, 128, 152)]).toBe(2008);
  });

  it("brain mask drops far-away voxels", () => {
    const m = brainMask(phantom());
    expect(m[idx(160, 128, 128)]).toBe(1);
    expect(m[idx(128, 20, 230)]).toBe(0);
  });

  it("white-matter islands on the wrong side are flipped", () => {
    const seg = flipWmIslands(phantom());
    expect(seg[idx(96, 108, 128)]).toBe(41);
    expect(seg[idx(160, 128, 128)]).toBe(2);
  });
});
