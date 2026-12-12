import { describe, expect, it } from "vitest";
import { changFactors } from "./chang";
import { bodyContour, largestFilled, momentEllipse } from "./contour";
import { detectNuclide, nuclideMu, waterMu } from "./attenuation";
import { reconstructSliceFBP } from "./fbp";

const disk = (n: number, r: number, cx = (n - 1) / 2, cy = (n - 1) / 2) => {
  const m = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) m[y * n + x] = 1;
  return m;
};

describe("Chang factors", () => {
  it("centre of a uniform disk: C = exp(μR)", () => {
    const n = 129, R = 40, mu = 0.15, px = 0.4;
    const f = changFactors(disk(n, R), n, 1, px, mu, 128);
    const c = f[64 * n + 64];
    expect(Math.abs(c / Math.exp(mu * R * px) - 1)).toBeLessThan(0.01);
    expect(f[0]).toBe(1);
  });
  it("off-centre voxel matches numerical integration over chord lengths", () => {
    const n = 129, R = 40, mu = 0.12, px = 0.33, d = 25;
    const f = changFactors(disk(n, R, 64, 64), n, 1, px, mu, 360);
    const got = f[64 * n + 64 + d];
    let s = 0;
    const N = 3600;
    for (let i = 0; i < N; i++) {
      const th = (2 * Math.PI * i) / N;
      // distance from (d,0) to the circle along direction th
      const b = d * Math.cos(th);
      const L = -b + Math.sqrt(b * b - (d * d - R * R));
      s += Math.exp(-mu * L * px);
    }
    expect(Math.abs(got / (N / s) - 1)).toBeLessThan(0.02);
  });
});

describe("contour", () => {
  it("fills holes and keeps the largest component", () => {
    const n = 40;
    const ring = disk(n, 15);
    const hole = disk(n, 5);
    const bin = Uint8Array.from(ring, (v, i) => (v && !hole[i] ? 1 : 0));
    bin[0] = 1; // speck
    const out = largestFilled(bin, n);
    expect(out[0]).toBe(0);
    expect(out[20 * n + 20]).toBe(1);
    expect(out.reduce((a, b) => a + b, 0)).toBe(ring.reduce((a, b) => a + b, 0));
  });
  it("moment ellipse recovers an ellipse", () => {
    const n = 101, a = 30, b = 18;
    const m = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (((x - 50) / b) ** 2 + ((y - 50) / a) ** 2 <= 1) m[y * n + x] = 1;
    const e = momentEllipse(m, n);
    let diff = 0, area = 0;
    for (let i = 0; i < m.length; i++) {
      diff += m[i] !== e[i] ? 1 : 0;
      area += m[i];
    }
    expect(diff / area).toBeLessThan(0.03);
  });
  it("threshold relative to the robust maximum, empty end slices dropped", () => {
    const n = 32, nz = 10, plane = n * n;
    const v = new Float32Array(plane * nz);
    const d = disk(n, 10);
    for (let z = 3; z < 7; z++) for (let i = 0; i < plane; i++) v[z * plane + i] = d[i] ? 10 : 0.1;
    v[4 * plane + 16 * n + 16] = 1000; // hot spot must not drive the threshold
    const mask = bodyContour(v, n, nz, { thresholdPct: 30, mode: "threshold" });
    expect(mask.subarray(4 * plane, 5 * plane).reduce((a, b) => a + b, 0)).toBeGreaterThan(250);
    expect(mask.subarray(0, plane).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("attenuated cylinder phantom", () => {
  it("FBP profile is cupped without and flat with Chang correction", () => {
    const n = 96, R = 36, mu = 0.15, px = 0.22, nAng = 120; // head-sized: R ≈ 8 cm, μR ≈ 1.2
    const m = disk(n, R);
    const c = (n - 1) / 2;
    // Attenuated parallel projections of a uniform disk (activity 1): for each angle and detector bin, integrate along the ray.
    const angles = Float64Array.from({ length: nAng }, (_, a) => (360 * a) / nAng);
    const sino = new Float32Array(nAng * n);
    for (let a = 0; a < nAng; a++) {
      const th = (angles[a] * Math.PI) / 180, ct = Math.cos(th), st = Math.sin(th);
      for (let b = 0; b < n; b++) {
        const t = b - c;
        let sum = 0;
        // ray points p = t·(ct,st) + s·(−st,ct); detector at s → +∞
        for (let s = -n; s <= n; s += 0.25) {
          const x = t * ct - s * st + c, y = t * st + s * ct + c;
          const ix = Math.round(x), iy = Math.round(y);
          if (ix < 0 || iy < 0 || ix >= n || iy >= n || !m[iy * n + ix]) continue;
          const exitS = Math.sqrt(Math.max(0, R * R - t * t));
          sum += 0.25 * Math.exp(-mu * px * (exitS - s));
        }
        sino[a * n + b] = sum;
      }
    }
    const img = reconstructSliceFBP(sino, angles, n, "ramp");
    const f = changFactors(m, n, 1, px, mu, nAng);
    const prof = (im: ArrayLike<number>, k: (i: number) => number) => [0, 10, 20, 30].map((r) => k(Math.round(c) * n + Math.round(c) + r) * im[Math.round(c) * n + Math.round(c) + r]);
    const raw = prof(img, () => 1);
    const cor = prof(img, (i) => f[i]);
    expect(raw[0] / raw[3]).toBeLessThan(0.7); // cupping
    const mean = cor.reduce((a, b) => a + b, 0) / cor.length;
    const cv = Math.sqrt(cor.reduce((a, b) => a + (b - mean) ** 2, 0) / cor.length) / mean;
    expect(cv).toBeLessThan(0.06);
  });
});

describe("nuclide", () => {
  it("detects I-123 from the code meaning, the window name or the energy", () => {
    expect(detectNuclide({ sourceFileName: "x", radionuclide: "123 Iodine" })?.id).toBe("I-123");
    expect(detectNuclide({ sourceFileName: "x", radionuclide: "^99m^Technetium" })?.id).toBe("Tc-99m");
    expect(detectNuclide({ sourceFileName: "x", energyWindowName: "Tc99m" })?.id).toBe("Tc-99m");
    expect(detectNuclide({ sourceFileName: "x", energyWindowKeV: 159 })?.id).toBe("I-123");
    expect(detectNuclide({ sourceFileName: "x" })).toBeUndefined();
  });
  it("narrow-beam μ of water", () => {
    expect(waterMu(150)).toBeCloseTo(0.1505, 4);
    expect(waterMu(159)).toBeGreaterThan(0.144);
    expect(waterMu(159)).toBeLessThan(0.15);
    expect(nuclideMu(detectNuclide({ sourceFileName: "x", radionuclide: "123 Iodine" })!, "effective")).toBe(0.11);
  });
});

describe("description", () => {
  it("names method, μ, source and contour", async () => {
    const { describeAttenuation } = await import("./attenuation");
    const d = describeAttenuation({ method: "chang", mu: 0.11, muSource: "effective", nuclide: "I-123", contour: "ellipse", thresholdPct: 20 });
    expect(d).toContain("Chang");
    expect(d).toContain("0.110");
    expect(d).toContain("I-123");
    expect(d).toContain("20");
  });
});
