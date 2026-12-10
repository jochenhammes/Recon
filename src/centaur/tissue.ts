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
