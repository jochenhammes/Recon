import { describe, expect, it } from "vitest";
import { buildNiftiFile } from "../export/niftiWriter";
import { buildZip } from "../export/zip";
import { Volume3D } from "../viewer/volume";
import { RoiError, loadRois, roiMeans, roiNameFromFile, roiSpaceFromPath } from "./rois";

const geometry = { origin: [-20, -20, -20] as [number, number, number], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [[number, number, number], [number, number, number], [number, number, number]], spacing: [2, 2, 2] as [number, number, number] };
const box = (f: (i: number, j: number, k: number) => number) => {
  const d = new Float32Array(20 * 20 * 20);
  for (let k = 0, o = 0; k < 20; k++) for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++, o++) d[o] = f(i, j, k);
  return new Volume3D(d, 20, 20, 20, [2, 2, 2], geometry);
};

describe("CenTauR ROIs", () => {
  it("recognizes ROI file names", () => {
    expect(roiNameFromFile("CenTauR_Pipelines_ROIs/CenTauR.nii")).toBe("Universal");
    expect(roiNameFromFile("Mesial_CenTauR.nii")).toBe("MesialTemporal");
    expect(roiNameFromFile("Meta_CenTauR.nii.gz")).toBe("MetaTemporal");
    expect(roiNameFromFile("TP_CenTauR.nii")).toBe("Temporoparietal");
    expect(roiNameFromFile("Frontal_CenTauR.nii")).toBe("Frontal");
    expect(roiNameFromFile("voi_CerebGry_tau_2mm.nii")).toBe("Reference");
    expect(roiNameFromFile("ROIs/CenTauR_to_MCALT/MCALT_CenTauR.nii")).toBe("Universal");
    expect(roiNameFromFile("MCALT_Mesial_CenTauR.nii")).toBe("MesialTemporal");
    expect(roiNameFromFile("MCALT_TP_CenTauR.nii")).toBe("Temporoparietal");
    expect(roiNameFromFile("MCALT_voi_CerebGry_tau_2mm.nii")).toBe("Reference");
    expect(roiNameFromFile("MCALT_T1.nii")).toBeNull();
    expect(roiNameFromFile("MCALT_tpm.nii")).toBeNull();
    expect(roiNameFromFile("._Meta_CenTauR.nii")).toBeNull();
    expect(roiNameFromFile("readme.txt")).toBeNull();
  });

  it("recognizes the template space and prefers the MNI 2009c set", async () => {
    expect(roiSpaceFromPath("CenTauR_Pipelines_ROIs_2/ROIs/CenTauR_to_MNI_nLin/Meta_CenTauR.nii")).toBe("mni2009c");
    expect(roiSpaceFromPath("ROIs/CenTauR_to_MCALT/MCALT_Meta_CenTauR.nii")).toBe("mcalt");
    expect(roiSpaceFromPath("ROIs/CenTauR/Meta_CenTauR.nii")).toBe("spm");
    const m = box(() => 1);
    const files = (dir: string, prefix = "") => [
      { name: `R/${dir}/${prefix}Meta_CenTauR.nii`, bytes: buildNiftiFile(m) },
      { name: `R/${dir}/${prefix}voi_CerebGry_tau_2mm.nii`, bytes: buildNiftiFile(m) },
    ];
    const zip = buildZip([...files("CenTauR"), ...files("CenTauR_to_MCALT", "MCALT_"), ...files("CenTauR_to_MNI_nLin")]);
    expect((await loadRois([{ name: "x.zip", bytes: zip }])).space).toBe("mni2009c");
    expect((await loadRois([{ name: "x.zip", bytes: zip }], ["mcalt"])).space).toBe("mcalt");
    // Without the MNI set, the original SPM set is next.
    const zip2 = buildZip([...files("CenTauR"), ...files("CenTauR_to_MCALT", "MCALT_")]);
    expect((await loadRois([{ name: "x.zip", bytes: zip2 }])).space).toBe("spm");
  });

  it("loads from a ZIP, requires the reference and gates target ROIs with a parenchyma mask", async () => {
    const meta = box((i) => (i < 10 ? 1 : 0));
    const ref = box((i) => (i >= 10 ? 1 : 0));
    const zip = buildZip([
      { name: "CenTauR/Meta_CenTauR.nii", bytes: buildNiftiFile(meta) },
      { name: "CenTauR/voi_CerebGry_tau_2mm.nii", bytes: buildNiftiFile(ref) },
      { name: "__MACOSX/CenTauR/._Meta_CenTauR.nii", bytes: new Uint8Array(10) },
    ]);
    const rois = await loadRois([{ name: "CenTauR_Pipelines_ROIs_2.0.zip", bytes: zip }]);
    expect(Object.keys(rois.volumes).sort()).toEqual(["MetaTemporal", "Reference"]);
    await expect(loadRois([{ name: "Meta_CenTauR.nii", bytes: buildNiftiFile(meta) }])).rejects.toBeInstanceOf(RoiError);

    // Target: 3 in the left half except one slab (j < 5) = 100; reference half = 1.
    const target = box((i, j) => (i < 10 ? (j < 5 ? 100 : 3) : 1));
    const plain = Object.fromEntries(roiMeans(target, rois).map((m) => [m.name, m.mean]));
    expect(plain.MetaTemporal).toBeCloseTo((5 * 100 + 15 * 3) / 20, 6);
    // Parenchyma excludes the slab; reference is never gated.
    const gate = box((_i, j) => (j < 5 ? 0 : 1)).data;
    const gated = Object.fromEntries(roiMeans(target, rois, gate).map((m) => [m.name, m.mean]));
    expect(gated.MetaTemporal).toBe(3);
    expect(gated.Reference).toBe(1);
  });
});
