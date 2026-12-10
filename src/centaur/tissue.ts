import type { TargetGrid } from "../resample/resample";
import { Volume3D } from "../viewer/volume";

/**
 * Subject tissue mask for "tissue sharpening" as in the CenTauR standard method (SUVR in ROI ∩ (c1 + c2 ≥ 0.5) of the
 * subject's own SPM12 segmentation). Here from the app's FastSurferVINN labels (aparc.DKTatlas+aseg): every brain label
 * counts as tissue (cortex, white matter, subcortical grey matter incl. hippocampus/amygdala, cerebellum, brain stem)
 * except background, the ventricles, CSF and the choroid plexus.
 */
export const NON_TISSUE_LABELS = new Set([0, 4, 5, 14, 15, 24, 31, 43, 44, 63]);

/** Binary tissue mask (1/0) on the conformed grid of the segmentation, as a volume in the subject's world. */
export function tissueFromLabels(labels: ArrayLike<number>, grid: TargetGrid): Volume3D {
  const data = new Float32Array(labels.length);
  for (let i = 0; i < labels.length; i++) data[i] = NON_TISSUE_LABELS.has(labels[i]) ? 0 : 1;
  const s = grid.geometry.spacing;
  return new Volume3D(data, grid.nz, grid.ny, grid.nx, [s[2], s[1], s[0]], grid.geometry);
}

/** White-matter-like labels (cerebral and cerebellar WM, WM hypointensities, brain stem, ventral DC). */
export const WM_LABELS = new Set([2, 41, 7, 46, 77, 16, 28, 60]);

/**
 * Tissue contrast for a segmentation-driven warp: 0 non-tissue, 0.5 grey matter, 1 white matter – the same scale as
 * `tissueContrastTemplate`, so that template and subject match without intensity model (bias field, MR contrast).
 */
export function tissueContrastFromLabels(labels: ArrayLike<number>, grid: TargetGrid): Volume3D {
  const data = new Float32Array(labels.length);
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    data[i] = NON_TISSUE_LABELS.has(l) ? 0 : WM_LABELS.has(l) ? 1 : 0.5;
  }
  const s = grid.geometry.spacing;
  return new Volume3D(data, grid.nz, grid.ny, grid.nx, [s[2], s[1], s[0]], grid.geometry);
}

/** 0.5 · p(GM) + 1 · p(WM) of the template's probability maps (same grid). */
export function tissueContrastTemplate(gm: ArrayLike<number>, wm: ArrayLike<number>): Float32Array {
  const out = new Float32Array(gm.length);
  for (let i = 0; i < gm.length; i++) out[i] = 0.5 * gm[i] + wm[i];
  return out;
}
