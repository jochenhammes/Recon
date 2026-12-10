/**
 * Brain MRI segmentation in the browser (FastSurferVINN, see brainSeg.ts): model download/cache on the main
 * thread, conform + three network views + post-processing in a worker, with a watchdog that restarts a hanging
 * WebGPU run on the CPU.
 */
import type { TargetGrid } from "../resample/resample";
import type { SegmentProgress } from "../segmentation/infer";
import { loadModelBytesFrom, type ModelParts, tileTimeLimitSec } from "../segmentation/ctSegment";
import type { Volume3D } from "../viewer/volume";
import type { BrainSegJob } from "../workers/brainseg.worker";
import type { CtSegBackend } from "../workers/ctseg.worker";
import { tr } from "../i18n";
import { withLang } from "../i18n/lang";
import type { Plane } from "./brainSeg";
import { PLANES } from "./brainSeg";

export const BRAIN_MODEL_BASE = `${import.meta.env.BASE_URL}models/fastsurfer-vinn/`;

export interface BrainModelMeta {
  name: string;
  source: string;
  license: string;
  views: Record<Plane, ModelParts>;
}

export const BRAIN_MODEL_ATTRIBUTION = "FastSurferVINN aparc.DKTatlas+aseg (Henschel et al., NeuroImage 2020/2022; Deep-MI/FastSurfer), Apache-2.0";

export interface BrainSegResult {
  /** FreeSurfer labels (aparc.DKTatlas+aseg) on the conformed 256³ grid. */
  labels: Int16Array;
  pCortex: Uint8Array;
  pWm: Uint8Array;
  mask: Uint8Array;
  /** Conformed grid (1 mm, LIA) in the T1's patient coordinates. */
  grid: TargetGrid;
  backend: string;
  note?: string;
}

export interface BrainSegRun {
  promise: Promise<BrainSegResult>;
  cancel: () => void;
}

export async function loadBrainModelMeta(): Promise<BrainModelMeta> {
  const r = await fetch(`${BRAIN_MODEL_BASE}model.json`);
  if (!r.ok) throw new Error(tr("Modellbeschreibung nicht ladbar ({status}).", { status: r.status }));
  return r.json();
}

/** Downloads (or takes from the cache) the three view models. */
async function loadBrainModels(meta: BrainModelMeta, onProgress: (p: SegmentProgress) => void): Promise<Record<Plane, ArrayBuffer>> {
  const total = PLANES.reduce((s, p) => s + meta.views[p].bytes, 0);
  let before = 0;
  const out = {} as Record<Plane, ArrayBuffer>;
  for (const p of PLANES) {
    out[p] = await loadModelBytesFrom(BRAIN_MODEL_BASE, meta.views[p], (l) =>
      onProgress({ done: before + l, total, stage: tr("Modell laden ({v} / {v2} MB)", { v: ((before + l) / 1e6).toFixed(0), v2: (total / 1e6).toFixed(0) }) }),
    );
    before += meta.views[p].bytes;
  }
  return out;
}

export function runBrainSegmentation(t1: Volume3D, backend: CtSegBackend, onProgress: (p: SegmentProgress) => void): BrainSegRun {
  let worker: Worker | null = null;
  let watchdog: ReturnType<typeof setInterval> | null = null;
  let cancelled = false;
  let rejectFn: (e: unknown) => void = () => {};
  const stopAll = () => {
    if (watchdog) clearInterval(watchdog);
    watchdog = null;
    worker?.terminate();
  };
  const promise = new Promise<BrainSegResult>((resolve, reject) => {
    rejectFn = reject;
    (async () => {
      const meta = await loadBrainModelMeta();
      const models = await loadBrainModels(meta, onProgress);
      if (cancelled) return;
      // Models and data are copied (not transferred), so the worker can be restarted on the CPU.
      const start = (b: CtSegBackend, note?: string) => {
        stopAll();
        let last: SegmentProgress | null = null;
        let lastAt = Date.now();
        worker = withLang(new Worker(new URL("../workers/brainseg.worker.ts", import.meta.url), { type: "module" }));
        worker.onmessage = (e: MessageEvent<{ type: string; progress?: SegmentProgress; error?: string; abort?: boolean } & Partial<BrainSegResult>>) => {
          const m = e.data;
          if (m.type === "progress" && m.progress) {
            lastAt = Date.now();
            last = m.progress;
            onProgress({ ...m.progress, receivedAt: lastAt });
          } else if (m.type === "result" && m.labels && m.pCortex && m.pWm && m.mask && m.grid) {
            stopAll();
            resolve({ labels: m.labels, pCortex: m.pCortex, pWm: m.pWm, mask: m.mask, grid: m.grid, backend: m.backend ?? "", note: m.note || undefined });
          } else if (m.type === "error") {
            stopAll();
            reject(m.abort ? new DOMException("Segmentierung abgebrochen.", "AbortError") : new Error(m.error));
          }
        };
        worker.onerror = (e) => {
          stopAll();
          reject(new Error(e.message || "Segmentierung fehlgeschlagen."));
        };
        watchdog = setInterval(() => {
          const p = last as SegmentProgress | null;
          if (!p || p.backend !== "webgpu") return;
          const limit = p.inference ? tileTimeLimitSec(p.done, p.elapsed ?? 0) : 15 * 60;
          if ((Date.now() - lastAt) / 1000 > limit) {
            const where = p.inference ? tr("bei Kachel {v}/{total}", { v: Math.min(p.done + 1, p.total), total: p.total }) : tr("bei der Initialisierung");
            const n = tr("WebGPU reagierte nicht mehr ({where}) – neu gestartet auf der CPU", { where });
            onProgress({ done: 0, total: 1, stage: tr("Neustart auf der CPU"), backend: "wasm", note: n, receivedAt: Date.now() });
            start("wasm", n);
          }
        }, 5000);
        const job: BrainSegJob = {
          models,
          t1: { data: t1.data, nx: t1.nx, ny: t1.ny, nz: t1.nz, geometry: t1.geometry },
          backend: b,
          note,
        };
        worker.postMessage(job);
      };
      start(backend);
    })().catch(reject);
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      if (watchdog) clearInterval(watchdog);
      worker?.postMessage({ type: "stop" });
      const w = worker;
      setTimeout(() => w?.terminate(), 2000);
      rejectFn(new DOMException("Segmentierung abgebrochen.", "AbortError"));
    },
  };
}
