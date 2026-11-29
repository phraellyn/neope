export function hasCurricularAlignment(alignment) {
  return ['criterionIds', 'criterionEvidence', 'descriptorEvidence']
    .some((field) => Array.isArray(alignment?.[field]) && alignment[field].length > 0)
}

export function clearCurricularAlignments(items = []) {
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    item.alignment = { criterionIds: [], criterionEvidence: [], descriptorEvidence: [], source: 'manual' }
  }
}
