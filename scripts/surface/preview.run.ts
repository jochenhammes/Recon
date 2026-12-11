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
import { decodeSurfaceAsset, enclosedVolume, type Hemisphere, type SurfaceName, vertexNormals } from "../../src/surface/mesh";
import { env, loadTemplate, readNifti, ROOT } from "../normative/common";
import { SURFACE_WORK } from "./common";

type View = { name: string; dir: [number, number, number]; up: [number, number, number]; hemis: ("left" | "right")[] };
// LPS: +x left, +y posterior, +z superior; dir = direction from the object to the camera
const VIEWS: View[] = [
  { name: "lateral L", dir: [1, 0, 0], up: [0, 0, 1], hemis: ["left"] },
  { name: "medial L", dir: [-1, 0, 0], up: [0, 0, 1], hemis: ["left"] },
  { name: "lateral R", dir: [-1, 0, 0], up: [0, 0, 1], hemis: ["right"] },
  { name: "medial R", dir: [1, 0, 0], up: [0, 0, 1], hemis: ["right"] },
  { name: "dorsal", dir: [0, 0, 1], up: [0, -1, 0], hemis: ["left", "right"] },
  { name: "frontal", dir: [0, -1, 0], up: [0, 0, 1], hemis: ["left", "right"] },
];

function labelColor(l: number): [number, number, number] {
  if (l <= 0) return [0.6, 0.6, 0.6];
  let h = (l % 1000) * 2654435761;
  h = (h ^ (h >>> 13)) >>> 0;
  return [0.35 + 0.6 * ((h & 255) / 255), 0.35 + 0.6 * (((h >> 8) & 255) / 255), 0.35 + 0.6 * (((h >> 16) & 255) / 255)];
}

/** "hot" colour table: black → red → yellow → white. */
function hot(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t));
  return [Math.min(1, 3 * x), Math.min(1, Math.max(0, 3 * x - 1)), Math.min(1, Math.max(0, 3 * x - 2))];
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

function render(hemis: Hemisphere[], surface: SurfaceName, view: View, size: number, byLabel: boolean, offsetInflated: boolean, values?: Map<string, Float32Array>, range: [number, number] = [0, 1]): Float32Array {
  const img = new Float32Array(3 * size * size).fill(1);
  const zbuf = new Float32Array(size * size).fill(-Infinity);
  const d = view.dir, u = view.up;
  const r = [u[1] * d[2] - u[2] * d[1], u[2] * d[0] - u[0] * d[2], u[0] * d[1] - u[1] * d[0]];
  const parts = hemis.filter((h) => view.hemis.includes(h.name));
  // bounds of the visible parts in screen coordinates
  const proj = (p: Float32Array, i: number, dx: number) => [(p[i] + dx) * r[0] + p[i + 1] * r[1] + p[i + 2] * r[2], (p[i] + dx) * u[0] + p[i + 1] * u[1] + p[i + 2] * u[2], (p[i] + dx) * d[0] + p[i + 1] * d[1] + p[i + 2] * d[2]];
  const dxOf = (h: Hemisphere) => (offsetInflated && surface === "inflated" ? (h.name === "left" ? 1 : -1) * 15 : 0);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const h of parts) {
    const p = h.surfaces[surface];
    for (let i = 0; i < p.length; i += 3) {
      const [x, y] = proj(p, i, dxOf(h));
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  const s = (0.92 * size) / Math.max(x1 - x0, y1 - y0);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const light = [d[0] + 0.3 * u[0], d[1] + 0.3 * u[1], d[2] + 0.3 * u[2]];
  const ll = Math.hypot(light[0], light[1], light[2]);
  for (const h of parts) {
    const p = h.surfaces[surface];
    const n = vertexNormals({ positions: p, triangles: h.triangles });
    const sx = new Float32Array(p.length / 3), sy = new Float32Array(p.length / 3), sz = new Float32Array(p.length / 3);
    const col = new Float32Array(p.length);
    for (let v = 0; v < p.length / 3; v++) {
      const [x, y, z] = proj(p, 3 * v, dxOf(h));
      sx[v] = size / 2 + s * (x - cx);
      sy[v] = size / 2 - s * (y - cy);
      sz[v] = z;
      const shade = 0.25 + 0.75 * Math.max(0, (n[3 * v] * light[0] + n[3 * v + 1] * light[1] + n[3 * v + 2] * light[2]) / ll);
      const val = values?.get(h.name)?.[v];
      const base: [number, number, number] =
        val !== undefined && Number.isFinite(val) ? hot((val - range[0]) / (range[1] - range[0])) : byLabel ? labelColor(h.labels[v]) : h.depth[v] > 0 ? [0.45, 0.45, 0.45] : [0.75, 0.75, 0.75];
      for (let k = 0; k < 3; k++) col[3 * v + k] = base[k] * shade;
    }
    const t = h.triangles;
    for (let f = 0; f < t.length; f += 3) {
      const a = t[f], b = t[f + 1], c = t[f + 2];
      // back-face culling (counter-clockwise front faces; screen y is flipped)
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (area >= 0) continue;
      const minX = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c]))), maxX = Math.min(size - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const minY = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c]))), maxY = Math.min(size - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      for (let y = minY; y <= maxY; y++)
        for (let x = minX; x <= maxX; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((sx[b] - px) * (sy[c] - py) - (sx[c] - px) * (sy[b] - py)) / area;
          const w1 = ((sx[c] - px) * (sy[a] - py) - (sx[a] - px) * (sy[c] - py)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * sz[a] + w1 * sz[b] + w2 * sz[c];
          const o = x + size * y;
          if (z <= zbuf[o]) continue;
          zbuf[o] = z;
          for (let k = 0; k < 3; k++) img[3 * o + k] = w0 * col[3 * a + k] + w1 * col[3 * b + k] + w2 * col[3 * c + k];
        }
    }
  }
  return img;
}

function png(rgb: Float32Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc((3 * w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (3 * w + 1)] = 0;
    for (let x = 0; x < 3 * w; x++) raw[y * (3 * w + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(255 * rgb[3 * w * y + x])));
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
  const W = size * VIEWS.length, H = size * surfaces.length;
  const out = new Float32Array(3 * W * H);
  surfaces.forEach((s, row) =>
    VIEWS.forEach((v, col) => {
      const img = render(asset.hemispheres, s, v, size, byLabel, true, values, range);
      for (let y = 0; y < size; y++) out.set(img.subarray(3 * size * y, 3 * size * (y + 1)), 3 * (W * (row * size + y) + col * size));
    }),
  );
  const path = join(SURFACE_WORK, values ? "preview-projection.png" : byLabel ? "preview-labels.png" : "preview.png");
  writeFileSync(path, png(out, W, H));
  console.log(`${path}: rows ${surfaces.join(", ")}; columns ${VIEWS.map((v) => v.name).join(", ")}`);
});
