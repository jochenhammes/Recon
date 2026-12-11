import { describe, expect, it } from "vitest";
import { identityGeometry } from "../core/geometry";
import { Volume3D } from "../viewer/volume";
import { surfaceNets } from "./isosurface";
import type { Hemisphere } from "./mesh";
import { applyThreshold, projectHemisphere, sampledVolume, sampleLinear, surfaceSpaceMatch } from "./project";

const N = 40, C = (N - 1) / 2;

/** Concentric "hemisphere": white r = 10, mid r = 11.5, pial r = 13 (same topology, radially scaled). */
function shell(): Hemisphere {
  const f = new Float32Array(N * N * N);
  for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) f[i + N * (j + N * k)] = 10 - Math.hypot(i - C, j - C, k - C);
  const m = surfaceNets(f, [N, N, N], 0);
  const at = (r: number) => {
    const p = Float32Array.from(m.positions);
    for (let v = 0; v < p.length; v += 3) {
      const d = Math.hypot(p[v] - C, p[v + 1] - C, p[v + 2] - C);
      for (let k = 0; k < 3; k++) p[v + k] = C + ((p[v + k] - C) * r) / d;
    }
    return p;
  };
  const nv = m.positions.length / 3;
  return { name: "left", surfaces: { white: at(10), mid: at(11.5), pial: at(13), inflated: at(13) }, triangles: m.triangles, labels: new Int16Array(nv), depth: new Float32Array(nv) };
}

function volume(fn: (r: number) => number): Volume3D {
  const d = new Float32Array(N * N * N);
  for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) d[i + N * (j + N * k)] = fn(Math.hypot(i - C, j - C, k - C));
  return new Volume3D(d, N, N, N, [1, 1, 1], identityGeometry([1, 1, 1]));
}

const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;

describe("surface projection", () => {
  const h = shell();
  const radial = sampledVolume(volume((r) => r));

  it("constant volume → constant vertex values", () => {
    const v = projectHemisphere(h, sampledVolume(volume(() => 3.5)), { mode: "mean" });
    expect(v.every((x) => Math.abs(x - 3.5) < 1e-5)).toBe(true);
  });

  it("radial gradient: mean, max, min, mid as expected", () => {
    expect(mean(projectHemisphere(h, radial, { mode: "mean" }))).toBeCloseTo(11.5, 1);
    expect(mean(projectHemisphere(h, radial, { mode: "max" }))).toBeCloseTo(13, 1);
    expect(mean(projectHemisphere(h, radial, { mode: "min" }))).toBeCloseTo(10, 1);
    expect(mean(projectHemisphere(h, radial, { mode: "mid" }))).toBeCloseTo(11.5, 1);
    // path extended by 1 mm on both sides
    expect(mean(projectHemisphere(h, radial, { mode: "max", outerMm: 1 }))).toBeCloseTo(14, 1);
    expect(mean(projectHemisphere(h, radial, { mode: "min", innerMm: 1 }))).toBeCloseTo(9, 1);
  });

  it("absmax keeps the sign of the largest magnitude", () => {
    const v = projectHemisphere(h, sampledVolume(volume((r) => (r < 11.5 ? 1 : -(r - 11.5) * 4))), { mode: "absmax" });
    expect(mean(v)).toBeCloseTo(-6, 0);
  });

  it("NaN voxels are ignored; all-NaN paths give NaN", () => {
    const part = projectHemisphere(h, sampledVolume(volume((r) => (r < 11 ? NaN : 5))), { mode: "mean" });
    expect(part.every((x) => Math.abs(x - 5) < 1e-4)).toBe(true);
    const none = projectHemisphere(h, sampledVolume(volume(() => NaN)), { mode: "mean" });
    expect(none.every((x) => Number.isNaN(x))).toBe(true);
  });

  it("label: majority of the sampled labels, 0 ignored", () => {
    const v = projectHemisphere(h, sampledVolume(volume((r) => (r < 10.8 ? 0 : r < 12.8 ? 1035 : 1028))), { mode: "label", samples: 9 });
    // nearest-voxel sampling: the voxel radius differs from the point radius by up to 0.87 mm
    expect(v.filter((x) => x === 1035).length / v.length).toBeGreaterThan(0.95);
    expect(v.every((x) => x === 1035 || x === 1028)).toBe(true);
  });

  it("registration: a translated dataset is sampled at the moved position", () => {
    const vol = volume((r) => r);
    // dataset world = reference world + (5, 0, 0): the shell centre in the data lies 5 mm further in x
    const same = sampledVolume(vol, (p) => [p[0], p[1], p[2]]);
    expect(sampleLinear(same, 3.3, 4.4, 5.5)).toBeCloseTo(sampleLinear(sampledVolume(vol), 3.3, 4.4, 5.5), 5);
    const moved = sampledVolume(vol, (p) => [p[0] - 5, p[1], p[2]]);
    const [x, y, z] = [C + 5, C, C];
    const { m, origin } = moved.w2v;
    const vx = m[0] * (x - origin[0]) + m[1] * (y - origin[1]) + m[2] * (z - origin[2]);
    expect(vx).toBeCloseTo(C, 5);
  });

  it("threshold and space match", () => {
    const t = applyThreshold(Float32Array.from([-3, -1, 0.5, 2.5]), 2, true);
    expect([...t].map((x) => (Number.isNaN(x) ? null : x))).toEqual([-3, null, null, 2.5]);
    const u = applyThreshold(Float32Array.from([-3, 1, 2.5]), 2, false);
    expect([...u].map((x) => (Number.isNaN(x) ? null : x))).toEqual([null, null, 2.5]);
    expect(surfaceSpaceMatch("MNI152 2009c (T1, 2 mm)")).toBe("exact");
    expect(surfaceSpaceMatch("MNI152NLin2009cAsym")).toBe("exact");
    expect(surfaceSpaceMatch("MNI152 (SPM)")).toBe("approx");
    expect(surfaceSpaceMatch("nativ")).toBe("none");
    expect(surfaceSpaceMatch(undefined)).toBe("none");
  });
});
