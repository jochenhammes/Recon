/**
 * CPU side of the surface view: picking (screen point → nearest surface vertex) and a software rasteriser
 * (z-buffer, Gouraud shading) used when WebGL2 is unavailable, for the multi-view PNG export and in Node scripts.
 */
import type { Vec3 } from "../core/geometry";
import { pixelScale, type SurfaceCamera, toView } from "./camera";
import { vertexNormals } from "./mesh";

/** One mesh to draw: positions (world, before `offsetX`), triangles and RGB colours per vertex. */
export interface DrawMesh {
  positions: Float32Array;
  triangles: Uint32Array;
  colors: Uint8Array;
  /** Display shift along world x (inflated hemispheres). */
  offsetX?: number;
}

/** Light from the viewer, slightly from above (view space). */
const LIGHT: Vec3 = (() => {
  const l: Vec3 = [0.25, 0.45, 1];
  const n = Math.hypot(...l);
  return [l[0] / n, l[1] / n, l[2] / n];
})();

/** Diffuse + ambient shading factor for a view-space normal (same in the WebGL shader). */
export const shade = (nx: number, ny: number, nz: number) => 0.3 + 0.7 * Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
export const LIGHT_DIR = LIGHT;

interface Projected {
  sx: Float32Array;
  sy: Float32Array;
  sz: Float32Array;
}

function project(m: DrawMesh, cam: SurfaceCamera, width: number, height: number): Projected {
  const n = m.positions.length / 3;
  const s = pixelScale(cam, width, height);
  const sx = new Float32Array(n), sy = new Float32Array(n), sz = new Float32Array(n);
  const dx = m.offsetX ?? 0;
  for (let v = 0; v < n; v++) {
    const q = toView(cam, [m.positions[3 * v] + dx, m.positions[3 * v + 1], m.positions[3 * v + 2]]);
    sx[v] = width / 2 + s * q[0];
    sy[v] = height / 2 - s * q[1];
    sz[v] = q[2];
  }
  return { sx, sy, sz };
}

export interface PickResult {
  /** Index of the mesh in the list. */
  mesh: number;
  /** Nearest vertex of the hit triangle. */
  vertex: number;
}

/**
 * The front-most surface under pixel (px, py) (CSS or device pixels, consistent with width/height): tests every
 * front-facing triangle; returns the closest vertex of the nearest hit, or null.
 */
export function pick(meshes: DrawMesh[], cam: SurfaceCamera, width: number, height: number, px: number, py: number): PickResult | null {
  let best: PickResult | null = null;
  let bestZ = -Infinity;
  meshes.forEach((m, mi) => {
    const { sx, sy, sz } = project(m, cam, width, height);
    const t = m.triangles;
    for (let f = 0; f < t.length; f += 3) {
      const a = t[f], b = t[f + 1], c = t[f + 2];
      if (Math.max(sx[a], sx[b], sx[c]) < px || Math.min(sx[a], sx[b], sx[c]) > px || Math.max(sy[a], sy[b], sy[c]) < py || Math.min(sy[a], sy[b], sy[c]) > py) continue;
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (area >= 0) continue; // back face (counter-clockwise front faces, screen y down)
      const w0 = ((sx[b] - px) * (sy[c] - py) - (sx[c] - px) * (sy[b] - py)) / area;
      const w1 = ((sx[c] - px) * (sy[a] - py) - (sx[a] - px) * (sy[c] - py)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * sz[a] + w1 * sz[b] + w2 * sz[c];
      if (z <= bestZ) continue;
      bestZ = z;
      const vertex = w0 >= w1 && w0 >= w2 ? a : w1 >= w2 ? b : c;
      best = { mesh: mi, vertex };
    }
  });
  return best;
}

/** Software rendering into RGBA (background colour `bg`, 0–255). */
export function rasterize(meshes: DrawMesh[], cam: SurfaceCamera, width: number, height: number, bg: [number, number, number] = [0, 0, 0], out?: Uint8ClampedArray): Uint8ClampedArray {
  const img = out && out.length === 4 * width * height ? out : new Uint8ClampedArray(4 * width * height);
  for (let i = 0; i < width * height; i++) {
    img[4 * i] = bg[0];
    img[4 * i + 1] = bg[1];
    img[4 * i + 2] = bg[2];
    img[4 * i + 3] = 255;
  }
  const zbuf = new Float32Array(width * height).fill(-Infinity);
  const m3 = cam.rot;
  for (const m of meshes) {
    const { sx, sy, sz } = project(m, cam, width, height);
    const n = vertexNormals({ positions: m.positions, triangles: m.triangles });
    const nv = sx.length;
    const col = new Float32Array(3 * nv);
    for (let v = 0; v < nv; v++) {
      const nx = n[3 * v], ny = n[3 * v + 1], nz = n[3 * v + 2];
      const k = shade(m3[0] * nx + m3[1] * ny + m3[2] * nz, m3[3] * nx + m3[4] * ny + m3[5] * nz, m3[6] * nx + m3[7] * ny + m3[8] * nz);
      col[3 * v] = k * m.colors[3 * v];
      col[3 * v + 1] = k * m.colors[3 * v + 1];
      col[3 * v + 2] = k * m.colors[3 * v + 2];
    }
    const t = m.triangles;
    for (let f = 0; f < t.length; f += 3) {
      const a = t[f], b = t[f + 1], c = t[f + 2];
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (area >= 0) continue;
      const x0 = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c]))), x1 = Math.min(width - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const y0 = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c]))), y1 = Math.min(height - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((sx[b] - px) * (sy[c] - py) - (sx[c] - px) * (sy[b] - py)) / area;
          const w1 = ((sx[c] - px) * (sy[a] - py) - (sx[a] - px) * (sy[c] - py)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * sz[a] + w1 * sz[b] + w2 * sz[c];
          const o = x + width * y;
          if (z <= zbuf[o]) continue;
          zbuf[o] = z;
          img[4 * o] = w0 * col[3 * a] + w1 * col[3 * b] + w2 * col[3 * c];
          img[4 * o + 1] = w0 * col[3 * a + 1] + w1 * col[3 * b + 1] + w2 * col[3 * c + 1];
          img[4 * o + 2] = w0 * col[3 * a + 2] + w1 * col[3 * b + 2] + w2 * col[3 * c + 2];
        }
    }
  }
  return img;
}
