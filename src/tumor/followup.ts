import { type Vec3, voxelToWorld, worldToVoxelTransform, applyWorldToVoxel } from "../core/geometry";
import { type Mat4, applyMat4, invert4, multiply4 } from "../core/transform";
import { type Centroid, matchLesions } from "../dosimetry/lesionMatch";
import { PEAK_RADIUS_MM, sphereMean } from "../edit/voi";
import type { Volume3D } from "../viewer/volume";
import type { Lesion } from "./segment";

/**
 * Lesion follow-up over 2–4 time points: lesions confirmed at baseline are tracked through the later time points by
 * their centroids in the common (registered) world; a tracked lesion not found again is measured in its transferred
 * baseline VOI; unmatched follow-up lesions are new (they count once the reader confirmed them).
 */

export interface FollowupTimepoint {
  entryId: string;
  label: string;
  volume: Volume3D;
  /** Placement of the PET in the common world (registration). */
  matrix: Mat4;
  /** SUV = raw × factor. */
  suvFactor: number;
  /** Lesion id per voxel on the PET grid. */
  labels: Int32Array;
  lesions: Lesion[];
}

export type TrackStatus = "baseline" | "tracked" | "notDelineable" | "new" | "absent";

export interface LesionValues {
  volumeMl: number;
  suvMax: number;
  suvPeak: number;
  suvMean: number;
  tlg: number;
  /** Lesion id at this time point (segmented), if any. */
  lesionId?: number;
  /** Distance to the previous position (mm), for matched lesions. */
  distMm?: number;
}

export interface Track {
  /** Display key: "B<id>" for baseline lesions, "N<tp>.<id>" for lesions first seen at time point tp (1-based). */
  key: string;
  organ?: string;
  bone?: boolean;
  /** Anatomical location (from the time point where the lesion was first seen). */
  location?: string;
  /** First time point (index) of the track. */
  start: number;
  status: TrackStatus[];
  values: (LesionValues | null)[];
  /** Organ differs between time points (assignment worth checking). */
  organMismatch?: boolean;
  /** Not yet confirmed by the reader at every time point where it was segmented (does not count). */
  unconfirmed?: boolean;
  /** Segmented lesions of the track: time point index and lesion id (✓/✗ applies to all of them). */
  members: { tp: number; lesionId: number }[];
}

const worldCentroid = (tp: FollowupTimepoint, l: Lesion): Vec3 => applyMat4(tp.matrix, l.centroid);

/** Statistics of the follow-up PET inside the baseline lesion mask, transferred through both placements and dilated. */
export function measureInTransferredVoi(base: FollowupTimepoint, baseId: number, fu: FollowupTimepoint, dilate = 1): LesionValues {
  const b = base.volume, f = fu.volume;
  const toFu = multiply4(invert4(fu.matrix), base.matrix); // base patient → fu patient coordinates
  const w2v = worldToVoxelTransform(f.geometry);
  const hit = new Set<number>();
  for (let i = 0; i < base.labels.length; i++) {
    if (base.labels[i] !== baseId) continue;
    const x = i % b.nx, y = Math.floor(i / b.nx) % b.ny, z = Math.floor(i / (b.nx * b.ny));
    const [u, v, w] = applyWorldToVoxel(w2v, applyMat4(toFu, voxelToWorld(b.geometry, x, y, z))).map(Math.round);
    for (let dz = -dilate; dz <= dilate; dz++)
      for (let dy = -dilate; dy <= dilate; dy++)
        for (let dx = -dilate; dx <= dilate; dx++) {
          const X = u + dx, Y = v + dy, Z = w + dz;
          if (X < 0 || Y < 0 || Z < 0 || X >= f.nx || Y >= f.ny || Z >= f.nz) continue;
          hit.add((Z * f.ny + Y) * f.nx + X);
        }
  }
  let max = -Infinity, maxIndex = -1, sum = 0, n = 0;
  for (const i of hit) {
    const val = f.data[i];
    if (!Number.isFinite(val)) continue;
    sum += val;
    n++;
    if (val > max) {
      max = val;
      maxIndex = i;
    }
  }
  if (!n) return { volumeMl: 0, suvMax: NaN, suvPeak: NaN, suvMean: NaN, tlg: 0 };
  return {
    volumeMl: 0,
    suvMax: max * fu.suvFactor,
    suvPeak: sphereMean(f, maxIndex, PEAK_RADIUS_MM) * fu.suvFactor,
    suvMean: (sum / n) * fu.suvFactor,
    tlg: 0,
  };
}

const valuesOf = (l: Lesion, distMm?: number): LesionValues => ({
  volumeMl: l.volumeMl,
  suvMax: l.suvMax,
  suvPeak: l.suvPeak,
  suvMean: l.suvMean,
  tlg: l.tlg,
  lesionId: l.id,
  ...(distMm !== undefined ? { distMm } : {}),
});

const confirmed = (l: Lesion) => l.included && l.reviewed === true;

/**
 * Tracks the included baseline lesions (time point 0) through the later time points. Each time point is matched
 * against the latest known position of every track (Hungarian assignment, at most `maxMm`); included lesions of a
 * later time point without a partner start a new track ("new"). A track counts once the reader confirmed its lesions
 * at every time point where they were segmented; rejected lesions are not included and drop out.
 */
export function trackLesions(tps: FollowupTimepoint[], maxMm = 20): Track[] {
  const n = tps.length;
  const base = tps[0];
  const tracks: (Track & { pos: Vec3; last: { tp: number; lesionId: number } })[] = base.lesions.filter((l) => l.included).map((l) => ({
    key: `B${l.id}`,
    organ: l.organ || undefined,
    bone: l.bone,
    location: l.location || undefined,
    start: 0,
    status: Array.from({ length: n }, (_, k) => (k === 0 ? "baseline" : "absent")) as TrackStatus[],
    values: Array.from({ length: n }, (_, k) => (k === 0 ? valuesOf(l) : null)),
    members: [{ tp: 0, lesionId: l.id }],
    pos: worldCentroid(base, l),
    last: { tp: 0, lesionId: l.id },
  }));
  for (let k = 1; k < n; k++) {
    const tp = tps[k];
    const candidates = tp.lesions.filter((l) => l.included);
    const ref = new Map<number, Centroid>(tracks.map((t, i) => [i, { center: t.pos, voxels: 0 }]));
    const other = new Map<number, Centroid>(candidates.map((l) => [l.id, { center: worldCentroid(tp, l), voxels: l.voxels }]));
    const matches = matchLesions(ref, other, maxMm);
    const used = new Set<number>();
    for (const m of matches) {
      const t = tracks[m.refId];
      if (m.otherId !== null) {
        const l = candidates.find((c) => c.id === m.otherId)!;
        used.add(l.id);
        t.status[k] = "tracked";
        t.values[k] = valuesOf(l, m.distMm);
        if (l.organ && t.organ && l.organ !== t.organ) t.organMismatch = true;
        if (!t.organ && l.organ) t.organ = l.organ;
        if (!t.location && l.location) t.location = l.location;
        t.members.push({ tp: k, lesionId: l.id });
        t.pos = worldCentroid(tp, l);
        t.last = { tp: k, lesionId: l.id };
      } else {
        const from = tps[t.last.tp];
        t.status[k] = "notDelineable";
        t.values[k] = measureInTransferredVoi(from, t.last.lesionId, tp);
      }
    }
    for (const l of candidates) {
      if (used.has(l.id)) continue;
      tracks.push({
        key: `N${k + 1}.${l.id}`,
        organ: l.organ || undefined,
        bone: l.bone,
        location: l.location || undefined,
        start: k,
        status: Array.from({ length: n }, (_, j) => (j === k ? "new" : "absent")) as TrackStatus[],
        values: Array.from({ length: n }, (_, j) => (j === k ? valuesOf(l) : null)),
        members: [{ tp: k, lesionId: l.id }],
        pos: worldCentroid(tp, l),
        last: { tp: k, lesionId: l.id },
      });
    }
  }
  const lesionOf = (m: { tp: number; lesionId: number }) => tps[m.tp].lesions.find((l) => l.id === m.lesionId);
  return tracks.map(({ pos: _p, last: _l, ...t }) => ({ ...t, unconfirmed: !t.members.every((m) => { const l = lesionOf(m); return !!l && confirmed(l); }) }));
}

export interface Totals {
  lesions: number;
  tmtv: number;
  tlg: number;
  /** Highest SUVpeak of the counted lesions (incl. lesions measured in their transferred VOI). */
  hottestSuvPeak: number;
  newConfirmed: number;
  newUnconfirmed: number;
}

/** Sums per time point over the counted lesions (baseline/tracked/new and confirmed); `filter` restricts to a subset. */
export function totals(tracks: Track[], k: number, filter: (t: Track) => boolean = () => true): Totals {
  let lesions = 0, tmtv = 0, tlg = 0, hottest = NaN, newConfirmed = 0, newUnconfirmed = 0;
  for (const t of tracks) {
    if (!filter(t)) continue;
    const s = t.status[k], v = t.values[k];
    if (s === "new") {
      if (t.unconfirmed) {
        newUnconfirmed++;
        continue;
      }
      newConfirmed++;
    }
    if (t.unconfirmed) continue;
    if (!v) continue;
    if (Number.isFinite(v.suvPeak) && !(v.suvPeak <= hottest)) hottest = v.suvPeak;
    if (s === "notDelineable") continue;
    lesions++;
    tmtv += v.volumeMl;
    tlg += v.tlg;
  }
  return { lesions, tmtv, tlg, hottestSuvPeak: hottest, newConfirmed, newUnconfirmed };
}

/** Organs of the counted tracks (sorted), "–" for lesions without organ assignment. */
export function organsOf(tracks: Track[]): string[] {
  return [...new Set(tracks.filter((t) => !t.unconfirmed).map((t) => t.organ || "–"))].sort((a, b) => (a === "–" ? 1 : b === "–" ? -1 : a.localeCompare(b)));
}

/** Relative change to the baseline in percent (NaN if the baseline is 0). */
export const pctChange = (base: number, now: number) => (base > 0 ? ((now - base) / base) * 100 : NaN);
