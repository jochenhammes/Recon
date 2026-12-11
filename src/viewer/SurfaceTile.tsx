/**
 * Fourth viewer tile in surface mode: projects the MIP dataset (a standard-space volume) onto the MNI152 2009c
 * cortex surfaces and shows it with the dataset's window and colour table. Clicking the surface sets the
 * crosshair; the crosshair is marked on the surface. Settings (surface, hemispheres, projection, threshold,
 * depth, view) belong to the project; the report (eight views, settings, regional means) opens in report mode
 * instead of the viewer, like the dosimetry reports (print/PDF, HTML).
 */
import { Images, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import { brainLabelMap } from "../brain/brainSeg";
import { formatValue } from "../components/format";
import { getExportPatientId, umlaut, withPatientId } from "../core/exportName";
import { applyWorldToVoxel, invert3, type Vec3, voxelToWorld, worldToVoxelTransform } from "../core/geometry";
import { tr, tx } from "../i18n";
import { surfaceColors } from "../surface/display";
import { loadCortexSurface } from "../surface/load";
import { SURFACE_NAMES, type CortexSurfaceAsset } from "../surface/mesh";
import { ReportOverlay } from "../dosimetry/ReportOverlay";
import { renderMultiView } from "../surface/multiView";
import { PROJECTION_MODES, sampledVolume, surfaceSpaceMatch } from "../surface/project";
import { buildSurfaceReport, regionMeans } from "../surface/report";
import { runSurfaceProjection } from "../surface/runProjection";
import { effectiveMode, type HemisphereName, MODE_LABELS, regionName, SURFACE_LABELS, type SurfaceSettings } from "../surface/settings";
import { SurfaceView } from "./SurfaceView";
import type { ViewerLayer } from "./types";
import type { Volume3D } from "./volume";

export interface SurfaceTileProps {
  layer: ViewerLayer | undefined;
  /** Standard space of the layer's dataset (undefined = patient space). */
  space?: string;
  settings: SurfaceSettings;
  onSettingsChange: (s: SurfaceSettings) => void;
  /** Crosshair in reference world coordinates. */
  cursor: Vec3;
  onCursorChange: (p: Vec3) => void;
  onDoubleClick: () => void;
  /** MIP | surface switch for the title bar. */
  toggle: ReactNode;
}

let dktNames: Map<number, string> | null = null;
const regionNames = () => (dktNames ??= brainLabelMap());

export function SurfaceTile({ layer, space, settings, onSettingsChange, cursor, onCursorChange, onDoubleClick, toggle }: SurfaceTileProps) {
  const [asset, setAsset] = useState<CortexSurfaceAsset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projected, setProjected] = useState<{ key: object; values: Float32Array[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [projError, setProjError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [report, setReport] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadCortexSurface()
      .then((r) => alive && setAsset(r.asset))
      .catch((e: unknown) => alive && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  const volume = layer?.volume;
  const match = surfaceSpaceMatch(space);
  const lut = layer?.display.lut ?? "gray";
  const mode = effectiveMode(settings, lut);
  const scale = layer?.unit?.scale ?? 1;
  const set = (patch: Partial<SurfaceSettings>) => onSettingsChange({ ...settings, ...patch });

  // Projection in a worker; a newer request supersedes the older one.
  useEffect(() => {
    if (!asset || !volume || match === "none") {
      setProjected(null);
      return;
    }
    let alive = true;
    setBusy(true);
    setProjError(null);
    const key = {};
    runSurfaceProjection(asset, sampledVolume(volume as Volume3D), { mode, innerMm: settings.extendMm, outerMm: settings.extendMm })
      .then((values) => alive && setProjected({ key, values }))
      .catch((e: unknown) => alive && setProjError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [asset, volume, match, mode, settings.extendMm]);

  const display = layer?.display;
  const values = projected?.values ?? null;
  const colors = useMemo(() => {
    if (!asset || !values || !display) return null;
    const labels = mode === "label";
    return asset.hemispheres.map((h, i) =>
      surfaceColors(h, values[i], { window: display.window, lut: display.lut, opacity: 1, threshold: labels ? 0 : settings.threshold / scale, symmetric: display.lut === "diverging" }),
    );
  }, [asset, values, display, mode, settings.threshold, scale]);

  // Crosshair in the dataset's own (MNI) coordinates, and back.
  const geometry = volume?.geometry;
  const marker = useMemo<Vec3 | null>(() => {
    if (!layer || !geometry || match === "none") return null;
    const v = applyWorldToVoxel(layer.w2v, cursor);
    return voxelToWorld(geometry, v[0], v[1], v[2]);
  }, [layer, geometry, cursor, match]);

  // Value and region at the crosshair (nearest mid-surface vertex within 4 mm).
  const info = useMemo(() => {
    if (!asset || !marker) return null;
    let best: { h: number; v: number } | null = null;
    let bestD = 16;
    asset.hemispheres.forEach((h, hi) => {
      if (!settings.hemispheres.includes(h.name)) return;
      const p = h.surfaces.mid;
      for (let v = 0; v < p.length / 3; v++) {
        const d = (p[3 * v] - marker[0]) ** 2 + (p[3 * v + 1] - marker[1]) ** 2 + (p[3 * v + 2] - marker[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = { h: hi, v };
        }
      }
    });
    if (!best) return null;
    const { h, v } = best as { h: number; v: number };
    const region = regionName(regionNames(), asset.hemispheres[h].labels[v], tr("links"), tr("rechts"));
    const raw = values?.[h][v];
    let value: string | null = null;
    if (raw !== undefined && Number.isFinite(raw)) {
      const ln = layer?.labelNames;
      value = mode === "label" && ln ? (ln.get(Math.round(raw)) ?? String(Math.round(raw))) : `${formatValue(raw * scale)}${layer?.unit?.label ? ` ${layer.unit.label}` : ""}`;
    }
    return { region, value };
  }, [asset, marker, values, settings.hemispheres, layer, mode, scale]);

  function exportPanel() {
    if (!asset || !layer || !display) return;
    const grey = asset.hemispheres.map((h) => surfaceColors(h, null, { window: [0, 1], lut: "gray", opacity: 0 }));
    const parts = [tr(MODE_LABELS[mode]), tr(SURFACE_LABELS[settings.surface])];
    if (settings.threshold > 0 && mode !== "label") parts.push(tx("Schwelle {v}", { v: `${display.lut === "diverging" ? "|x| ≥ " : "≥ "}${formatValue(settings.threshold)}` }));
    if (settings.extendMm > 0) parts.push(tx("Pfad ± {v} mm", { v: settings.extendMm }));
    parts.push(tx("Vorlage MNI152 2009c"));
    const canvas = renderMultiView(asset, {
      surface: settings.surface,
      hemispheres: settings.hemispheres,
      colors: colors ?? grey,
      title: layer.title ?? layer.label,
      subtitle: parts.join(" · "),
      legend:
        mode === "label" || display.lut === "labels"
          ? undefined
          : { lut: display.lut, min: formatValue(display.window[0] * scale), max: formatValue(display.window[1] * scale), unit: layer.unit?.label },
    });
    const unit = layer.unit?.label;
    const settingsRows: [string, string][] = [
      [tr("Datensatz"), layer.title ?? layer.label],
      [tr("Raum"), `${space ?? "–"}${match === "approx" ? ` (${tr("weicht leicht von MNI152 2009c ab")})` : ""}`],
      [tr("Projektion"), tr(MODE_LABELS[mode])],
      [tr("Fläche"), tr(SURFACE_LABELS[settings.surface])],
      [tr("Hemisphären"), settings.hemispheres.map((h) => tr(h === "left" ? "links" : "rechts")).join(", ")],
    ];
    if (mode !== "label") {
      settingsRows.push([tr("Fenster"), `${formatValue(display.window[0] * scale)} – ${formatValue(display.window[1] * scale)}${unit ? ` ${unit}` : ""}`]);
      settingsRows.push([tr("Schwelle"), settings.threshold > 0 ? `${display.lut === "diverging" ? "|x| ≥ " : "≥ "}${formatValue(settings.threshold)}` : tr("aus")]);
    }
    settingsRows.push([tr("Pfad verlängern (mm)"), formatValue(settings.extendMm)]);
    settingsRows.push([tr("Oberfläche"), tr("MNI152 2009c, eigene Pipeline (FastSurferVINN-Segmentierung, Laplace-Potential), 2 × 40 000 Knoten")]);
    setReport(
      buildSurfaceReport({
        title: layer.title ?? layer.label,
        patientId: getExportPatientId() || undefined,
        created: new Date(),
        image: canvas.toDataURL("image/png"),
        settings: settingsRows,
        regions: mode !== "label" && values ? regionMeans(asset, values, regionNames(), scale) : undefined,
        unit,
      }),
    );
  }
  function downloadReport() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([report], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = withPatientId(tx("Kortexoberfläche.html")).replace(/[äöüÄÖÜß]/g, umlaut);
    a.click();
    URL.revokeObjectURL(url);
  }

  const hint = loadError
    ? loadError
    : !asset
      ? tr("Kortexoberfläche wird geladen …")
      : !layer
        ? tr("Kein Datensatz für die Oberfläche gewählt.")
        : match === "none"
          ? tx("„{v}“ liegt nicht im Standardraum. Im Ebenen-Menü unter „Oberfläche“ einen Datensatz im MNI-Raum wählen.", { v: layer.label })
          : projError;

  const toggleHemi = (h: HemisphereName) => {
    const next = settings.hemispheres.includes(h) ? settings.hemispheres.filter((x) => x !== h) : [...settings.hemispheres, h];
    if (next.length) set({ hemispheres: next });
  };

  if (!asset)
    return (
      <div className="view-panel">
        <div className="view-title">
          <span>{tr("Oberfläche")}</span>
          <span className="view-actions">{toggle}</span>
        </div>
        <div className="view-canvas-wrap">
          <div className="surface-hint">{hint}</div>
        </div>
      </div>
    );

  return (
    <SurfaceView
      asset={asset}
      surface={settings.surface}
      hemispheres={settings.hemispheres}
      colors={colors}
      title={
        <>
          {tr("Oberfläche")}
          {layer && match !== "none" ? ` · ${layer.label}` : ""}
          {match === "approx" && (
            <span className="surface-approx" title={tx("Raum „{v}“ weicht leicht von MNI152 2009c ab (Lage der Oberfläche ungefähr).", { v: space ?? "" })}>
              {" "}
              ≈
            </span>
          )}
        </>
      }
      actions={
        <>
          <button className={`mini-btn${menuOpen ? " active" : ""}`} title={tr("Einstellungen der Oberfläche")} aria-label={tr("Einstellungen der Oberfläche")} aria-pressed={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            <SlidersHorizontal size={12} />
          </button>
          <button className="mini-btn" title={tr("Bericht: Mehrfachansicht (8 Ansichten mit Farbskala), Einstellungen und Mittel je Region")} aria-label={tr("Bericht anzeigen")} disabled={!layer || match === "none"} onClick={exportPanel}>
            <Images size={12} />
          </button>
          {toggle}
        </>
      }
      marker={marker}
      onPick={(p) => {
        if (!layer || !geometry) return;
        const vox = applyWorldToVoxel(worldToVoxelTransform(geometry), p.world);
        const inv = invert3(layer.w2v.m);
        onCursorChange([
          inv[0] * vox[0] + inv[1] * vox[1] + inv[2] * vox[2] + layer.w2v.origin[0],
          inv[3] * vox[0] + inv[4] * vox[1] + inv[5] * vox[2] + layer.w2v.origin[1],
          inv[6] * vox[0] + inv[7] * vox[1] + inv[8] * vox[2] + layer.w2v.origin[2],
        ]);
      }}
      onDoubleClick={onDoubleClick}
      preset={settings.preset}
      onPresetChange={(preset) => set({ preset })}
    >
      {hint && <div className="surface-hint">{hint}</div>}
      {!hint && busy && <div className="surface-busy">{tr("Projektion …")}</div>}
      {info && (info.region || info.value) && (
        <div className="surface-info">
          {info.region ?? tr("kein Kortex")}
          {info.value !== null && `: ${info.value}`}
        </div>
      )}
      {report && <ReportOverlay html={report} title={tr("Kortexoberfläche")} onDownload={downloadReport} onClose={() => setReport(null)} />}
      {menuOpen && (
        <div className="surface-settings" role="dialog" aria-label={tr("Einstellungen der Oberfläche")}>
          <label>
            {tr("Fläche")}
            <select value={settings.surface} onChange={(e) => set({ surface: e.target.value as SurfaceSettings["surface"] })}>
              {SURFACE_NAMES.map((s) => (
                <option key={s} value={s}>
                  {tr(SURFACE_LABELS[s])}
                </option>
              ))}
            </select>
          </label>
          <div className="surface-hemis">
            {tr("Hemisphären")}
            <label>
              <input type="checkbox" checked={settings.hemispheres.includes("left")} onChange={() => toggleHemi("left")} /> {tr("links")}
            </label>
            <label>
              <input type="checkbox" checked={settings.hemispheres.includes("right")} onChange={() => toggleHemi("right")} /> {tr("rechts")}
            </label>
          </div>
          <label>
            {tr("Projektion")}
            <select value={mode} disabled={lut === "labels"} onChange={(e) => set({ mode: e.target.value as SurfaceSettings["mode"] })}>
              {PROJECTION_MODES.filter((m) => m !== "label" || lut === "labels").map((m) => (
                <option key={m} value={m}>
                  {tr(MODE_LABELS[m])}
                </option>
              ))}
            </select>
          </label>
          <label title={tr("Werte darunter bleiben grau (bei Blau–Weiß–Rot: |Wert| darunter); 0 = aus")}>
            {tx("Schwelle{v}", { v: layer?.unit?.label ? ` (${layer.unit.label})` : "" })}
            <input type="number" min={0} step="any" value={settings.threshold} disabled={mode === "label"} onChange={(e) => set({ threshold: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <label title={tr("Abtastpfad unter die White- und über die Pial-Fläche hinaus verlängern (z. B. für PET mit Teilvolumeneffekt)")}>
            {tr("Pfad verlängern (mm)")}
            <input type="number" min={0} max={10} step={0.5} value={settings.extendMm} onChange={(e) => set({ extendMm: Math.min(10, Math.max(0, Number(e.target.value) || 0)) })} />
          </label>
          <p className="surface-note">{tr("Darstellung auf der Vorlagenoberfläche (MNI152 2009c), keine Messung: Teilvolumen und Glättung verschmieren die Werte über die Rinde.")}</p>
        </div>
      )}
    </SurfaceView>
  );
}
