import { describe, expect, it } from "vitest";
import { CUT_POINTS, STANDARD_EQUATIONS, centaurFromMeans, ctrFromSuvr } from "./centaur";
import type { RoiMean } from "./rois";

const mean = (name: RoiMean["name"], m: number): RoiMean => ({ name, mean: m, voxels: 1, volumeMl: 1 });

describe("CenTauR scale", () => {
  it("linear SUVR → CTR, NaN without an equation", () => {
    expect(ctrFromSuvr(1.5, { slope: 100, intercept: -100 })).toBeCloseTo(50, 9);
    expect(ctrFromSuvr(1.5, undefined)).toBeNaN();
  });

  it("cut-points as in the plan (to be verified against the 2026 PDF)", () => {
    expect(CUT_POINTS.map((c) => [c.roi, c.ctr])).toEqual([
      ["MetaTemporal", 17.9],
      ["MesialTemporal", 39.0],
      ["Temporoparietal", 25.5],
      ["Temporoparietal", 62.8],
    ]);
  });

  it("SUVR per ROI, Level-B link and cut-point flags", () => {
    const means = [mean("Reference", 2), mean("MetaTemporal", 3), mean("Temporoparietal", 2.4)];
    const saved = STANDARD_EQUATIONS.FTP;
    // Test equation only, not the published one.
    STANDARD_EQUATIONS.FTP = { MetaTemporal: { slope: 100, intercept: -100 }, Temporoparietal: { slope: 100, intercept: -100 } };
    try {
      const a = centaurFromMeans(means, "FTP", "mr");
      expect(a.level).toBe("A");
      expect(a.reference).toBe(2);
      const meta = a.rois.find((r) => r.roi === "MetaTemporal")!;
      expect(meta.suvr).toBeCloseTo(1.5, 9);
      expect(meta.ctr).toBeCloseTo(50, 9);
      expect(a.flags).toEqual({ positivity: true, "tp-low": false, "tp-high": false });

      const b = centaurFromMeans(means, "FTP", "pet", {
        route: "pet",
        tracer: "FTP",
        level: "B",
        toStandard: { Temporoparietal: { slope: 2, intercept: -1 } },
        source: "test",
      });
      expect(b.level).toBe("B");
      const tp = b.rois.find((r) => r.roi === "Temporoparietal")!;
      expect(tp.suvrStd).toBeCloseTo(1.4, 9);
      expect(tp.ctr).toBeCloseTo(40, 9);
      expect(b.flags["tp-low"]).toBe(true);
      // Uncalibrated non-MR route has no level.
      expect(centaurFromMeans(means, "FTP", "ct").level).toBeNull();
    } finally {
      if (saved) STANDARD_EQUATIONS.FTP = saved;
      else delete STANDARD_EQUATIONS.FTP;
    }
  });

  it("no published coefficients yet: CTR stays NaN, no flags", () => {
    const r = centaurFromMeans([mean("Reference", 1), mean("MetaTemporal", 1.3)], "MK6240", "mr");
    expect(r.rois[0].suvr).toBeCloseTo(1.3, 9);
    expect(r.rois[0].ctr).toBeNaN();
    expect(r.flags).toEqual({});
  });
});
