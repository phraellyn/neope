function validCriteria(value) {
  if (!Array.isArray(value) || !value.length) return false
  const ids = value.map((criterion, index) => String(criterion?.id || `criterion-${index + 1}`))
  return new Set(ids).size === ids.length && value.every((criterion) => String(criterion?.description || '').trim() && Number.isFinite(Number(criterion?.points)) && Number(criterion.points) > 0)
}

export function exerciseReadinessSummary(version = {}, result = {}) {
  if (result.complete !== false) return []
  const missing = new Set()
  const reasons = Array.isArray(result.reasons) ? result.reasons : []
  for (const reason of reasons) {
    const text = String(reason).toLocaleLowerCase('es')
    if (/conceptos, soluciones o criterios/.test(text)) continue
    if (/pdf/.test(text)) missing.add('PDF')
    else if (/puntuaci[oó]n/.test(text)) missing.add('puntuación')
    else if (/enunciado/.test(text)) missing.add('enunciado')
    else if (/soluci[oó]n/.test(text)) missing.add('soluciones')
    else if (/conceptos/.test(text)) missing.add('conceptos')
    else if (/criterios/.test(text)) missing.add('criterios')
    else if (/identificador/.test(text)) missing.add('identificador')
    else if (/apartados/.test(text)) missing.add('apartados')
    else missing.add('datos')
  }
  if (reasons.some((reason) => /conceptos, soluciones o criterios/.test(reason))) {
    const structure = version.structure || {}
    const parts = Array.isArray(version.parts) && version.parts.length ? version.parts : Array.isArray(structure.apartados) ? structure.apartados : []
    if (parts.length) {
      for (const part of parts) {
        if (![...(Array.isArray(part?.contentIds) ? part.contentIds : []), ...(Array.isArray(part?.contenidos) ? part.contenidos : [])].some(Boolean)) missing.add('conceptos')
        if (!String(part?.workedSolution?.latex || part?.solucion || '').trim()) missing.add('soluciones')
        if (!validCriteria(part?.gradingCriteria)) missing.add('criterios')
      }
      const ids = parts.map((part, index) => String(part?.id || `part-${index + 1}`))
      if (new Set(ids).size !== ids.length) missing.add('apartados')
    } else {
      const concepts = [version.generalContentIds, version.contenidosGenerales, version.contenidos, structure.contenidos, version.curriculum?.conceptIds].flatMap((items) => Array.isArray(items) ? items : [])
      if (!concepts.some(Boolean)) missing.add('conceptos')
      if (!String(version.workedSolution?.latex || structure.solucion || version.solucion || '').trim()) missing.add('soluciones')
      if (!validCriteria(version.gradingCriteria || structure.gradingCriteria)) missing.add('criterios')
    }
  }
  return [...missing].length ? [...missing] : ['datos']
}
