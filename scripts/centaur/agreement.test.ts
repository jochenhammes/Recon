/**
 * Agreement of the clinical decisions (CENTAUR-PLAN Phase 5): positivity, biological stage and tau group from each
 * route's CTR against the standard method's CTR, per tracer. Reads the per-subject result files of the validation runs
 * (local, licensed data stay in $CENTAUR_DATA) and writes aggregate figures only (results/m5/, committed):
 * - "mr": the app's MR route (runner variant segwarp-seg:native, identical to `centaurMrRoute`); MK-6240 Level A
 *   (no link), FTP with its Level-B link;
 * - "pet": PET-only, affine NMI to the all-subject mean, out-of-fold SUVRs of the 5-fold cross-validation;
 * - "ct-surrogate": T1 → MNI affine, ROI means on the grid (stands in for the CT route, which the data cannot test).
 * Every link is applied leave-one-out (fitted without the subject), so no subject is calibrated on itself; the MR
 * link of FTP in the app is fitted on all 100 subjects, here leave-one-out for comparability.
 * Gross deviation ("Ausreißer"): |CTR − CTR_std| > 25 CTR in any ROI (≈ 3 SD of the PET-only route).
 *
 * Env: CENTAUR_DATA. Not part of the normal test run.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CUT_POINTS, STANDARD_EQUATIONS, type Tracer, biologicalStage, ctrFromSuvr, tauGroup } from "../../src/centaur/centaur";
import { ROI_NAMES, type RoiName } from "../../src/centaur/rois";
import { blandAltman, cohenKappa, iccAgreement, linearFit, parseCsv } from "../../src/centaur/validation";

const DATA = process.env.CENTAUR_DATA ?? "data/centaur";
const R = `${DATA}/results`;
const OUT = "results/m5";
const GROSS = 25;

interface Source {
  route: string;
  files: string[];
  variant: string;
  /** Column names of route SUVR and standard SUVR. */
  x: string;
  y: string;
  link: boolean;
}

const SOURCES: Record<"MK6240" | "FTP", Source[]> = {
  MK6240: [
    { route: "mr", files: ["levelA_MK6240_coreg7_segwarp-seg@native_a_subjects.csv", "levelA_MK6240_coreg7_segwarp-seg@native_b_subjects.csv"], variant: "segwarp-seg:native", x: "suvr_app", y: "suvr_std", link: false },
    { route: "pet", files: ["petonly_MK6240_affine-all-nmi+affine-pick-nmi+affine-all-ncc+warp-all-nmi_reg1_subjects.csv"], variant: "affine-all-nmi", x: "suvr_petonly", y: "suvr_std", link: true },
    { route: "ct-surrogate", files: ["levelA_MK6240_affine_subjects.csv"], variant: "affine", x: "suvr_app", y: "suvr_std", link: true },
  ],
  FTP: [
    { route: "mr", files: ["levelA_FTP_coreg7_segwarp-seg@native+native-lin_a_subjects.csv", "levelA_FTP_coreg7_segwarp-seg@native+native-lin_b_subjects.csv"], variant: "segwarp-seg:native", x: "suvr_app", y: "suvr_std", link: true },
    { route: "pet", files: ["petonly_FTP_affine-all-nmi+affine-pick-nmi+affine-all-ncc+warp-all-nmi_reg1_subjects.csv"], variant: "affine-all-nmi", x: "suvr_petonly", y: "suvr_std", link: true },
    { route: "ct-surrogate", files: ["levelA_FTP_affine_subjects.csv"], variant: "affine", x: "suvr_app", y: "suvr_std", link: true },
  ],
};

type Ctr = Map<string, Record<RoiName, number>>;

/** Route CTR and standard CTR per subject (route SUVR → [leave-one-out link] → CTR). */
function load(tracer: Tracer, s: Source): { route: Ctr; std: Ctr } {
  const eqs = STANDARD_EQUATIONS[tracer]!;
  const rows = s.files.flatMap((f) => parseCsv(readFileSync(`${R}/${f}`, "utf8"))).filter((r) => r.variant === s.variant);
  const route: Ctr = new Map(), std: Ctr = new Map();
  for (const roi of ROI_NAMES) {
    const sel = rows.filter((r) => r.roi === roi);
    const x = sel.map((r) => Number(r[s.x])), y = sel.map((r) => Number(r[s.y]));
    sel.forEach((r, i) => {
      let suvr = x[i];
      if (s.link) {
        const f = linearFit(x.filter((_, j) => j !== i), y.filter((_, j) => j !== i));
        suvr = f.slope * x[i] + f.intercept;
      }
      if (!route.has(r.subject)) {
        route.set(r.subject, {} as Record<RoiName, number>);
        std.set(r.subject, {} as Record<RoiName, number>);
      }
      route.get(r.subject)![roi] = ctrFromSuvr(suvr, eqs[roi]);
      std.get(r.subject)![roi] = ctrFromSuvr(y[i], eqs[roi]);
    });
  }
  return { route, std };
}

const pct = (a: readonly unknown[], b: readonly unknown[]) => (100 * a.filter((v, i) => v === b[i]).length) / a.length;

describe.skipIf(!existsSync(R))("CenTauR agreement of decisions", () => {
  it("positivity, stage and tau group per route", () => {
    const lines = ["tracer,route,n,decision,agreement_pct,kappa,discordant"];
    const cont = ["tracer,route,roi,n,slope,intercept,r2,bias_ctr,sd_ctr,icc,gross_n"];
    const md: string[] = [];
    for (const tracer of ["MK6240", "FTP"] as const)
      for (const s of SOURCES[tracer]) {
        if (!s.files.every((f) => existsSync(`${R}/${f}`))) continue;
        const { route, std } = load(tracer, s);
        const ids = [...route.keys()].filter((id) => ROI_NAMES.every((r) => Number.isFinite(route.get(id)![r]) && Number.isFinite(std.get(id)![r])));
        const n = ids.length;
        const decide = (name: string, f: (c: Record<RoiName, number>) => unknown) => {
          const a = ids.map((id) => f(route.get(id)!)), b = ids.map((id) => f(std.get(id)!));
          const disc = ids.filter((_, i) => a[i] !== b[i]);
          lines.push([tracer, s.route, n, name, pct(a, b).toFixed(1), cohenKappa(a, b).toFixed(3), disc.length].join(","));
        };
        for (const c of CUT_POINTS) decide(c.id, (x) => x[c.roi] >= c.ctr);
        decide("stage", (x) => biologicalStage(x.MesialTemporal, x.Temporoparietal));
        decide("tau-group", (x) => tauGroup(x.Universal));
        let grossAny = 0;
        for (const id of ids) if (ROI_NAMES.some((r) => Math.abs(route.get(id)![r] - std.get(id)![r]) > GROSS)) grossAny++;
        for (const roi of ROI_NAMES) {
          const a = ids.map((id) => route.get(id)![roi]), b = ids.map((id) => std.get(id)![roi]);
          const f = linearFit(b, a), ba = blandAltman(a, b);
          const gross = a.filter((v, i) => Math.abs(v - b[i]) > GROSS).length;
          cont.push([tracer, s.route, roi, n, f.slope.toFixed(4), f.intercept.toFixed(2), f.r2.toFixed(4), ba.bias.toFixed(2), ((ba.upper - ba.bias) / 1.96).toFixed(2), iccAgreement(a, b).toFixed(4), gross].join(","));
        }
        md.push(`${tracer} ${s.route}: n = ${n}, subjects with |ΔCTR| > ${GROSS} in any ROI: ${grossAny}`);
      }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/centaur_agreement.csv`, lines.join("\n") + "\n");
    writeFileSync(`${OUT}/centaur_continuous.csv`, cont.join("\n") + "\n");
    writeFileSync(`${OUT}/centaur_gross.txt`, md.join("\n") + "\n");
    expect(lines.length).toBeGreaterThan(1);
  });
});
