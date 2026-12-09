export function nextMadridDate(now) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  const date = new Date(Date.UTC(Number(value.year), Number(value.month) - 1, Number(value.day) + 1))
  return date.toISOString().slice(0, 10)
}

export function calendarDocumentDate(document) {
  if (document.programming?.hidden) return ''
  const raw = String(document.programming?.date || document.campos?.date || document.campos?.fecha || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const match = raw.match(/^(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/)
  return match ? `${match[3].length === 2 ? `20${match[3]}` : match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : ''
}

export function countCalendarEvents(date, manualEvents, documents, groups) {
  const groupIds = new Set(groups.flatMap((group) => [group.id, ...(group.legacyIds || [])]))
  const manual = manualEvents.filter((event) => event.date === date).length
  const exams = documents.filter((document) => {
    const names = [document.plantilla?.nombre, document.plantilla?.archivo, ...(document.plantillas || []).flatMap((item) => [item.nombre, item.archivo])].filter(Boolean).join(' ')
    const groupId = document.programming?.groupId || document.assessment?.groupId || document.groupContext?.id
    return (document.assessment?.evaluable || /examen|selectividad|prueba/i.test(names)) && groupIds.has(groupId) && calendarDocumentDate(document) === date
  }).length
  return manual + exams
}

export function allowedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint)
    const host = url.hostname.toLowerCase()
    return url.protocol === 'https:' && !url.username && !url.password && (host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com'))
  } catch { return false }
}
