import { useRef, useState } from "react";
import { INTERPOLATION_LABELS, type Interpolation } from "../resample/resample";
import { Card } from "./Card";
import { InfoText } from "./Info";

import { t } from "../i18n";
import { T } from "../i18n/Trans";

export interface PatientSpaceOption {
  id: string;
  label: string;
}

export interface PatientSpaceCardProps {
  /** Deformations: normalizations of the session and loaded iy_*.nii files. */
  deformations: PatientSpaceOption[];
  deformationId: string | null;
  onDeformationChange: (id: string) => void;
  /** Patient-space datasets as target grid (default: the subject of the deformation). */
  targets: PatientSpaceOption[];
  targetId: string | null;
  onTargetChange: (id: string) => void;
  /** Datasets in the standard space. */
  sources: PatientSpaceOption[];
  selected: string[];
  onSelectedChange: (ids: string[]) => void;
  onTransfer: (method: Interpolation) => void;
  onLoad: (file: File) => void;
  onExport: () => void;
  busy: boolean;
  status: string | null;
  /** Quality of the inverse (share without inverse, residual). */
  quality: string | null;
  qualityWarn?: boolean;
  error?: string | null;
}

/** Card 3 of the standard space: back from the standard space into the patient space through the inverse deformation. */
export function PatientSpaceCard(props: PatientSpaceCardProps) {
  const [interp, setInterp] = useState<Interpolation>("linear");
  const input = useRef<HTMLInputElement>(null);
  const none = props.deformations.length === 0;
  return (
    <Card
      title={<>{t("3 · Zurück in den Patientenraum")}</>}
      info={
        <>
          <p>
            {t(
              "Bringt beliebige Datensätze aus dem Standardraum (z-Karten, SUVR, parametrische Kinetik-Karten, IMCALC-Ergebnisse, Atlanten) über die inverse Verformung auf ein Raster im Patientenraum – das T1, das PET oder ein anderes coregistriertes Bild.",
            )}
          </p>
          <p>
            <T
              k="Die Verformung ist die Normalisierung des Subjekts (sie wird beim ersten Gebrauch in wenigen Sekunden invertiert) oder eine Datei: {c}iy_*.nii{/c} aus SPM/CAT12 wird direkt verwendet, {c}y_*.nii{/c} in der App invertiert. Die Datei muss zu dem Bild gehören, auf dem SPM/CAT12 gerechnet hat."
              c={(x) => <code>{x}</code>}
            />
          </p>
          <p>
            {t(
              "Labelbilder werden mit dem nächsten Nachbarn übertragen, dynamische Serien Frame für Frame. Voxel ohne Umkehrabbildung (außerhalb der Vorlage, gefaltete Bereiche) bleiben leer. Daten im 2-mm-Standardraum behalten ihre Auflösung, auch auf einem 1-mm-T1.",
            )}
          </p>
        </>
      }
      persistKey="patient-space"
      status={props.busy ? { text: t("läuft"), tone: "run" } : null}
    >
      <input
        ref={input}
        type="file"
        accept=".nii,.gz"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onLoad(f);
          e.target.value = "";
        }}
      />
      <label className="field">
        {t("Verformung")}
        <select value={props.deformationId ?? ""} disabled={props.busy || none} onChange={(e) => props.onDeformationChange(e.target.value)}>
          {none && <option value="">{t("keine – erst normalisieren oder Datei laden")}</option>}
          {props.deformations.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <div className="button-row">
        <button className="secondary-btn" disabled={props.busy} onClick={() => input.current?.click()}>
          {t("iy_/y_*.nii laden")}
        </button>
        <button className="secondary-btn" disabled={props.busy || !props.deformationId} onClick={props.onExport}>
          {t("Als iy_*.nii speichern")}
        </button>
      </div>
      {props.quality && (
        <InfoText warn={props.qualityWarn} details={t("Anteil der Voxel im Bereich der Vorlage ohne Umkehrabbildung und Restfehler |y(iy(p)) − p| der Inversion.")}>
          {props.quality}
        </InfoText>
      )}
      <label className="field">
        {t("Zielraster (Patientenraum)")}
        <select value={props.targetId ?? ""} disabled={props.busy} onChange={(e) => props.onTargetChange(e.target.value)}>
          {props.targets.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <div className="field">
        {t("Datensätze im Standardraum")}
        {props.sources.length === 0 && <p className="tool-hint">{t("Keine Datensätze im Standardraum.")}</p>}
        {props.sources.map((c) => (
          <label key={c.id} className="checkbox-field">
            <input
              type="checkbox"
              checked={props.selected.includes(c.id)}
              disabled={props.busy}
              onChange={(e) => props.onSelectedChange(e.target.checked ? [...props.selected, c.id] : props.selected.filter((x) => x !== c.id))}
            />
            {c.label}
          </label>
        ))}
      </div>
      <label className="field">
        {t("Interpolation (Labelbilder immer nächster Nachbar)")}
        <select value={interp} disabled={props.busy} onChange={(e) => setInterp(e.target.value as Interpolation)}>
          {(Object.keys(INTERPOLATION_LABELS) as Interpolation[]).map((m) => (
            <option key={m} value={m}>
              {t(INTERPOLATION_LABELS[m])}
            </option>
          ))}
        </select>
      </label>
      <button className="primary-btn" disabled={props.busy || !props.deformationId || !props.targetId || props.selected.length === 0} onClick={() => props.onTransfer(interp)}>
        {props.busy ? t("Wird übertragen …") : t("In den Patientenraum übertragen")}
      </button>
      {props.status && <p className="tool-hint">{props.status}</p>}
      {props.error && <div className="error-banner">{props.error}</div>}
    </Card>
  );
}
