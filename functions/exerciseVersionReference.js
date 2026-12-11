// El identificador «original» identifica el contenido principal histórico, no
// la posición que pueda ocupar tras reorganizar las versiones.
export const LEGACY_ORIGINAL_VERSION_ID = 'original'

export function exerciseVersionIdAt(exercise, index) {
  if (!exercise || typeof exercise !== 'object') return ''
  const position = Number(index)
  if (!Number.isInteger(position) || position < 0) return ''
  if (position === 0) return exercise.versionId || LEGACY_ORIGINAL_VERSION_ID
  const variant = exercise.variaciones?.[position - 1]
  // El editor puede generar identificadores temporales para datos antiguos.
  // Solo se puede guardar una referencia si el identificador es persistente.
  if (variant?._trainingSource && !variant._trainingSource.id) return ''
  return typeof variant?.id === 'string' ? variant.id : ''
}

export function resolveExerciseVersionReference(exercise, reference = {}) {
  if (!exercise || typeof exercise !== 'object') return null
  const id = typeof reference.versionId === 'string' ? reference.versionId.trim() : ''
  if (id) {
    if ((exercise.versionId || LEGACY_ORIGINAL_VERSION_ID) === id) return { version: exercise, index: 0, versionId: id }
    const index = (exercise.variaciones || []).findIndex((variant) => variant?.id === id)
    if (index >= 0) return { version: exercise.variaciones[index], index: index + 1, versionId: id }
    const archived = (exercise.archivedVersions || []).find((variant) => variant?.id === id)
    return archived ? { version: archived, index: -1, versionId: id, archived: true } : null
  }
  const index = Math.max(0, Math.floor(Number(reference.version) || 0))
  const legacyId = Array.isArray(exercise.legacyVersionOrder) ? exercise.legacyVersionOrder[index] : ''
  if (typeof legacyId === 'string' && legacyId) return resolveExerciseVersionReference(exercise, { versionId: legacyId })
  const version = index ? exercise.variaciones?.[index - 1] : exercise
  if (!version) return null
  return { version, index, versionId: exerciseVersionIdAt(exercise, index) }
}

// Algunos documentos conservan una instantánea ya aplanada de la versión; otros
// antiguos guardaron el ejercicio completo con todas sus variantes.
export function resolveDocumentExerciseVersion(exercise, reference = {}) {
  if (reference.snapshot && (!Array.isArray(exercise?.variaciones) || !exercise.variaciones.length)) {
    return { version: exercise, index: 0, versionId: reference.versionId || '' }
  }
  return resolveExerciseVersionReference(exercise, reference)
}
