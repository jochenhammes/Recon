import { useRef } from "react";
import { Card } from "./Card";

import { t } from "../i18n";
import { T } from "../i18n/Trans";
export interface DeformationFieldCardProps {
  subjectLabel: string | null;
  canExport: boolean;
  busy: boolean;
  onImport: (file: File) => void;
  onExport: () => void;
  /** FSL FLIRT matrix of the affine part (inverse: standard space → subject). */
  onExportMatrix: (inverse: boolean) => void;
  onImportMatrix: (file: File) => void;
  status: string | null;
}

/** Import/export of SPM / CAT12 deformation fields (y_*.nii). */
export function DeformationFieldCard(props: DeformationFieldCardProps) {
  const input = useRef<HTMLInputElement>(null);
  const matInput = useRef<HTMLInputElement>(null);
  return (
    <Card title={<>{t("Verformungsfeld und Matrix (SPM / CAT12 / FSL)")}</>} info={
          <>
            <T k="Ein in SPM (Segment/Normalise) oder CAT12 berechnetes Feld {c}y_*.nii{/c} des Subjekts übernehmen – anschließend lassen sich das T1 und alle dazu coregistrierten Datensätze (z. B. das PET) darüber in den Standardraum übertragen. Das Subjekt muss das Bild sein, auf dem SPM/CAT12 gerechnet hat (gleiche Orientierung im Header)." c={(x) => <code>{x}</code>} />
            <br />
            <T k="Die affine Matrix der Normalisierung lässt sich als FSL-FLIRT-Datei {c}.mat{/c} speichern (Subjekt → Standardraum) und invertiert (Standardraum → Subjekt), z. B. für {c}flirt -applyxfm -init{/c}. Eingabebild ist das Subjekt, Referenz ein im Standardraum exportierter Datensatz (gleiches Raster). Bei nichtlinearer Normalisierung enthält die Matrix nur den affinen Anteil. Eine geladene FLIRT-Matrix (Subjekt → gewählte Vorlage) wird als affine Normalisierung übernommen." c={(x) => <code>{x}</code>} />
          </>
        } defaultOpen={false} persistKey="spm-field">
      <p className="tool-hint">
        <T k="Feld {c}y_*.nii{/c} aus SPM/CAT12 übernehmen." c={(x) => <code>{x}</code>} />
      </p>
      <input
        ref={input}
        type="file"
        accept=".nii,.gz"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onImport(f);
          e.target.value = "";
        }}
      />
      <input
        ref={matInput}
        type="file"
        accept=".mat,.txt"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onImportMatrix(f);
          e.target.value = "";
        }}
      />
      <div className="button-row">
        <button className="secondary-btn" disabled={props.busy || !props.subjectLabel} onClick={() => input.current?.click()}>
          {t("y_*.nii laden")}{props.subjectLabel ? t(" (für {subjectLabel})", { subjectLabel: props.subjectLabel }) : ""}
        </button>
        <button className="secondary-btn" disabled={props.busy || !props.canExport} onClick={props.onExport}>
          {t("Als y_*.nii speichern")}
        </button>
      </div>
      <p className="tool-hint">{t("Affine Matrix im FSL-Format (FLIRT .mat):")}</p>
      <div className="button-row">
        <button className="secondary-btn" disabled={props.busy || !props.canExport} onClick={() => props.onExportMatrix(false)}>
          {t("Matrix speichern")}
        </button>
        <button className="secondary-btn" disabled={props.busy || !props.canExport} onClick={() => props.onExportMatrix(true)}>
          {t("Inverse Matrix speichern")}
        </button>
        <button className="secondary-btn" disabled={props.busy || !props.subjectLabel} onClick={() => matInput.current?.click()}>
          {t("FSL-Matrix laden")}
        </button>
      </div>
      {props.status && <p className="tool-hint">{props.status}</p>}
    </Card>
  );
}
