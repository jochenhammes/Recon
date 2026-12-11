/**
 * CenTauR Level-A replication (CENTAUR-PLAN Phase 1/5): the app's MR route on the GAAIN reference data against the
 * standard method's SUVR (SPM12_Centaur.m results). Not part of the normal test run.
 *
 * Env:
 * - CENTAUR_DATA: folder with ROIs/CenTauR_to_MNI_nLin, <tracer dir>/<id>_T0_<tracer>.nii + <id>_T0_MRI_T1W.nii and
 *   CenTauR_results_<tracer>.csv (default data/centaur);
 * - CENTAUR_TRACER: MK6240 (default) or FTP; CENTAUR_DIR: image folder (default lower-case tracer);
 * - CENTAUR_SUBJECTS: comma-separated ids (default: all in the CSV);
 * - CENTAUR_VARIANTS: comma-separated of affine, affine-gm, affine-seg, warp, warp-gm, warp-seg, segwarp, segwarp-seg
 *   (default affine,affine-gm); "warp": DCT warp on T1 intensities; "segwarp": DCT warp on tissue contrast (FastSurfer
 *   GM/WM against the template's GM/WM probabilities, regularization SEGWARP_REG, default 1);
 *   "app": the app's MR route in one call (`centaurMrRoute`, incl. Level-B link; suvr_app column = SUVR after the link);
 *   "-gm": template GM + WM; "-seg": the subject's own FastSurferVINN tissue mask (needs onnxruntime-node, see
 *   scripts/normative/README.md; labels cached in $CENTAUR_DATA/seg/<id>.labels.gz).
 * - CENTAUR_MEASURES: comma-separated measurements per variant, from one normalization (default grid): "grid" ROI means
 *   on the template grid, PET linear (rows named <variant>); "grid-bs" the same with B-spline PET; "native" in the
 *   subject's conformed 1 mm space like the standard method (`nativeRoiMeans`, B-spline PET, needs -seg);
 *   "native-lin" linear PET; "native-nogate" without tissue cut; "native-refgate" reference cut too; "native-dil<n>" /
 *   "native-ero<n>" tissue mask dilated/eroded by n voxels; "native-s<fwhm>" PET smoothed (Gaussian, mm) first;
 *   "native-t1" on the T1's own voxel grid instead of the conformed 1 mm grid. Rows other than grid are named <variant>:<measure>.
 * - COREG_FWHM: PET → T1 estimated on the PET smoothed with this FWHM in mm (default 0 = unsmoothed);
 * - CENTAUR_RES: template grid in mm, 2 (default) or 1 (registration still on 2 mm, PET resampled and measured on 1 mm);
 * - CENTAUR_FRESH=1: start over instead of resuming an existing per-subject file.
 * Writes per-subject rows and the summary to $CENTAUR_DATA/results/ (licensed derivative: stays local).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { segmentConformed } from "../../src/brain/brainSegRun";
import { conformT1 } from "../../src/brain/conform";
import { tissueContrastFromLabels, tissueContrastTemplate, tissueFromLabels } from "../../src/centaur/tissue";
import { env, loadOrt, viewOpener } from "../normative/common";
import { describe, expect, it } from "vitest";
import { worldToVoxelTransform } from "../../src/core/geometry";
import { type TargetGrid, resampleInto } from "../../src/resample/resample";
import { centaurMrRoute } from "../../src/centaur/mrRoute";
import { Volume3D } from "../../src/viewer/volume";
import { parseNifti1 } from "../../src/viewer/volumeLoader";
import { STANDARD_EQUATIONS, type Tracer, ctrFromSuvr } from "../../src/centaur/centaur";
import { parenchymaMask, runCentaurPipeline, tissueOnTemplate } from "../../src/centaur/pipeline";
import { centaurFromMeans } from "../../src/centaur/centaur";
import { nativeRoiMeans } from "../../src/centaur/native";
import { gaussianSmooth } from "../../src/edit/filters";
import { roiMeans } from "../../src/centaur/rois";
import { IDENTITY_MAT4, transformedWorldToVoxel } from "../../src/core/transform";
import { pullbackPositions } from "../../src/normalization/model";
import { resampleAtPoints } from "../../src/resample/resample";
import { type CentaurRois, ROI_NAMES, type RoiName, loadRois } from "../../src/centaur/rois";
import { blandAltman, iccAgreement, levelA, linearFit, parseCsv } from "../../src/centaur/validation";

const DATA = process.env.CENTAUR_DATA ?? "data/centaur";
const TRACER = (process.env.CENTAUR_TRACER ?? "MK6240") as Tracer;
const DIR = `${DATA}/${process.env.CENTAUR_DIR ?? TRACER.toLowerCase()}`;
const CSV = `${DATA}/CenTauR_results_${TRACER}.csv`;
const VARIANTS = (process.env.CENTAUR_VARIANTS ?? "affine,affine-gm").split(",");
const MEASURES = (process.env.CENTAUR_MEASURES ?? "grid").split(",");
const rowName = (variant: string, m: string) => (m === "grid" ? variant : `${variant}:${m}`);
const OUT = `${DATA}/results`;
const RES = process.env.CENTAUR_RES ?? "2";
// COREG_FWHM: estimate PET → T1 on the PET smoothed with this FWHM (mm); measurements stay on the unsmoothed PET.
const COREG_FWHM = Number(process.env.COREG_FWHM ?? "0");
const TAG = `${COREG_FWHM ? `coreg${COREG_FWHM}_` : ""}${VARIANTS.join("+")}${MEASURES.length > 1 || MEASURES[0] !== "grid" ? `@${MEASURES.join("+")}` : ""}${RES === "1" ? "_1mm" : ""}${process.env.CENTAUR_TAG ? `_${process.env.CENTAUR_TAG}` : ""}`;
// CSV column names of the standard method (SPM12_Centaur.m spells TemporoParietal with capital P).
const CSV_ROI: Record<RoiName, string> = { Universal: "Universal", MesialTemporal: "MesialTemporal", MetaTemporal: "MetaTemporal", Temporoparietal: "TemporoParietal", Frontal: "Frontal" };

const nii = (path: string) => {
  let b = readFileSync(path);
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  return parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume;
};
const tpl = (name: string) => nii(`public/templates/${name}`);

let openView: ReturnType<typeof viewOpener> | undefined;
/**
 * FastSurferVINN labels of the subject's T1 on the conformed grid, computed once and cached as
 * $CENTAUR_DATA/seg/<id>.labels.gz (int16). Older caches (<id>.tissue.gz, binary tissue only) are used when `needLabels`
 * is false.
 */
async function subjectSeg(id: string, t1: Volume3D, needLabels: boolean): Promise<{ tissue: Volume3D; contrast?: Volume3D; labels?: Int16Array; grid: TargetGrid }> {
  const conf = conformT1(t1);
  const labelsCache = `${DATA}/seg/${id}.labels.gz`, tissueCache = `${DATA}/seg/${id}.tissue.gz`;
  if (!existsSync(labelsCache) && !needLabels && existsSync(tissueCache)) {
    const bin = new Uint8Array(gunzipSync(readFileSync(tissueCache)));
    return { tissue: tissueFromLabels(Array.from(bin, (v) => (v ? 2 : 0)), conf.grid), grid: conf.grid };
  }
  let labels: Int16Array;
  if (existsSync(labelsCache)) {
    const b = gunzipSync(readFileSync(labelsCache));
    labels = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  } else {
    openView ??= viewOpener(loadOrt(), env("ORT_EP", "cpu"), Number(env("THREADS", "2")));
    const t0 = performance.now();
    labels = (await segmentConformed(conf.data, openView, { batch: Number(env("BATCH", "4")) })).labels;
    mkdirSync(`${DATA}/seg`, { recursive: true });
    writeFileSync(labelsCache, gzipSync(new Uint8Array(labels.buffer, labels.byteOffset, labels.byteLength)));
    console.log(`segmented ${id} in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  }
  return { tissue: tissueFromLabels(labels, conf.grid), contrast: tissueContrastFromLabels(labels, conf.grid), labels, grid: conf.grid };
}

/** Tissue mask (conformed grid) on another grid of the same world, linear + ≥ 0.5. */
function tissueOnGrid(tissue: Volume3D, ref: Volume3D): Volume3D {
  const g = { nx: ref.nx, ny: ref.ny, nz: ref.nz, geometry: ref.geometry };
  const d = resampleInto(tissue, worldToVoxelTransform(tissue.geometry), g, "linear");
  for (let i = 0; i < d.length; i++) d[i] = d[i] >= 0.5 ? 1 : 0;
  return new Volume3D(d, ref.nz, ref.ny, ref.nx, ref.voxelSpacingMm, ref.geometry);
}

describe.skipIf(!existsSync(CSV) || !existsSync(`${DATA}/ROIs`))(`CenTauR Level A (${TRACER})`, () => {
  it("app MR route against the standard method", async () => {
    const template = tpl(`MNI152NLin2009cAsym_res-0${RES}_T1w.nii.gz`);
    const brain = tpl(`MNI152NLin2009cAsym_res-0${RES}_brainmask.nii.gz`).data.map((v) => (v > 0.5 ? 1 : 0));
    // Template GM + WM (1 mm) onto the 2 mm template grid.
    const grid = { nx: template.nx, ny: template.ny, nz: template.nz, geometry: template.geometry };
    const onGrid = (v: Volume3D) => resampleInto(v, worldToVoxelTransform(v.geometry), grid, "linear");
    const gm1 = tpl("MNI152NLin2009cAsym_res-01_label-GM_probseg.nii.gz"), wm1 = tpl("MNI152NLin2009cAsym_res-01_label-WM_probseg.nii.gz");
    const gmT = onGrid(gm1), wmT = onGrid(wm1);
    const gate = parenchymaMask(gmT, wmT);
    const tissueTemplate = new Volume3D(tissueContrastTemplate(gmT, wmT), template.nz, template.ny, template.nx, [template.geometry.spacing[2], template.geometry.spacing[1], template.geometry.spacing[0]], template.geometry);

    const roiDir = `${DATA}/ROIs/CenTauR_to_MNI_nLin`;
    const rois: CentaurRois = await loadRois(readdirSync(roiDir).map((f) => ({ name: `${roiDir}/${f}`, bytes: new Uint8Array(readFileSync(`${roiDir}/${f}`)) })));
    expect(rois.space).toBe("mni2009c");

    const std = parseCsv(readFileSync(CSV, "utf8"));
    const only = process.env.CENTAUR_SUBJECTS?.split(",");
    const subjects = std.filter((r) => !only || only.includes(r.SubjectID));
    mkdirSync(OUT, { recursive: true });
    const outFile = `${OUT}/levelA_${TRACER}_${TAG}_subjects.csv`;
    const rows: string[] = ["variant,subject,roi,suvr_app,suvr_std,ctr_app,ctr_std,seconds"];
    // Resume: keep finished subjects of an earlier (interrupted) run.
    if (existsSync(outFile) && process.env.CENTAUR_FRESH !== "1") rows.push(...readFileSync(outFile, "utf8").trim().split("\n").slice(1).filter(Boolean));
    const done1 = (id: string, v: string) => rows.filter((l) => l.startsWith(`${v},${id},`)).length >= ROI_NAMES.length;
    const done = (id: string, v: string) => MEASURES.every((m) => done1(id, rowName(v, m)));
    const eqs = STANDARD_EQUATIONS[TRACER]!;

    for (const s of subjects) {
      const pet = `${DIR}/${s.SubjectID}_T0_${TRACER}.nii`, t1 = `${DIR}/${s.SubjectID}_T0_MRI_T1W.nii`;
      if (VARIANTS.every((v) => done(s.SubjectID, v))) continue;
      if (!existsSync(pet) || !existsSync(t1)) {
        console.log(`skip ${s.SubjectID}: images missing`);
        continue;
      }
      const petV = nii(pet), t1V = nii(t1);
      const needSeg = VARIANTS.some((v) => v.endsWith("-seg") || v.startsWith("segwarp") || v === "app") || MEASURES.some((m) => m.startsWith("native"));
      const seg = needSeg ? await subjectSeg(s.SubjectID, t1V, VARIANTS.some((v) => v.startsWith("segwarp") || v === "app")) : undefined;
      for (const variant of VARIANTS) {
        if (done(s.SubjectID, variant)) continue;
        const t0 = performance.now();
        if (variant === "app") {
          // The app's MR route as one call (src/centaur/mrRoute.ts), incl. the Level-B link where the tracer has one.
          const app = centaurMrRoute({ pet: petV, t1: t1V, labels: seg!.labels!, labelGrid: seg!.grid, template, templateMask: brain, gm: gm1, wm: wm1, rois, tracer: TRACER });
          const sec = (performance.now() - t0) / 1000;
          for (const r of app.result.rois) {
            const suvrStd = Number(s[`${CSV_ROI[r.roi]}_SUVR`]);
            rows.push(["app", s.SubjectID, r.roi, r.suvrStd.toFixed(5), suvrStd.toFixed(5), r.ctr.toFixed(3), ctrFromSuvr(suvrStd, eqs[r.roi]).toFixed(3), sec.toFixed(1)].join(","));
          }
          console.log(`app ${s.SubjectID}: Meta CTR ${app.result.rois.find((r) => r.roi === "MetaTemporal")!.ctr.toFixed(1)} (${sec.toFixed(0)} s)`);
          continue;
        }
        const out = runCentaurPipeline({
          pet: petV,
          coregPet: COREG_FWHM ? new Volume3D(gaussianSmooth(petV, COREG_FWHM), petV.nz, petV.ny, petV.nx, petV.voxelSpacingMm, petV.geometry) : undefined,
          t1: t1V,
          template,
          templateMask: brain,
          rois,
          tracer: TRACER,
          route: "mr",
          warp: variant.startsWith("warp") ? {} : variant.startsWith("segwarp") ? { regularization: Number(env("SEGWARP_REG", "1")) } : false,
          warpImages: variant.startsWith("segwarp") ? { template: tissueTemplate, subject: seg!.contrast! } : undefined,
          parenchyma: variant.endsWith("-gm") ? gate : undefined,
          subjectTissue: variant.endsWith("-seg") ? seg!.tissue : undefined,
        });
        const sec = (performance.now() - t0) / 1000;
        const gateSeg = variant.endsWith("-seg") ? tissueOnTemplate(seg!.tissue, out.normalization) : variant.endsWith("-gm") ? gate : undefined;
        for (const m of MEASURES) {
          let res = out.result;
          if (m === "grid-bs") {
            const data = resampleAtPoints(petV, transformedWorldToVoxel(worldToVoxelTransform(petV.geometry), out.petToSubject), pullbackPositions(out.normalization, IDENTITY_MAT4), "bspline");
            const g = out.normalization.grid;
            res = centaurFromMeans(roiMeans(new Volume3D(data, g.nz, g.ny, g.nx, [g.geometry.spacing[2], g.geometry.spacing[1], g.geometry.spacing[0]], g.geometry), rois, gateSeg), TRACER, "mr");
          } else if (m.startsWith("native")) {
            // native[-lin|-nogate|-refgate|-dil<n>|-ero<n>|-s<fwhm>]: interpolation, tissue cut, PET smoothing.
            const sm = /-s(\d+(?:\.\d+)?)$/.exec(m), dil = /-dil(\d+)$/.exec(m), ero = /-ero(\d+)$/.exec(m);
            const src = sm ? new Volume3D(gaussianSmooth(petV, Number(sm[1])), petV.nz, petV.ny, petV.nx, petV.voxelSpacingMm, petV.geometry) : petV;
            // "-t1": measure on the T1's own voxel grid (as SPM does) instead of the conformed 1 mm grid.
            const tissue = m.includes("-t1") ? tissueOnGrid(seg!.tissue, t1V) : seg!.tissue;
            const means = nativeRoiMeans(src, out.petToSubject, out.normalization, rois, tissue, {
              interpolation: m.includes("-lin") ? "linear" : "bspline",
              gate: m !== "native-nogate",
              refGate: m === "native-refgate",
              gateDilate: dil ? Number(dil[1]) : ero ? -Number(ero[1]) : 0,
            });
            res = centaurFromMeans(means, TRACER, "mr");
          }
          for (const r of res.rois) {
            const suvrStd = Number(s[`${CSV_ROI[r.roi]}_SUVR`]);
            rows.push([rowName(variant, m), s.SubjectID, r.roi, r.suvr.toFixed(5), suvrStd.toFixed(5), r.ctr.toFixed(3), ctrFromSuvr(suvrStd, eqs[r.roi]).toFixed(3), sec.toFixed(1)].join(","));
          }
          const meta = res.rois.find((r) => r.roi === "MetaTemporal")!;
          console.log(`${rowName(variant, m)} ${s.SubjectID}: Meta SUVR ${meta.suvr.toFixed(3)} vs ${Number(s.MetaTemporal_SUVR).toFixed(3)} (${sec.toFixed(0)} s)`);
        }
      }
      writeFileSync(outFile, rows.join("\n") + "\n");
    }

    // Summary per variant and ROI, in CTR (Level A is defined in CenTauR units).
    const parsed = rows.slice(1).map((l) => l.split(","));
    const summary: string[] = ["variant,roi,n,slope,intercept,r2,levelA,bias_ctr,loa_low,loa_high,icc"];
    for (const variant of VARIANTS.flatMap((v) => MEASURES.map((m) => rowName(v, m))))
      for (const roi of ROI_NAMES) {
        const sel = parsed.filter((p) => p[0] === variant && p[2] === roi);
        if (sel.length < 3) continue;
        const app = sel.map((p) => Number(p[5])), ref = sel.map((p) => Number(p[6]));
        const f = linearFit(ref, app);
        const ba = blandAltman(app, ref);
        const line = [variant, roi, f.n, f.slope.toFixed(4), f.intercept.toFixed(2), f.r2.toFixed(4), levelA(f).pass ? "pass" : "fail", ba.bias.toFixed(2), ba.lower.toFixed(2), ba.upper.toFixed(2), iccAgreement(app, ref).toFixed(4)].join(",");
        summary.push(line);
        console.log(line);
      }
    writeFileSync(`${OUT}/levelA_${TRACER}_${TAG}_summary.csv`, summary.join("\n") + "\n");
  });
});
