import type { Mat4 } from "../core/transform";
import { type InverseField, type InverseOptions, inversePositions, invertNormalization } from "../normalization/inverse";
import type { Normalization } from "../normalization/model";
import type { TargetGrid } from "../resample/resample";

export type InverseJob =
  | { type: "invert"; normalization: Normalization; options?: InverseOptions }
  | { type: "positions"; inverse: InverseField; target: TargetGrid; targetToSubject: Mat4 };

self.onmessage = (event: MessageEvent<InverseJob>) => {
  const job = event.data;
  const post = (m: unknown, t?: Transferable[]) => (self as unknown as Worker).postMessage(m, t ?? []);
  try {
    let last = 0;
    const progress = (f: number) => {
      if (f - last >= 0.02) {
        last = f;
        post({ type: "progress", fraction: f });
      }
    };
    if (job.type === "invert") {
      const inverse = invertNormalization(job.normalization, job.options, progress);
      post({ type: "result", inverse }, [inverse.residual.buffer]);
    } else {
      const positions = inversePositions(job.inverse, job.target, job.targetToSubject, progress);
      post({ type: "result", positions }, [positions.buffer]);
    }
  } catch (e) {
    post({ type: "error", error: e instanceof Error ? e.message : String(e) });
  }
};
