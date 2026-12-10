import { t } from "../i18n";
import { corticalThickness } from "../thickness/eulerThickness";
import type { Dims } from "../thickness/laplace";
import { regionalThickness } from "../thickness/regional";

export interface ThicknessJob {
  labels: Int16Array;
  dims: Dims;
  spacing: number;
}

self.onmessage = (event: MessageEvent<ThicknessJob>) => {
  const post = (m: unknown, transfer?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    const { labels, dims, spacing } = event.data;
    const res = corticalThickness(labels, dims, {
      spacing,
      onProgress: (f, stage) => post({ type: "progress", fraction: f, stage: stage === "laplace" ? t("Laplace-Potential im Kortex") : t("Weglängen entlang der Feldlinien") }),
    });
    const summary = regionalThickness(res, labels, spacing ** 3 / 1000);
    post({ type: "result", thickness: res.thickness, midLayer: res.midLayer, ridgeVoxels: res.ridgeVoxels, summary }, [res.thickness.buffer, res.midLayer.buffer]);
  } catch (e) {
    post({ type: "error", error: e instanceof Error ? e.message : String(e) });
  }
};
