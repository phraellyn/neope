import assert from 'node:assert/strict'
import { formatGradebookMean, normalizeMeanDisplay } from '../src/utils/gradebookMeanDisplay.js'

assert.deepEqual(formatGradebookMean(6), { primary: '6,00', precise: '' })
assert.deepEqual(formatGradebookMean(7.25), { primary: '7,25', precise: '' })
assert.deepEqual(formatGradebookMean(null), { primary: '', precise: '' })
assert.deepEqual(formatGradebookMean(6.5, { mode: 'nearest', showBoth: true }), { primary: '7', precise: '6,50' })
assert.deepEqual(formatGradebookMean(6.99, { mode: 'truncate', showBoth: true }), { primary: '6', precise: '6,99' })
assert.deepEqual(formatGradebookMean(6, { mode: 'up', showBoth: true }), { primary: '6', precise: '6,00' })
assert.deepEqual(formatGradebookMean(6.01, { mode: 'up' }), { primary: '7', precise: '' })
assert.deepEqual(normalizeMeanDisplay({ mode: 'invalid', showBoth: true }), { mode: 'decimal', showBoth: true })
assert.equal(normalizeMeanDisplay({ minimum: '1,25' }).minimum, 1.25)
assert.equal(normalizeMeanDisplay({ minimum: '' }).minimum, undefined)
assert.equal(formatGradebookMean(1.5, { mode: 'truncate', minimum: 1.5 }).primary, '1,5', 'El truncamiento no puede mostrar una nota inferior al mínimo')
const conditional = { mode: 'conditional', threshold: 4, belowMode: 'truncate', aboveMode: 'nearest', showBoth: true }
assert.deepEqual(formatGradebookMean(3.99, conditional), { primary: '3', precise: '3,99' })
assert.deepEqual(formatGradebookMean(3.999, conditional), { primary: '3', precise: '4,00' }, 'La comparación usa la media completa, no la presentación con dos decimales')
assert.deepEqual(formatGradebookMean(4, conditional), { primary: '4', precise: '4,00' }, 'El límite pertenece al tramo superior')
assert.deepEqual(formatGradebookMean(4.5, conditional), { primary: '5', precise: '4,50' })
assert.deepEqual(formatGradebookMean(5.2, { ...conditional, aboveMode: 'up' }), { primary: '6', precise: '5,20' })
assert.deepEqual(formatGradebookMean(5.2, { ...conditional, aboveMode: 'decimal' }), { primary: '5,20', precise: '' })
assert.deepEqual(normalizeMeanDisplay({ mode: 'conditional', threshold: '4,5' }), { mode: 'conditional', showBoth: false, threshold: 4.5, belowMode: 'truncate', aboveMode: 'nearest' })
console.log('Opciones de presentación de medias verificadas.')
