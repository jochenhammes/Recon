import { useRef, useState } from "react";
import { BigTable } from "./BigTable";
import { Card } from "./Card";
import { InfoText } from "./Info";
import { CALIBRATIONS, type CentiloidCalibration, type CentiloidResult } from "../centiloid/centiloid";
import { VOI_LABELS, VOI_NAMES, type VoiName } from "../centiloid/vois";
import type { Option } from "./NormalizationPanel";
import { type AnatomyCandidate, type CentiloidSource, defaultAnatomy } from "../centiloid/source";

import { t } from "../i18n";
export interface CentiloidOutcome {
  result: CentiloidResult;
  datasetLabel: string;
  /** e.g. "MRT-Pipeline (nichtlinear)", "PET-only", "vorhandener Datensatz". */
  pipeline: string;
  warnings: string[];
}

export interface CentiloidPanelProps {
  voisLoaded: string | null;
  onLoadVois: (files: File[]) => void;
  onShowVois: () => void;
  /** VOIs as label dataset, preselected for the back transformation into the patient space. */
  onVoisToPatient: () => void;
  /** PET datasets; `source` says whether they (or a copy) are already in MNI space (src/centiloid/source.ts). */
  pets: (Option & { source: CentiloidSource["kind"]; copyLabel?: string })[];
  defaultPetId: string | null;
  /** MRI and CT datasets for the anatomical normalization (src/centiloid/source.ts). */
  anatomies: (Option & AnatomyCandidate)[];
  /** FrameOfReference of a PET (pre-selects the CT of the same PET/CT acquisition). */
  petFrame: (petId: string) => string | undefined;
  /** CT templates for the CT pipeline. */
  ctTemplates: Option[];
  defaultCtTemplateId: string | null;
  /** Whether a PET template for the PET-only pipeline is loaded. */
  petTemplateLabel: string | null;
  running: boolean;
  status: string | null;
  /** `renormalize`: run the full pipeline although an MNI copy of the PET exists. */
  onRun: (petId: string, anatomyId: string | null, calibration: CentiloidCalibration, renormalize: boolean, ctTemplateId: string | null) => void;
  onCancel: () => void;
  outcome: CentiloidOutcome | null;
  error: string | null;
}

const fmt = (v: number, d = 3) => (Number.isFinite(v) ? v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");

/** Centiloid quantification of amyloid PET (Florbetaben, PiB) with the standard GAAIN VOIs. */
export function CentiloidPanel(props: CentiloidPanelProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [calId, setCalId] = useState(CALIBRATIONS[0].id);
  const [custom, setCustom] = useState({ slope: "153.4", intercept: "-154.9", reference: "WhlCbl" as VoiName });
  const [petId, setPetId] = useState<string | null>(null);
  const [t1Id, setT1Id] = useState<string | null | undefined>(undefined);
  const [ctTplId, setCtTplId] = useState<string | null>(null);
  const [renormalize, setRenormalize] = useState(false);

  const calibration: CentiloidCalibration =
    calId === "custom"
      ? {
          id: "custom",
          tracer: "custom",
          label: t("Eigene Gleichung"),
          reference: custom.reference,
          slope: parseFloat(custom.slope.replace(",", ".")),
          intercept: parseFloat(custom.intercept.replace(",", ".")),
          window: [0, 1e6],
          source: t("manuell eingegeben"),
        }
      : CALIBRATIONS.find((c) => c.id === calId)!;
  const calOk = Number.isFinite(calibration.slope) && Number.isFinite(calibration.intercept);
  const pet = props.pets.find((p) => p.id === petId) ?? props.pets.find((p) => p.id === props.defaultPetId) ?? props.pets[0] ?? null;
  const autoAnatomy = defaultAnatomy(props.anatomies, pet ? props.petFrame(pet.id) : undefined);
  const t1 = t1Id === null ? null : (props.anatomies.find((p) => p.id === t1Id) ?? props.anatomies.find((p) => p.id === autoAnatomy) ?? null);
  const ctTpl = props.ctTemplates.find((p) => p.id === ctTplId) ?? props.ctTemplates.find((p) => p.id === props.defaultCtTemplateId) ?? props.ctTemplates[0] ?? null;
  // Already in MNI space (the PET itself or a transferred copy): evaluate without a new normalization.
  const direct = pet?.source === "standard" || (pet?.source === "copy" && !renormalize);
  const canRun = !!props.voisLoaded && !!pet && calOk && (direct || !!t1 || !!props.petTemplateLabel) && !props.running;
  const o = props.outcome;

  return (
    <Card title={<>{t("Centiloid")}</>} info={t("Amyloid-Last auf der Centiloid-Skala (0 = junge Gesunde, 100 = typische Alzheimer-Demenz): SUVR der Standard-Kortex-VOI zur Referenzregion im MNI-Raum, umgerechnet mit der Kalibrierung des Tracers.")} status={props.running ? { text: t("läuft"), tone: "run" } : o ? { text: `${Math.round(o.result.centiloid)} CL`, tone: "ok" } : null}>

      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        accept=".zip,.nii,.gz"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          if (files.length) props.onLoadVois(files);
          e.target.value = "";
        }}
      />
      <div className="button-row">
        <button className="secondary-btn" onClick={() => fileInput.current?.click()}>
          {props.voisLoaded ? t("VOIs ersetzen …") : t("Centiloid-VOIs laden …")}
        </button>
        {props.voisLoaded && (
          <button className="secondary-btn" onClick={props.onShowVois}>
            {t("VOIs anzeigen")}
          </button>
        )}
        {props.voisLoaded && (
          <button className="secondary-btn" onClick={props.onVoisToPatient} title={t("Öffnet „3 · Zurück in den Patientenraum“ mit den VOIs als Quelle (z. B. zur Kontrolle der VOI-Lage auf dem T1 oder PET).")}>
            {t("VOIs in den Patientenraum …")}
          </button>
        )}
      </div>
      {props.voisLoaded ? (
        <p className="tool-hint">{props.voisLoaded}</p>
      ) : (
        <InfoText
          details={
            <>
              {t("Die VOIs werden nicht mitgeliefert (GAAIN-Nutzungsbedingungen: persönliche, nicht-kommerzielle Nutzung) – siehe")}{" "}
              <a href="https://www.gaain.org/centiloid-project" target="_blank" rel="noreferrer">
                {t("Centiloid Project")}
              </a>
              {t(". Der Einfachheit halber am besten die ZIP-Datei entpacken und nur die NIfTI-Dateien aus dem Ordner nifti/2mm importieren (voi_ctx, voi_WhlCbl, voi_CerebGry, voi_WhlCblBrnStm, voi_Pons – alle fünf auf einmal auswählen). Die ZIP-Datei selbst funktioniert ebenfalls.")}
            </>
          }
        >
          VOIs:{" "}
          <a href="https://www.gaaindata.org/data/centiloid/Centiloid_Std_VOI.zip" target="_blank" rel="noreferrer" download>
            {t("Centiloid_Std_VOI.zip")}
          </a>{" "}
          {t("herunterladen, entpacken und die NIfTI-Dateien aus nifti/2mm hier auswählen.")}
        </InfoText>
      )}

      <label className="field">
        {t("Kalibrierung")}
        <select value={calId} onChange={(e) => setCalId(e.target.value)}>
          {CALIBRATIONS.map((c) => (
            <option key={c.id} value={c.id}>
              {t(c.label)}
            </option>
          ))}
          <option value="custom">{t("Eigene Gleichung …")}</option>
        </select>
      </label>
      {calId === "custom" ? (
        <div className="inline-fields">
          <label className="field">
            {t("Steigung")}
            <input value={custom.slope} onChange={(e) => setCustom({ ...custom, slope: e.target.value })} />
          </label>
          <label className="field">
            {t("Achsenabschnitt")}
            <input value={custom.intercept} onChange={(e) => setCustom({ ...custom, intercept: e.target.value })} />
          </label>
          <label className="field">
            {t("Referenz")}
            <select value={custom.reference} onChange={(e) => setCustom({ ...custom, reference: e.target.value as VoiName })}>
              {VOI_NAMES.filter((n) => n !== "ctx").map((n) => (
                <option key={n} value={n}>
                  {t(VOI_LABELS[n])}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : (
        <p className="tool-hint">
          CL = {fmt(calibration.slope, 2)} × SUVR {calibration.intercept < 0 ? "−" : "+"} {fmt(Math.abs(calibration.intercept), 2)}; Referenz:{" "}
          {t(VOI_LABELS[calibration.reference])}; {calibration.window[0]}–{calibration.window[1]} min p. i. – {t(calibration.source)}
        </p>
      )}

      <h4 className="subheading">{t("Automatisch")}</h4>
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
      {pet?.source === "copy" && (
        <>
          <p className="tool-hint">{t("Für dieses PET gibt es bereits eine Kopie im MNI-Raum: {v}", { v: pet.copyLabel ?? "" })}</p>
          <label className="checkbox-field">
            <input type="checkbox" checked={renormalize} disabled={props.running} onChange={(e) => setRenormalize(e.target.checked)} />
            {t("Neu normalisieren (vorhandene MNI-Kopie nicht verwenden)")}
          </label>
        </>
      )}
      {direct ? (
        <p className="tool-hint">
          {pet?.source === "standard"
            ? t("Der Datensatz liegt bereits im MNI-Raum – keine erneute Normalisierung; die VOIs werden direkt ausgewertet.")
            : t("Die vorhandene MNI-Kopie wird ohne erneute Normalisierung ausgewertet.")}
        </p>
      ) : (
        <>
        <label className="field">
          {t("Anatomie")}
          <select value={t1?.id ?? ""} disabled={props.running} onChange={(e) => setT1Id(e.target.value || null)}>
            {(["MR", "CT"] as const).map((k) => {
              const list = props.anatomies.filter((a) => a.kind === k);
              return list.length ? (
                <optgroup key={k} label={k === "MR" ? t("MRT (validiert)") : t("CT (z. B. aus PET/CT, nicht validiert)")}>
                  {list.map((p) => (
                    <option key={p.id} value={p.id}>
                      {t(p.label)}
                    </option>
                  ))}
                </optgroup>
              ) : null;
            })}
            <option value="">{t("ohne MRT (PET-only{suffix})", { suffix: props.petTemplateLabel ? `: ${props.petTemplateLabel}` : t(" – PET-Vorlage nötig") })}</option>
          </select>
        </label>
        {t1?.kind === "CT" && (
          <label className="field">
            {t("CT-Vorlage")}
            <select value={ctTpl?.id ?? ""} disabled={props.running} onChange={(e) => setCtTplId(e.target.value)}>
              {props.ctTemplates.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.label)}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="tool-hint">
          {t1?.kind === "CT"
            ? t("PET → CT (gleiche Aufnahme: ohne Registrierung, sonst rigide), CT → MNI affin über die CT-Vorlage, dann VOI-Auswertung – nicht an GAAIN validiert, aber robuster als PET-only.")
            : t1
              ? t("PET → T1 rigide (NMI), T1 → MNI affin, PET über beide Schritte in den MNI-Raum, dann VOI-Auswertung – an GAAIN-Referenzdaten kalibriert.")
              : props.petTemplateLabel
                ? t("PET direkt affin + nichtlinear auf die PET-Vorlage, dann VOI-Auswertung (nicht an GAAIN validiert).")
                : t("Für PET-only zuerst eine Florbetaben-Vorlage laden (Panel „Daten“ → Vorlagen & Atlanten → Eigene PET-Vorlage).")}
        </p>
        </>
      )}
      {!props.running ? (
        <button className="primary-btn" disabled={!canRun} onClick={() => pet && props.onRun(pet.id, t1?.id ?? null, calibration, renormalize, t1?.kind === "CT" ? (ctTpl?.id ?? null) : null)}>
          {direct ? t("Centiloid auswerten") : t("Centiloid bestimmen")}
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
          <div className="centiloid-value">
            <span className="centiloid-number">{fmt(o.result.centiloid, 1)}</span>
            <span className="centiloid-unit">CL</span>
          </div>
          <p className="tool-hint">
            {o.datasetLabel} · {o.pipeline} · {o.result.calibration.label}
          </p>
          {o.warnings.map((w) => (
            <div key={w} className="warning-banner">
              {w}
            </div>
          ))}
          <BigTable title={t("Centiloid – {datasetLabel}", { datasetLabel: o.datasetLabel })}><table className="region-table">
            <thead>
              <tr>
                <th>VOI</th>
                <th>ml</th>
                <th>{t("Mittel")}</th>
                <th>SUVR</th>
              </tr>
            </thead>
            <tbody>
              {o.result.means.map((m) => (
                <tr key={m.name} className={m.name === o.result.calibration.reference ? "reference-row" : undefined}>
                  <td>{t(VOI_LABELS[m.name])}</td>
                  <td>{fmt(m.volumeMl, 0)}</td>
                  <td>{fmt(m.mean, Math.abs(m.mean) >= 100 ? 0 : 3)}</td>
                  <td>{m.name === "ctx" ? "" : fmt(o.result.suvr[m.name] ?? NaN)}</td>
                </tr>
              ))}
            </tbody>
          </table></BigTable>
          <p className="tool-hint">SUVR = Kortex / Referenz; markiert ist die Referenz der Kalibrierung.</p>
        </div>
      )}
    </Card>
  );
}
