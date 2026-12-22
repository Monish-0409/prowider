export interface RotationCandidate {
  providerId: number;
  position: number;
}

/**
 * Round robin: take the next `count` candidates after `lastPosition`, wrapping
 * round to the start. Callers pass only providers that can take a lead, so full
 * or inactive ones are skipped without losing their place in the order.
 */
export function pickFromRotation(
  eligible: RotationCandidate[],
  lastPosition: number,
  count: number,
): RotationCandidate[] {
  const ordered = [...eligible].sort((a, b) => a.position - b.position);
  const next = ordered.filter((candidate) => candidate.position > lastPosition);
  const wrapped = ordered.filter((candidate) => candidate.position <= lastPosition);
  return [...next, ...wrapped].slice(0, count);
}
