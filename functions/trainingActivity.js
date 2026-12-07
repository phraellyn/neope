// Cuenta únicamente periodos con la ventana de entrenamiento visible. El
// límite evita sumar horas si se cierra el navegador sin avisar al servidor.
export const TRAINING_ACTIVITY_INTERVAL_MS = 30_000
export const TRAINING_ACTIVITY_MAX_GAP_MS = 45_000

export function updateTrainingActivity(activity, action, now) {
  const old = activity && typeof activity === 'object' ? activity : {}
  let elapsedMs = Math.max(0, Number(old.elapsedMs) || 0)
  if (old.visible && Number.isFinite(Number(old.pulseAt)) && Number(old.pulseAt) > 0) {
    elapsedMs += Math.min(TRAINING_ACTIVITY_MAX_GAP_MS, Math.max(0, now - Number(old.pulseAt)))
  }
  return { elapsedMs, pulseAt: now, visible: action !== 'activity-stop', measured: true }
}

export function trainingActivityElapsed(activity, now) {
  if (!activity?.measured) return null
  return updateTrainingActivity(activity, 'activity-stop', now).elapsedMs
}
