import assert from 'node:assert/strict'
import { calendarDateKey, calendarExamEvents, calendarEventsForDate, calendarEventsForSlot, calendarNotificationCount } from '../src/utils/calendarEvents.js'

const modules = [{ start: '08:00', end: '09:00' }, { start: '09:00', end: '10:00' }]
const groups = [{ id: 'group', nombre: '2º BTO A', legacyIds: ['old'], horario: [{ dia: 0, tramo: 0, aula: 'A1' }, { dia: 0, tramo: 1, aula: 'A2' }] }]
const base = { plantilla: { nombre: 'Examen - Enunciado' }, campos: { title: 'Álgebra' }, programming: { date: '2026-12-07', groupId: 'old', sessionKey: 'd0-m1-test' } }
const docs = [{ ...base, id: '1' }, { ...base, id: '2', programming: { ...base.programming, hidden: true } }, { ...base, id: '3', programming: { ...base.programming, groupId: 'other' } }, { ...base, id: '4', programming: { ...base.programming, date: '2026-12-08' } }]
const exams = calendarExamEvents(docs, groups, modules, (doc) => doc.programming.date)
assert.equal(exams.length, 2)
assert.equal(exams[0].time, '09:00')
assert.equal(exams[0].location, 'A2')
assert.equal(exams[1].time, '')
const adjusted = calendarExamEvents([{ ...base, id: 'moved', programming: { ...base.programming, time: '10:30' } }], groups, modules, (doc) => doc.programming.date)
assert.equal(adjusted[0].time, '10:30')
assert.equal(adjusted[0].groupId, 'group')
const customPlace = calendarExamEvents([{ ...base, id: 'custom', programming: { ...base.programming, location: 'Biblioteca' } }], groups, modules, (doc) => doc.programming.date)
assert.equal(customPlace[0].location, 'Biblioteca')
const noPlace = calendarExamEvents([{ ...base, id: 'none', programming: { ...base.programming, location: '' } }], groups, modules, (doc) => doc.programming.date)
assert.equal(noPlace[0].location, '')
const events = [...exams, { id: 'manual', date: '2026-12-07', time: '09:15', title: 'Entrevista' }]
assert.deepEqual(calendarEventsForSlot(events, '2026-12-07', '09:00', '10:00').map((event) => event.id), ['exam:1', 'manual'])
assert.equal(calendarEventsForDate(events, '2026-12-08')[0].id, 'exam:4')
assert.equal(calendarDateKey(new Date(2026, 11, 7)), '2026-12-07')
const upcoming = [{ date: '2026-12-07' }, { date: '2026-12-09' }, { date: '2026-12-10' }, { date: '2026-12-14' }, { date: '2026-12-15' }]
const schoolDay = (date) => calendarDateKey(date) !== '2026-12-11'
const endOfDay = () => '14:05'
assert.equal(calendarNotificationCount(upcoming, new Date(2026, 11, 9, 20), schoolDay, endOfDay), 2)
assert.equal(calendarNotificationCount(upcoming, new Date(2026, 11, 10, 14, 4), schoolDay, endOfDay), 1)
assert.equal(calendarNotificationCount(upcoming, new Date(2026, 11, 10, 14, 5), schoolDay, endOfDay), 2)
assert.equal(calendarNotificationCount(upcoming, new Date(2026, 11, 12, 12), schoolDay, endOfDay), 2)
assert.equal(calendarNotificationCount(upcoming, new Date(2026, 11, 15, 9), schoolDay, endOfDay), 1)
console.log('Eventos del calendario: pruebas superadas')
