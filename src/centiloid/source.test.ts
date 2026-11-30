import { describe, expect, it } from "vitest";
import { type CentiloidCandidate, centiloidSource, defaultAnatomy } from "./source";

const pet: CentiloidCandidate = { id: "p", dataset: {} };
const mni = (id: string, sourceId?: string): CentiloidCandidate => ({ id, dataset: { derivedFrom: { sourceId, normalization: "affine" } } });
const suvr: CentiloidCandidate = { id: "s", dataset: { derivedFrom: { label: "SUVR", sourceId: "p" } } };

describe("centiloidSource", () => {
  it("evaluates a PET that is already in MNI space directly", () => {
    expect(centiloidSource([pet, mni("m", "p")], "m")).toEqual({ kind: "standard", entryId: "m" });
  });
  it("uses the newest MNI copy of a patient-space PET", () => {
    expect(centiloidSource([pet, mni("m1", "p"), mni("x", "other"), mni("m2", "p")], "p")).toEqual({ kind: "copy", entryId: "m2" });
  });
  it("runs the pipeline when no standard-space version exists (derived maps do not count)", () => {
    expect(centiloidSource([pet, suvr, mni("x", "other")], "p")).toEqual({ kind: "pipeline", entryId: "p" });
  });
});

describe("defaultAnatomy", () => {
  it("prefers MRI, then a CT of the same acquisition, then any CT, else none", () => {
    expect(defaultAnatomy([{ id: "ct", kind: "CT", frame: "F" }, { id: "mr", kind: "MR" }], "F")).toBe("mr");
    expect(defaultAnatomy([{ id: "ct1", kind: "CT", frame: "X" }, { id: "ct2", kind: "CT", frame: "F" }], "F")).toBe("ct2");
    expect(defaultAnatomy([{ id: "ct1", kind: "CT", frame: "X" }], "F")).toBe("ct1");
    expect(defaultAnatomy([], "F")).toBeNull();
  });
});
