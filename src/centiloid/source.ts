/**
 * Which dataset "Centiloid bestimmen" evaluates for a chosen PET:
 * - "standard": the PET itself is already in a standard (MNI) space → evaluate directly;
 * - "copy": the PET is in patient space, but a copy transferred into the standard space exists (the newest one) →
 *   evaluate the copy unless a new normalization is requested;
 * - "pipeline": no standard-space version → full pipeline (coregistration, normalization, transfer).
 */
export interface CentiloidCandidate {
  id: string;
  dataset: { derivedFrom?: { label?: string; sourceId?: string; normalization?: "affine" | "nonlinear" | "imported" } };
}

export type CentiloidSource = { kind: "standard" | "copy"; entryId: string } | { kind: "pipeline"; entryId: string };

/** A dataset resampled into a standard space (not a derived map such as SUVR). */
export const inStandardSpace = (e: CentiloidCandidate) => !!e.dataset.derivedFrom && !e.dataset.derivedFrom.label;

export function centiloidSource(entries: CentiloidCandidate[], petId: string): CentiloidSource {
  const pet = entries.find((e) => e.id === petId);
  if (pet && inStandardSpace(pet)) return { kind: "standard", entryId: pet.id };
  const copy = entries.findLast((e) => inStandardSpace(e) && e.dataset.derivedFrom?.sourceId === petId);
  return copy ? { kind: "copy", entryId: copy.id } : { kind: "pipeline", entryId: petId };
}

export interface AnatomyCandidate {
  id: string;
  kind: "MR" | "CT";
  /** DICOM FrameOfReferenceUID (same value as the PET: same PET/CT acquisition). */
  frame?: string;
}

/** Pre-selected anatomy for the Centiloid pipeline: MRI first, else a CT of the same acquisition, else any CT, else none. */
export function defaultAnatomy(anatomies: AnatomyCandidate[], petFrame?: string): string | null {
  const mr = anatomies.find((a) => a.kind === "MR");
  if (mr) return mr.id;
  const sameFrame = petFrame ? anatomies.find((a) => a.kind === "CT" && a.frame === petFrame) : undefined;
  return (sameFrame ?? anatomies.find((a) => a.kind === "CT"))?.id ?? null;
}
