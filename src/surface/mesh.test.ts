import { describe, expect, it } from "vitest";
import { type CortexSurfaceAsset, decodeSurfaceAsset, encodeSurfaceAsset } from "./mesh";

describe("surface asset format", () => {
  it("round trip (positions quantised to 0.01 mm)", () => {
    const p = Float32Array.from([10.123, -20.456, 30.789, 1, 2, 3, -100.5, 99.99, 0]);
    const a: CortexSurfaceAsset = {
      space: "MNI152NLin2009cAsym",
      source: "test",
      hemispheres: [
        { name: "left", surfaces: { white: p, mid: p, pial: p, inflated: p }, triangles: Uint32Array.from([0, 1, 2]), labels: Int16Array.from([1003, 0, 1035]), depth: Float32Array.from([1.5, -2.25, 0]) },
        { name: "right", surfaces: { white: p, mid: p, pial: p, inflated: p }, triangles: Uint32Array.from([2, 1, 0]), labels: Int16Array.from([2003, 2005, 0]), depth: Float32Array.from([0, 0, 0.01]) },
      ],
    };
    const b = decodeSurfaceAsset(encodeSurfaceAsset(a));
    expect(b.space).toBe(a.space);
    expect(b.hemispheres.map((h) => h.name)).toEqual(["left", "right"]);
    for (let i = 0; i < p.length; i++) expect(Math.abs(b.hemispheres[0].surfaces.pial[i] - p[i])).toBeLessThan(0.0051);
    expect([...b.hemispheres[1].triangles]).toEqual([2, 1, 0]);
    expect([...b.hemispheres[1].labels]).toEqual([2003, 2005, 0]);
    expect(b.hemispheres[0].depth[1]).toBeCloseTo(-2.25, 2);
  });
});
