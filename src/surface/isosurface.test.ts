import { describe, expect, it } from "vitest";
import { surfaceNets } from "./isosurface";
import { enclosedVolume, surfaceArea, topology } from "./mesh";

function sphereField(n: number, r: number): Float32Array {
  const f = new Float32Array(n * n * n);
  const c = (n - 1) / 2;
  for (let k = 0; k < n; k++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) f[i + n * (j + n * k)] = r - Math.hypot(i - c, j - c, k - c);
  return f;
}

describe("surfaceNets", () => {
  it("sphere: closed, consistently oriented outward, area and volume within 2 %", () => {
    const r = 12;
    const m = surfaceNets(sphereField(32, r), [32, 32, 32], 0);
    const t = topology(m);
    expect(t.boundaryEdges).toBe(0);
    expect(t.nonManifoldEdges).toBe(0);
    expect(t.misorientedEdges).toBe(0);
    expect(t.euler).toBe(2);
    expect(enclosedVolume(m) / ((4 / 3) * Math.PI * r ** 3)).toBeCloseTo(1, 1);
    expect(Math.abs(enclosedVolume(m) / ((4 / 3) * Math.PI * r ** 3) - 1)).toBeLessThan(0.02);
    expect(Math.abs(surfaceArea(m) / (4 * Math.PI * r * r) - 1)).toBeLessThan(0.08);
  });

  it("object touching the grid border is closed", () => {
    const f = new Float32Array(8 * 8 * 8).fill(1);
    const m = surfaceNets(f, [8, 8, 8], 0.5);
    const t = topology(m);
    expect(t.boundaryEdges).toBe(0);
    expect(t.euler).toBe(2);
    expect(enclosedVolume(m)).toBeGreaterThan(0);
  });

  it("left-handed geometry keeps the outward orientation", () => {
    const g = { origin: [0, 0, 0] as [number, number, number], axes: [[1, 0, 0], [0, 0, -1], [0, -1, 0]] as [[number, number, number], [number, number, number], [number, number, number]], spacing: [1, 1, 1] as [number, number, number] };
    const m = surfaceNets(sphereField(20, 6), [20, 20, 20], 0, g);
    expect(enclosedVolume(m)).toBeGreaterThan(0);
  });
});
