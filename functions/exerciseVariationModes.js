export function exerciseVariationMode(value) {
  return value === 'concepts' ? 'concepts' : value === 'original' ? 'original' : 'legacy'
}

export function validateConceptVariation(source) {
  const code = String(source || '')
  const issues = []
  if ((code.match(/\\ej\b/g) || []).length !== 1) issues.push('Debe haber exactamente un comando \\ej.')
  const total = code.match(/\\M\s*\{\s*([\d.,]+)\s*\}/)
  if (!total || !(Number(total[1].replace(',', '.')) > 0)) issues.push('El ejercicio necesita una puntuación total positiva en \\M{...}.')
  const parts = code.split(/\\ap\b/).slice(1)
  if (parts.length && !/\\begin\s*\{apartadosc?\}/.test(code)) issues.push('Los apartados deben estar dentro de un entorno apartados o apartadosc.')
  const points = parts.map((part) => part.match(/\\p\s*\{\s*([\d.,]+)\s*\}/))
  if (points.some((point) => !point || !(Number(point[1].replace(',', '.')) > 0))) issues.push('Cada apartado necesita una puntuación positiva en \\p{...}.')
  if (parts.length && total && points.every(Boolean)) {
    const sum = points.reduce((value, point) => value + Number(point[1].replace(',', '.')), 0)
    if (Math.abs(sum - Number(total[1].replace(',', '.'))) > 0.001) issues.push('La suma de los apartados debe coincidir con la puntuación total.')
  }
  if (parts.length && parts.some((part) => !/\\begin\s*\{solucion\}[\s\S]+?\\end\s*\{solucion\}/.test(part))) issues.push('Cada apartado debe incluir su propia solución desarrollada.')
  if (!parts.length && !/\\begin\s*\{solucion\}[\s\S]+?\\end\s*\{solucion\}/.test(code)) issues.push('El ejercicio necesita una solución desarrollada.')
  const ids = [...code.matchAll(/^[ \t]*%[ \t]*neope:part[ \t]+id=([A-Za-z0-9_-]+)/gm)].map((match) => match[1])
  if (new Set(ids).size !== ids.length) issues.push('Los identificadores de apartados no pueden repetirse.')
  return issues
}

export function validReferenceCriteria(criteria, totalPoints) {
  return Array.isArray(criteria) && criteria.length > 0 && criteria.length <= 30
    && criteria.every((item) => typeof item?.description === 'string' && item.description.trim() && Number(item.points) > 0)
    && Math.abs(criteria.reduce((sum, item) => sum + Number(item.points), 0) - Number(totalPoints)) < 0.001
}

export function applyReferenceCriterionPoints(generated, reference) {
  if (!Array.isArray(generated) || generated.length !== reference.length) return null
  if (reference.every((criterion) => Number(criterion.points) > 0 && Math.abs(Number(criterion.points) * 4 - Math.round(Number(criterion.points) * 4)) < 1e-8)) {
    return generated.map((criterion, index) => ({ ...criterion, points: Number(reference[index].points) }))
  }
  return allocateQuarterPoints(generated.map((criterion, index) => ({ ...criterion, points: Number(reference[index].points) })), reference.reduce((sum, criterion) => sum + Number(criterion.points), 0))
}

export function allocateQuarterPoints(criteria, totalPoints) {
  const units = Math.round(Number(totalPoints) * 4)
  if (!Array.isArray(criteria) || !criteria.length || !Number.isFinite(units) || units < criteria.length || Math.abs(units / 4 - Number(totalPoints)) > 1e-8) return null
  const weights = criteria.map((criterion) => Math.max(0, Number(criterion.points) || 0))
  const normalized = weights.some((weight) => weight > 0) ? weights : weights.map(() => 1)
  // Primero se garantiza un cuarto de punto a cada logro; el resto se
  // reparte proporcionalmente, con desempate estable por orden original.
  const remaining = units - criteria.length
  const sum = normalized.reduce((total, weight) => total + weight, 0)
  const quotas = normalized.map((weight) => remaining * weight / sum)
  const portions = quotas.map((quota) => Math.floor(quota))
  let rest = remaining - portions.reduce((total, portion) => total + portion, 0)
  const order = quotas.map((quota, index) => ({ index, fraction: quota - portions[index] })).sort((a, b) => b.fraction - a.fraction || a.index - b.index)
  for (const { index } of order) { if (rest <= 0) break; portions[index]++; rest-- }
  return criteria.map((criterion, index) => ({ ...criterion, points: (portions[index] + 1) / 4 }))
}
