import assert from 'node:assert/strict'
import { sortExercises } from '../src/utils/exerciseSort.js'

const items = [
  { id: 'a', updatedAt: '2025-01-01T00:00:00Z', curriculum: { course: '2ºBTO' }, structure: { puntuacion: 1 }, variaciones: [{ structure: { puntuacion: 5 } }] },
  { id: 'b', updatedAt: '2026-01-01T00:00:00Z', curriculum: { course: '1ºESO' }, structure: { puntuacion: 2 } },
  { id: 'c', curriculum: {}, structure: {} },
]
const ids = (mode, index) => sortExercises(items, mode, index).map((item) => item.id)
assert.deepEqual(ids('updated'), ['b', 'a', 'c'])
assert.deepEqual(ids('course'), ['b', 'a', 'c'])
assert.deepEqual(ids('score'), ['b', 'a', 'c'])
assert.deepEqual(ids('score', (item) => item.id === 'a' ? 1 : 0), ['a', 'b', 'c'])
assert.equal(sortExercises(items, ''), items, 'Sin ordenar se conserva el orden original')
console.log('Orden por fecha, curso y puntuación verificado.')
