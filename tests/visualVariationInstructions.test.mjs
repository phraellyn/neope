import assert from 'node:assert/strict'
import { prepareVisualVariation } from '../functions/visualGeneration.js'

const make = (enunciado, options = {}) => prepareVisualVariation({ visualGeneration: true, imageMode: 'auto', imageOutput: 'raster', enunciado, ...options }, 'model', '')
const image = await make(String.raw`\ej Dibujo: \includegraphics{imagen1}`)
assert.equal(image.hasExternalImage, true)
assert.match(image.instruction, /crea también una imagen externa nueva/)
const tikz = await make(String.raw`\ej \begin{tikzpicture}\draw (0,0)--(1,1);\end{tikzpicture}`)
assert.equal(tikz.hasTikz, true)
assert.match(tikz.instruction, /incluye en el enunciado de la variante una figura TikZ nueva/)
const solutionOnly = await make(String.raw`\ej Texto \begin{solucion}\includegraphics{imagen1}\end{solucion}`)
assert.equal(solutionOnly.hasExternalImage, false)
const fallback = await make(String.raw`\ej \includegraphics{imagen1}`, { imageOutput: 'tikz' })
assert.match(fallback.instruction, /reproduce su función con una figura TikZ/)
console.log('Instrucciones visuales para variantes verificadas.')
