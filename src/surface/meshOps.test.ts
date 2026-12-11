import { describe, expect, it } from "vitest";
import { surfaceNets } from "./isosurface";
import { enclosedVolume, type Mesh, surfaceArea, topology, vertexCount } from "./mesh";
import { decimate, inflate, largestComponent, taubinSmooth } from "./meshOps";

function sphere(n = 40, r = 15, c = (n - 1) / 2): Mesh {
  const f = new Float32Array(n * n * n);
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) f[i + n * (j + n * k)] = r - Math.hypot(i - c, j - c, k - c);
  return surfaceNets(f, [n, n, n], 0);
}

describe("mesh operations", () => {
  it("Taubin smoothing keeps the volume (±1 %)", () => {
    const m = sphere();
    const v0 = enclosedVolume(m);
    const s = { positions: taubinSmooth(m, 20), triangles: m.triangles };
    expect(Math.abs(enclosedVolume(s) / v0 - 1)).toBeLessThan(0.01);
  });

  it("decimation keeps a closed manifold sphere and its shape", () => {
    const m = sphere();
    const d = decimate(m, Math.round(vertexCount(m) / 4));
    const t = topology(d);
    expect(vertexCount(d)).toBeLessThanOrEqual(Math.round(vertexCount(m) / 4) + 1);
    expect(t.boundaryEdges).toBe(0);
    expect(t.nonManifoldEdges).toBe(0);
    expect(t.misorientedEdges).toBe(0);
    expect(t.euler).toBe(2);
    expect(Math.abs(enclosedVolume(d) / enclosedVolume(m) - 1)).toBeLessThan(0.02);
    expect(Math.abs(surfaceArea(d) / surfaceArea(m) - 1)).toBeLessThan(0.05);
  });

  it("largest component drops small pieces", () => {
    const n = 40;
    const f = new Float32Array(n * n * n);
    for (let k = 0; k < n; k++)
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) f[i + n * (j + n * k)] = Math.max(12 - Math.hypot(i - 15, j - 20, k - 20), 3 - Math.hypot(i - 34, j - 20, k - 20));
    const m = surfaceNets(f, [n, n, n], 0);
    const { mesh } = largestComponent(m);
    expect(topology(mesh).euler).toBe(2);
    expect(enclosedVolume(mesh)).toBeGreaterThan(0.9 * (4 / 3) * Math.PI * 12 ** 3);
  });

  it("inflation of a sphere keeps the area; depth ≈ 0", () => {
    const m = sphere();
    const { inflated, depth } = inflate(m, 50);
    expect(Math.abs(surfaceArea({ positions: inflated, triangles: m.triangles }) / surfaceArea(m) - 1)).toBeLessThan(1e-3);
    expect(Math.max(...depth.map(Math.abs))).toBeLessThan(0.5);
  });
});
