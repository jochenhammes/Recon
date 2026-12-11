/**
 * Triangle meshes of the cortex surface asset: geometry helpers (normals, area, volume, topology checks) and the
 * compact binary format of public/surfaces/ (see scripts/surface/build.run.ts).
 *
 * Positions are world coordinates of this app (LPS, mm), triangles are counter-clockwise seen from outside.
 */

export interface Mesh {
  /** x, y, z per vertex. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  triangles: Uint32Array;
}

export const vertexCount = (m: Mesh) => m.positions.length / 3;
export const triangleCount = (m: Mesh) => m.triangles.length / 3;

/** Area-weighted vertex normals (unit length). */
export function vertexNormals(m: Mesh): Float32Array {
  const p = m.positions, t = m.triangles;
  const n = new Float32Array(p.length);
  for (let f = 0; f < t.length; f += 3) {
    const a = 3 * t[f], b = 3 * t[f + 1], c = 3 * t[f + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      n[i] += nx;
      n[i + 1] += ny;
      n[i + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

/** Total surface area (mm²). */
export function surfaceArea(m: Mesh): number {
  const p = m.positions, t = m.triangles;
  let s = 0;
  for (let f = 0; f < t.length; f += 3) {
    const a = 3 * t[f], b = 3 * t[f + 1], c = 3 * t[f + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    s += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return s;
}

/** Enclosed volume (mm³) of a closed, outward-oriented mesh (divergence theorem). */
export function enclosedVolume(m: Mesh): number {
  const p = m.positions, t = m.triangles;
  let s = 0;
  for (let f = 0; f < t.length; f += 3) {
    const a = 3 * t[f], b = 3 * t[f + 1], c = 3 * t[f + 2];
    s += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return s / 6;
}

export interface Topology {
  vertices: number;
  edges: number;
  faces: number;
  /** Edges with only one triangle (holes). */
  boundaryEdges: number;
  /** Edges shared by more than two triangles. */
  nonManifoldEdges: number;
  /** Edges used twice in the same direction (inconsistent orientation). */
  misorientedEdges: number;
  /** V − E + F (2 for a sphere, 2 − 2g for g handles). */
  euler: number;
}

export function topology(m: Mesh): Topology {
  const t = m.triangles;
  const nv = vertexCount(m);
  const count = new Map<number, number>();
  const dir = new Map<number, number>();
  let misoriented = 0;
  for (let f = 0; f < t.length; f += 3)
    for (let e = 0; e < 3; e++) {
      const a = t[f + e], b = t[f + ((e + 1) % 3)];
      const key = a < b ? a * nv + b : b * nv + a;
      count.set(key, (count.get(key) ?? 0) + 1);
      const d = a < b ? 1 : 2;
      const prev = dir.get(key) ?? 0;
      if (prev & d) misoriented++;
      dir.set(key, prev | d);
    }
  let boundary = 0, nonManifold = 0;
  for (const c of count.values()) {
    if (c === 1) boundary++;
    else if (c > 2) nonManifold++;
  }
  const used = new Uint8Array(nv);
  for (const v of t) used[v] = 1;
  let vertices = 0;
  for (const u of used) vertices += u;
  return { vertices, edges: count.size, faces: t.length / 3, boundaryEdges: boundary, nonManifoldEdges: nonManifold, misorientedEdges: misoriented, euler: vertices - count.size + t.length / 3 };
}

/** Vertex neighbours (one ring) as CSR arrays. */
export function vertexNeighbours(m: Mesh): { offsets: Uint32Array; list: Uint32Array } {
  const nv = vertexCount(m), t = m.triangles;
  const sets: Set<number>[] = Array.from({ length: nv }, () => new Set());
  for (let f = 0; f < t.length; f += 3)
    for (let e = 0; e < 3; e++) {
      const a = t[f + e], b = t[f + ((e + 1) % 3)];
      sets[a].add(b);
      sets[b].add(a);
    }
  const offsets = new Uint32Array(nv + 1);
  for (let i = 0; i < nv; i++) offsets[i + 1] = offsets[i] + sets[i].size;
  const list = new Uint32Array(offsets[nv]);
  for (let i = 0; i < nv; i++) {
    let k = offsets[i];
    for (const j of sets[i]) list[k++] = j;
  }
  return { offsets, list };
}

// ── Binary asset format ──────────────────────────────────────────────────────────────────────────────────────────
//
// "RCSF" · u32 version · u32 header bytes · header JSON (UTF-8, padded to 4 bytes) · data blocks in header order.
// Per hemisphere: positions of every surface as Int16 (value · 1/scale mm), triangles Uint32, per-vertex label
// Int16 (FreeSurfer DKT label of the cortex, 0 = medial wall / non-cortex) and sulcal depth Int16 (· 1/scale mm).

export const SURFACE_NAMES = ["white", "mid", "pial", "inflated"] as const;
export type SurfaceName = (typeof SURFACE_NAMES)[number];

export interface Hemisphere {
  name: "left" | "right";
  surfaces: Record<SurfaceName, Float32Array>;
  triangles: Uint32Array;
  /** DKT cortex label per vertex (0 = not cortex, e.g. medial wall). */
  labels: Int16Array;
  /** Sulcal depth (mm, positive = in a sulcus) from the inflation. */
  depth: Float32Array;
}

export interface CortexSurfaceAsset {
  space: string;
  source: string;
  hemispheres: Hemisphere[];
}

interface Header {
  space: string;
  source: string;
  scale: number;
  surfaces: SurfaceName[];
  hemispheres: { name: "left" | "right"; vertices: number; triangles: number }[];
}

const MAGIC = 0x46534352; // "RCSF" little-endian
const VERSION = 1;
const SCALE = 0.01;

export function encodeSurfaceAsset(a: CortexSurfaceAsset): Uint8Array {
  const header: Header = {
    space: a.space,
    source: a.source,
    scale: SCALE,
    surfaces: [...SURFACE_NAMES],
    hemispheres: a.hemispheres.map((h) => ({ name: h.name, vertices: h.labels.length, triangles: h.triangles.length / 3 })),
  };
  let json = new TextEncoder().encode(JSON.stringify(header));
  const pad = (4 - (json.length % 4)) % 4;
  if (pad) json = Uint8Array.from([...json, ...new Array(pad).fill(0x20)]);
  const blocks: Uint8Array[] = [];
  const q = (v: number) => {
    const r = Math.round(v / SCALE);
    if (r < -32768 || r > 32767) throw new Error(`value ${v} out of the Int16 range`);
    return r;
  };
  for (const h of a.hemispheres) {
    for (const s of SURFACE_NAMES) blocks.push(new Uint8Array(Int16Array.from(h.surfaces[s], q).buffer));
    blocks.push(new Uint8Array(Uint32Array.from(h.triangles).buffer));
    blocks.push(new Uint8Array(Int16Array.from(h.labels).buffer));
    blocks.push(new Uint8Array(Int16Array.from(h.depth, q).buffer));
  }
  const align = (n: number) => (n + 3) & ~3;
  const total = 12 + json.length + blocks.reduce((s, b) => s + align(b.length), 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, VERSION, true);
  dv.setUint32(8, json.length, true);
  out.set(json, 12);
  let o = 12 + json.length;
  for (const b of blocks) {
    out.set(b, o);
    o += align(b.length);
  }
  return out;
}

export function decodeSurfaceAsset(buf: ArrayBuffer | Uint8Array): CortexSurfaceAsset {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error("not a cortex surface file");
  if (dv.getUint32(4, true) !== VERSION) throw new Error("unsupported surface file version");
  const hl = dv.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + hl))) as Header;
  let o = 12 + hl;
  // copy each block (the source may not be 4-byte aligned in memory)
  const take = (n: number) => {
    // a copy (Node's Buffer.slice would return a view into a shared pool)
    const b = new Uint8Array(n);
    b.set(bytes.subarray(o, o + n));
    o += (n + 3) & ~3;
    return b.buffer;
  };
  const hemispheres: Hemisphere[] = header.hemispheres.map((h) => {
    const surfaces = {} as Record<SurfaceName, Float32Array>;
    for (const s of header.surfaces) surfaces[s] = Float32Array.from(new Int16Array(take(6 * h.vertices)), (v) => v * header.scale);
    const triangles = new Uint32Array(take(12 * h.triangles));
    const labels = new Int16Array(take(2 * h.vertices));
    const depth = Float32Array.from(new Int16Array(take(2 * h.vertices)), (v) => v * header.scale);
    return { name: h.name, surfaces, triangles, labels, depth };
  });
  return { space: header.space, source: header.source, hemispheres };
}
