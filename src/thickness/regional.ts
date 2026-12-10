/**
 * Regional cortical thickness per DKT parcel of the FastSurfer segmentation (subject space, no atlas warp).
 * Averages use the mid-cortical layer (eulerThickness.ts), so thick and thin regions contribute per surface
 * area rather than per voxel; `volumeMl` is the parcel's full cortex volume.
 */
import { type RegionStat, regionStats } from "../atlas/atlas";
import { brainLabelMap } from "../brain/brainSeg";
import type { ThicknessResult } from "./eulerThickness";

export interface ThicknessSummary {
  /** One row per cortical parcel (labels 1000–2999), mean/median/SD in mm. */
  regions: RegionStat[];
  /** Mean over the mid-cortical layer of the left / right hemisphere and of both. */
  left: number;
  right: number;
  global: number;
}

export function regionalThickness(res: ThicknessResult, labels: ArrayLike<number>, voxelMl = 0.001): ThicknessSummary {
  const total = res.thickness.length;
  const mid = new Float32Array(total).fill(NaN);
  const lab = new Float32Array(total);
  const volume = new Map<number, number>();
  let sl = 0, nl = 0, sr = 0, nr = 0;
  for (let v = 0; v < total; v++) {
    const l = labels[v];
    if (l < 1000 || l >= 3000) continue;
    lab[v] = l;
    volume.set(l, (volume.get(l) ?? 0) + 1);
    const t = res.thickness[v];
    if (!res.midLayer[v] || Number.isNaN(t)) continue;
    mid[v] = t;
    if (l >= 2000) {
      sr += t;
      nr++;
    } else {
      sl += t;
      nl++;
    }
  }
  const names = new Map([...brainLabelMap()].filter(([l]) => l >= 1000 && l < 3000));
  const regions = regionStats(mid, lab, { name: "DKT", labels: names }, voxelMl).map((r) => ({ ...r, volumeMl: (volume.get(r.index) ?? 0) * voxelMl }));
  return { regions, left: nl ? sl / nl : NaN, right: nr ? sr / nr : NaN, global: nl + nr ? (sl + sr) / (nl + nr) : NaN };
}
