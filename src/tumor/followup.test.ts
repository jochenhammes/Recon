import { describe, expect, it } from "vitest";
import type { Mat4 } from "../core/transform";
import { Volume3D } from "../viewer/volume";
import { type FollowupTimepoint, organsOf, pctChange, totals, trackLesions } from "./followup";
import { leanBodyMass, percist, sulFactor } from "./percist";
import { segmentLesions } from "./segment";

const N = 40, MM = 2;
type Sphere = { c: [number, number, number]; r: number; v: number; organ?: string };

/** PET with spheres (voxel coordinates) on a 2 mm grid; `shiftVox` moves all spheres in x (the matrix undoes it). */
function timepoint(label: string, spheres: Sphere[], shiftVox = 0, confirmAll = true): FollowupTimepoint {
  const data = new Float32Array(N * N * N).fill(1);
  for (let z = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++)
        for (const s of spheres)
          if ((x - s.c[0] - shiftVox) ** 2 + (y - s.c[1]) ** 2 + (z - s.c[2]) ** 2 <= s.r * s.r) data[(z * N + y) * N + x] = s.v;
  const volume = new Volume3D(data, N, N, N, [MM, MM, MM]);
  const seg = segmentLesions(volume, { method: { kind: "absolute", suv: 4 }, suvFactor: 1, minVolumeMl: 0 });
  const lesions = seg.lesions.map((l) => {
    const s = spheres.find((q) => Math.hypot(l.centroid[0] / MM - q.c[0] - shiftVox, l.centroid[1] / MM - q.c[1], l.centroid[2] / MM - q.c[2]) < 2);
    return { ...l, organ: s?.organ, reviewed: confirmAll ? true : undefined };
  });
  const matrix: Mat4 = [1, 0, 0, -shiftVox * MM, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return { entryId: label, label, volume, matrix, suvFactor: 1, labels: seg.labels, lesions };
}

describe("trackLesions", () => {
  const A = { c: [10, 10, 10] as [number, number, number], organ: "liver" };
  const B = { c: [30, 30, 30] as [number, number, number], organ: "lung" };
  const C = { c: [10, 30, 20] as [number, number, number], organ: "bone" };
  const t0 = timepoint("t0", [{ ...A, r: 4, v: 10 }, { ...B, r: 3, v: 8 }]);
  // Follow-up 1: positioned 3 voxels differently (registration in the matrix); A smaller, B gone, C new.
  const t1 = timepoint("t1", [{ ...A, r: 2, v: 6 }, { ...C, r: 3, v: 9 }], 3);
  // Follow-up 2: A grows again, C persists.
  const t2 = timepoint("t2", [{ ...A, r: 4, v: 12 }, { ...C, r: 3, v: 9 }], -2);
  const tracks = trackLesions([t0, t1, t2], 20);
  const byOrgan = (o: string) => tracks.find((t) => t.organ === o)!;

  it("tracks a baseline lesion through registered time points", () => {
    const a = byOrgan("liver");
    expect(a.key.startsWith("B")).toBe(true);
    expect(a.status).toEqual(["baseline", "tracked", "tracked"]);
    expect(a.values[1]!.volumeMl).toBeLessThan(a.values[0]!.volumeMl);
    expect(a.values[2]!.suvMax).toBeCloseTo(12);
    expect(a.values[1]!.distMm).toBeLessThan(1);
  });

  it("measures a vanished lesion in its transferred baseline VOI", () => {
    const b = byOrgan("lung");
    expect(b.status).toEqual(["baseline", "notDelineable", "notDelineable"]);
    expect(b.values[1]!.volumeMl).toBe(0);
    expect(b.values[1]!.suvMax).toBeCloseTo(1); // background only
  });

  it("starts a track for a new lesion and follows it", () => {
    const c = byOrgan("bone");
    expect(c.key).toMatch(/^N2\./);
    expect(c.status).toEqual(["absent", "new", "tracked"]);
    expect(c.unconfirmed).toBe(false);
  });

  it("sums per time point and per organ; new lesions count once confirmed", () => {
    const s0 = totals(tracks, 0), s1 = totals(tracks, 1);
    expect(s0.lesions).toBe(2);
    expect(s1.lesions).toBe(2); // A + new C (B not delineable)
    expect(s1.newConfirmed).toBe(1);
    expect(s0.tmtv).toBeCloseTo(byOrgan("liver").values[0]!.volumeMl + byOrgan("lung").values[0]!.volumeMl);
    expect(totals(tracks, 1, (t) => t.organ === "liver").lesions).toBe(1);
    expect(organsOf(tracks)).toEqual(["bone", "liver", "lung"]);
    expect(pctChange(10, 5)).toBe(-50);
    // Tracks with an unreviewed lesion at any time point do not count (✓/✗ applies to the whole track).
    const u1 = timepoint("u1", [{ ...A, r: 2, v: 6 }, { ...C, r: 3, v: 9 }], 3, false);
    const t = trackLesions([t0, u1], 20);
    expect(t.filter((x) => x.unconfirmed)).toHaveLength(2); // the liver lesion (tracked) and the new bone lesion
    expect(totals(t, 1).lesions).toBe(0);
    expect(totals(t, 1).newUnconfirmed).toBe(1);
    expect(totals(t, 0).lesions).toBe(1); // B2 was confirmed at baseline and is not delineable later
    expect(t.find((x) => x.key.startsWith("B") && x.status[1] === "tracked")!.members).toHaveLength(2);
  });

  it("tracks unreviewed baseline lesions but does not count them", () => {
    const unconfirmedBase = timepoint("b", [{ ...A, r: 4, v: 10 }], 0, false);
    const tr = trackLesions([unconfirmedBase, t1], 20);
    expect(tr.filter((x) => x.key.startsWith("B"))).toHaveLength(1);
    expect(tr.find((x) => x.key.startsWith("B"))!.unconfirmed).toBe(true);
    expect(totals(tr, 0).lesions).toBe(0);
  });
});

describe("PERCIST-like category", () => {
  it("uses lean body mass after Janmahasatian", () => {
    expect(leanBodyMass(70, 1.75, "M")).toBeCloseTo(55.86, 1);
    expect(sulFactor({ weightKg: 70, heightM: 1.75, sex: "M" })).toBeCloseTo(55.86 / 70, 3);
    expect(sulFactor({ weightKg: 70, sex: "M" })).toBeNull();
  });
  it("classifies by ≥ 30 % and ≥ 0.8 change, new lesions and complete response", () => {
    expect(percist({ baseline: 10, followup: 6.9, followupLesions: 1, newConfirmed: 0 }).category).toBe("PMR");
    expect(percist({ baseline: 2, followup: 1.3, followupLesions: 1, newConfirmed: 0 }).category).toBe("SMD"); // −35 % but only −0.7
    expect(percist({ baseline: 10, followup: 13.1, followupLesions: 1, newConfirmed: 0 }).category).toBe("PMD");
    expect(percist({ baseline: 10, followup: 9, followupLesions: 1, newConfirmed: 1 }).category).toBe("PMD");
    expect(percist({ baseline: 10, followup: 1.5, followupLesions: 0, newConfirmed: 0, liverFollowup: { mean: 2, sd: 0.3 } }).category).toBe("CMR");
    expect(percist({ baseline: 0, followup: 1, followupLesions: 0, newConfirmed: 0 }).category).toBe("NE");
  });
});

describe("follow-up summary and clipboard", () => {
  it("gives an overall assessment and copies a clean table", async () => {
    const { buildFollowupReport, followupClipboard, followupSummary } = await import("./followupReport");
    const A = { c: [10, 10, 10] as [number, number, number], organ: "liver" };
    const B = { c: [30, 30, 30] as [number, number, number], organ: "lung" };
    const t0 = timepoint("t0", [{ ...A, r: 4, v: 10 }, { ...B, r: 3, v: 8 }]);
    const t1 = timepoint("t1", [{ ...A, r: 2, v: 6 }], 3);
    const r = buildFollowupReport(trackLesions([t0, t1], 20), {
      timepoints: [{ label: "PET 1", date: "01.01.2026" }, { label: "PET 2", date: "01.04.2026" }],
      method: "SUV ≥ 4",
      maxMm: 20,
      tlgLabel: "TLG",
      percist: [null, { result: percist({ baseline: 10, followup: 6, followupLesions: 1, newConfirmed: 0 }), baseline: 10, followup: 6, unit: "SUV" }],
    });
    const s = followupSummary(r);
    expect(s).toHaveLength(1);
    expect(s[0]).toBe("T2 (01.04.2026) vs. T1 (01.01.2026): partial metabolic response (PMR; SUVpeak -40 %)");
    const c = followupClipboard(r);
    expect(c.html).toContain("<table");
    expect(c.html).not.toContain("class=");
    expect(c.text.split("\n").find((l) => l.startsWith("B1"))!.split("\t").length).toBe(c.text.split("\n").find((l) => l.startsWith("Läsion") || l.startsWith("Lesion"))!.split("\t").length);
  });
});

describe("anatomical location", () => {
  it("names the structure, else the nearest one, the vertebral level and the side", async () => {
    const { describeLocation, locationIndex } = await import("./location");
    // 1 mm organ map: liver block on the patient's right (−x), vertebra T8 in the midline (x 28–32), z 20–30.
    const n = 60;
    const d = new Float32Array(n * n * n);
    for (let z = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const i = (z * n + y) * n + x;
          if (x < 15 && z < 40) d[i] = 1;
          if (x >= 28 && x <= 32 && y >= 28 && y <= 32 && z >= 20 && z <= 30) d[i] = 2;
        }
    const vol = new Volume3D(d, n, n, n, [1, 1, 1]);
    const ix = locationIndex(vol, new Map([[1, "liver"], [2, "vertebrae_T8"]]));
    expect(describeLocation(ix, [5, 30, 25])).toBe("liver");
    expect(describeLocation(ix, [30, 30, 25])).toBe("vertebra T8");
    // Soft tissue 10 mm left of the vertebra, at its level.
    expect(describeLocation(ix, [50, 30, 25])).toBe("nahe vertebra T8 · Höhe T8 · links");
  });
});

describe("single time point report", () => {
  it("states the baseline finding with PERCIST measurability", async () => {
    const { buildFollowupReport, followupSummary } = await import("./followupReport");
    const A = { c: [10, 10, 10] as [number, number, number], organ: "liver" };
    const t0 = timepoint("t0", [{ ...A, r: 4, v: 10 }]);
    const meta = { timepoints: [{ label: "PET", date: "01.01.2026" }], method: "SUV ≥ 4", maxMm: 20, tlgLabel: "TLG", percist: [null] };
    const yes = buildFollowupReport(trackLesions([t0], 20), { ...meta, baseline: { peak: 8, unit: "SUL", liver: { mean: 2, sd: 0.3 } } });
    expect(followupSummary(yes)[0]).toBe("T1 (01.01.2026): Ausgangsbefund – messbare Erkrankung: ja (SULpeak 8,00; Schwelle 1,5 × Leber + 2 SD = 3,60)");
    const no = buildFollowupReport(trackLesions([t0], 20), { ...meta, baseline: { peak: 3, unit: "SUV", liver: { mean: 2, sd: 0.3 } } });
    expect(followupSummary(no)[0]).toContain("messbare Erkrankung: nein");
    const open = buildFollowupReport(trackLesions([timepoint("u", [{ ...A, r: 4, v: 10 }], 0, false)], 20), { ...meta, baseline: { peak: NaN, unit: "SUV" } });
    expect(followupSummary(open).at(-1)).toContain("1 Läsion(en) noch nicht geprüft");
  });
});
