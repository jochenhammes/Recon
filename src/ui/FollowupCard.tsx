import { useEffect, useRef, useState } from "react";
import { type Track, pctChange } from "../tumor/followup";
import { type FollowupReport, STATUS_LABEL, followupSummary, locationOf, organLabel } from "../tumor/followupReport";
import { BigTable } from "./BigTable";
import { Card } from "./Card";
import { InfoText } from "./Info";
import type { Option } from "./NormalizationPanel";
import { ReportActions } from "./ReportActions";
import { activeReview, setActiveReview } from "./reviewFocus";

import { t } from "../i18n";

/** One step of the automatic workflow (registration, organs, lesions per time point). */
export interface WorkflowStep {
  key: string;
  label: string;
  state: "pending" | "running" | "done" | "skipped" | "error";
  detail?: string;
}

/** A time point: PET and the CT it was acquired with (registration, organ map). */
export interface Timepoint {
  petId: string;
  ctId: string | null;
}

export interface FollowupCardProps {
  /** PET datasets that can be time points (ordered by acquisition time). */
  pets: Option[];
  /** CT datasets (with date). */
  cts: Option[];
  /** Pre-selected time points (baseline first). */
  defaultTps: Timepoint[];
  /** CT acquired with a PET (same FrameOfReference/study/day), if any. */
  ctFor: (petId: string) => string | null;
  /** Threshold chosen in the tumor-burden card (null = none valid). */
  methodLabel: string | null;
  running: boolean;
  steps: WorkflowStep[];
  status: string | null;
  error: string | null;
  onRun: (tps: Timepoint[], maxMm: number, resegment: boolean) => void;
  onCancel: () => void;
  report: FollowupReport | null;
  onReview: (key: string, include: boolean) => void;
  onGoto: (key: string, tp?: number) => void;
  onCsv: () => void;
  onShowReport: () => void;
}

const MAX_TP = 4;
const f = (v: number | undefined, d = 1) => (v === undefined || !Number.isFinite(v) ? "–" : v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v: number) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${Math.round(v)} %` : "");
const STEP_ICON: Record<WorkflowStep["state"], string> = { pending: "○", running: "◐", done: "✓", skipped: "–", error: "✗" };
const hottest = (x: Track) => Math.max(...x.values.map((v) => (v && Number.isFinite(v.suvMax) ? v.suvMax : -Infinity)));

/**
 * Lesion follow-up over 1–4 PET/CT time points in one click: registration of the CTs onto the baseline CT, organ and
 * lesion segmentation of every time point, tracking, one joint review list and a copyable PERCIST-like report.
 */
export function FollowupCard(props: FollowupCardProps) {
  const [tps, setTps] = useState<Timepoint[] | null>(null);
  const [maxMm, setMaxMm] = useState("20");
  const [resegment, setResegment] = useState(false);
  const [cur, setCur] = useState<string | null>(null);
  const [owner] = useState(() => Symbol("followup-review"));
  const listRef = useRef<HTMLDivElement>(null);
  const chosen = (tps ?? props.defaultTps).filter((x) => props.pets.some((p) => p.id === x.petId));
  const distinct = new Set(chosen.map((x) => x.petId)).size === chosen.length;
  const canRun = !props.running && chosen.length >= 1 && distinct && !!props.methodLabel && Number(maxMm.replace(",", ".")) > 0;
  const r = props.report;

  const setAt = (k: number, patch: Partial<Timepoint>) => setTps(chosen.map((x, j) => (j === k ? { ...x, ...patch } : x)));

  // Joint review list: one row per track, hottest first.
  const list = r ? [...r.tracks].sort((a, b) => hottest(b) - hottest(a)) : [];
  const open = list.filter((x) => x.unconfirmed);
  const current = list.find((x) => x.key === cur) ?? open[0] ?? null;
  const step = (d: number) => {
    if (!list.length) return;
    const i = current ? list.indexOf(current) : -1;
    const next = list[(i + d + list.length) % list.length];
    setCur(next.key);
    props.onGoto(next.key);
  };
  const review = (include: boolean) => {
    if (!current) return;
    props.onReview(current.key, include);
    // Next open track after this one (the list keeps its order).
    const i = list.indexOf(current);
    const next = [...list.slice(i + 1), ...list.slice(0, i)].find((x) => x.unconfirmed);
    if (next) {
      setCur(next.key);
      props.onGoto(next.key);
    }
  };
  const latest = useRef({ step, review });
  latest.current = { step, review };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Only after this list was used last (the tumor card has its own list), no modifier, not typing in a field.
      if (activeReview() !== owner || !listRef.current?.offsetParent || e.ctrlKey || e.metaKey || e.altKey) return;
      const tg = e.target as HTMLElement;
      if (tg.closest("input, select, textarea, [contenteditable=true]")) return;
      if (e.key === "Enter" && tg.closest("button")) return;
      const L = latest.current;
      if (e.key === "ArrowRight") L.step(1);
      else if (e.key === "ArrowLeft") L.step(-1);
      else if (e.key === "Enter") L.review(true);
      else if (e.key === "Delete" || e.key === "Backspace") L.review(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [owner]);
  const pick = (key: string, tp?: number) => {
    setActiveReview(owner);
    setCur(key);
    props.onGoto(key, tp);
  };

  return (
    <Card
      title={<>{t("Verlauf (Follow-up)")}</>}
      persistKey="tumor-followup"
      defaultOpen={false}
      info={t("Ein Klick: Folge-CTs werden auf das Basis-CT registriert (die PETs wandern mit), Organe und Läsionen aller Zeitpunkte segmentiert und die Läsionen über die Zeitpunkte zugeordnet. Danach jede Läsion in einer gemeinsamen Liste prüfen. Bericht mit Volumen (MTV), SUV, TLG, TMTV je Läsion, Organ und Zeitpunkt und einer orientierenden PERCIST-ähnlichen Einstufung; mit nur einem Zeitpunkt als Ausgangsbefund.")}
      status={props.running ? { text: t("läuft"), tone: "run" } : r ? { text: t("{n} Zeitpunkte", { n: r.timepoints.length }), tone: "ok" } : null}
    >
      {chosen.map((x, k) => (
        <div key={k} style={{ display: "flex", gap: 6, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="field" style={{ flex: "1 1 140px", minWidth: 0 }}>
            {k === 0 ? t("Basis (T1) – PET") : t("T{n} – PET", { n: k + 1 })}
            <select value={x.petId} disabled={props.running} onChange={(e) => setAt(k, { petId: e.target.value, ctId: props.ctFor(e.target.value) })} style={{ width: "100%" }} title={props.pets.find((p) => p.id === x.petId)?.label}>
              {props.pets.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.label)}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ flex: "1 1 140px", minWidth: 0 }}>
            {t("CT")}
            <select value={x.ctId ?? ""} disabled={props.running} onChange={(e) => setAt(k, { ctId: e.target.value || null })} style={{ width: "100%" }} title={props.cts.find((c) => c.id === x.ctId)?.label}>
              <option value="">{t("ohne CT")}</option>
              {props.cts.map((c) => (
                <option key={c.id} value={c.id}>
                  {t(c.label)}
                </option>
              ))}
            </select>
          </label>
          {k >= 1 && (
            <button className="icon-btn small" title={t("Zeitpunkt entfernen")} disabled={props.running} onClick={() => setTps(chosen.filter((_, j) => j !== k))}>
              −
            </button>
          )}
        </div>
      ))}
      {chosen.length < MAX_TP && props.pets.length > chosen.length && (
        <button
          className="secondary-btn"
          disabled={props.running}
          onClick={() => {
            const p = props.pets.find((q) => !chosen.some((c) => c.petId === q.id))!.id;
            setTps([...chosen, { petId: p, ctId: props.ctFor(p) }]);
          }}
        >
          {t("+ Zeitpunkt (max. 4)")}
        </button>
      )}
      {!distinct && <p className="tool-hint">{t("Jeder Zeitpunkt braucht ein eigenes PET.")}</p>}
      {chosen.length > 1 && chosen.some((x) => !x.ctId) && <p className="tool-hint">{t("Ohne CT keine automatische Registrierung und Organkarte – die Zuordnung nutzt dann die aktuelle Lage.")}</p>}
      <p className="tool-hint">
        {t("Schwelle (aus Karte „Tumorlast“)")}: <b>{props.methodLabel ?? t("keine gültige Schwelle")}</b>
      </p>
      <label className="field">
        {t("Maximaler Abstand für die Zuordnung (mm)")}
        <input value={maxMm} disabled={props.running} onChange={(e) => setMaxMm(e.target.value)} />
      </label>
      <label className="check-row">
        <input type="checkbox" checked={resegment} disabled={props.running} onChange={(e) => setResegment(e.target.checked)} />
        {t("Läsionen neu segmentieren (Prüfentscheidungen gehen verloren)")}
      </label>
      <div className="button-row" style={{ flexWrap: "wrap" }}>
        <button className="primary-btn" disabled={!canRun} onClick={() => props.onRun(chosen, Number(maxMm.replace(",", ".")), resegment)}>
          {chosen.length > 1 ? t("Alles automatisch") : t("Ausgangsbefund erstellen")}
        </button>
        {props.running && (
          <button className="secondary-btn" onClick={props.onCancel}>
            {t("Abbrechen")}
          </button>
        )}
      </div>
      {props.steps.length > 0 && (
        <ul style={{ listStyle: "none", padding: 0, margin: "4px 0" }}>
          {props.steps.map((st) => (
            <li key={st.key} className="tool-hint" data-state={st.state} style={{ margin: "1px 0" }}>
              <span style={{ display: "inline-block", width: "1.4em" }}>{STEP_ICON[st.state]}</span>
              {st.label}
              {st.detail && <span style={{ opacity: 0.7 }}> · {st.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {props.status && <p className="tool-hint">{props.status}</p>}
      {props.error && <div className="error-banner">{props.error}</div>}

      {list.length > 0 && (
        <div className="review-box" ref={listRef} onPointerDown={() => setActiveReview(owner)}>
          <div className="review-head">
            <strong>{t("Läsionen prüfen")}</strong>
            <span>{t("{x} von {y} geprüft", { x: list.length - open.length, y: list.length })}</span>
          </div>
          {current && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <button className="icon-btn small" title={t("Vorherige Läsion (←)")} onClick={() => step(-1)}>
                ◀
              </button>
              <span style={{ flex: "1 1 120px", minWidth: 0 }}>
                <b>{current.key}</b> {locationOf(current)}
                {!current.unconfirmed && " ✓"}
              </span>
              <button className="icon-btn small" title={t("Bestätigen (Enter) – gilt für alle Zeitpunkte")} aria-label={t("Läsion bestätigen")} onClick={() => review(true)}>
                ✓
              </button>
              <button className="icon-btn small" title={t("Verwerfen (Entf) – gilt für alle Zeitpunkte")} aria-label={t("Läsion verwerfen")} onClick={() => review(false)}>
                ✗
              </button>
              <button className="icon-btn small" title={t("Nächste Läsion (→)")} onClick={() => step(1)}>
                ▶
              </button>
            </div>
          )}
          <div style={{ maxHeight: 220, overflowY: "auto" }}>
            <table className="region-table">
              <thead>
                <tr>
                  <th>{t("Läsion")}</th>
                  {(r?.timepoints ?? []).map((_, k) => (
                    <th key={k}>T{k + 1}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.key} className={`clickable${x.key === current?.key ? " focus-row" : ""}`} onClick={() => pick(x.key)}>
                    <td>
                      <span className="review-cell">{x.unconfirmed ? "·" : "✓"}</span> {x.key}
                      {x.organMismatch && <span title={t("Organ zwischen den Zeitpunkten verschieden")}> ⚠</span>}
                      <div className="tool-hint" style={{ margin: 0, whiteSpace: "normal" }}>
                        {locationOf(x)}
                      </div>
                    </td>
                    {x.values.map((v, k) => (
                      <td
                        key={k}
                        title={t(STATUS_LABEL[x.status[k]])}
                        style={x.status[k] === "notDelineable" ? { opacity: 0.6 } : undefined}
                        onClick={(e) => {
                          if (!v || x.status[k] === "notDelineable") return;
                          e.stopPropagation();
                          pick(x.key, k);
                        }}
                      >
                        {v ? (x.status[k] === "notDelineable" ? t("n. a.") : `${f(v.volumeMl)} ml`) : "–"}
                        {v && <div className="tool-hint" style={{ margin: 0 }}>SUV {f(v.suvMax, 1)}</div>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tool-hint">{t("← → blättern, Enter bestätigen, Entf verwerfen; Klick auf einen Wert zeigt die Läsion in diesem Zeitpunkt. Gezählt werden nur bestätigte Läsionen.")}</p>
        </div>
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

          <h4 className="subheading">{t("Bewertung (orientierend)")}</h4>
          {followupSummary(r).map((x, k) => (
            <p key={k}>
              <b>{x}</b>
            </p>
          ))}
          <ReportActions report={r} onShowReport={props.onShowReport} onCsv={props.onCsv} />
        </>
      )}
    </Card>
  );
}
