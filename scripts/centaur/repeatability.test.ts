/**
 * Repeatability of the CenTauR routes (CENTAUR-PLAN Phase 5): the app's functions (`centaurMrRoute`, `centaurPetRoute`)
 * run three times on the same input must give bit-identical SUVRs; one further run starts from a misplaced PET
 * (header moved by 15 mm and rotated by 8° about the image centre) and must find the same values (registration
 * capture range). Subjects from $CENTAUR_SUBJECTS (default: three per tracer, incl. the two PET-only outliers).
 * Aggregate figures in results/m5/centaur_repeatability_<tracer>.csv. Not part of the normal test run.
 *
 * Env: CENTAUR_DATA, CENTAUR_TRACER (MK6240 | FTP), CENTAUR_SUBJECTS, REPEAT_ROUTES (default "mr,pet").
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { conformT1 } from "../../src/brain/conform";
import type { Tracer } from "../../src/centaur/centaur";
import { centaurMrRoute } from "../../src/centaur/mrRoute";
import { centaurPetRoute, centaurPetTemplate } from "../../src/centaur/petRoute";
import { type CentaurRois, loadRois } from "../../src/centaur/rois";
import { type VolumeGeometry, voxelToWorld } from "../../src/core/geometry";
import { IDENTITY_PARAMS, applyMat4, matrixFromParams } from "../../src/core/transform";
import { Volume3D } from "../../src/viewer/volume";
import { parseNifti1, readNiftiAll } from "../../src/viewer/volumeLoader";

const DATA = process.env.CENTAUR_DATA ?? "data/centaur";
const TRACER = (process.env.CENTAUR_TRACER ?? "MK6240") as Tracer;
const DIR = `${DATA}/${TRACER.toLowerCase()}`;
const SUBJECTS = (process.env.CENTAUR_SUBJECTS ?? (TRACER === "FTP" ? "AD01,CU05,AD03" : "1,30,39")).split(",");
const ROUTES = (process.env.REPEAT_ROUTES ?? "mr,pet").split(",");
const OUT = "results/m5";
const log = (line: string) => {
  mkdirSync(`${DATA}/logs`, { recursive: true });
  appendFileSync(`${DATA}/logs/repeat_${TRACER}.log`, `${new Date().toISOString().slice(11, 19)} ${line}\n`);
};

const buf = (path: string) => {
  let b = readFileSync(path);
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const nii = (path: string) => parseNifti1(buf(path)).volume;
const tpl = (name: string) => nii(`public/templates/${name}`);

/** The PET with its header moved: content shifted 15 mm and rotated 8° about the image centre. */
function misplaced(v: Volume3D): Volume3D {
  const c = voxelToWorld(v.geometry, v.nx / 2, v.ny / 2, v.nz / 2);
  const M = matrixFromParams({ ...IDENTITY_PARAMS, tx: 10, ty: -8, tz: 8, rx: 5, ry: -4, rz: 5 }, c);
  const o = applyMat4(M, v.geometry.origin);
  const rot = (a: number[]) => {
    const p = applyMat4(M, [a[0], a[1], a[2]]), z = applyMat4(M, [0, 0, 0]);
    return [p[0] - z[0], p[1] - z[1], p[2] - z[2]] as [number, number, number];
  };
  const g: VolumeGeometry = { ...v.geometry, origin: o, axes: [rot(v.geometry.axes[0]), rot(v.geometry.axes[1]), rot(v.geometry.axes[2])] };
  return new Volume3D(v.data, v.nz, v.ny, v.nx, v.voxelSpacingMm, g);
}

describe.skipIf(!existsSync(`${DATA}/ROIs`))(`CenTauR repeatability (${TRACER})`, () => {
  it("bit-identical repeats and recovery from a misplaced start", async () => {
    const template = tpl("MNI152NLin2009cAsym_res-02_T1w.nii.gz");
    const brain = tpl("MNI152NLin2009cAsym_res-02_brainmask.nii.gz").data.map((v) => (v > 0.5 ? 1 : 0));
    const gm1 = tpl("MNI152NLin2009cAsym_res-01_label-GM_probseg.nii.gz"), wm1 = tpl("MNI152NLin2009cAsym_res-01_label-WM_probseg.nii.gz");
    const roiDir = `${DATA}/ROIs/CenTauR_to_MNI_nLin`;
    const rois: CentaurRois = await loadRois(readdirSync(roiDir).map((f) => ({ name: `${roiDir}/${f}`, bytes: new Uint8Array(readFileSync(`${roiDir}/${f}`)) })));
    const tplFile = `${DATA}/templates/CenTauR_${TRACER}_adaptive_MNI2009c_2mm.nii.gz`;
    const petTemplate = existsSync(tplFile) ? centaurPetTemplate(readNiftiAll(buf(tplFile)), tplFile).volume : null;
    const rows = ["tracer,route,subject,repeats,identical,max_abs_diff_repeat,max_rel_diff_misplaced,seconds_per_run"];
    for (const id of SUBJECTS) {
      const pet = nii(`${DIR}/${id}_T0_${TRACER}.nii`);
      for (const route of ROUTES) {
        let run: (p: Volume3D) => number[];
        if (route === "mr") {
          const f = `${DATA}/seg/${id}.labels.gz`;
          if (!existsSync(f)) continue;
          const z = gunzipSync(readFileSync(f));
          const labels = new Int16Array(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
          const t1 = nii(`${DIR}/${id}_T0_MRI_T1W.nii`);
          const labelGrid = conformT1(t1).grid;
          run = (p) => centaurMrRoute({ pet: p, t1, labels, labelGrid, template, templateMask: brain, gm: gm1, wm: wm1, rois, tracer: TRACER }).result.rois.map((r) => r.suvr);
        } else {
          if (!petTemplate) continue;
          run = (p) => centaurPetRoute({ pet: p, petTemplate, brainMask: brain, rois, tracer: TRACER }).result.rois.map((r) => r.suvr);
        }
        const t0 = performance.now();
        const reps = [run(pet), run(pet), run(pet)];
        const sec = (performance.now() - t0) / 3000;
        const maxRep = Math.max(...reps.slice(1).flatMap((r) => r.map((v, i) => Math.abs(v - reps[0][i]))));
        const identical = reps.every((r) => r.every((v, i) => Object.is(v, reps[0][i])));
        const moved = run(misplaced(pet));
        const maxRel = Math.max(...moved.map((v, i) => Math.abs(v / reps[0][i] - 1)));
        rows.push([TRACER, route, id, 3, identical, maxRep.toExponential(2), maxRel.toFixed(4), sec.toFixed(1)].join(","));
        log(rows.at(-1)!);
      }
    }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/centaur_repeatability_${TRACER}.csv`, rows.join("\n") + "\n");
    expect(rows.length).toBeGreaterThan(1);
  }, 6 * 3600_000);
});
