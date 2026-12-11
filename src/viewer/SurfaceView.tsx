/**
 * 3D view of the cortex surface (instead of the MIP): drag = rotate (trackball), wheel = zoom, click = pick a vertex,
 * double click = maximise, play button = turntable rotation about the vertical axis. WebGL2 with its own depth buffer; CPU rasteriser as fallback. The marker (crosshair in
 * MNI coordinates) is shown at the nearest mid-surface vertex when it lies on the cortex.
 */
import { Pause, RotateCw } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import type { Vec3 } from "../core/geometry";
import { tr } from "../i18n";
import { fitCamera, pixelScale, PRESET_LABELS, presetHemispheres, presetRotation, type Rot3, spin, spinRadius, type SurfaceCamera, toView, trackball, VIEW_PRESETS, type ViewPreset } from "../surface/camera";
import { displayOffsets, surfaceColors } from "../surface/display";
import type { CortexSurfaceAsset, SurfaceName } from "../surface/mesh";
import { type DrawMesh, pick, rasterize } from "../surface/raster";
import { SurfaceGl } from "./gl/surfaceRenderer";

export interface SurfacePick {
  /** Index into asset.hemispheres. */
  hemisphere: number;
  vertex: number;
  /** Mid-surface position of the vertex (MNI world, LPS mm): the same anatomical point on every surface. */
  world: Vec3;
}

export interface SurfaceViewProps {
  asset: CortexSurfaceAsset;
  surface: SurfaceName;
  /** Hemispheres to show (medial presets additionally hide the other one). */
  hemispheres: ("left" | "right")[];
  /** RGB per vertex for each hemisphere (asset order); null = bare surface. */
  colors: (Uint8Array | null)[] | null;
  title: ReactNode;
  actions?: ReactNode;
  /** Crosshair (MNI world): marked on the surface when within 4 mm of a mid-surface vertex. */
  marker?: Vec3 | null;
  onPick?: (p: SurfacePick) => void;
  onDoubleClick?: () => void;
  /** Initial / externally chosen view. */
  preset?: ViewPreset;
  onPresetChange?: (p: ViewPreset) => void;
  active?: boolean;
  /** Shown over the canvas (hints, settings panel). */
  children?: ReactNode;
}

const BG: [number, number, number] = [0, 0, 0];
/** CPU fallback renders at most this many pixels per side (then scaled up). */
const CPU_MAX = 640;

export function SurfaceView(props: SurfaceViewProps) {
  const { asset, surface, colors } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [preset, setPreset] = useState<ViewPreset>(props.preset ?? "lateral-left");
  const [presetHemis, setPresetHemis] = useState(() => presetHemispheres(props.preset ?? "lateral-left"));
  const [rot, setRot] = useState<Rot3>(() => presetRotation(props.preset ?? "lateral-left"));
  const [zoom, setZoom] = useState(1);
  const [gpuFailed, setGpuFailed] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);

  const shown = useMemo(
    () => asset.hemispheres.map((h, i) => ({ h, i })).filter(({ h }) => props.hemispheres.includes(h.name) && presetHemis.includes(h.name)),
    [asset, props.hemispheres, presetHemis],
  );
  const offsets = useMemo(() => displayOffsets(asset, surface), [asset, surface]);
  const grey = useMemo(() => asset.hemispheres.map((h) => surfaceColors(h, null, { window: [0, 1], lut: "gray", opacity: 0 })), [asset]);
  const meshes = useMemo<DrawMesh[]>(
    () => shown.map(({ h, i }) => ({ positions: h.surfaces[surface], triangles: h.triangles, colors: colors?.[i] ?? grey[i], offsetX: offsets[i] })),
    [shown, surface, colors, grey, offsets],
  );
  // Framing (centre, radius) is fitted to the preset and kept while rotating, so the brain does not jump.
  const frame = useMemo(() => fitCamera(presetRotation(preset), shown.map(({ h }) => h.surfaces[surface]), shown.map(({ i }) => offsets[i])), [preset, shown, surface, offsets]);
  // While rotating, the framing must hold the brain at every angle.
  const spinFrame = useMemo(() => (spinning ? { ...frame, radius: spinRadius(frame, shown.map(({ h }) => h.surfaces[surface]), shown.map(({ i }) => offsets[i])) } : frame), [spinning, frame, shown, surface, offsets]);
  const cam = useMemo<SurfaceCamera>(() => ({ ...spinFrame, rot, zoom }), [spinFrame, rot, zoom]);

  // Turntable: 36°/s, time-based (the CPU fallback draws fewer frames but turns at the same speed).
  useEffect(() => {
    if (!spinning) return;
    let last = performance.now();
    let id = requestAnimationFrame(function step(now) {
      const dt = Math.min(0.2, (now - last) / 1000);
      last = now;
      if (!drag.current) setRot((r) => spin(r, (dt * Math.PI) / 5));
      id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [spinning]);

  function applyPreset(p: ViewPreset) {
    setPreset(p);
    setPresetHemis(presetHemispheres(p));
    setRot(presetRotation(p));
    setZoom(1);
  }
  function choosePreset(p: ViewPreset) {
    applyPreset(p);
    props.onPresetChange?.(p);
  }
  useEffect(() => {
    if (props.preset) applyPreset(props.preset);
  }, [props.preset]);

  // Marker: nearest mid-surface vertex of the shown hemispheres (≤ 4 mm).
  const markerVertex = useMemo(() => {
    const m = props.marker;
    if (!m) return null;
    let best: { mesh: number; vertex: number } | null = null;
    let bestD = 16;
    shown.forEach(({ h }, k) => {
      const p = h.surfaces.mid;
      for (let v = 0; v < p.length / 3; v++) {
        const d = (p[3 * v] - m[0]) ** 2 + (p[3 * v + 1] - m[1]) ** 2 + (p[3 * v + 2] - m[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = { mesh: k, vertex: v };
        }
      }
    });
    return best as { mesh: number; vertex: number } | null;
  }, [props.marker, shown]);

  // Page must not scroll over the view (React wheel listeners are passive).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const block = (e: WheelEvent) => e.preventDefault();
    canvas.addEventListener("wheel", block, { passive: false });
    return () => canvas.removeEventListener("wheel", block);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setSize({ w: Math.max(1, Math.floor(r.width)), h: Math.max(1, Math.floor(r.height)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const gl = gpuFailed ? null : SurfaceGl.get();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    canvas.style.width = `${size.w}px`;
    canvas.style.height = `${size.h}px`;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let drawn = false;
    if (gl) {
      try {
        const out = gl.render(meshes, cam, canvas.width, canvas.height, BG);
        ctx.drawImage(out, 0, 0);
        drawn = true;
      } catch (e) {
        console.error("WebGL surface rendering failed, using the CPU path:", e);
        setGpuFailed(true);
      }
    }
    if (!drawn) {
      const k = Math.min(1, CPU_MAX / Math.max(canvas.width, canvas.height));
      const w = Math.max(1, Math.round(canvas.width * k)), h = Math.max(1, Math.round(canvas.height * k));
      const rgba = rasterize(meshes, cam, w, h, BG);
      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      off.getContext("2d")!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // crosshair marker (hidden when another part of the surface is in front)
    if (markerVertex) {
      const m = meshes[markerVertex.mesh];
      const v = markerVertex.vertex;
      const p: Vec3 = [m.positions[3 * v] + (m.offsetX ?? 0), m.positions[3 * v + 1], m.positions[3 * v + 2]];
      const q = toView(cam, p);
      const s = pixelScale(cam, size.w, size.h);
      const x = size.w / 2 + s * q[0], y = size.h / 2 - s * q[1];
      const hit = pick(meshes, cam, size.w, size.h, x, y);
      const front = hit ? toView(cam, [meshes[hit.mesh].positions[3 * hit.vertex] + (meshes[hit.mesh].offsetX ?? 0), meshes[hit.mesh].positions[3 * hit.vertex + 1], meshes[hit.mesh].positions[3 * hit.vertex + 2]])[2] : -Infinity;
      if (q[2] >= front - 3) {
        ctx.strokeStyle = "rgba(80, 220, 255, 0.95)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, 2 * Math.PI);
        ctx.moveTo(x - 11, y);
        ctx.lineTo(x - 3, y);
        ctx.moveTo(x + 3, y);
        ctx.lineTo(x + 11, y);
        ctx.moveTo(x, y - 11);
        ctx.lineTo(x, y - 3);
        ctx.moveTo(x, y + 3);
        ctx.lineTo(x, y + 11);
        ctx.stroke();
      }
    }
  }, [gl, meshes, cam, size, markerVertex]);

  function rel(e: React.MouseEvent | React.WheelEvent): [number, number] {
    const r = canvasRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  return (
    <div className={props.active ? "view-panel active" : "view-panel"}>
      <div className="view-title">
        <span>{props.title}</span>
        <span className="view-actions">
          <select className="mini-select" value={preset} aria-label={tr("Ansicht")} onChange={(e) => choosePreset(e.target.value as ViewPreset)}>
            {VIEW_PRESETS.map((p) => (
              <option key={p} value={p}>
                {tr(PRESET_LABELS[p])}
              </option>
            ))}
          </select>
          <button
            className={`mini-btn${spinning ? " active" : ""}`}
            title={spinning ? tr("Drehung anhalten") : tr("Automatisch um die Hochachse drehen")}
            aria-label={spinning ? tr("Drehung anhalten") : tr("Drehen")}
            aria-pressed={spinning}
            onClick={() => setSpinning((s) => !s)}
          >
            {spinning ? <Pause size={12} /> : <RotateCw size={12} />}
          </button>
          {props.actions}
        </span>
      </div>
      <div ref={containerRef} className="view-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="view-canvas surface-canvas"
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={() => props.onDoubleClick?.()}
          onWheel={(e) => setZoom((z) => Math.min(8, Math.max(0.4, z * (e.deltaY < 0 ? 1.12 : 1 / 1.12))))}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            drag.current = { x: e.clientX, y: e.clientY, moved: 0 };
          }}
          onMouseMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x, dy = e.clientY - d.y;
            d.x = e.clientX;
            d.y = e.clientY;
            d.moved += Math.abs(dx) + Math.abs(dy);
            if (d.moved > 3) setRot((r) => trackball(r, dx, dy));
          }}
          onMouseUp={(e) => {
            const d = drag.current;
            drag.current = null;
            if (!d || d.moved > 3 || !props.onPick) return;
            const [x, y] = rel(e);
            const hit = pick(meshes, cam, size.w, size.h, x, y);
            if (!hit) return;
            const { h, i } = shown[hit.mesh];
            const p = h.surfaces.mid;
            props.onPick({ hemisphere: i, vertex: hit.vertex, world: [p[3 * hit.vertex], p[3 * hit.vertex + 1], p[3 * hit.vertex + 2]] });
          }}
          onMouseLeave={() => (drag.current = null)}
        />
        {props.children}
      </div>
    </div>
  );
}
