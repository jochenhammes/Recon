import type { RoiMean, RoiName } from "./rois";

import { tk } from "../i18n";
/**
 * CenTauR scale (CTR; Moscoso Rial, Leuzy et al., Alzheimers Dement 2026;22:e71886): per tracer and ROI a linear
 * equation from the Joint Propagation Model, CTR = slope · SUVRStd + intercept. SUVRStd = standard method: PET → T1 rigid,
 * SPM12 unified segmentation with MCALT priors, CenTauR ROIs into T1 space, mean in ROI ∩ (c1 + c2 ≥ 0.5) divided by
 * the inferior cerebellar grey matter.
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

/** Standard scanning window (min p.i.), Table S1 of the paper's supplement. */
export const TRACER_WINDOWS: Record<Tracer, [number, number] | null> = {
  FTP: [80, 100],
  MK6240: [90, 110],
  PI2620: [45, 75],
  RO948: [70, 90],
  GTP1: [60, 90],
};

/**
 * Status of the app's MR route per tracer, from the GAAIN CenTauR reference data (CENTAUR-PLAN, Phase 1):
 * - "A": Level A against the standard method, CTR directly from the JPM equations;
 * - "B": Level-B link to SUVRStd needed (`mrCalibration`), then the JPM equations;
 * - "unvalidated": no reference data; JPM equations from the paper, the app's SUVR is assumed to match SUVRStd
 *   (unchecked). `released`: offered in the app.
 */
export type Validation = "A" | "B" | "unvalidated";

export const MR_VALIDATION: Record<Tracer, { status: Validation; released: boolean; note: string }> = {
  FTP: { status: "B", released: true, note: tk("Level B: Kalibrierung an den GAAIN-Referenzdaten (n = 100), Abweichung zur Standardmethode im Mittel 0 CTR.") },
  MK6240: { status: "A", released: true, note: tk("Level A: entspricht der Standardmethode (GAAIN-Referenzdaten, n = 50).") },
  PI2620: { status: "unvalidated", released: true, note: tk("Nicht validiert: keine Referenzdaten. Die CTR-Gleichungen stammen aus dem Paper, ob die Messung der App der Standardmethode entspricht, ist ungeprüft. Nur für Forschungszwecke.") },
  RO948: { status: "unvalidated", released: false, note: tk("Nicht validiert und nicht freigegeben.") },
  GTP1: { status: "unvalidated", released: false, note: tk("Nicht validiert und nicht freigegeben.") },
};

/** Tracer from a DICOM radiopharmaceutical name, if recognisable. */
export function tracerFromName(name: string | undefined): Tracer | null {
  if (!name) return null;
  const n = name.toLowerCase().replace(/[\s_]/g, "");
  if (/flortaucipir|av-?1451|tauvid/.test(n) || /(^|[^a-z])ftp([^a-z]|$)/i.test(name)) return "FTP";
  if (/mk-?6240|florquinitau/.test(n)) return "MK6240";
  if (/pi-?2620/.test(n)) return "PI2620";
  if (/ro-?948/.test(n)) return "RO948";
  if (/gtp-?1/.test(n)) return "GTP1";
  return null;
}

export interface CtrEquation {
  slope: number;
  intercept: number;
}

const eq = (slope: number, intercept: number): CtrEquation => ({ slope, intercept });

/**
 * Table 1 of Moscoso Rial, Leuzy et al., Alzheimers Dement 2026;22:e71886 (JPM): SUVRStd → CTR per tracer and ROI.
 * Copied from the PDF (page 7); checked against the paper's worked example (§ 3.2.1: ADNI FTP Meta Temporal
 * 1.147 · x − 0.110 → 116.55 · x − 133.38).
 */
export const STANDARD_EQUATIONS: Partial<Record<Tracer, Partial<Record<RoiName, CtrEquation>>>> = {
  FTP: { MetaTemporal: eq(101.61, -122.2), Universal: eq(103.91, -123.54), MesialTemporal: eq(118.26, -134.57), Temporoparietal: eq(99.84, -119.27), Frontal: eq(128.97, -146.64) },
  MK6240: { MetaTemporal: eq(42.47, -43.07), Universal: eq(44.39, -43.13), MesialTemporal: eq(47.31, -40.64), Temporoparietal: eq(42.11, -42.43), Frontal: eq(56.46, -48.88) },
  PI2620: { MetaTemporal: eq(97.25, -108.68), Universal: eq(98.9, -105.7), MesialTemporal: eq(115.87, -121.61), Temporoparietal: eq(94.09, -100.56), Frontal: eq(101.44, -99.73) },
  RO948: { MetaTemporal: eq(77.38, -91.19), Universal: eq(78.86, -92.49), MesialTemporal: eq(86.23, -91.88), Temporoparietal: eq(76.26, -90.38), Frontal: eq(107.87, -119.12) },
  GTP1: { MetaTemporal: eq(125.09, -147.33), Universal: eq(132.08, -149.97), MesialTemporal: eq(145.54, -165.87), Temporoparietal: eq(125.49, -144.13), Frontal: eq(150.99, -159.01) },
};

/** Table 2 of the 2026 paper: cut-points on the CTR scale. */
export interface CutPoint {
  id: string;
  roi: RoiName;
  ctr: number;
  label: string;
}

export const CUT_POINTS: CutPoint[] = [
  // § 4.1: Youden-optimal cut-point for the FDA-approved [18F]flortaucipir visual read.
  { id: "positivity", roi: "MetaTemporal", ctr: 17.9, label: tk("Positiv (entspricht visuell positivem Flortaucipir-Befund)") },
  // § 4.2: biological staging (Alzheimer's Association revised criteria), translated from the CenTauRz cut-points.
  { id: "mesial", roi: "MesialTemporal", ctr: 39.0, label: tk("Staging: Mesial Temporal") },
  { id: "tp-moderate", roi: "Temporoparietal", ctr: 25.5, label: tk("Staging: Temporoparietal mäßig") },
  { id: "tp-high", roi: "Temporoparietal", ctr: 62.8, label: tk("Staging: Temporoparietal hoch") },
  // § 4.3: TRAILBLAZER-ALZ tau groups (SUVR-MUBADA 1.10 / 1.46).
  { id: "tau-medium", roi: "Universal", ctr: 16.1, label: tk("Tau-Gruppe: mittel (ab)") },
  { id: "tau-high", roi: "Universal", ctr: 68.7, label: tk("Tau-Gruppe: hoch (über)") },
];

export function ctrFromSuvr(suvr: number, eq: CtrEquation | undefined): number {
  return eq ? eq.slope * suvr + eq.intercept : NaN;
}

/**
 * Biological stage (only meaningful for Aβ-positive individuals): the highest stage whose cut-point is reached.
 * The paper (§ 4.2, ref. 44) names the four stages and cut-points; ordering them by the temporoparietal level first is
 * our reading of the topographic system (neocortical spread implies a higher stage regardless of the mesial value).
 */
export type BiologicalStage = "A+T2-" | "A+T2MTL+" | "A+T2MOD+" | "A+T2HIGH+";

export function biologicalStage(mesialCtr: number, temporoparietalCtr: number): BiologicalStage | null {
  if (!Number.isFinite(mesialCtr) || !Number.isFinite(temporoparietalCtr)) return null;
  if (temporoparietalCtr >= 62.8) return "A+T2HIGH+";
  if (temporoparietalCtr >= 25.5) return "A+T2MOD+";
  if (mesialCtr >= 39.0) return "A+T2MTL+";
  return "A+T2-";
}

/** TRAILBLAZER-ALZ tau group from the Universal ROI (§ 4.3). */
export function tauGroup(universalCtr: number): "low" | "medium" | "high" | null {
  if (!Number.isFinite(universalCtr)) return null;
  return universalCtr < 16.1 ? "low" : universalCtr <= 68.7 ? "medium" : "high";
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
  /** Range of CTR for SUVR ± `uncertainty` (unvalidated tracers only). */
  ctrRange?: [number, number];
}

/**
 * Relative SUVR uncertainty assumed for tracers without reference data: the app's MR route was within 0–3 % of the
 * standard method's SUVR for MK-6240 and flortaucipir (slopes 0.98–1.03), so ± 3 % is the plausible size for others.
 */
export const UNVALIDATED_SUVR_UNCERTAINTY = 0.03;

/**
 * The same for the PET-only and CT routes without a Level-B link (tracers without reference data, own template): uncalibrated
 * PET-only SUVR deviated from the standard method by 3–5 % (median) and up to 8–14 % (90th percentile) for MK-6240 and
 * flortaucipir (cross-validation, CENTAUR-PLAN Phase 2), so ± 10 %.
 */
export const UNCALIBRATED_PET_SUVR_UNCERTAINTY = 0.1;

export interface CentaurResult {
  tracer: Tracer;
  route: Route;
  level: "A" | "B" | null;
  reference: number;
  rois: CentaurRoiResult[];
  /** Cut-point id → CTR at or above the cut-point; absent when the ROI's CTR is unknown. */
  flags: Record<string, boolean>;
  /** Relative SUVR uncertainty applied (unvalidated tracers), else undefined. */
  uncertainty?: number;
  /** Cut-point id → the flag flips within the uncertainty range ("grenzwertig"). */
  borderline: Record<string, boolean>;
  /** Stage or tau group could change within the uncertainty range. */
  stageBorderline: boolean;
  tauGroupBorderline: boolean;
  stage: BiologicalStage | null;
  tauGroup: "low" | "medium" | "high" | null;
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
  // Without reference data (and without a calibration) the SUVR is only assumed to match the standard method.
  // PET-only and CT without a link: ± 10 % (both deviated by up to ~10 % uncalibrated, Phase 1/2).
  const uncertainty = calibration ? undefined : route !== "mr" ? UNCALIBRATED_PET_SUVR_UNCERTAINTY : MR_VALIDATION[tracer].status === "unvalidated" ? UNVALIDATED_SUVR_UNCERTAINTY : undefined;
  if (uncertainty)
    for (const r of rois) {
      const a = ctrFromSuvr(r.suvrStd * (1 - uncertainty), eqs[r.roi]), b = ctrFromSuvr(r.suvrStd * (1 + uncertainty), eqs[r.roi]);
      r.ctrRange = [Math.min(a, b), Math.max(a, b)];
    }
  const flags: Record<string, boolean> = {};
  for (const c of CUT_POINTS) {
    const r = rois.find((x) => x.roi === c.roi);
    if (r && Number.isFinite(r.ctr)) flags[c.id] = r.ctr >= c.ctr;
  }
  // Level of the result: from the calibration used, else Level A only for a tracer validated as such on the MR route.
  const level = calibration?.level ?? (route === "mr" && MR_VALIDATION[tracer].status === "A" ? "A" : null);
  const ctr = (r: RoiName) => rois.find((x) => x.roi === r)?.ctr ?? NaN;
  const range = (r: RoiName): [number, number] => rois.find((x) => x.roi === r)?.ctrRange ?? [ctr(r), ctr(r)];
  const borderline: Record<string, boolean> = {};
  for (const c of CUT_POINTS) {
    const [lo, hi] = range(c.roi);
    if (uncertainty && Number.isFinite(lo) && Number.isFinite(hi)) borderline[c.id] = lo < c.ctr && hi >= c.ctr;
  }
  const flips = (ids: string[]) => ids.some((id) => borderline[id]);
  return {
    tracer,
    route,
    level,
    reference: ref,
    rois,
    flags,
    stage: biologicalStage(ctr("MesialTemporal"), ctr("Temporoparietal")),
    tauGroup: tauGroup(ctr("Universal")),
    uncertainty,
    borderline,
    stageBorderline: flips(["mesial", "tp-moderate", "tp-high"]),
    tauGroupBorderline: flips(["tau-medium", "tau-high"]),
  };
}
