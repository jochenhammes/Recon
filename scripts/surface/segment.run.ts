/**
 * Stage 1 of the cortex surface asset (see build.run.ts): FastSurferVINN segmentation of the MNI152 2009c T1
 * (1 mm, bundled template) on the conformed grid and the Laplace potential of the cortex (src/thickness).
 * Writes WORK_DIR/mni-seg.json (grid) and mni-seg.bin.gz (labels Int16 + potential Float32); about 6 min on 4 threads.
 *
 *   npm install --no-save onnxruntime-node@1.31.1
 *   npx vitest run --config scripts/surface/vitest.config.ts segment
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { it } from "vitest";
import { segmentConformed } from "../../src/brain/brainSegRun";
import { conformT1 } from "../../src/brain/conform";
import { corticalThickness } from "../../src/thickness/eulerThickness";
import { env, loadOrt, readNifti, ROOT, viewOpener } from "../normative/common";
import { SURFACE_WORK } from "./common";

it("segment MNI152 2009c", async () => {
  mkdirSync(SURFACE_WORK, { recursive: true });
  const t1 = readNifti(join(ROOT, "public/templates/MNI152NLin2009cAsym_res-01_T1w.nii.gz"));
  const t0 = Date.now();
  const conf = conformT1(t1);
  const threads = Number(env("THREADS", String(Math.min(8, cpus().length))));
  const seg = await segmentConformed(conf.data, viewOpener(loadOrt(), "cpu", threads), {
    batch: 2,
    onProgress: (d, n, p) => {
      if (d % 32 === 0 || d === n) console.log(`${p} ${d}/${n} · ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    },
  });
  const dims: [number, number, number] = [conf.grid.nx, conf.grid.ny, conf.grid.nz];
  const th = corticalThickness(seg.labels, dims, { spacing: conf.grid.geometry.spacing[0] });
  let n = 0, sum = 0;
  for (const v of th.thickness)
    if (Number.isFinite(v)) {
      n++;
      sum += v;
    }
  console.log(`thickness of the template: mean ${(sum / n).toFixed(2)} mm over ${n} cortex voxels`);
  const labels = Int16Array.from(seg.labels);
  const buf = Buffer.concat([Buffer.from(labels.buffer), Buffer.from(th.potential.buffer)]);
  writeFileSync(join(SURFACE_WORK, "mni-seg.bin.gz"), gzipSync(buf));
  writeFileSync(join(SURFACE_WORK, "mni-seg.json"), JSON.stringify({ dims, geometry: conf.grid.geometry, source: "MNI152NLin2009cAsym_res-01_T1w" }, null, 1));
  console.log(`done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
});
