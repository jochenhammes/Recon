/**
 * Tau-PET template for the CenTauR PET-only route (CENTAUR-PLAN Phase 2) from ALL subjects of a tracer: the SUVR
 * images in MNI space that `petOnly.test.ts` caches (stage 1, through the validated MR route). Written as a 4D NIfTI in
 * the format the app reads as an adaptive PET template ("Eigene PET-Vorlage"): volume 1 = mean of the negatives,
 * volume 2 = mean of the positives (FTP: CU / AD; MK-6240: Aβ− / Aβ+), MNI152 2009c 2 mm, SUVR (inferior cerebellar GM).
 * Licensed derivative of the GAAIN data: for our own use, not shipped with the app. Not part of the normal test run.
 *
 * Env: CENTAUR_DATA, CENTAUR_TRACER (MK6240 | FTP). Output: $CENTAUR_DATA/templates/CenTauR_<tracer>_adaptive_MNI2009c_2mm.nii.gz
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
    const mean = (sel: string[]) => {
      const acc = new Float32Array(nvox);
      for (const id of sel) {
        const z = gunzipSync(readFileSync(`${CACHE}/${id}.suvr.gz`));
        const d = new Float32Array(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
        for (let i = 0; i < nvox; i++) acc[i] += d[i] / sel.length;
      }
      return acc;
    };
    const negIds = ids.filter((id) => !positive.get(id)), posIds = ids.filter((id) => positive.get(id));
    const MIN = Number(process.env.PETTPL_MIN ?? "6"); // lower only for a format check
    expect(negIds.length).toBeGreaterThanOrEqual(MIN);
    expect(posIds.length).toBeGreaterThanOrEqual(MIN);
    const neg = mean(negIds), pos = mean(posIds);
    const desc = `CenTauR ${TRACER} PET-only template n=${negIds.length}/${posIds.length} SUVR (GAAIN-derived)`;
    const file3d = buildNiftiFile(new Volume3D(neg, template.nz, template.ny, template.nx, template.voxelSpacingMm, template.geometry), { description: desc });
    // 3D → 4D (dim[0] = 4, dim[4] = 2) and the positive mean appended as volume 2.
    const out = new Uint8Array(file3d.length + nvox * 4);
    out.set(file3d);
    out.set(new Uint8Array(pos.buffer), file3d.length);
    const dv = new DataView(out.buffer);
    dv.setInt16(40, 4, true);
    dv.setInt16(48, 2, true);
    mkdirSync(`${DATA}/templates`, { recursive: true });
    const name = `${DATA}/templates/CenTauR_${TRACER}_adaptive_MNI2009c_2mm.nii.gz`;
    writeFileSync(name, gzipSync(out));
    console.log(`${name}: ${negIds.length} negative, ${posIds.length} positive`);
  });
});
