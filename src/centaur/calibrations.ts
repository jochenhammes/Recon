import type { RouteCalibration } from "./centaur";

/**
 * Calibrations of the app's routes against the standard method (SUVRStd = slope · SUVRapp + intercept per ROI).
 *
 * MR route (`nativeRoiMeans` after the segmentation-driven warp, subject tissue mask, PET → T1 estimated on the PET
 * smoothed with 7 mm FWHM), validated on the GAAIN CenTauR reference data (CENTAUR-PLAN, Phase 1):
 * - MK-6240 (n = 50): Level A in all five ROIs, no link needed.
 * - Flortaucipir (n = 100): Level A missed by 1–3 % in slope (Mesial Temporal 1,026). Level-B link fitted on all
 *   100 subjects; leave-one-out in CTR: slope 0,985–0,996, intercept ≤ 0,64, R² 0,985–0,996.
 *   Note: the GAAIN FTP set has CU Aβ− and AD Aβ+ only (no CU/MCI Aβ+ group as Level B asks for); the link is
 *   linear over 0–150 CTR and should be read as a correction of a method that is already close to Level A.
 */
export const MR_CALIBRATIONS: RouteCalibration[] = [
  {
    route: "mr",
    tracer: "FTP",
    level: "B",
    toStandard: {
      Universal: { slope: 0.98, intercept: 0.0358 },
      MetaTemporal: { slope: 0.9895, intercept: 0.0322 },
      MesialTemporal: { slope: 0.9606, intercept: 0.0611 },
      Temporoparietal: { slope: 0.9903, intercept: 0.0254 },
      Frontal: { slope: 0.9863, intercept: 0.0177 },
    },
    source: "GAAIN CenTauR FTP calibration data, n = 100 (Recon validation 12/2026)",
  },
];

/** The MR-route calibration for a tracer, or undefined (Level A, no link). */
export function mrCalibration(tracer: RouteCalibration["tracer"]): RouteCalibration | undefined {
  return MR_CALIBRATIONS.find((c) => c.tracer === tracer);
}

/**
 * PET-only route (`centaurPetRoute`: affine NMI to the mean tau-PET template of the tracer, ROI means on the template
 * grid), Level B on the GAAIN CenTauR reference data (CENTAUR-PLAN, Phase 2). Fitted on the out-of-fold SUVRs of a
 * 5-fold cross-validation (templates built without the test subjects), so the link holds for subjects not in the
 * template. Leave-one-out in CTR: see the plan (MK-6240 R² 0,93–0,98, FTP 0,96–0,98; SD in Meta Temporal ≈ 7,5 / 7,8 CTR).
 */
export const PET_CALIBRATIONS: RouteCalibration[] = [
  {
    route: "pet",
    tracer: "FTP",
    level: "B",
    toStandard: {
      Universal: { slope: 1.0389, intercept: -0.0313 },
      MetaTemporal: { slope: 1.1543, intercept: -0.1595 },
      MesialTemporal: { slope: 0.9425, intercept: 0.0795 },
      Temporoparietal: { slope: 1.1021, intercept: -0.1012 },
      Frontal: { slope: 0.9392, intercept: 0.0656 },
    },
    source: "GAAIN CenTauR FTP calibration data, n = 100, out-of-fold (Recon validation 12/2026)",
  },
  {
    route: "pet",
    tracer: "MK6240",
    level: "B",
    toStandard: {
      Universal: { slope: 1.0032, intercept: -0.0475 },
      MetaTemporal: { slope: 1.0241, intercept: -0.0658 },
      MesialTemporal: { slope: 1.0594, intercept: -0.0267 },
      Temporoparietal: { slope: 1.0125, intercept: -0.0675 },
      Frontal: { slope: 1.076, intercept: -0.0764 },
    },
    source: "GAAIN CenTauR MK-6240 calibration data, n = 50, out-of-fold (Recon validation 12/2026)",
  },
];

/** The PET-only calibration for a tracer; undefined = the route is not available for it. */
export function petCalibration(tracer: RouteCalibration["tracer"]): RouteCalibration | undefined {
  return PET_CALIBRATIONS.find((c) => c.tracer === tracer);
}

/**
 * CT route (`centaurCtRoute`: CT → CT template affine, PET via the PET/CT hardware registration, ROI means on the MNI
 * grid, uncut). The GAAIN data have no CT, so the link is fitted on the same measurement after T1 → MNI152 2009c
 * affine (CENTAUR-PLAN Phase 1, variant "affine", all subjects; leave-one-out in CTR: MK-6240 R² 0,982–0,994,
 * SD 3,6–7,1; FTP R² 0,970–0,991, SD 5,2–8,3). It holds for the CT as far as the CT finds the same affine as the T1 –
 * not validated with CT data (level reported as "B" with the note that it is a surrogate).
 */
export const CT_CALIBRATIONS: RouteCalibration[] = [
  {
    route: "ct",
    tracer: "MK6240",
    level: "B",
    toStandard: {
      Universal: { slope: 1.0685, intercept: -0.0495 },
      MetaTemporal: { slope: 1.1305, intercept: -0.1408 },
      MesialTemporal: { slope: 1.1302, intercept: -0.1182 },
      Temporoparietal: { slope: 1.0885, intercept: -0.0784 },
      Frontal: { slope: 1.1114, intercept: -0.0686 },
    },
    source: "GAAIN CenTauR MK-6240, n = 50, T1 affine as surrogate for the CT (Recon validation 12/2026)",
  },
  {
    route: "ct",
    tracer: "FTP",
    level: "B",
    toStandard: {
      Universal: { slope: 1.0485, intercept: -0.0389 },
      MetaTemporal: { slope: 1.1245, intercept: -0.1053 },
      MesialTemporal: { slope: 0.9992, intercept: 0.0156 },
      Temporoparietal: { slope: 1.0765, intercept: -0.0635 },
      Frontal: { slope: 1.0093, intercept: -0.0251 },
    },
    source: "GAAIN CenTauR FTP, n = 100, T1 affine as surrogate for the CT (Recon validation 12/2026)",
  },
];

/** The CT-route calibration for a tracer, or undefined. */
export function ctCalibration(tracer: RouteCalibration["tracer"]): RouteCalibration | undefined {
  return CT_CALIBRATIONS.find((c) => c.tracer === tracer);
}
