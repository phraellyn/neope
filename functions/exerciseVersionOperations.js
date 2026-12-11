import { LEGACY_ORIGINAL_VERSION_ID } from './exerciseVersionReference.js'

const VERSION_FIELDS = [
  'schemaVersion', 'revision', 'statement', 'answer', 'workedSolution', 'points', 'durationMinutes',
  'gradingCriteria', 'partsEnvironment', 'parts', 'pdf', 'info', 'final', 'contenidosGenerales', 'contenidos',
  'archivos', 'imageHistory', 'figureGenerations', 'visualGeneration', 'modelo', 'solucionIA',
  'studentTrainingPublished', 'compilation', 'preview', 'pendingStorageCleanup',
  'trainingKey', 'versionOrigin',
  'codigo', 'latex', 'enunciado', 'pdfenunciadocompleto', 'pdfsolucioncompleto', 'structure',
]

function versionFields(source) {
  return Object.fromEntries(VERSION_FIELDS.filter((key) => Object.hasOwn(source, key)).map((key) => [key, source[key]]))
}

/** Solo compara los datos que se copiarán, sin metadatos de vistas o procesos. */
export function exerciseVersionPreparationFingerprint(created) {
  const ignored = new Set(['createdAt', 'updatedAt', 'preview', 'compilation'])
  const normalize = (value) => {
    if (Array.isArray(value)) return value.map(normalize)
    if (!value || typeof value !== 'object') return value
    if (typeof value.toJSON === 'function') return normalize(value.toJSON())
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key])]))
  }
  return JSON.stringify(normalize(Object.fromEntries(Object.entries(created || {}).filter(([key]) => !ignored.has(key)))))
}

/** Devuelve una copia; no altera los documentos ni los archivos de origen. */
export function promoteExerciseVariant(exercise, variantIndex, createId) {
  if (!exercise || typeof exercise !== 'object' || !Array.isArray(exercise.variaciones)) throw new Error('El ejercicio no tiene variantes.')
  if (!Number.isInteger(variantIndex) || variantIndex < 0 || variantIndex >= exercise.variaciones.length) throw new Error('La variante seleccionada no existe.')
  if (typeof createId !== 'function') throw new Error('Falta el generador de identificadores.')
  const rootId = exercise.versionId || LEGACY_ORIGINAL_VERSION_ID
  const variations = exercise.variaciones.map((variant) => ({ ...variant, id: variant.id || createId() }))
  const ids = [rootId, ...variations.map((variant) => variant.id)]
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) throw new Error('Las versiones tienen identificadores duplicados o no válidos.')
  const legacyVersionOrder = Array.isArray(exercise.legacyVersionOrder) ? [...exercise.legacyVersionOrder] : [...ids]
  const selected = variations[variantIndex]
  const previous = { ...versionFields(exercise), id: rootId }
  previous.versionOrigin ||= rootId === LEGACY_ORIGINAL_VERSION_ID ? 'original' : 'variant'
  selected.versionOrigin ||= 'variant'
  if (!Object.hasOwn(selected, 'archivos')) selected.archivos = exercise.archivos || []
  variations[variantIndex] = previous
  const global = Object.fromEntries(Object.entries(exercise).filter(([key]) => !VERSION_FIELDS.includes(key) && !['variaciones', 'versionId', 'legacyVersionOrder'].includes(key)))
  return { ...global, ...versionFields(selected), versionId: selected.id, legacyVersionOrder, variaciones: variations }
}

/** Separa la versión manteniendo una copia histórica para referencias antiguas. */
export function splitExerciseVariant(exercise, variantIndex, newExerciseId, createId) {
  if (!exercise?.id || !newExerciseId || exercise.id === newExerciseId) throw new Error('Identificador del nuevo ejercicio no válido.')
  if (!Array.isArray(exercise.variaciones) || !Number.isInteger(variantIndex) || variantIndex < 0 || variantIndex >= exercise.variaciones.length) throw new Error('La variante seleccionada no existe.')
  const rootId = exercise.versionId || LEGACY_ORIGINAL_VERSION_ID
  const variations = exercise.variaciones.map((variant) => ({ ...variant, id: variant.id || createId() }))
  const ids = [rootId, ...variations.map((variant) => variant.id)]
  if (new Set(ids).size !== ids.length || ids.some((id) => !id)) throw new Error('Las versiones tienen identificadores duplicados o no válidos.')
  const legacyVersionOrder = Array.isArray(exercise.legacyVersionOrder) ? [...exercise.legacyVersionOrder] : [...ids]
  const [selected] = variations.splice(variantIndex, 1)
  if (!Object.hasOwn(selected, 'archivos')) selected.archivos = exercise.archivos || []
  const archived = { ...selected, relocatedExerciseId: newExerciseId }
  const oldArchived = Array.isArray(exercise.archivedVersions) ? exercise.archivedVersions : []
  if (oldArchived.some((item) => item?.id === selected.id)) throw new Error('El identificador ya pertenece a una versión archivada.')
  const source = { ...exercise, legacyVersionOrder, variaciones: variations, archivedVersions: [...oldArchived, archived] }
  const now = new Date().toISOString()
  const created = {
    ...versionFields(selected), id: newExerciseId, versionId: selected.id,
    versionOrigin: selected.versionOrigin || 'variant',
    trainingKey: selected.trainingKey || `${exercise.id}:${selected.id}`,
    ownerId: exercise.ownerId || null, visibility: exercise.visibility || 'private',
    curriculum: { ...(exercise.curriculum || {}), conceptIds: Array.isArray(selected.contenidos) ? selected.contenidos : [] },
    tags: Array.isArray(exercise.tags) ? [...exercise.tags] : [], aiInstructions: exercise.aiInstructions || '',
    pendingStorageCleanup: [], variaciones: [], createdAt: now, updatedAt: now,
  }
  return { source, created, selectedId: selected.id }
}
