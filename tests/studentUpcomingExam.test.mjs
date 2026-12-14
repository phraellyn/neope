import assert from 'node:assert/strict'
import { upcomingExamConceptIds } from '../functions/studentUpcomingExam.js'

const snapshot = { structure: { contenidos: ['analisis'], apartados: [{ contenidos: ['limites'] }, { contenidos: ['derivadas'] }] }, enunciado: 'secreto' }
const document = { content: { blocks: [{ type: 'tool', children: [{ exerciseId: 'a', snapshot }] }, { exerciseId: 'b', versionId: 'v1' }] } }
const bank = new Map([['b', { versionId: 'original', structure: { contenidos: ['otro'] }, variaciones: [{ id: 'v1', structure: { apartados: [{ contenidos: ['continuidad'] }] } }] }]])
assert.deepEqual(upcomingExamConceptIds(document, bank), ['analisis', 'limites', 'derivadas', 'continuidad'])
assert.deepEqual(upcomingExamConceptIds({ ejercicios: [{ exerciseId: 'a', snapshot }] }), ['analisis', 'limites', 'derivadas'])
assert.deepEqual(upcomingExamConceptIds({ ejercicios: [{ exerciseId: 'missing' }] }), [])
assert.deepEqual(upcomingExamConceptIds({ ...document, assessment: { practiceConceptIds: ['limites', 'limites'] } }, bank), ['limites'])
assert.deepEqual(upcomingExamConceptIds({ ...document, assessment: { practiceConceptIds: [] } }, bank), [])
assert.deepEqual(upcomingExamConceptIds({ ...document, assessment: { practiceConceptIds: null } }, bank), ['analisis', 'limites', 'derivadas', 'continuidad'])
console.log('Exámenes futuros: contenidos de instantáneas, apartados y variantes correctos.')
