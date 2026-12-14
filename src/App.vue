<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { isInternalTemplate, migrateDocumentTemplate, readDocumentTemplate, upgradeExerciseParagraphSpacing } from './utils/documentTemplate'
import { updateDocumentAssessmentStructure } from './utils/documentAssessmentPlacement'
import {
  collection,
  arrayRemove,
  arrayUnion,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit as firestoreLimit,
  onSnapshot,
  orderBy,
  query as firestoreQuery,
  runTransaction,
  setDoc,
  startAfter,
  updateDoc,
  where as firestoreWhere,
  writeBatch,
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { getIdTokenResult, onAuthStateChanged, signOut } from 'firebase/auth'
import { deleteObject, getBytes, getDownloadURL, getMetadata, listAll, ref as storageRef, uploadBytes } from 'firebase/storage'
import { basicSetup } from 'codemirror'
import { EditorState } from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin } from '@codemirror/view'
import { autocompletion } from '@codemirror/autocomplete'
import { indentWithTab } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { latex } from 'codemirror-lang-latex'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { auth, db, functions, isAppCheckConfigured, isLocalStudentDemo, storage } from './services/firebase'
import MasonryGrid from './components/MasonryGrid.vue'
import ExerciseCurriculumPicker from './components/ExerciseCurriculumPicker.vue'
import ExerciseGradingEditor from './components/ExerciseGradingEditor.vue'
import ExerciseVariantSelector from './components/ExerciseVariantSelector.vue'
import MathConceptMap from './components/MathConceptMap.vue'
import DocumentCreator from './components/DocumentCreator.vue'
import freeLatexDocument from '../templates/documento-latex-libre.tex?raw'
import Gradebook from './components/Gradebook.vue'
import Classroom from './components/Classroom.vue'
import StudentEvaluations from './components/StudentEvaluations.vue'
import GroupProgramming from './components/GroupProgramming.vue'
import StudentDetail from './components/StudentDetail.vue'
import AppErrorToast from './components/AppErrorToast.vue'
import AuthGateway from './components/AuthGateway.vue'
import InvitationManager from './components/InvitationManager.vue'
import TeacherSolutionStyle from './components/TeacherSolutionStyle.vue'
import { normalizeSolutionStyle } from '../functions/solutionStyle.js'
import { exerciseGenerationSourceType } from '../functions/generationInstructions.js'
import LocalStudentDataTransfer from './components/LocalStudentDataTransfer.vue'
import StudentPortal from './components/StudentPortal.vue'
import RubricManager from './components/RubricManager.vue'
import { loadAndSynchronizeProgrammingDays, programmingDatesForGroup, programmingDocumentDate } from './services/programmingRepository'
import { calendarDateKey, calendarEventsForDate, calendarEventsForSlot, calendarExamEvents, calendarNotificationCount } from './utils/calendarEvents'
import { rescheduledExamData, updateExamAssessmentDate } from './utils/calendarExamReschedule'
import { calendarEntryAppliesToGroup } from './utils/programmingSchedule'
import { calendarPushStatus, calendarPushSupported, disableCalendarPush, enableCalendarPush } from './services/calendarPush'
import { exerciseVersionPreparationFingerprint, promoteExerciseVariant, splitExerciseVariant } from '../functions/exerciseVersionOperations'
import { migrateDocumentVersionReferences } from '../functions/exerciseVersionMigration'
import { copyExerciseAssetReferences } from './utils/exerciseAssetCopy'
import { mathSubjects, normalizeHierarchySelection } from './data/mathCurriculum'
import {
  deleteStudentIdentitiesEverywhere,
  loadStudentIdentitiesForGroup,
  LOCAL_IDENTITY_BACKUP_EVENT,
  saveStudentIdentities,
} from './services/localStudentIdentity'
import {
  authSessionMatches,
  hasAuthorizedRole,
  needsAdministratorBootstrap,
} from './utils/authSession'
import { normalizeDisplayMathDelimiters } from './utils/latexNormalization'
import { formatLatexEditor, goToLatexLine, latexEditorTools, searchLatexEditor, setLatexDiagnostics } from './utils/latexEditor'
import { compilerDocumentSource, diagnoseLatexStructure, parseLatexDiagnostics } from './utils/latexDiagnostics'
import { codeForCompiler as exerciseCodeForCompiler } from '../functions/exerciseRender.js'
import LatexErrorList from './components/LatexErrorList.vue'
import ExerciseImageDialog from './components/ExerciseImageDialog.vue'
import { useExerciseImages } from './composables/useExerciseImages'
import { archivedImage, exerciseImageAssets, graphicReferences, imageAssetsSignature, imageGenerationMetadata, modelCapabilitiesOption, referencedImageFiles, replaceGraphicReference, revokePendingImage, versionImageFiles } from './utils/exerciseImages'
import { validateExerciseSolutionSource } from '../functions/exerciseSolutionSource.js'
import { trainingReadiness } from '../functions/studentTrainingLogic.js'
import { exerciseReadinessSummary } from './utils/exerciseReadinessSummary'
import { mergeGeneratedExercise } from './utils/mergeGeneratedExercise'
import { hasPublishedExerciseVersion, matchesExerciseStatusFilters } from './utils/exerciseSearchFilters'
import ExerciseStatusFilters from './components/ExerciseStatusFilters.vue'
import ExerciseSortControls from './components/ExerciseSortControls.vue'
import { sortExercises } from './utils/exerciseSort'
import { mergeExercisePage, nextExerciseResultTarget, putExerciseFirst, shouldLoadNextExercisePage } from './utils/exerciseListUpdates'
import { showAppErrorToast } from './composables/useAppErrorToast'
import {
  currentAcademicYear,
  loadGroupsForTeacher,
  loadNonTeachingSchedule,
  loadScheduleTimePoints,
  loadStudentsForGroup,
  migrateLegacyGroups,
  saveGroup,
  saveGroupMetadata,
  saveNonTeachingSchedule,
  saveScheduleTimePoints,
} from './services/groupRepository'
import {
  aggregateExerciseStructure,
  analyzeExerciseLatex,
  buildExerciseLatex,
  buildExercisePartLatex,
  exerciseDocumentStructure,
  exercisePdfStoragePaths,
  exerciseStructureFromDocument,
  mergeExerciseStructure,
  parseExerciseLatex,
  pdfReferenceUrl,
  pdfReferenceAspectRatio,
  updateExerciseConceptSelection,
} from './utils/exerciseStructure'
import {
  compactExerciseConceptLabel,
  exerciseStatementText,
  exerciseSolutionOrigin,
  exerciseVersion,
  exerciseVersionAuthors,
} from './utils/exerciseCardMetadata'

const ExercisePdfPreview = defineAsyncComponent(() => import('./components/ExercisePdfPreview.vue'))

const drawer = ref(true)
const authReady = ref(false)
const authUser = ref(null)
const authClaims = ref({})
const authRole = computed(() => authClaims.value.role || '')
const isAdministrator = computed(() => authClaims.value.admin === true)
const currentTeacherId = computed(() => authRole.value === 'teacher' ? authUser.value?.uid || null : null)
const currentUserName = computed(() => authUser.value?.displayName || authUser.value?.email || 'Profesor')
const currentUserInitials = computed(() => currentUserName.value.split(/\s+/u).map((part) => part[0]).join('').slice(0, 2).toUpperCase())
const active = ref('Ejercicios')
const mathConceptConfigurationMode = ref(false)
const mathConceptViewRef = ref(null)
const mathConceptNodes = ref([{ id: 'matematicas', title: 'Matemáticas', parentId: null }])
const activeMathSubjectId = ref(null)
const mathConceptSubjectSelections = ref({})
const isLoadingMathConcepts = ref(false)
const isSavingMathConcepts = ref(false)
const mathConceptsError = ref('')
const mathConceptDeleteDialog = ref(false)
const mathConceptDeleteTarget = ref(null)
let mathConceptSaveRequested = false
const calendarNotifications = computed(() => calendarNotificationCount(calendarEvents.value, currentTime.value, calendarNotificationTeachingDay, calendarNotificationEndOfDay))
const calendarDialog = ref(false)
const calendarPushDialog = ref(false)
const calendarPushEnabled = ref(false)
const calendarPushBusy = ref(false)
const calendarPushError = ref('')
const calendarPushAvailable = calendarPushSupported()
let calendarPushStatusRequest = 0
let calendarPushChanging = false
watch([calendarDialog, calendarPushDialog, currentTeacherId], async ([calendarOpen, settingsOpen, teacherId]) => {
  if (calendarPushChanging) return
  const request = ++calendarPushStatusRequest
  if (!teacherId) { calendarPushEnabled.value = false; calendarPushBusy.value = false; return }
  if ((!calendarOpen && !settingsOpen) || !calendarPushAvailable) { calendarPushBusy.value = false; return }
  calendarPushBusy.value = true; calendarPushError.value = ''
  try { const enabled = await calendarPushStatus(teacherId); if (request === calendarPushStatusRequest) calendarPushEnabled.value = enabled }
  catch { if (request === calendarPushStatusRequest) { calendarPushEnabled.value = false; calendarPushError.value = 'No se ha podido comprobar el estado de las notificaciones.' } }
  finally { if (request === calendarPushStatusRequest) calendarPushBusy.value = false }
})
async function changeCalendarPush(enabled) {
  if (!currentTeacherId.value || calendarPushBusy.value) return
  calendarPushChanging = true
  calendarPushBusy.value = true; calendarPushError.value = ''
  try {
    if (enabled) await enableCalendarPush(currentTeacherId.value)
    else await disableCalendarPush(currentTeacherId.value)
    calendarPushEnabled.value = enabled
  } catch (error) { calendarPushError.value = error?.message || 'No se han podido cambiar las notificaciones.' }
  finally { calendarPushBusy.value = false; calendarPushChanging = false }
}
function handleCalendarPushMessage(event) { if (event.data?.type === 'OPEN_CALENDAR') calendarDialog.value = true }
const calendarEventDialog = ref(false)
const calendarManualEvents = ref([])
const calendarDocuments = ref([])
const calendarEventSaving = ref(false)
const calendarEventsError = ref('')
const calendarEventForm = reactive({ id: '', automatic: false, documentId: '', originalDate: '', type: 'interview', title: '', date: '', time: '', location: '', notes: '', groupId: '', studentId: '', interviewMode: 'presencial' })
const calendarStudentOptionsByGroup = ref({})
const calendarStudentsLoading = ref(false)
const calendarStudentsError = ref('')
const calendarStudentLoads = new Map()
const calendarEventTypes = [{ title: 'Entrevista', value: 'interview' }, { title: 'Examen', value: 'exam' }, { title: 'Evaluación', value: 'evaluation' }, { title: 'Claustro', value: 'staffMeeting' }, { title: 'Reunión', value: 'meeting' }, { title: 'Otro evento', value: 'other' }]
function calendarEventClass(type) { return `calendar-event-${calendarEventTypes.some((item) => item.value === type) ? type : 'other'}` }
function academicEventTypes(month, day) {
  if (!day) return []
  const types = new Set(eventsOnDate(new Date(month.getFullYear(), month.getMonth(), day)).map((event) => calendarEventTypes.some((item) => item.value === event.type) ? event.type : 'other'))
  return calendarEventTypes.filter((item) => types.has(item.value))
}
const calendarEvents = computed(() => [...calendarManualEvents.value.map((event) => ({ ...event, studentName: calendarStudentOptionsByGroup.value[event.groupId]?.find((student) => student.value === event.studentId)?.name || '' })), ...calendarExamEvents(calendarDocuments.value, teacherGroups.value, scheduleModules.value, programmingDocumentDate)])
let stopCalendarEvents = null
let stopCalendarDocuments = null
watch(currentTeacherId, (teacherId) => {
  stopCalendarEvents?.(); stopCalendarDocuments?.()
  stopCalendarEvents = null; stopCalendarDocuments = null
  calendarManualEvents.value = []; calendarDocuments.value = []; calendarStudentOptionsByGroup.value = {}; calendarStudentLoads.clear()
  if (!teacherId) return
  calendarEventsError.value = ''
  stopCalendarEvents = onSnapshot(collection(db, 'teachers', teacherId, 'calendarEvents'), (snapshot) => {
    calendarManualEvents.value = snapshot.docs.map((item) => ({ ...item.data(), id: item.id, automatic: false }))
  }, () => { calendarEventsError.value = 'No se han podido cargar los eventos personales del calendario.' })
  stopCalendarDocuments = onSnapshot(collection(db, 'documentos'), (snapshot) => {
    calendarDocuments.value = snapshot.docs.map((item) => ({ ...item.data(), id: item.id }))
  }, () => { calendarEventsError.value = 'No se han podido cargar los exámenes del calendario.' })
}, { immediate: true })
watch(calendarDialog, (open) => { if (!open) { calendarStudentOptionsByGroup.value = {}; calendarStudentLoads.clear() } })
function eventsOnDate(date) { return date ? calendarEventsForDate(calendarEvents.value, calendarDateKey(date)) : [] }
function eventsInSlot(date, module) { return calendarEventsForSlot(calendarEvents.value, calendarDateKey(date), module.start, module.end) }
function openCalendarEvent(date, module, event = null) {
  calendarEventsError.value = ''
  calendarStudentsError.value = ''
  Object.assign(calendarEventForm, { id: event?.id || '', automatic: Boolean(event?.automatic), documentId: event?.documentId || '', originalDate: event?.date || '', type: event?.type || 'interview', title: event?.title || '', date: event?.date || calendarDateKey(date), time: event?.time || module?.start || '', location: event?.location || '', notes: event?.notes || '', groupId: event?.groupId || '', studentId: event?.studentId || '', interviewMode: event?.interviewMode === 'telefonica' ? 'telefonica' : 'presencial' })
  calendarEventDialog.value = true
}
async function saveAutomaticExam() {
  const group = teacherGroups.value.find((item) => item.id === calendarEventForm.groupId)
  if (!group || !calendarEventForm.documentId) throw new Error('No se encuentra el grupo o el documento del examen.')
  let session = null
  if (calendarEventForm.date !== calendarEventForm.originalDate) {
    const days = await loadAndSynchronizeProgrammingDays({ group, calendar: schoolCalendar.value, teacherId: currentTeacherId.value })
    const candidates = days.filter((day) => day.date === calendarEventForm.date && day.sessionType === 'teaching')
    if (!candidates.length) throw new Error('En esa fecha no hay una sesión lectiva de este grupo en la programación.')
    session = candidates.find((day) => { const module = scheduleModules.value[day.moduleIndex]; return module && calendarEventForm.time >= module.start && calendarEventForm.time < module.end }) || candidates.find((day) => day.primaryForDate) || candidates[0]
  }
  const documentRef = doc(db, 'documentos', calendarEventForm.documentId)
  const groupRef = doc(db, 'grupos', group.id)
  const updated = await runTransaction(db, async (transaction) => {
    const [documentSnapshot, groupSnapshot] = await Promise.all([transaction.get(documentRef), transaction.get(groupRef)])
    if (!documentSnapshot.exists() || !groupSnapshot.exists()) throw new Error('El documento o el grupo ya no están disponibles.')
    const document = documentSnapshot.data() || {}
    if (programmingDocumentDate(document) !== calendarEventForm.originalDate) throw new Error('La fecha del examen ha cambiado. Cierra el diálogo y vuelve a abrirlo.')
    const oldDayId = document.programming?.programmingDayId
    const oldDayRef = session && oldDayId && oldDayId !== session.id ? doc(db, 'grupos', group.id, 'programmingDays', oldDayId) : null
    const oldDay = oldDayRef ? await transaction.get(oldDayRef) : null
    const changed = rescheduledExamData(document, calendarEventForm.date, calendarEventForm.time, session, calendarEventForm.location)
    changed.programming.groupId ||= group.id
    transaction.update(documentRef, { programming: changed.programming, campos: changed.campos, updatedAt: new Date().toISOString() })
    const groupData = groupSnapshot.data() || {}
    if (Array.isArray(groupData.evaluation?.structure)) {
      transaction.update(groupRef, { 'evaluation.structure': updateExamAssessmentDate(groupData.evaluation.structure, calendarEventForm.documentId, changed.programming), updatedAt: new Date().toISOString() })
    }
    const movedReference = Boolean(oldDay?.exists() && (oldDay.data()?.documentIds || []).includes(calendarEventForm.documentId))
    if (movedReference) {
      transaction.update(oldDayRef, { documentIds: arrayRemove(calendarEventForm.documentId) })
      transaction.update(doc(db, 'grupos', group.id, 'programmingDays', session.id), { documentIds: arrayUnion(calendarEventForm.documentId) })
    }
    return { ...changed, movedReference: movedReference ? { from: oldDayId, to: session.id } : null }
  })
  teacherGroups.value = teacherGroups.value.map((entry) => {
    if (entry.id !== group.id) return entry
    if (Array.isArray(entry.evaluaciones?.estructura)) return { ...entry, evaluaciones: { ...entry.evaluaciones, estructura: updateExamAssessmentDate(entry.evaluaciones.estructura, calendarEventForm.documentId, updated.programming) } }
    if (Array.isArray(entry.evaluation?.structure)) return { ...entry, evaluation: { ...entry.evaluation, structure: updateExamAssessmentDate(entry.evaluation.structure, calendarEventForm.documentId, updated.programming) } }
    return entry
  })
  if (selectedCareerGroupId.value === group.id) programmingRef.value?.updateProgrammingDocument?.(calendarEventForm.documentId, { programming: updated.programming, campos: updated.campos }, updated.movedReference)
}
async function saveCalendarEvent() {
  if (!currentTeacherId.value || calendarEventSaving.value || !calendarEventForm.date || !/^\d{2}:\d{2}$/.test(calendarEventForm.time)) return
  calendarEventSaving.value = true; calendarEventsError.value = ''
  try {
    if (calendarEventForm.automatic) { await saveAutomaticExam(); calendarEventDialog.value = false; return }
    const items = collection(db, 'teachers', currentTeacherId.value, 'calendarEvents')
    const reference = calendarEventForm.id ? doc(items, calendarEventForm.id) : doc(items)
    await setDoc(reference, { type: calendarEventForm.type, title: calendarEventForm.title.trim() || calendarEventTypes.find((type) => type.value === calendarEventForm.type)?.title || 'Evento', date: calendarEventForm.date, time: calendarEventForm.time, location: calendarEventForm.location.trim(), notes: calendarEventForm.notes.trim(), groupId: calendarEventForm.type === 'interview' ? calendarEventForm.groupId : '', studentId: calendarEventForm.type === 'interview' ? calendarEventForm.studentId : '', interviewMode: calendarEventForm.type === 'interview' ? calendarEventForm.interviewMode : '', updatedAt: new Date().toISOString() }, { merge: true })
    calendarEventDialog.value = false
  } catch (error) { calendarEventsError.value = error?.message || 'No se ha podido guardar el evento.'; console.error(error) }
  finally { calendarEventSaving.value = false }
}
async function deleteCalendarEvent() {
  if (!calendarEventForm.id || !currentTeacherId.value || !window.confirm('¿Eliminar este evento del calendario?')) return
  calendarEventSaving.value = true; calendarEventsError.value = ''
  try { await deleteDoc(doc(db, 'teachers', currentTeacherId.value, 'calendarEvents', calendarEventForm.id)); calendarEventDialog.value = false }
  catch (error) { calendarEventsError.value = 'No se ha podido eliminar el evento.'; console.error(error) }
  finally { calendarEventSaving.value = false }
}
const chatNotifications = ref(0)
const calendarMode = ref('week')
const shownMonth = ref(new Date())
const currentTime = ref(new Date())
const currentTimeLabel = computed(() => `${String(currentTime.value.getHours()).padStart(2, '0')}:${String(currentTime.value.getMinutes()).padStart(2, '0')}`)
const scheduleConfigMode = ref(false)
const courseCalendarConfigMode = ref(false)
const scheduleDialog = ref(false)
const scheduleDeleteDialog = ref(false)
const courseCalendarDialog = ref(false)
const selectedSlot = ref(null)
const selectedCourseCalendarDate = ref('')
const scheduleBlocks = ref([])
const defaultScheduleTimePoints = Object.freeze(['08:15', '09:10', '10:05', '11:00', '11:20', '12:15', '13:10', '14:05', '15:00'])
const scheduleTimePoints = ref([...defaultScheduleTimePoints])
const schoolCalendar = ref({ types: [], days: {} })
const teacherGroups = ref([])
const calendarGroupOptions = computed(() => teacherGroups.value.map((group) => ({ title: [group.nombre, group.asignatura].filter(Boolean).join(' · '), value: group.id })).sort((a, b) => a.title.localeCompare(b.title, 'es', { numeric: true })))
const calendarStudentOptions = computed(() => calendarStudentOptionsByGroup.value[calendarEventForm.groupId] || [])
const calendarInterviewGuardians = computed(() => calendarStudentOptions.value.find((student) => student.value === calendarEventForm.studentId)?.guardians || [])
function calendarEventLabel(event) { return [event.title, event.type === 'interview' && event.interviewMode === 'telefonica' ? 'Telefónica' : '', event.studentName || (event.type === 'interview' && event.studentId ? event.studentId : ''), event.group].filter(Boolean).join(' · ') }
async function loadCalendarStudents(groupId) {
  if (!groupId || calendarStudentOptionsByGroup.value[groupId]) return
  if (calendarStudentLoads.has(groupId)) return calendarStudentLoads.get(groupId)
  const group = teacherGroups.value.find((item) => item.id === groupId)
  if (!group) return
  const teacherId = currentTeacherId.value
  const request = (async () => {
    const loadedGroup = group.studentsLoaded ? group : await loadStudentsForGroup(group)
    const identities = await loadStudentIdentitiesForGroup(loadedGroup)
    const options = (loadedGroup.alumnos || []).map((student) => {
      const identity = identities.get(student.id)
      const name = String(identity?.nombre || identity?.nombreCorto || '').trim()
      const guardians = (Array.isArray(identity?.tutores) ? identity.tutores : []).filter((guardian) => String(guardian?.telefono || '').trim()).map((guardian) => ({ name: String(guardian.nombre || guardian.parentesco || 'Tutor').trim(), phone: String(guardian.telefono).trim() }))
      return { value: student.id, name, guardians, title: name || `Sin nombre local · ${student.id}` }
    }).sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }))
    if (calendarDialog.value && currentTeacherId.value === teacherId) calendarStudentOptionsByGroup.value = { ...calendarStudentOptionsByGroup.value, [groupId]: options }
  })()
  calendarStudentLoads.set(groupId, request)
  try { await request } finally { if (calendarStudentLoads.get(groupId) === request) calendarStudentLoads.delete(groupId) }
}
watch([() => calendarEventForm.groupId, () => calendarEventForm.type, calendarEventDialog], async ([groupId, type, open]) => {
  if (!open || type !== 'interview') return
  if (!groupId) { calendarStudentsLoading.value = false; return }
  calendarStudentsLoading.value = true; calendarStudentsError.value = ''
  try { await loadCalendarStudents(groupId) }
  catch { if (calendarEventForm.groupId === groupId) calendarStudentsError.value = 'No se han podido cargar los alumnos o sus fichas locales.' }
  finally { if (calendarEventForm.groupId === groupId) calendarStudentsLoading.value = false }
})
watch([calendarManualEvents, teacherGroups, calendarDialog], ([events, , open]) => {
  if (!open) return
  for (const groupId of new Set(events.filter((event) => event.type === 'interview' && event.studentId).map((event) => event.groupId).filter(Boolean))) {
    void loadCalendarStudents(groupId).catch(() => {})
  }
})
const selectedCareerGroupId = ref(null)
const isLoadingSelectedGroup = ref(false)
const gradebookRef = ref(null)
const gradebookDirty = ref(false)
const gradebookValid = ref(true)
const isSavingGradebook = ref(false)
const gradebookConfigurationMode = ref(false)
const groupView = ref('evaluation')
const classroomDate = ref('')
const selectedStudentDetail = ref(null)
const studentDetailConfigurationMode = ref(false)
const scheduleForm = ref(emptyScheduleForm())
const scheduleClipboard = ref(null)
const courseCalendarForm = ref(emptyCourseCalendarForm())
const isSavingSchedule = ref(false)
const firestoreError = ref('')
const teacherDocument = computed(() => currentTeacherId.value ? doc(db, 'teachers', currentTeacherId.value) : null)
const teacherProfile = ref({ centros: [] })
const teacherProfileTab = ref('professional')
const teacherProfileEditing = ref(false)
const teacherProfileEditingCenterId = ref(null)
const isSavingTeacherProfile = ref(false)
const teacherProfileError = ref('')
const profileImageInput = ref(null)
const profileImageTarget = ref(null)
const profileSignatureInput = ref(null)
const exercises = ref([])
const selectedExerciseId = ref(null)
const exerciseEditor = ref(emptyExercise())
const exerciseEditorBaseline = ref('')
const exerciseView = ref('search')
const newExerciseDraft = ref(false)
let exerciseListWriteGeneration = 0
const exerciseListSavedAt = new Map()
const exerciseSearchQuery = ref('')
const exerciseSearchCurriculum = ref(emptyCurriculum())
const exerciseSearchCompleteness = ref('all')
const exerciseSearchPublication = ref('all')
const exerciseSearchSolution = ref('all')
const exerciseSortMode = ref('')
const exerciseSortLoadFailed = ref(false)
const appliedExerciseStatus = reactive({ completeness: 'all', publication: 'all', solution: 'all', competencial: false })
let exerciseStatusApplyFrame = 0
let exerciseStatusApplyTimer = 0
const exerciseStatusFiltersActive = computed(() => appliedExerciseStatus.completeness !== 'all' || appliedExerciseStatus.publication !== 'all' || appliedExerciseStatus.solution !== 'all' || appliedExerciseStatus.competencial)
const exerciseSearchCourse = computed(() => exerciseSearchCurriculum.value.course || '')
const exerciseSearchSubject = computed(() => exerciseSearchCurriculum.value.subjectId || '')
const exerciseSearchConceptKey = computed(() => JSON.stringify(exerciseSearchCurriculum.value.conceptIds || []))
const exerciseResultBatchSize = 20
const exerciseResultTarget = ref(exerciseResultBatchSize)
const exerciseSearchCurriculumDialog = ref(false)
const isLoadingExercises = ref(false)
const isLoadingMoreExercises = ref(false)
const hasMoreExercises = ref(true)
const isSavingExercise = ref(false)
const isReorganizingExerciseVersion = ref(false)
const isCheckingExerciseVersionRollout = ref(false)
const isDeletingExercise = ref(false)
const exerciseDeleteDialog = ref(false)
const exerciseDeleteError = ref('')
const isGeneratingVariation = ref(false)
const isGeneratingSolution = ref(false)
const solutionInstructionsDialog = ref(false)
const solutionInstructions = ref('')
const solutionTargetPart = ref(null)
const isDeletingSolution = ref(false)
const variationProgressText = ref('')
const selectedExerciseVersion = ref(0)
const exerciseSearchVersions = ref({})
const exerciseEditorTab = ref('code')
const exerciseContentTarget = ref(null)
const exerciseGradingTarget = ref(null)
const exerciseAttachmentInput = ref(null)
const exerciseSourceInput = ref(null)
const isUploadingExerciseFiles = ref(false)
const exerciseFilesDragging = ref(false)
const exerciseSourceDialog = ref(false)
const exerciseSourceInstructions = ref('')
const isGeneratingExerciseFromFiles = ref(false)
const exerciseSourceOptions = reactive({
  transcribeLatex: true,
  inferClassification: true,
  inferConcepts: true,
  generateGradingCriteria: true,
  inferCompetencial: true,
  generateSolutions: true,
})
const isGeneratingPartSolution = ref(null)
const sessionUploadedAttachmentPaths = new Set()
const pendingDeletedAttachments = []
const aiCapabilities = ref([])
const pendingVisualVariant = ref(null)
const defaultAiModels = Object.freeze([
  { id: 'gemini-3-flash', nombre: 'Gemini 3 Flash', openRouterId: 'google/gemini-3-flash-preview', descripcion: 'Predeterminado · rápido y fiable' },
  { id: 'gemini-3-7-flash', nombre: 'Gemini 3.7 Flash', openRouterId: 'google/gemini-3.7-flash', descripcion: 'Nueva generación · rápido y preciso' },
  { id: 'gemini-3-8-flash', nombre: 'Gemini 3.8 Flash', openRouterId: 'google/gemini-3.8-flash', descripcion: 'Nueva generación · rápido y preciso' },
  { id: 'gpt-5-mini', nombre: 'GPT-5 Mini', openRouterId: 'openai/gpt-5-mini', descripcion: 'Equilibrio entre coste y calidad' },
  { id: 'gpt-5-6-luna', nombre: 'GPT-5.6 Luna', openRouterId: 'openai/gpt-5.6-luna', descripcion: 'Premium · rápida y estructurada' },
  { id: 'gpt-5-6-terra', nombre: 'GPT-5.6 Terra', openRouterId: 'openai/gpt-5.6-terra', descripcion: 'Premium · razonamiento equilibrado' },
  { id: 'gpt-5-6-sol', nombre: 'GPT-5.6 Sol', openRouterId: 'openai/gpt-5.6-sol', descripcion: 'Premium · máxima capacidad' },
  { id: 'gpt-6-astra', nombre: 'GPT-6 Astra', openRouterId: 'openai/gpt-6-astra', descripcion: 'Premium · máxima capacidad' },
  { id: 'claude-fable-5-1', nombre: 'Claude Fable 5.1', openRouterId: 'anthropic/claude-fable-5.1', descripcion: 'Premium · razonamiento y redacción' },
  { id: 'claude-sonnet-5-5', nombre: 'Claude Sonnet 5.5', openRouterId: 'anthropic/claude-sonnet-5.5', descripcion: 'Premium · razonamiento y redacción' },
  { id: 'kimi-k3', nombre: 'Kimi K3', openRouterId: 'moonshotai/kimi-k3', descripcion: 'Premium · razonamiento de contexto largo' },
])
const aiModelOptions = computed(() => {
  const configured = Array.isArray(teacherProfile.value.modelos) ? teacherProfile.value.modelos : defaultAiModels
  return configured
    .filter((model) => model?.openRouterId && model?.nombre)
    .map((model) => ({
      title: model.nombre,
      value: model.openRouterId,
      subtitle: model.descripcion || model.openRouterId,
    })).map((option) => modelCapabilitiesOption(option, aiCapabilities.value))
})
const selectedAiModel = ref('google/gemini-3-flash-preview')
watch(() => JSON.stringify([teacherProfile.value.modeloPorDefecto, (teacherProfile.value.modelos || defaultAiModels).map((model) => model.openRouterId)]), () => {
  const options = aiModelOptions.value
  const configuredDefault = String(teacherProfile.value.modeloPorDefecto || '').trim()
  const preferred = options.find((model) => model.value === configuredDefault)?.value
  if (preferred) {
    selectedAiModel.value = preferred
  } else if (!options.some((model) => model.value === selectedAiModel.value)) {
    selectedAiModel.value = options[0]?.value || ''
  }
}, { immediate: true })
const exercisesError = ref('')
const latexEditorHost = ref(null)
let latexCodeEditor
const templates = ref([])
const documentCreatorTemplates = computed(() => {
  const builtins = [
    { id: 'builtin-documento-latex-libre', archivo: 'documento-latex-libre.tex', nombre: 'Documento LaTeX libre', codigo: freeLatexDocument },
  ]
  const stored = new Set(templates.value.map((template) => String(template.archivo || '').toLowerCase()))
  return [...templates.value, ...builtins.filter((template) => !stored.has(template.archivo))]
})
const selectedTemplateId = ref(null)
const templateEditor = ref(emptyTemplate())
const isEditingTemplate = ref(false)
const isLoadingTemplates = ref(false)
const isSavingTemplate = ref(false)
const templatesError = ref('')

const teacherUiErrors = [
  mathConceptsError,
  teacherProfileError,
  exercisesError,
  templatesError,
  firestoreError,
  exerciseDeleteError,
]

function exerciseDraftFingerprint(value = exerciseEditor.value) {
  return JSON.stringify({
    id: value?.id || null,
    enunciado: value?.enunciado || '',
    curriculum: value?.curriculum || {},
    archivos: value?.archivos || [],
    variaciones: value?.variaciones || [],
    structure: value?.structure || {},
    imageHistory: value?.imageHistory || [],
  }, (key, item) => key === 'pendingDataUrl' ? undefined : item)
}

const exerciseEditorDirty = computed(() => exerciseView.value === 'edit'
  && Boolean(exerciseEditorBaseline.value)
  && exerciseDraftFingerprint() !== exerciseEditorBaseline.value)

function confirmDiscardExerciseChanges() {
  return !exerciseEditorDirty.value || window.confirm('Hay cambios sin guardar en el ejercicio. ¿Quieres descartarlos?')
}

teacherUiErrors.forEach((source) => {
  let lastPresentedError = ''
  watch([source, authReady, authRole], ([message, ready, role]) => {
    if (!message) {
      lastPresentedError = ''
      return
    }
    if (!ready || role !== 'teacher' || message === lastPresentedError) return
    lastPresentedError = message
    showAppErrorToast(message)
  })
})

function isActiveTeacherSession(uid) {
  return Boolean(uid && auth.currentUser?.uid === uid && currentTeacherId.value === uid)
}

let teacherTokenRefreshPromise = null

function isFirestoreAuthError(error) {
  const code = String(error?.code || '')
  return code.endsWith('permission-denied') || code.endsWith('unauthenticated')
}

async function runTeacherReadWithAuthRetry(sessionUid, read) {
  try {
    return await read()
  } catch (error) {
    if (!isFirestoreAuthError(error) || !isActiveTeacherSession(sessionUid)) throw error
    if (!teacherTokenRefreshPromise) {
      teacherTokenRefreshPromise = auth.currentUser.getIdToken(true)
        .finally(() => { teacherTokenRefreshPromise = null })
    }
    await teacherTokenRefreshPromise
    if (!isActiveTeacherSession(sessionUid)) throw error
    return read()
  }
}
const templateEditorHost = ref(null)
const templateFileInput = ref(null)
let templateCodeEditor
const compilerBaseUrl = '/compiler-api/v1'
const selectedPreamble = ref('')
const exercisePreviewTab = ref('statement')
const exercisePreviewMode = ref('segmented')
const compilerError = ref('')
const exerciseDiagnostics = ref([])
const exerciseDiagnosticSource = ref('')
const exerciseDiagnosticsStale = computed(() => exerciseDiagnosticSource.value !== activeExerciseCode.value)
const isCompiling = ref(false)
const exerciseCompilationStatus = ref('ready')
let stopExerciseCompilationWatch = null
const exerciseCompilationListWatches = new Map()
const documentCreatorRef = ref(null)
const programmingRef = ref(null)
const isCompilingDocument = ref(false)
const documentSearchQuery = ref('')
const documentsTab = ref('documents')
const documentWorkflow = ref({ mode: 'library', step: 0, totalSteps: 3, canContinue: false, canGoBack: false, canSave: false, isSaving: false })
const rubricManagerRef = ref(null)
const rubricSearchQuery = ref('')
const rubricSubjectFilter = ref('')
const rubricWorkflow = ref({ mode: 'library', canSave: false, isSaving: false, persisted: false })
const rubricSubjectOptions = Object.freeze(mathSubjects.map((subject) => ({
  title: `${subject.course} · ${subject.title}`,
  value: subject.id,
})))
const mathSubjectsById = new Map(mathSubjects.map((subject) => [subject.id, subject]))
// Materias que pueden aparecer en el horario, aunque no se clasifiquen todavía
// en el mapa curricular de ejercicios.
const scheduleOnlyMathSubjects = Object.freeze([
  { id: '2eso-matematicas-pendientes', course: '2ºESO', title: 'Matemáticas pendientes' },
  { id: '3eso-refuerzo-matematicas', course: '3ºESO', title: 'Refuerzo de Matemáticas' },
  { id: '3eso-matematicas-pendientes', course: '3ºESO', title: 'Matemáticas pendientes' },
  { id: '4eso-refuerzo-matematicas', course: '4ºESO', title: 'Refuerzo de Matemáticas' },
  { id: '4eso-matematicas-pendientes', course: '4ºESO', title: 'Matemáticas pendientes' },
])
const scheduleMathSubjects = Object.freeze([...mathSubjects, ...scheduleOnlyMathSubjects])
const scheduleSubjectsById = new Map(scheduleMathSubjects.map((subject) => [subject.id, subject]))
const isAppleTouchDevice = /iPad|iPhone|iPod/.test(navigator.userAgent || '')
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const exerciseBatchSize = isAppleTouchDevice ? 6 : 9
let lastExerciseDocument = null
let exerciseScrollFrame = 0
let exerciseScrollRequested = false

const monthLabel = computed(() => new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(shownMonth.value))
const activeMathSubjectNodeIds = computed(() => (
  activeMathSubjectId.value ? mathConceptSubjectSelections.value[activeMathSubjectId.value] || [] : []
))
const weekDays = computed(() => {
  const date = new Date(shownMonth.value)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return Array.from({ length: 5 }, (_, index) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + index))
})
const calendarTitle = computed(() => {
  if (calendarMode.value === 'month') return monthLabel.value
  if (calendarMode.value === 'year') return `Curso ${academicMonths.value[0].getFullYear()} / ${academicMonths.value[9].getFullYear()}`
  const months = [...new Set(weekDays.value.map((date) => new Intl.DateTimeFormat('es-ES', { month: 'long' }).format(date)))]
  return months.map((month) => month.charAt(0).toUpperCase() + month.slice(1)).join(' / ')
})
const scheduleModules = computed(() => scheduleTimePoints.value.slice(0, -1).map((start, index) => {
  const end = scheduleTimePoints.value[index + 1]
  const minutes = timeToMinutes(end) - timeToMinutes(start)
  return { start, end, minutes, break: minutes <= 25 }
}))
function calendarNotificationTeachingDay(date) {
  const entry = schoolCalendarEntryForDate(date)
  if (!entry || entry.lectivo !== false) return true
  if (!entry.cursos?.length) return false
  return !teacherGroups.value.length || teacherGroups.value.some((group) => !calendarEntryAppliesToGroup(entry, group))
}
function calendarNotificationEndOfDay(date) {
  const dayIndex = (date.getDay() + 6) % 7
  const ends = scheduleBlocks.value.filter((block) => block.dayIndex === dayIndex).map((block) => scheduleModules.value[block.moduleIndex]?.end).filter(Boolean).sort()
  return ends.at(-1) || scheduleModules.value.at(-1)?.end || '15:00'
}
function getMonthDays(date) {
  const year = date.getFullYear()
  const month = date.getMonth()
  const firstDay = (new Date(year, month, 1).getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  return Array.from({ length: Math.ceil((firstDay + daysInMonth) / 7) * 7 }, (_, index) => {
    const day = index - firstDay + 1
    return day > 0 && day <= daysInMonth ? day : null
  })
}
const calendarDays = computed(() => getMonthDays(shownMonth.value))
const academicMonths = computed(() => {
  const startYear = shownMonth.value.getMonth() >= 7 ? shownMonth.value.getFullYear() : shownMonth.value.getFullYear() - 1
  return Array.from({ length: 10 }, (_, index) => new Date(startYear, 8 + index, 1))
})

const filteredExercises = computed(() => {
  const search = String(exerciseSearchQuery.value || '').trim().toLocaleLowerCase('es')
  const terminalFilterIds = terminalConceptIds(JSON.parse(exerciseSearchConceptKey.value))
  const matches = exercises.value.filter((exercise) => {
    const matchesSearch = !search
      || exerciseStatementText(exercise).toLocaleLowerCase('es').includes(search)
    if (!matchesSearch) return false
    if (!matchesExerciseStatusFilters({
      complete: appliedExerciseStatus.completeness === 'all' ? false : searchExerciseReadiness(exercise).complete,
      published: hasPublishedExerciseVersion(exercise),
      solutionOrigin: appliedExerciseStatus.solution === 'all' ? null : exerciseSolutionOrigin(exercise, searchExerciseVersionIndex(exercise)),
    }, appliedExerciseStatus)) return false
    if (exerciseSearchCourse.value && exercise.curriculum.course !== exerciseSearchCourse.value) return false
    if (exerciseSearchSubject.value && exercise.curriculum.subjectId !== exerciseSearchSubject.value) return false
    if (appliedExerciseStatus.competencial && !exercise.curriculum.competencial) return false
    if (terminalFilterIds.length) {
      const closure = exerciseConceptClosure(exercise.curriculum.conceptIds)
      if (!terminalFilterIds.some((id) => closure.has(id))) return false
    }
    return true
  })
  return sortExercises(matches, exerciseSortMode.value, searchExerciseVersionIndex)
})
const visibleFilteredExercises = computed(() => filteredExercises.value.slice(0, exerciseResultTarget.value))
const filteredVariantCount = computed(() => filteredExercises.value.reduce((sum, exercise) => sum + (Array.isArray(exercise.variaciones) ? exercise.variaciones.length : 0), 0))
const hasMoreExerciseResults = computed(() => hasMoreExercises.value || filteredExercises.value.length > exerciseResultTarget.value)
const activeMathExerciseCountByConcept = computed(() => countExercisesByConcept(activeMathSubjectId.value
  ? exercises.value.filter((exercise) => exercise.curriculum.subjectId === activeMathSubjectId.value)
  : exercises.value))
const editorExerciseCountByConcept = computed(() => countExercisesByConcept(exercises.value.filter((exercise) => (
  !exerciseEditor.value.curriculum.subjectId || exercise.curriculum.subjectId === exerciseEditor.value.curriculum.subjectId
))))
const searchExerciseCountByConcept = computed(() => countExercisesByConcept(exercises.value.filter((exercise) => (
  (!exerciseSearchCourse.value || exercise.curriculum.course === exerciseSearchCourse.value)
  && (!exerciseSearchSubject.value || exercise.curriculum.subjectId === exerciseSearchSubject.value)
))))
const activeMathSubjectTitle = computed(() => mathSubjectsById.get(activeMathSubjectId.value)?.title || 'Matemáticas')
const exerciseEditorCurriculumLabel = computed(() => exerciseCurriculumLabel(exerciseEditor.value))
const exerciseSearchFilterCount = computed(() => Number(Boolean(exerciseSearchCurriculum.value.course))
  + Number(Boolean(exerciseSearchCurriculum.value.subjectId))
  + exerciseSearchCurriculum.value.conceptIds.length
  + Number(Boolean(exerciseSearchCurriculum.value.competencial))
  + Number(exerciseSearchCompleteness.value !== 'all')
  + Number(exerciseSearchPublication.value !== 'all')
  + Number(exerciseSearchSolution.value !== 'all'))
const selectedExercise = computed(() => exercises.value.find((exercise) => exercise.id === selectedExerciseId.value) || null)
const isEditingPersistedExercise = computed(() => Boolean(
  exerciseEditor.value.id && exercises.value.some((exercise) => exercise.id === exerciseEditor.value.id),
))
const activeExerciseVersion = computed(() => selectedExerciseVersion.value === 0
  ? exerciseEditor.value
  : exerciseEditor.value.variaciones[selectedExerciseVersion.value - 1] || exerciseEditor.value)
const activeExerciseCode = computed(() => activeExerciseVersion.value.enunciado || '')
const activeExerciseFiles = computed(() => versionImageFiles(exerciseEditor.value, activeExerciseVersion.value))
const exerciseVisuals = reactive(useExerciseImages({
  exercise: exerciseEditor,
  selectedVersion: selectedExerciseVersion,
  model: selectedAiModel,
  teacherReady: computed(() => authRole.value === 'teacher' && isAppCheckConfigured),
  configuredModels: computed(() => Array.isArray(teacherProfile.value.modelos) ? teacherProfile.value.modelos : defaultAiModels),
  nextImageNumber: nextExerciseImageNumber,
  compileCandidate: (code, files) => compilePdfBlob(hasExerciseSolutions(code) ? resolvedLatex(code) : code, exercisePreambleName(), exerciseImageAssets(files), hasExerciseSolutions(code) ? exerciseRenderProfiles.solved : exerciseRenderProfiles.statement),
  applyCode: async (version, code) => {
    clearVersionPreview(version)
    version.enunciado = code
    version.structure = mergeExerciseStructure(parseExerciseLatex(code), version.structure || {})
    version.renderedLatex = ''
    version.compilation = { ...(version.compilation || {}), status: 'outdated' }
    mountLatexEditor()
    await compileExercisePreviews(code, exercisePreambleName())
  },
}))
watch(() => exerciseVisuals.catalog, (models) => { aiCapabilities.value = models }, { immediate: true })
const activeExerciseStructure = computed(() => activeExerciseVersion.value.structure || parseExerciseLatex(activeExerciseCode.value))
const activeExerciseHasSections = computed(() => activeExerciseStructure.value.apartados.length > 0)
const compiledPdfUrl = computed(() => activeExerciseVersion.value.previewPdf?.enunciado || activeExerciseVersion.value.pdf?.enunciado || '')
const compiledSolutionPdfUrl = computed(() => activeExerciseVersion.value.previewPdf?.resuelto || activeExerciseVersion.value.pdf?.resuelto || '')
const activeCompletePdfUrl = computed(() => exercisePreviewTab.value === 'solution' ? compiledSolutionPdfUrl.value : compiledPdfUrl.value)
const segmentedExercisePreview = computed(() => activeExerciseHasSections.value && exercisePreviewMode.value === 'segmented')
const hasLatexChanges = computed(() => activeExerciseCode.value !== (activeExerciseVersion.value.renderedLatex || ''))
const activeExercisePdfUrl = computed(() => exercisePreviewTab.value === 'statement'
  ? compiledPdfUrl.value
  : compiledSolutionPdfUrl.value)
const exerciseCompilationLabel = computed(() => ({
  outdated: 'Cambios sin compilar',
  queued: 'En cola',
  compiling: 'Compilando',
  error: 'Error de compilación',
}[exerciseCompilationStatus.value] || 'PDF actualizado'))
const selectedTemplate = computed(() => templates.value.find((template) => template.id === selectedTemplateId.value) || null)
const preambleOptions = computed(() => templates.value.filter((template) => template.archivo && !isInternalTemplate(template)))
const visibleTemplates = computed(() => templates.value.filter((template) => !isInternalTemplate(template)))

const scheduleSubjectOptions = Object.freeze(scheduleMathSubjects.map((subject) => ({
  title: `${subject.course} — ${subject.title}`,
  value: subject.id,
  course: subject.course,
  subject: subject.title,
})))
const filteredScheduleSubjectOptions = computed(() => {
  const course = scheduleCourseLevel(scheduleForm.value.course)
  if (!course) return scheduleSubjectOptions
  return scheduleSubjectOptions
    .filter((option) => option.course === course)
    .map((option) => ({ ...option, title: option.subject }))
})
const scheduleAssignmentOptions = computed(() => scheduleForm.value.course.trim()
  ? [
      ...filteredScheduleSubjectOptions.value,
      ...scheduleTutorOptions.map((option) => ({
        ...option,
        value: option.value,
        subject: option.title,
        isTutor: true,
      })),
    ]
  : [])
const scheduleAssignmentValue = computed({
  get: () => scheduleForm.value.tutorType || scheduleForm.value.subjectId,
  set: (value) => selectScheduleAssignment(value),
})
const scheduleSegmentTypeOptions = Object.freeze([
  { title: 'Actividad complementaria', value: 'actividad-complementaria', color: '#2F6F4E' },
  { title: 'Guardia', value: 'guardia', color: '#B85C1E' },
  { title: 'Guardia de Patio', value: 'guardia-patio', color: '#B85C1E' },
  { title: 'Guardia de Biblioteca', value: 'guardia-biblioteca', color: '#B85C1E' },
  { title: 'Apoyo a Guardia', value: 'apoyo-guardia', color: '#806A00' },
  { title: 'Atención a familias', value: 'atencion-familias', color: '#B78F00' },
  { title: 'Reunión de Departamento', value: 'reunion-departamento', color: '#315F94' },
  { title: 'Reunión de Tutores', value: 'reunion-tutores', color: '#674C8F' },
])
const scheduleTutorOptions = Object.freeze([
  { title: 'Tutoría Individual', value: 'tutoria-individual' },
  { title: 'Tutoría con grupo', value: 'tutoria-grupo' },
])
const canSaveScheduleBlock = computed(() => (
  scheduleForm.value.course.trim()
    ? Boolean(scheduleForm.value.subjectId)
    : Boolean(scheduleForm.value.nonTeachingKind)
))
const hasSelectedScheduleBlock = computed(() => selectedSlot.value
  && Boolean(scheduleBlock(selectedSlot.value.dayIndex, selectedSlot.value.moduleIndex)))
const scheduleSubjectColors = Object.freeze({
  '1eso-matematicas': '#E8F0FB',
  '2eso-matematicas': '#D8E5F7',
  '3eso-matematicas': '#C5D8F0',
  '4eso-matematicas-a': '#AEC8E7',
  '4eso-matematicas-b': '#9AB8DC',
  '1bto-matematicas-i': '#7FA5D1',
  '1bto-matematicas-ccss-i': '#6F96C5',
  '2bto-matematicas-ii': '#557FB4',
  '2bto-matematicas-ccss-ii': '#416C9F',
})
const courseCalendarEventOptions = Object.freeze([
  { title: 'Inicio de curso', value: 'inicio-curso', color: '#D8E5F7', requiresCourses: true, lectivo: true },
  { title: 'Fin de curso', value: 'fin-curso', color: '#315F94', requiresCourses: true, lectivo: true },
  { title: 'Evaluación', value: 'evaluacion', color: '#4B74A8', requiresCourses: true, lectivo: true },
  { title: 'Examen', value: 'examen', color: '#D8E5F7', requiresCourses: true, lectivo: true },
  { title: 'Salida', value: 'salida', color: '#F2D56B', requiresCourses: true, lectivo: true },
  { title: 'Claustro', value: 'claustro', color: '#956F55', requiresCourses: false, lectivo: true },
  { title: 'Festivo', value: 'festivo', color: '#BFE88D', requiresCourses: false, lectivo: false },
  { title: 'Libre disposición', value: 'libre-disposicion', color: '#F2A36F', requiresCourses: false, lectivo: false },
  { title: 'Baja', value: 'baja', color: '#D96868', requiresCourses: false, lectivo: false },
  { title: 'Servicio especial', value: 'servicio-especial', color: '#8065A8', requiresCourses: false, lectivo: true },
])

const academicCalendarYear = computed(() => {
  const first = academicMonths.value[0]
  return `${first.getFullYear()}-${first.getFullYear() + 1}`
})
const academicCalendarCourseOptions = computed(() => groups.value
  .map((group) => ({
    title: [group.title, group.subtitle].filter(Boolean).join(' · '),
    groupName: group.title,
    value: group.id,
  })))
const selectedCourseCalendarEvent = computed(() => courseCalendarEventOptions.find((event) => event.value === courseCalendarForm.value.eventKey) || null)
const canSaveCourseCalendarDay = computed(() => Boolean(
  selectedCourseCalendarEvent.value
  && (!selectedCourseCalendarEvent.value.requiresCourses || courseCalendarForm.value.cursos.length > 0),
))
const selectedCourseCalendarDateLabel = computed(() => {
  const [year, month, day] = String(selectedCourseCalendarDate.value || '').split('-').map(Number)
  if (!year || !month || !day) return 'Configurar día'
  const label = new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(year, month - 1, day))
  return `Configurar ${label}`
})

function emptyCourseCalendarForm() {
  return { typeId: null, eventKey: null, color: '', lectivo: true, mensaje: '', cursos: [] }
}

function normalizeSchoolCalendar(value) {
  const types = Array.isArray(value?.types) ? value.types.map((type) => ({
    id: type.id || createGroupId(),
    eventKey: String(type.eventKey || ''),
    title: String(type.title || ''),
    color: type.color || '#E7F5C9',
    lectivo: type.lectivo !== false,
    mensaje: String(type.mensaje || ''),
    cursos: Array.isArray(type.cursos) ? [...type.cursos] : [],
  })) : []
  const validIds = new Set(types.map((type) => type.id))
  const days = Object.fromEntries(Object.entries(value?.days || {}).filter(([, typeId]) => validIds.has(typeId)))
  return { types, days }
}

function academicCalendarKey(month, day) {
  if (!day) return ''
  const date = new Date(month.getFullYear(), month.getMonth(), day)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function academicCalendarEntry(month, day) {
  const typeId = schoolCalendar.value.days?.[academicCalendarKey(month, day)]
  return (schoolCalendar.value.types || []).find((type) => type.id === typeId) || null
}

function schoolCalendarEntryForDate(date) {
  if (!date) return null
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const typeId = schoolCalendar.value.days?.[key]
  return (schoolCalendar.value.types || []).find((type) => type.id === typeId) || null
}

function schoolCalendarWeekendEntry(date) {
  return date && (date.getDay() === 0 || date.getDay() === 6)
    ? { eventKey: 'festivo', title: 'Festivo', color: '#BFE88D', lectivo: false, mensaje: '', cursos: [] }
    : null
}

function displayedSchoolCalendarEntry(date) {
  return schoolCalendarEntryForDate(date) || schoolCalendarWeekendEntry(date)
}

function calendarTypeCourses(entry) {
  if (!entry?.cursos?.length) return ''
  return entry.cursos.map((id) => academicCalendarCourseOptions.value.find((course) => course.value === id)?.title || id).join(', ')
}

function courseCalendarEvent(entry) {
  return courseCalendarEventOptions.find((event) => event.value === entry?.eventKey) || null
}

function courseCalendarEntryTitle(entry) {
  return courseCalendarEvent(entry)?.title || entry?.title || 'Evento'
}

function courseCalendarTooltipLines(entry) {
  if (!entry) return []
  const title = courseCalendarEntryTitle(entry)
  const courseLines = (entry.cursos || []).map((id) => {
    const course = academicCalendarCourseOptions.value.find((option) => option.value === id)
    return `${title} ${course?.groupName || course?.title || id}`
  })
  return [
    ...(courseLines.length ? courseLines : [title]),
    ...(entry.mensaje ? [entry.mensaje] : []),
  ]
}

function calendarEntryColor(entry) {
  return courseCalendarEvent(entry)?.color || entry?.color || '#E7F5C9'
}

function readableTextColor(backgroundColor) {
  const hex = String(backgroundColor || '').trim().replace('#', '')
  const normalized = hex.length === 3 ? hex.split('').map((character) => character + character).join('') : hex
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return '#173452'
  const channels = [0, 2, 4].map((offset) => {
    const value = Number.parseInt(normalized.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  const darkForegroundLuminance = 0.00655
  const contrastWithWhite = 1.05 / (luminance + 0.05)
  const contrastWithDark = (luminance + 0.05) / (darkForegroundLuminance + 0.05)
  return contrastWithWhite >= contrastWithDark ? '#FFFFFF' : '#071421'
}

function courseCalendarTooltipStyle(entry) {
  const backgroundColor = calendarEntryColor(entry)
  return {
    '--school-calendar-tooltip-background': backgroundColor,
    '--school-calendar-tooltip-foreground': readableTextColor(backgroundColor),
  }
}

function academicCalendarDayStyle(month, day) {
  if (!day) return undefined
  const entry = displayedSchoolCalendarEntry(new Date(month.getFullYear(), month.getMonth(), day))
  if (!entry) return undefined
  const backgroundColor = calendarEntryColor(entry)
  return {
    backgroundColor,
    color: readableTextColor(backgroundColor),
    '--academic-day-color': backgroundColor,
  }
}

function openCourseCalendarDialog(month, day) {
  if (!courseCalendarConfigMode.value || !day) return
  const clickedDate = new Date(month.getFullYear(), month.getMonth(), day)
  if (clickedDate.getDay() === 0 || clickedDate.getDay() === 6) return
  const key = academicCalendarKey(month, day)
  const entry = academicCalendarEntry(month, day)
  selectedCourseCalendarDate.value = key
  courseCalendarForm.value = entry ? { ...entry, cursos: [...(entry.cursos || [])] } : emptyCourseCalendarForm()
  courseCalendarDialog.value = true
}

function selectCourseCalendarEvent(eventKey) {
  const event = courseCalendarEventOptions.find((option) => option.value === eventKey)
  if (!event) return
  courseCalendarForm.value = {
    ...courseCalendarForm.value,
    eventKey: event.value,
    title: event.title,
    color: event.color,
    lectivo: event.lectivo,
    cursos: event.requiresCourses ? courseCalendarForm.value.cursos : [],
  }
}

async function saveCourseCalendarDay() {
  if (!selectedCourseCalendarDate.value || !canSaveCourseCalendarDay.value) return
  const form = courseCalendarForm.value
  const event = selectedCourseCalendarEvent.value
  const previousTypeId = schoolCalendar.value.days?.[selectedCourseCalendarDate.value]
  const typeId = createGroupId()
  const type = {
    id: typeId,
    eventKey: event.value,
    title: event.title,
    color: event.color,
    lectivo: event.lectivo,
    mensaje: String(form.mensaje || '').trim(),
    cursos: event.requiresCourses ? [...new Set(form.cursos || [])] : [],
  }
  const previous = schoolCalendar.value
  const days = { ...(previous.days || {}), [selectedCourseCalendarDate.value]: typeId }
  const stillUsedTypeIds = new Set(Object.values(days))
  const types = [
    ...(previous.types || []).filter((item) => item.id !== previousTypeId || stillUsedTypeIds.has(item.id)),
    type,
  ]
  schoolCalendar.value = { types, days }
  try {
    await updateDoc(teacherDocument.value, {
      [`calendariosEscolares.${academicCalendarYear.value}`]: schoolCalendar.value,
    })
    courseCalendarDialog.value = false
  } catch (error) {
    schoolCalendar.value = previous
    firestoreError.value = 'No se ha podido guardar la configuración del calendario escolar.'
    console.error('Error al guardar calendario escolar:', error)
  }
}

async function clearCourseCalendarDay() {
  if (!selectedCourseCalendarDate.value) return
  const previous = schoolCalendar.value
  const days = { ...(previous.days || {}) }
  const removedTypeId = days[selectedCourseCalendarDate.value]
  delete days[selectedCourseCalendarDate.value]
  const usedTypeIds = new Set(Object.values(days))
  const types = (previous.types || []).filter((type) => type.id !== removedTypeId || usedTypeIds.has(type.id))
  schoolCalendar.value = { types, days }
  try {
    await updateDoc(teacherDocument.value, {
      [`calendariosEscolares.${academicCalendarYear.value}`]: schoolCalendar.value,
    })
    courseCalendarDialog.value = false
  } catch (error) {
    schoolCalendar.value = previous
    firestoreError.value = 'No se ha podido limpiar el día del calendario escolar.'
    console.error('Error al limpiar día del calendario escolar:', error)
  }
}

function emptyScheduleForm() {
  return { id: null, type: 'nonTeaching', nonTeachingKind: null, tutorType: null, groupId: null, course: '', subjectId: null, subject: '', classroom: '', color: null }
}

function scheduleSubjectId(course, subject) {
  const normalizedCourse = String(course || '').trim().replace(/\s+[A-Z]$/u, '')
  const normalizedSubject = String(subject || '').trim()
  return scheduleMathSubjects.find((candidate) => (
    candidate.course === normalizedCourse && candidate.title === normalizedSubject
  ))?.id || null
}

function scheduleCourseLevel(groupName) {
  const normalizedGroup = String(groupName || '').toLocaleUpperCase('es').replace(/\s+/gu, '')
  if (!normalizedGroup) return null
  return [...new Set(mathSubjects.map((subject) => subject.course))]
    .find((course) => normalizedGroup.startsWith(course.toLocaleUpperCase('es').replace(/\s+/gu, ''))) || null
}

function updateScheduleCourse(groupName) {
  const course = scheduleCourseLevel(groupName)
  if (!String(groupName || '').trim()) {
    selectScheduleSubject(null)
    return
  }
  scheduleForm.value.type = 'teaching'
  scheduleForm.value.nonTeachingKind = null
  if (!course || !scheduleForm.value.subjectId) return
  const selectedSubject = scheduleSubjectsById.get(scheduleForm.value.subjectId)
  if (selectedSubject?.course !== course) selectScheduleSubject(null)
}

function selectScheduleSubject(subjectId) {
  const selectedSubject = scheduleSubjectsById.get(subjectId)
  scheduleForm.value.subjectId = selectedSubject?.id || null
  scheduleForm.value.subject = selectedSubject?.title || ''
  scheduleForm.value.type = selectedSubject ? 'teaching' : 'nonTeaching'
  if (!selectedSubject) scheduleForm.value.tutorType = null
  scheduleForm.value.nonTeachingKind = selectedSubject ? null : scheduleForm.value.nonTeachingKind
  scheduleForm.value.color = scheduleColorFor(scheduleForm.value)
}

function selectScheduleAssignment(value) {
  const tutorOption = scheduleTutorOptions.find((option) => option.value === value)
  if (tutorOption) {
    const subjectId = scheduleForm.value.subjectId || filteredScheduleSubjectOptions.value[0]?.value || null
    const subject = scheduleSubjectsById.get(subjectId)
    scheduleForm.value.subjectId = subjectId
    scheduleForm.value.subject = subject?.title || ''
    scheduleForm.value.tutorType = tutorOption.value
    scheduleForm.value.type = 'teaching'
    scheduleForm.value.color = scheduleColorFor(scheduleForm.value)
    return
  }
  scheduleForm.value.tutorType = null
  selectScheduleSubject(value)
}

function scheduleSegmentType(valueOrTitle) {
  return scheduleSegmentTypeOptions.find((option) => (
    option.value === valueOrTitle || option.title === valueOrTitle
  )) || null
}

function selectScheduleSegmentType(segmentType) {
  scheduleForm.value.nonTeachingKind = scheduleSegmentType(segmentType)?.value || null
  scheduleForm.value.type = 'nonTeaching'
  scheduleForm.value.subjectId = null
  scheduleForm.value.subject = ''
  scheduleForm.value.color = scheduleColorFor(scheduleForm.value)
}

function scheduleColorFor(block = {}) {
  if (block.subjectId && scheduleSubjectColors[block.subjectId]) {
    const base = scheduleSubjectColors[block.subjectId]
    if (block.tutorType) {
      const hex = base.replace('#', '')
      const channels = [0, 2, 4].map((offset) => Math.round(Number.parseInt(hex.slice(offset, offset + 2), 16) * 0.48))
      return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
    }
    return base
  }
  return scheduleSegmentType(block.nonTeachingKind)?.color
    || scheduleSegmentType(block.course)?.color
    || '#536273'
}

function scheduleTextColor(backgroundColor) {
  const hex = String(backgroundColor || '').replace('#', '')
  if (!/^[0-9a-f]{6}$/iu.test(hex)) return '#19375f'
  const [red, green, blue] = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
  const luminance = (0.2126 * red) + (0.7152 * green) + (0.0722 * blue)
  return luminance < 0.56 ? '#ffffff' : '#19375f'
}

function scheduleCellStyle(block) {
  if (!block) return undefined
  return {
    '--schedule-color': block.color,
    '--schedule-text-color': scheduleTextColor(block.color),
  }
}

function emptyExercise() {
  const structure = parseExerciseLatex('')
  return {
    id: null,
    schemaVersion: 4,
    revision: 0,
    enunciado: '',
    tags: [],
    aiInstructions: '',
    curriculum: emptyCurriculum(),
    archivos: [],
    pdf: emptyPdfPair(),
    solucionIA: false,
    variaciones: [],
    previewPdf: null,
    renderedLatex: '',
    compilation: { status: 'ready', requestedRevision: 0, readyRevision: 0, error: null },
    analysis: { valid: true, ambiguous: false },
    structure,
  }
}

function emptyCurriculum() {
  return { course: null, subjectId: null, conceptIds: [], competencial: false }
}

function normalizeCurriculum(curriculum = {}) {
  const subject = mathSubjectsById.get(curriculum.subjectId)
  const course = subject?.course || (typeof curriculum.course === 'string' ? curriculum.course : null)
  return {
    course,
    subjectId: subject?.id || null,
    conceptIds: [...new Set(Array.isArray(curriculum.conceptIds)
      ? curriculum.conceptIds.filter((id) => typeof id === 'string')
      : [])],
    competencial: Boolean(curriculum.competencial),
  }
}

function exerciseImageExtension(file = {}) {
  const mimeExtensions = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'application/pdf': 'pdf',
  }
  if (mimeExtensions[file.type]) return mimeExtensions[file.type]
  const sourceName = file.originalName || file.nombre || file.name || file.path || ''
  const extension = sourceName.match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/)?.[1]?.toLowerCase()
  if (extension === 'jpeg') return 'jpg'
  return ['png', 'jpg', 'pdf'].includes(extension) ? extension : ''
}

function normalizeExerciseFiles(files) {
  const usedNames = new Set()
  let nextNumber = 1
  return (Array.isArray(files) ? files : [])
    .filter((file) => file && typeof file.path === 'string' && typeof file.url === 'string')
    .map((file) => {
      let latexName = /^imagen[1-9]\d*$/.test(file.latexName || '') ? file.latexName : ''
      if (!latexName || usedNames.has(latexName)) {
        while (usedNames.has(`imagen${nextNumber}`)) nextNumber += 1
        latexName = `imagen${nextNumber}`
      }
      usedNames.add(latexName)
      nextNumber = Math.max(nextNumber, Number(latexName.slice(6)) + 1)
      const extension = exerciseImageExtension(file) || 'png'
      const compilerName = `${latexName}.${extension}`
      return {
        id: file.id || file.path,
        nombre: compilerName,
        originalName: file.originalName || file.nombre || file.name || file.path.split('/').at(-1),
        latexName,
        compilerName,
        path: file.path,
        url: file.url,
        type: file.type || (extension === 'pdf' ? 'application/pdf' : `image/${extension === 'jpg' ? 'jpeg' : extension}`),
        size: Number(file.size) || 0,
        ...(file.pendingDataUrl ? { pendingDataUrl: file.pendingDataUrl } : {}),
        ...(file.generated ? { generated: true, generation: imageGenerationMetadata(file.generation), variantId: file.variantId || '' } : {}),
      }
    })
}

function emptyPdfPair() {
  return { enunciado: '', resuelto: null }
}

function normalizePdfPair(pdf) {
  if (typeof pdf === 'string') return { enunciado: pdf, resuelto: null }
  return {
    enunciado: pdfReferenceUrl(pdf?.statement || pdf?.enunciado),
    resuelto: pdfReferenceUrl(pdf?.solved || pdf?.resuelto) || null,
  }
}

function normalizePdfLayout(pdf) {
  if (!pdf || typeof pdf !== 'object') return { enunciado: 0, resuelto: 0 }
  return {
    enunciado: pdfReferenceAspectRatio(pdf.statement || pdf.enunciado),
    resuelto: pdfReferenceAspectRatio(pdf.solved || pdf.resuelto),
  }
}

function normalizeExercisePreview(preview = {}) {
  const raw = preview?.statement || preview?.enunciado || null
  if (!raw) return { enunciado: null }
  if (typeof raw === 'string') return { enunciado: { url: raw, sourceUrl: '' } }
  return {
    enunciado: {
      url: raw.url || raw.downloadUrl || '',
      storagePath: raw.storagePath || '',
      sourceUrl: raw.sourceUrl || '',
      width: Number(raw.width) || 0,
      height: Number(raw.height) || 0,
      aspectRatio: Number(raw.aspectRatio) || 0,
    },
  }
}

const pendingPdfMetricWrites = new Set()

async function rememberExercisePdfMetrics(exercise, metrics = {}) {
  const aspectRatio = Number(metrics.aspectRatio) || 0
  const width = Number(metrics.width) || 0
  const height = Number(metrics.height) || 0
  if (!exercise?.id || aspectRatio <= 0) return
  if (!exercise.pdfLayout) exercise.pdfLayout = { enunciado: 0, resuelto: 0 }
  const alreadyStored = exercise.pdfLayout.enunciado > 0
  exercise.pdfLayout.enunciado = aspectRatio
  if (alreadyStored || width <= 0 || height <= 0 || pendingPdfMetricWrites.has(exercise.id)) return

  pendingPdfMetricWrites.add(exercise.id)
  try {
    await updateDoc(doc(db, 'ejercicios', exercise.id), {
      'pdf.statement.width': width,
      'pdf.statement.height': height,
      'pdf.statement.aspectRatio': aspectRatio,
    })
  } catch (error) {
    console.warn('No se han podido guardar las dimensiones del PDF:', error)
  } finally {
    pendingPdfMetricWrites.delete(exercise.id)
  }
}

function normalizeVariation(variation = {}) {
  const structured = Number(variation.schemaVersion) >= 3 && variation.statement
  const structure = structured
    ? exerciseStructureFromDocument(variation)
    : mergeExerciseStructure(parseExerciseLatex(variation.codigo || variation.latex || variation.enunciado || ''), variation)
  const code = structured
    ? buildExerciseLatex(structure, { preserveApartadosEnvironment: true })
    : variation.codigo || variation.latex || variation.enunciado || ''
  const pdf = normalizePdfPair(variation.pdf || {
    enunciado: variation.pdfenunciadocompleto,
    resuelto: variation.pdfsolucioncompleto,
  })
  const pdfLayout = normalizePdfLayout(variation.pdf)
  return {
    ...variation,
    _trainingSource: variation._trainingSource || variation,
    id: variation.id || crypto.randomUUID(),
    ...(Array.isArray(variation.archivos) ? { archivos: normalizeExerciseFiles(variation.archivos) } : {}),
    enunciado: code,
    modelo: variation.modelo || '',
    pdf,
    pdfLayout,
    preview: normalizeExercisePreview(variation.preview),
    structure: mergeExerciseStructure(structure, { ...variation, pdf }),
    previewPdf: null,
    renderedLatex: pdf.enunciado ? code : '',
    analysis: { valid: true, ambiguous: false },
  }
}

function normalizeExercise(exercise) {
  const structured = Number(exercise.schemaVersion) >= 3 && exercise.statement
  const sourceStructure = structured
    ? exerciseStructureFromDocument(exercise)
    : mergeExerciseStructure(parseExerciseLatex(exercise.codigo || exercise.latex || exercise.enunciado || ''), exercise)
  const code = structured
    ? buildExerciseLatex(sourceStructure, { preserveApartadosEnvironment: true })
    : exercise.codigo || exercise.latex || exercise.enunciado || ''
  const pdf = normalizePdfPair(exercise.pdf || {
    enunciado: exercise.pdfenunciadocompleto,
    resuelto: exercise.pdfsolucioncompleto,
  })
  const pdfLayout = normalizePdfLayout(exercise.pdf)
  const structure = mergeExerciseStructure(sourceStructure, { ...exercise, pdf })
  const curriculum = normalizeCurriculum({
    ...exercise.curriculum,
    conceptIds: structure.apartados.length
      ? structure.contenidos
      : structure.contenidos.length ? structure.contenidos : exercise.curriculum?.conceptIds,
  })
  return {
    ...exercise,
    _trainingSource: exercise._trainingSource || exercise,
    enunciado: code,
    tags: normalizeTags(exercise.tags),
    curriculum,
    archivos: normalizeExerciseFiles(exercise.archivos),
    pdf,
    pdfLayout,
    preview: normalizeExercisePreview(exercise.preview),
    structure,
    solucionIA: Boolean(exercise.solucionIA),
    variaciones: Array.isArray(exercise.variaciones) ? exercise.variaciones.map((variation, index) => ({ ...normalizeVariation(variation), sourceVariationIndex: index })) : [],
    previewPdf: null,
    renderedLatex: pdf.enunciado ? code : '',
    analysis: { valid: true, ambiguous: false },
  }
}

function conceptAncestors(conceptId) {
  const nodesById = new Map(mathConceptNodes.value.map((node) => [node.id, node]))
  const ids = []
  let current = nodesById.get(conceptId)
  while (current) {
    ids.push(current.id)
    current = current.parentId ? nodesById.get(current.parentId) : null
  }
  return ids
}

function exerciseConceptClosure(conceptIds = []) {
  const closure = new Set()
  conceptIds.forEach((conceptId) => conceptAncestors(conceptId).forEach((id) => closure.add(id)))
  return closure
}

function terminalConceptIds(conceptIds = []) {
  const selected = [...new Set(conceptIds)]
  return selected.filter((id) => !selected.some((otherId) => (
    otherId !== id && conceptAncestors(otherId).includes(id)
  )))
}

function countExercisesByConcept(sourceExercises) {
  const exerciseIdsByConcept = new Map()
  sourceExercises.forEach((exercise) => {
    exerciseConceptClosure(exercise.curriculum.conceptIds).forEach((conceptId) => {
      if (!exerciseIdsByConcept.has(conceptId)) exerciseIdsByConcept.set(conceptId, new Set())
      exerciseIdsByConcept.get(conceptId).add(exercise.id)
    })
  })
  return Object.fromEntries([...exerciseIdsByConcept].map(([conceptId, ids]) => [conceptId, ids.size]))
}

function conceptTitlePath(conceptId) {
  const nodesById = new Map(mathConceptNodes.value.map((node) => [node.id, node]))
  const titles = []
  let current = nodesById.get(conceptId)
  while (current && current.id !== 'matematicas') {
    titles.unshift(current.title)
    current = current.parentId ? nodesById.get(current.parentId) : null
  }
  return titles
}

function conceptSelectionLabel(conceptIds = []) {
  const nodesById = new Map(mathConceptNodes.value.map((node) => [node.id, node]))
  const selectedIds = [...new Set(conceptIds)].filter((id) => nodesById.has(id) && id !== 'matematicas')
  const isAncestorOf = (ancestorId, candidateId) => {
    let current = nodesById.get(candidateId)
    while (current?.parentId) {
      if (current.parentId === ancestorId) return true
      current = nodesById.get(current.parentId)
    }
    return false
  }
  // El selector guarda también los ascendientes para mantener la selección del mapa.
  // Para la etiqueta solo deben aparecer los conceptos más específicos.
  const terminalIds = selectedIds.filter((id) => !selectedIds.some((otherId) => otherId !== id && isAncestorOf(id, otherId)))
  const paths = terminalIds.map(conceptTitlePath).filter((path) => path.length)
  if (!paths.length) return ''
  if (paths.length === 1) return paths[0].join(' · ')
  let commonLength = 0
  while (paths.every((path) => path[commonLength] && path[commonLength] === paths[0][commonLength])) commonLength += 1
  const prefix = paths[0].slice(0, commonLength)
  const alternatives = paths.map((path) => path.slice(commonLength).join(' › ') || path.at(-1))
  return [...prefix, `(${alternatives.join(' · ')})`].join(' · ')
}

function exerciseAiCurriculum() {
  const curriculum = normalizeCurriculum(exerciseEditor.value?.curriculum)
  if (!curriculum.subjectId) return null
  return {
    subjectId: curriculum.subjectId,
    course: curriculum.course,
    conceptPaths: terminalConceptIds(curriculum.conceptIds)
      .map((conceptId) => conceptTitlePath(conceptId))
      .filter((path) => path.length),
  }
}

function variationConceptIds() {
  const curriculum = normalizeCurriculum(exerciseEditor.value?.curriculum)
  const structure = exerciseEditor.value?.structure || {}
  return [...new Set([...(curriculum.conceptIds || []), ...(structure.contenidos || []), ...(structure.contenidosGenerales || []), ...(structure.apartados || []).flatMap((part) => part.contenidos || [])])]
}

function variationCurriculum() {
  const curriculum = normalizeCurriculum(exerciseEditor.value?.curriculum)
  const ids = variationConceptIds()
  return { subjectId: curriculum.subjectId || '', course: curriculum.course || '', conceptPaths: terminalConceptIds(ids).map((id) => conceptTitlePath(id)).filter((path) => path.length) }
}
const variationConceptContextReady = computed(() => Boolean(variationCurriculum().subjectId && variationCurriculum().conceptPaths.length))

function exerciseStyleConceptIds() {
  const curriculumIds = normalizeCurriculum(exerciseEditor.value?.curriculum).conceptIds
  const structure = activeExerciseVersion.value?.structure || {}
  const ids = [...new Set([...curriculumIds, ...(structure.contenidos || []), ...(structure.contenidosGenerales || []), ...(structure.apartados || []).flatMap(part => part.contenidos || [])])]
  return [...exerciseConceptClosure(ids)]
}

function exerciseCurriculumLabel(exercise) {
  const curriculum = normalizeCurriculum(exercise?.curriculum)
  const subject = mathSubjectsById.get(curriculum.subjectId)
  if (!curriculum.course || !subject) return 'Sin clasificar'
  const concepts = conceptSelectionLabel(curriculum.conceptIds)
  return `${curriculum.course} - ${subject.title}${concepts ? ` \\ ${concepts}` : ''}`
}

function exerciseSubjectLabel(exercise) {
  const curriculum = normalizeCurriculum(exercise?.curriculum)
  const subject = mathSubjectsById.get(curriculum.subjectId)
  return curriculum.course && subject ? `${curriculum.course} · ${subject.title}` : 'Sin asignatura'
}

function exerciseConceptLabel(exercise) {
  return compactExerciseConceptLabel(
    normalizeCurriculum(exercise?.curriculum).conceptIds,
    mathConceptNodes.value,
  )
}

function searchExerciseVersionIndex(exercise) {
  const selected = Number(exerciseSearchVersions.value[exercise?.id]) || 0
  return Math.min(Math.max(0, selected), exercise?.variaciones?.length || 0)
}

function setSearchExerciseVersion(exercise, version) {
  if (!exercise?.id) return
  exerciseSearchVersions.value[exercise.id] = Number(version) || 0
}

function searchExerciseVersion(exercise) {
  return exerciseVersion(exercise, searchExerciseVersionIndex(exercise)) || exercise
}

function searchExercisePublished(exercise) {
  const index = searchExerciseVersionIndex(exercise)
  const version = searchExerciseVersion(exercise)
  return index ? version.studentTrainingPublished === true : exercise.studentTrainingPublished === true
}

const trainingPublicationBusy = reactive({})
const exerciseReadinessCache = new WeakMap()
function searchExerciseReadiness(exercise, index = searchExerciseVersionIndex(exercise)) {
  const version = exerciseVersion(exercise, index) || exercise
  const source = version?._trainingSource || version
  if (!source || typeof source !== 'object') return trainingReadiness({}, { exerciseId: exercise.id, bucketName: storage.app.options.storageBucket, variant: index > 0 })
  const cached = exerciseReadinessCache.get(source)
  if (cached?.exerciseId === exercise.id && cached.variant === (index > 0)) return cached.result
  const readiness = trainingReadiness(source, { exerciseId: exercise.id, bucketName: storage.app.options.storageBucket, variant: index > 0 })
  const result = { ...readiness, missing: exerciseReadinessSummary(source, readiness) }
  exerciseReadinessCache.set(source, { exerciseId: exercise.id, variant: index > 0, result })
  return result
}
function searchExerciseVersionReadiness(exercise) {
  return Array.from({ length: (exercise?.variaciones?.length || 0) + 1 }, (_, index) => searchExerciseReadiness(exercise, index))
}
async function toggleStudentTrainingPublication(exercise, requestedVersion = null) {
  if (!exercise?.id || trainingPublicationBusy[exercise.id]) return
  const index = requestedVersion === null ? searchExerciseVersionIndex(exercise) : Number(requestedVersion)
  const version = exerciseVersion(exercise, index)
  if (!version) return
  const previous = index ? version.studentTrainingPublished === true : exercise.studentTrainingPublished === true
  const next = !previous
  trainingPublicationBusy[exercise.id] = true
  version.studentTrainingPublished = next
  try {
    await runTransaction(db, async (transaction) => {
      const reference = doc(db, 'ejercicios', exercise.id)
      const snapshot = await transaction.get(reference)
      if (!snapshot.exists()) throw new Error('El ejercicio ya no existe.')
      const stored = snapshot.data()
      const variations = (stored.variaciones || []).map((item) => ({ ...item, studentTrainingPublished: item.studentTrainingPublished === true }))
      if (index) {
        const position = variations.findIndex((item) => item.id === version.id)
        const target = position >= 0 ? position : (variations[index - 1] && !variations[index - 1].id ? index - 1 : -1)
        if (target < 0) throw new Error('La variante ya no existe.')
        variations[target] = { ...variations[target], id: version.id, studentTrainingPublished: next }
      }
      transaction.update(reference, { variaciones: variations, ...(!index ? { studentTrainingPublished: next } : {}) })
    })
    const current = exercises.value.find((item) => item.id === exercise.id)
    if (current) {
      current.variaciones.forEach((item) => { if (typeof item.studentTrainingPublished !== 'boolean') item.studentTrainingPublished = false })
      if (!index) current.studentTrainingPublished = next
      else if (current.variaciones[index - 1]) current.variaciones[index - 1].studentTrainingPublished = next
    }
  } catch (error) {
    const current = exercises.value.find((item) => item.id === exercise.id)
    if (current) (index ? current.variaciones[index - 1] : current).studentTrainingPublished = previous
    showAppErrorToast('No se ha podido cambiar la publicación para alumnos. Vuelve a intentarlo.')
    console.error('No se ha podido cambiar la publicación del ejercicio:', error)
  } finally { delete trainingPublicationBusy[exercise.id] }
}

function searchExercisePdf(exercise) {
  return searchExerciseVersion(exercise)?.pdf?.enunciado || ''
}

function searchExercisePdfAspectRatio(exercise) {
  return Number(searchExerciseVersion(exercise)?.pdfLayout?.enunciado) || 0
}

function searchExerciseThumbnail(exercise) {
  return searchExerciseThumbnailMetadata(exercise)?.url || ''
}

function searchExerciseThumbnailMetadata(exercise) {
  const version = searchExerciseVersion(exercise)
  const thumbnail = version?.preview?.enunciado
  if (!thumbnail?.url) return null
  return !thumbnail.sourceUrl || thumbnail.sourceUrl === version?.pdf?.enunciado
    ? thumbnail
    : null
}

function searchExerciseThumbnailAspectRatio(exercise) {
  const thumbnail = searchExerciseThumbnailMetadata(exercise)
  const storedRatio = Number(thumbnail?.aspectRatio) || 0
  if (storedRatio > 0) return storedRatio
  const width = Number(thumbnail?.width) || 0
  const height = Number(thumbnail?.height) || 0
  if (width > 0 && height > 0) return width / height
  return searchExercisePdfAspectRatio(exercise)
}

function searchExerciseThumbnailStyle(exercise) {
  const aspectRatio = searchExerciseThumbnailAspectRatio(exercise)
  return aspectRatio > 0 ? { aspectRatio: String(aspectRatio) } : undefined
}

function revealSearchExerciseThumbnail(event) {
  event.currentTarget?.parentElement?.classList.add('is-loaded')
}

const pendingExerciseThumbnailWrites = new Set()

async function persistExerciseThumbnail(exercise, payload = {}) {
  if (!exercise?.id || searchExerciseVersionIndex(exercise) !== 0 || !payload?.blob) return
  const sourceUrl = searchExercisePdf(exercise)
  if (!sourceUrl || payload.source !== sourceUrl || pendingExerciseThumbnailWrites.has(exercise.id)) return
  pendingExerciseThumbnailWrites.add(exercise.id)
  try {
    const bytes = new Uint8Array(await payload.blob.arrayBuffer())
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
    }
    const callable = httpsCallable(functions, 'saveExerciseThumbnail')
    const response = await callable({
      exerciseId: exercise.id,
      sourceUrl,
      imageBase64: btoa(binary),
      width: Number(payload.width) || 0,
      height: Number(payload.height) || 0,
      aspectRatio: Number(payload.aspectRatio) || searchExercisePdfAspectRatio(exercise),
    })
    const thumbnail = response.data
    exercise.preview = { ...(exercise.preview || {}), enunciado: thumbnail }
  } catch (error) {
    console.error('No se ha podido guardar la miniatura del ejercicio:', error)
  } finally {
    pendingExerciseThumbnailWrites.delete(exercise.id)
  }
}

function searchExerciseAuthors(exercise) {
  return exerciseVersionAuthors(exercise, searchExerciseVersionIndex(exercise))
}

const conceptMathDelimiterPattern = /(\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\])/g

function escapeConceptHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function exerciseConceptRichLabel(exercise) {
  const source = exerciseConceptLabel(exercise)
  let cursor = 0
  let rendered = ''
  conceptMathDelimiterPattern.lastIndex = 0
  for (const match of source.matchAll(conceptMathDelimiterPattern)) {
    rendered += escapeConceptHtml(source.slice(cursor, match.index))
    const expression = match[2] ?? match[3] ?? match[4] ?? match[5] ?? ''
    rendered += katex.renderToString(expression, {
      displayMode: false,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'html',
    })
    cursor = match.index + match[0].length
  }
  return rendered + escapeConceptHtml(source.slice(cursor))
}

async function syncExerciseConceptIndex(exerciseId, previousConceptIds = [], nextConceptIds = [], existingBatch = null) {
  const previousClosure = exerciseConceptClosure(previousConceptIds)
  const nextClosure = exerciseConceptClosure(nextConceptIds)
  const additions = [...nextClosure].filter((id) => !previousClosure.has(id))
  const removals = [...previousClosure].filter((id) => !nextClosure.has(id))
  if (!additions.length && !removals.length) return
  const batch = existingBatch || writeBatch(db)
  additions.forEach((conceptId) => {
    const conceptReference = doc(db, 'especialidades', 'Matemáticas', 'conceptos', conceptId)
    batch.set(conceptReference, { conceptId }, { merge: true })
    batch.set(doc(conceptReference, 'ejercicios', exerciseId), { exerciseId, conceptId })
  })
  removals.forEach((conceptId) => {
    const conceptReference = doc(db, 'especialidades', 'Matemáticas', 'conceptos', conceptId)
    batch.delete(doc(conceptReference, 'ejercicios', exerciseId))
  })
  if (!existingBatch) await batch.commit()
}

function emptyTemplate() {
  return { id: null, nombre: '', descripcion: '', codigo: '', archivo: '' }
}

function emptyTeacherCenter() {
  return { id: crypto.randomUUID(), curso: '', centro: '', descripcion: '', imagenes: [] }
}

function emptyTeacherAiModel() {
  return { id: crypto.randomUUID(), nombre: '', openRouterId: '', descripcion: '' }
}

function normalizeTeacherAiModels(models) {
  return (Array.isArray(models) ? models : defaultAiModels).slice(0, 40).map((model) => ({
    id: String(model?.id || crypto.randomUUID()),
    nombre: String(model?.nombre || model?.title || '').trim(),
    openRouterId: String(model?.openRouterId || model?.value || '').trim(),
    descripcion: String(model?.descripcion || model?.subtitle || '').trim(),
  })).filter((model) => model.nombre && model.openRouterId)
}

function normalizeTeacherProfile(profile) {
  const centros = Array.isArray(profile?.centros) ? profile.centros : []
  const firmas = Array.isArray(profile?.firmas) ? profile.firmas : []
  const modelos = normalizeTeacherAiModels(profile?.modelos)
  const requestedDefault = String(profile?.modeloPorDefecto || '').trim()
  return {
    centros: centros.map((center) => ({
      id: center.id || crypto.randomUUID(),
      curso: String(center.curso || center.cursoAcademico || ''),
      centro: String(center.centro || center.nombre || ''),
      descripcion: String(center.descripcion || ''),
      imagenes: Array.isArray(center.imagenes) ? center.imagenes.filter((image) => image?.url).map((image) => ({
        id: image.id || crypto.randomUUID(),
        nombre: image.nombre || 'Logo',
        url: image.url,
        path: image.path || '',
      })) : [],
    })),
    firmas: firmas.filter((image) => image?.url).map((image) => ({
      id: image.id || crypto.randomUUID(),
      nombre: image.nombre || 'Firma',
      url: image.url,
      path: image.path || '',
    })),
    modelos,
    estiloSoluciones: normalizeSolutionStyle(profile?.estiloSoluciones),
    estiloCompleto: typeof profile?.estiloCompleto === 'string' ? profile.estiloCompleto : '',
    modeloPorDefecto: modelos.some((model) => model.openRouterId === requestedDefault)
      ? requestedDefault
      : (modelos[0]?.openRouterId || ''),
  }
}

const teacherModelsValid = computed(() => {
  const models = teacherProfile.value.modelos || []
  const identifiers = models.map((model) => String(model.openRouterId || '').trim())
  return models.length > 0
    && models.every((model) => String(model.nombre || '').trim()
      && /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:/-]*$/iu.test(String(model.openRouterId || '').trim()))
    && new Set(identifiers).size === identifiers.length
})

function addTeacherAiModel() {
  teacherProfile.value.modelos ||= []
  const model = emptyTeacherAiModel()
  teacherProfile.value.modelos.push(model)
  if (!teacherProfile.value.modeloPorDefecto) teacherProfile.value.modeloPorDefecto = model.openRouterId
}

function removeTeacherAiModel(model) {
  teacherProfile.value.modelos = (teacherProfile.value.modelos || []).filter((item) => item.id !== model.id)
  if (teacherProfile.value.modeloPorDefecto === model.openRouterId) {
    teacherProfile.value.modeloPorDefecto = teacherProfile.value.modelos[0]?.openRouterId || ''
    selectedAiModel.value = teacherProfile.value.modeloPorDefecto
  }
}

async function selectTeacherDefaultModel(model) {
  if (!model?.openRouterId) return
  teacherProfile.value.modeloPorDefecto = model.openRouterId
  selectedAiModel.value = model.openRouterId
  if (!teacherDocument.value) return
  isSavingTeacherProfile.value = true
  teacherProfileError.value = ''
  try {
    await setDoc(teacherDocument.value, { perfil: { modeloPorDefecto: model.openRouterId } }, { merge: true })
  } catch (error) {
    teacherProfileError.value = 'No se ha podido guardar el modelo predeterminado.'
    console.error('Error al guardar el modelo predeterminado:', error)
  } finally {
    isSavingTeacherProfile.value = false
  }
}

async function saveTeacherAiModels() {
  if (!teacherModelsValid.value) {
    teacherProfileError.value = 'Completa un nombre y un identificador OpenRouter válido y no repetido para cada modelo.'
    return
  }
  teacherProfile.value.modelos = normalizeTeacherAiModels(teacherProfile.value.modelos)
  if (!teacherProfile.value.modelos.some((model) => model.openRouterId === teacherProfile.value.modeloPorDefecto)) {
    teacherProfile.value.modeloPorDefecto = teacherProfile.value.modelos[0]?.openRouterId || ''
  }
  await saveTeacherProfile()
}

function addTeacherCenter() {
  teacherProfileEditing.value = true
  const center = emptyTeacherCenter()
  teacherProfile.value.centros.push(center)
  teacherProfileEditingCenterId.value = center.id
  teacherProfileError.value = ''
}

function isTeacherCenterEditing(center) {
  return teacherProfileEditing.value && teacherProfileEditingCenterId.value === center.id
}

function editTeacherCenter(center) {
  teacherProfileEditing.value = true
  teacherProfileEditingCenterId.value = center.id
}

async function saveTeacherCenter(center) {
  await saveTeacherProfile()
  if (!teacherProfileError.value) {
    teacherProfileEditingCenterId.value = null
    teacherProfileEditing.value = false
  }
}

function removeTeacherCenter(center) {
  teacherProfile.value.centros = teacherProfile.value.centros.filter((item) => item.id !== center.id)
  if (teacherProfileEditingCenterId.value === center.id) {
    teacherProfileEditingCenterId.value = null
    teacherProfileEditing.value = false
  }
  saveTeacherProfile()
}

function openProfileImagePicker(center) {
  profileImageTarget.value = center
  profileImageInput.value?.click()
}

async function uploadProfileImages(event) {
  const center = profileImageTarget.value
  const files = [...(event.target.files || [])]
  event.target.value = ''
  if (!center || !files.length) return
  isSavingTeacherProfile.value = true
  teacherProfileError.value = ''
  try {
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue
      const imageId = crypto.randomUUID()
      const path = `teachers/${currentTeacherId.value}/profile/${center.id}/${imageId}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
      const reference = storageRef(storage, path)
      await uploadBytes(reference, file, { contentType: file.type })
      const url = await getDownloadURL(reference)
      center.imagenes.push({ id: imageId, nombre: file.name, url, path })
    }
    await saveTeacherProfile()
  } catch (error) {
    teacherProfileError.value = 'No se han podido subir todas las imágenes.'
    console.error('Error al subir imágenes del perfil:', error)
  } finally {
    isSavingTeacherProfile.value = false
    profileImageTarget.value = null
  }
}

async function removeProfileImage(center, image) {
  center.imagenes = center.imagenes.filter((item) => item.id !== image.id)
  if (image.path) {
    try { await deleteObject(storageRef(storage, image.path)) } catch (error) { console.warn('No se pudo eliminar el logo anterior:', error) }
  }
  await saveTeacherProfile()
}

function openProfileSignaturePicker() {
  profileSignatureInput.value?.click()
}

async function uploadProfileSignatures(event) {
  const files = [...(event.target.files || [])]
  event.target.value = ''
  if (!files.length) return
  const pngFiles = files.filter((file) => file.type === 'image/png' || file.name.toLowerCase().endsWith('.png'))
  if (!pngFiles.length) {
    teacherProfileError.value = 'Las firmas deben estar en formato PNG.'
    return
  }
  isSavingTeacherProfile.value = true
  teacherProfileError.value = ''
  try {
    for (const file of pngFiles) {
      const imageId = crypto.randomUUID()
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const path = `teachers/${currentTeacherId.value}/profile/signatures/${imageId}-${safeName}`
      const reference = storageRef(storage, path)
      await uploadBytes(reference, file, { contentType: 'image/png' })
      const url = await getDownloadURL(reference)
      teacherProfile.value.firmas ||= []
      teacherProfile.value.firmas.push({ id: imageId, nombre: file.name, url, path })
    }
    await saveTeacherProfile()
  } catch (error) {
    teacherProfileError.value = 'No se han podido subir todas las firmas.'
    console.error('Error al subir firmas del perfil:', error)
  } finally {
    isSavingTeacherProfile.value = false
  }
}

async function removeProfileSignature(signature) {
  teacherProfile.value.firmas = (teacherProfile.value.firmas || []).filter((item) => item.id !== signature.id)
  if (signature.path) {
    try { await deleteObject(storageRef(storage, signature.path)) } catch (error) { console.warn('No se pudo eliminar la firma:', error) }
  }
  await saveTeacherProfile()
}

async function saveTeacherProfile() {
  isSavingTeacherProfile.value = true
  teacherProfileError.value = ''
  try {
    await setDoc(teacherDocument.value, {
      perfil: {
        centros: teacherProfile.value.centros,
        firmas: teacherProfile.value.firmas || [],
        modelos: teacherProfile.value.modelos || [],
        modeloPorDefecto: teacherProfile.value.modeloPorDefecto || teacherProfile.value.modelos?.[0]?.openRouterId || '',
      },
    }, { merge: true })
  } catch (error) {
    teacherProfileError.value = 'No se ha podido guardar el perfil del profesor.'
    console.error('Error al guardar el perfil del profesor:', error)
  } finally {
    isSavingTeacherProfile.value = false
  }
}

async function saveTeacherSolutionStyle({ style, fullGuide }) {
  isSavingTeacherProfile.value = true
  teacherProfileError.value = ''
  const estiloSoluciones = normalizeSolutionStyle(style)
  const estiloCompleto = String(fullGuide || '')
  try {
    await setDoc(teacherDocument.value, { perfil: { estiloSoluciones, estiloCompleto } }, { merge: true })
    teacherProfile.value.estiloSoluciones = estiloSoluciones
    teacherProfile.value.estiloCompleto = estiloCompleto
  } catch (error) {
    teacherProfileError.value = 'No se ha podido guardar la guía de estilo.'
    console.error('Error al guardar la guía de estilo:', error)
  } finally {
    isSavingTeacherProfile.value = false
  }
}

async function toggleTeacherProfileEditing() {
  if (!teacherProfileEditing.value) {
    teacherProfileEditing.value = true
    return
  }
  await saveTeacherProfile()
  if (!teacherProfileError.value) teacherProfileEditing.value = false
}

const documentTemplateMetadataGuide = `% neope:document {"version":2,"content":"exercises","assessment":true,"command":"logo","exerciseEnvironment":"ejercicios"}
% neope:field {"key":"level","label":"Nivel","type":"level","formOnly":true}
% Añade los marcadores al final de las líneas donde se usan los argumentos:
% \\newcommand{\\logo}[4]{
%   \\textbf{#1} %% asignatura %%
%   \\hfill #4 / #2 / #3 %% grupo, título, fecha %%
% }
% content: "exercises" para un banco de ejercicios, "code" para apuntes.
% Las opciones se declaran como campos checkbox con formOnly:true.
% El preámbulo y los comandos de la plantilla se escriben aquí.

%%% previo: \\begin{document}
%%% previo: {{header}}
%%% final: \\end{document}

`

function preambleFileName(name) {
  const normalized = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plantilla'
  return `${normalized}.tex`
}

function templateCodeForCompiler(code = '') {
  return typeof code === 'string' ? code : String(code ?? '')
}

function templateCompilerFileName(template = {}) {
  const explicit = String(template.archivo || '').trim()
  const fallback = preambleFileName(template.nombre || 'plantilla')
  const name = explicit || fallback
  return /\.tex$/i.test(name) ? name : `${name}.tex`
}

async function syncTemplateWithCompiler(template, { retries = 1 } = {}) {
  const name = templateCompilerFileName(template)
  const content = templateCodeForCompiler(template.codigo)
  if (!content.trim()) throw new Error(`La plantilla «${template.nombre || name}» no tiene código.`)

  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await compilerRequest('/preambles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, content }),
      })
      return name
    } catch (error) {
      lastError = error
      if (attempt < retries) await new Promise((resolve) => window.setTimeout(resolve, 350))
    }
  }
  throw new Error(`${template.nombre || name}: ${lastError?.message || 'error desconocido'}`)
}

function validateDocumentToolCommands(code = '') {
  const expectedArguments = { obligatorios: 0, optativos: 2, salto: 0 }
  const definitions = Object.fromEntries(Object.keys(expectedArguments).map((name) => [name, []]))
  const commandPattern = /\\(?:newcommand|renewcommand|providecommand)\s*\{\s*\\(obligatorios|optativos|salto)\s*\}\s*(?:\[(\d+)\])?/g
  const defPattern = /\\def\s*\\(obligatorios|optativos|salto)([^\{]*)\{/g

  for (const match of code.matchAll(commandPattern)) {
    definitions[match[1]].push(Number(match[2] || 0))
  }
  for (const match of code.matchAll(defPattern)) {
    definitions[match[1]].push(new Set(match[2].match(/#\d/g) || []).size)
  }

  const duplicated = Object.entries(definitions).filter(([, arities]) => arities.length > 1).map(([name]) => `\\${name}`)
  if (duplicated.length) return `Hay comandos de herramientas definidos más de una vez: ${duplicated.join(', ')}.`

  const incompatible = Object.entries(definitions)
    .filter(([name, arities]) => arities.length === 1 && arities[0] !== expectedArguments[name])
    .map(([name, arities]) => `\\${name} debe tener ${expectedArguments[name]} argumento${expectedArguments[name] === 1 ? '' : 's'}, pero tiene ${arities[0]}`)
  return incompatible.length ? `${incompatible.join('. ')}.` : ''
}

function exercisePreambleName() {
  const exerciseTemplate = templates.value.find((template) => {
    const name = template.nombre?.trim().toLocaleLowerCase('es')
    const file = template.archivo?.replace(/\.tex$/i, '').trim().toLocaleLowerCase('es')
    return name === 'ejercicio' || file === 'ejercicio'
  })
  return exerciseTemplate?.archivo || 'ejercicio.tex'
}

const exerciseRenderProfiles = Object.freeze({
  segment: 'segment',
  statement: 'statement',
  solved: 'solved',
})

function codeForPreamble(code, profile = exerciseRenderProfiles.statement) {
  return exerciseCodeForCompiler(String(code || ''), profile)
}

function removeBlankLinesInsideAligned(code) {
  return code.replace(/\\begin\s*\{aligned\}([\s\S]*?)\\end\s*\{aligned\}/g, (match, body) => (
    `\\begin{aligned}${body.replace(/\r?\n[ \t]*(?:\r?\n[ \t]*)+/g, '\n')}\\end{aligned}`
  ))
}

function compileErrorWithSourceContext(code, preambleName, error) {
  const compilerMessage = error?.message || 'El compilador LaTeX no ha aceptado el documento.'
  const lineMatch = compilerMessage.match(/document\.tex:(\d+):/)
  if (!lineMatch) return compilerMessage

  const preamble = error?.latexContext?.preamble ?? templates.value.find((template) => template.archivo === preambleName)?.codigo ?? ''
  const sourceLines = codeForPreamble(code).split('\n')
  const preambleLines = preamble.split('\n').length
  const sourceLine = Number(lineMatch[1]) - preambleLines - 2
  if (sourceLine < 1 || sourceLine > sourceLines.length) return compilerMessage

  const start = Math.max(0, sourceLine - 4)
  const end = Math.min(sourceLines.length, sourceLine + 3)
  const excerpt = sourceLines.slice(start, end)
    .map((line, index) => `${start + index + 1}${start + index + 1 === sourceLine ? ' >' : '  '} ${line}`)
    .join('\n')
  return `${compilerMessage}\n\nLa línea ${sourceLine} corresponde al fragmento siguiente del ejercicio generado:\n${excerpt}`
}

function compilationArtifactLatex(errorMessage = '', structure = activeExerciseStructure.value) {
  const key = errorMessage.match(/Vista\s+([^:\n]+):/)?.[1] || ''
  const partMatch = key.match(/^parts\.([^.]+)\.(statement|workedSolution)\.pdf$/)
  let title = 'vista completa'
  let code = ''
  let profile = exerciseRenderProfiles.statement

  if (key === 'pdf.statement') {
    title = 'vista completa del enunciado'
    code = buildExerciseLatex(structure, {
      includeSolutions: false,
      includeAnswers: false,
      preserveApartadosEnvironment: true,
    })
  } else if (key === 'pdf.solved') {
    title = 'vista completa resuelta'
    profile = exerciseRenderProfiles.solved
    code = buildExerciseLatex(structure, {
      includeSolutions: true,
      includeAnswers: true,
      includeCriteria: false,
      preserveApartadosEnvironment: false,
    })
  } else if (key === 'statement.pdf') {
    title = 'segmento del enunciado general'
    profile = exerciseRenderProfiles.segment
    code = buildExercisePartLatex(structure, null, {
      includeSolutions: false,
      includeAnswers: false,
    })
  } else if (key === 'workedSolution.pdf') {
    title = 'segmento resuelto del enunciado general'
    profile = exerciseRenderProfiles.segment
    code = buildExercisePartLatex(structure, null, {
      includeSolutions: true,
      includeAnswers: true,
    })
  } else if (partMatch) {
    const partIndex = structure.apartados.findIndex((part) => part.id === partMatch[1])
    const partLabel = partIndex >= 0 ? String.fromCharCode(97 + partIndex) : partMatch[1]
    const solved = partMatch[2] === 'workedSolution'
    profile = exerciseRenderProfiles.segment
    title = `apartado ${partLabel}${solved ? ' resuelto' : ''}`
    code = buildExercisePartLatex(structure, partMatch[1], {
      includeSolutions: solved,
      includeAnswers: solved,
    })
  } else {
    const solved = hasExerciseSolutions(activeExerciseCode.value)
    profile = solved ? exerciseRenderProfiles.solved : exerciseRenderProfiles.statement
    title = solved ? 'vista completa resuelta' : 'vista completa del enunciado'
    code = buildExerciseLatex(structure, {
      includeSolutions: solved,
      includeAnswers: solved,
      includeCriteria: false,
      preserveApartadosEnvironment: !solved,
    })
  }

  return { title, code: exerciseCodeForCompiler(code, profile) }
}

function compilationErrorWithLatex(error, options = {}) {
  const rawMessage = typeof error === 'string' ? error : error?.message
  const message = !rawMessage || /^(?:firebase:\s*)?internal\.?$/i.test(rawMessage.trim())
    ? 'La función de compilación ha devuelto un error interno.'
    : rawMessage
  const artifact = compilationArtifactLatex(message, options.structure || activeExerciseStructure.value)
  const body = error?.latexContext?.body || artifact.code
  const preambleName = error?.latexContext?.preambleName || exercisePreambleName()
  const preamble = error?.latexContext?.preamble ?? templates.value.find((template) => template.archivo === preambleName)?.codigo ?? ''
  exerciseDiagnosticSource.value = options.source ?? error?.latexContext?.editorSource ?? activeExerciseCode.value
  exerciseDiagnostics.value = parseLatexDiagnostics(message, {
    source: exerciseDiagnosticSource.value,
    compiledSource: compilerDocumentSource(preamble, body),
    bodyOnly: true,
  })
  return `${message}\n\nLaTeX enviado al compilador (${artifact.title}):\n\n${body}`
}

function hasExerciseSolutions(code) {
  return /\\begin\s*\{solucion\}[\s\S]*?\\end\s*\{solucion\}/.test(code)
}

function statementLatex(code) {
  return code
    .replace(/\\begin\s*\{solucion\}[\s\S]*?\\end\s*\{solucion\}/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
}

function resolvedLatex(code) {
  return String(code || '')
    // La versión resuelta se compone en una sola columna. Algunos
    // preámbulos implementan \ap con un \columnbreak pensado para
    // apartadosc; aquí ese salto no es válido y debe ser inocuo.
    .replace(/\\begin\s*\{apartadosc\}/g, '\\begin{apartados}')
    .replace(/\\end\s*\{apartadosc\}/g, '\\end{apartados}')
    .replace(/^/,'\\def\\columnbreak{}\n\\def\\newcolumn{}\n')
}

function clearVersionPreview(version) {
  if (!version) return
  if (version.previewPdf) {
    Object.values(version.previewPdf).forEach((url) => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
    })
    version.previewPdf = null
  }
  const structure = version.structure
  if (!structure) return
  ;[structure, ...(structure.apartados || [])].forEach((part) => {
    ;['previewPdfEnunciado', 'previewPdfSolucion'].forEach((field) => {
      if (part[field]?.startsWith('blob:')) URL.revokeObjectURL(part[field])
      delete part[field]
    })
  })
}

function clearExercisePreviews() {
  clearVersionPreview(exerciseEditor.value)
  exerciseEditor.value.variaciones.forEach(clearVersionPreview)
  ;[exerciseEditor.value, ...exerciseEditor.value.variaciones].forEach((version) => (version.archivos || []).forEach(revokePendingImage))
}

function setActivePreviewPdf(documentType, url) {
  const version = activeExerciseVersion.value
  const previousUrl = version.previewPdf?.[documentType]
  if (previousUrl?.startsWith('blob:')) URL.revokeObjectURL(previousUrl)
  version.previewPdf = { ...(version.previewPdf || emptyPdfPair()), [documentType]: url }
}

function setPartPreviewPdf(part, field, blob = null) {
  const previousUrl = part?.[field]
  if (previousUrl?.startsWith('blob:')) URL.revokeObjectURL(previousUrl)
  if (part) part[field] = blob ? URL.createObjectURL(blob) : null
}

async function compilerRequest(path, options = {}) {
  const token = await auth.currentUser?.getIdToken()
  const response = await fetch(`${compilerBaseUrl}${path}`, {
    ...options,
    headers: { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  })
  if (response.ok) return response
  let details = {}
  try { details = await response.json() } catch { /* La API puede devolver texto plano. */ }
  throw new Error(details.log || details.message || `Error del compilador (${response.status})`)
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.filter(Boolean)
  if (!tags || typeof tags !== 'object') return []
  return Object.entries(tags).filter(([, enabled]) => enabled).map(([tag]) => tag)
}

function displayTag(tag) {
  return tag.split('.').at(-1)
}

function exerciseSummary(enunciado) {
  return enunciado
    .replace(/\\(?:begin|end)\{[^}]*\}/g, '')
    .replace(/\\p\{[^}]*\}/g, '')
    .replace(/\\(?:ej|ap|sol)\b/g, '')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72) || 'Ejercicio sin enunciado'
}

const baseLatexCompletions = [
  { label: '\\ej', type: 'keyword', apply: '\\ej\\p{} ' },
  { label: '\\p{}', type: 'function', apply: '\\p{}' },
  { label: '\\sol{}', type: 'function', apply: '\\sol{}' },
  { label: '\\ap', type: 'keyword', apply: '\\ap\\p{} ' },
  { label: '\\begin{apartados}', type: 'keyword', apply: '\\begin{apartados}\n\t\n\\end{apartados}' },
  { label: '\\end{apartados}', type: 'keyword', apply: '\\end{apartados}' },
  { label: '\\begin{solucion}', type: 'keyword', apply: '\\begin{solucion}\n\t\n\\end{solucion}' },
  { label: '\\end{solucion}', type: 'keyword', apply: '\\end{solucion}' },
]

const latexEditorTheme = EditorView.theme({
  '&': { backgroundColor: '#10213a', color: '#EAF2FF' },
  '.cm-content': { caretColor: '#FFFFFF' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#FFFFFF' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: '#315E97 !important' },
  '.cm-activeLine': { backgroundColor: '#173455' },
  '.cm-gutters': { backgroundColor: '#0B192D', color: '#8EA7C5', borderRight: '1px solid #244669' },
  '.cm-activeLineGutter': { backgroundColor: '#173455', color: '#FFFFFF' },
  '.cm-tooltip': { border: '1px solid #4C79AC', backgroundColor: '#F7FAFF', color: '#173455' },
}, { dark: true })

const latexHighlighting = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword], color: '#7DD3FC', fontWeight: '600' },
  { tag: [tags.string, tags.special(tags.string)], color: '#FDE68A' },
  { tag: [tags.number, tags.integer, tags.float], color: '#C4B5FD' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#8FB39A', fontStyle: 'italic' },
  { tag: [tags.bracket, tags.paren, tags.punctuation], color: '#F9A8D4' },
  { tag: [tags.typeName, tags.className], color: '#86EFAC' },
]))

function latexCompletionFor(code, context) {
  const typed = context.matchBefore(/\\[a-zA-Z]*/)
  if (!typed || (typed.from === typed.to && !context.explicit)) return null
  const commands = [...new Set([...code.matchAll(/\\[a-zA-Z]+/g)].map(([command]) => command))]
    .filter((command) => !baseLatexCompletions.some((option) => option.label === command))
    .map((command) => ({ label: command, type: 'keyword', apply: command }))
  const environments = [...new Set([...code.matchAll(/\\(?:begin|end)\{([^}]+)\}/g)].map(([, environment]) => environment))]
    .flatMap((environment) => [`\\begin{${environment}}`, `\\end{${environment}}`])
    .filter((environment) => !baseLatexCompletions.some((option) => option.label === environment))
    .map((environment) => ({ label: environment, type: 'keyword', apply: environment }))
  return { from: typed.from, options: [...baseLatexCompletions, ...commands, ...environments] }
}

function latexCompletion(context) {
  return latexCompletionFor(activeExerciseCode.value, context)
}

function templateLatexCompletion(context) {
  return latexCompletionFor(templateEditor.value.codigo, context)
}

function tagsToObject(tags) {
  const expandedTags = new Set()
  tags.forEach((tag) => {
    const levels = tag.trim().replace(/^geometria(?=\.|$)/i, 'geometría').split('.').map((level) => level.trim()).filter(Boolean)
    levels.forEach((_, index) => expandedTags.add(levels.slice(0, index + 1).join('.')))
  })
  return Object.fromEntries([...expandedTags].map((tag) => [tag, true]))
}

async function loadExercises({ reset = false } = {}) {
  // Los eventos de scroll y búsqueda siguen activos mientras se muestra el
  // acceso. No consultamos Firestore hasta disponer de una sesión docente;
  // las reglas rechazan correctamente cualquier lectura anónima.
  const sessionUid = currentTeacherId.value
  const readGeneration = exerciseListWriteGeneration
  if (!sessionUid) return
  if (reset && isLoadingExercises.value) return
  if (!reset && (isLoadingMoreExercises.value || !hasMoreExercises.value)) return
  if (reset) {
    isLoadingExercises.value = true
    exercisesError.value = ''
    exerciseSortLoadFailed.value = false
    lastExerciseDocument = null
    hasMoreExercises.value = true
  } else {
    isLoadingMoreExercises.value = true
  }
  let loaded = false
  try {
    const batchSize = !reset && active.value === 'Ejercicios' && exerciseView.value === 'search' ? 100 : exerciseBatchSize
    const constraints = [orderBy(documentId()), firestoreLimit(batchSize)]
    if (lastExerciseDocument) constraints.splice(1, 0, startAfter(lastExerciseDocument))
    const snapshot = await runTeacherReadWithAuthRetry(
      sessionUid,
      () => getDocs(firestoreQuery(collection(db, 'ejercicios'), ...constraints)),
    )
    if (!isActiveTeacherSession(sessionUid)) return
    const loadedExercises = snapshot.docs.map((exercise) => normalizeExercise({ id: exercise.id, ...exercise.data() }))
    const protectedIds = new Set([...exerciseListSavedAt].filter(([, generation]) => generation > readGeneration).map(([id]) => id))
    exercises.value = mergeExercisePage(exercises.value, loadedExercises, { reset, protectedIds })
    lastExerciseDocument = snapshot.docs.at(-1) || lastExerciseDocument
    hasMoreExercises.value = snapshot.size === batchSize
    loaded = true
  } catch (error) {
    if (!isActiveTeacherSession(sessionUid)) return
    exerciseSortLoadFailed.value = true
    exercisesError.value = reset
      ? 'No se han podido cargar los ejercicios de Firestore.'
      : 'No se han podido cargar más ejercicios de Firestore.'
    console.error('Error al cargar ejercicios:', error)
  } finally {
    if (reset) isLoadingExercises.value = false
    else isLoadingMoreExercises.value = false
    if (loaded && hasMoreExercises.value) {
      void nextTick(handleExerciseScroll)
    }
  }
}

watch(exerciseSortMode, () => { exerciseSortLoadFailed.value = false; exerciseResultTarget.value = exerciseResultBatchSize })
watch([exerciseSortMode, hasMoreExercises, isLoadingExercises, isLoadingMoreExercises, active, exerciseView, currentTeacherId, exerciseSortLoadFailed], () => {
  if (lastExerciseDocument && hasMoreExercises.value && !isLoadingExercises.value && !isLoadingMoreExercises.value && !exerciseSortLoadFailed.value && currentTeacherId.value && active.value === 'Ejercicios' && exerciseView.value === 'search') void loadExercises()
})

function loadNextExerciseBatch() {
  if (!currentTeacherId.value) return
  if (active.value !== 'Ejercicios' || exerciseView.value !== 'search') return
  void loadExercises()
}

function loadNextDocumentExerciseBatch() {
  if (!currentTeacherId.value) return
  void loadExercises()
}

function handleExerciseScroll(event) {
  if (event?.type === 'scroll' || event?.type === 'wheel' || event?.type === 'touchmove') exerciseScrollRequested = true
  if (exerciseScrollFrame) return
  exerciseScrollFrame = window.requestAnimationFrame(() => {
    exerciseScrollFrame = 0
    const userScrolled = exerciseScrollRequested
    exerciseScrollRequested = false
    const scrollingElement = document.scrollingElement || document.documentElement
    const distanceToBottom = scrollingElement.scrollHeight - scrollingElement.scrollTop - scrollingElement.clientHeight
    const visible = Boolean(currentTeacherId.value) && active.value === 'Ejercicios' && exerciseView.value === 'search'
    const loading = isLoadingExercises.value || isLoadingMoreExercises.value
    if (userScrolled) exerciseResultTarget.value = nextExerciseResultTarget({
      visible, loading, distanceToBottom, hasMore: hasMoreExercises.value,
      matchCount: filteredExercises.value.length, targetCount: exerciseResultTarget.value, batchSize: exerciseResultBatchSize,
    })
    if (shouldLoadNextExercisePage({
      visible,
      hasMore: hasMoreExercises.value,
      loading,
      matchCount: filteredExercises.value.length,
      targetCount: exerciseResultTarget.value,
    })) loadNextExerciseBatch()
  })
}

watch([exerciseSearchCompleteness, exerciseSearchPublication, exerciseSearchSolution, () => exerciseSearchCurriculum.value.competencial], async () => {
  window.cancelAnimationFrame(exerciseStatusApplyFrame)
  window.clearTimeout(exerciseStatusApplyTimer)
  await nextTick()
  exerciseStatusApplyFrame = window.requestAnimationFrame(() => {
    exerciseStatusApplyTimer = window.setTimeout(() => {
      appliedExerciseStatus.completeness = exerciseSearchCompleteness.value
      appliedExerciseStatus.publication = exerciseSearchPublication.value
      appliedExerciseStatus.solution = exerciseSearchSolution.value
      appliedExerciseStatus.competencial = Boolean(exerciseSearchCurriculum.value.competencial)
    }, 30)
  })
})
watch([active, exerciseView, exerciseSearchQuery, appliedExerciseStatus, exerciseSearchCourse, exerciseSearchSubject, exerciseSearchConceptKey], async () => {
  exerciseResultTarget.value = exerciseResultBatchSize
  exerciseScrollRequested = false
  await nextTick()
  handleExerciseScroll()
}, { deep: true })

async function loadMathConcepts() {
  const sessionUid = currentTeacherId.value
  if (!sessionUid) return
  isLoadingMathConcepts.value = true
  mathConceptsError.value = ''
  try {
    const snapshot = await runTeacherReadWithAuthRetry(
      sessionUid,
      () => getDoc(doc(db, 'especialidades', 'Matemáticas')),
    )
    if (!isActiveTeacherSession(sessionUid)) return
    const storedData = snapshot.exists() ? snapshot.data() : {}
    const storedNodes = Array.isArray(storedData?.nodes) ? storedData.nodes : []
    const siblingIndexes = new Map()
    const validNodes = storedNodes
      .filter((node) => typeof node?.id === 'string' && typeof node?.title === 'string')
      .map((node) => {
        const parentId = typeof node.parentId === 'string' ? node.parentId : null
        const siblingIndex = siblingIndexes.get(parentId) || 0
        siblingIndexes.set(parentId, siblingIndex + 1)
        return {
          id: node.id,
          title: node.title,
          parentId,
          order: Number.isFinite(node.order) ? node.order : siblingIndex,
        }
      })
    const root = validNodes.find((node) => node.id === 'matematicas') || { id: 'matematicas', title: 'Matemáticas', parentId: null, order: 0 }
    mathConceptNodes.value = [root, ...validNodes.filter((node) => node.id !== 'matematicas')]
    const storedSubjects = storedData?.asignaturas && typeof storedData.asignaturas === 'object' ? storedData.asignaturas : {}
    mathConceptSubjectSelections.value = Object.fromEntries(mathSubjects.map((subject) => {
      const storedSelection = storedSubjects[subject.id]
      const nodeIds = Array.isArray(storedSelection) ? storedSelection : storedSelection?.nodos
      return [subject.id, Array.isArray(nodeIds) ? [...new Set(nodeIds.filter((id) => typeof id === 'string'))] : []]
    }))
  } catch (error) {
    if (!isActiveTeacherSession(sessionUid)) return
    mathConceptsError.value = 'No se ha podido cargar el mapa de Matemáticas.'
    console.error('Error al cargar el mapa de Matemáticas:', error)
  } finally {
    isLoadingMathConcepts.value = false
  }
}

function normalizeMathSubjectSelections() {
  return Object.fromEntries(mathSubjects.map((subject) => {
    const selectedIds = mathConceptSubjectSelections.value[subject.id] || []
    return [subject.id, normalizeHierarchySelection(mathConceptNodes.value, selectedIds)]
  }))
}

async function persistMathConcepts() {
  if (isSavingMathConcepts.value) {
    mathConceptSaveRequested = true
    return
  }
  do {
    mathConceptSaveRequested = false
    isSavingMathConcepts.value = true
    mathConceptsError.value = ''
    const normalizedSelections = normalizeMathSubjectSelections()
    mathConceptSubjectSelections.value = normalizedSelections
    try {
      await setDoc(doc(db, 'especialidades', 'Matemáticas'), {
        nombre: 'Matemáticas',
        nodes: mathConceptNodes.value.map((node) => ({
          id: node.id,
          title: node.title.trim(),
          parentId: node.parentId || null,
          order: Number.isFinite(node.order) ? node.order : 0,
        })),
        asignaturas: Object.fromEntries(mathSubjects.map((subject) => [subject.id, {
          curso: subject.course,
          nombre: subject.title,
          nodos: normalizedSelections[subject.id],
        }])),
        updatedAt: new Date().toISOString(),
      }, { merge: true })
    } catch (error) {
      mathConceptsError.value = 'No se ha podido guardar el mapa de Matemáticas.'
      console.error('Error al guardar el mapa de Matemáticas:', error)
    } finally {
      isSavingMathConcepts.value = false
    }
  } while (mathConceptSaveRequested)
}

function selectMathSubject(subjectId) {
  activeMathSubjectId.value = mathSubjects.some((subject) => subject.id === subjectId) ? subjectId : null
  nextTick(() => mathConceptViewRef.value?.fitView?.())
}

function updateMathSubjectNodeIds(nodeIds) {
  const subjectId = activeMathSubjectId.value
  if (!subjectId || !mathSubjects.some((subject) => subject.id === subjectId)) return
  mathConceptSubjectSelections.value = {
    ...mathConceptSubjectSelections.value,
    [subjectId]: [...new Set(nodeIds.filter((id) => typeof id === 'string'))],
  }
  persistMathConcepts()
}

function toggleMathConceptConfiguration() {
  mathConceptConfigurationMode.value = !mathConceptConfigurationMode.value
  nextTick(() => mathConceptViewRef.value?.fitView?.())
}

function mathConceptSiblings(parentId) {
  return mathConceptNodes.value
    .filter((node) => node.id !== 'matematicas' && node.parentId === parentId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

function applyMathConceptOrder(nodes) {
  nodes.forEach((node, index) => { node.order = index })
}

function newMathConceptId() {
  return globalThis.crypto?.randomUUID?.() || `concepto-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function addMathConcept(parentId) {
  const id = newMathConceptId()
  mathConceptNodes.value.push({ id, title: 'Nuevo concepto', parentId, order: mathConceptSiblings(parentId).length })
  persistMathConcepts()
}

function renameMathConcept({ id, title }) {
  const node = mathConceptNodes.value.find((item) => item.id === id)
  if (!node || !title.trim()) return
  node.title = title.trim()
  persistMathConcepts()
}

function reorderMathConcepts({ sourceId, targetId }) {
  const source = mathConceptNodes.value.find((node) => node.id === sourceId)
  const target = mathConceptNodes.value.find((node) => node.id === targetId)
  if (!source || !target || source.parentId !== target.parentId || source.id === target.id) return
  const siblings = mathConceptSiblings(source.parentId)
  const sourceIndex = siblings.findIndex((node) => node.id === sourceId)
  const targetIndex = siblings.findIndex((node) => node.id === targetId)
  if (sourceIndex < 0 || targetIndex < 0) return
  ;[siblings[sourceIndex], siblings[targetIndex]] = [siblings[targetIndex], siblings[sourceIndex]]
  applyMathConceptOrder(siblings)
  persistMathConcepts()
}

function requestDeleteMathConcept(id) {
  const node = mathConceptNodes.value.find((item) => item.id === id)
  if (!node || node.id === 'matematicas') return
  const hasChildren = mathConceptNodes.value.some((item) => item.parentId === id)
  if (!hasChildren) {
    deleteMathConceptBranch(node)
    return
  }
  mathConceptDeleteTarget.value = node
  mathConceptDeleteDialog.value = true
}

function deleteMathConceptBranch(node = mathConceptDeleteTarget.value) {
  if (!node || node.id === 'matematicas') return
  const removedIds = new Set([node.id])
  let foundDescendants = true
  while (foundDescendants) {
    foundDescendants = false
    mathConceptNodes.value.forEach((item) => {
      if (!removedIds.has(item.id) && removedIds.has(item.parentId)) {
        removedIds.add(item.id)
        foundDescendants = true
      }
    })
  }
  mathConceptNodes.value = mathConceptNodes.value.filter((item) => !removedIds.has(item.id))
  applyMathConceptOrder(mathConceptSiblings(node.parentId))
  mathConceptDeleteDialog.value = false
  mathConceptDeleteTarget.value = null
  persistMathConcepts()
}

function deleteMathConceptKeepingChildren(node = mathConceptDeleteTarget.value) {
  if (!node || node.id === 'matematicas') return
  const parentId = node.parentId
  const siblings = mathConceptSiblings(parentId)
  const nodeIndex = siblings.findIndex((item) => item.id === node.id)
  const children = mathConceptSiblings(node.id)
  if (nodeIndex < 0 || !children.length) return

  children.forEach((child) => { child.parentId = parentId })
  const promotedSiblings = siblings.filter((item) => item.id !== node.id)
  promotedSiblings.splice(nodeIndex, 0, ...children)
  applyMathConceptOrder(promotedSiblings)
  mathConceptNodes.value = mathConceptNodes.value.filter((item) => item.id !== node.id)
  mathConceptDeleteDialog.value = false
  mathConceptDeleteTarget.value = null
  persistMathConcepts()
}

function groupMathConcepts({ parentId, nodeIds }) {
  const selectedIds = new Set(nodeIds)
  const siblings = mathConceptSiblings(parentId)
  const selected = siblings.filter((node) => selectedIds.has(node.id))
  if (selected.length < 2 || selected.length !== selectedIds.size) return

  const group = {
    id: newMathConceptId(),
    title: 'Nuevo concepto',
    parentId,
    order: Math.min(...selected.map((node) => node.order ?? 0)),
  }
  const firstSelectedIndex = siblings.findIndex((node) => selectedIds.has(node.id))
  const remainingSiblings = siblings.filter((node) => !selectedIds.has(node.id))
  remainingSiblings.splice(firstSelectedIndex, 0, group)
  applyMathConceptOrder(remainingSiblings)
  selected.forEach((node, index) => {
    node.parentId = group.id
    node.order = index
  })
  mathConceptNodes.value.push(group)
  persistMathConcepts()
}

async function loadTemplates() {
  const sessionUid = auth.currentUser?.uid || null
  if (!sessionUid || authRole.value !== 'teacher') return
  isLoadingTemplates.value = true
  templatesError.value = ''
  try {
    const metadataSnapshot = await runTeacherReadWithAuthRetry(
      sessionUid,
      () => getDocs(collection(db, 'plantillas')),
    )
    if (auth.currentUser?.uid !== sessionUid || authRole.value !== 'teacher') return
    templates.value = metadataSnapshot.docs.map((template) => {
      const data = template.data()
      return {
        id: template.id,
        archivo: templateCompilerFileName({ archivo: data.archivo, nombre: data.nombre }),
        nombre: data.nombre || 'Plantilla',
        descripcion: data.descripcion || '',
        codigo: data.codigo || '',
      }
    })
    templates.value.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    if (!selectedPreamble.value && templates.value.length) selectedPreamble.value = templates.value[0].archivo

    // El servicio de compilación escribe cada preámbulo en disco. Las peticiones
    // concurrentes podían perderse entre sí (y ocultaban qué plantilla fallaba),
    // por lo que sincronizamos de forma ordenada y reintentamos errores transitorios.
    const failures = []
    for (const template of templates.value) {
      if (isInternalTemplate(template)) continue
      try {
        const upgraded = migrateDocumentTemplate(upgradeExerciseParagraphSpacing(template))
        if (upgraded.migrated || upgraded.codigo !== template.codigo) {
          await setDoc(doc(db, 'plantillas', template.id), { codigo: upgraded.codigo, templateFormatVersion: 2 }, { merge: true })
          template.codigo = upgraded.codigo
        }
        const archivo = await syncTemplateWithCompiler(template)
        if (template.archivo !== archivo) template.archivo = archivo
      } catch (error) {
        failures.push(error.message)
        console.error('Error al sincronizar plantilla con el compilador:', error)
      }
    }
    if (failures.length) {
      templatesError.value = `Las plantillas se han cargado desde Firestore, pero no se han podido sincronizar ${failures.length} con el servidor LaTeX: ${failures.join(' · ')}`
    }
  } catch (error) {
    if (auth.currentUser?.uid !== sessionUid || authRole.value !== 'teacher') return
    templatesError.value = 'No se han podido cargar las plantillas de Firestore.'
    console.error('Error al cargar plantillas:', error)
  } finally {
    isLoadingTemplates.value = false
  }
}

function selectExercise(exercise) {
  selectedExerciseId.value = exercise.id
  exerciseView.value = 'search'
}

function stopWatchingExerciseCompilation() {
  stopExerciseCompilationWatch?.()
  stopExerciseCompilationWatch = null
}

function copyCompiledStructureReferences(target, source) {
  if (!target || !source) return
  target.pdfenunciado = source.pdfenunciado || ''
  target.pdfsolucion = source.pdfsolucion || null
  target.pdfenunciadocompleto = source.pdfenunciadocompleto || ''
  target.pdfsolucioncompleto = source.pdfsolucioncompleto || null
  const sourceParts = new Map((source.apartados || []).map((part) => [part.id, part]))
  ;(target.apartados || []).forEach((part, index) => {
    const compiled = sourceParts.get(part.id) || source.apartados?.[index]
    if (!compiled) return
    part.pdfenunciado = compiled.pdfenunciado || ''
    part.pdfsolucion = compiled.pdfsolucion || null
  })
}

function copyPreviewStructureReferences(target, source) {
  if (!target || !source) return
  target.previewPdfEnunciado = source.previewPdfEnunciado || null
  target.previewPdfSolucion = source.previewPdfSolucion || null
  const sourceParts = new Map((source.apartados || []).map((part) => [part.id, part]))
  ;(target.apartados || []).forEach((part, index) => {
    const preview = sourceParts.get(part.id) || source.apartados?.[index]
    if (!preview) return
    part.previewPdfEnunciado = preview.previewPdfEnunciado || null
    part.previewPdfSolucion = preview.previewPdfSolucion || null
  })
}

function updateExerciseListFromSnapshot(snapshot) {
  if (!snapshot.exists()) return null
  const normalized = normalizeExercise({ id: snapshot.id, ...snapshot.data() })
  const listIndex = exercises.value.findIndex((exercise) => exercise.id === snapshot.id)
  if (listIndex >= 0) exercises.value[listIndex] = normalized
  else exercises.value.push(normalized)
  return normalized
}

function watchExerciseCompilationInList(exerciseId) {
  if (!exerciseId || exerciseCompilationListWatches.has(exerciseId)) return
  const unsubscribe = onSnapshot(doc(db, 'ejercicios', exerciseId), (snapshot) => {
    const normalized = updateExerciseListFromSnapshot(snapshot)
    const status = normalized?.compilation?.status
    if ([normalized, ...(normalized?.variaciones || [])].some((version) => ['queued', 'compiling'].includes(version?.compilation?.status))) return
    if (!['ready', 'error'].includes(status)) return
    exerciseCompilationListWatches.get(exerciseId)?.()
    exerciseCompilationListWatches.delete(exerciseId)
  }, (error) => {
    console.error('Error al actualizar la compilación en el buscador:', error)
    exerciseCompilationListWatches.delete(exerciseId)
  })
  exerciseCompilationListWatches.set(exerciseId, unsubscribe)
}

function watchExerciseCompilation(exerciseId) {
  stopWatchingExerciseCompilation()
  if (!exerciseId) return
  stopExerciseCompilationWatch = onSnapshot(doc(db, 'ejercicios', exerciseId), (snapshot) => {
    const normalized = updateExerciseListFromSnapshot(snapshot)
    if (!normalized) return
    if (exerciseEditor.value.id !== exerciseId) return

    exerciseEditor.value.pdf = normalized.pdf
    exerciseEditor.value.compilation = normalized.compilation
    exerciseEditor.value.revision = normalized.revision
    copyCompiledStructureReferences(exerciseEditor.value.structure, normalized.structure)
    normalized.variaciones.forEach((variation, index) => {
      const storedVariation = snapshot.data().variaciones?.[index]
      const current = exerciseEditor.value.variaciones.find((entry) => entry.id === variation.id)
        || (!storedVariation?.id ? exerciseEditor.value.variaciones.find((entry) => entry.sourceVariationIndex === index) : null)
      if (!current) return
      current.pdf = variation.pdf
      current.compilation = variation.compilation
      current.revision = variation.revision
      copyCompiledStructureReferences(current.structure, variation.structure)
    })

    const activeVersion = activeExerciseVersion.value
    const target = selectedExerciseVersion.value === 0 ? normalized
      : normalized.variaciones.find((entry) => entry.id === activeVersion.id)
        || (Number.isInteger(activeVersion.sourceVariationIndex) ? normalized.variaciones[activeVersion.sourceVariationIndex] : null)
    const status = target?.compilation?.status || normalized.compilation?.status || 'ready'
    exerciseCompilationStatus.value = status
    if (status === 'error') {
      compilerError.value = compilationErrorWithLatex(
        target?.compilation?.error || normalized.compilation?.error || 'No se ha podido compilar el ejercicio.',
        { source: target?.enunciado || activeExerciseCode.value, structure: target?.structure || activeExerciseStructure.value },
      )
    }
    if (['ready', 'error'].includes(status)) isCompiling.value = false
  }, (error) => {
    console.error('Error al seguir la compilación del ejercicio:', error)
    isCompiling.value = false
  })
}

function destroyLatexEditor() {
  latexCodeEditor?.destroy()
  latexCodeEditor = null
}

function destroyTemplateEditor() {
  templateCodeEditor?.destroy()
  templateCodeEditor = null
}

function hiddenExerciseMarkerDecorations(view) {
  const decorations = []
  for (let lineNumber = 1; lineNumber <= view.state.doc.lines; lineNumber += 1) {
    const line = view.state.doc.line(lineNumber)
    if (/^\s*%\s*neope:part\s+id=[A-Za-z0-9_-]+\s*$/.test(line.text)) {
      decorations.push(Decoration.line({ attributes: { class: 'cm-neope-marker-line' } }).range(line.from))
    }
  }
  return Decoration.set(decorations)
}

const hiddenExerciseMarkers = ViewPlugin.fromClass(class {
  constructor(view) {
    this.decorations = hiddenExerciseMarkerDecorations(view)
  }

  update(update) {
    if (update.docChanged || update.viewportChanged) this.decorations = hiddenExerciseMarkerDecorations(update.view)
  }
}, { decorations: (plugin) => plugin.decorations })

function mountLatexEditor() {
  nextTick(() => {
    destroyLatexEditor()
    if (!latexEditorHost.value) return
    latexCodeEditor = new EditorView({
      state: EditorState.create({
        doc: activeExerciseCode.value,
        extensions: [
          basicSetup,
          latexEditorTheme,
          latexHighlighting,
          latexEditorTools,
          hiddenExerciseMarkers,
          latex({ enableAutocomplete: false, autoCloseBrackets: true, autoCloseTags: true, enableTooltips: true }),
          autocompletion({ override: [latexCompletion] }),
          keymap.of([
            indentWithTab,
            { key: 'Mod-s', run: () => { refreshLatexRender(); return true } },
            { key: 'Ctrl-s', run: () => { refreshLatexRender(); return true } },
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              activeExerciseVersion.value.enunciado = update.state.doc.toString()
              syncStructureFromCode(activeExerciseVersion.value)
              if (!hasExerciseSolutions(activeExerciseVersion.value.enunciado)) activeExerciseVersion.value.solucionIA = false
            }
          }),
        ],
      }),
      parent: latexEditorHost.value,
    })
    setLatexDiagnostics(latexCodeEditor, compilerError.value && !exerciseDiagnosticsStale.value ? exerciseDiagnostics.value : [])
  })
}

function mountTemplateEditor() {
  nextTick(() => {
    destroyTemplateEditor()
    if (!templateEditorHost.value) return
    templateCodeEditor = new EditorView({
      state: EditorState.create({
        doc: templateEditor.value.codigo,
        extensions: [
          basicSetup,
          latexEditorTheme,
          latexHighlighting,
          latexEditorTools,
          latex({ enableAutocomplete: false, autoCloseBrackets: true, autoCloseTags: true, enableTooltips: true }),
          autocompletion({ override: [templateLatexCompletion] }),
          keymap.of([indentWithTab]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) templateEditor.value.codigo = update.state.doc.toString()
          }),
        ],
      }),
      parent: templateEditorHost.value,
    })
  })
}

watch([compilerError, exerciseDiagnosticsStale, exerciseDiagnostics], () => {
  setLatexDiagnostics(latexCodeEditor, compilerError.value && !exerciseDiagnosticsStale.value ? exerciseDiagnostics.value : [])
})

async function locateExerciseError(error = exerciseDiagnostics.value.find((item) => item.line)) {
  exerciseEditorTab.value = 'code'
  await nextTick()
  if (!latexCodeEditor) { mountLatexEditor(); await nextTick() }
  if (error && !exerciseDiagnosticsStale.value) goToLatexLine(latexCodeEditor, error.line, error.column)
  else latexCodeEditor?.focus()
}

function openNewTemplate() {
  selectedTemplateId.value = null
  templateEditor.value = { ...emptyTemplate(), codigo: documentTemplateMetadataGuide }
  isEditingTemplate.value = true
  mountTemplateEditor()
}

function chooseTemplateFile() {
  if (!templateFileInput.value) return
  templateFileInput.value.value = ''
  templateFileInput.value.click()
}

async function importTemplateFile(event) {
  const file = event.target.files?.[0]
  if (!file) return
  if (!/\.tex$/i.test(file.name)) {
    templatesError.value = 'Solo se pueden importar archivos LaTeX con extensión .tex.'
    return
  }
  try {
    const code = await file.text()
    selectedTemplateId.value = null
    templateEditor.value = {
      id: null,
      nombre: file.name.replace(/\.tex$/i, ''),
      descripcion: '',
      codigo: code,
      archivo: file.name,
    }
    isEditingTemplate.value = true
    templatesError.value = ''
    mountTemplateEditor()
  } catch (error) {
    templatesError.value = 'No se ha podido leer el archivo seleccionado.'
    console.error('Error al importar plantilla:', error)
  }
}

function selectTemplate(template) {
  selectedTemplateId.value = template.id
  templateEditor.value = { ...template }
  isEditingTemplate.value = true
  mountTemplateEditor()
}

async function saveTemplate() {
  if (!templateEditor.value.nombre.trim() || !templateEditor.value.codigo.trim()) return
  if (isInternalTemplate(templateEditor.value)) {
    templatesError.value = 'ejercicio.tex es una plantilla interna y no se puede editar aquí.'
    return
  }
  try {
    const upgraded = migrateDocumentTemplate(templateEditor.value)
    readDocumentTemplate(upgraded.codigo)
    templateEditor.value.codigo = upgraded.codigo
  } catch (error) {
    templatesError.value = error.message
    return
  }
  const toolCommandError = validateDocumentToolCommands(templateEditor.value.codigo)
  if (toolCommandError) {
    templatesError.value = toolCommandError
    return
  }
  isSavingTemplate.value = true
  templatesError.value = ''
  try {
    const reference = templateEditor.value.id
      ? doc(db, 'plantillas', templateEditor.value.id)
      : doc(collection(db, 'plantillas'))
    const archivo = templateCompilerFileName(templateEditor.value)
    const data = {
      id: reference.id,
      archivo,
      nombre: templateEditor.value.nombre.trim(),
      descripcion: templateEditor.value.descripcion.trim(),
      codigo: templateEditor.value.codigo,
    }
    await setDoc(reference, data)
    const index = templates.value.findIndex((template) => template.id === reference.id)
    if (index === -1) templates.value.push(data)
    else templates.value[index] = data
    templates.value.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    selectedTemplateId.value = reference.id
    templateEditor.value = { ...data }
    try {
      await syncTemplateWithCompiler(data)
    } catch (error) {
      templatesError.value = 'La plantilla se ha guardado en Firestore, pero no se ha podido sincronizar con el servidor LaTeX. Se reintentará al volver a cargar la aplicación.'
      console.error('Error al sincronizar plantilla:', error)
    }
  } catch (error) {
    templatesError.value = 'No se ha podido guardar la plantilla en Firestore.'
    console.error('Error al guardar plantilla:', error)
  } finally {
    isSavingTemplate.value = false
  }
}

async function removeTemplate() {
  if (isInternalTemplate(templateEditor.value)) return
  if (!selectedTemplate.value) return
  isSavingTemplate.value = true
  templatesError.value = ''
  try {
    const templateToDelete = { ...selectedTemplate.value }
    await deleteDoc(doc(db, 'plantillas', templateToDelete.id))
    templates.value = templates.value.filter((template) => template.id !== templateToDelete.id)
    selectedTemplateId.value = null
    templateEditor.value = emptyTemplate()
    isEditingTemplate.value = false
    destroyTemplateEditor()
    try {
      await compilerRequest(`/preambles/${encodeURIComponent(templateToDelete.archivo)}`, { method: 'DELETE' })
    } catch (error) {
      templatesError.value = 'La plantilla se ha eliminado de Firestore, pero no se ha podido retirar del servidor LaTeX.'
      console.error('Error al eliminar la plantilla del compilador:', error)
    }
  } catch (error) {
    templatesError.value = 'No se ha podido eliminar la plantilla de Firestore.'
    console.error('Error al eliminar plantilla:', error)
  } finally {
    isSavingTemplate.value = false
  }
}

function openNewExercise() {
  stopWatchingExerciseCompilation()
  selectedExerciseId.value = null
  exerciseEditor.value = emptyExercise()
  exerciseSourceInstructions.value = ''
  newExerciseDraft.value = true
  exerciseEditorTab.value = 'code'
  exerciseContentTarget.value = null
  exerciseGradingTarget.value = null
  sessionUploadedAttachmentPaths.clear()
  pendingDeletedAttachments.splice(0)
  selectedExerciseVersion.value = 0
  compilerError.value = ''
  exercisePreviewTab.value = 'statement'
  exercisePreviewMode.value = 'segmented'
  exerciseView.value = 'edit'
  exerciseEditorBaseline.value = exerciseDraftFingerprint()
  mountLatexEditor()
}

function editExercise(exercise = selectedExercise.value) {
  if (!exercise) return
  newExerciseDraft.value = false
  selectedExerciseId.value = exercise.id
  exerciseEditor.value = normalizeExercise(exercise)
  exerciseSourceInstructions.value = ''
  exerciseEditorTab.value = 'code'
  exerciseContentTarget.value = null
  exerciseGradingTarget.value = null
  sessionUploadedAttachmentPaths.clear()
  pendingDeletedAttachments.splice(0)
  selectedExerciseVersion.value = 0
  compilerError.value = ''
  exercisePreviewTab.value = 'statement'
  exercisePreviewMode.value = 'segmented'
  exerciseView.value = 'edit'
  exerciseEditorBaseline.value = exerciseDraftFingerprint()
  exerciseCompilationStatus.value = exerciseEditor.value.compilation?.status || 'ready'
  isCompiling.value = ['queued', 'compiling'].includes(exerciseCompilationStatus.value)
  watchExerciseCompilation(exercise.id)
  mountLatexEditor()
}

async function cancelExerciseEdit({ force = false } = {}) {
  if (!force && !confirmDiscardExerciseChanges()) return
  stopWatchingExerciseCompilation()
  destroyLatexEditor()
  clearExercisePreviews()
  await cleanupSessionExerciseFiles()
  pendingDeletedAttachments.splice(0)
  exerciseView.value = 'search'
  newExerciseDraft.value = false
  exerciseEditor.value = emptyExercise()
  exerciseContentTarget.value = null
  exerciseGradingTarget.value = null
  selectedExerciseVersion.value = 0
  exercisePreviewMode.value = 'segmented'
  exerciseEditorBaseline.value = ''
}

function selectExerciseEditorTab(tab) {
  exerciseEditorTab.value = tab
  if (tab === 'contents' && exerciseContentTarget.value === null) {
    exerciseContentTarget.value = activeExerciseHasSections.value ? 0 : 'exercise'
  }
  if (tab === 'grading' && exerciseGradingTarget.value === null) {
    exerciseGradingTarget.value = activeExerciseHasSections.value ? 0 : 'exercise'
  }
  if (tab === 'code') nextTick(() => latexCodeEditor?.requestMeasure())
}

const exerciseContentModel = computed({
  get() {
    const structure = activeExerciseStructure.value
    const target = exerciseContentTarget.value
    const conceptIds = typeof target === 'number'
      ? structure.apartados[target]?.contenidos || []
      : target === 'global' && structure.apartados.length
        ? aggregateExerciseStructure(structure).contenidos
        : structure.contenidos || []
    return {
      ...normalizeCurriculum(exerciseEditor.value.curriculum),
      conceptIds: [...conceptIds],
    }
  },
  set(value) {
    const normalized = normalizeCurriculum(value)
    activeExerciseVersion.value.structure = updateExerciseConceptSelection(activeExerciseStructure.value, exerciseContentTarget.value, normalized.conceptIds)
    exerciseEditor.value.curriculum = {
      ...normalized,
      conceptIds: [...activeExerciseVersion.value.structure.contenidos],
    }
  },
})

function syncStructureFromCode(version = activeExerciseVersion.value) {
  const analysis = analyzeExerciseLatex(version.enunciado || '', version.structure || {})
  version.analysis = { valid: analysis.valid, ambiguous: analysis.ambiguous }
  if (!analysis.valid) return version.structure
  version.structure = mergeExerciseStructure(analysis.structure, version.structure || {})
  if (version === exerciseEditor.value) {
    exerciseEditor.value.curriculum = {
      ...normalizeCurriculum(exerciseEditor.value.curriculum),
      conceptIds: [...version.structure.contenidos],
    }
  }
  return version.structure
}

function replaceActiveExerciseCode(code, structure = null) {
  const version = activeExerciseVersion.value
  version.enunciado = code
  version.structure = structure || mergeExerciseStructure(parseExerciseLatex(code), version.structure || {})
  version.renderedLatex = ''
  if (latexCodeEditor && exerciseEditorTab.value === 'code') {
    latexCodeEditor.dispatch({ changes: { from: 0, to: latexCodeEditor.state.doc.length, insert: code } })
  }
}

function rebuildActiveExerciseCode() {
  const structure = aggregateExerciseStructure(activeExerciseStructure.value)
  replaceActiveExerciseCode(buildExerciseLatex(structure, { preserveApartadosEnvironment: true }), structure)
  if (activeExerciseVersion.value === exerciseEditor.value) {
    exerciseEditor.value.curriculum = {
      ...normalizeCurriculum(exerciseEditor.value.curriculum),
      conceptIds: [...structure.contenidos],
    }
  }
}

function updateExerciseMetric(field, value, apartadoIndex = null) {
  const number = Math.max(0, Number(value) || 0)
  const structure = activeExerciseStructure.value
  if (typeof apartadoIndex === 'number' && structure.apartados[apartadoIndex]) {
    structure.apartados[apartadoIndex][field] = field === 'puntuacion' ? Math.round(number * 4) / 4 : Math.round(number)
  } else if (!structure.apartados.length) {
    structure[field] = field === 'puntuacion' ? Math.round(number * 4) / 4 : Math.round(number)
  }
  activeExerciseVersion.value.structure = aggregateExerciseStructure(structure)
  rebuildActiveExerciseCode()
}

function selectExercisePartContents(apartadoIndex) {
  exerciseContentTarget.value = apartadoIndex
  selectExerciseEditorTab('contents')
}

function selectExercisePartGrading(apartadoIndex = null) {
  exerciseGradingTarget.value = typeof apartadoIndex === 'number'
    ? apartadoIndex
    : activeExerciseHasSections.value ? 0 : 'exercise'
  selectExerciseEditorTab('grading')
}

function updateExerciseGrading(structure) {
  activeExerciseVersion.value.structure = aggregateExerciseStructure(structure)
}

function selectedGradingTargetLabel() {
  if (typeof exerciseGradingTarget.value === 'number') {
    return `Criterios del apartado ${String.fromCharCode(97 + exerciseGradingTarget.value)}`
  }
  return 'Criterios de calificación del ejercicio'
}

function selectedContentTargetLabel() {
  if (typeof exerciseContentTarget.value === 'number') {
    return `Contenidos del apartado ${String.fromCharCode(97 + exerciseContentTarget.value)}`
  }
  return exerciseContentTarget.value === 'global'
    ? 'Contenidos del ejercicio completo'
    : 'Contenidos del ejercicio'
}

function partPdfUrl(apartado, solved = false) {
  return solved
    ? apartado?.previewPdfSolucion || apartado?.pdfsolucion || ''
    : apartado?.previewPdfEnunciado || apartado?.pdfenunciado || ''
}

function mainPartPdfUrl(solved = false) {
  const structure = activeExerciseStructure.value
  return solved
    ? structure.previewPdfSolucion || structure.pdfsolucion || ''
    : structure.previewPdfEnunciado || structure.pdfenunciado || ''
}

function formatExerciseLatex() {
  formatLatexEditor(latexCodeEditor)
}

function ensureExerciseId() {
  if (!exerciseEditor.value.id) exerciseEditor.value.id = doc(collection(db, 'ejercicios')).id
  return exerciseEditor.value.id
}

function nextExerciseImageNumber() {
  const versions = [exerciseEditor.value, ...exerciseEditor.value.variaciones]
  const numbers = [...versions.flatMap((version) => [...(version.archivos || []), ...(version.imageHistory || [])]), ...pendingDeletedAttachments]
    .map((file) => Number(String(file.latexName || '').match(/^imagen(\d+)$/)?.[1]) || 0)
  return Math.max(0, ...numbers) + 1
}

function openExerciseFilePicker() {
  exerciseAttachmentInput.value?.click()
}

async function uploadExerciseFiles(event, { openGenerator = false } = {}) {
  const files = [...(event?.dataTransfer?.files || event?.target?.files || [])]
  if (!files.length || isUploadingExerciseFiles.value) return
  isUploadingExerciseFiles.value = true
  exercisesError.value = ''
  let uploadedCount = 0
  const version = activeExerciseVersion.value
  if (!Array.isArray(version.archivos)) version.archivos = normalizeExerciseFiles(activeExerciseFiles.value)
  try {
    const exerciseId = ensureExerciseId()
    const rejected = []
    let imageNumber = nextExerciseImageNumber()
    for (const file of files) {
      const extension = exerciseImageExtension(file)
      if (!extension || file.size > 5 * 1024 * 1024) {
        rejected.push(file.name)
        continue
      }
      const latexName = `imagen${imageNumber}`
      const compilerName = `${latexName}.${extension}`
      const path = version === exerciseEditor.value ? `ejercicios/${exerciseId}/archivos/${compilerName}` : `ejercicios/${exerciseId}/variantes/${version.id}/archivos/${compilerName}`
      const reference = storageRef(storage, path)
      await uploadBytes(reference, file, {
        contentType: file.type || 'application/octet-stream',
        customMetadata: { exerciseId, originalName: file.name, latexName, compilerName },
      })
      const url = await getDownloadURL(reference)
      version.archivos.push({
        id: latexName,
        nombre: compilerName,
        originalName: file.name,
        latexName,
        compilerName,
        path,
        url,
        type: file.type || 'application/octet-stream',
        size: file.size,
      })
      sessionUploadedAttachmentPaths.add(path)
      uploadedCount += 1
      imageNumber += 1
    }
    if (rejected.length) exercisesError.value = `No se han añadido: ${rejected.join(', ')}. Usa PNG, JPG o PDF de hasta 5 MB.`
    if (openGenerator && uploadedCount > 0) {
      exerciseEditorTab.value = 'files'
      exerciseSourceDialog.value = true
    }
  } catch (error) {
    exercisesError.value = error.message || 'No se han podido subir los archivos.'
    console.error('Error al subir archivos del ejercicio:', error)
  } finally {
    if (event?.target && 'value' in event.target && !event?.dataTransfer) event.target.value = ''
    isUploadingExerciseFiles.value = false
  }
}

function exerciseFilesDragOver(event) {
  if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  exerciseFilesDragging.value = true
}

function exerciseFilesDragLeave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) exerciseFilesDragging.value = false
}

function exerciseFilesDrop(event) {
  if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return
  event.preventDefault()
  exerciseFilesDragging.value = false
  void uploadExerciseFiles(event)
}

function openExerciseSourcePicker() {
  exerciseSourceInput.value?.click()
}

async function createExerciseFromSourceFiles(event) {
  if (!event?.target?.files?.length) return
  openNewExercise()
  await nextTick()
  await uploadExerciseFiles(event, { openGenerator: true })
}

function arrayBufferBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

async function exerciseFilesForAi() {
  const files = []
  let encodedSize = 0
  if (activeExerciseFiles.value.length > 6) throw new Error('La generación admite hasta 6 archivos de referencia. Retira los que no necesites para esta generación.')
  for (const file of normalizeExerciseFiles(activeExerciseFiles.value).slice(0, 6)) {
    const response = await fetch(file.url)
    if (!response.ok) throw new Error(`No se ha podido leer ${file.originalName || file.nombre}.`)
    const blob = await response.blob()
    const dataUrl = `data:${file.type || blob.type};base64,${arrayBufferBase64(await blob.arrayBuffer())}`
    encodedSize += dataUrl.length
    if (encodedSize > 7_500_000) throw new Error('Los archivos superan el tamaño máximo de 7,5 MB para analizarlos con IA.')
    files.push({ name: file.originalName || file.nombre || file.compilerName, compilerName: file.compilerName, mimeType: file.type || blob.type, dataUrl })
  }
  return files
}

function exerciseGenerationConceptCatalog(selectedIds = normalizeCurriculum(exerciseEditor.value.curriculum).conceptIds) {
  return mathConceptNodes.value.map((node) => ({
    id: node.id,
    title: node.title,
    path: conceptTitlePath(node.id).join(' · '),
    selected: selectedIds.includes(node.id),
  }))
}

function gradingCriteriaFromGenerated(items = []) {
  return items.map((item) => ({
    id: item.id || globalThis.crypto?.randomUUID?.() || `criterion-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    description: String(item.description || '').trim(),
    points: Math.max(0, Number(item.points) || 0),
    source: 'ai',
    model: selectedAiModel.value,
  })).filter((item) => item.description)
}

function generatedExerciseStructure(generated) {
  const includeSolutions = exerciseSourceOptions.generateSolutions
  const includeGrading = exerciseSourceOptions.generateGradingCriteria
  const previous = activeExerciseStructure.value
  const parts = (generated.parts || []).map((part, index) => ({
    id: globalThis.crypto?.randomUUID?.() || `part-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    enunciado: part.statement || '',
    respuesta: includeSolutions ? part.answer || '' : '',
    solucion: includeSolutions ? part.workedSolution || '' : '',
    puntuacion: Number(part.points) || 0,
    tiempo: Number(part.durationMinutes) || 0,
    contenidos: exerciseSourceOptions.inferConcepts ? part.contentIds || [] : previous.apartados?.[index]?.contenidos || [],
    gradingCriteria: includeGrading ? gradingCriteriaFromGenerated(part.achievements) : [],
  }))
  return aggregateExerciseStructure({
    enunciado: generated.statement || '',
    respuesta: includeSolutions ? generated.answer || '' : '',
    solucion: includeSolutions ? generated.workedSolution || '' : '',
    puntuacion: Number(generated.points) || 0,
    tiempo: Number(generated.durationMinutes) || 0,
    apartadosEnv: parts.length ? generated.partsEnvironment : null,
    partsEnvironment: parts.length ? generated.partsEnvironment : null,
    apartados: parts,
    final: '',
    info: generated.info || '',
    contenidos: exerciseSourceOptions.inferConcepts ? generated.contentIds || [] : previous.contenidos || [],
    contenidosGenerales: exerciseSourceOptions.inferConcepts ? generated.contentIds || [] : previous.contenidosGenerales || previous.contenidos || [],
    gradingCriteria: includeGrading ? gradingCriteriaFromGenerated(generated.achievements) : [],
  })
}

async function generateExerciseFromFiles() {
  if ((!activeExerciseFiles.value.length && !exerciseSourceInstructions.value.trim() && !exerciseStyleConceptIds().length) || isGeneratingExerciseFromFiles.value) return
  if (!isAppCheckConfigured) {
    exercisesError.value = 'App Check no está configurado en este entorno.'
    return
  }
  isGeneratingExerciseFromFiles.value = true
  exercisesError.value = ''
  try {
    const current = normalizeCurriculum(exerciseEditor.value.curriculum)
    const currentSubject = mathSubjectsById.get(current.subjectId)
    const response = await httpsCallable(functions, 'generateDocumentContent', { timeout: 310_000 })({
      model: selectedAiModel.value,
      mode: 'exercise',
      sourceType: exerciseGenerationSourceType(activeExerciseFiles.value.length, exerciseSourceInstructions.value),
      course: current.course || '',
      subjectId: current.subjectId || '',
      subjectTitle: currentSubject?.title || '',
      selectedConceptIds: exerciseStyleConceptIds(),
      styleConceptIds: exerciseStyleConceptIds(),
      concepts: exerciseGenerationConceptCatalog(exerciseStyleConceptIds()),
      subjectCatalog: mathSubjects.map((subject) => ({ id: subject.id, course: subject.course, title: subject.title })),
      generationOptions: { ...exerciseSourceOptions },
      instructions: exerciseSourceInstructions.value.trim(),
      latex: activeExerciseCode.value,
      files: await exerciseFilesForAi(),
      latexCapabilities: {
        customCommands: ['\\ej', '\\ap', '\\info', '\\M', '\\p', '\\T', '\\t', '\\includegraphics'],
        environments: ['apartados', 'apartadosc', 'solucion', 'tikzpicture', 'aligned', 'matrizp', 'detp', 'sistemap'],
      },
    })
    const generated = response.data?.generatedExercises?.[0]
    if (!generated) throw new Error('La IA no ha generado un ejercicio utilizable.')
    const generatedStructure = generatedExerciseStructure(generated)
    if (exerciseSourceOptions.transcribeLatex || !activeExerciseCode.value.trim()) {
      replaceActiveExerciseCode(buildExerciseLatex(generatedStructure, { preserveApartadosEnvironment: true }), generatedStructure)
      activeExerciseVersion.value.solucionIA = Boolean(exerciseSourceOptions.generateSolutions)
    } else {
      const structure = aggregateExerciseStructure(mergeGeneratedExercise(activeExerciseStructure.value, generatedStructure, exerciseSourceOptions))
      if (exerciseSourceOptions.generateSolutions) {
        replaceActiveExerciseCode(buildExerciseLatex(structure, { preserveApartadosEnvironment: true }), structure)
        activeExerciseVersion.value.solucionIA = true
      } else {
        activeExerciseVersion.value.structure = structure
      }
    }
    const inferredSubject = mathSubjectsById.get(response.data?.inferredSubjectId)
    if (exerciseSourceOptions.inferClassification && inferredSubject) {
      exerciseEditor.value.curriculum = {
        ...normalizeCurriculum(exerciseEditor.value.curriculum),
        course: inferredSubject.course || response.data?.inferredCourse || null,
        subjectId: inferredSubject.id,
      }
    }
    if (exerciseSourceOptions.inferConcepts) {
      exerciseEditor.value.curriculum = {
        ...normalizeCurriculum(exerciseEditor.value.curriculum),
        conceptIds: [...activeExerciseVersion.value.structure.contenidos],
      }
    }
    if (exerciseSourceOptions.inferCompetencial) {
      exerciseEditor.value.curriculum.competencial = Boolean(generated.competencial)
    }
    exerciseSourceDialog.value = false
    mountLatexEditor()
  } catch (error) {
    exercisesError.value = error?.message || 'No se ha podido generar el ejercicio.'
    showAppErrorToast(exercisesError.value, { copyText: exercisesError.value })
  } finally {
    isGeneratingExerciseFromFiles.value = false
  }
}

async function removeExerciseFile(file) {
  activeExerciseVersion.value.archivos = activeExerciseFiles.value.filter((item) => item.path !== file.path)
  if (file.pendingDataUrl) { revokePendingImage(file); return }
  if (sessionUploadedAttachmentPaths.has(file.path)) {
    sessionUploadedAttachmentPaths.delete(file.path)
    try { await deleteObject(storageRef(storage, file.path)) } catch (error) { console.warn('No se ha podido retirar el archivo recién subido:', error) }
    return
  }
  pendingDeletedAttachments.push(file)
}

async function cleanupSessionExerciseFiles() {
  const paths = [...sessionUploadedAttachmentPaths]
  let protectedPaths = new Set()
  if (exerciseEditor.value.id && paths.length) {
    try {
      const snapshot = await getDoc(doc(db, 'ejercicios', exerciseEditor.value.id))
      if (snapshot.exists()) protectedPaths = exerciseStoredImagePaths(snapshot.data())
    } catch (error) {
      console.warn('No se borran adjuntos hasta confirmar si el ejercicio llegó a guardarse:', error)
      return
    }
  }
  sessionUploadedAttachmentPaths.clear()
  await Promise.all(paths.filter((path) => !protectedPaths.has(path)).map(async (path) => {
    try { await deleteObject(storageRef(storage, path)) } catch (error) { console.warn('No se ha podido limpiar un archivo temporal:', error) }
  }))
}

function formatFileSize(bytes) {
  if (!bytes) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function clearExerciseCurriculumFilters() {
  exerciseSearchCurriculum.value = emptyCurriculum()
  exerciseSearchCompleteness.value = 'all'
  exerciseSearchPublication.value = 'all'
  exerciseSearchSolution.value = 'all'
}

function selectExerciseVersion(version) {
  if (version === null || version < 0 || version > exerciseEditor.value.variaciones.length) return
  selectedExerciseVersion.value = version
  exerciseContentTarget.value = null
  exerciseGradingTarget.value = null
  exerciseCompilationStatus.value = activeExerciseVersion.value.compilation?.status || exerciseEditor.value.compilation?.status || 'ready'
  isCompiling.value = ['queued', 'compiling'].includes(exerciseCompilationStatus.value)
  exercisePreviewTab.value = compiledSolutionPdfUrl.value && exercisePreviewTab.value === 'solution' ? 'solution' : 'statement'
  if (!activeExerciseHasSections.value) exercisePreviewMode.value = 'complete'
  compilerError.value = ''
  mountLatexEditor()
}

function setExercisePreviewMode(mode) {
  if (!['complete', 'segmented'].includes(mode)) return
  exercisePreviewMode.value = mode
}

function deleteSelectedVariation() {
  const index = selectedExerciseVersion.value - 1
  if (index < 0 || index >= exerciseEditor.value.variaciones.length) return
  const [deletedVariation] = exerciseEditor.value.variaciones.splice(index, 1)
  const archive = [...(deletedVariation.archivos || []), ...(deletedVariation.imageHistory || [])].map((file) => archivedImage(file)).filter(Boolean)
  exerciseEditor.value.imageHistory = [...(exerciseEditor.value.imageHistory || []), ...archive]
  ;(deletedVariation.archivos || []).forEach(revokePendingImage)
  clearVersionPreview(deletedVariation)
  selectedExerciseVersion.value = 0
  exercisePreviewTab.value = 'statement'
  exercisePreviewMode.value = activeExerciseHasSections.value ? 'segmented' : 'complete'
  compilerError.value = ''
  mountLatexEditor()
}

function openSolutionInstructions(apartadoIndex = null) {
  solutionTargetPart.value = apartadoIndex
  solutionInstructions.value = exerciseEditor.value.aiInstructions || ''
  solutionInstructionsDialog.value = true
}

async function saveExerciseAiInstructions(instructions) {
  const editor = exerciseEditor.value
  const value = instructions.trim()
  editor.aiInstructions = value
  if (editor.id && selectedExerciseId.value === editor.id) {
    await updateDoc(doc(db, 'ejercicios', editor.id), { aiInstructions: value })
    const listed = exercises.value.find((item) => item.id === editor.id)
    if (listed) listed.aiInstructions = value
  }
}

async function confirmSolutionGeneration() {
  const instructions = solutionInstructions.value.trim()
  const target = solutionTargetPart.value
  try { await saveExerciseAiInstructions(instructions) } catch (error) {
    exercisesError.value = 'No se han podido guardar las indicaciones del ejercicio. Vuelve a intentarlo.'
    return
  }
  solutionInstructionsDialog.value = false
  if (target === null) void generateOriginalExerciseSolution(instructions)
  else void generateExercisePartSolution(target, instructions)
}

async function generateOriginalExerciseSolution(instructions = '') {
  if (selectedExerciseVersion.value !== 0 || isGeneratingSolution.value || hasExerciseSolutions(activeExerciseCode.value)) return
  if (!isAppCheckConfigured) {
    exercisesError.value = 'App Check no está configurado en este entorno. Añade VITE_FIREBASE_APP_CHECK_KEY y registra el token de depuración de localhost en Firebase.'
    return
  }

  isGeneratingSolution.value = true
  exercisesError.value = ''
  try {
    const generateSolution = httpsCallable(functions, 'generateExerciseSolution', { timeout: 120_000 })
    const sourceAnalysis = analyzeExerciseLatex(activeExerciseCode.value, activeExerciseVersion.value.structure || {})
    if (!sourceAnalysis.valid) throw new Error('El código LaTeX está incompleto. Corrige las llaves o entornos antes de generar soluciones.')
    const sourceStructure = mergeExerciseStructure(sourceAnalysis.structure, activeExerciseVersion.value.structure || {})
    const sourceExercise = sourceAnalysis.ambiguous
      ? buildExerciseLatex(sourceStructure, { preserveApartadosEnvironment: true })
      : activeExerciseCode.value
    if (sourceAnalysis.ambiguous) replaceActiveExerciseCode(sourceExercise, sourceStructure)
    const preambleName = exercisePreambleName()
    let previousAttempt = ''
    let compileError = ''
    let solvedExercise = ''
    let statementPdf
    let solutionPdf

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await generateSolution({
        enunciado: sourceExercise,
        model: selectedAiModel.value,
        curriculum: exerciseAiCurriculum(),
        styleConceptIds: exerciseStyleConceptIds(),
        instructions,
        previousAttempt,
        compileError,
      })
      const candidate = removeBlankLinesInsideAligned(response.data?.enunciado?.trim() || '')
      if (!candidate) throw new Error('La IA no ha devuelto un ejercicio resuelto válido.')

      try {
        const sourceIssues = validateExerciseSolutionSource(normalizeDisplayMathDelimiters(sourceExercise), normalizeDisplayMathDelimiters(candidate))
        if (sourceIssues.length) throw new Error(sourceIssues.join(' '))
        solutionPdf = await compilePdfBlob(resolvedLatex(candidate), preambleName, undefined, exerciseRenderProfiles.solved)
        statementPdf = await compilePdfBlob(statementLatex(candidate), preambleName, undefined, exerciseRenderProfiles.statement)
        solvedExercise = candidate
        break
      } catch (error) {
        previousAttempt = candidate
        compileError = compileErrorWithSourceContext(candidate, preambleName, error)
      }
    }

    if (!solvedExercise || !statementPdf || !solutionPdf) {
      throw new Error(`La IA no ha generado una solución válida que conserve el enunciado tras tres intentos. ${compileError}`)
    }

    const generatedStructure = mergeExerciseStructure(
      parseExerciseLatex(solvedExercise),
      activeExerciseVersion.value.structure || {},
    )
    activeExerciseVersion.value.enunciado = solvedExercise
    activeExerciseVersion.value.structure = generatedStructure
    activeExerciseVersion.value.renderedLatex = ''
    activeExerciseVersion.value.solucionIA = true
    setActivePreviewPdf('enunciado', URL.createObjectURL(statementPdf))
    setActivePreviewPdf('resuelto', URL.createObjectURL(solutionPdf))
    mountLatexEditor()
    exercisePreviewTab.value = 'solution'
    await compileExerciseSolutionPreviews(solvedExercise, generatedStructure, preambleName, { compileFull: false })
    const queued = await refreshLatexRender({ preservePreviews: true, preferredPreviewTab: 'solution' })
    if (!queued) throw new Error(compilerError.value || 'La solución se ha generado, pero no se ha podido guardar y encolar su compilación.')
  } catch (error) {
    exercisesError.value = error.message || 'No se ha podido generar la solución con IA.'
    console.error('Error al generar solución:', error)
  } finally {
    isGeneratingSolution.value = false
  }
}

async function deleteOriginalExerciseSolution() {
  if (selectedExerciseVersion.value !== 0 || !hasExerciseSolutions(exerciseEditor.value.enunciado) || isDeletingSolution.value) return

  isDeletingSolution.value = true
  exercisesError.value = ''
  try {
    const codeWithoutSolution = statementLatex(exerciseEditor.value.enunciado)
    const pdf = { ...exerciseEditor.value.pdf, resuelto: null }
    const structure = mergeExerciseStructure(parseExerciseLatex(codeWithoutSolution), exerciseEditor.value.structure || {})
    structure.solucion = ''
    structure.pdfsolucion = null
    structure.pdfsolucioncompleto = null
    setPartPreviewPdf(structure, 'previewPdfSolucion')
    structure.apartados.forEach((apartado) => {
      apartado.solucion = ''
      apartado.pdfsolucion = null
      setPartPreviewPdf(apartado, 'previewPdfSolucion')
    })

    exerciseEditor.value.enunciado = codeWithoutSolution
    exerciseEditor.value.solucionIA = false
    exerciseEditor.value.pdf = pdf
    exerciseEditor.value.structure = aggregateExerciseStructure(structure)
    exerciseEditor.value.renderedLatex = codeWithoutSolution
    setActivePreviewPdf('resuelto', null)
    exercisePreviewTab.value = 'statement'
    compilerError.value = ''
    mountLatexEditor()
    await refreshLatexRender()
  } catch (error) {
    exercisesError.value = error.message || 'No se ha podido eliminar la solución.'
    console.error('Error al eliminar solución:', error)
  } finally {
    isDeletingSolution.value = false
  }
}

async function generateExercisePartSolution(apartadoIndex, instructions = '') {
  const structure = activeExerciseStructure.value
  const apartado = structure.apartados[apartadoIndex]
  if (!apartado || apartado.solucion?.trim() || isGeneratingPartSolution.value !== null) return
  if (!isAppCheckConfigured) {
    exercisesError.value = 'App Check no está configurado en este entorno. Añade VITE_FIREBASE_APP_CHECK_KEY y registra el token de depuración de localhost en Firebase.'
    return
  }

  isGeneratingPartSolution.value = apartadoIndex
  exercisesError.value = ''
  try {
    const generateSolution = httpsCallable(functions, 'generateExerciseSolution', { timeout: 120_000 })
    const focusedStructure = {
      ...structure,
      apartados: [{ ...apartado }],
      final: '',
    }
    const sourceExercise = buildExerciseLatex(focusedStructure, { includeSolutions: false, includeAnswers: true })
    const response = await generateSolution({
      enunciado: sourceExercise,
      model: selectedAiModel.value,
      curriculum: exerciseAiCurriculum(),
      styleConceptIds: exerciseStyleConceptIds(),
      instructions,
      previousAttempt: '',
      compileError: '',
    })
    const candidate = removeBlankLinesInsideAligned(response.data?.enunciado?.trim() || '')
    if (!candidate) throw new Error('La IA no ha devuelto una solución válida.')
    const sourceIssues = validateExerciseSolutionSource(normalizeDisplayMathDelimiters(sourceExercise), normalizeDisplayMathDelimiters(candidate))
    if (sourceIssues.length) throw new Error(sourceIssues.join(' '))
    await compilePdfBlob(resolvedLatex(candidate), exercisePreambleName(), undefined, exerciseRenderProfiles.solved)
    const generated = parseExerciseLatex(candidate)
    const generatedPart = generated.apartados[0]
    const solution = generatedPart?.solucion || generated.solucion
    if (!solution?.trim()) throw new Error('La IA no ha incluido el entorno solucion para este apartado.')
    apartado.solucion = solution
    if (!apartado.respuesta && generatedPart?.respuesta) apartado.respuesta = generatedPart.respuesta
    activeExerciseVersion.value.solucionIA = true
    rebuildActiveExerciseCode()
    exercisePreviewTab.value = 'solution'
    await compileExerciseSolutionPreviews(
      activeExerciseCode.value,
      activeExerciseStructure.value,
      exercisePreambleName(),
      { apartadoIndex },
    )
    const queued = await refreshLatexRender({ preservePreviews: true, preferredPreviewTab: 'solution' })
    if (!queued) throw new Error(compilerError.value || 'La solución se ha generado, pero no se ha podido guardar y encolar su compilación.')
  } catch (error) {
    exercisesError.value = error.message || 'No se ha podido generar la solución del apartado.'
    console.error('Error al generar la solución del apartado:', error)
  } finally {
    isGeneratingPartSolution.value = null
  }
}

function deleteExercisePartSolution(apartadoIndex) {
  const apartado = activeExerciseStructure.value.apartados[apartadoIndex]
  if (!apartado?.solucion?.trim()) return
  apartado.solucion = ''
  apartado.pdfsolucion = null
  if (apartado.previewPdfSolucion?.startsWith('blob:')) URL.revokeObjectURL(apartado.previewPdfSolucion)
  apartado.previewPdfSolucion = null
  rebuildActiveExerciseCode()
  setActivePreviewPdf('resuelto', null)
  exercisePreviewTab.value = 'statement'
  if (!hasExerciseSolutions(activeExerciseCode.value)) {
    activeExerciseVersion.value.solucionIA = false
  }
}

async function openVariationGeneration() {
  if (isGeneratingVariation.value || isSavingExercise.value) return
  exerciseVisuals.form.experimental = false
  exerciseVisuals.form.instructions = ''
  exerciseVisuals.form.exerciseInstructions = exerciseEditor.value.aiInstructions || ''
  pendingVisualVariant.value = null
  exercisesError.value = ''
  exerciseVisuals.generationDialog = true
  if (!exerciseVisuals.catalog.length) await exerciseVisuals.loadCatalog()
}

async function addExerciseVariation(experimental = false) {
  const original = buildExerciseLatex(exerciseEditor.value.structure || parseExerciseLatex(exerciseEditor.value.enunciado), { includeCriteria: false, preserveApartadosEnvironment: true }).trim()
  if (!original || isGeneratingVariation.value) return
  if (!isAppCheckConfigured) { exercisesError.value = 'App Check no está configurado en este entorno.'; return }
  const editor = exerciseEditor.value
  const sourceStructure = editor.structure || parseExerciseLatex(editor.enunciado)
  const sourceConceptIds = variationConceptIds()
  const sourceSegments = sourceStructure.apartados?.length ? sourceStructure.apartados : [sourceStructure]
  const gradingReference = sourceSegments.map((segment, index) => ({ label: sourceStructure.apartados?.length ? `Apartado ${String.fromCharCode(97 + index)}` : 'Ejercicio', criteria: (segment.gradingCriteria || []).map(({ description, points }) => ({ description, points })) }))
  const model = selectedAiModel.value
  const imageOutput = exerciseVisuals.imageModels.length ? 'raster' : 'tikz'
  const cacheKey = JSON.stringify([editor.id, original, gradingReference, sourceConceptIds, model, experimental === true, exerciseVisuals.form.imageMode, imageOutput, exerciseVisuals.form.exerciseInstructions.trim()])
  isGeneratingVariation.value = true
  const startedAt = Date.now()
  let progressPhase = 'Preparando referencia visual'
  const updateProgressText = () => { variationProgressText.value = progressPhase + ' · ' + Math.floor((Date.now() - startedAt) / 1000) + ' s' }
  updateProgressText()
  const timer = window.setInterval(updateProgressText, 1000)
  exercisesError.value = ''
  let generatedFile = null
  try {
    await saveExerciseAiInstructions(exerciseVisuals.form.exerciseInstructions)
    let draft = pendingVisualVariant.value?.key === cacheKey ? pendingVisualVariant.value : null
    if (!draft) {
      const references = await exerciseVisuals.referenceImages(editor)
      progressPhase = experimental ? 'Analizando el ejercicio y sus imágenes' : 'Generando ejercicio'
      updateProgressText()
      const response = await httpsCallable(functions, 'generateExerciseVariation', { timeout: 125000 })({
        enunciado: original, tags: editor.tags, variaciones: editor.variaciones.map((variation) => variation.enunciado),
        model, experimental: experimental === true, variationMode: experimental ? 'concepts' : 'original', curriculum: variationCurriculum(),
        styleConceptIds: exerciseStyleConceptIds(),
        gradingReference,
        instructions: exerciseVisuals.form.exerciseInstructions,
        visualGeneration: true, imageMode: exerciseVisuals.form.imageMode,
        imageOutput,
        imageInstructions: exerciseVisuals.form.exerciseInstructions, referenceImages: references,
      })
      const enunciado = response.data?.enunciado?.trim()
      if (!enunciado) throw new Error('La IA no ha devuelto un ejercicio válido.')
      draft = { key: cacheKey, id: crypto.randomUUID(), enunciado, model: response.data.model || model, imagePlan: response.data.imagePlan || { needed: false }, references }
      pendingVisualVariant.value = draft
    }
    const variation = normalizeVariation({ id: draft.id, enunciado: draft.enunciado, modelo: draft.model, archivos: [], visualGeneration: { imagePlan: draft.imagePlan, sourceExerciseId: editor.id || null, createdAt: new Date().toISOString() } })
    variation.studentTrainingPublished = false
    variation.archivos = normalizeExerciseFiles(referencedImageFiles(variation.enunciado, editor.archivos))
    if (draft.imagePlan.needed) {
      if (!exerciseVisuals.form.imageModel) throw new Error('El ejercicio está preparado. Selecciona un generador para crear su imagen.')
      progressPhase = 'Generando la imagen'
      updateProgressText()
      generatedFile = await exerciseVisuals.prepareVariationImage(draft.imagePlan, variation, draft.references, exerciseVisuals.form.exerciseInstructions)
      variation.enunciado = replaceGraphicReference(variation.enunciado, 'neope_generated_1', generatedFile.latexName)
      variation.archivos.push(generatedFile)
      variation.structure = mergeExerciseStructure(parseExerciseLatex(variation.enunciado), variation.structure)
    }
    if (exerciseEditor.value !== editor) throw new Error('El ejercicio ha cambiado. Vuelve a abrir la generación sobre el ejercicio actual.')
    const originalStructure = sourceStructure
    let structure = parseExerciseLatex(variation.enunciado)
    if (!experimental) {
      structure.contenidosGenerales = [...(originalStructure.contenidosGenerales || [])]
      structure.contenidos = [...(originalStructure.contenidos || [])]
      structure.apartados.forEach((part, index) => {
        const originalPart = (originalStructure.apartados || []).find((item) => item.id === part.id) || originalStructure.apartados?.[index]
        part.contenidos = [...(originalPart?.contenidos || [])]
      })
    }
    variation.structure = aggregateExerciseStructure(structure)
    const needsSolution = structure.apartados.length ? structure.apartados.some((part) => !part.solucion?.trim()) : !structure.solucion?.trim()
    if (needsSolution) {
      progressPhase = 'Resolviendo la variante'
      updateProgressText()
      const response = await httpsCallable(functions, 'generateExerciseSolution', { timeout: 120000 })({ enunciado: variation.enunciado, model, instructions: exerciseVisuals.form.exerciseInstructions, curriculum: exerciseAiCurriculum(), styleConceptIds: exerciseStyleConceptIds() })
      const solved = removeBlankLinesInsideAligned(response.data?.enunciado?.trim() || '')
      const issues = validateExerciseSolutionSource(normalizeDisplayMathDelimiters(variation.enunciado), normalizeDisplayMathDelimiters(solved))
      if (!solved || issues.length) throw new Error(`No se ha podido completar la solución de la variante. ${issues[0] || ''}`)
      variation.enunciado = solved
      structure = mergeExerciseStructure(parseExerciseLatex(solved), variation.structure)
      variation.structure = structure
    }
    variation.solucionIA = true
    let segments = structure.apartados.length ? structure.apartados : [structure]
    if (segments.some((part) => !part.solucion?.trim())) throw new Error('Falta la solución de algún apartado de la variante.')
    if ((experimental || segments.some((part) => !part.contenidos?.length)) && editor.curriculum.subjectId) {
      progressPhase = 'Asignando contenidos'
      updateProgressText()
      const alignment = await httpsCallable(functions, 'generateDocumentContent', { timeout: 310000 })({ model, mode: 'align', course: editor.curriculum.course, subjectId: editor.curriculum.subjectId, selectedConceptIds: sourceConceptIds, concepts: exerciseGenerationConceptCatalog(sourceConceptIds), exercises: [{ sourceBlockId: variation.id, latex: variation.enunciado, segments: segments.map((part, index) => ({ segmentIndex: structure.apartados.length ? index : -1, points: Number(part.puntuacion) || 0, statement: part.enunciado || '', answer: part.respuesta || '', workedSolution: part.solucion || '', contentIds: part.contenidos || [], gradingCriteria: [] })) }] })
      for (const item of alignment.data?.alignments || []) {
        const target = structure.apartados.length ? structure.apartados[item.segmentIndex] : structure
        if (target && (experimental || !target.contenidos?.length)) target.contenidos = item.contentIds || []
      }
      variation.structure = aggregateExerciseStructure(structure)
      structure = variation.structure
      segments = structure.apartados.length ? structure.apartados : [structure]
    }
    if (experimental) {
      const covered = exerciseConceptClosure(segments.flatMap((part) => part.contenidos || []))
      const missing = terminalConceptIds(sourceConceptIds).filter((id) => !covered.has(id))
      if (missing.length) throw new Error('No se han podido vincular todos los conceptos originales a la variante.')
    }
    const eligible = segments.map((part, index) => ({ id: structure.apartados.length ? part.id : 'exercise', label: structure.apartados.length ? `Apartado ${String.fromCharCode(97 + index)}` : 'Ejercicio', points: Number(part.puntuacion) || 0, statement: part.enunciado || '', answer: part.respuesta || '', workedSolution: part.solucion || '', contentIds: part.contenidos || [], ...(!experimental && gradingReference[index]?.criteria?.length ? { referenceCriteria: gradingReference[index].criteria } : {}) }))
    if (eligible.some((part) => !part.points || !part.statement.trim())) throw new Error('La variante necesita enunciados y puntuaciones en todos sus apartados antes de generar los criterios.')
    progressPhase = 'Preparando criterios de calificación'
    updateProgressText()
    const gradingRequest = { model, course: editor.curriculum.course, subjectId: editor.curriculum.subjectId, subjectTitle: mathSubjectsById.get(editor.curriculum.subjectId)?.title || '', curriculum: exerciseAiCurriculum(), latex: variation.enunciado, gradingContext: gradingReference, segments: eligible }
    let criteria = new Map()
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const grading = await httpsCallable(functions, 'suggestExerciseGradingCriteria', { timeout: 120000 })(gradingRequest)
        criteria = new Map((grading.data?.segments || []).map((item) => [item.segmentId, item.gradingCriteria]))
        if (eligible.some((segment) => {
          const items = criteria.get(segment.id)
          return !Array.isArray(items) || !items.length || items.some((item) => !String(item?.description || '').trim() || !(Number(item.points) > 0) || Math.abs(Number(item.points) * 4 - Math.round(Number(item.points) * 4)) > 1e-8)
            || Math.abs(items.reduce((sum, item) => sum + Number(item.points), 0) - segment.points) > 1e-8
        })) throw new Error('La IA no ha devuelto criterios completos y puntuados en cuartos para todos los apartados.')
        break
      } catch (error) {
        if (attempt || (error?.code && !['functions/internal', 'functions/failed-precondition'].includes(error.code))) throw error
        progressPhase = 'Reintentando los criterios de calificación'
        updateProgressText()
      }
    }
    segments.forEach((part, index) => { part.gradingCriteria = criteria.get(eligible[index].id) || [] })
    variation.structure = aggregateExerciseStructure(structure)
    variation.enunciado = buildExerciseLatex(variation.structure, { preserveApartadosEnvironment: true })
    if (segments.some((part) => !part.gradingCriteria.length)) throw new Error('Faltan criterios de calificación en algún apartado de la variante.')
    if (segments.some((part) => !part.contenidos?.length)) throw new Error('Faltan contenidos en algún apartado de la variante.')
    if (exerciseEditor.value !== editor) throw new Error('El ejercicio ha cambiado. Vuelve a abrir la generación sobre el ejercicio actual.')
    editor.variaciones.push(variation)
    generatedFile = null
    pendingVisualVariant.value = null
    exerciseVisuals.generationDialog = false
    selectExerciseVersion(editor.variaciones.length)
    mountLatexEditor()
    progressPhase = 'Compilando la previsualización'
    updateProgressText()
    await compileExercisePreviews(variation.enunciado, exercisePreambleName())
  } catch (error) {
    if (generatedFile) revokePendingImage(generatedFile)
    if (exerciseEditor.value === editor && selectedExerciseVersion.value > 0) mountLatexEditor()
    exercisesError.value = error.message || 'No se ha podido generar la variante con su imagen.'
  } finally {
    window.clearInterval(timer)
    isGeneratingVariation.value = false
    variationProgressText.value = ''
  }
}

function exerciseCompileAssets(files = activeExerciseFiles.value) {
  return exerciseImageAssets(normalizeExerciseFiles(files).filter((file) => exerciseImageExtension(file)))
}

async function compilePdfBlob(code, preambleName, assets = exerciseCompileAssets(), profile = exerciseRenderProfiles.statement) {
  const body = codeForPreamble(removeBlankLinesInsideAligned(code), profile)
  const editorSource = activeExerciseCode.value
  const preamble = templates.value.find((template) => template.archivo === preambleName)?.codigo || ''
  try {
    const response = await compilerRequest('/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: body, preamble_name: preambleName, assets }),
    })
    return await response.blob()
  } catch (error) {
    error.latexContext = { body, preambleName, preamble, editorSource }
    throw error
  }
}

async function runWithConcurrency(items, limit, task) {
  const results = new Array(items.length)
  const errors = []
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      try {
        results[index] = await task(items[index], index)
      } catch (error) {
        errors.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  if (errors.length) throw errors[0]
  return results
}

async function compileExerciseSolutionPreviews(code, structure, preambleName, options = {}) {
  const apartadoIndex = Number.isInteger(options.apartadoIndex) ? options.apartadoIndex : null
  if (options.compileFull !== false) {
    if (hasExerciseSolutions(code)) {
      const solutionCode = buildExerciseLatex(structure, { includeSolutions: true, includeAnswers: true, includeCriteria: false, preserveApartadosEnvironment: false })
      const completeSolution = await compilePdfBlob(resolvedLatex(solutionCode), preambleName, undefined, exerciseRenderProfiles.solved)
      setActivePreviewPdf('resuelto', URL.createObjectURL(completeSolution))
    } else {
      setActivePreviewPdf('resuelto', null)
    }
  }

  if (apartadoIndex === null) {
    const solutionJobs = []
    if (!structure.solucion?.trim()) setPartPreviewPdf(structure, 'previewPdfSolucion')
    else solutionJobs.push({ target: structure, index: null })
    structure.apartados.forEach((apartado, index) => {
      if (!apartado.solucion?.trim()) setPartPreviewPdf(apartado, 'previewPdfSolucion')
      else solutionJobs.push({ target: apartado, index })
    })
    await runWithConcurrency(solutionJobs, 3, async ({ target, index }) => {
      const solutionPdf = await compilePdfBlob(buildExercisePartLatex(structure, index, {
          includeSolutions: true,
          includeAnswers: true,
      }), preambleName, undefined, exerciseRenderProfiles.segment)
      setPartPreviewPdf(target, 'previewPdfSolucion', solutionPdf)
    })
    return
  }

  const apartado = structure.apartados[apartadoIndex]
  if (!apartado) return
  if (!apartado.solucion?.trim()) {
    setPartPreviewPdf(apartado, 'previewPdfSolucion')
    return
  }
  const partSolution = await compilePdfBlob(buildExercisePartLatex(structure, apartadoIndex, {
    includeSolutions: true,
    includeAnswers: true,
  }), preambleName, undefined, exerciseRenderProfiles.segment)
  setPartPreviewPdf(apartado, 'previewPdfSolucion', partSolution)
}

async function compileExercisePreviews(code, preambleName = selectedPreamble.value) {
  if (!preambleName) {
    compilerError.value = 'Selecciona una plantilla antes de compilar.'
    return
  }
  isCompiling.value = true
  compilerError.value = ''
  try {
    activeExerciseVersion.value.enunciado = code
    const structure = syncStructureFromCode(activeExerciseVersion.value)
    const rebuiltCode = buildExerciseLatex(structure, {
      includeSolutions: true,
      includeAnswers: true,
      includeCriteria: false,
      preserveApartadosEnvironment: true,
    })
    const statementPdf = await compilePdfBlob(statementLatex(rebuiltCode), preambleName, undefined, exerciseRenderProfiles.statement)
    setActivePreviewPdf('enunciado', URL.createObjectURL(statementPdf))

    if (hasExerciseSolutions(rebuiltCode)) {
      await compileExerciseSolutionPreviews(rebuiltCode, structure, preambleName)
    } else {
      setActivePreviewPdf('resuelto', null)
      setPartPreviewPdf(structure, 'previewPdfSolucion')
      structure.apartados.forEach((apartado) => setPartPreviewPdf(apartado, 'previewPdfSolucion'))
      exercisePreviewTab.value = 'statement'
    }

    const statementJobs = [{ target: structure, index: null }, ...structure.apartados.map((apartado, index) => ({ target: apartado, index }))]
    await runWithConcurrency(statementJobs, 3, async ({ target, index }) => {
      const statement = await compilePdfBlob(buildExercisePartLatex(structure, index, {
        includeSolutions: false,
        includeAnswers: false,
      }), preambleName, undefined, exerciseRenderProfiles.segment)
      setPartPreviewPdf(target, 'previewPdfEnunciado', statement)
    })
    activeExerciseVersion.value.renderedLatex = code
  } catch (error) {
    compilerError.value = compilationErrorWithLatex(error)
  } finally {
    isCompiling.value = false
  }
}

async function refreshLatexRender(options = {}) {
  const preambleName = exercisePreambleName()
  if (!preambleName || !activeExerciseCode.value.trim() || isCompiling.value) return false
  const variationIndex = selectedExerciseVersion.value > 0 ? selectedExerciseVersion.value - 1 : null
  // Al pedir recompilar de forma explícita se deben regenerar también los PDF
  // cuyo código no haya cambiado: el archivo guardado puede haber desaparecido.
  // La generación automática de soluciones conserva la compilación selectiva.
  const mode = !options.preservePreviews || activeExerciseVersion.value.analysis?.ambiguous ? 'full' : 'selective'
  const previewPdf = options.preservePreviews ? { ...(activeExerciseVersion.value.previewPdf || {}) } : null
  const previewStructure = options.preservePreviews ? activeExerciseVersion.value.structure : null
  isCompiling.value = true
  compilerError.value = ''
  exerciseCompilationStatus.value = 'queued'
  try {
    const savedExercise = await saveExercise({ closeAfterSave: false })
    if (!savedExercise) {
      isCompiling.value = false
      exerciseCompilationStatus.value = 'error'
      return false
    }
    const queueCompilation = httpsCallable(functions, 'queueExerciseCompilation', { timeout: 30_000 })
    await queueCompilation({
      exerciseId: savedExercise.id,
      variationIndex,
      mode,
      preambleName,
    })
    const target = variationIndex === null
      ? exerciseEditor.value
      : exerciseEditor.value.variaciones[variationIndex]
    if (target) {
      target.compilation = { ...(target.compilation || {}), status: 'queued' }
      if (options.preservePreviews) {
        target.previewPdf = previewPdf
        copyPreviewStructureReferences(target.structure, previewStructure)
      }
    }
    watchExerciseCompilationInList(savedExercise.id)
    exercisePreviewTab.value = options.preferredPreviewTab === 'solution' && compiledSolutionPdfUrl.value
      ? 'solution'
      : 'statement'
    return true
  } catch (error) {
    compilerError.value = compilationErrorWithLatex(error)
    isCompiling.value = false
    exerciseCompilationStatus.value = 'error'
    return false
  }
}

function compilationSource(document = {}) {
  const block = (value) => value?.latex || ''
  return JSON.stringify({
    statement: block(document.statement),
    answer: block(document.answer),
    workedSolution: block(document.workedSolution),
    points: Number(document.points) || 0,
    partsEnvironment: document.partsEnvironment || null,
    parts: (document.parts || []).map((part) => ({
      id: part.id,
      statement: block(part.statement),
      answer: block(part.answer),
      workedSolution: block(part.workedSolution),
      points: Number(part.points) || 0,
    })),
    final: document.final || '',
    info: document.info || '',
  })
}

function compilationStateAfterSave(previous = {}, revision, sourceChanged = true) {
  if (!sourceChanged) return { ...previous, sourceRevision: revision }
  return {
    requestedRevision: Number(previous.requestedRevision) || null,
    readyRevision: Number(previous.readyRevision) || 0,
    status: 'outdated',
    requestedAt: previous.requestedAt || null,
    completedAt: previous.completedAt || null,
    error: null,
    sourceRevision: revision,
  }
}

function structuredVariationForSave(variation, previous = {}, previousExercise = {}) {
  const analysis = analyzeExerciseLatex(variation.enunciado || '', variation.structure || {})
  if (!analysis.valid) throw new Error('La variante contiene una estructura LaTeX incompleta.')
  variation.analysis = { valid: true, ambiguous: analysis.ambiguous }
  variation.structure = mergeExerciseStructure(analysis.structure, variation.structure || {})
  const candidate = exerciseDocumentStructure(variation.structure, previous, (Number(previous.revision) || 0) + 1)
  const files = normalizeExerciseFiles(versionImageFiles(exerciseEditor.value, variation))
  const previousFiles = versionImageFiles(previousExercise, previous)
  const sourceChanged = Number(previous.schemaVersion || 0) < 4 || compilationSource(candidate) !== compilationSource(previous)
    || imageAssetsSignature(files) !== imageAssetsSignature(previousFiles)
  const revision = sourceChanged ? (Number(previous.revision) || 0) + 1 : Number(previous.revision) || 1
  const persisted = {
    ...exerciseDocumentStructure(variation.structure, previous, revision),
    id: variation.id || previous.id || crypto.randomUUID(),
    archivos: files,
    imageHistory: variation.imageHistory || [],
    figureGenerations: variation.figureGenerations || [],
    visualGeneration: variation.visualGeneration || previous.visualGeneration || null,
    modelo: variation.modelo || previous.modelo || null,
    ...(variation.trainingKey || previous.trainingKey ? { trainingKey: variation.trainingKey || previous.trainingKey } : {}),
    ...(variation.versionOrigin || previous.versionOrigin ? { versionOrigin: variation.versionOrigin || previous.versionOrigin } : {}),
    solucionIA: Boolean(variation.solucionIA),
    studentTrainingPublished: typeof variation.studentTrainingPublished === 'boolean' ? variation.studentTrainingPublished : previous.studentTrainingPublished === true,
    compilation: compilationStateAfterSave(previous.compilation, revision, sourceChanged),
  }
  const nextPaths = new Set(exercisePdfStoragePaths(persisted))
  persisted.pendingStorageCleanup = [...new Set([
    ...(previous.pendingStorageCleanup || []),
    ...exercisePdfStoragePaths(previous).filter((path) => !nextPaths.has(path)),
  ])]
  return persisted
}

function exerciseStoredImagePaths(exercise = {}) {
  return new Set([exercise, ...(exercise.variaciones || []), ...(exercise.archivedVersions || [])].flatMap((version) => [...(version.archivos || []), ...(version.imageHistory || [])]).map((file) => file.path).filter(Boolean))
}

async function stagePendingExerciseImages() {
  const exerciseId = ensureExerciseId()
  for (const [index, version] of [exerciseEditor.value, ...exerciseEditor.value.variaciones].entries()) {
    if (!Array.isArray(version.archivos)) continue
    if (index > 0 && !version.id) version.id = crypto.randomUUID()
    for (const file of version.archivos) {
      if (!file.pendingDataUrl) continue
      const blob = await (await fetch(file.pendingDataUrl)).blob()
      const extension = file.type === 'image/jpeg' ? 'jpg' : 'png'
      const variantId = index === 0 ? 'original' : version.id
      const path = 'ejercicios/' + exerciseId + '/variantes/' + variantId + '/imagenes/' + file.id + '.' + extension
      const reference = storageRef(storage, path)
      await uploadBytes(reference, blob, { contentType: file.type, customMetadata: { exerciseId, variantId, model: file.generation?.model || '', compilerName: file.compilerName } })
      sessionUploadedAttachmentPaths.add(path)
      const url = await getDownloadURL(reference)
      revokePendingImage(file)
      file.path = path
      file.url = url
      delete file.pendingDataUrl
    }
  }
}

async function saveExercise(options = {}) {
  const closeAfterSave = options?.closeAfterSave !== false
  if (isReorganizingExerciseVersion.value || !exerciseEditor.value.enunciado.trim()) return null
  isSavingExercise.value = true
  exercisesError.value = ''
  try {
    const reference = doc(db, 'ejercicios', ensureExerciseId())
    const previousSnapshot = await getDoc(reference)
    const previousData = previousSnapshot.exists() ? previousSnapshot.data() : {}
    const previousCurriculum = normalizeCurriculum(previousData.curriculum)
    const code = exerciseEditor.value.enunciado
    const analysis = analyzeExerciseLatex(code, exerciseEditor.value.structure || {})
    if (!analysis.valid) {
      exerciseDiagnosticSource.value = code
      exerciseDiagnostics.value = diagnoseLatexStructure(code)
      compilerError.value = 'El código LaTeX está incompleto. Corrige las llaves o entornos antes de guardar o compilar.'
      throw new Error(compilerError.value)
    }
    exerciseEditor.value.analysis = { valid: true, ambiguous: analysis.ambiguous }
    const structure = mergeExerciseStructure(analysis.structure, exerciseEditor.value.structure || {})
    exerciseEditor.value.structure = structure
    for (const variation of exerciseEditor.value.variaciones) {
      if (!analyzeExerciseLatex(variation.enunciado || '', variation.structure || {}).valid) throw new Error('Una variante tiene código LaTeX incompleto. Corrígelo antes de guardar sus imágenes.')
    }
    await stagePendingExerciseImages()
    const candidateStructure = exerciseDocumentStructure(structure, previousData, (Number(previousData.revision) || 0) + 1)
    const sourceChanged = Number(previousData.schemaVersion || 0) < 4
      || compilationSource(candidateStructure) !== compilationSource(previousData)
      || imageAssetsSignature(exerciseEditor.value.archivos) !== imageAssetsSignature(previousData.archivos || [])
    const revision = sourceChanged ? (Number(previousData.revision) || 0) + 1 : Number(previousData.revision) || 1
    const persistedStructure = exerciseDocumentStructure(structure, previousData, revision)
    const previousVariaciones = Array.isArray(previousData.variaciones) ? previousData.variaciones : []
    const preservedPreviousVariations = new Set()
    const variaciones = exerciseEditor.value.variaciones
      .filter((variation) => variation.enunciado.trim())
      .map((variation) => {
        const legacyPrevious = Number.isInteger(variation.sourceVariationIndex) ? previousVariaciones[variation.sourceVariationIndex] : null
        const previous = previousVariaciones.find((entry) => entry.id && entry.id === variation.id)
          || (legacyPrevious && !legacyPrevious.id ? legacyPrevious : null)
        if (previous) preservedPreviousVariations.add(previous)
        return structuredVariationForSave(variation, previous || {}, previousData)
      })
    const nextStoragePaths = new Set([
      ...exercisePdfStoragePaths(persistedStructure),
      ...variaciones.flatMap((variation) => exercisePdfStoragePaths(variation)),
      ...(previousData.archivedVersions || []).flatMap((variation) => exercisePdfStoragePaths(variation)),
    ])
    const pendingStorageCleanup = [...new Set([
      ...(previousData.pendingStorageCleanup || []),
      ...exercisePdfStoragePaths(previousData).filter((path) => !nextStoragePaths.has(path)),
      ...previousVariaciones
        .filter((variation) => !preservedPreviousVariations.has(variation))
        .flatMap((variation) => exercisePdfStoragePaths(variation)),
    ])]
    const curriculum = {
      ...normalizeCurriculum(exerciseEditor.value.curriculum),
      conceptIds: [...persistedStructure.contenidos],
    }
    const now = new Date().toISOString()
    const data = {
      ...persistedStructure,
      id: reference.id,
      versionId: previousData.versionId || 'original',
      ...(previousData.trainingKey ? { trainingKey: previousData.trainingKey } : {}),
      ...(previousData.versionOrigin ? { versionOrigin: previousData.versionOrigin } : {}),
      ...(previousData.modelo ? { modelo: previousData.modelo } : {}),
      ...(Array.isArray(previousData.legacyVersionOrder) ? { legacyVersionOrder: previousData.legacyVersionOrder } : {}),
      ...(Array.isArray(previousData.archivedVersions) ? { archivedVersions: previousData.archivedVersions } : {}),
      ...(previousData.versionReferenceMigration ? { versionReferenceMigration: previousData.versionReferenceMigration } : {}),
      ownerId: previousData.ownerId || currentTeacherId.value,
      visibility: previousData.visibility === 'public' ? 'public' : 'private',
      curriculum,
      tags: normalizeTags(exerciseEditor.value.tags),
      aiInstructions: String(exerciseEditor.value.aiInstructions || '').trim(),
      archivos: normalizeExerciseFiles(exerciseEditor.value.archivos),
      imageHistory: exerciseEditor.value.imageHistory || [],
      solucionIA: Boolean(exerciseEditor.value.solucionIA),
      studentTrainingPublished: previousData.studentTrainingPublished === true,
      variaciones,
      // Se conserva como referencia obsoleta hasta que la nueva miniatura se
      // publique; el sourceUrl evita mostrarla y la función elimina el objeto anterior.
      preview: previousData.preview || {},
      pendingStorageCleanup,
      compilation: compilationStateAfterSave(previousData.compilation, revision, sourceChanged),
      createdAt: previousData.createdAt || now,
      updatedAt: now,
    }
    const batch = writeBatch(db)
    batch.set(reference, data)
    await syncExerciseConceptIndex(reference.id, previousCurriculum.conceptIds, data.curriculum.conceptIds, batch)
    await batch.commit()
    exerciseListSavedAt.set(reference.id, ++exerciseListWriteGeneration)
    const filesToDelete = pendingDeletedAttachments.splice(0)
    const preservedImages = exerciseStoredImagePaths(data)
    await Promise.all(filesToDelete.filter((file) => !preservedImages.has(file.path)).map(async (file) => {
      try { await deleteObject(storageRef(storage, file.path)) } catch (error) { console.warn('No se ha podido eliminar un archivo retirado:', error) }
    }))
    sessionUploadedAttachmentPaths.clear()
    const savedExercise = normalizeExercise({ ...previousData, ...data })
    const index = exercises.value.findIndex((exercise) => exercise.id === reference.id)
    if (index === -1) exercises.value.push(savedExercise)
    else exercises.value[index] = savedExercise
    if (closeAfterSave && newExerciseDraft.value) exercises.value = putExerciseFirst(exercises.value, savedExercise)
    selectedExerciseId.value = reference.id
    exerciseEditorBaseline.value = exerciseDraftFingerprint(savedExercise)
    if (closeAfterSave) {
      const imageVersions = [data, ...data.variaciones]
      for (const [index, version] of imageVersions.entries()) {
        const hasGeneratedVisuals = version.visualGeneration || version.figureGenerations?.length || (version.archivos || []).some((file) => file.generated)
        if (version.compilation?.status !== 'outdated' || (!hasGeneratedVisuals && !(index > 0 && version.modelo))) continue
        try {
          await httpsCallable(functions, 'queueExerciseCompilation', { timeout: 30000 })({ exerciseId: reference.id, variationIndex: index === 0 ? null : index - 1, mode: 'selective', preambleName: exercisePreambleName() })
        } catch (error) {
          exercisesError.value = 'El ejercicio y sus imágenes se han guardado, pero queda pendiente compilar su PDF. Puedes volver a compilarlo desde el editor.'
          console.warn('No se ha podido encolar el PDF de la variante con imágenes:', error)
        }
      }
      watchExerciseCompilationInList(reference.id)
      stopWatchingExerciseCompilation()
      destroyLatexEditor()
      clearExercisePreviews()
      exerciseEditor.value = emptyExercise()
      selectedExerciseVersion.value = 0
      exerciseGradingTarget.value = null
      exerciseView.value = 'search'
      if (newExerciseDraft.value) {
        await nextTick()
        if (filteredExercises.value.some((exercise) => exercise.id === reference.id)) window.scrollTo({ top: 0, behavior: 'smooth' })
        else showAppErrorToast('El ejercicio se ha guardado, pero no coincide con los filtros actuales del buscador.', { color: 'info', copy: false })
      }
      newExerciseDraft.value = false
      exerciseEditorBaseline.value = ''
    } else {
      const activeVersionIndex = selectedExerciseVersion.value
      clearExercisePreviews()
      exerciseEditor.value = savedExercise
      selectedExerciseVersion.value = Math.min(activeVersionIndex, savedExercise.variaciones.length)
      exerciseCompilationStatus.value = 'outdated'
      watchExerciseCompilation(reference.id)
      mountLatexEditor()
    }
    return savedExercise
  } catch (error) {
    if (!compilerError.value || error.message !== compilerError.value) exercisesError.value = error.message || 'No se ha podido guardar el ejercicio.'
    console.error('Error al guardar ejercicio:', error)
    return null
  } finally {
    isSavingExercise.value = false
  }
}

function exerciseHasCompilationInProgress(exercise) {
  return [exercise, ...(exercise?.variaciones || [])].some((version) => ['queued', 'compiling'].includes(version?.compilation?.status))
}

function transactionExerciseConceptIndex(transaction, exerciseId, previousIds, nextIds) {
  const previous = exerciseConceptClosure(previousIds)
  const next = exerciseConceptClosure(nextIds)
  for (const id of next) if (!previous.has(id)) {
    const concept = doc(db, 'especialidades', 'Matemáticas', 'conceptos', id)
    transaction.set(concept, { conceptId: id }, { merge: true })
    transaction.set(doc(concept, 'ejercicios', exerciseId), { exerciseId, conceptId: id })
  }
  for (const id of previous) if (!next.has(id)) transaction.delete(doc(db, 'especialidades', 'Matemáticas', 'conceptos', id, 'ejercicios', exerciseId))
}

async function migrateExerciseVersionDocuments(exerciseId, migrationId) {
  const exerciseRef = doc(db, 'ejercicios', exerciseId)
  const teacherId = currentTeacherId.value
  if (!teacherId) throw new Error('La sesión de profesor ya no está disponible.')
  const [documents, groups, drafts] = await Promise.all([
    getDocsFromServer(collection(db, 'documentos')),
    getDocsFromServer(firestoreQuery(collection(db, 'grupos'), firestoreWhere('teacherId', '==', teacherId))),
    getDocsFromServer(collection(db, 'teachers', teacherId, 'documentDrafts')),
  ])
  const candidates = [...documents.docs, ...groups.docs, ...drafts.docs].filter((snapshot) => JSON.stringify(snapshot.data()).includes(exerciseId))
  let migrated = 0
  let unresolved = 0
  for (const candidate of candidates) {
    const result = await runTransaction(db, async (transaction) => {
      const [exerciseSnapshot, current] = await Promise.all([transaction.get(exerciseRef), transaction.get(candidate.ref)])
      if (!exerciseSnapshot.exists()) throw new Error('El ejercicio ya no existe; no se han podido completar sus referencias.')
      if (!current.exists()) return { migrated: 0, missing: [] }
      const migration = migrateDocumentVersionReferences(current.data(), new Map([[exerciseId, exerciseSnapshot.data()]]), { onlyExerciseId: exerciseId })
      if (migration.migrated) transaction.set(candidate.ref, migration.document)
      return migration
    })
    migrated += result.migrated
    unresolved += result.missing.length
  }
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(exerciseRef)
    if (snapshot.exists() && snapshot.data().versionReferenceMigration?.id === migrationId) {
      transaction.update(exerciseRef, { versionReferenceMigration: { id: migrationId, pending: unresolved > 0, unresolved, migrated, updatedAt: new Date().toISOString() } })
    }
  })
  return { migrated, unresolved }
}

async function retryExerciseVersionMigration() {
  const exerciseId = exerciseEditor.value.id
  const migrationId = exerciseEditor.value.versionReferenceMigration?.id
  if (!exerciseId || !migrationId || isReorganizingExerciseVersion.value) return
  isReorganizingExerciseVersion.value = true
  try {
    const result = await migrateExerciseVersionDocuments(exerciseId, migrationId)
    const snapshot = await getDoc(doc(db, 'ejercicios', exerciseId))
    if (snapshot.exists() && exerciseEditor.value.id === exerciseId) exerciseEditor.value.versionReferenceMigration = snapshot.data().versionReferenceMigration
    showAppErrorToast(result.unresolved ? `Quedan ${result.unresolved} referencias antiguas sin identificar; no se han modificado.` : 'Las referencias antiguas se han actualizado.', { color: result.unresolved ? 'warning' : 'success', copy: false })
  } catch (error) { showAppErrorToast(`No se han podido actualizar todas las referencias: ${error?.message || 'error de conexión'}`) }
  finally { isReorganizingExerciseVersion.value = false }
}

async function reorganizeSelectedExerciseVersion(action) {
  if (selectedExerciseVersion.value <= 0 || isCheckingExerciseVersionRollout.value || isReorganizingExerciseVersion.value || isSavingExercise.value || isCompiling.value) return
  const editorAtStart = exerciseEditor.value
  const versionAtStart = activeExerciseVersion.value
  if (!isLocalStudentDemo) {
    isCheckingExerciseVersionRollout.value = true
    try {
      const [published, backend] = await Promise.all([
        fetch('https://neope.web.app/exercise-version-schema.json', { cache: 'no-store' }).then(async (response) => response.ok ? response.json() : null),
        httpsCallable(functions, 'getExerciseVersionSchema')({}),
      ])
      if (!(Number(published?.version) >= 1 && Number(backend.data?.version) >= 1)) throw new Error('incompatible')
    } catch {
      showAppErrorToast('Antes de reorganizar variantes hay que publicar la actualización de compatibilidad para que los documentos y los alumnos sigan funcionando.', { color: 'warning', copy: false })
      return
    } finally { isCheckingExerciseVersionRollout.value = false }
  }
  if (exerciseEditor.value !== editorAtStart || activeExerciseVersion.value !== versionAtStart || selectedExerciseVersion.value <= 0) {
    showAppErrorToast('La versión seleccionada ha cambiado. Vuelve a intentarlo.', { color: 'warning', copy: false })
    return
  }
  const message = action === 'promote'
    ? 'La variante seleccionada pasará a ser el ejercicio principal y el principal actual será una variante. Antes de continuar, actualiza otras pestañas de Neope que tengas abiertas. ¿Continuar?'
    : 'La variante seleccionada se convertirá en un ejercicio independiente y dejará de mostrarse en este. Antes de continuar, actualiza otras pestañas de Neope que tengas abiertas. ¿Continuar?'
  if (!window.confirm(message)) return
  const saved = await saveExercise({ closeAfterSave: false })
  if (!saved) return
  const selected = saved.variaciones[selectedExerciseVersion.value - 1]
  if (!selected?.id) { showAppErrorToast('No se encuentra la variante seleccionada.'); return }
  isReorganizingExerciseVersion.value = true
  const exerciseId = saved.id
  const reference = doc(db, 'ejercicios', exerciseId)
  const newReference = action === 'split' ? doc(collection(db, 'ejercicios')) : null
  const copiedPaths = []
  let committed = false
  let transactionStarted = false
  const migrationId = crypto.randomUUID()
  try {
    const before = await getDocFromServer(reference)
    if (!before.exists()) throw new Error('El ejercicio ya no existe.')
    const original = before.data()
    const selectedIndex = (original.variaciones || []).findIndex((variant) => variant.id === selected.id)
    if (selectedIndex < 0) throw new Error('La variante ha cambiado. Vuelve a abrir el ejercicio.')
    if (exerciseHasCompilationInProgress(original)) throw new Error('Espera a que terminen las compilaciones de este ejercicio.')
    if (['outdated', 'error'].includes(original.variaciones[selectedIndex]?.compilation?.status)) throw new Error('Compila primero la variante seleccionada para conservar sus PDF actualizados.')
    // La miniatura y el estado de compilación pueden actualizarse solos. Solo
    // se consideran conflictos los cambios que afectan a la versión elegida.
    const initialPlan = splitExerciseVariant({ ...original, id: exerciseId }, selectedIndex, newReference?.id || '__preview__', () => crypto.randomUUID())
    const selectedFingerprint = exerciseVersionPreparationFingerprint(initialPlan.created)
    let preparedCopy = null
    if (action === 'split') {
      preparedCopy = await copyExerciseAssetReferences(initialPlan.created, async (path) => {
        const source = storageRef(storage, path)
        const [bytes, metadata] = await Promise.all([getBytes(source), getMetadata(source)])
        const name = path.split('/').at(-1) || 'archivo'
        const destinationPath = `ejercicios/${newReference.id}/importados/${crypto.randomUUID()}/${name}`
        const destination = storageRef(storage, destinationPath)
        await uploadBytes(destination, bytes, { contentType: metadata.contentType || 'application/octet-stream' })
        copiedPaths.push(destinationPath)
        return { path: destinationPath, url: await getDownloadURL(destination) }
      })
    }
    transactionStarted = true
    const result = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(reference)
      if (!snapshot.exists()) throw new Error('El ejercicio ya no existe.')
      const current = snapshot.data()
      if (exerciseHasCompilationInProgress(current)) throw new Error('Espera a que terminen las compilaciones de este ejercicio.')
      const index = (current.variaciones || []).findIndex((variant) => variant.id === selected.id)
      if (index < 0) throw new Error('La variante ya no está disponible.')
      const currentPlan = splitExerciseVariant({ ...current, id: exerciseId }, index, newReference?.id || '__preview__', () => crypto.randomUUID())
      if (exerciseVersionPreparationFingerprint(currentPlan.created) !== selectedFingerprint) throw new Error('La variante seleccionada ha cambiado mientras se preparaba la operación. Vuelve a intentarlo.')
      if (['outdated', 'error'].includes(current.variaciones[index]?.compilation?.status)) throw new Error('Compila primero la variante seleccionada para conservar sus PDF actualizados.')
      if (action === 'promote') {
        const promoted = promoteExerciseVariant({ ...current, id: exerciseId }, index, () => crypto.randomUUID())
        const oldConcepts = normalizeCurriculum(current.curriculum).conceptIds
        const nextConcepts = Array.isArray(promoted.contenidos) ? promoted.contenidos : oldConcepts
        promoted.curriculum = { ...normalizeCurriculum(current.curriculum), conceptIds: nextConcepts }
        promoted.updatedAt = new Date().toISOString()
        promoted.versionReferenceMigration = { id: migrationId, pending: true }
        transaction.set(reference, promoted)
        transactionExerciseConceptIndex(transaction, exerciseId, oldConcepts, nextConcepts)
        return { source: promoted, created: null }
      }
      const plan = currentPlan
      plan.source.updatedAt = new Date().toISOString()
      plan.source.versionReferenceMigration = { id: migrationId, pending: true }
      if (plan.created.compilation) preparedCopy.compilation = plan.created.compilation
      transaction.set(reference, plan.source)
      transaction.set(newReference, preparedCopy)
      transactionExerciseConceptIndex(transaction, newReference.id, [], normalizeCurriculum(preparedCopy.curriculum).conceptIds)
      return { source: plan.source, created: preparedCopy }
    })
    committed = true
    const source = normalizeExercise(result.source)
    const index = exercises.value.findIndex((exercise) => exercise.id === exerciseId)
    if (index < 0) exercises.value.push(source); else exercises.value[index] = source
    if (result.created) exercises.value = putExerciseFirst(exercises.value, normalizeExercise(result.created))
    exerciseListSavedAt.set(exerciseId, ++exerciseListWriteGeneration)
    if (newReference) exerciseListSavedAt.set(newReference.id, ++exerciseListWriteGeneration)
    editExercise(source)
    try {
      const migration = await migrateExerciseVersionDocuments(exerciseId, migrationId)
      if (exerciseEditor.value.id === exerciseId) exerciseEditor.value.versionReferenceMigration = { id: migrationId, pending: migration.unresolved > 0, unresolved: migration.unresolved, migrated: migration.migrated }
      const message = action === 'promote' ? 'La variante es ahora el ejercicio principal.' : 'La variante se ha guardado como ejercicio independiente.'
      showAppErrorToast(migration.unresolved ? `${message} Quedan ${migration.unresolved} referencias antiguas sin identificar.` : message, { color: migration.unresolved ? 'warning' : 'success', copy: false })
    } catch (error) {
      showAppErrorToast('El ejercicio se ha reorganizado, pero queda pendiente actualizar algunas referencias. Puedes reintentarlo desde el editor.', { color: 'warning', copy: false })
      console.error('Error al migrar referencias de ejercicios:', error)
    }
  } catch (error) {
    // Tras un fallo de red la transacción podría haberse confirmado en el
    // servidor. En ese caso no se deben borrar archivos que ya estén en uso.
    if (!committed && !transactionStarted) await Promise.allSettled(copiedPaths.map((path) => deleteObject(storageRef(storage, path))))
    showAppErrorToast(error?.message || 'No se ha podido reorganizar la variante.')
    console.error('Error al reorganizar la variante:', error)
  } finally { isReorganizingExerciseVersion.value = false }
}

function requestDeleteExercise() {
  if (!isEditingPersistedExercise.value || isDeletingExercise.value) return
  exerciseDeleteError.value = ''
  exerciseDeleteDialog.value = true
}

async function exerciseStorageObjects(reference) {
  const listing = await listAll(reference)
  const nestedObjects = await Promise.all(listing.prefixes.map((prefix) => exerciseStorageObjects(prefix)))
  return [...listing.items, ...nestedObjects.flat()]
}

async function deleteExerciseStorage(exerciseId) {
  const rootReference = storageRef(storage, `ejercicios/${exerciseId}`)
  const objects = await exerciseStorageObjects(rootReference)
  await Promise.all(objects.map(async (reference) => {
    try {
      await deleteObject(reference)
    } catch (error) {
      if (error?.code !== 'storage/object-not-found') throw error
    }
  }))
}

async function deleteExercise() {
  const exerciseId = exerciseEditor.value.id
  if (!exerciseId || isDeletingExercise.value || isReorganizingExerciseVersion.value) return
  if (exerciseEditor.value.archivedVersions?.length) {
    exerciseDeleteError.value = 'Este ejercicio conserva versiones separadas necesarias para consultar documentos e intentos anteriores; por ahora no se puede eliminar.'
    return
  }

  isDeletingExercise.value = true
  exerciseDeleteError.value = ''
  exercisesError.value = ''
  try {
    const indexedConcepts = await getDocs(collection(db, 'especialidades', 'Matemáticas', 'conceptos'))
    const conceptIds = new Set([
      ...mathConceptNodes.value.map((node) => node.id),
      ...indexedConcepts.docs.map((concept) => concept.id),
    ])
    const batch = writeBatch(db)
    batch.delete(doc(db, 'ejercicios', exerciseId))
    conceptIds.forEach((conceptId) => {
      batch.delete(doc(db, 'especialidades', 'Matemáticas', 'conceptos', conceptId, 'ejercicios', exerciseId))
    })
    await batch.commit()
    await deleteExerciseStorage(exerciseId)

    destroyLatexEditor()
    clearExercisePreviews()
    sessionUploadedAttachmentPaths.clear()
    pendingDeletedAttachments.splice(0)
    exercises.value = exercises.value.filter((exercise) => exercise.id !== exerciseId)
    selectedExerciseId.value = null
    selectedExerciseVersion.value = 0
    exerciseGradingTarget.value = null
    exerciseEditor.value = emptyExercise()
    exercisePreviewTab.value = 'statement'
    exerciseView.value = 'search'
    exerciseDeleteDialog.value = false
  } catch (error) {
    exerciseDeleteError.value = error.message || 'No se ha podido eliminar completamente el ejercicio.'
    console.error('Error al eliminar el ejercicio:', error)
  } finally {
    isDeletingExercise.value = false
  }
}

function createGroupId() {
  return globalThis.crypto?.randomUUID?.() || `group-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

async function migrateLegacyStudentIdentities(courses = []) {
  for (const course of courses) {
    for (const group of course.grupos || []) {
      const groupId = group.id || [group.nombre, group.asignatura, group.aula, group.color].join('|')
      const identities = (group.alumnos || [])
        .filter((student) => student && typeof student === 'object' && student.id && student.nombre)
        .map((student) => ({ ...student }))
      await saveStudentIdentities(groupId, identities)
    }
  }
}

function teachingScheduleBlocks(groups = teacherGroups.value) {
  return groups.flatMap((group) => (group.horario || []).map((segment) => {
    const subjectId = segment.subjectId || group.subjectId || scheduleSubjectId(group.curso || group.nombre, group.asignatura)
    const tutorType = segment.tutorType || null
    return {
      type: 'teaching',
      groupId: group.id,
      course: group.nombre,
      subjectId,
      subject: segment.subject || group.asignatura || '',
      // Los horarios antiguos no guardaban el tipo por segmento. En ese caso se
      // considera clase ordinaria para no ocultar por error días de programación.
      tutorType,
      classroom: segment.aula ?? group.aula ?? '',
      color: segment.color || scheduleColorFor({ subjectId, tutorType, course: group.nombre }),
      dayIndex: segment.dia,
      moduleIndex: segment.tramo,
    }
  }))
}

function groupsFromSchedule(blocks, existingGroups = teacherGroups.value) {
  const teachingBlocks = blocks.filter((block) => block.type !== 'nonTeaching' && block.groupId)
  const blocksByGroup = new Map()
  teachingBlocks.forEach((block) => {
    const entries = blocksByGroup.get(block.groupId) || []
    entries.push(block)
    blocksByGroup.set(block.groupId, entries)
  })

  const groupsById = new Map(existingGroups.map((group) => [group.id, {
    ...group,
    horario: [],
  }]))
  blocksByGroup.forEach((groupBlocks, groupId) => {
    const first = groupBlocks[0]
    const subjectBlock = groupBlocks.find((block) => block.subjectId && !block.tutorType) || first
    const previous = groupsById.get(groupId)
    const relatedAliases = existingGroups
      .filter((group) => String(group.nombre || '').trim().toLocaleUpperCase('es-ES') === String(first.course || '').trim().toLocaleUpperCase('es-ES'))
      .flatMap((group) => [group.id, ...(group.legacyIds || [])])
    groupsById.set(groupId, {
      ...(previous || {
        id: groupId,
        academicYear: currentAcademicYear(),
        teacherId: currentTeacherId.value,
        alumnos: [],
        evaluaciones: { estructura: [], resultados: {}, pesos: {} },
        disposicion: { rows: 4, cols: 5, aisles: [], asientos: [] },
        studentCount: 0,
        studentsLoaded: true,
      }),
      nombre: first.course,
      curso: scheduleSubjectsById.get(subjectBlock.subjectId)?.course || String(first.course || '').replace(/\s+[A-Z]$/u, ''),
      subjectId: subjectBlock.subjectId || null,
      asignatura: subjectBlock.subject || '',
      tutor: Boolean(groupBlocks.some((block) => block.tutorType)),
      tutorType: groupBlocks.find((block) => block.tutorType)?.tutorType || null,
      aula: first.classroom || '',
      color: scheduleColorFor(first),
      legacyIds: [...new Set([...(previous?.legacyIds || []), ...relatedAliases].filter(Boolean))],
      horario: groupBlocks.map((block) => ({
        dia: block.dayIndex,
        tramo: block.moduleIndex,
        aula: block.classroom || '',
        subjectId: block.subjectId || null,
        subject: block.subject || '',
        tutorType: block.tutorType || null,
        color: block.color || null,
      })),
    })
  })
  return [...groupsById.values()]
}

async function loadTeacherSchedule() {
  const sessionUid = currentTeacherId.value
  if (!sessionUid) return
  firestoreError.value = ''
  try {
    if (!teacherDocument.value) return
    const snapshot = await runTeacherReadWithAuthRetry(
      sessionUid,
      () => getDoc(teacherDocument.value),
    )
    if (snapshot.exists()) {
      let teacherData = snapshot.data() || {}
      const storedCourses = teacherData?.carrera?.cursos || []
      teacherProfile.value = normalizeTeacherProfile(teacherData.perfil)
      await migrateLegacyStudentIdentities(storedCourses)
      const migrated = await migrateLegacyGroups(snapshot, currentTeacherId.value)
      if (migrated) teacherData = (await getDoc(teacherDocument.value)).data() || teacherData
      schoolCalendar.value = normalizeSchoolCalendar(
        teacherData?.calendariosEscolares?.[academicCalendarYear.value] || teacherData?.calendarioEscolar || {},
      )
    } else {
      teacherProfile.value = normalizeTeacherProfile()
      schoolCalendar.value = normalizeSchoolCalendar()
      await setDoc(teacherDocument.value, { groupMigration: { schemaVersion: 2 } }, { merge: true })
    }
    const [loadedGroups, nonTeachingSchedule, storedScheduleTimePoints] = await runTeacherReadWithAuthRetry(
      sessionUid,
      () => Promise.all([
        loadGroupsForTeacher(sessionUid, currentAcademicYear()),
        loadNonTeachingSchedule(sessionUid, currentAcademicYear()),
        loadScheduleTimePoints(sessionUid, currentAcademicYear()),
      ]),
    )
    if (!isActiveTeacherSession(sessionUid)) return
    scheduleTimePoints.value = normalizeScheduleTimePoints(storedScheduleTimePoints)
    teacherGroups.value = loadedGroups
    scheduleBlocks.value = [
      ...teachingScheduleBlocks(loadedGroups),
      ...nonTeachingSchedule.map((block) => ({
        ...block,
        subject: '',
        color: scheduleColorFor(block),
      })),
    ]
  } catch (error) {
    if (!isActiveTeacherSession(sessionUid)) return
    firestoreError.value = 'No se ha podido cargar el horario de Firestore.'
    console.error('Error al cargar los grupos y el horario:', error)
  }
}

function scheduleBlock(dayIndex, moduleIndex) {
  return scheduleBlocks.value.find((block) => block.dayIndex === dayIndex && block.moduleIndex === moduleIndex)
}

function openScheduleDialog(dayIndex, moduleIndex) {
  if (!scheduleConfigMode.value) return
  selectedSlot.value = { dayIndex, moduleIndex }
  const currentBlock = scheduleBlock(dayIndex, moduleIndex)
  const isNonTeachingBlock = currentBlock?.type === 'nonTeaching' || (currentBlock && !currentBlock.groupId)
  scheduleForm.value = currentBlock
    ? {
        id: currentBlock.id || null,
        type: isNonTeachingBlock ? 'nonTeaching' : 'teaching',
        nonTeachingKind: isNonTeachingBlock
          ? (scheduleSegmentType(currentBlock.nonTeachingKind)?.value || scheduleSegmentType(currentBlock.course)?.value)
          : null,
        groupId: currentBlock.groupId,
        course: isNonTeachingBlock ? '' : currentBlock.course,
        subjectId: isNonTeachingBlock ? null : (currentBlock.subjectId || scheduleSubjectId(currentBlock.course, currentBlock.subject)),
        subject: isNonTeachingBlock ? '' : currentBlock.subject,
        tutorType: isNonTeachingBlock ? null : (currentBlock.tutorType || null),
        classroom: currentBlock.classroom,
        color: currentBlock.color,
      }
    : emptyScheduleForm()
  scheduleDialog.value = true
}

async function saveScheduleBlock() {
  if (!canSaveScheduleBlock.value) return
  const slot = selectedSlot.value
  const currentBlock = scheduleBlock(slot.dayIndex, slot.moduleIndex)
  const isNonTeaching = !scheduleForm.value.course.trim()
  const selectedSegmentType = scheduleSegmentType(scheduleForm.value.nonTeachingKind)
  const matchingGroupId = scheduleBlocks.value.find((item) => (
    item.type !== 'nonTeaching'
    && item.groupId
    && String(item.course || '').trim().toLocaleUpperCase('es-ES') === scheduleForm.value.course.trim().toLocaleUpperCase('es-ES')
  ))?.groupId || teacherGroups.value.find((group) => (
    String(group.nombre || '').trim().toLocaleUpperCase('es-ES') === scheduleForm.value.course.trim().toLocaleUpperCase('es-ES')
  ))?.id
  const groupId = isNonTeaching ? null : (currentBlock?.groupId || scheduleForm.value.groupId || matchingGroupId || createGroupId())
  const block = {
    ...scheduleForm.value,
    course: isNonTeaching ? selectedSegmentType.title : scheduleForm.value.course.trim(),
    subjectId: isNonTeaching ? null : scheduleForm.value.subjectId,
    subject: isNonTeaching ? '' : scheduleForm.value.subject,
    tutorType: isNonTeaching ? null : scheduleForm.value.tutorType,
    nonTeachingKind: isNonTeaching ? selectedSegmentType.value : null,
    color: scheduleColorFor(scheduleForm.value),
    id: isNonTeaching ? (currentBlock?.id || scheduleForm.value.id || createGroupId()) : null,
    type: isNonTeaching ? 'nonTeaching' : 'teaching',
    groupId,
    ...slot,
  }
  const previousBlocks = [...scheduleBlocks.value]
  const existingIndex = scheduleBlocks.value.findIndex((item) => item.dayIndex === slot.dayIndex && item.moduleIndex === slot.moduleIndex)
  if (existingIndex === -1) {
    scheduleBlocks.value.push(block)
  } else {
    scheduleBlocks.value.splice(existingIndex, 1, block)
  }
  isSavingSchedule.value = true
  firestoreError.value = ''
  try {
    const updatedGroups = groupsFromSchedule(scheduleBlocks.value)
    await Promise.all([
      saveGroupMetadata(updatedGroups, currentTeacherId.value),
      saveNonTeachingSchedule(
        scheduleBlocks.value.filter((item) => item.type === 'nonTeaching'),
        currentTeacherId.value,
        currentAcademicYear(),
      ),
    ])
    teacherGroups.value = updatedGroups
    scheduleDialog.value = false
  } catch (error) {
    scheduleBlocks.value = previousBlocks
    firestoreError.value = 'No se ha podido guardar el horario en Firestore.'
    console.error('Error al guardar el horario:', error)
  } finally {
    isSavingSchedule.value = false
  }
}

function copyScheduleBlock(dayIndex, moduleIndex) {
  const block = scheduleBlock(dayIndex, moduleIndex)
  if (!block) return
  if (isScheduleCopySource(dayIndex, moduleIndex)) {
    scheduleClipboard.value = null
    return
  }
  scheduleClipboard.value = {
    sourceDayIndex: dayIndex,
    sourceModuleIndex: moduleIndex,
    block: JSON.parse(JSON.stringify(block)),
  }
}

function handleScheduleCellClick(dayIndex, moduleIndex) {
  if (!scheduleConfigMode.value) { openCalendarEvent(weekDays.value[dayIndex], scheduleModules.value[moduleIndex]); return }
  if (scheduleClipboard.value) {
    if (!isScheduleCopySource(dayIndex, moduleIndex)) void pasteScheduleBlock(dayIndex, moduleIndex)
    return
  }
  openScheduleDialog(dayIndex, moduleIndex)
}

function isScheduleCopySource(dayIndex, moduleIndex) {
  return scheduleClipboard.value?.sourceDayIndex === dayIndex
    && scheduleClipboard.value?.sourceModuleIndex === moduleIndex
}

async function pasteScheduleBlock(dayIndex, moduleIndex) {
  if (!scheduleClipboard.value || isScheduleCopySource(dayIndex, moduleIndex)) return
  const previousBlocks = [...scheduleBlocks.value]
  const source = JSON.parse(JSON.stringify(scheduleClipboard.value.block))
  const isNonTeaching = source.type === 'nonTeaching' || !source.subjectId
  const pastedBlock = {
    ...source,
    id: isNonTeaching ? createGroupId() : null,
    type: isNonTeaching ? 'nonTeaching' : 'teaching',
    groupId: isNonTeaching ? null : source.groupId,
    color: scheduleColorFor(source),
    dayIndex,
    moduleIndex,
  }
  const existingIndex = scheduleBlocks.value.findIndex((item) => (
    item.dayIndex === dayIndex && item.moduleIndex === moduleIndex
  ))
  if (existingIndex === -1) scheduleBlocks.value.push(pastedBlock)
  else scheduleBlocks.value.splice(existingIndex, 1, pastedBlock)
  isSavingSchedule.value = true
  firestoreError.value = ''
  try {
    const updatedGroups = groupsFromSchedule(scheduleBlocks.value)
    await Promise.all([
      saveGroupMetadata(updatedGroups, currentTeacherId.value),
      saveNonTeachingSchedule(
        scheduleBlocks.value.filter((item) => item.type === 'nonTeaching'),
        currentTeacherId.value,
        currentAcademicYear(),
      ),
    ])
    teacherGroups.value = updatedGroups
  } catch (error) {
    scheduleBlocks.value = previousBlocks
    firestoreError.value = 'No se ha podido pegar el segmento en Firestore.'
    console.error('Error al pegar un segmento horario:', error)
  } finally {
    isSavingSchedule.value = false
  }
}

async function clearScheduleCell(dayIndex, moduleIndex) {
  selectedSlot.value = { dayIndex, moduleIndex }
  await clearScheduleBlock()
}

async function clearScheduleBlock() {
  if (!selectedSlot.value || !hasSelectedScheduleBlock.value) return
  const currentBlock = scheduleBlock(selectedSlot.value.dayIndex, selectedSlot.value.moduleIndex)
  const remainingGroupSegments = scheduleBlocks.value.filter((block) => (
    block.type !== 'nonTeaching' && block.groupId === currentBlock?.groupId
  )).length
  if (currentBlock?.groupId && remainingGroupSegments <= 1) {
    scheduleDeleteDialog.value = true
    return
  }
  await performClearScheduleBlock()
}

async function performClearScheduleBlock({ deleteGroup = false } = {}) {
  if (!selectedSlot.value || !hasSelectedScheduleBlock.value) return
  const previousBlocks = [...scheduleBlocks.value]
  const { dayIndex, moduleIndex } = selectedSlot.value
  const currentBlock = scheduleBlock(dayIndex, moduleIndex)
  const groupId = deleteGroup ? currentBlock?.groupId : null
  const scheduledGroup = groupId ? teacherGroups.value.find((group) => group.id === groupId) : null
  scheduleBlocks.value = scheduleBlocks.value.filter((block) => block.dayIndex !== dayIndex || block.moduleIndex !== moduleIndex)
  isSavingSchedule.value = true
  firestoreError.value = ''
  try {
    const updatedGroups = groupsFromSchedule(scheduleBlocks.value).filter((group) => group.id !== groupId)
    await Promise.all([
      saveNonTeachingSchedule(
        scheduleBlocks.value.filter((item) => item.type === 'nonTeaching'),
        currentTeacherId.value,
        currentAcademicYear(),
      ),
      groupId ? Promise.resolve() : saveGroupMetadata(updatedGroups, currentTeacherId.value),
    ])
    const deletion = groupId
      ? await httpsCallable(functions, 'deleteTeacherGroup')({ groupId })
      : null
    const deletedStudentIds = deletion?.data?.studentIds || []
    teacherGroups.value = updatedGroups
    if (groupId) {
      const localIds = [...new Set([
        ...deletedStudentIds,
        ...((scheduledGroup?.alumnos || []).map((student) => student.id).filter(Boolean)),
      ])]
      try {
        await deleteStudentIdentitiesEverywhere(localIds)
      } catch (error) {
        console.error('No se han podido borrar todas las identidades locales del grupo:', error)
        showAppErrorToast('El grupo se ha eliminado de Firestore, pero no se han podido borrar todos sus datos locales de este dispositivo.')
      }
      if (selectedCareerGroupId.value === groupId) selectedCareerGroupId.value = null
    }
    scheduleDialog.value = false
  } catch (error) {
    scheduleBlocks.value = previousBlocks
    firestoreError.value = 'No se ha podido eliminar el segmento en Firestore.'
    console.error('Error al eliminar un segmento del horario:', error)
  } finally {
    isSavingSchedule.value = false
  }
}

function changeMonth(offset) {
  if (calendarMode.value === 'year') {
    shownMonth.value = new Date(shownMonth.value.getFullYear() + offset, shownMonth.value.getMonth(), 1)
    return
  }
  if (calendarMode.value === 'week') {
    shownMonth.value = new Date(shownMonth.value.getFullYear(), shownMonth.value.getMonth(), shownMonth.value.getDate() + offset * 7)
    return
  }
  shownMonth.value = new Date(shownMonth.value.getFullYear(), shownMonth.value.getMonth() + offset, 1)
}

function setCalendarMode(mode) {
  calendarMode.value = mode
  if (mode !== 'week') {
    scheduleConfigMode.value = false
    scheduleClipboard.value = null
  }
  if (mode !== 'year') courseCalendarConfigMode.value = false
}

function toggleCalendarConfiguration() {
  if (calendarMode.value === 'week') {
    scheduleConfigMode.value = !scheduleConfigMode.value
    if (!scheduleConfigMode.value) scheduleClipboard.value = null
    courseCalendarConfigMode.value = false
  } else if (calendarMode.value === 'year') {
    courseCalendarConfigMode.value = !courseCalendarConfigMode.value
    scheduleConfigMode.value = false
  }
}

function isToday(day) {
  if (!day) return false
  const today = new Date()
  return day === today.getDate() && shownMonth.value.getMonth() === today.getMonth() && shownMonth.value.getFullYear() === today.getFullYear()
}

function isTodayDate(date) {
  const today = new Date()
  return date.getDate() === today.getDate() && date.getMonth() === today.getMonth() && date.getFullYear() === today.getFullYear()
}

function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

function minutesToTime(value) {
  const minutes = Math.max(0, Math.min(23 * 60 + 55, Math.round(Number(value) / 5) * 5))
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

function normalizeScheduleTimePoints(value) {
  if (!Array.isArray(value) || value.length < 2) return [...defaultScheduleTimePoints]
  const normalized = value.map((time) => String(time || '').trim())
  const valid = normalized.every((time, index) => (
    /^([01]\d|2[0-3]):[0-5]\d$/u.test(time)
    && timeToMinutes(time) % 5 === 0
    && (index === 0 || timeToMinutes(time) > timeToMinutes(normalized[index - 1]))
  ))
  return valid ? normalized : [...defaultScheduleTimePoints]
}

async function persistScheduleTimePoints(previousTimePoints) {
  isSavingSchedule.value = true
  try {
    await saveScheduleTimePoints(scheduleTimePoints.value, currentTeacherId.value, currentAcademicYear())
  } catch (error) {
    scheduleTimePoints.value = previousTimePoints
    showAppErrorToast('No se han podido guardar las horas del horario.')
    console.error('Error al guardar las horas del horario:', error)
  } finally {
    isSavingSchedule.value = false
  }
}

async function updateScheduleTimePoint(index, rawValue, input) {
  const previousTimePoints = [...scheduleTimePoints.value]
  const snappedTime = minutesToTime(timeToMinutes(rawValue))
  const minutes = timeToMinutes(snappedTime)
  const previousMinutes = index > 0 ? timeToMinutes(scheduleTimePoints.value[index - 1]) : -1
  const nextMinutes = index < scheduleTimePoints.value.length - 1
    ? timeToMinutes(scheduleTimePoints.value[index + 1])
    : 24 * 60
  if (!rawValue || minutes <= previousMinutes || minutes >= nextMinutes) {
    if (input) input.value = scheduleTimePoints.value[index]
    showAppErrorToast('Cada hora debe estar separada de las contiguas por al menos cinco minutos.')
    return
  }
  scheduleTimePoints.value = scheduleTimePoints.value.map((time, pointIndex) => (
    pointIndex === index ? snappedTime : time
  ))
  if (input) input.value = snappedTime
  await persistScheduleTimePoints(previousTimePoints)
}

async function saveScheduleStructure(previousTimePoints, previousBlocks, failureMessage) {
  isSavingSchedule.value = true
  try {
    const updatedGroups = groupsFromSchedule(scheduleBlocks.value)
    await Promise.all([
      saveScheduleTimePoints(scheduleTimePoints.value, currentTeacherId.value, currentAcademicYear()),
      saveGroupMetadata(updatedGroups, currentTeacherId.value),
      saveNonTeachingSchedule(
        scheduleBlocks.value.filter((item) => item.type === 'nonTeaching'),
        currentTeacherId.value,
        currentAcademicYear(),
      ),
    ])
    teacherGroups.value = updatedGroups
  } catch (error) {
    scheduleTimePoints.value = previousTimePoints
    scheduleBlocks.value = previousBlocks
    showAppErrorToast(failureMessage)
    console.error(failureMessage, error)
  } finally {
    isSavingSchedule.value = false
  }
}

async function insertScheduleTimePoint(moduleIndex) {
  const previousTimePoints = [...scheduleTimePoints.value]
  const previousBlocks = [...scheduleBlocks.value]
  const start = timeToMinutes(scheduleTimePoints.value[moduleIndex])
  const end = timeToMinutes(scheduleTimePoints.value[moduleIndex + 1])
  if (end - start < 10) {
    showAppErrorToast('Este tramo no se puede dividir en intervalos de cinco minutos.')
    return
  }
  let midpoint = Math.round(((start + end) / 2) / 5) * 5
  if (midpoint <= start) midpoint = start + 5
  if (midpoint >= end) midpoint = end - 5
  scheduleTimePoints.value = [
    ...scheduleTimePoints.value.slice(0, moduleIndex + 1),
    minutesToTime(midpoint),
    ...scheduleTimePoints.value.slice(moduleIndex + 1),
  ]
  scheduleBlocks.value = scheduleBlocks.value.map((block) => ({
    ...block,
    moduleIndex: block.moduleIndex > moduleIndex ? block.moduleIndex + 1 : block.moduleIndex,
  }))
  await saveScheduleStructure(previousTimePoints, previousBlocks, 'No se ha podido dividir el tramo horario.')
}

async function removeScheduleTimePoint(pointIndex) {
  if (pointIndex <= 0 || pointIndex >= scheduleTimePoints.value.length - 1) return
  if (scheduleBlocks.value.some((block) => block.moduleIndex === pointIndex)) {
    showAppErrorToast('Limpia primero el tramo situado debajo de esta hora para poder unir ambos intervalos.')
    return
  }
  const previousTimePoints = [...scheduleTimePoints.value]
  const previousBlocks = [...scheduleBlocks.value]
  scheduleTimePoints.value = scheduleTimePoints.value.filter((_, index) => index !== pointIndex)
  scheduleBlocks.value = scheduleBlocks.value.map((block) => ({
    ...block,
    moduleIndex: block.moduleIndex > pointIndex ? block.moduleIndex - 1 : block.moduleIndex,
  }))
  await saveScheduleStructure(previousTimePoints, previousBlocks, 'No se han podido unir los tramos horarios.')
}

function currentTimePosition(date, module) {
  const now = currentTime.value
  if (date.getDate() !== now.getDate() || date.getMonth() !== now.getMonth() || date.getFullYear() !== now.getFullYear()) return null
  const nowInMinutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60
  const start = timeToMinutes(module.start)
  const end = timeToMinutes(module.end)
  if (nowInMinutes < start || nowInMinutes > end) return null
  return `${((nowInMinutes - start) / (end - start)) * 100}%`
}

const navigation = computed(() => [
  { title: 'Matemáticas', icon: 'mdi-function-variant' },
  { title: 'Ejercicios', icon: 'mdi-pencil-ruler' },
  { title: 'Rúbricas', icon: 'mdi-table-star' },
  { title: 'Documentos', icon: 'mdi-file-document-outline' },
  ...(isAdministrator.value ? [{ title: 'Invitaciones', icon: 'mdi-account-multiple-plus-outline' }] : []),
])

const groups = computed(() => {
  const buckets = new Map()
  teacherGroups.value
    .filter((group) => Boolean(group.asignatura?.trim()) && Array.isArray(group.horario) && group.horario.length > 0)
    .forEach((group) => {
      const key = String(group.nombre || '').trim().toLocaleUpperCase('es-ES')
      const entries = buckets.get(key) || []
      entries.push(group)
      buckets.set(key, entries)
    })

  return [...buckets.values()].map((entries) => {
    const score = (group) => {
      const students = group.studentsLoaded ? (group.alumnos?.length || 0) : (Number(group.studentCount) || 0)
      const ordinarySessions = (group.horario || []).filter((segment) => !segment?.tutorType).length
      return (students * 1000) + (ordinarySessions * 10) + (group.studentsLoaded ? 1 : 0)
    }
    const primary = [...entries].sort((left, right) => score(right) - score(left))[0]
    const relatedGroupIds = [...new Set(entries.map((group) => group.id).filter(Boolean))]
    const scheduleBySlot = new Map()
    ;[primary, ...entries.filter((group) => group.id !== primary.id)].forEach((group) => {
      ;(group.horario || []).forEach((segment) => {
        const key = `${segment.dia}:${segment.tramo}`
        if (!scheduleBySlot.has(key)) scheduleBySlot.set(key, { ...segment })
      })
    })
    const subjects = [...new Set(entries.map((group) => group.asignatura).filter(Boolean))]
    const ordinaryGroup = entries.find((group) => (group.horario || []).some((segment) => !segment?.tutorType)) || primary
    return {
      ...primary,
      subjectId: ordinaryGroup.subjectId || primary.subjectId,
      asignatura: ordinaryGroup.asignatura || primary.asignatura,
      color: ordinaryGroup.color || primary.color,
      horario: [...scheduleBySlot.values()],
      tutor: entries.some((group) => group.tutor || (group.horario || []).some((segment) => segment?.tutorType)),
      tutorType: entries.find((group) => group.tutorType)?.tutorType || null,
      relatedGroupIds,
      legacyIds: [...new Set(entries.flatMap((group) => [group.id, ...(group.legacyIds || [])]).filter(Boolean))],
      title: primary.nombre,
      subtitle: subjects.join(' · '),
      icon: 'mdi-function-variant',
    }
  })
})

const selectedCareerGroup = computed(() => groups.value.find((group) => group.id === selectedCareerGroupId.value) || null)
const classroomTeachingDates = computed(() => selectedCareerGroup.value
  ? programmingDatesForGroup(schoolCalendar.value, selectedCareerGroup.value)
  : [])
const classroomDateIndex = computed(() => classroomTeachingDates.value.indexOf(classroomDate.value))
const classroomDateLabel = computed(() => {
  const match = classroomDate.value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return 'Sin días lectivos'
  return new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))
    .replace('.', '')
})
const existingStudentIds = computed(() => teacherGroups.value.flatMap((group) => (
  (group.alumnos || []).map((student) => student.id).filter(Boolean)
)))

function synchronizeClassroomDate() {
  const dates = classroomTeachingDates.value
  if (!dates.length) {
    classroomDate.value = ''
    return
  }
  if (dates.includes(classroomDate.value)) return
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  classroomDate.value = dates.find((date) => date >= today) || dates.at(-1)
}

function moveClassroomDate(offset) {
  const nextIndex = classroomDateIndex.value + offset
  if (nextIndex < 0 || nextIndex >= classroomTeachingDates.value.length) return
  classroomDate.value = classroomTeachingDates.value[nextIndex]
}

watch(classroomTeachingDates, synchronizeClassroomDate, { immediate: true })

let gradebookSavePromise = null
let groupOpenRequest = 0

async function openCareerGroup(group) {
  const request = ++groupOpenRequest
  isLoadingSelectedGroup.value = false
  if (active.value === 'Grupo' && groupView.value === 'programming' && selectedCareerGroupId.value !== group.id) {
    await programmingRef.value?.flush?.()
  }
  if (active.value === 'Grupo' && selectedCareerGroupId.value !== group.id && gradebookDirty.value) {
    const saved = await saveGradebook({ includeIdentities: gradebookConfigurationMode.value })
    if (!saved || request !== groupOpenRequest) return
  }
  firestoreError.value = ''
  let groupToOpen = teacherGroups.value.find((item) => item.id === group.id) || group
  if (!groupToOpen.studentsLoaded) {
    isLoadingSelectedGroup.value = true
    try {
      const loadedGroup = await loadStudentsForGroup(groupToOpen)
      teacherGroups.value = teacherGroups.value.map((item) => item.id === loadedGroup.id ? loadedGroup : item)
      groupToOpen = loadedGroup
    } catch (error) {
      if (request !== groupOpenRequest) return
      firestoreError.value = 'No se han podido cargar los alumnos y las calificaciones del grupo.'
      console.error('Error al cargar los alumnos del grupo:', error)
      return
    } finally {
      if (request === groupOpenRequest) isLoadingSelectedGroup.value = false
    }
  }
  if (request !== groupOpenRequest) return
  selectedCareerGroupId.value = groupToOpen.id
  gradebookDirty.value = false
  gradebookValid.value = true
  gradebookConfigurationMode.value = false
  selectedStudentDetail.value = null
  studentDetailConfigurationMode.value = false
  groupView.value = 'evaluation'
  active.value = 'Grupo'
}

async function setGroupView(view) {
  if (groupView.value === view) return
  if (groupView.value === 'programming') await programmingRef.value?.flush?.()
  if (gradebookDirty.value) {
    const saved = await saveGradebook({ includeIdentities: gradebookConfigurationMode.value })
    if (!saved) return
  }
  if (view === 'programming') gradebookConfigurationMode.value = false
  groupView.value = view
  gradebookDirty.value = false
}

function openStudentDetail(student) {
  if (gradebookConfigurationMode.value || !student?.id) return
  selectedStudentDetail.value = { ...student }
  studentDetailConfigurationMode.value = false
}

function closeStudentDetail() {
  selectedStudentDetail.value = null
  studentDetailConfigurationMode.value = false
}

function toggleStudentDetailConfiguration() {
  studentDetailConfigurationMode.value = !studentDetailConfigurationMode.value
}

function addGradebookStudent() {
  gradebookRef.value?.addStudent?.()
}

function addGradebookStudents() {
  gradebookRef.value?.openBulkStudentDialog?.()
}

function addGradebookColumn() {
  gradebookRef.value?.openItemDialog?.()
}

function applyDocumentAssessmentToLoadedGroups({ documentId, previousGroupId, groupId, item }) {
  teacherGroups.value = teacherGroups.value.map((group) => {
    if (![previousGroupId, groupId].filter(Boolean).includes(group.id)) return group
    const previousStructure = group.evaluaciones?.estructura || []
    const nextItem = group.id === groupId ? item : null
    const updated = updateDocumentAssessmentStructure(previousStructure, documentId, nextItem)
    const { structure, removedIds } = updated
    if (nextItem && !updated.item) structure.push(JSON.parse(JSON.stringify(nextItem)))
    const resultados = JSON.parse(JSON.stringify(group.evaluaciones?.resultados || {}))
    if (removedIds.length) Object.values(resultados).forEach((studentResults) => removedIds.forEach((id) => delete studentResults[id]))
    return {
      ...group,
      evaluaciones: { ...(group.evaluaciones || {}), estructura: structure, resultados },
    }
  })
}

function removeProgrammingAssessmentFromLoadedGroup({ groupId, itemIds = [] }) {
  const removedIds = new Set(itemIds.filter(Boolean))
  if (!groupId || !removedIds.size) return
  const removeItems = (nodes = []) => nodes.flatMap((node) => {
    if (node?.type === 'item' && removedIds.has(node.id)) return []
    if (node?.type === 'group') return [{ ...node, children: removeItems(node.children || []) }]
    return [node]
  })
  teacherGroups.value = teacherGroups.value.map((group) => {
    if (group.id !== groupId) return group
    const resultados = JSON.parse(JSON.stringify(group.evaluaciones?.resultados || {}))
    Object.values(resultados).forEach((studentResults) => {
      removedIds.forEach((itemId) => delete studentResults[itemId])
    })
    return {
      ...group,
      evaluaciones: {
        ...(group.evaluaciones || {}),
        estructura: removeItems(group.evaluaciones?.estructura || []),
        resultados,
      },
    }
  })
}

function addProgrammingAssessmentToLoadedGroup({ groupId, item, initialResults = {} }) {
  if (!groupId || !item?.id) return
  teacherGroups.value = teacherGroups.value.map((group) => {
    if (group.id !== groupId) return group
    const structure = JSON.parse(JSON.stringify(group.evaluaciones?.estructura || []))
    if (!structure.some((node) => node?.id === item.id)) structure.push(JSON.parse(JSON.stringify(item)))
    const resultados = JSON.parse(JSON.stringify(group.evaluaciones?.resultados || {}))
    Object.entries(initialResults || {}).forEach(([studentId, assessment]) => {
      resultados[studentId] = { ...(resultados[studentId] || {}), [item.id]: assessment }
    })
    return {
      ...group,
      evaluaciones: { ...(group.evaluaciones || {}), estructura: structure, resultados },
    }
  })
}

async function createProgrammingDocument({ date, sourceDocument, ...session }) {
  const group = selectedCareerGroup.value
  if (!group) return
  await setActiveView('Documentos')
  if (active.value !== 'Documentos') return
  await nextTick()
  const context = {
    groupId: group.id,
    date,
    ...session,
  }
  if (sourceDocument) documentCreatorRef.value?.copyDocumentWithContext?.(sourceDocument, context)
  else documentCreatorRef.value?.newDocumentWithContext?.(context)
}

function fitClassroom() {
  gradebookRef.value?.fitRoom?.()
}

function openClassroomLayoutDialog() {
  gradebookRef.value?.openLayoutDialog?.()
}

async function syncGradebookAccessCodes(group) {
  const codes = (group?.alumnos || []).map((student) => student.id).filter(Boolean)
  await httpsCallable(functions, 'syncStudentAccessCodes')({ groupId: group.id, codes })
}

const accessCodeSyncQueue = new Map()
function scheduleGradebookAccessCodeSync(group) {
  if (!group?.id) return
  const previous = accessCodeSyncQueue.get(group.id) || Promise.resolve()
  const next = previous.catch(() => {}).then(() => syncGradebookAccessCodes(group))
  accessCodeSyncQueue.set(group.id, next)
  void next.catch((error) => {
    firestoreError.value = 'El cuaderno se ha guardado, pero no se han podido sincronizar los accesos de alumnos.'
    console.error('Error al sincronizar los accesos de alumnos:', error)
  }).finally(() => { if (accessCodeSyncQueue.get(group.id) === next) accessCodeSyncQueue.delete(group.id) })
}

async function saveGradebook({ includeIdentities = false, retryAccessCodes = false } = {}) {
  if (gradebookSavePromise) await gradebookSavePromise
  const changes = gradebookRef.value?.getStudentChanges?.() || { identities: includeIdentities, roster: retryAccessCodes }
  const saveIdentities = includeIdentities && changes.identities
  if (saveIdentities && !gradebookValid.value) {
    firestoreError.value = 'Completa correctamente los nombres antes de salir de la configuración.'
    return false
  }
  if (!gradebookDirty.value) {
    if (retryAccessCodes) scheduleGradebookAccessCodeSync(gradebookRef.value?.getGroup?.())
    return true
  }

  const saveTask = (async () => {
    isSavingGradebook.value = true
    firestoreError.value = ''
    const savedRevision = gradebookRef.value?.getRevision?.()
    try {
      if (saveIdentities) await gradebookRef.value?.persistLocalIdentities?.()
      const updatedGroup = gradebookRef.value?.getGroup?.()
      if (!updatedGroup) return false
      const previousGroup = teacherGroups.value.find((group) => group.id === updatedGroup.id)
      const previousStudentIds = (previousGroup?.alumnos || []).map((student) => student.id).filter(Boolean)
      const savedGroup = await saveGroup(updatedGroup, previousStudentIds, currentTeacherId.value)
      scheduleGradebookAccessCodeSync(savedGroup)
      teacherGroups.value = teacherGroups.value.map((group) => group.id === savedGroup.id ? savedGroup : group)
      if (saveIdentities || changes.roster) {
        try {
          await gradebookRef.value?.finalizeIdentityDeletions?.()
        } catch (error) {
          firestoreError.value = 'El cuaderno se ha guardado, pero no se han podido limpiar algunos datos identificativos locales.'
          console.error('Error al limpiar identidades locales:', error)
        }
      }
      gradebookRef.value?.markSaved?.(savedRevision, { identitiesSaved: saveIdentities })
      return true
    } catch (error) {
      firestoreError.value = 'No se ha podido guardar el cuaderno del grupo.'
      console.error('Error al guardar el cuaderno del grupo:', error)
      return false
    } finally {
      isSavingGradebook.value = false
    }
  })()

  gradebookSavePromise = saveTask
  const result = await saveTask
  if (gradebookSavePromise === saveTask) gradebookSavePromise = null
  if (result && gradebookDirty.value) return gradebookRef.value ? saveGradebook({ includeIdentities, retryAccessCodes }) : false
  return result
}

async function toggleGradebookConfiguration() {
  if (!gradebookConfigurationMode.value) {
    gradebookConfigurationMode.value = true
    return
  }
  const saved = await saveGradebook({ includeIdentities: true, retryAccessCodes: true })
  if (saved) gradebookConfigurationMode.value = false
}

async function setActiveView(view) {
  if (view === 'Calendario') { calendarDialog.value = true; return }
  if (active.value === 'Ejercicios' && exerciseView.value === 'edit' && view !== 'Ejercicios') {
    if (!confirmDiscardExerciseChanges()) return
    await cancelExerciseEdit({ force: true })
  }
  if (active.value === 'Documentos' && view !== 'Documentos' && documentWorkflow.value.dirty) {
    if (documentWorkflow.value.mode !== 'editor' && !window.confirm('Hay cambios sin guardar en el documento. ¿Quieres descartarlos?')) return
    if (documentWorkflow.value.mode === 'editor' && !(await documentCreatorRef.value?.saveDraft?.())) {
      showAppErrorToast('No se ha podido guardar el borrador. Comprueba la conexión antes de salir.')
      return
    }
  }
  if (active.value === 'Grupo' && groupView.value === 'programming' && view !== 'Grupo') {
    await programmingRef.value?.flush?.()
  }
  if (active.value === 'Grupo' && view !== 'Grupo' && gradebookDirty.value) {
    const saved = await saveGradebook({ includeIdentities: gradebookConfigurationMode.value })
    if (!saved) return
  }
  if (view !== 'Grupo') gradebookConfigurationMode.value = false
  if (view !== 'Grupo') {
    selectedStudentDetail.value = null
    studentDetailConfigurationMode.value = false
  }
  if (view !== 'Perfil') teacherProfileEditing.value = false
  if (view === 'Documentos') documentsTab.value = 'documents'
  active.value = view
}

async function setDocumentsTab(value) {
  if (value !== 'documents' && documentsTab.value === 'documents' && documentWorkflow.value.dirty) {
    if (documentWorkflow.value.mode !== 'editor' && !window.confirm('Hay cambios sin guardar en el documento. ¿Quieres descartarlos?')) return
    if (documentWorkflow.value.mode === 'editor' && !(await documentCreatorRef.value?.saveDraft?.())) {
      showAppErrorToast('No se ha podido guardar el borrador. Comprueba la conexión antes de salir.')
      return
    }
  }
  documentsTab.value = value
}

async function ensureDocumentExercises(ids) {
  const missing = [...new Set(ids)].filter((id) => id && !exercises.value.some((item) => item.id === id))
  await Promise.all(missing.map(async (id) => updateExerciseListFromSnapshot(await getDoc(doc(db, 'ejercicios', id)))))
}

function autosaveGradebook(options = {}) {
  void saveGradebook(options)
}

function flushGradebookOnPageHide() {
  if (active.value === 'Grupo' && gradebookDirty.value) {
    void saveGradebook({ includeIdentities: gradebookConfigurationMode.value })
  }
}

function flushGradebookWhenHidden() {
  if (document.visibilityState === 'hidden') flushGradebookOnPageHide()
}

function fitMathConceptView() {
  nextTick(() => mathConceptViewRef.value?.fitView?.())
}

function compileActiveDocument() {
  documentCreatorRef.value?.compile?.()
}

function newActiveDocument() {
  documentCreatorRef.value?.newDocument?.()
}

function closeActiveDocument() {
  documentCreatorRef.value?.backToLibrary?.()
}

function saveActiveDocument() {
  documentCreatorRef.value?.save?.()
}

function newActiveRubric() {
  rubricManagerRef.value?.newRubric?.()
}

function closeActiveRubric() {
  rubricManagerRef.value?.closeEditor?.()
}

function saveActiveRubric() {
  rubricManagerRef.value?.save?.()
}

function duplicateActiveRubric() {
  rubricManagerRef.value?.duplicateActive?.()
}

function deleteActiveRubric() {
  rubricManagerRef.value?.requestDeleteActive?.()
}

async function closeSession() {
  if (gradebookDirty.value) await saveGradebook({ includeIdentities: gradebookConfigurationMode.value })
  await signOut(auth)
  active.value = 'Ejercicios'
}

let currentTimeInterval
let stopAuthWatch = null
let loadedTeacherUid = null
let authSessionSequence = 0

async function initializeTeacherWorkspace() {
  mathConceptsError.value = ''
  exercisesError.value = ''
  templatesError.value = ''
  firestoreError.value = ''
  await Promise.all([
    loadTeacherSchedule(),
    loadExercises({ reset: true }),
    loadMathConcepts(),
    loadTemplates(),
  ])
}

async function handleAuthenticatedUser(user) {
  const sameUser = Boolean(user && authUser.value?.uid === user.uid)
  authUser.value = user
  if (!sameUser) authClaims.value = {}
  if (!user) {
    loadedTeacherUid = null
    teacherGroups.value = []
    scheduleBlocks.value = []
    exercises.value = []
    exerciseListSavedAt.clear()
    exerciseListWriteGeneration = 0
    templates.value = []
    mathConceptsError.value = ''
    exercisesError.value = ''
    templatesError.value = ''
    firestoreError.value = ''
    return
  }
  let token = await getIdTokenResult(user)
  const missingRole = !hasAuthorizedRole(token.claims)
  const incompleteAdministratorClaims = needsAdministratorBootstrap(user, token.claims)
  if (missingRole || incompleteAdministratorClaims) {
    if (incompleteAdministratorClaims) await httpsCallable(functions, 'bootstrapAdminAccount')()
    await user.getIdToken(true)
    token = await getIdTokenResult(user)
  }
  if (!authSessionMatches(auth, user)) return
  authClaims.value = token.claims || {}
  if (!hasAuthorizedRole(authClaims.value)) {
    throw new Error('Esta cuenta no tiene una invitación válida de Neope.')
  }
  if (authClaims.value.role === 'teacher' && loadedTeacherUid !== user.uid) {
    loadedTeacherUid = user.uid
    await initializeTeacherWorkspace()
  }
}

function handleLocalIdentityBackupStatus(event) {
  if (event?.detail?.state !== 'error') return
  showAppErrorToast(event.detail.message || 'No se ha podido actualizar la copia externa de los datos locales.', {
    color: 'warning',
    copy: false,
  })
}

function protectUnsavedEditors(event) {
  if (!exerciseEditorDirty.value && !documentWorkflow.value.dirty) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => {
  navigator.serviceWorker?.addEventListener('message', handleCalendarPushMessage)
  if (new URLSearchParams(window.location.search).get('calendar') === '1') {
    calendarDialog.value = true
    const url = new URL(window.location.href); url.searchParams.delete('calendar'); window.history.replaceState(window.history.state, '', url)
  }
  stopAuthWatch = onAuthStateChanged(auth, async (user) => {
    const sequence = ++authSessionSequence
    try {
      await handleAuthenticatedUser(user)
    } catch (error) {
      if (sequence !== authSessionSequence) return
      console.error('No se ha podido inicializar la sesión:', error)
      showAppErrorToast(error?.message || 'No se ha podido iniciar la sesión de Neope.')
    } finally {
      if (sequence === authSessionSequence) authReady.value = true
    }
  })
  currentTimeInterval = window.setInterval(() => { currentTime.value = new Date() }, 30_000)
  window.addEventListener('scroll', handleExerciseScroll, { passive: true })
  window.addEventListener('wheel', handleExerciseScroll, { passive: true })
  window.addEventListener('touchmove', handleExerciseScroll, { passive: true })
  window.addEventListener('pagehide', flushGradebookOnPageHide)
  window.addEventListener(LOCAL_IDENTITY_BACKUP_EVENT, handleLocalIdentityBackupStatus)
  window.addEventListener('beforeunload', protectUnsavedEditors)
  document.addEventListener('visibilitychange', flushGradebookWhenHidden)
})

onBeforeUnmount(() => {
  navigator.serviceWorker?.removeEventListener('message', handleCalendarPushMessage)
  stopCalendarEvents?.()
  stopCalendarDocuments?.()
  stopAuthWatch?.()
  window.clearInterval(currentTimeInterval)
  window.cancelAnimationFrame(exerciseScrollFrame)
  window.cancelAnimationFrame(exerciseStatusApplyFrame)
  window.clearTimeout(exerciseStatusApplyTimer)
  window.removeEventListener('scroll', handleExerciseScroll)
  window.removeEventListener('wheel', handleExerciseScroll)
  window.removeEventListener('touchmove', handleExerciseScroll)
  window.removeEventListener('pagehide', flushGradebookOnPageHide)
  window.removeEventListener(LOCAL_IDENTITY_BACKUP_EVENT, handleLocalIdentityBackupStatus)
  window.removeEventListener('beforeunload', protectUnsavedEditors)
  document.removeEventListener('visibilitychange', flushGradebookWhenHidden)
  flushGradebookOnPageHide()
  stopWatchingExerciseCompilation()
  exerciseCompilationListWatches.forEach((unsubscribe) => unsubscribe())
  exerciseCompilationListWatches.clear()
  destroyLatexEditor()
  destroyTemplateEditor()
  clearExercisePreviews()
})

</script>

<template>
  <v-app>
    <v-overlay :model-value="isReorganizingExerciseVersion" persistent class="align-center justify-center"><div class="text-center pa-5"><v-progress-circular indeterminate color="primary" /><p class="mt-3">Preparando la versión y sus archivos…</p></div></v-overlay>
    <div v-if="isLocalStudentDemo" role="status" style="position: fixed; z-index: 9999; right: 8px; bottom: 8px; padding: 4px 10px; border-radius: 4px; background: #274f7d; color: white; font-size: 12px; pointer-events: none">Prueba local · Datos de ejemplo</div>
    <AuthGateway v-if="!authReady || !authUser || !authRole" />
    <StudentPortal v-else-if="authRole === 'student'" />
    <template v-else>
    <v-navigation-drawer
      v-model="drawer"
      :permanent="$vuetify.display.mdAndUp"
      :temporary="$vuetify.display.smAndDown"
      width="272"
      class="neope-drawer"
    >
      <div class="drawer-brand">
        <img src="/brand/neope-logo.png" alt="Neope" />
      </div>

      <v-list nav density="comfortable" class="navigation-list">
        <v-list-item
          v-for="item in navigation"
          :key="item.title"
          :prepend-icon="item.icon"
          :title="item.title"
          :active="active === item.title"
          color="primary"
          @click="setActiveView(item.title)"
        />
      </v-list>

      <v-divider class="mx-5 my-3" />

      <v-list nav density="comfortable" class="navigation-list groups-list">
        <v-list-subheader>GRUPOS</v-list-subheader>
        <v-list-item
          v-for="group in groups"
          :key="group.id"
          :prepend-icon="group.icon"
          :title="group.title"
          :subtitle="group.subtitle"
          :active="active === 'Grupo' && selectedCareerGroupId === group.id"
          color="primary"
          @click="openCareerGroup(group)"
        >
          <template v-if="group.tutor" #append>
            <v-tooltip text="Mi tutoría" location="end">
              <template #activator="{ props }"><v-icon v-bind="props" icon="mdi-star-circle-outline" size="18" color="primary" /></template>
            </v-tooltip>
          </template>
        </v-list-item>
      </v-list>

      <template #append>
        <div class="drawer-footer">
          <v-list-item :title="currentUserName" subtitle="Profesor" @click="setActiveView('Perfil')">
            <template #prepend><v-avatar color="primary" size="36"><img v-if="isAdministrator" src="/brand/carlos-sanchez-catala.png" alt=""><span v-else>{{ currentUserInitials }}</span></v-avatar></template>
          </v-list-item>
        </div>
      </template>
    </v-navigation-drawer>

    <v-app-bar flat class="app-bar" height="76">
      <v-btn icon="mdi-menu" variant="text" class="d-md-none" aria-label="Abrir menú" @click="drawer = !drawer" />
      <template v-if="active === 'Ejercicios' && exerciseView === 'edit'">
        <v-btn variant="text" prepend-icon="mdi-arrow-left" class="app-toolbar-back" :disabled="isCheckingExerciseVersionRollout || isReorganizingExerciseVersion || isSavingExercise || isGeneratingVariation || exerciseVisuals.busy || isCompiling" @click="cancelExerciseEdit">Volver</v-btn>
        <v-spacer />
        <v-btn-toggle
          :model-value="selectedExerciseVersion"
          mandatory
          density="compact"
          class="exercise-version-selector"
          aria-label="Variación del ejercicio"
          :disabled="isCheckingExerciseVersionRollout || isReorganizingExerciseVersion || isCompiling || isSavingExercise || isGeneratingVariation || exerciseVisuals.busy || isUploadingExerciseFiles"
          @update:model-value="selectExerciseVersion"
        >
          <v-btn :value="0" aria-label="Ejercicio original">0</v-btn>
          <v-btn
            v-for="(variation, index) in exerciseEditor.variaciones"
            :key="index"
            :value="index + 1"
            :aria-label="`Variación ${index + 1}`"
            :title="variation.modelo ? `Generada con ${variation.modelo}` : `Variación ${index + 1}`"
          >{{ index + 1 }}</v-btn>
        </v-btn-toggle>
        <v-tooltip v-if="exerciseEditor.versionReferenceMigration?.pending" text="Reintentar actualización de referencias antiguas" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-link-variant-plus" variant="text" rounded="circle" color="warning" aria-label="Reintentar actualización de referencias antiguas" :disabled="isReorganizingExerciseVersion || isSavingExercise || isCompiling" @click="retryExerciseVersionMigration" /></template></v-tooltip>
        <v-tooltip v-if="selectedExerciseVersion > 0" text="Convertir esta variante en principal" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-star-check-outline" variant="text" rounded="circle" aria-label="Convertir variante en principal" :loading="isReorganizingExerciseVersion || isCheckingExerciseVersionRollout" :disabled="isSavingExercise || isGeneratingVariation || exerciseVisuals.busy || isCompiling || isUploadingExerciseFiles" @click="reorganizeSelectedExerciseVersion('promote')" /></template></v-tooltip>
        <v-tooltip v-if="selectedExerciseVersion > 0" text="Convertir esta variante en un ejercicio independiente" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-file-export-outline" variant="text" rounded="circle" aria-label="Separar variante como ejercicio nuevo" :disabled="isCheckingExerciseVersionRollout || isReorganizingExerciseVersion || isSavingExercise || isGeneratingVariation || exerciseVisuals.busy || isCompiling || isUploadingExerciseFiles" @click="reorganizeSelectedExerciseVersion('split')" /></template></v-tooltip>
        <v-tooltip text="Generar una variante con IA" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-dice-multiple-outline" variant="tonal" color="primary" rounded="circle" class="mx-2" aria-label="Generar variante con IA" :loading="isGeneratingVariation" :disabled="!exerciseEditor.enunciado.trim() || isReorganizingExerciseVersion || isSavingExercise || isGeneratingVariation" @click="openVariationGeneration()" /></template></v-tooltip>
        <v-spacer />
        <v-tooltip v-if="isEditingPersistedExercise" text="Eliminar ejercicio" location="bottom">
          <template #activator="{ props }">
            <v-btn
              v-bind="props"
              icon="mdi-delete-outline"
              rounded="circle"
              color="error"
              variant="tonal"
              class="mr-2"
              aria-label="Eliminar ejercicio"
              :disabled="isSavingExercise || isGeneratingVariation || isGeneratingSolution || isCompiling"
              @click="requestDeleteExercise"
            />
          </template>
        </v-tooltip>
        <v-tooltip text="Guardar ejercicio" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-save-outline" variant="text" class="mr-3" aria-label="Guardar ejercicio" :disabled="!exerciseEditor.enunciado.trim() || isDeletingExercise || isGeneratingVariation || exerciseVisuals.busy || isCompiling || isUploadingExerciseFiles" :loading="isSavingExercise" @click="saveExercise" /></template></v-tooltip>
        <v-tooltip text="Calendario" location="bottom"><template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template></v-tooltip>
      </template>
      <template v-else-if="active === 'Matemáticas'">
        <v-tooltip :text="mathConceptConfigurationMode ? 'Salir de la configuración' : 'Configurar mapa de contenidos'" location="bottom">
          <template #activator="{ props }">
            <v-btn
              v-bind="props"
              icon="mdi-cog-outline"
              rounded="circle"
              :color="mathConceptConfigurationMode ? 'primary' : undefined"
              :variant="mathConceptConfigurationMode ? 'tonal' : 'text'"
              :aria-label="mathConceptConfigurationMode ? 'Salir de la configuración' : 'Configurar mapa de contenidos'"
              class="ml-2"
              :disabled="isSavingMathConcepts"
              @click="toggleMathConceptConfiguration"
            />
          </template>
        </v-tooltip>
        <v-spacer />
        <v-tooltip text="Centrar y encajar el mapa" location="bottom">
          <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-fit-to-screen-outline" variant="text" aria-label="Centrar y encajar el mapa" @click="fitMathConceptView" /></template>
        </v-tooltip>
        <v-tooltip text="Calendario" location="bottom">
          <template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template>
        </v-tooltip>
        <v-tooltip text="Chat" location="bottom">
          <template #activator="{ props }"><v-badge :content="chatNotifications" :model-value="chatNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-message-text-outline" variant="text" aria-label="Chat" /></v-badge></template>
        </v-tooltip>
      </template>
      <template v-else-if="active === 'Rúbricas'">
        <template v-if="rubricWorkflow.mode === 'library'">
          <v-text-field
            v-model="rubricSearchQuery"
            aria-label="Buscar rúbricas por título"
            placeholder="Buscar por título"
            prepend-inner-icon="mdi-magnify"
            variant="outlined"
            density="compact"
            rounded="pill"
            clearable
            hide-details
            class="app-toolbar-search"
          />
          <v-select
            v-model="rubricSubjectFilter"
            :items="rubricSubjectOptions"
            item-title="title"
            item-value="value"
            aria-label="Filtrar rúbricas por asignatura"
            placeholder="Todas las asignaturas"
            prepend-inner-icon="mdi-school-outline"
            variant="outlined"
            density="compact"
            rounded="pill"
            clearable
            hide-details
            class="rubric-toolbar-subject"
          />
          <v-spacer />
          <v-tooltip text="Nueva rúbrica" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-plus" variant="text" class="mr-6" aria-label="Nueva rúbrica" @click="newActiveRubric" /></template></v-tooltip>
        </template>
        <template v-else>
          <v-btn variant="text" prepend-icon="mdi-arrow-left" class="app-toolbar-back ml-1" :disabled="rubricWorkflow.isSaving" @click="closeActiveRubric">Rúbricas</v-btn>
          <v-spacer />
          <v-select
            v-model="selectedAiModel"
            :items="aiModelOptions"
            item-title="title"
            item-value="value"
            aria-label="Modelo de inteligencia artificial"
            prepend-inner-icon="mdi-brain"
            variant="outlined"
            density="compact"
            rounded="pill"
            single-line
            hide-details
            class="exercise-ai-model mr-2"
          >
            <template #item="{ props, item }">
              <v-list-item v-bind="props">
                <v-list-item-title class="ai-model-option-title">{{ item.raw.title }}</v-list-item-title>
                <v-list-item-subtitle>{{ item.raw.subtitle }}</v-list-item-subtitle>
              </v-list-item>
            </template>
          </v-select>
          <v-tooltip v-if="rubricWorkflow.persisted" text="Duplicar rúbrica" location="bottom">
            <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-copy" rounded="circle" variant="text" aria-label="Duplicar rúbrica" @click="duplicateActiveRubric" /></template>
          </v-tooltip>
          <v-tooltip v-if="rubricWorkflow.persisted" text="Eliminar rúbrica" location="bottom">
            <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-delete-outline" rounded="circle" variant="text" color="error" aria-label="Eliminar rúbrica" @click="deleteActiveRubric" /></template>
          </v-tooltip>
          <v-tooltip text="Guardar rúbrica" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-save-outline" variant="text" class="mr-3 ml-2" aria-label="Guardar rúbrica" :disabled="!rubricWorkflow.canSave" :loading="rubricWorkflow.isSaving" @click="saveActiveRubric" /></template></v-tooltip>
        </template>
        <v-tooltip text="Calendario" location="bottom">
          <template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template>
        </v-tooltip>
        <v-tooltip text="Chat" location="bottom">
          <template #activator="{ props }"><v-badge :content="chatNotifications" :model-value="chatNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-message-text-outline" variant="text" aria-label="Chat" /></v-badge></template>
        </v-tooltip>
      </template>
      <template v-else-if="active === 'Documentos'">
        <v-btn v-if="documentsTab === 'documents' && documentWorkflow.mode !== 'library'" variant="text" prepend-icon="mdi-arrow-left" class="app-toolbar-back ml-1" :disabled="isCompilingDocument" @click="closeActiveDocument">Documentos</v-btn>
        <v-btn-toggle v-if="documentsTab === 'templates' || documentWorkflow.mode === 'library'" :model-value="documentsTab" mandatory density="compact" class="calendar-toolbar-modes documents-toolbar-tabs" aria-label="Sección de documentos" @update:model-value="setDocumentsTab">
          <v-btn value="documents">Documentos</v-btn>
          <v-btn value="templates">Plantillas</v-btn>
        </v-btn-toggle>
        <template v-if="documentsTab === 'documents' && documentWorkflow.mode === 'library'">
          <v-text-field
            v-model="documentSearchQuery"
            aria-label="Buscar documentos"
            placeholder="Buscar documentos"
            prepend-inner-icon="mdi-magnify"
            variant="outlined"
            density="compact"
            rounded="pill"
            clearable
            hide-details
            class="app-toolbar-search"
          />
          <v-spacer />
          <v-tooltip text="Nuevo documento" location="bottom">
            <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-plus" variant="text" class="mr-6" aria-label="Nuevo documento" @click="newActiveDocument" /></template>
          </v-tooltip>
        </template>
        <template v-else-if="documentsTab === 'documents' && documentWorkflow.mode === 'viewer'">
          <v-spacer />
          <span class="document-toolbar-step">Vista del documento</span>
          <v-spacer />
        </template>
        <template v-else-if="documentsTab === 'documents'">
          <v-spacer />
          <span class="document-toolbar-step">Paso {{ documentWorkflow.step }} de {{ documentWorkflow.totalSteps || 3 }}</span>
          <v-spacer />
          <v-tooltip v-if="documentWorkflow.step === (documentWorkflow.totalSteps || 3)" text="Recompilar documento" location="bottom">
            <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-refresh" variant="text" color="primary" aria-label="Recompilar documento" :loading="isCompilingDocument" @click="compileActiveDocument" /></template>
          </v-tooltip>
          <template v-if="documentWorkflow.step === (documentWorkflow.totalSteps || 3)">
            <v-tooltip text="Guardar documento" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-save-outline" variant="text" class="mr-3 ml-2" aria-label="Guardar documento" :disabled="!documentWorkflow.canSave" :loading="documentWorkflow.isSaving" @click="saveActiveDocument" /></template></v-tooltip>
          </template>
        </template>
        <template v-else>
          <v-btn color="primary" variant="flat" prepend-icon="mdi-plus" class="app-toolbar-primary-action ml-2" @click="openNewTemplate">Nueva plantilla</v-btn>
          <v-btn variant="text" prepend-icon="mdi-upload-outline" class="ml-2" @click="chooseTemplateFile">Importar .tex</v-btn>
          <v-spacer />
          <v-btn v-if="selectedTemplate" color="error" variant="text" prepend-icon="mdi-delete-outline" :loading="isSavingTemplate" @click="removeTemplate">Eliminar</v-btn>
          <v-tooltip v-if="isEditingTemplate" text="Guardar plantilla" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-save-outline" variant="text" class="mr-3 ml-2" aria-label="Guardar plantilla" :disabled="!templateEditor.nombre.trim() || !templateEditor.codigo.trim()" :loading="isSavingTemplate" @click="saveTemplate" /></template></v-tooltip>
        </template>
        <v-tooltip text="Calendario" location="bottom">
          <template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template>
        </v-tooltip>
        <v-tooltip text="Chat" location="bottom">
          <template #activator="{ props }"><v-badge :content="chatNotifications" :model-value="chatNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-message-text-outline" variant="text" aria-label="Chat" /></v-badge></template>
        </v-tooltip>
      </template>
      <template v-else-if="active === 'Grupo'">
        <template v-if="selectedStudentDetail">
          <v-btn variant="text" prepend-icon="mdi-arrow-left" class="ml-2" @click="closeStudentDetail">Volver</v-btn>
          <v-spacer />
          <v-tooltip :text="studentDetailConfigurationMode ? 'Finalizar edición' : 'Configurar datos del alumno'" location="bottom">
            <template #activator="{ props }">
              <v-btn v-bind="props" icon="mdi-cog-outline" rounded="circle" :color="studentDetailConfigurationMode ? 'primary' : undefined" :variant="studentDetailConfigurationMode ? 'tonal' : 'text'" class="mr-2" aria-label="Configurar datos del alumno" @click="toggleStudentDetailConfiguration" />
            </template>
          </v-tooltip>
          <v-tooltip text="Calendario" location="bottom"><template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template></v-tooltip>
        </template>
        <template v-else>
        <v-tooltip v-if="groupView === 'evaluation' || groupView === 'classroom'" :text="gradebookConfigurationMode ? 'Finalizar y guardar configuración' : 'Configurar cuaderno'" location="bottom">
          <template #activator="{ props }">
            <v-btn
              v-bind="props"
              icon="mdi-cog-outline"
              rounded="circle"
              :color="gradebookConfigurationMode ? 'primary' : undefined"
              :variant="gradebookConfigurationMode ? 'tonal' : 'text'"
              class="ml-2"
              aria-label="Configurar cuaderno"
              @click="toggleGradebookConfiguration"
            />
          </template>
        </v-tooltip>
        <v-tooltip v-if="groupView === 'programming'" text="Revisar ejercicios para entrenamiento" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-clipboard-check-outline" rounded="circle" variant="text" aria-label="Revisar ejercicios para entrenamiento" @click="programmingRef?.openReadiness?.()" /></template></v-tooltip>
        <v-tooltip v-if="groupView === 'classroom' && gradebookConfigurationMode" text="Configurar disposición" location="bottom">
          <template #activator="{ props }">
            <v-btn v-bind="props" icon="mdi-view-grid-plus-outline" rounded="circle" variant="text" class="ml-1" aria-label="Configurar disposición" @click="openClassroomLayoutDialog" />
          </template>
        </v-tooltip>
        <v-tooltip v-if="groupView === 'classroom'" text="Encajar aula" location="bottom">
          <template #activator="{ props }">
            <v-btn v-bind="props" icon="mdi-fit-to-screen-outline" rounded="circle" variant="text" class="ml-1" aria-label="Encajar aula" @click="fitClassroom" />
          </template>
        </v-tooltip>
        <div v-if="groupView === 'classroom'" class="classroom-date-navigator" aria-label="Fecha lectiva mostrada en el aula">
          <v-btn
            icon="mdi-chevron-left"
            rounded="circle"
            variant="text"
            size="small"
            :disabled="classroomDateIndex <= 0"
            aria-label="Día lectivo anterior"
            @click="moveClassroomDate(-1)"
          />
          <span>{{ classroomDateLabel }}</span>
          <v-btn
            icon="mdi-chevron-right"
            rounded="circle"
            variant="text"
            size="small"
            :disabled="classroomDateIndex < 0 || classroomDateIndex >= classroomTeachingDates.length - 1"
            aria-label="Día lectivo siguiente"
            @click="moveClassroomDate(1)"
          />
        </div>
        <v-spacer />
        <v-btn-toggle :model-value="groupView" mandatory density="compact" class="calendar-toolbar-modes" aria-label="Vista del grupo" @update:model-value="setGroupView">
          <v-btn value="evaluation">Evaluación</v-btn>
          <v-btn value="classroom">Aula</v-btn>
          <v-btn value="evaluations">Evaluaciones</v-btn>
          <v-btn value="programming">Programación</v-btn>
        </v-btn-toggle>
        <v-spacer />
        <v-tooltip v-if="gradebookConfigurationMode && groupView === 'evaluation'" text="Añadir alumno" location="bottom">
          <template #activator="{ props }">
            <v-btn v-bind="props" variant="text" prepend-icon="mdi-account-plus-outline" :disabled="!selectedCareerGroup" @click="addGradebookStudent">Alumno</v-btn>
          </template>
        </v-tooltip>
        <v-tooltip v-if="gradebookConfigurationMode && groupView === 'evaluation'" text="Pegar varios alumnos desde una columna" location="bottom">
          <template #activator="{ props }">
            <v-btn v-bind="props" variant="text" prepend-icon="mdi-account-multiple-plus-outline" :disabled="!selectedCareerGroup" @click="addGradebookStudents">Alumnos</v-btn>
          </template>
        </v-tooltip>
        <v-tooltip v-if="gradebookConfigurationMode && groupView === 'evaluation'" text="Añadir un ítem de evaluación" location="bottom">
          <template #activator="{ props }">
            <v-btn v-bind="props" variant="text" prepend-icon="mdi-table-column-plus-after" @click="addGradebookColumn">Ítem</v-btn>
          </template>
        </v-tooltip>
        <v-tooltip v-if="groupView === 'evaluation'" text="Descargar tarjetas con los códigos del alumnado" location="bottom">
          <template #activator="{ props }">
            <v-btn v-bind="props" icon="mdi-card-account-details-outline" variant="text" class="mr-6" :disabled="!selectedCareerGroup" aria-label="Descargar tarjetas con los códigos del alumnado" @click="gradebookRef?.downloadStudentAccessCards?.()" />
          </template>
        </v-tooltip>
        <v-tooltip text="Calendario" location="bottom">
          <template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template>
        </v-tooltip>
        <v-tooltip text="Chat" location="bottom">
          <template #activator="{ props }"><v-badge :content="chatNotifications" :model-value="chatNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-message-text-outline" variant="text" aria-label="Chat" /></v-badge></template>
        </v-tooltip>
        </template>
      </template>
      <template v-else-if="active === 'Perfil'">
        <v-btn variant="text" prepend-icon="mdi-arrow-left" class="app-toolbar-back ml-1" @click="setActiveView('Ejercicios')">Volver</v-btn>
        <v-spacer />
        <v-btn v-if="teacherProfileTab === 'professional'" color="primary" variant="flat" prepend-icon="mdi-plus" class="app-toolbar-primary-action mr-3" @click="addTeacherCenter">Nuevo centro</v-btn>
        <v-btn v-else color="primary" variant="flat" prepend-icon="mdi-plus" class="app-toolbar-primary-action mr-3" @click="addTeacherAiModel">Nuevo modelo</v-btn>
        <v-tooltip text="Calendario" location="bottom">
          <template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template>
        </v-tooltip>
        <v-tooltip text="Chat" location="bottom">
          <template #activator="{ props }"><v-badge :content="chatNotifications" :model-value="chatNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-message-text-outline" variant="text" aria-label="Chat" /></v-badge></template>
        </v-tooltip>
      </template>
      <template v-else>
        <v-toolbar-title v-if="active !== 'Ejercicios' && active !== 'Matemáticas'" class="page-title">{{ active }}</v-toolbar-title>
        <v-text-field
          v-if="active === 'Ejercicios'"
          v-model="exerciseSearchQuery"
          aria-label="Buscar ejercicios por texto o contenidos"
          placeholder="Buscar por texto o contenidos"
          prepend-inner-icon="mdi-magnify"
          variant="outlined"
          density="compact"
          rounded="pill"
          clearable
          hide-details
          class="app-toolbar-search"
        />
        <v-tooltip v-if="active === 'Ejercicios'" text="Filtrar ejercicios" location="bottom">
          <template #activator="{ props }">
            <v-badge :content="exerciseSearchFilterCount" :model-value="exerciseSearchFilterCount > 0" color="secondary" offset-x="5" offset-y="5">
              <v-btn v-bind="props" icon="mdi-filter-variant" variant="text" aria-label="Filtrar ejercicios" @click="exerciseSearchCurriculumDialog = true" />
            </v-badge>
          </template>
        </v-tooltip>
        <span v-if="active === 'Ejercicios'" class="exercise-result-count" :title="hasMoreExercises ? (exerciseSortLoadFailed ? 'Recuento incompleto: no se han podido cargar todos los ejercicios' : 'Recuento provisional: todavía se están cargando ejercicios') : 'Ejercicios que coinciden con los filtros y sus variantes'" aria-live="polite">{{ filteredExercises.length }}{{ hasMoreExercises ? '+' : '' }} <span class="exercise-result-count-label">{{ filteredExercises.length === 1 ? 'ejercicio' : 'ejercicios' }}</span><span class="exercise-result-count-separator" aria-hidden="true">|</span>{{ filteredVariantCount }}{{ hasMoreExercises ? '+' : '' }} <span class="exercise-result-count-label">{{ filteredVariantCount === 1 ? 'variante' : 'variantes' }}</span></span>
        <v-spacer v-if="active === 'Ejercicios'" />
        <input
          v-if="active === 'Ejercicios'"
          ref="exerciseSourceInput"
          type="file"
          accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
          multiple
          hidden
          @change="createExerciseFromSourceFiles"
        />
        <v-tooltip v-if="active === 'Ejercicios'" text="Crear desde imagen o PDF" location="bottom">
          <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-image-plus-outline" variant="text" class="mr-1" :loading="isUploadingExerciseFiles" aria-label="Crear ejercicio desde imagen o PDF" @click="openExerciseSourcePicker" /></template>
        </v-tooltip>
        <v-tooltip v-if="active === 'Ejercicios'" text="Nuevo ejercicio" location="bottom">
          <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-plus" variant="text" class="mr-6" aria-label="Nuevo ejercicio" @click="openNewExercise" /></template>
        </v-tooltip>
        <v-tooltip text="Calendario" location="bottom">
          <template #activator="{ props }"><v-badge :content="calendarNotifications" :model-value="calendarNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-calendar-month-outline" variant="text" aria-label="Calendario" @click="calendarDialog = true" /></v-badge></template>
        </v-tooltip>
        <v-tooltip text="Chat" location="bottom">
          <template #activator="{ props }"><v-badge :content="chatNotifications" :model-value="chatNotifications > 0" color="primary" offset-x="7" offset-y="7"><v-btn v-bind="props" icon="mdi-message-text-outline" variant="text" aria-label="Chat" /></v-badge></template>
        </v-tooltip>
      </template>
      <v-tooltip text="Cerrar sesión" location="bottom">
        <template #activator="{ props }">
          <v-btn
            v-bind="props"
            icon="mdi-logout"
            variant="text"
            class="mr-2"
            aria-label="Cerrar sesión"
            @click="closeSession"
          />
        </template>
      </v-tooltip>
    </v-app-bar>

    <v-main>
      <div class="page-shell" :class="{ 'page-shell-mathematics': active === 'Matemáticas', 'page-shell-rubrics': active === 'Rúbricas', 'page-shell-exercise-search': active === 'Ejercicios' && exerciseView === 'search', 'page-shell-exercise-edit': active === 'Ejercicios' && exerciseView === 'edit', 'page-shell-documents': active === 'Documentos', 'page-shell-documents-templates': active === 'Documentos' && documentsTab === 'templates', 'page-shell-gradebook': active === 'Grupo', 'page-shell-profile': active === 'Perfil' }">
        <section v-if="active === 'Matemáticas'" class="mathematics-page">
          <div v-if="isLoadingMathConcepts" class="math-concepts-loading"><v-progress-circular indeterminate color="primary" /><span>Cargando mapa de conceptos…</span></div>
          <MathConceptMap
            v-else
            ref="mathConceptViewRef"
            :nodes="mathConceptNodes"
            :configuration-mode="mathConceptConfigurationMode"
            :active-subject-id="activeMathSubjectId"
            :subject-node-ids="activeMathSubjectNodeIds"
            :exercise-counts="activeMathExerciseCountByConcept"
            :center-title="activeMathSubjectTitle"
            :disabled="isSavingMathConcepts"
            @add-node="addMathConcept"
            @rename-node="renameMathConcept"
            @delete-node="requestDeleteMathConcept"
            @reorder-nodes="reorderMathConcepts"
            @group-nodes="groupMathConcepts"
            @select-subject="selectMathSubject"
            @update-subject-node-ids="updateMathSubjectNodeIds"
          />
        </section>
        <section v-else-if="active === 'Rúbricas'" class="rubrics-page">
          <RubricManager
            ref="rubricManagerRef"
            :teacher-id="currentTeacherId"
            :subjects="mathSubjects"
            :search-query="rubricSearchQuery"
            :subject-filter="rubricSubjectFilter || ''"
            v-model:ai-model="selectedAiModel"
            :ai-model-options="aiModelOptions"
            @state-change="rubricWorkflow = $event"
          />
        </section>
        <section v-else-if="active === 'Invitaciones'" class="invitations-page">
          <InvitationManager />
        </section>
        <section v-else-if="active === 'Perfil'" class="teacher-profile-page">
          <input ref="profileImageInput" type="file" accept="image/*" multiple hidden @change="uploadProfileImages">
          <input ref="profileSignatureInput" type="file" accept=".png,image/png" multiple hidden @change="uploadProfileSignatures">
          <header class="teacher-profile-intro">
            <div>
              <span class="teacher-profile-eyebrow">Perfil profesional</span>
              <h1>{{ teacherProfileTab === 'models' ? 'Modelos de IA' : teacherProfileTab === 'style' ? 'Estilo de las soluciones' : 'Centros y cursos' }}</h1>
              <p v-if="teacherProfileTab === 'models'">Configura los modelos de OpenRouter disponibles en las herramientas de generación de Neope.</p>
              <p v-else-if="teacherProfileTab === 'style'">Personaliza cómo presenta la IA tus soluciones.</p>
              <p v-else>Añade los centros donde trabajas o has trabajado. Sus logotipos podrán utilizarse más adelante en los documentos.</p>
            </div>
            <v-avatar size="64" class="teacher-profile-avatar" color="primary"><img v-if="isAdministrator" src="/brand/carlos-sanchez-catala.png" alt=""><span v-else>{{ currentUserInitials }}</span></v-avatar>
          </header>
          <v-tabs v-model="teacherProfileTab" density="compact" class="teacher-profile-tabs" color="primary">
            <v-tab value="professional" prepend-icon="mdi-school-outline">Perfil</v-tab>
            <v-tab value="models" prepend-icon="mdi-brain">Modelos</v-tab>
            <v-tab value="style" prepend-icon="mdi-format-text">Estilo IA</v-tab>
          </v-tabs>
          <template v-if="teacherProfileTab === 'professional'">
          <v-card class="teacher-signatures-card" variant="outlined">
            <header class="teacher-signatures-header">
              <div>
                <strong>Firmas del profesor</strong>
                <p>Sube una o varias imágenes PNG. Las plantillas podrán utilizarlas como <code>firma.png</code>.</p>
              </div>
              <v-btn size="small" variant="tonal" color="primary" prepend-icon="mdi-signature-freehand" :loading="isSavingTeacherProfile" @click="openProfileSignaturePicker">Añadir firmas PNG</v-btn>
            </header>
            <div v-if="teacherProfile.firmas?.length" class="teacher-signatures-grid">
              <div v-for="signature in teacherProfile.firmas" :key="signature.id" class="teacher-signature-item">
                <img :src="signature.url" :alt="signature.nombre || 'Firma del profesor'">
                <v-btn icon="mdi-close" size="x-small" variant="flat" color="error" aria-label="Eliminar firma" @click="removeProfileSignature(signature)" />
              </div>
            </div>
            <p v-else class="teacher-signatures-empty">Todavía no hay firmas añadidas.</p>
          </v-card>
          <div v-if="!teacherProfile.centros.length" class="teacher-profile-empty">
            <v-icon icon="mdi-school-outline" size="48" />
            <strong>Aún no hay centros registrados</strong>
            <span>Empieza añadiendo un centro y sus cursos.</span>
            <v-btn color="primary" variant="tonal" prepend-icon="mdi-plus" @click="addTeacherCenter">Añadir centro</v-btn>
          </div>
          <div v-else class="teacher-profile-grid">
            <v-card v-for="(center, index) in teacherProfile.centros" :key="center.id" class="teacher-center-card" variant="outlined">
              <header class="teacher-center-card-header">
                <div class="teacher-center-heading">
                  <div class="teacher-center-logo-mark"><img v-if="center.imagenes[0]?.url" :src="center.imagenes[0].url" :alt="`Logotipo de ${center.centro || 'centro'}`"><v-icon v-else icon="mdi-school-outline" size="19" /></div>
                  <strong>{{ center.centro || 'Nuevo centro' }}</strong>
                </div>
                <v-spacer />
                <span class="teacher-center-course">{{ center.curso || 'Sin curso' }}</span>
                <v-btn v-if="isTeacherCenterEditing(center)" icon="mdi-content-save-outline" size="small" variant="text" color="primary" aria-label="Guardar centro" :loading="isSavingTeacherProfile" @click="saveTeacherCenter(center)" />
                <v-btn v-if="isTeacherCenterEditing(center)" icon="mdi-delete-outline" size="small" variant="text" color="error" aria-label="Eliminar centro" @click="removeTeacherCenter(center)" />
              </header>
              <v-card-text class="teacher-center-card-body">
                <div v-if="isTeacherCenterEditing(center)" class="teacher-center-fields">
                  <v-text-field v-model="center.curso" label="Curso" placeholder="2025 / 2026" variant="outlined" density="comfortable" hide-details />
                  <v-text-field v-model="center.centro" label="Nombre del centro" placeholder="IES ..." variant="outlined" density="comfortable" hide-details />
                </div>
                <div v-else class="teacher-center-readonly">
                  <p>{{ center.descripcion || 'Sin descripción.' }}</p>
                  <div class="teacher-center-readonly-actions">
                    <v-btn class="teacher-center-edit-btn" icon="mdi-pencil-outline" size="small" variant="text" color="primary" aria-label="Editar centro" @click="editTeacherCenter(center)" />
                  </div>
                </div>
                <v-textarea v-if="isTeacherCenterEditing(center)" v-model="center.descripcion" label="Descripción" placeholder="Puesto, etapa o información relevante" variant="outlined" density="comfortable" rows="3" auto-grow hide-details />
                <div v-if="isTeacherCenterEditing(center)" class="teacher-center-logos">
                  <div class="teacher-center-logos-heading"><strong>Logotipos</strong><v-btn v-if="isTeacherCenterEditing(center)" size="small" variant="tonal" color="primary" prepend-icon="mdi-image-plus-outline" @click="openProfileImagePicker(center)">Añadir imágenes</v-btn></div>
                  <div v-if="center.imagenes.length" class="teacher-center-logo-grid">
                    <div v-for="image in center.imagenes" :key="image.id" class="teacher-center-logo">
                      <img :src="image.url" :alt="image.nombre">
                      <v-btn v-if="isTeacherCenterEditing(center)" icon="mdi-close" size="x-small" variant="flat" color="error" aria-label="Eliminar imagen" @click="removeProfileImage(center, image)" />
                    </div>
                  </div>
                  <span v-else class="teacher-center-no-logos">Todavía no hay imágenes.</span>
                </div>
              </v-card-text>
            </v-card>
          </div>
          <LocalStudentDataTransfer />
          </template>
          <TeacherSolutionStyle v-else-if="teacherProfileTab === 'style'" :model-value="teacherProfile.estiloSoluciones" :full-guide="teacherProfile.estiloCompleto" :nodes="mathConceptNodes" :exercises="exercises" :has-more-exercises="hasMoreExercises" :loading-exercises="isLoadingMoreExercises" :saving="isSavingTeacherProfile" @save="saveTeacherSolutionStyle" @load-more="loadNextDocumentExerciseBatch" />
          <section v-else class="teacher-models-panel">
            <header class="teacher-models-heading">
              <div>
                <strong>Modelos disponibles</strong>
                <p>El identificador debe coincidir exactamente con el publicado por OpenRouter, por ejemplo <code>google/gemini-3.8-flash</code>.</p>
              </div>
              <v-tooltip text="Guardar modelos" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-save-outline" variant="text" aria-label="Guardar modelos" :disabled="!teacherModelsValid" :loading="isSavingTeacherProfile" @click="saveTeacherAiModels" /></template></v-tooltip>
            </header>
            <div v-if="teacherProfile.modelos?.length" class="teacher-models-list">
              <v-card v-for="(model, index) in teacherProfile.modelos" :key="model.id" variant="outlined" class="teacher-model-card">
                <v-tooltip :text="teacherProfile.modeloPorDefecto === model.openRouterId ? 'Modelo predeterminado' : 'Usar como modelo predeterminado'" location="top">
                  <template #activator="{ props }">
                    <button
                      v-bind="props"
                      type="button"
                      class="teacher-model-order"
                      :class="{ 'teacher-model-order-active': teacherProfile.modeloPorDefecto === model.openRouterId }"
                      :aria-label="`${teacherProfile.modeloPorDefecto === model.openRouterId ? 'Modelo predeterminado' : 'Seleccionar como modelo predeterminado'}: ${model.nombre || `modelo ${index + 1}`}`"
                      @click="selectTeacherDefaultModel(model)"
                    >{{ index + 1 }}</button>
                  </template>
                </v-tooltip>
                <v-text-field v-model="model.nombre" label="Nombre visible" placeholder="Gemini 3.8 Flash" variant="outlined" density="compact" hide-details />
                <v-text-field v-model="model.openRouterId" label="Identificador de OpenRouter" placeholder="google/gemini-3.8-flash" variant="outlined" density="compact" hide-details />
                <v-text-field v-model="model.descripcion" label="Comentario" placeholder="Rápido y preciso" variant="outlined" density="compact" hide-details />
                <v-btn icon="mdi-delete-outline" rounded="circle" size="small" variant="text" color="error" aria-label="Eliminar modelo" @click="removeTeacherAiModel(model)" />
              </v-card>
            </div>
            <div v-else class="teacher-profile-empty teacher-models-empty">
              <v-icon icon="mdi-brain" size="44" />
              <strong>No hay modelos configurados</strong>
              <span>Añade al menos un modelo para poder utilizar las funciones de IA.</span>
              <v-btn color="primary" variant="tonal" prepend-icon="mdi-plus" @click="addTeacherAiModel">Añadir modelo</v-btn>
            </div>
          </section>
        </section>
        <section v-else-if="active === 'Ejercicios'" class="exercises-page">
          <template v-if="exerciseView === 'search'">
            <div v-if="exerciseSortMode && hasMoreExercises && !isLoadingExercises" class="exercise-sort-loading" role="status">{{ exerciseSortLoadFailed ? 'No se ha podido completar la carga para ordenar todos los ejercicios.' : 'Cargando ejercicios para completar la ordenación…' }}</div>
            <div v-if="isLoadingExercises" class="exercise-grid-empty"><v-progress-circular indeterminate color="primary" /><span>Cargando ejercicios…</span></div>
            <MasonryGrid v-else-if="visibleFilteredExercises.length" :items="visibleFilteredExercises" :item-key="(exercise) => exercise.id" class="exercise-results-grid">
              <template #default="{ item: exercise }">
                <v-card class="exercise-result-card" elevation="0">
                  <header class="exercise-result-header">
                    <div class="exercise-result-toolbar">
                      <span class="exercise-result-subject" :title="exerciseSubjectLabel(exercise)">{{ exerciseSubjectLabel(exercise) }}</span>
                      <span class="exercise-result-toolbar-spacer" />
                      <v-tooltip :text="searchExercisePublished(exercise) ? 'Retirar esta versión del entrenamiento' : 'Publicar esta versión para alumnos'" location="top">
                        <template #activator="{ props }"><v-btn v-bind="props" :icon="searchExercisePublished(exercise) ? 'mdi-eye-outline' : 'mdi-eye-off-outline'" size="x-small" variant="text" :color="searchExercisePublished(exercise) ? 'primary' : undefined" :loading="Boolean(trainingPublicationBusy[exercise.id])" :disabled="Boolean(trainingPublicationBusy[exercise.id])" :aria-label="searchExercisePublished(exercise) ? 'Retirar esta versión del entrenamiento' : 'Publicar esta versión para alumnos'" :aria-pressed="searchExercisePublished(exercise)" class="exercise-training-publication" @click.stop="toggleStudentTrainingPublication(exercise)" /></template>
                      </v-tooltip>
                    </div>
                    <ExerciseVariantSelector
                      :model-value="searchExerciseVersionIndex(exercise)"
                      :variations="exercise.variaciones || []"
                      :readiness="searchExerciseVersionReadiness(exercise)"
                      :publication-root="exercise.studentTrainingPublished === true"
                      show-publication
                      compact
                      @update:model-value="setSearchExerciseVersion(exercise, $event)"
                    />
                  </header>
                  <div class="exercise-result-pdf">
                    <div
                      v-if="searchExerciseThumbnail(exercise)"
                      class="exercise-result-thumbnail-frame"
                      :style="searchExerciseThumbnailStyle(exercise)"
                    >
                      <img
                        :src="searchExerciseThumbnail(exercise)"
                        :alt="`Enunciado del ejercicio ${exercise.id}`"
                        :width="searchExerciseThumbnailMetadata(exercise)?.width || undefined"
                        :height="searchExerciseThumbnailMetadata(exercise)?.height || undefined"
                        class="exercise-result-thumbnail"
                        loading="lazy"
                        decoding="async"
                        @load="revealSearchExerciseThumbnail"
                      >
                    </div>
                    <ExercisePdfPreview
                      v-else-if="searchExercisePdf(exercise)"
                      :src="searchExercisePdf(exercise)"
                      :aspect-ratio="searchExercisePdfAspectRatio(exercise)"
                      :title="`Enunciado de la versión ${searchExerciseVersionIndex(exercise)} del ejercicio ${exercise.id}`"
                      thumbnail
                      :generate-thumbnail="searchExerciseVersionIndex(exercise) === 0"
                      @page-metrics="searchExerciseVersionIndex(exercise) === 0 && rememberExercisePdfMetrics(exercise, $event)"
                      @thumbnail-ready="persistExerciseThumbnail(exercise, $event)"
                    />
                    <div v-else class="exercise-result-no-pdf"><v-icon icon="mdi-file-pdf-box" size="38" /><span>PDF pendiente</span></div>
                    <v-tooltip text="Editar ejercicio" location="top">
                      <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-pencil-outline" size="x-small" color="primary" variant="flat" elevation="0" class="exercise-card-edit" aria-label="Editar ejercicio" @click="editExercise(exercise)" /></template>
                    </v-tooltip>
                  </div>
                  <footer class="exercise-result-concepts" :title="exerciseConceptLabel(exercise)">
                    <span v-html="exerciseConceptRichLabel(exercise)" />
                    <v-icon v-if="exercise.curriculum.competencial" icon="mdi-lightbulb-on-outline" size="14" class="exercise-result-competency" title="Ejercicio competencial" />
                  </footer>
                  <footer class="exercise-result-authors">
                    <span :title="`Autor del enunciado: ${searchExerciseAuthors(exercise).statement}`"><strong>Enunciado</strong> · {{ searchExerciseAuthors(exercise).statement }}</span>
                    <span class="exercise-result-toolbar-spacer" />
                    <span :title="`Autor de la solución: ${searchExerciseAuthors(exercise).solution}`"><strong>Solución</strong> · {{ searchExerciseAuthors(exercise).solution }}</span>
                  </footer>
                </v-card>
              </template>
            </MasonryGrid>
            <div v-else class="exercise-grid-empty">
              <v-progress-circular v-if="hasMoreExercises" indeterminate color="primary" size="30" width="3" />
              <v-icon v-else icon="mdi-file-search-outline" size="42" />
              <span>{{ hasMoreExercises ? 'Buscando ejercicios coincidentes…' : 'No hay ejercicios que coincidan con los filtros.' }}</span>
            </div>
            <div v-if="!isLoadingExercises && hasMoreExerciseResults" class="exercise-load-sentinel" aria-live="polite">
              <template v-if="isLoadingMoreExercises">
                <v-progress-circular indeterminate color="primary" size="22" width="2" />
                <span>Cargando más ejercicios…</span>
              </template>
              <span v-else>Desplázate para ver más ejercicios</span>
            </div>
          </template>

          <template v-else>
            <div class="exercise-edit-workspace">
              <section class="exercise-editor-pane" aria-label="Contenido del ejercicio">
                <div class="exercise-editor-toolbar">
                  <v-tabs :model-value="exerciseEditorTab" density="compact" @update:model-value="selectExerciseEditorTab">
                    <v-tab value="code">Código</v-tab>
                    <v-tab value="contents">Contenidos</v-tab>
                    <v-tab value="grading">Criterios de calificación</v-tab>
                    <v-tab value="files">Indicaciones</v-tab>
                  </v-tabs>
                  <v-spacer />
                  <span v-if="exerciseEditorTab === 'contents'" class="exercise-content-toolbar-label">{{ selectedContentTargetLabel() }}</span>
                  <span v-if="exerciseEditorTab === 'grading'" class="exercise-content-toolbar-label">{{ selectedGradingTargetLabel() }}</span>
                  <v-btn v-if="exerciseEditorTab === 'code'" icon="mdi-magnify" size="x-small" variant="text" color="primary" title="Buscar (Ctrl/Cmd + F)" aria-label="Buscar en el código LaTeX" @click="searchLatexEditor(latexCodeEditor)" />
                  <v-tooltip v-if="exerciseEditorTab === 'code'" text="Mejorar sangría sin cambiar saltos de línea (Alt + Mayús + F)" location="bottom">
                    <template #activator="{ props }">
                      <v-btn
                        v-bind="props"
                        icon="mdi-format-indent-increase"
                        size="x-small"
                        rounded="circle"
                        variant="text"
                        color="primary"
                        class="exercise-code-format exercise-segment-icon"
                        aria-label="Formatear código LaTeX"
                        @click="formatExerciseLatex"
                      />
                    </template>
                  </v-tooltip>
                </div>
                <div v-show="exerciseEditorTab === 'code'" class="exercise-code-workspace">
                  <div ref="latexEditorHost" class="latex-editor-shell exercise-editor-shell" />
                  <LatexErrorList v-if="compilerError" :diagnostics="exerciseDiagnostics" :log="compilerError" :stale="exerciseDiagnosticsStale" @locate="locateExerciseError" />
                </div>
                <div v-show="exerciseEditorTab === 'contents'" class="exercise-editor-curriculum">
                  <ExerciseCurriculumPicker
                    v-model="exerciseContentModel"
                    :nodes="mathConceptNodes"
                    :subject-selections="mathConceptSubjectSelections"
                    :exercise-counts="editorExerciseCountByConcept"
                  />
                </div>
                <div v-show="exerciseEditorTab === 'grading'" class="exercise-editor-competencies">
                  <ExerciseGradingEditor
                    :model-value="activeExerciseStructure"
                    :target="exerciseGradingTarget"
                    :curriculum="{ ...exerciseEditor.curriculum, ...(exerciseAiCurriculum() || {}) }"
                    :subjects="mathSubjects"
                    v-model:ai-model="selectedAiModel"
                    :ai-model-options="aiModelOptions"
                    :latex="activeExerciseCode"
                    @update:model-value="updateExerciseGrading"
                    @update:target="exerciseGradingTarget = $event"
                  />
                </div>
                <div v-show="exerciseEditorTab === 'files'" class="exercise-editor-files" :class="{ 'exercise-editor-files-dragging': exerciseFilesDragging }" @dragenter="exerciseFilesDragOver" @dragover="exerciseFilesDragOver" @dragleave="exerciseFilesDragLeave" @drop="exerciseFilesDrop">
                  <input ref="exerciseAttachmentInput" type="file" accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf" multiple hidden @change="uploadExerciseFiles" />
                  <div class="exercise-files-actions">
                    <div>
                      <strong>Indicaciones para la IA</strong>
                      <span>Describe el ejercicio y añade archivos de referencia si lo necesitas. Si solo adjuntas archivos, se transcribirán.</span>
                    </div>
                    <div class="exercise-files-action-buttons">
                      <v-btn color="primary" variant="tonal" prepend-icon="mdi-auto-fix" :disabled="!exerciseSourceInstructions.trim() && !activeExerciseFiles.length && !exerciseStyleConceptIds().length" @click="exerciseSourceDialog = true">Generar</v-btn>
                      <v-btn color="primary" variant="tonal" prepend-icon="mdi-paperclip-plus" :loading="isUploadingExerciseFiles" @click="openExerciseFilePicker">Añadir archivos</v-btn>
                    </div>
                  </div>
                  <v-textarea v-model="exerciseSourceInstructions" class="mb-4" label="¿Qué ejercicio quieres generar?" placeholder="Describe el ejercicio y menciona los archivos de referencia si los necesitas." rows="5" auto-grow maxlength="3000" variant="outlined" hint="También se tendrán en cuenta los contenidos seleccionados en el ejercicio." persistent-hint :disabled="isGeneratingExerciseFromFiles" />
                  <div v-if="activeExerciseFiles.length" class="exercise-files-list">
                    <v-card v-for="file in activeExerciseFiles" :key="file.path" variant="outlined" class="exercise-file-card">
                      <v-icon :icon="file.type.startsWith('image/') ? 'mdi-file-image-outline' : 'mdi-file-outline'" color="primary" size="28" />
                      <div class="exercise-file-info">
                        <strong :title="file.originalName">{{ file.nombre }}</strong>
                        <span>{{ file.originalName }} · {{ formatFileSize(file.size) }}</span>
                        <code>\includegraphics&#123;{{ file.latexName }}&#125;</code>
                      </div>
                      <v-btn :href="file.url" target="_blank" icon="mdi-open-in-new" size="small" variant="text" aria-label="Abrir archivo" />
                      <v-btn icon="mdi-delete-outline" size="small" variant="text" color="error" aria-label="Eliminar archivo" @click="removeExerciseFile(file)" />
                    </v-card>
                  </div>
                  <div v-else class="exercise-files-empty">
                    <v-icon icon="mdi-image-multiple-outline" size="46" color="primary" />
                    <p>Este ejercicio todavía no tiene archivos asociados.</p>
                  </div>
                </div>
              </section>
              <section class="exercise-preview-pane" aria-label="PDF compilado del ejercicio">
                <div class="exercise-structured-preview">
                  <article class="exercise-preview-block exercise-preview-main-block">
                    <div class="exercise-segment-bars exercise-main-bars">
                      <div class="exercise-preview-toolbar exercise-segment-actions">
                        <v-tabs v-model="exercisePreviewTab" density="compact">
                          <v-tab value="statement">Enunciado</v-tab>
                          <v-tab value="solution" :disabled="!hasExerciseSolutions(activeExerciseCode)">Resuelto</v-tab>
                        </v-tabs>
                        <v-spacer />
                        <div class="exercise-preview-variation-actions">
                        <v-tooltip :text="activeExerciseHasSections ? 'Seleccionar contenidos del ejercicio completo' : 'Seleccionar contenidos'" location="bottom">
                          <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-chart-donut-variant" size="x-small" variant="tonal" color="primary" rounded="circle" class="exercise-segment-icon" :aria-label="activeExerciseHasSections ? 'Seleccionar contenidos del ejercicio completo' : 'Seleccionar contenidos'" @click="selectExercisePartContents(activeExerciseHasSections ? 'global' : 'exercise')" /></template>
                        </v-tooltip>
                        <v-tooltip :text="activeExerciseHasSections ? 'Definir criterios de calificación por apartados' : 'Definir criterios de calificación'" location="bottom">
                          <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-format-list-checks" size="x-small" variant="tonal" color="primary" rounded="circle" class="exercise-segment-icon" :aria-label="activeExerciseHasSections ? 'Definir criterios de calificación por apartados' : 'Definir criterios de calificación'" @click="selectExercisePartGrading()" /></template>
                        </v-tooltip>
                        <v-tooltip v-if="selectedExerciseVersion === 0" text="Generar todas las soluciones" location="bottom">
                          <template #activator="{ props }">
                            <v-btn v-bind="props" icon="mdi-auto-fix" size="x-small" variant="tonal" color="primary" rounded="circle" class="exercise-segment-icon" aria-label="Generar todas las soluciones" :disabled="hasExerciseSolutions(activeExerciseCode)" :loading="isGeneratingSolution" @click="openSolutionInstructions()" />
                          </template>
                        </v-tooltip>
                        <v-tooltip v-if="selectedExerciseVersion === 0 && hasExerciseSolutions(activeExerciseCode)" text="Eliminar todas las soluciones" location="bottom">
                          <template #activator="{ props }">
                            <v-btn v-bind="props" icon="mdi-eraser" size="x-small" variant="tonal" color="error" rounded="circle" class="exercise-segment-icon" aria-label="Eliminar todas las soluciones" :disabled="isGeneratingSolution" :loading="isDeletingSolution" @click="deleteOriginalExerciseSolution" />
                          </template>
                        </v-tooltip>
                        <v-tooltip v-if="selectedExerciseVersion > 0" text="Generar o regenerar la imagen de esta variante" location="bottom">
                          <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-image-refresh-outline" size="x-small" variant="tonal" color="primary" rounded="circle" class="exercise-segment-icon" aria-label="Regenerar imagen de la variante" :disabled="isGeneratingVariation || isSavingExercise || isCompiling || exerciseVisuals.busy" @click="exerciseVisuals.openRegeneration" /></template>
                        </v-tooltip>
                        <v-tooltip v-if="selectedExerciseVersion > 0" text="Eliminar variante" location="bottom">
                          <template #activator="{ props }">
                            <v-btn v-bind="props" icon="mdi-delete-outline" size="x-small" variant="tonal" color="error" rounded="circle" class="exercise-segment-icon" aria-label="Eliminar variante" :disabled="isGeneratingSolution" @click="deleteSelectedVariation" />
                          </template>
                        </v-tooltip>
                        <v-tooltip text="Compilar todas las vistas previas" location="bottom">
                          <template #activator="{ props }">
                            <v-btn v-bind="props" icon="mdi-refresh" size="x-small" rounded="circle" variant="text" color="primary" class="exercise-preview-compile exercise-segment-icon" aria-label="Compilar todas las vistas previas" :disabled="!activeExerciseCode.trim()" :loading="isCompiling" @click="refreshLatexRender" />
                          </template>
                        </v-tooltip>
                        <span v-if="exerciseCompilationStatus !== 'ready'" class="exercise-compilation-status" role="status">{{ exerciseCompilationLabel }}</span>
                        </div>
                      </div>
                      <div class="exercise-segment-metrics">
                        <strong class="exercise-segment-metrics-title">{{ activeExerciseHasSections ? 'Total' : 'Ejercicio' }}</strong>
                        <div class="exercise-metrics" :class="{ 'exercise-metrics-readonly': activeExerciseHasSections }">
                          <template v-if="activeExerciseHasSections">
                            <span><strong>{{ activeExerciseStructure.puntuacion }}</strong> pt</span>
                            <span><strong>{{ activeExerciseStructure.tiempo }}</strong> min</span>
                          </template>
                          <template v-else>
                            <label>Puntos<input :value="activeExerciseStructure.puntuacion" type="number" min="0" step="0.25" @change="updateExerciseMetric('puntuacion', $event.target.value)" /></label>
                            <label>Minutos<input :value="activeExerciseStructure.tiempo" type="number" min="0" step="1" @change="updateExerciseMetric('tiempo', $event.target.value)" /></label>
                          </template>
                        </div>
                        <v-spacer />
                        <v-btn-toggle
                          v-if="activeExerciseHasSections"
                          :model-value="exercisePreviewMode"
                          mandatory
                          density="compact"
                          class="exercise-preview-mode-toggle"
                          aria-label="Modo de visualización del ejercicio"
                          @update:model-value="setExercisePreviewMode"
                        >
                          <v-btn value="complete">Completo</v-btn>
                          <v-btn value="segmented">Segmentado</v-btn>
                        </v-btn-toggle>
                      </div>
                    </div>
                    <div v-show="segmentedExercisePreview" class="exercise-preview-document exercise-preview-part-document">
                      <ExercisePdfPreview
                        v-if="mainPartPdfUrl(exercisePreviewTab === 'solution') || mainPartPdfUrl(false)"
                        :src="mainPartPdfUrl(exercisePreviewTab === 'solution') || mainPartPdfUrl(false)"
                        :title="exercisePreviewTab === 'statement' ? 'Enunciado común' : 'Enunciado común resuelto'"
                        crop-bottom
                      />
                      <div v-else class="exercise-preview-empty compact">
                        <v-icon icon="mdi-file-pdf-box" size="38" color="primary" />
                        <p>Todavía no se ha compilado esta parte.</p>
                      </div>
                    </div>
                    <div v-show="!segmentedExercisePreview" class="exercise-preview-document exercise-preview-complete-document">
                      <ExercisePdfPreview
                        v-if="activeCompletePdfUrl"
                        :src="activeCompletePdfUrl"
                        :title="exercisePreviewTab === 'statement' ? 'Ejercicio completo' : 'Ejercicio completo resuelto'"
                        crop-bottom
                      />
                      <div v-else class="exercise-preview-empty compact">
                        <v-icon icon="mdi-file-pdf-box" size="38" color="primary" />
                        <p>Todavía no se ha compilado el ejercicio completo.</p>
                      </div>
                    </div>
                  </article>

                  <article v-for="(apartado, apartadoIndex) in activeExerciseStructure.apartados" v-show="segmentedExercisePreview" :key="apartado.id || apartadoIndex" class="exercise-preview-block" :class="{ 'exercise-preview-block-content-active': (exerciseContentTarget === apartadoIndex && exerciseEditorTab === 'contents') || (exerciseGradingTarget === apartadoIndex && exerciseEditorTab === 'grading') }">
                    <div class="exercise-part-toolbar exercise-segment-actions">
                      <strong class="exercise-part-label">{{ String.fromCharCode(97 + apartadoIndex) }}</strong>
                      <v-spacer />
                      <v-tooltip text="Seleccionar contenidos del apartado" location="bottom">
                        <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-chart-donut-variant" size="x-small" rounded="circle" class="exercise-segment-icon" :variant="exerciseContentTarget === apartadoIndex && exerciseEditorTab === 'contents' ? 'flat' : 'tonal'" color="primary" :aria-label="`Seleccionar contenidos del apartado ${String.fromCharCode(97 + apartadoIndex)}`" @click="selectExercisePartContents(apartadoIndex)" /></template>
                      </v-tooltip>
                      <v-tooltip text="Definir criterios de calificación del apartado" location="bottom">
                        <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-format-list-checks" size="x-small" rounded="circle" class="exercise-segment-icon" :variant="exerciseGradingTarget === apartadoIndex && exerciseEditorTab === 'grading' ? 'flat' : 'tonal'" color="primary" :aria-label="`Definir criterios de calificación del apartado ${String.fromCharCode(97 + apartadoIndex)}`" @click="selectExercisePartGrading(apartadoIndex)" /></template>
                      </v-tooltip>
                      <v-tooltip v-if="!apartado.solucion" text="Generar solución de este apartado" location="bottom">
                        <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-auto-fix" size="x-small" rounded="circle" class="exercise-segment-icon" variant="tonal" color="primary" :loading="isGeneratingPartSolution === apartadoIndex" :disabled="isGeneratingPartSolution !== null" :aria-label="`Generar solución del apartado ${String.fromCharCode(97 + apartadoIndex)}`" @click="openSolutionInstructions(apartadoIndex)" /></template>
                      </v-tooltip>
                      <v-tooltip v-else text="Eliminar solución de este apartado" location="bottom">
                        <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-eraser" size="x-small" rounded="circle" class="exercise-segment-icon" variant="tonal" color="error" :aria-label="`Eliminar solución del apartado ${String.fromCharCode(97 + apartadoIndex)}`" @click="deleteExercisePartSolution(apartadoIndex)" /></template>
                      </v-tooltip>
                    </div>
                    <div class="exercise-part-metrics exercise-segment-metrics">
                      <label>Puntos<input :value="apartado.puntuacion" type="number" min="0" step="0.25" @change="updateExerciseMetric('puntuacion', $event.target.value, apartadoIndex)" /></label>
                      <label>Minutos<input :value="apartado.tiempo" type="number" min="0" step="1" @change="updateExerciseMetric('tiempo', $event.target.value, apartadoIndex)" /></label>
                    </div>
                    <div class="exercise-preview-document exercise-preview-part-document">
                      <ExercisePdfPreview
                        v-if="partPdfUrl(apartado, exercisePreviewTab === 'solution') || partPdfUrl(apartado, false)"
                        :src="partPdfUrl(apartado, exercisePreviewTab === 'solution') || partPdfUrl(apartado, false)"
                        :title="`Apartado ${String.fromCharCode(97 + apartadoIndex)}`"
                        crop-bottom
                      />
                      <div v-else class="exercise-preview-empty compact"><v-icon icon="mdi-file-pdf-box" size="34" color="primary" /><p>PDF pendiente</p></div>
                    </div>
                  </article>
                </div>
                <footer class="exercise-preview-footer" :title="exerciseEditorCurriculumLabel">
                  <v-icon icon="mdi-chart-donut-variant" size="15" />
                  <span>{{ exerciseEditorCurriculumLabel }}</span>
                  <v-icon v-if="exerciseEditor.curriculum.competencial" icon="mdi-lightbulb-on-outline" size="15" class="exercise-preview-competency" title="Ejercicio competencial" />
                </footer>
              </section>
            </div>
          </template>
        </section>

        <section v-else-if="active === 'Documentos' && documentsTab === 'documents'" class="documents-page">
          <DocumentCreator
            ref="documentCreatorRef"
            :templates="documentCreatorTemplates"
            :exercises="exercises"
            :concept-nodes="mathConceptNodes"
            :subject-selections="mathConceptSubjectSelections"
            :exercise-counts="activeMathExerciseCountByConcept"
            :teacher-profile="teacherProfile"
            :groups="groups"
            :compiler-base-url="compilerBaseUrl"
            :library-query="documentSearchQuery"
            :has-more-exercises="hasMoreExercises"
            :loading-more-exercises="isLoadingMoreExercises"
            :publication-busy="trainingPublicationBusy"
            :ensure-exercises="ensureDocumentExercises"
            v-model:ai-model="selectedAiModel"
            :ai-model-options="aiModelOptions"
            @busy-change="isCompilingDocument = $event"
            @state-change="documentWorkflow = $event"
            @assessment-saved="applyDocumentAssessmentToLoadedGroups"
            @load-more-exercises="loadNextDocumentExerciseBatch"
            @toggle-publication="toggleStudentTrainingPublication"
          />
        </section>

        <section v-else-if="active === 'Documentos' && documentsTab === 'templates'" class="templates-page">
          <input ref="templateFileInput" type="file" accept=".tex,text/x-tex,text/plain" hidden @change="importTemplateFile">
          <div class="templates-workspace">
            <aside class="template-list-pane" aria-label="Plantillas disponibles">
              <v-list v-if="!isLoadingTemplates && visibleTemplates.length" nav density="comfortable" class="templates-list">
                <v-list-item v-for="template in visibleTemplates" :key="template.id" :active="selectedTemplateId === template.id" color="primary" @click="selectTemplate(template)">
                  <v-list-item-title>{{ template.nombre }}</v-list-item-title>
                  <v-list-item-subtitle>{{ template.descripcion || 'Sin descripción' }}</v-list-item-subtitle>
                </v-list-item>
              </v-list>
              <div v-else class="template-list-empty">
                <v-progress-circular v-if="isLoadingTemplates" indeterminate color="primary" size="28" width="3" />
                <span>{{ isLoadingTemplates ? 'Cargando plantillas…' : 'Aún no hay plantillas.' }}</span>
              </div>
            </aside>
            <section class="template-editor-pane" aria-label="Editor de plantilla">
              <template v-if="isEditingTemplate">
                <div class="template-editor-fields">
                  <v-text-field v-model="templateEditor.nombre" label="Nombre" density="compact" variant="outlined" hide-details />
                  <v-textarea v-model="templateEditor.descripcion" label="Descripción" rows="2" max-rows="4" auto-grow density="compact" variant="outlined" hide-details />
                </div>
                <v-alert density="compact" variant="tonal" color="primary" icon="mdi-form-textbox" class="template-metadata-help">
                  Marca los argumentos del encabezado con comentarios como <code>%% grupo %%</code>, <code>%% asignatura %%</code>, <code>%% título %%</code> o <code>%% fecha %%</code>. Si una línea contiene varios argumentos, enuméralos en el mismo orden, por ejemplo <code>%% grupo, título, fecha %%</code>.
                  Los entornos y comandos opcionales del ejercicio solo se insertarán cuando estén definidos por la propia plantilla.
                </v-alert>
                <div class="template-code-workspace">
                  <div class="template-code-actions">
                    <v-btn prepend-icon="mdi-magnify" size="small" variant="text" @click="searchLatexEditor(templateCodeEditor)">Buscar</v-btn>
                    <v-btn prepend-icon="mdi-format-indent-increase" size="small" variant="text" title="Mejorar sangría sin cambiar saltos de línea" @click="formatLatexEditor(templateCodeEditor)">Formatear</v-btn>
                  </div>
                  <div ref="templateEditorHost" class="latex-editor-shell template-code-editor" />
                </div>
              </template>
              <div v-else class="template-editor-empty"><v-icon icon="mdi-content-duplicate" size="42" color="primary" /><p>Selecciona una plantilla o crea una nueva desde la toolbar.</p></div>
            </section>
          </div>
        </section>

        <section v-else-if="active === 'Grupo'" class="gradebook-page">
          <StudentDetail
            v-if="selectedCareerGroup && selectedStudentDetail"
            :student="selectedStudentDetail"
            :group="selectedCareerGroup"
            :configuration-mode="studentDetailConfigurationMode"
          />
          <GroupProgramming
            v-else-if="selectedCareerGroup && groupView === 'programming'"
            ref="programmingRef"
            :key="selectedCareerGroup.id"
            :group="selectedCareerGroup"
            :calendar="schoolCalendar"
            :teacher-id="currentTeacherId || ''"
            :templates="preambleOptions"
            :compiler-base-url="compilerBaseUrl"
            @new-document="createProgrammingDocument"
            @assessment-added="addProgrammingAssessmentToLoadedGroup"
            @assessment-removed="removeProgrammingAssessmentFromLoadedGroup"
          />
          <Gradebook
            v-else-if="selectedCareerGroup && groupView === 'evaluation'"
            ref="gradebookRef"
            :key="selectedCareerGroup.id"
            :group="selectedCareerGroup"
            :calendar="schoolCalendar"
            :existing-student-ids="existingStudentIds"
            :teacher-id="currentTeacherId || ''"
            :configuration-mode="gradebookConfigurationMode"
            @dirty-change="gradebookDirty = $event"
            @validity-change="gradebookValid = $event"
            @autosave-request="autosaveGradebook"
            @student-selected="openStudentDetail"
          />
          <StudentEvaluations
            v-else-if="selectedCareerGroup && groupView === 'evaluations'"
            :key="selectedCareerGroup.id"
            :group="selectedCareerGroup"
            :teacher-profile="teacherProfile"
            :teacher-name="isAdministrator ? 'Carlos Sánchez Catalá' : currentUserName"
          />
          <Classroom
            v-else-if="selectedCareerGroup"
            ref="gradebookRef"
            :key="selectedCareerGroup.id"
            :group="selectedCareerGroup"
            :date="classroomDate"
            :calendar="schoolCalendar"
            :existing-student-ids="existingStudentIds"
            :teacher-id="currentTeacherId || ''"
            :configuration-mode="gradebookConfigurationMode"
            @dirty-change="gradebookDirty = $event"
            @validity-change="gradebookValid = $event"
            @autosave-request="autosaveGradebook"
            @student-selected="openStudentDetail"
          />
          <div v-else class="gradebook-empty">Selecciona un grupo en el panel izquierdo.</div>
        </section>


      </div>
    </v-main>

    <v-dialog v-model="calendarDialog" max-width="1600" width="96vw" height="94dvh" aria-label="Calendario">
      <v-card class="calendar-dialog-card">
        <header class="calendar-dialog-toolbar">
          <v-tooltip :text="calendarMode === 'week' ? 'Configurar horario semanal' : calendarMode === 'year' ? 'Configurar calendario escolar' : 'Configuración disponible en la vista semanal y de curso'" location="bottom">
            <template #activator="{ props }"><v-btn v-bind="props" icon="mdi-cog-outline" variant="text" :disabled="calendarMode === 'month'" :color="(scheduleConfigMode || courseCalendarConfigMode) ? 'primary' : undefined" :aria-label="calendarMode === 'year' ? 'Configurar calendario escolar' : 'Configurar horario semanal'" @click="toggleCalendarConfiguration" /></template>
          </v-tooltip>
          <v-btn icon="mdi-chevron-left" variant="text" aria-label="Periodo anterior" @click="changeMonth(-1)" />
          <div class="calendar-toolbar-title">{{ calendarTitle }}</div>
          <v-btn icon="mdi-chevron-right" variant="text" aria-label="Periodo siguiente" @click="changeMonth(1)" />
          <v-spacer />
          <v-btn-toggle :model-value="calendarMode" mandatory density="compact" class="calendar-toolbar-modes" aria-label="Modo de calendario" @update:model-value="setCalendarMode">
            <v-btn value="week">Semana</v-btn><v-btn value="month">Mes</v-btn><v-btn value="year">Curso</v-btn>
          </v-btn-toggle>
          <v-spacer />
          <v-tooltip :text="calendarPushEnabled ? 'Notificaciones activadas en este dispositivo' : 'Notificaciones del calendario'" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-bell-outline" variant="text" :color="calendarPushEnabled ? 'success' : undefined" :aria-label="calendarPushEnabled ? 'Notificaciones activadas en este dispositivo' : 'Notificaciones del calendario'" @click="calendarPushDialog = true" /></template></v-tooltip>
          <v-btn icon="mdi-close" variant="text" aria-label="Cerrar calendario" @click="calendarDialog = false" />
        </header>
        <div class="calendar-event-legend" aria-label="Tipos de eventos">
          <span v-for="type in calendarEventTypes" :key="type.value" class="calendar-event-legend-item" :class="calendarEventClass(type.value)"><span class="calendar-event-legend-dot" aria-hidden="true" />{{ type.title }}</span>
        </div>
        <v-alert v-if="calendarEventsError && !calendarEventDialog" type="error" density="compact">{{ calendarEventsError }}</v-alert>
        <section class="calendar-workspace" aria-label="Calendario">
          <div v-if="calendarMode === 'month'" class="calendar-grid" :style="{ '--calendar-weeks': calendarDays.length / 7 }">
            <div v-for="day in ['L', 'M', 'X', 'J', 'V', 'S', 'D']" :key="day" class="calendar-weekday">{{ day }}</div>
            <div v-for="(day, index) in calendarDays" :key="index" class="calendar-day" :class="{ 'calendar-day-empty': !day, 'calendar-day-today': isToday(day), 'calendar-weekend': index % 7 >= 5 }" :style="day ? { backgroundColor: displayedSchoolCalendarEntry(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))?.color } : undefined">
              <span class="calendar-day-number">{{ day }}</span>
              <span v-if="day && schoolCalendarEntryForDate(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))" class="calendar-day-event">{{ courseCalendarEntryTitle(schoolCalendarEntryForDate(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))) }}</span>
              <span v-if="day && displayedSchoolCalendarEntry(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))?.mensaje" class="calendar-day-message">{{ displayedSchoolCalendarEntry(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day)).mensaje }}</span>
              <span v-if="day && displayedSchoolCalendarEntry(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))?.lectivo === false" class="calendar-day-status">No lectivo</span>
              <span v-if="day && displayedSchoolCalendarEntry(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))?.cursos?.length" class="calendar-day-courses">{{ calendarTypeCourses(displayedSchoolCalendarEntry(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))) }}</span>
              <div v-if="day" class="calendar-day-events"><button v-for="event in eventsOnDate(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day))" :key="event.id" type="button" :class="['calendar-event-chip', calendarEventClass(event.type)]" :title="calendarEventLabel(event)" @click.stop="openCalendarEvent(new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day), { start: event.time }, event)">{{ event.time }} {{ calendarEventLabel(event) }}</button></div>
            </div>
          </div>
          <div v-else-if="calendarMode === 'week'" class="week-calendar" :class="{ 'schedule-configuring': scheduleConfigMode }">
            <div class="week-header">
              <div />
              <div v-for="date in weekDays" :key="date.toISOString()" class="week-day" :class="{ 'week-day-today': isTodayDate(date) }">
                <span>{{ new Intl.DateTimeFormat('es-ES', { weekday: 'short' }).format(date) }}</span>
                <strong v-if="!scheduleConfigMode" class="week-day-number">{{ date.getDate() }}</strong>
                <span v-if="displayedSchoolCalendarEntry(date)" class="week-day-calendar-note">
                  <small v-if="schoolCalendarEntryForDate(date)">{{ courseCalendarEntryTitle(schoolCalendarEntryForDate(date)) }}</small>
                  <small v-if="displayedSchoolCalendarEntry(date).mensaje">{{ displayedSchoolCalendarEntry(date).mensaje }}</small>
                  <small>{{ displayedSchoolCalendarEntry(date).lectivo === false ? 'No lectivo' : 'Lectivo' }}</small>
                  <small v-if="displayedSchoolCalendarEntry(date).cursos?.length">{{ calendarTypeCourses(displayedSchoolCalendarEntry(date)) }}</small>
                </span>
                <button v-for="event in eventsOnDate(date).filter(item => item.automatic && !item.time)" :key="event.id" type="button" class="calendar-unscheduled" @click.stop="openCalendarEvent(date, { start: '' }, event)">{{ event.title }} · {{ event.group }} (sin horario)</button>
                <button v-for="event in eventsOnDate(date).filter(item => item.time && !scheduleModules.some(module => item.time >= module.start && item.time < module.end))" :key="event.id" type="button" :class="['calendar-event-chip', calendarEventClass(event.type)]" @click.stop="openCalendarEvent(date, { start: event.time }, event)">{{ event.time }} {{ calendarEventLabel(event) }}</button>
              </div>
            </div>
            <div v-for="(module, moduleIndex) in scheduleModules" :key="`${moduleIndex}-${module.start}-${module.end}`" class="schedule-row" :class="{ 'schedule-break': module.break }" :style="{ '--duration': module.minutes }">
              <div class="schedule-time">
                <template v-if="scheduleConfigMode">
                  <span class="schedule-time-editor schedule-start">
                    <button
                      v-if="moduleIndex > 0"
                      type="button"
                      class="schedule-time-remove"
                      title="Unir los tramos contiguos"
                      aria-label="Eliminar esta división horaria"
                      :disabled="isSavingSchedule"
                      @click.stop="removeScheduleTimePoint(moduleIndex)"
                    ><v-icon icon="mdi-minus" size="11" /></button>
                    <button
                      type="button"
                      class="schedule-time-insert"
                      title="Dividir este tramo"
                      aria-label="Añadir una división dentro de este tramo"
                      :disabled="isSavingSchedule"
                      @click.stop="insertScheduleTimePoint(moduleIndex)"
                    ><v-icon icon="mdi-plus" size="11" /></button>
                    <input
                      type="time"
                      step="300"
                      :value="module.start"
                      :disabled="isSavingSchedule"
                      :aria-label="`Hora ${moduleIndex + 1}: ${module.start}`"
                      @click.stop
                      @change="updateScheduleTimePoint(moduleIndex, $event.target.value, $event.target)"
                    >
                  </span>
                  <span v-if="moduleIndex === scheduleModules.length - 1" class="schedule-time-editor schedule-end">
                    <input
                      type="time"
                      step="300"
                      :value="module.end"
                      :disabled="isSavingSchedule"
                      :aria-label="`Hora final: ${module.end}`"
                      @click.stop
                      @change="updateScheduleTimePoint(moduleIndex + 1, $event.target.value, $event.target)"
                    >
                  </span>
                </template>
                <template v-else>
                  <span class="schedule-start">{{ module.start }}</span>
                  <span v-if="moduleIndex === scheduleModules.length - 1" class="schedule-end">{{ module.end }}</span>
                </template>
              </div>
              <div
                v-for="(date, dayIndex) in weekDays"
                :key="`${module.start}-${date.toISOString()}`"
                class="schedule-cell"
                :class="{
                  'schedule-cell-configurable': scheduleConfigMode,
                  'schedule-cell-filled': scheduleBlock(dayIndex, moduleIndex),
                  'schedule-cell-copy-source': isScheduleCopySource(dayIndex, moduleIndex),
                  'schedule-cell-copy-target': scheduleClipboard && !isScheduleCopySource(dayIndex, moduleIndex),
                }"
                :style="scheduleCellStyle(scheduleBlock(dayIndex, moduleIndex))"
                :aria-label="`${scheduleConfigMode ? 'Configurar horario' : 'Añadir evento'}, ${new Intl.DateTimeFormat('es-ES', { weekday: 'long' }).format(date)}, ${module.start}`"
                role="button"
                tabindex="0"
                @click="handleScheduleCellClick(dayIndex, moduleIndex)"
                @keydown.enter.prevent="handleScheduleCellClick(dayIndex, moduleIndex)"
                @keydown.space.prevent="handleScheduleCellClick(dayIndex, moduleIndex)"
              >
                <span v-if="scheduleBlock(dayIndex, moduleIndex)" class="schedule-block">
                  <span class="schedule-block-top"><strong>{{ scheduleBlock(dayIndex, moduleIndex).course }}</strong><small>{{ scheduleBlock(dayIndex, moduleIndex).classroom }}</small></span>
                  <span
                    v-if="scheduleBlock(dayIndex, moduleIndex).type !== 'nonTeaching' && (scheduleBlock(dayIndex, moduleIndex).tutorType || (scheduleBlock(dayIndex, moduleIndex).subject && scheduleBlock(dayIndex, moduleIndex).subject !== scheduleBlock(dayIndex, moduleIndex).course))"
                    class="schedule-block-subject"
                  >{{ scheduleBlock(dayIndex, moduleIndex).tutorType ? scheduleTutorOptions.find((option) => option.value === scheduleBlock(dayIndex, moduleIndex).tutorType)?.title : scheduleBlock(dayIndex, moduleIndex).subject }}</span>
                </span>
                <div v-if="!scheduleConfigMode && eventsInSlot(date, module).length" class="calendar-slot-events">
                  <template v-for="event in eventsInSlot(date, module)" :key="event.id">
                    <button type="button" :class="['calendar-event-chip', calendarEventClass(event.type)]" :title="[calendarEventLabel(event), event.location, event.notes].filter(Boolean).join(' · ')" @click.stop="openCalendarEvent(date, module, event)" @keydown.stop>{{ event.time }} {{ calendarEventLabel(event) }}</button>
                  </template>
                </div>
                <span v-if="scheduleConfigMode" class="schedule-cell-actions">
                  <button
                    v-if="scheduleBlock(dayIndex, moduleIndex)"
                    type="button"
                    class="schedule-cell-action"
                    :class="{ 'schedule-cell-action-active': isScheduleCopySource(dayIndex, moduleIndex) }"
                    title="Copiar segmento"
                    aria-label="Copiar segmento"
                    @click.stop="copyScheduleBlock(dayIndex, moduleIndex)"
                  ><v-icon icon="mdi-content-copy" size="13" /></button>
                  <button
                    v-if="scheduleBlock(dayIndex, moduleIndex)"
                    type="button"
                    class="schedule-cell-action schedule-cell-action-clear"
                    title="Limpiar segmento"
                    aria-label="Limpiar segmento"
                    :disabled="isSavingSchedule"
                    @click.stop="clearScheduleCell(dayIndex, moduleIndex)"
                  ><v-icon icon="mdi-close" size="14" /></button>
                </span>
                <span v-if="currentTimePosition(date, module)" class="current-time-line" :style="{ top: currentTimePosition(date, module) }" aria-hidden="true"><span class="current-time-label">{{ currentTimeLabel }}</span></span>
              </div>
            </div>
          </div>
          <div v-else class="academic-calendar">
            <section v-for="month in academicMonths" :key="month.toISOString()" class="academic-month">
              <h2>{{ new Intl.DateTimeFormat('es-ES', { month: 'long' }).format(month) }}</h2>
              <div class="academic-weekdays"><span v-for="day in ['L', 'M', 'X', 'J', 'V', 'S', 'D']" :key="day">{{ day }}</span></div>
              <div class="academic-days">
                <v-tooltip
                  v-for="(day, index) in getMonthDays(month)"
                  :key="index"
                  location="top"
                  :disabled="!academicCalendarEntry(month, day) && (!day || !eventsOnDate(new Date(month.getFullYear(), month.getMonth(), day)).length)"
                  content-class="school-calendar-tooltip"
                  :content-props="{ style: courseCalendarTooltipStyle(academicCalendarEntry(month, day)) }"
                >
                  <template #activator="{ props }">
                    <button v-bind="props" type="button" class="academic-day" :class="{ 'academic-empty': !day, 'academic-weekend': index % 7 >= 5, 'academic-today': day && month.getMonth() === new Date().getMonth() && month.getFullYear() === new Date().getFullYear() && day === new Date().getDate(), 'academic-day-configurable': courseCalendarConfigMode }" :style="academicCalendarDayStyle(month, day)" :disabled="!day || (courseCalendarConfigMode && (new Date(month.getFullYear(), month.getMonth(), day).getDay() === 0 || new Date(month.getFullYear(), month.getMonth(), day).getDay() === 6))" @click="openCourseCalendarDialog(month, day)">
                      <span>{{ day }}</span>
                      <span v-if="academicEventTypes(month, day).length" class="academic-event-dots" :aria-label="`Eventos: ${academicEventTypes(month, day).map(type => type.title).join(', ')}`"><span v-for="type in academicEventTypes(month, day)" :key="type.value" class="academic-event-dot" :class="calendarEventClass(type.value)" /></span>
                    </button>
                  </template>
                  <div class="school-calendar-tooltip-content">
                    <span v-for="(line, lineIndex) in courseCalendarTooltipLines(academicCalendarEntry(month, day))" :key="lineIndex" class="school-calendar-tooltip-line">{{ line }}</span>
                    <span v-for="event in day ? eventsOnDate(new Date(month.getFullYear(), month.getMonth(), day)) : []" :key="event.id" class="school-calendar-tooltip-line calendar-tooltip-event" :class="calendarEventClass(event.type)"><span class="calendar-event-legend-dot" aria-hidden="true" />{{ event.time }} {{ calendarEventLabel(event) }}</span>
                  </div>
                </v-tooltip>
              </div>
            </section>
          </div>
        </section>
      </v-card>
    </v-dialog>

    <v-dialog v-model="calendarPushDialog" max-width="480">
      <v-card rounded="sm">
        <v-card-title>Notificaciones del calendario</v-card-title>
        <v-card-text>
          <p>Recibirás un aviso a las 18:00 del día anterior cuando tengas eventos. El aviso no incluye nombres, teléfonos ni comentarios.</p>
          <p class="mt-3">Activa las notificaciones en cada dispositivo en el que quieras recibirlas. En iPhone y iPad, añade primero Neope a la pantalla de inicio y ábrela desde allí.</p>
          <v-alert v-if="!calendarPushAvailable" type="info" density="compact" class="mt-4">Este navegador no admite notificaciones en este contexto. Comprueba los permisos del navegador y, en iPhone o iPad, abre Neope desde la pantalla de inicio.</v-alert>
          <v-alert v-if="calendarPushError" type="error" density="compact" class="mt-4">{{ calendarPushError }}</v-alert>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn variant="text" @click="calendarPushDialog = false">Cerrar</v-btn><v-btn v-if="calendarPushAvailable" color="primary" variant="tonal" :loading="calendarPushBusy" @click="changeCalendarPush(!calendarPushEnabled)">{{ calendarPushEnabled ? 'Desactivar en este dispositivo' : 'Activar en este dispositivo' }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="calendarEventDialog" max-width="520">
      <v-card rounded="sm">
        <v-card-title>{{ calendarEventForm.automatic ? 'Editar examen' : calendarEventForm.id ? 'Editar evento' : 'Nuevo evento' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="calendarEventsError" type="error" density="compact" class="mb-3">{{ calendarEventsError }}</v-alert>
          <v-select v-model="calendarEventForm.type" :items="calendarEventTypes" label="Tipo de evento" :disabled="calendarEventForm.automatic" />
          <template v-if="calendarEventForm.type === 'interview'">
            <v-select v-model="calendarEventForm.groupId" :items="calendarGroupOptions" label="Curso y grupo" clearable @update:model-value="calendarEventForm.studentId = ''" />
            <v-autocomplete v-model="calendarEventForm.studentId" :items="calendarStudentOptions" label="Alumno" :disabled="!calendarEventForm.groupId" :loading="calendarStudentsLoading" clearable no-data-text="No hay alumnos disponibles" />
            <v-select v-model="calendarEventForm.interviewMode" :items="[{ title: 'Presencial', value: 'presencial' }, { title: 'Telefónica', value: 'telefonica' }]" label="Modalidad" />
            <div v-if="calendarEventForm.interviewMode === 'telefonica' && calendarEventForm.studentId" class="calendar-interview-phones mb-4">
              <div class="text-caption">Teléfonos de los tutores</div>
              <div v-if="calendarStudentsLoading" class="text-body-2">Cargando teléfonos locales…</div>
              <template v-else-if="calendarInterviewGuardians.length"><div v-for="(guardian, index) in calendarInterviewGuardians" :key="index" class="text-body-2">{{ guardian.name }}: <a :href="`tel:${guardian.phone}`">{{ guardian.phone }}</a></div></template>
              <div v-else class="text-body-2">No hay teléfonos de tutores guardados en este dispositivo.</div>
            </div>
            <v-alert v-if="calendarStudentsError" type="warning" density="compact" class="mb-3">{{ calendarStudentsError }}</v-alert>
            <p class="text-caption mb-3">Los nombres se consultan en las fichas locales de este dispositivo.</p>
          </template>
          <v-text-field v-model="calendarEventForm.title" :label="calendarEventForm.automatic ? 'Examen' : 'Título (opcional)'" :readonly="calendarEventForm.automatic" />
          <div class="calendar-event-form-datetime">
            <v-text-field v-model="calendarEventForm.date" label="Fecha" type="date" />
            <v-text-field v-model="calendarEventForm.time" label="Hora" type="time" />
          </div>
          <v-text-field v-model="calendarEventForm.location" label="Lugar (opcional)" />
          <v-textarea v-if="!calendarEventForm.automatic" v-model="calendarEventForm.notes" label="Comentario (opcional)" rows="2" auto-grow />
          <p v-if="calendarEventForm.automatic && calendarEventForm.date !== calendarEventForm.originalDate" class="text-caption">La fecha se actualizará en la programación y los datos del documento. Para cambiarla en el PDF ya generado, edita y vuelve a generar el documento.</p>
        </v-card-text>
        <v-card-actions>
          <v-btn v-if="calendarEventForm.id && !calendarEventForm.automatic" color="error" variant="text" :disabled="calendarEventSaving" @click="deleteCalendarEvent">Eliminar</v-btn>
          <v-spacer />
          <v-btn variant="text" :disabled="calendarEventSaving" @click="calendarEventDialog = false">Cancelar</v-btn>
          <v-btn color="primary" variant="flat" :loading="calendarEventSaving" :disabled="!calendarEventForm.date || !calendarEventForm.time" @click="saveCalendarEvent">Guardar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="exerciseSearchCurriculumDialog" max-width="1120" height="min(820px, 88vh)">
      <v-card class="exercise-filter-dialog">
        <v-card-title class="exercise-filter-dialog-title">
          <span>Filtrar ejercicios</span>
          <div class="exercise-filter-title-actions"><v-tooltip text="Limpiar filtros" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-filter-off-outline" variant="text" :disabled="!exerciseSearchFilterCount" aria-label="Limpiar filtros" @click="clearExerciseCurriculumFilters" /></template></v-tooltip><v-btn icon="mdi-close" variant="text" aria-label="Cerrar filtros" @click="exerciseSearchCurriculumDialog = false" /></div>
        </v-card-title>
        <v-divider />
        <v-card-text class="exercise-filter-dialog-content">
          <ExerciseCurriculumPicker
            class="exercise-filter-map"
            v-model="exerciseSearchCurriculum"
            :nodes="mathConceptNodes"
            :subject-selections="mathConceptSubjectSelections"
            :exercise-counts="searchExerciseCountByConcept"
          >
            <template #tools>
              <ExerciseStatusFilters v-model:completeness="exerciseSearchCompleteness" v-model:publication="exerciseSearchPublication" v-model:solution="exerciseSearchSolution" />
              <ExerciseSortControls v-model="exerciseSortMode" />
            </template>
          </ExerciseCurriculumPicker>
        </v-card-text>
      </v-card>
    </v-dialog>

    <v-dialog v-model="mathConceptDeleteDialog" max-width="620">
      <v-card>
        <v-card-title class="pt-5 px-6">Eliminar sector con descendientes</v-card-title>
        <v-card-text class="px-6 pb-2">
          <p>«{{ mathConceptDeleteTarget?.title }}» contiene otros sectores. Puedes eliminarlos con él o conservarlos, haciendo que pasen a depender directamente de su actual abuelo.</p>
        </v-card-text>
        <v-card-actions class="px-6 pb-5 flex-wrap ga-2">
          <v-btn variant="text" :disabled="isSavingMathConcepts" @click="mathConceptDeleteDialog = false">Cancelar</v-btn>
          <v-spacer />
          <v-btn color="primary" variant="tonal" :disabled="isSavingMathConcepts" @click="deleteMathConceptKeepingChildren()">Conservar descendientes</v-btn>
          <v-btn color="error" variant="flat" :disabled="isSavingMathConcepts" @click="deleteMathConceptBranch()">Borrar descendientes</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="solutionInstructionsDialog" max-width="560">
      <v-card>
        <v-card-title>{{ solutionTargetPart === null ? 'Generar soluciones' : `Generar solución del apartado ${String.fromCharCode(97 + solutionTargetPart)}` }}</v-card-title>
        <v-card-text>
          <v-select v-model="selectedAiModel" :items="aiModelOptions" item-title="title" item-value="value" label="Modelo de IA" variant="outlined" density="compact" />
          <v-textarea v-model="solutionInstructions" label="Indicaciones para la solución (opcional)" placeholder="Por ejemplo: utiliza el teorema de Rolle y explica sus condiciones." rows="3" auto-grow maxlength="3000" variant="outlined" hide-details />
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn variant="text" @click="solutionInstructionsDialog = false">Cancelar</v-btn><v-btn color="primary" variant="flat" @click="confirmSolutionGeneration">Generar</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="exerciseSourceDialog" max-width="620" persistent>
      <v-card>
        <v-card-title class="d-flex align-center"><v-icon icon="mdi-image-auto-adjust" class="mr-2" />Crear ejercicio con IA</v-card-title>
        <v-card-text>
          <p class="mb-4">Elige qué partes debe completar la IA con tus indicaciones, los contenidos seleccionados y los archivos de referencia que hayas añadido.</p>
          <v-select v-model="selectedAiModel" :items="aiModelOptions" item-title="title" item-value="value" label="Modelo de IA" variant="outlined" density="compact" :disabled="isGeneratingExerciseFromFiles" />
          <div class="exercise-source-options">
            <v-checkbox v-model="exerciseSourceOptions.transcribeLatex" label="Generar el enunciado y su código LaTeX" hide-details density="compact" />
            <v-checkbox v-model="exerciseSourceOptions.inferClassification" label="Elegir curso y asignatura" hide-details density="compact" />
            <v-checkbox v-model="exerciseSourceOptions.inferConcepts" label="Elegir contenidos" hide-details density="compact" />
            <v-checkbox v-model="exerciseSourceOptions.generateGradingCriteria" label="Crear criterios de calificación" hide-details density="compact" />
            <v-checkbox v-model="exerciseSourceOptions.inferCompetencial" label="Detectar si es competencial" hide-details density="compact" />
            <v-checkbox v-model="exerciseSourceOptions.generateSolutions" label="Generar respuestas y resoluciones" hide-details density="compact" />
          </div>
          <v-textarea v-model="exerciseSourceInstructions" class="mt-4" label="Indicaciones adicionales (opcional)" placeholder="Por ejemplo: explica la resolución con un gráfico." rows="3" auto-grow maxlength="3000" variant="outlined" hide-details :disabled="isGeneratingExerciseFromFiles" />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" :disabled="isGeneratingExerciseFromFiles" @click="exerciseSourceDialog = false">Cancelar</v-btn>
          <v-btn color="primary" variant="flat" :loading="isGeneratingExerciseFromFiles" @click="generateExerciseFromFiles">Generar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="exerciseDeleteDialog" max-width="520" :persistent="isDeletingExercise">
      <v-card>
        <v-card-title class="pt-5 px-6">Eliminar ejercicio</v-card-title>
        <v-card-text class="px-6 pb-2">
          <p>Se eliminarán el ejercicio, todas sus variantes, sus PDF, los archivos adjuntos y sus referencias en el mapa de conceptos.</p>
          <p class="text-body-2 text-medium-emphasis mt-3">Esta acción no se puede deshacer.</p>
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-spacer />
          <v-btn variant="text" :disabled="isDeletingExercise" @click="exerciseDeleteDialog = false">Cancelar</v-btn>
          <v-btn color="error" variant="flat" prepend-icon="mdi-delete-outline" :loading="isDeletingExercise" @click="deleteExercise">Eliminar definitivamente</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="scheduleDialog" max-width="480">
      <v-card>
        <v-card-title class="pt-5 px-6">Configurar segmento horario</v-card-title>
        <v-card-text class="px-6 pb-2">
          <p class="text-body-2 text-medium-emphasis mb-5">Esta configuración se aplicará a este día y tramo horario en todas las semanas.</p>
          <v-text-field v-model="scheduleForm.course" label="Grupo" @update:model-value="updateScheduleCourse" />
          <v-select
            v-if="scheduleForm.course.trim()"
            v-model="scheduleAssignmentValue"
            :items="scheduleAssignmentOptions"
            item-title="title"
            item-value="value"
            label="Asignatura o tutoría"
            clearable
          />
          <v-select
            v-else
            v-model="scheduleForm.nonTeachingKind"
            :items="scheduleSegmentTypeOptions"
            item-title="title"
            item-value="value"
            label="Tipo de segmento"
            clearable
            @update:model-value="selectScheduleSegmentType"
          >
            <template #selection="{ item }"><span class="color-dot mr-3" :style="{ background: item.raw.color }" />{{ item.title }}</template>
            <template #item="{ props, item }"><v-list-item v-bind="props"><template #prepend><span class="color-dot mr-3" :style="{ background: item.raw.color }" /></template></v-list-item></template>
          </v-select>
          <v-text-field v-model="scheduleForm.classroom" label="Aula" />
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-btn color="error" variant="text" :disabled="isSavingSchedule || !hasSelectedScheduleBlock" @click="clearScheduleBlock">Limpiar segmento</v-btn>
          <v-spacer />
          <v-btn variant="text" :disabled="isSavingSchedule" @click="scheduleDialog = false">Cancelar</v-btn>
          <v-btn color="primary" :loading="isSavingSchedule" :disabled="!canSaveScheduleBlock" @click="saveScheduleBlock">Guardar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="scheduleDeleteDialog" max-width="680">
      <v-card>
        <v-card-title class="pt-5 px-6">Último segmento del grupo</v-card-title>
        <v-card-text class="px-6 pb-2">
          Al eliminar este segmento, el grupo se quedará sin horario. Puedes conservar sus alumnos y calificaciones o eliminar completamente el grupo y todos sus datos.
        </v-card-text>
        <v-card-actions class="schedule-delete-actions px-6 pb-5">
          <v-btn size="small" variant="text" @click="scheduleDeleteDialog = false">Cancelar</v-btn>
          <v-spacer />
          <v-btn size="small" color="primary" variant="text" :loading="isSavingSchedule" @click="scheduleDeleteDialog = false; performClearScheduleBlock()">Conservar grupo</v-btn>
          <v-btn size="small" color="error" variant="flat" :loading="isSavingSchedule" @click="scheduleDeleteDialog = false; performClearScheduleBlock({ deleteGroup: true })">Eliminar grupo y datos</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="courseCalendarDialog" max-width="520">
      <v-card>
        <v-card-title class="pt-5 px-6 course-calendar-dialog-title">{{ selectedCourseCalendarDateLabel }}</v-card-title>
        <v-card-text class="px-6 pb-2">
          <v-select v-model="courseCalendarForm.eventKey" :items="courseCalendarEventOptions" item-title="title" item-value="value" label="Tipo de evento" @update:model-value="selectCourseCalendarEvent">
            <template #selection="{ item }"><span class="color-dot mr-3" :style="{ background: item.raw.color }" />{{ item.title }}</template>
            <template #item="{ props, item }"><v-list-item v-bind="props"><template #prepend><span class="color-dot mr-3" :style="{ background: item.raw.color }" /></template></v-list-item></template>
          </v-select>
          <v-select v-if="selectedCourseCalendarEvent?.requiresCourses" v-model="courseCalendarForm.cursos" :items="academicCalendarCourseOptions" item-title="title" item-value="value" label="Cursos afectados" multiple chips closable-chips hint="Selecciona uno o varios cursos" persistent-hint />
          <v-textarea v-model="courseCalendarForm.mensaje" label="Comentario" rows="2" auto-grow clearable />
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-btn color="error" variant="text" :disabled="!schoolCalendar.days?.[selectedCourseCalendarDate]" @click="clearCourseCalendarDay">Limpiar día</v-btn>
          <v-spacer />
          <v-btn variant="text" @click="courseCalendarDialog = false">Cancelar</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!canSaveCourseCalendarDay" @click="saveCourseCalendarDay">Guardar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    </template>
    <ExerciseImageDialog :state="exerciseVisuals" :text-model="selectedAiModel" :text-models="aiModelOptions" :generating-variation="isGeneratingVariation" :variation-error="exercisesError" :pending-variation="Boolean(pendingVisualVariant)" :concept-context-ready="variationConceptContextReady" :progress="variationProgressText" @update:text-model="selectedAiModel = $event" @generate-variation="addExerciseVariation(exerciseVisuals.form.experimental)" />
    <AppErrorToast />
  </v-app>
</template>
