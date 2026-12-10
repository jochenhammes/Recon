import type { RoiMean, RoiName } from "./rois";

import { tk } from "../i18n";
/**
 * CenTauR scale (CTR, Leuzy et al. 2026): per tracer and ROI a linear equation from the Joint Propagation Model,
 * CTR = slope · SUVRStd + intercept (SUVRStd = SPM12 standard method, reference inferior cerebellar grey matter).
 * 0 CTR = CU Aβ−/Tau−, 100 CTR = younger AD Aβ+/Tau+.
 */
export const TRACERS = ["FTP", "MK6240", "PI2620", "RO948", "GTP1"] as const;
export type Tracer = (typeof TRACERS)[number];

export const TRACER_LABELS: Record<Tracer, string> = {
  FTP: "[18F]Flortaucipir",
  MK6240: "[18F]MK-6240",
  PI2620: "[18F]PI-2620",
  RO948: "[18F]RO948",
  GTP1: "[18F]GTP1",
};

/** Uptake window (min p.i.) of the GAAIN reference data; null = not yet checked (CENTAUR-PLAN Phase 0). */
export const TRACER_WINDOWS: Record<Tracer, [number, number] | null> = {
  FTP: [80, 100],
  MK6240: [90, 110],
  PI2620: null,
  RO948: null,
  GTP1: null,
};

export interface CtrEquation {
  slope: number;
  intercept: number;
}

/**
 * Table 1 of the 2026 paper (SUVRStd → CTR). Deliberately empty: the coefficients must be copied from the PDF and
 * checked twice, not taken from memory (CENTAUR-PLAN Phase 0, step 1). Missing entries make `ctrFromSuvr` return NaN.
 */
export const STANDARD_EQUATIONS: Partial<Record<Tracer, Partial<Record<RoiName, CtrEquation>>>> = {};

/** Published CTR cut-points (2026 paper; values still to be verified against the PDF). */
export interface CutPoint {
  id: string;
  roi: RoiName;
  ctr: number;
  label: string;
}

export const CUT_POINTS: CutPoint[] = [
  { id: "positivity", roi: "MetaTemporal", ctr: 17.9, label: tk("Visuell positiv (Meta Temporal)") },
  { id: "mesial", roi: "MesialTemporal", ctr: 39.0, label: tk("Staging: Mesial Temporal") },
  { id: "tp-low", roi: "Temporoparietal", ctr: 25.5, label: tk("Staging: Temporoparietal (niedrig)") },
  { id: "tp-high", roi: "Temporoparietal", ctr: 62.8, label: tk("Staging: Temporoparietal (hoch)") },
];

export function ctrFromSuvr(suvr: number, eq: CtrEquation | undefined): number {
  return eq ? eq.slope * suvr + eq.intercept : NaN;
}

/**
 * Level-B link of a non-standard route (PET-only, CT, or the app's MR route if Level A fails): SUVRStd ≈ slope ·
 * SUVRroute + intercept, fitted per tracer and ROI against the GAAIN SUVRStd values.
 */
export interface RouteCalibration {
  route: Route;
  tracer: Tracer;
  level: "A" | "B";
  /** Per ROI; missing = identity (Level A). */
  toStandard: Partial<Record<RoiName, CtrEquation>>;
  source: string;
}

export type Route = "mr" | "ct" | "pet";

export interface CentaurRoiResult {
  roi: RoiName;
  suvr: number;
  /** SUVR mapped to the standard method (identity for Level A). */
  suvrStd: number;
  ctr: number;
}

export interface CentaurResult {
  tracer: Tracer;
  route: Route;
  level: "A" | "B" | null;
  reference: number;
  rois: CentaurRoiResult[];
  /** Cut-point id → CTR at or above the cut-point; absent when the ROI's CTR is unknown. */
  flags: Record<string, boolean>;
}

export function centaurFromMeans(means: RoiMean[], tracer: Tracer, route: Route, calibration?: RouteCalibration): CentaurResult {
  const ref = means.find((m) => m.name === "Reference")?.mean ?? NaN;
  const eqs = STANDARD_EQUATIONS[tracer] ?? {};
  const rois: CentaurRoiResult[] = [];
  for (const m of means) {
    if (m.name === "Reference") continue;
    const roi = m.name;
    const suvr = m.mean / ref;
    const link = calibration?.toStandard[roi];
    const suvrStd = link ? link.slope * suvr + link.intercept : suvr;
    rois.push({ roi, suvr, suvrStd, ctr: ctrFromSuvr(suvrStd, eqs[roi]) });
  }
  const flags: Record<string, boolean> = {};
  for (const c of CUT_POINTS) {
    const r = rois.find((x) => x.roi === c.roi);
    if (r && Number.isFinite(r.ctr)) flags[c.id] = r.ctr >= c.ctr;
  }
  const level = route === "mr" ? (calibration?.level ?? "A") : (calibration?.level ?? null);
  return { tracer, route, level, reference: ref, rois, flags };
}
