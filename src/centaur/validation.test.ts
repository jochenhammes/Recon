import { describe, expect, it } from "vitest";
import { blandAltman, cohenKappa, iccAgreement, levelA, levelB, linearFit, parseCsv } from "./validation";

describe("CenTauR validation statistics", () => {
  it("linear fit and Level A/B criteria", () => {
    const x = [0, 10, 20, 50, 100];
    const f = linearFit(x, x.map((v) => 1.01 * v + 1));
    expect(f.n).toBe(5);
    expect(f.slope).toBeCloseTo(1.01, 9);
    expect(f.intercept).toBeCloseTo(1, 9);
    expect(f.r2).toBeCloseTo(1, 9);
    expect(levelA(f).pass).toBe(true);
    expect(levelA({ ...f, slope: 1.03 })).toEqual({ pass: false, slope: false, intercept: true, r2: true });
    expect(levelA({ ...f, intercept: -2.5 }).pass).toBe(false);
    expect(levelB({ ...f, r2: 0.71 })).toBe(true);
    expect(levelB({ ...f, r2: 0.7 })).toBe(false);
    // Non-finite pairs are skipped.
    expect(linearFit([1, 2, NaN, 3], [2, 4, 5, 6]).slope).toBeCloseTo(2, 9);
  });

  it("Bland-Altman", () => {
    const ba = blandAltman([1, 2, 3, 4], [0, 1, 2, 3]);
    expect(ba.bias).toBe(1);
    expect(ba.sd).toBe(0);
    const ba2 = blandAltman([2, 4], [0, 0]);
    expect(ba2.bias).toBe(3);
    expect(ba2.sd).toBeCloseTo(Math.SQRT2, 9);
    expect(ba2.upper).toBeCloseTo(3 + 1.96 * Math.SQRT2, 9);
  });

  it("ICC(A,1): 1 for identity, lower for a constant offset, matches a textbook value", () => {
    const a = [1, 2, 3, 4, 5];
    expect(iccAgreement(a, a)).toBeCloseTo(1, 9);
    expect(iccAgreement(a, a.map((v) => v + 1))).toBeLessThan(0.9);
    // McGraw & Wong-type example computed by hand: ICC(A,1) = (MSR − MSE)/(MSR + MSE + 2(MSC − MSE)/n)
    // a = [9,6,8,7,10], b = [10,6,7,8,9] → MSR 4.5, MSC 0, MSE 0.5 → (4.0)/(5.0 + 2(−0.5)/5) = 0.8333…
    expect(iccAgreement([9, 6, 8, 7, 10], [10, 6, 7, 8, 9])).toBeCloseTo(4 / 4.8, 6);
  });

  it("Cohen's kappa", () => {
    expect(cohenKappa([true, false, true, false], [true, false, true, false])).toBe(1);
    // po = 0.5, pe = 0.5 → 0
    expect(cohenKappa([true, true, false, false], [true, false, true, false])).toBe(0);
  });

  it("parses the GAAIN result CSV layout", () => {
    const r = parseCsv("SubjectID,Tracer,Universal_SUVR\r\n1,MK6240,0.87\r\n10,MK6240,2.23\r\n");
    expect(r).toEqual([
      { SubjectID: "1", Tracer: "MK6240", Universal_SUVR: "0.87" },
      { SubjectID: "10", Tracer: "MK6240", Universal_SUVR: "2.23" },
    ]);
  });
});
