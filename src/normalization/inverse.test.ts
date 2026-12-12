import { describe, expect, it } from "vitest";
import { type Vec3, voxelToWorld, worldToVoxelTransform } from "../core/geometry";
import { IDENTITY_MAT4, IDENTITY_PARAMS, type Mat4, applyMat4, invert4, matrixFromParams } from "../core/transform";
import { resampleAtPoints, type TargetGrid } from "../resample/resample";
import { inverseFromField, inversePositions, invertNormalization, normalizationAffine } from "./inverse";
import { buildInverseDeformationField, parseDeformationField } from "./yfield";
import { type Normalization, fieldFromAffine } from "./model";

// small "template": 2 mm, LPS-like orientation as the MNI templates
const geometry = { origin: [60, 70, -50] as Vec3, axes: [[-1, 0, 0], [0, -1, 0], [0, 0, 1]] as [Vec3, Vec3, Vec3], spacing: [2, 2, 2] as Vec3 };
const grid: TargetGrid = { nx: 60, ny: 70, nz: 55, geometry };
const affine = matrixFromParams({ ...IDENTITY_PARAMS, tx: 4, ty: -6, tz: 3, rz: 8, rx: -5, sx: 1.08, sy: 0.95, sz: 1.02 }, [0, 0, 0]);

/** Pull-back field = affine⁻¹·x + smooth displacement (up to `amp` mm). */
function warpedField(amp: number): Float32Array {
  const f = fieldFromAffine(grid, affine);
  let o = 0;
  for (let k = 0; k < grid.nz; k++)
    for (let j = 0; j < grid.ny; j++)
      for (let i = 0; i < grid.nx; i++, o += 3) {
        const w = voxelToWorld(geometry, i, j, k);
        f[o] += amp * Math.sin(w[1] / 25) * Math.cos(w[2] / 30);
        f[o + 1] += amp * 0.8 * Math.sin(w[0] / 28 + 0.5);
        f[o + 2] += amp * 0.6 * Math.cos(w[0] / 35) * Math.sin(w[1] / 22);
      }
  return f;
}

/** Subject-space target grid (1.5 mm, other orientation) inside the region the template covers. */
const target: TargetGrid = { nx: 40, ny: 44, nz: 36, geometry: { origin: [-30, -33, -27], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], spacing: [1.5, 1.5, 1.5] } };

/** |y(x) − p| for the inverse positions of all target voxels (mm). */
function roundTripErrors(n: Normalization, pos: Float32Array): number[] {
  const comps = [0, 1, 2].map((c) => ({ nx: grid.nx, ny: grid.ny, nz: grid.nz, geometry, data: Float32Array.from({ length: grid.nx * grid.ny * grid.nz }, (_, v) => n.field[3 * v + c]) }));
  const w2v = worldToVoxelTransform(geometry);
  const ys = comps.map((g) => resampleAtPoints(g, w2v, pos.map((x) => (Number.isNaN(x) ? 1e9 : x)), "linear"));
  const errs: number[] = [];
  let o = 0;
  for (let k = 0; k < target.nz; k++)
    for (let j = 0; j < target.ny; j++)
      for (let i = 0; i < target.nx; i++, o++) {
        if (Number.isNaN(pos[3 * o])) continue;
        const p = voxelToWorld(target.geometry, i, j, k);
        errs.push(Math.hypot(ys[0][o] - p[0], ys[1][o] - p[1], ys[2][o] - p[2]));
      }
  return errs.sort((a, b) => a - b);
}

describe("inverse normalization", () => {
  it("inverts an affine normalization exactly", () => {
    const n: Normalization = { subjectId: "s", templateName: "T", grid, affine, field: fieldFromAffine(grid, affine), kind: "affine" };
    const inv = invertNormalization(n);
    expect(inv.unresolvedFraction).toBe(0);
    const pos = inversePositions(inv, target, IDENTITY_MAT4);
    let o = 0, worst = 0, valid = 0;
    for (let k = 0; k < target.nz; k++)
      for (let j = 0; j < target.ny; j++)
        for (let i = 0; i < target.nx; i++, o += 3) {
          if (Number.isNaN(pos[o])) continue;
          valid++;
          const e = applyMat4(affine, voxelToWorld(target.geometry, i, j, k));
          worst = Math.max(worst, Math.hypot(pos[o] - e[0], pos[o + 1] - e[1], pos[o + 2] - e[2]));
        }
    expect(valid).toBe(target.nx * target.ny * target.nz);
    expect(worst).toBeLessThan(0.01);
  });

  it("estimates the affine part of an imported field", () => {
    const n: Normalization = { subjectId: "s", templateName: "T", grid, affine: IDENTITY_MAT4, field: fieldFromAffine(grid, affine), kind: "imported" };
    const A = normalizationAffine(n);
    A.forEach((v, i) => expect(v).toBeCloseTo(affine[i], 4));
  });

  it("inverts a smooth nonlinear warp to well below a millimetre", () => {
    const n: Normalization = { subjectId: "s", templateName: "T", grid, affine, field: warpedField(8), kind: "nonlinear" };
    const inv = invertNormalization(n);
    expect(inv.unresolvedFraction).toBeLessThan(0.01);
    expect(inv.residualP99Mm).toBeLessThan(0.05);
    const errs = roundTripErrors(n, inversePositions(inv, target, IDENTITY_MAT4));
    expect(errs.length).toBeGreaterThan(0.95 * target.nx * target.ny * target.nz);
    expect(errs[Math.floor(errs.length / 2)]).toBeLessThan(0.1);
    expect(errs[Math.floor(0.99 * errs.length)]).toBeLessThan(0.5);
  });

  it("works for imported fields and follows the target's placement", () => {
    const n: Normalization = { subjectId: "s", templateName: "T", grid, affine: IDENTITY_MAT4, field: warpedField(6), kind: "imported" };
    const inv = invertNormalization(n);
    // target placed 5 mm shifted and rotated relative to the subject: positions must equal those of the moved grid
    const move: Mat4 = matrixFromParams({ ...IDENTITY_PARAMS, tx: 5, rz: 4 }, [0, 0, 0]);
    const direct = inversePositions(inv, target, move);
    const movedGeometry = { ...target.geometry, origin: applyMat4(move, target.geometry.origin), axes: target.geometry.axes.map((a) => applyMat4([...move.slice(0, 3), 0, ...move.slice(4, 7), 0, ...move.slice(8, 11), 0, 0, 0, 0, 1], a)) as [Vec3, Vec3, Vec3] };
    const viaGrid = inversePositions(inv, { ...target, geometry: movedGeometry }, IDENTITY_MAT4);
    let worst = 0;
    for (let i = 0; i < direct.length; i++) if (!Number.isNaN(direct[i])) worst = Math.max(worst, Math.abs(direct[i] - viaGrid[i]));
    expect(worst).toBeLessThan(1e-3);
    expect(invert4(inv.affine)).toBeDefined();
  });

  it("brings a template-space image back onto the subject (round trip)", () => {
    const n: Normalization = { subjectId: "s", templateName: "T", grid, affine, field: warpedField(8), kind: "nonlinear" };
    // subject image: smooth blob in subject space; forward into the template, then back
    const blob = (p: Vec3) => Math.exp(-((p[0] - 5) ** 2 + (p[1] + 4) ** 2 + (p[2] - 2) ** 2) / (2 * 12 ** 2));
    const tplData = new Float32Array(grid.nx * grid.ny * grid.nz);
    for (let v = 0; v < tplData.length; v++) tplData[v] = blob([n.field[3 * v], n.field[3 * v + 1], n.field[3 * v + 2]]);
    const pos = inversePositions(invertNormalization(n), target, IDENTITY_MAT4);
    const back = resampleAtPoints({ nx: grid.nx, ny: grid.ny, nz: grid.nz, geometry, data: tplData }, worldToVoxelTransform(geometry), pos, "linear");
    let o = 0, worst = 0;
    for (let k = 0; k < target.nz; k++)
      for (let j = 0; j < target.ny; j++)
        for (let i = 0; i < target.nx; i++, o++) {
          if (Number.isNaN(pos[3 * o])) continue;
          worst = Math.max(worst, Math.abs(back[o] - blob(voxelToWorld(target.geometry, i, j, k))));
        }
    expect(worst).toBeLessThan(0.02);
  });

  it("writes the inverse as iy_*.nii and reads it back as an inverse field", () => {
    const n: Normalization = { subjectId: "s", templateName: "T", grid, affine, field: warpedField(8), kind: "nonlinear" };
    const inv = invertNormalization(n);
    const pos = inversePositions(inv, target, IDENTITY_MAT4);
    const bytes = buildInverseDeformationField(target, pos, "T");
    const parsed = parseDeformationField(bytes.buffer);
    expect([parsed.grid.nx, parsed.grid.ny, parsed.grid.nz]).toEqual([target.nx, target.ny, target.nz]);
    const fromFile = inverseFromField(parsed.grid, parsed.field);
    // the file's own grid evaluated through the imported inverse gives back the stored positions
    const again = inversePositions(fromFile, target, IDENTITY_MAT4);
    let maxErr = 0, nan = 0;
    for (let i = 0; i < pos.length; i++) {
      if (Number.isNaN(pos[i])) {
        if (Number.isNaN(again[i])) nan++;
        continue;
      }
      maxErr = Math.max(maxErr, Math.abs(again[i] - pos[i]));
    }
    expect(maxErr).toBeLessThan(1e-3);
    expect(nan).toBe(pos.filter((x) => Number.isNaN(x)).length);
    // and a coarser target still agrees with the computed inverse
    const coarse: TargetGrid = { nx: 20, ny: 22, nz: 18, geometry: { ...target.geometry, origin: [-29.25, -32.25, -26.25], spacing: [3, 3, 3] } };
    const a = inversePositions(inv, coarse, IDENTITY_MAT4), b = inversePositions(fromFile, coarse, IDENTITY_MAT4);
    const d: number[] = [];
    for (let i = 0; i < a.length; i += 3) if (!Number.isNaN(a[i]) && !Number.isNaN(b[i])) d.push(Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]));
    d.sort((x, y) => x - y);
    expect(d[Math.floor(d.length * 0.99)]).toBeLessThan(0.05);
  });
});
