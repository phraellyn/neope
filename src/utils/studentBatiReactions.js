// Solo se celebran transiciones nuevas, no una barra que ya estaba completa.
export function chooseBatiReaction({ score, beforeProgress = {}, afterProgress = {}, nodes = [], beforeHistory = [], afterHistory = [] }) {
  const maximum = Number(score?.maximum)
  const obtained = Number(score?.obtained)
  if (!Number.isFinite(maximum) || maximum <= 0 || !Number.isFinite(obtained)) return null
  const parents = new Set(nodes.map((node) => node.parentId).filter(Boolean))
  const completed = nodes.find((node) => !parents.has(node.id)
    && Number(beforeProgress[node.id]?.percentage || 0) < 99.999
    && Number(afterProgress[node.id]?.percentage || 0) >= 99.999)
  if (completed) return { type: 'concept', title: '¡Contenido completado!', detail: completed.title || 'Has completado un contenido.' }
  const newAttempt = afterHistory.length > beforeHistory.length
  if (newAttempt) {
    let streak = 0
    for (const attempt of afterHistory) {
      const max = Number(attempt.maximum)
      if (!(max > 0) || Number(attempt.obtained) / max < 0.8) break
      streak += 1
    }
    if (streak >= 3 && (streak === 3 || streak === 5 || streak % 5 === 0)) return { type: 'streak', title: '¡Vaya racha!', detail: `${streak} ejercicios seguidos con buen resultado.` }
  }
  if (obtained >= maximum - 0.000001) return { type: 'perfect', title: '¡Puntuación completa!', detail: 'Buen trabajo, lo has conseguido.' }
  if (obtained / maximum < 0.5) return { type: 'encourage', title: '¡Seguimos!', detail: 'Cada intento te ayuda a avanzar.' }
  return null
}
