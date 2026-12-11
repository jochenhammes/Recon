/**
 * Settings of the surface view in the fourth viewer tile (saved in the project file) and helpers to name
 * surfaces, modes and cortex regions.
 */
import { tk } from "../i18n";
import { type ViewPreset, VIEW_PRESETS } from "./camera";
import { SURFACE_NAMES, type SurfaceName } from "./mesh";
import { PROJECTION_MODES, type ProjectionMode } from "./project";

export type HemisphereName = "left" | "right";

export interface SurfaceSettings {
  /** Surface instead of the MIP in the fourth tile. */
  on: boolean;
  surface: SurfaceName;
  hemispheres: HemisphereName[];
  /** Projection along the cortex (label images always use the majority label). */
  mode: ProjectionMode;
  /** Values with |v| < threshold (diverging colour table) or v < threshold stay grey; 0 = off. */
  threshold: number;
  /** Extension of the sampling path below the white and beyond the pial surface (mm). */
  extendMm: number;
  preset: ViewPreset;
}

export const DEFAULT_SURFACE_SETTINGS: SurfaceSettings = { on: false, surface: "pial", hemispheres: ["left", "right"], mode: "mean", threshold: 0, extendMm: 0, preset: "lateral-left" };

export const SURFACE_LABELS: Record<SurfaceName, string> = {
  white: tk("White (Mark/Rinde-Grenze)"),
  mid: tk("Mitte der Rinde"),
  pial: tk("Pial (Außenfläche)"),
  inflated: tk("Aufgebläht"),
};

export const MODE_LABELS: Record<ProjectionMode, string> = {
  mean: tk("Mittelwert über die Rinde"),
  max: tk("Maximum"),
  min: tk("Minimum"),
  absmax: tk("Betragsmaximum (z-Karten)"),
  mid: tk("Wert an der Mittelfläche"),
  label: tk("Label (Mehrheit)"),
};

/** Settings from a project file (unknown or invalid fields fall back to the defaults). */
export function sanitizeSurfaceSettings(x: unknown): SurfaceSettings {
  const d = DEFAULT_SURFACE_SETTINGS;
  if (!x || typeof x !== "object") return { ...d };
  const s = x as Partial<Record<keyof SurfaceSettings, unknown>>;
  const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  const hemis = Array.isArray(s.hemispheres) ? s.hemispheres.filter((h): h is HemisphereName => h === "left" || h === "right") : d.hemispheres;
  return {
    on: s.on === true,
    surface: SURFACE_NAMES.includes(s.surface as SurfaceName) ? (s.surface as SurfaceName) : d.surface,
    hemispheres: hemis.length ? [...new Set(hemis)] : d.hemispheres,
    mode: PROJECTION_MODES.includes(s.mode as ProjectionMode) ? (s.mode as ProjectionMode) : d.mode,
    threshold: num(s.threshold, 0, 1e9, 0),
    extendMm: num(s.extendMm, 0, 10, 0),
    preset: VIEW_PRESETS.includes(s.preset as ViewPreset) ? (s.preset as ViewPreset) : d.preset,
  };
}

/** Projection mode actually used: label images (colour table "labels") take the majority label. */
export const effectiveMode = (s: SurfaceSettings, lut: string): ProjectionMode => (lut === "labels" ? "label" : s.mode);

/** Readable name of a DKT cortex label ("ctx-lh-precentral" → "precentral, links"). */
export function regionName(names: Map<number, string>, label: number, left: string, right: string): string | null {
  if (label <= 0) return null;
  const n = names.get(label);
  if (!n) return String(label);
  const m = /^ctx-(lh|rh)-(.+)$/.exec(n);
  return m ? `${m[2]}, ${m[1] === "lh" ? left : right}` : n;
}
