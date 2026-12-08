import { mathCurriculum } from '../data/mathCurriculum.js'
import { exerciseVersion } from './exerciseCardMetadata.js'

const courseOrder = new Map(mathCurriculum.map((item, index) => [item.course, index]))
const timestamp = (value) => {
  if (!value) return null
  const parsed = typeof value?.toMillis === 'function' ? value.toMillis() : new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}
const score = (exercise, versionIndex) => {
  const version = exerciseVersion(exercise, versionIndex) || exercise
  const raw = version.structure?.puntuacion ?? version.points ?? version.puntuacion
  const value = Number(raw)
  return raw != null && Number.isFinite(value) && value > 0 ? value : null
}
const compareNullable = (a, b, descending = false) => {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1
  return descending ? b - a : a - b
}

export function sortExercises(exercises, mode, versionIndex = () => 0) {
  if (!mode) return exercises
  return [...exercises].sort((a, b) => {
    let order = 0
    if (mode === 'updated') order = compareNullable(timestamp(a.updatedAt), timestamp(b.updatedAt), true)
    if (mode === 'course') order = compareNullable(courseOrder.get(a.curriculum?.course) ?? null, courseOrder.get(b.curriculum?.course) ?? null)
    if (mode === 'score') order = compareNullable(score(a, versionIndex(a)), score(b, versionIndex(b)), true)
    return order || String(a.id || '').localeCompare(String(b.id || ''))
  })
}
