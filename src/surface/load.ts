/**
 * Loading the cortex surface asset (public/surfaces/mni152-2009c/): metadata, gzip-compressed RCSF file with SHA-256
 * check, decoded once per session.
 */
import { decompressGzip } from "../viewer/volumeLoader";
import { tr } from "../i18n";
import { type CortexSurfaceAsset, decodeSurfaceAsset } from "./mesh";

export const SURFACE_BASE = `${import.meta.env.BASE_URL}surfaces/mni152-2009c/`;

export interface SurfaceMeta {
  name: string;
  space: string;
  file: string;
  bytes: number;
  sha256: string;
  vertices: number[];
  license: string;
}

let cached: Promise<{ meta: SurfaceMeta; asset: CortexSurfaceAsset }> | null = null;

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The cortex surfaces of the MNI152 2009c template (loaded once; a failed load is retried on the next call). */
export function loadCortexSurface(): Promise<{ meta: SurfaceMeta; asset: CortexSurfaceAsset }> {
  cached ??= (async () => {
    const r = await fetch(`${SURFACE_BASE}surface.json`);
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) throw new Error(tr("Kortexoberfläche nicht ladbar ({status}).", { status: r.status }));
    const meta = (await r.json()) as SurfaceMeta;
    const f = await fetch(`${SURFACE_BASE}${meta.file}`);
    if (!f.ok) throw new Error(tr("Kortexoberfläche nicht ladbar ({status}).", { status: f.status }));
    const gz = await f.arrayBuffer();
    if ((await sha256Hex(gz)) !== meta.sha256) throw new Error(tr("Kortexoberfläche beschädigt (Prüfsumme)."));
    return { meta, asset: decodeSurfaceAsset(await decompressGzip(gz)) };
  })();
  cached.catch(() => (cached = null));
  return cached;
}
