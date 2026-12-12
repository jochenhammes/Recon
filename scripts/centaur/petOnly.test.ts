/**
 * CenTauR PET-only route (CENTAUR-PLAN Phase 2): tau-PET templates built from the MR-normalized GAAIN images, PET
 * normalized to them without MRI, ROI means on the template grid, compared with the standard method's SUVR and linked
 * by Level B. Not part of the normal test run.
 *
 * Stage 1 (cached): each subject through the validated MR route (`centaurMrRoute`, segmentation from the levelA runner's
 * cache $CENTAUR_DATA/seg); PET resampled onto the MNI 2 mm grid and divided by the reference mean → SUVR image
 * ($CENTAUR_DATA/petonly/<tracer>/<id>.suvr.gz, licensed derivative: stays local).
 * Stage 2: 5-fold cross-validation, stratified by group (FTP: AD/CU from the id; MK-6240: amyloid status in
 * MK_anonymised_demo.csv). Per fold, from the training subjects: mean SUVR image of the negatives (neg), of the
 * positives (pos) and of all (all); adaptive component = pos − neg. Variants <kind>-<template>-<cost>:
 *   - kind "affine": affine only (NMI coarse search, then <cost> in the brain mask); "warp": + DCT warp on PET
 *     intensity against the template; "warpa": + DCT warp with the adaptive component (neg + a·(pos − neg));
 *   - template "neg", "all", or "pick" (affine to neg and to pos, the one with the better final cost is kept);
 *   - cost "ncc" or "nmi";
 *   - "app": the app's function `centaurPetRoute` with the fold's "all" template (must match affine-all-nmi).
 * First run (12.12.2026, MK-6240): NCC against the negative template biases positives strongly (tau pattern pulls
 * the registration); NMI against the mean of all subjects recovers them – hence the default variants.
 * Level B: out-of-fold PET-only SUVR → SUVRStd, leave-one-out linear link, then CTR against the standard CTR.
 *
 * Env: CENTAUR_DATA, CENTAUR_TRACER (MK6240 | FTP), CENTAUR_SUBJECTS, PETONLY_VARIANTS (see above),
 * PETONLY_REG (warp regularization, default 1), PETONLY_FOLDS (default 5), CENTAUR_TAG.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { affineToTemplate } from "../../src/centiloid/pipeline";
import { STANDARD_EQUATIONS, type Tracer, ctrFromSuvr } from "../../src/centaur/centaur";
import { centaurMrRoute } from "../../src/centaur/mrRoute";
import { centaurPetRoute } from "../../src/centaur/petRoute";
import { parenchymaMask } from "../../src/centaur/pipeline";
import { type CentaurRois, ROI_NAMES, type RoiName, loadRois, roiMeans } from "../../src/centaur/rois";
import { blandAltman, iccAgreement, levelA, linearFit, parseCsv } from "../../src/centaur/validation";
import { conformT1 } from "../../src/brain/conform";
import { worldToVoxelTransform } from "../../src/core/geometry";
import { IDENTITY_MAT4, transformedWorldToVoxel } from "../../src/core/transform";
import { type Normalization, fieldFromAffine, pullbackPositions } from "../../src/normalization/model";
import { DEFAULT_WARP, estimateWarp } from "../../src/normalization/warp";
import { resampleAtPoints, resampleInto } from "../../src/resample/resample";
import { Volume3D } from "../../src/viewer/volume";
import { parseNifti1 } from "../../src/viewer/volumeLoader";

const DATA = process.env.CENTAUR_DATA ?? "data/centaur";
const TRACER = (process.env.CENTAUR_TRACER ?? "MK6240") as Tracer;
const DIR = `${DATA}/${TRACER.toLowerCase()}`;
const CSV = `${DATA}/CenTauR_results_${TRACER}.csv`;
const CACHE = `${DATA}/petonly/${TRACER}`;
const OUT = `${DATA}/results`;
const VARIANTS = (process.env.PETONLY_VARIANTS ?? "affine-all-nmi,affine-pick-nmi,affine-all-ncc,warp-all-nmi").split(",");
const REG = Number(process.env.PETONLY_REG ?? "1");
const FOLDS = Number(process.env.PETONLY_FOLDS ?? "5");
const TAG = `${VARIANTS.join("+")}_reg${REG}${process.env.CENTAUR_TAG ? `_${process.env.CENTAUR_TAG}` : ""}`;
/** Progress to the console and to $CENTAUR_DATA/logs/petonly_<tracer>.progress.log (vitest may swallow the console). */
const log = (line: string) => {
  console.log(line);
  mkdirSync(`${DATA}/logs`, { recursive: true });
  appendFileSync(`${DATA}/logs/petonly_${TRACER}.progress.log`, `${new Date().toISOString().slice(11, 19)} ${line}\n`);
};
const CSV_ROI: Record<RoiName, string> = { Universal: "Universal", MesialTemporal: "MesialTemporal", MetaTemporal: "MetaTemporal", Temporoparietal: "TemporoParietal", Frontal: "Frontal" };

const nii = (path: string) => {
  let b = readFileSync(path);
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  return parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume;
};
const tpl = (name: string) => nii(`public/templates/${name}`);
const img = (v: Volume3D) => ({ data: v.data, dims: [v.nx, v.ny, v.nz] as [number, number, number], geometry: v.geometry });

function readLabels(id: string): Int16Array | null {
  const f = `${DATA}/seg/${id}.labels.gz`;
  if (!existsSync(f)) return null;
  const b = gunzipSync(readFileSync(f));
  return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

/** Positive (tau/amyloid) group of a subject: FTP from the id prefix, MK-6240 from the demographics. */
function groupsOf(ids: string[]): Map<string, boolean> {
  const m = new Map<string, boolean>();
  if (TRACER === "FTP") for (const id of ids) m.set(id, id.startsWith("AD"));
  else {
    const demo = parseCsv(readFileSync(`${DATA}/MK_anonymised_demo.csv`, "utf8"));
    for (const r of demo) m.set(r.anonymised_ID, r["Ab status"] === "Pos");
  }
  return m;
}

describe.skipIf(!existsSync(CSV) || !existsSync(`${DATA}/ROIs`))(`CenTauR PET-only (${TRACER})`, () => {
  it("PET-only route against the standard method", async () => {
    const template = tpl("MNI152NLin2009cAsym_res-02_T1w.nii.gz");
    const brain = tpl("MNI152NLin2009cAsym_res-02_brainmask.nii.gz").data.map((v) => (v > 0.5 ? 1 : 0));
    const gm1 = tpl("MNI152NLin2009cAsym_res-01_label-GM_probseg.nii.gz"), wm1 = tpl("MNI152NLin2009cAsym_res-01_label-WM_probseg.nii.gz");
    const gridOf = (v: Volume3D) => resampleInto(v, worldToVoxelTransform(v.geometry), { nx: template.nx, ny: template.ny, nz: template.nz, geometry: template.geometry }, "linear");
    const tissueGate = parenchymaMask(gridOf(gm1), gridOf(wm1));
    const grid = { nx: template.nx, ny: template.ny, nz: template.nz, geometry: template.geometry };
    const spacing: [number, number, number] = [template.geometry.spacing[2], template.geometry.spacing[1], template.geometry.spacing[0]];
    const onTpl = (d: Float32Array) => new Volume3D(d, template.nz, template.ny, template.nx, spacing, template.geometry);
    const roiDir = `${DATA}/ROIs/CenTauR_to_MNI_nLin`;
    const rois: CentaurRois = await loadRois(readdirSync(roiDir).map((f) => ({ name: `${roiDir}/${f}`, bytes: new Uint8Array(readFileSync(`${roiDir}/${f}`)) })));
    // ROI masks on the template grid (they are on the 2009c grid already; resampled to be safe).
    for (const k of Object.keys(rois.volumes) as (keyof typeof rois.volumes)[]) {
      const v = rois.volumes[k]!;
      if (v.nx !== template.nx || v.ny !== template.ny || v.nz !== template.nz) rois.volumes[k] = onTpl(resampleInto(v, worldToVoxelTransform(v.geometry), grid, "nearest"));
    }

    const std = parseCsv(readFileSync(CSV, "utf8"));
    const only = process.env.CENTAUR_SUBJECTS?.split(",");
    const subjects = std.filter((r) => (!only || only.includes(r.SubjectID)) && existsSync(`${DIR}/${r.SubjectID}_T0_${TRACER}.nii`));
    const eqs = STANDARD_EQUATIONS[TRACER]!;

    // Stage 1: SUVR images in MNI space through the MR route.
    mkdirSync(CACHE, { recursive: true });
    const suvrImage = new Map<string, Float32Array>();
    for (const s of subjects) {
      const id = s.SubjectID, f = `${CACHE}/${id}.suvr.gz`;
      if (!existsSync(f)) {
        const labels = readLabels(id);
        if (!labels) {
          log(`skip ${id}: no cached segmentation`);
          continue;
        }
        const t0 = performance.now();
        const pet = nii(`${DIR}/${id}_T0_${TRACER}.nii`), t1 = nii(`${DIR}/${id}_T0_MRI_T1W.nii`);
        const conf = conformT1(t1);
        const r = centaurMrRoute({ pet, t1, labels, labelGrid: conf.grid, template, templateMask: brain, gm: gm1, wm: wm1, rois, tracer: TRACER });
        const ref = r.means.find((m) => m.name === "Reference")!.mean;
        const w2v = transformedWorldToVoxel(worldToVoxelTransform(pet.geometry), r.petToSubject);
        const d = resampleAtPoints(pet, w2v, pullbackPositions(r.normalization, IDENTITY_MAT4), "linear");
        for (let i = 0; i < d.length; i++) d[i] = Number.isFinite(d[i]) ? d[i] / ref : 0;
        writeFileSync(f, gzipSync(new Uint8Array(d.buffer)));
        log(`MR-normalized ${id} (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
      }
      const b = gunzipSync(readFileSync(f));
      suvrImage.set(id, new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
    }
    const ids = subjects.map((s) => s.SubjectID).filter((id) => suvrImage.has(id));
    const positive = groupsOf(ids);

    // Stratified folds: positives and negatives dealt out in turn.
    const fold = new Map<string, number>();
    let kp = 0, kn = 0;
    for (const id of ids) fold.set(id, positive.get(id) ? kp++ % FOLDS : kn++ % FOLDS);

    // Stage 2: out-of-fold PET-only SUVR.
    const outFile = `${OUT}/petonly_${TRACER}_${TAG}_subjects.csv`;
    const rows: string[] = ["variant,subject,fold,roi,suvr_petonly,suvr_std,seconds"];
    if (existsSync(outFile) && process.env.CENTAUR_FRESH !== "1") rows.push(...readFileSync(outFile, "utf8").trim().split("\n").slice(1).filter(Boolean));
    const done = (id: string, v: string) => rows.some((l) => l.startsWith(`${v},${id},`));
    for (let k = 0; k < FOLDS; k++) {
      const test = ids.filter((id) => fold.get(id) === k);
      if (test.every((id) => VARIANTS.every((v) => done(id, v)))) continue;
      const train = ids.filter((id) => fold.get(id) !== k);
      const mean = (sel: string[]) => {
        const acc = new Float32Array(brain.length);
        for (const id of sel) {
          const d = suvrImage.get(id)!;
          for (let i = 0; i < acc.length; i++) acc[i] += d[i] / sel.length;
        }
        return acc;
      };
      const neg = mean(train.filter((id) => !positive.get(id))), pos = mean(train.filter((id) => positive.get(id))), all = mean(train);
      const comp = neg.map((v, i) => pos[i] - v);
      const tpls: Record<string, Volume3D> = { neg: onTpl(neg), pos: onTpl(pos), all: onTpl(all) };
      log(`fold ${k}: ${train.length} train (${train.filter((id) => positive.get(id)).length} positive), ${test.length} test`);
      for (const id of test) {
        const pending = VARIANTS.filter((v) => !done(id, v));
        if (!pending.length) continue;
        const s = subjects.find((r) => r.SubjectID === id)!;
        const pet = nii(`${DIR}/${id}_T0_${TRACER}.nii`);
        // Affine registrations are shared between variants (key template-cost).
        const affs = new Map<string, { matrix: ReturnType<typeof affineToTemplate>["matrix"]; template: Volume3D; sec: number }>();
        const affine = (tplName: string, cost: "ncc" | "nmi") => {
          const key = `${tplName}-${cost}`;
          if (!affs.has(key)) {
            const t0 = performance.now();
            if (tplName === "pick") {
              const a = affineToTemplate(img(tpls.neg), img(pet), brain, cost), b = affineToTemplate(img(tpls.pos), img(pet), brain, cost);
              const best = a.after <= b.after ? { matrix: a.matrix, template: tpls.neg } : { matrix: b.matrix, template: tpls.pos };
              affs.set(key, { ...best, sec: (performance.now() - t0) / 1000 });
            } else affs.set(key, { matrix: affineToTemplate(img(tpls[tplName]), img(pet), brain, cost).matrix, template: tpls[tplName], sec: (performance.now() - t0) / 1000 });
          }
          return affs.get(key)!;
        };
        for (const v of pending) {
          if (v === "app") {
            const t0 = performance.now();
            const out = centaurPetRoute({ pet, petTemplate: tpls.all, brainMask: brain, rois, tracer: TRACER });
            const sec = (performance.now() - t0) / 1000;
            for (const r of out.result.rois) rows.push([v, id, k, r.roi, r.suvr.toFixed(5), Number(s[`${CSV_ROI[r.roi]}_SUVR`]).toFixed(5), sec.toFixed(1)].join(","));
            log(`app ${id}: Meta SUVR ${out.result.rois.find((r) => r.roi === "MetaTemporal")!.suvr.toFixed(3)} vs ${Number(s.MetaTemporal_SUVR).toFixed(3)} (${sec.toFixed(0)} s)`);
            continue;
          }
          const [kind, tplName, cost] = v.split("-") as [string, string, "ncc" | "nmi"];
          const aff = affine(tplName, cost);
          const tAff = aff.sec;
          const t1 = performance.now();
          let n: Normalization = { subjectId: id, templateName: "petonly", grid, affine: aff.matrix, field: fieldFromAffine(grid, aff.matrix), kind: "affine" };
          if (kind !== "affine") {
            const w = estimateWarp({ template: img(aff.template), subject: img(pet), affine: aff.matrix, weights: brain, components: kind === "warpa" ? [comp] : undefined }, { ...DEFAULT_WARP, regularization: REG });
            n = { ...n, field: w.field, kind: "nonlinear" };
          }
          const d = resampleAtPoints(pet, worldToVoxelTransform(pet.geometry), pullbackPositions(n, IDENTITY_MAT4), "linear");
          const sec = tAff + (performance.now() - t1) / 1000;
          // "grid": ROI means as they are; ":gm": target ROIs ∩ template tissue (GM + WM ≥ 0.5), reference uncut.
          for (const [name, gate] of [[v, undefined], [`${v}:gm`, tissueGate]] as const) {
            const means = roiMeans(onTpl(d), rois, gate);
            const ref = means.find((m) => m.name === "Reference")!.mean;
            for (const roi of ROI_NAMES) rows.push([name, id, k, roi, (means.find((m) => m.name === roi)!.mean / ref).toFixed(5), Number(s[`${CSV_ROI[roi]}_SUVR`]).toFixed(5), sec.toFixed(1)].join(","));
            const meta = means.find((m) => m.name === "MetaTemporal")!.mean / ref;
            log(`${name} ${id}: Meta SUVR ${meta.toFixed(3)} vs ${Number(s.MetaTemporal_SUVR).toFixed(3)} (${sec.toFixed(0)} s)`);
          }
        }
        writeFileSync(outFile, rows.join("\n") + "\n");
      }
    }

    // Summary: raw PET-only CTR against the standard (Level A check) and Level B (leave-one-out linear link).
    const parsed = rows.slice(1).map((l) => l.split(","));
    const summary: string[] = ["variant,roi,n,raw_slope,raw_intercept,raw_r2,raw_levelA,raw_bias,suvr_r2,levelB_slope,levelB_intercept,levelB_r2,levelB_bias,levelB_sd,icc"];
    for (const v of VARIANTS.flatMap((x) => (x === "app" ? [x] : [x, `${x}:gm`])))
      for (const roi of ROI_NAMES) {
        const sel = parsed.filter((p) => p[0] === v && p[3] === roi);
        if (sel.length < 5) continue;
        const x = sel.map((p) => Number(p[4])), y = sel.map((p) => Number(p[5]));
        const ctrStd = y.map((s) => ctrFromSuvr(s, eqs[roi]));
        const ctrRaw = x.map((s) => ctrFromSuvr(s, eqs[roi]));
        const raw = linearFit(ctrStd, ctrRaw);
        const suvrFit = linearFit(x, y);
        // Leave-one-out link SUVR_petonly → SUVRStd.
        const ctrB = x.map((xi, i) => {
          const f = linearFit(x.filter((_, j) => j !== i), y.filter((_, j) => j !== i));
          return ctrFromSuvr(f.slope * xi + f.intercept, eqs[roi]);
        });
        const b = linearFit(ctrStd, ctrB), ba = blandAltman(ctrB, ctrStd), baRaw = blandAltman(ctrRaw, ctrStd);
        const sd = (ba.upper - ba.bias) / 1.96;
        const line = [v, roi, sel.length, raw.slope.toFixed(4), raw.intercept.toFixed(2), raw.r2.toFixed(4), levelA(raw).pass ? "pass" : "fail", baRaw.bias.toFixed(2), suvrFit.r2.toFixed(4), b.slope.toFixed(4), b.intercept.toFixed(2), b.r2.toFixed(4), ba.bias.toFixed(2), sd.toFixed(2), iccAgreement(ctrB, ctrStd).toFixed(4)].join(",");
        summary.push(line);
        log(line);
      }
    writeFileSync(`${OUT}/petonly_${TRACER}_${TAG}_summary.csv`, summary.join("\n") + "\n");
    expect(parsed.length).toBeGreaterThan(0);
  });
});
