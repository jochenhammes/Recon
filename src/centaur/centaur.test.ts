import { describe, expect, it } from "vitest";
import { mrCalibration, petCalibration } from "./calibrations";
import { CUT_POINTS, MR_VALIDATION, STANDARD_EQUATIONS, TRACERS, biologicalStage, centaurFromMeans, ctrFromSuvr, tauGroup, tracerFromName } from "./centaur";
import { ROI_NAMES, type RoiMean } from "./rois";

const mean = (name: RoiMean["name"], m: number): RoiMean => ({ name, mean: m, voxels: 1, volumeMl: 1 });

describe("CenTauR scale (Moscoso Rial et al. 2026)", () => {
  it("Table 1 is complete for 5 tracers × 5 ROIs", () => {
    for (const t of TRACERS) for (const r of ROI_NAMES) expect(STANDARD_EQUATIONS[t]?.[r], `${t} ${r}`).toBeDefined();
    expect(STANDARD_EQUATIONS.FTP!.MetaTemporal).toEqual({ slope: 101.61, intercept: -122.2 });
    expect(STANDARD_EQUATIONS.MK6240!.Frontal).toEqual({ slope: 56.46, intercept: -48.88 });
    expect(STANDARD_EQUATIONS.GTP1!.MesialTemporal).toEqual({ slope: 145.54, intercept: -165.87 });
  });

  it("reproduces the paper's worked Level-B example (§ 3.2.1, ADNI FTP Meta Temporal)", () => {
    // SUVRStd = 1.147 · x − 0.110 → CTR = 116.55 · x − 133.38
    const ftp = STANDARD_EQUATIONS.FTP!.MetaTemporal!;
    for (const x of [1, 1.5, 2]) expect(ctrFromSuvr(1.147 * x - 0.11, ftp)).toBeCloseTo(116.55 * x - 133.38, 1);
    expect(ctrFromSuvr(1.5, undefined)).toBeNaN();
  });

  it("cut-points of Table 2", () => {
    expect(CUT_POINTS.map((c) => [c.roi, c.ctr])).toEqual([
      ["MetaTemporal", 17.9],
      ["MesialTemporal", 39.0],
      ["Temporoparietal", 25.5],
      ["Temporoparietal", 62.8],
      ["Universal", 16.1],
      ["Universal", 68.7],
    ]);
  });

  it("biological stage and TRAILBLAZER tau group", () => {
    expect(biologicalStage(10, 10)).toBe("A+T2-");
    expect(biologicalStage(39, 10)).toBe("A+T2MTL+");
    expect(biologicalStage(20, 25.5)).toBe("A+T2MOD+");
    expect(biologicalStage(80, 62.8)).toBe("A+T2HIGH+");
    expect(biologicalStage(NaN, 10)).toBeNull();
    expect(tauGroup(16)).toBe("low");
    expect(tauGroup(16.1)).toBe("medium");
    expect(tauGroup(68.7)).toBe("medium");
    expect(tauGroup(70)).toBe("high");
  });

  it("SUVR per ROI, Level-B link and flags", () => {
    const ftp = STANDARD_EQUATIONS.FTP!;
    // Meta Temporal SUVR 1.4 → 101.61·1.4 − 122.2 = 20.05 CTR (positive).
    const means = [mean("Reference", 2), mean("MetaTemporal", 2.8), mean("Temporoparietal", 2.4), mean("MesialTemporal", 2.6), mean("Universal", 2.5)];
    const a = centaurFromMeans(means, "FTP", "mr");
    // FTP on the MR route needs its Level-B link; without it the result has no level.
    expect(a.level).toBeNull();
    expect(centaurFromMeans(means, "MK6240", "mr").level).toBe("A");
    expect(centaurFromMeans(means, "PI2620", "mr").level).toBeNull();
    expect(centaurFromMeans(means, "FTP", "mr", mrCalibration("FTP")).level).toBe("B");
    // PET-only: calibrated tracers Level B without range; PI-2620 (own template, no link) with ± 10 %.
    expect(centaurFromMeans(means, "MK6240", "pet", petCalibration("MK6240"))).toMatchObject({ level: "B", uncertainty: undefined });
    expect(centaurFromMeans(means, "PI2620", "pet", petCalibration("PI2620"))).toMatchObject({ level: null, uncertainty: 0.1 });
    expect(centaurFromMeans(means, "PI2620", "mr").uncertainty).toBe(0.03);
    expect(MR_VALIDATION.PI2620).toMatchObject({ status: "unvalidated", released: true });
    expect(TRACERS.filter((t) => MR_VALIDATION[t].released)).toEqual(["FTP", "MK6240", "PI2620"]);
    expect(a.reference).toBe(2);
    const meta = a.rois.find((r) => r.roi === "MetaTemporal")!;
    expect(meta.suvr).toBeCloseTo(1.4, 9);
    expect(meta.ctr).toBeCloseTo(101.61 * 1.4 - 122.2, 9);
    expect(a.flags.positivity).toBe(true);
    // TP SUVR 1.2 → −0.5 CTR, mesial 1.3 → 19.2 CTR → A+T2−; Universal 1.25 → 6.35 → low.
    expect(a.stage).toBe("A+T2-");
    expect(a.tauGroup).toBe("low");

    const b = centaurFromMeans(means, "FTP", "pet", {
      route: "pet",
      tracer: "FTP",
      level: "B",
      toStandard: { Temporoparietal: { slope: 2, intercept: -0.9 } },
      source: "test",
    });
    expect(b.level).toBe("B");
    const tp = b.rois.find((r) => r.roi === "Temporoparietal")!;
    expect(tp.suvrStd).toBeCloseTo(1.5, 9);
    expect(tp.ctr).toBeCloseTo(ftp.Temporoparietal!.slope * 1.5 + ftp.Temporoparietal!.intercept, 9);
    // 99.84 · 1.5 − 119.27 = 30.5 CTR ≥ 25.5
    expect(b.stage).toBe("A+T2MOD+");
    // An uncalibrated non-MR route has no level.
    expect(centaurFromMeans(means, "FTP", "ct").level).toBeNull();
  });

  it("unvalidated tracers: CTR range for SUVR ± 3 % and borderline cut-points", () => {
    // PI-2620 Meta Temporal: 97.25 · SUVR − 108.68; SUVR 1.30 → 17.75 CTR, ± 3 % → 13.96 … 21.54 → straddles 17.9.
    const means = [mean("Reference", 1), mean("MetaTemporal", 1.3), mean("Temporoparietal", 1.0), mean("MesialTemporal", 1.0), mean("Universal", 1.0)];
    const r = centaurFromMeans(means, "PI2620", "mr");
    expect(r.uncertainty).toBe(0.03);
    const meta = r.rois.find((x) => x.roi === "MetaTemporal")!;
    expect(meta.ctrRange![0]).toBeCloseTo(97.25 * 1.3 * 0.97 - 108.68, 9);
    expect(meta.ctrRange![1]).toBeCloseTo(97.25 * 1.3 * 1.03 - 108.68, 9);
    expect(r.flags.positivity).toBe(false);
    expect(r.borderline.positivity).toBe(true);
    expect(r.borderline["tp-high"]).toBe(false);
    // Validated tracers carry no uncertainty.
    const m = centaurFromMeans(means, "MK6240", "mr");
    expect(m.uncertainty).toBeUndefined();
    expect(m.rois[0].ctrRange).toBeUndefined();
    expect(m.borderline).toEqual({});
  });

  it("recognises the tracer in header and file names", () => {
    expect(tracerFromName("Flortaucipir F18")).toBe("FTP");
    expect(tracerFromName("AD01_T0_FTP")).toBe("FTP");
    expect(tracerFromName("sftp_export")).toBeNull();
    expect(tracerFromName("31_T0_MK6240")).toBe("MK6240");
    expect(tracerFromName("PI-2620")).toBe("PI2620");
  });
});
