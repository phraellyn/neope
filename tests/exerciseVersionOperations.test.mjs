import assert from 'node:assert/strict'
import { exerciseVersionPreparationFingerprint, promoteExerciseVariant, splitExerciseVariant } from '../functions/exerciseVersionOperations.js'
import { resolveExerciseVersionReference } from '../functions/exerciseVersionReference.js'

const exercise = { id: 'ex', ownerId: 'teacher', studentTrainingPublished: false, statement: { latex: 'original' }, archivos: [{ path: 'image' }], pdf: { statement: 'old.pdf' }, variaciones: [{ id: 'v1', statement: { latex: 'variante' }, pdf: { statement: 'new.pdf' }, studentTrainingPublished: true }] }
const promoted = promoteExerciseVariant(exercise, 0, () => 'new-id')
assert.equal(promoted.id, 'ex')
assert.equal(promoted.versionId, 'v1')
assert.equal(promoted.statement.latex, 'variante')
assert.equal(promoted.studentTrainingPublished, true)
assert.equal(promoted.variaciones[0].studentTrainingPublished, false)
assert.equal(promoted.variaciones[0].id, 'original')
assert.deepEqual(promoted.archivos, exercise.archivos)
assert.equal(resolveExerciseVersionReference(promoted, { version: 0 }).version.statement.latex, 'original')
assert.equal(resolveExerciseVersionReference(promoted, { version: 1 }).version.statement.latex, 'variante')
assert.equal(resolveExerciseVersionReference(promoted, { versionId: 'v1' }).version.statement.latex, 'variante')
assert.equal(exercise.variaciones[0].archivos, undefined)
assert.throws(() => promoteExerciseVariant({ ...exercise, variaciones: [{ id: 'original' }] }, 0, () => 'new-id'), /duplicados/)
const back = promoteExerciseVariant(promoted, 0, () => 'new-id')
assert.equal(back.statement.latex, 'original')
assert.equal(resolveExerciseVersionReference(back, { version: 1 }).version.statement.latex, 'variante')
const split = splitExerciseVariant(exercise, 0, 'new-ex', () => 'new-id')
assert.equal(split.source.variaciones.length, 0)
assert.equal(split.created.statement.latex, 'variante')
assert.equal(split.created.studentTrainingPublished, true)
assert.equal(split.created.trainingKey, 'ex:v1')
assert.equal(resolveExerciseVersionReference(split.source, { version: 1 }).version.statement.latex, 'variante')
assert.equal(resolveExerciseVersionReference(split.source, { versionId: 'v1' }).archived, true)
assert.equal(exercise.variaciones.length, 1)
const initialPrepared = splitExerciseVariant(exercise, 0, 'new-ex', () => 'new-id').created
const automaticUpdate = { ...initialPrepared, createdAt: 'otra fecha', updatedAt: 'otra fecha', preview: { statement: { url: 'miniatura' } }, compilation: { status: 'ready' } }
assert.equal(exerciseVersionPreparationFingerprint(initialPrepared), exerciseVersionPreparationFingerprint(automaticUpdate), 'Las actualizaciones automáticas no provocan conflictos')
assert.notEqual(exerciseVersionPreparationFingerprint(initialPrepared), exerciseVersionPreparationFingerprint({ ...automaticUpdate, statement: { latex: 'contenido editado' } }), 'Un cambio real del enunciado se detecta')
assert.notEqual(exerciseVersionPreparationFingerprint(initialPrepared), exerciseVersionPreparationFingerprint({ ...automaticUpdate, studentTrainingPublished: false }), 'Los cambios de publicación también se detectan')
const rootWithNewPreview = { ...exercise, preview: { statement: { url: 'miniatura nueva' } } }
assert.equal(promoteExerciseVariant(rootWithNewPreview, 0, () => 'new-id').variaciones[0].preview.statement.url, 'miniatura nueva', 'El intercambio conserva los metadatos recientes del original')
console.log('Operaciones de versiones: pruebas superadas')
