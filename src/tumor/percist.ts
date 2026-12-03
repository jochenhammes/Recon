/**
 * PERCIST-like response category (Wahl et al., J Nucl Med 2009; O et al., J Nucl Med 2016), simplified and for
 * orientation only: the SULpeak of the hottest lesion at baseline and follow-up (it may be a different lesion), the
 * liver reference of each time point, and new lesions confirmed by the reader.
 */

import { tk } from "../i18n";

export type Sex = "M" | "F";

/** Lean body mass (kg) after Janmahasatian et al. 2005. */
export function leanBodyMass(weightKg: number, heightM: number, sex: Sex): number {
  const bmi = weightKg / (heightM * heightM);
  return sex === "M" ? (9270 * weightKg) / (6680 + 216 * bmi) : (9270 * weightKg) / (8780 + 244 * bmi);
}

/** Factor SUL = SUV(body weight) × factor; null if weight, height or sex are missing or implausible. */
export function sulFactor(p: { weightKg?: number; heightM?: number; sex?: string }): number | null {
  const { weightKg, heightM } = p;
  const sex = p.sex?.trim().toUpperCase();
  if (!weightKg || !heightM || weightKg < 10 || weightKg > 400 || heightM < 0.5 || heightM > 2.5) return null;
  if (sex !== "M" && sex !== "F") return null;
  return leanBodyMass(weightKg, heightM, sex) / weightKg;
}

export interface LiverRef {
  mean: number;
  sd: number;
}

export type PercistCategory = "CMR" | "PMR" | "SMD" | "PMD" | "NE";

export interface PercistInput {
  /** SULpeak (or SUVpeak) of the hottest lesion. */
  baseline: number;
  followup: number;
  /** Lesions still delineable at follow-up (tracked or new and confirmed). */
  followupLesions: number;
  newConfirmed: number;
  liverBaseline?: LiverRef;
  liverFollowup?: LiverRef;
}

export interface PercistResult {
  category: PercistCategory;
  changePct: number;
  changeAbs: number;
  /** Reasons and caveats (i18n keys, translated by the caller with t()). */
  notes: string[];
}

/** Measurability threshold of PERCIST: 1.5 × liver mean + 2 × SD. */
export const measurable = (l: LiverRef) => 1.5 * l.mean + 2 * l.sd;

export function percist(i: PercistInput): PercistResult {
  const changeAbs = i.followup - i.baseline;
  const changePct = i.baseline > 0 ? (changeAbs / i.baseline) * 100 : NaN;
  const notes: string[] = [];
  if (!Number.isFinite(i.baseline) || i.baseline <= 0) return { category: "NE", changePct, changeAbs, notes: [tk("Basis ohne messbare Läsion")] };
  if (i.liverBaseline && i.baseline < measurable(i.liverBaseline)) notes.push(tk("Basisläsion unter der PERCIST-Messbarkeitsschwelle (1,5 × Leber + 2 SD)"));
  if (i.newConfirmed > 0) return { category: "PMD", changePct, changeAbs, notes: [...notes, tk("bestätigte neue Läsion")] };
  const fu = Number.isFinite(i.followup) ? i.followup : 0;
  if (i.followupLesions === 0 && i.liverFollowup && fu <= i.liverFollowup.mean) return { category: "CMR", changePct, changeAbs, notes: [...notes, tk("keine abgrenzbare Läsion, Aufnahme ≤ Leber")] };
  if (changePct <= -30 && changeAbs <= -0.8) return { category: "PMR", changePct, changeAbs, notes };
  if (changePct >= 30 && changeAbs >= 0.8) return { category: "PMD", changePct, changeAbs, notes };
  return { category: "SMD", changePct, changeAbs, notes };
}
