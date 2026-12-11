/**
 * Report of the surface projection (shown like the dosimetry reports instead of the viewer, printable / PDF,
 * downloadable as self-contained HTML): the eight standard views, the settings and the mean projected value per
 * DKT region and hemisphere.
 */
import { formatValue } from "../components/format";
import { getLang, tr } from "../i18n";
import type { CortexSurfaceAsset } from "./mesh";

export interface RegionMean {
  name: string;
  left: number;
  right: number;
  /** Vertices with a value (left + right). */
  n: number;
}

/**
 * Mean of the vertex values per cortex region (DKT label of the template surface), separately per hemisphere;
 * NaN values are ignored. `names` maps labels to "ctx-lh-…"/"ctx-rh-…" names; values are multiplied by `scale`.
 */
export function regionMeans(asset: CortexSurfaceAsset, values: Float32Array[], names: Map<number, string>, scale = 1): RegionMean[] {
  const acc = new Map<string, { sl: number; nl: number; sr: number; nr: number }>();
  asset.hemispheres.forEach((h, hi) => {
    const v = values[hi];
    for (let i = 0; i < h.labels.length; i++) {
      const l = h.labels[i];
      const x = v?.[i];
      if (l <= 0 || x === undefined || !Number.isFinite(x)) continue;
      const name = (names.get(l) ?? String(l)).replace(/^ctx-(lh|rh)-/, "");
      const a = acc.get(name) ?? { sl: 0, nl: 0, sr: 0, nr: 0 };
      if (h.name === "left") {
        a.sl += x;
        a.nl++;
      } else {
        a.sr += x;
        a.nr++;
      }
      acc.set(name, a);
    }
  });
  return [...acc]
    .map(([name, a]) => ({ name, left: a.nl ? (scale * a.sl) / a.nl : NaN, right: a.nr ? (scale * a.sr) / a.nr : NaN, n: a.nl + a.nr }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface SurfaceReportData {
  title: string;
  patientId?: string;
  created: Date;
  /** Multi-view panel as data URL (PNG). */
  image: string;
  settings: [string, string][];
  regions?: RegionMean[];
  unit?: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fmt = (v: number) => (Number.isFinite(v) ? formatValue(v) : "–");

export function buildSurfaceReport(d: SurfaceReportData): string {
  const lang = getLang();
  const kv = `<table class="kv">${d.settings.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;
  const unit = d.unit ? ` (${esc(d.unit)})` : "";
  const regions = d.regions?.length
    ? `<h2>${esc(tr("Mittel je Region"))}</h2>
<p class="muted">${esc(tr("Mittel der projizierten Knotenwerte je DKT-Region der Vorlagenoberfläche – zur Orientierung, keine Messung."))}</p>
<table><thead><tr><th>${esc(tr("Region"))}</th><th>${esc(tr("links"))}${unit}</th><th>${esc(tr("rechts"))}${unit}</th><th>${esc(tr("rechts − links"))}</th></tr></thead><tbody>${d.regions
        .map((r) => `<tr><td>${esc(r.name)}</td><td>${fmt(r.left)}</td><td>${fmt(r.right)}</td><td>${fmt(r.right - r.left)}</td></tr>`)
        .join("")}</tbody></table>`
    : "";
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(tr("Kortexoberfläche"))} ${esc(d.patientId ?? "")}</title>
<style>
body{font:12px/1.45 system-ui,sans-serif;color:#111;max-width:1000px;margin:24px auto;padding:0 16px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #ccc}
table{border-collapse:collapse;margin:4px 0}td,th{border:1px solid #ccc;padding:3px 6px;text-align:right;vertical-align:top}th{background:#f3f3f3}td:first-child,th:first-child{text-align:left}
table.kv th{text-align:left;font-weight:600;background:#fafafa}table.kv td{text-align:left}
img.panel{width:100%;height:auto;border:1px solid #ddd}.muted{color:#666}
.warn{border:1px solid #e0a800;background:#fff8e1;padding:6px 10px;margin:10px 0}
@media print{body{margin:0}img.panel{break-inside:avoid}}
</style></head><body>
<h1>${esc(tr("Kortexoberfläche"))} · ${esc(d.title)}${d.patientId ? ` · ${esc(d.patientId)}` : ""}</h1>
<p class="muted">${esc(tr("Erstellt {v} mit Recon Studio", { v: d.created.toLocaleString(lang === "de" ? "de-DE" : "en-GB") }))}</p>
<p class="warn">${esc(tr("Forschungswerkzeug, kein zertifiziertes Medizinprodukt. Darstellung auf der Vorlagenoberfläche (MNI152 2009c), keine Messung: Teilvolumen und Glättung verschmieren die Werte über die Rinde."))}</p>
<img class="panel" src="${d.image}" alt="${esc(tr("Acht Ansichten der Kortexoberfläche"))}">
<h2>${esc(tr("Einstellungen"))}</h2>
${kv}
${regions}
</body></html>`;
}
