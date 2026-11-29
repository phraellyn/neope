import assert from 'node:assert/strict'
import { clearCurricularAlignments, hasCurricularAlignment } from '../src/utils/curricularAlignment.js'
import { normalizedAssessmentSections } from '../src/utils/documentAssessmentEditor.js'
import { rubricSnapshot } from '../src/utils/rubricAssessment.js'

const oldAlignment = {
  criterionIds: ['criterio-de-otro-curso'],
  criterionEvidence: [{ criterionId: 'criterio-de-otro-curso', strength: 'strong' }],
  descriptorEvidence: [{ descriptorId: 'descriptor-antiguo', strength: 'medium' }],
  source: 'ai',
  model: 'modelo-anterior',
}
const categories = [
  { id: 'category', title: 'Razonamiento', type: 'levels', levels: [{ id: 'level', points: 2, description: 'Bien' }], alignment: structuredClone(oldAlignment) },
  { id: 'orphan', title: 'Expresión', type: 'levels', levels: [], alignment: { criterionIds: [], descriptorEvidence: [{ descriptorId: 'ya-no-visible', strength: 'weak' }] } },
]
assert.ok(categories.every((category) => hasCurricularAlignment(category.alignment)), 'Se detectan también evidencias sin criterio visible')
clearCurricularAlignments(categories)
assert.ok(categories.every((category) => !hasCurricularAlignment(category.alignment)))
assert.deepEqual(categories[0].levels, [{ id: 'level', points: 2, description: 'Bien' }], 'La limpieza conserva niveles y puntuaciones')
assert.equal(categories[0].alignment.model, undefined, 'Se elimina también el modelo de la propuesta anterior')
const savedRubric = rubricSnapshot({ id: 'rubric', categories })
assert.deepEqual(savedRubric.categories[0].alignment.criterionIds, [])
assert.deepEqual(savedRubric.categories[0].alignment.descriptorEvidence, [])

const sections = [{ blockId: 'exercise', segmentId: 'part', maximum: 1, achievements: [
  { id: 'a', description: '  Justifica  ', points: 0.5, alignment: structuredClone(oldAlignment) },
  { id: 'b', description: 'Calcula', points: 0.5, alignment: { criterionIds: [], criterionEvidence: [{ criterionId: 'oculto', strength: 'weak' }] } },
] }]
assert.ok(sections[0].achievements.every((achievement) => hasCurricularAlignment(achievement.alignment)))
clearCurricularAlignments(sections.flatMap((section) => section.achievements))
const saved = normalizedAssessmentSections(sections)
assert.deepEqual(saved[0].achievements.map(({ id, description, points }) => ({ id, description, points })), [
  { id: 'a', description: 'Justifica', points: 0.5 },
  { id: 'b', description: 'Calcula', points: 0.5 },
])
assert.ok(saved[0].achievements.every((achievement) => !hasCurricularAlignment(achievement.alignment)), 'No quedan criterios ni evidencias antiguas al guardar')
console.log('Limpieza de vinculaciones curriculares: correcta.')
