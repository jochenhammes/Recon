import { describe, expect, it } from "vitest";
import type { RegionStat } from "../atlas/atlas";
import type { ThicknessNormModel } from "./normMaps";
import { covariatesFromDicom, modelFieldT, thicknessTable, zMap } from "./report";

const ds = (tags: Record<string, string>) => ({ string: (t: string) => tags[t] });

describe("covariatesFromDicom", () => {
  it("reads PatientAge, sex and field strength", () => {
    expect(covariatesFromDicom(ds({ x00101010: "067Y", x00100040: "F", x00180087: "3" }))).toEqual({ age: 67, sex: "f", fieldT: 3 });
    expect(covariatesFromDicom(ds({ x00101010: "018M", x00100040: "M", x00180087: "15000" }))).toEqual({ age: 1.5, sex: "m", fieldT: 1.5 });
  });
  it("falls back to birth and study date and drops implausible values", () => {
    const c = covariatesFromDicom(ds({ x00100030: "19500615", x00080020: "20200615", x00100040: "O" }));
    expect(c.age).toBeCloseTo(70, 1);
    expect(c.sex).toBeUndefined();
    expect(covariatesFromDicom(ds({ x00101010: "000Y" })).age).toBeUndefined();
  });
  it("maps the scanner to the model's field strengths", () => {
    expect(modelFieldT(1.5)).toBe(1.5);
    expect(modelFieldT(3)).toBe(3);
    expect(modelFieldT(7)).toBe(3);
    expect(modelFieldT(1)).toBe(1.5);
  });
});

describe("thicknessTable", () => {
  const region = (index: number, name: string, mean: number): RegionStat => ({ index, name, voxels: 100, volumeMl: 10, mean, median: mean, sd: 0.1, variance: 0.01, min: 0, max: 5 });
  const s = { regions: [region(2005, "ctx-rh-cuneus", 1.8), region(1005, "ctx-lh-cuneus", 2.0)], left: 2.0, right: 1.8, global: 1.9 };
  const unit = (b0: number, sd: number, n = 100) => ({ beta: [b0, -0.1, 0, 0, 0], sdModel: [sd, 0], sdPooled: sd, n });
  const model = {
    model: { ageCenter: 50, ageScale: 10, minN: 20, recommendedMinCortexFrequency: 0.8 },
    summary: { global: unit(2.2, 0.1), left: unit(2.2, 0.1), right: unit(2.2, 0.1) },
    regions: [{ label: 1005, name: "ctx-lh-cuneus", ...unit(2.0, 0.2) }, { label: 2005, name: "ctx-rh-cuneus", ...unit(2.0, 0.2, 5) }],
  } as unknown as ThicknessNormModel;
  const names = { global: "global", left: "links", right: "rechts" };

  it("adds expectation and z at the patient's age", () => {
    const t = thicknessTable(s, model, { age: 70, sex: "m", fieldT: 1.5 }, names);
    expect(t.rows.map((r) => r.label)).toEqual([1005, 2005]);
    // expected at 70 y: 2.0 − 0.1 · 2 = 1.8; z = (2.0 − 1.8) / 0.2 = 1
    expect(t.rows[0].expected).toBeCloseTo(1.8);
    expect(t.rows[0].z).toBeCloseTo(1);
    // too few controls for the right cuneus: no norm
    expect(t.rows[1].z).toBeUndefined();
    expect(t.summary[0].z).toBeCloseTo((1.9 - 2.0) / 0.1);
    expect(t.summary[1].volumeMl).toBe(10);
  });
  it("works without a model", () => {
    const t = thicknessTable(s, null, null, names);
    expect(t.rows.every((r) => r.z === undefined)).toBe(true);
    expect(t.summary[0].mean).toBe(1.9);
  });
});

describe("zMap", () => {
  it("is NaN where thickness, mean or SD is missing", () => {
    const z = zMap(Float32Array.of(2, NaN, 3, 2), Float32Array.of(2.5, 2, NaN, 2), Float32Array.of(0.5, 0.5, 0.5, 0));
    expect(z[0]).toBeCloseTo(-1);
    expect([z[1], z[2], z[3]].every(Number.isNaN)).toBe(true);
  });
  it("keeps only the subject's own cortex when a mask is given", () => {
    const z = zMap(Float32Array.of(2, 2, 2), Float32Array.of(2.5, 2.5, 2.5), Float32Array.of(0.5, 0.5, 0.5), Float32Array.of(1, 0.4, 0.5));
    expect(z[0]).toBeCloseTo(-1);
    expect(Number.isNaN(z[1])).toBe(true);
    expect(z[2]).toBeCloseTo(-1);
  });
});
