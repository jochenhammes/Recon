/**
 * Statistics for the CenTauR validation (CENTAUR-PLAN Phase 5): linear fit, GAAIN Level-A/B criteria (Moscoso Rial
 * et al. 2026 § 3.1/3.2), Bland-Altman, ICC and Cohen's κ. Pure functions, used by the validation runner and tests.
 */

export interface LinearFit {
  n: number;
  slope: number;
  intercept: number;
  r2: number;
}

/** Ordinary least squares y = slope · x + intercept (pairs with a non-finite value are skipped). */
export function linearFit(x: ArrayLike<number>, y: ArrayLike<number>): LinearFit {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i], b = y[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    n++;
    sx += a;
    sy += b;
    sxx += a * a;
    syy += b * b;
    sxy += a * b;
  }
  const cxx = sxx - (sx * sx) / n, cyy = syy - (sy * sy) / n, cxy = sxy - (sx * sy) / n;
  const slope = cxy / cxx;
  return { n, slope, intercept: (sy - slope * sx) / n, r2: (cxy * cxy) / (cxx * cyy) };
}

/**
 * Level A (in CTR units, own pipeline on x against the standard method on y – or the other way round as the paper
 * leaves open; we regress app on standard): slope 0.98–1.02, intercept within ±2 CTR, R² > 0.98.
 */
export function levelA(fit: LinearFit): { pass: boolean; slope: boolean; intercept: boolean; r2: boolean } {
  const slope = fit.slope >= 0.98 && fit.slope <= 1.02;
  const intercept = Math.abs(fit.intercept) <= 2;
  const r2 = fit.r2 > 0.98;
  return { pass: slope && intercept && r2, slope, intercept, r2 };
}

/** Level B: linear relation to SUVRStd with R² > 0.7 (n ≥ 50 with ≥ 15 per group is checked by the caller). */
export function levelB(fit: LinearFit): boolean {
  return fit.r2 > 0.7;
}

export interface BlandAltman {
  n: number;
  /** Mean of (a − b). */
  bias: number;
  sd: number;
  lower: number;
  upper: number;
}

export function blandAltman(a: ArrayLike<number>, b: ArrayLike<number>): BlandAltman {
  const d: number[] = [];
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && Number.isFinite(b[i])) d.push(a[i] - b[i]);
  const n = d.length;
  const bias = d.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(d.reduce((s, v) => s + (v - bias) ** 2, 0) / (n - 1));
  return { n, bias, sd, lower: bias - 1.96 * sd, upper: bias + 1.96 * sd };
}

/** ICC(A,1): two-way, absolute agreement, single measures (McGraw & Wong 1996), for two raters/methods. */
export function iccAgreement(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const rows: [number, number][] = [];
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && Number.isFinite(b[i])) rows.push([a[i], b[i]]);
  const n = rows.length, k = 2;
  const grand = rows.reduce((s, r) => s + r[0] + r[1], 0) / (n * k);
  const colMean = [0, 1].map((j) => rows.reduce((s, r) => s + r[j], 0) / n);
  let ssr = 0, ssc = 0, sst = 0;
  for (const r of rows) {
    ssr += k * (((r[0] + r[1]) / k - grand) ** 2);
    for (const v of r) sst += (v - grand) ** 2;
  }
  for (const m of colMean) ssc += n * (m - grand) ** 2;
  const sse = sst - ssr - ssc;
  const msr = ssr / (n - 1), msc = ssc / (k - 1), mse = sse / ((n - 1) * (k - 1));
  return (msr - mse) / (msr + (k - 1) * mse + (k * (msc - mse)) / n);
}

/** Cohen's κ for two categorical ratings of the same cases. */
export function cohenKappa<T>(a: readonly T[], b: readonly T[]): number {
  const n = a.length;
  const cats = [...new Set([...a, ...b])];
  let agree = 0;
  for (let i = 0; i < n; i++) if (a[i] === b[i]) agree++;
  const po = agree / n;
  let pe = 0;
  for (const c of cats) pe += (a.filter((x) => x === c).length / n) * (b.filter((x) => x === c).length / n);
  return pe === 1 ? 1 : (po - pe) / (1 - pe);
}

/** Parses a CSV with a header line (comma separated, no quoting) into records. */
export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((l) => {
    const cells = l.split(",");
    return Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? "").trim()]));
  });
}
