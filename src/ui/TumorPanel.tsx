import { useEffect, useRef, useState } from "react";
import { BigTable } from "./BigTable";
import { Card } from "./Card";
import { InfoText } from "./Info";
import { formatValue } from "../components/format";
import type { TumorBurden } from "../tumor/metrics";
import { EXCLUSION_PRESETS } from "../tumor/organs";
import { type Lesion, type ThresholdMethod, describeMethod } from "../tumor/segment";
import type { Option } from "./NormalizationPanel";
import { activeReview, setActiveReview } from "./reviewFocus";
import type { ReactNode } from "react";

import { t, tk } from "../i18n";
export type TumorMode = "none" | "pick" | "add" | "erase";
export type TumorIndication = "lymphoma" | "psma";

type PresetId = "suv4" | "suv25" | "pct41" | "liver" | "psma3" | "custom" | "imgPct";

const PRESETS: Record<TumorIndication, { id: PresetId; label: string }[]> = {
  lymphoma: [
    { id: "suv4", label: tk("SUV ≥ 4,0 (LYSA)") },
    { id: "suv25", label: tk("SUV ≥ 2,5") },
    { id: "pct41", label: tk("41 % SUVmax je Läsion") },
    { id: "liver", label: tk("Leber: 1,5 × Mittel + 2 SD (PERCIST)") },
    { id: "custom", label: tk("Eigene SUV-Schwelle") },
  ],
  psma: [
    { id: "psma3", label: "SUV ≥ 3 (PSMA-TV)" },
    { id: "liver", label: tk("Leber-basiert (a × Mittel + b × SD)") },
    { id: "pct41", label: tk("41 % SUVmax je Läsion") },
    { id: "custom", label: tk("Eigene SUV-Schwelle") },
  ],
};

/** Without SUV (e.g. therapy SPECT in counts): thresholds in the image's own unit or relative to its maximum. */
const RAW_PRESETS: { id: PresetId; label: string }[] = [
  { id: "pct41", label: tk("41 % des Läsionsmaximums") },
  { id: "imgPct", label: tk("Anteil des Bildmaximums") },
  { id: "liver", label: tk("Leber-basiert (a × Mittel + b × SD)") },
  { id: "custom", label: tk("Eigene Schwelle") },
];

/** Threshold chosen in the card, for the automatic follow-up: a ready method, or the liver factors (the liver
 *  reference then comes from each time point's organ map). */
export interface TumorMethodSpec {
  method: ThresholdMethod | null;
  liver?: { a: number; b: number };
  minVolumeMl: number;
  label: string;
}

export interface TumorPanelProps {
  /** Reports the currently chosen threshold (also before running). */
  onMethodChange?: (spec: TumorMethodSpec) => void;
  /** Report actions for the baseline finding (copy, show, CSV), shown under the result. */
  report?: ReactNode;
  targets: Option[];
  targetId: string | null;
  onTargetChange: (id: string) => void;
  /** e.g. "SUV (Körpergewicht)" or a warning when no SUV is available. */
  unitInfo: string;
  suvAvailable: boolean;
  /** Adds a lesion at the crosshair by region growing down to the fraction of its maximum. */
  onAddLesionAtCursor: (fraction: number) => void;
  cursorSet: boolean;
  /** Unit of the image values when there is no SUV (Counts, Bq/ml). */
  rawUnit: string;
  /** Maximum of the image (raw units), for thresholds relative to it. */
  rawMax: number;
  liver: { mean: number; sd: number; ml: number } | null;
  voiAvailable: boolean;
  onLiverFromVoi: () => void;
  busy: boolean;
  error: string | null;
  onRun: (method: ThresholdMethod, minVolumeMl: number, indication: TumorIndication) => void;
  description: string | null;
  burden: TumorBurden | null;
  lesions: Lesion[];
  mode: TumorMode;
  onModeChange: (m: TumorMode) => void;
  brushMm: number;
  onBrushMmChange: (mm: number) => void;
  onToggle: (id: number) => void;
  onGoto: (id: number) => void;
  /** Lesion being reviewed (cursor there). */
  focusId: number | null;
  /** Confirm (true) or reject (false) a lesion; the app moves on to the next unreviewed one. */
  onReview: (id: number, include: boolean) => void;
  /** Removes excluded lesions for good and renumbers the rest. */
  onCleanup: () => void;
  onExportCsv: () => void;
  onExportNifti: () => void;
  onClear: () => void;
  indication: TumorIndication;
  onIndicationChange: (i: TumorIndication) => void;
  /** CT organ label datasets (e.g. from the organ segmentation). */
  organOptions: Option[];
  organId: string | null;
  onOrganChange: (id: string | null) => void;
  autoExclude: boolean;
  onAutoExcludeChange: (v: boolean) => void;
  canAutoLiver: boolean;
  onAutoLiver: () => void;
  /** Bone / soft-tissue split (PSMA). */
  split: { bone: TumorBurden; soft: TumorBurden } | null;
}

const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");

export function TumorPanel(props: TumorPanelProps) {
  const { indication } = props;
  const [preset, setPreset] = useState<PresetId>("suv4");
  const [customSuv, setCustomSuv] = useState("3");
  const [liverA, setLiverA] = useState("1.5");
  const [liverB, setLiverB] = useState("2");
  const [minMl, setMinMl] = useState("0.5");
  const [imgPct, setImgPct] = useState("30");
  const [detectPct, setDetectPct] = useState("20");
  const [growPct, setGrowPct] = useState("40");
  const suv = props.suvAvailable;
  const unit = suv ? "SUV" : props.rawUnit || "Originalwert";
  const lbl = {
    max: suv ? "SUVmax" : "Max",
    mean: suv ? "SUVmean" : "Mittel",
    peak: suv ? "SUVpeak" : "Peak",
    tlg: suv ? "ml·SUV" : `ml·${unit}`,
  };
  const presets = suv ? PRESETS[indication] : RAW_PRESETS;
  const active = presets.some((p) => p.id === preset) ? preset : presets[0].id;
  const num = (s: string) => parseFloat(s.replace(",", "."));
  const tlgLabel = indication === "psma" ? "TL-PSMA" : "TLG";

  const method = (): ThresholdMethod | null => {
    switch (active) {
      case "suv4":
        return { kind: "absolute", suv: 4 };
      case "suv25":
        return { kind: "absolute", suv: 2.5 };
      case "psma3":
        return { kind: "absolute", suv: 3 };
      case "pct41":
        // Without SUV the detection threshold is a share of the image maximum.
        return { kind: "percentMax", percent: 0.41, detectSuv: suv ? (indication === "psma" ? 3 : 2.5) : (num(detectPct) / 100) * props.rawMax };
      case "imgPct":
        return Number.isFinite(num(imgPct)) && props.rawMax > 0 ? { kind: "absolute", suv: (num(imgPct) / 100) * props.rawMax } : null;
      case "custom":
        return Number.isFinite(num(customSuv)) ? { kind: "absolute", suv: num(customSuv) } : null;
      case "liver":
        return props.liver ? { kind: "liver", a: num(liverA), b: num(liverB), liverMean: props.liver.mean, liverSd: props.liver.sd } : null;
    }
  };
  const m = method();
  const b = props.burden;
  const presetLabel = t(presets.find((p) => p.id === active)?.label ?? "");
  const onMethodChange = props.onMethodChange;
  const specKey = JSON.stringify([m, active, liverA, liverB, minMl, presetLabel]);
  useEffect(() => {
    onMethodChange?.({
      method: m,
      liver: active === "liver" ? { a: num(liverA), b: num(liverB) } : undefined,
      minVolumeMl: Math.max(0, num(minMl) || 0),
      label: active === "liver" ? t("Leber: {a} × Mittel + {b} × SD", { a: liverA, b: liverB }) : m ? describeMethod(m) : presetLabel,
    });
  }, [specKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Card title={<>{t("Tumorlast (metabolisches Tumorvolumen)")}</>}>
        <div className="segmented-control" role="group" aria-label={t("Indikation")}>
          <button className={indication === "lymphoma" ? "active" : ""} onClick={() => props.onIndicationChange("lymphoma")}>
            {t("Lymphom (FDG)")}
          </button>
          <button className={indication === "psma" ? "active" : ""} onClick={() => props.onIndicationChange("psma")}>
            PSMA
          </button>
        </div>
        <label className="field">
          PET / SPECT
          <select value={props.targetId ?? ""} disabled={props.busy} onChange={(e) => props.onTargetChange(e.target.value)}>
            {props.targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <InfoText warn={!props.suvAvailable} details={props.unitInfo}>
          {suv ? t("Schwellen in SUV") : t("Kein SUV – Schwellen in {unit}", { unit })}
        </InfoText>
        <label className="field">
          {t("Methode")}
          <select value={active} disabled={props.busy} onChange={(e) => setPreset(e.target.value as PresetId)}>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {t(p.label)}
              </option>
            ))}
          </select>
        </label>
        {!suv && active === "imgPct" && (
          <label className="field">
            {t("Schwelle (% des Bildmaximums)")}
            <input value={imgPct} onChange={(e) => setImgPct(e.target.value)} />
          </label>
        )}
        {!suv && active === "pct41" && (
          <label className="field">
            {t("Läsionen erkennen ab (% des Bildmaximums)")}
            <input value={detectPct} onChange={(e) => setDetectPct(e.target.value)} />
          </label>
        )}
        {!suv && (active === "imgPct" || active === "pct41") && props.rawMax > 0 && (
          <p className="tool-hint">
            {t("Bildmaximum {v} {unit} → Schwelle", { v: formatValue(Number(props.rawMax.toPrecision(4))), unit })}{" "}
            {formatValue(Number((((active === "imgPct" ? num(imgPct) : num(detectPct)) / 100) * props.rawMax).toPrecision(4)))} {unit}
            {active === "pct41" ? t(" zur Erkennung, dann 41 % des Maximums je Läsion") : ""}
          </p>
        )}
        {active === "custom" && (
          <label className="field">
            {t("Schwelle ({unit})", { unit })}
            <input value={customSuv} onChange={(e) => setCustomSuv(e.target.value)} />
          </label>
        )}
        {active === "liver" && (
          <>
            <div className="inline-fields">
              <label className="field">
                {t("a (× Mittel)")}
                <input value={liverA} onChange={(e) => setLiverA(e.target.value)} />
              </label>
              <label className="field">
                b (× SD)
                <input value={liverB} onChange={(e) => setLiverB(e.target.value)} />
              </label>
              <span />
            </div>
            {props.liver ? (
              <p className="tool-hint">
                {t("Leber {v} ± {v2} {unit} ({v3} ml) → Schwelle {v4} {unit2}", { v: f(props.liver.mean), v2: f(props.liver.sd), unit, v3: f(props.liver.ml, 1), v4: f(num(liverA) * props.liver.mean + num(liverB) * props.liver.sd), unit2: unit })}
              </p>
            ) : (
              <InfoText warn details={t("Leber-Referenz (PERCIST): 3-cm-Kugel-VOI (Radius 15 mm) im rechten Leberlappen – automatisch aus der CT-Lebermaske oder im Bereich „Bearbeiten“ setzen und hier übernehmen.")}>
                {t("Leber-Referenz fehlt")}
              </InfoText>
            )}
            <div className="button-row">
              <button className="secondary-btn" disabled={!props.canAutoLiver} onClick={props.onAutoLiver} title={t("3-cm-Kugel im rechten Leberlappen aus der CT-Lebermaske")}>
                {t("Leber-VOI automatisch")}
              </button>
              <button className="secondary-btn" disabled={!props.voiAvailable} onClick={props.onLiverFromVoi}>
                {t("Aktuelle VOI übernehmen")}
              </button>
            </div>
          </>
        )}
        <label className="field">
          {t("Organmasken (CT)")}
          <select value={props.organId ?? ""} disabled={props.busy} onChange={(e) => props.onOrganChange(e.target.value || null)}>
            <option value="">{t("keine")}</option>
            {props.organOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {t(o.label)}
              </option>
            ))}
          </select>
        </label>
        {props.organId && (
          <>
            <label className="checkbox-field">
              <input type="checkbox" checked={props.autoExclude} onChange={(e) => props.onAutoExcludeChange(e.target.checked)} />
              Physiologische Anreicherung ausschließen: {EXCLUSION_PRESETS[indication].map((n) => n.replace(/_/g, " ")).join(", ")}
            </label>
            {indication === "psma" && (
              <InfoText details={t("Speichel- und Tränendrüsen sind im CT-Modell nicht enthalten – Kopf-Anreicherungen bitte per Klick ausschließen.")}>{t("Drüsen von Hand ausschließen")}</InfoText>
            )}
          </>
        )}
        {props.organOptions.length === 0 && (
          <InfoText details={t("Ohne Organmasken: oben „Organe segmentieren“ (CT nötig) – dann werden Niere, Blase usw. automatisch als physiologische Anreicherung ausgeschlossen.")}>{t("Keine Organmasken")}</InfoText>
        )}
        <label className="field">
          {t("Mindestvolumen je Läsion (ml)")}
          <input value={minMl} onChange={(e) => setMinMl(e.target.value)} />
        </label>
        <button className="primary-btn" disabled={props.busy || !m || !props.targetId} onClick={() => m && props.onRun(m, Math.max(0, num(minMl) || 0), indication)}>
          {props.busy ? t("Wird segmentiert …") : t("Läsionen segmentieren")}
        </button>
        {props.error && <div className="error-banner">{props.error}</div>}
      </Card>

      <Card
        title={<>{t("Läsion manuell (Fadenkreuz)")}</>}
        persistKey="tumor-manual"
        info={t("Einzelne Zielläsionen gezielt erfassen: Fadenkreuz in die Läsion setzen (Klick in den Viewer) und hinzufügen. Gesucht wird das Maximum im Umkreis von 10 mm; von dort wächst die Läsion in 3D über alle verbundenen Voxel mit mindestens dem eingestellten Anteil dieses Maximums (höchstens 60 mm vom Maximum entfernt, bestehende Läsionen bleiben unberührt). Die Läsion wird als bestätigt übernommen – ohne vorherige automatische Segmentierung entsteht ein neues Ergebnis nur aus manuellen Läsionen. Für die Dosimetrie z. B. die Zielläsionen auf dem SPECT des ersten Zeitpunkts definieren.")}
      >
        <div className="field-row">
          <label className="field">
            {t("Grenze (% des Maximums)")}
            <input value={growPct} onChange={(e) => setGrowPct(e.target.value)} />
          </label>
          <button
            className="primary-btn"
            disabled={props.busy || !props.targetId || !props.cursorSet || !(num(growPct) > 0 && num(growPct) < 100)}
            onClick={() => props.onAddLesionAtCursor(num(growPct) / 100)}
            title={props.cursorSet ? t("Läsion am Fadenkreuz hinzufügen") : t("Erst das Fadenkreuz in die Läsion setzen")}
          >
            {t("Läsion am Fadenkreuz hinzufügen")}
          </button>
        </div>
        <p className="tool-hint">{t("Grenze relativ zum Maximum der Läsion ({unit}); üblich 40–50 %.", { unit: suv ? "SUV" : unit })}</p>
      </Card>

      {b && (
        <Card title={<>{t("Ergebnis")}</>}>
          <p className="tool-hint">{props.description}</p>
          <dl className="summary-list">
            <dt>{t("Läsionen")}</dt>
            <dd>{b.lesions}</dd>
            <dt>{indication === "psma" ? "PSMA-TV" : "TMTV"}</dt>
            <dd>{f(b.tmtv, 1)} ml</dd>
            <dt>{tlgLabel}</dt>
            <dd>
              {f(b.tlg, 1)} {lbl.tlg}
            </dd>
            <dt>{lbl.max}</dt>
            <dd>{f(b.suvMax)}</dd>
            <dt>{lbl.mean}</dt>
            <dd>{f(b.suvMean)}</dd>
            {indication === "psma" && props.split && (
              <>
                <dt>{t("davon Knochen")}</dt>
                <dd>
                  {props.split.bone.lesions} · {f(props.split.bone.tmtv, 1)} ml
                </dd>
                <dt>{t("davon Weichteil")}</dt>
                <dd>
                  {props.split.soft.lesions} · {f(props.split.soft.tmtv, 1)} ml
                </dd>
              </>
            )}
            {indication === "lymphoma" && (
              <>
                <dt>{t("Dmax")}</dt>
                <dd>{f(b.dmax / 10, 1)} cm</dd>
                <dt>{t("Dmax_bulk")}</dt>
                <dd>{f(b.dmaxBulk / 10, 1)} cm</dd>
              </>
            )}
          </dl>
          <div className="segmented-control" role="group" aria-label={t("Korrektur")}>
            {(
              [
                ["none", "Ansehen"],
                ["pick", "Klick: ein/aus"],
                ["add", "Pinsel +"],
                ["erase", "Pinsel −"],
              ] as [TumorMode, string][]
            ).map(([k, label]) => (
              <button key={k} className={props.mode === k ? "active" : ""} onClick={() => props.onModeChange(k)}>
                {label}
              </button>
            ))}
          </div>
          {(props.mode === "add" || props.mode === "erase") && (
            <label className="field">
              {t("Pinselradius {brushMm} mm", { brushMm: props.brushMm })}
              <input type="range" min={2} max={30} value={props.brushMm} onChange={(e) => props.onBrushMmChange(Number(e.target.value))} />
            </label>
          )}
          <p className="tool-hint">
            {props.mode === "pick"
              ? t("Klick auf eine Läsion im Bild schließt sie ein oder aus (z. B. physiologische Anreicherung).")
              : props.mode === "add"
                ? t("Ziehen ergänzt Läsionsvoxel (in die angeklickte Läsion bzw. als neue Läsion).")
                : props.mode === "erase"
                  ? t("Ziehen entfernt Voxel aus den Läsionen.")
                  : t("Ausgeschlossene Läsionen werden nicht angezeigt und nicht gezählt.")}
          </p>
          {props.report}
          <ReviewBox lesions={props.lesions} focusId={props.focusId} onGoto={props.onGoto} onReview={props.onReview} onCleanup={props.onCleanup} />
          <div className="button-row">
            <button className="secondary-btn" onClick={props.onExportCsv}>
              CSV
            </button>
            <button className="secondary-btn" onClick={props.onExportNifti}>
              {t("Maske (NIfTI)")}
            </button>
            <button className="secondary-btn" title={t("Das ganze Tumorlast-Ergebnis (und den Läsionen-Datensatz) löschen")} onClick={props.onClear}>
              {t("Ergebnis löschen")}
            </button>
          </div>
          <BigTable title={t("Tumorlast – Läsionen")} onCsv={props.onExportCsv}>
            <table className="region-table">
              <thead>
                <tr>
                  <th />
                  <th title={t("Prüfstatus: ✓ bestätigt, ✗ verworfen, · offen")}>{t("Geprüft")}</th>
                  <th>Nr</th>
                  <th>ml</th>
                  <th>{lbl.max}</th>
                  <th>{lbl.peak}</th>
                  <th>{tlgLabel}</th>
                  {props.organId && <th>{t("Ort")}</th>}
                </tr>
              </thead>
              <tbody>
                {[...props.lesions]
                  .sort((x, y) => y.suvMax - x.suvMax)
                  .map((l) => (
                    <tr
                      key={l.id}
                      className={`clickable${l.included ? "" : " excluded-row"}${l.id === props.focusId ? " focus-row" : ""}`}
                      onClick={() => props.onGoto(l.id)}
                      title={l.note ?? t("Zur Läsion springen")}
                    >
                      <td>
                        <input type="checkbox" checked={l.included} onClick={(e) => e.stopPropagation()} onChange={() => props.onToggle(l.id)} />
                      </td>
                      <td className="review-cell">{l.reviewed ? (l.included ? "✓" : "✗") : "·"}</td>
                      <td>{l.id}</td>
                      <td>{formatValue(l.volumeMl)}</td>
                      <td>{f(l.suvMax)}</td>
                      <td>{f(l.suvPeak)}</td>
                      <td>{f(l.tlg, 1)}</td>
                      {props.organId && <td className="organ-cell">{l.bone ? t("Knochen") : (l.organ ?? "")}</td>}
                    </tr>
                  ))}
              </tbody>
            </table>
          </BigTable>
        </Card>
      )}
    </>
  );
}

/**
 * Guided review: step through the lesions (SUVmax descending), confirm or reject each one; keyboard: Enter = confirm,
 * Entf/Backspace = reject, ←/→ = previous/next (while the tumor panel is shown and no input field has the focus).
 */
function ReviewBox({
  lesions,
  focusId,
  onGoto,
  onReview,
  onCleanup,
}: {
  lesions: Lesion[];
  focusId: number | null;
  onGoto: (id: number) => void;
  onReview: (id: number, include: boolean) => void;
  onCleanup: () => void;
}) {
  const [owner] = useState(() => Symbol("tumor-review"));
  const ref = useRef<HTMLDivElement>(null);
  const sorted = [...lesions].sort((a, b) => b.suvMax - a.suvMax);
  const idx = sorted.findIndex((l) => l.id === focusId);
  const cur = idx >= 0 ? sorted[idx] : null;
  const reviewed = lesions.filter((l) => l.reviewed).length;
  const excluded = lesions.filter((l) => !l.included).length;
  const step = (d: number) => {
    if (!sorted.length) return;
    const i = idx < 0 ? 0 : (idx + d + sorted.length) % sorted.length;
    onGoto(sorted[i].id);
  };
  const firstOpen = () => onGoto((sorted.find((l) => !l.reviewed) ?? sorted[0]).id);

  const latest = useRef({ cur, step, onReview });
  latest.current = { cur, step, onReview };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Only while this panel is visible, no modifier, and not typing in a field.
      if (!ref.current?.offsetParent || e.ctrlKey || e.metaKey || e.altKey) return;
      if (activeReview() !== null && activeReview() !== owner) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea, [contenteditable=true]")) return;
      // Enter on a focused button already clicks it (e.g. "Bestätigen" again for the next lesion).
      if (e.key === "Enter" && t.closest("button")) return;
      const { cur, step, onReview } = latest.current;
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "Enter" && cur) onReview(cur.id, true);
      else if ((e.key === "Delete" || e.key === "Backspace") && cur) onReview(cur.id, false);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [owner]);

  if (!lesions.length) return null;
  return (
    <div className="review-box" ref={ref} onPointerDown={() => setActiveReview(owner)}>
      <div className="review-head">
        <strong>{t("Durchsehen")}</strong>
        <span>
          {reviewed}/{lesions.length} geprüft
        </span>
      </div>
      <div className="review-progress" aria-hidden="true">
        <span style={{ width: `${(100 * reviewed) / lesions.length}%` }} />
      </div>
      {cur ? (
        <p className="tool-hint">
          {t("Läsion {id} ({v}/{length}) · {v2} ml · max. {v3}", { id: cur.id, v: idx + 1, length: sorted.length, v2: formatValue(cur.volumeMl), v3: formatValue(cur.suvMax) })}
          {cur.bone ? " · Knochen" : cur.organ ? ` · ${cur.organ.replace(/_/g, " ")}` : ""} ·{" "}
          {cur.reviewed ? (cur.included ? t("bestätigt") : "verworfen") : cur.included ? "offen" : t("offen (ausgeschlossen)")}
        </p>
      ) : (
        <InfoText details={t("Jede Läsion ansehen und bestätigen oder verwerfen – die Ansicht springt jeweils zur nächsten offenen.")}>{t("Läsionen prüfen")}</InfoText>
      )}
      {cur ? (
        <div className="review-buttons">
          <button className="secondary-btn" onMouseDown={(e) => e.preventDefault()} title={t("Vorherige (←)")} onClick={() => step(-1)}>
            ◀
          </button>
          <button className="secondary-btn confirm" onMouseDown={(e) => e.preventDefault()} title={t("Bestätigen (Enter)")} onClick={() => onReview(cur.id, true)}>
            {t("✓ Bestätigen")}
          </button>
          <button className="secondary-btn reject" onMouseDown={(e) => e.preventDefault()} title={t("Verwerfen (Entf)")} onClick={() => onReview(cur.id, false)}>
            {t("✗ Verwerfen")}
          </button>
          <button className="secondary-btn" onMouseDown={(e) => e.preventDefault()} title={t("Nächste (→)")} onClick={() => step(1)}>
            ▶
          </button>
        </div>
      ) : (
        <button className="secondary-btn" onMouseDown={(e) => e.preventDefault()} onClick={firstOpen}>
          {t("Durchsehen starten")}
        </button>
      )}
      {cur && <p className="tool-hint review-keys">Tastatur: Enter = bestätigen · Entf = verwerfen · ←/→ = blättern</p>}
      <button className="secondary-btn" disabled={!excluded} title={t("Ausgeschlossene Läsionen endgültig entfernen, übrige nach dem Maximum neu nummerieren")} onClick={onCleanup}>
        {t("Bereinigen")}{excluded ? t(" ({excluded} ausgeschlossene entfernen)", { excluded }) : ""}
      </button>
    </div>
  );
}
