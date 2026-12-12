/**
 * First-order Chang attenuation correction (Chang 1978): for every voxel inside the body contour
 *   C = N / Σᵢ exp(−μ · Lᵢ),
 * where Lᵢ is the path length inside the contour from the voxel to the outside along direction i (N directions evenly
 * spread over 360°). Averaging over all directions needs no mapping of angles to detector positions.
 * Mask/volume layout: slice-major, `nz` slices of `n × n`.
 */

/** Correction factors (1 outside the mask). `pixelCm`: in-plane voxel size in cm; `mu` in cm⁻¹. */
export function changFactors(mask: Uint8Array, n: number, nz: number, pixelCm: number, mu: number, numDirections: number): Float32Array {
  const plane = n * n;
  const out = new Float32Array(plane * nz).fill(1);
  const N = Math.max(4, Math.round(numDirections));
  const step = 1;
  const cos = new Float64Array(N), sin = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N);
    sin[i] = Math.sin((2 * Math.PI * i) / N);
  }
  const stepAtt = Math.exp(-mu * step * pixelCm);
  for (let z = 0; z < nz; z++) {
    const m = mask.subarray(z * plane, (z + 1) * plane);
    // Bounding box: rays end once they leave it.
    let x0 = n, x1 = -1, y0 = n, y1 = -1;
    for (let i = 0; i < plane; i++)
      if (m[i]) {
        const x = i % n, y = (i - x) / n;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    if (x1 < 0) continue;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (!m[y * n + x]) continue;
        let sum = 0;
        for (let i = 0; i < N; i++) {
          // Transmission along the ray: segments of `step` voxels, sampled at their centres, attenuate while inside.
          let t = 1;
          let px = x + 0.5 * step * cos[i], py = y + 0.5 * step * sin[i];
          for (;;) {
            const ix = Math.round(px), iy = Math.round(py);
            if (ix < x0 || ix > x1 || iy < y0 || iy > y1) break;
            if (m[iy * n + ix]) t *= stepAtt;
            px += step * cos[i];
            py += step * sin[i];
          }
          sum += t;
        }
        out[z * plane + y * n + x] = N / sum;
      }
  }
  return out;
}
