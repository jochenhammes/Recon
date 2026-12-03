import { type Vec3, applyWorldToVoxel, indexToWorldMatrix, worldToVoxelTransform } from "../core/geometry";
import { canonicalName } from "../segmentation/labelMap";
import type { Volume3D } from "../viewer/volume";

import { t } from "../i18n";

/**
 * Anatomical location of a lesion from the CT organ map (TotalSegmentator labels): the organ it lies in; otherwise
 * the nearest labelled structure, the vertebral level and the side (e.g. lymph nodes, soft tissue).
 */

interface Level {
  name: string;
  zMin: number;
  zMax: number;
}

export interface LocationIndex {
  volume: Volume3D;
  names: Map<number, string>;
  levels: Level[];
  /** Body midline (patient x, mm) from the vertebral centres; undefined without vertebrae. */
  midlineX?: number;
}

const VERTEBRA = /^vertebrae_([cdtls]\d+)$/i;
const cache = new WeakMap<Volume3D, LocationIndex>();

/** Vertebral levels (patient z range) and midline of an organ map; cached per volume. */
export function locationIndex(volume: Volume3D, names: Map<number, string>): LocationIndex {
  const hit = cache.get(volume);
  if (hit && hit.names === names) return hit;
  const ids = new Map<number, string>();
  for (const [id, n] of names) {
    const m = VERTEBRA.exec(canonicalName(n));
    if (m) ids.set(id, m[1].toUpperCase());
  }
  const acc = new Map<number, { zMin: number; zMax: number; sx: number; n: number }>();
  if (ids.size) {
    const { nx, ny, nz, data, geometry } = volume;
    const M = indexToWorldMatrix(geometry);
    const o = geometry.origin;
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const id = Math.round(data[(k * ny + j) * nx + i]);
          if (!ids.has(id)) continue;
          const x = o[0] + M[0] * i + M[1] * j + M[2] * k;
          const z = o[2] + M[6] * i + M[7] * j + M[8] * k;
          let a = acc.get(id);
          if (!a) acc.set(id, (a = { zMin: z, zMax: z, sx: 0, n: 0 }));
          a.zMin = Math.min(a.zMin, z);
          a.zMax = Math.max(a.zMax, z);
          a.sx += x;
          a.n++;
        }
  }
  const levels = [...acc].map(([id, a]) => ({ name: ids.get(id)!, zMin: a.zMin, zMax: a.zMax }));
  const total = [...acc.values()].reduce((s, a) => s + a.n, 0);
  const idx: LocationIndex = { volume, names, levels, midlineX: total ? [...acc.values()].reduce((s, a) => s + a.sx, 0) / total : undefined };
  cache.set(volume, idx);
  return idx;
}

export const prettyStructure = (n: string) => {
  const c = canonicalName(n);
  const m = VERTEBRA.exec(c);
  return m ? `vertebra ${m[1].toUpperCase()}` : c.replace(/_/g, " ");
};

/**
 * Location text for a point in the organ map's patient coordinates (mm): the structure it lies in; otherwise
 * "near <structure>" (within `searchMm`), the vertebral level and the side relative to the midline.
 */
export function describeLocation(ix: LocationIndex, p: Vec3, searchMm = 25): string {
  const v = ix.volume;
  const [x, y, z] = applyWorldToVoxel(worldToVoxelTransform(v.geometry), p).map(Math.round);
  const at = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= v.nx || j >= v.ny || k >= v.nz ? 0 : Math.round(v.data[(k * v.ny + j) * v.nx + i]));
  const own = at(x, y, z);
  if (own && ix.names.has(own)) return prettyStructure(ix.names.get(own)!);
  const parts: string[] = [];
  // Nearest labelled voxel within the search radius.
  const [sx, sy, sz] = v.geometry.spacing;
  const rx = Math.ceil(searchMm / sx), ry = Math.ceil(searchMm / sy), rz = Math.ceil(searchMm / sz);
  let best = Infinity, bestId = 0;
  for (let dk = -rz; dk <= rz; dk++)
    for (let dj = -ry; dj <= ry; dj++)
      for (let di = -rx; di <= rx; di++) {
        const d = (di * sx) ** 2 + (dj * sy) ** 2 + (dk * sz) ** 2;
        if (d >= best || d > searchMm * searchMm) continue;
        const id = at(x + di, y + dj, z + dk);
        if (id && ix.names.has(id)) {
          best = d;
          bestId = id;
        }
      }
  if (bestId) parts.push(t("nahe {v}", { v: prettyStructure(ix.names.get(bestId)!) }));
  const level = ix.levels.find((l) => p[2] >= l.zMin && p[2] <= l.zMax) ?? ix.levels.filter((l) => Math.min(Math.abs(p[2] - l.zMin), Math.abs(p[2] - l.zMax)) < 30).sort((a, b) => Math.abs(p[2] - (a.zMin + a.zMax) / 2) - Math.abs(p[2] - (b.zMin + b.zMax) / 2))[0];
  if (level) parts.push(t("Höhe {v}", { v: level.name }));
  if (ix.midlineX !== undefined) {
    // Patient coordinates (LPS): +x = patient's left.
    const dx = p[0] - ix.midlineX;
    parts.push(dx > 15 ? t("links") : dx < -15 ? t("rechts") : t("Mittellinie"));
  }
  return parts.join(" · ");
}
