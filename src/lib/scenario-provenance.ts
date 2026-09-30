export interface FactorPathEditMetadata {
  actor: string;
  editedAt: string;
}

const originalInferenceMarker = "Original inference: ";

function originalInference(sourceSentence: string) {
  const markerIndex = sourceSentence.lastIndexOf(originalInferenceMarker);
  return markerIndex === -1
    ? sourceSentence
    : sourceSentence.slice(markerIndex + originalInferenceMarker.length);
}

/** Preserve model evidence while making a human-supplied path unmistakable. */
export function factorPathProvenance(
  sourceSentence: string,
  confidence: number,
  edit?: FactorPathEditMetadata,
) {
  if (!edit) return { sourceSentence, confidence };
  return {
    sourceSentence: `Manual override by ${edit.actor} at ${edit.editedAt}. ${originalInferenceMarker}${originalInference(sourceSentence)}`,
    // The exact numeric path is directly supplied by the named human actor;
    // confirmation remains a separate persisted userConfirmed decision.
    confidence: 1,
  };
}
