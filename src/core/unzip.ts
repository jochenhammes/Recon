import { t } from "../i18n";
/** Minimal ZIP reader (stored and deflate entries, no ZIP64/encryption) for user-supplied archives. */

export interface UnzippedEntry {
  /** Path inside the archive ("/" separated). */
  name: string;
  size: number;
  /** Decompresses the entry. */
  read: () => Promise<Uint8Array<ArrayBuffer>>;
}

export class ZipError extends Error {}

async function inflateRaw(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function listZip(buffer: ArrayBuffer): UnzippedEntry[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // End of central directory: signature 0x06054b50 within the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--)
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new ZipError(t("Keine ZIP-Datei (Verzeichnis nicht gefunden)."));
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: UnzippedEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new ZipError(t("Beschädigtes ZIP-Verzeichnis."));
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    const read = async () => {
      if (view.getUint32(local, true) !== 0x04034b50) throw new ZipError(t("Beschädigter Eintrag {name}.", { name }));
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.slice(start, start + compSize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new ZipError(t("Kompressionsverfahren {method} wird nicht unterstützt ({name}).", { method, name }));
    };
    entries.push({ name, size, read });
  }
  return entries;
}

/**
 * Like {@link listZip}, but reads from a Blob/File piece by piece: only the directory and, on `read`, the entry itself
 * are loaded. Needed for archives above ~2 GB, which browsers cannot read into one ArrayBuffer.
 */
export async function listZipBlob(blob: Blob): Promise<UnzippedEntry[]> {
  const tailStart = Math.max(0, blob.size - 65557);
  const tail = new DataView(await blob.slice(tailStart).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--)
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new ZipError(t("Keine ZIP-Datei (Verzeichnis nicht gefunden)."));
  const count = tail.getUint16(eocd + 10, true);
  const dirSize = tail.getUint32(eocd + 12, true);
  const dirStart = tail.getUint32(eocd + 16, true);
  const dir = new Uint8Array(await blob.slice(dirStart, dirStart + dirSize).arrayBuffer());
  const view = new DataView(dir.buffer);
  const decoder = new TextDecoder();
  const entries: UnzippedEntry[] = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > dir.length || view.getUint32(p, true) !== 0x02014b50) throw new ZipError(t("Beschädigtes ZIP-Verzeichnis."));
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = decoder.decode(dir.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    const read = async () => {
      const lh = new DataView(await blob.slice(local, local + 30).arrayBuffer());
      if (lh.byteLength < 30 || lh.getUint32(0, true) !== 0x04034b50) throw new ZipError(t("Beschädigter Eintrag {name}.", { name }));
      const start = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      const data = new Uint8Array(await blob.slice(start, start + compSize).arrayBuffer());
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new ZipError(t("Kompressionsverfahren {method} wird nicht unterstützt ({name}).", { method, name }));
    };
    entries.push({ name, size, read });
  }
  return entries;
}
