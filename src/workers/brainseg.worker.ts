import * as ort from "onnxruntime-web";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url";
import mjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs?url";
import { N, type Plane, THICK } from "../brain/brainSeg";
import { segmentConformed } from "../brain/brainSegRun";
import { conformT1 } from "../brain/conform";
import type { VolumeGeometry } from "../core/geometry";
import { t, tk } from "../i18n";
import type { CtSegBackend } from "./ctseg.worker";

export interface BrainSegJob {
  models: Record<Plane, ArrayBuffer>;
  t1: { data: Float32Array; nx: number; ny: number; nz: number; geometry: VolumeGeometry };
  backend: CtSegBackend;
  note?: string;
}

interface GpuDeviceLike {
  addEventListener(type: "uncapturederror", cb: (e: { error?: { message?: string } }) => void): void;
  lost: Promise<{ message?: string; reason?: string }>;
}

const PLANE_NAME: Record<Plane, string> = { coronal: tk("koronar"), axial: tk("axial"), sagittal: tk("sagittal") };
let stop = false;

self.onmessage = async (event: MessageEvent<BrainSegJob | { type: "stop" }>) => {
  const post = (m: unknown, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfer ?? []);
  const msg = event.data;
  if ("type" in msg) {
    stop = true;
    return;
  }
  try {
    ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl };
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
    const hasGpu =
      msg.backend !== "wasm" &&
      "gpu" in navigator &&
      !!(await Promise.race([
        (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }).gpu.requestAdapter().catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 10000)),
      ]));
    const firefox = /firefox/i.test(navigator.userAgent);
    let note = msg.note ?? "";

    post({ type: "progress", progress: { done: 0, total: 1, stage: t("T1 auf 1 mm (256³) umrechnen"), note } });
    const conf = conformT1(msg.t1);

    const run = async (backend: "webgpu" | "wasm") => {
      const label = backend === "webgpu" ? "WebGPU" : t("CPU, {numThreads} Threads", { numThreads: ort.env.wasm.numThreads });
      let gpuError: string | null = null;
      let watched = false;
      const guard = <T,>(p: Promise<T>): Promise<T> =>
        backend !== "webgpu"
          ? p
          : new Promise<T>((resolve, reject) => {
              const iv = setInterval(() => {
                if (gpuError) {
                  clearInterval(iv);
                  reject(new Error(gpuError));
                }
              }, 200);
              p.then(
                (v) => (clearInterval(iv), resolve(v)),
                (e) => (clearInterval(iv), reject(e)),
              );
            });
      const startedAt = Date.now();
      return segmentConformed(
        conf.data,
        async (plane) => {
          post({ type: "progress", progress: { done: 0, total: 1, stage: t("Modell wird initialisiert ({label})", { label }), backend, note } });
          const session = await ort.InferenceSession.create(new Uint8Array(msg.models[plane]), {
            executionProviders: backend === "webgpu" ? ["webgpu", "wasm"] : ["wasm"],
            graphOptimizationLevel: "all",
          });
          if (backend === "webgpu" && !watched) {
            watched = true;
            try {
              const dev = (await ort.env.webgpu.device) as unknown as GpuDeviceLike;
              dev.addEventListener("uncapturederror", (e) => (gpuError ??= e.error?.message || "WebGPU-Fehler"));
              void dev.lost.then((i) => (gpuError ??= t("WebGPU-Gerät verloren") + (i.message ? ` (${i.message})` : "")));
            } catch {
              /* the main-thread watchdog still catches hangs */
            }
          }
          let ok = true;
          return {
            run: async (input, n) => {
              ok = false;
              const out = await guard(session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [n, THICK, N, N]) }));
              const tensor = out[session.outputNames[0]];
              const data = (await guard(tensor.getData())) as Float32Array;
              tensor.dispose?.();
              if (gpuError) throw new Error(gpuError);
              ok = true;
              return data;
            },
            close: async () => {
              const rel = session.release().catch(() => undefined);
              if (ok) await rel;
            },
          };
        },
        {
          batch: backend === "webgpu" ? 4 : 2,
          shouldStop: () => stop,
          onProgress: (done, total, plane) => {
            const elapsed = (Date.now() - startedAt) / 1000;
            const stage = plane === "post" ? t("Nachbearbeitung (Hemisphären, Hirnmaske)") : t("Inferenz {plane} ({label})", { plane: t(PLANE_NAME[plane]), label });
            post({ type: "progress", progress: { done, total, stage, inference: plane !== "post", elapsed, remaining: done > 0 && done < total ? (elapsed / done) * (total - done) : undefined, backend, note } });
          },
        },
      );
    };

    let backend: "webgpu" | "wasm";
    if (msg.backend === "wasm") backend = "wasm";
    else if (!hasGpu) {
      backend = "wasm";
      if (msg.backend === "webgpu") note = t("WebGPU in diesem Browser nicht verfügbar – CPU verwendet");
    } else backend = msg.backend === "auto" && firefox ? "wasm" : "webgpu";

    let res: Awaited<ReturnType<typeof run>>;
    try {
      res = await run(backend);
    } catch (e) {
      if (backend !== "webgpu" || (e instanceof DOMException && e.name === "AbortError")) throw e;
      note = t("WebGPU-Fehler ({v}) – weiter auf der CPU", { v: e instanceof Error ? e.message.slice(0, 120) : String(e) });
      backend = "wasm";
      res = await run(backend);
    }
    post({ type: "result", ...res, grid: conf.grid, backend, note }, [res.labels.buffer, res.pCortex.buffer, res.pWm.buffer, res.mask.buffer]);
  } catch (e) {
    post({ type: "error", error: e instanceof Error ? e.message : String(e), abort: e instanceof DOMException && e.name === "AbortError" });
  }
};
