import { useState } from "react";
import { DicomParseError, isSpectProjectionDicom } from "../dicom/parse";
import { type LoadedVolume, VolumeLoadError, loadVolumeFromFiles, loadVolumesFromFiles } from "../viewer/volumeLoader";

import { t, tn } from "../i18n";

export interface VolumeFileLoaderOptions {
  onLoaded: (loaded: LoadedVolume, fileName: string) => void;
  single?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onProjectFile?: (file: File) => void;
  /** Called instead of loading when every file is SPECT raw projections (DICOM NM, not reconstructed). */
  onSpectProjections?: (files: File[]) => Promise<void>;
}

/** Loads dropped/selected files as volumes (every series its own dataset); project files go to `onProjectFile`. */
export function useVolumeFileLoader({ onLoaded, single, onBusyChange, onProjectFile, onSpectProjections }: VolumeFileLoaderOptions) {
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleFiles(fileList: FileList | File[] | null) {
    if (!fileList || fileList.length === 0) return;
    const project = Array.from(fileList).find((f) => /\.recon$/i.test(f.name));
    if (project && onProjectFile) {
      onProjectFile(project);
      return;
    }
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    setInfo(null);
    try {
      // Hidden files (macOS .DS_Store, ._* resource forks) are never image data.
      const files = Array.from(fileList).filter((f) => !f.name.startsWith("."));
      const folder = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split("/")[0];
      if (onSpectProjections && files.length <= 4 && files.every((f) => !/\.nii(\.gz)?$/i.test(f.name))) {
        const raw = await Promise.all(files.map(async (f) => isSpectProjectionDicom(await f.arrayBuffer())));
        if (raw.length && raw.every(Boolean)) {
          await onSpectProjections(files);
          return;
        }
      }
      if (!single) {
        // Every series becomes its own dataset; unreadable files are ignored.
        const { items, skipped } = await loadVolumesFromFiles(files);
        if (!items.length) throw new VolumeLoadError(t("Keine lesbaren Bilddaten gefunden") + (skipped.length ? ` (${t("{n} Datei(en) ignoriert", { n: skipped.length })})` : "") + ".");
        for (const it of items) onLoaded(it.loaded, items.length === 1 && folder ? `${folder} · ${it.name}` : it.name);
        if (items.length > 1 || skipped.length)
          setInfo(tn(items.length, "{n} Datensatz geladen", "{n} Datensätze (Serien) geladen") + (skipped.length ? t(", {n} nicht lesbare Datei(en) ignoriert", { n: skipped.length }) : "") + ".");
        return;
      }
      const loaded = await loadVolumeFromFiles(files);
      const count = loaded.source.kind === "dicom" ? loaded.source.files.length : files.length;
      const name = count === 1 && files.length === 1 ? files[0].name : folder ? t("{folder} ({count} Dateien)", { folder, count }) : t("{count} Dateien", { count });
      onLoaded(loaded, name);
    } catch (e) {
      setError(e instanceof VolumeLoadError || e instanceof DicomParseError ? e.message : t("Unerwarteter Fehler: {v}", { v: String(e) }));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return { handleFiles, busy, error, info, setError };
}
