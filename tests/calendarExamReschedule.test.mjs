import assert from 'node:assert/strict'
import { rescheduledExamData, updateExamAssessmentDate } from '../src/utils/calendarExamReschedule.js'

const source = { programming: { date: '2026-12-07', groupId: 'g1', programmingDayId: 'old', sessionKey: 'old-key' }, campos: { title: 'Álgebra', date: '2026-12-07', fecha: '07/12/26' } }
const changedTime = rescheduledExamData(source, '2026-12-07', '10:30')
assert.equal(changedTime.programming.time, '10:30')
assert.equal(changedTime.programming.programmingDayId, 'old')
const moved = rescheduledExamData(source, '2026-12-09', '09:15', { id: 'new', sessionKey: 'd2-m1-math', sessionType: 'teaching', title: 'Matemáticas' })
assert.equal(rescheduledExamData(source, '2026-12-07', '10:30', null, '  Biblioteca  ').programming.location, 'Biblioteca')
assert.equal(rescheduledExamData(source, '2026-12-07', '10:30', null, '').programming.location, '')
assert.equal(moved.programming.programmingDayId, 'new')
assert.equal(moved.campos.date, '2026-12-09')
assert.equal(moved.campos.fecha, '2026-12-09')
assert.equal(source.campos.date, '2026-12-07')
const items = [{ type: 'group', children: [{ type: 'item', id: 'exam', documentAssessment: { documentId: 'doc' }, programming: { date: 'old' } }, { type: 'item', id: 'other' }] }]
const updated = updateExamAssessmentDate(items, 'doc', moved.programming)
assert.equal(updated[0].children[0].programming.date, '2026-12-09')
assert.equal(updated[0].children[0].id, 'exam')
assert.deepEqual(updated[0].children[1], items[0].children[1])
assert.throws(() => rescheduledExamData(source, '2026-02-30', '10:30'), /fecha válida/)
assert.throws(() => rescheduledExamData(source, '2026-12-09', '24:00'), /válidas/)
console.log('Reprogramación de exámenes: fecha, hora y cuaderno correctos.')
