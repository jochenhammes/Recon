import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { voxelToWorld, worldToVoxelTransform } from "../core/geometry";
import { IDENTITY_MAT4, IDENTITY_PARAMS, applyMat4, invert4, matrixFromParams, multiply4, transformedWorldToVoxel } from "../core/transform";
import { resampleInto } from "../resample/resample";
import { Volume3D } from "../viewer/volume";
import { parseNifti1 } from "../viewer/volumeLoader";
import { SPM_TO_MNI2009C, centaurCtRoute } from "./ctRoute";
import type { CentaurRois, MaskName } from "./rois";

const load = (name: string) => {
  const raw = gunzipSync(readFileSync(fileURLToPath(new URL(`../../public/templates/${name}`, import.meta.url))));
  return parseNifti1(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer).volume;
};

/** Boxes in MNI152 2009c world (mm) with their PET value; outside 1. */
const BOXES: { name: MaskName; lo: number[]; hi: number[]; value: number }[] = [
  { name: "Reference", lo: [-30, -80, -50], hi: [30, -60, -36], value: 1 },
  { name: "MetaTemporal", lo: [-60, -40, -20], hi: [-36, -10, 0], value: 3 },
  { name: "Temporoparietal", lo: [36, -60, 10], hi: [60, -30, 34], value: 2 },
  { name: "Frontal", lo: [-20, 30, 20], hi: [20, 54, 40], value: 1.5 },
];
const inBox = (p: number[], b: (typeof BOXES)[number]) => p.every((x, a) => x >= b.lo[a] && x <= b.hi[a]);

describe("CenTauR CT route", () => {
  /** Pseudo-CT, box PET in the same frame and box ROIs. */
  const phantom = () => {
    const transm = load("spm12_Transm.nii.gz");
    const mni = load("MNI152NLin2009cAsym_res-02_brainmask.nii.gz");
    let max = 0;
    for (const v of transm.data) max = Math.max(max, v);
    // Pseudo-CT: the transmission template moved/rotated/scaled into scanner coordinates (S: SPM world → CT world),
    // intensities mapped to HU, 1.2 × 1.2 × 3 mm.
    const center = voxelToWorld(transm.geometry, 45, 54, 45);
    const S = matrixFromParams({ ...IDENTITY_PARAMS, tx: -30, ty: 20, tz: -140, rx: -8, ry: 5, rz: 3, sx: 1.04, sy: 0.98, sz: 1.03 }, center);
    const spacing: [number, number, number] = [1.2, 1.2, 3];
    const grid = { nx: 170, ny: 200, nz: 70, geometry: { ...transm.geometry, origin: applyMat4(S, voxelToWorld(transm.geometry, -8, -8, -6)), spacing } };
    const moved = resampleInto(transm, transformedWorldToVoxel(worldToVoxelTransform(transm.geometry), S), grid, "linear");
    const hu = Float32Array.from(moved, (v) => {
      const r = (Number.isFinite(v) ? v : 0) / max;
      return r < 0.15 ? -1000 : r < 0.8 ? -1000 + ((r - 0.15) / 0.65) * 1040 : 40 + ((r - 0.8) / 0.2) * 1460;
    });
    const ct = new Volume3D(hu, grid.nz, grid.ny, grid.nx, [spacing[2], spacing[1], spacing[0]], grid.geometry);
    // PET on the CT grid (same PET/CT frame): value of the box the point falls in, in 2009c coordinates.
    const ctToMni = multiply4(SPM_TO_MNI2009C, invert4(S));
    const pet = ct.withData(new Float32Array(ct.data.length));
    for (let k = 0, o = 0; k < grid.nz; k++)
      for (let j = 0; j < grid.ny; j++)
        for (let i = 0; i < grid.nx; i++, o++) {
          const q = applyMat4(ctToMni, voxelToWorld(grid.geometry, i, j, k));
          // Uptake only inside the head (as in a real PET), so PET and CT share structure.
          pet.data[o] = hu[o] > -900 ? (BOXES.find((b) => inBox(q, b))?.value ?? 1) : 0;
        }
    // ROI masks on the 2009c grid, 4 mm inside each box (registration error of a few mm must not reach the edges).
    const rois: CentaurRois = { source: "boxes", space: "mni2009c", volumes: {} };
    for (const b of BOXES) {
      const d = new Float32Array(mni.data.length);
      for (let k = 0, o = 0; k < mni.nz; k++)
        for (let j = 0; j < mni.ny; j++)
          for (let i = 0; i < mni.nx; i++, o++) {
            const p = voxelToWorld(mni.geometry, i, j, k);
            d[o] = p.every((x, a) => x >= b.lo[a] + 4 && x <= b.hi[a] - 4) ? 1 : 0;
          }
      rois.volumes[b.name] = mni.withData(d);
    }
    return { transm, mni, ct, pet, rois };
  };
  const expectBoxes = (out: ReturnType<typeof centaurCtRoute>) => {
    for (const b of BOXES.filter((x) => x.name !== "Reference")) {
      const r = out.result.rois.find((x) => x.roi === b.name)!;
      expect(r.suvr).toBeCloseTo(b.value, 1);
    }
  };

  it("recovers ROI SUVRs through CT → CT template, the SPM → 2009c bridge and the PET/CT frame", () => {
    const { transm, mni, ct, pet, rois } = phantom();
    const out = centaurCtRoute({ pet, ct, petToCt: IDENTITY_MAT4, ctTemplate: transm, mniGrid: mni, rois, tracer: "FTP" });
    expectBoxes(out);
    // The Level-B link of the CT route is applied (FTP).
    expect(out.result.level).toBe("B");
    expect(out.result.rois.find((r) => r.roi === "MetaTemporal")!.suvrStd).toBeCloseTo(1.1245 * out.result.rois.find((r) => r.roi === "MetaTemporal")!.suvr - 0.1053, 6);
  }, 180000);

  it("registers PET → CT rigidly when they come from different acquisitions", () => {
    const { transm, mni, ct, pet, rois } = phantom();
    // Start 6 mm and 3° off; the rigid NMI step must bring the PET back onto the CT.
    const off = matrixFromParams({ ...IDENTITY_PARAMS, tx: 6, ty: -4, rz: 3 }, [0, 0, 0]);
    const out = centaurCtRoute({ pet, ct, petToCt: off, coregisterPet: true, ctTemplate: transm, mniGrid: mni, rois, tracer: "FTP" });
    expectBoxes(out);
  }, 240000);
});
