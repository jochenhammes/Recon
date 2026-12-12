import { withLang } from "../i18n/lang";
import type { CentaurJob, CentaurWorkerResult } from "../workers/centaur.worker";

export interface CentaurRun {
  promise: Promise<CentaurWorkerResult>;
  cancel: () => void;
}

/** A CenTauR route (MR: src/centaur/mrRoute.ts, PET-only: src/centaur/petRoute.ts) in a worker; the inputs are copied. */
export function runCentaur(job: CentaurJob, onStage?: (stage: string) => void): CentaurRun {
  const worker = withLang(new Worker(new URL("../workers/centaur.worker.ts", import.meta.url), { type: "module" }));
  let reject: (e: Error) => void = () => {};
  const promise = new Promise<CentaurWorkerResult>((res, rej) => {
    reject = rej;
    worker.onmessage = (e: MessageEvent<{ type: string; stage?: string; error?: string; result?: CentaurWorkerResult }>) => {
      const m = e.data;
      if (m.type === "progress") onStage?.(m.stage ?? "");
      else if (m.type === "result") {
        worker.terminate();
        res(m.result!);
      } else if (m.type === "error") {
        worker.terminate();
        rej(new Error(m.error));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      rej(new Error(e.message || "CenTauR fehlgeschlagen."));
    };
  });
  worker.postMessage(job);
  return {
    promise,
    cancel: () => {
      worker.terminate();
      reject(new DOMException("cancelled", "AbortError"));
    },
  };
}
