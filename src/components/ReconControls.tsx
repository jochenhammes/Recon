import { useState } from "react";
import type { RampFilterType } from "../recon/fft";
import type { ChangParams, ReconParams } from "../recon/volume";
import type { SpectProjectionSet } from "../dicom/types";
import { detectNuclide, nuclideMu } from "../recon/attenuation";
import { InfoText } from "../ui/Info";

import { t, tk } from "../i18n";
export interface ReconControlsProps {
  projectionSet: SpectProjectionSet;
  busy: boolean;
  progress: number | null;
  onStart: (params: ReconParams) => void;
  onCancel: () => void;
}

const FILTERS: { value: RampFilterType; label: string }[] = [
  { value: "ramp", label: tk("Ram-Lak (scharf, rauschreich)") },
  { value: "shepp-logan", label: tk("Shepp-Logan") },
  { value: "cosine", label: tk("Cosine") },
  { value: "hamming", label: tk("Hamming") },
  { value: "hann", label: tk("Hann (glatt)") },
  { value: "hann-half", label: tk("Hann ×0,5 (sehr weich)") },
  { value: "butterworth", label: tk("Butterworth (extra weich)") },
];

export function ReconControls({ projectionSet, busy, progress, onStart, onCancel }: ReconControlsProps) {
  const [algorithm, setAlgorithm] = useState<"fbp" | "osem">("fbp");
  const [filterType, setFilterType] = useState<RampFilterType>("hann");
  const [numSubsets, setNumSubsets] = useState(8);
  const [numIterations, setNumIterations] = useState(2);
  const nuclide = detectNuclide(projectionSet.meta);
  const [acOn, setAcOn] = useState(false);
  const [muSource, setMuSource] = useState<ChangParams["muSource"]>(nuclide ? "effective" : "manual");
  const [muText, setMuText] = useState(nuclide ? String(nuclideMu(nuclide, "effective")) : "");
  const [contour, setContour] = useState<ChangParams["contour"]>("ellipse");
  const [thresholdPct, setThresholdPct] = useState(20);
  const mu = parseFloat(muText.replace(",", "."));
  const muValid = Number.isFinite(mu) && mu > 0 && mu < 1;
  const chooseSource = (src: ChangParams["muSource"]) => {
    setMuSource(src);
    if (src !== "manual" && nuclide) setMuText(String(nuclideMu(nuclide, src)));
  };
  const attenuation: ChangParams | undefined = acOn && muValid ? { method: "chang", mu, muSource, nuclide: muSource === "manual" ? undefined : nuclide?.id, contour, thresholdPct } : undefined;

  const numFrames = projectionSet.frames.length;
  const minAngle = Math.min(...projectionSet.frames.map((f) => f.angleDeg));
  const maxAngle = Math.max(...projectionSet.frames.map((f) => f.angleDeg));

  const detectorSummaries = Array.from({ length: projectionSet.numDetectors }, (_, d) => {
    const frames = projectionSet.frames.filter((f) => f.detector === d);
    const angles = frames.map((f) => f.angleDeg);
    const uniqueAngles = new Set(angles.map((a) => Math.round(a)));
    return {
      d,
      count: frames.length,
      unique: uniqueAngles.size,
      min: angles.length ? Math.min(...angles) : 0,
      max: angles.length ? Math.max(...angles) : 0,
    };
  });

  return (
    <div className="recon-controls">
      <h3>{t("Akquisition")}</h3>
      <dl className="summary-list">
        <dt>{t("Datei(en)")}</dt>
        <dd>{projectionSet.meta.sourceFileName}</dd>
        <dt>{t("Detektorköpfe")}</dt>
        <dd>{projectionSet.numDetectors}</dd>
        <dt>{t("Projektionen")}</dt>
        <dd>{numFrames}</dd>
        <dt>{t("Winkelbereich")}</dt>
        <dd>
          {minAngle.toFixed(1)}° – {maxAngle.toFixed(1)}°
        </dd>
        <dt>{t("Winkel je Kopf")}</dt>
        <dd>
          {detectorSummaries.map((s) => (
            <div key={s.d}>
              {t("Kopf {v}: {v2}°–{v3}°", { v: s.d + 1, v2: s.min.toFixed(0), v3: s.max.toFixed(0) })}
              {s.unique !== s.count && <span style={{ color: "orange" }}> ({s.unique} eindeutig / {s.count} frames)</span>}
            </div>
          ))}
        </dd>
        <dt>{t("Bildgröße")}</dt>
        <dd>
          {projectionSet.cols} x {projectionSet.cols} x {projectionSet.rows} (x · y · z)
        </dd>
        <dt>{t("Pixelabstand")}</dt>
        <dd>
          {projectionSet.pixelSpacingMm[1].toFixed(2)} x {projectionSet.pixelSpacingMm[1].toFixed(2)} x{" "}
          {projectionSet.pixelSpacingMm[0].toFixed(2)} mm
        </dd>
        {projectionSet.meta.manufacturer && (
          <>
            <dt>{t("Hersteller")}</dt>
            <dd>{projectionSet.meta.manufacturer}</dd>
          </>
        )}
        {(nuclide || projectionSet.meta.radionuclide) && (
          <>
            <dt>{t("Radionuklid")}</dt>
            <dd>
              {nuclide?.id ?? projectionSet.meta.radionuclide}
              {projectionSet.meta.energyWindowKeV ? ` · ${projectionSet.meta.energyWindowKeV.toFixed(0)} keV` : ""}
            </dd>
          </>
        )}
      </dl>

      <h3>{t("Rekonstruktion")}</h3>
      <label className="field">
        {t("Algorithmus")}
        <select value={algorithm} onChange={(e) => setAlgorithm(e.target.value as "fbp" | "osem")} disabled={busy}>
          <option value="fbp">{t("Gefilterte Rückprojektion (FBP)")}</option>
          <option value="osem">{t("Iterativ (OSEM)")}</option>
        </select>
      </label>

      {algorithm === "fbp" && (
        <label className="field">
          {t("Filter")}
          <select value={filterType} onChange={(e) => setFilterType(e.target.value as RampFilterType)} disabled={busy}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {t(f.label)}
              </option>
            ))}
          </select>
        </label>
      )}

      {algorithm === "osem" && (
        <>
          <label className="field">
            {t("Subsets")}
            <input
              type="number"
              min={1}
              max={32}
              value={numSubsets}
              onChange={(e) => setNumSubsets(Number(e.target.value))}
              disabled={busy}
            />
          </label>
          <label className="field">
            {t("Iterationen")}
            <input
              type="number"
              min={1}
              max={20}
              value={numIterations}
              onChange={(e) => setNumIterations(Number(e.target.value))}
              disabled={busy}
            />
          </label>
        </>
      )}

      <h3>{t("Schwächungskorrektur")}</h3>
      <label className="checkbox-field">
        <input type="checkbox" checked={acOn} disabled={busy} onChange={(e) => setAcOn(e.target.checked)} />
        <InfoText
          details={t(
            "Chang 1. Ordnung: Jeder Voxel innerhalb der Körperkontur wird mit dem Kehrwert der mittleren Transmission über alle Richtungen multipliziert (gleichförmiges μ, keine Knochen/Luft). Gedacht für Gehirn und homogene Regionen, nicht für Thorax. Die Kontur wird aus der unkorrigierten Rekonstruktion bestimmt und als Overlay „Körperkontur (Chang)“ angezeigt – bitte prüfen. Bei OSEM wird die Korrektur ebenfalls nachträglich angewandt (Näherung).",
          )}
        >
          {t("Chang (gleichförmiges μ)")}
        </InfoText>
      </label>
      {acOn && (
        <>
          <label className="field">
            {t("μ-Quelle")}
            <select value={muSource} disabled={busy} onChange={(e) => chooseSource(e.target.value as ChangParams["muSource"])}>
              {nuclide && <option value="effective">{t("{id}: effektiv (ohne Streukorrektur)", { id: nuclide.id })}</option>}
              {nuclide && <option value="narrow">{t("{id}: schmaler Strahl, Wasser (mit Streukorrektur)", { id: nuclide.id })}</option>}
              <option value="manual">{t("manuell")}</option>
            </select>
          </label>
          <label className="field">
            {t("μ (cm⁻¹)")}
            <input
              type="text"
              inputMode="decimal"
              value={muText}
              disabled={busy}
              onChange={(e) => {
                setMuText(e.target.value);
                setMuSource("manual");
              }}
            />
          </label>
          {!muValid && <p className="tool-warning">{t("Bitte μ in cm⁻¹ eingeben (z. B. 0,11 für I-123, 0,12 für Tc-99m).")}</p>}
          <label className="field">
            {t("Kontur")}
            <select value={contour} disabled={busy} onChange={(e) => setContour(e.target.value as ChangParams["contour"])}>
              <option value="threshold">{t("Schwelle (Umriss)")}</option>
              <option value="ellipse">{t("Ellipse je Schicht")}</option>
            </select>
          </label>
          <label className="field">
            {t("Schwelle (% des robusten Maximums)")}
            <input type="number" min={2} max={60} step={1} value={thresholdPct} disabled={busy} onChange={(e) => setThresholdPct(Math.max(1, Math.min(90, Number(e.target.value) || 20)))} />
          </label>
        </>
      )}

      {!busy ? (
        <button
          className="primary-btn"
          disabled={acOn && !muValid}
          onClick={() =>
            onStart(
              algorithm === "fbp"
                ? { algorithm: "fbp", filterType, attenuation }
                : { algorithm: "osem", numSubsets, numIterations, attenuation },
            )
          }
        >
          {t("Rekonstruieren")}
        </button>
      ) : (
        <>
          <div className="progress-bar">
            <div className="progress-bar-fill" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
          </div>
          <div className="progress-label">{Math.round((progress ?? 0) * 100)}%</div>
          <button className="secondary-btn" onClick={onCancel}>
            {t("Abbrechen")}
          </button>
        </>
      )}
    </div>
  );
}
