import { describe, expect, it } from "vitest";
import { clipMatrix, fitCamera, presetHemispheres, presetRotation, type Rot3, spin, spinRadius, type SurfaceCamera, toScreen, trackball, VIEW_PRESETS } from "./camera";
import { curvatureGrey, displayOffsets, surfaceColors } from "./display";
import { surfaceNets } from "./isosurface";
import type { CortexSurfaceAsset, Hemisphere, Mesh } from "./mesh";
import { pick, rasterize } from "./raster";

function sphere(n = 30, r = 10, c = (n - 1) / 2): Mesh {
  const f = new Float32Array(n * n * n);
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) f[i + n * (j + n * k)] = r - Math.hypot(i - c, j - c, k - c);
  const m = surfaceNets(f, [n, n, n], 0);
  // centre at the origin
  for (let v = 0; v < m.positions.length; v++) m.positions[v] -= c;
  return m;
}

const orthonormal = (m: Rot3) => {
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const d = m[3 * i] * m[3 * j] + m[3 * i + 1] * m[3 * j + 1] + m[3 * i + 2] * m[3 * j + 2];
      expect(d).toBeCloseTo(i === j ? 1 : 0, 6);
    }
  // right-handed: right × up = towards viewer
  expect(m[1] * m[5] - m[2] * m[4]).toBeCloseTo(m[6], 6);
};

describe("surface camera", () => {
  it("presets are proper rotations that look at the named side", () => {
    for (const p of VIEW_PRESETS) orthonormal(presetRotation(p));
    // lateral left: the viewer sits at +x (left in LPS), superior is up, anterior (−y) is on the screen left
    const cam: SurfaceCamera = { rot: presetRotation("lateral-left"), center: [0, 0, 0], radius: 50, zoom: 1 };
    const front = toScreen(cam, [0, -40, 0], 100, 100), top = toScreen(cam, [0, 0, 40], 100, 100), near = toScreen(cam, [40, 0, 0], 100, 100);
    expect(front[0]).toBeLessThan(50);
    expect(top[1]).toBeLessThan(50);
    expect(near[2]).toBeGreaterThan(0);
  });

  it("the trackball stays orthonormal and a full turn returns to the start", () => {
    let r = presetRotation("dorsal");
    for (let i = 0; i < 360; i++) r = trackball(r, 2, 0);
    orthonormal(r);
    const r0 = presetRotation("dorsal");
    r.forEach((x, i) => expect(x).toBeCloseTo(r0[i], 4));
    orthonormal(trackball(r0, 37, -91));
  });

  it("fits the object and maps it consistently to clip space", () => {
    const m = sphere();
    const cam = fitCamera(presetRotation("anterior"), [m.positions], [5]);
    expect(cam.center[0]).toBeCloseTo(5, 1);
    expect(cam.radius).toBeGreaterThan(10);
    expect(cam.radius).toBeLessThan(11.5);
    // clip matrix agrees with the screen mapping
    const w = 200, h = 100;
    const M = clipMatrix(cam, w, h, 30);
    const p: [number, number, number] = [7, -3, 4];
    const cx = M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], cy = M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13];
    const s = toScreen(cam, p, w, h);
    expect(((cx + 1) / 2) * w).toBeCloseTo(s[0], 4);
    expect(((1 - cy) / 2) * h).toBeCloseTo(s[1], 4);
  });
});

describe("surface colours", () => {
  const h = { depth: Float32Array.from([0, 0, 0, 0, 0, 5]) };
  it("keeps NaN, thresholded and below-window values grey", () => {
    const vals = Float32Array.from([NaN, 1, 3, 0.5, 10, NaN]);
    const c = surfaceColors(h, vals, { window: [1, 4], lut: "hot", opacity: 1, threshold: 2 });
    const grey = Math.round(255 * curvatureGrey(0));
    expect([...c.slice(0, 3)]).toEqual([grey, grey, grey]); // NaN
    expect([...c.slice(3, 6)]).toEqual([grey, grey, grey]); // below threshold
    expect([...c.slice(9, 12)]).toEqual([grey, grey, grey]); // below window and threshold
    expect(c[6]).toBeGreaterThan(c[8]); // hot: red > blue
    expect([...c.slice(12, 15)]).toEqual([255, 255, 255]); // above window → top of "hot"
    expect(c[15]).toBeLessThan(grey); // sulcus darker
  });

  it("symmetric threshold and diverging table keep strong negative values", () => {
    const vals = Float32Array.from([-3, -1, 1, 3, 0, 0]);
    const c = surfaceColors(h, vals, { window: [-3, 3], lut: "diverging", opacity: 1, threshold: 2, symmetric: true });
    const grey = Math.round(255 * curvatureGrey(0));
    expect(c[2]).toBeGreaterThan(c[0]); // −3 blue
    expect([...c.slice(3, 6)]).toEqual([grey, grey, grey]);
    expect([...c.slice(6, 9)]).toEqual([grey, grey, grey]);
    expect(c[9]).toBeGreaterThan(c[11]); // +3 red
  });

  it("moves inflated hemispheres apart and leaves the others in place", () => {
    const hemi = (name: "left" | "right", x0: number): Hemisphere => {
      const p = Float32Array.from([x0, 0, 0, x0 + 60, 0, 0]);
      return { name, surfaces: { white: p, mid: p, pial: p, inflated: p }, triangles: new Uint32Array(), labels: new Int16Array(2), depth: new Float32Array(2) };
    };
    const asset: CortexSurfaceAsset = { space: "", source: "", hemispheres: [hemi("left", -10), hemi("right", -50)] };
    expect(displayOffsets(asset, "pial")).toEqual([0, 0]);
    const [dl, dr] = displayOffsets(asset, "inflated");
    expect(-10 + dl).toBe(3); // left hemisphere starts 3 mm left of the midline
    expect(10 + dr).toBe(-3); // right one ends 3 mm right of it
  });

  it("lateral views keep both hemispheres, medial views only their own", () => {
    expect(presetHemispheres("lateral-left")).toEqual(["left", "right"]);
    expect(presetHemispheres("lateral-right")).toEqual(["left", "right"]);
    expect(presetHemispheres("medial-left")).toEqual(["left"]);
    expect(presetHemispheres("medial-right")).toEqual(["right"]);
  });

  it("the turntable keeps superior up, turns about +z and fits every angle", () => {
    let r = presetRotation("lateral-left");
    for (let i = 0; i < 100; i++) r = spin(r, Math.PI / 50);
    orthonormal(r);
    // a full turn returns to the start; screen up stays superior throughout
    presetRotation("lateral-left").forEach((v, k) => expect(r[k]).toBeCloseTo(v, 5));
    const q = spin(presetRotation("lateral-left"), Math.PI / 2);
    expect(q[5]).toBeCloseTo(1, 6);
    expect(Math.abs(q[6])).toBeLessThan(1e-6);
    // elongated point set: the fitted radius is too small after a quarter turn, the spin radius is not
    const pts = Float32Array.from([0, -80, 0, 0, 80, 0, 10, 0, 0, -10, 0, 0, 0, 0, 30, 0, 0, -30]);
    const cam = fitCamera(presetRotation("anterior"), [pts]);
    expect(cam.radius).toBeLessThan(40);
    expect(spinRadius(cam, [pts])).toBeGreaterThanOrEqual(80);
  });
});

describe("picking and software rendering", () => {
  const m = sphere();
  const colors = new Uint8Array(m.positions.length).fill(200);
  const meshes = [{ positions: m.positions, triangles: m.triangles, colors }];

  it("picks the front vertex of a sphere", () => {
    for (const p of ["lateral-left", "dorsal", "posterior"] as const) {
      const cam = fitCamera(presetRotation(p), [m.positions]);
      const hit = pick(meshes, cam, 100, 100, 50, 50);
      expect(hit).not.toBeNull();
      const v = hit!.vertex;
      const q = [m.positions[3 * v], m.positions[3 * v + 1], m.positions[3 * v + 2]];
      // the point faces the viewer: dot(position, view direction) ≈ radius
      const d = cam.rot[6] * q[0] + cam.rot[7] * q[1] + cam.rot[8] * q[2];
      expect(d).toBeGreaterThan(9);
    }
    expect(pick(meshes, fitCamera(presetRotation("dorsal"), [m.positions]), 100, 100, 2, 2)).toBeNull();
  });

  it("rasterises a shaded disc with the background outside", () => {
    const cam = fitCamera(presetRotation("anterior"), [m.positions]);
    const img = rasterize(meshes, cam, 64, 64, [0, 0, 255]);
    const at = (x: number, y: number) => [...img.slice(4 * (x + 64 * y), 4 * (x + 64 * y) + 3)];
    expect(at(1, 1)).toEqual([0, 0, 255]);
    const c = at(32, 32);
    expect(c[0]).toBeGreaterThan(150);
    expect(c[0]).toBe(c[2]); // grey material
    // brighter towards the light (above) than at the lower rim
    expect(at(32, 12)[0]).toBeGreaterThan(at(32, 54)[0]);
    let covered = 0;
    for (let i = 0; i < 64 * 64; i++) if (img[4 * i + 2] !== 255 || img[4 * i] !== 0) covered++;
    // disc of radius ≈ 10/radius·32 px
    const r = (10 / cam.radius) * 32;
    expect(covered / (Math.PI * r * r)).toBeGreaterThan(0.93);
    expect(covered / (Math.PI * r * r)).toBeLessThan(1.07);
  });
});
