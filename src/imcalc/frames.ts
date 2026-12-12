import type { DynamicInfo } from "../dataset/types";

import { t } from "../i18n";
/**
 * Frames of a 4D dataset (dynamic PET, or several volumes in one NIfTI such as group mean maps) as single 3D
 * volumes for IMCALC.
 */

export type FrameSource = Pick<DynamicInfo, "frames" | "start" | "duration" | "timeSource" | "timesAssumed">;

function checkIndex(dyn: FrameSource, i: number) {
  if (!Number.isInteger(i) || i < 0 || i >= dyn.frames.length) throw new Error(t("Frame {v} gibt es nicht (1–{n}).", { v: i + 1, n: dyn.frames.length }));
}

/** Copy of frame `index` (0-based), optionally scaled (display unit, e.g. SUV). */
export function extractFrame(dyn: FrameSource, index: number, scale = 1): Float32Array {
  checkIndex(dyn, index);
  const f = dyn.frames[index];
  const out = new Float32Array(f.length);
  for (let i = 0; i < f.length; i++) out[i] = Number.isFinite(f[i]) ? f[i] * scale : f[i];
  return out;
}

/** True when the frames carry usable durations (otherwise all frames weigh the same). */
export function hasTiming(dyn: FrameSource): boolean {
  if (dyn.timesAssumed && dyn.timeSource === "nifti") return false;
  return dyn.duration.length === dyn.frames.length && dyn.duration.every((d) => d > 0);
}

/** Mean of frames `from`..`to` (0-based, inclusive), weighted by frame duration if known; NaN voxels stay NaN. */
export function meanOfFrameRange(dyn: FrameSource, from: number, to: number, scale = 1): Float32Array {
  checkIndex(dyn, from);
  checkIndex(dyn, to);
  if (to < from) [from, to] = [to, from];
  const timed = hasTiming(dyn);
  const n = dyn.frames[from].length;
  const out = new Float32Array(n);
  let wsum = 0;
  for (let k = from; k <= to; k++) {
    const w = timed ? dyn.duration[k] : 1;
    wsum += w;
    const f = dyn.frames[k];
    for (let i = 0; i < n; i++) out[i] += w * f[i];
  }
  const s = scale / wsum;
  for (let i = 0; i < n; i++) out[i] *= s;
  return out;
}

const minutes = (sec: number) => {
  const m = sec / 60;
  return Math.abs(m - Math.round(m)) < 0.01 ? String(Math.round(m)) : m.toFixed(1).replace(".", ",");
};

/** Time span of frames `from`..`to` in minutes, or "" without timing. */
export function frameTimeText(dyn: FrameSource, from: number, to = from): string {
  if (!hasTiming(dyn) || dyn.start.length !== dyn.frames.length) return "";
  return `${minutes(dyn.start[from])}–${minutes(dyn.start[to] + dyn.duration[to])} min`;
}

/** "Frame 2" or "Frame 2 (5–10 min)". */
export function frameLabel(dyn: FrameSource, index: number): string {
  const time = frameTimeText(dyn, index);
  return `Frame ${index + 1}${time ? ` (${time})` : ""}`;
}
