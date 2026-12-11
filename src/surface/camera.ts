/**
 * Orthographic camera of the surface view: a rotation (world → view: x right, y up, z towards the viewer), a centre
 * and a zoom. Preset views name the side seen; the trackball rotates in view space. World = LPS (+x left,
 * +y posterior, +z superior).
 */
import type { Vec3 } from "../core/geometry";
import { tk } from "../i18n";

/** Row-major 3×3 rotation; rows = view axes (right, up, towards viewer) in world coordinates. */
export type Rot3 = [number, number, number, number, number, number, number, number, number];

export interface SurfaceCamera {
  rot: Rot3;
  /** World point at the screen centre. */
  center: Vec3;
  /** World radius shown at zoom 1 (half the shorter screen side). */
  radius: number;
  zoom: number;
}

export type ViewPreset = "lateral-left" | "medial-left" | "lateral-right" | "medial-right" | "dorsal" | "ventral" | "anterior" | "posterior";

export const VIEW_PRESETS: ViewPreset[] = ["lateral-left", "medial-left", "lateral-right", "medial-right", "dorsal", "ventral", "anterior", "posterior"];

/** Translation keys of the preset names. */
export const PRESET_LABELS: Record<ViewPreset, string> = {
  "lateral-left": tk("Lateral links"),
  "medial-left": tk("Medial links"),
  "lateral-right": tk("Lateral rechts"),
  "medial-right": tk("Medial rechts"),
  dorsal: tk("Dorsal"),
  ventral: tk("Ventral"),
  anterior: tk("Frontal"),
  posterior: tk("Okzipital"),
};

/** Direction from the object to the viewer and the screen-up direction of each preset. */
const PRESET: Record<ViewPreset, { dir: Vec3; up: Vec3; hemis: ("left" | "right")[] }> = {
  "lateral-left": { dir: [1, 0, 0], up: [0, 0, 1], hemis: ["left", "right"] },
  "medial-left": { dir: [-1, 0, 0], up: [0, 0, 1], hemis: ["left"] },
  "lateral-right": { dir: [-1, 0, 0], up: [0, 0, 1], hemis: ["left", "right"] },
  "medial-right": { dir: [1, 0, 0], up: [0, 0, 1], hemis: ["right"] },
  dorsal: { dir: [0, 0, 1], up: [0, -1, 0], hemis: ["left", "right"] },
  ventral: { dir: [0, 0, -1], up: [0, -1, 0], hemis: ["left", "right"] },
  anterior: { dir: [0, -1, 0], up: [0, 0, 1], hemis: ["left", "right"] },
  posterior: { dir: [0, 1, 0], up: [0, 0, 1], hemis: ["left", "right"] },
};

/**
 * Hemispheres a preset allows (intersected with the selected ones): medial views hide the other hemisphere, which
 * would cover the medial wall; lateral views keep both (the far one is hidden by depth, and seen when rotating).
 */
export const presetHemispheres = (p: ViewPreset) => PRESET[p].hemis;

export function rotationFromDirUp(dir: Vec3, up: Vec3): Rot3 {
  const d = normalize(dir);
  // up made orthogonal to dir
  const k = up[0] * d[0] + up[1] * d[1] + up[2] * d[2];
  const u = normalize([up[0] - k * d[0], up[1] - k * d[1], up[2] - k * d[2]]);
  const r: Vec3 = [u[1] * d[2] - u[2] * d[1], u[2] * d[0] - u[0] * d[2], u[0] * d[1] - u[1] * d[0]];
  return [r[0], r[1], r[2], u[0], u[1], u[2], d[0], d[1], d[2]];
}

export const presetRotation = (p: ViewPreset): Rot3 => rotationFromDirUp(PRESET[p].dir, PRESET[p].up);

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function mul3(a: Rot3, b: Rot3): Rot3 {
  const o = new Array(9).fill(0) as Rot3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[3 * i + j] += a[3 * i + k] * b[3 * k + j];
  return o;
}

/**
 * Trackball: dragging by (dx, dy) screen pixels rotates the object about the view's up axis (dx) and right axis
 * (dy); `pixelsPerTurn` pixels turn it by 360°.
 */
export function trackball(rot: Rot3, dx: number, dy: number, pixelsPerTurn = 720): Rot3 {
  const a = (2 * Math.PI * dx) / pixelsPerTurn, b = (2 * Math.PI * dy) / pixelsPerTurn;
  // rotation of the object in view space = rotation of the view axes by the inverse
  const ry: Rot3 = [Math.cos(a), 0, -Math.sin(a), 0, 1, 0, Math.sin(a), 0, Math.cos(a)];
  const rx: Rot3 = [1, 0, 0, 0, Math.cos(b), Math.sin(b), 0, -Math.sin(b), Math.cos(b)];
  return orthonormalize(mul3(mul3(rx, ry), rot));
}

/**
 * Turntable: rotates the object by `angle` (radians) about the world superior axis (+z), whatever the current view,
 * so the brain spins upright like on a turntable.
 */
export function spin(rot: Rot3, angle: number): Rot3 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return orthonormalize(mul3(rot, [c, -s, 0, s, c, 0, 0, 0, 1]));
}

/**
 * Radius that keeps the point sets inside the view for every turntable angle: horizontal distance from the
 * centre's vertical axis and the vertical extent, whichever the view shows (≥ the fitted radius).
 */
export function spinRadius(cam: SurfaceCamera, sets: Float32Array[], offsets: number[] = []): number {
  let r = 0;
  sets.forEach((p, i) => {
    const dx = offsets[i] ?? 0;
    for (let v = 0; v < p.length; v += 3) r = Math.max(r, Math.hypot(p[v] + dx - cam.center[0], p[v + 1] - cam.center[1]), Math.abs(p[v + 2] - cam.center[2]));
  });
  return Math.max(cam.radius, 1.04 * r);
}

/** Gram–Schmidt on the rows (keeps the rotation exact after many drags). */
function orthonormalize(m: Rot3): Rot3 {
  const r = normalize([m[0], m[1], m[2]]);
  const k = m[3] * r[0] + m[4] * r[1] + m[5] * r[2];
  const u = normalize([m[3] - k * r[0], m[4] - k * r[1], m[5] - k * r[2]]);
  const d: Vec3 = [r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]];
  return [r[0], r[1], r[2], u[0], u[1], u[2], d[0], d[1], d[2]];
}

/** View coordinates (x right, y up, z towards the viewer; mm, centred on the camera centre). */
export function toView(c: SurfaceCamera, p: Vec3): Vec3 {
  const x = p[0] - c.center[0], y = p[1] - c.center[1], z = p[2] - c.center[2];
  const m = c.rot;
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}

/** Pixels per mm for a canvas of width × height. */
export const pixelScale = (c: SurfaceCamera, width: number, height: number) => (c.zoom * Math.min(width, height)) / (2 * c.radius);

/** Screen position (pixels, y down) and depth (larger = closer) of a world point. */
export function toScreen(c: SurfaceCamera, p: Vec3, width: number, height: number): Vec3 {
  const v = toView(c, p);
  const s = pixelScale(c, width, height);
  return [width / 2 + s * v[0], height / 2 - s * v[1], v[2]];
}

/** Camera that fits point sets (xyz interleaved) into the view. */
export function fitCamera(rot: Rot3, sets: Float32Array[], offsets: number[] = []): SurfaceCamera {
  let n = 0;
  const c: Vec3 = [0, 0, 0];
  sets.forEach((p, i) => {
    const dx = offsets[i] ?? 0;
    for (let v = 0; v < p.length; v += 3) {
      c[0] += p[v] + dx;
      c[1] += p[v + 1];
      c[2] += p[v + 2];
      n++;
    }
  });
  if (n) for (let k = 0; k < 3; k++) c[k] /= n;
  // radius of the projected extent (so the view fills the screen in this orientation)
  const cam: SurfaceCamera = { rot, center: c, radius: 1, zoom: 1 };
  let r = 1;
  sets.forEach((p, i) => {
    const dx = offsets[i] ?? 0;
    for (let v = 0; v < p.length; v += 3) {
      const q = toView(cam, [p[v] + dx, p[v + 1], p[v + 2]]);
      r = Math.max(r, Math.abs(q[0]), Math.abs(q[1]));
    }
  });
  return { ...cam, radius: 1.04 * r };
}

/** 4×4 column-major matrix (WebGL) mapping world to clip space for this camera (orthographic). */
export function clipMatrix(c: SurfaceCamera, width: number, height: number, depthRadius: number): Float32Array {
  const s = pixelScale(c, width, height);
  const sx = (2 * s) / width, sy = (2 * s) / height, sz = -1 / depthRadius;
  const m = c.rot;
  // clip = S · R · (p − centre); WebGL depth: −1 near … 1 far, so z (towards viewer) is negated
  const rows = [
    [sx * m[0], sx * m[1], sx * m[2]],
    [sy * m[3], sy * m[4], sy * m[5]],
    [sz * m[6], sz * m[7], sz * m[8]],
  ];
  const t = rows.map((r) => -(r[0] * c.center[0] + r[1] * c.center[1] + r[2] * c.center[2]));
  return Float32Array.from([rows[0][0], rows[1][0], rows[2][0], 0, rows[0][1], rows[1][1], rows[2][1], 0, rows[0][2], rows[1][2], rows[2][2], 0, t[0], t[1], t[2], 1]);
}
