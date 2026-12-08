import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync('src/App.vue', 'utf8')
const start = source.indexOf('async function setActiveView(view) {')
const end = source.indexOf('\nasync function setDocumentsTab(', start)
assert.ok(start >= 0 && end > start)
const calendarDialog = { value: false }
const setActiveView = new Function('calendarDialog', `${source.slice(start, end)}; return setActiveView`)(calendarDialog)
// Ninguno de los guardas que cierran o guardan el editor existe en este
// contexto: consultando el calendario no se deben ejecutar.
await setActiveView('Calendario')
assert.equal(calendarDialog.value, true)
console.log('La consulta del calendario conserva el flujo de trabajo.')
