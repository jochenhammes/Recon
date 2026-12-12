import type { SpectProjectionSet } from "../dicom/types";
import type { ChangParams } from "./volume";

import { t } from "../i18n";

/**
 * Linear attenuation coefficients for uniform (Chang) attenuation correction.
 *
 * Narrow beam: water, total mass attenuation coefficient (NIST XCOM / X-ray mass attenuation tables,
 * Hubbell & Seltzer), log–log interpolated at the photopeak energy, ρ = 1 g/cm³.
 * Effective (broad beam): reduced values commonly used without scatter correction, because scattered photons in the
 * photopeak window make the apparent attenuation smaller; for I-123 the EANM/SNMMI guideline for dopaminergic
 * imaging (2020) gives μ = 0.10–0.12 cm⁻¹ without and 0.143 cm⁻¹ with scatter correction.
 */

/** Water μ/ρ (cm²/g) at photon energy (keV), NIST. */
const WATER: [number, number][] = [
  [50, 0.2269],
  [60, 0.2059],
  [80, 0.1837],
  [100, 0.1707],
  [150, 0.1505],
  [200, 0.137],
  [300, 0.1186],
  [400, 0.1061],
  [500, 0.09687],
];

/** Narrow-beam μ of water (cm⁻¹) at `keV` (log–log interpolation, clamped to 50–500 keV). */
export function waterMu(keV: number): number {
  const e = Math.min(500, Math.max(50, keV));
  for (let i = 1; i < WATER.length; i++) {
    const [e1, m1] = WATER[i - 1], [e2, m2] = WATER[i];
    if (e <= e2) {
      const f = Math.log(e / e1) / Math.log(e2 / e1);
      return Math.exp(Math.log(m1) + f * (Math.log(m2) - Math.log(m1)));
    }
  }
  return WATER[WATER.length - 1][1];
}

export interface SpectNuclide {
  id: string;
  /** Main photopeak (keV). */
  keV: number;
  /** Effective μ (cm⁻¹) for Chang correction without scatter correction (guideline / customary value). */
  effectiveMu: number;
}

export const SPECT_NUCLIDES: SpectNuclide[] = [
  { id: "Tc-99m", keV: 140.5, effectiveMu: 0.12 },
  { id: "I-123", keV: 159, effectiveMu: 0.11 },
  { id: "In-111", keV: 171, effectiveMu: 0.11 },
  { id: "Lu-177", keV: 208, effectiveMu: 0.11 },
  { id: "Tl-201", keV: 72, effectiveMu: 0.15 },
];

const PATTERNS: [RegExp, string][] = [
  [/\b99m?\s*-?\s*t(echnetium|c)\b|\btc\s*-?\s*99m?\b/i, "Tc-99m"],
  [/\b123\s*-?\s*i(odine)?\b|\bi\s*-?\s*123\b/i, "I-123"],
  [/\b111\s*-?\s*in(dium)?\b|\bin\s*-?\s*111\b/i, "In-111"],
  [/\b177\s*-?\s*lu(tetium)?\b|\blu\s*-?\s*177\b/i, "Lu-177"],
  [/\b201\s*-?\s*t(hallium|l)\b|\btl\s*-?\s*201\b/i, "Tl-201"],
];

/** Nuclide of a SPECT acquisition from the radionuclide code meaning, the energy window name or its centre. */
export function detectNuclide(meta: SpectProjectionSet["meta"]): SpectNuclide | undefined {
  for (const text of [meta.radionuclide, meta.energyWindowName]) {
    if (!text) continue;
    const clean = text.replace(/\^/g, " ");
    const hit = PATTERNS.find(([re]) => re.test(clean));
    if (hit) return SPECT_NUCLIDES.find((n) => n.id === hit[1]);
  }
  const kev = meta.energyWindowKeV;
  if (kev) {
    const near = SPECT_NUCLIDES.map((n) => ({ n, d: Math.abs(n.keV - kev) })).sort((a, b) => a.d - b.d)[0];
    if (near.d <= 6) return near.n;
  }
  return undefined;
}

/** μ (cm⁻¹) for a nuclide: effective (default, no scatter correction) or narrow beam (water). */
export function nuclideMu(n: SpectNuclide, kind: "effective" | "narrow"): number {
  return kind === "effective" ? n.effectiveMu : Math.round(waterMu(n.keV) * 1000) / 1000;
}

/** E.g. "Chang 1. Ordnung, μ = 0,110 cm⁻¹ (I-123, effektiv), Kontur Schwelle 15 %". */
export function describeAttenuation(a: ChangParams): string {
  const src = a.muSource === "manual" ? t("manuell") : a.muSource === "narrow" ? t("schmaler Strahl") : t("effektiv");
  const contour = a.contour === "ellipse" ? t("Ellipse, Schwelle {pct} %", { pct: a.thresholdPct }) : t("Schwelle {pct} %", { pct: a.thresholdPct });
  return t("Chang 1. Ordnung, μ = {mu} cm⁻¹ ({src}), Kontur {contour}", { mu: a.mu.toFixed(3), src: a.nuclide ? `${a.nuclide}, ${src}` : src, contour });
}
