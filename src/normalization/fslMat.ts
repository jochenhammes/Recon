import { type VolumeGeometry, indexToWorldMatrix } from "../core/geometry";
import { type Mat4, invert4, multiply4 } from "../core/transform";

/**
 * FSL FLIRT matrices (.mat). FLIRT maps "scaled voxel" coordinates of the input image to those of the reference
 * image: x_fsl = voxel index · voxel size, with the first index flipped ((nx − 1 − i) · dx) when the voxel→world
 * matrix has a positive determinant (neurological storage). The determinant is the same in LPS and RAS, so the
 * app's LPS geometry decides the flip exactly as the NIfTI header would.
 */

export interface FslGrid {
  nx: number;
  ny: number;
  nz: number;
  geometry: VolumeGeometry;
}

/** Voxel index → world (row-major 4×4). */
export function voxelToWorld4(g: VolumeGeometry): Mat4 {
  const m = indexToWorldMatrix(g);
  return [m[0], m[1], m[2], g.origin[0], m[3], m[4], m[5], g.origin[1], m[6], m[7], m[8], g.origin[2], 0, 0, 0, 1];
}

/** Voxel index → FSL scaled-voxel coordinates. */
export function voxelToFsl(grid: FslGrid): Mat4 {
  const m = indexToWorldMatrix(grid.geometry);
  const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  const [sx, sy, sz] = grid.geometry.spacing;
  const S: Mat4 = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
  if (det > 0) {
    S[0] = -sx;
    S[3] = (grid.nx - 1) * sx;
  }
  return S;
}

/** world → world matrix (input world → reference world) as FLIRT matrix (input → reference). */
export function worldToFslMatrix(A: Mat4, input: FslGrid, reference: FslGrid): Mat4 {
  const inFslToWorld = multiply4(voxelToWorld4(input.geometry), invert4(voxelToFsl(input)));
  const refWorldToFsl = multiply4(voxelToFsl(reference), invert4(voxelToWorld4(reference.geometry)));
  return multiply4(refWorldToFsl, multiply4(A, inFslToWorld));
}

/** FLIRT matrix (input → reference) as world → world matrix (input world → reference world). */
export function fslToWorldMatrix(M: Mat4, input: FslGrid, reference: FslGrid): Mat4 {
  const inWorldToFsl = multiply4(voxelToFsl(input), invert4(voxelToWorld4(input.geometry)));
  const refFslToWorld = multiply4(voxelToWorld4(reference.geometry), invert4(voxelToFsl(reference)));
  return multiply4(refFslToWorld, multiply4(M, inWorldToFsl));
}

/** Text as written by FLIRT: four rows, two spaces between values. */
export function formatFslMat(M: Mat4): string {
  let s = "";
  for (let r = 0; r < 4; r++) s += [0, 1, 2, 3].map((c) => (Object.is(M[4 * r + c], -0) ? 0 : M[4 * r + c]).toFixed(10)).join("  ") + "  \n";
  return s;
}

/** Parses a FLIRT .mat (16 numbers, last row 0 0 0 1). */
export function parseFslMat(text: string): Mat4 {
  const v = text
    .trim()
    .split(/[\s,;]+/)
    .filter((x) => x.length > 0)
    .map(Number);
  if (v.length !== 16 || !v.every(Number.isFinite)) throw new Error("expected 16 numbers (4 × 4)");
  const last = v.slice(12);
  if (Math.abs(last[0]) > 1e-6 || Math.abs(last[1]) > 1e-6 || Math.abs(last[2]) > 1e-6 || Math.abs(last[3] - 1) > 1e-6) throw new Error("last row is not 0 0 0 1");
  const det = v[0] * (v[5] * v[10] - v[6] * v[9]) - v[1] * (v[4] * v[10] - v[6] * v[8]) + v[2] * (v[4] * v[9] - v[5] * v[8]);
  if (!(Math.abs(det) > 1e-9)) throw new Error("matrix is singular");
  return v;
}
