<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { httpsCallable } from 'firebase/functions'
import { useDisplay } from 'vuetify'
import { functions } from '../services/firebase'
import { conceptAncestors, terminalConceptsForSelection, toggleTerminalConceptSelection } from '../../functions/studentTrainingLogic'
import MathConceptMap from './MathConceptMap.vue'
import DocumentPdfPreview from './DocumentPdfPreview.vue'
import StudentTrainingTimer from './StudentTrainingTimer.vue'
import StudentBatiReaction from './StudentBatiReaction.vue'
import MathText from './MathText.vue'
import { unlockTrainingAudio } from '../utils/studentTrainingAudio'
import { playBatiChime } from '../utils/studentBatiAudio'
import { chooseBatiReaction } from '../utils/studentBatiReactions'
import { calculateConceptProgress } from '../utils/conceptProgressLabel'

const props = defineProps({ group: { type: Object, required: true }, active: { type: String, default: 'training' } })
const emit = defineEmits(['assessment-change', 'open-training'])
const display = useDisplay()
const assessmentWidth = computed(() => Math.min(400, Math.floor(display.width.value * 0.88)))
const nodes = ref([])
const selected = ref([])
const progress = ref({})
const batiReaction = ref(null)
let batiTimer = null
let batiAudio
let batiSequence = 0
const alternateBati = new Set()
function closeBati() {
  clearTimeout(batiTimer)
  batiAudio?.abort()
  batiReaction.value = null
}
function showBati(reaction) {
  if (!reaction) return
  closeBati()
  const alternate = alternateBati.has(reaction.type)
  batiReaction.value = { ...reaction, alternate, key: ++batiSequence }
  if (alternate) alternateBati.delete(reaction.type)
  else alternateBati.add(reaction.type)
  batiAudio = new AbortController()
  void playBatiChime(reaction.type, () => true, batiAudio.signal)
  batiTimer = setTimeout(closeBati, 5500)
}
watch(() => props.active, (tab) => { if (tab !== 'training') closeBati() })
const session = ref(null)
const pdfUrl = ref('')
const selectedCriteria = ref([])
const assessmentOpen = ref(false)
const busy = ref(false)
const error = ref('')
const exhausted = ref(false)
const history = ref([])
const historyResetTarget = ref(null)
const expandedHistoryId = ref('')
const historyPdfUrl = ref('')
const historyPdfLoading = ref(false)
const historyPdfError = ref('')
let historyPdfRequest = 0
const showHistory = computed(() => props.active === 'history')
const visibleHistory = computed(() => expandedHistoryId.value ? history.value.filter((item) => item.id === expandedHistoryId.value) : history.value)
const skippedKeys = new Set()
let activityTarget = null
let activityQueue = Promise.resolve()
let activityInterval = null
function sendActivity(target, action) {
  if (!target) return
  activityQueue = activityQueue.catch(() => {}).then(() => httpsCallable(functions, 'updateStudentTraining', { timeout: 20000 })({ groupId: target.groupId, sessionId: target.sessionId, action })).catch(() => {})
}
function syncActivity() {
  if (typeof document === 'undefined') return
  const next = document.visibilityState === 'visible' && props.active === 'training' && session.value?.id
    ? { groupId: props.group.id, sessionId: session.value.id } : null
  if (activityTarget?.groupId === next?.groupId && activityTarget?.sessionId === next?.sessionId) return
  sendActivity(activityTarget, 'activity-stop')
  activityTarget = next
  sendActivity(activityTarget, 'activity-start')
}
watch([() => session.value?.id, () => props.group.id, () => props.active], syncActivity)
onMounted(() => {
  document.addEventListener('visibilitychange', syncActivity)
  activityInterval = window.setInterval(() => sendActivity(activityTarget, 'activity-pulse'), 30_000)
  syncActivity()
})
let requestNumber = 0
let pendingAlert = false
const displayedSelection = computed(() => {
  const chosen = new Set(selected.value)
  const counts = new Map(nodes.value.map((node) => [node.id, { total: 0, selected: 0 }]))
  const leaves = terminalConceptsForSelection(nodes.value.map((node) => node.id), nodes.value)
  for (const leaf of leaves) {
    for (const id of [leaf, ...conceptAncestors(leaf, nodes.value)]) {
      const count = counts.get(id)
      if (!count) continue
      count.total += 1
      if (chosen.has(leaf)) count.selected += 1
    }
  }
  return nodes.value.filter((node) => {
    const count = counts.get(node.id)
    return count.total > 0 && count.total === count.selected
  }).map((node) => node.id)
})
const assessmentScore = computed(() => {
  const chosen = new Set(selectedCriteria.value)
  return (session.value?.segments || []).reduce((total, segment) => {
    total.maximum += Number(segment.maximum) || 0
    for (const criterion of segment.criteria || []) {
      if (chosen.has(`${segment.id}:${criterion.id}`)) total.obtained += Number(criterion.points) || 0
    }
    return total
  }, { obtained: 0, maximum: 0 })
})
const scoreFormatter = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 })
const callable = async (name, data) => (await httpsCallable(functions, name, { timeout: 130000 })({ groupId: props.group.id, ...data })).data
function clearPdf() { if (pdfUrl.value) URL.revokeObjectURL(pdfUrl.value); pdfUrl.value = '' }
function closeHistoryPdf() {
  historyPdfRequest += 1
  if (historyPdfUrl.value) URL.revokeObjectURL(historyPdfUrl.value)
  historyPdfUrl.value = ''; historyPdfError.value = ''; historyPdfLoading.value = false; expandedHistoryId.value = ''
}
async function openHistoryPdf(item) {
  if (expandedHistoryId.value === item.id) { closeHistoryPdf(); return }
  closeHistoryPdf()
  expandedHistoryId.value = item.id
  const request = ++historyPdfRequest
  historyPdfLoading.value = true
  try {
    const response = await callable('getStudentTrainingPdf', { attemptId: item.id, kind: 'statement' })
    if (request !== historyPdfRequest) return
    const bytes = Uint8Array.from(atob(response.data), (character) => character.charCodeAt(0))
    historyPdfUrl.value = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  } catch (cause) { if (request === historyPdfRequest) historyPdfError.value = cause.message || 'No se ha podido cargar el enunciado.' }
  finally { if (request === historyPdfRequest) historyPdfLoading.value = false }
}
function toggleCriterion(id) { selectedCriteria.value = selectedCriteria.value.includes(id) ? selectedCriteria.value.filter((value) => value !== id) : [...selectedCriteria.value, id] }
function toggleAssessment() { if (session.value?.status === 'review') assessmentOpen.value = !assessmentOpen.value }
function closeAssessment() { assessmentOpen.value = false }
function selectExamConcepts(ids) {
  if (session.value) return 'active'
  if (busy.value || !nodes.value.length) return 'loading'
  const requested = [...new Set(Array.isArray(ids) ? ids : [])].filter((id) => nodes.value.some((node) => node.id === id))
  const specific = requested.filter((id) => !requested.some((other) => other !== id && conceptAncestors(other, nodes.value).includes(id)))
  const leaves = terminalConceptsForSelection(specific, nodes.value)
  if (!leaves.length) return 'empty'
  selected.value = leaves
  exhausted.value = false
  error.value = ''
  return 'ok'
}
defineExpose({ toggleAssessment, closeAssessment, selectExamConcepts })
watch([() => session.value?.status, assessmentOpen], ([status, open]) => emit('assessment-change', { available: status === 'review', open: status === 'review' && open }), { immediate: true })
function finishBusy() {
  busy.value = false
  if (pendingAlert && session.value?.status === 'active') { pendingAlert = false; void action('alerted') }
}
function toggleConcept(id) {
  if (!nodes.value.some((node) => node.id === id)) return
  selected.value = toggleTerminalConceptSelection(selected.value, id, nodes.value)
  exhausted.value = false
}
async function loadPdf(kind) {
  const id = session.value?.id
  const response = await callable('getStudentTrainingPdf', { sessionId: id, kind })
  if (session.value?.id !== id) return
  const binary = atob(response.data)
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  clearPdf(); pdfUrl.value = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
}
async function load() {
  const request = ++requestNumber
  pendingAlert = false
  selected.value = []; selectedCriteria.value = []; session.value = null; assessmentOpen.value = false; clearPdf(); closeHistoryPdf(); error.value = ''; exhausted.value = false; busy.value = true
  try {
    const result = await callable('loadStudentTraining', {})
    if (request !== requestNumber) return
    nodes.value = result.nodes; progress.value = calculateConceptProgress(result.nodes, result.progress || {}); history.value = result.history || []; session.value = result.session
    if (session.value) { selected.value = terminalConceptsForSelection(session.value.selectedConceptIds || [], nodes.value); selectedCriteria.value = session.value.criteriaIds || []; await loadPdf(session.value.status === 'review' ? 'solved' : 'statement'); if (session.value?.status === 'review') assessmentOpen.value = true }
  } catch (cause) { if (request === requestNumber) { error.value = cause.message || 'No se ha podido cargar el entrenamiento.'; if (session.value?.status === 'active' && cause.code?.endsWith('not-found')) setTimeout(skipBrokenPdf, 0) } }
  finally { if (request === requestNumber) finishBusy() }
}
async function start(repeat = false) {
  if (busy.value || !selected.value.length) return
  unlockTrainingAudio()
  busy.value = true; error.value = ''
  try { session.value = await callable('startStudentTraining', { selectedConceptIds: selected.value, repeat, excludeKeys: [...skippedKeys] }); exhausted.value = false; await loadPdf('statement') }
  catch (cause) { error.value = cause.message || 'No se ha podido proponer un ejercicio.'; exhausted.value = cause.code?.endsWith('not-found'); if (session.value?.status === 'active' && cause.code?.endsWith('not-found')) setTimeout(skipBrokenPdf, 0) }
  finally { finishBusy() }
}
async function skipBrokenPdf() {
  if (busy.value || session.value?.status !== 'active') return
  const key = session.value.key
  if (!key || skippedKeys.size >= 50) { error.value = 'No se ha podido mostrar el ejercicio. Puedes abandonarlo y elegir otro.'; return }
  skippedKeys.add(key)
  busy.value = true; error.value = ''; clearPdf()
  let proposed = false
  try {
    await callable('updateStudentTraining', { sessionId: session.value.id, action: 'abandon' })
    session.value = null
    session.value = await callable('startStudentTraining', { selectedConceptIds: selected.value, excludeKeys: [...skippedKeys] })
    proposed = true
    await loadPdf('statement')
  } catch (cause) { error.value = cause.message || 'No se ha podido proponer otro ejercicio.'; exhausted.value = cause.code?.endsWith('not-found'); if (proposed && session.value?.status === 'active' && exhausted.value) setTimeout(skipBrokenPdf, 0) }
  finally { finishBusy() }
}
async function historyAction(item, operation) {
  if (busy.value) return
  if (operation === 'redo') unlockTrainingAudio()
  busy.value = true; error.value = ''
  try {
    const result = await callable('updateStudentTraining', { action: `history-${operation}`, attemptId: item.id })
    if (operation === 'reset') {
      const data = await callable('loadStudentTraining', {})
      history.value = data.history || []; progress.value = calculateConceptProgress(data.nodes, data.progress || {}); closeHistoryPdf()
    } else {
      closeHistoryPdf()
      session.value = result.session; selected.value = terminalConceptsForSelection(session.value.selectedConceptIds || [], nodes.value); selectedCriteria.value = session.value.criteriaIds || []
      emit('open-training')
      await loadPdf(session.value.status === 'review' ? 'solved' : 'statement')
      assessmentOpen.value = session.value.status === 'review'
    }
  } catch (cause) { error.value = cause.message || 'No se ha podido abrir el intento.' }
  finally { finishBusy() }
}
async function retryPdf() {
  if (busy.value || !session.value) return
  busy.value = true; error.value = ''
  try { await loadPdf(session.value.status === 'review' ? 'solved' : 'statement') }
  catch (cause) { error.value = cause.message || 'No se ha podido cargar el PDF.' }
  finally { finishBusy() }
}
async function action(name) {
  if (busy.value || !session.value) { if (name === 'alerted') pendingAlert = true; return }
  const completedScore = name === 'complete' ? { ...assessmentScore.value } : null
  const progressBefore = name === 'complete' ? progress.value : null
  const historyBefore = name === 'complete' ? [...history.value] : null
  if (name === 'complete') unlockTrainingAudio()
  busy.value = true; error.value = ''
  try {
    const result = await callable('updateStudentTraining', { sessionId: session.value.id, action: name, criteriaIds: selectedCriteria.value })
    session.value = result.session
    if (name === 'reset' || name === 'reveal' || name === 'abandon' || name === 'complete') pendingAlert = false
    if (name === 'reveal') { assessmentOpen.value = true; await loadPdf('solved') }
    if (name === 'complete' || name === 'abandon') {
      assessmentOpen.value = false; clearPdf(); selectedCriteria.value = []
      const data = await callable('loadStudentTraining', {})
      progress.value = calculateConceptProgress(data.nodes, data.progress || {}); history.value = data.history || []
      if (name === 'complete') showBati(chooseBatiReaction({ score: completedScore, beforeProgress: progressBefore, afterProgress: progress.value, nodes: data.nodes, beforeHistory: historyBefore, afterHistory: history.value }))
    }
  } catch (cause) {
    error.value = cause.message || 'No se ha podido actualizar el intento.'
    if (name === 'alerted') { pendingAlert = true; busy.value = false; return }
  }
  finally { if (busy.value) finishBusy() }
}
watch(() => props.group.id, load, { immediate: true })
onBeforeUnmount(() => { closeBati(); document.removeEventListener('visibilitychange', syncActivity); window.clearInterval(activityInterval); sendActivity(activityTarget, 'activity-stop'); activityTarget = null; requestNumber += 1; session.value = null; clearPdf(); closeHistoryPdf(); emit('assessment-change', { available: false, open: false }) })
</script>

<template>
  <section class="student-training">
    <StudentBatiReaction v-if="batiReaction && active === 'training'" :key="batiReaction.key" :reaction="batiReaction" @close="closeBati" />
    <v-alert v-if="error" type="error" variant="tonal" closable @click:close="error = ''">{{ error }}</v-alert>
    <v-progress-linear v-if="busy" indeterminate color="primary" />
    <v-dialog :model-value="Boolean(historyResetTarget)" max-width="420" @update:model-value="!$event && (historyResetTarget = null)">
      <v-card><v-card-title>¿Borrar la puntuación?</v-card-title><v-card-text>Se borrarán todas las puntuaciones de este ejercicio y volverá a estar disponible como si no lo hubieras hecho.</v-card-text><v-card-actions><v-spacer /><v-btn variant="text" @click="historyResetTarget = null">Cancelar</v-btn><v-btn color="error" variant="tonal" @click="historyAction(historyResetTarget, 'reset'); historyResetTarget = null">Borrar</v-btn></v-card-actions></v-card>
    </v-dialog>
    <template v-if="showHistory">
      <div class="history-list" :class="{ 'history-list--expanded': expandedHistoryId }">
        <p v-if="!history.length && !busy">Todavía no has completado ejercicios.</p>
        <article v-for="item in visibleHistory" :key="item.id" class="history-card" :class="{ 'history-card--expanded': expandedHistoryId === item.id }" @click="!expandedHistoryId && openHistoryPdf(item)">
          <button type="button" class="history-header" :aria-expanded="expandedHistoryId === item.id" :aria-label="expandedHistoryId === item.id ? 'Cerrar enunciado' : 'Abrir enunciado'" @click.stop="openHistoryPdf(item)">
            <small>{{ item.completedAt ? new Date(item.completedAt).toLocaleString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '' }}</small>
            <strong>{{ scoreFormatter.format(item.obtained) }} / {{ scoreFormatter.format(item.maximum) }}</strong>
          </button>
          <div v-if="expandedHistoryId === item.id" class="history-preview">
            <v-progress-linear v-if="historyPdfLoading" indeterminate color="primary" />
            <p v-else-if="historyPdfError" class="history-preview-error">{{ historyPdfError }}</p>
            <DocumentPdfPreview v-else-if="historyPdfUrl" :key="historyPdfUrl" :src="historyPdfUrl" :interactive-zoom="true" class="history-pdf" />
          </div>
          <div class="history-actions" @click.stop>
            <v-btn icon="mdi-delete-outline" size="small" variant="text" :disabled="busy" aria-label="Borrar puntuación" title="Borrar puntuación" @click="historyResetTarget = item" />
            <v-btn icon="mdi-pencil-outline" size="small" variant="text" :disabled="busy" aria-label="Reevaluar" title="Reevaluar" @click="historyAction(item, 'reevaluate')" />
            <v-btn icon="mdi-replay" size="small" variant="text" :disabled="busy" aria-label="Volver a hacer" title="Volver a hacer" @click="historyAction(item, 'redo')" />
          </div>
        </article>
      </div>
    </template>
    <template v-else-if="!session">
      <p>Elige los contenidos que quieras practicar.</p>
      <MathConceptMap v-if="nodes.length" class="training-map" :nodes="nodes" :active-subject-id="group.subjectId" :subject-node-ids="nodes.map(node => node.id)" selection-mode :selected-node-ids="displayedSelection" :concept-progress="progress" :show-curriculum="false" :show-hint="false" @select-concept="toggleConcept" />
      <p v-else-if="!busy">Esta asignatura todavía no tiene contenidos disponibles.</p>
      <div class="training-buttons"><v-btn color="primary" :disabled="busy || !selected.length" @click="start()">Proponer ejercicio</v-btn><v-btn v-if="exhausted" variant="tonal" :disabled="busy" @click="start(true)">Repetir un ejercicio</v-btn></div>
    </template>
    <template v-else>
      <div v-if="session.status === 'active'" class="training-toolbar"><StudentTrainingTimer :model-value="session.timer" :duration-minutes="session.durationMinutes" :disabled="busy" @action="action" /><v-spacer /><v-btn color="primary" variant="tonal" size="small" :disabled="busy" @click="action('reveal')">Mostrar solución</v-btn><v-btn icon="mdi-close" variant="text" size="small" :disabled="busy" aria-label="Abandonar ejercicio" title="Abandonar ejercicio" @click="action('abandon')" /></div>
      <DocumentPdfPreview v-if="pdfUrl" :key="pdfUrl" :src="pdfUrl" :report-error="session.status !== 'active'" class="training-pdf" @render-error="skipBrokenPdf" />
      <v-btn v-else-if="!busy" variant="tonal" @click="retryPdf">Reintentar PDF</v-btn>
      <v-navigation-drawer v-if="active === 'training' && session.status === 'review'" v-model="assessmentOpen" location="right" temporary :scrim="false" :width="assessmentWidth" disable-resize-watcher class="training-assessment" aria-label="Matriz de autoevaluación">
        <div class="assessment-content">
        <header class="assessment-heading"><div><h2>Autoevaluación</h2><p>Marca los logros que has conseguido.</p><p v-if="session.legacyAssessment">Este intento antiguo no conserva los logros marcados. Vuelve a seleccionarlos para actualizar la nota.</p><p class="assessment-total" aria-live="polite">Puntuación: <strong>{{ scoreFormatter.format(assessmentScore.obtained) }} / {{ scoreFormatter.format(assessmentScore.maximum) }}</strong></p></div><v-btn icon="mdi-close" variant="text" size="small" aria-label="Cerrar autoevaluación" @click="assessmentOpen = false" /></header>
        <div class="assessment-scroll"><article v-for="(segment, index) in session.segments" :key="segment.id" class="assessment-segment"><h3>{{ session.segments.length === 1 && segment.id === 'exercise' ? 'Ejercicio' : `Apartado ${String.fromCharCode(97 + index)}` }}</h3><div class="assessment-criteria"><button v-for="criterion in segment.criteria" :key="criterion.id" type="button" :class="{ selected: selectedCriteria.includes(`${segment.id}:${criterion.id}`) }" :aria-pressed="selectedCriteria.includes(`${segment.id}:${criterion.id}`)" @click="toggleCriterion(`${segment.id}:${criterion.id}`)"><MathText :text="criterion.description" /><b>{{ criterion.points }} pt</b></button></div></article></div>
        <footer class="assessment-footer"><v-btn variant="text" @click="assessmentOpen = false">Ver solución completa</v-btn><v-btn color="primary" :disabled="busy" @click="action('complete')">Guardar autoevaluación</v-btn></footer>
        </div>
      </v-navigation-drawer>
    </template>
  </section>
</template>

<style scoped>
.history-list { overflow-y: auto; display: grid; align-content: start; gap: 10px; min-height: 0; padding: 3px; }.history-list--expanded { flex: 1 1 0; display: flex; overflow: hidden; }.history-card { display: flex; flex-direction: column; background: white; border-radius: 5px; box-shadow: 0 2px 8px #1d375419; color: #315f94; cursor: pointer; }.history-card--expanded { flex: 1; min-height: 0; cursor: default; }.history-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; padding: 9px 12px; text-align: left; }.history-header small { color: #71839a; font-size: .8rem; }.history-header strong { font-size: 1.08rem; }.history-actions { display: flex; justify-content: flex-end; gap: 2px; padding: 1px 6px; border-top: 1px solid #e1e8f0; }.history-preview { display: flex; flex: 1 1 0; min-height: 0; background: #edf2f7; }.history-pdf { flex: 1 1 auto; min-height: 0; }.history-preview-error { padding: 12px; color: #a52535; }
.assessment-heading .assessment-total { margin-top: 4px; color: #315f96; font-size: .9rem; }
.assessment-total strong { font-weight: 700; }
.student-training { display: flex; flex-direction: column; gap: 10px; min-width: 0; min-height: 0; }.student-training .training-map { height: 0; flex: 1 1 0; min-height: 220px; }.training-buttons,.training-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }.student-training .training-pdf { height: 0; flex: 1 1 0; min-height: 220px; }.student-training p { margin: 0; }
.training-assessment { background: #f3f6fa; }.training-assessment :deep(.v-navigation-drawer__content) { overflow: hidden; }.assessment-content { display: grid; height: 100%; min-height: 0; grid-template-rows: auto minmax(0, 1fr) auto; }.assessment-heading,.assessment-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; background: #fff; }.assessment-heading h2 { font-size: 1rem; color: #315f96; }.assessment-heading p { font-size: .8rem; color: #71839a; }.assessment-scroll { overflow: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }.assessment-segment { background: #fff; border-bottom: 5px solid #dce5ef; }.assessment-segment h3 { padding: 7px 12px; font-size: .8rem; color: #385d86; background: #f8fafc; }.assessment-criteria { display: grid; align-content: start; gap: 6px; padding: 8px; }.assessment-criteria button { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 44px; padding: 8px; border: 1px solid #d6e0eb; border-radius: 7px; background: #f8fafc; color: #506b87; text-align: left; }.assessment-criteria button.selected { background: #315f94; border-color: #315f94; color: #fff; }.assessment-criteria b { white-space: nowrap; font-size: .75rem; }.assessment-footer { flex-wrap: wrap; padding-bottom: max(10px, env(safe-area-inset-bottom)); }
@media (max-width: 600px) { .training-toolbar { align-items: center; }.assessment-criteria button { font-size: .85rem; } }
</style>
