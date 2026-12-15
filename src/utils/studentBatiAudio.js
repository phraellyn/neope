import { unlockTrainingAudio } from './studentTrainingAudio.js'

// Cada paso dura 160 ms, igual que el desfase entre los cuatro bailarines.
const chimes = {
  perfect: [[0, 523.25], [.1, 659.25], [.2, 783.99]],
  encourage: [[0, 440], [.15, 523.25]],
  streak: [[0, 392], [.08, 523.25], [.16, 659.25], [.32, 880]],
  concept: [
    [0, 523.25], [1, 659.25], [2, 783.99], [3, 1046.5],
    [7, 659.25], [8, 783.99], [9, 880], [10, 783.99],
    [15, 523.25], [16, 659.25], [17, 783.99], [18, 880],
    [25, 392], [26, 523.25], [27, 783.99], [27, 1046.5],
  ].map(([step, frequency]) => [step * .16, frequency]),
}

export async function playBatiChime(type, enabled = () => true, signal) {
  try {
    if (!enabled() || signal?.aborted) return
    const audio = unlockTrainingAudio()
    if (!audio) return
    if (audio.state !== 'running') await Promise.race([audio.resume(), new Promise((resolve) => setTimeout(resolve, 500))])
    if (audio.state !== 'running' || !enabled() || signal?.aborted) return
    const output = audio.createGain()
    output.connect(audio.destination)
    signal?.addEventListener('abort', () => output.disconnect(), { once: true })
    const start = audio.currentTime + 0.02
    chimes[type].forEach(([offset, frequency]) => {
      const at = start + offset
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.type = 'sine'; oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(0.035, at + 0.025)
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.22)
      oscillator.connect(gain); gain.connect(output)
      oscillator.start(at); oscillator.stop(at + 0.23)
    })
  } catch { /* La reacción visual no depende del sonido. */ }
}
