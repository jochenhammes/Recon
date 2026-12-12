// Exploratory diagnostic (CENTAUR-PLAN Phase 2): PET-only affine on MK-6240 – template choice and cost, against the MR-normalized image.
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { it } from "vitest";
import { affineToTemplate, maskedCorrelation } from "../../../src/centiloid/pipeline";
import { loadRois, roiMeans } from "../../../src/centaur/rois";
import { parseCsv } from "../../../src/centaur/validation";
import { worldToVoxelTransform } from "../../../src/core/geometry";
import { IDENTITY_MAT4 } from "../../../src/core/transform";
import { fieldFromAffine, pullbackPositions } from "../../../src/normalization/model";
import { resampleAtPoints } from "../../../src/resample/resample";
import { gaussianSmooth } from "../../../src/edit/filters";
import { Volume3D } from "../../../src/viewer/volume";
import { parseNifti1 } from "../../../src/viewer/volumeLoader";

const D = "data/centaur", T = process.env.CENTAUR_TRACER ?? "MK6240";
const nii = (p: string) => { let b = readFileSync(p); if (b[0] === 0x1f) b = gunzipSync(b); return parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume; };
const f32 = (p: string) => { const z = gunzipSync(readFileSync(p)); return new Float32Array(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength)); };
it("affine diagnostics", async () => {
  const tpl = nii("public/templates/MNI152NLin2009cAsym_res-02_T1w.nii.gz");
  const brain = nii("public/templates/MNI152NLin2009cAsym_res-02_brainmask.nii.gz").data.map((v) => (v > 0.5 ? 1 : 0));
  const grid = { nx: tpl.nx, ny: tpl.ny, nz: tpl.nz, geometry: tpl.geometry };
  const onT = (d: Float32Array) => new Volume3D(d, tpl.nz, tpl.ny, tpl.nx, tpl.voxelSpacingMm, tpl.geometry);
  const img = (v: Volume3D) => ({ data: v.data, dims: [v.nx, v.ny, v.nz] as [number, number, number], geometry: v.geometry });
  const rd = `${D}/ROIs/CenTauR_to_MNI_nLin`;
  const rois = await loadRois(readdirSync(rd).map((f) => ({ name: `${rd}/${f}`, bytes: new Uint8Array(readFileSync(`${rd}/${f}`)) })));
  const std = parseCsv(readFileSync(`${D}/CenTauR_results_${T}.csv`, "utf8"));
  const pos = new Map<string, boolean>();
  if (T === "FTP") for (const r of std) pos.set(r.SubjectID, r.SubjectID.startsWith("AD"));
  else for (const r of parseCsv(readFileSync(`${D}/MK_anonymised_demo.csv`, "utf8"))) pos.set(r.anonymised_ID, r["Ab status"] === "Pos");
  const ids = std.map((r) => r.SubjectID);
  const imgs = new Map(ids.map((id) => [id, f32(`${D}/petonly/${T}/${id}.suvr.gz`)]));
  const mean = (sel: string[]) => { const a = new Float32Array(brain.length); for (const id of sel) { const d = imgs.get(id)!; for (let i = 0; i < a.length; i++) a[i] += d[i] / sel.length; } return a; };
  const test = (process.env.IDS ?? "13,30,34,20,5,1,42").split(",");
  for (const id of test) {
    const others = ids.filter((x) => x !== id);
    const tNeg = mean(others.filter((x) => !pos.get(x))), tAll = mean(others), tPos = mean(others.filter((x) => pos.get(x)));
    const pet = nii(`${D}/${T.toLowerCase()}/${id}_T0_${T}.nii`);
    const petS = new Volume3D(gaussianSmooth(pet, 6), pet.nz, pet.ny, pet.nx, pet.voxelSpacingMm, pet.geometry);
    const mr = imgs.get(id)!;
    const s = std.find((r) => r.SubjectID === id)!;
    const out: string[] = [];
    for (const [name, t, src, cost] of [["neg-ncc", tNeg, pet, "ncc"], ["all-ncc", tAll, pet, "ncc"], ["all-nmi", tAll, pet, "nmi"], ["pos-ncc", tPos, pet, "ncc"], ["all-ncc-s6", tAll, petS, "ncc"]] as const) {
      const aff = affineToTemplate(img(onT(t)), img(src), brain, cost);
      const n = { subjectId: id, templateName: "x", grid, affine: aff.matrix, field: fieldFromAffine(grid, aff.matrix), kind: "affine" as const };
      const d = resampleAtPoints(pet, worldToVoxelTransform(pet.geometry), pullbackPositions(n, IDENTITY_MAT4), "linear");
      const m = roiMeans(onT(d), rois);
      const ref = m.find((x) => x.name === "Reference")!.mean, meta = m.find((x) => x.name === "MetaTemporal")!.mean / ref;
      out.push(`${name} meta=${meta.toFixed(2)} r=${maskedCorrelation(d, mr, brain).toFixed(3)}`);
    }
    appendFileSync(`${D}/logs/affineDiag_${T}.txt`, `${id} pos=${pos.get(id)} std=${Number(s.MetaTemporal_SUVR).toFixed(2)} | ${out.join(" | ")}\n`);
  }
});
