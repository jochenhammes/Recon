/**
 * Stage 2 of the cortex surface asset: white, mid-cortical, pial and inflated surfaces per hemisphere of the
 * MNI152 2009c template (src/surface/cortexSurface.ts), written to public/surfaces/mni152-2009c/.
 *
 *   npx vitest run --config scripts/surface/vitest.config.ts segment   # stage 1, ≈ 6 min
 *   npx vitest run --config scripts/surface/vitest.config.ts build     # this stage
 *
 * Settings: TARGET_VERTICES (per hemisphere, default 40000), OUT_DIR, WORK_DIR.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { it } from "vitest";
import type { VolumeGeometry } from "../../src/core/geometry";
import { cortexSurfaces } from "../../src/surface/cortexSurface";
import { encodeSurfaceAsset, surfaceArea, topology } from "../../src/surface/mesh";
import { env, ROOT } from "../normative/common";
import { SURFACE_WORK } from "./common";

const OUT = resolve(env("OUT_DIR", join(ROOT, "public/surfaces/mni152-2009c")));

it("build cortex surfaces", () => {
  const meta = JSON.parse(readFileSync(join(SURFACE_WORK, "mni-seg.json"), "utf8")) as { dims: [number, number, number]; geometry: VolumeGeometry };
  const raw = gunzipSync(readFileSync(join(SURFACE_WORK, "mni-seg.bin.gz")));
  const n = meta.dims[0] * meta.dims[1] * meta.dims[2];
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const labels = new Int16Array(buf, 0, n);
  const potential = new Float32Array(buf.slice(2 * n));
  const t0 = Date.now();
  const hemispheres = cortexSurfaces(labels, potential, meta.dims, meta.geometry, {
    targetVertices: Number(env("TARGET_VERTICES", "40000")),
    onProgress: (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s · ${s}`),
  });
  const report: string[] = [];
  for (const h of hemispheres) {
    const t = topology({ positions: h.surfaces.white, triangles: h.triangles });
    const area = (s: "white" | "mid" | "pial") => (surfaceArea({ positions: h.surfaces[s], triangles: h.triangles }) / 100).toFixed(0);
    let dist = 0;
    for (let v = 0; v < h.labels.length; v++)
      dist += Math.hypot(h.surfaces.pial[3 * v] - h.surfaces.white[3 * v], h.surfaces.pial[3 * v + 1] - h.surfaces.white[3 * v + 1], h.surfaces.pial[3 * v + 2] - h.surfaces.white[3 * v + 2]) / h.labels.length;
    const cortexShare = h.labels.filter((l) => l > 0).length / h.labels.length;
    report.push(
      `${h.name}: ${h.labels.length} vertices, ${t.faces} triangles, Euler ${t.euler} (genus ${(2 - t.euler) / 2}), boundary ${t.boundaryEdges}, non-manifold ${t.nonManifoldEdges}; ` +
        `area white/mid/pial ${area("white")}/${area("mid")}/${area("pial")} cm²; mean white→pial ${dist.toFixed(2)} mm; cortex vertices ${(100 * cortexShare).toFixed(1)} %`,
    );
  }
  console.log(report.join("\n"));
  const rcsf = encodeSurfaceAsset({ space: "MNI152NLin2009cAsym", source: "MNI152NLin2009cAsym_res-01_T1w, FastSurferVINN + Laplace (Recon Studio)", hemispheres });
  const bytes = gzipSync(rcsf, { level: 9 });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "cortex.rcsf.gz"), bytes);
  writeFileSync(
    join(OUT, "surface.json"),
    JSON.stringify(
      {
        name: "MNI152 2009c cortex (white, mid, pial, inflated)",
        space: "MNI152NLin2009cAsym",
        file: "cortex.rcsf.gz",
        bytes: bytes.length,
        // checksum of the uncompressed RCSF data (servers may decode the gzip file in transit)
        sha256: createHash("sha256").update(rcsf).digest("hex"),
        vertices: hemispheres.map((h) => h.labels.length),
        method:
          "FastSurferVINN segmentation of the MNI152 2009c T1 (1 mm), white surface = isosurface of white matter + enclosed structures per hemisphere (surface nets, Taubin smoothing, quadric decimation), mid/pial = white vertices moved along the gradient of the cortical Laplace potential to 0.5 / 0.95, inflated = Laplacian smoothing rescaled to the mid-surface area.",
        license: "Derived from the MNI ICBM 2009c template (see templates/LICENSE-MNI152NLin2009cAsym.txt); segmentation model FastSurferVINN (Apache-2.0).",
        report,
      },
      null,
      1,
    ) + "\n",
  );
  console.log(`written ${join(OUT, "cortex.rcsf.gz")} (${(bytes.length / 1e6).toFixed(2)} MB) in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
});
