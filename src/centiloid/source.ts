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
