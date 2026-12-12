/**
 * Body contour of a reconstructed SPECT volume for uniform attenuation correction (Chang).
 * Volume layout: slice-major, `nz` slices of `n × n` voxels (index = (z·n + y)·n + x).
 */

export interface ContourOptions {
  /** Threshold in % of a robust maximum (99.5th percentile of the smoothed volume). */
  thresholdPct: number;
  /** "threshold": filled outline of the largest component; "ellipse": ellipse with the same moments per slice. */
  mode: "threshold" | "ellipse";
}

/** Separable binomial smoothing [1 4 6 4 1]/16 (σ ≈ 1 voxel) in x, y and z. */
export function smoothVolume(data: Float32Array, n: number, nz: number): Float32Array {
  const k = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
  let src = data;
  const strides = [1, n, n * n];
  const sizes = [n, n, nz];
  for (let axis = 0; axis < 3; axis++) {
    const out = new Float32Array(src.length);
    const st = strides[axis], len = sizes[axis];
    for (let i = 0; i < src.length; i++) {
      const pos = Math.floor(i / st) % len;
      let s = 0, w = 0;
      for (let d = -2; d <= 2; d++) {
        const p = pos + d;
        if (p < 0 || p >= len) continue;
        s += k[d + 2] * src[i + d * st];
        w += k[d + 2];
      }
      out[i] = s / w;
    }
    src = out;
  }
  return src;
}

/** p-th percentile (0–100) of the positive values. */
export function positivePercentile(data: Float32Array, p: number): number {
  const pos = data.filter((v) => v > 0);
  if (!pos.length) return 0;
  pos.sort();
  return pos[Math.min(pos.length - 1, Math.floor((p / 100) * (pos.length - 1)))];
}

/** Largest 8-connected component of a binary slice, with holes filled (background = 4-connected to the border). */
export function largestFilled(bin: Uint8Array, n: number): Uint8Array {
  const lab = new Int32Array(n * n);
  const stack = new Int32Array(n * n);
  let best = 0, bestSize = 0, id = 0;
  for (let s = 0; s < bin.length; s++) {
    if (!bin[s] || lab[s]) continue;
    id++;
    let top = 0, size = 0;
    stack[top++] = s;
    lab[s] = id;
    while (top) {
      const p = stack[--top];
      size++;
      const x = p % n, y = (p - x) / n;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if ((dx || dy) && xx >= 0 && yy >= 0 && xx < n && yy < n) {
            const q = yy * n + xx;
            if (bin[q] && !lab[q]) {
              lab[q] = id;
              stack[top++] = q;
            }
          }
        }
    }
    if (size > bestSize) {
      bestSize = size;
      best = id;
    }
  }
  const out = new Uint8Array(n * n);
  if (!best) return out;
  // Background reachable from the border; everything else belongs to the body (holes filled).
  const bg = new Uint8Array(n * n);
  let top = 0;
  for (let i = 0; i < n; i++)
    for (const p of [i, (n - 1) * n + i, i * n, i * n + n - 1])
      if (lab[p] !== best && !bg[p]) {
        bg[p] = 1;
        stack[top++] = p;
      }
  while (top) {
    const p = stack[--top];
    const x = p % n, y = (p - x) / n;
    for (const [xx, yy] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
      const q = yy * n + xx;
      if (!bg[q] && lab[q] !== best) {
        bg[q] = 1;
        stack[top++] = q;
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = bg[i] ? 0 : 1;
  return out;
}

/** Filled ellipse with the same area centre and second moments as the slice mask. */
export function momentEllipse(mask: Uint8Array, n: number): Uint8Array {
  let m = 0, sx = 0, sy = 0;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      m++;
      sx += i % n;
      sy += Math.floor(i / n);
    }
  const out = new Uint8Array(n * n);
  if (m < 3) return out;
  const cx = sx / m, cy = sy / m;
  let cxx = 0, cyy = 0, cxy = 0;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      const dx = (i % n) - cx, dy = Math.floor(i / n) - cy;
      cxx += dx * dx;
      cyy += dy * dy;
      cxy += dx * dy;
    }
  cxx /= m;
  cyy /= m;
  cxy /= m;
  // A uniform filled ellipse with semi-axis a has variance a²/4 along that axis. The +1/12 voxel² is the
  // discretisation variance of one voxel.
  const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
  const a = 2 * Math.sqrt(Math.max(1e-6, l1 - 1 / 12)), b = 2 * Math.sqrt(Math.max(1e-6, l2 - 1 / 12));
  const theta = Math.abs(cxy) < 1e-12 && cxx >= cyy ? 0 : Math.atan2(l1 - cxx, cxy);
  const c = Math.cos(theta), s = Math.sin(theta);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = x - cx, dy = y - cy;
      const u = dx * c + dy * s, v = -dx * s + dy * c;
      if ((u * u) / (a * a) + (v * v) / (b * b) <= 1) out[y * n + x] = 1;
    }
  return out;
}

/** Binary 2D opening with a disk of radius `r` voxels: removes thin spikes (streaks) attached to the outline. */
export function openDisk(bin: Uint8Array, n: number, r: number): Uint8Array {
  const offs: [number, number][] = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + 0.5) offs.push([dx, dy]);
  const pass = (src: Uint8Array, erode: boolean) => {
    const out = new Uint8Array(n * n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        let v = erode ? 1 : 0;
        for (const [dx, dy] of offs) {
          const xx = x + dx, yy = y + dy;
          const s = xx >= 0 && yy >= 0 && xx < n && yy < n ? src[yy * n + xx] : 0;
          if (erode ? !s : s) {
            v = erode ? 0 : 1;
            break;
          }
        }
        out[y * n + x] = v;
      }
    return out;
  };
  return pass(pass(bin, true), false);
}

/** Body mask (1 = inside) on the reconstruction grid; slices with less than 5 % of the largest area stay empty. */
export function bodyContour(data: Float32Array, n: number, nz: number, opts: ContourOptions): Uint8Array {
  // Two binomial passes (σ ≈ 1.4 voxels): enough to suppress noise and streaks for the outline.
  const smooth = smoothVolume(smoothVolume(data, n, nz), n, nz);
  const ref = positivePercentile(smooth, 99.5);
  const thr = (opts.thresholdPct / 100) * ref;
  const mask = new Uint8Array(n * n * nz);
  const areas = new Int32Array(nz);
  const plane = n * n;
  for (let z = 0; z < nz; z++) {
    const bin = new Uint8Array(plane);
    for (let i = 0; i < plane; i++) bin[i] = ref > 0 && smooth[z * plane + i] >= thr ? 1 : 0;
    let slice = largestFilled(openDisk(bin, n, 2), n);
    if (opts.mode === "ellipse") slice = momentEllipse(slice, n);
    mask.set(slice, z * plane);
    let a = 0;
    for (const v of slice) a += v;
    areas[z] = a;
  }
  const maxArea = Math.max(0, ...areas);
  for (let z = 0; z < nz; z++) if (areas[z] < 0.05 * maxArea) mask.fill(0, z * plane, (z + 1) * plane);
  return mask;
}
