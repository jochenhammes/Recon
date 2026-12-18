/**
 * Standard space of a NIfTI loaded from disk, recognized from the file itself: BIDS/TemplateFlow name, the exact
 * grid of a known template, or the NIfTI header code for MNI-152 coordinates. Datasets in patient space give
 * undefined.
 */

import type { VolumeGeometry } from "../core/geometry";
import type { NiftiSourceInfo } from "../dataset/types";

/** Grid of a known template: dimensions, voxel size and the RAS position of the lowest voxel centre per axis. */
interface TemplateGrid {
  space: string;
  dims: [number, number, number];
  spacing: number;
  rasMin: [number, number, number];
}

/** Grids of the bundled templates and atlases (src/brain/catalog.ts); x may be stored in either direction. */
export const TEMPLATE_GRIDS: readonly TemplateGrid[] = [
  { space: "MNI152NLin2009cAsym", dims: [193, 229, 193], spacing: 1, rasMin: [-96, -132, -78] },
  { space: "MNI152NLin2009cAsym", dims: [97, 115, 97], spacing: 2, rasMin: [-96.5, -132.5, -78.5] },
  { space: "MNI152 (SPM)", dims: [91, 109, 91], spacing: 2, rasMin: [-90, -126, -72] },
  { space: "MNI152 (SPM)", dims: [157, 189, 156], spacing: 1, rasMin: [-78, -112, -70] },
  { space: "MNI152 (SPM)", dims: [109, 125, 99], spacing: 2, rasMin: [-108, -142, -80] },
];

/** NIfTI xform code for MNI-152 coordinates (NIFTI_XFORM_MNI_152). */
const XFORM_MNI_152 = 4;

/** Words that mark a standard (template) space in a BIDS `space-`/`tpl-` entity; e.g. `space-T1w` is native. */
const STANDARD_WORD = /mni|icbm|colin|talairach/i;

/** Space named in the file name: BIDS `space-X`/`tpl-X`, or a TemplateFlow file name that starts with the template. */
export function spaceFromFileName(fileName: string): string | undefined {
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.nii(\.gz)?$/i, "");
  const entity = /(?:^|[_.-])(?:space|tpl)-([A-Za-z0-9]+)/.exec(base)?.[1];
  if (entity) return STANDARD_WORD.test(entity) ? entity : undefined;
  const lead = /^(MNI152[A-Za-z0-9]*|MNI305|MNIColin27)(?=[_.-]|$)/.exec(base)?.[1];
  return lead && lead !== "MNI152" ? lead : undefined;
}

/** Space of a known template grid the dataset lies on exactly (axis-aligned, same voxel centres); else undefined. */
export function spaceFromGrid(geometry: VolumeGeometry, dims: [number, number, number]): string | undefined {
  for (let a = 0; a < 3; a++) if (Math.abs(geometry.axes[a][a]) < 0.9999) return undefined;
  // Lowest voxel centre per world axis, in RAS (the geometry is LPS: x and y negated).
  const rasMin = [0, 1, 2].map((a) => {
    const lps0 = geometry.origin[a];
    const lps1 = lps0 + geometry.axes[a][a] * geometry.spacing[a] * (dims[a] - 1);
    const ras = a < 2 ? [-lps0, -lps1] : [lps0, lps1];
    return Math.min(ras[0], ras[1]);
  });
  const grid = TEMPLATE_GRIDS.find(
    (g) =>
      g.dims.every((n, a) => n === dims[a]) &&
      geometry.spacing.every((s) => Math.abs(s - g.spacing) < 1e-3) &&
      g.rasMin.every((v, a) => Math.abs(v - rasMin[a]) < 0.05),
  );
  return grid?.space;
}

/** xform code that decides the geometry: sform if set, else qform (as readNiftiGeometry). */
export function niftiXformCode(nifti: NiftiSourceInfo): number {
  const view = new DataView(nifti.headerBytes.buffer, nifti.headerBytes.byteOffset, nifti.headerBytes.byteLength);
  if (view.byteLength < 256) return 0;
  const sform = view.getInt16(254, nifti.littleEndian);
  return sform > 0 ? sform : view.getInt16(252, nifti.littleEndian);
}

/**
 * Standard space of a loaded NIfTI: the file name is the most specific hint, then the exact grid of a known
 * template, then the header code for MNI-152 coordinates ("MNI152", variant unknown); undefined = patient space.
 */
export function detectNiftiSpace(fileName: string, nifti: NiftiSourceInfo, geometry: VolumeGeometry, dims: [number, number, number]): string | undefined {
  return spaceFromFileName(fileName) ?? spaceFromGrid(geometry, dims) ?? (niftiXformCode(nifti) === XFORM_MNI_152 ? "MNI152" : undefined);
}
