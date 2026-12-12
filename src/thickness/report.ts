/**
 * Patient profile from the DICOM header and the result table of the cortical-thickness card: regional thickness
 * with the expected value and z of the IXI normative model (if bundled).
 */
import type { ThicknessNormModel } from "./normMaps";
import { unitNorm } from "./normMaps";
import type { Covariates, Sex } from "./normative";
import type { ThicknessSummary } from "./regional";

/** Minimal view of a DICOM data set (dicom-parser). */
export interface DicomStrings {
  string(tag: string): string | undefined;
}

/** Age (years), sex and field strength (T) from the header; missing or implausible values are left out. */
export function covariatesFromDicom(ds: DicomStrings): Partial<Covariates> {
  const out: Partial<Covariates> = {};
  const as = ds.string("x00101010")?.trim(); // PatientAge, e.g. "067Y", "006M"
  const m = as && /^(\d{1,3})([YMWD])$/.exec(as);
  if (m) {
    const n = Number(m[1]);
    out.age = m[2] === "Y" ? n : m[2] === "M" ? n / 12 : m[2] === "W" ? n / 52.18 : n / 365.25;
  } else {
    const birth = parseDate(ds.string("x00100030")); // PatientBirthDate
    const study = parseDate(ds.string("x00080020") ?? ds.string("x00080022")); // StudyDate / AcquisitionDate
    if (birth && study && study > birth) out.age = (study.getTime() - birth.getTime()) / (365.25 * 24 * 3600 * 1000);
  }
  if (out.age !== undefined && !(out.age > 0 && out.age < 120)) delete out.age;
  const sex = ds.string("x00100040")?.trim().toUpperCase();
  if (sex === "F" || sex === "M") out.sex = sex.toLowerCase() as Sex;
  const b0 = parseFloat(ds.string("x00180087") ?? ""); // MagneticFieldStrength
  if (Number.isFinite(b0) && b0 > 0) out.fieldT = b0 > 100 ? b0 / 10000 : b0; // some vendors write gauss
  return out;
}

function parseDate(s: string | undefined): Date | null {
  const m = s && /^(\d{4})(\d{2})(\d{2})/.exec(s.trim());
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
}

/** Field strength of the normative model nearest to the scanner's (IXI: 1.5 T or 3 T). */
export const modelFieldT = (b0: number) => (b0 >= 2.25 ? 3 : 1.5);

export interface ThicknessRow {
  label: number;
  name: string;
  /** Mean thickness on the mid-cortical layer (mm). */
  mean: number;
  volumeMl: number;
  expected?: number;
  sd?: number;
  z?: number;
}

export interface ThicknessTable {
  rows: ThicknessRow[];
  /** Global and per-hemisphere values (same columns). */
  summary: ThicknessRow[];
}

/** Region rows (sorted by hemisphere, then name) with normative expectation and z where a model exists. */
export function thicknessTable(s: ThicknessSummary, model: ThicknessNormModel | null, c: Covariates | null, names: { global: string; left: string; right: string }): ThicknessTable {
  const withNorm = (row: ThicknessRow, u: Parameters<typeof unitNorm>[0] | undefined): ThicknessRow => {
    if (!u || !c || u.n < model!.model.minN) return row;
    const { mean, sd } = unitNorm(u, c);
    return { ...row, expected: mean, sd, z: sd > 0 ? (row.mean - mean) / sd : undefined };
  };
  const byLabel = new Map((model?.regions ?? []).map((r) => [r.label, r]));
  const rows = s.regions
    .map((r) => withNorm({ label: r.index, name: r.name, mean: r.mean, volumeMl: r.volumeMl }, byLabel.get(r.index)))
    .sort((a, b) => a.label - b.label);
  const vol = (lo: number, hi: number) => s.regions.filter((r) => r.index >= lo && r.index < hi).reduce((a, r) => a + r.volumeMl, 0);
  const summary = [
    withNorm({ label: 0, name: names.global, mean: s.global, volumeMl: vol(1000, 3000) }, model?.summary.global),
    withNorm({ label: 1, name: names.left, mean: s.left, volumeMl: vol(1000, 2000) }, model?.summary.left),
    withNorm({ label: 2, name: names.right, mean: s.right, volumeMl: vol(2000, 3000) }, model?.summary.right),
  ];
  return { rows, summary };
}

/** Share of cortex (trilinear mask) from which a voxel belongs to the subject's own cortical ribbon. */
export const OWN_CORTEX_MIN = 0.5;

/**
 * z = (thickness − mean) / SD voxelwise; NaN where any input is undefined. With `cortex` (the subject's own cortex
 * mask on the same grid, 0–1) only inside the subject's ribbon – the z-map then follows the individual cortex.
 */
export function zMap(thickness: Float32Array, mean: Float32Array, sd: Float32Array, cortex?: Float32Array): Float32Array {
  const z = new Float32Array(thickness.length).fill(NaN);
  for (let i = 0; i < z.length; i++) {
    const s = sd[i];
    if (cortex && !(cortex[i] >= OWN_CORTEX_MIN)) continue;
    if (s > 0 && Number.isFinite(thickness[i]) && Number.isFinite(mean[i])) z[i] = (thickness[i] - mean[i]) / s;
  }
  return z;
}

/** Short profile text for dataset names, e.g. "IXI, 67 J., w, 3 T". */
export function profileText(c: Covariates, female: string, male: string, years: string): string {
  return `IXI, ${Math.round(c.age)} ${years}, ${c.sex === "f" ? female : male}, ${c.fieldT.toLocaleString("de-DE")} T`;
}
