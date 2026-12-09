export function calendarDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function calendarExamEvents(documents, groups, modules, documentDate) {
  const byGroup = new Map(groups.flatMap((group) => [group.id, ...(group.legacyIds || [])].map((id) => [id, group])))
  return documents.flatMap((document) => {
    if (document.programming?.hidden) return []
    const names = [document.plantilla?.nombre, document.plantilla?.archivo, ...(document.plantillas || []).flatMap((item) => [item.nombre, item.archivo])].filter(Boolean).join(' ')
    if (!document.assessment?.evaluable && !/examen|selectividad|prueba/i.test(names)) return []
    const groupId = document.programming?.groupId || document.assessment?.groupId || document.groupContext?.id
    const group = byGroup.get(groupId)
    const date = documentDate(document)
    if (!group || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return []
    const [year, month, day] = date.split('-').map(Number)
    const dayIndex = (new Date(year, month - 1, day, 12).getDay() + 6) % 7
    let slots = (group.horario || []).filter((slot) => Number(slot.dia) === dayIndex && !slot.tutorType && modules[Number(slot.tramo)])
      .sort((a, b) => Number(a.tramo) - Number(b.tramo))
    const subjectId = document.curriculum?.subjectId
    const subjectSlots = subjectId ? slots.filter((slot) => slot.subjectId === subjectId) : []
    if (subjectSlots.length) slots = subjectSlots
    const session = String(document.programming?.sessionKey || '').match(/^d(\d+)-m(\d+)-/)
    const chosen = slots.find((slot) => session && Number(session[1]) === dayIndex && Number(session[2]) === Number(slot.tramo)) || slots[0]
    const values = document.campos || {}
    return [{ id: `exam:${document.id}`, type: 'exam', automatic: true, documentId: document.id, date, time: chosen ? modules[Number(chosen.tramo)].start : '', moduleIndex: chosen ? Number(chosen.tramo) : null, title: values.title || values.titulo || document.assessment?.shortName || 'Examen', group: group.nombre || group.name || '', location: chosen?.aula || group.aula || '' }]
  })
}

export function calendarEventsForDate(events, date) {
  return events.filter((event) => event.date === date).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || String(a.title).localeCompare(String(b.title), 'es'))
}

export function calendarEventsForSlot(events, date, start, end) {
  return calendarEventsForDate(events, date).filter((event) => event.time && event.time >= start && event.time < end)
}

// Los eventos de hoy siguen contando hasta el cambio de día. Al terminar el
// último día lectivo se anticipa la semana natural siguiente.
export function calendarNotificationCount(events, now, isTeachingDay, endOfDay) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12)
  const dayAt = (offset) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offset, 12)
  const teachingDays = Array.from({ length: 5 }, (_, index) => dayAt(index)).filter(isTeachingDay)
  const last = teachingDays.at(-1)
  const todayKey = calendarDateKey(now)
  const lastKey = last ? calendarDateKey(last) : ''
  const currentMinutes = now.getHours() * 60 + now.getMinutes()
  const [hour, minute] = String(last ? endOfDay(last) : '').split(':').map(Number)
  const endMinutes = Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : 24 * 60
  const nextWeek = now.getDay() === 0 || now.getDay() === 6 || (lastKey && (todayKey > lastKey || (todayKey === lastKey && currentMinutes >= endMinutes)))
  const from = nextWeek ? calendarDateKey(dayAt(7)) : todayKey
  const through = calendarDateKey(dayAt(nextWeek ? 13 : 6))
  return events.filter((event) => event.date >= from && event.date <= through).length
}
