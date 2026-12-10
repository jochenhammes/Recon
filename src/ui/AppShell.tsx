import type { LucideIcon } from "lucide-react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { t } from "../i18n";
export interface ShellTab {
  id: string;
  label: string;
  /** Shorter label for the navigation rail (defaults to `label`). */
  shortLabel?: string;
  icon: LucideIcon;
  content: ReactNode;
  disabled?: boolean;
  /** Shown as tooltip when disabled. */
  disabledReason?: string;
  /** Small badge on the nav item (e.g. number of edits). */
  badge?: string | number;
  /** Use a wider side panel (e.g. header table). */
  wide?: boolean;
}

export interface AppShellProps {
  tabs: ShellTab[];
  activeTab: string;
  onTabChange: (id: string) => void;
  panelOpen: boolean;
  onPanelOpenChange: (open: boolean) => void;
  /** Content in the middle of the header (activity indicator). */
  headerInfo?: ReactNode;
  /** Buttons at the right end of the header (e.g. save project, manual). */
  headerActions?: ReactNode;
  children: ReactNode;
}

export function AppShell(props: AppShellProps) {
  const { tabs, activeTab, onTabChange, panelOpen, onPanelOpenChange } = props;
  const current = tabs.find((t) => t.id === activeTab) ?? tabs[0];
  const [panelWidth, setPanelWidth] = usePanelWidth();
  // Tabs stay mounted once visited (hidden when inactive), so running jobs, results and open cards survive a tab switch.
  const [visited, setVisited] = useState<Set<string>>(() => new Set([current.id]));
  if (!visited.has(current.id)) setVisited(new Set(visited).add(current.id));
  const width = current.wide ? Math.max(panelWidth, WIDE_WIDTH) : panelWidth;
  // the selected tab stays visible when the rail scrolls (low screens)
  const railRef = useRef<HTMLElement>(null);
  useEffect(() => {
    railRef.current?.querySelector(".nav-item.selected")?.scrollIntoView?.({ block: "nearest" });
  }, [current.id, panelOpen]);

  return (
    <div className="shell">
      <header className="shell-header">
        <div className="brand">
          <BrandMark />
          <h1>{t("Recon Studio")}</h1>
        </div>
        <div className="header-info">{props.headerInfo}</div>
        <div className="header-actions">{props.headerActions}</div>
      </header>
      <div className="shell-body">
        <nav ref={railRef} className="nav-rail" aria-label={t("Werkzeuge")}>
          {tabs.map((t) => {
            const Icon = t.icon;
            const selected = t.id === current.id && panelOpen;
            return (
              <button
                key={t.id}
                className={`nav-item${selected ? " selected" : ""}${t.disabled ? " disabled" : ""}`}
                aria-disabled={t.disabled}
                aria-pressed={selected}
                title={t.disabled && t.disabledReason ? `${t.label} – ${t.disabledReason}` : t.label}
                onClick={() => {
                  if (t.disabled) return;
                  if (t.id === current.id) onPanelOpenChange(!panelOpen);
                  else {
                    onTabChange(t.id);
                    onPanelOpenChange(true);
                  }
                }}
              >
                <Icon size={20} strokeWidth={1.7} />
                <span>{t.shortLabel ?? t.label}</span>
                {t.badge !== undefined && t.badge !== 0 && <em className="nav-badge">{t.badge}</em>}
              </button>
            );
          })}
          <div className="nav-spacer" />
          <button
            className="nav-item nav-toggle"
            title={panelOpen ? "Panel einklappen" : "Panel ausklappen"}
            aria-label={panelOpen ? "Panel einklappen" : "Panel ausklappen"}
            onClick={() => onPanelOpenChange(!panelOpen)}
          >
            {panelOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </button>
        </nav>
        <aside className="side-panel" style={{ width }} aria-label={current.label} hidden={!panelOpen}>
          <div className="side-panel-head">
            <h2>{current.label}</h2>
          </div>
          {tabs
            .filter((t) => visited.has(t.id))
            .map((t) => (
              <div key={t.id} className="side-panel-body" hidden={t.id !== current.id}>
                {t.content}
              </div>
            ))}
          <ResizeHandle width={width} onChange={setPanelWidth} />
        </aside>
        <main className="workspace">{props.children}</main>
      </div>
    </div>
  );
}

function BrandMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="none" stroke="var(--accent)" strokeWidth="2.5" opacity="0.45" />
      <circle cx="16" cy="16" r="8" fill="none" stroke="var(--accent)" strokeWidth="2.5" opacity="0.75" />
      <circle cx="16" cy="16" r="3.5" fill="var(--accent-strong)" />
    </svg>
  );
}

const DEFAULT_WIDTH = 340;
const WIDE_WIDTH = 480;
const MIN_WIDTH = 280;
const WIDTH_KEY = "recon-studio-panel-width";
const maxWidth = () => Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.6));
const clampWidth = (w: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, w)));

/** Side panel width, remembered per browser. */
function usePanelWidth(): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => {
    try {
      const v = Number(localStorage.getItem(WIDTH_KEY));
      return v ? clampWidth(v) : DEFAULT_WIDTH;
    } catch {
      return DEFAULT_WIDTH;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      /* storage unavailable */
    }
  }, [width]);
  useEffect(() => {
    const onResize = () => setWidth((w) => clampWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return [width, (w) => setWidth(clampWidth(w))];
}

/** Drag handle on the right edge of the side panel (double click: default width, arrow keys: ±20 px). */
function ResizeHandle({ width, onChange }: { width: number; onChange: (w: number) => void }) {
  const drag = useRef<{ x: number; w: number } | null>(null);
  return (
    <div
      className="panel-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("Panelbreite")}
      aria-valuenow={width}
      aria-valuemin={MIN_WIDTH}
      tabIndex={0}
      title={t("Ziehen: Panelbreite ändern · Doppelklick: Standardbreite")}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, w: width };
        document.body.classList.add("resizing-panel");
      }}
      onPointerMove={(e) => {
        if (drag.current) onChange(drag.current.w + e.clientX - drag.current.x);
      }}
      onPointerUp={() => {
        drag.current = null;
        document.body.classList.remove("resizing-panel");
      }}
      onPointerCancel={() => {
        drag.current = null;
        document.body.classList.remove("resizing-panel");
      }}
      onDoubleClick={() => onChange(DEFAULT_WIDTH)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") onChange(width - 20);
        else if (e.key === "ArrowRight") onChange(width + 20);
        else return;
        e.preventDefault();
      }}
    />
  );
}
