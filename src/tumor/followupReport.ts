import { csvText, csvWithInfo } from "../core/csv";
import { t, tk } from "../i18n";
import { type Totals, type Track, organsOf, pctChange, totals } from "./followup";
import type { PercistResult } from "./percist";

/** Everything the follow-up card, the CSV and the HTML report show, computed once from the tracks. */
export interface FollowupReport {
  timepoints: { label: string; date?: string }[];
  tracks: Track[];
  all: Totals[];
  bone: Totals[];
  soft: Totals[];
  organs: { organ: string; totals: Totals[] }[];
  /** Per follow-up time point (index ≥ 1); null at baseline. */
  percist: ({ result: PercistResult; baseline: number; followup: number; unit: "SUL" | "SUV" } | null)[];
  method: string;
  maxMm: number;
  tlgLabel: string;
  patientId?: string;
  created: Date;
}

export function buildFollowupReport(
  tracks: Track[],
  meta: Omit<FollowupReport, "tracks" | "all" | "bone" | "soft" | "organs" | "percist" | "created"> & { percist: FollowupReport["percist"] },
): FollowupReport {
  const n = meta.timepoints.length;
  const per = (f?: (t: Track) => boolean) => Array.from({ length: n }, (_, k) => totals(tracks, k, f));
  return {
    ...meta,
    tracks,
    all: per(),
    bone: per((x) => !!x.bone),
    soft: per((x) => !x.bone),
    // Breakdown by organ only if lesions were assigned to organs (organ map available).
    organs: organsOf(tracks).some((o) => o !== "–") ? organsOf(tracks).map((o) => ({ organ: o, totals: per((x) => (x.organ || "–") === o) })) : [],
    created: new Date(),
  };
}

const f = (v: number | undefined, d = 2) => (v === undefined || !Number.isFinite(v) ? "–" : v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }));
const fc = (v: number | undefined, d = 2) => (v === undefined || !Number.isFinite(v) ? "" : v.toFixed(d).replace(".", ","));
const pct = (v: number) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toLocaleString("de-DE", { maximumFractionDigits: 0 })} %` : "–");

export const STATUS_LABEL: Record<Track["status"][number], string> = {
  baseline: tk("Basis"),
  tracked: tk("nachverfolgt"),
  notDelineable: tk("nicht mehr abgrenzbar"),
  new: tk("neu"),
  absent: "–",
};

export const organLabel = (o?: string) => (o ? o.replace(/_/g, " ") : "–");

/** One CSV with a lesion table, the totals per time point and the PERCIST-like category. */
export function followupCsv(r: FollowupReport): string {
  const n = r.timepoints.length;
  const head = [t("Läsion"), t("Organ"), t("Knochen"), ...r.timepoints.flatMap((_, k) => [`T${k + 1}_Status`, `T${k + 1}_Volumen_ml`, `T${k + 1}_SUVmax`, `T${k + 1}_SUVpeak`, `T${k + 1}_${r.tlgLabel}`]), t("Volumen_Änderung_%_zur_Basis")];
  const lines = [head.join(";")];
  for (const x of r.tracks) {
    if (x.unconfirmed) continue;
    const base = x.values[x.start];
    const last = x.values[n - 1];
    lines.push(
      [
        x.key,
        csvText(organLabel(x.organ)),
        x.bone ? t("ja") : "",
        ...x.values.flatMap((v, k) => [t(STATUS_LABEL[x.status[k]]), fc(v?.volumeMl), fc(v?.suvMax), fc(v?.suvPeak), fc(v?.tlg)]),
        fc(base && last ? pctChange(base.volumeMl, last.volumeMl) : NaN, 0),
      ].join(";"),
    );
  }
  lines.push("", [t("Gesamt"), ...r.timepoints.map((tp, k) => `T${k + 1} ${csvText(tp.label)}`)].join(";"));
  const row = (label: string, pick: (s: Totals) => number, d = 2) => lines.push([label, ...r.all.map((s) => fc(pick(s), d))].join(";"));
  row(t("Läsionen"), (s) => s.lesions, 0);
  row("TMTV ml", (s) => s.tmtv);
  row(r.tlgLabel, (s) => s.tlg);
  row(t("höchster SUVpeak"), (s) => s.hottestSuvPeak);
  row(t("neu (bestätigt)"), (s) => s.newConfirmed, 0);
  for (const o of r.organs) lines.push([`TMTV ${csvText(organLabel(o.organ))} ml`, ...o.totals.map((s) => fc(s.tmtv))].join(";"));
  lines.push("", [t("Einstufung (PERCIST-ähnlich, orientierend)"), ...r.percist.map((p) => (p ? `${p.result.category} (${fc(p.result.changePct, 0)} %)` : t("Basis")))].join(";"));
  return csvWithInfo(lines, [
    [t("Methode"), r.method],
    [t("Maximaler Abstand für die Zuordnung"), `${r.maxMm} mm`],
    [t("Hinweis"), t("Orientierende Einstufung, nicht validiert; ersetzt keine Befundung.")],
  ]);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Self-contained HTML report (print/PDF from the report overlay). */
export function followupHtml(r: FollowupReport): string {
  const n = r.timepoints.length;
  const th = (s: string) => `<th>${esc(s)}</th>`;
  const tpHead = r.timepoints.map((tp, k) => `T${k + 1}: ${tp.label}${tp.date ? ` (${tp.date})` : ""}`);
  const lesionRows = r.tracks
    .filter((x) => !x.unconfirmed)
    .map((x) => {
      const cells = x.values
        .map((v, k) => {
          const s = x.status[k];
          if (!v) return `<td class="muted">${esc(t(STATUS_LABEL[s]))}</td>`;
          const base = x.values[x.start];
          const change = k > x.start && base ? ` <span class="muted">(${pct(pctChange(base.volumeMl, v.volumeMl))})</span>` : "";
          return `<td>${s === "notDelineable" ? `<span class="muted">${esc(t("nicht abgrenzbar"))}</span><br>` : ""}${f(v.volumeMl, 1)} ml${change}<br>SUVmax ${f(v.suvMax)} · peak ${f(v.suvPeak)}<br>${esc(r.tlgLabel)} ${f(v.tlg, 1)}</td>`;
        })
        .join("");
      return `<tr><td>${esc(x.key)}${x.organMismatch ? " ⚠" : ""}</td><td>${esc(organLabel(x.organ))}${x.bone ? ` · ${esc(t("Knochen"))}` : ""}</td>${cells}</tr>`;
    })
    .join("");
  const totalsRow = (label: string, ts: Totals[], pick: (s: Totals) => number, d = 1, change = true) =>
    `<tr><td>${esc(label)}</td>${ts.map((s, k) => `<td>${f(pick(s), d)}${change && k > 0 ? ` <span class="muted">(${pct(pctChange(pick(ts[0]), pick(s)))})</span>` : ""}</td>`).join("")}</tr>`;
  const organRows = r.organs.map((o) => totalsRow(`TMTV · ${organLabel(o.organ)} (ml)`, o.totals, (s) => s.tmtv)).join("");
  const percistRows = r.percist
    .map((p, k) => (p ? `<tr><td>T${k + 1} ${esc(t("vs."))} T1</td><td><b>${p.result.category}</b></td><td>${f(p.baseline)} → ${f(p.followup)} ${p.unit}peak</td><td>${pct(p.result.changePct)} (${f(p.result.changeAbs)})</td><td>${esc(p.result.notes.map((x) => t(x)).join("; ") || "–")}</td></tr>` : ""))
    .join("");
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${esc(t("Läsionsverlauf"))}${r.patientId ? ` ${esc(r.patientId)}` : ""}</title>
<style>
body{font:12px/1.45 system-ui,sans-serif;color:#111;max-width:1100px;margin:24px auto;padding:0 16px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #ccc}
table{border-collapse:collapse;margin:4px 0}td,th{border:1px solid #ccc;padding:3px 6px;text-align:right;vertical-align:top}th{background:#f3f3f3}td:first-child,th:first-child,td:nth-child(2){text-align:left}
.muted{color:#666}.warn{border:1px solid #e0a800;background:#fff8e1;padding:6px 10px;margin:10px 0}
@media print{body{margin:0}}
</style></head><body>
<h1>${esc(t("Läsionsverlauf"))}${r.patientId ? ` · ${esc(r.patientId)}` : ""}</h1>
<p class="muted">${esc(t("Erstellt {v} mit Recon Studio", { v: r.created.toLocaleString("de-DE") }))} · ${esc(r.method)} · ${esc(t("Zuordnung bis {v} mm", { v: r.maxMm }))}</p>
<p class="warn">${esc(t("Forschungswerkzeug, kein zertifiziertes Medizinprodukt. Die PERCIST-ähnliche Einstufung ist orientierend und nicht validiert; sie ersetzt keine Befundung."))}</p>
${n > 1 ? `<h2>${esc(t("Fazit"))}</h2>${followupSummary(r).map((s) => `<p>${esc(s)}</p>`).join("")}` : ""}
<h2>${esc(t("Gesamt je Zeitpunkt"))}</h2>
<table><thead><tr>${th("")}${tpHead.map(th).join("")}</tr></thead><tbody>
${totalsRow(t("Läsionen"), r.all, (s) => s.lesions, 0)}
${totalsRow("TMTV (ml)", r.all, (s) => s.tmtv)}
${totalsRow(`${r.tlgLabel} (ml·SUV)`, r.all, (s) => s.tlg)}
${totalsRow(t("höchster SUVpeak"), r.all, (s) => s.hottestSuvPeak, 2)}
${totalsRow(t("neue Läsionen (bestätigt)"), r.all, (s) => s.newConfirmed, 0, false)}
${totalsRow(t("TMTV Knochen (ml)"), r.bone, (s) => s.tmtv)}
${totalsRow(t("TMTV Weichteil (ml)"), r.soft, (s) => s.tmtv)}
${organRows}
</tbody></table>
${n > 1 ? `<h2>${esc(t("Einstufung (PERCIST-ähnlich, orientierend)"))}</h2><table><thead><tr>${[t("Vergleich"), t("Kategorie"), t("heißeste Läsion"), t("Änderung"), t("Hinweise")].map(th).join("")}</tr></thead><tbody>${percistRows}</tbody></table>` : ""}
<h2>${esc(t("Läsionen"))}</h2>
<table><thead><tr>${th(t("Läsion"))}${th(t("Organ"))}${tpHead.map(th).join("")}</tr></thead><tbody>${lesionRows}</tbody></table>
<p class="muted">${esc(t("B = im Basiszeitpunkt bestätigte Läsion, N = neue Läsion (erster Zeitpunkt). „nicht abgrenzbar“: im übertragenen Basis-VOI gemessen, kein Volumen. ⚠ = Organ zwischen den Zeitpunkten verschieden. Prozentangaben: Änderung zum ersten Zeitpunkt der Läsion."))}</p>
</body></html>`;
}

const tpName = (r: FollowupReport, k: number) => `T${k + 1}${r.timepoints[k].date ? ` (${r.timepoints[k].date})` : ""}`;
const arrow = (a: number, b: number, d = 1, unit = "") => `${f(a, d)} → ${f(b, d)}${unit} (${pct(pctChange(a, b))})`;

/** Closing summary in prose: one paragraph per follow-up time point compared with the baseline. */
export function followupSummary(r: FollowupReport): string[] {
  const n = r.timepoints.length;
  const base = r.tracks.filter((x) => x.key.startsWith("B"));
  const out: string[] = [];
  for (let k = 1; k < n; k++) {
    const a = r.all[0], b = r.all[k];
    const tracked = base.filter((x) => x.status[k] === "tracked").length;
    const gone = base.filter((x) => x.status[k] === "notDelineable").length;
    const fresh = r.tracks.filter((x) => !x.unconfirmed && x.start > 0 && x.start <= k);
    const freshOrgans = [...new Set(fresh.map((x) => organLabel(x.organ)).filter((o) => o !== "–"))];
    const parts = [
      t("{fu} gegenüber Basis {base}: TMTV {tmtv}, {tlgLabel} {tlg}, höchster SUVpeak {peak}.", {
        fu: tpName(r, k),
        base: tpName(r, 0),
        tmtv: arrow(a.tmtv, b.tmtv, 1, " ml"),
        tlgLabel: r.tlgLabel,
        tlg: arrow(a.tlg, b.tlg),
        peak: arrow(a.hottestSuvPeak, b.hottestSuvPeak, 2),
      }),
      t("Von {n} bestätigten Basisläsionen sind {tracked} weiter abgrenzbar und {gone} nicht mehr abgrenzbar.", { n: base.length, tracked, gone }),
      fresh.length
        ? t("Neue Läsionen: {n}{organs}.", { n: fresh.length, organs: freshOrgans.length ? ` (${freshOrgans.join(", ")})` : "" })
        : t("Keine neuen Läsionen."),
    ];
    const p = r.percist[k];
    if (p) parts.push(t("Einstufung PERCIST-ähnlich (orientierend, nicht validiert): {cat}.", { cat: `${p.result.category}${p.result.notes.length ? ` – ${p.result.notes.map((x) => t(x)).join("; ")}` : ""}` }));
    out.push(parts.join(" "));
  }
  return out;
}

/**
 * Lesion table and totals for pasting into a word processor: plain HTML with inline borders (no classes, no nested
 * markup) and a tab-separated text version for editors that do not accept HTML.
 */
export function followupClipboard(r: FollowupReport, withTable = true, withSummary = true): { html: string; text: string } {
  const n = r.timepoints.length;
  const head = [t("Läsion"), t("Organ"), ...r.timepoints.flatMap((_, k) => [`T${k + 1} ${t("Volumen (ml)")}`, `T${k + 1} SUVmax`]), t("Änderung Volumen"), t("Status")];
  const rows: string[][] = r.tracks
    .filter((x) => !x.unconfirmed)
    .map((x) => {
      const first = x.values[x.start], last = x.values[n - 1];
      return [
        x.key,
        organLabel(x.organ),
        ...x.values.flatMap((v, k) => (v ? [x.status[k] === "notDelineable" ? t("n. a.") : f(v.volumeMl, 1), f(v.suvMax, 1)] : ["–", "–"])),
        first && last && n - 1 > x.start ? pct(pctChange(first.volumeMl, last.volumeMl)) : "–",
        t(STATUS_LABEL[x.status[n - 1]]),
      ];
    });
  const sum = (label: string, pick: (s: { tmtv: number; tlg: number; lesions: number }) => number, d: number) => [
    label,
    "",
    ...r.all.flatMap((s) => [f(pick(s), d), ""]),
    pct(pctChange(pick(r.all[0]), pick(r.all[n - 1]))),
    "",
  ];
  const totalsRows = [sum(t("Läsionen gesamt"), (s) => s.lesions, 0), sum("TMTV (ml)", (s) => s.tmtv, 1), sum(`${r.tlgLabel} (ml·SUV)`, (s) => s.tlg, 1)];
  const summary = withSummary ? followupSummary(r) : [];
  const cell = (c: string, tag: "td" | "th") =>
    `<${tag} style="border:1px solid #000;padding:2px 5px;text-align:${tag === "th" ? "left" : "right"};${tag === "th" ? "font-weight:bold;" : ""}">${esc(c)}</${tag}>`;
  const tr = (cells: string[], tag: "td" | "th" = "td", bold = false) => `<tr${bold ? ' style="font-weight:bold"' : ""}>${cells.map((c, i) => ((i < 2 || i === cells.length - 1) && tag === "td" ? cell(c, "td").replace("text-align:right", "text-align:left") : cell(c, tag))).join("")}</tr>`;
  const table = withTable
    ? `<table style="border-collapse:collapse;font-size:10pt">${tr(head, "th")}${rows.map((x) => tr(x)).join("")}${totalsRows.map((x) => tr(x, "td", true)).join("")}</table>`
    : "";
  const html = `${withSummary ? `<p><b>${esc(t("Fazit"))}</b></p>${summary.map((s) => `<p>${esc(s)}</p>`).join("")}` : ""}${table}`;
  const text = [
    ...(withSummary ? [t("Fazit"), ...summary, ""] : []),
    ...(withTable ? [head, ...rows, ...totalsRows].map((x) => x.join("\t")) : []),
  ].join("\n");
  return { html, text };
}
