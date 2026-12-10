import { useState } from "react";
import { BigTable } from "./BigTable";
import { Card } from "./Card";
import { InfoText } from "./Info";
import type { Option } from "./NormalizationPanel";
import type { Covariates, Sex } from "../thickness/normative";
import { modelFieldT, type ThicknessRow, type ThicknessTable } from "../thickness/report";

import { t } from "../i18n";

export interface ThicknessOutcome {
  datasetLabel: string;
  table: ThicknessTable;
  /** Profile the norms were evaluated for (null: no normative comparison). */
  covariates: Covariates | null;
  /** Whether MNI-space maps were created. */
  mni: boolean;
  backend: string;
  seconds: number;
  warnings: string[];
  /** Segmentation and thickness taken from the previous run of the same T1. */
  reused?: boolean;
}

export interface NormInfo {
  subjects: number;
  ageRange: [number, number];
}

export interface ThicknessPanelProps {
  t1s: Option[];
  defaultT1Id: string | null;
  /** Age/sex/field strength from the dataset's header (DICOM), as far as known. */
  covariatesFor: (t1Id: string) => Partial<Covariates>;
  /** Bundled IXI norms (null while checking, false when not shipped). */
  norms: NormInfo | false | null;
  running: boolean;
  progress: { stage: string; fraction: number | null; step: string } | null;
  onRun: (t1Id: string, covariates: Covariates | null, mni: boolean) => void;
  onCancel: () => void;
  outcome: ThicknessOutcome | null;
  error: string | null;
}

const fmt = (v: number | undefined, d = 2) => (v !== undefined && Number.isFinite(v) ? v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");
const fmtZ = (z: number | undefined) => (z !== undefined && Number.isFinite(z) ? (z < 0 ? "−" : "+") + fmt(Math.abs(z), 1) : "–");

/** "ctx-lh-superiorfrontal" → "links · superiorfrontal" */
function regionName(name: string): string {
  const m = /^ctx-(lh|rh)-(.+)$/.exec(name);
  return m ? `${m[1] === "lh" ? t("links") : t("rechts")} · ${m[2]}` : name;
}

/** Cortical thickness from a T1 MRI: segmentation (FastSurferVINN), Laplace thickness, MNI transfer and IXI norms. */
export function ThicknessPanel(props: ThicknessPanelProps) {
  const [t1Id, setT1Id] = useState<string | null>(null);
  const [mni, setMni] = useState(true);
  // user input per dataset (header values are the default)
  const [edits, setEdits] = useState<Record<string, { age?: string; sex?: Sex | ""; fieldT?: string }>>({});
  const t1 = props.t1s.find((p) => p.id === t1Id) ?? props.t1s.find((p) => p.id === props.defaultT1Id) ?? props.t1s[0] ?? null;
  const header = t1 ? props.covariatesFor(t1.id) : {};
  const e = (t1 && edits[t1.id]) || {};
  const ageText = e.age ?? (header.age !== undefined ? String(Math.round(header.age)) : "");
  const sex = e.sex ?? header.sex ?? "";
  const fieldText = e.fieldT ?? (header.fieldT !== undefined ? String(modelFieldT(header.fieldT)) : "");
  const age = parseFloat(ageText.replace(",", "."));
  const fieldT = parseFloat(fieldText);
  const set = (patch: (typeof edits)[string]) => t1 && setEdits({ ...edits, [t1.id]: { ...e, ...patch } });
  const normsReady = !!props.norms && mni;
  const covComplete = Number.isFinite(age) && age > 0 && (sex === "f" || sex === "m") && Number.isFinite(fieldT);
  const covariates: Covariates | null = normsReady && covComplete ? { age, sex: sex as Sex, fieldT } : null;
  const outside = props.norms && covComplete ? age < props.norms.ageRange[0] || age > props.norms.ageRange[1] : false;
  const o = props.outcome;
  const p = props.progress;
  const hasNorm = !!o?.covariates;

  const row = (r: ThicknessRow, summary = false) => (
    <tr key={`${summary ? "s" : "r"}${r.label}`} className={summary ? "reference-row" : undefined}>
      <td>{summary ? r.name : regionName(r.name)}</td>
      <td>{fmt(r.mean)}</td>
      {hasNorm && <td>{fmt(r.expected)}</td>}
      {hasNorm && <td style={r.z !== undefined && r.z <= -2 ? { color: "var(--danger, #c0392b)", fontWeight: 600 } : undefined}>{fmtZ(r.z)}</td>}
      <td>{fmt(r.volumeMl, 1)}</td>
    </tr>
  );

  return (
    <Card
      title={<>{t("Kortexdicke")}</>}
      persistKey="thickness"
      info={t(
        "Kortexdicke aus einem T1-MRT: Gehirnsegmentierung mit FastSurferVINN (DKT-Atlas) im Browser, Dicke nach der Laplace-Methode (Weglänge zwischen weißer Substanz und Oberfläche), regionale Mittelwerte über die mittlere Kortexschicht. Optional: Übertragung in den MNI-Raum und Vergleich mit Normdaten gesunder Kontrollen (IXI) als z-Karte und regionale z-Werte. Forschungswerkzeug, nicht für die Diagnostik zugelassen.",
      )}
      status={props.running ? { text: t("läuft"), tone: "run" } : o ? { text: `${fmt(o.table.summary[0].mean)} mm`, tone: "ok" } : null}
    >
      {!props.t1s.length ? (
        <p className="tool-hint">{t("Zuerst ein T1-gewichtetes MRT laden (3D, möglichst MPRAGE/SPGR, ca. 1 mm).")}</p>
      ) : (
        <>
          <label className="field">
            T1
            <select value={t1?.id ?? ""} disabled={props.running} onChange={(ev) => setT1Id(ev.target.value)}>
              {props.t1s.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={mni} disabled={props.running} onChange={(ev) => setMni(ev.target.checked)} />
            {t("Auch im MNI-Raum (Normalisierung, für Gruppenvergleiche und Normdaten)")}
          </label>
          {mni &&
            (props.norms === false ? (
              <InfoText details={t("Die Normkarten werden getrennt erzeugt (scripts/normative) und sind in dieser Version noch nicht enthalten. Die Dicke wird trotzdem im Patienten- und MNI-Raum berechnet.")}>
                {t("Normdaten (IXI) nicht enthalten")}
              </InfoText>
            ) : props.norms ? (
              <>
                <p className="tool-hint">
                  {t("Normdaten: IXI, {n} gesunde Erwachsene, {a}–{b} Jahre, 1,5 T und 3 T.", { n: props.norms.subjects, a: Math.round(props.norms.ageRange[0]), b: Math.round(props.norms.ageRange[1]) })}
                </p>
                <div className="inline-fields">
                  <label className="field">
                    {t("Alter")}
                    <input value={ageText} inputMode="decimal" disabled={props.running} onChange={(ev) => set({ age: ev.target.value })} />
                  </label>
                  <label className="field">
                    {t("Geschlecht")}
                    <select value={sex} disabled={props.running} onChange={(ev) => set({ sex: ev.target.value as Sex | "" })}>
                      <option value="">–</option>
                      <option value="f">{t("weiblich")}</option>
                      <option value="m">{t("männlich")}</option>
                    </select>
                  </label>
                  <label className="field">
                    {t("Feldstärke")}
                    <select value={fieldText} disabled={props.running} onChange={(ev) => set({ fieldT: ev.target.value })}>
                      <option value="">–</option>
                      <option value="1.5">1,5 T</option>
                      <option value="3">3 T</option>
                    </select>
                  </label>
                </div>
                {!covComplete && <p className="tool-hint">{t("Für den Normvergleich Alter, Geschlecht und Feldstärke angeben (aus dem DICOM-Kopf vorbelegt, soweit vorhanden).")}</p>}
                {outside && <div className="warning-banner">{t("Das Alter liegt außerhalb des Bereichs der Normdaten – die Erwartungswerte sind extrapoliert.")}</div>}
              </>
            ) : null)}
          {!props.running ? (
            <button className="primary-btn" disabled={!t1} onClick={() => t1 && props.onRun(t1.id, covariates, mni)}>
              {t("Kortexdicke berechnen")}
            </button>
          ) : (
            <>
              {p?.fraction != null && (
                <>
                  <div className="progress-bar">
                    <div className="progress-bar-fill" style={{ width: `${Math.max(2, Math.round(p.fraction * 100))}%` }} />
                  </div>
                  <div className="progress-label">{Math.round(p.fraction * 100)} %</div>
                </>
              )}
              <p className="tool-hint">{p ? `${p.step} · ${p.stage}` : t("Vorbereitung …")}</p>
              <button className="secondary-btn" onClick={props.onCancel}>
                {t("Abbrechen")}
              </button>
            </>
          )}
          <p className="tool-hint">{t("Dauer: einige Minuten (Segmentierung in drei Schnittrichtungen, mit WebGPU schneller).")}</p>
        </>
      )}
      {props.error && <div className="error-banner">{props.error}</div>}
      {o && (
        <div className="result-block">
          <p className="tool-hint">
            {t("{label}: global {g} mm (links {l}, rechts {r}) · {backend} · {s} s", {
              label: o.datasetLabel,
              g: fmt(o.table.summary[0].mean),
              l: fmt(o.table.summary[1].mean),
              r: fmt(o.table.summary[2].mean),
              backend: o.backend,
              s: Math.round(o.seconds),
            })}
          </p>
          {o.reused && <p className="tool-hint">{t("Segmentierung und Dicke aus dem letzten Lauf übernommen.")}</p>}
          {o.warnings.map((w) => (
            <div key={w} className="warning-banner">
              {w}
            </div>
          ))}
          <BigTable title={t("Kortexdicke – {datasetLabel}", { datasetLabel: o.datasetLabel })} csvInfo={o.covariates ? [[t("Normprofil"), `${Math.round(o.covariates.age)} J., ${o.covariates.sex}, ${o.covariates.fieldT} T`]] : []}>
            <table className="region-table">
              <thead>
                <tr>
                  <th>{t("Region")}</th>
                  <th title={t("Dicke (mm)")}>mm</th>
                  {hasNorm && <th title={t("Erwartet (mm)")}>{t("erw.")}</th>}
                  {hasNorm && <th>z</th>}
                  <th>ml</th>
                </tr>
              </thead>
              <tbody>
                {o.table.summary.map((r) => row(r, true))}
                {o.table.rows.map((r) => row(r))}
              </tbody>
            </table>
          </BigTable>
          <p className="tool-hint">
            {hasNorm
              ? t("mm: Dicke, Mittel über die mittlere Kortexschicht; erw.: Erwartung und z aus dem IXI-Normmodell für das angegebene Alter, Geschlecht und die Feldstärke; z ≤ −2 ist hervorgehoben.")
              : t("Dicke: Mittel über die mittlere Kortexschicht der DKT-Region; ml: Volumen der Region.")}
          </p>
        </div>
      )}
    </Card>
  );
}
