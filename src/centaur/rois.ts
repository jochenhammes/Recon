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
 * The file names in the GAAIN archive are matched loosely (case-insensitive key words), because the 2.0 archive was not
 * yet inspected (CENTAUR-PLAN Phase 0). Tighten once the real names are known.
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
  source: string;
}

export class RoiError extends Error {}

/** ROI from a file name; null for unrelated files. Order matters: "meta"/"mesial" before the universal mask. */
export function roiNameFromFile(fileName: string): MaskName | null {
  const base = (fileName.split("/").pop() ?? "").toLowerCase();
  if (!/\.nii(\.gz)?$/.test(base) || base.startsWith("._")) return null;
  if (/cerebgry|cereb.*gr[ae]y|inf.*cereb|cereb.*inf|reference|_ref[._]/.test(base)) return "Reference";
  if (/mesial|medial.?temp/.test(base)) return "MesialTemporal";
  if (/meta/.test(base)) return "MetaTemporal";
  if (/temporo.?parietal|(^|[_-])tp([_.-])/.test(base)) return "Temporoparietal";
  if (/frontal/.test(base)) return "Frontal";
  if (/universal|^centaur\.nii|^centaur_\d?mm\.nii|^voi_centaur/.test(base)) return "Universal";
  return null;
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

/** Loads the CenTauR ROIs from the GAAIN ZIP and/or single NIfTI masks. A later file replaces an earlier one. */
export async function loadRois(files: { name: string; bytes: Uint8Array<ArrayBuffer> }[]): Promise<CentaurRois> {
  const found = new Map<MaskName, { file: string; read: () => Promise<Uint8Array<ArrayBuffer>> }>();
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const buf = f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer;
      for (const e of listZip(buf)) {
        if (e.name.includes("__MACOSX")) continue;
        const name = roiNameFromFile(e.name);
        if (name) found.set(name, { file: e.name, read: e.read });
      }
    } else {
      const name = roiNameFromFile(f.name);
      if (name) found.set(name, { file: f.name, read: async () => f.bytes });
    }
  }
  if (!found.size) throw new RoiError(t("Keine CenTauR-ROIs gefunden (erwartet: CenTauR-ZIP von GAAIN oder NIfTI-Masken)."));
  if (!found.has("Reference")) throw new RoiError(t("Die Referenzmaske (Kleinhirnrinde unten) fehlt."));
  const volumes: Partial<Record<MaskName, Volume3D>> = {};
  for (const [name, f] of found) volumes[name] = await niftiVolume(await f.read(), f.file);
  return { volumes, source: files.map((f) => f.name).join(", ") };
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
