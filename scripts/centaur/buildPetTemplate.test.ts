/**
 * Tau-PET template for the CenTauR PET-only route (CENTAUR-PLAN Phase 2) from ALL subjects of a tracer: the SUVR
 * images in MNI space that `petOnly.test.ts` caches (stage 1, through the validated MR route). Written as a 4D NIfTI in
 * the format the app reads as an adaptive PET template ("Eigene PET-Vorlage"): volume 1 = mean of the negatives,
 * volume 2 = mean of the positives (FTP: CU / AD; MK-6240: Aβ− / Aβ+), MNI152 2009c 2 mm, SUVR (inferior cerebellar GM).
 * A second file holds the voxelwise standard deviation (sample SD, n − 1) of the same groups, volume 1 negatives,
 * volume 2 positives: with the means it gives z maps, z = (SUVR − mean_neg) / SD_neg.
 * Licensed derivative of the GAAIN data: for our own use, not shipped with the app. Not part of the normal test run.
 *
 * Env: CENTAUR_DATA, CENTAUR_TRACER (MK6240 | FTP). Output in $CENTAUR_DATA/templates/:
 * CenTauR_<tracer>_adaptive_MNI2009c_2mm.nii.gz (means) and CenTauR_<tracer>_SD_MNI2009c_2mm.nii.gz (SDs).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { Tracer } from "../../src/centaur/centaur";
import { parseCsv } from "../../src/centaur/validation";
import { buildNiftiFile } from "../../src/export/niftiWriter";
import { Volume3D } from "../../src/viewer/volume";
import { parseNifti1 } from "../../src/viewer/volumeLoader";

const DATA = process.env.CENTAUR_DATA ?? "data/centaur";
const TRACER = (process.env.CENTAUR_TRACER ?? "MK6240") as Tracer;
const CACHE = `${DATA}/petonly/${TRACER}`;
const CSV = `${DATA}/CenTauR_results_${TRACER}.csv`;

describe.skipIf(!existsSync(CSV) || !existsSync(CACHE))(`CenTauR PET template (${TRACER})`, () => {
  it("builds the adaptive template from all subjects", () => {
    let b = readFileSync("public/templates/MNI152NLin2009cAsym_res-02_T1w.nii.gz");
    b = gunzipSync(b);
    const template = parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume;
    const nvox = template.nx * template.ny * template.nz;
    const ids = parseCsv(readFileSync(CSV, "utf8")).map((r) => r.SubjectID).filter((id) => existsSync(`${CACHE}/${id}.suvr.gz`));
    const positive = new Map<string, boolean>();
    if (TRACER === "FTP") for (const id of ids) positive.set(id, id.startsWith("AD"));
    else for (const r of parseCsv(readFileSync(`${DATA}/MK_anonymised_demo.csv`, "utf8"))) positive.set(r.anonymised_ID, r["Ab status"] === "Pos");
    /** Voxelwise mean and sample SD of a group (sums in double precision). */
    const stats = (sel: string[]) => {
      const s1 = new Float64Array(nvox), s2 = new Float64Array(nvox);
      for (const id of sel) {
        const z = gunzipSync(readFileSync(`${CACHE}/${id}.suvr.gz`));
        const d = new Float32Array(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
        for (let i = 0; i < nvox; i++) {
          s1[i] += d[i];
          s2[i] += d[i] * d[i];
        }
      }
      const n = sel.length, mean = new Float32Array(nvox), sd = new Float32Array(nvox);
      for (let i = 0; i < nvox; i++) {
        mean[i] = s1[i] / n;
        sd[i] = Math.sqrt(Math.max(0, (s2[i] - (s1[i] * s1[i]) / n) / (n - 1)));
      }
      return { mean, sd };
    };
    /** 4D NIfTI (dim[0] = 4, dim[4] = 2) from two volumes on the template grid. */
    const write4d = (name: string, a: Float32Array, c: Float32Array, description: string) => {
      const file3d = buildNiftiFile(new Volume3D(a, template.nz, template.ny, template.nx, template.voxelSpacingMm, template.geometry), { description });
      const out = new Uint8Array(file3d.length + nvox * 4);
      out.set(file3d);
      out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), file3d.length);
      const dv = new DataView(out.buffer);
      dv.setInt16(40, 4, true);
      dv.setInt16(48, 2, true);
      writeFileSync(name, gzipSync(out));
      console.log(name);
    };
    const negIds = ids.filter((id) => !positive.get(id)), posIds = ids.filter((id) => positive.get(id));
    const MIN = Number(process.env.PETTPL_MIN ?? "6"); // lower only for a format check
    expect(negIds.length).toBeGreaterThanOrEqual(MIN);
    expect(posIds.length).toBeGreaterThanOrEqual(MIN);
    const neg = stats(negIds), pos = stats(posIds);
    const n = `n=${negIds.length}/${posIds.length}`;
    mkdirSync(`${DATA}/templates`, { recursive: true });
    write4d(`${DATA}/templates/CenTauR_${TRACER}_adaptive_MNI2009c_2mm.nii.gz`, neg.mean, pos.mean, `CenTauR ${TRACER} mean SUVR neg/pos ${n} (GAAIN-derived)`);
    write4d(`${DATA}/templates/CenTauR_${TRACER}_SD_MNI2009c_2mm.nii.gz`, neg.sd, pos.sd, `CenTauR ${TRACER} SD SUVR neg/pos ${n} (GAAIN-derived)`);
  });
});
