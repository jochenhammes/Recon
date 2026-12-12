import { ChevronRight, Eye, EyeOff, MoreHorizontal, PenLine } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { t } from "../i18n";
export interface DatasetRow {
  id: string;
  /** Modality code/label (PT, CT, MR, Labels, …). */
  modality: string;
  name: string;
  /** Full name (tooltip). */
  title: string;
  tag?: string;
  isBase: boolean;
  /** Displayed in the viewer (base or visible overlay). */
  isShown: boolean;
  isActive: boolean;
  /** Short extra info, e.g. "bearbeitet", "dynamisch". */
  notes: string[];
  /** Acquisition date/time (short), shown as a second line under the name; full text as tooltip. */
  date?: { short: string; full: string };
}

const MOD_CLASS: Record<string, string> = { PT: "mod-pt", NM: "mod-nm", CT: "mod-ct", MR: "mod-mr", Labels: "mod-labels" };

/** One row per dataset (modality, name, roles); click expands the details. */
export function DatasetList({
  rows,
  details,
  onToggleShown,
  onActivate,
  onMakeBase,
  onRemove,
  extraItems,
}: {
  rows: DatasetRow[];
  /** Further menu entries of a row (e.g. "In den Patientenraum …" for standard-space datasets). */
  extraItems?: (id: string) => { label: string; action: () => void }[];
  details: (id: string) => ReactNode;
  onToggleShown: (id: string) => void;
  onActivate: (id: string) => void;
  onMakeBase: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<string | null>(null);
  const single = rows.length === 1;
  return (
    <section className="card dataset-list">
      <h3>Datensätze ({rows.length})</h3>
      <ul>
        {rows.map((r) => {
          const expanded = single || open.has(r.id);
          return (
            <li key={r.id} className={`${r.isActive && !single ? "active " : ""}${expanded ? "expanded" : ""}`}>
              <div className="dataset-row">
                <button
                  className="dataset-row-main"
                  aria-expanded={expanded}
                  title={t("{title} – Details {v}", { title: r.title, v: expanded ? t("ausblenden") : t("anzeigen") })}
                  onClick={() =>
                    !single &&
                    setOpen((o) => {
                      const n = new Set(o);
                      if (n.has(r.id)) n.delete(r.id);
                      else n.add(r.id);
                      return n;
                    })
                  }
                >
                  {!single && <ChevronRight size={14} className="chevron" />}
                  <span className={`mod-badge ${MOD_CLASS[r.modality] ?? "mod-other"}`}>{r.modality}</span>
                  <span className="dataset-row-text">
                    <span className="dataset-row-name">
                      {r.tag && <strong>{r.tag}</strong>}
                      <span>{r.name}</span>
                    </span>
                    {r.date && (
                      <span className="dataset-row-date" title={t("Aufnahme: {full}", { full: r.date.full })}>
                        {r.date.short}
                      </span>
                    )}
                  </span>
                  {r.isBase && !single && <span className="role-badge reference">{t("Basis")}</span>}
                  {r.notes.map((n) => (
                    <span key={n} className="row-note">
                      {n}
                    </span>
                  ))}
                </button>
                {!single && (
                  <>
                    <button
                      className={`icon-btn small${r.isShown ? " on" : ""}`}
                      disabled={r.isBase}
                      title={r.isBase ? t("Basis der Ansicht (immer angezeigt)") : r.isShown ? t("Ausblenden") : t("Im Viewer einblenden")}
                      aria-label={r.isShown ? t("Ausblenden") : t("Einblenden")}
                      onClick={() => onToggleShown(r.id)}
                    >
                      {r.isShown ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                    <button
                      className={`icon-btn small${r.isActive ? " on" : ""}`}
                      aria-pressed={r.isActive}
                      title={r.isActive ? t("Aktiv: Analyse, Bearbeiten, Header und Export beziehen sich auf diesen Datensatz") : t("Für Analyse, Bearbeiten, Header und Export wählen")}
                      aria-label={t("Aktiv setzen")}
                      onClick={() => onActivate(r.id)}
                    >
                      <PenLine size={14} />
                    </button>
                  </>
                )}
                <RowMenu
                  open={menu === r.id}
                  onOpenChange={(o) => setMenu(o ? r.id : null)}
                  items={[
                    ...(!r.isBase && !single ? [{ label: t("Als Basis der Ansicht"), action: () => onMakeBase(r.id) }] : []),
                    ...(extraItems?.(r.id) ?? []),
                    { label: t("Datensatz entfernen"), action: () => onRemove(r.id), danger: true },
                  ]}
                />
              </div>
              {expanded && <div className="dataset-row-details">{details(r.id)}</div>}
            </li>
          );
        })}
      </ul>
      {rows.length > 1 && (
        <p className="tool-hint dataset-legend">
          <Eye size={11} /> {t("eingeblendet ·")} <PenLine size={11} /> aktiv (Analyse, Bearbeiten, Export)
        </p>
      )}
    </section>
  );
}

function RowMenu({ open, onOpenChange, items }: { open: boolean; onOpenChange: (o: boolean) => void; items: { label: string; action: () => void; danger?: boolean }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpenChange(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onOpenChange(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open, onOpenChange]);
  return (
    <div className="row-menu" ref={ref}>
      <button className="icon-btn small" aria-haspopup="menu" aria-expanded={open} title={t("Weitere Aktionen")} aria-label={t("Weitere Aktionen")} onClick={() => onOpenChange(!open)}>
        <MoreHorizontal size={14} />
      </button>
      {open && (
        <div className="row-menu-list" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              className={it.danger ? "danger" : ""}
              onClick={() => {
                onOpenChange(false);
                it.action();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
