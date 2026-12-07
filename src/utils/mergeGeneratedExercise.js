// Conserva el enunciado y las identidades existentes al enriquecer un ejercicio.
export function mergeGeneratedExercise(existing, generated, options) {
  const result = JSON.parse(JSON.stringify(existing))
  const originalParts = result.apartados || []
  const generatedParts = generated.apartados || []
  if ((options.inferConcepts || options.generateGradingCriteria || options.generateSolutions)
      && originalParts.length !== generatedParts.length) {
    throw new Error('Los apartados detectados por la IA no coinciden con los del ejercicio. No se han aplicado cambios; revisa la imagen o vuelve a intentarlo.')
  }
  const merge = (target, source, hasParts = false) => {
    if (options.inferConcepts) target.contenidos = [...(source.contenidos || [])]
    if (options.generateGradingCriteria && !hasParts) {
      const total = (source.gradingCriteria || []).reduce((sum, criterion) => sum + Number(criterion.points || 0), 0)
      if (Math.abs(total - Number(target.puntuacion || 0)) > 0.001) {
        throw new Error('La puntuación de los criterios generados no coincide con la del ejercicio. No se han aplicado cambios; revisa la puntuación y vuelve a intentarlo.')
      }
      target.gradingCriteria = structuredClone(source.gradingCriteria || [])
    }
    if (options.generateSolutions) {
      target.respuesta = source.respuesta || ''
      target.solucion = source.solucion || ''
    }
  }
  merge(result, generated, originalParts.length > 0)
  originalParts.forEach((part, index) => merge(part, generatedParts[index]))
  if (options.inferConcepts) result.contenidosGenerales = [...(generated.contenidosGenerales || [])]
  return result
}
