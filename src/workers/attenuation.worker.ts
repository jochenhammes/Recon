import { changFactors } from "../recon/chang";

interface ChangRequest {
  mask: Uint8Array;
  n: number;
  nz: number;
  pixelCm: number;
  mu: number;
  numDirections: number;
}

self.onmessage = (event: MessageEvent<ChangRequest>) => {
  const { mask, n, nz, pixelCm, mu, numDirections } = event.data;
  try {
    const factors = changFactors(mask, n, nz, pixelCm, mu, numDirections);
    (self as unknown as Worker).postMessage({ type: "result", factors }, [factors.buffer]);
  } catch (e) {
    (self as unknown as Worker).postMessage({ type: "error", message: e instanceof Error ? e.message : String(e) });
  }
};
