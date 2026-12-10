/**
 * Normative model of cortical thickness (voxelwise in the template grid, and per region):
 *
 *   thickness = β0 + β1·a + β2·a² + β3·female + β4·[3 T]        a = (age − 50) / 10
 *   SD(a)     = max(γ0 + γ1·a, ½·s)                            (age-dependent spread, s = pooled residual SD)
 *
 * The SD model regresses the absolute residuals on age (E|r| = σ·√(2/π) for normal residuals). Fitting streams the
 * subjects twice (means, then residuals) and only keeps per-voxel sums, so hundreds of subjects fit in little
 * memory. Missing values (NaN: no cortex near the voxel in that subject) are left out per voxel.
 */
export type Sex = "m" | "f";

export interface Covariates {
  age: number;
  sex: Sex;
  /** Field strength in tesla (1.5 or 3). */
  fieldT: number;
}

export const AGE_CENTER = 50;
export const AGE_SCALE = 10;
export const P = 5;
/** Minimum number of controls with a value at a voxel for a defined norm. */
export const MIN_N = 20;

export const ageTerm = (age: number) => (age - AGE_CENTER) / AGE_SCALE;

/** Design row [1, a, a², female, 3 T]. */
export function design(c: Covariates): number[] {
  const a = ageTerm(c.age);
  return [1, a, a * a, c.sex === "f" ? 1 : 0, c.fieldT >= 2 ? 1 : 0];
}

/** Solves the symmetric 5×5 system (packed upper triangle) with a tiny ridge; returns false if singular. */
function solve5(A: Float64Array, ao: number, b: Float64Array, bo: number, out: Float64Array): boolean {
  const M = new Float64Array(P * P);
  for (let i = 0, t = 0; i < P; i++)
    for (let j = i; j < P; j++, t++) {
      M[i * P + j] = A[ao + t];
      M[j * P + i] = A[ao + t];
    }
  for (let i = 0; i < P; i++) M[i * P + i] += 1e-9 * (1 + M[i * P + i]);
  const x = new Float64Array(P);
  for (let i = 0; i < P; i++) x[i] = b[bo + i];
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < P; c++) {
    let p = c;
    for (let r = c + 1; r < P; r++) if (Math.abs(M[r * P + c]) > Math.abs(M[p * P + c])) p = r;
    if (Math.abs(M[p * P + c]) < 1e-12) return false;
    if (p !== c) {
      for (let k = 0; k < P; k++) [M[c * P + k], M[p * P + k]] = [M[p * P + k], M[c * P + k]];
      [x[c], x[p]] = [x[p], x[c]];
    }
    for (let r = c + 1; r < P; r++) {
      const f = M[r * P + c] / M[c * P + c];
      for (let k = c; k < P; k++) M[r * P + k] -= f * M[c * P + k];
      x[r] -= f * x[c];
    }
  }
  for (let c = P - 1; c >= 0; c--) {
    let s = x[c];
    for (let k = c + 1; k < P; k++) s -= M[c * P + k] * out[k];
    out[c] = s / M[c * P + c];
  }
  return true;
}

const TRI = (P * (P + 1)) / 2;

export interface FittedNorm {
  /** β per unit, P values each (NaN if fewer than MIN_N controls). */
  beta: Float32Array;
  /** γ0, γ1 per unit. */
  sdModel: Float32Array;
  /** Pooled residual SD per unit. */
  sdPooled: Float32Array;
  /** Number of controls with a value per unit. */
  n: Uint16Array;
}

/** Streaming least-squares fit of the normative model for `units` voxels or regions. */
export class NormFit {
  readonly units: number;
  private xtx: Float64Array;
  private xty: Float64Array;
  private n: Uint16Array;
  private beta: Float32Array | null = null;
  // pass 2: |r| on [1, a]; r² for the pooled SD
  private s2: Float64Array;

  constructor(units: number) {
    this.units = units;
    this.xtx = new Float64Array(units * TRI);
    this.xty = new Float64Array(units * P);
    this.n = new Uint16Array(units);
    this.s2 = new Float64Array(units * 6);
  }

  /** Pass 1: one control's values (NaN = missing). */
  addMeans(c: Covariates, y: ArrayLike<number>): void {
    const x = design(c);
    const xx = new Float64Array(TRI);
    for (let i = 0, t = 0; i < P; i++) for (let j = i; j < P; j++, t++) xx[t] = x[i] * x[j];
    for (let u = 0; u < this.units; u++) {
      const v = y[u];
      if (!Number.isFinite(v)) continue;
      const o = u * TRI;
      for (let t = 0; t < TRI; t++) this.xtx[o + t] += xx[t];
      const q = u * P;
      for (let i = 0; i < P; i++) this.xty[q + i] += x[i] * v;
      this.n[u]++;
    }
  }

  /** Solves the means (call after pass 1). */
  solveMeans(): Float32Array {
    const beta = new Float32Array(this.units * P).fill(NaN);
    const b = new Float64Array(P);
    for (let u = 0; u < this.units; u++) {
      if (this.n[u] < MIN_N) continue;
      if (!solve5(this.xtx, u * TRI, this.xty, u * P, b)) continue;
      for (let i = 0; i < P; i++) beta[u * P + i] = b[i];
    }
    this.beta = beta;
    return beta;
  }

  /** Pass 2: the same control again (after solveMeans). */
  addResiduals(c: Covariates, y: ArrayLike<number>): void {
    if (!this.beta) throw new Error("solveMeans() first");
    const x = design(c);
    const a = x[1];
    for (let u = 0; u < this.units; u++) {
      const v = y[u];
      const b0 = this.beta[u * P];
      if (!Number.isFinite(v) || Number.isNaN(b0)) continue;
      let pred = 0;
      for (let i = 0; i < P; i++) pred += x[i] * this.beta[u * P + i];
      const r = v - pred;
      const ar = Math.abs(r);
      const o = u * 6;
      this.s2[o] += 1;
      this.s2[o + 1] += a;
      this.s2[o + 2] += a * a;
      this.s2[o + 3] += ar;
      this.s2[o + 4] += a * ar;
      this.s2[o + 5] += r * r;
    }
  }

  finish(): FittedNorm {
    if (!this.beta) throw new Error("solveMeans() first");
    const sdModel = new Float32Array(this.units * 2).fill(NaN);
    const sdPooled = new Float32Array(this.units).fill(NaN);
    const k = Math.sqrt(Math.PI / 2);
    for (let u = 0; u < this.units; u++) {
      const o = u * 6;
      const n = this.s2[o];
      if (n < MIN_N) continue;
      const dfc = Math.sqrt(n / Math.max(1, n - P));
      sdPooled[u] = Math.sqrt(this.s2[o + 5] / Math.max(1, n - P));
      const sa = this.s2[o + 1], saa = this.s2[o + 2], sr = this.s2[o + 3], sar = this.s2[o + 4];
      const det = n * saa - sa * sa;
      let g0: number, g1: number;
      if (Math.abs(det) > 1e-9) {
        g1 = (n * sar - sa * sr) / det;
        g0 = (sr - g1 * sa) / n;
      } else {
        g1 = 0;
        g0 = sr / n;
      }
      sdModel[u * 2] = g0 * k * dfc;
      sdModel[u * 2 + 1] = g1 * k * dfc;
    }
    return { beta: this.beta, sdModel, sdPooled, n: this.n };
  }
}

/** Expected thickness and SD for one control profile; NaN where the norm is undefined. */
export function predictNorm(m: FittedNorm, c: Covariates): { mean: Float32Array; sd: Float32Array } {
  const units = m.sdPooled.length;
  const x = design(c);
  const mean = new Float32Array(units).fill(NaN);
  const sd = new Float32Array(units).fill(NaN);
  for (let u = 0; u < units; u++) {
    if (Number.isNaN(m.beta[u * P]) || Number.isNaN(m.sdPooled[u])) continue;
    let s = 0;
    for (let i = 0; i < P; i++) s += x[i] * m.beta[u * P + i];
    mean[u] = s;
    sd[u] = Math.max(m.sdModel[u * 2] + m.sdModel[u * 2 + 1] * x[1], 0.5 * m.sdPooled[u]);
  }
  return { mean, sd };
}
