import { describe, expect, it } from "vitest";
import { identityGeometry } from "../core/geometry";
import { corticalThickness } from "../thickness/eulerThickness";
import { cortexSurfaces, fillHoles } from "./cortexSurface";
import { topology } from "./mesh";

/** Spherical "hemisphere": white matter (label 2) r < 14, cortex (1003) 14 ≤ r < 17, CSF outside. */
function phantom(n = 48) {
  const labels = new Int16Array(n * n * n);
  const c = (n - 1) / 2;
  for (let k = 0; k < n; k++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const r = Math.hypot(i - c, j - c, k - c);
        labels[i + n * (j + n * k)] = r < 14 ? 2 : r < 17 ? 1003 : 0;
      }
  return { labels, dims: [n, n, n] as [number, number, number], c };
}

describe("cortex surfaces", () => {
  it("phantom: white, mid and pial at the expected radii, labels, inflated sphere", () => {
    const { labels, dims, c } = phantom();
    const th = corticalThickness(labels, dims);
    const g = identityGeometry([1, 1, 1]);
    const hemis = cortexSurfaces(labels, th.potential, dims, g, { targetVertices: 1500, inflateIterations: 20 });
    expect(hemis.map((h) => h.name)).toEqual(["left"]);
    const h = hemis[0];
    const radius = (p: Float32Array) => {
      let s = 0;
      for (let v = 0; v < p.length; v += 3) s += Math.hypot(p[v] - c, p[v + 1] - c, p[v + 2] - c);
      return s / (p.length / 3);
    };
    // voxel boundaries: white surface at r ≈ 14 (voxel faces ≈ 13.5–14.5), pial at 0.95 of the way to r ≈ 17
    expect(radius(h.surfaces.white)).toBeGreaterThan(13);
    expect(radius(h.surfaces.white)).toBeLessThan(14.5);
    expect(radius(h.surfaces.mid)).toBeGreaterThan(14.8);
    expect(radius(h.surfaces.mid)).toBeLessThan(16.2);
    expect(radius(h.surfaces.pial)).toBeGreaterThan(16);
    expect(radius(h.surfaces.pial)).toBeLessThan(17.5);
    const t = topology({ positions: h.surfaces.white, triangles: h.triangles });
    expect(t.euler).toBe(2);
    expect(t.boundaryEdges).toBe(0);
    expect(h.labels.every((l) => l === 1003)).toBe(true);
    expect(h.labels.length).toBeLessThanOrEqual(1501);
  });

  it("fillHoles closes cavities", () => {
    const n = 7;
    const m = new Uint8Array(n * n * n);
    for (let k = 1; k < 6; k++) for (let j = 1; j < 6; j++) for (let i = 1; i < 6; i++) m[i + n * (j + n * k)] = 1;
    m[3 + n * (3 + n * 3)] = 0;
    fillHoles(m, [n, n, n]);
    expect(m[3 + n * (3 + n * 3)]).toBe(1);
    expect(m[0]).toBe(0);
  });
});
