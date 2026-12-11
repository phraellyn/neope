import assert from 'node:assert/strict'
import { validateExerciseSolutionSource } from '../functions/exerciseSolutionSource.js'

const original = String.raw`\ej Dada la matriz $\begin{array}{c}1\\ [5pt]2\end{array}$, calcúlala.`
const solved = String.raw`\ej Dada la matriz $\begin{array}{c}1\\[5pt]2\end{array}$, calcúlala.
\begin{solucion}Se obtiene $3$.\end{solucion}`
assert.deepEqual(validateExerciseSolutionSource(original, solved), [], 'Se acepta la reparación del espacio sin alterar el enunciado matemático')
assert.ok(validateExerciseSolutionSource(original, solved.replace('2\\end{array}', '4\\end{array}')).length, 'Un cambio real del enunciado se sigue rechazando')
console.log('Validación del enunciado y espacios de fila: correcta')
