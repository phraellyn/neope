import assert from 'node:assert/strict'
import { publishedResultDocumentIds, publishedStudentData, studentResultDate } from '../functions/studentPublication.js'

const group = { evaluation: { structure: [{ type: 'group', children: [{ type: 'item', id: 'public', nombre: 'Examen' }, { type: 'item', id: 'private', nombre: 'Sin publicar' }] }] } }
const results = { public: 8, private: 5, other: 9 }
const dates = [{ id: 'd1', programming: { date: '2026-11-12' }, campos: { title: 'Examen' } }, { id: 'd2', programming: { date: '2026-11-14' } }]
assert.deepEqual(publishedStudentData(group, results, [], dates).results, {})
const visible = publishedStudentData(group, results, [{ id: 'result-public', visible: true }, { id: 'result-private', visible: false }, { id: 'date-d1', visible: true }], dates, '2026-11-01')
assert.deepEqual(visible.results, { public: 8 })
assert.equal(visible.resultLabels.public, 'Examen')
assert.deepEqual(visible.upcoming.map((item) => item.id), ['d1'])
const future = { id: 'future', programming: { groupId: 'g1', date: '2026-11-20' }, assessment: { evaluable: true }, campos: { title: 'Próximo examen' }, studentExamConceptIds: ['limites'], pdf: { url: 'secret' }, codigo: 'secret' }
const futureData = publishedStudentData({ ...group, id: 'g1' }, results, [], [future], '2026-11-01')
assert.deepEqual(futureData.upcoming, [{ id: 'future', date: '2026-11-20', title: 'Próximo examen', conceptIds: ['limites'], time: '', location: '' }])
const scheduledGroup = { ...group, id: 'g1', schedule: [{ dia: 4, tramo: 1, aula: 'Aula 2' }] }
const scheduled = publishedStudentData(scheduledGroup, results, [], [future], '2026-11-01', ['08:00', '09:00', '10:00'])
assert.equal(scheduled.upcoming[0].time, '09:00')
assert.equal(scheduled.upcoming[0].location, 'Aula 2')
const custom = { ...future, programming: { ...future.programming, time: '09:30', location: 'Biblioteca' } }
const customDetails = publishedStudentData(scheduledGroup, results, [], [custom], '2026-11-01').upcoming[0]
assert.equal(customDetails.time, '09:30')
assert.equal(customDetails.location, 'Biblioteca')
assert.deepEqual(publishedStudentData({ ...group, id: 'g1' }, results, [{ id: 'date-future', visible: false }], [future], '2026-11-01').upcoming, [])
assert.deepEqual(publishedStudentData({ ...group, id: 'g1' }, results, [], [future], '2026-11-21').upcoming, [])
const futureGroup = { id: 'g1', evaluation: { structure: [{ type: 'item', id: 'public', documentAssessment: { documentId: 'future' } }] } }
assert.deepEqual(publishedStudentData(futureGroup, results, [{ id: 'result-public', visible: true }], [future], '2026-11-01').results, {})
group.evaluation.structure[0].children[0].documentAssessment = { documentId: 'doc' }
assert.deepEqual(publishedStudentData(group, results, [{ id: 'result-public', visible: true }], dates).resultDocuments, { public: true })
assert.deepEqual(publishedStudentData(group, results, [], dates).resultDocuments, {})
assert.equal(studentResultDate('7/11/26'), '2026-11-07')
assert.equal(studentResultDate('2026-02-30'), '')
assert.deepEqual(publishedResultDocumentIds(group, results, [{ id: 'result-public', visible: true }]), ['doc'])
const document = { id: 'doc', campos: { fecha: '6/11/2026' } }
assert.equal(publishedStudentData(group, results, [{ id: 'result-public', visible: true }], [document]).resultDates.public, '2026-11-06')
group.evaluation.structure[0].children[0].programming = { date: '2026-11-07' }
assert.equal(publishedStudentData(group, results, [{ id: 'result-public', visible: true }], [document]).resultDates.public, '2026-11-07')
assert.deepEqual(publishedResultDocumentIds(group, results, [{ id: 'result-public', visible: true }]), [])
console.log('Solo se entregan fechas y resultados publicados.')
