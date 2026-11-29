import assert from 'node:assert/strict'
import { compatibleRubricScoring, rubricSnapshot } from '../src/utils/rubricAssessment.js'

const original = {
  id: 'rubric', course: '2ºBTO', subjectId: 'math',
  categories: [
    { id: 'a', type: 'levels', levels: [{ id: 'l1', points: 0 }, { id: 'l2', points: 2 }] },
    { id: 'b', type: 'range', range: { min: 0, max: 3, default: 1 } },
  ],
}
const updated = structuredClone(original)
updated.categories[0].alignment = { criterionIds: ['new'], descriptorEvidence: [] }
updated.categories[0].levels[1].description = 'Descripción nueva'
updated.categories.reverse()
assert.equal(compatibleRubricScoring(original, updated), true, 'Cambiar vínculos, textos u orden no altera las puntuaciones')
assert.deepEqual(rubricSnapshot(updated).categories[1].alignment.criterionIds, ['new'])
const changedPoints = structuredClone(updated)
changedPoints.categories[1].levels[1].points = 3
assert.equal(compatibleRubricScoring(original, changedPoints), false)
const removedCategory = structuredClone(updated)
removedCategory.categories.pop()
assert.equal(compatibleRubricScoring(original, removedCategory), false)
const changedRange = structuredClone(updated)
changedRange.categories[0].range.max = 4
assert.equal(compatibleRubricScoring(original, changedRange), false)
const replacedLevel = structuredClone(updated)
replacedLevel.categories[1].levels[0].id = 'different'
assert.equal(compatibleRubricScoring(original, replacedLevel), false)
console.log('Compatibilidad de rúbricas recargadas: correcta.')
