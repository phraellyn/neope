export function updateExamAssessmentDate(items, documentId, programming) {
  return (Array.isArray(items) ? items : []).map((item) => {
    if (item?.type === 'group') return { ...item, children: updateExamAssessmentDate(item.children, documentId, programming) }
    if (item?.documentAssessment?.documentId !== documentId) return item
    return { ...item, programming: { ...(item.programming || {}), ...programming } }
  })
}

export function rescheduledExamData(document, date, time, session = null, location = undefined) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Introduce una fecha y una hora válidas.')
  const parsedDate = new Date(`${date}T12:00:00Z`)
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) throw new Error('Introduce una fecha válida.')
  const programming = { ...(document.programming || {}), date, time }
  if (location !== undefined) programming.location = String(location || '').trim()
  if (session) {
    Object.assign(programming, { programmingDayId: session.id, sessionKey: session.sessionKey || null, sessionType: session.sessionType || null, sessionTitle: session.title || '', sessionColor: session.color || null })
  }
  const campos = { ...(document.campos || {}) }
  if ('date' in campos) campos.date = date
  if ('fecha' in campos) campos.fecha = date
  return { programming, campos }
}
