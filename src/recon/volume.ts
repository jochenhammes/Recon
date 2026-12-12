import type { RampFilterType } from "./fft";
import { reconstructSliceFBP } from "./fbp";
import { reconstructSliceOSEM } from "./osem";
import { getSliceSinogram, type Sinogram } from "./sinogram";

/** Uniform attenuation correction after Chang (first order), applied after the reconstruction. */
export interface ChangParams {
  method: "chang";
  /** Linear attenuation coefficient (cm⁻¹). */
  mu: number;
  /** Where μ came from: nuclide table (effective or narrow beam) or entered by hand. */
  muSource: "effective" | "narrow" | "manual";
  /** Nuclide the μ belongs to (e.g. "I-123"), if detected. */
  nuclide?: string;
  contour: "threshold" | "ellipse";
  /** Contour threshold in % of the robust maximum. */
  thresholdPct: number;
}

export type ReconParams = (
  | { algorithm: "fbp"; filterType: RampFilterType }
  | { algorithm: "osem"; numSubsets: number; numIterations: number }
) & { attenuation?: ChangParams };

/**
 * Reconstructs axial slices [zStart, zEnd) of the given sinogram, returning a flat
 * Float32Array of length (zEnd - zStart) * cols * cols, slice-major.
 */
export function reconstructSliceRange(
  sino: Sinogram,
  params: ReconParams,
  zStart: number,
  zEnd: number,
  onSliceDone?: (zIndexInRange: number) => void,
): Float32Array {
  const { cols, anglesDeg } = sino;
  const sliceSize = cols * cols;
  const out = new Float32Array((zEnd - zStart) * sliceSize);
  for (let z = zStart; z < zEnd; z++) {
    const sliceSinogram = getSliceSinogram(sino, z);
    const slice =
      params.algorithm === "fbp"
        ? reconstructSliceFBP(sliceSinogram, anglesDeg, cols, params.filterType)
        : reconstructSliceOSEM(sliceSinogram, anglesDeg, cols, params.numSubsets, params.numIterations);
    out.set(slice, (z - zStart) * sliceSize);
    onSliceDone?.(z - zStart);
  }
  return out;
}

/** Copy of a stack with the slice order reversed (slice = `sliceSize` contiguous values). */
export function reverseSlices(data: Float32Array, slices: number, sliceSize: number): Float32Array {
  const out = new Float32Array(data.length);
  for (let k = 0; k < slices; k++) out.set(data.subarray(k * sliceSize, (k + 1) * sliceSize), (slices - 1 - k) * sliceSize);
  return out;
}
