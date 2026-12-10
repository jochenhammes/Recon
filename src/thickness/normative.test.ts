import { describe, expect, it } from "vitest";
import { type Covariates, NormFit, predictNorm } from "./normative";

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("normative model", () => {
  it("recovers mean coefficients and an age-dependent SD", () => {
    const r = rng(7);
    const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    // unit 0: 2.6 − 0.08·a + 0.05 female − 0.1·3T, SD 0.1 + 0.02·a ; unit 1: missing in half of the subjects
    const truth = (c: Covariates) => {
      const a = (c.age - 50) / 10;
      return { mu: 2.6 - 0.08 * a + (c.sex === "f" ? 0.05 : 0) - (c.fieldT === 3 ? 0.1 : 0), sd: 0.1 + 0.02 * a };
    };
    const subjects: { c: Covariates; y: number[] }[] = [];
    for (let s = 0; s < 3000; s++) {
      const c: Covariates = { age: 20 + 66 * r(), sex: r() < 0.5 ? "f" : "m", fieldT: r() < 0.3 ? 3 : 1.5 };
      const t = truth(c);
      subjects.push({ c, y: [t.mu + t.sd * gauss(), s % 2 ? NaN : t.mu + t.sd * gauss(), 1] });
    }
    const fit = new NormFit(3);
    for (const s of subjects) fit.addMeans(s.c, s.y);
    fit.solveMeans();
    for (const s of subjects) fit.addResiduals(s.c, s.y);
    const m = fit.finish();
    expect(m.n[0]).toBe(3000);
    expect(m.n[1]).toBe(1500);
    expect(m.beta[0]).toBeCloseTo(2.6, 1);
    expect(m.beta[1]).toBeCloseTo(-0.08, 1);
    expect(m.beta[3]).toBeCloseTo(0.05, 1);
    expect(m.beta[4]).toBeCloseTo(-0.1, 1);
    const old = predictNorm(m, { age: 80, sex: "m", fieldT: 1.5 });
    const young = predictNorm(m, { age: 25, sex: "m", fieldT: 1.5 });
    expect(old.mean[0]).toBeCloseTo(2.6 - 0.24, 1);
    expect(old.sd[0]).toBeCloseTo(0.16, 1);
    expect(young.sd[0]).toBeCloseTo(0.05, 1);
    expect(young.sd[0]).toBeLessThan(old.sd[0]);
    // constant unit: zero residuals → SD floor of 0, mean 1
    expect(old.mean[2]).toBeCloseTo(1, 5);
  });

  it("leaves units with too few controls undefined", () => {
    const fit = new NormFit(1);
    for (let s = 0; s < 10; s++) fit.addMeans({ age: 30 + s, sex: "m", fieldT: 1.5 }, [2]);
    fit.solveMeans();
    const m = fit.finish();
    expect(Number.isNaN(predictNorm(m, { age: 40, sex: "m", fieldT: 1.5 }).mean[0])).toBe(true);
  });
});
