import assert from 'node:assert/strict'
import { mergeGeneratedExercise } from '../src/utils/mergeGeneratedExercise.js'
import { normalizeHierarchySelection, toggleHierarchySelection } from '../src/data/mathCurriculum.js'

const nodes = [{ id: 'root' }, { id: 'analysis', parentId: 'root' }, { id: 'limits', parentId: 'analysis' }, { id: 'other', parentId: 'analysis' }]
assert.deepEqual(normalizeHierarchySelection(nodes, ['limits']), ['limits', 'analysis', 'root'])
assert.deepEqual(toggleHierarchySelection(nodes, normalizeHierarchySelection(nodes, ['limits']), 'analysis'), ['root'])
assert.deepEqual(normalizeHierarchySelection([{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }], ['a']), ['a', 'b'])

const original = { enunciado: 'Original', puntuacion: 1, apartados: [{ id: 'original', enunciado: 'Apartado', puntuacion: 1, contenidos: ['old'], solucion: 'Antes' }] }
const generated = { enunciado: 'Texto de la IA', apartados: [{ id: 'generated', enunciado: 'Otro texto', puntuacion: 1, contenidos: ['limits'], respuesta: '2', solucion: 'Desarrollo', gradingCriteria: [{ points: 0.25 }, { points: 0.75 }] }] }
const merged = mergeGeneratedExercise(original, generated, { inferConcepts: true, generateSolutions: true, generateGradingCriteria: true })
assert.equal(merged.enunciado, 'Original')
assert.equal(merged.apartados[0].id, 'original')
assert.equal(merged.apartados[0].enunciado, 'Apartado')
assert.equal(merged.apartados[0].solucion, 'Desarrollo')
assert.deepEqual(merged.apartados[0].contenidos, ['limits'])
assert.equal(original.apartados[0].solucion, 'Antes')
assert.equal(mergeGeneratedExercise(original, generated, {}).apartados[0].solucion, 'Antes')
assert.throws(() => mergeGeneratedExercise(original, { apartados: [] }, { generateSolutions: true }), /apartados/)
assert.throws(() => mergeGeneratedExercise(original, { apartados: [{ ...generated.apartados[0], gradingCriteria: [{ points: 0.25 }] }] }, { generateGradingCriteria: true }), /puntuación/)
console.log('Selección jerárquica y combinación de ejercicios generados verificadas.')
