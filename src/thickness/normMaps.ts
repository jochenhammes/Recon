/**
 * Normative cortical-thickness maps for one patient profile (age, sex, field strength) from the bundled IXI model
 * (public/normative/thickness-ixi, built by scripts/normative). The mean and SD maps lie on the MNI152 2009c 2 mm
 * grid; IMCALC computes z = (patient − mean) / SD from them.
 */
import type { VolumeGeometry } from "../core/geometry";
import { fetchNifti } from "../normalization/templates";
import { Volume3D } from "../viewer/volume";
import { type Covariates, design, P } from "./normative";

export const THICKNESS_NORM_BASE = `${import.meta.env.BASE_URL}normative/thickness-ixi/`;

interface UnitModel {
  beta: number[];
  sdModel: number[];
  sdPooled: number;
  n: number;
}

export interface ThicknessNormModel {
  name: string;
  subjects: number;
  ageRange: [number, number];
  sexCount: { f: number; m: number };
  siteCount: Record<string, number>;
  model: { ageCenter: number; ageScale: number; minN: number; recommendedMinCortexFrequency: number };
  maps: Record<"beta0" | "beta1" | "beta2" | "beta3" | "beta4" | "sdIntercept" | "sdSlope" | "sdPooled" | "n" | "cortexFrequency", string>;
  summary: { global: UnitModel; left: UnitModel; right: UnitModel };
  regions: (UnitModel & { label: number; name: string })[];
  attribution: string;
  license: string;
}

export interface ThicknessNorms {
  model: ThicknessNormModel;
  dims: [number, number, number];
  geometry: VolumeGeometry;
  beta: Float32Array[];
  sdIntercept: Float32Array;
  sdSlope: Float32Array;
  sdPooled: Float32Array;
  n: Float32Array;
  frequency: Float32Array;
}

/** Whether the app ships a normative model (the maps are built separately, see scripts/normative/README.md). */
export async function thicknessNormsAvailable(): Promise<boolean> {
  try {
    const r = await fetch(`${THICKNESS_NORM_BASE}model.json`, { method: "HEAD" });
    return r.ok;
  } catch {
    return false;
  }
}

export async function loadThicknessNorms(): Promise<ThicknessNorms> {
  const r = await fetch(`${THICKNESS_NORM_BASE}model.json`);
  if (!r.ok) throw new Error(`model.json (${r.status})`);
  const model = (await r.json()) as ThicknessNormModel;
  const keys = ["beta0", "beta1", "beta2", "beta3", "beta4", "sdIntercept", "sdSlope", "sdPooled", "n", "cortexFrequency"] as const;
  const vols = await Promise.all(keys.map((k) => fetchNifti(`${THICKNESS_NORM_BASE}${model.maps[k]}`)));
  const v0 = vols[0].volume;
  const d = (i: number) => vols[i].volume.data;
  return { model, dims: [v0.nx, v0.ny, v0.nz], geometry: v0.geometry, beta: [0, 1, 2, 3, 4].map(d), sdIntercept: d(5), sdSlope: d(6), sdPooled: d(7), n: d(8), frequency: d(9) };
}

/**
 * Expected thickness and SD for a profile. Voxels with fewer than `minN` controls or where fewer than `minFrequency`
 * of the controls had cortex are NaN (no z-value there). The z-map itself follows the patient's own ribbon (zMap with
 * the patient's cortex mask); `minFrequency` is only a low floor against misregistered ribbon parts.
 */
export function thicknessNormMaps(norms: ThicknessNorms, c: Covariates, minFrequency = norms.model.model.recommendedMinCortexFrequency): { mean: Float32Array; sd: Float32Array } {
  const x = design(c);
  const total = norms.n.length;
  const mean = new Float32Array(total).fill(NaN);
  const sd = new Float32Array(total).fill(NaN);
  for (let v = 0; v < total; v++) {
    if (norms.n[v] < norms.model.model.minN || norms.frequency[v] < minFrequency) continue;
    let m = 0;
    for (let i = 0; i < P; i++) m += x[i] * norms.beta[i][v];
    mean[v] = m;
    sd[v] = Math.max(norms.sdIntercept[v] + norms.sdSlope[v] * x[1], 0.5 * norms.sdPooled[v]);
  }
  return { mean, sd };
}

/** Same for one unit of model.json (global, hemisphere or region). */
export function unitNorm(u: UnitModel, c: Covariates): { mean: number; sd: number } {
  const x = design(c);
  let m = 0;
  for (let i = 0; i < P; i++) m += x[i] * u.beta[i];
  return { mean: m, sd: Math.max(u.sdModel[0] + u.sdModel[1] * x[1], 0.5 * u.sdPooled) };
}

/** Mean / SD maps as volumes on the template grid. */
export function normVolumes(norms: ThicknessNorms, c: Covariates): { mean: Volume3D; sd: Volume3D } {
  const { mean, sd } = thicknessNormMaps(norms, c);
  const [nx, ny, nz] = norms.dims;
  const sp = norms.geometry.spacing;
  const vol = (d: Float32Array) => new Volume3D(d, nz, ny, nx, [sp[2], sp[1], sp[0]], norms.geometry);
  return { mean: vol(mean), sd: vol(sd) };
}
