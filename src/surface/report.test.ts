import { describe, expect, it } from "vitest";
import type { CortexSurfaceAsset, Hemisphere } from "./mesh";
import { buildSurfaceReport, regionMeans } from "./report";

const hemi = (name: "left" | "right", labels: number[]): Hemisphere => {
  const p = new Float32Array(3 * labels.length);
  return { name, surfaces: { white: p, mid: p, pial: p, inflated: p }, triangles: new Uint32Array(0), labels: Int16Array.from(labels), depth: new Float32Array(labels.length) };
};

describe("surface report", () => {
  it("averages vertex values per region and hemisphere, ignoring NaN and non-cortex", () => {
    const asset: CortexSurfaceAsset = { space: "MNI152NLin2009cAsym", source: "test", hemispheres: [hemi("left", [1002, 1002, 1003, 0, 1002]), hemi("right", [2002, 2002, 2002])] };
    const names = new Map([
      [1002, "ctx-lh-caudalanteriorcingulate"],
      [1003, "ctx-lh-caudalmiddlefrontal"],
      [2002, "ctx-rh-caudalanteriorcingulate"],
    ]);
    const r = regionMeans(asset, [Float32Array.from([1, 3, 5, 99, NaN]), Float32Array.from([4, 6, 8])], names, 2);
    expect(r.map((x) => x.name)).toEqual(["caudalanteriorcingulate", "caudalmiddlefrontal"]);
    expect(r[0]).toMatchObject({ left: 4, right: 12, n: 5 });
    expect(Number.isNaN(r[1].right)).toBe(true);
  });

  it("builds a self-contained, escaped HTML report", () => {
    const html = buildSurfaceReport({ title: "SUVR <PiB>", patientId: "P1", created: new Date(0), image: "data:image/png;base64,AAAA", settings: [["Fläche", "pial"]], regions: [{ name: "insula", left: 1.5, right: NaN, n: 3 }], unit: "SUVR" });
    expect(html).toContain("SUVR &lt;PiB&gt;");
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain("insula");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:\/\//);
  });
});
