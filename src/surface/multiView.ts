/**
 * Report panel of the surface projection (as 3D-SSP sheets): the eight standard views rendered with the CPU
 * rasteriser (identical in every browser), with title, settings line and colour scale. Browser only (canvas).
 */
import { tr } from "../i18n";
import { type ColorLut, lutTable } from "../viewer/volume";
import { fitCamera, PRESET_LABELS, presetHemispheres, presetRotation, VIEW_PRESETS } from "./camera";
import { displayOffsets } from "./display";
import type { CortexSurfaceAsset, SurfaceName } from "./mesh";
import { type DrawMesh, rasterize } from "./raster";

export interface MultiViewOptions {
  surface: SurfaceName;
  hemispheres: ("left" | "right")[];
  /** RGB per vertex for each hemisphere (asset order). */
  colors: Uint8Array[];
  title: string;
  /** Second line (mode, threshold, surface, …). */
  subtitle: string;
  legend?: { lut: ColorLut; min: string; max: string; unit?: string };
  /** Pixels per view cell (width; height = 0.8 × width). */
  cell?: number;
}

const BG: [number, number, number] = [255, 255, 255];

export function renderMultiView(asset: CortexSurfaceAsset, o: MultiViewOptions): HTMLCanvasElement {
  const cw = o.cell ?? 320, ch = Math.round(cw * 0.8);
  const head = 56, foot = o.legend ? 54 : 16, cols = 4, rows = 2;
  const canvas = document.createElement("canvas");
  canvas.width = cols * cw;
  canvas.height = head + rows * ch + foot;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#111";
  ctx.font = "600 17px system-ui, sans-serif";
  ctx.textBaseline = "top";
  ctx.fillText(o.title, 12, 10);
  ctx.font = "13px system-ui, sans-serif";
  ctx.fillStyle = "#444";
  ctx.fillText(o.subtitle, 12, 33);
  const offsets = displayOffsets(asset, o.surface);
  VIEW_PRESETS.forEach((p, k) => {
    const x0 = (k % cols) * cw, y0 = head + Math.floor(k / cols) * ch;
    const shown = asset.hemispheres.map((h, i) => ({ h, i })).filter(({ h }) => presetHemispheres(p).includes(h.name) && o.hemispheres.includes(h.name));
    ctx.fillStyle = "#333";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillText(tr(PRESET_LABELS[p]), x0 + 8, y0 + 4);
    if (!shown.length) return;
    const cam = fitCamera(
      presetRotation(p),
      shown.map(({ h }) => h.surfaces[o.surface]),
      shown.map(({ i }) => offsets[i]),
    );
    const meshes: DrawMesh[] = shown.map(({ h, i }) => ({ positions: h.surfaces[o.surface], triangles: h.triangles, colors: o.colors[i], offsetX: offsets[i] }));
    const img = rasterize(meshes, cam, cw, ch - 18, BG);
    ctx.putImageData(new ImageData(img as Uint8ClampedArray<ArrayBuffer>, cw, ch - 18), x0, y0 + 18);
  });
  if (o.legend) {
    const t = lutTable(o.legend.lut);
    const bx = 12, by = head + rows * ch + 12, bw = Math.min(360, canvas.width - 24), bh = 12;
    for (let i = 0; i < bw; i++) {
      const c = Math.round((i / (bw - 1)) * 255) * 3;
      ctx.fillStyle = `rgb(${t[c]}, ${t[c + 1]}, ${t[c + 2]})`;
      ctx.fillRect(bx + i, by, 1, bh);
    }
    ctx.strokeStyle = "#888";
    ctx.strokeRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);
    ctx.fillStyle = "#222";
    ctx.font = "12px system-ui, sans-serif";
    const unit = o.legend.unit ? ` ${o.legend.unit}` : "";
    ctx.fillText(`${o.legend.min}${unit}`, bx, by + bh + 4);
    const max = `${o.legend.max}${unit}`;
    ctx.fillText(max, bx + bw - ctx.measureText(max).width, by + bh + 4);
  }
  return canvas;
}

/** Saves a canvas as PNG download. */
export function downloadCanvas(canvas: HTMLCanvasElement, fileName: string) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }, "image/png");
}
