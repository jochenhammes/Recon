import { useState } from "react";
import { pctChange } from "../tumor/followup";
import { type FollowupReport, STATUS_LABEL, followupClipboard, followupSummary, locationOf, organLabel } from "../tumor/followupReport";
import { BigTable } from "./BigTable";
import { Card } from "./Card";
import { InfoText } from "./Info";
import type { Option } from "./NormalizationPanel";

import { t } from "../i18n";

/** A new lesion of a follow-up time point awaiting the reader's decision. */
export interface PendingLesion {
  key: string;
  tp: number;
  entryId: string;
  lesionId: number;
  label: string;
}

export interface FollowupCardProps {
  /** PET datasets that can be time points (ordered by acquisition time). */
  pets: Option[];
  /** Pre-selected time points (baseline first). */
  defaultIds: string[];
  /** Baseline state from the tumor-burden card. */
  baseInfo: (id: string) => { segmented: boolean; confirmed: number };
  /** Time point not registered to the baseline (hint). */
  unregistered: (baseId: string, id: string) => boolean;
  running: boolean;
  status: string | null;
  error: string | null;
  onRun: (ids: string[], maxMm: number) => void;
  report: FollowupReport | null;
  pending: PendingLesion[];
  onReview: (p: PendingLesion, include: boolean) => void;
  onGoto: (key: string, tp: number) => void;
  onCsv: () => void;
  onShowReport: () => void;
}

const MAX_TP = 4;
const f = (v: number | undefined, d = 1) => (v === undefined || !Number.isFinite(v) ? "–" : v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v: number) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${Math.round(v)} %` : "");

/** Lesion follow-up over 2–4 time points: tracking of the confirmed baseline lesions, new lesions, totals, PERCIST-like category. */
export function FollowupCard(props: FollowupCardProps) {
  const [ids, setIds] = useState<string[] | null>(null);
  const [maxMm, setMaxMm] = useState("20");
  const [copied, setCopied] = useState<string | null>(null);
  const chosen = (ids ?? props.defaultIds).filter((id) => props.pets.some((p) => p.id === id));
  const baseId = chosen[0] ?? null;
  const base = baseId ? props.baseInfo(baseId) : null;
  const distinct = new Set(chosen).size === chosen.length;
  const canRun = !props.running && chosen.length >= 2 && distinct && !!base?.segmented && base.confirmed > 0 && Number(maxMm.replace(",", ".")) > 0;
  const r = props.report;

  const setAt = (k: number, id: string) => setIds(chosen.map((x, j) => (j === k ? id : x)));

  /** Copies table and/or summary as formatted HTML (word processors) plus tab-separated text. */
  async function copy(withTable: boolean, withSummary: boolean, what: string) {
    if (!r) return;
    const { html, text } = followupClipboard(r, withTable, withSummary);
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      } else await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied(t("Kopieren nicht möglich – Browser erlaubt keinen Zugriff auf die Zwischenablage."));
    }
    setTimeout(() => setCopied(null), 4000);
  }
  return (
    <Card
      title={<>{t("Verlauf (Follow-up)")}</>}
      persistKey="tumor-followup"
      defaultOpen={false}
      info={t("Vergleicht 2 bis 4 Zeitpunkte: die im Basiszeitpunkt bestätigten Läsionen werden über die Registrierung nachverfolgt, Folgezeitpunkte mit derselben Methode segmentiert; neue Läsionen müssen bestätigt werden. Bericht mit Volumen (MTV), SUV, TLG, TMTV je Läsion, Organ und Zeitpunkt sowie einer orientierenden PERCIST-ähnlichen Einstufung.")}
      status={props.running ? { text: t("läuft"), tone: "run" } : r ? { text: t("{n} Zeitpunkte", { n: r.timepoints.length }), tone: "ok" } : null}
    >
      {chosen.map((id, k) => (
        <div key={k}>
          <div style={{ display: "flex", gap: 6, alignItems: "flex-end" }}>
            <label className="field" style={{ flex: 1, minWidth: 0 }}>
              {k === 0 ? t("Basis (T1)") : t("Zeitpunkt T{n}", { n: k + 1 })}
              <select value={id} disabled={props.running} onChange={(e) => setAt(k, e.target.value)} style={{ width: "100%" }} title={props.pets.find((p) => p.id === id)?.label}>
                {props.pets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {t(p.label)}
                  </option>
                ))}
              </select>
            </label>
            {k >= 2 && (
              <button className="icon-btn small" title={t("Zeitpunkt entfernen")} disabled={props.running} onClick={() => setIds(chosen.filter((_, j) => j !== k))}>
                −
              </button>
            )}
          </div>
          {k > 0 && baseId && props.unregistered(baseId, id) && <p className="tool-hint">{t("Nicht zur Basis registriert? Zuordnung nutzt die aktuelle Lage – ggf. zuerst koregistrieren.")}</p>}
        </div>
      ))}
      {chosen.length < MAX_TP && props.pets.length > chosen.length && (
        <button className="secondary-btn" disabled={props.running} onClick={() => setIds([...chosen, props.pets.find((p) => !chosen.includes(p.id))!.id])}>
          {t("+ Zeitpunkt (max. 4)")}
        </button>
      )}
      {!distinct && <p className="tool-hint">{t("Jeder Zeitpunkt braucht ein eigenes PET.")}</p>}
      {base && !base.segmented && <p className="tool-hint">{t("Basis zuerst in der Karte „Tumorlast“ segmentieren und die Läsionen bestätigen (✓).")}</p>}
      {base?.segmented && base.confirmed === 0 && <p className="tool-hint">{t("In der Basis ist noch keine Läsion bestätigt (✓) – nur bestätigte Läsionen werden nachverfolgt.")}</p>}
      <label className="field">
        {t("Maximaler Abstand für die Zuordnung (mm)")}
        <input value={maxMm} disabled={props.running} onChange={(e) => setMaxMm(e.target.value)} />
      </label>
      <button className="primary-btn" disabled={!canRun} onClick={() => props.onRun(chosen, Number(maxMm.replace(",", ".")))}>
        {t("Verlauf berechnen")}
      </button>
      {props.status && <p className="tool-hint">{props.status}</p>}
      {props.error && <div className="error-banner">{props.error}</div>}

      {props.pending.length > 0 && (
        <>
          <h4 className="subheading">{t("Neue Läsionen prüfen ({n})", { n: props.pending.length })}</h4>
          {props.pending.map((p) => (
            <div key={`${p.entryId}:${p.lesionId}`} style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 0" }}>
              <button className="link-btn" style={{ whiteSpace: "nowrap" }} title={t("Fadenkreuz zur Läsion")} onClick={() => props.onGoto(p.key, p.tp)}>
                {p.key}
              </button>
              <span className="tool-hint" style={{ flex: 1, minWidth: 0, margin: 0 }}>
                {p.label}
              </span>
              <button className="icon-btn small" style={{ marginBottom: 0, flex: "none" }} title={t("Läsion bestätigen")} aria-label={t("Läsion bestätigen")} onClick={() => props.onReview(p, true)}>
                ✓
              </button>
              <button className="icon-btn small" style={{ marginBottom: 0, flex: "none" }} title={t("Läsion verwerfen")} aria-label={t("Läsion verwerfen")} onClick={() => props.onReview(p, false)}>
                ✗
              </button>
            </div>
          ))}
        </>
      )}

      {r && (
        <>
          <h4 className="subheading">{t("Gesamt je Zeitpunkt")}</h4>
          <BigTable title={t("Läsionsverlauf – Gesamt")} onCsv={props.onCsv}>
            <table className="region-table">
              <thead>
                <tr>
                  <th />
                  {r.timepoints.map((tp, k) => (
                    <th key={k} title={tp.label}>
                      T{k + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    [t("Läsionen"), (k: number) => r.all[k].lesions, 0],
                    ["TMTV ml", (k: number) => r.all[k].tmtv, 1],
                    [r.tlgLabel, (k: number) => r.all[k].tlg, 1],
                    [t("SUVpeak max"), (k: number) => r.all[k].hottestSuvPeak, 2],
                    ...r.organs.map((o) => [`TMTV ${organLabel(o.organ)}`, (k: number) => o.totals[k].tmtv, 1] as const),
                  ] as const
                ).map(([label, get, d]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    {r.timepoints.map((_, k) => (
                      <td key={k}>
                        {f(get(k), d)}
                        {k > 0 && d > 0 && <span className="tool-hint"> {pct(pctChange(get(0), get(k)))}</span>}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <td>{t("neu (bestätigt)")}</td>
                  {r.all.map((s, k) => (
                    <td key={k}>{k ? s.newConfirmed : "–"}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </BigTable>

          {r.percist.some(Boolean) && (
            <>
              <h4 className="subheading">{t("Einstufung (PERCIST-ähnlich, orientierend)")}</h4>
              {r.percist.map(
                (p, k) =>
                  p && (
                    <p key={k} className="tool-hint">
                      <b>
                        T{k + 1}: {p.result.category}
                      </b>{" "}
                      – {p.unit}peak {f(p.baseline, 2)} → {f(p.followup, 2)} ({pct(p.result.changePct)}){p.result.notes.length ? ` · ${p.result.notes.map((x) => t(x)).join("; ")}` : ""}
                    </p>
                  ),
              )}
              <InfoText details={t("Vereinfacht nach PERCIST 1.0: SULpeak der heißesten Läsion (Basis und Folgezeitpunkt, ggf. verschiedene Läsionen), PMR bei Abnahme ≥ 30 % und ≥ 0,8, PMD bei Zunahme ≥ 30 % und ≥ 0,8 oder bestätigter neuer Läsion, CMR ohne abgrenzbare Läsion bei Aufnahme ≤ Leber. Ohne Körpergröße/Geschlecht im Header wird SUVpeak verwendet. Nicht validiert, ersetzt keine Befundung.")}>
                {t("Orientierend, nicht validiert")}
              </InfoText>
            </>
          )}

          <h4 className="subheading">{t("Läsionen")}</h4>
          <BigTable title={t("Läsionsverlauf – Läsionen")} onCsv={props.onCsv}>
            <table className="region-table">
              <thead>
                <tr>
                  <th>{t("Läsion")}</th>
                  {r.timepoints.map((_, k) => (
                    <th key={k}>T{k + 1}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.tracks
                  .filter((x) => !x.unconfirmed)
                  .map((x) => (
                    <tr key={x.key}>
                      <td>
                        <button className="link-btn" onClick={() => props.onGoto(x.key, x.start)}>
                          {x.key}
                        </button>
                        {x.organMismatch && <span title={t("Organ zwischen den Zeitpunkten verschieden")}> ⚠</span>}
                        <div className="tool-hint" style={{ margin: 0, whiteSpace: "normal" }}>
                          {locationOf(x)}
                        </div>
                      </td>
                      {x.values.map((v, k) => (
                        <td key={k} title={t(STATUS_LABEL[x.status[k]])} style={x.status[k] === "notDelineable" ? { opacity: 0.6 } : undefined}>
                          {v ? (x.status[k] === "notDelineable" ? t("n. a.") : `${f(v.volumeMl)} ml`) : "–"}
                          {v && <div className="tool-hint" style={{ margin: 0 }}>SUV {f(v.suvMax, 1)}</div>}
                        </td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </BigTable>
          <p className="tool-hint">{t("B = bestätigte Basisläsion, N = neue Läsion; je Zeitpunkt Volumen (MTV) und SUVmax; „n. a.“ = nicht mehr abgrenzbar (SUV im übertragenen Basis-VOI).")}</p>

          {r.timepoints.length > 1 && (
            <>
              <h4 className="subheading">{t("Bewertung (orientierend)")}</h4>
              {followupSummary(r).map((x, k) => (
                <p key={k}>
                  <b>{x}</b>
                </p>
              ))}
            </>
          )}
          <div className="button-row" style={{ flexWrap: "wrap" }}>
            <button className="secondary-btn" title={t("Läsionstabelle mit Summen und Bewertung für Word, Pages oder LibreOffice")} onClick={() => void copy(true, true, t("Tabelle und Bewertung kopiert"))}>
              {t("Tabelle + Bewertung kopieren")}
            </button>
            <button className="secondary-btn" onClick={() => void copy(true, false, t("Tabelle kopiert"))}>
              {t("Tabelle kopieren")}
            </button>
            <button className="secondary-btn" onClick={() => void copy(false, true, t("Bewertung kopiert"))}>
              {t("Bewertung kopieren")}
            </button>
          </div>
          {copied && <p className="tool-hint">{copied}</p>}
          <div className="button-row" style={{ flexWrap: "wrap" }}>
            <button className="secondary-btn" onClick={props.onShowReport}>
              {t("Bericht anzeigen")}
            </button>
            <button className="secondary-btn" onClick={props.onCsv}>
              CSV
            </button>
          </div>
        </>
      )}
    </Card>
  );
}
