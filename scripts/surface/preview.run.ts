/**
 * Preview images of the cortex surface asset (software rasteriser, no GPU): WORK_DIR/preview.png with lateral,
 * medial, dorsal and frontal views of the chosen surfaces, shaded by sulcal depth, optionally coloured by DKT label
 * or by a projected volume (PROJECT=<NIfTI or .mni.bin.gz>, PROJECT_MODE=mean|max|…, RANGE=lo,hi; "hot" colours).
 *
 *   npx vitest run --config scripts/surface/vitest.config.ts preview
 *   SURFACES=pial,inflated PREVIEW_COLOR=labels npx vitest run --config scripts/surface/vitest.config.ts preview
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, gunzipSync } from "node:zlib";
import { it } from "vitest";
import { type SampledVolume, type ProjectionMode, projectToSurface, sampledVolume } from "../../src/surface/project";
import { type CortexSurfaceAsset, decodeSurfaceAsset, enclosedVolume, type Hemisphere, type SurfaceName } from "../../src/surface/mesh";
import { fitCamera, presetHemispheres, presetRotation, type ViewPreset } from "../../src/surface/camera";
import { displayOffsets, surfaceColors } from "../../src/surface/display";
import { type DrawMesh, rasterize } from "../../src/surface/raster";
import { env, loadTemplate, readNifti, ROOT } from "../normative/common";
import { SURFACE_WORK } from "./common";

const VIEWS: { name: string; preset: ViewPreset }[] = [
  { name: "lateral L", preset: "lateral-left" },
  { name: "medial L", preset: "medial-left" },
  { name: "lateral R", preset: "lateral-right" },
  { name: "medial R", preset: "medial-right" },
  { name: "dorsal", preset: "dorsal" },
  { name: "frontal", preset: "anterior" },
];

function labelColor(l: number): [number, number, number] {
  if (l <= 0) return [0.6, 0.6, 0.6];
  let h = (l % 1000) * 2654435761;
  h = (h ^ (h >>> 13)) >>> 0;
  return [0.35 + 0.6 * ((h & 255) / 255), 0.35 + 0.6 * (((h >> 8) & 255) / 255), 0.35 + 0.6 * (((h >> 16) & 255) / 255)];
}

/** Volume to project: a NIfTI, or a <id>.mni.bin.gz of scripts/normative (values inside the 2 mm template mask). */
function projectionVolume(path: string): SampledVolume {
  if (!path.endsWith(".mni.bin.gz")) return sampledVolume(readNifti(path));
  const tpl = loadTemplate();
  const buf = gunzipSync(readFileSync(path));
  const data = new Float32Array(tpl.t1.data.length).fill(NaN);
  let q = 0;
  for (let i = 0; i < data.length; i++) if (tpl.mask[i]) data[i] = buf.readFloatLE(4 * q++);
  return sampledVolume(tpl.t1.withData(data));
}

function render(asset: CortexSurfaceAsset, surface: SurfaceName, preset: ViewPreset, size: number, colors: (h: Hemisphere) => Uint8Array): Uint8ClampedArray {
  const offsets = displayOffsets(asset, surface);
  const shown = asset.hemispheres.map((h, i) => ({ h, i })).filter(({ h }) => presetHemispheres(preset).includes(h.name));
  const cam = fitCamera(
    presetRotation(preset),
    shown.map(({ h }) => h.surfaces[surface]),
    shown.map(({ i }) => offsets[i]),
  );
  const meshes: DrawMesh[] = shown.map(({ h, i }) => ({ positions: h.surfaces[surface], triangles: h.triangles, colors: colors(h), offsetX: offsets[i] }));
  return rasterize(meshes, cam, size, size, [255, 255, 255]);
}

function png(rgba: Uint8ClampedArray, w: number, h: number): Buffer {
  const raw = Buffer.alloc((3 * w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (3 * w + 1)] = 0;
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) raw[y * (3 * w + 1) + 1 + 3 * x + k] = rgba[4 * (w * y + x) + k];
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

it("preview", () => {
  const file = env("SURFACE_FILE", join(ROOT, "public/surfaces/mni152-2009c/cortex.rcsf.gz"));
  const asset = decodeSurfaceAsset(gunzipSync(readFileSync(file)));
  for (const h of asset.hemispheres) {
    const stat = (lab: number) => {
      let s = 0, n = 0;
      h.labels.forEach((l, v) => l % 1000 === lab && ((s += h.depth[v]), n++));
      return n ? (s / n).toFixed(1) : "–";
    };
    console.log(`${h.name}: volume white ${(enclosedVolume({ positions: h.surfaces.white, triangles: h.triangles }) / 1000).toFixed(0)} ml, inflated ${(enclosedVolume({ positions: h.surfaces.inflated, triangles: h.triangles }) / 1000).toFixed(0)} ml`);
    console.log(`${h.name}: mean sulcal depth insula ${stat(35)}, superior frontal ${stat(28)}, superior temporal ${stat(30)}, medial wall ${stat(0)} mm`);
  }
  const surfaces = env("SURFACES", "white,pial,inflated").split(",") as SurfaceName[];
  const byLabel = env("PREVIEW_COLOR") === "labels";
  const size = Number(env("SIZE", "300"));
  let values: Map<string, Float32Array> | undefined;
  const range = env("RANGE", "0,1").split(",").map(Number) as [number, number];
  if (env("PROJECT")) {
    const vals = projectToSurface(asset, projectionVolume(env("PROJECT")), { mode: env("PROJECT_MODE", "mean") as ProjectionMode });
    values = new Map(asset.hemispheres.map((h, i) => [h.name, vals[i]]));
    for (const [n, v] of values) {
      const f = [...v].filter(Number.isFinite).sort((a, b) => a - b);
      console.log(`${n}: ${f.length}/${v.length} vertices with values, median ${f[f.length >> 1]?.toFixed(2)}, 5–95 % ${f[Math.floor(0.05 * f.length)]?.toFixed(2)}–${f[Math.floor(0.95 * f.length)]?.toFixed(2)}`);
    }
  }
  const colors = (h: Hemisphere): Uint8Array => {
    if (values) return surfaceColors(h, values.get(h.name) ?? null, { window: range, lut: "hot", opacity: 1 });
    if (byLabel) return Uint8Array.from(Array.from(h.labels, (l) => [...labelColor(l)].map((c) => Math.round(255 * c))).flat());
    return surfaceColors(h, null, { window: [0, 1], lut: "gray", opacity: 0 });
  };
  const W = size * VIEWS.length, H = size * surfaces.length;
  const out = new Uint8ClampedArray(4 * W * H);
  surfaces.forEach((s, row) =>
    VIEWS.forEach((v, col) => {
      const img = render(asset, s, v.preset, size, colors);
      for (let y = 0; y < size; y++) out.set(img.subarray(4 * size * y, 4 * size * (y + 1)), 4 * (W * (row * size + y) + col * size));
    }),
  );
  const path = join(SURFACE_WORK, values ? "preview-projection.png" : byLabel ? "preview-labels.png" : "preview.png");
  writeFileSync(path, png(out, W, H));
  console.log(`${path}: rows ${surfaces.join(", ")}; columns ${VIEWS.map((v) => v.name).join(", ")}`);
});
