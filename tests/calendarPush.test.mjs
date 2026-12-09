import assert from 'node:assert/strict'
import { allowedPushEndpoint, calendarDocumentDate, countCalendarEvents, nextMadridDate } from '../functions/calendarPushLogic.js'

assert.equal(nextMadridDate(new Date('2026-03-28T17:00:00Z')), '2026-03-29')
assert.equal(nextMadridDate(new Date('2026-10-25T18:00:00Z')), '2026-10-26')
assert.equal(calendarDocumentDate({ campos: { fecha: '1/2/26' } }), '2026-02-01')
assert.equal(calendarDocumentDate({ programming: { date: '2026-12-10', hidden: true } }), '')
const documents = [
  { plantilla: { nombre: 'Examen' }, groupContext: { id: 'group' }, campos: { fecha: '10/12/2026' } },
  { plantilla: { nombre: 'Examen' }, groupContext: { id: 'other' }, campos: { fecha: '10/12/2026' } },
]
assert.equal(countCalendarEvents('2026-12-10', [{ date: '2026-12-10' }], documents, [{ id: 'group' }]), 2)
assert.equal(allowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true)
assert.equal(allowedPushEndpoint('https://web.push.apple.com/abc'), true)
assert.equal(allowedPushEndpoint('https://fcm.googleapis.com.evil.example/abc'), false)
assert.equal(allowedPushEndpoint('http://127.0.0.1/'), false)
console.log('Recordatorios del calendario: pruebas superadas')
