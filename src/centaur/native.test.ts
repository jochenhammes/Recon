import { describe, expect, it } from "vitest";
import { voxelToWorld } from "../core/geometry";
import { IDENTITY_MAT4, type Mat4, applyMat4, invert4 } from "../core/transform";
import { fieldFromAffine } from "../normalization/model";
import { Volume3D } from "../viewer/volume";
import { nativeRoiMeans, templatePositions } from "./native";
import type { CentaurRois } from "./rois";

type V3 = [number, number, number];
const grid = (n: number, mm: number, origin: V3) => ({ nx: n, ny: n, nz: n, geometry: { origin, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [V3, V3, V3], spacing: [mm, mm, mm] as V3 } });
const vol = (g: ReturnType<typeof grid>, f: (p: number[]) => number) => {
  const d = new Float32Array(g.nx * g.ny * g.nz);
  for (let k = 0, o = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++, o++) d[o] = f(voxelToWorld(g.geometry, i, j, k));
  return new Volume3D(d, g.nz, g.ny, g.nx, [g.geometry.spacing[2], g.geometry.spacing[1], g.geometry.spacing[0]], g.geometry);
};
const inBox = (p: number[], lo: number[], hi: number[]) => p.every((x, a) => x >= lo[a] && x <= hi[a]);

describe("nativeRoiMeans", () => {
  it("carries template ROIs into a larger subject, cuts targets with the tissue mask, not the reference", () => {
    // Template: 2 mm; subject 10 % larger and shifted (subject → template: scale 1/1.1, shift).
    const tg = grid(40, 2, [-40, -40, -40]);
    const sg = grid(100, 1, [-50, -50, -50]);
    const s = 1 / 1.1;
    const A: Mat4 = [s, 0, 0, 2, 0, s, 0, -1, 0, 0, s, 0, 0, 0, 0, 1];
    const n = { subjectId: "s", templateName: "t", grid: tg, affine: A, field: fieldFromAffine(tg, A), kind: "affine" as const };
    const Ainv = invert4(A);
    const roiLo = [-10, -10, -10], roiHi = [10, 10, 10], refLo = [-30, -30, -30], refHi = [-20, -20, -20];
    const rois: CentaurRois = {
      source: "test",
      volumes: {
        Universal: vol(tg, (p) => (inBox(p, roiLo, roiHi) ? 1 : 0)),
        Reference: vol(tg, (p) => (inBox(p, refLo, refHi) ? 1 : 0)),
      },
    };
    // ROI and reference boxes as they lie in the subject.
    const sLo = (lo: number[]) => applyMat4(Ainv, lo as V3), sHi = (hi: number[]) => applyMat4(Ainv, hi as V3);
    // Non-tissue slab inside the ROI (x > 5 in the subject) with a value that would show if it were counted.
    const tissue = vol(sg, (p) => (p[0] > sLo(roiLo)[0] + 15 ? 0 : 1));
    // PET constant in a 3 mm margin around each box, so that rasterization at the edges does not change the means.
    const grow = (v: number[], d: number) => v.map((x) => x + d);
    const pet = vol(sg, (p) => {
      if (inBox(p, grow(sLo(roiLo), -3), grow(sHi(roiHi), 3))) return p[0] > sLo(roiLo)[0] + 15 ? 100 : 3;
      if (inBox(p, grow(sLo(refLo), -3), grow(sHi(refHi), 3))) return p[0] > sLo(refLo)[0] + 5 ? 1.5 : 1;
      return 0.5;
    });
    const m = nativeRoiMeans(pet, IDENTITY_MAT4, n, rois, tissue, { interpolation: "nearest" });
    const u = m.find((r) => r.name === "Universal")!, ref = m.find((r) => r.name === "Reference")!;
    expect(u.mean).toBeCloseTo(3, 5);
    // Reference not gated: both halves count (mean between 1 and 1.5).
    expect(ref.mean).toBeGreaterThan(1.1);
    expect(ref.mean).toBeLessThan(1.4);
    // Reference volume in the subject ≈ template volume × 1.1³ (6³ voxels of 2 mm = 1.728 ml → 2.30 ml).
    expect(ref.volumeMl).toBeGreaterThan(2.3 * 0.9);
    expect(ref.volumeMl).toBeLessThan(2.3 * 1.1);
  });

  it("inverts a smooth nonlinear field (template → subject → template within 0.1 mm)", () => {
    const tg = grid(40, 2, [-40, -40, -40]);
    const field = new Float32Array(40 * 40 * 40 * 3);
    for (let k = 0, o = 0; k < 40; k++)
      for (let j = 0; j < 40; j++)
        for (let i = 0; i < 40; i++, o++) {
          const p = voxelToWorld(tg.geometry, i, j, k);
          field[3 * o] = 1.05 * p[0] + 3 * Math.sin(p[1] / 15);
          field[3 * o + 1] = 0.95 * p[1] + 2 * Math.cos(p[2] / 12);
          field[3 * o + 2] = p[2] + 2.5 * Math.sin(p[0] / 18);
        }
    const n = { subjectId: "s", templateName: "t", grid: tg, affine: [1 / 1.05, 0, 0, 0, 0, 1 / 0.95, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as Mat4, field, kind: "nonlinear" as const };
    const inv = templatePositions(n);
    let worst = 0;
    for (const x of [[0, 0, 0], [10, -7, 5], [-20, 15, -12], [25, 25, 25], [-30, 5, 20]]) {
      const q = [1.05 * x[0] + 3 * Math.sin(x[1] / 15), 0.95 * x[1] + 2 * Math.cos(x[2] / 12), x[2] + 2.5 * Math.sin(x[0] / 18)];
      const y = inv(q)!;
      worst = Math.max(worst, ...y.map((v, a) => Math.abs(v - x[a])));
    }
    expect(worst).toBeLessThan(0.1);
  });
});
