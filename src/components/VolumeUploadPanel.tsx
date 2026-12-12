import { useRef } from "react";
import type { LoadedVolume } from "../viewer/volumeLoader";
import { useVolumeFileLoader } from "./useVolumeFileLoader";
import { droppedFiles } from "./droppedFiles";

import { t } from "../i18n";
export interface VolumeUploadPanelProps {
  onLoaded: (loaded: LoadedVolume, fileName: string) => void;
  title?: string;
  description?: string;
  /** Load only one volume (largest series) instead of every series in the selection. */
  single?: boolean;
  /** Reports loading start/end (for the activity indicator). */
  onBusyChange?: (busy: boolean) => void;
  /** Small drop zone without heading (once data are loaded). */
  compact?: boolean;
  /** Called instead of loading when a project file (.recon) is dropped/selected. */
  onProjectFile?: (file: File) => void;
}

export function VolumeUploadPanel({ onLoaded, title = t("Volumen laden"), description, single, onBusyChange, compact, onProjectFile }: VolumeUploadPanelProps) {
  const { handleFiles, busy, error, info } = useVolumeFileLoader({ onLoaded, single, onBusyChange, onProjectFile });
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  return (
    <div className={compact ? "upload-panel compact" : "upload-panel"}>
      <h3>{title}</h3>
      <p>{description ?? t("PET, SPECT oder CT als DICOM (Datei oder ganze Serie) bzw. NIfTI (.nii, .nii.gz).")}</p>
      <div
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void droppedFiles(e.dataTransfer).then((f) => handleFiles(f));
        }}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? t("Wird geladen…") : compact ? t("+ Weitere Dateien (hierher ziehen oder klicken)") : t("Dateien oder Ordner hierher ziehen oder klicken")}
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <button className="link-btn" disabled={busy} onClick={() => folderRef.current?.click()}>
        {t("Ordner wählen (DICOM-Serie)")}
      </button>
      <input
        ref={folderRef}
        type="file"
        hidden
        multiple
        {...{ webkitdirectory: "", directory: "" }}
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = "";
        }}
      />
      {info && <p className="tool-hint">{info}</p>}
      {error && <div className="error-banner">{error}</div>}
    </div>
  );
}
