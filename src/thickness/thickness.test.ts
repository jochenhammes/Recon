import { describe, expect, it } from "vitest";
import { brainLabelMap } from "../brain/brainSeg";
import { corticalThickness } from "./eulerThickness";
import { cortexDomain, INNER, OUTER } from "./laplace";
import { regionalThickness } from "./regional";

type Dims = [number, number, number];

/** Phantom from a function of the voxel position (returns a FreeSurfer label). */
function phantom(dims: Dims, f: (x: number, y: number, z: number) => number): Int16Array {
  const lab = new Int16Array(dims[0] * dims[1] * dims[2]);
  for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) lab[x + dims[0] * (y + dims[1] * z)] = f(x, y, z);
  return lab;
}

/** Thickness along the z column through the centre of a slab phantom. */
function column(lab: Int16Array, n: number, z0: number, z1: number): number[] {
  const r = corticalThickness(lab, [n, n, n]);
  const out: number[] = [];
  for (let z = z0; z < z1; z++) out.push(r.thickness[n / 2 + n * (n / 2 + n * z)]);
  return out;
}

/** Mean thickness on the mid-cortical layer inside a central box. */
function midMean(lab: Int16Array, dims: Dims, inBox: (x: number, y: number, z: number) => boolean = () => true): number {
  const r = corticalThickness(lab, dims);
  let s = 0, k = 0;
  for (let z = 0; z < dims[2]; z++)
    for (let y = 0; y < dims[1]; y++)
      for (let x = 0; x < dims[0]; x++) {
        const v = x + dims[0] * (y + dims[1] * z);
        if (r.midLayer[v] && inBox(x, y, z)) {
          s += r.thickness[v];
          k++;
        }
      }
  return s / k;
}

describe("cortex domain", () => {
  it("classifies white matter as inner and background / other hemisphere as outer", () => {
    const n = 8;
    const lab = phantom([n, n, n], (_x, _y, z) => (z < 3 ? 2 : z === 3 ? 1008 : z === 4 ? 2008 : z === 5 ? 41 : 0));
    const dom = cortexDomain(lab, [n, n, n]);
    const i = dom.index[4 + n * (4 + n * 3)];
    expect(dom.nb[6 * i + 4]).toBe(INNER); // −z: white matter
    expect(dom.nb[6 * i + 5]).toBe(OUTER); // +z: right-hemisphere cortex
  });
});

describe("cortical thickness (Laplace + Yezzi–Prince)", () => {
  const n = 24;
  it("flat cortex open to CSF: 1 and 3 mm exactly", () => {
    expect(column(phantom([n, n, n], (_x, _y, z) => (z < 5 ? 2 : z < 8 ? 1008 : 0)), n, 5, 8)).toEqual([3, 3, 3]);
    expect(column(phantom([n, n, n], (_x, _y, z) => (z < 5 ? 2 : z < 6 ? 1008 : 0)), n, 5, 6)).toEqual([1]);
  });

  it("merged sulcal banks (no CSF between them) are measured per bank", () => {
    for (const [gm, t] of [
      [4, 2],
      [5, 2.5],
      [6, 3],
    ]) {
      const lab = phantom([n, n, n], (_x, _y, z) => (z < 5 ? 2 : z < 5 + gm ? 1008 : 2));
      for (const v of column(lab, n, 5, 5 + gm)) expect(v).toBeCloseTo(t, 5);
    }
  });

  it("touching hemispheres are separated", () => {
    const lab = phantom([n, n, n], (_x, _y, z) => (z < 5 ? 2 : z < 7 ? 1008 : z < 9 ? 2008 : 41));
    expect(column(lab, n, 5, 9)).toEqual([2, 2, 2, 2]);
  });

  it("oblique voxelised planes: exact layer thickness, open and merged", () => {
    const m = 48;
    const c = (m - 1) / 2;
    const u = 1 / Math.sqrt(3);
    const box = (x: number, y: number, z: number) => x >= 12 && x < 36 && y >= 12 && y < 36 && z >= 12 && z < 36;
    const open = phantom([m, m, m], (x, y, z) => {
      const s = (x + y + z - 3 * c) * u;
      return s < 0 ? 2 : s < 2.5 ? 1008 : 0;
    });
    // 4 voxel layers 1/√3 apart
    expect(midMean(open, [m, m, m], box)).toBeCloseTo(4 * u, 2);
    const merged = phantom([m, m, m], (x, y, z) => {
      const s = (x + y + z - 3 * c) * u;
      return s < 0 ? 2 : s < 5 ? 1008 : 2;
    });
    // 9 layers shared by two banks
    expect(midMean(merged, [m, m, m], box)).toBeCloseTo(4.5 * u, 2);
  });

  it("spherical shells of 1.5, 2.5 and 4 mm within 0.2 mm", () => {
    for (const T of [1.5, 2.5, 4]) {
      const r0 = 30;
      const m = 2 * Math.ceil(r0 + T + 4);
      const c = (m - 1) / 2;
      const lab = phantom([m, m, m], (x, y, z) => {
        const r = Math.hypot(x - c, y - c, z - c);
        return r < r0 ? 2 : r < r0 + T ? 1008 : 0;
      });
      expect(Math.abs(midMean(lab, [m, m, m]) - T)).toBeLessThan(0.2);
    }
  });
});

describe("regional thickness", () => {
  it("averages per parcel and hemisphere on the mid-cortical layer", () => {
    const n = 24;
    const lab = phantom([n, n, n], (x, _y, z) => (z < 5 ? (x < 12 ? 41 : 2) : z < 8 ? (x < 12 ? 2008 : 1008) : 0));
    const r = corticalThickness(lab, [n, n, n]);
    const s = regionalThickness(r, lab);
    expect(s.regions.map((g) => g.index)).toEqual([1008, 2008]);
    expect(s.regions[0].name).toBe("ctx-lh-inferiorparietal");
    expect(s.regions[1].name).toBe("ctx-rh-inferiorparietal");
    expect(s.regions[0].volumeMl).toBeCloseTo((12 * n * 3) / 1000, 6);
    // interior of each half is 3 mm; the hemisphere border and volume edges lower the mean (small phantom)
    expect(s.left).toBeGreaterThan(2);
    expect(s.left).toBeLessThanOrEqual(3);
    expect(s.right).toBeCloseTo(s.left, 6);
    expect(s.global).toBeCloseTo(s.left, 6);
    expect(s.regions[0].mean).toBeCloseTo(s.left, 6);
  });

  it("label map has 95 brain labels with both hemispheres of all 31 DKT parcels", () => {
    const m = brainLabelMap();
    expect(m.size).toBe(95);
    expect([...m.keys()].filter((l) => l >= 1000 && l < 2000).length).toBe(31);
    expect([...m.keys()].filter((l) => l >= 2000).length).toBe(31);
  });
});
