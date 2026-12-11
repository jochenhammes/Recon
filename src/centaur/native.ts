import { applyWorldToVoxel, invert3, voxelToWorld, worldToVoxelTransform } from "../core/geometry";
import { type Mat4, applyMat4, transformedWorldToVoxel } from "../core/transform";
import type { Normalization } from "../normalization/model";
import { type Interpolation, resampleAtPoints } from "../resample/resample";
import type { Volume3D } from "../viewer/volume";
import { type CentaurRois, type MaskName, ROI_NAMES, type RoiMean } from "./rois";

/**
 * ROI means in the subject's own space, as the standard method measures them (SPM12_Centaur.m): every voxel of the
 * subject grid looks up its template position (inverse of the pull-back field) and takes the ROI labels there
 * (nearest neighbour, like SPM's `iy_` deformation); the PET is sampled at the subject voxels (B-spline by default,
 * as `spm_reslice` with order 4); target ROIs are cut with the subject's tissue mask, the reference is not.
 *
 * @param tissue tissue mask of the subject (> 0.5 = tissue) on the grid to measure on, e.g. the conformed 1 mm grid of
 *   the FastSurfer segmentation (`tissueFromLabels`), in the subject's world (the T1 frame).
 * @param petToSubject PET world → subject world (rigid coregistration).
 */
export function nativeRoiMeans(pet: Volume3D, petToSubject: Mat4, n: Normalization, rois: CentaurRois, tissue: Volume3D, opts: { interpolation?: Interpolation; gate?: boolean; refGate?: boolean; gateDilate?: number } = {}): RoiMean[] {
  const names = [...ROI_NAMES, "Reference"].filter((m) => rois.volumes[m as MaskName]) as MaskName[];
  const masks = names.map((m) => rois.volumes[m]!);
  const maskW2v = masks.map((m) => worldToVoxelTransform(m.geometry));
  const sub = tissue.geometry;
  const inv = templatePositions(n);

  // Label bits per subject voxel.
  const idx: number[] = [];
  const lab: number[] = [];
  for (let k = 0, o = 0; k < tissue.nz; k++)
    for (let j = 0; j < tissue.ny; j++)
      for (let i = 0; i < tissue.nx; i++, o++) {
        const x = inv(voxelToWorld(sub, i, j, k));
        if (!x) continue;
        let bits = 0;
        masks.forEach((m, b) => {
          const v = applyWorldToVoxel(maskW2v[b], x);
          const a = Math.round(v[0]), c = Math.round(v[1]), d = Math.round(v[2]);
          if (a < 0 || c < 0 || d < 0 || a >= m.nx || c >= m.ny || d >= m.nz) return;
          if (m.data[a + m.nx * (c + m.ny * d)] > 0.5) bits |= 1 << b;
        });
        if (bits) {
          idx.push(o);
          lab.push(bits);
        }
      }

  // PET at the labelled subject voxels only.
  const pts = new Float32Array(idx.length * 3);
  const nxy = tissue.nx * tissue.ny;
  idx.forEach((o, q) => {
    const k = Math.floor(o / nxy), j = Math.floor((o - k * nxy) / tissue.nx), i = o - k * nxy - j * tissue.nx;
    const p = voxelToWorld(sub, i, j, k);
    pts[3 * q] = p[0];
    pts[3 * q + 1] = p[1];
    pts[3 * q + 2] = p[2];
  });
  const vals = resampleAtPoints(pet, transformedWorldToVoxel(worldToVoxelTransform(pet.geometry), petToSubject), pts, opts.interpolation ?? "bspline");

  const voxelMl = (sub.spacing[0] * sub.spacing[1] * sub.spacing[2]) / 1000;
  const gate = opts.gate ?? true;
  const tis = opts.gateDilate ? morph(tissue, opts.gateDilate) : tissue.data;
  return names.map((name, b) => {
    let sum = 0, cnt = 0;
    idx.forEach((o, q) => {
      if (!(lab[q] & (1 << b))) return;
      if (gate && (name !== "Reference" || opts.refGate) && !(tis[o] > 0.5)) return;
      const v = vals[q];
      if (!Number.isFinite(v)) return;
      sum += v;
      cnt++;
    });
    return { name, mean: cnt ? sum / cnt : NaN, voxels: cnt, volumeMl: cnt * voxelMl };
  });
}

/**
 * Inverse of the pull-back field: subject world → template world. Starts from the affine part and refines with
 * Newton steps on the trilinearly interpolated field (Jacobian from the first iterate). Returns undefined outside the
 * template grid.
 */
export function templatePositions(n: Normalization): (q: number[]) => [number, number, number] | undefined {
  const g = n.grid;
  const { nx, ny, nz } = g;
  const f = n.field;
  const w2v = worldToVoxelTransform(g.geometry);
  const F = (u: number[], out: number[]) => {
    const x = Math.min(nx - 1.001, Math.max(0, u[0])), y = Math.min(ny - 1.001, Math.max(0, u[1])), z = Math.min(nz - 1.001, Math.max(0, u[2]));
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    const fx = x - i, fy = y - j, fz = z - k;
    for (let c = 0; c < 3; c++) {
      const at = (a: number, b: number, d: number) => f[3 * (i + a + nx * (j + b + ny * (k + d))) + c];
      const c00 = at(0, 0, 0) * (1 - fx) + at(1, 0, 0) * fx, c10 = at(0, 1, 0) * (1 - fx) + at(1, 1, 0) * fx;
      const c01 = at(0, 0, 1) * (1 - fx) + at(1, 0, 1) * fx, c11 = at(0, 1, 1) * (1 - fx) + at(1, 1, 1) * fx;
      out[c] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
    }
  };
  const p = [0, 0, 0], pa = [0, 0, 0], pb = [0, 0, 0];
  return (q) => {
    const u = applyWorldToVoxel(w2v, applyMat4(n.affine, q as [number, number, number])) as number[];
    if (u[0] < -1 || u[1] < -1 || u[2] < -1 || u[0] > nx || u[1] > ny || u[2] > nz) return undefined;
    // Jacobian dF/du at the start (central differences, half a voxel).
    const J: number[] = new Array(9);
    for (let a = 0; a < 3; a++) {
      const up = [...u], dn = [...u];
      up[a] += 0.5;
      dn[a] -= 0.5;
      F(up, pa);
      F(dn, pb);
      for (let c = 0; c < 3; c++) J[3 * c + a] = pa[c] - pb[c];
    }
    const det = J[0] * (J[4] * J[8] - J[5] * J[7]) - J[1] * (J[3] * J[8] - J[5] * J[6]) + J[2] * (J[3] * J[7] - J[4] * J[6]);
    if (!(Math.abs(det) > 1e-9)) return undefined;
    const Ji = invert3(J);
    for (let it = 0; it < 4; it++) {
      F(u, p);
      const r = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
      for (let a = 0; a < 3; a++) u[a] -= Ji[3 * a] * r[0] + Ji[3 * a + 1] * r[1] + Ji[3 * a + 2] * r[2];
    }
    if (u[0] < -0.5 || u[1] < -0.5 || u[2] < -0.5 || u[0] > nx - 0.5 || u[1] > ny - 0.5 || u[2] > nz - 0.5) return undefined;
    return voxelToWorld(g.geometry, u[0], u[1], u[2]);
  };
}

/** Binary dilation (r > 0) or erosion (r < 0) of a mask by |r| voxels (6-neighbourhood, repeated). */
function morph(v: Volume3D, r: number): Float32Array {
  const { nx, ny, nz } = v;
  let a = Float32Array.from(v.data, (x) => (x > 0.5 ? 1 : 0));
  const grow = r > 0;
  for (let it = 0; it < Math.abs(r); it++) {
    const b = Float32Array.from(a);
    for (let k = 1; k < nz - 1; k++)
      for (let j = 1; j < ny - 1; j++)
        for (let i = 1; i < nx - 1; i++) {
          const o = i + nx * (j + ny * k);
          const nb = [o - 1, o + 1, o - nx, o + nx, o - nx * ny, o + nx * ny];
          if (grow ? !a[o] && nb.some((q) => a[q]) : a[o] && nb.some((q) => !a[q])) b[o] = grow ? 1 : 0;
        }
    a = b;
  }
  return a;
}
