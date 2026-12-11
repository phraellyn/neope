import assert from 'node:assert/strict'
import { migrateDocumentVersionReferences } from '../functions/exerciseVersionMigration.js'

const exercises = new Map([['ex', { variaciones: [{ id: 'one' }, { id: 'two' }] }]])
const source = { ejercicios: [{ exerciseId: 'ex', version: 1 }, { exerciseId: 'ex', version: 0 }], content: { blocks: [{ type: 'tool', children: [{ exerciseId: 'ex', version: 2 }] }] } }
const result = migrateDocumentVersionReferences(source, exercises)
assert.equal(result.migrated, 3)
assert.deepEqual(result.missing, [])
assert.equal(result.document.ejercicios[0].versionId, 'one')
assert.equal(result.document.ejercicios[1].versionId, 'original')
assert.equal(result.document.content.blocks[0].children[0].versionId, 'two')
assert.equal(source.ejercicios[0].versionId, undefined)
const unresolved = migrateDocumentVersionReferences({ ejercicios: [{ exerciseId: 'ex', version: 8 }, { exerciseId: 'missing', version: 0 }] }, exercises)
assert.equal(unresolved.migrated, 0)
assert.equal(unresolved.missing.length, 2)
assert.equal(migrateDocumentVersionReferences({ items: [{ exerciseId: 'ex', version: 1 }, { exerciseId: 'other', version: 1 }] }, exercises, { onlyExerciseId: 'ex' }).missing.length, 0)
assert.equal(migrateDocumentVersionReferences(result.document, exercises).migrated, 0, 'La migración se puede repetir sin cambiar las referencias existentes')
const promoted = new Map([['ex', { versionId: 'two', legacyVersionOrder: ['original', 'one', 'two'], variaciones: [{ id: 'original' }, { id: 'one' }] }]])
assert.equal(migrateDocumentVersionReferences({ exerciseId: 'ex', version: 0 }, promoted).document.versionId, 'original')
console.log('Plan de migración de referencias: pruebas superadas')
