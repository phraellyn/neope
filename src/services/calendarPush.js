import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from './firebase'

const deviceKey = 'neope-calendar-push-device'

export function calendarPushSupported() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function deviceId() {
  let id = localStorage.getItem(deviceKey)
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(deviceKey, id) }
  return id
}

function keyBytes(key) {
  const raw = atob((key + '='.repeat((4 - key.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (character) => character.charCodeAt(0))
}

export async function calendarPushStatus(teacherId) {
  if (!teacherId || !calendarPushSupported()) return false
  const id = localStorage.getItem(deviceKey)
  if (!id || Notification.permission !== 'granted') return false
  const registration = await navigator.serviceWorker.getRegistration('/calendar-push-sw.js')
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return false
  const stored = await getDoc(doc(db, 'teachers', teacherId, 'calendarPushSubscriptions', id))
  return stored.exists() && stored.data()?.subscription?.endpoint === subscription.endpoint
}

export async function enableCalendarPush(teacherId) {
  if (!calendarPushSupported()) throw new Error('Este navegador no permite notificaciones web. En iPhone o iPad, añade Neope a la pantalla de inicio y ábrela desde allí.')
  // El navegador exige pedir permiso directamente tras una acción del usuario.
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('No se ha concedido permiso para mostrar notificaciones en este dispositivo.')
  const { data } = await httpsCallable(functions, 'getCalendarPushPublicKey')({})
  if (!data?.publicKey) throw new Error('Las notificaciones todavía no están configuradas en el servidor.')
  await navigator.serviceWorker.register('/calendar-push-sw.js', { scope: '/' })
  const registration = await navigator.serviceWorker.ready
  let subscription = await registration.pushManager.getSubscription()
  const key = keyBytes(data.publicKey)
  if (subscription && subscription.options.applicationServerKey) {
    const existing = new Uint8Array(subscription.options.applicationServerKey)
    if (existing.length !== key.length || existing.some((value, index) => value !== key[index])) { await subscription.unsubscribe(); subscription = null }
  }
  subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  await setDoc(doc(db, 'teachers', teacherId, 'calendarPushSubscriptions', deviceId()), { subscription: subscription.toJSON(), updatedAt: new Date().toISOString() }, { merge: true })
}

export async function disableCalendarPush(teacherId) {
  const id = localStorage.getItem(deviceKey)
  if (teacherId && id) await deleteDoc(doc(db, 'teachers', teacherId, 'calendarPushSubscriptions', id))
  const registration = await navigator.serviceWorker.getRegistration('/calendar-push-sw.js')
  const subscription = await registration?.pushManager.getSubscription()
  if (subscription) await subscription.unsubscribe()
}
