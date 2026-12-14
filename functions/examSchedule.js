export const DEFAULT_SCHEDULE_TIME_POINTS = Object.freeze(['08:15', '09:10', '10:05', '11:00', '11:20', '12:15', '13:10', '14:05', '15:00'])

export function examScheduleDetails(document, group, modules, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return { time: '', location: '', moduleIndex: null }
  const [year, month, day] = date.split('-').map(Number)
  const dayIndex = (new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay() + 6) % 7
  const schedule = Array.isArray(group?.horario) ? group.horario : (Array.isArray(group?.schedule) ? group.schedule : [])
  let slots = schedule.filter((slot) => Number(slot.dia) === dayIndex && !slot.tutorType && modules[Number(slot.tramo)])
    .sort((a, b) => Number(a.tramo) - Number(b.tramo))
  const subjectId = document.curriculum?.subjectId
  const subjectSlots = subjectId ? slots.filter((slot) => slot.subjectId === subjectId) : []
  if (subjectSlots.length) slots = subjectSlots
  const session = String(document.programming?.sessionKey || '').match(/^d(\d+)-m(\d+)-/)
  const chosen = slots.find((slot) => session && Number(session[1]) === dayIndex && Number(session[2]) === Number(slot.tramo)) || slots[0]
  const savedTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(document.programming?.time || '') ? document.programming.time : ''
  const location = Object.hasOwn(document.programming || {}, 'location')
    ? String(document.programming.location || '').trim()
    : String(chosen?.aula || group?.aula || group?.classroom || '').trim()
  return { time: savedTime || (chosen ? modules[Number(chosen.tramo)].start : ''), location, moduleIndex: chosen ? Number(chosen.tramo) : null }
}
