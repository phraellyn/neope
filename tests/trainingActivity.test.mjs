import assert from 'node:assert/strict'
import { trainingActivityElapsed, updateTrainingActivity } from '../functions/trainingActivity.js'

let activity = updateTrainingActivity(null, 'activity-start', 100000)
activity = updateTrainingActivity(activity, 'activity-pulse', 130000)
assert.equal(activity.elapsedMs, 30000)
activity = updateTrainingActivity(activity, 'activity-stop', 140000)
assert.equal(activity.elapsedMs, 40000)
activity = updateTrainingActivity(activity, 'activity-start', 240000)
assert.equal(activity.elapsedMs, 40000, 'No cuenta el tiempo oculto')
assert.equal(trainingActivityElapsed(activity, 400000), 85000, 'Un cierre inesperado se limita a 45 segundos')
assert.equal(trainingActivityElapsed(null, 400000), null, 'Los intentos antiguos conservan el tiempo desconocido')
console.log('Tiempo visible y límite de desconexión verificados.')
