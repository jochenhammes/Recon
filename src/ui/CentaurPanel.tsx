import { useRef, useState } from "react";
import { BigTable } from "./BigTable";
import { Card } from "./Card";
import { InfoText } from "./Info";
import type { Option } from "./NormalizationPanel";
import { CUT_POINTS, MR_VALIDATION, TRACERS, TRACER_LABELS, TRACER_WINDOWS, type CentaurResult, type Tracer } from "../centaur/centaur";
import { ROI_LABELS, type RoiMean } from "../centaur/rois";

import { t, tk } from "../i18n";

const TAU_GROUP = { low: tk("niedrig"), medium: tk("mittel"), high: tk("hoch") };

export interface CentaurOutcome {
  result: CentaurResult;
  means: RoiMean[];
  datasetLabel: string;
  warnings: string[];
  seconds: number;
}

export interface CentaurPanelProps {
  roisLoaded: string | null;
  onLoadRois: (files: File[]) => void;
  pets: Option[];
  defaultPetId: string | null;
  t1s: Option[];
  defaultT1Id: string | null;
  /** Tracer guessed from the PET's DICOM header, if any. */
  guessTracer: (petId: string) => Tracer | null;
  running: boolean;
  status: string | null;
  onRun: (petId: string, t1Id: string, tracer: Tracer) => void;
  onCancel: () => void;
  outcome: CentaurOutcome | null;
  error: string | null;
}

const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");

const STAGE_LABELS: Record<string, string> = {
  "A+T2-": "A+T2−",
  "A+T2MTL+": "A+T2MTL+",
  "A+T2MOD+": "A+T2MOD+",
  "A+T2HIGH+": "A+T2HIGH+",
};

/** CenTauR (CTR) quantification of tau PET: MR route, validated on the GAAIN reference data. */
export function CentaurPanel(props: CentaurPanelProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const released = TRACERS.filter((x) => MR_VALIDATION[x].released);
  const [petId, setPetId] = useState<string | null>(null);
  const [t1Id, setT1Id] = useState<string | null>(null);
  const [tracerChoice, setTracer] = useState<Tracer | null>(null);
  const pet = props.pets.find((p) => p.id === petId) ?? props.pets.find((p) => p.id === props.defaultPetId) ?? props.pets[0] ?? null;
  const t1 = props.t1s.find((p) => p.id === t1Id) ?? props.t1s.find((p) => p.id === props.defaultT1Id) ?? props.t1s[0] ?? null;
  const guessed = pet ? props.guessTracer(pet.id) : null;
  const tracer: Tracer = tracerChoice ?? (guessed && released.includes(guessed) ? guessed : "FTP");
  const v = MR_VALIDATION[tracer];
  const win = TRACER_WINDOWS[tracer];
  const canRun = !!props.roisLoaded && !!pet && !!t1 && !props.running;
  const o = props.outcome;
  const meta = o?.result.rois.find((r) => r.roi === "MetaTemporal");

  return (
    <Card
      title={<>{t("CenTauR (Tau-PET)")}</>}
      info={t(
        "Tau-Last auf der CenTauR-Skala (CTR; Moscoso Rial, Leuzy et al., Alzheimers Dement 2026): 0 = kognitiv Gesunde ohne Amyloid und Tau, 100 = typische Alzheimer-Demenz. SUVR in fünf CenTauR-ROIs zur unteren Kleinhirnrinde, umgerechnet mit den Gleichungen des Joint Propagation Model.",
      )}
      status={props.running ? { text: t("läuft"), tone: "run" } : meta ? { text: `${Math.round(meta.ctr)} CTR`, tone: "ok" } : null}
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        accept=".zip,.nii,.gz"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          if (files.length) props.onLoadRois(files);
          e.target.value = "";
        }}
      />
      <div className="button-row">
        <button className="secondary-btn" onClick={() => fileInput.current?.click()}>
          {props.roisLoaded ? t("ROIs ersetzen …") : t("CenTauR-ROIs laden …")}
        </button>
      </div>
      {props.roisLoaded ? (
        <p className="tool-hint">{props.roisLoaded}</p>
      ) : (
        <InfoText
          details={
            <>
              {t("Die ROIs werden nicht mitgeliefert (GAAIN-Nutzungsbedingungen). Benötigt wird das Paket „CenTauR_Pipelines_ROIs“ von")}{" "}
              <a href="https://www.gaain.org/centaur-project" target="_blank" rel="noreferrer">
                GAAIN
              </a>
              {t(": entweder die ZIP-Datei oder die NIfTI-Dateien aus ROIs/CenTauR_to_MNI_nLin (fünf ROIs und die Referenz, alle auf einmal auswählen).")}
            </>
          }
        >
          {t("CenTauR-ROIs von GAAIN laden (ZIP oder NIfTI aus ROIs/CenTauR_to_MNI_nLin).")}
        </InfoText>
      )}

      <label className="field">
        {t("Tracer")}
        <select value={tracer} disabled={props.running} onChange={(e) => setTracer(e.target.value as Tracer)}>
          {released.map((x) => (
            <option key={x} value={x}>
              {TRACER_LABELS[x]}
              {MR_VALIDATION[x].status === "unvalidated" ? ` (${t("nicht validiert")})` : ` (Level ${MR_VALIDATION[x].status})`}
            </option>
          ))}
        </select>
      </label>
      {v.status === "unvalidated" ? <div className="warning-banner">{t(v.note)}</div> : <p className="tool-hint">{t(v.note)}</p>}
      {win && <p className="tool-hint">{t("Standard-Aufnahmefenster: {a}–{b} min p. i.", { a: win[0], b: win[1] })}</p>}

      <label className="field">
        PET
        <select value={pet?.id ?? ""} disabled={props.running} onChange={(e) => setPetId(e.target.value)}>
          {props.pets.map((p) => (
            <option key={p.id} value={p.id}>
              {t(p.label)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        {t("T1-MRT")}
        <select value={t1?.id ?? ""} disabled={props.running} onChange={(e) => setT1Id(e.target.value)}>
          {props.t1s.map((p) => (
            <option key={p.id} value={p.id}>
              {t(p.label)}
            </option>
          ))}
        </select>
      </label>
      <p className="tool-hint">
        {t(
          "PET → T1 rigide, Gehirnsegmentierung (FastSurferVINN), Verformung in den MNI-Raum über die Gewebesegmentierung, ROIs zurück in den Raum des Probanden und dort gemessen – wie die CenTauR-Standardmethode. Dauer: einige Minuten (Segmentierung).",
        )}
      </p>
      {!props.t1s.length && <p className="tool-hint">{t("Für CenTauR wird ein T1-MRT benötigt (PET-only und CT folgen).")}</p>}
      {!props.running ? (
        <button className="primary-btn" disabled={!canRun} onClick={() => pet && t1 && props.onRun(pet.id, t1.id, tracer)}>
          {t("CenTauR bestimmen")}
        </button>
      ) : (
        <button className="secondary-btn" onClick={props.onCancel}>
          {t("Abbrechen")}
        </button>
      )}
      {props.status && <p className="tool-hint">{props.status}</p>}
      {props.error && <div className="error-banner">{props.error}</div>}

      {o && (
        <div className="centiloid-result">
          <p className="tool-hint">
            {o.datasetLabel} · {TRACER_LABELS[o.result.tracer]} · {o.result.level ? `Level ${o.result.level}` : t("nicht validiert")} · {fmt(o.seconds / 60, 1)} min
          </p>
          {o.warnings.map((w) => (
            <div key={w} className="warning-banner">
              {w}
            </div>
          ))}
          <BigTable title={t("CenTauR – {datasetLabel}", { datasetLabel: o.datasetLabel })}>
            <table className="region-table">
              <thead>
                <tr>
                  <th>ROI</th>
                  <th>ml</th>
                  <th>SUVR</th>
                  {o.result.level === "B" && <th>{t("SUVR Std.")}</th>}
                  <th>CTR</th>
                </tr>
              </thead>
              <tbody>
                {o.result.rois.map((r) => (
                  <tr key={r.roi}>
                    <td>{t(ROI_LABELS[r.roi])}</td>
                    <td>{fmt(o.means.find((m) => m.name === r.roi)?.volumeMl ?? NaN, 0)}</td>
                    <td>{fmt(r.suvr, 3)}</td>
                    {o.result.level === "B" && <td>{fmt(r.suvrStd, 3)}</td>}
                    <td>
                      {fmt(r.ctr, 1)}
                      {r.ctrRange && <span className="tool-hint"> ({fmt(r.ctrRange[0], 0)} … {fmt(r.ctrRange[1], 0)})</span>}
                    </td>
                  </tr>
                ))}
                <tr className="reference-row">
                  <td>{t(ROI_LABELS.Reference)}</td>
                  <td>{fmt(o.means.find((m) => m.name === "Reference")?.volumeMl ?? NaN, 0)}</td>
                  <td colSpan={o.result.level === "B" ? 3 : 2}>{t("Mittel {v}", { v: fmt(o.result.reference, 3) })}</td>
                </tr>
              </tbody>
            </table>
          </BigTable>
          <BigTable title={t("CenTauR – Einordnung")}>
            <table className="region-table">
              <tbody>
                {CUT_POINTS.map((c) => (
                  <tr key={c.id}>
                    <td>{t(c.label)}</td>
                    <td>
                      {t(ROI_LABELS[c.roi])} ≥ {fmt(c.ctr, 1)} CTR
                    </td>
                    <td>
                      {o.result.flags[c.id] === undefined ? "–" : o.result.flags[c.id] ? t("ja") : t("nein")}
                      {o.result.borderline[c.id] && <strong> · {t("grenzwertig")}</strong>}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>{t("Biologisches Stadium (nur bei Amyloid-positiv)")}</td>
                  <td colSpan={2}>
                    {o.result.stage ? STAGE_LABELS[o.result.stage] : "–"}
                    {o.result.stageBorderline && <strong> · {t("grenzwertig")}</strong>}
                  </td>
                </tr>
                <tr>
                  <td>{t("Tau-Gruppe (TRAILBLAZER-ALZ)")}</td>
                  <td colSpan={2}>
                    {o.result.tauGroup ? t(TAU_GROUP[o.result.tauGroup]) : "–"}
                    {o.result.tauGroupBorderline && <strong> · {t("grenzwertig")}</strong>}
                  </td>
                </tr>
              </tbody>
            </table>
          </BigTable>
          {o.result.uncertainty && (
            <p className="tool-hint">
              {t("Nicht validierter Tracer: In Klammern der CTR-Bereich für SUVR ± {p} % (Abweichung der App von der Standardmethode bei MK-6240 und Flortaucipir: 0–3 %). „Grenzwertig“: Die Einordnung kann innerhalb dieses Bereichs kippen.", { p: Math.round(o.result.uncertainty * 100) })}
            </p>
          )}
          <p className="tool-hint">
            {t("Cut-points aus Tabelle 2 des Papers; die Reihenfolge der Stadien ist unsere Lesart. Für Forschungszwecke, kein Medizinprodukt.")}
          </p>
        </div>
      )}
    </Card>
  );
}
