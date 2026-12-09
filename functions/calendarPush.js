import { defineSecret } from 'firebase-functions/params'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { getFirestore } from 'firebase-admin/firestore'
import * as webpush from 'web-push'
import { allowedPushEndpoint, countCalendarEvents, nextMadridDate } from './calendarPushLogic.js'

const vapidSecret = defineSecret('CALENDAR_PUSH_VAPID')
const options = { region: 'europe-west1', secrets: [vapidSecret] }

export const getCalendarPushPublicKey = onCall(options, (request) => {
  if (!request.auth || request.auth.token.role !== 'teacher') throw new HttpsError('permission-denied', 'Es necesaria una cuenta de profesor.')
  try { return { publicKey: JSON.parse(vapidSecret.value()).publicKey } }
  catch { throw new HttpsError('failed-precondition', 'Las notificaciones todavía no están configuradas.') }
})

export const sendCalendarReminders = onSchedule({ ...options, schedule: '0 18 * * *', timeZone: 'Europe/Madrid', timeoutSeconds: 540, memory: '512MiB', retryCount: 2 }, async () => {
  const db = getFirestore()
  const keys = JSON.parse(vapidSecret.value())
  webpush.setVapidDetails('https://neope.web.app', keys.publicKey, keys.privateKey)
  const date = nextMadridDate(new Date())
  const subscriptions = await db.collectionGroup('calendarPushSubscriptions').get()
  if (subscriptions.empty) return
  const documentsSnapshot = await db.collection('documentos').get()
  const documents = documentsSnapshot.docs.map((item) => item.data())
  const byTeacher = new Map()
  for (const subscription of subscriptions.docs) {
    const teacher = subscription.ref.parent.parent
    if (!teacher || teacher.parent.path !== 'teachers') continue
    if (!byTeacher.has(teacher.id)) byTeacher.set(teacher.id, { teacher, subscriptions: [] })
    byTeacher.get(teacher.id).subscriptions.push(subscription)
  }
  let errors = 0
  for (const { teacher, subscriptions: devices } of byTeacher.values()) {
    const [events, groups] = await Promise.all([
      teacher.collection('calendarEvents').where('date', '==', date).get(),
      db.collection('grupos').where('teacherId', '==', teacher.id).get(),
    ])
    const count = countCalendarEvents(date, events.docs.map((item) => item.data()), documents, groups.docs.map((item) => ({ ...item.data(), id: item.id })))
    if (!count) continue
    for (const device of devices) {
      const data = device.data()
      if (data.lastSentDate === date || !allowedPushEndpoint(data.subscription?.endpoint)) continue
      try {
        const body = count === 1 ? 'Mañana tienes un evento en el calendario.' : `Mañana tienes ${count} eventos en el calendario.`
        await webpush.sendNotification(data.subscription, JSON.stringify({ body, tag: `calendar-${date}` }), { TTL: 12 * 60 * 60 })
        await device.ref.update({ lastSentDate: date })
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) await device.ref.delete()
        else { errors += 1; console.error('No se pudo enviar un aviso de calendario', error.statusCode || error.message) }
      }
    }
  }
  if (errors) throw new Error(`No se pudieron entregar ${errors} avisos de calendario.`)
})
