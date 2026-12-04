import { useState } from "react";
import { type FollowupReport, followupClipboard } from "../tumor/followupReport";

import { t } from "../i18n";

/** Copy (formatted for word processors plus tab-separated text), show and CSV for a lesion report (1–4 time points). */
export function ReportActions({ report, onShowReport, onCsv }: { report: FollowupReport; onShowReport: () => void; onCsv: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(withTable: boolean, withSummary: boolean, what: string) {
    const { html, text } = followupClipboard(report, withTable, withSummary);
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      } else await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied(t("Kopieren nicht möglich – Browser erlaubt keinen Zugriff auf die Zwischenablage."));
    }
    setTimeout(() => setCopied(null), 4000);
  }
  return (
    <>
      <div className="button-row" style={{ flexWrap: "wrap" }}>
        <button className="secondary-btn" title={t("Läsionstabelle mit Summen und Bewertung für Word, Pages oder LibreOffice")} onClick={() => void copy(true, true, t("Tabelle und Bewertung kopiert"))}>
          {t("Tabelle + Bewertung kopieren")}
        </button>
        <button className="secondary-btn" onClick={() => void copy(true, false, t("Tabelle kopiert"))}>
          {t("Tabelle kopieren")}
        </button>
        <button className="secondary-btn" onClick={() => void copy(false, true, t("Bewertung kopiert"))}>
          {t("Bewertung kopieren")}
        </button>
        <button className="secondary-btn" onClick={onShowReport}>
          {t("Bericht anzeigen")}
        </button>
        <button className="secondary-btn" title={t("Bericht als CSV")} onClick={onCsv}>
          CSV
        </button>
      </div>
      {copied && <p className="tool-hint">{copied}</p>}
    </>
  );
}
