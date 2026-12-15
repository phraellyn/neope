import assert from 'node:assert/strict'

const starts = []
const stops = []
let contexts = 0
let disconnected = 0
class FakeAudioContext {
  constructor() { contexts++; this.state = 'suspended'; this.currentTime = 10; this.destination = {} }
  async resume() { this.state = 'running' }
  createOscillator() { return { frequency: {}, connect() {}, start(at) { starts.push(at) }, stop(at) { stops.push(at) } } }
  createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() { disconnected++ } } }
}
globalThis.window = { AudioContext: FakeAudioContext }
try {
  const { unlockTrainingAudio, playTrainingAlert } = await import('../src/utils/studentTrainingAudio.js')
  unlockTrainingAudio()
  await playTrainingAlert()
  assert.equal(contexts, 1, 'Se reutiliza el contexto desbloqueado')
  assert.equal(starts.length, 2, 'El aviso contiene dos sonidos')
  assert.ok(starts[1] > stops[0], 'Los sonidos quedan separados')
  await playTrainingAlert(() => false)
  assert.equal(starts.length, 2, 'Al silenciar no se programan sonidos')
  const { playBatiChime } = await import('../src/utils/studentBatiAudio.js')
  await playBatiChime('perfect')
  assert.equal(starts.length, 5, 'La celebración añade tres notas suaves')
  await playBatiChime('encourage', () => false)
  assert.equal(starts.length, 5, 'Los sonidos de los Batis respetan el silencio')
  await playBatiChime('encourage')
  assert.equal(starts.length, 7, 'El ánimo utiliza dos notas suaves')
  const controller = new AbortController()
  await playBatiChime('concept', () => true, controller.signal)
  assert.ok(starts.at(-1) - starts[7] > 4, 'La melodía acompaña hasta el salto final')
  assert.ok(stops.at(-1) - starts[7] < 5.5, 'El sonido termina antes del cierre')
  controller.abort()
  assert.equal(disconnected, 1, 'Cerrar el baile corta el sonido')
} finally { delete globalThis.window }
console.log('Aviso acústico: dos tonos suaves y silencio verificados.')
