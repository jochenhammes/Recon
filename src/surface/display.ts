/**
 * What the surface view draws: per-vertex colours (projected values over a sulcal-depth grey, with the same window,
 * colour table and transparency rules as the slice views) and the display offset of the inflated hemispheres.
 */
import { type ColorLut, lutTable } from "../viewer/volume";
import type { CortexSurfaceAsset, Hemisphere, SurfaceName } from "./mesh";

export interface SurfaceColorOptions {
  window: [number, number];
  lut: ColorLut;
  /** 0..1 over the grey surface. */
  opacity: number;
  /** Values with |v| < threshold (symmetric) or v < threshold become transparent; 0 = off. */
  threshold?: number;
  symmetric?: boolean;
}

/** Grey of the bare surface: dark in sulci, light on gyri (sulcal depth in mm, positive = sulcus). */
export function curvatureGrey(depth: number): number {
  return 0.56 - 0.16 * Math.tanh(depth / 1.5);
}

/**
 * RGB (0–255) per vertex. NaN, values below the threshold and – except for diverging tables – values at or below
 * the window minimum stay grey, as an upper layer in the slice views.
 */
export function surfaceColors(h: Pick<Hemisphere, "depth">, values: Float32Array | null, o: SurfaceColorOptions): Uint8Array {
  const n = h.depth.length;
  const out = new Uint8Array(3 * n);
  const table = lutTable(o.lut);
  const [lo, hi] = o.window;
  const range = Math.max(hi - lo, 1e-12);
  const alpha = Math.min(1, Math.max(0, o.opacity));
  const thr = o.threshold ?? 0;
  const keepBelowWindow = o.lut === "diverging";
  for (let v = 0; v < n; v++) {
    const g = 255 * curvatureGrey(h.depth[v]);
    let r = g, gg = g, b = g;
    const x = values ? values[v] : NaN;
    if (x === x && !(thr > 0 && (o.symmetric ? Math.abs(x) < thr : x < thr)) && (keepBelowWindow || x > lo)) {
      let t = (x - lo) / range;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const c = Math.round(t * 255) * 3;
      r += (table[c] - r) * alpha;
      gg += (table[c + 1] - gg) * alpha;
      b += (table[c + 2] - b) * alpha;
    }
    out[3 * v] = Math.round(r);
    out[3 * v + 1] = Math.round(gg);
    out[3 * v + 2] = Math.round(b);
  }
  return out;
}

/** Gap (mm) between the inflated hemispheres. */
const INFLATED_GAP = 6;

/**
 * x offset per hemisphere for display: the inflated surfaces overlap at the midline and are moved apart (left to
 * +x, right to −x in LPS); the other surfaces are shown in place.
 */
export function displayOffsets(asset: CortexSurfaceAsset, surface: SurfaceName): number[] {
  return asset.hemispheres.map((h) => {
    if (surface !== "inflated") return 0;
    const p = h.surfaces.inflated;
    let mn = Infinity, mx = -Infinity;
    for (let v = 0; v < p.length; v += 3) {
      mn = Math.min(mn, p[v]);
      mx = Math.max(mx, p[v]);
    }
    return h.name === "left" ? INFLATED_GAP / 2 - mn : -INFLATED_GAP / 2 - mx;
  });
}
