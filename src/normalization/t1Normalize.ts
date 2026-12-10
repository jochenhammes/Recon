/**
 * Two-stage affine (+ optional DCT nonlinear) normalization of a subject to a template – the procedure of the
 * normalization card, shared with the cortical-thickness pipeline and the scripts that build its normative maps
 * (so patients and controls are normalized identically). Runs in workers in the browser and synchronously where
 * workers are unavailable (Node).
 */
import { tx } from "../i18n";
import { IDENTITY_MAT4 } from "../core/transform";
import { runCoregistration } from "../registration/runner";
import type { Volume3D } from "../viewer/volume";
import { describeCoregProgress, describeWarpProgress, fieldFromAffine, type Normalization, REGULARIZATION_WEIGHT } from "./model";
import { DEFAULT_WARP } from "./warp";
import { runWarp } from "./warpRunner";

export interface NormalizeOptions {
  nonlinear: boolean;
  cost: "ncc" | "nmi";
  /** Template brain mask (weights of the fine affine stage and the warp). */
  mask?: Float32Array;
  regularization: keyof typeof REGULARIZATION_WEIGHT;
  /** Adaptive template components (see WarpInput). */
  components?: Float32Array[];
  subjectId: string;
  templateName: string;
}

export interface NormalizeHooks {
  onProgress?: (p: { stage: string; detail: string; fraction: number }) => void;
  /** Called with the cancel handle of every running stage. */
  onRun?: (run: { cancel: () => void }) => void;
}

/**
 * Stage 1: whole head, NMI, coarse search (wide capture range); stage 2: brain mask, contrast cost; then optionally
 * the nonlinear warp.
 */
export async function normalizeToTemplate(template: Volume3D, subject: Volume3D, opts: NormalizeOptions, hooks: NormalizeHooks = {}): Promise<Normalization> {
  const affineShare = opts.nonlinear ? 0.4 : 1;
  const rough = runCoregistration(template, subject, { dof: 12, cost: "nmi", levels: [8, 4], coarseSearch: true, initial: IDENTITY_MAT4 }, (p) =>
    hooks.onProgress?.({ ...describeCoregProgress(p, affineShare / 2), stage: tx("Affin grob · Stufe {level}/{levels}", { level: p.level, levels: p.levels }) }),
  );
  hooks.onRun?.(rough);
  const r0 = await rough.promise;
  const run = runCoregistration(template, subject, { dof: 12, cost: opts.cost, levels: [4, 2], coarseSearch: false, initial: r0.matrix, fixedMask: opts.mask }, (p) =>
    hooks.onProgress?.({
      ...describeCoregProgress(p, affineShare / 2),
      fraction: affineShare / 2 + describeCoregProgress(p, affineShare / 2).fraction,
      stage: tx("Affin fein · Stufe {level}/{levels}", { level: p.level, levels: p.levels }),
    }),
  );
  hooks.onRun?.(run);
  const r = { ...(await run.promise), before: r0.before };
  const grid = { nx: template.nx, ny: template.ny, nz: template.nz, geometry: template.geometry };
  let n: Normalization = {
    subjectId: opts.subjectId,
    templateName: opts.templateName,
    grid,
    affine: r.matrix,
    field: fieldFromAffine(grid, r.matrix),
    kind: "affine",
    cost: { name: r.cost.toUpperCase(), before: -r.before, after: -r.after },
  };
  if (opts.nonlinear) {
    hooks.onProgress?.({ stage: tx("Nichtlinear"), detail: tx("Vorbereitung"), fraction: affineShare });
    const warp = runWarp(
      {
        template: { data: template.data, dims: [template.nx, template.ny, template.nz], geometry: template.geometry },
        subject: { data: subject.data, dims: [subject.nx, subject.ny, subject.nz], geometry: subject.geometry },
        affine: r.matrix,
        weights: opts.mask,
        components: opts.components,
      },
      { ...DEFAULT_WARP, regularization: REGULARIZATION_WEIGHT[opts.regularization] },
      (p) => hooks.onProgress?.(describeWarpProgress(p, affineShare)),
    );
    hooks.onRun?.(warp);
    const w = await warp.promise;
    n = {
      ...n,
      field: w.field,
      kind: "nonlinear",
      warp: { foldedFraction: w.foldedFraction, maxDisplacementMm: w.maxDisplacementMm, costBefore: w.costBefore, costAfter: w.costAfter },
    };
  }
  return n;
}
