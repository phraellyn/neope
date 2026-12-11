import assert from 'node:assert/strict'
import { exerciseVersionIdAt, resolveDocumentExerciseVersion, resolveExerciseVersionReference } from '../functions/exerciseVersionReference.js'
import { createExerciseDocumentBlock, normalizeDocumentBlock } from '../src/utils/documentContent.js'

const exercise = { id: 'exercise', enunciado: 'principal', variaciones: [{ id: 'one', enunciado: 'uno' }, { id: 'two', enunciado: 'dos' }] }
assert.equal(exerciseVersionIdAt(exercise, 0), 'original')
assert.equal(exerciseVersionIdAt(exercise, 2), 'two')
assert.equal(resolveExerciseVersionReference(exercise, { version: 1 }).version.enunciado, 'uno')
const reordered = { ...exercise, variaciones: [exercise.variaciones[1], exercise.variaciones[0]] }
assert.equal(resolveExerciseVersionReference(reordered, { version: 1, versionId: 'one' }).version.enunciado, 'uno')
assert.equal(resolveExerciseVersionReference(reordered, { version: 1, versionId: 'missing' }), null)
assert.equal(resolveDocumentExerciseVersion({ enunciado: 'copia', variaciones: [] }, { version: 1, versionId: 'one', snapshot: {} }).version.enunciado, 'copia')
assert.equal(resolveDocumentExerciseVersion(exercise, { version: 1, versionId: 'one', snapshot: {} }).version.enunciado, 'uno')
const swapped = { versionId: 'two', enunciado: 'dos', variaciones: [{ id: 'original', enunciado: 'principal' }, { id: 'one', enunciado: 'uno' }] }
assert.equal(resolveExerciseVersionReference(swapped, { versionId: 'original' }).version.enunciado, 'principal')
assert.equal(resolveExerciseVersionReference(swapped, { versionId: 'two' }).version.enunciado, 'dos')
const migrated = { ...swapped, legacyVersionOrder: ['original', 'one', 'two'] }
assert.equal(resolveExerciseVersionReference(migrated, { version: 0 }).version.enunciado, 'principal')
assert.equal(resolveExerciseVersionReference(migrated, { version: 2 }).version.enunciado, 'dos')
const separated = { ...exercise, variaciones: [exercise.variaciones[1]], legacyVersionOrder: ['original', 'one', 'two'], archivedVersions: [{ ...exercise.variaciones[0], relocatedExerciseId: 'new' }] }
assert.equal(resolveExerciseVersionReference(separated, { version: 1 }).version.enunciado, 'uno')
assert.equal(resolveExerciseVersionReference(separated, { versionId: 'one' }).archived, true)
assert.equal(resolveExerciseVersionReference(separated, { version: 2 }).version.enunciado, 'dos')
assert.equal(exerciseVersionIdAt({ variaciones: [{ id: 'temporary', _trainingSource: {} }] }, 1), '')
const block = createExerciseDocumentBlock('exercise', { version: 1, versionId: 'one' })
assert.equal(normalizeDocumentBlock(block).versionId, 'one')
console.log('Referencias de versiones: pruebas superadas')
