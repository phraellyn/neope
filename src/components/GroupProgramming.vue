<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { httpsCallable } from 'firebase/functions'
import { auth, functions } from '../services/firebase'
import { loadRubrics } from '../services/rubricRepository'
import {
  addRubricToProgrammingDay,
  deleteProgrammingContentFiles,
  removeDocumentFromProgramming,
  removeRubricFromProgrammingDay,
  deleteProgrammingResource,
  loadAndSynchronizeProgrammingDays,
  loadProgrammingDocuments,
  loadDocumentLibrary,
  loadProgrammingDocumentReferences,
  setProgrammingDocumentReference,
  programmingDocumentDate,
  saveProgrammingDay,
  uploadProgrammingContentPdf,
  uploadProgrammingContentSource,
  uploadProgrammingResource,
} from '../services/programmingRepository'
import { showAppErrorToast } from '../composables/useAppErrorToast'
import { normalizeDisplayMathDelimiters } from '../utils/latexNormalization'
import { compilerDocumentSource, parseLatexDiagnostics } from '../utils/latexDiagnostics'
import { documentMatchesGroupLevel } from '../utils/programmingDocuments'
import { loadStudentPublications, setStudentPublication } from '../services/studentPublicationRepository'
import ProgrammingLatexContent from './ProgrammingLatexContent.vue'

const props = defineProps({
  group: { type: Object, required: true },
  calendar: { type: Object, default: () => ({ types: [], days: {} }) },
  teacherId: { type: String, required: true },
  templates: { type: Array, default: () => [] },
  compilerBaseUrl: { type: String, default: '/compiler-api/v1' },
})

const emit = defineEmits(['new-document', 'assessment-added', 'assessment-removed'])
const days = ref([])
const documents = ref([])
const referenceDocuments = ref([])
const documentDialog = ref(false)
const documentDay = ref(null)
const documentLibrary = ref([])
const documentSearch = ref('')
const documentLoading = ref(false)
const rubrics = ref([])
const readinessDialog = ref(false)
const readinessLoading = ref(false)
const readinessResult = ref(null)
const readinessError = ref('')
async function openReadiness() {
  readinessDialog.value = true; readinessLoading.value = true; readinessError.value = ''; readinessResult.value = null
  try { readinessResult.value = (await httpsCallable(functions, 'getStudentTrainingReadiness')({ groupId: props.group.id })).data }
  catch (error) { readinessError.value = error.message || 'No se ha podido revisar el banco de ejercicios.' }
  finally { readinessLoading.value = false }
}
const studentPublications = ref({})
const publicationSaving = ref('')
async function toggleDatePublication(documentData) {
  if (publicationSaving.value) return
  const key = `date-${documentData.id}`
  const visible = studentPublications.value[key] === false
  publicationSaving.value = key
  try { await setStudentPublication(props.group.id, 'date', documentData.id, visible); studentPublications.value = { ...studentPublications.value, [key]: visible } }
  catch (error) { showAppErrorToast(error.message || 'No se ha podido actualizar la fecha publicada.') }
  finally { publicationSaving.value = '' }
}
const loading = ref(false)
const editingDates = ref(new Set())
const expandedDayIds = ref(new Set())
const focusedDayId = ref(null)
const programmingViewport = ref(null)
const showReturnToToday = ref(false)
const noteEditorDates = ref(new Set())
const savingDates = ref(new Set())
const dayElements = new Map()
const rubricDialog = ref(false)
const rubricDay = ref(null)
const linkDialog = ref(false)
const linkDay = ref(null)
const linkForm = ref({ title: '', url: '' })
const fileInput = ref(null)
const fileDay = ref(null)
const deleteDialog = ref(false)
const deleteTarget = ref(null)
const deleting = ref(false)
const compilingContentIds = ref(new Set())
const contentCompileErrors = reactive({})

const normalized = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').replace(/[^a-z0-9]+/g, '')
const eligibleRubrics = computed(() => rubrics.value.filter((rubric) => {
  const courseMatches = !rubric.course || normalized(rubric.course) === normalized(props.group.curso)
  const subjectMatches = rubric.subjectId && props.group.subjectId
    ? rubric.subjectId === props.group.subjectId
    : !rubric.subjectTitle || normalized(rubric.subjectTitle) === normalized(props.group.asignatura)
  return courseMatches && subjectMatches
}))
const hasProgrammingSchedule = computed(() => (props.group.horario || []).some((segment) => (
  Number.isInteger(Number(segment?.dia)) && Number(segment.dia) >= 0 && Number(segment.dia) <= 4
)))

function documentBelongsToDay(documentData, day) {
  const programming = documentData.programming || {}
  if (programming.programmingDayId) return programming.programmingDayId === day.id
  if (programmingDocumentDate(documentData) !== day.date) return false
  if (programming.sessionKey) return programming.sessionKey === day.sessionKey
  return Boolean(day.primaryForDate)
}

const documentsByDay = computed(() => {
  const result = new Map()
  days.value.forEach((day) => {
    const native = documents.value.filter((documentData) => documentBelongsToDay(documentData, day))
    const linked = referenceDocuments.value.filter((documentData) => (day.documentIds || []).includes(documentData.id) && !native.some((item) => item.id === documentData.id))
    result.set(day.id, [...native, ...linked.map((item) => ({ ...item, programmingReference: true }))])
  })
  return result
})

function dateLabel(date) {
  return new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    .format(new Date(`${date}T12:00:00`))
    .replace(/^./, (letter) => letter.toLocaleUpperCase('es'))
}

const availableDocuments = computed(() => {
  const search = normalized(documentSearch.value)
  return documentLibrary.value.filter((item) => documentMatchesGroupLevel(item, props.group)
    && (!search || normalized(`${documentTitle(item)} ${item.plantilla?.nombre || ''} ${item.campos?.asignatura || ''} ${item.campos?.course || ''}`).includes(search)))
})

async function openDocuments(day) {
  documentDay.value = day
  documentSearch.value = ''
  documentDialog.value = true
  documentLoading.value = true
  try { documentLibrary.value = await loadDocumentLibrary() }
  catch (error) { documentLibrary.value = []; showAppErrorToast(error.message || 'No se han podido cargar los documentos.') }
  finally { documentLoading.value = false }
}

async function addExistingDocument(documentData) {
  const day = documentDay.value
  if (!day) return
  documentDialog.value = false
  emit('new-document', { date: day.date, programmingDayId: day.id, sessionKey: day.sessionKey, sessionType: day.sessionType, sessionTitle: day.title, sessionColor: day.color, sourceDocument: documentData })
}

function createNewDocument() {
  const day = documentDay.value
  if (!day) return
  documentDialog.value = false
  emit('new-document', { date: day.date, programmingDayId: day.id, sessionKey: day.sessionKey, sessionType: day.sessionType, sessionTitle: day.title, sessionColor: day.color })
}

function readableTextColor(backgroundColor) {
  const hex = String(backgroundColor || '').replace('#', '')
  if (!/^[0-9a-f]{6}$/iu.test(hex)) return '#294f7d'
  const [red, green, blue] = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  return ((red * 299) + (green * 587) + (blue * 114)) / 1000 < 145 ? '#fff' : '#294f7d'
}

function dayHeaderStyle(day) {
  if (!day.color) return undefined
  return { backgroundColor: day.color, color: readableTextColor(day.color) }
}

function documentTitle(documentData) {
  return documentData.campos?.title || documentData.campos?.titulo || documentData.assessment?.shortName || documentData.plantilla?.nombre || 'Documento'
}

function evaluationItems(nodes = []) {
  return (Array.isArray(nodes) ? nodes : []).flatMap((node) => (
    node?.type === 'group' ? evaluationItems(node.children) : (node?.type === 'item' ? [node] : [])
  ))
}

function rubricsForDay(day) {
  const stored = Array.isArray(day?.rubricInstruments) ? day.rubricInstruments : []
  const linked = day?.primaryForDate
    ? evaluationItems(props.group?.evaluaciones?.estructura).filter((item) => (
      (item?.programming?.source === 'gradebook' || (item?.rubric && !item?.programming?.instrumentId && !item?.programming?.programmingDayId)) && item?.programming?.date === day.date && !stored.some((instrument) => instrument.gradebookItemId === item.id)
    )).map((item) => ({
      id: `gradebook-rubric-${item.id}`,
      type: item.rubric ? 'rubric' : item.merits ? 'merits' : 'grade',
      gradebookItemId: item.id,
      title: item.nombre,
      shortName: item.nombreCorto || item.nombre,
      date: item.programming.date,
      rubric: item.rubric,
      derivedFromGradebook: true,
    }))
    : []
  return [...stored, ...linked]
}

function rubricTooltip(instrument) {
  const title = instrument?.title || instrument?.shortName || 'Rúbrica'
  const rawDate = String(instrument?.date || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return title
  return `${title} · ${new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${rawDate}T12:00:00`))}`
}

function registerDayElement(dayId, element) {
  if (element) dayElements.set(dayId, element)
  else dayElements.delete(dayId)
}

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function isExpanded(dayId) {
  return expandedDayIds.value.has(dayId)
}

function setExpanded(dayId, expanded) {
  const next = new Set(expandedDayIds.value)
  if (expanded) next.add(dayId)
  else next.delete(dayId)
  expandedDayIds.value = next
}

function toggleDayExpansion(day) {
  if (!day?.id) return
  setExpanded(day.id, !isExpanded(day.id))
}

function isFocusedDay(day) {
  return day?.id && day.id === focusedDayId.value
}

function focusLabel(day) {
  if (!isFocusedDay(day)) return ''
  return day.date === todayIso() ? 'Hoy' : day.date > todayIso() ? 'Próxima clase' : 'Última clase'
}

function updateReturnToToday() {
  const viewport = programmingViewport.value
  const target = dayElements.get(focusedDayId.value)
  showReturnToToday.value = Boolean(viewport && target
    && Math.abs(target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12) > 30)
}

function returnToToday(behavior = 'smooth') {
  const viewport = programmingViewport.value
  const target = dayElements.get(focusedDayId.value)
  if (!viewport || !target) return
  viewport.scrollTo({ top: viewport.scrollTop + target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12, behavior })
  updateReturnToToday()
}

function countLabel(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`
}

function daySummary(day) {
  const documentsCount = documentsByDay.value.get(day.id)?.length || 0
  const notesCount = String(day.notes || '').trim() ? 1 : 0
  const instruments = rubricsForDay(day)
  const rubricCount = instruments.filter((instrument) => instrument.type === 'rubric').length
  const otherItemCount = instruments.length - rubricCount
  const contentCount = day.contents?.length || 0
  const fileCount = (day.resources || []).filter((resource) => resource.type === 'file').length
  const linkCount = (day.resources || []).filter((resource) => resource.type === 'link').length
  const parts = [
    documentsCount && countLabel(documentsCount, 'documento', 'documentos'),
    notesCount && countLabel(notesCount, 'anotación', 'anotaciones'),
    rubricCount && countLabel(rubricCount, 'rúbrica', 'rúbricas'),
    otherItemCount && countLabel(otherItemCount, 'ítem de evaluación', 'ítems de evaluación'),
    contentCount && countLabel(contentCount, 'contenido', 'contenidos'),
    fileCount && countLabel(fileCount, 'archivo', 'archivos'),
    linkCount && countLabel(linkCount, 'enlace', 'enlaces'),
  ].filter(Boolean)
  return parts.join(' · ') || 'Sin contenido'
}

async function load() {
  if (!props.group?.id || !props.teacherId) return
  loading.value = true
  try {
    const [loadedDays, loadedDocuments, loadedRubrics, loadedPublications] = await Promise.all([
      loadAndSynchronizeProgrammingDays({ group: props.group, calendar: props.calendar, teacherId: props.teacherId }),
      loadProgrammingDocuments(props.group.id),
      loadRubrics(props.teacherId),
      loadStudentPublications(props.group.id).catch((error) => {
        console.warn('No se han podido cargar las publicaciones para alumnos:', error)
        return {}
      }),
    ])
    days.value = loadedDays
    documents.value = loadedDocuments
    referenceDocuments.value = await loadProgrammingDocumentReferences(loadedDays)
    rubrics.value = loadedRubrics
    studentPublications.value = loadedPublications
    const current = todayIso()
    const target = loadedDays.find((day) => day.date >= current) || loadedDays.at(-1)
    focusedDayId.value = target?.id || null
    const availableIds = new Set(loadedDays.map((day) => day.id))
    const preserved = [...expandedDayIds.value].filter((id) => availableIds.has(id))
    expandedDayIds.value = new Set(preserved.length ? preserved : (target?.id ? [target.id] : []))
  } catch (error) {
    console.error('No se ha podido cargar la programación:', error)
    showAppErrorToast(error.message || 'No se ha podido cargar la programación del grupo.')
  } finally {
    loading.value = false
  }
  await nextTick()
  returnToToday('instant')
}

function isEditing(dayId) {
  return editingDates.value.has(dayId)
}

function setSaving(date, value) {
  const next = new Set(savingDates.value)
  if (value) next.add(date)
  else next.delete(date)
  savingDates.value = next
}

async function persist(day) {
  setSaving(day.id, true)
  try {
    for (const content of day.contents || []) {
      if (!content?.id || !String(content.code || '').trim()) continue
      content.source = await uploadProgrammingContentSource({
        teacherId: props.teacherId,
        groupId: props.group.id,
        date: day.date,
        programmingDayId: day.id,
        content,
      })
    }
    await saveProgrammingDay(props.group.id, day, props.teacherId)
  } catch (error) {
    showAppErrorToast(error.message || 'No se han podido guardar los cambios de este día.')
    throw error
  } finally {
    setSaving(day.id, false)
  }
}

async function toggleEditing(day) {
  setExpanded(day.id, true)
  if (isEditing(day.id)) {
    try { await persist(day) } catch { return }
  }
  const next = new Set(editingDates.value)
  if (next.has(day.id)) {
    next.delete(day.id)
    const noteEditors = new Set(noteEditorDates.value)
    noteEditors.delete(day.id)
    noteEditorDates.value = noteEditors
  } else {
    next.add(day.id)
    if (day.notes) {
      const noteEditors = new Set(noteEditorDates.value)
      noteEditors.add(day.id)
      noteEditorDates.value = noteEditors
    }
  }
  editingDates.value = next
}

function openNoteEditor(day) {
  const next = new Set(noteEditorDates.value)
  next.add(day.id)
  noteEditorDates.value = next
  nextTick(() => dayElements.get(day.id)?.querySelector?.('textarea')?.focus?.())
}

function openRubrics(day) {
  rubricDay.value = day
  rubricDialog.value = true
}

async function addRubric(rubric) {
  if (!rubricDay.value) return
  const day = rubricDay.value
  try {
    const result = await addRubricToProgrammingDay({
      groupId: props.group.id,
      date: day.date,
      programmingDayId: day.id,
      session: day,
      rubric,
      teacherId: props.teacherId,
    })
    day.rubricInstruments.push(result.instrument)
    emit('assessment-added', { groupId: props.group.id, item: result.item, initialResults: result.initialResults })
    rubricDialog.value = false
  } catch (error) {
    showAppErrorToast(error.message || 'No se ha podido añadir la rúbrica.')
  }
}

function openLink(day) {
  linkDay.value = day
  linkForm.value = { title: '', url: '' }
  linkDialog.value = true
}

async function saveLink() {
  const day = linkDay.value
  if (!day || !linkForm.value.url.trim()) return
  let url = linkForm.value.url.trim()
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  day.resources.push({
    id: globalThis.crypto?.randomUUID?.() || `enlace-${Date.now()}`,
    type: 'link',
    title: linkForm.value.title.trim() || url,
    url,
  })
  try {
    await persist(day)
    linkDialog.value = false
  } catch {
    day.resources.pop()
  }
}

function chooseFile(day) {
  fileDay.value = day
  fileInput.value?.click()
}

async function receiveFile(event) {
  const file = event.target.files?.[0]
  const day = fileDay.value
  event.target.value = ''
  if (!file || !day) return
  setSaving(day.id, true)
  try {
    const resource = await uploadProgrammingResource({
      teacherId: props.teacherId,
      groupId: props.group.id,
      date: day.date,
      programmingDayId: day.id,
      file,
      existingResources: day.resources,
    })
    day.resources.push(resource)
    await saveProgrammingDay(props.group.id, day, props.teacherId)
  } catch (error) {
    showAppErrorToast(error.message || 'No se ha podido subir el archivo.')
  } finally {
    setSaving(day.id, false)
  }
}

function addContent(day) {
  const template = props.templates.find((item) => item.archivo) || null
  day.contents ||= []
  day.contents.push({
    id: globalThis.crypto?.randomUUID?.() || `contenido-${Date.now()}`,
    type: 'latex',
    code: '',
    templateFile: template?.archivo || '',
    templateName: template?.nombre || '',
    codeVisible: true,
    source: null,
    pdf: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
}

function setContentValue(content, field, value) {
  content[field] = value
  content.updatedAt = new Date().toISOString()
  if (field === 'templateFile') {
    content.templateName = props.templates.find((template) => template.archivo === value)?.nombre || ''
  }
}

function setContentCompiling(contentId, value) {
  const next = new Set(compilingContentIds.value)
  if (value) next.add(contentId)
  else next.delete(contentId)
  compilingContentIds.value = next
}

function programmingContentAssets(day) {
  const result = {}
  ;(day.resources || [])
    .filter((resource) => resource.type === 'file' && resource.url && String(resource.contentType || '').startsWith('image/'))
    .forEach((resource, index) => {
      const fallbackExtension = String(resource.title || '').match(/\.[a-zA-Z0-9]+$/)?.[0]?.toLowerCase() || '.png'
      const name = resource.compilerName || `imagen${index + 1}${fallbackExtension}`
      result[name] = { url: resource.url }
    })
  return result
}

function programmingContentBody(source) {
  const value = String(source || '')
  const documentMatch = value.match(/\\begin\s*\{document\}([\s\S]*?)\\end\s*\{document\}/)
  return normalizeDisplayMathDelimiters(
    (documentMatch?.[1] || value).replace(/^\s*\\input\s*\{[^}]+\}\s*/m, '').trim(),
  )
}

async function compilerRequest(path, options = {}) {
  const token = await auth.currentUser?.getIdToken()
  let response
  try {
    response = await fetch(`${props.compilerBaseUrl}${path}`, {
      ...options,
      headers: { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
  } catch (error) {
    throw new Error(`No se ha podido conectar con el compilador LaTeX: ${error?.message || 'error de red'}`)
  }
  if (response.ok) return response
  let details = {}
  try { details = await response.json() } catch { /* La API puede devolver texto. */ }
  throw new Error(details.log || details.message || `Error del compilador (${response.status})`)
}

async function compileContent(day, content) {
  if (!content?.id || compilingContentIds.value.has(content.id)) return
  const template = props.templates.find((item) => item.archivo === content.templateFile)
  if (!template) {
    showAppErrorToast('Selecciona una plantilla antes de compilar el contenido.')
    return
  }
  const code = programmingContentBody(content.code)
  const editorSource = content.code || ''
  const preamble = template.codigo
  if (!code) return
  setContentCompiling(content.id, true)
  delete contentCompileErrors[content.id]
  try {
    await compilerRequest('/preambles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: template.archivo, content: preamble }),
    })
    const response = await compilerRequest('/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        preamble_name: template.archivo,
        assets: programmingContentAssets(day),
      }),
    })
    const blob = await response.blob()
    content.pdf = await uploadProgrammingContentPdf({
      teacherId: props.teacherId,
      groupId: props.group.id,
      date: day.date,
      programmingDayId: day.id,
      contentId: content.id,
      blob,
      previousPdf: content.pdf,
    })
    content.templateName = template.nombre
    content.updatedAt = new Date().toISOString()
    await persist(day)
  } catch (error) {
    contentCompileErrors[content.id] = {
      source: editorSource,
      log: error.message || 'No se ha podido compilar el contenido.',
      diagnostics: parseLatexDiagnostics(error.message, { source: editorSource, compiledSource: compilerDocumentSource(preamble, code), bodyOnly: true }),
    }
    content.codeVisible = true
  } finally {
    setContentCompiling(content.id, false)
  }
}

async function removeContent(day, content) {
  const index = (day.contents || []).findIndex((item) => item.id === content.id)
  if (index < 0) return
  day.contents.splice(index, 1)
  try {
    await saveProgrammingDay(props.group.id, day, props.teacherId)
    await deleteProgrammingContentFiles(content)
  } catch (error) {
    day.contents.splice(index, 0, content)
    showAppErrorToast(error.message || 'No se ha podido eliminar el contenido.')
  }
}

async function removeResource(day, resource) {
  const previous = [...day.resources]
  day.resources = day.resources.filter((item) => item.id !== resource.id)
  try {
    await persist(day)
    try {
      await deleteProgrammingResource(resource)
    } catch (error) {
      console.warn('El recurso se ha desvinculado, pero el archivo no se ha podido limpiar:', error)
    }
  } catch (error) {
    day.resources = previous
    showAppErrorToast(error.message || 'No se ha podido eliminar el recurso.')
  }
}

function requestInstrumentRemoval(day, type, value) {
  if (deleting.value) return
  deleteTarget.value = { day, type, value }
  deleteDialog.value = true
}

function closeInstrumentRemovalDialog() {
  deleteDialog.value = false
  deleteTarget.value = null
}

async function withRemovalTimeout(operation) {
  let timeoutId
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timeoutId = globalThis.setTimeout(() => reject(new Error('El servidor no ha respondido al retirar el elemento. Comprueba la conexión y vuelve a intentarlo.')), 15000)
      }),
    ])
  } finally {
    globalThis.clearTimeout(timeoutId)
  }
}

async function confirmInstrumentRemoval() {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  closeInstrumentRemovalDialog()
  deleting.value = true
  try {
    if (target.type === 'rubric') {
      const result = await withRemovalTimeout(removeRubricFromProgrammingDay({
        groupId: props.group.id,
        date: target.day.date,
        programmingDayId: target.day.id,
        instrument: target.value,
        evaluationStructure: props.group.evaluaciones?.estructura || [],
        dayRubricInstruments: target.day.rubricInstruments,
        studentIds: (props.group.alumnos || []).map((student) => student.id),
      }))
      target.day.rubricInstruments = target.day.rubricInstruments.filter((item) => item.id !== target.value.id)
      emit('assessment-removed', { groupId: props.group.id, itemIds: result.removedIds })
    } else if (target.value.programmingReference) {
      await withRemovalTimeout(setProgrammingDocumentReference(props.group.id, target.day.id, target.value.id, false))
      target.day.documentIds = (target.day.documentIds || []).filter((id) => id !== target.value.id)
    } else {
      const result = await withRemovalTimeout(removeDocumentFromProgramming(target.value, {
        evaluationStructure: props.group.evaluaciones?.estructura || [],
        studentIds: (props.group.alumnos || []).map((student) => student.id),
      }))
      documents.value = documents.value.map((item) => item.id === target.value.id
        ? { ...item, programming: { hidden: true }, assessment: { ...(item.assessment || {}), evaluable: false, groupId: null, gradebookItemId: null } }
        : item)
      emit('assessment-removed', { groupId: result.groupId || props.group.id, itemIds: result.removedIds })
    }
  } catch (error) {
    showAppErrorToast(error.message || 'No se ha podido retirar la tarea de la programación.')
  } finally {
    deleting.value = false
  }
}

function removalTitle() {
  if (deleteTarget.value?.type === 'rubric') return deleteTarget.value.value?.title || 'Rúbrica'
  return documentTitle(deleteTarget.value?.value)
}

function removalDeletesAssessment() {
  return deleteTarget.value?.type === 'rubric' || (!deleteTarget.value?.value?.programmingReference && Boolean(deleteTarget.value?.value?.assessment?.evaluable))
}

async function flush() {
  const pending = days.value.filter((day) => isEditing(day.id))
  await Promise.allSettled(pending.map((day) => persist(day)))
}

function saveNotes(day) {
  void persist(day).catch(() => {})
}

watch(() => [props.group.id, props.calendar], load, { deep: true })
onMounted(load)
onBeforeUnmount(() => {
  closeInstrumentRemovalDialog()
  rubricDialog.value = false
  linkDialog.value = false
})
function updateProgrammingDocument(documentId, patch, movedReference = null) {
  documents.value = documents.value.map((entry) => entry.id === documentId ? { ...entry, ...patch } : entry)
  referenceDocuments.value = referenceDocuments.value.map((entry) => entry.id === documentId ? { ...entry, ...patch } : entry)
  if (movedReference) days.value = days.value.map((day) => {
    if (day.id === movedReference.from) return { ...day, documentIds: (day.documentIds || []).filter((id) => id !== documentId) }
    if (day.id === movedReference.to) return { ...day, documentIds: [...new Set([...(day.documentIds || []), documentId])] }
    return day
  })
}
defineExpose({ flush, openReadiness, updateProgrammingDocument })
</script>

<template>
  <section ref="programmingViewport" class="group-programming" @scroll.passive="updateReturnToToday">
    <div v-if="!loading && focusedDayId" class="programming-return-anchor">
      <v-tooltip :text="focusLabel(days.find(day => day.id === focusedDayId)) === 'Hoy' ? 'Volver a hoy' : `Volver a ${focusLabel(days.find(day => day.id === focusedDayId)).toLocaleLowerCase('es')}`" location="start">
        <template #activator="{ props: tooltipProps }"><v-btn v-show="showReturnToToday" v-bind="tooltipProps" icon="mdi-calendar-today" size="small" rounded="circle" color="primary" variant="flat" class="programming-return-button" :aria-label="focusLabel(days.find(day => day.id === focusedDayId)) === 'Hoy' ? 'Volver a hoy' : 'Volver a la sesión destacada'" @click="returnToToday()" /></template>
      </v-tooltip>
    </div>
    <input ref="fileInput" type="file" hidden @change="receiveFile">
    <div v-if="loading" class="programming-state"><v-progress-circular indeterminate color="primary" /><span>Preparando los días lectivos…</span></div>
    <div v-else-if="!days.length" class="programming-state">
      <v-icon icon="mdi-calendar-alert-outline" size="42" color="primary" />
      <strong>{{ hasProgrammingSchedule ? 'Falta delimitar el curso' : 'No hay clases ni tutorías en el horario' }}</strong>
      <span v-if="hasProgrammingSchedule">Asigna un inicio y un fin de curso a este grupo en el calendario escolar.</span>
      <span v-else>Configura al menos una clase o tutoría para este grupo en el horario semanal.</span>
    </div>
    <div v-else class="programming-days">
      <article
        v-for="day in days"
        :key="day.id"
        :ref="(element) => registerDayElement(day.id, element)"
        class="programming-day"
        :class="{
          'programming-day-editing': isEditing(day.id),
          'programming-day-expanded': isExpanded(day.id) || isEditing(day.id),
          'programming-day-current': isFocusedDay(day),
          'programming-day-tutoring': day.sessionType === 'tutoring',
        }"
      >
        <header
          class="programming-day-header"
          :style="dayHeaderStyle(day)"
          role="button"
          tabindex="0"
          :aria-expanded="isExpanded(day.id) || isEditing(day.id)"
          @click="toggleDayExpansion(day)"
          @keydown.enter.prevent="toggleDayExpansion(day)"
          @keydown.space.prevent="toggleDayExpansion(day)"
        >
          <div class="programming-day-heading">
            <strong>{{ dateLabel(day.date) }}</strong>
            <span>{{ day.title }}</span>
            <em v-if="focusLabel(day)" class="programming-day-focus-label">{{ focusLabel(day) }}</em>
          </div>
          <div class="programming-day-actions">
            <v-icon :icon="isExpanded(day.id) || isEditing(day.id) ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="20" />
            <v-btn
              icon="mdi-cog-outline"
              size="small"
              rounded="circle"
              :loading="savingDates.has(day.id)"
              :color="isEditing(day.id) ? undefined : 'currentColor'"
              :variant="isEditing(day.id) ? 'flat' : 'text'"
              :aria-label="isEditing(day.id) ? 'Finalizar edición' : 'Configurar sesión'"
              @click.stop="toggleEditing(day)"
            />
          </div>
        </header>

        <p v-if="!isExpanded(day.id) && !isEditing(day.id)" class="programming-day-summary">{{ daySummary(day) }}</p>

        <div v-else class="programming-day-body">
          <v-textarea
            v-if="isEditing(day.id) && noteEditorDates.has(day.id)"
            v-model="day.notes"
            label="Anotaciones"
            placeholder="Planificación, incidencias, recordatorios…"
            variant="outlined"
            density="compact"
            rows="2"
            auto-grow
            hide-details
            @blur="saveNotes(day)"
          />
          <p v-else-if="day.notes" class="programming-notes">{{ day.notes }}</p>

          <section v-if="day.contents?.length" class="programming-contents">
            <ProgrammingLatexContent
              v-for="content in day.contents"
              :key="content.id"
              :content="content"
              :templates="templates"
              :resources="day.resources"
              :editing="isEditing(day.id)"
              :compiling="compilingContentIds.has(content.id)"
              :compilation-error="contentCompileErrors[content.id] || null"
              @update-code="setContentValue(content, 'code', $event)"
              @update-template="setContentValue(content, 'templateFile', $event)"
              @update-code-visible="setContentValue(content, 'codeVisible', $event)"
              @compile="compileContent(day, content)"
              @remove="removeContent(day, content)"
            />
          </section>

          <section v-if="documentsByDay.get(day.id)?.length || rubricsForDay(day).length" class="programming-instruments">
            <div
              v-for="documentData in documentsByDay.get(day.id) || []"
              :key="documentData.id"
              class="programming-chip programming-document"
            >
              <a :href="documentData.pdf?.url" target="_blank" rel="noopener noreferrer">
                <v-icon icon="mdi-file-document-outline" size="18" />
                <span>{{ documentTitle(documentData) }}</span>
                <small v-if="documentData.assessment?.evaluable && !documentData.programmingReference">Evaluable</small>
              </a>
              <v-btn v-if="isEditing(day.id) && documentData.programming?.groupId === group.id && documentData.assessment?.evaluable" :icon="studentPublications[`date-${documentData.id}`] !== false ? 'mdi-eye-outline' : 'mdi-eye-off-outline'" size="x-small" variant="text" :loading="publicationSaving === `date-${documentData.id}`" :aria-label="studentPublications[`date-${documentData.id}`] !== false ? 'Ocultar fecha al alumno' : 'Publicar fecha para el alumno'" :title="studentPublications[`date-${documentData.id}`] !== false ? 'Ocultar fecha al alumno' : 'Publicar fecha para el alumno'" @click="toggleDatePublication(documentData)" />
              <v-btn v-if="isEditing(day.id)" icon="mdi-close" size="x-small" rounded="circle" variant="text" color="error" aria-label="Retirar documento" @click="requestInstrumentRemoval(day, 'document', documentData)" />
            </div>
            <v-tooltip v-for="instrument in rubricsForDay(day)" :key="instrument.id" :text="rubricTooltip(instrument)" location="top">
              <template #activator="{ props: tooltipProps }">
                <div v-bind="tooltipProps" class="programming-chip programming-rubric">
                  <v-icon :icon="instrument.type === 'rubric' ? 'mdi-table-star' : instrument.type === 'merits' ? 'mdi-star-outline' : 'mdi-clipboard-check-outline'" size="18" />
                  <span>{{ instrument.title }}</span>
                  <v-btn v-if="isEditing(day.id)" icon="mdi-close" size="x-small" rounded="circle" variant="text" color="error" aria-label="Eliminar ítem de evaluación" @click="requestInstrumentRemoval(day, 'rubric', instrument)" />
                </div>
              </template>
            </v-tooltip>
          </section>

          <section v-if="day.resources.length" class="programming-resources">
            <div v-for="resource in day.resources" :key="resource.id" class="programming-resource">
              <a :href="resource.url" target="_blank" rel="noopener noreferrer">
                <v-icon :icon="resource.type === 'file' ? 'mdi-paperclip' : 'mdi-link-variant'" size="17" />
                <span>{{ resource.title }}</span>
                <code v-if="resource.compilerName && String(resource.contentType || '').startsWith('image/')">{{ resource.compilerName }}</code>
              </a>
              <v-btn v-if="isEditing(day.id)" icon="mdi-close" size="x-small" rounded="circle" variant="text" color="error" aria-label="Eliminar recurso" @click="removeResource(day, resource)" />
            </div>
          </section>

          <footer v-if="isEditing(day.id)" class="programming-tools">
            <v-btn size="small" variant="text" prepend-icon="mdi-file-plus-outline" @click="openDocuments(day)">Documento</v-btn>
            <v-btn size="small" variant="text" prepend-icon="mdi-table-star" @click="openRubrics(day)">Rúbrica</v-btn>
            <v-btn size="small" variant="text" prepend-icon="mdi-note-edit-outline" @click="openNoteEditor(day)">Anotación</v-btn>
            <v-btn size="small" variant="text" prepend-icon="mdi-language-latex" @click="addContent(day)">Contenido</v-btn>
            <v-btn size="small" variant="text" prepend-icon="mdi-link-plus" @click="openLink(day)">Enlace</v-btn>
            <v-btn size="small" variant="text" prepend-icon="mdi-paperclip" @click="chooseFile(day)">Archivo</v-btn>
          </footer>
        </div>
      </article>
    </div>
    <div v-if="!loading && days.length" class="programming-scroll-end" aria-hidden="true" />

    <v-dialog v-model="readinessDialog" max-width="700">
      <v-card><v-card-title>Ejercicios para entrenamiento</v-card-title><v-card-text>
        <v-progress-linear v-if="readinessLoading" indeterminate color="primary" />
        <v-alert v-if="readinessError" type="error" variant="tonal">{{ readinessError }}</v-alert>
        <template v-if="readinessResult"><p>{{ readinessResult.total }} ejercicios revisados. Los siguientes necesitan completarse o compilarse antes de poder proponerse:</p><v-list v-if="readinessResult.problems.length" lines="two"><v-list-item v-for="item in readinessResult.problems" :key="`${item.exerciseId}-${item.version}`" :title="`${item.title}${item.version ? ` · Variante ${item.version}` : ''}`" :subtitle="item.reasons.join(' ')" /></v-list><p v-else>Todos los ejercicios revisados están preparados.</p></template>
      </v-card-text><v-card-actions><v-spacer /><v-btn variant="text" @click="readinessDialog = false">Cerrar</v-btn></v-card-actions></v-card>
    </v-dialog>
    <v-dialog v-model="documentDialog" max-width="760">
      <v-card>
        <v-card-title>Añadir documento</v-card-title>
        <v-card-text>
          <p class="mb-3">Elige un documento guardado para crear una copia adaptada a esta sesión, o crea uno nuevo.</p>
          <v-text-field v-model="documentSearch" label="Buscar documentos" prepend-inner-icon="mdi-magnify" variant="outlined" density="compact" clearable />
          <v-progress-linear v-if="documentLoading" indeterminate color="primary" />
          <div v-else class="programming-rubric-list">
            <button v-for="item in availableDocuments" :key="item.id" type="button" @click="addExistingDocument(item)">
              <strong>{{ documentTitle(item) }}</strong><span>{{ item.plantilla?.nombre || 'Documento' }}{{ (item.assessment || item.evaluacion)?.evaluable ? ' · Evaluable' : '' }}</span>
            </button>
            <p v-if="!availableDocuments.length">No hay documentos de este nivel que coincidan con la búsqueda.</p>
          </div>
        </v-card-text>
        <v-card-actions><v-btn prepend-icon="mdi-plus" color="primary" variant="tonal" @click="createNewDocument">Crear documento nuevo</v-btn><v-spacer /><v-btn variant="text" @click="documentDialog = false">Cerrar</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="rubricDialog" width="760">
      <v-card>
        <v-card-title>Seleccionar rúbrica</v-card-title>
        <v-card-text class="programming-rubric-list">
          <button v-for="rubric in eligibleRubrics" :key="rubric.id" type="button" @click="addRubric(rubric)">
            <strong>{{ rubric.shortName ? `${rubric.shortName} · ${rubric.title}` : rubric.title }}</strong><span>{{ rubric.course }} · {{ rubric.subjectTitle }}</span>
          </button>
          <p v-if="!eligibleRubrics.length">No hay rúbricas disponibles para este curso y asignatura.</p>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn variant="text" @click="rubricDialog = false">Cerrar</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="linkDialog" width="560">
      <v-card>
        <v-card-title>Añadir enlace</v-card-title>
        <v-card-text class="programming-link-fields">
          <v-text-field v-model="linkForm.title" label="Título" variant="outlined" density="compact" hide-details />
          <v-text-field v-model="linkForm.url" label="Dirección" variant="outlined" density="compact" hide-details @keyup.enter="saveLink" />
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn variant="text" @click="linkDialog = false">Cancelar</v-btn><v-btn color="primary" variant="flat" :disabled="!linkForm.url.trim()" @click="saveLink">Añadir</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog
      v-if="deleteDialog && deleteTarget"
      :model-value="true"
      width="520"
      @update:model-value="(value) => { if (!value) closeInstrumentRemovalDialog() }"
    >
      <v-card>
        <v-card-title>Retirar elemento</v-card-title>
        <v-card-text>
          <template v-if="removalDeletesAssessment()">Se retirará «{{ removalTitle() }}» de este día y del cuaderno de evaluación. Las calificaciones que ya tuviera asociadas también se eliminarán.</template>
          <template v-else>Se retirará «{{ removalTitle() }}» de este día. El documento original seguirá disponible en Documentos.</template>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="closeInstrumentRemovalDialog">Cancelar</v-btn>
          <v-btn color="error" variant="flat" @click="confirmInstrumentRemoval">Retirar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<style scoped>
.group-programming { height: 100%; overflow: auto; background: #f4f7fb; }
.programming-return-anchor { position: sticky; z-index: 3; top: calc(100% - 48px); height: 0; pointer-events: none; }
.programming-return-button { position: absolute; top: 0; right: 18px; pointer-events: auto; box-shadow: 0 3px 10px rgb(28 66 111 / 20%); }
.programming-scroll-end { height: calc(100% - 64px); min-height: 0; pointer-events: none; }
.programming-days { width: min(1080px, 100%); margin: 0 auto; padding: 12px; display: grid; gap: 10px; }
.programming-day { background: #fff; border: 1px solid #d6e0ed; border-radius: 7px; overflow: hidden; box-shadow: 0 2px 7px rgb(28 66 111 / 5%); content-visibility: auto; contain-intrinsic-size: 72px; }
.programming-day-expanded { content-visibility: visible; contain-intrinsic-size: auto; }
.programming-day-header { min-height: 42px; padding: 4px 8px 4px 14px; display: flex; align-items: center; justify-content: space-between; color: #294f7d; background: #e8f0fa; border-bottom: 1px solid rgb(23 52 82 / 18%); cursor: pointer; user-select: none; }
.programming-day-header:focus-visible { outline: 3px solid rgb(49 95 150 / 35%); outline-offset: -3px; }
.programming-day-heading { min-width: 0; display: flex; align-items: baseline; gap: 10px; }
.programming-day-heading span { font-size: .76rem; font-weight: 700; opacity: .82; text-transform: uppercase; letter-spacing: .055em; }
.programming-day-focus-label { padding: 2px 6px; border-radius: 8px; background: rgb(255 255 255 / 32%); color: inherit; font-size: .57rem; font-style: normal; font-weight: 850; letter-spacing: .05em; text-transform: uppercase; }
.programming-day-actions { display: inline-flex; align-items: center; gap: 2px; }
.programming-day-current { border-color: #3974b7; box-shadow: 0 0 0 2px rgb(57 116 183 / 20%), 0 4px 10px rgb(28 66 111 / 10%); }
.programming-day-editing .programming-day-header { box-shadow: inset 0 0 0 2px currentColor; }
.programming-day-body { padding: 12px; display: grid; gap: 10px; }
.programming-day-summary { margin: 0; padding: 9px 14px 10px; color: #657e9c; font-size: .74rem; line-height: 1.35; }
.programming-notes { margin: 0; white-space: pre-wrap; color: #344e6e; line-height: 1.5; }
.programming-contents { display: grid; gap: 10px; }
.programming-instruments, .programming-resources { display: flex; flex-wrap: wrap; gap: 7px; padding-top: 9px; border-top: 1px solid #e3e9f1; }
.programming-chip { min-height: 34px; padding: 3px 5px 3px 10px; display: inline-flex; align-items: center; gap: 4px; border-radius: 6px; text-decoration: none; color: #315f96; background: #edf3fb; border: 1px solid #d5e1f0; }
.programming-chip > a { display: inline-flex; align-items: center; gap: 7px; color: inherit; text-decoration: none; }
.programming-chip small { color: #7186a0; }
.programming-rubric { color: #6b4b18; background: #fff5dd; border-color: #ead9ab; }
.programming-resource { display: inline-flex; align-items: center; gap: 2px; border: 1px solid #dce4ee; border-radius: 6px; padding-left: 8px; }
.programming-resource a { display: inline-flex; align-items: center; gap: 5px; color: #3d5f86; text-decoration: none; }
.programming-resource code { padding: 1px 4px; border-radius: 3px; background: #e7eef7; color: #315f96; font-size: .7rem; }
.programming-tools { margin: 0 -12px -12px; padding: 5px 8px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px; background: #f7f9fc; border-top: 1px solid #dfe6ef; }
.programming-state { height: 100%; display: grid; place-content: center; justify-items: center; gap: 10px; color: #617793; text-align: center; padding: 24px; }
.programming-rubric-list { display: grid; gap: 8px; }
.programming-rubric-list button { padding: 12px; display: grid; gap: 3px; text-align: left; border: 1px solid #d5e1ef; border-radius: 7px; color: #315f96; background: #f5f8fc; }
.programming-rubric-list button:hover { background: #e9f1fb; }
.programming-rubric-list span { color: #71839a; font-size: .82rem; }
.programming-link-fields { display: grid; gap: 12px; }
@media (max-width: 700px) { .programming-days { padding: 5px; } .programming-day { border-radius: 3px; } .programming-tools { justify-content: flex-start; } }
</style>
