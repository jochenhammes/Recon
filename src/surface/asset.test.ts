/**
 * Integration check of the bundled surface asset with the bundled MNI152 2009c tissue maps: the projection of the
 * grey-matter probability must be high on cortex vertices, white matter high just below the white surface.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parseNifti1 } from "../viewer/volumeLoader";
import { decodeSurfaceAsset, topology } from "./mesh";
import { projectHemisphere, sampledVolume } from "./project";

const root = join(__dirname, "../..");
const nifti = (f: string) => {
  const b = gunzipSync(readFileSync(join(root, "public/templates", f)));
  return parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume;
};

describe("bundled cortex surface", { timeout: 60_000 }, () => {
  const asset = decodeSurfaceAsset(gunzipSync(readFileSync(join(root, "public/surfaces/mni152-2009c/cortex.rcsf.gz"))));

  it("two closed hemispheres with labels", () => {
    expect(asset.space).toBe("MNI152NLin2009cAsym");
    expect(asset.hemispheres.map((h) => h.name)).toEqual(["left", "right"]);
    for (const h of asset.hemispheres) {
      expect(topology({ positions: h.surfaces.white, triangles: h.triangles }).boundaryEdges).toBe(0);
      expect(h.labels.filter((l) => l > 0).length / h.labels.length).toBeGreaterThan(0.9);
      // left hemisphere at x > 0 (LPS)
      const meanX = h.surfaces.mid.filter((_, i) => i % 3 === 0).reduce((s, v) => s + v, 0) / h.labels.length;
      expect(h.name === "left" ? meanX > 10 : meanX < -10).toBe(true);
    }
  });

  it("grey matter probability is high in the cortex, white matter below the white surface", () => {
    const gm = sampledVolume(nifti("MNI152NLin2009cAsym_res-01_label-GM_probseg.nii.gz"));
    const wm = sampledVolume(nifti("MNI152NLin2009cAsym_res-01_label-WM_probseg.nii.gz"));
    for (const h of asset.hemispheres) {
      const cortex = (v: Float32Array) => {
        let s = 0, n = 0;
        h.labels.forEach((l, i) => l > 0 && Number.isFinite(v[i]) && ((s += v[i]), n++));
        return s / n;
      };
      const g = cortex(projectHemisphere(h, gm, { mode: "mid" }));
      // WM probability on a short path just below the white surface (white − 2 mm … about white − 0.2 mm):
      // the path white→pial (≈ 3.2 mm) extended inwards by 2 mm and shortened at the pial end by 3 mm
      const wIn = cortex(projectHemisphere(h, wm, { mode: "max", innerMm: 2, outerMm: -3, samples: 2 }));
      // WM probability on the pial surface
      const wPial = cortex(projectHemisphere(h, wm, { mode: "max", innerMm: -10, samples: 2 }));
      console.log(`${h.name}: GM(mid) ${g.toFixed(2)}, WM(below white) ${wIn.toFixed(2)}, WM(pial) ${wPial.toFixed(2)}`);
      expect(g).toBeGreaterThan(0.6);
      expect(wIn).toBeGreaterThan(0.6);
      expect(wPial).toBeLessThan(0.3);
    }
  });
});
