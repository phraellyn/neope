import { resolveDocumentExerciseVersion } from './exerciseVersionReference.js'

const values = (value) => Array.isArray(value) ? value.filter((id) => typeof id === 'string' && id) : []

function exerciseReferences(blocks) {
  return (Array.isArray(blocks) ? blocks : []).flatMap((block) => [
    ...(block?.exerciseId ? [block] : []),
    ...exerciseReferences(block?.children),
  ])
}

export function upcomingExamReferences(document) {
  const blocks = exerciseReferences(document?.content?.blocks)
  return blocks.length ? blocks : exerciseReferences(document?.ejercicios || document?.bloques)
}

export function upcomingExamConceptIds(document, exercises = new Map()) {
  if (Array.isArray(document?.assessment?.practiceConceptIds)) return [...new Set(values(document.assessment.practiceConceptIds))]
  const ids = new Set()
  const add = (data) => {
    for (const id of [...values(data?.contenidos), ...values(data?.contenidosGenerales), ...values(data?.contentIds), ...values(data?.curriculum?.conceptIds)]) ids.add(id)
    for (const part of [...(Array.isArray(data?.apartados) ? data.apartados : []), ...(Array.isArray(data?.parts) ? data.parts : [])]) {
      for (const id of [...values(part?.contenidos), ...values(part?.contentIds)]) ids.add(id)
    }
  }
  for (const ref of upcomingExamReferences(document)) {
    const source = ref.snapshot || exercises.get(ref.exerciseId)
    const version = source && resolveDocumentExerciseVersion(source, ref)?.version
    if (!version) continue
    add(version)
    add(version.structure)
  }
  return [...ids]
}
