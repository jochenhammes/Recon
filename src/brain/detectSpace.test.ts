import { describe, expect, it } from "vitest";
import { geometryFromNiftiSform } from "../core/geometry";
import type { NiftiSourceInfo } from "../dataset/types";
import { detectNiftiSpace, spaceFromFileName, spaceFromGrid } from "./detectSpace";

function header(sform: number, qform = 0): NiftiSourceInfo {
  const bytes = new Uint8Array(352);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, 348, true);
  view.setInt16(252, qform, true);
  view.setInt16(254, sform, true);
  return { headerBytes: bytes, littleEndian: true, datatype: 16, sclSlope: 1, sclInter: 0 };
}

describe("spaceFromFileName", () => {
  it("reads BIDS and TemplateFlow names", () => {
    expect(spaceFromFileName("sub-01_space-MNI152NLin2009cAsym_desc-preproc_T1w.nii.gz")).toBe("MNI152NLin2009cAsym");
    expect(spaceFromFileName("tpl-MNI152NLin6Asym_res-02_T1w.nii.gz")).toBe("MNI152NLin6Asym");
    expect(spaceFromFileName("/data/MNI152NLin2009cAsym_res-01_label-GM_probseg.nii.gz")).toBe("MNI152NLin2009cAsym");
    expect(spaceFromFileName("sub-01_space-IXI549Space_pet.nii")).toBeUndefined();
  });
  it("ignores native spaces and plain names", () => {
    expect(spaceFromFileName("sub-01_space-T1w_pet.nii.gz")).toBeUndefined();
    expect(spaceFromFileName("patient_fdg.nii.gz")).toBeUndefined();
    expect(spaceFromFileName("MNI152_T1_1mm.nii.gz")).toBeUndefined();
  });
});

describe("spaceFromGrid", () => {
  it("recognizes the 2009c 1-mm grid", () => {
    const g = geometryFromNiftiSform([1, 0, 0, -96, 0, 1, 0, -132, 0, 0, 1, -78]);
    expect(spaceFromGrid(g, [193, 229, 193])).toBe("MNI152NLin2009cAsym");
  });
  it("recognizes the SPM grid stored with x in either direction", () => {
    expect(spaceFromGrid(geometryFromNiftiSform([-2, 0, 0, 90, 0, 2, 0, -126, 0, 0, 2, -72]), [91, 109, 91])).toBe("MNI152 (SPM)");
    expect(spaceFromGrid(geometryFromNiftiSform([2, 0, 0, -90, 0, 2, 0, -126, 0, 0, 2, -72]), [91, 109, 91])).toBe("MNI152 (SPM)");
  });
  it("rejects shifted, oblique or other grids", () => {
    expect(spaceFromGrid(geometryFromNiftiSform([1, 0, 0, -95, 0, 1, 0, -132, 0, 0, 1, -78]), [193, 229, 193])).toBeUndefined();
    expect(spaceFromGrid(geometryFromNiftiSform([0.996, 0.087, 0, -96, -0.087, 0.996, 0, -132, 0, 0, 1, -78]), [193, 229, 193])).toBeUndefined();
    expect(spaceFromGrid(geometryFromNiftiSform([1, 0, 0, -96, 0, 1, 0, -132, 0, 0, 1, -78]), [192, 229, 193])).toBeUndefined();
  });
});

describe("detectNiftiSpace", () => {
  const patient = geometryFromNiftiSform([0.98, 0, 0, -120, 0, 0.98, 0, -100, 0, 0, 3, -50]);
  it("falls back to the MNI-152 header code", () => {
    expect(detectNiftiSpace("pet_norm.nii", header(4), patient, [128, 128, 47])).toBe("MNI152");
    expect(detectNiftiSpace("pet_norm.nii", header(0, 4), patient, [128, 128, 47])).toBe("MNI152");
  });
  it("keeps patient data in patient space", () => {
    expect(detectNiftiSpace("pet.nii", header(1, 1), patient, [128, 128, 47])).toBeUndefined();
    expect(detectNiftiSpace("pet.nii", header(1, 4), patient, [128, 128, 47])).toBeUndefined();
  });
  it("prefers the file name over grid and header", () => {
    const g = geometryFromNiftiSform([2, 0, 0, -90, 0, 2, 0, -126, 0, 0, 2, -72]);
    expect(detectNiftiSpace("x_space-MNI152NLin6Asym_pet.nii", header(4), g, [91, 109, 91])).toBe("MNI152NLin6Asym");
    expect(detectNiftiSpace("wpet.nii", header(2), g, [91, 109, 91])).toBe("MNI152 (SPM)");
  });
});
