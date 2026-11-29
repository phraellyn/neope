import assert from 'node:assert/strict'
import { calculateCompetencyProgress } from '../src/utils/studentCompetencyProgress.js'
import { criterionStrength } from '../src/utils/criterionEvidence.js'
import { rubricSnapshot } from '../src/utils/rubricAssessment.js'

assert.equal(criterionStrength({ criterionEvidence: [{ criterionId: 'c', strength: 'weak' }], descriptorEvidence: [{ descriptorId: 'd', strength: 'strong' }] }, 'c', ['d']), 'weak')
assert.equal(criterionStrength({ descriptorEvidence: [{ descriptorId: 'd', strength: 'strong' }] }, 'c', ['d']), 'strong')

const globalLaw = {
  keyCompetencies: [{ id: 'stem', code: 'STEM' }, { id: 'ccl', code: 'CCL' }],
  operationalDescriptors: [
    { id: 'stem1', keyCompetencyId: 'stem' },
    { id: 'ccl1', keyCompetencyId: 'ccl' },
  ],
}

const empty = calculateCompetencyProgress({
  group: { alumnos: [{ id: 'a' }], evaluaciones: { estructura: [], resultados: {} } },
  studentId: 'a', globalLaw, subjectLaw: {},
})
assert.deepEqual(empty.map((item) => [item.studentPercent, item.groupPercent]), [[0, 0], [0, 0]])

const rubric = {
  categories: [{
    id: 'cat', type: 'range', range: { min: 0, max: 4 },
    alignment: { descriptorEvidence: [{ descriptorId: 'stem1', strength: 'strong' }] },
  }],
}
const documentAchievements = new Map([['exam', [{
  key: 'ex:0:general:one', points: 2,
  alignment: { descriptorEvidence: [{ descriptorId: 'ccl1', strength: 'medium' }] },
}]]])
const group = {
  alumnos: [{ id: 'a' }, { id: 'b' }],
  evaluaciones: {
    estructura: [
      { type: 'item', id: 'rubric', rubric },
      { type: 'item', id: 'exam', documentAssessment: {} },
    ],
    resultados: {
      a: {
        rubric: { type: 'rubric', categories: { cat: { points: 3 } } },
        exam: { type: 'document', selectedAchievementIds: ['ex:0:general:one'] },
      },
      b: {
        rubric: { type: 'rubric', categories: { cat: { points: 1 } } },
        exam: { type: 'document', selectedAchievementIds: [] },
      },
    },
  },
}
const result = calculateCompetencyProgress({ group, studentId: 'a', globalLaw, subjectLaw: {}, documentAchievements })
assert.equal(result.find((item) => item.id === 'stem').studentPercent, 75)
assert.equal(result.find((item) => item.id === 'stem').groupPercent, 50)
assert.equal(result.find((item) => item.id === 'ccl').studentPercent, 100)
assert.equal(result.find((item) => item.id === 'ccl').groupPercent, 50)

const subjectLaw = { evaluationCriteria: [
  { id: 'criterion-stem', descriptorIds: ['stem1'] },
  { id: 'criterion-ccl', descriptorIds: ['ccl1'] },
] }
const weighted = new Map([['exam', [{ key: 'a', points: 4, alignment: {
  criterionIds: ['criterion-stem', 'criterion-ccl'],
  criterionEvidence: [{ criterionId: 'criterion-stem', strength: 'strong' }, { criterionId: 'criterion-ccl', strength: 'weak' }],
  descriptorEvidence: [{ descriptorId: 'stem1', strength: 'weak' }, { descriptorId: 'ccl1', strength: 'strong' }],
} }]]])
const weightedResult = calculateCompetencyProgress({ group, studentId: 'a', globalLaw, subjectLaw, documentAchievements: weighted })
assert.equal(weightedResult.find((item) => item.id === 'stem').maximum, 7)
assert.equal(weightedResult.find((item) => item.id === 'ccl').maximum, 1)

const wholeExamGroup = structuredClone(group)
wholeExamGroup.evaluaciones.estructura[1].documentAssessment = {
  maxPoints: 10,
  alignment: { criterionIds: ['criterion-stem'], criterionEvidence: [{ criterionId: 'criterion-stem', strength: 'medium' }], descriptorEvidence: [] },
}
wholeExamGroup.evaluaciones.resultados.a.exam = { type: 'document', total: 2, manualTotal: 7, selectedAchievementIds: ['ex:0:general:one'] }
const wholeResult = calculateCompetencyProgress({ group: wholeExamGroup, studentId: 'a', globalLaw, subjectLaw, documentAchievements })
assert.equal(wholeResult.find((item) => item.id === 'stem').obtained, 10, 'La nota manual completa se suma a la evidencia de la rúbrica')
assert.equal(wholeResult.find((item) => item.id === 'stem').maximum, 14, 'La prueba completa aporta su puntuación máxima')
assert.equal(wholeResult.find((item) => item.id === 'ccl').maximum, 0, 'Los logros antiguos no se cuentan cuando existe vinculación global')
wholeExamGroup.evaluaciones.estructura[1].documentAssessment.alignment = { criterionIds: [], criterionEvidence: [], descriptorEvidence: [], source: 'manual' }
const clearedResult = calculateCompetencyProgress({ group: wholeExamGroup, studentId: 'a', globalLaw, subjectLaw, documentAchievements })
assert.equal(clearedResult.find((item) => item.id === 'ccl').maximum, 0, 'Una vinculación global borrada no reactiva las antiguas')
const criterionRubricGroup = structuredClone(group)
criterionRubricGroup.evaluaciones.estructura[0].rubric.categories[0].alignment = { criterionIds: ['criterion-stem'] }
const criterionRubric = calculateCompetencyProgress({ group: criterionRubricGroup, studentId: 'a', globalLaw, subjectLaw, documentAchievements: new Map() })
assert.equal(criterionRubric.find((item) => item.id === 'stem').obtained, 3, 'La rúbrica rastrea su criterio hasta la competencia clave')
assert.equal(criterionRubric.find((item) => item.id === 'stem').maximum, 4)
const sourceRubric = { id: 'master', categories: [{ id: 'cat', type: 'range', range: { min: 0, max: 4 }, alignment: { criterionIds: ['criterion-stem'] } }] }
const savedSnapshot = rubricSnapshot(sourceRubric)
sourceRubric.categories[0].alignment.criterionIds = ['criterion-ccl']
assert.deepEqual(savedSnapshot.categories[0].alignment.criterionIds, ['criterion-stem'], 'Editar una rúbrica original no modifica la copia que ya está en el cuaderno')
const reloadedGroup = {
  alumnos: [{ id: 'student' }],
  evaluaciones: {
    estructura: [{ id: 'rubric', type: 'item', rubric: savedSnapshot }],
    resultados: { student: { rubric: { type: 'rubric', categories: { cat: { points: 3 } } } } },
  },
}
const beforeReload = calculateCompetencyProgress({ group: reloadedGroup, studentId: 'student', globalLaw, subjectLaw })
assert.equal(beforeReload.find((item) => item.id === 'stem').obtained, 3)
reloadedGroup.evaluaciones.estructura[0].rubric = rubricSnapshot(sourceRubric)
const afterReload = calculateCompetencyProgress({ group: reloadedGroup, studentId: 'student', globalLaw, subjectLaw })
assert.equal(afterReload.find((item) => item.id === 'stem').maximum, 0, 'No se conserva la evidencia de la vinculación anterior')
assert.equal(afterReload.find((item) => item.id === 'ccl').obtained, 3, 'El resultado guardado se aplica a la nueva vinculación')
assert.equal(reloadedGroup.evaluaciones.resultados.student.rubric.categories.cat.points, 3, 'La nota guardada no se modifica')

console.log('studentCompetencyProgress tests passed')
