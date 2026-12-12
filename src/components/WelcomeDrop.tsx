import { useRef, useState } from "react";
import type { LoadedVolume } from "../viewer/volumeLoader";
import { droppedFiles } from "./droppedFiles";
import { useVolumeFileLoader } from "./useVolumeFileLoader";

import { t } from "../i18n";

export interface WelcomeDropProps {
  onLoaded: (loaded: LoadedVolume, fileName: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onProjectFile: (file: File) => void;
  onSpectProjections: (files: File[]) => Promise<void>;
  /** Shown instead of the introduction (e.g. raw data loaded). */
  message?: string;
  projectBusy?: boolean;
  projectError?: string | null;
}

/** Start screen: the whole card is a drop area; a click opens the file dialog. */
export function WelcomeDrop(props: WelcomeDropProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { handleFiles, busy, error, info } = useVolumeFileLoader({
    onLoaded: props.onLoaded,
    onBusyChange: props.onBusyChange,
    onProjectFile: props.onProjectFile,
    onSpectProjections: props.onSpectProjections,
  });
  const working = busy || props.projectBusy;
  const open = () => !working && inputRef.current?.click();

  return (
    <div
      className={"welcome-card welcome-drop" + (over ? " over" : "") + (working ? " busy" : "")}
      role="button"
      tabIndex={0}
      aria-label={t("Dateien laden")}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!working) void droppedFiles(e.dataTransfer).then((f) => handleFiles(f));
      }}
    >
      <h2>{t("Willkommen in Recon Studio")}</h2>
      <p className="welcome-drop-cta">
        {working ? t("Wird geladen…") : props.message ?? t("Dateien oder Ordner hierher ziehen oder klicken, um auszuwählen")}
      </p>
      <dl className="welcome-formats">
        <dt>{t("DICOM")}</dt>
        <dd>{t("PET, SPECT, CT, MRT – einzelne Dateien, Serien oder ganze Ordner (mehrere Serien werden getrennt geladen), auch dynamische Serien")}</dd>
        <dt>{t("NIfTI")}</dt>
        <dd>{t(".nii, .nii.gz – 3D oder 4D (Zeitangaben aus BIDS-.json), Labelbilder mit Tabelle (.txt, .tsv, .csv, .lut, .xml)")}</dd>
        <dt>{t("SPECT-Rohdaten")}</dt>
        <dd>{t("DICOM NM mit Projektionen (ein oder zwei Detektorköpfe) – werden zur Rekonstruktion geladen")}</dd>
        <dt>{t("Projekt")}</dt>
        <dd>{t(".recon – gespeicherte Sitzung mit allen Datensätzen und Ergebnissen")}</dd>
      </dl>
      {info && <p className="tool-hint">{info}</p>}
      {(error || props.projectError) && (
        <div className="error-banner" onClick={(e) => e.stopPropagation()}>
          {error ?? props.projectError}
        </div>
      )}
      <p className="welcome-note">{t("Alle Daten werden ausschließlich lokal im Browser verarbeitet.")}</p>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          void handleFiles(e.target.files ? Array.from(e.target.files) : null);
          e.target.value = "";
        }}
      />
    </div>
  );
}
