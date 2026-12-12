import { describe, expect, it } from "vitest";
import type { VolumeGeometry } from "../core/geometry";
import type { NiftiAll } from "../viewer/volumeLoader";
import { centaurPetTemplate } from "./petRoute";

const geometry: VolumeGeometry = { origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], spacing: [2, 2, 2] };
const nifti = (volumes: number[][], description = ""): NiftiAll => ({
  dims: [2, 1, 1, 1, volumes.length].slice(0, volumes.length > 1 ? 5 : 3),
  data: Float32Array.from(volumes.flat()),
  geometry,
  intentCode: 0,
  description,
});

describe("centaurPetTemplate", () => {
  it("takes a 3D file as the mean and reads the tracer from the file name", () => {
    const tpl = centaurPetTemplate(nifti([[1, 2]]), "CenTauR_MK6240_mean.nii.gz");
    expect([...tpl.volume.data]).toEqual([1, 2]);
    expect(tpl.tracer).toBe("MK6240");
  });

  it("weights the negative and positive means of a 4D file by the group sizes in the description", () => {
    const tpl = centaurPetTemplate(nifti([[1, 1], [3, 5]], "CenTauR MK6240 mean SUVR neg/pos n=15/35 (GAAIN-derived)"), "tpl.nii.gz");
    expect(tpl.volume.data[0]).toBeCloseTo((15 * 1 + 35 * 3) / 50, 6);
    expect(tpl.volume.data[1]).toBeCloseTo((15 * 1 + 35 * 5) / 50, 6);
    expect(tpl.tracer).toBe("MK6240");
  });

  it("uses equal weights without group sizes and rejects more than two volumes", () => {
    expect([...centaurPetTemplate(nifti([[1, 1], [3, 5]]), "x.nii").volume.data]).toEqual([2, 3]);
    expect(() => centaurPetTemplate(nifti([[1, 1], [2, 2], [3, 3]]), "x.nii")).toThrow();
  });
});
