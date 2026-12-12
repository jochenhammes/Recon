import { describe, expect, it } from "vitest";
import type { Vec3 } from "../core/geometry";
import { IDENTITY_PARAMS, matrixFromParams } from "../core/transform";
import { invertNormalization } from "../normalization/inverse";
import { type Normalization, fieldFromAffine } from "../normalization/model";
import type { TargetGrid } from "../resample/resample";
import { nativeThicknessZ } from "./mniTransfer";

// template 2 mm (LPS-like axes), subject conformed grid 1 mm, shifted and slightly scaled against the template
const template: TargetGrid = { nx: 40, ny: 40, nz: 40, geometry: { origin: [40, 40, -40] as Vec3, axes: [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], spacing: [2, 2, 2] } };
const grid: TargetGrid = { nx: 48, ny: 48, nz: 48, geometry: { origin: [-24, -24, -24] as Vec3, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], spacing: [1, 1, 1] } };
const affine = matrixFromParams({ ...IDENTITY_PARAMS, tx: 3, ty: -2, sx: 1.05 }, [0, 0, 0]);
const n: Normalization = { subjectId: "s", templateName: "T", grid: template, affine, field: fieldFromAffine(template, affine), kind: "affine" };

describe("thickness z-map in the patient space", () => {
  it("follows the subject's own cortex and uses the pulled-back norm", () => {
    // cortex: spherical shell 14–17 mm, thickness 3 mm
    const th = new Float32Array(grid.nx * grid.ny * grid.nz).fill(NaN);
    let cortex = 0;
    for (let k = 0, v = 0; k < 48; k++)
      for (let j = 0; j < 48; j++)
        for (let i = 0; i < 48; i++, v++) {
          const r = Math.hypot(i - 24, j - 24, k - 24);
          if (r >= 14 && r <= 17) {
            th[v] = 3;
            cortex++;
          }
        }
    // norm: mean 2.5 mm, SD 0.25 mm everywhere except a missing (NaN) octant of the template
    const nt = template.nx * template.ny * template.nz;
    const mean = new Float32Array(nt).fill(2.5);
    const sd = new Float32Array(nt).fill(0.25);
    for (let k = 0, v = 0; k < 40; k++)
      for (let j = 0; j < 40; j++) for (let i = 0; i < 40; i++, v++) if (i < 20 && j < 20 && k < 20) mean[v] = NaN;
    const z = nativeThicknessZ(th, grid, invertNormalization(n), mean, sd, template);
    let inCortex = 0, outside = 0, two = 0, maxAbs = 0;
    for (let v = 0; v < z.length; v++) {
      if (Number.isNaN(z[v])) continue;
      if (Number.isNaN(th[v])) outside++;
      else inCortex++;
      if (Math.abs(z[v] - 2) < 1e-3) two++;
      maxAbs = Math.max(maxAbs, Math.abs(z[v]));
    }
    expect(outside).toBe(0);
    // most of the shell has a z of exactly (3 − 2.5)/0.25 = 2; the octant without norm stays empty
    expect(inCortex).toBeGreaterThan(0.6 * cortex);
    expect(inCortex).toBeLessThan(0.95 * cortex);
    // inside the shell the smoothed thickness is exactly 3 mm, and the edge of the norm's mask adds no outliers
    expect(two).toBe(inCortex);
    expect(maxAbs).toBeLessThan(2.001);
  });
});
