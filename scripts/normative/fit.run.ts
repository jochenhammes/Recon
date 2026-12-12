/**
 * Stage 2 of the cortical-thickness normative maps: fits the normative model (normative.ts) voxelwise in MNI152 2009c
 * (2 mm) and per DKT region from the subjects processed by process.run.ts, checks it on held-out controls and writes
 * public/normative/thickness-ixi/ (NIfTI maps + model.json + NOTICE.txt) and WORK_DIR/fit-report.md. See README.md.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { it } from "vitest";
import { brainLabelMap } from "../../src/brain/brainSeg";
import { buildNiftiFile } from "../../src/export/niftiWriter";
import { THICKNESS_FWHM_MM, THICKNESS_NORMALIZATION } from "../../src/thickness/mniTransfer";
import { AGE_CENTER, AGE_SCALE, type Covariates, type FittedNorm, MIN_N, NormFit, P, predictNorm } from "../../src/thickness/normative";
import { Volume3D } from "../../src/viewer/volume";
import { env, loadTemplate, OUT_PUBLIC, WORK } from "./common";

interface Rec extends Covariates {
  id: string;
  site: string;
  global: number;
  left: number;
  right: number;
  regions: Record<string, number>;
  qc: { cortexMl: number; cerebralWmMl: number; cost?: { after: number }; warp?: { foldedFraction: number } };
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const mad = (a: number[]) => {
  const m = median(a);
  return 1.4826 * median(a.map((x) => Math.abs(x - m)));
};

/**
 * Robust outliers (> 4 MAD) in the age-adjusted global thickness, cortex volume or normalization fit, and warps that
 * fold in more than FOLD_MAX (default 1 %) of the brain voxels (the app warns above the same limit).
 */
function qcExclusions(recs: Rec[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of env("EXCLUDE").split(",").map((s) => s.trim()).filter(Boolean)) out.set(id, "EXCLUDE");
  // linear age trend of the global thickness
  const xs = recs.map((r) => r.age), ys = recs.map((r) => r.global);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  const res = recs.map((r) => r.global - (my + slope * (r.age - mx)));
  // [name, values, one-sided: only high values are bad (normalization cost)]
  const checks: [string, number[], boolean][] = [
    ["Dicke global (altersbereinigt)", res, false],
    ["Kortexvolumen", recs.map((r) => r.qc.cortexMl), false],
    ["Normalisierung (Kosten)", recs.map((r) => r.qc.cost?.after ?? NaN), true],
  ];
  for (const [name, v, upperOnly] of checks) {
    const ok = v.filter(Number.isFinite);
    if (ok.length < 10) continue;
    const m = median(ok), d = mad(ok);
    if (!(d > 0)) continue; // identical values (e.g. copies): nothing to judge
    recs.forEach((r, i) => {
      const dev = upperOnly ? v[i] - m : Math.abs(v[i] - m);
      if (Number.isFinite(v[i]) && dev > 4 * d && !out.has(r.id)) out.set(r.id, `${name}: ${v[i].toFixed(3)} (Median ${m.toFixed(3)}, MAD ${d.toFixed(3)})`);
    });
  }
  const foldMax = Number(env("FOLD_MAX", "0.01"));
  for (const r of recs) if ((r.qc.warp?.foldedFraction ?? 0) > foldMax && !out.has(r.id)) out.set(r.id, `Faltungen ${(100 * r.qc.warp!.foldedFraction).toFixed(2)} %`);
  return out;
}

function loadMni(id: string, nMask: number): { thickness: Float32Array; cortex: Uint8Array } {
  const b = gunzipSync(readFileSync(join(WORK, "subjects", `${id}.mni.bin.gz`)));
  const thickness = new Float32Array(nMask);
  for (let q = 0; q < nMask; q++) thickness[q] = b.readFloatLE(4 * q);
  return { thickness, cortex: new Uint8Array(b.buffer, b.byteOffset + 4 * nMask, nMask).slice() };
}

interface Fits {
  voxel: FittedNorm;
  region: FittedNorm;
  summary: FittedNorm;
  frequency: Float32Array;
  labels: number[];
}

function fitAll(recs: Rec[], nMask: number, labels: number[]): Fits {
  const voxel = new NormFit(nMask), region = new NormFit(labels.length), summary = new NormFit(3);
  const cortexCount = new Float32Array(nMask);
  const regionValues = (r: Rec) => labels.map((l) => r.regions[l] ?? NaN);
  for (const r of recs) {
    const m = loadMni(r.id, nMask);
    voxel.addMeans(r, m.thickness);
    for (let q = 0; q < nMask; q++) if (m.cortex[q] >= 128) cortexCount[q]++;
    region.addMeans(r, regionValues(r));
    summary.addMeans(r, [r.global, r.left, r.right]);
  }
  voxel.solveMeans();
  region.solveMeans();
  summary.solveMeans();
  for (const r of recs) {
    voxel.addResiduals(r, loadMni(r.id, nMask).thickness);
    region.addResiduals(r, regionValues(r));
    summary.addResiduals(r, [r.global, r.left, r.right]);
  }
  return { voxel: voxel.finish(), region: region.finish(), summary: summary.finish(), frequency: cortexCount.map((c) => c / recs.length), labels };
}

/**
 * Floor of the share of controls with cortex in a voxel (app default, stored in model.json). The z-map follows the
 * subject's own ribbon (cortex mask ≥ 0.5); the floor only drops voxels where hardly any control had cortex. On the
 * 2 mm grid the ribbons of different subjects overlap only partly (IXI: ≥ 0.8 in ~3000 voxels, ≥ 0.2 in ~132000).
 */
const MIN_FREQUENCY = Number(env("MIN_FREQUENCY", "0.2"));

/** z-values of held-out controls: per subject the mean z over its own cortex voxels (as in the app), and of the global thickness. */
function holdoutCheck(fits: Fits, held: Rec[], nMask: number): string[] {
  const lines: string[] = [];
  const zg: number[] = [], zv: number[] = [], zvSd: number[] = [];
  for (const r of held) {
    const s = predictNorm(fits.summary, r);
    zg.push((r.global - s.mean[0]) / s.sd[0]);
    const v = predictNorm(fits.voxel, r);
    const m = loadMni(r.id, nMask);
    const z: number[] = [];
    for (let q = 0; q < nMask; q++) {
      if (m.cortex[q] < 128 || fits.frequency[q] < MIN_FREQUENCY || !Number.isFinite(m.thickness[q]) || !Number.isFinite(v.mean[q])) continue;
      z.push((m.thickness[q] - v.mean[q]) / v.sd[q]);
    }
    if (!z.length) continue;
    const mz = z.reduce((a, b) => a + b, 0) / z.length;
    zv.push(mz);
    zvSd.push(Math.sqrt(z.reduce((a, b) => a + (b - mz) ** 2, 0) / z.length));
  }
  const ms = (a: number[]) => {
    const m = a.reduce((x, y) => x + y, 0) / a.length;
    return `Mittel ${m.toFixed(2)}, SD ${Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1)).toFixed(2)}`;
  };
  lines.push(`- z der globalen Dicke (n = ${zg.length}): ${ms(zg)} (erwartet ≈ 0 / ≈ 1)`);
  lines.push(`- Voxel-z je Kontrolle, Mittelwert über den Kortex: ${ms(zv)}; Streuung innerhalb einer Kontrolle: Mittel ${(zvSd.reduce((a, b) => a + b, 0) / zvSd.length).toFixed(2)} (erwartet ≈ 1)`);
  return lines;
}

it("fit normative maps", () => {
  const dir = join(WORK, "subjects");
  if (!existsSync(dir)) throw new Error(`no processed subjects in ${dir} – run process.run.ts first`);
  const all: Rec[] = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Rec)
    .sort((a, b) => a.id.localeCompare(b.id));
  const excluded = qcExclusions(all);
  const recs = all.filter((r) => !excluded.has(r.id));
  console.log(`${all.length} verarbeitete Kontrollen, ${excluded.size} ausgeschlossen, ${recs.length} im Modell`);
  if (recs.length < MIN_N) throw new Error(`too few subjects (${recs.length} < ${MIN_N})`);

  const tpl = loadTemplate();
  const maskIdx: number[] = [];
  for (let i = 0; i < tpl.mask.length; i++) if (tpl.mask[i]) maskIdx.push(i);
  const nMask = maskIdx.length;
  const names = new Map([...brainLabelMap()].filter(([l]) => l >= 1000 && l < 3000));
  const labels = [...names.keys()];

  // check on held-out controls (every HOLDOUT-th, default 10 %), then the final fit on all
  const k = Number(env("HOLDOUT", "10"));
  const report: string[] = [];
  if (k > 1 && recs.length >= 2 * MIN_N) {
    const held = recs.filter((_, i) => i % k === 0);
    const train = recs.filter((_, i) => i % k !== 0);
    report.push(`## Prüfung an zurückgehaltenen Kontrollen`, "", `Modell aus ${train.length}, geprüft an ${held.length} Kontrollen:`, "", ...holdoutCheck(fitAll(train, nMask, labels), held, nMask), "");
  }
  const fits = fitAll(recs, nMask, labels);

  // controls excluded only for folding: how far off are they against the final model? (decides whether FOLD_MAX could
  // be relaxed – folding mostly affects HH/IOP and so the 3 T term)
  const folded = all.filter((r) => excluded.get(r.id)?.startsWith("Faltungen"));
  if (folded.length) {
    const bins: [string, (r: Rec) => boolean][] = [
      ["1–2 %", (r) => r.qc.warp!.foldedFraction <= 0.02],
      ["2–4 %", (r) => r.qc.warp!.foldedFraction > 0.02 && r.qc.warp!.foldedFraction <= 0.04],
      ["> 4 %", (r) => r.qc.warp!.foldedFraction > 0.04],
    ];
    report.push(`## Wegen Faltungen ausgeschlossene Kontrollen gegen das Modell`, "");
    for (const [name, pred] of bins) {
      const sel = folded.filter(pred);
      if (sel.length) report.push(`Faltungen ${name} (n = ${sel.length}):`, "", ...holdoutCheck(fits, sel, nMask), "");
    }
  }

  // maps on the template grid (0 outside the brain mask / where undefined; n = 0 marks undefined voxels)
  mkdirSync(OUT_PUBLIC, { recursive: true });
  const g = tpl.t1;
  const write = (name: string, values: (q: number) => number) => {
    const data = new Float32Array(g.nx * g.ny * g.nz);
    for (let q = 0; q < nMask; q++) {
      const v = values(q);
      data[maskIdx[q]] = Number.isFinite(v) ? v : 0;
    }
    const vol = new Volume3D(data, g.nz, g.ny, g.nx, [g.geometry.spacing[2], g.geometry.spacing[1], g.geometry.spacing[0]], g.geometry);
    writeFileSync(join(OUT_PUBLIC, `${name}.nii.gz`), gzipSync(buildNiftiFile(vol, { description: `Recon cortical thickness norm IXI: ${name}` })));
    return `${name}.nii.gz`;
  };
  const maps: Record<string, string> = {};
  for (let i = 0; i < P; i++) maps[`beta${i}`] = write(`beta${i}`, (q) => fits.voxel.beta[q * P + i]);
  maps.sdIntercept = write("sd_intercept", (q) => fits.voxel.sdModel[q * 2]);
  maps.sdSlope = write("sd_slope", (q) => fits.voxel.sdModel[q * 2 + 1]);
  maps.sdPooled = write("sd_pooled", (q) => fits.voxel.sdPooled[q]);
  maps.n = write("n", (q) => fits.voxel.n[q]);
  maps.cortexFrequency = write("cortex_frequency", (q) => fits.frequency[q]);

  const unit = (f: FittedNorm, u: number) => ({
    beta: Array.from(f.beta.subarray(u * P, u * P + P)),
    sdModel: Array.from(f.sdModel.subarray(u * 2, u * 2 + 2)),
    sdPooled: f.sdPooled[u],
    n: f.n[u],
  });
  const ages = recs.map((r) => r.age);
  const count = (pred: (r: Rec) => boolean) => recs.filter(pred).length;
  const model = {
    name: "Cortical thickness norms, IXI (Recon Studio pipeline)",
    created: new Date().toISOString().slice(0, 10),
    subjects: recs.length,
    excluded: excluded.size,
    ageRange: [Math.min(...ages), Math.max(...ages)],
    sexCount: { f: count((r) => r.sex === "f"), m: count((r) => r.sex === "m") },
    siteCount: Object.fromEntries([...new Set(recs.map((r) => r.site))].map((s) => [s, count((r) => r.site === s)])),
    model: {
      formula: "thickness = b0 + b1*a + b2*a^2 + b3*female + b4*[3 T], a = (age - ageCenter) / ageScale; SD(a) = max(sdIntercept + sdSlope*a, 0.5*sdPooled)",
      ageCenter: AGE_CENTER,
      ageScale: AGE_SCALE,
      minN: MIN_N,
      recommendedMinCortexFrequency: MIN_FREQUENCY,
    },
    pipeline: { segmentation: "FastSurferVINN (ONNX, Recon Studio)", thickness: "Laplace + Yezzi-Prince, mid-cortical layer for regions", normalization: { template: tpl.name, ...THICKNESS_NORMALIZATION }, fwhmMm: THICKNESS_FWHM_MM },
    grid: { dims: [g.nx, g.ny, g.nz], template: "MNI152NLin2009cAsym_res-02" },
    maps,
    summary: { global: unit(fits.summary, 0), left: unit(fits.summary, 1), right: unit(fits.summary, 2) },
    regions: labels.map((l, u) => ({ label: l, name: names.get(l), ...unit(fits.region, u) })),
    attribution: "IXI dataset (Information eXtraction from Images, EPSRC GR/S21533/02), https://brain-development.org/ixi-dataset/, CC BY-SA 3.0",
    license: "CC BY-SA 3.0",
  };
  writeFileSync(join(OUT_PUBLIC, "model.json"), JSON.stringify(model, null, 1));
  writeFileSync(
    join(OUT_PUBLIC, "NOTICE.txt"),
    `Cortical thickness normative model derived from the IXI dataset (Information eXtraction from Images, EPSRC
GR/S21533/02; https://brain-development.org/ixi-dataset/), licensed CC BY-SA 3.0
(https://creativecommons.org/licenses/by-sa/3.0/). These derived maps are distributed under the same licence.
Derived with the Recon Studio pipeline: FastSurferVINN segmentation (Apache-2.0), Laplace/Yezzi-Prince thickness,
normalization to MNI152 2009c (ICBM 2009c, see public/templates). ${recs.length} controls, age ${model.ageRange[0].toFixed(0)}–${model.ageRange[1].toFixed(0)} years.
Research use; not validated for clinical decisions.
`,
  );

  // report
  const s = fits.summary;
  report.unshift(
    `# Kortexdicke-Normmodell IXI – Bericht (${model.created})`,
    "",
    `Kontrollen im Modell: ${recs.length} (w ${model.sexCount.f}, m ${model.sexCount.m}; ${Object.entries(model.siteCount).map(([k, v]) => `${k} ${v}`).join(", ")}), Alter ${model.ageRange.map((a) => a.toFixed(0)).join("–")} J.`,
    "",
    `Globale Dicke: ${s.beta[0].toFixed(3)} mm bei ${AGE_CENTER} J. (m, 1,5 T); Alter ${(s.beta[1] / AGE_SCALE).toFixed(4)} mm/Jahr (linearer Term), ` +
      `quadratisch ${s.beta[2].toFixed(4)} mm/Dekade², Frauen ${s.beta[3] >= 0 ? "+" : ""}${s.beta[3].toFixed(3)} mm, 3 T ${s.beta[4] >= 0 ? "+" : ""}${s.beta[4].toFixed(3)} mm; Rest-SD ${s.sdPooled[0].toFixed(3)} mm`,
    "",
  );
  report.push("## Ausgeschlossen", "", ...(excluded.size ? [...excluded].map(([id, why]) => `- ${id}: ${why}`) : ["- keine"]), "");
  const regionRows = model.regions.map((r) => `| ${r.name} | ${r.beta[0].toFixed(2)} | ${(r.beta[1] / AGE_SCALE).toFixed(4)} | ${r.sdPooled.toFixed(2)} | ${r.n} |`);
  report.push("## Regionen (Mittelwert bei 50 J., m, 1,5 T)", "", "| Region | mm | mm/Jahr | Rest-SD | n |", "|---|---|---|---|---|", ...regionRows, "");
  writeFileSync(join(WORK, "fit-report.md"), report.join("\n"));
  console.log(report.join("\n"));
  console.log(`\nGeschrieben: ${OUT_PUBLIC}`);
});
