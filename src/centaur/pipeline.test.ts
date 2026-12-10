import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { voxelToWorld, worldToVoxelTransform } from "../core/geometry";
import { IDENTITY_PARAMS, applyMat4, matrixFromParams, transformedWorldToVoxel } from "../core/transform";
import { resampleInto } from "../resample/resample";
import { Volume3D } from "../viewer/volume";
import { parseNifti1 } from "../viewer/volumeLoader";
import { runCentaurPipeline, tissueOnTemplate } from "./pipeline";
import { tissueContrastFromLabels, tissueContrastTemplate, tissueFromLabels } from "./tissue";
import { type CentaurRois, type MaskName, roiMeans } from "./rois";

const load = (name: string) => {
  const raw = gunzipSync(readFileSync(fileURLToPath(new URL(`../../public/templates/${name}`, import.meta.url))));
  return parseNifti1(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer).volume;
};

/** Box mask (MNI mm) on the template grid. */
function boxMask(t: Volume3D, lo: [number, number, number], hi: [number, number, number]): Volume3D {
  const d = new Float32Array(t.data.length);
  for (let k = 0, o = 0; k < t.nz; k++)
    for (let j = 0; j < t.ny; j++)
      for (let i = 0; i < t.nx; i++, o++) {
        const p = voxelToWorld(t.geometry, i, j, k);
        d[o] = p[0] >= lo[0] && p[0] <= hi[0] && p[1] >= lo[1] && p[1] <= hi[1] && p[2] >= lo[2] && p[2] <= hi[2] ? 1 : 0;
      }
  return new Volume3D(d, t.nz, t.ny, t.nx, [t.geometry.spacing[2], t.geometry.spacing[1], t.geometry.spacing[0]], t.geometry);
}

/** Separable box filter (radius r voxels) on a volume's grid. */
function boxBlur(src: Float32Array, v: Volume3D, r: number): Float32Array {
  let a = src;
  const dims = [v.nx, v.ny, v.nz];
  const stride = [1, v.nx, v.nx * v.ny];
  for (let ax = 0; ax < 3; ax++) {
    const b = new Float32Array(a.length);
    for (let o = 0; o < a.length; o++) {
      const c = Math.floor(o / stride[ax]) % dims[ax];
      let s = 0, n = 0;
      for (let d = -r; d <= r; d++) {
        const q = c + d;
        if (q < 0 || q >= dims[ax]) continue;
        s += a[o + d * stride[ax]];
        n++;
      }
      b[o] = s / n;
    }
    a = b;
  }
  return a;
}

describe("subject tissue mask", () => {
  it("FastSurfer labels: ventricles, CSF, plexus and background are not tissue", () => {
    const grid = { nx: 4, ny: 3, nz: 1, geometry: { origin: [0, 0, 0] as [number, number, number], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [[number, number, number], [number, number, number], [number, number, number]], spacing: [1, 1, 1] as [number, number, number] } };
    const labels = [0, 2, 3, 4, 17, 24, 31, 43, 1035, 77, 8, 15];
    expect(Array.from(tissueFromLabels(labels, grid).data)).toEqual([0, 1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0]);
    expect(Array.from(tissueContrastFromLabels(labels, grid).data)).toEqual([0, 1, 0.5, 0, 0.5, 0, 0, 0, 0.5, 1, 0.5, 0]);
    expect(Array.from(tissueContrastTemplate([1, 0, 0.5], [0, 1, 0.5]))).toEqual([0.5, 1, 0.75]);
  });
});

describe("CenTauR pipeline (phantom, MR route)", () => {
  it("recovers ROI SUVRs after a known misplacement of the head", () => {
    const template = load("MNI152NLin2009cAsym_res-02_T1w.nii.gz");
    const brain = load("MNI152NLin2009cAsym_res-02_brainmask.nii.gz").data.map((v) => (v > 0.5 ? 1 : 0));
    // Synthetic ROIs (boxes in MNI mm, inside the brain) and an inferior-cerebellum reference box.
    const boxes: Record<MaskName, [[number, number, number], [number, number, number]]> = {
      MetaTemporal: [[-56, -30, -24], [-36, -6, -8]],
      MesialTemporal: [[22, -30, -22], [34, -14, -10]],
      Temporoparietal: [[40, -66, 16], [58, -42, 36]],
      Frontal: [[-30, 20, 24], [-10, 44, 44]],
      Universal: [[-12, -70, 30], [12, -50, 50]],
      Reference: [[-30, -76, -50], [30, -56, -38]],
    };
    const factor: Record<MaskName, number> = { MetaTemporal: 1.8, MesialTemporal: 2.4, Temporoparietal: 1.3, Frontal: 1.1, Universal: 1.6, Reference: 1 };
    const rois: CentaurRois = { volumes: {}, source: "phantom" };
    for (const [n, [lo, hi]] of Object.entries(boxes)) rois.volumes[n as MaskName] = boxMask(template, lo, hi);

    // PET in MNI: T1-like contrast (so PET → T1 has something to match) times uptake factor per ROI. The factor map is
    // smoothed (like a real PET) so that the two linear resamplings do not dominate the comparison at the box edges.
    const fac = new Float32Array(template.data.length).fill(1);
    for (const n of Object.keys(boxes) as MaskName[]) for (let o = 0; o < fac.length; o++) if (rois.volumes[n]!.data[o] > 0.5) fac[o] = factor[n];
    const smooth = boxBlur(boxBlur(fac, template, 2), template, 2);
    const petMni = new Float32Array(template.data.length);
    for (let o = 0; o < petMni.length; o++) petMni[o] = (0.3 + template.data[o] / 200) * smooth[o] * (brain[o] ? 1 : 0.3);
    const petTemplate = new Volume3D(petMni, template.nz, template.ny, template.nx, [2, 2, 2], template.geometry);
    const truth = Object.fromEntries(roiMeans(petTemplate, rois).map((m) => [m.name, m.mean]));

    // Subject frame: moved, rotated, scaled; T1 and PET share it (PET already in T1 frame).
    const center = voxelToWorld(template.geometry, 48, 57, 48);
    const S = matrixFromParams({ ...IDENTITY_PARAMS, tx: 25, ty: -15, tz: 20, rx: 6, ry: -4, rz: 9, sx: 1.04, sy: 0.97, sz: 1.02 }, center);
    const grid = { nx: 115, ny: 135, nz: 115, geometry: { ...template.geometry, origin: applyMat4(S, voxelToWorld(template.geometry, -9, -10, -9)) } };
    const w2v = transformedWorldToVoxel(worldToVoxelTransform(template.geometry), S);
    const move = (v: Volume3D) => new Volume3D(resampleInto(v, w2v, grid, "linear"), grid.nz, grid.ny, grid.nx, [2, 2, 2], grid.geometry);
    const t1 = move(template);
    const pet = move(petTemplate);

    const out = runCentaurPipeline({ pet, t1, template, templateMask: brain, rois, tracer: "FTP", route: "mr", warp: false });
    const ref = truth.Reference;
    for (const r of out.result.rois) {
      const expected = truth[r.roi] / ref;
      expect(Math.abs(r.suvr / expected - 1), `${r.roi}: ${r.suvr.toFixed(3)} vs ${expected.toFixed(3)}`).toBeLessThan(0.03);
    }
    expect(out.result.rois.map((r) => r.roi)).toEqual(["Universal", "MetaTemporal", "MesialTemporal", "Temporoparietal", "Frontal"]);

    // A tissue mask in the subject frame (the moved brain mask) comes back onto the template brain mask.
    const brainVol = new Volume3D(Float32Array.from(brain), template.nz, template.ny, template.nx, [2, 2, 2], template.geometry);
    const back = tissueOnTemplate(move(brainVol), out.normalization);
    let both = 0, a = 0, b = 0;
    for (let o = 0; o < back.length; o++) {
      a += back[o];
      b += brain[o];
      if (back[o] && brain[o]) both++;
    }
    expect((2 * both) / (a + b)).toBeGreaterThan(0.95);
  }, 300000);
});
