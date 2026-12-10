/**
 * CenTauR Level-A replication (CENTAUR-PLAN Phase 1/5): the app's MR route on the GAAIN reference data against the
 * standard method's SUVR (SPM12_Centaur.m results). Not part of the normal test run.
 *
 * Env:
 * - CENTAUR_DATA: folder with ROIs/CenTauR_to_MNI_nLin, <tracer dir>/<id>_T0_<tracer>.nii + <id>_T0_MRI_T1W.nii and
 *   CenTauR_results_<tracer>.csv (default data/centaur);
 * - CENTAUR_TRACER: MK6240 (default) or FTP; CENTAUR_DIR: image folder (default lower-case tracer);
 * - CENTAUR_SUBJECTS: comma-separated ids (default: all in the CSV);
 * - CENTAUR_VARIANTS: comma-separated of affine, affine-gm, affine-seg, warp, warp-gm, warp-seg (default affine,affine-gm);
 *   "-gm": template GM + WM; "-seg": the subject's own FastSurferVINN tissue mask (needs onnxruntime-node, see
 *   scripts/normative/README.md; cached in $CENTAUR_DATA/seg/<id>.tissue.gz).
 * Writes per-subject rows and the summary to $CENTAUR_DATA/results/ (licensed derivative: stays local).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { segmentConformed } from "../../src/brain/brainSegRun";
import { conformT1 } from "../../src/brain/conform";
import { tissueFromLabels } from "../../src/centaur/tissue";
import { env, loadOrt, viewOpener } from "../normative/common";
import { describe, expect, it } from "vitest";
import { worldToVoxelTransform } from "../../src/core/geometry";
import { resampleInto } from "../../src/resample/resample";
import { Volume3D } from "../../src/viewer/volume";
import { parseNifti1 } from "../../src/viewer/volumeLoader";
import { STANDARD_EQUATIONS, type Tracer, ctrFromSuvr } from "../../src/centaur/centaur";
import { parenchymaMask, runCentaurPipeline } from "../../src/centaur/pipeline";
import { type CentaurRois, ROI_NAMES, type RoiName, loadRois } from "../../src/centaur/rois";
import { blandAltman, iccAgreement, levelA, linearFit, parseCsv } from "../../src/centaur/validation";

const DATA = process.env.CENTAUR_DATA ?? "data/centaur";
const TRACER = (process.env.CENTAUR_TRACER ?? "MK6240") as Tracer;
const DIR = `${DATA}/${process.env.CENTAUR_DIR ?? TRACER.toLowerCase()}`;
const CSV = `${DATA}/CenTauR_results_${TRACER}.csv`;
const VARIANTS = (process.env.CENTAUR_VARIANTS ?? "affine,affine-gm").split(",");
const OUT = `${DATA}/results`;
// CSV column names of the standard method (SPM12_Centaur.m spells TemporoParietal with capital P).
const CSV_ROI: Record<RoiName, string> = { Universal: "Universal", MesialTemporal: "MesialTemporal", MetaTemporal: "MetaTemporal", Temporoparietal: "TemporoParietal", Frontal: "Frontal" };

const nii = (path: string) => {
  let b = readFileSync(path);
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  return parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume;
};
const tpl = (name: string) => nii(`public/templates/${name}`);

let openView: ReturnType<typeof viewOpener> | undefined;
/** Subject tissue mask (FastSurferVINN on the conformed grid), computed once and cached. */
async function subjectTissue(id: string, t1: Volume3D): Promise<Volume3D> {
  const conf = conformT1(t1);
  const cache = `${DATA}/seg/${id}.tissue.gz`;
  let labels: Uint8Array;
  if (existsSync(cache)) labels = new Uint8Array(gunzipSync(readFileSync(cache)));
  else {
    openView ??= viewOpener(loadOrt(), env("ORT_EP", "cpu"), Number(env("THREADS", "2")));
    const t0 = performance.now();
    const seg = await segmentConformed(conf.data, openView, { batch: Number(env("BATCH", "4")) });
    const tissue = tissueFromLabels(seg.labels, conf.grid).data;
    labels = Uint8Array.from(tissue);
    mkdirSync(`${DATA}/seg`, { recursive: true });
    writeFileSync(cache, gzipSync(labels));
    console.log(`segmented ${id} in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  }
  return tissueFromLabels(Array.from(labels, (v) => (v ? 2 : 0)), conf.grid);
}

describe.skipIf(!existsSync(CSV) || !existsSync(`${DATA}/ROIs`))(`CenTauR Level A (${TRACER})`, () => {
  it("app MR route against the standard method", async () => {
    const template = tpl("MNI152NLin2009cAsym_res-02_T1w.nii.gz");
    const brain = tpl("MNI152NLin2009cAsym_res-02_brainmask.nii.gz").data.map((v) => (v > 0.5 ? 1 : 0));
    // Template GM + WM (1 mm) onto the 2 mm template grid.
    const grid = { nx: template.nx, ny: template.ny, nz: template.nz, geometry: template.geometry };
    const onGrid = (v: Volume3D) => resampleInto(v, worldToVoxelTransform(v.geometry), grid, "linear");
    const gate = parenchymaMask(onGrid(tpl("MNI152NLin2009cAsym_res-01_label-GM_probseg.nii.gz")), onGrid(tpl("MNI152NLin2009cAsym_res-01_label-WM_probseg.nii.gz")));

    const roiDir = `${DATA}/ROIs/CenTauR_to_MNI_nLin`;
    const rois: CentaurRois = await loadRois(readdirSync(roiDir).map((f) => ({ name: `${roiDir}/${f}`, bytes: new Uint8Array(readFileSync(`${roiDir}/${f}`)) })));
    expect(rois.space).toBe("mni2009c");

    const std = parseCsv(readFileSync(CSV, "utf8"));
    const only = process.env.CENTAUR_SUBJECTS?.split(",");
    const subjects = std.filter((r) => !only || only.includes(r.SubjectID));
    mkdirSync(OUT, { recursive: true });
    const rows: string[] = ["variant,subject,roi,suvr_app,suvr_std,ctr_app,ctr_std,seconds"];
    const eqs = STANDARD_EQUATIONS[TRACER]!;

    for (const s of subjects) {
      const pet = `${DIR}/${s.SubjectID}_T0_${TRACER}.nii`, t1 = `${DIR}/${s.SubjectID}_T0_MRI_T1W.nii`;
      if (!existsSync(pet) || !existsSync(t1)) {
        console.log(`skip ${s.SubjectID}: images missing`);
        continue;
      }
      const petV = nii(pet), t1V = nii(t1);
      const tissue = VARIANTS.some((v) => v.endsWith("-seg")) ? await subjectTissue(s.SubjectID, t1V) : undefined;
      for (const variant of VARIANTS) {
        const t0 = performance.now();
        const out = runCentaurPipeline({
          pet: petV,
          t1: t1V,
          template,
          templateMask: brain,
          rois,
          tracer: TRACER,
          route: "mr",
          warp: variant.startsWith("warp") ? {} : false,
          parenchyma: variant.endsWith("-gm") ? gate : undefined,
          subjectTissue: variant.endsWith("-seg") ? tissue : undefined,
        });
        const sec = (performance.now() - t0) / 1000;
        for (const r of out.result.rois) {
          const suvrStd = Number(s[`${CSV_ROI[r.roi]}_SUVR`]);
          rows.push([variant, s.SubjectID, r.roi, r.suvr.toFixed(5), suvrStd.toFixed(5), r.ctr.toFixed(3), ctrFromSuvr(suvrStd, eqs[r.roi]).toFixed(3), sec.toFixed(1)].join(","));
        }
        const meta = out.result.rois.find((r) => r.roi === "MetaTemporal")!;
        console.log(`${variant} ${s.SubjectID}: Meta SUVR ${meta.suvr.toFixed(3)} vs ${Number(s.MetaTemporal_SUVR).toFixed(3)} (${sec.toFixed(0)} s)`);
      }
      writeFileSync(`${OUT}/levelA_${TRACER}_${VARIANTS.join("+")}_subjects.csv`, rows.join("\n") + "\n");
    }

    // Summary per variant and ROI, in CTR (Level A is defined in CenTauR units).
    const parsed = rows.slice(1).map((l) => l.split(","));
    const summary: string[] = ["variant,roi,n,slope,intercept,r2,levelA,bias_ctr,loa_low,loa_high,icc"];
    for (const variant of VARIANTS)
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
    writeFileSync(`${OUT}/levelA_${TRACER}_${VARIANTS.join("+")}_summary.csv`, summary.join("\n") + "\n");
  });
});
