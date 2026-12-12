import { useRef, useState } from "react";
import { BigTable } from "./BigTable";
import { Card } from "./Card";
import { InfoText } from "./Info";
import type { Option } from "./NormalizationPanel";
import { CUT_POINTS, MR_VALIDATION, TRACERS, TRACER_LABELS, TRACER_WINDOWS, type CentaurResult, type Tracer } from "../centaur/centaur";
import { ROI_LABELS, type RoiMean } from "../centaur/rois";
import { ctCalibration, petCalibration } from "../centaur/calibrations";

import { t, tk } from "../i18n";

/** Validation of the PET-only route per tracer (CENTAUR-PLAN Phase 2, 5-fold cross-validation on the GAAIN data). */
const PET_NOTES: Partial<Record<Tracer, string>> = {
  FTP: tk("Level B (GAAIN-Referenzdaten, n = 100, kreuzvalidiert): R² 0,96–0,98 zur Standardmethode, Streuung im Meta-Temporal-ROI etwa ± 8 CTR (1 SD)."),
  MK6240: tk("Level B (GAAIN-Referenzdaten, n = 50, kreuzvalidiert): R² 0,93–0,98 zur Standardmethode, Streuung im Meta-Temporal-ROI etwa ± 7,5 CTR (1 SD)."),
};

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
  /** CT datasets (CT route), default preferably the CT of the PET/CT. */
  cts: Option[];
  defaultCtId: string | null;
  /** Tracer guessed from the PET's DICOM header, if any. */
  guessTracer: (petId: string) => Tracer | null;
  running: boolean;
  status: string | null;
  onRun: (petId: string, t1Id: string | null, tracer: Tracer, route: CentaurRoute) => void;
  /** Loaded tau-PET template of the PET-only route (label for display, tracer it names). */
  petTemplate: { label: string; tracer: Tracer | null } | null;
  onLoadPetTemplate: (file: File) => void;
  /** Control view: PET in MNI space with the ROIs as overlay. */
  onShowQc: () => void;
  onCancel: () => void;
  outcome: CentaurOutcome | null;
  error: string | null;
}

export type CentaurRoute = "mr" | "pet" | "ct";

/**
 * Tracers of the PET-only route: those with a Level-B calibration (GAAIN reference data) and the released tracers
 * without reference data (PI-2620), which need their own template and are reported with ± 10 % SUVR uncertainty.
 */
const PET_TRACERS = TRACERS.filter((x) => !!petCalibration(x) || MR_VALIDATION[x].released);
/** Tracers of the CT route: with the surrogate calibration (T1 affine on the GAAIN data) and the released others. */
const CT_TRACERS = TRACERS.filter((x) => !!ctCalibration(x) || MR_VALIDATION[x].released);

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
  const tplInput = useRef<HTMLInputElement>(null);
  const [routeChoice, setRoute] = useState<CentaurRoute | null>(null);
  // Default: MR with a T1, else CT with a CT, else PET-only.
  const route: CentaurRoute = routeChoice ?? (props.t1s.length ? "mr" : props.cts.length ? "ct" : "pet");
  const released = route === "pet" ? PET_TRACERS : route === "ct" ? CT_TRACERS : TRACERS.filter((x) => MR_VALIDATION[x].released);
  const [petId, setPetId] = useState<string | null>(null);
  const [t1Id, setT1Id] = useState<string | null>(null);
  const [ctId, setCtId] = useState<string | null>(null);
  const [tracerChoice, setTracer] = useState<Tracer | null>(null);
  const pet = props.pets.find((p) => p.id === petId) ?? props.pets.find((p) => p.id === props.defaultPetId) ?? props.pets[0] ?? null;
  const ct = props.cts.find((p) => p.id === ctId) ?? props.cts.find((p) => p.id === props.defaultCtId) ?? props.cts[0] ?? null;
  const t1 = props.t1s.find((p) => p.id === t1Id) ?? props.t1s.find((p) => p.id === props.defaultT1Id) ?? props.t1s[0] ?? null;
  const guessed = pet ? props.guessTracer(pet.id) : null;
  const tplTracer = route === "pet" ? props.petTemplate?.tracer : null;
  const fallback = tplTracer && released.includes(tplTracer) ? tplTracer : released[0] ?? "FTP";
  const tracer: Tracer = tracerChoice && released.includes(tracerChoice) ? tracerChoice : guessed && released.includes(guessed) ? guessed : fallback;
  const v = MR_VALIDATION[tracer];
  const win = TRACER_WINDOWS[tracer];
  // A template named for another tracer does not fit (calibration and uptake pattern are tracer-specific).
  const tplMismatch = route === "pet" && !!props.petTemplate?.tracer && props.petTemplate.tracer !== tracer;
  const canRun = !!props.roisLoaded && !!pet && (route === "mr" ? !!t1 : route === "ct" ? !!ct : !!props.petTemplate && !tplMismatch) && !props.running;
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
        {t("Weg")}
        <select value={route} disabled={props.running} onChange={(e) => setRoute(e.target.value as CentaurRoute)}>
          <option value="mr">{t("MRT (Standardmethode)")}</option>
          <option value="ct">{t("CT (PET/CT, ohne MRT)")}</option>
          <option value="pet">{t("PET-only (ohne MRT)")}</option>
        </select>
      </label>
      <label className="field">
        {t("Tracer")}
        <select value={tracer} disabled={props.running} onChange={(e) => setTracer(e.target.value as Tracer)}>
          {released.map((x) => (
            <option key={x} value={x}>
              {TRACER_LABELS[x]}
              {route === "pet"
                ? petCalibration(x)
                  ? " (Level B)"
                  : ` (${t("nicht validiert, eigene Vorlage")})`
                : route === "ct"
                  ? ctCalibration(x)
                    ? ` (${t("Level B über T1-Ersatz")})`
                    : ` (${t("nicht validiert")})`
                  : MR_VALIDATION[x].status === "unvalidated" ? ` (${t("nicht validiert")})` : ` (Level ${MR_VALIDATION[x].status})`}
            </option>
          ))}
        </select>
      </label>
      {route === "ct" ? (
        <div className="warning-banner">
          {ctCalibration(tracer)
            ? t("Die GAAIN-Referenzdaten enthalten kein CT. Kalibriert ist die CT-Route über dieselbe Messung nach affiner T1-Normalisierung (Level B, R² 0,97–0,99); das setzt voraus, dass das CT dieselbe affine Lage findet wie das T1. Mit CT-Daten nicht validiert, nur an Phantomen geprüft.")
            : t("Nicht validiert: keine Referenzdaten und keine Kalibrierung der CT-Route für diesen Tracer. SUVR ohne Umrechnung, Ergebnis mit einem Bereich für SUVR ± 10 %. Nur für Forschungszwecke.")}
        </div>
      ) : route === "pet" ? (
        PET_NOTES[tracer] ? (
          <p className="tool-hint">{t(PET_NOTES[tracer])}</p>
        ) : (
          <div className="warning-banner">
            {t("Nicht validiert: keine Referenzdaten und keine Kalibrierung des PET-only-Wegs. Benötigt wird eine eigene Tau-PET-Vorlage dieses Tracers (Mittelbild in SUVR, MNI-Raum); die SUVR wird ohne Umrechnung verwendet, das Ergebnis mit einem Bereich für SUVR ± 10 % angegeben. Nur für Forschungszwecke.")}
          </div>
        )
      ) : v.status === "unvalidated" ? (
        <div className="warning-banner">{t(v.note)}</div>
      ) : (
        <p className="tool-hint">{t(v.note)}</p>
      )}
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
      {route === "ct" ? (
        <>
          <label className="field">
            CT
            <select value={ct?.id ?? ""} disabled={props.running} onChange={(e) => setCtId(e.target.value)}>
              {props.cts.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.label)}
                </option>
              ))}
            </select>
          </label>
          {!props.cts.length && <p className="tool-hint">{t("Kein CT geladen – bitte das CT der PET/CT laden.")}</p>}
          <p className="tool-hint">
            {t("PET über die Hardware-Registrierung der PET/CT (bei getrennten Aufnahmen rigide registriert), CT affin auf die SPM-Transmissionsvorlage und weiter in den MNI152-2009c-Raum, ROIs dort gemessen, SUVR über die Kalibrierung auf die Standardmethode abgebildet. Dauer: unter einer Minute.")}
          </p>
        </>
      ) : route === "mr" ? (
        <>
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
      {!props.t1s.length && <p className="tool-hint">{t("Kein T1-MRT geladen – ohne MRT bitte den Weg „PET-only“ wählen.")}</p>}
        </>
      ) : (
        <>
      <input
        ref={tplInput}
        type="file"
        hidden
        accept=".nii,.gz"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onLoadPetTemplate(f);
          e.target.value = "";
        }}
      />
      <div className="button-row">
        <button className="secondary-btn" disabled={props.running} onClick={() => tplInput.current?.click()}>
          {props.petTemplate ? t("Tau-PET-Vorlage ersetzen …") : t("Tau-PET-Vorlage laden …")}
        </button>
      </div>
      {props.petTemplate ? (
        <p className="tool-hint">{props.petTemplate.label}</p>
      ) : (
        <InfoText
          details={t(
            "Mittleres SUVR-Bild aller Probanden des Tracers im MNI-Raum, für MK-6240 und Flortaucipir erzeugt aus den MR-normalisierten GAAIN-Referenzdaten (scripts/centaur/buildPetTemplate.test.ts). Es wird wegen der GAAIN-Nutzungsbedingungen nicht mitgeliefert. Angenommen werden ein Mittelbild (3D) oder die Datei mit Negativ- und Positivmittel (4D), aus der das Mittel aller Probanden gebildet wird. Für andere Tracer (PI-2620) eine eigene Vorlage im selben Format; ein anderes MNI-Raster wird auf MNI152 2009c (2 mm) umgerechnet.",
          )}
        >
          {t("Tau-PET-Vorlage des Tracers laden (NIfTI, MNI-Raum).")}
        </InfoText>
      )}
      {tplMismatch && (
        <div className="error-banner">
          {t("Die Vorlage ist für {a}, gewählt ist {b}. Bitte die Vorlage des gewählten Tracers laden.", { a: TRACER_LABELS[props.petTemplate!.tracer!], b: TRACER_LABELS[tracer] })}
        </div>
      )}
      {props.petTemplate && !props.petTemplate.tracer && (
        <p className="tool-hint">{t("Tracer der Vorlage nicht erkennbar (Dateiname oder NIfTI-Beschreibung) – bitte sicherstellen, dass sie zum gewählten Tracer passt.")}</p>
      )}
      <p className="tool-hint">
        {t(
          "PET affin auf die Tau-PET-Vorlage (NMI), ROIs im MNI-Raum gemessen, SUVR über die Level-B-Kalibrierung auf die Standardmethode abgebildet. Ohne nichtlineare Verformung: Sie zieht das Tau-Muster zur Vorlage und überschätzt. Dauer: unter einer Minute.",
        )}
      </p>
        </>
      )}
      {!props.running ? (
        <button className="primary-btn" disabled={!canRun} onClick={() => pet && props.onRun(pet.id, route === "mr" ? (t1?.id ?? null) : route === "ct" ? (ct?.id ?? null) : null, tracer, route)}>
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
            {o.datasetLabel} · {TRACER_LABELS[o.result.tracer]} · {o.result.route === "pet" ? "PET-only" : o.result.route === "ct" ? "CT" : t("MRT")} · {o.result.level ? `Level ${o.result.level}${o.result.route === "ct" ? ` (${t("T1-Ersatz, CT nicht validiert")})` : ""}` : t("nicht validiert")} · {fmt(o.seconds / 60, 1)} min
          </p>
          {o.warnings.map((w) => (
            <div key={w} className="warning-banner">
              {w}
            </div>
          ))}
          <div className="button-row">
            <button className="secondary-btn" onClick={props.onShowQc}>
              {t("Kontrollansicht: PET im MNI-Raum mit ROIs")}
            </button>
          </div>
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
          {o.result.uncertainty && o.result.route !== "mr" && (
            <p className="tool-hint">
              {t("Ohne Kalibrierung: In Klammern der CTR-Bereich für SUVR ± {p} % (Abweichung der unkalibrierten PET-only- bzw. affinen SUVR von der Standardmethode bei MK-6240 und Flortaucipir bis etwa 10 %). „Grenzwertig“: Die Einordnung kann innerhalb dieses Bereichs kippen.", { p: Math.round(o.result.uncertainty * 100) })}
            </p>
          )}
          {o.result.uncertainty && o.result.route === "mr" && (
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
