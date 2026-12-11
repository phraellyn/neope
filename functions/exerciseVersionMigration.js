import { resolveExerciseVersionReference } from './exerciseVersionReference.js'

/** Prepara una copia sin modificar el original; nunca adivina una variante sin ID. */
export function migrateDocumentVersionReferences(document, exercises, { onlyExerciseId = '' } = {}) {
  const missing = []
  let migrated = 0
  const visit = (value, path = '') => {
    if (Array.isArray(value)) return value.map((item, index) => visit(item, `${path}[${index}]`))
    if (!value || typeof value !== 'object') return value
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return value
    const output = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, visit(child, path ? `${path}.${key}` : key)]))
    if (typeof value.exerciseId !== 'string' || value.versionId || !Object.hasOwn(value, 'version')) return output
    if (onlyExerciseId && value.exerciseId !== onlyExerciseId) return output
    const exercise = exercises.get(value.exerciseId)
    const versionId = resolveExerciseVersionReference(exercise, value)?.versionId
    if (!versionId) { missing.push({ exerciseId: value.exerciseId, version: Number(value.version) || 0, path }); return output }
    output.versionId = versionId
    migrated += 1
    return output
  }
  return { document: visit(document), migrated, missing }
}
