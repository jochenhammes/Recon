import { listZip } from "../core/unzip";
import type { Volume3D } from "../viewer/volume";
import { decompressGzip, parseNifti1 } from "../viewer/volumeLoader";
import { maskMean } from "../centiloid/vois";

import { t, tk } from "../i18n";
/**
 * CenTauR ROIs (Villemagne et al. 2023; Leuzy et al. 2026 CTR scale, GAAIN): five cortical target ROIs and the
 * inferior cerebellar grey matter as reference. Not distributed with the app (GAAIN terms of use): the user loads
 * CenTauR_Pipelines_ROIs*.zip or the NIfTI masks.
 *
 * GAAIN archive CenTauR_Pipelines_ROIs 2.0 (Mayo Clinic): ROIs/CenTauR (original, SPM space), ROIs/CenTauR_to_MCALT
 * (MCALT_*.nii, used by SPM12_Centaur.m), ROIs/CenTauR_to_MNI_nLin (MNI152 2009c asym). Reference:
 * voi_CerebGry_tau_2mm.nii. Masks are binary (the standard method pulls them with nearest neighbour and tests == 1).
 */
export const ROI_NAMES = ["Universal", "MetaTemporal", "MesialTemporal", "Temporoparietal", "Frontal"] as const;
export type RoiName = (typeof ROI_NAMES)[number];
export type MaskName = RoiName | "Reference";

export const ROI_LABELS: Record<MaskName, string> = {
  Universal: tk("Universal (CenTauR)"),
  MetaTemporal: tk("Meta Temporal"),
  MesialTemporal: tk("Mesial Temporal"),
  Temporoparietal: tk("Temporoparietal"),
  Frontal: tk("Frontal"),
  Reference: tk("Referenz: Kleinhirnrinde unten"),
};

export interface CentaurRois {
  volumes: Partial<Record<MaskName, Volume3D>>;
  /** Template space of the masks (see `roiSpaceFromPath`). */
  space?: RoiSpace;
  source: string;
}

export class RoiError extends Error {}

/** ROI from a file name; null for unrelated files. Order matters: "meta"/"mesial"/"tp"/"frontal" before the universal mask. */
export function roiNameFromFile(fileName: string): MaskName | null {
  const base = (fileName.split("/").pop() ?? "").toLowerCase();
  if (!/\.nii(\.gz)?$/.test(base) || base.startsWith("._")) return null;
  if (/cerebgry|cereb.*gr[ae]y|inf.*cereb|cereb.*inf/.test(base)) return "Reference";
  if (!/centaur/.test(base)) return null;
  if (/mesial/.test(base)) return "MesialTemporal";
  if (/meta/.test(base)) return "MetaTemporal";
  if (/temporo.?parietal|(^|[_-])tp_/.test(base)) return "Temporoparietal";
  if (/frontal/.test(base)) return "Frontal";
  return "Universal";
}

/**
 * Template space of an ROI set, from the folder or file name of the GAAIN archive (CenTauR_Pipelines_ROIs 2.0):
 * - "mni2009c": CenTauR_to_MNI_nLin (deformed onto mni_icbm152_t1_tal_nlin_asym_09c with SPM12 – the app's template);
 * - "mcalt": CenTauR_to_MCALT (used by the standard method SPM12_Centaur.m);
 * - "spm": the original ROIs (SPM8/SPM12 MNI variant).
 */
export type RoiSpace = "mni2009c" | "mcalt" | "spm";

export function roiSpaceFromPath(path: string): RoiSpace {
  const p = path.toLowerCase();
  if (/mni.?nlin|nlin.?asym|2009c|09c/.test(p)) return "mni2009c";
  if (/mcalt/.test(p)) return "mcalt";
  return "spm";
}

async function niftiVolume(bytes: Uint8Array<ArrayBuffer>, fileName: string): Promise<Volume3D> {
  let buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) buffer = await decompressGzip(buffer);
  try {
    return parseNifti1(buffer).volume;
  } catch (e) {
    throw new RoiError(`${fileName}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Order in which ROI sets are preferred: the app's template space first. */
export const SPACE_PREFERENCE: RoiSpace[] = ["mni2009c", "spm", "mcalt"];

/**
 * Loads the CenTauR ROIs from the GAAIN ZIP and/or single NIfTI masks. When several sets (spaces) are present, the
 * first complete set (with reference) in `preference` order is used. Within one set a later file replaces an earlier one.
 */
export async function loadRois(files: { name: string; bytes: Uint8Array<ArrayBuffer> }[], preference: RoiSpace[] = SPACE_PREFERENCE): Promise<CentaurRois> {
  type Entry = { file: string; read: () => Promise<Uint8Array<ArrayBuffer>> };
  const sets = new Map<RoiSpace, Map<MaskName, Entry>>();
  const add = (path: string, read: Entry["read"]) => {
    const name = roiNameFromFile(path);
    if (!name) return;
    const space = roiSpaceFromPath(path);
    if (!sets.has(space)) sets.set(space, new Map());
    sets.get(space)!.set(name, { file: path, read });
  };
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const buf = f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer;
      for (const e of listZip(buf)) if (!e.name.includes("__MACOSX")) add(e.name, e.read);
    } else add(f.name, async () => f.bytes);
  }
  if (!sets.size) throw new RoiError(t("Keine CenTauR-ROIs gefunden (erwartet: CenTauR-ZIP von GAAIN oder NIfTI-Masken)."));
  const space = preference.find((s) => sets.get(s)?.has("Reference"));
  if (!space) throw new RoiError(t("Die Referenzmaske (Kleinhirnrinde unten) fehlt."));
  const volumes: Partial<Record<MaskName, Volume3D>> = {};
  for (const [name, f] of sets.get(space)!) volumes[name] = await niftiVolume(await f.read(), f.file);
  return { volumes, space, source: files.map((f) => f.name).join(", ") };
}

export interface RoiMean {
  name: MaskName;
  mean: number;
  voxels: number;
  volumeMl: number;
}

/**
 * Mean of `target` (in MNI space) in every loaded ROI. `parenchyma` (optional, on the target grid, > 0.5 = inside)
 * cuts the target ROIs to tissue (CENTAUR-PLAN Phase 1, variant "ROI ∩ GM+WM"); the reference mask is never cut.
 */
export function roiMeans(target: Volume3D, rois: CentaurRois, parenchyma?: Float32Array): RoiMean[] {
  const out: RoiMean[] = [];
  for (const name of [...ROI_NAMES, "Reference"] as MaskName[]) {
    const mask = rois.volumes[name];
    if (!mask) continue;
    out.push({ name, ...maskMean(target, mask, name === "Reference" ? undefined : parenchyma) });
  }
  return out;
}
