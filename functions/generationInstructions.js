export const latexMathRowSpacingInstruction = String.raw`En aligned, array y matrices, si un salto de fila lleva separación opcional, escribe los corchetes pegados a las dos barras: \\[5pt] o \\[2mm], sin espacios ni saltos de línea entre \\ y [. Un salto físico puede ir después del corchete de cierre.`

export function cleanGenerationInstructions(value) {
  return typeof value === 'string' ? value.trim().slice(0, 3000) : ''
}

export function exerciseGenerationSourceType(fileCount, instructions) {
  return Number(fileCount) > 0 && !cleanGenerationInstructions(instructions) ? 'exercise-image' : 'exercise-instructions'
}

export function documentGenerationInstructions(mode, sourceType, value) {
  return (mode === 'generate' && sourceType === 'curriculum') || (mode === 'exercise' && ['exercise-image', 'exercise-instructions'].includes(sourceType)) ? cleanGenerationInstructions(value) : ''
}

export function solutionGenerationInstruction(value) {
  const instructions = cleanGenerationInstructions(value)
  return instructions ? `INDICACIONES DEL PROFESOR PARA LA RESOLUCIÓN (aplícalas a la solución sin cambiar el enunciado y siempre que sean compatibles con la corrección matemática y las reglas técnicas):\n${instructions}` : ''
}
