import { describe, expect, it } from "vitest";
import { type VolumeGeometry, voxelToWorld } from "../core/geometry";
import { type Mat4, applyMat4, invert4, matrixFromParams } from "../core/transform";
import { type FslGrid, formatFslMat, fslToWorldMatrix, parseFslMat, voxelToFsl, worldToFslMatrix } from "./fslMat";

const geom = (axes: VolumeGeometry["axes"], spacing: [number, number, number], origin: [number, number, number]): VolumeGeometry => ({ axes, spacing, origin });
// Subject stored "neurological" in NIfTI terms (positive determinant): FSL flips x.
const subject: FslGrid = { nx: 176, ny: 240, nz: 256, geometry: geom([[0, 0, -1], [1, 0, 0], [0, -1, 0]], [1, 1.05, 1.1], [-80, -120, 140]) };
// MNI152 like FSL's own template: RAS sform diag(-2, 2, 2) → LPS axes (+1, −1, +1), negative determinant, no flip.
const mni: FslGrid = { nx: 91, ny: 109, nz: 91, geometry: geom([[1, 0, 0], [0, -1, 0], [0, 0, 1]], [2, 2, 2], [-90, 126, -72]) };

const close = (a: number[], b: number[], tol = 1e-6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], -Math.log10(tol)));

describe("FSL .mat", () => {
  it("uses FSL's scaled-voxel convention (flip only for positive determinant)", () => {
    const Smni = voxelToFsl(mni);
    close(applyMat4(Smni, [3, 4, 5]), [6, 8, 10]);
    const [a, b, c] = subject.geometry.axes;
    const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    expect(det).toBeGreaterThan(0);
    close(applyMat4(voxelToFsl(subject), [0, 2, 3]), [175, 2.1, 3.3]);
  });

  it("maps input FSL coordinates to reference FSL coordinates of the same world point", () => {
    const A: Mat4 = matrixFromParams({ tx: 3, ty: -7, tz: 12, rx: 8, ry: -5, rz: 11, sx: 1.08, sy: 0.95, sz: 1.02, hxy: 0.02, hxz: 0, hyz: -0.01 }, [0, 0, 0]);
    const M = worldToFslMatrix(A, subject, mni);
    for (const v of [[10, 20, 30], [100, 50, 200], [0, 0, 0]] as [number, number, number][]) {
      const fslIn = applyMat4(voxelToFsl(subject), v);
      const refWorld = applyMat4(A, voxelToWorld(subject.geometry, ...v));
      const refVox = applyMat4(invert4([...mniV2W()]), refWorld);
      close(applyMat4(M, fslIn), applyMat4(voxelToFsl(mni), refVox), 1e-4);
    }
    close(fslToWorldMatrix(M, subject, mni), A, 1e-9);
    // Inverse matrix = FLIRT matrix of the reverse direction.
    close(invert4(M), worldToFslMatrix(invert4(A), mni, subject), 1e-9);
  });

  it("writes and reads FLIRT text", () => {
    const M: Mat4 = [1.1, 0.02, -0.01, 3.5, -0.03, 0.97, 0.1, -12, 0, 0.05, 1.02, 7, 0, 0, 0, 1];
    const text = formatFslMat(M);
    expect(text.trim().split("\n")).toHaveLength(4);
    close(parseFslMat(text), M, 1e-9);
    expect(() => parseFslMat("1 0 0\n0 1 0")).toThrow();
    expect(() => parseFslMat("1 0 0 0  0 1 0 0  0 0 1 0  0 0 1 1")).toThrow();
  });
});

function mniV2W(): Mat4 {
  const g = mni.geometry;
  const [a, b, c] = g.axes;
  const s = g.spacing;
  return [a[0] * s[0], b[0] * s[1], c[0] * s[2], g.origin[0], a[1] * s[0], b[1] * s[1], c[1] * s[2], g.origin[1], a[2] * s[0], b[2] * s[1], c[2] * s[2], g.origin[2], 0, 0, 0, 1];
}
