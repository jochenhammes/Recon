import { join, resolve } from "node:path";
import { env, ROOT } from "../normative/common";

/** Intermediate files of the surface scripts (segmentation of the template; not committed). */
export const SURFACE_WORK = resolve(env("WORK_DIR", join(ROOT, "work/surface")));
