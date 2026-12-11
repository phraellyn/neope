import assert from 'node:assert/strict'
import { copyExerciseAssetReferences } from '../src/utils/exerciseAssetCopy.js'

const path = 'ejercicios/old/revision/statement.pdf'
const url = `https://firebasestorage.googleapis.com/v0/b/example/o/${encodeURIComponent(path)}?alt=media&token=token`
const input = { pdf: { path, url }, parts: [{ pdf: { storagePath: path, downloadUrl: url } }], other: 'texto' }
const copied = []
const result = await copyExerciseAssetReferences(input, async (source) => { copied.push(source); return { path: 'ejercicios/new/copy.pdf', url: 'https://example.test/copy.pdf' } })
assert.deepEqual(copied, [path])
assert.equal(result.pdf.path, 'ejercicios/new/copy.pdf')
assert.equal(result.pdf.url, 'https://example.test/copy.pdf')
assert.equal(result.parts[0].pdf.storagePath, 'ejercicios/new/copy.pdf')
assert.equal(input.pdf.path, path)
console.log('Copia de archivos de ejercicios: pruebas superadas')
