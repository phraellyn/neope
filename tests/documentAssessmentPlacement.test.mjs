import assert from 'node:assert/strict'
import { updateDocumentAssessmentStructure } from '../src/utils/documentAssessmentPlacement.js'
import { readFileSync } from 'node:fs'

const structure = [{ id: 'category', type: 'group', children: [
  { id: 'before', type: 'item' },
  { id: 'exam', type: 'item', nombre: 'Anterior', documentAssessment: { documentId: 'document' } },
  { id: 'after', type: 'item' },
] }]
const replacement = { id: 'new-id', type: 'item', nombre: 'Actualizado', documentAssessment: { documentId: 'document', maxPoints: 10, alignment: { criterionIds: ['c'] } } }
const updated = updateDocumentAssessmentStructure(structure, 'document', replacement)
assert.deepEqual(updated.structure[0].children.map((item) => item.id), ['before', 'exam', 'after'], 'La prueba permanece dentro de su categoría y en su posición')
assert.equal(updated.item.id, 'exam', 'Se conserva el identificador que utilizan las calificaciones')
assert.deepEqual(updated.item.documentAssessment.alignment.criterionIds, ['c'])
assert.deepEqual(updated.removedIds, [])
assert.equal(structure[0].children[1].nombre, 'Anterior', 'La estructura original no se modifica')
const removed = updateDocumentAssessmentStructure(structure, 'document')
assert.deepEqual(removed.structure[0].children.map((item) => item.id), ['before', 'after'])
assert.deepEqual(removed.removedIds, ['exam'])
const pending = updateDocumentAssessmentStructure(structure, 'not-yet-created', replacement)
assert.equal(pending.item, null, 'Un documento pendiente no crea una columna antes de evaluarse')
assert.deepEqual(pending.structure, structure)
const appSource = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
const source = appSource.slice(appSource.indexOf('function applyDocumentAssessmentToLoadedGroups('), appSource.indexOf('function removeProgrammingAssessmentFromLoadedGroup('))
const teacherGroups = { value: [{ id: 'group', evaluaciones: { estructura: structure, resultados: { student: { exam: { total: 7 } } } } }] }
const updateLoaded = Function('teacherGroups', 'updateDocumentAssessmentStructure', source + '; return applyDocumentAssessmentToLoadedGroups')(teacherGroups, updateDocumentAssessmentStructure)
updateLoaded({ documentId: 'document', previousGroupId: 'group', groupId: 'group', item: { ...replacement, id: 'exam' } })
assert.deepEqual(teacherGroups.value[0].evaluaciones.estructura[0].children.map((item) => item.id), ['before', 'exam', 'after'], 'El cuaderno abierto mantiene también la posición al actualizar')
assert.equal(teacherGroups.value[0].evaluaciones.resultados.student.exam.total, 7, 'No se eliminan las notas guardadas')
console.log('Posición de pruebas en el cuaderno: correcta.')
