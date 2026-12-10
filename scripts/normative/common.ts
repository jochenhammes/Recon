/**
 * Shared helpers of the normative-map scripts (run with vitest, see README.md): configuration from environment
 * variables, the subject list (IXI folder + demographics, or a generic manifest), NIfTI reading, the MNI template and
 * the ONNX Runtime (Node) sessions of the brain segmentation.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { N, type Plane, THICK } from "../../src/brain/brainSeg";
import type { ViewNet } from "../../src/brain/brainSegRun";
import type { Covariates, Sex } from "../../src/thickness/normative";
import { parseNifti1 } from "../../src/viewer/volumeLoader";
import type { Volume3D } from "../../src/viewer/volume";

export const ROOT = resolve(__dirname, "../..");
export const env = (k: string, d = "") => process.env[k] ?? d;
export const WORK = resolve(env("WORK_DIR", join(ROOT, "work/thickness-ixi")));
export const OUT_PUBLIC = resolve(env("OUT_DIR", join(ROOT, "public/normative/thickness-ixi")));

export interface Subject extends Covariates {
  id: string;
  path: string;
  site: string;
}

export function readNifti(path: string): Volume3D {
  let b: Buffer = readFileSync(path);
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  return parseNifti1(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).volume;
}

/** Simple CSV/TSV reader: delimiter detected from the header (; , or tab), quotes removed. */
export function readTable(path: string): Record<string, string>[] {
  const text = readFileSync(path, "utf8").replace(/^﻿/, "");
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0];
  const delim = head.includes("\t") ? "\t" : head.split(";").length > head.split(",").length ? ";" : ",";
  // quote-aware split ("a, b" stays one cell)
  const cells = (l: string) => {
    const out: string[] = [];
    let cur = "", q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') {
        if (q && l[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = !q;
      } else if (ch === delim && !q) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  // header names reduced to their first word: "SEX_ID (1=m, 2=f)" → "SEX_ID"
  const keys = cells(head).map((k) => k.toUpperCase().split(/[\s(]/)[0]);
  return lines.slice(1).map((l) => Object.fromEntries(cells(l).map((c, i) => [keys[i], c])));
}

const num = (s: string | undefined) => (s === undefined || s === "" ? NaN : Number(s.replace(",", ".")));

/** IXI acquisition sites: Guy's Hospital (Philips 1.5 T), Hammersmith Hospital (Philips 3 T), Institute of Psychiatry (GE 1.5 T). */
export const IXI_FIELD: Record<string, number> = { Guys: 1.5, HH: 3, IOP: 1.5 };

/**
 * Subjects from either
 *  - SUBJECTS_CSV: columns id, path, age, sex (m/f), field (tesla), optional site; or
 *  - IXI_DIR (the extracted IXI-T1.tar: IXI002-Guys-0828-T1.nii.gz …) and IXI_DEMOGRAPHICS (IXI.xls saved as CSV;
 *    columns IXI_ID, SEX_ID with 1 = male / 2 = female, AGE). Subjects without age or sex are skipped.
 */
export function loadSubjects(): { subjects: Subject[]; skipped: string[] } {
  const skipped: string[] = [];
  const manifest = env("SUBJECTS_CSV");
  if (manifest) {
    const base = resolve(manifest, "..");
    const subjects = readTable(manifest).map((r) => ({
      id: r.ID,
      path: resolve(base, r.PATH),
      age: num(r.AGE),
      sex: (r.SEX?.toLowerCase().startsWith("f") || r.SEX === "2" ? "f" : "m") as Sex,
      fieldT: num(r.FIELD),
      site: r.SITE ?? "",
    }));
    return { subjects: subjects.filter((s) => Number.isFinite(s.age) && Number.isFinite(s.fieldT)), skipped };
  }
  const dir = env("IXI_DIR");
  const demo = env("IXI_DEMOGRAPHICS");
  if (!dir || !demo) throw new Error("Set IXI_DIR and IXI_DEMOGRAPHICS (or SUBJECTS_CSV), see scripts/normative/README.md");
  const byId = new Map<number, Record<string, string>>();
  for (const r of readTable(demo)) {
    const id = num(r.IXI_ID);
    // the demographics list some IDs twice; keep the row with an age
    if (Number.isFinite(id) && (!byId.has(id) || !Number.isFinite(num(byId.get(id)!.AGE)))) byId.set(id, r);
  }
  const subjects: Subject[] = [];
  for (const f of readdirSync(dir).sort()) {
    const m = /^IXI(\d{3})-(Guys|HH|IOP)-\d+-T1\.nii(\.gz)?$/.exec(f);
    if (!m) continue;
    const r = byId.get(Number(m[1]));
    const age = num(r?.AGE);
    const sexId = num(r?.SEX_ID);
    if (!r || !Number.isFinite(age) || !(sexId === 1 || sexId === 2)) {
      skipped.push(`${f}: ${r ? "age/sex missing" : "not in demographics"}`);
      continue;
    }
    subjects.push({ id: f.replace(/-T1\.nii(\.gz)?$/, ""), path: join(dir, f), age, sex: sexId === 2 ? "f" : "m", fieldT: IXI_FIELD[m[2]], site: m[2] });
  }
  return { subjects, skipped };
}

/** Subjects of this process: SHARD=k/n takes every n-th subject starting at k (1-based); LIMIT caps the count. */
export function shard<T>(list: T[]): T[] {
  const s = env("SHARD");
  let out = list;
  if (s) {
    const [k, n] = s.split("/").map(Number);
    out = list.filter((_, i) => i % n === k - 1);
  }
  const limit = Number(env("LIMIT", "0"));
  return limit > 0 ? out.slice(0, limit) : out;
}

/** MNI152 2009c T1 (2 mm) and binary brain mask, as used by the app. */
export function loadTemplate(): { t1: Volume3D; mask: Float32Array; name: string } {
  const dir = join(ROOT, "public/templates");
  const t1 = readNifti(join(dir, "MNI152NLin2009cAsym_res-02_T1w.nii.gz"));
  const m = readNifti(join(dir, "MNI152NLin2009cAsym_res-02_brainmask.nii.gz")).data;
  return { t1, mask: Float32Array.from(m, (v) => (v > 0.5 ? 1 : 0)), name: "MNI152 2009c (T1, 2 mm)" };
}

// ── ONNX Runtime (Node) ─────────────────────────────────────────────────────────────────────────────────────────

// biome-ignore lint: dynamic module
type Ort = any;

export function loadOrt(): Ort {
  const from = env("ORT_NODE") ? resolve(env("ORT_NODE")) + "/" : join(ROOT, "package.json");
  try {
    return createRequire(from)("onnxruntime-node");
  } catch {
    throw new Error("onnxruntime-node not found: run `npm install --no-save onnxruntime-node` in the repository (see README.md)");
  }
}

const MODEL_DIR = join(ROOT, "public/models/fastsurfer-vinn");

/** Execution providers: "coreml" (Apple, falls back to CPU for unsupported operators) or "cpu". */
export function viewOpener(ort: Ort, ep: string, threads: number) {
  return async (plane: Plane): Promise<ViewNet> => {
    const path = join(MODEL_DIR, `${plane}.onnx`);
    if (!existsSync(path)) throw new Error(`model missing: ${path}`);
    const sess = await ort.InferenceSession.create(path, { executionProviders: ep === "cpu" ? ["cpu"] : [ep, "cpu"], intraOpNumThreads: threads, graphOptimizationLevel: "all" });
    return {
      run: async (input: Float32Array, n: number) => {
        const out = await sess.run({ input: new ort.Tensor("float32", input, [n, THICK, N, N]) });
        return out.logits.data as Float32Array;
      },
      close: async () => sess.release(),
    };
  };
}

/** Class agreement (argmax) of two logit arrays [n, 79, 256, 256], over pixels where either is not background. */
export function argmaxAgreement(a: Float32Array, b: Float32Array, n: number): number {
  const P = N * N;
  let same = 0, count = 0;
  for (let s = 0; s < n; s++)
    for (let p = 0; p < P; p++) {
      let ia = 0, ib = 0;
      for (let c = 1; c < 79; c++) {
        if (a[(s * 79 + c) * P + p] > a[(s * 79 + ia) * P + p]) ia = c;
        if (b[(s * 79 + c) * P + p] > b[(s * 79 + ib) * P + p]) ib = c;
      }
      if (ia === 0 && ib === 0) continue;
      count++;
      if (ia === ib) same++;
    }
  return count ? same / count : 1;
}
