/**
 * Affine SPM-MNI (91×109×91, the space of the SPM12 PET/SPECT/Transm and the clinical CT templates) → MNI152 2009c
 * (the app's template space). Candidates: (a) clinical_scct (head CT) → 2009c T1, NMI; (b) union of the GAAIN
 * CenTauR ROIs, original set (SPM-MNI) → set "CenTauR_to_MNI_nLin" (2009c). Judged by the Dice of each ROI after mapping
 * the original set with the candidate against the 2009c set. Output: $CENTAUR_DATA/logs/spmBridge.txt.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { worldToVoxelTransform } from "../../../src/core/geometry";
import { IDENTITY_MAT4, type Mat4, transformedWorldToVoxel } from "../../../src/core/transform";
import { coregister } from "../../../src/registration/coregister";
import { resampleInto } from "../../../src/resample/resample";
import { gaussianSmooth } from "../../../src/edit/filters";
import { Volume3D } from "../../../src/viewer/volume";
import { parseNifti1 } from "../../../src/viewer/volumeLoader";

const DATA = process.env.CENTAUR_DATA ?? "data/centaur";
const nii = (path: string) => {
  let b = readFileSync(path);
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  return parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume;
};
const img = (v: Volume3D) => ({ data: v.data, dims: [v.nx, v.ny, v.nz] as [number, number, number], geometry: v.geometry });
const FILES: [string, string][] = [["CenTauR.nii", "Universal"], ["Meta_CenTauR.nii", "Meta"], ["Mesial_CenTauR.nii", "Mesial"], ["TP_CenTauR.nii", "TP"], ["Frontal_CenTauR.nii", "Frontal"], ["voi_CerebGry_tau_2mm.nii", "Reference"]];

describe.skipIf(!existsSync(`${DATA}/ROIs/CenTauR`))("SPM-MNI → MNI152 2009c bridge", () => {
  it("compares candidate affines by ROI Dice", () => {
    const t1 = nii("public/templates/MNI152NLin2009cAsym_res-02_T1w.nii.gz");
    const grid = { nx: t1.nx, ny: t1.ny, nz: t1.nz, geometry: t1.geometry };
    const orig = FILES.map(([f]) => nii(`${DATA}/ROIs/CenTauR/${f}`));
    const nlinDir = `${DATA}/ROIs/CenTauR_to_MNI_nLin`;
    const nlinFiles = readdirSync(nlinDir);
    const nlin = FILES.map(([f]) => {
      const stem = f.replace(".nii", "");
      const hit = nlinFiles.find((x) => x.includes(stem)) ?? nlinFiles.find((x) => x.toLowerCase().includes(stem.toLowerCase().split("_")[0]))!;
      const v = nii(`${nlinDir}/${hit}`);
      return resampleInto(v, worldToVoxelTransform(v.geometry), grid, "nearest");
    });
    const lines: string[] = [`nLin files: ${nlinFiles.join(", ")}`];
    /** Dice per ROI of the original set mapped with `m` (2009c world → SPM world) against the 2009c set. */
    const dice = (name: string, m: Mat4) => {
      const out = FILES.map(([, label], i) => {
        const o = orig[i];
        const mapped = resampleInto(o, transformedWorldToVoxel(worldToVoxelTransform(o.geometry), m), grid, "linear");
        let a = 0, b = 0, ab = 0;
        for (let k = 0; k < mapped.length; k++) {
          const x = mapped[k] >= 0.5 ? 1 : 0, y = nlin[i][k] > 0.5 ? 1 : 0;
          a += x;
          b += y;
          ab += x & y;
        }
        return `${label} ${((2 * ab) / (a + b)).toFixed(3)}`;
      });
      lines.push(`${name}: ${out.join(", ")}`);
      lines.push(`  matrix ${JSON.stringify(Array.from(m).map((x) => +x.toFixed(5)))}`);
    };
    dice("identity", IDENTITY_MAT4);
    // (a) head CT template → 2009c T1 (NMI, 12 dof).
    const scct = nii("public/templates/clinical_scct.nii.gz");
    const clamp = scct.withData(Float32Array.from(scct.data, (v) => Math.min(2000, Math.max(-1000, v))));
    const a = coregister(img(t1), img(clamp), { dof: 12, cost: "nmi", levels: [8, 4, 2], coarseSearch: true, initial: IDENTITY_MAT4 });
    dice("scct→T1 nmi", a.matrix);
    // (b) ROI union, smoothed, original → 2009c (NCC, 12 dof).
    const union = (vols: (Volume3D | Float32Array)[], ref: Volume3D) => {
      const d = new Float32Array(ref.data.length);
      vols.forEach((v, i) => {
        const data = v instanceof Volume3D ? v.data : v;
        for (let k = 0; k < d.length; k++) if (data[k] > 0.5) d[k] += i + 1;
      });
      return new Volume3D(gaussianSmooth(ref.withData(d), 4), ref.nz, ref.ny, ref.nx, ref.voxelSpacingMm, ref.geometry);
    };
    const fixedU = union(nlin, t1), movingU = union(orig, orig[0]);
    const b = coregister(img(fixedU), img(movingU), { dof: 12, cost: "ncc", levels: [4, 2], coarseSearch: false, initial: IDENTITY_MAT4 });
    dice("ROI union ncc", b.matrix);
    mkdirSync(`${DATA}/logs`, { recursive: true });
    writeFileSync(`${DATA}/logs/spmBridge.txt`, lines.join("\n") + "\n");
    expect(lines.length).toBeGreaterThan(2);
  });
});
