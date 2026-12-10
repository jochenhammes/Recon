/**
 * Stage 1 of the cortical-thickness normative maps: for every control subject
 *   T1 → conform → FastSurferVINN segmentation → Laplace/Euler thickness → regional values
 *      → normalization to MNI152 2009c (2 mm, same settings as the app) → thickness in MNI (normalized convolution)
 * Results go to WORK_DIR/subjects/<id>.json and <id>.mni.bin.gz; finished subjects are skipped, so the run can be
 * stopped and resumed, and several processes can share the list (SHARD=1/3, 2/3, 3/3). See README.md.
 */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { it } from "vitest";
import { CLASSES, N, thickSlices } from "../../src/brain/brainSeg";
import { segmentConformed } from "../../src/brain/brainSegRun";
import { conformT1 } from "../../src/brain/conform";
import { normalizeToTemplate } from "../../src/normalization/t1Normalize";
import { corticalThickness } from "../../src/thickness/eulerThickness";
import { THICKNESS_NORMALIZATION, thicknessToTemplate } from "../../src/thickness/mniTransfer";
import { regionalThickness } from "../../src/thickness/regional";
import { argmaxAgreement, env, loadOrt, loadSubjects, loadTemplate, readNifti, shard, type Subject, viewOpener, WORK } from "./common";

const fmt = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1)} h` : s >= 60 ? `${(s / 60).toFixed(1)} min` : `${s.toFixed(0)} s`);

/** CoreML (or another EP) must give the same classes as the CPU; otherwise the CPU is used. */
async function checkProvider(ort: ReturnType<typeof loadOrt>, ep: string, threads: number, first: Subject): Promise<string> {
  if (ep === "cpu") return ep;
  try {
    const conf = conformT1(readNifti(first.path));
    const n = 4;
    const input = thickSlices(conf.data, "coronal", N / 2 - 2, n);
    const run = async (e: string) => {
      const view = await viewOpener(ort, e, threads)("coronal");
      const t0 = Date.now();
      const out = await view.run(input, n);
      const ms = Date.now() - t0;
      await view.close();
      return { out: Float32Array.from(out), ms };
    };
    const cpu = await run("cpu");
    const acc = await run(ep);
    const agree = argmaxAgreement(cpu.out, acc.out, n);
    let maxDiff = 0;
    for (let i = 0; i < cpu.out.length; i += 7) maxDiff = Math.max(maxDiff, Math.abs(cpu.out[i] - acc.out[i]));
    console.log(`[check] ${ep}: ${acc.ms} ms vs CPU ${cpu.ms} ms for ${n} slices; class agreement ${(100 * agree).toFixed(3)} %, max |Δlogit| ${maxDiff.toFixed(3)} (${CLASSES} classes)`);
    if (agree < 0.999) {
      console.log(`[check] ${ep} differs from the CPU – using the CPU.`);
      return "cpu";
    }
    return ep;
  } catch (e) {
    console.log(`[check] ${ep} not usable (${e instanceof Error ? e.message : e}) – using the CPU.`);
    return "cpu";
  }
}

it("process controls", async () => {
  const { subjects: all, skipped } = loadSubjects();
  const dir = join(WORK, "subjects");
  mkdirSync(dir, { recursive: true });
  if (skipped.length) writeFileSync(join(WORK, "skipped.txt"), skipped.join("\n") + "\n");
  const mine = shard(all);
  const todo = mine.filter((s) => !existsSync(join(dir, `${s.id}.json`)));
  console.log(`${all.length} subjects (${skipped.length} skipped), this process: ${mine.length}, still to do: ${todo.length}; output ${dir}`);
  if (!todo.length) return;

  const ort = loadOrt();
  const threads = Number(env("THREADS", String(cpus().length)));
  const ep = await checkProvider(ort, env("ORT_EP", process.platform === "darwin" ? "coreml" : "cpu"), threads, todo[0]);
  const openView = viewOpener(ort, ep, threads);
  const tpl = loadTemplate();
  const maskIdx: number[] = [];
  for (let i = 0; i < tpl.mask.length; i++) if (tpl.mask[i]) maskIdx.push(i);

  const started = Date.now();
  let done = 0;
  for (const s of todo) {
    const t0 = Date.now();
    try {
      const t1 = readNifti(s.path);
      const conf = conformT1(t1);
      const seg = await segmentConformed(conf.data, openView, { batch: Number(env("BATCH", "4")) });
      const tSeg = Date.now();
      const th = corticalThickness(seg.labels, [N, N, N]);
      const reg = regionalThickness(th, seg.labels);
      const tTh = Date.now();
      const norm = await normalizeToTemplate(tpl.t1, t1, { ...THICKNESS_NORMALIZATION, mask: tpl.mask, subjectId: s.id, templateName: tpl.name });
      const tNorm = Date.now();
      const mni = thicknessToTemplate(th.thickness, conf.grid, norm);
      // values inside the template brain mask: Float32 thickness (NaN = no cortex nearby) + Uint8 cortex fraction
      const buf = Buffer.alloc(maskIdx.length * 5);
      for (let q = 0; q < maskIdx.length; q++) {
        buf.writeFloatLE(mni.thickness[maskIdx[q]], 4 * q);
        buf[4 * maskIdx.length + q] = Math.round(255 * Math.min(1, Math.max(0, mni.cortex[maskIdx[q]])));
      }
      writeFileSync(join(dir, `${s.id}.mni.bin.gz`), gzipSync(buf));
      let ctx = 0, wm = 0;
      for (let v = 0; v < seg.labels.length; v++) {
        const l = seg.labels[v];
        if (l >= 1000) ctx++;
        else if (l === 2 || l === 41 || l === 77) wm++;
      }
      const tEnd = Date.now();
      const rec = {
        id: s.id,
        site: s.site,
        age: s.age,
        sex: s.sex,
        fieldT: s.fieldT,
        global: reg.global,
        left: reg.left,
        right: reg.right,
        regions: Object.fromEntries(reg.regions.map((r) => [r.index, r.mean])),
        qc: {
          cortexMl: ctx / 1000,
          cerebralWmMl: wm / 1000,
          ridgeVoxels: th.ridgeVoxels,
          normalization: norm.kind,
          cost: norm.cost,
          warp: norm.warp,
        },
        seconds: { segmentation: (tSeg - t0) / 1000, thickness: (tTh - tSeg) / 1000, normalization: (tNorm - tTh) / 1000, transfer: (tEnd - tNorm) / 1000 },
        provider: ep,
      };
      writeFileSync(join(dir, `${s.id}.json`), JSON.stringify(rec, null, 1));
      done++;
      const per = (Date.now() - started) / 1000 / done;
      console.log(
        `${s.id} (${s.age.toFixed(0)} J., ${s.sex}, ${s.fieldT} T): ${reg.global.toFixed(2)} mm, Kortex ${rec.qc.cortexMl.toFixed(0)} ml · ` +
          `Seg ${fmt(rec.seconds.segmentation)}, Dicke ${fmt(rec.seconds.thickness)}, Norm ${fmt(rec.seconds.normalization)}, MNI ${fmt(rec.seconds.transfer)} · ` +
          `${done}/${todo.length}, Rest ≈ ${fmt(per * (todo.length - done))}`,
      );
    } catch (e) {
      const msg = `${new Date().toISOString()} ${s.id}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`;
      appendFileSync(join(WORK, "errors.log"), msg);
      console.log(`${s.id}: FEHLER (siehe errors.log) – ${e instanceof Error ? e.message : e}`);
    }
  }
});
