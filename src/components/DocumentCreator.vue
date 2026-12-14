<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import standardExerciseTemplate from '../../templates/ejercicios.tex?raw'
import blankExamSheet from '../../templates/hoja-examen-blanco.tex?raw'
import gridExamSheet from '../../templates/hoja-examen-cuadriculada.tex?raw'
import reverseGridExamSheet from '../../templates/hoja-examen-reverso-cuadriculado.tex?raw'
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage'
import { auth, db, functions, storage } from '../services/firebase'
import { mathSubjects, normalizeHierarchySelection } from '../data/mathCurriculum'
import ExerciseCurriculumPicker from './ExerciseCurriculumPicker.vue'
import MathConceptMap from './MathConceptMap.vue'
import ExercisePdfPreview from './ExercisePdfPreview.vue'
import ExerciseFullPdfPreview from './ExerciseFullPdfPreview.vue'
import ExerciseVariantSelector from './ExerciseVariantSelector.vue'
import ExerciseStatusFilters from './ExerciseStatusFilters.vue'
import DocumentPdfPreview from './DocumentPdfPreview.vue'
import DocumentCodeEditor from './DocumentCodeEditor.vue'
import DocumentVariationDialog from './DocumentVariationDialog.vue'
import DocumentAssessmentMatrix from './DocumentAssessmentMatrix.vue'
import DocumentAssessmentEditor from './DocumentAssessmentEditor.vue'
import DocumentQueueChildren from './DocumentQueueChildren.vue'
import MasonryGrid from './MasonryGrid.vue'
import { aggregateExerciseStructure, buildExerciseLatex, buildExercisePartLatex, exerciseStructureFromDocument, mergeExerciseStructure, normalizeCriteriaUnicode, parseExerciseLatex, pdfReferenceUrl } from '../utils/exerciseStructure'
import { compactExerciseConceptLabel, exerciseSolutionOrigin, exerciseStatementText, exerciseVersionAuthors } from '../utils/exerciseCardMetadata'
import { hasPublishedExerciseVersion, matchesExerciseStatusFilters } from '../utils/exerciseSearchFilters'
import { conceptAncestors as trainingConceptAncestors, terminalConceptsForSelection, toggleTerminalConceptSelection, trainingReadiness } from '../../functions/studentTrainingLogic'
import { upcomingExamConceptIds } from '../../functions/studentUpcomingExam'
import { exerciseReadinessSummary } from '../utils/exerciseReadinessSummary'
import { normalizeAlignedLineBreaks, normalizeDisplayMathDelimiters } from '../utils/latexNormalization'
import { appendShortAnswers, canonicalFieldKey, ensureShortAnswerTikzCompatibility, ensureTikzPaddingCompatibility, isInternalTemplate, migrateDocumentTemplate, readDocumentTemplate, renderTemplateWrapper, splitFinalDocumentCode, templateHeader, upgradeExerciseCollectionHeader, upgradeExerciseParagraphSpacing } from '../utils/documentTemplate'
import { documentSourceContent, editableDocumentParts, repairNestedLegacyDocument } from '../utils/latexDocumentSource'
import { compilerDocumentSource, diagnoseLatexStructure, parseLatexDiagnostics } from '../utils/latexDiagnostics'
import { graphicReferences, imageReferenceName, replaceGraphicReference, versionImageFiles, exerciseImageAssets } from '../utils/exerciseImages'
import { exerciseVisualReferences } from '../composables/useExerciseImages'
import { useDocumentVariation } from '../composables/useDocumentVariation'
import { applyDocumentVariationEdits, documentExerciseRanges, documentVariationEdits, flattenVariationBlocks, matchTemplateColumnBreaks, replaceVariationBlocks, uniqueConceptIds, variationBlockCode, variationCommandBlocks } from '../utils/documentVariation'
import { codeForCompiler as variationCompilerCode } from '../../functions/exerciseRender.js'
import { showAppErrorToast } from '../composables/useAppErrorToast'
import { syncDocumentAssessment } from '../services/documentAssessmentRepository'
import { assessmentExerciseModel } from '../utils/documentAssessmentMatrix'
import { documentAssessmentLabels } from '../../functions/documentAssessmentLabels'
import { exerciseVersionIdAt, resolveDocumentExerciseVersion, resolveExerciseVersionReference } from '../../functions/exerciseVersionReference'
import { normalizedAssessmentSections, isValidAssessmentSection } from '../utils/documentAssessmentEditor'
import {
  DOCUMENT_CONTENT_SOURCE_TYPES,
  createDocumentContent,
  createExerciseDocumentBlock,
  createToolDocumentBlock,
  documentContentFromRecord,
  replaceDocumentContentBlocks,
  replaceDocumentContentSource,
  replaceDocumentSurroundingLatex,
  serializeDocumentContent,
  touchDocumentContent,
} from '../utils/documentContent'

const props = defineProps({
  templates: { type: Array, default: () => [] },
  exercises: { type: Array, default: () => [] },
  conceptNodes: { type: Array, default: () => [] },
  subjectSelections: { type: Object, default: () => ({}) },
  exerciseCounts: { type: Object, default: () => ({}) },
  teacherProfile: { type: Object, default: () => ({ centros: [] }) },
  groups: { type: Array, default: () => [] },
  compilerBaseUrl: { type: String, default: '/compiler-api/v1' },
  libraryQuery: { type: String, default: '' },
  aiModel: { type: String, default: 'google/gemini-3-flash-preview' },
  aiModelOptions: { type: Array, default: () => [] },
  hasMoreExercises: { type: Boolean, default: false },
  loadingMoreExercises: { type: Boolean, default: false },
  publicationBusy: { type: Object, default: () => ({}) },
  ensureExercises: { type: Function, default: async () => {} },
})

const emit = defineEmits(['busy-change', 'state-change', 'assessment-saved', 'update:ai-model', 'load-more-exercises', 'toggle-publication'])
const documentAiModel = computed({
  get: () => props.aiModel,
  set: (value) => emit('update:ai-model', value),
})

const baseSteps = Object.freeze([
  { number: 1, title: 'Plantilla', icon: 'mdi-file-document-outline' },
  { number: 2, title: 'Contenido', icon: 'mdi-pencil-ruler' },
  { number: 3, title: 'Documentos generados', icon: 'mdi-file-pdf-box' },
])
const steps = computed(() => baseSteps)
const lastStep = computed(() => steps.value.at(-1)?.number || 3)
const ASSESSMENT_PREVIEW_KEY = '__assessment_matrix__'

const defaultMetadata = Object.freeze({
  name: 'Examen',
  command: 'logo',
  fields: [
    { key: 'subject', label: 'Asignatura', argument: 1, type: 'subject', placeholder: 'Matemáticas II' },
    { key: 'title', label: 'Título', argument: 2, type: 'text', placeholder: 'Recuperación -- 2ª Evaluación' },
    { key: 'date', label: 'Fecha', argument: 3, type: 'text', placeholder: '09 / 03 / 26' },
    { key: 'course', label: 'Curso y grupo', argument: 4, type: 'course', placeholder: '2ºBTO VA' },
  ],
  tools: [],
})

const mode = ref('library')
const currentStep = ref(1)
const maxVisitedStep = ref(1)
const documents = ref([])
const drafts = ref([])
const activeDraftId = ref(null)
const draftError = ref('')
let draftTimer
let draftWrites = Promise.resolve()
let restoringDraft = false
const isLoadingDocuments = ref(false)
const documentsError = ref('')
watch(documentsError, (message) => {
  if (message) showAppErrorToast(message)
})
const documentDeleteDialog = ref(false)
const documentDeleteTarget = ref(null)
const isDeletingDocument = ref(false)
const selectedDocumentId = ref(null)
const createdAt = ref(null)
const creationContext = ref(null)
const selectedTemplateKey = ref('')
const selectedTemplateKeys = ref([])
const selectedPreviewTemplateKey = ref('')
const lastDocumentPreviewKey = ref('')
const fieldValues = reactive({})
const documentAssessment = reactive({ evaluable: false, groupId: null, shortName: '', gradebookItemId: null, alignment: null, practiceConceptIds: null })
const practiceMapDialog = ref(false)
const practiceMapLoading = ref(false)
const practiceMapSaving = ref(false)
const practiceMapSelection = ref([])
const practiceMapAutomatic = ref(true)
const practiceMapError = ref('')
const documentCurriculum = ref(emptyCurriculum())
const curriculumPickerKey = ref(0)
const exerciseQuery = ref('')
const generationInstructions = ref('')
const exerciseCompleteness = ref('all')
const exercisePublication = ref('all')
const exerciseSolution = ref('all')
const appliedExerciseStatus = reactive({ completeness: 'all', publication: 'all', solution: 'all', competencial: false })
let filterApplyFrame = 0
let filterApplyTimer = 0
const documentFilterCount = computed(() => Number(Boolean(documentCurriculum.value.course)) + Number(Boolean(documentCurriculum.value.subjectId)) + (documentCurriculum.value.conceptIds || []).length + Number(Boolean(documentCurriculum.value.competencial)) + Number(exerciseCompleteness.value !== 'all') + Number(exercisePublication.value !== 'all') + Number(exerciseSolution.value !== 'all'))
const selectedVersions = reactive({})
const segmentedQueueBlocks = reactive({})
const documentContent = ref(createDocumentContent())
const curriculumDialog = ref(false)
const sourceFileInput = ref(null)
const sourceFiles = ref([])
const isPreparingSourceFiles = ref(false)
const sourceLatexDraft = ref('')
const documentEditorBaseline = ref('')
// El creador actual sigue trabajando con una cola para conservar su interfaz,
// pero esa cola ya es la lista de bloques del modelo de contenido común.
const exerciseQueue = computed({
  get: () => documentContent.value.blocks,
  set: (blocks) => {
    documentContent.value = replaceDocumentContentBlocks(documentContent.value, blocks)
  },
})
const contentWorkspaceMode = computed({
  get: () => {
    const type = documentContent.value.source.type
    if ([DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(type)) return 'latex'
    if (type === DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM) return 'curriculum'
    if (type === DOCUMENT_CONTENT_SOURCE_TYPES.LATEX) return 'latex'
    return 'exercise-bank'
  },
  set: (modeValue) => selectContentWorkspace(modeValue),
})
const sourceLatexCode = computed({
  get: () => sourceLatexDraft.value,
  set: (code) => updateSourceLatex(code),
})
const sourcePreviewFile = computed(() => sourceFiles.value[0] || null)
const sourcePreviewIsPdf = computed(() => Boolean(
  sourcePreviewFile.value
  && (sourcePreviewFile.value.contentType === 'application/pdf' || /\.pdf$/i.test(sourcePreviewFile.value.name || '')),
))
const sourcePreviewIsImage = computed(() => Boolean(
  sourcePreviewFile.value
  && !sourcePreviewIsPdf.value
  && (sourcePreviewFile.value.contentType?.startsWith('image/') || /\.(?:png|jpe?g)$/i.test(sourcePreviewFile.value.name || '')),
))
const optionalRequiredCount = ref(1)
const previewUrl = ref('')
const previewBlob = ref(null)
const previewCode = ref('')
const previewAssetSignature = ref('')
const previewDocuments = ref([])
const documentCode = ref('')
const documentCodeNeedsRegeneration = ref(true)
const finalCodes = reactive({})
const recycledHeadersToReview = reactive({})
const templateCompileErrors = reactive({})
const finalCodeEditor = ref(null)
const sourceCodeEditor = ref(null)
const sourceCompilationError = computed(() => {
  const captured = Object.values(templateCompileErrors).filter((entry) => entry.inputSource !== null)
  const source = captured.find((entry) => entry.inputSource === sourceLatexCode.value)?.inputSource ?? captured[0]?.inputSource ?? null
  const errors = captured.filter((entry) => entry.inputSource === source)
  return {
    diagnostics: errors.flatMap((entry) => entry.inputDiagnostics.map((item) => ({ ...item, id: `${entry.templateKey}-${item.id}` }))),
    log: errors.map((entry) => `${entry.name}: ${entry.message}`).join('\n\n'),
    source,
  }
})
const codeEditorKey = ref('')
const codeEditorVisible = ref(false)
const codeCompilationId = globalThis.crypto.randomUUID()
const compileError = ref('')
const compileErrorVisible = ref(false)
const isCompiling = ref(false)
const isGeneratingContent = ref(false)
const isSaving = ref(false)
const dragPayload = ref(null)
const viewedDocument = ref(null)
const storedTemplateSnapshots = ref([])
const updatedDocumentTemplates = reactive({})
const viewerAssessmentExercises = ref([])
const viewerAssessmentLoading = ref(false)
const documentVariation = reactive(useDocumentVariation({
  call: async (name, payload, timeout) => (await httpsCallable(functions, name, { timeout })(payload)).data,
  model: documentAiModel, prepare: prepareDocumentVariation, sourceFor: documentVariationSource,
  visualReferences: documentVariationReferences, snapshotFor: documentVariationSnapshot,
  compileExercise: compileDocumentVariationExercise, compileDocuments: compileDocumentVariationPreviews,
  accept: acceptDocumentVariation, fingerprint: documentFingerprint,
  onBusy: (busy) => emit('busy-change', busy),
}))
const assessmentEditorDialog = ref(false)
const assessmentEditorLoading = ref(false)
const assessmentEditorSections = ref([])
const assessmentEditorAlignment = ref(null)
const queueStructureCache = new WeakMap()
const grayscaleLogoCache = new Map()
const generatedSegmentArtifacts = new Map()
const matchingExercisesScroll = ref(null)
let matchingExerciseLoadFrame = 0

function emptyCurriculum() {
  return { course: null, subjectId: null, conceptIds: [], competencial: false }
}

function sourceOptionsFor(type, overrides = {}) {
  const previous = documentContent.value.source.options || {}
  const shared = {
    ...(previous.variation ? { variation: previous.variation } : {}),
    ...(previous.recycledFromDocumentId ? { recycledFromDocumentId: previous.recycledFromDocumentId } : {}),
    ...(previous.retainedAssets ? { retainedAssets: previous.retainedAssets } : {}),
  }
  if (type === DOCUMENT_CONTENT_SOURCE_TYPES.LATEX) {
    return { ...shared, code: String(overrides.code ?? sourceLatexDraft.value ?? previous.code ?? '') }
  }
  if ([DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(type)) {
    return {
      ...shared,
      code: String(overrides.code ?? sourceLatexDraft.value ?? previous.code ?? ''),
      files: Array.isArray(overrides.files) ? overrides.files : (Array.isArray(previous.files) ? previous.files : []),
    }
  }
  if (type === DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM) {
    return {
      ...shared,
      course: documentCurriculum.value.course || null,
      subjectId: documentCurriculum.value.subjectId || null,
      conceptIds: [...new Set(documentCurriculum.value.conceptIds || [])],
      competencial: Boolean(documentCurriculum.value.competencial),
    }
  }
  return shared
}

function setDocumentSource(type, options = null) {
  const changedType = documentContent.value.source.type !== type
  documentContent.value = replaceDocumentContentSource(documentContent.value, {
    type,
    options: options || sourceOptionsFor(type),
  })
  if (changedType) {
    exerciseQueue.value = []
    documentContent.value = replaceDocumentSurroundingLatex(documentContent.value)
  }
  documentCodeNeedsRegeneration.value = true
  documentCode.value = ''
  invalidatePreview()
}

function selectContentWorkspace(modeValue) {
  if (modeValue === 'curriculum') {
    setDocumentSource(DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM)
    return
  }
  if (modeValue === 'latex') {
    const currentType = documentContent.value.source.type
    const nextType = [DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(currentType)
      ? currentType
      : (sourceFiles.value.length ? sourceFileType(sourceFiles.value[0].file || sourceFiles.value[0]) : DOCUMENT_CONTENT_SOURCE_TYPES.LATEX)
    setDocumentSource(nextType)
    return
  }
  setDocumentSource(DOCUMENT_CONTENT_SOURCE_TYPES.EXERCISE_BANK)
}

function updateSourceLatex(code) {
  sourceLatexDraft.value = String(code || '')
  const currentType = documentContent.value.source.type
  const type = [DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(currentType)
    ? currentType
    : DOCUMENT_CONTENT_SOURCE_TYPES.LATEX
  documentContent.value = replaceDocumentContentSource(documentContent.value, {
    type,
    options: sourceOptionsFor(type, { code }),
  })
  if (exerciseQueue.value.some((item) => item.type !== 'tool' && item.snapshot)) {
    exerciseQueue.value = []
    documentContent.value = replaceDocumentSurroundingLatex(documentContent.value)
  }
  documentCodeNeedsRegeneration.value = true
  documentCode.value = ''
  invalidatePreview()
}

function revokeSourceFiles() {
  sourceFiles.value.forEach((entry) => {
    if (entry.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(entry.previewUrl)
  })
  sourceFiles.value = []
}

function chooseSourceFiles() {
  sourceFileInput.value?.click()
}

function sourceFileType(file) {
  if (file?.type === 'application/pdf' || /\.pdf$/i.test(file?.name || '')) return DOCUMENT_CONTENT_SOURCE_TYPES.PDF
  return DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE
}

function sourceCompilerName(file, index = 0) {
  const raw = String(file?.name || `fuente-${index + 1}`)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return raw || `fuente-${index + 1}`
}

function uniqueSourceCompilerName(file, index, existingNames = new Set()) {
  const base = sourceCompilerName(file, index)
  if (!existingNames.has(base.toLocaleLowerCase('es'))) return base
  const extension = base.match(/\.[A-Za-z0-9]+$/)?.[0] || ''
  const stem = extension ? base.slice(0, -extension.length) : base
  let suffix = 2
  let candidate = `${stem}-${suffix}${extension}`
  while (existingNames.has(candidate.toLocaleLowerCase('es'))) {
    suffix += 1
    candidate = `${stem}-${suffix}${extension}`
  }
  return candidate
}

function imageJpegName(file, index = 0) {
  const raw = String(file?.name || `imagen-${index + 1}`).replace(/\.[^.]+$/, '') || `imagen-${index + 1}`
  return `${raw}.jpg`
}

async function decodeImageForJpeg(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      }
    } catch {
      // Safari no implementa todas las variantes de createImageBitmap para
      // HEIC; el elemento Image sí puede decodificarlo en iPadOS.
    }
  }
  const objectUrl = URL.createObjectURL(file)
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error(`No se ha podido leer «${file.name}» como imagen.`))
      element.src = objectUrl
    })
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      release: () => URL.revokeObjectURL(objectUrl),
    }
  } catch (error) {
    URL.revokeObjectURL(objectUrl)
    throw error
  }
}

async function normalizeSourceImage(file, index) {
  const decoded = await decodeImageForJpeg(file)
  try {
    const largestSide = Math.max(decoded.width, decoded.height, 1)
    // Mantiene suficiente definición para OCR y diagramas, pero impide que
    // varias fotos de iPad superen el límite práctico de la llamada de IA.
    const scale = Math.min(1, 2800 / largestSide)
    const width = Math.max(1, Math.round(decoded.width * scale))
    const height = Math.max(1, Math.round(decoded.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { alpha: false })
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.drawImage(decoded.source, 0, 0, width, height)
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      (result) => result ? resolve(result) : reject(new Error(`No se ha podido convertir «${file.name}» a JPEG.`)),
      'image/jpeg',
      0.9,
    ))
    return new File([blob], imageJpegName(file, index), {
      type: 'image/jpeg',
      lastModified: file.lastModified || Date.now(),
    })
  } finally {
    decoded.release()
  }
}

async function onSourceFilesSelected(event) {
  const selectedFiles = [...(event.target?.files || [])]
  const remainingSlots = Math.max(0, 6 - sourceFiles.value.length)
  const files = selectedFiles.slice(0, remainingSlots)
  if (!remainingSlots) {
    showAppErrorToast('Puedes utilizar un máximo de seis imágenes o páginas por documento.')
    if (event.target) event.target.value = ''
    return
  }
  if (!files.length) return
  isPreparingSourceFiles.value = true
  try {
    // La conversión de varias fotos de iPad se hace de una en una: decodificar
    // varios HEIC grandes simultáneamente puede provocar presión de memoria en
    // Safari y cerrar la pestaña antes de llegar a la generación.
    const normalizedFiles = []
    for (const [index, file] of files.entries()) {
      const sourceIndex = sourceFiles.value.length + index
      normalizedFiles.push(
        file.type.startsWith('image/') || /\.(?:heic|heif|png|jpe?g|webp)$/i.test(file.name || '')
          ? await normalizeSourceImage(file, sourceIndex)
          : file,
      )
    }
    const usedCompilerNames = new Set(sourceFiles.value.map((file) => String(file.compilerName || '').toLocaleLowerCase('es')))
    const appendedFiles = normalizedFiles.map((file, index) => {
      const sourceIndex = sourceFiles.value.length + index
      const compilerName = uniqueSourceCompilerName(file, sourceIndex, usedCompilerNames)
      usedCompilerNames.add(compilerName.toLocaleLowerCase('es'))
      return {
        id: globalThis.crypto?.randomUUID?.() || `source-${Date.now()}-${sourceIndex}`,
        file,
        name: file.name,
        contentType: file.type || '',
        size: file.size,
        compilerName,
        previewUrl: URL.createObjectURL(file),
      }
    })
    sourceFiles.value = [...sourceFiles.value, ...appendedFiles]
    const type = sourceFileType(sourceFiles.value[0].file || sourceFiles.value[0])
    setDocumentSource(type, sourceOptionsFor(type, {
      files: sourceFiles.value.map(({ id, name, contentType, size, compilerName }) => ({ id, name, contentType, size, compilerName })),
    }))
    if (selectedFiles.length > files.length) {
      showAppErrorToast('Se han añadido las primeras imágenes hasta alcanzar el máximo de seis páginas.')
    }
  } catch (error) {
    showAppErrorToast(error?.message || 'No se han podido preparar las imágenes seleccionadas.')
  } finally {
    isPreparingSourceFiles.value = false
    if (event.target) event.target.value = ''
  }
}

function removeSourceFile(id) {
  const target = sourceFiles.value.find((entry) => entry.id === id)
  if (target?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(target.previewUrl)
  sourceFiles.value = sourceFiles.value.filter((entry) => entry.id !== id)
  const currentType = documentContent.value.source.type
  const nextType = sourceFiles.value.length ? sourceFileType(sourceFiles.value[0].file || sourceFiles.value[0]) : DOCUMENT_CONTENT_SOURCE_TYPES.LATEX
  setDocumentSource(nextType, sourceOptionsFor(nextType, {
    code: documentContent.value.source.options?.code || '',
    files: sourceFiles.value.map(({ id: fileId, name, contentType, size, compilerName, path, url }) => ({ id: fileId, name, contentType, size, compilerName, path, url })),
  }))
}

function syncCurriculumSource() {
  if (documentContent.value.source.type !== DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM) return
  documentContent.value = replaceDocumentContentSource(documentContent.value, {
    type: DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM,
    options: sourceOptionsFor(DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM),
  })
}

function normalizeName(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim()
}

const markerFieldDefinitions = Object.freeze({
  asignatura: { key: 'subject', label: 'Asignatura', type: 'subject', placeholder: 'Matemáticas II' },
  subject: { key: 'subject', label: 'Asignatura', type: 'subject', placeholder: 'Matemáticas II' },
  titulo: { key: 'title', label: 'Título', type: 'text', placeholder: 'Recuperación -- 2ª Evaluación' },
  title: { key: 'title', label: 'Título', type: 'text', placeholder: 'Recuperación -- 2ª Evaluación' },
  fecha: { key: 'date', label: 'Fecha', type: 'date', placeholder: '' },
  date: { key: 'date', label: 'Fecha', type: 'date', placeholder: '' },
  grupo: { key: 'course', label: 'Grupo', type: 'group', placeholder: '2ºBTO B' },
  curso: { key: 'course', label: 'Grupo', type: 'group', placeholder: '2ºBTO B' },
  course: { key: 'course', label: 'Grupo', type: 'group', placeholder: '2ºBTO B' },
})

function markerFieldDefinition(name, argument) {
  const normalized = normalizeName(name)
  const known = markerFieldDefinitions[normalized]
  if (known) return { ...known, argument }
  const key = normalized.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `field_${argument}`
  return { key, label: String(name || key).trim(), type: 'text', placeholder: '', argument }
}

// Compatibilidad con plantillas creadas antes de que las herramientas se
// declarasen mediante comentarios `% neope:tool`. Si la plantilla define uno
// de estos comandos pero aún no contiene su declaración explícita, lo
// inferimos de forma local; la plantilla sigue siendo la fuente de la verdad.
function inferTemplateTools(code = '') {
  const defines = (command) => new RegExp(
    `\\\\(?:newcommand|renewcommand|providecommand)\\*?\\s*(?:\\{\\s*)?\\\\${command}\\s*(?:\\})?|\\\\def\\s*\\\\${command}\\b`,
  ).test(code)
  const tools = []
  if (defines('obligatorios')) tools.push({
    id: 'obligatorios',
    label: 'Obligatorios',
    description: 'Inicia una sección de ejercicios obligatorios',
    behavior: 'required-section',
    code: '\\obligatorios',
  })
  if (defines('optativos')) tools.push({
    id: 'optativos',
    label: 'Optatividad',
    description: 'Inicia una sección de ejercicios optativos',
    behavior: 'optional-section',
    code: '\\optativos{{{countWord}}}{{{availableWord}}}',
    arguments: [{ key: 'count', label: 'Ejercicios a elegir', type: 'number', default: 1, min: 1 }],
  })
  if (defines('salto')) tools.push({
    id: 'salto-pagina',
    label: 'Salto de página',
    description: 'Inserta un salto de página',
    behavior: 'page-break',
    code: '\\salto',
  })
  if (defines('tipo')) tools.push({
    id: 'seccion',
    label: 'Sección',
    description: 'Añade un separador a la colección de ejercicios',
    code: '\\tipo{{{title}}}',
    arguments: [{ key: 'title', label: 'Título', type: 'text', default: '' }],
  })
  // Legacy collection templates already wrap the exercise list in multicols.
  // The package provides \columnbreak even though the template does not define it.
  if (/\\(?:new|renew)environment\s*\{ejercicios\}[\s\S]{0,500}?\\begin\s*\{multicols\}/.test(uncommentedTemplateCode(code))) tools.push({
    id: 'salto-columna',
    label: 'Salto de columna',
    description: 'Pasa el siguiente ejercicio o las soluciones a la siguiente columna.',
    icon: 'mdi-view-column-outline',
    behavior: 'column-break',
    code: '\\columnbreak',
  })
  return tools
}

function parseTemplateMarkers(code = '') {
  const markers = [...code.matchAll(/%%\s*([^%\r\n]+?)\s*%%/g)]
    .filter((marker) => code[marker.index - 1] !== '%' && code[marker.index + marker[0].length] !== '%')
  const fields = []
  let command = ''

  markers.forEach((marker) => {
    const beforeMarker = code.slice(0, marker.index)
    const commandMatches = [...beforeMarker.matchAll(/\\newcommand\s*\{\\([A-Za-z@]+)\}(?:\[(\d+)\])?/g)]
    const enclosingCommand = commandMatches[commandMatches.length - 1]?.[1] || ''
    if (!command && enclosingCommand) command = enclosingCommand

    const lineStart = beforeMarker.lastIndexOf('\n') + 1
    const linePrefix = code.slice(lineStart, marker.index)
    const argumentsOnLine = [...linePrefix.matchAll(/#(\d+)/g)].map((match) => Number(match[1]))
    const names = marker[1].split(',').map((name) => name.trim()).filter(Boolean)

    names.forEach((name, index) => {
      const argument = argumentsOnLine[index]
      if (!argument) return
      fields.push(markerFieldDefinition(name, argument))
    })
  })

  const uniqueFields = []
  const seen = new Set()
  fields.sort((left, right) => left.argument - right.argument).forEach((field) => {
    const identity = `${field.argument}:${field.key}`
    if (seen.has(identity)) return
    seen.add(identity)
    uniqueFields.push(field)
  })
  return { command, fields: uniqueFields }
}

function parseLegacyTemplateMetadata(code = '') {
  try {
    const markerMetadata = parseTemplateMarkers(code)
    const fields = markerMetadata.fields
    const explicitTools = [...code.matchAll(/^\s*%\s*neope:tool\s+(\{.*\})\s*$/gm)]
      .flatMap((match) => {
        try { return [JSON.parse(match[1])] } catch { return [] }
      })
    const compactTools = [...code.matchAll(/^\s*%%%\s*([^,\n]+),([^,\n]+),(.+?)\s*$/gm)].flatMap((match) => {
      const label = match[1].trim()
      const description = match[2].trim()
      let latex = match[3].trim().replace(/\s*%%%\s*$/, '').trim()
      if (!latex.startsWith('\\')) return []
      const argumentsList = []
      latex = latex.replace(/\{([^{}]+)\}/g, (source, argumentLabel) => {
        if (/^[A-Za-z@*]+$/.test(argumentLabel) && /^\\begin/.test(latex) && argumentsList.length === 0) return source
        const key = normalizeName(argumentLabel).replace(/[^a-z0-9]+/g, '-') || `arg${argumentsList.length + 1}`
        argumentsList.push({ key, label: argumentLabel.trim(), type: 'text', default: '' })
        return `{{{${key}}}}`
      })
      const environment = match[3].trim().match(/^\\begin\{([^{}]+)\}/)?.[1]
      return [{
        id: normalizeName(label).replace(/[^a-z0-9]+/g, '-') || `tool-${explicitTools.length + argumentsList.length}`,
        label,
        description,
        kind: environment ? 'environment' : 'command',
        ...(environment ? { begin: latex, end: `\\end{${environment}}` } : { code: latex }),
        arguments: argumentsList,
      }]
    })
    const declaredTools = [
      ...explicitTools,
      ...compactTools,
      ...inferTemplateTools(code).filter((tool) => !explicitTools.some((declared) => declared?.id === tool.id)),
    ]
    const tools = declaredTools
      .filter((tool) => tool?.id && (tool.code || tool.command || tool.begin || tool.environment))
      .map((tool) => ({
        id: String(tool.id),
        label: tool.label || tool.name || tool.id,
        description: tool.description || 'Inserta un bloque LaTeX en el documento.',
        icon: tool.icon || 'mdi-tools',
        kind: tool.kind === 'environment' || tool.begin || tool.environment ? 'environment' : 'command',
        behavior: tool.behavior || '',
        code: tool.code || (tool.command ? `\\${String(tool.command).replace(/^\\/, '')}` : ''),
        begin: tool.begin || (tool.environment ? `\\begin{${tool.environment}}` : ''),
        end: tool.end || (tool.environment ? `\\end{${tool.environment}}` : ''),
        arguments: Array.isArray(tool.arguments) ? tool.arguments.filter((argument) => argument?.key && argument?.label).map((argument) => ({
          key: String(argument.key),
          label: String(argument.label),
          type: argument.type || 'text',
          default: argument.default,
          min: argument.min,
          max: argument.max,
        })) : [],
      }))
    if (!fields.length && !tools.length) return null
    return {
      name: 'Documento',
      command: markerMetadata.command || 'logo',
      tools,
      fields,
    }
  } catch (error) {
    console.warn('Metadatos de plantilla no válidos:', error)
    return null
  }
}

const documentTemplates = computed(() => {
  const sources = [...props.templates]
  storedTemplateSnapshots.value.forEach((stored) => {
    if (!sources.some((template) => template.archivo === stored.archivo)) sources.push({ ...stored, id: stored.key || stored.archivo })
  })
  return sources.flatMap((template) => {
    if (isInternalTemplate(template)) return []
    let metadata
    let adapted
    try {
      adapted = upgradeExerciseParagraphSpacing(upgradeExerciseCollectionHeader(template, standardExerciseTemplate))
      const converted = migrateDocumentTemplate(adapted)
      metadata = readDocumentTemplate(converted.codigo, parseLegacyTemplateMetadata(converted.codigo))
    } catch (error) {
      console.warn(`Plantilla ${template.nombre}:`, error)
      return []
    }
    return [{
      ...adapted,
      key: template.id || template.archivo,
      metadata: {
        ...metadata,
        name: template.nombre || 'Documento',
      },
    }]
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
})

const selectedTemplate = computed(() => documentTemplates.value.find((template) => template.key === selectedTemplateKey.value) || null)
const selectedMetadata = computed(() => selectedTemplate.value?.metadata || defaultMetadata)
const selectedTemplates = computed(() => selectedTemplateKeys.value
  .map((key) => documentTemplates.value.find((template) => template.key === key))
  .filter(Boolean))
const requiresExercises = computed(() => selectedTemplates.value.some((template) => template.metadata.content === 'exercises'))
const isReadyMadeResource = computed(() => selectedTemplates.value.length > 0 && selectedTemplates.value.every((template) => template.metadata.allowEmptyContent === true))
const isDirectLatexResource = computed(() => isReadyMadeResource.value || (selectedTemplates.value.length === 1 && selectedTemplates.value[0].metadata.fullDocument === true))
const supportsAssessment = computed(() => selectedTemplates.value.some((template) => template.metadata.assessment))
const levelOptions = [...new Set(mathSubjects.map((subject) => subject.course))]

function generationLatexCapabilities() {
  const packages = new Set()
  const commands = new Set()
  const environments = new Set(['center', 'tabular', 'array', 'minipage', 'itemize', 'enumerate', 'tikzpicture'])
  selectedTemplates.value.forEach((template) => {
    const code = String(template?.codigo || '')
    for (const match of code.matchAll(/\\usepackage(?:\[[^\]]*\])?\{([^}]+)\}/g)) {
      match[1].split(',').map((name) => name.trim()).filter(Boolean).forEach((name) => packages.add(name))
    }
    for (const match of code.matchAll(/\\(?:newcommand|renewcommand|providecommand)\s*\{?\\([A-Za-z@]+)\}?/g)) {
      commands.add(`\\${match[1]}`)
    }
    for (const match of code.matchAll(/\\(?:newenvironment|renewenvironment)\s*\{([^}]+)\}/g)) {
      environments.add(match[1].trim())
    }
  })
  return {
    packages: [...packages].slice(0, 80),
    customCommands: [...commands].slice(0, 120),
    environments: [...environments].slice(0, 80),
    standardConstructs: ['\\rule', '\\vspace', '\\hspace', '\\parbox', '\\makebox', '\\fbox', '\\framebox', '\\raisebox', 'tabular', 'minipage', 'TikZ'],
    headerFields: unifiedFields.value.filter((field) => Number.isFinite(field.argument)).map((field) => ({
      key: field.key,
      label: field.label,
      value: String(fieldValues[field.key] || '').trim(),
    })),
    headerInvocations: selectedTemplates.value.map((template) => ({
      template: template.nombre || template.metadata?.name || template.archivo,
      latex: headerCode(template),
    })),
  }
}

const previewTemplate = computed(() => selectedTemplates.value.find((template) => template.key === selectedPreviewTemplateKey.value)
  || selectedTemplates.value.find((template) => template.key === lastDocumentPreviewKey.value)
  || selectedTemplates.value[0]
  || selectedTemplate.value)
const unifiedFields = computed(() => {
  const result = []
  const seen = new Set()
  selectedTemplates.value.forEach((template) => template.metadata.fields.forEach((field) => {
    if (field.hidden || field.key === 'includeCriteria') return
    const identity = canonicalFieldKey(field.key)
    if (seen.has(identity)) {
      const existing = result.find((item) => item.key === identity)
      existing.required ||= field.required
      return
    }
    seen.add(identity)
    result.push({ ...field, unifiedKey: field.key })
  }))
  return result.sort((a, b) => (Number.isFinite(a.argument) ? a.argument : Number.MAX_SAFE_INTEGER)
    - (Number.isFinite(b.argument) ? b.argument : Number.MAX_SAFE_INTEGER))
})
const groupOptions = computed(() => {
  const seen = new Set()
  return props.groups.flatMap((group) => {
    const name = String(group?.nombre || group?.title || '').trim()
    if (!name || seen.has(name)) return []
    seen.add(name)
    return [{
      id: group.id || null,
      title: name,
      value: name,
      course: group.curso || matchCourse(name),
      subject: group.asignatura || group.subtitle || '',
      subjectId: group.subjectId || null,
      studentCount: group.studentsLoaded && Array.isArray(group.alumnos)
        ? group.alumnos.length
        : Number(group.studentCount) || 0,
    }]
  }).sort((left, right) => left.title.localeCompare(right.title, 'es', { numeric: true }))
})
const subjectOptions = computed(() => [...new Set(mathSubjects.filter((subject) => !fieldValues.level || subject.course === fieldValues.level).map((subject) => subject.title))])
const selectedGroupOption = computed(() => {
  const groupField = unifiedFields.value.find((field) => field.type === 'group' || field.type === 'course' || field.key === 'course')
  return groupOptions.value.find((group) => group.value === fieldValues[groupField?.key]) || null
})
const effectiveAssessmentGroupId = computed(() => selectedGroupOption.value?.id || documentAssessment.groupId || null)
const assessmentGroupOption = computed(() => groupOptions.value.find((group) => group.id === effectiveAssessmentGroupId.value) || null)

function summaryFieldValue(values, aliases) {
  const entries = Object.entries(values || {})
  for (const alias of aliases) {
    if (values?.[alias] !== undefined && String(values[alias]).trim()) return String(values[alias]).trim()
    const normalizedAlias = normalizeName(alias)
    const entry = entries.find(([key, value]) => normalizeName(key) === normalizedAlias && String(value || '').trim())
    if (entry) return String(entry[1]).trim()
  }
  return ''
}

function buildDocumentSummary(values = {}, curriculum = {}, storedGroup = null) {
  const groupName = summaryFieldValue(values, ['course', 'curso', 'group', 'grupo']) || storedGroup?.name || storedGroup?.title || ''
  const liveGroup = groupOptions.value.find((group) => group.value === groupName)
  const group = liveGroup || storedGroup
  const subject = summaryFieldValue(values, ['subject', 'asignatura'])
    || group?.subject
    || mathSubjects.find((item) => item.id === curriculum?.subjectId)?.title
    || ''
  const title = summaryFieldValue(values, ['title', 'titulo'])
  const rawDate = summaryFieldValue(values, ['date', 'fecha'])
  const count = Number(group?.studentCount)
  return {
    group: groupName,
    studentCount: Number.isFinite(count) ? count : null,
    items: [
      subject ? { key: 'subject', label: 'Asignatura', value: subject, icon: 'mdi-function-variant' } : null,
      title ? { key: 'title', label: 'Documento', value: title, icon: 'mdi-file-document-outline' } : null,
      rawDate ? { key: 'date', label: 'Fecha', value: formatDocumentDate(rawDate).replaceAll('/', ' / '), icon: 'mdi-calendar-blank-outline' } : null,
    ].filter(Boolean),
  }
}

const workflowDocumentSummary = computed(() => buildDocumentSummary(fieldValues, documentCurriculum.value, selectedGroupOption.value))
const viewerDocumentSummary = computed(() => buildDocumentSummary(
  viewedDocument.value?.campos || {},
  viewedDocument.value?.curriculum || {},
  viewedDocument.value?.groupContext || null,
))
const currentAcademicYear = computed(() => {
  const today = new Date()
  const startYear = today.getMonth() >= 7 ? today.getFullYear() : today.getFullYear() - 1
  return `${startYear}-${startYear + 1}`
})
const currentCenter = computed(() => {
  const centers = Array.isArray(props.teacherProfile?.centros) ? props.teacherProfile.centros : []
  if (!centers.length) return null
  const normalizedYear = currentAcademicYear.value.replace(/\D/g, '')
  return centers.find((center) => String(center.curso || '').replace(/\D/g, '') === normalizedYear) || centers[0]
})
const centerOptions = computed(() => (props.teacherProfile?.centros || []).map((center) => center.centro).filter(Boolean))
const selectedCenter = computed(() => fieldValues.center
  ? (props.teacherProfile?.centros || []).find((center) => center.centro === fieldValues.center) || null
  : currentCenter.value)
const currentCenterLogo = computed(() => selectedCenter.value?.imagenes?.find((image) => image?.url)?.url || '')
const utilitySheets = Object.freeze([
  { key: 'blanca', name: 'Hoja de examen - Blanca', description: 'Anverso en blanco', code: blankExamSheet },
  { key: 'cuadriculada', name: 'Hoja de examen - Cuadriculada', description: 'Cuadrícula en ambas caras', code: gridExamSheet },
  { key: 'reverso', name: 'Hoja de examen - Reverso cuadriculado', description: 'Anverso blanco · reverso cuadriculado', code: reverseGridExamSheet },
])
const utilityPdfs = reactive({})
const utilityBusy = reactive({})
const utilityPreviewFailed = reactive({})
const utilityError = ref('')
const utilityPending = new Map()
let utilityDisposed = false
const utilityCenterSignature = computed(() => JSON.stringify([
  currentCenter.value?.centro || '',
  currentCenter.value?.imagenes?.find((image) => image?.url)?.url || '',
]))

async function utilityPdf(sheet) {
  const signature = utilityCenterSignature.value
  const cached = utilityPdfs[sheet.key]
  if (cached?.signature === signature) return cached
  const pendingKey = sheet.key + ':' + signature
  if (utilityPending.has(pendingKey)) return utilityPending.get(pendingKey)
  const job = (async () => {
    const center = currentCenter.value
    if (!center?.centro) throw new Error('Configura primero el centro actual en tu perfil.')
    const metadata = readDocumentTemplate(sheet.code)
    const latexText = (value) => String(value).replace(/[\\{}%$&#_^~]/g, (character) => ({
      '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '%': '\\%', '$': '\\$',
      '&': '\\&', '#': '\\#', '_': '\\_', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
    })[character])
    const valueFor = (field) => field.type === 'center' ? latexText(center.centro) : ''
    const code = [sheet.code, renderTemplateWrapper(metadata.before, metadata, valueFor), renderTemplateWrapper(metadata.after, metadata, valueFor)].join('\n')
    const { preamble, body } = splitFinalDocumentCode(code)
    const assets = {}
    const logo = center?.imagenes?.find((image) => image?.url)?.url
    if (logo) assets['logo.png'] = await grayscaleLogoAsset(logo)
    const preambleName = 'utility-' + sheet.key + '-' + crypto.randomUUID() + '.tex'
    await compilerRequest('/preambles', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: preambleName, content: preamble }),
    })
    const response = await compilerRequest('/compile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: body, preamble_name: preambleName, assets }),
    })
    const blob = await response.blob()
    const entry = { name: sheet.name, blob, signature }
    if (!utilityDisposed && signature === utilityCenterSignature.value) {
      if (utilityPdfs[sheet.key]?.url) URL.revokeObjectURL(utilityPdfs[sheet.key].url)
      entry.url = URL.createObjectURL(blob)
      utilityPdfs[sheet.key] = entry
      utilityPreviewFailed[sheet.key] = ''
    }
    return entry
  })()
  utilityPending.set(pendingKey, job)
  try { return await job } finally { utilityPending.delete(pendingKey) }
}

async function useUtilitySheet(sheet, action) {
  utilityBusy[sheet.key] = true
  utilityError.value = ''
  try {
    const entry = await utilityPdf(sheet)
    if (action === 'view') {
      resetWorkflow()
      const previewEntry = { ...entry, templateKey: 'utility-' + sheet.key, utility: true, url: URL.createObjectURL(entry.blob) }
      viewedDocument.value = { campos: { title: sheet.name } }
      previewDocuments.value = [previewEntry]
      selectedPreviewTemplateKey.value = previewEntry.templateKey
      previewUrl.value = previewEntry.url
      mode.value = 'viewer'
    } else await downloadGeneratedDocument(entry)
  } catch (error) {
    utilityError.value = 'No se ha podido preparar ' + sheet.name + ': ' + (error.message || 'error de compilación')
  } finally {
    utilityBusy[sheet.key] = false
  }
}

async function prepareUtilitySheets(signature = utilityCenterSignature.value, currentMode = mode.value) {
  if (currentMode !== 'library' || !currentCenter.value || !auth.currentUser) return
  for (const sheet of utilitySheets) {
    if (utilityDisposed || signature !== utilityCenterSignature.value || mode.value !== 'library') break
    try { await utilityPdf(sheet) } catch { utilityPreviewFailed[sheet.key] = signature }
  }
}
watch([utilityCenterSignature, mode], ([signature, currentMode]) => {
  void prepareUtilitySheets(signature, currentMode)
})
const teacherSignatureImages = computed(() => (Array.isArray(props.teacherProfile?.firmas) ? props.teacherProfile.firmas : [])
  .filter((image) => image?.url))
const filteredDocuments = computed(() => {
  const query = normalizeName(props.libraryQuery)
  const all = [...drafts.value, ...documents.value]
  if (!query) return all
  return all.filter((documentData) => normalizeName([
    documentData.plantilla?.nombre,
    ...documentCardTemplates(documentData),
    documentCardTitle(documentData),
    ...Object.values(documentData.campos || {}),
  ].join(' ')).includes(query))
})
function flattenDocumentBlocks(blocks = []) {
  return (Array.isArray(blocks) ? blocks : []).flatMap((block) => [
    block,
    ...(block?.type === 'tool' ? flattenDocumentBlocks(block.children) : []),
  ])
}

function mapDocumentBlocks(blocks = [], mapper) {
  return blocks.map((block) => {
    const mapped = mapper(block)
    return mapped?.type === 'tool'
      ? { ...mapped, children: mapDocumentBlocks(mapped.children || [], mapper) }
      : mapped
  })
}

const selectedExercises = computed(() => flattenDocumentBlocks(exerciseQueue.value).filter((item) => item.type !== 'tool'))
const practiceMapSubjectId = computed(() => documentCurriculum.value.subjectId || selectedGroupOption.value?.subjectId || '')
const practiceMapSubjectNodes = computed(() => {
  const ids = props.subjectSelections[practiceMapSubjectId.value]
  return Array.isArray(ids) ? normalizeHierarchySelection(props.conceptNodes, ids) : props.conceptNodes.map((node) => node.id)
})
const practiceMapNodes = computed(() => {
  const allowed = new Set(practiceMapSubjectNodes.value)
  return props.conceptNodes.filter((node) => allowed.has(node.id))
})

function practiceTerminalConcepts(ids) {
  const nodes = practiceMapNodes.value
  const valid = new Set(nodes.map((node) => node.id))
  const requested = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => valid.has(id)))]
  const specific = requested.filter((id) => !requested.some((other) => other !== id && trainingConceptAncestors(other, nodes).includes(id)))
  return terminalConceptsForSelection(specific, nodes)
}

async function exercisePracticeConcepts() {
  const exercises = new Map(props.exercises.map((exercise) => [exercise.id, exercise]))
  const missing = [...new Set(selectedExercises.value.filter((item) => !item.snapshot && !exercises.has(item.exerciseId)).map((item) => item.exerciseId))]
  const loaded = await Promise.all(missing.map(async (id) => {
    const snapshot = await getDoc(doc(db, 'ejercicios', id))
    if (!snapshot.exists()) throw new Error('No se encuentra uno de los ejercicios seleccionados.')
    return [id, { id, ...snapshot.data() }]
  }))
  loaded.forEach(([id, exercise]) => exercises.set(id, exercise))
  for (const reference of selectedExercises.value) {
    const source = reference.snapshot || exercises.get(reference.exerciseId)
    if (!source || !resolveDocumentExerciseVersion(source, reference)) throw new Error('No se encuentra una de las versiones seleccionadas. No se puede regenerar el mapa completo.')
  }
  return practiceTerminalConcepts(upcomingExamConceptIds({ content: serializeDocumentContent(documentContent.value) }, exercises))
}

async function openPracticeMap() {
  practiceMapDialog.value = true
  practiceMapLoading.value = true
  practiceMapError.value = ''
  try {
    practiceMapAutomatic.value = !Array.isArray(documentAssessment.practiceConceptIds)
    practiceMapSelection.value = practiceMapAutomatic.value
      ? await exercisePracticeConcepts()
      : practiceTerminalConcepts(documentAssessment.practiceConceptIds)
  } catch (error) { practiceMapError.value = error.message || 'No se han podido cargar los contenidos del documento.' }
  finally { practiceMapLoading.value = false }
}

function togglePracticeMapConcept(id) {
  practiceMapSelection.value = toggleTerminalConceptSelection(practiceMapSelection.value, id, practiceMapNodes.value)
  practiceMapAutomatic.value = false
}

async function regeneratePracticeMap() {
  practiceMapLoading.value = true
  practiceMapError.value = ''
  try { practiceMapSelection.value = await exercisePracticeConcepts(); practiceMapAutomatic.value = true }
  catch (error) { practiceMapError.value = error.message || 'No se han podido recuperar los contenidos de los ejercicios.' }
  finally { practiceMapLoading.value = false }
}

async function savePracticeMap() {
  if (practiceMapSaving.value || practiceMapLoading.value || practiceMapError.value) return
  const value = practiceMapAutomatic.value ? null : [...practiceMapSelection.value]
  practiceMapSaving.value = true
  try {
    if (mode.value === 'viewer' && selectedDocumentId.value) {
      await setDoc(doc(db, 'documentos', selectedDocumentId.value), { assessment: { practiceConceptIds: value } }, { merge: true })
      if (viewedDocument.value) viewedDocument.value = { ...viewedDocument.value, assessment: { ...viewedDocument.value.assessment, practiceConceptIds: value } }
      const saved = documents.value.find((entry) => entry.id === selectedDocumentId.value)
      if (saved) saved.assessment = { ...saved.assessment, practiceConceptIds: value }
    }
    documentAssessment.practiceConceptIds = value
    if (mode.value === 'viewer') markDocumentBaseline()
    practiceMapDialog.value = false
  } catch (error) { practiceMapError.value = error.message || 'No se han podido guardar los contenidos.' }
  finally { practiceMapSaving.value = false }
}
const documentTools = computed(() => {
  if (!selectedTemplates.value.length) return []
  const definitions = selectedTemplates.value.map((template) => new Map((template.metadata.tools || []).map((tool) => [tool.id, tool])))
  // Las herramientas pertenecen a cada plantilla. Al combinar varias plantillas
  // no debemos ocultarlas por exigir que todas declaren exactamente el mismo
  // conjunto: basta con que una plantilla seleccionada la defina. `toolCode`
  // ya utiliza la definición específica de cada plantilla cuando existe.
  const ids = [...new Set(definitions.flatMap((tools) => [...tools.keys()]))]
  return ids.map((id) => {
    const base = definitions.find((tools) => tools.has(id))?.get(id)
    return {
      ...base,
      templateDefinitions: Object.fromEntries(selectedTemplates.value.map((template, index) => [template.key, definitions[index].get(id)])),
    }
  }).filter((tool) => tool?.id)
})
const assessmentFieldsComplete = computed(() => !documentAssessment.evaluable
  || Boolean(effectiveAssessmentGroupId.value && documentAssessment.shortName.trim()))
const requiredFieldsComplete = computed(() => Boolean(selectedTemplate.value)
  && selectedTemplates.value.length > 0
  && unifiedFields.value.every((field) => field.required === false || field.type === 'checkbox' || String(fieldValues[field.key] ?? '').trim())
  && assessmentFieldsComplete.value)
function stepComplete(step) {
  if (step === 1) return requiredFieldsComplete.value
  if (step === 2) {
    const type = documentContent.value.source.type
    if (type === DOCUMENT_CONTENT_SOURCE_TYPES.EXERCISE_BANK) return selectedExercises.value.length > 0
    if (type === DOCUMENT_CONTENT_SOURCE_TYPES.LATEX) return Boolean(sourceLatexCode.value.trim()) || selectedTemplates.value.every((template) => template.metadata.allowEmptyContent === true)
    if ([DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(type)) {
      return Boolean(sourceLatexCode.value.trim() || sourceFiles.value.length)
    }
    return Boolean(documentCurriculum.value.subjectId && documentCurriculum.value.conceptIds?.length)
  }
  if (step === 3) return previewDocuments.value.length > 0
  return false
}
const canContinue = computed(() => stepComplete(currentStep.value))
function canAccessStep(step) {
  if (!Number.isInteger(step) || step < 1 || step > lastStep.value || isCompiling.value || isSaving.value || isGeneratingContent.value || documentVariation.state.busy) return false
  if (step <= currentStep.value) return true
  return steps.value.filter((item) => item.number < step).every((item) => stepComplete(item.number))
}
const contentCanGenerate = computed(() => {
  const type = documentContent.value.source.type
  if (type === DOCUMENT_CONTENT_SOURCE_TYPES.EXERCISE_BANK) return selectedExercises.value.length > 0
  if (type === DOCUMENT_CONTENT_SOURCE_TYPES.LATEX) return Boolean(sourceLatexCode.value.trim())
  if ([DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(type)) return Boolean(sourceLatexCode.value.trim() || sourceFiles.value.length)
  return Boolean(documentCurriculum.value.subjectId && documentCurriculum.value.conceptIds?.length)
})
const workflowState = computed(() => ({
  mode: mode.value,
  step: currentStep.value,
  canContinue: canContinue.value,
  canGoBack: currentStep.value > 1,
  isCompiling: isCompiling.value || isGeneratingContent.value || documentVariation.state.busy,
  isSaving: isSaving.value,
  totalSteps: lastStep.value,
  canSave: currentStep.value === lastStep.value && Boolean(previewUrl.value) && !isCompiling.value,
  dirty: ['editor', 'viewer'].includes(mode.value) && Boolean(documentEditorBaseline.value) && documentFingerprint() !== documentEditorBaseline.value,
}))

function documentFingerprint() {
  return JSON.stringify({
    selectedTemplateKeys: selectedTemplateKeys.value,
    fields: { ...fieldValues },
    assessment: { ...documentAssessment },
    curriculum: documentCurriculum.value,
    content: serializeDocumentContent(documentContent.value),
    sourceLatex: sourceLatexDraft.value,
    finalCodes: { ...finalCodes },
    generationInstructions: generationInstructions.value,
  })
}

function draftCollection(uid = auth.currentUser?.uid) {
  return uid ? collection(db, 'teachers', uid, 'documentDrafts') : null
}

function captureDraft() {
  return {
    selectedDocumentId: selectedDocumentId.value, createdAt: createdAt.value, creationContext: creationContext.value,
    selectedTemplateKeys: [...selectedTemplateKeys.value], selectedTemplateLabels: selectedTemplates.value.map((template) => ({ key: template.key, nombre: template.nombre || template.metadata.name || template.archivo })), selectedPreviewTemplateKey: selectedPreviewTemplateKey.value,
    fields: { ...fieldValues }, assessment: { ...documentAssessment }, curriculum: { ...documentCurriculum.value },
    searchStatus: { completeness: exerciseCompleteness.value, publication: exercisePublication.value, solution: exerciseSolution.value },
    content: serializeDocumentContent(documentContent.value), sourceLatex: sourceLatexDraft.value,
    finalCodes: { ...finalCodes }, documentCode: documentCode.value, documentCodeNeedsRegeneration: documentCodeNeedsRegeneration.value,
    currentStep: currentStep.value, maxVisitedStep: maxVisitedStep.value, optionalRequiredCount: optionalRequiredCount.value, generationInstructions: generationInstructions.value,
    sourceFiles: sourceFiles.value.map((file) => ({ id: file.id, name: file.name, compilerName: file.compilerName, contentType: file.contentType || '', size: Number(file.size) || 0, path: file.path || '', url: file.url || '', file: file.file || null })),
  }
}

async function saveDraft() {
  clearTimeout(draftTimer)
  if (restoringDraft || mode.value !== 'editor' || !workflowState.value.dirty) return true
  const uid = auth.currentUser?.uid
  const draftsRef = draftCollection(uid)
  if (!draftsRef) { draftError.value = 'Inicia sesión para guardar el borrador.'; return false }
  const id = activeDraftId.value || doc(draftsRef).id
  activeDraftId.value = id
  const state = captureDraft()
  const title = String(state.fields.title || state.fields.titulo || state.fields.subject || state.fields.asignatura || 'Documento sin título')
  const save = async () => {
    const files = []
    for (const file of state.sourceFiles) {
      let { path, url } = file
      if (file.file && !path) {
        path = `teachers/${uid}/documentDrafts/${id}/${file.id}`
        await uploadBytes(storageRef(storage, path), file.file, { contentType: file.contentType || file.file.type || 'application/octet-stream' })
        url = await getDownloadURL(storageRef(storage, path))
        if (activeDraftId.value === id) {
          const current = sourceFiles.value.find((entry) => entry.id === file.id && entry.file === file.file)
          if (current) { current.path = path; current.url = url }
        }
      }
      files.push({ id: file.id, name: file.name || '', compilerName: file.compilerName || '', contentType: file.contentType, size: file.size, path, url })
    }
    state.sourceFiles = files
    if (state.content?.source?.options && files.length) state.content.source.options.files = files
    const clean = JSON.parse(JSON.stringify({ state, title, updatedAt: new Date().toISOString() }))
    await setDoc(doc(draftsRef, id), clean)
    if (auth.currentUser?.uid === uid) {
      drafts.value = [{ id, isDraft: true, ...clean, campos: clean.state.fields, curriculum: clean.state.curriculum }, ...drafts.value.filter((item) => item.id !== id)]
      draftError.value = ''
    }
  }
  const result = draftWrites.catch(() => {}).then(save)
  draftWrites = result
  try { await result; return true } catch (error) { draftError.value = 'No se ha podido guardar el borrador. Comprueba la conexión y vuelve a intentarlo.'; console.error('Error al guardar borrador:', error); return false }
}

async function loadDrafts() {
  const reference = draftCollection()
  if (!reference) return
  try {
    const snapshot = await getDocs(reference)
    drafts.value = snapshot.docs.map((item) => ({ id: item.id, isDraft: true, ...item.data(), campos: item.data().state?.fields || {}, curriculum: item.data().state?.curriculum || {} })).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  } catch (error) { draftError.value = 'No se han podido cargar los borradores.'; console.error('Error al cargar borradores:', error) }
}

async function editDraft(draft) {
  const state = draft.state || {}
  try { await props.ensureExercises(flattenDocumentBlocks(state.content?.blocks || []).map((block) => block.exerciseId).filter(Boolean)) }
  catch (error) { draftError.value = 'No se han podido cargar los ejercicios del borrador.'; console.error(error); return }
  restoringDraft = true
  resetWorkflow()
  activeDraftId.value = draft.id
  selectedDocumentId.value = state.selectedDocumentId || null
  createdAt.value = state.createdAt || null
  creationContext.value = state.creationContext || null
  selectedTemplateKeys.value = Array.isArray(state.selectedTemplateKeys) ? state.selectedTemplateKeys : []
  selectedTemplateKey.value = selectedTemplateKeys.value[0] || ''
  selectedPreviewTemplateKey.value = state.selectedPreviewTemplateKey || selectedTemplateKey.value
  Object.assign(fieldValues, state.fields || {})
  Object.assign(documentAssessment, state.assessment || {})
  documentCurriculum.value = { ...emptyCurriculum(), ...(state.curriculum || {}) }
  exerciseCompleteness.value = state.searchStatus?.completeness || 'all'
  exercisePublication.value = state.searchStatus?.publication || 'all'
  exerciseSolution.value = state.searchStatus?.solution || 'all'
  Object.assign(appliedExerciseStatus, { completeness: exerciseCompleteness.value, publication: exercisePublication.value, solution: exerciseSolution.value, competencial: Boolean(documentCurriculum.value.competencial) })
  documentContent.value = createDocumentContent(state.content || {})
  sourceLatexDraft.value = state.sourceLatex || ''
  generationInstructions.value = state.generationInstructions || ''
  sourceFiles.value = (state.sourceFiles || []).map((file) => ({ ...file, previewUrl: file.url || '', file: null }))
  Object.assign(finalCodes, state.finalCodes || {})
  documentCode.value = state.documentCode || ''
  documentCodeNeedsRegeneration.value = state.documentCodeNeedsRegeneration !== false
  optionalRequiredCount.value = state.optionalRequiredCount || 1
  currentStep.value = Math.min(Number(state.currentStep) || 1, 2)
  maxVisitedStep.value = Math.max(currentStep.value, Math.min(Number(state.maxVisitedStep) || 1, 2))
  exerciseQueue.value.forEach((item) => { if (item.exerciseId) selectedVersions[item.exerciseId] = Math.max(0, queueVersionIndex(item)) })
  mode.value = 'editor'
  documentEditorBaseline.value = '__draft__'
  restoringDraft = false
}

watch(() => [mode.value, documentFingerprint(), currentStep.value, exerciseCompleteness.value, exercisePublication.value, exerciseSolution.value], () => {
  if (restoringDraft || mode.value !== 'editor' || !workflowState.value.dirty) return
  clearTimeout(draftTimer)
  draftTimer = setTimeout(() => { void saveDraft() }, 1200)
}, { flush: 'post' })

function markDocumentBaseline() {
  documentEditorBaseline.value = documentFingerprint()
}

watch(workflowState, (state) => emit('state-change', state), { immediate: true })
watch(selectedPreviewTemplateKey, (key) => {
  if (key && key !== ASSESSMENT_PREVIEW_KEY) lastDocumentPreviewKey.value = key
})

function onDocumentCurriculumUpdate(value) {
  documentCurriculum.value = { ...emptyCurriculum(), ...(value || {}) }
  syncCurriculumSource()
  invalidatePreview()
}

function conceptPath(nodeId) {
  const byId = new Map(props.conceptNodes.map((node) => [node.id, node]))
  const titles = []
  let current = byId.get(nodeId)
  while (current) {
    if (current.id !== 'matematicas') titles.unshift(current.title)
    current = current.parentId ? byId.get(current.parentId) : null
  }
  return titles.join(' · ')
}

function effectiveGenerationCurriculum() {
  const course = documentCurriculum.value.course || selectedGroupOption.value?.course || null
  const subject = mathSubjects.find((item) => item.id === documentCurriculum.value.subjectId)
    || mathSubjects.find((item) => item.id === selectedGroupOption.value?.subjectId)
    || matchSubject(selectedGroupOption.value?.subject || summaryFieldValue(fieldValues, ['subject', 'asignatura']), course)
  return {
    course: course || subject?.course || null,
    subjectId: subject?.id || null,
    subjectTitle: subject?.title || selectedGroupOption.value?.subject || summaryFieldValue(fieldValues, ['subject', 'asignatura']),
    conceptIds: [...new Set(documentCurriculum.value.conceptIds || [])],
  }
}

function generationConceptCatalog(curriculum) {
  const subjectIds = Array.isArray(props.subjectSelections?.[curriculum.subjectId])
    ? props.subjectSelections[curriculum.subjectId]
    : []
  const allowed = new Set([...subjectIds, ...curriculum.conceptIds])
  return props.conceptNodes
    .filter((node) => !allowed.size || allowed.has(node.id) || node.id === 'matematicas')
    .map((node) => ({
      id: node.id,
      title: node.title,
      path: conceptPath(node.id),
      selected: curriculum.conceptIds.includes(node.id),
    }))
}

function structureWithQueueMetrics(item, sourceStructure = null) {
  const structure = aggregateExerciseStructure(sourceStructure || queueStructure(item))
  const metrics = queueMetrics(item)
  if (structure.apartados.length) {
    structure.apartados.forEach((part, index) => {
      part.puntuacion = Number(metrics.apartados?.[index]?.puntuacion) || 0
      part.tiempo = Number(metrics.apartados?.[index]?.tiempo) || 0
    })
  } else {
    structure.puntuacion = Number(metrics.puntuacion) || 0
    structure.tiempo = Number(metrics.tiempo) || 0
  }
  return aggregateExerciseStructure(structure)
}

function generationExercisePayload(item) {
  const structure = structureWithQueueMetrics(item)
  const segments = structure.apartados.length
    ? structure.apartados.map((part, index) => ({
      segmentIndex: index,
      points: part.puntuacion,
      statement: part.enunciado,
      answer: part.respuesta,
      workedSolution: part.solucion,
      contentIds: part.contenidos || [],
      gradingCriteria: part.gradingCriteria || [],
    }))
    : [{
      segmentIndex: -1,
      points: structure.puntuacion,
      statement: structure.enunciado,
      answer: structure.respuesta,
      workedSolution: structure.solucion,
      contentIds: structure.contenidos || [],
      gradingCriteria: structure.gradingCriteria || [],
    }]
  return {
    sourceBlockId: item.blockId,
    latex: buildExerciseLatex(structure),
    segments,
  }
}

async function sourceFilesForAi() {
  const files = []
  let encodedSize = 0
  for (const source of sourceFiles.value.slice(0, 6)) {
    let blob = source.file || null
    if (!blob && source.url) {
      const response = await fetch(browserAssetUrl(source.url))
      if (!response.ok) throw new Error(`No se ha podido leer ${source.name}.`)
      blob = await response.blob()
    }
    if (!blob) continue
    const dataUrl = `data:${source.contentType || blob.type};base64,${binaryBase64(await blob.arrayBuffer())}`
    encodedSize += dataUrl.length
    if (encodedSize > 7_500_000) throw new Error('Los adjuntos superan el tamaño máximo de 7,5 MB para analizarlos con IA.')
    files.push({
      name: source.compilerName || source.name,
      mimeType: source.contentType || blob.type,
      dataUrl,
    })
  }
  return files
}

function revokeGeneratedSegmentArtifacts() {
  generatedSegmentArtifacts.forEach((artifact) => {
    if (artifact.url?.startsWith('blob:')) URL.revokeObjectURL(artifact.url)
  })
  generatedSegmentArtifacts.clear()
}

function segmentCompilerCode(code) {
  return `\\shorthandoff{<>}\n\\noindent\n\\hspace*{2.5mm}\n\\begin{minipage}{8.5cm}\n\\vspace*{2.5mm}\n${normalizeDisplayMathDelimiters(code).trim()}\n\\par\n\\vspace*{2.5mm}\n\\end{minipage}\n\\hspace*{2.5mm}`
}

function exercisePreambleTemplate() {
  return props.templates.find((template) => /(?:^|\/)ejercicio(?:\.tex)?$/i.test(template.archivo || ''))
    || props.templates.find((template) => /^ejercicio$/i.test(template.nombre || template.metadata?.name || ''))
    || null
}

async function compileGeneratedSegment(code, preambleName, assets) {
  const response = await compilerRequest('/compile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: segmentCompilerCode(normalizeAlignedLineBreaks(code)), preamble_name: preambleName, assets }),
  })
  return response.blob()
}

async function compileGeneratedSegmentPreviews(blocks) {
  const generatedBlocks = flattenDocumentBlocks(blocks).filter((block) => block.type !== 'tool' && block.snapshot)
  if (!generatedBlocks.length) return
  const template = exercisePreambleTemplate()
  if (!template) throw new Error('No se encuentra la plantilla «ejercicio» necesaria para crear la matriz de evaluación.')
  await compilerRequest('/preambles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: template.archivo, content: template.codigo }),
  })
  const assets = await documentAssets()
  revokeGeneratedSegmentArtifacts()
  for (const block of generatedBlocks) {
    const structure = aggregateExerciseStructure(block.snapshot.structure || versionStructure(block.snapshot, 0))
    const compileAndAttach = async (key, code, assign) => {
      if (!String(code || '').trim()) return
      const blob = await compileGeneratedSegment(code, template.archivo, assets)
      const url = URL.createObjectURL(blob)
      generatedSegmentArtifacts.set(`${block.exerciseId}:${key}`, { exerciseId: block.exerciseId, key, blob, url })
      assign(url)
    }
    await compileAndAttach('main-statement', buildExercisePartLatex(structure), (url) => {
      structure.pdfenunciado = url
    })
    if (!structure.apartados.length) {
      await compileAndAttach('main-solved', buildExercisePartLatex(structure, null, { includeSolutions: true }), (url) => {
        structure.pdfsolucion = url
        structure.pdfsolucioncompleto = url
      })
    } else {
      for (const [index, part] of structure.apartados.entries()) {
        await compileAndAttach(`part-${index}-solved`, buildExercisePartLatex(structure, index, { includeSolutions: true }), (url) => {
          part.pdfsolucion = url
        })
      }
    }
    block.snapshot.structure = aggregateExerciseStructure(structure)
  }
}

function generatedSnapshot(generated, curriculum, index) {
  const parts = (generated.parts || []).map((part) => ({
    id: globalThis.crypto?.randomUUID?.() || `part-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    enunciado: part.statement,
    respuesta: part.answer,
    solucion: part.workedSolution,
    puntuacion: part.points,
    tiempo: part.durationMinutes,
    contenidos: part.contentIds || [],
    gradingCriteria: (part.achievements || []).map(({ description, points }) => ({ description, points, source: 'ai', model: documentAiModel.value })),
  }))
  const structure = aggregateExerciseStructure({
    enunciado: generated.statement,
    respuesta: generated.answer,
    solucion: generated.workedSolution,
    puntuacion: generated.points,
    tiempo: generated.durationMinutes,
    apartadosEnv: parts.length ? generated.partsEnvironment : null,
    partsEnvironment: parts.length ? generated.partsEnvironment : null,
    apartados: parts,
    final: '',
    info: generated.info,
    contenidosGenerales: generated.contentIds || [],
    contenidos: generated.contentIds || [],
    gradingCriteria: (generated.achievements || []).map(({ description, points }) => ({ description, points, source: 'ai', model: documentAiModel.value })),
  })
  const id = `document-generated-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${index}`}`
  const code = buildExerciseLatex(structure)
  return {
    id,
    enunciado: code,
    codigo: code,
    structure,
    assessment: {
      segments: parts.length
        ? Object.fromEntries(parts.map((part, partIndex) => [part.id, generated.parts?.[partIndex]?.achievements || []]))
        : { exercise: generated.achievements || [] },
    },
    curriculum: {
      course: curriculum.course,
      subjectId: curriculum.subjectId,
      conceptIds: structure.contenidos,
      competencial: true,
    },
    autorEnunciado: `IA · ${documentAiModel.value}`,
    autorSolucion: `IA · ${documentAiModel.value}`,
    archivos: sourceFiles.value.map((file) => ({ ...file, file: undefined, previewUrl: undefined })),
    variaciones: [],
  }
}

function alignedSnapshot(item, alignments, curriculum) {
  const original = exerciseForQueue(item)
  const structure = structureWithQueueMetrics(item)
  const assessment = { segments: {} }
  alignments.filter((entry) => entry.sourceBlockId === item.blockId).forEach((entry) => {
    const target = entry.segmentIndex < 0 ? structure : structure.apartados[entry.segmentIndex]
    if (!target) return
    target.contenidos = entry.contentIds || []
    target.gradingCriteria = (entry.achievements || []).map(({ description, points }) => ({ description, points, source: 'ai', model: documentAiModel.value }))
    const segmentId = entry.segmentIndex < 0 ? 'exercise' : target.id
    assessment.segments[segmentId] = entry.achievements || []
  })
  const aggregated = aggregateExerciseStructure(structure)
  const active = activeVersion(original, queueVersionIndex(item))
  const code = buildExerciseLatex(aggregated)
  return {
    ...original,
    ...active,
    id: `${item.exerciseId}-document-${item.blockId}`,
    enunciado: code,
    codigo: code,
    structure: aggregated,
    assessment,
    curriculum: {
      ...(original?.curriculum || {}),
      course: curriculum.course || original?.curriculum?.course,
      subjectId: curriculum.subjectId || original?.curriculum?.subjectId,
      conceptIds: aggregated.contenidos,
      competencial: true,
    },
    variaciones: [],
  }
}

async function generateOrRegenerateContent() {
  if (!contentCanGenerate.value || isGeneratingContent.value || isCompiling.value) {
    if (!contentCanGenerate.value) {
      compileError.value = 'Completa la fuente del contenido antes de generar.'
      compileErrorVisible.value = true
    }
    return
  }
  const curriculum = effectiveGenerationCurriculum()
  if (!curriculum.course || !curriculum.subjectId) {
    compileError.value = 'Selecciona primero un curso y una asignatura para contextualizar la generación.'
    compileErrorVisible.value = true
    return
  }
  isGeneratingContent.value = true
  emit('busy-change', true)
  compileError.value = ''
  compileErrorVisible.value = false
  try {
    const sourceType = documentContent.value.source.type
    const alignOnly = sourceType === DOCUMENT_CONTENT_SOURCE_TYPES.EXERCISE_BANK
    // La generación completa puede incluir OCR, resoluciones y vinculación
    // competencial. El SDK cancela las callables a los 70 s por defecto, aunque
    // la función tenga un plazo mayor.
    const response = await httpsCallable(functions, 'generateDocumentContent', { timeout: 310_000 })({
      model: documentAiModel.value,
      mode: alignOnly ? 'align' : 'generate',
      sourceType,
      course: curriculum.course,
      subjectId: curriculum.subjectId,
      subjectTitle: curriculum.subjectTitle,
      instructions: sourceType === DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM ? generationInstructions.value : '',
      selectedConceptIds: curriculum.conceptIds,
      styleConceptIds: [...new Set(curriculum.conceptIds.flatMap((id) => {
        const parents = new Map(props.conceptNodes.map(node => [node.id, node.parentId]))
        const result = []; const seen = new Set(); let current = id
        while (current && !seen.has(current)) { result.push(current); seen.add(current); current = parents.get(current) }
        return result
      }))],
      concepts: generationConceptCatalog(curriculum),
      latex: sourceLatexCode.value,
      latexCapabilities: generationLatexCapabilities(),
      exercises: alignOnly ? selectedExercises.value.map(generationExercisePayload) : [],
      files: [DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(sourceType)
        ? await sourceFilesForAi()
        : [],
    })
    let blocks
    if (alignOnly) {
      blocks = mapDocumentBlocks(exerciseQueue.value, (item) => item.type === 'tool' ? item : {
        ...item,
        version: 0,
        generated: false,
        snapshot: alignedSnapshot(item, response.data?.alignments || [], curriculum),
      })
    } else {
      let previousSourcePage = 1
      blocks = (response.data?.generatedExercises || []).map((exercise, index) => {
        const sourcePage = Math.max(1, Math.floor(Number(exercise?.sourcePage) || 1))
        const pageBreakBefore = sourcePage > previousSourcePage || (index === 0 && sourcePage > 1)
        previousSourcePage = Math.max(previousSourcePage, sourcePage)
        const snapshot = generatedSnapshot(exercise, curriculum, index)
        return createExerciseDocumentBlock(snapshot.id, {
          snapshot,
          generated: true,
          metrics: metricsForVersion(snapshot, 0),
          sourcePage,
          pageBreakBefore,
        })
      })
      if (!blocks.length) throw new Error('La IA no ha generado ningún ejercicio utilizable.')
      const beforeExercisesLatex = String(response.data?.beforeExercisesLatex || '').trim()
      const afterExercisesLatex = String(response.data?.afterExercisesLatex || '').trim()
      documentContent.value = replaceDocumentSurroundingLatex(documentContent.value, {
        beforeExercisesLatex,
        afterExercisesLatex,
      })
      const body = blocks.map((block) => [
        block.pageBreakBefore ? '\\salto' : '',
        block.snapshot.enunciado,
      ].filter(Boolean).join('\n')).join('\n\n')
      sourceLatexDraft.value = [
        beforeExercisesLatex,
        `\\begin{ejercicios}\n${body}\n\\end{ejercicios}`,
        afterExercisesLatex,
      ].filter(Boolean).join('\n\n')
      documentContent.value = replaceDocumentContentSource(documentContent.value, {
        type: sourceType,
        revision: documentContent.value.source.revision,
        options: sourceOptionsFor(sourceType, { code: sourceLatexDraft.value }),
      }, { touch: false })
    }
    exerciseQueue.value = blocks
    documentCurriculum.value = { ...documentCurriculum.value, ...curriculum }
    invalidateContentPreview()
    await compileGeneratedSegmentPreviews(exerciseQueue.value)
    await compileDocument(true)
  } catch (error) {
    compileError.value = error?.message || 'No se ha podido generar el contenido con IA.'
    compileErrorVisible.value = true
  } finally {
    isGeneratingContent.value = false
    emit('busy-change', false)
  }
}
function conceptAncestors(conceptId) {
  const byId = new Map(props.conceptNodes.map((node) => [node.id, node]))
  const ids = []
  let current = byId.get(conceptId)
  while (current) {
    ids.push(current.id)
    current = current.parentId ? byId.get(current.parentId) : null
  }
  return ids
}

const copyVariationData = (value) => JSON.parse(JSON.stringify(value))

async function openDocumentVariation(documentData = null) {
  if (isCompiling.value || isSaving.value || isGeneratingContent.value || documentVariation.state.busy) return
  if (documentData) {
    if (workflowState.value.dirty && !window.confirm('Hay cambios sin guardar. ¿Quieres descartarlos y abrir este documento?')) return
    editDocument(documentData)
    if (selectedDocumentId.value !== documentData.id) return
  }
  await documentVariation.open()
}

async function prepareDocumentVariation() {
  if (!selectedTemplates.value.length) throw new Error('Selecciona primero las plantillas del documento.')
  const templates = copyVariationData(selectedTemplates.value)
  const originals = templates.map((template) => ({ template, code: activeDocumentCode(template) }))
  const toolCommands = templates.flatMap((template) => template.metadata.tools.flatMap((tool) => String(tool.code || '').trim().match(/^\\([A-Za-z@]+)\b/)?.[1] || []))
  const toolEnvironments = templates.flatMap((template) => template.metadata.tools.flatMap((tool) => [...String(tool.begin || '').matchAll(/\\begin\s*\{([^}]+)\}/g)].map((match) => match[1])))
  const rangeOptions = { commands: toolCommands, environments: toolEnvironments }
  let blocks = copyVariationData(exerciseQueue.value)
  if (!flattenVariationBlocks(blocks).length) {
    const ranges = documentExerciseRanges(originals[0].code, rangeOptions)
    const files = await Promise.all(sourceFiles.value.map(async (file) => ({
      id: file.id, compilerName: file.compilerName, nombre: file.name, path: file.path || '',
      url: file.url || file.previewUrl || '', type: file.contentType || file.file?.type || '', latexName: imageReferenceName(file.compilerName),
      ...(file.file ? { pendingDataUrl: `data:${file.contentType || file.file.type};base64,${binaryBase64(await file.file.arrayBuffer())}` } : {}),
    })))
    blocks = ranges.map((range, index) => {
      const structure = parseExerciseLatex(range.code)
      const id = `document-original-${index}-${crypto.randomUUID()}`
      return createExerciseDocumentBlock(id, { snapshot: {
        id, enunciado: range.code, structure, archivos: files, variaciones: [],
      }, metrics: metricsForVersion({ structure }, 0) })
    })
  }
  const flat = flattenVariationBlocks(blocks)
  if (!flat.length || flat.length > 40) throw new Error('La copia con IA necesita entre 1 y 40 ejercicios con comandos \\ej.')
  const slots = []
  for (const block of flat) {
    let root = block.snapshot || props.exercises.find((exercise) => exercise.id === block.exerciseId)
    if (!root) {
      const stored = await getDoc(doc(db, 'ejercicios', block.exerciseId))
      if (stored.exists()) root = { id: stored.id, ...stored.data() }
    }
    if (!root) throw new Error('No se encuentra uno de los ejercicios originales ni una copia de su contenido.')
    const version = activeVersion(root, block.version)
    const structure = copyVariationData(versionStructure(root, block.version))
    if (block.metrics) {
      if (structure.apartados.length) structure.apartados.forEach((part, index) => {
        part.puntuacion = Number(block.metrics.apartados?.[index]?.puntuacion) || 0
        part.tiempo = Number(block.metrics.apartados?.[index]?.tiempo) || 0
      })
      else { structure.puntuacion = block.metrics.puntuacion; structure.tiempo = block.metrics.tiempo }
    }
    const snapshot = { ...copyVariationData(root), ...copyVariationData(version), id: block.exerciseId,
      structure: aggregateExerciseStructure(structure), archivos: copyVariationData(versionImageFiles(root, version)), variaciones: [] }
    snapshot.enunciado = buildExerciseLatex(snapshot.structure, { preserveApartadosEnvironment: true })
    const item = { ...block, snapshot, version: 0 }
    slots.push({ slotId: block.blockId, sourceExerciseId: block.generated ? null : block.exerciseId,
      root: snapshot, item, structure: snapshot.structure, latex: snapshot.enunciado,
      conceptIds: uniqueConceptIds([...(snapshot.structure.contenidos || []), ...(snapshot.curriculum?.conceptIds || [])]),
      metrics: block.metrics || metricsForVersion(snapshot, 0) })
  }
  const descriptors = originals.map(({ template, code }) => ({
    template, code,
    edits: documentVariationEdits(code, slots.map((slot) => ({ slotId: slot.slotId, code: queueExerciseCode(slot.item, template) })), rangeOptions),
  }))
  // The final editable code takes precedence over stale bank snapshots.
  const richest = descriptors.find((entry) => templateOption(entry.template, 'includeSolutions', false)) || descriptors[0]
  for (const slot of slots) {
    const edit = richest.edits.find((entry) => entry.slotId === slot.slotId)
    let actual = richest.code.slice(edit.from, edit.to).replace(/^% neope:document-block[^\r\n]*(?:\r?\n|$)/gm, '').replace(/^\s*\\(?:salto|newpage)\b\s*/, '')
    slot.root.archivos.forEach((file, index) => {
      actual = replaceGraphicReference(actual, documentExerciseAssetName(slot.root, file, index), file.latexName)
      actual = replaceGraphicReference(actual, legacyDocumentExerciseAssetName(slot.root, file, index), file.latexName)
    })
    const parsed = mergeExerciseStructure(parseExerciseLatex(actual), slot.structure)
    if (!templateOption(richest.template, 'includeSolutions', false)) {
      parsed.solucion = slot.structure.solucion
      parsed.apartados.forEach((part, index) => { part.solucion = slot.structure.apartados[index]?.solucion || '' })
    }
    if (!templateOption(richest.template, 'includeAnswers', false)) {
      parsed.respuesta = slot.structure.respuesta
      parsed.apartados.forEach((part, index) => { part.respuesta = slot.structure.apartados[index]?.respuesta || '' })
    }
    parsed.tiempo = slot.structure.tiempo
    parsed.apartados.forEach((part, index) => { part.tiempo = slot.structure.apartados[index]?.tiempo || 0 })
    slot.structure = aggregateExerciseStructure(parsed)
    slot.latex = buildExerciseLatex(slot.structure, { preserveApartadosEnvironment: true })
    slot.metrics = metricsForVersion({ structure: slot.structure }, 0)
    slot.root.structure = slot.structure; slot.root.enunciado = slot.latex
    slot.item = { ...slot.item, metrics: slot.metrics, snapshot: slot.root }
  }
  blocks = replaceVariationBlocks(blocks, new Map(slots.map((slot) => [slot.slotId, slot.item])))
  const curriculum = effectiveGenerationCurriculum()
  curriculum.course ||= slots[0]?.root.curriculum?.course || ''
  curriculum.subjectId ||= slots[0]?.root.curriculum?.subjectId || ''
  curriculum.conceptIds = uniqueConceptIds([...(curriculum.conceptIds || []), ...slots.flatMap((slot) => slot.conceptIds)])
  const concepts = props.conceptNodes.map((node) => ({ id: node.id, title: node.title, path: conceptPath(node.id), parentId: node.parentId || '' }))
  curriculum.conceptIds.forEach((id) => { if (!concepts.some((node) => node.id === id)) concepts.push({ id, title: id, path: '', parentId: '' }) })
  const context = { compileId: crypto.randomUUID(), templates, descriptors, blocks, slots, curriculum, concepts, subjectSelections: copyVariationData(props.subjectSelections), capabilities: generationLatexCapabilities(),
    content: serializeDocumentContent(documentContent.value), sourceDocumentId: selectedDocumentId.value,
    fingerprint: documentFingerprint(), assets: await documentAssets(blocks, descriptors.map((entry) => entry.code)) }
  const internal = exercisePreambleTemplate()
  if (!internal) throw new Error('No se encuentra la plantilla interna de ejercicios para mostrar las propuestas.')
  await compilerRequest('/preambles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: internal.archivo, content: internal.codigo }) })
  context.preambleName = internal.archivo
  for (const [index, descriptor] of descriptors.entries()) {
    if (previewDocuments.value.some((entry) => entry.templateKey === descriptor.template.key && entry.code === descriptor.code)) continue
    const split = splitFinalDocumentCode(descriptor.code, descriptor.template.codigo)
    const name = `neope-variation-original-${context.compileId}-${index}.tex`
    await compilerRequest('/preambles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, content: split.preamble }) })
    try {
      const response = await compilerRequest('/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: split.body, preamble_name: name, assets: context.assets }) })
      await response.arrayBuffer()
    } catch (error) {
      throw new Error(`Documento original (${descriptor.template.nombre || descriptor.template.metadata.name}): ${error.message}${latexErrorContext(error.message, split.preamble, split.body)}`)
    }
  }
  return context
}

async function documentVariationSource(choice, original) {
  if (choice.origin !== 'bank') return { root: original.root, version: original.root, code: original.latex }
  const stored = await getDoc(doc(db, 'ejercicios', choice.exerciseId))
  if (!stored.exists()) throw new Error('El ejercicio elegido del banco ya no existe. Usa «Buscar otro ejercicio».')
  const root = { id: stored.id, ...stored.data() }
  const index = choice.variationId ? (root.variaciones || []).findIndex((entry) => entry.id === choice.variationId) + 1 : choice.version
  if (choice.variationId && index === 0) throw new Error('La variante elegida ya no está disponible. Usa «Buscar otro ejercicio».')
  const version = activeVersion(root, index)
  return { root, version, code: buildExerciseLatex(versionStructure(root, index), { preserveApartadosEnvironment: true }) }
}

async function documentVariationReferences(source, context) {
  return exerciseVisualReferences(source.root, source.version, source.code, async (code, files) => {
    const response = await compilerRequest('/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      code: documentVariationCompilerCode(code), preamble_name: context.preambleName, assets: exerciseImageAssets(files),
    }) })
    return response.blob()
  })
}

function documentVariationCompilerCode(code, profile = 'statement') {
  const normalized = code.replace(/\\begin\s*\{apartadosc\}/g, '\\begin{apartados}').replace(/\\end\s*\{apartadosc\}/g, '\\end{apartados}')
  return `\\def\\columnbreak{}\n\\def\\newcolumn{}\n${variationCompilerCode(normalized, profile)}`
}

function documentVariationSnapshot(response, row, context) {
  const parsed = parseExerciseLatex(response.enunciado)
  if (!response.criteria?.length) parsed.final = [parsed.final, ...variationCommandBlocks(response.enunciado)].filter(Boolean).join('\n')
  const required = response.coveredConceptIds || row.choice.requiredConceptIds
  const criteria = (partId) => (response.criteria || []).filter((criterion) => criterion.partId === partId).map((criterion) => ({ id: crypto.randomUUID(), description: criterion.description, points: criterion.points, source: 'ai', model: response.model }))
  parsed.gradingCriteria = criteria('exercise')
  parsed.contenidosGenerales = parsed.apartados.length ? [] : required
  parsed.contenidos = required
  parsed.apartados.forEach((part, index) => {
    const previous = row.original.structure.apartados[index]?.contenidos || []
    part.gradingCriteria = criteria(part.id)
    part.contenidos = response.partConcepts?.find((entry) => entry.partId === part.id)?.conceptIds || previous.filter((id) => required.includes(id))
    if (!part.contenidos.length) part.contenidos = [...required]
  })
  const structure = aggregateExerciseStructure(parsed)
  const id = row.snapshot?.id || `document-generated-${crypto.randomUUID()}`
  const code = buildExerciseLatex(structure, { preserveApartadosEnvironment: true })
  return { id, enunciado: code, codigo: code, structure,
    curriculum: { course: documentVariation.state.course || context.curriculum.course, subjectId: documentVariation.state.subjectId || context.curriculum.subjectId, conceptIds: required },
    archivos: [], variaciones: [], modelo: response.model, autorEnunciado: `IA · ${response.model}`, autorSolucion: `IA · ${response.model}`,
    documentVariation: { origin: row.choice.origin, sourceExerciseId: row.choice.exerciseId || row.original.sourceExerciseId || null, generatedAt: new Date().toISOString() } }
}

async function compileDocumentVariationExercise(snapshot, context) {
  const artifacts = []
  try {
    const compile = async (code, profile = 'segment') => {
      const response = await compilerRequest('/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        code: documentVariationCompilerCode(code, profile), preamble_name: context.preambleName, assets: {},
      }) })
      return response.blob()
    }
    const blob = await compile(snapshot.enunciado, 'solved')
    const structure = snapshot.structure
    const attach = async (key, code, assign) => {
      if (!String(code || '').trim()) return
      const partBlob = await compile(code)
      const url = URL.createObjectURL(partBlob)
      artifacts.push({ exerciseId: snapshot.id, key, blob: partBlob, url })
      assign(url)
    }
    await attach('main-statement', buildExercisePartLatex(structure), (url) => { structure.pdfenunciado = url })
    if (!structure.apartados.length && structure.solucion?.trim()) await attach('main-solved', buildExercisePartLatex(structure, null, { includeSolutions: true, includeAnswers: true }), (url) => { structure.pdfsolucion = url; structure.pdfsolucioncompleto = url })
    for (const [index, part] of structure.apartados.entries()) if (part.solucion?.trim()) await attach(`part-${index}-solved`, buildExercisePartLatex(structure, index, { includeSolutions: true, includeAnswers: true }), (url) => { part.pdfsolucion = url })
    return { blob, artifacts }
  } catch (error) { artifacts.forEach((artifact) => URL.revokeObjectURL(artifact.url)); throw error }
}

async function compileDocumentVariationPreviews(blocks, context) {
  const entries = []
  try {
    const byId = new Map(flattenVariationBlocks(blocks).map((item) => [item.blockId, item]))
    for (const [index, descriptor] of context.descriptors.entries()) {
      const code = applyDocumentVariationEdits(descriptor.code, descriptor.edits, (slotId, edit) => {
        const generated = queueExerciseCode({ ...byId.get(slotId), ...(edit.fallback ? { pageBreakBefore: false } : {}) }, descriptor.template)
        return variationBlockCode(slotId, matchTemplateColumnBreaks(generated, descriptor.code.slice(edit.from, edit.to)))
      })
      const split = splitFinalDocumentCode(code, descriptor.template.codigo)
      const name = `neope-variation-${context.compileId}-${index}.tex`
      await compilerRequest('/preambles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, content: split.preamble }) })
      let response
      try {
        response = await compilerRequest('/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: split.body, preamble_name: name, assets: context.assets }) })
      } catch (error) {
        throw new Error(`Copia generada (${descriptor.template.nombre || descriptor.template.metadata.name}): ${error.message}${latexErrorContext(error.message, split.preamble, split.body)}`)
      }
      const blob = await response.blob()
      entries.push({ templateKey: descriptor.template.key, name: descriptor.template.nombre || descriptor.template.metadata.name, code, blob, url: URL.createObjectURL(blob) })
    }
    return entries
  } catch (error) { entries.forEach((entry) => URL.revokeObjectURL(entry.url)); throw error }
}

async function acceptDocumentVariation({ blocks, rows, previews, context, plan, mode: variationMode }) {
  revokePreview(); revokeGeneratedSegmentArtifacts()
  selectedDocumentId.value = null; createdAt.value = null; viewedDocument.value = null
  documentAssessment.gradebookItemId = null
  documentCurriculum.value = { ...documentCurriculum.value, course: documentVariation.state.course || context.curriculum.course,
    subjectId: documentVariation.state.subjectId || context.curriculum.subjectId, conceptIds: plan.conceptIds }
  const retainedAssets = Object.fromEntries(Object.entries(context.assets).filter(([, asset]) => asset.url))
  documentContent.value = createDocumentContent({ ...context.content, blocks,
    source: { ...context.content.source, revision: context.content.source.revision + 1, options: { ...(context.content.source.options || {}), retainedAssets,
      variation: { mode: variationMode, sourceDocumentId: context.sourceDocumentId || null, createdAt: new Date().toISOString(), conceptIds: plan.conceptIds,
        headers: context.templates.map((template) => ({ archivo: template.archivo, code: headerCode(template) })) } } } })
  Object.keys(selectedVersions).forEach((key) => delete selectedVersions[key])
  rows.forEach((row) => { selectedVersions[row.snapshot.id] = 0; row.artifacts.forEach((artifact) => generatedSegmentArtifacts.set(`${artifact.exerciseId}:${artifact.key}`, artifact)) })
  Object.keys(finalCodes).forEach((key) => delete finalCodes[key])
  const signature = documentAssetSignature()
  previewDocuments.value = previews.map((entry) => ({ ...entry, assetSignature: signature }))
  previews.forEach((entry) => { finalCodes[entry.templateKey] = entry.code })
  const first = previewDocuments.value[0]
  selectedPreviewTemplateKey.value = first.templateKey
  previewUrl.value = first.url; previewBlob.value = first.blob; previewCode.value = first.code; previewAssetSignature.value = signature
  documentCode.value = first.code; documentCodeNeedsRegeneration.value = false
  currentStep.value = lastStep.value; maxVisitedStep.value = lastStep.value; mode.value = 'editor'
  compileError.value = ''; compileErrorVisible.value = false
  // The original baseline also ensures that leaving the new copy asks about unsaved work.
  documentEditorBaseline.value = context.fingerprint
}

function conceptClosure(conceptIds = []) {
  const closure = new Set()
  conceptIds.forEach((id) => conceptAncestors(id).forEach((ancestorId) => closure.add(ancestorId)))
  return closure
}

function terminalConceptIds(conceptIds = []) {
  const selected = [...new Set(conceptIds)]
  return selected.filter((id) => !selected.some((otherId) => otherId !== id && conceptAncestors(otherId).includes(id)))
}

function subjectLabel(exercise) {
  const subject = mathSubjects.find((item) => item.id === exercise?.curriculum?.subjectId)
  return subject ? `${subject.course} · ${subject.title}` : 'Sin asignatura'
}

function conceptLabel(exercise) {
  const byId = new Map(props.conceptNodes.map((node) => [node.id, node]))
  const selected = [...new Set(exercise?.curriculum?.conceptIds || [])].filter((id) => byId.has(id) && id !== 'matematicas')
  const terminal = selected.filter((id) => !selected.some((otherId) => otherId !== id && conceptAncestors(otherId).includes(id)))
  return terminal.map((id) => {
    const titles = []
    let current = byId.get(id)
    while (current && current.id !== 'matematicas') {
      titles.unshift(current.title)
      current = current.parentId ? byId.get(current.parentId) : null
    }
    return titles.join(' · ')
  }).filter(Boolean).join(' / ') || 'Sin conceptos'
}

function cardConceptLabel(exercise) {
  return compactExerciseConceptLabel(exercise?.curriculum?.conceptIds || [], props.conceptNodes)
}

const documentReadinessCache = new WeakMap()
function documentExerciseReadiness(exercise, versionIndex) {
  const version = activeVersion(exercise, versionIndex)
  const source = version?._trainingSource || version
  const options = { exerciseId: exercise.id, bucketName: storage?.app?.options?.storageBucket, variant: versionIndex > 0 }
  if (!source || typeof source !== 'object') return trainingReadiness({}, options)
  const cached = documentReadinessCache.get(source)
  if (cached?.exerciseId === exercise.id && cached.variant === options.variant) return cached.result
  const readiness = trainingReadiness(source, options)
  const result = { ...readiness, missing: exerciseReadinessSummary(source, readiness) }
  documentReadinessCache.set(source, { exerciseId: exercise.id, variant: options.variant, result })
  return result
}
function documentExerciseVersionReadiness(exercise) {
  if (!exercise) return []
  return Array.from({ length: (exercise.variaciones?.length || 0) + 1 }, (_, index) => documentExerciseReadiness(exercise, index))
}

const documentFilterExerciseCounts = computed(() => {
  const counts = new Map()
  props.exercises.forEach((exercise) => {
    if (documentCurriculum.value.course && exercise.curriculum?.course !== documentCurriculum.value.course) return
    if (documentCurriculum.value.subjectId && exercise.curriculum?.subjectId !== documentCurriculum.value.subjectId) return
    conceptClosure(exercise.curriculum?.conceptIds || []).forEach((id) => {
      if (!counts.has(id)) counts.set(id, new Set())
      counts.get(id).add(exercise.id)
    })
  })
  return Object.fromEntries([...counts].map(([id, exercises]) => [id, exercises.size]))
})

const matchingExercises = computed(() => {
  const query = normalizeName(exerciseQuery.value)
  const filter = documentCurriculum.value
  const queuedIds = new Set(selectedExercises.value.map((item) => item.exerciseId))
  return props.exercises.filter((exercise) => {
    if (queuedIds.has(exercise.id)) return false
    const searchText = normalizeName(exerciseStatementText(exercise))
    if (query && !searchText.includes(query)) return false
    const versionIndex = selectedVersionFor(exercise)
    if (!matchesExerciseStatusFilters({
      complete: appliedExerciseStatus.completeness === 'all' ? false : documentExerciseReadiness(exercise, versionIndex).complete,
      published: hasPublishedExerciseVersion(exercise),
      solutionOrigin: appliedExerciseStatus.solution === 'all' ? null : exerciseSolutionOrigin(exercise, versionIndex),
    }, appliedExerciseStatus)) return false
    if (filter.course && exercise.curriculum?.course !== filter.course) return false
    if (filter.subjectId && exercise.curriculum?.subjectId !== filter.subjectId) return false
    if (appliedExerciseStatus.competencial && !exercise.curriculum?.competencial) return false
    const filteredConceptIds = terminalConceptIds(filter.conceptIds || [])
    if (filteredConceptIds.length) {
      const closure = conceptClosure(exercise.curriculum?.conceptIds || [])
      if (!filteredConceptIds.some((id) => closure.has(id))) return false
    }
    return true
  })
})

watch([exerciseCompleteness, exercisePublication, exerciseSolution, () => documentCurriculum.value.competencial], async () => {
  cancelAnimationFrame(filterApplyFrame)
  clearTimeout(filterApplyTimer)
  await nextTick()
  filterApplyFrame = requestAnimationFrame(() => {
    filterApplyTimer = setTimeout(() => {
      Object.assign(appliedExerciseStatus, { completeness: exerciseCompleteness.value, publication: exercisePublication.value, solution: exerciseSolution.value, competencial: Boolean(documentCurriculum.value.competencial) })
    }, 30)
  })
})

function clearDocumentFilters() {
  exerciseCompleteness.value = 'all'
  exercisePublication.value = 'all'
  exerciseSolution.value = 'all'
  onDocumentCurriculumUpdate(emptyCurriculum())
}

function requestMoreMatchingExercises() {
  if (!props.hasMoreExercises || props.loadingMoreExercises) return
  emit('load-more-exercises')
}

function handleMatchingExercisesScroll(event) {
  const element = event.currentTarget
  if (!element) return
  if (element.scrollHeight - element.scrollTop - element.clientHeight > 420) return
  requestMoreMatchingExercises()
}

function loadMatchingExercisesUntilScrollable() {
  cancelAnimationFrame(matchingExerciseLoadFrame)
  matchingExerciseLoadFrame = requestAnimationFrame(() => {
    matchingExerciseLoadFrame = 0
    const element = matchingExercisesScroll.value
    if (!props.hasMoreExercises || props.loadingMoreExercises) return
    if (!element) {
      if (matchingExercises.value.length === 0) requestMoreMatchingExercises()
      return
    }
    if (matchingExercises.value.length === 0 || element.scrollHeight <= element.clientHeight + 80) {
      requestMoreMatchingExercises()
    }
  })
}

watch(
  [matchingExercises, () => props.hasMoreExercises, () => props.loadingMoreExercises, () => documentCurriculum.value.course, () => documentCurriculum.value.subjectId, () => (documentCurriculum.value.conceptIds || []).join('|'), exerciseQuery],
  loadMatchingExercisesUntilScrollable,
  { flush: 'post' },
)

function selectedVersionFor(exercise) {
  return exercise ? selectedVersions[exercise.id] || 0 : 0
}

function activeVersion(exercise, version = selectedVersionFor(exercise)) {
  if (!exercise) return null
  if (version < 0) return null
  return version === 0 ? exercise : exercise.variaciones?.[version - 1] || null
}

function versionPublished(exercise) {
  const version = activeVersion(exercise)
  return selectedVersionFor(exercise) ? version?.studentTrainingPublished === true : exercise?.studentTrainingPublished === true
}

function versionStructure(exercise, version = selectedVersionFor(exercise)) {
  const active = activeVersion(exercise, version)
  if (!active) return parseExerciseLatex('')
  if (active.structure) {
    const structure = aggregateExerciseStructure(active.structure)
    // Recupera snapshots antiguos cuyo análisis dejó fuera de \criterios un
    // fragmento de la tabla. El final original del ejercicio sigue disponible.
    if (Number(active.schemaVersion) >= 3 && typeof active.final === 'string'
      && !active.final.trim() && /\\hline/.test(structure.final || '')
      && /&\s*\d+(?:[,.]\d+)?\s*\\\\/.test(structure.final || '')
      && structure.apartados.some((part) => part.gradingCriteria?.length)) {
      structure.final = active.final
    }
    return structure
  }
  if (Number(active.schemaVersion) >= 3 && active.statement) return aggregateExerciseStructure(exerciseStructureFromDocument(active))
  return mergeExerciseStructure(parseExerciseLatex(active.enunciado || active.codigo || ''), active)
}

function metricsForVersion(exercise, version = selectedVersionFor(exercise)) {
  const structure = versionStructure(exercise, version)
  return {
    puntuacion: Number(structure.puntuacion) || 0,
    tiempo: Number(structure.tiempo) || 0,
    apartados: structure.apartados.map((apartado) => ({
      puntuacion: Number(apartado.puntuacion) || 0,
      tiempo: Number(apartado.tiempo) || 0,
    })),
  }
}

function activePdf(exercise) {
  return activeVersion(exercise)?.pdf?.enunciado || ''
}

function activePdfAspectRatio(exercise) {
  return Number(activeVersion(exercise)?.pdfLayout?.enunciado) || 0
}

function activeThumbnail(exercise) {
  return activeThumbnailMetadata(exercise)?.url || ''
}

function activeThumbnailMetadata(exercise) {
  const version = activeVersion(exercise)
  const thumbnail = version?.preview?.enunciado
  if (!thumbnail?.url) return null
  return !thumbnail.sourceUrl || thumbnail.sourceUrl === version?.pdf?.enunciado
    ? thumbnail
    : null
}

function activeThumbnailAspectRatio(exercise) {
  const thumbnail = activeThumbnailMetadata(exercise)
  const storedRatio = Number(thumbnail?.aspectRatio) || 0
  if (storedRatio > 0) return storedRatio
  const width = Number(thumbnail?.width) || 0
  const height = Number(thumbnail?.height) || 0
  if (width > 0 && height > 0) return width / height
  return activePdfAspectRatio(exercise)
}

function activeThumbnailStyle(exercise) {
  const aspectRatio = activeThumbnailAspectRatio(exercise)
  return aspectRatio > 0 ? { aspectRatio: String(aspectRatio) } : undefined
}

function revealDocumentExerciseThumbnail(event) {
  event.currentTarget?.parentElement?.classList.add('is-loaded')
}

function activeVersionAuthors(exercise) {
  return exerciseVersionAuthors(exercise, selectedVersionFor(exercise))
}

function setSelectedVersion(exercise, version) {
  if (!exercise) return
  selectedVersions[exercise.id] = version
  const queued = exerciseQueue.value.find((item) => item.exerciseId === exercise.id)
  if (queued) {
    queued.version = version
    queued.versionId = exerciseVersionIdAt(exercise, version)
    queued.metrics = metricsForVersion(exercise, version)
    invalidateContentPreview()
    return
  }
  invalidatePreview()
}

function setQueueBlockVersion(item, version) {
  const exercise = exerciseForQueue(item)
  if (!exercise || !activeVersion(exercise, version)) return
  item.version = version
  item.versionId = exerciseVersionIdAt(exercise, version)
  item.metrics = metricsForVersion(exercise, version)
  selectedVersions[exercise.id] = version
  invalidateContentPreview()
}

function stripBalancedCommands(text, commandNames) {
  const commandPattern = new RegExp(`\\\\(?:${commandNames.join('|')})\\s*\\{`, 'g')
  let result = ''
  let cursor = 0
  for (const match of text.matchAll(commandPattern)) {
    const openingBrace = match.index + match[0].lastIndexOf('{')
    let depth = 1
    let end = openingBrace + 1
    for (; end < text.length && depth > 0; end += 1) {
      if (text[end] === '{' && text[end - 1] !== '\\') depth += 1
      if (text[end] === '}' && text[end - 1] !== '\\') depth -= 1
    }
    if (depth !== 0) break
    result += text.slice(cursor, match.index)
    cursor = end
  }
  return `${result}${text.slice(cursor)}`
}

function statementCode(code = '') {
  let result = code
    .replace(/\\begin\s*\{solucion\}[\s\S]*?\\end\s*\{solucion\}/g, '\n')
    .replace(/\\begin\s*\{ejercicios\}/g, '')
    .replace(/\\end\s*\{ejercicios\}/g, '')
  result = stripBalancedCommands(result, ['sol', 'lsol', 'esol', 'solp'])
  result = result.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n').trim()
  return /\\ej\b/.test(result) ? result : `\\ej ${result}`
}

function exerciseForQueue(item) {
  const exercise = item?.snapshot || props.exercises.find((candidate) => candidate.id === item.exerciseId) || null
  if (!exercise || item?.snapshot) return exercise
  const resolved = resolveExerciseVersionReference(exercise, item)
  if (!resolved?.archived) return exercise
  // Mantiene disponible para documentos anteriores una versión ya separada,
  // sin volver a ofrecerla como variante en el banco.
  return { ...exercise, ...resolved.version, id: exercise.id, versionId: resolved.versionId, variaciones: [] }
}

function queueVersionIndex(item, exercise = exerciseForQueue(item)) {
  return resolveDocumentExerciseVersion(exercise, item)?.index ?? -1
}

function exerciseImageFiles(exercise, version = selectedVersionFor(exercise)) {
  return versionImageFiles(exercise, activeVersion(exercise, version)).filter((file) => file?.url && file?.latexName)
}

function documentExerciseAssetName(exercise, file, index) {
  const exerciseId = String(exercise?.id || 'ejercicio').replace(/[^a-zA-Z0-9_-]/g, '') || 'ejercicio'
  const extension = String(file.compilerName || file.nombre || '').match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase() || 'png'
  const assetId = String(file.id || file.latexName || `imagen${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, '')
  return `ej_${exerciseId}_${assetId}.${extension === 'jpeg' ? 'jpg' : extension}`
}

function historicalExerciseImages(exercise, version) {
  return [...(exercise?.archivos || []), ...(exercise?.imageHistory || []), ...(activeVersion(exercise, version)?.imageHistory || [])]
    .filter((file) => file?.url && file?.latexName)
}

function legacyDocumentExerciseAssetName(exercise, file, index) {
  const name = documentExerciseAssetName(exercise, file, index)
  const exerciseId = String(exercise?.id || 'ejercicio').replace(/[^a-zA-Z0-9_-]/g, '') || 'ejercicio'
  return `ej_${exerciseId}_${file.latexName || `imagen${index + 1}`}.${name.split('.').at(-1)}`
}

function rewriteExerciseImageReferences(code, exercise, version) {
  const files = exerciseImageFiles(exercise, version)
  if (!files.length || !code.includes('\\includegraphics')) return code
  return code.replace(/\\includegraphics(\*)?\s*(\[[^\]]*\]\s*)?\{([^{}]+)\}/g, (match, star = '', options = '', rawReference) => {
    const reference = String(rawReference).trim().split('/').at(-1).replace(/\.(?:png|jpe?g|pdf)$/i, '')
    const index = files.findIndex((file) => file.latexName === reference)
    if (index === -1) return match
    return `\\includegraphics${star}${options || ''}{${documentExerciseAssetName(exercise, files[index], index)}}`
  })
}

function adaptExerciseEnvironmentsToTemplate(code, template) {
  const templateCode = String(template?.codigo || '')
  const apartadoscNeedsArgument = /\\newenvironment\s*\{apartadosc\}\s*\[1\]/.test(templateCode)
  if (!apartadoscNeedsArgument) return code
  return code.replace(/\\begin\s*\{apartadosc\}(?!\s*\{)/g, '\\begin{apartadosc}{}')
}

function uncommentedTemplateCode(code = '') {
  return String(code).split('\n').map((line) => {
    for (let index = 0; index < line.length; index += 1) {
      if (line[index] !== '%') continue
      let slashes = 0
      for (let cursor = index - 1; cursor >= 0 && line[cursor] === '\\'; cursor -= 1) slashes += 1
      if (slashes % 2 === 0) return line.slice(0, index)
    }
    return line
  }).join('\n')
}

function templateDefinesEnvironment(template, environmentName) {
  const code = uncommentedTemplateCode(template?.codigo || '')
  const escapedName = String(environmentName).replace(/[^A-Za-z@*]/g, '')
  return new RegExp(`\\\\(?:newenvironment|renewenvironment)\\*?\\s*\\{${escapedName}\\}`, 'i').test(code)
    || new RegExp(`\\\\(?:New|Renew|Provide)DocumentEnvironment\\s*\\{${escapedName}\\}`, 'i').test(code)
    || new RegExp(`\\\\(?:includecomment|excludecomment|NewEnviron|RenewEnviron)\\s*\\{${escapedName}\\}`, 'i').test(code)
    || (templateDefinesCommand(template, escapedName) && templateDefinesCommand(template, `end${escapedName}`))
}

function templateDefinesCommand(template, commandName) {
  const code = uncommentedTemplateCode(template?.codigo || '')
  const escapedName = String(commandName).replace(/[^A-Za-z@]/g, '')
  return new RegExp(`\\\\(?:newcommand|renewcommand|providecommand)\\*?\\s*\\{?\\\\${escapedName}\\}?`, 'i').test(code)
    || new RegExp(`\\\\(?:def|gdef|edef|xdef)\\s*\\\\${escapedName}\\b`, 'i').test(code)
}

function directSourceCodeForTemplate(code, template) {
  const stripPreview = /\\begin\s*\{preview\}/.test(template.metadata.before)
    && /\\end\s*\{preview\}/.test(template.metadata.after)
  let result = normalizeDisplayMathDelimiters(documentSourceContent(code, { stripPreview }))
  const exerciseOptions = template.metadata.content === 'exercises'
  if (!templateDefinesEnvironment(template, 'solucion') || (exerciseOptions && !templateOption(template, 'includeSolutions', false))) {
    result = result.replace(/\\begin\s*\{solucion\}[\s\S]*?\\end\s*\{solucion\}/g, '\n')
  }
  const availableAnswerCommands = ['lsol', 'sol', 'esol', 'csol', 'solp']
    .filter((command) => templateDefinesCommand(template, command))
  const unavailableAnswerCommands = ['lsol', 'sol', 'esol', 'csol', 'solp']
    .filter((command) => !availableAnswerCommands.includes(command) || (exerciseOptions && !templateOption(template, 'includeAnswers', false)))
  if (unavailableAnswerCommands.length) result = stripBalancedCommands(result, unavailableAnswerCommands)
  if (exerciseOptions && !infoEnabledForTemplate(template)) result = stripBalancedCommands(result, ['info'])
  if (exerciseOptions) result = stripBalancedCommands(result, ['criterios'])
  return result.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n').trim()
}

function queueExerciseCode(item, template = selectedTemplate.value) {
  const exercise = exerciseForQueue(item)
  if (!exercise) return ''
  const versionIndex = queueVersionIndex(item)
  if (versionIndex < 0) throw new Error('No se encuentra la versión guardada de un ejercicio. Selecciona una versión disponible.')
  const sourceVersion = activeVersion(exercise, versionIndex)
  const structure = versionStructure(exercise, versionIndex)
  const metrics = item.metrics || metricsForVersion(exercise, versionIndex)
  if (structure.apartados.length) {
    structure.apartados.forEach((apartado, index) => {
      apartado.puntuacion = Number(metrics.apartados?.[index]?.puntuacion) || 0
      apartado.tiempo = Number(metrics.apartados?.[index]?.tiempo) || 0
    })
  } else {
    structure.puntuacion = Number(metrics.puntuacion) || 0
    structure.tiempo = Number(metrics.tiempo) || 0
  }
  const includeSolutions = templateDefinesEnvironment(template, 'solucion') && templateOption(template, 'includeSolutions', false)
  const includeAnswers = templateDefinesCommand(template, 'lsol')
    && (!structure.apartados.length || structure.apartados.length === 1 || templateDefinesCommand(template, 'sol'))
    && templateOption(template, 'includeAnswers', false)
  const code = buildExerciseLatex(aggregateExerciseStructure(structure), {
    includeSolutions,
    includeAnswers,
    // Los tiempos son metadatos de planificación de Neope. Las plantillas de
    // documentos no necesitan definir \T ni \t para poder usar ejercicios.
    includeDurationMetadata: false,
    includeCriteria: false,
    includeInfo: infoEnabledForTemplate(template),
  }) || statementCode(sourceVersion?.enunciado || '')
  const exerciseCode = rewriteExerciseImageReferences(adaptExerciseEnvironmentsToTemplate(code, template), exercise, versionIndex)
  if (!item.pageBreakBefore) return exerciseCode
  const pageBreak = templateDefinesCommand(template, 'salto') ? '\\salto' : '\\newpage'
  return `${pageBreak}\n${exerciseCode}`
}

function queueExercisePdf(item) {
  const exercise = exerciseForQueue(item)
  const active = activeVersion(exercise, queueVersionIndex(item))
  return pdfReferenceUrl(active?.pdf?.statement) || pdfReferenceUrl(active?.pdf?.enunciado) || queueStructure(item).pdfenunciadocompleto || ''
}

function queueIsSegmented(item) { return segmentedQueueBlocks[item.blockId] === true }
function toggleQueueView(item) { segmentedQueueBlocks[item.blockId] = !queueIsSegmented(item) }

const assessmentPreviewExercises = computed(() => {
  const labels = documentAssessmentLabels({ plantillas: selectedTemplates.value, content: documentContent.value }, selectedExercises.value)
  return selectedExercises.value.map((item, index) => {
    const exercise = exerciseForQueue(item)
    const active = activeVersion(exercise, queueVersionIndex(item))
    const structure = versionStructure(exercise, queueVersionIndex(item))
    return assessmentExerciseModel({
      exerciseId: item.exerciseId,
      sourceBlockId: item.blockId,
      version: Number(item.version) || 0,
      structure: {
        ...structure,
        pdfenunciadocompleto: structure.pdfenunciadocompleto || active?.pdf?.enunciado || '',
        pdfsolucioncompleto: structure.pdfsolucioncompleto || active?.pdf?.resuelto || '',
      },
      assessment: item.snapshot?.assessment || {},
      metrics: item.metrics,
      order: index,
      ...labels[index],
    })
  })
})

function emptyAchievementFromCriterion(criterion) {
  return {
    id: criterion.id || globalThis.crypto?.randomUUID?.() || `achievement-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    description: criterion.description || '',
    points: Number(criterion.points) || 0,
    alignment: { criterionIds: [], descriptorEvidence: [], source: 'manual' },
  }
}

function ensureAssessmentSnapshots(loadedExercises = new Map()) {
  selectedExercises.value.forEach((item) => {
    if (!item.snapshot) {
      const original = props.exercises.find((exercise) => exercise.id === item.exerciseId) || loadedExercises.get(item.exerciseId)
      const resolved = resolveDocumentExerciseVersion(original, item)
      const source = resolved?.archived ? { ...original, ...resolved.version, variaciones: [] } : original
      const versionIndex = resolved?.archived ? 0 : (resolved?.index ?? -1)
      if (versionIndex < 0) throw new Error('No se encuentra la versión guardada de un ejercicio.')
      const active = activeVersion(source, versionIndex)
      if (!item.metrics) item.metrics = metricsForVersion(source, versionIndex)
      const structure = structureWithQueueMetrics(item, versionStructure(source, versionIndex))
      item.snapshot = {
        ...(original || {}),
        ...(active || {}),
        id: item.exerciseId,
        enunciado: buildExerciseLatex(structure),
        codigo: buildExerciseLatex(structure),
        structure,
        variaciones: [],
      }
    }
    item.snapshot.assessment ||= { segments: {} }
    item.snapshot.assessment.segments ||= {}
    const structure = item.snapshot.structure || structureWithQueueMetrics(item)
    if (structure.apartados?.length) {
      structure.apartados.forEach((part) => {
        if (!Array.isArray(item.snapshot.assessment.segments[part.id])) {
          item.snapshot.assessment.segments[part.id] = (part.gradingCriteria || []).map(emptyAchievementFromCriterion)
        }
      })
    } else if (!Array.isArray(item.snapshot.assessment.segments.exercise)) {
      item.snapshot.assessment.segments.exercise = (structure.gradingCriteria || []).map(emptyAchievementFromCriterion)
    }
  })
  exerciseQueue.value = [...exerciseQueue.value]
}

async function openAssessmentEditor() {
  if (assessmentEditorDialog.value) { selectAssessmentPreview(); return }
  assessmentEditorLoading.value = true
  try {
    const missing = [...new Set(selectedExercises.value.filter((item) => !item.snapshot && !props.exercises.some((exercise) => exercise.id === item.exerciseId)).map((item) => item.exerciseId))]
    const loaded = new Map(await Promise.all(missing.map(async (id) => {
      const snapshot = await getDoc(doc(db, 'ejercicios', id))
      if (!snapshot.exists()) throw new Error('No se encuentra uno de los ejercicios del documento.')
      return [id, { id, ...snapshot.data() }]
    })))
    ensureAssessmentSnapshots(loaded)
    assessmentEditorAlignment.value = documentAssessment.alignment ? JSON.parse(JSON.stringify(documentAssessment.alignment)) : null
    assessmentEditorSections.value = assessmentPreviewExercises.value.flatMap((exercise, index) => {
      const item = selectedExercises.value[index]
      const metrics = queueMetrics(item)
      const context = generationExercisePayload(item)
      return exercise.rows.filter((row) => row.kind !== 'statement').map((row, partIndex) => ({
        blockId: item.blockId,
        segmentId: row.kind === 'exercise' ? 'exercise' : row.key,
        exerciseLabel: exercise.label,
        label: row.kind === 'exercise' ? 'Ejercicio' : row.label,
        maximum: Number(row.kind === 'exercise' ? metrics.puntuacion : metrics.apartados?.[partIndex]?.puntuacion) || 0,
        context: { latex: context.latex, segment: context.segments[partIndex] || context.segments[0] },
        achievements: row.achievements.map(({ key, exerciseId, sourceBlockId, version, segmentId, section, ...achievement }) => achievement),
      }))
    })
    if (mode.value === 'viewer') { mode.value = 'editor'; currentStep.value = lastStep.value }
    selectAssessmentPreview()
    assessmentEditorDialog.value = true
  } catch (error) {
    showAppErrorToast(error.message || 'No se ha podido abrir el editor de la matriz.')
  } finally {
    assessmentEditorLoading.value = false
  }
}

function applyAssessmentEdits(sections, alignment = assessmentEditorAlignment.value) {
  sections.forEach((section) => {
    const item = selectedExercises.value.find((candidate) => candidate.blockId === section.blockId)
    if (item?.snapshot?.assessment?.segments) item.snapshot.assessment.segments[section.segmentId] = section.achievements
  })
  exerciseQueue.value = [...exerciseQueue.value]
  documentAssessment.alignment = alignment ? JSON.parse(JSON.stringify(alignment)) : null
  assessmentEditorDialog.value = false
}

async function saveAssessmentEdits({ sections, alignment }) {
  applyAssessmentEdits(sections, alignment)
  await saveDocument()
}

const isAssessmentPreviewSelected = computed(() => selectedPreviewTemplateKey.value === ASSESSMENT_PREVIEW_KEY)

function normalizeQueueSections() {
  exerciseQueue.value = exerciseQueue.value.map((item) => ({ ...item, section: 'required' }))
}

function addExercise(exercise, section = 'required') {
  const existingIndex = exerciseQueue.value.findIndex((item) => item.exerciseId === exercise.id)
  let item
  if (existingIndex !== -1) {
    ;[item] = exerciseQueue.value.splice(existingIndex, 1)
  } else {
    const version = selectedVersionFor(exercise)
    item = createExerciseDocumentBlock(exercise.id, { version, versionId: exerciseVersionIdAt(exercise, version), metrics: metricsForVersion(exercise, version) })
  }
  item.section = 'required'
  exerciseQueue.value.push(item)
  normalizeQueueSections()
  invalidateContentPreview()
}

function updateQueueMetric(item, field, value, apartadoIndex = null) {
  if (!item.metrics) item.metrics = metricsForVersion(exerciseForQueue(item), queueVersionIndex(item))
  const number = Math.max(0, Number(String(value ?? '').replace(',', '.')) || 0)
  const normalized = field === 'puntuacion' ? Math.round(number * 4) / 4 : Math.round(number)
  if (typeof apartadoIndex === 'number' && item.metrics.apartados?.[apartadoIndex]) {
    item.metrics.apartados[apartadoIndex][field] = normalized
    item.metrics[field] = item.metrics.apartados.reduce((sum, apartado) => sum + (Number(apartado[field]) || 0), 0)
  } else {
    item.metrics[field] = normalized
  }
  invalidateContentPreview()
}

function queueMetrics(item) {
  return item.metrics || metricsForVersion(exerciseForQueue(item), queueVersionIndex(item))
}

function queueStructure(item) {
  const exercise = exerciseForQueue(item)
  const versionIndex = queueVersionIndex(item)
  const active = activeVersion(exercise, versionIndex)
  const source = active?.codigo || active?.enunciado || ''
  const cached = queueStructureCache.get(item)
  if (cached?.version === versionIndex && cached.source === source) return cached.structure
  const structure = versionStructure(exercise, versionIndex)
  queueStructureCache.set(item, { version: versionIndex, source, structure })
  return structure
}

function queueApartados(item) {
  return queueStructure(item).apartados
}

function queueMainPdf(item) {
  const structure = queueStructure(item)
  if (structure.pdfenunciado) return structure.pdfenunciado
  return structure.apartados.length ? '' : queueExercisePdf(item)
}

function queueApartadoPdf(item, apartadoIndex) {
  return queueApartados(item)[apartadoIndex]?.pdfenunciado || ''
}

function removeQueuedBlock(block) {
  if (!block?.blockId) return
  removeBlockFromTree(exerciseQueue.value, block.blockId)
  exerciseQueue.value = [...exerciseQueue.value]
  invalidateContentPreview()
}

function moveQueuedExercise(item, section) {
  return item
}

function startExerciseDrag(event, exercise) {
  dragPayload.value = { type: 'exercise', exerciseId: exercise.id }
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData('text/plain', exercise.id)
}

function startQueueDrag(event, item) {
  dragPayload.value = { type: 'queue', blockId: item.blockId }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', dragPayload.value.blockId)
}

function startToolDrag(event, tool) {
  dragPayload.value = { type: 'tool', toolId: tool.id }
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData('text/plain', tool.id)
}

function isTool(item) {
  return item?.type === 'tool'
}

function exerciseOrder(index, siblings = exerciseQueue.value) {
  return siblings.slice(0, index + 1).filter((item) => !isTool(item)).length
}

function isSectionBoundaryTool(item) {
  return isTool(item) && ['required-section', 'optional-section'].includes(toolForQueue(item)?.behavior)
}

function exercisesAfterTool(index, siblings = exerciseQueue.value) {
  let count = 0
  for (let cursor = index + 1; cursor < siblings.length; cursor += 1) {
    const item = siblings[cursor]
    // La sección termina al encontrar cualquier otro separador de sección;
    // los saltos de página no son separadores y se ignoran aquí.
    if (isSectionBoundaryTool(item)) break
    if (!isTool(item)) count += 1
  }
  return count
}

function exercisesBeforeTool(index, siblings = exerciseQueue.value) {
  let count = 0
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const item = siblings[cursor]
    if (isSectionBoundaryTool(item)) break
    count += 1
  }
  return count
}

function exercisesAfterAnyBoundary(index, siblings = exerciseQueue.value) {
  let count = 0
  for (let cursor = index + 1; cursor < siblings.length; cursor += 1) {
    if (!isTool(siblings[cursor])) count += 1
  }
  return count
}

function exercisesAfterAnyTool(index, siblings = exerciseQueue.value) {
  let count = 0
  for (let cursor = index + 1; cursor < siblings.length; cursor += 1) {
    const item = siblings[cursor]
    if (isSectionBoundaryTool(item)) break
    count += 1
  }
  return count
}

function optionalToolChoiceOptions(index, siblings = exerciseQueue.value) {
  const count = exercisesAfterTool(index, siblings)
  return Array.from({ length: Math.max(0, count - 1) }, (_, option) => option + 1)
}

function toolForQueue(item) {
  return documentTools.value.find((tool) => tool.id === item?.toolId) || null
}

function toolArguments(item, tool) {
  const args = { ...(item?.args || {}) }
  ;(tool?.arguments || []).forEach((argument) => {
    if (args[argument.key] === undefined && argument.default !== undefined) args[argument.key] = argument.default
  })
  return args
}

function setToolArgument(item, key, value) {
  if (!item.args) item.args = {}
  item.args[key] = value
  invalidateContentPreview()
}

function addTool(tool) {
  exerciseQueue.value.push(createToolDocumentBlock(tool.id, {
    args: tool.arguments?.reduce((values, argument) => ({ ...values, [argument.key]: argument.default ?? '' }), {}),
  }))
  invalidateContentPreview()
}

function fillToolTemplate(value, args) {
  return String(value || '').replace(/\{\{\s*([A-Za-z][\w-]*)\s*\}\}/g, (_, key) => String(args[key] ?? ''))
}

function toolCode(item, index = -1, template = selectedTemplate.value, siblings = exerciseQueue.value) {
  const sharedTool = toolForQueue(item)
  if (!sharedTool) return ''
  if (sharedTool.behavior === 'column-break' && !sharedTool.templateDefinitions?.[template?.key]) return ''
  // Las agrupaciones son propias de la plantilla que las declara. En las
  // demás se conservan los ejercicios interiores, sin emitir su entorno.
  if (sharedTool.kind === 'environment' && !sharedTool.templateDefinitions?.[template?.key]) {
    return renderDocumentBlocks(item.children || [], template)
  }
  const tool = sharedTool.templateDefinitions?.[template?.key] || sharedTool
  const args = toolArguments(item, tool)
  if (tool.behavior === 'required-section') {
    if (index >= 0 && !exercisesAfterAnyTool(index, siblings)) return ''
    return fillToolTemplate(tool.code, args)
  }
  if (tool.behavior === 'page-break') {
    if (index >= 0 && (!exercisesBeforeTool(index, siblings) || !exercisesAfterAnyBoundary(index, siblings))) return ''
    return fillToolTemplate(tool.code, args)
  }
  if (tool.behavior === 'column-break') {
    const solutionsFollow = templateOption(template, 'includeAnswers', false) && templateDefinesCommand(template, 'soluciones')
    if (index >= 0 && (!exercisesBeforeTool(index, siblings) || (!exercisesAfterAnyBoundary(index, siblings) && !solutionsFollow))) return ''
    return fillToolTemplate(tool.code, args)
  }
  if (tool.behavior === 'optional-section') {
    if (index >= 0 && (!exercisesBeforeTool(index, siblings) || !exercisesAfterAnyTool(index, siblings))) return ''
    const available = index >= 0 ? exercisesAfterTool(index, siblings) : Number(args.count || 0) + 1
    if (available <= 1) return ''
    const count = Math.min(Math.max(1, Number(args.count) || 1), available - 1)
    return fillToolTemplate(tool.code, { ...args, count, available, countWord: numberToSpanish(count), availableWord: numberToSpanish(available) })
  }
  if (tool.kind === 'environment') {
    const content = renderDocumentBlocks(item.children || [], template)
    return [fillToolTemplate(tool.begin, args), content, fillToolTemplate(tool.end, args)].filter(Boolean).join('\n')
  }
  return fillToolTemplate(tool.code, args)
}

function renderDocumentBlocks(blocks = [], template = selectedTemplate.value) {
  return blocks.map((item, index) => isTool(item)
    ? toolCode(item, index, template, blocks)
    : queueExerciseCode(item, template))
    .filter(Boolean)
    .join('\n\n')
}

function numberToSpanish(value) {
  const words = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte']
  return words[Number(value)] || String(value)
}

function findBlockContainer(blocks, blockId) {
  for (const block of blocks) {
    if (block.blockId === blockId) return { block, children: blocks }
    const nested = findBlockContainer(block.children || [], blockId)
    if (nested) return nested
  }
  return null
}

function removeBlockFromTree(blocks, blockId) {
  const index = blocks.findIndex((block) => block.blockId === blockId)
  if (index !== -1) return blocks.splice(index, 1)[0]
  for (const block of blocks) {
    const removed = removeBlockFromTree(block.children || [], blockId)
    if (removed) return removed
  }
  return null
}

function destinationChildren(containerBlockId = null) {
  if (!containerBlockId) return exerciseQueue.value
  const target = findBlockContainer(exerciseQueue.value, containerBlockId)?.block
  if (!target || toolForQueue(target)?.kind !== 'environment') return exerciseQueue.value
  target.children ||= []
  return target.children
}

function blockContains(block, blockId) {
  if (!block || !blockId) return false
  if (block.blockId === blockId) return true
  return (block.children || []).some((child) => blockContains(child, blockId))
}

function dropOnQueueSection(event, section, targetBlockId = null, containerBlockId = null) {
  event.preventDefault()
  const payload = dragPayload.value
  dragPayload.value = null
  if (!payload) return
  const destination = destinationChildren(containerBlockId)
  if (payload.type === 'exercise') {
    const exercise = props.exercises.find((item) => item.id === payload.exerciseId)
    if (exercise) {
      const version = selectedVersionFor(exercise)
      const item = createExerciseDocumentBlock(exercise.id, { version, versionId: exerciseVersionIdAt(exercise, version), metrics: metricsForVersion(exercise, version) })
      const targetIndex = targetBlockId ? destination.findIndex((candidate) => candidate.blockId === targetBlockId) : -1
      destination.splice(targetIndex < 0 ? destination.length : targetIndex, 0, item)
      exerciseQueue.value = [...exerciseQueue.value]
      invalidateContentPreview()
    }
    return
  }
  if (payload.type === 'tool') {
    const targetIndex = targetBlockId ? destination.findIndex((candidate) => candidate.blockId === targetBlockId) : -1
    const tool = documentTools.value.find((candidate) => candidate.id === payload.toolId)
    const args = tool?.arguments?.reduce((values, argument) => ({ ...values, [argument.key]: argument.default ?? '' }), {}) || {}
    destination.splice(targetIndex === -1 ? destination.length : targetIndex, 0, createToolDocumentBlock(payload.toolId, { args }))
    exerciseQueue.value = [...exerciseQueue.value]
    normalizeQueueSections()
    invalidateContentPreview()
    return
  }
  if (payload.type === 'queue') {
    const source = findBlockContainer(exerciseQueue.value, payload.blockId)?.block
    if (!source || payload.blockId === containerBlockId || blockContains(source, containerBlockId)) return
    const item = removeBlockFromTree(exerciseQueue.value, payload.blockId)
    if (!item) return
    item.section = 'required'
    if (targetBlockId) {
      const targetIndex = destination.findIndex((candidate) => candidate.blockId === targetBlockId)
      destination.splice(targetIndex === -1 ? destination.length : targetIndex, 0, item)
    } else {
      destination.push(item)
    }
    exerciseQueue.value = [...exerciseQueue.value]
    normalizeQueueSections()
    invalidateContentPreview()
  }
}

function headerCode(template = selectedTemplate.value) {
  const metadata = template?.metadata || defaultMetadata
  return templateHeader(metadata, (field) => documentFieldValue(field, template))
}

function templateInputName(template) {
  return (template.archivo || template.nombre || 'plantilla').replace(/\.tex$/i, '')
}

function exercisePreambleRequirements(exercisesCode = '') {
  const requirements = []
  if (/canvas\s+is\s+(?:xy|xz|yz)\s+plane\s+at\s+[xyz]\s*=/.test(exercisesCode)) {
    requirements.push('\\usetikzlibrary{3d}')
  }
  return requirements.join('\n')
}

// Mantiene compatibles las plantillas antiguas: si no definen \\criterios,
// el documento sigue pudiendo mostrar el desglose generado por Neope. Una
// plantilla que sí lo defina conserva el control total sobre su presentación
// porque \\providecommand no sustituye una definición existente.
function criteriaCommandFallback() {
  return String.raw`\providecommand{\mathbb}[1]{\mathbf{#1}}%
\providecommand{\criterios}[1]{%
\par\vspace{2mm}%
\begingroup
\small%
\setlength{\tabcolsep}{8pt}%
\renewcommand{\arraystretch}{1.35}%
\ifdefined\tabularx
\begin{tabularx}{\linewidth}{|c|X|c|}\hline
#1
\end{tabularx}%
\else
\begin{tabular}{|p{.12\linewidth}|p{.72\linewidth}|c|}\hline
#1
\end{tabular}%
\fi
\endgroup
}`
}

function generatedCodeForTemplate(template, options = {}) {
  if (!template) return ''
  if (template.metadata.fullDocument === true) return String(typeof options.directSourceCode === 'string' ? options.directSourceCode : sourceLatexCode.value)
  const variation = documentContent.value.source.options?.variation
  const layoutSource = options.layoutSource || (variation ? finalCodes[template.key] : '')
  if (variation && layoutSource?.includes('% neope:document-block')) {
    const blocks = selectedExercises.value
    const edits = documentVariationEdits(layoutSource, blocks.map((item) => ({ slotId: item.blockId, code: queueExerciseCode(item, template) })))
    if (edits.every((edit) => edit.marked)) {
      let preserved = applyDocumentVariationEdits(layoutSource, edits, (slotId, edit) => variationBlockCode(slotId, matchTemplateColumnBreaks(
        queueExerciseCode(blocks.find((item) => item.blockId === slotId), template), layoutSource.slice(edit.from, edit.to),
      )))
      const previousHeader = variation.headers?.find((header) => header.archivo === template.archivo)
      if (previousHeader?.code) preserved = preserved.replace(previousHeader.code, headerCode(template))
      return preserved
    }
  }
  const hasDirectSource = typeof options.directSourceCode === 'string'
  const sourceType = documentContent.value.source.type
  const usesStructuredBlocks = !hasDirectSource && (sourceType === DOCUMENT_CONTENT_SOURCE_TYPES.EXERCISE_BANK
    || sourceType === DOCUMENT_CONTENT_SOURCE_TYPES.CURRICULUM
    || selectedExercises.value.some((item) => item.snapshot))
  const exercises = usesStructuredBlocks
    ? renderDocumentBlocks(exerciseQueue.value, template)
    : ''
  const beforeExercises = normalizeDisplayMathDelimiters(documentContent.value.beforeExercisesLatex || '')
  const afterExercises = normalizeDisplayMathDelimiters(documentContent.value.afterExercisesLatex || '')
  let bodyContent = usesStructuredBlocks
    ? [
      beforeExercises,
      exercises ? (template.metadata.exerciseEnvironment ? [`\\begin{${template.metadata.exerciseEnvironment}}`, exercises, `\\end{${template.metadata.exerciseEnvironment}}`].join('\n') : exercises) : '',
      afterExercises,
    ].filter((entry) => entry.trim()).join('\n\n')
    : directSourceCodeForTemplate(hasDirectSource ? options.directSourceCode : sourceLatexCode.value, template)
  bodyContent = appendShortAnswers(bodyContent, {
    enabled: template.metadata.content === 'exercises' && templateOption(template, 'includeAnswers', false),
    supported: templateDefinesCommand(template, 'soluciones'),
    after: template.metadata.after,
  })
  const preambleRequirements = exercisePreambleRequirements(bodyContent)
  const valueFor = (field) => documentFieldValue(field, template)
  return ensureDocumentShortAnswers(ensureShortAnswerTikzCompatibility(ensureTikzPaddingCompatibility(normalizeAlignedLineBreaks([template.codigo, preambleRequirements,
    templateDefinesCommand(template, 'criterios') ? '' : criteriaCommandFallback(),
    renderTemplateWrapper(template.metadata.before, template.metadata, valueFor),
    bodyContent,
    renderTemplateWrapper(template.metadata.after, template.metadata, valueFor),
  ].filter(Boolean).join('\n\n')))), template)
}

function generatedCode() {
  return generatedCodeForTemplate(previewTemplate.value || selectedTemplate.value)
}

function hasLegacyOptionalCommand(code = '') {
  return /\\optativos\s*\{[^{}]*\}(?!\s*\{)/.test(code)
}

function binaryBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

function browserAssetUrl(url) {
  if (!import.meta.env.DEV) return url
  if (!['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)) return url
  try {
    const parsed = new URL(url)
    if (parsed.hostname !== 'firebasestorage.googleapis.com') return url
    return `/firebase-storage${parsed.pathname}${parsed.search}`
  } catch {
    return url
  }
}

async function grayscaleLogoAsset(url) {
  if (grayscaleLogoCache.has(url)) return grayscaleLogoCache.get(url)
  const pending = (async () => {
    const response = await fetch(browserAssetUrl(url), { signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Error(`No se ha podido descargar el logotipo del centro (HTTP ${response.status}).`)
    const sourceBlob = await response.blob()
    let source
    let releaseSource = () => {}
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(sourceBlob)
      releaseSource = () => source.close?.()
    } else {
      const objectUrl = URL.createObjectURL(sourceBlob)
      source = await new Promise((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('El navegador no ha podido interpretar el logotipo del centro.'))
        image.src = objectUrl
      })
      releaseSource = () => URL.revokeObjectURL(objectUrl)
    }
    try {
      const sourceWidth = source.width || source.naturalWidth
      const sourceHeight = source.height || source.naturalHeight
      const scale = Math.min(1, 2400 / Math.max(sourceWidth, sourceHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(sourceWidth * scale))
      canvas.height = Math.max(1, Math.round(sourceHeight * scale))
      const context = canvas.getContext('2d')
      context.drawImage(source, 0, 0, canvas.width, canvas.height)
      const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
      for (let offset = 0; offset < imageData.data.length; offset += 4) {
        const gray = Math.round(
          imageData.data[offset] * 0.2126
          + imageData.data[offset + 1] * 0.7152
          + imageData.data[offset + 2] * 0.0722,
        )
        imageData.data[offset] = gray
        imageData.data[offset + 1] = gray
        imageData.data[offset + 2] = gray
      }
      context.putImageData(imageData, 0, 0)
      const grayscaleBlob = await new Promise((resolve, reject) => canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error('No se ha podido convertir el logotipo a escala de grises.')),
        'image/png',
      ))
      return { data: binaryBase64(await grayscaleBlob.arrayBuffer()) }
    } finally {
      releaseSource()
    }
  })()
  grayscaleLogoCache.set(url, pending)
  try {
    return await pending
  } catch (error) {
    grayscaleLogoCache.delete(url)
    throw error
  }
}

function documentAssetSignature() {
  const exerciseFiles = selectedExercises.value
    .flatMap((item) => [...exerciseImageFiles(exerciseForQueue(item), queueVersionIndex(item)), ...historicalExerciseImages(exerciseForQueue(item), queueVersionIndex(item))].map((file) => `${item.exerciseId}:${item.version}:${file.path}:${file.url}`))
  const directFiles = sourceFiles.value.map((file) => [file.id, file.name, file.size, file.url || ''].join(':'))
  const signatureFiles = teacherSignatureImages.value.map((image) => `${image.path || image.id}:${image.url}`)
  return [currentCenterLogo.value, ...signatureFiles, ...exerciseFiles, ...directFiles, JSON.stringify(documentContent.value.source.options?.retainedAssets || {})].join('|')
}

async function documentAssets(blocks = exerciseQueue.value, codes = Object.values(finalCodes)) {
  const assets = { ...(documentContent.value.source.options?.retainedAssets || {}) }
  const storedImageNames = new Set(codes.flatMap((code) => graphicReferences(code).map((reference) => reference.name)))
  if (currentCenterLogo.value) {
    try {
      assets['logo.png'] = await grayscaleLogoAsset(currentCenterLogo.value)
      if (selectedTemplates.value.some((template) => template.codigo.includes('logo-color.png')) || storedImageNames.has('logo-color.png')) {
        assets['logo-color.png'] = assets['logo.png']
      }
    } catch (error) {
      throw new Error(`No se ha podido preparar el logotipo del centro: ${error?.message || 'error desconocido'}`)
    }
  }
  if (teacherSignatureImages.value.length) {
    const selectedSignature = teacherSignatureImages.value[Math.floor(Math.random() * teacherSignatureImages.value.length)]
    assets['firma.png'] = { url: selectedSignature.url }
  }
  flattenVariationBlocks(blocks).forEach((item) => {
    const exercise = exerciseForQueue(item)
    exerciseImageFiles(exercise, queueVersionIndex(item)).forEach((file, index) => {
      assets[documentExerciseAssetName(exercise, file, index)] = { url: file.url }
    })
    // Saved editable code can still refer to a replaced image or a legacy filename.
    ;[...historicalExerciseImages(exercise, queueVersionIndex(item)), ...exerciseImageFiles(exercise, queueVersionIndex(item))].forEach((file, index) => {
      for (const name of [documentExerciseAssetName(exercise, file, index), legacyDocumentExerciseAssetName(exercise, file, index)]) {
        if (!assets[name] && storedImageNames.has(imageReferenceName(name))) assets[name] = { url: file.url }
      }
    })
  })
  for (const file of sourceFiles.value) {
    if (!file.compilerName) continue
    if (file.file) assets[file.compilerName] = { data: binaryBase64(await file.file.arrayBuffer()) }
    else if (file.url) assets[file.compilerName] = { url: file.url }
  }
  return assets
}

function bodyForCompiler(source) {
  const match = source.match(/\\begin\s*\{document\}([\s\S]*?)\\end\s*\{document\}/)
  return normalizeDisplayMathDelimiters(
    (match?.[1] || source).replace(/^\s*\\input\s*\{[^}]+\}\s*/m, '').trim(),
  )
}

function invalidatePreview() {
  previewBlob.value = null
  previewCode.value = ''
  previewAssetSignature.value = ''
  compileError.value = ''
  compileErrorVisible.value = false
  Object.keys(templateCompileErrors).forEach((key) => delete templateCompileErrors[key])
  if (currentStep.value < lastStep.value) documentCodeNeedsRegeneration.value = true
}

function invalidateContentPreview() {
  documentContent.value = touchDocumentContent(documentContent.value)
  documentCodeNeedsRegeneration.value = true
  invalidatePreview()
}

function latexErrorContext(message, compilerPreamble, compilerBody) {
  const lineNumber = Number(String(message || '').match(/\.tex:(\d+):/)?.[1])
  if (!lineNumber) return ''
  const source = `${compilerPreamble}\n\\begin{document}\n${compilerBody}\n\\end{document}\n`
  const lines = source.split('\n')
  const start = Math.max(1, lineNumber - 5)
  const end = Math.min(lines.length, lineNumber + 5)
  const excerpt = lines
    .slice(start - 1, end)
    .map((line, index) => `${String(start + index).padStart(4, ' ')} | ${line}`)
    .join('\n')
  return `\n\nContexto LaTeX (líneas ${start}-${end}):\n${excerpt}`
}

async function copyCompileError() {
  if (!compileError.value) return
  try {
    await navigator.clipboard.writeText(compileError.value)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = compileError.value
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    textarea.remove()
  }
}

function activeDocumentCode(template = previewTemplate.value || selectedTemplate.value) {
  return finalCodes[template?.key] ?? (template?.metadata.fullDocument ? generatedCodeForTemplate(template) : normalizeCriteriaUnicode(generatedCodeForTemplate(template)))
}

function editablePartsForTemplate(code, template) {
  if (!template || template.metadata.fullDocument === true) return { prefix: '', content: String(code || ''), suffix: '' }
  const valueFor = (field) => documentFieldValue(field, template)
  try {
    const candidates = [template.metadata]
    const snapshot = !updatedDocumentTemplates[template.key] && storedTemplateSnapshots.value.find((item) => item.archivo === template.archivo && item.codigo)
    if (snapshot) {
      try { candidates.push(readDocumentTemplate(snapshot.codigo, parseLegacyTemplateMetadata(snapshot.codigo))) } catch { /* Conserva el contenido si el formato antiguo no se reconoce. */ }
    }
    return candidates.map((metadata) => editableDocumentParts(code, {
      before: renderTemplateWrapper(metadata.before, metadata, valueFor),
      after: renderTemplateWrapper(metadata.after, metadata, valueFor),
      headerCommand: metadata.command,
    })).sort((a, b) => b.prefix.length + b.suffix.length - a.prefix.length - a.suffix.length)[0]
  } catch {
    return { prefix: '', content: String(code || ''), suffix: '' }
  }
}

function joinEditableParts(parts, content) {
  const before = parts.prefix && !/\s$/.test(parts.prefix) ? '\n' : ''
  const after = parts.suffix && !/^\s/.test(parts.suffix) ? '\n' : ''
  return `${parts.prefix}${before}${content}${after}${parts.suffix}`
}

function ensureDocumentShortAnswers(code, template) {
  if (template?.metadata.content !== 'exercises') return code
  if (!templateDefinesCommand({ codigo: code }, 'soluciones')) return code
  return appendShortAnswers(code, { enabled: templateOption(template, 'includeAnswers', false), supported: true })
}

function revokePreview() {
  if (previewUrl.value.startsWith('blob:')) URL.revokeObjectURL(previewUrl.value)
  previewDocuments.value.forEach((entry) => {
    if (entry.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url)
  })
  previewDocuments.value = []
  previewUrl.value = ''
  previewBlob.value = null
  previewCode.value = ''
  previewAssetSignature.value = ''
}

function resetFields() {
  Object.keys(fieldValues).forEach((key) => delete fieldValues[key])
  unifiedFields.value.forEach((field) => { fieldValues[field.key] = field.type === 'checkbox' ? Boolean(field.default) : (field.type === 'center' ? currentCenter.value?.centro || '' : (field.default ?? '')) })
}

function applyCreationContext() {
  const context = creationContext.value
  if (!context) return
  const group = groupOptions.value.find((option) => option.id === context.groupId)
  if (!group) return
  unifiedFields.value.forEach((field) => {
    if (field.type === 'level') fieldValues[field.key] = group.course
    if (field.type === 'group' || field.type === 'course' || field.key === 'course') fieldValues[field.key] = group.value
    if (field.type === 'subject' || field.key === 'subject') fieldValues[field.key] = group.subject
    if ((field.type === 'date' || field.key === 'date') && context.date) fieldValues[field.key] = context.date
  })
  documentCurriculum.value = {
    ...emptyCurriculum(),
    course: group.course || null,
    subjectId: group.subjectId || null,
  }
  documentAssessment.groupId = group.id
}

function ensureFields() {
  unifiedFields.value.forEach((field) => {
    if (fieldValues[field.key] === undefined) fieldValues[field.key] = field.type === 'checkbox' ? Boolean(field.default) : (field.type === 'center' ? currentCenter.value?.centro || '' : (field.default ?? ''))
  })
}

function selectTemplate(template) {
  const hadTemplates = selectedTemplateKeys.value.length > 0
  if (selectedTemplateKeys.value.includes(template.key)) {
    selectedTemplateKeys.value = selectedTemplateKeys.value.filter((key) => key !== template.key)
  } else {
    selectedTemplateKeys.value = [...selectedTemplateKeys.value, template.key]
  }
  if (!selectedTemplateKeys.value.length) selectedTemplateKeys.value = [template.key]
  selectedTemplateKey.value = selectedTemplateKeys.value[0]
  selectedPreviewTemplateKey.value = selectedTemplateKeys.value[0]
  if (hadTemplates) ensureFields()
  else resetFields()
  documentCurriculum.value = emptyCurriculum()
  applyCreationContext()
  documentContent.value = createDocumentContent()
  if (!requiresExercises.value) selectContentWorkspace('latex')
  if (!supportsAssessment.value) documentAssessment.evaluable = false
  optionalRequiredCount.value = 1
  Object.keys(selectedVersions).forEach((key) => delete selectedVersions[key])
  Object.keys(segmentedQueueBlocks).forEach((key) => delete segmentedQueueBlocks[key])
  invalidatePreview()
}

function startTemplateDrag(event, template) {
  dragPayload.value = { type: 'template', templateKey: template.key }
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData('text/plain', template.key)
}

function addTemplateToQueue(template) {
  if (!template || selectedTemplateKeys.value.includes(template.key)) return
  selectedTemplateKeys.value = [...selectedTemplateKeys.value, template.key]
  selectedTemplateKey.value = selectedTemplateKeys.value[0]
  selectedPreviewTemplateKey.value = selectedPreviewTemplateKey.value || template.key
  ensureFields()
  if (requiresExercises.value && documentContent.value.source.type === DOCUMENT_CONTENT_SOURCE_TYPES.LATEX && !sourceLatexCode.value.trim()) selectContentWorkspace('exercise-bank')
  invalidatePreview()
}

function removeTemplateFromQueue(templateKey) {
  if (selectedTemplateKeys.value.length <= 1) return
  selectedTemplateKeys.value = selectedTemplateKeys.value.filter((key) => key !== templateKey)
  selectedTemplateKey.value = selectedTemplateKeys.value[0]
  if (!selectedTemplateKeys.value.includes(selectedPreviewTemplateKey.value)) selectedPreviewTemplateKey.value = selectedTemplateKeys.value[0]
  ensureFields()
  if (!requiresExercises.value) selectContentWorkspace('latex')
  if (!supportsAssessment.value) documentAssessment.evaluable = false
  invalidatePreview()
}

function dropTemplateQueue(event) {
  event.preventDefault()
  const payload = dragPayload.value
  dragPayload.value = null
  if (payload?.type !== 'template') return
  const template = documentTemplates.value.find((candidate) => candidate.key === payload.templateKey)
  addTemplateToQueue(template)
}

function fieldValueFor(field, template = null) {
  if (field.hidden && field.type === 'center') return selectedCenter.value?.centro || ''
  if (fieldValues[field.key] !== undefined) return fieldValues[field.key]
  if (template) {
    const sameLabel = template.metadata.fields.find((candidate) => normalizeName(candidate.label) === normalizeName(field.label))
    if (sameLabel && fieldValues[sameLabel.key] !== undefined) return fieldValues[sameLabel.key]
  }
  return field.default ?? ''
}

function formatDocumentDate(value) {
  const isoMatch = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!isoMatch) return String(value || '').trim()
  return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1].slice(-2)}`
}

function documentFieldValue(field, template = null) {
  const value = fieldValueFor(field, template)
  if (field.type === 'checkbox') return ''
  if (field.type === 'level' && /^(?:ejercicios|ejercicios-codigo)\.tex$/i.test(String(template?.archivo || ''))) return matchCourse(value) || String(value ?? '').trim()
  return field.type === 'date' || field.key === 'date' ? formatDocumentDate(value) : String(value ?? '').trim()
}

function documentFieldStoredValue(field) {
  const value = fieldValues[field.key]
  if (field.type === 'checkbox') return Boolean(value)
  return String(value || '').trim()
}

function infoEnabledForTemplate(template) {
  return templateOption(template, 'includeInfo', false)
}

function templateOption(template, key, fallback) {
  const field = template?.metadata.fields.find((candidate) => candidate.key === key)
  return field ? Boolean(fieldValues[key] ?? field.default) : (template?.metadata.render?.[key] ?? fallback)
}

function dateInputValue(value) {
  const text = String(value || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  const match = text.match(/^(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/)
  if (!match) return text
  const year = match[3].length === 2 ? `20${match[3]}` : match[3]
  return `${year}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`
}

function matchCourse(value) {
  const normalized = normalizeName(value).replaceAll(' ', '')
  return [...new Set(mathSubjects.map((subject) => subject.course))]
    .find((course) => normalized.startsWith(normalizeName(course).replaceAll(' ', ''))) || null
}

function matchSubject(value, course) {
  const normalized = normalizeName(value)
  return mathSubjects.find((subject) => subject.course === course
    && (normalizeName(subject.title) === normalized || normalized.includes(normalizeName(subject.title)))) || null
}

function syncCurriculumFromFields() {
  const courseField = unifiedFields.value.find((field) => field.type === 'group' || field.type === 'course' || field.key === 'course')
  const subjectField = unifiedFields.value.find((field) => field.type === 'subject' || field.key === 'subject')
  const selectedGroup = groupOptions.value.find((group) => group.value === fieldValues[courseField?.key])
  const course = selectedGroup?.course || fieldValues.level || matchCourse(courseField ? fieldValues[courseField.key] : '')
  const subject = mathSubjects.find((item) => item.id === selectedGroup?.subjectId)
    || matchSubject(selectedGroup?.subject || (subjectField ? fieldValues[subjectField.key] : ''), course)
  const currentSubject = mathSubjects.find((item) => item.id === documentCurriculum.value.subjectId)
  documentCurriculum.value = {
    ...documentCurriculum.value,
    course,
    subjectId: subject?.id || (currentSubject?.course === course ? currentSubject.id : null),
    conceptIds: subject?.id === documentCurriculum.value.subjectId ? documentCurriculum.value.conceptIds : [],
  }
  syncCurriculumSource()
  invalidatePreview()
}

function onFieldInput(field = null) {
  if (field?.type === 'level') {
    const groupField = unifiedFields.value.find((candidate) => candidate.type === 'group' || candidate.type === 'course')
    const group = groupOptions.value.find((option) => option.value === fieldValues[groupField?.key])
    if (group && group.course !== fieldValues[field.key]) {
      fieldValues[groupField.key] = ''
      documentAssessment.groupId = null
    }
  }
  if (field && (field.type === 'group' || field.type === 'course' || field.key === 'course')) {
    const group = groupOptions.value.find((option) => option.value === fieldValues[field.key])
    if (group) {
      if (unifiedFields.value.some((candidate) => candidate.key === 'level')) fieldValues.level = group.course
      if (documentAssessment.evaluable) documentAssessment.groupId = group.id
      unifiedFields.value
        .filter((candidate) => candidate.type === 'subject' || candidate.key === 'subject')
        .forEach((subjectField) => { fieldValues[subjectField.key] = group.subject })
    }
  }
  syncCurriculumFromFields()
  invalidatePreview()
}

function toggleEvaluable() {
  documentAssessment.evaluable = !documentAssessment.evaluable
  if (documentAssessment.evaluable) {
    documentAssessment.groupId = selectedGroupOption.value?.id || documentAssessment.groupId || null
    documentAssessment.shortName ||= summaryFieldValue(fieldValues, ['title', 'titulo'])
  }
}

function resetDocumentAssessment() {
  documentAssessment.evaluable = false
  documentAssessment.groupId = null
  documentAssessment.shortName = ''
  documentAssessment.gradebookItemId = null
  documentAssessment.alignment = null
  documentAssessment.practiceConceptIds = null
}

function resetWorkflow() {
  clearTimeout(draftTimer)
  Object.keys(segmentedQueueBlocks).forEach((key) => delete segmentedQueueBlocks[key])
  assessmentEditorDialog.value = false
  practiceMapDialog.value = false
  assessmentEditorSections.value = []
  assessmentEditorAlignment.value = null
  activeDraftId.value = null
  if (documentVariation.state.visible) documentVariation.close()
  revokeSourceFiles()
  revokeGeneratedSegmentArtifacts()
  sourceLatexDraft.value = ''
  selectedDocumentId.value = null
  creationContext.value = null
  createdAt.value = null
  selectedTemplateKey.value = ''
  selectedTemplateKeys.value = []
  selectedPreviewTemplateKey.value = ''
  lastDocumentPreviewKey.value = ''
  Object.keys(fieldValues).forEach((key) => delete fieldValues[key])
  resetDocumentAssessment()
  documentCurriculum.value = emptyCurriculum()
  exerciseCompleteness.value = 'all'
  exercisePublication.value = 'all'
  exerciseSolution.value = 'all'
  Object.assign(appliedExerciseStatus, { completeness: 'all', publication: 'all', solution: 'all', competencial: false })
  exerciseQuery.value = ''
  generationInstructions.value = ''
  documentContent.value = createDocumentContent()
  optionalRequiredCount.value = 1
  Object.keys(selectedVersions).forEach((key) => delete selectedVersions[key])
  currentStep.value = 1
  maxVisitedStep.value = 1
  compileError.value = ''
  compileErrorVisible.value = false
  documentCode.value = ''
  Object.keys(finalCodes).forEach((key) => delete finalCodes[key])
  Object.keys(recycledHeadersToReview).forEach((key) => delete recycledHeadersToReview[key])
  codeEditorVisible.value = false
  codeEditorKey.value = ''
  documentCodeNeedsRegeneration.value = true
  viewedDocument.value = null
  storedTemplateSnapshots.value = []
  Object.keys(updatedDocumentTemplates).forEach((key) => delete updatedDocumentTemplates[key])
  viewerAssessmentExercises.value = []
  viewerAssessmentLoading.value = false
  revokePreview()
}

function newDocument() {
  resetWorkflow()
  mode.value = 'editor'
  markDocumentBaseline()
}

function newDocumentWithContext(context) {
  resetWorkflow()
  creationContext.value = { ...context }
  mode.value = 'editor'
  markDocumentBaseline()
}

async function backToLibrary(options = {}) {
  if (assessmentEditorDialog.value && !options?.saved && !window.confirm('Hay cambios en el editor de la matriz sin aplicar. ¿Quieres salir y descartarlos?')) return false
  if (!options?.saved && !(await saveDraft())) return false
  resetWorkflow()
  mode.value = 'library'
  documentEditorBaseline.value = ''
  return true
}

async function removeDraft(draft) {
  if (!draft?.id || !window.confirm(`¿Eliminar el borrador «${draft.title || 'Documento sin título'}»?`)) return
  try {
    await draftWrites.catch(() => {})
    await deleteDoc(doc(draftCollection(), draft.id))
    const uid = auth.currentUser?.uid
    const prefix = `teachers/${uid}/documentDrafts/${draft.id}/`
    await Promise.allSettled((draft.state?.sourceFiles || []).filter((file) => file.path?.startsWith(prefix)).map((file) => deleteObject(storageRef(storage, file.path))))
    drafts.value = drafts.value.filter((item) => item.id !== draft.id)
  } catch (error) { draftError.value = 'No se ha podido eliminar el borrador.'; console.error('Error al eliminar borrador:', error) }
}

async function assessmentModelsForDocument(documentData) {
  const references = (Array.isArray(documentData?.ejercicios) ? documentData.ejercicios : [])
    .slice()
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
  const labels = documentAssessmentLabels(documentData, references)
  return Promise.all(references.map(async (reference, order) => {
    let exercise = reference.snapshot || props.exercises.find((candidate) => candidate.id === reference.exerciseId)
    if (!exercise) {
      const snapshot = await getDoc(doc(db, 'ejercicios', reference.exerciseId))
      if (!snapshot.exists()) return null
      exercise = { id: snapshot.id, ...snapshot.data() }
    }
    const version = Number(reference.version) || 0
    const resolved = resolveDocumentExerciseVersion(exercise, reference)
    if (!resolved) return null
    const active = resolved.version
    const structure = resolved.archived
      ? versionStructure({ ...exercise, ...resolved.version, variaciones: [] }, 0)
      : versionStructure(exercise, resolved.index)
    return assessmentExerciseModel({
      exerciseId: reference.exerciseId,
      sourceBlockId: reference.blockId || '',
      version,
      structure: {
        ...structure,
        pdfenunciadocompleto: structure.pdfenunciadocompleto || active?.pdf?.enunciado || '',
        pdfsolucioncompleto: structure.pdfsolucioncompleto || active?.pdf?.resuelto || '',
      },
      assessment: reference.snapshot?.assessment || reference.assessment || {},
      metrics: reference.metrics,
      order,
      ...labels[order],
    })
  })).then((models) => models.filter(Boolean))
}

async function viewDocument(documentData) {
  if (!documentData || !documentCardPdf(documentData)) return
  editDocument(documentData)
  viewedDocument.value = documentData
  const storedTemplates = Array.isArray(documentData.plantillas) && documentData.plantillas.length
    ? documentData.plantillas
    : (documentData.plantilla ? [documentData.plantilla] : [])
  const storedPdfs = Array.isArray(documentData.pdfs) && documentData.pdfs.length
    ? documentData.pdfs
    : [documentData.pdf]
  previewDocuments.value = storedPdfs.map((pdf, index) => ({
    templateKey: selectedTemplates.value[index]?.key || pdf.templateKey || storedTemplates[index]?.archivo || `pdf-${index}`,
    name: storedTemplates[index]?.nombre || storedTemplates[index]?.archivo || `Documento ${index + 1}`,
    url: pdf.url,
    path: pdf.path || '',
    blob: null,
    code: storedFinalCode(documentData, selectedTemplates.value[index], index),
    assetSignature: documentAssetSignature(),
  })).filter((entry) => entry.url)
  selectedPreviewTemplateKey.value = previewDocuments.value[0]?.templateKey || ''
  previewUrl.value = previewDocuments.value[0]?.url || documentData.pdf?.url || ''
  mode.value = 'viewer'
  if (documentData.assessment?.evaluable) {
    viewerAssessmentLoading.value = true
    try {
      viewerAssessmentExercises.value = await assessmentModelsForDocument(documentData)
    } catch (error) {
      documentsError.value = error.message || 'No se ha podido cargar la matriz de evaluación.'
    } finally {
      viewerAssessmentLoading.value = false
    }
  }
}

function requestDeleteDocument(documentData) {
  documentDeleteTarget.value = documentData
  documentDeleteDialog.value = true
}

function storagePathFromUrl(url = '') {
  try {
    const pathname = new URL(url).pathname
    const marker = '/o/'
    const markerIndex = pathname.indexOf(marker)
    if (markerIndex === -1) return ''
    return decodeURIComponent(pathname.slice(markerIndex + marker.length))
  } catch {
    return ''
  }
}

async function deleteDocument() {
  const documentData = documentDeleteTarget.value
  if (!documentData?.id || isDeletingDocument.value) return
  isDeletingDocument.value = true
  documentsError.value = ''
  try {
    const paths = new Set()
    if (documentData.pdf?.path) paths.add(documentData.pdf.path)
    if (documentData.pdf?.url) {
      const path = storagePathFromUrl(documentData.pdf.url)
      if (path) paths.add(path)
    }
    ;(Array.isArray(documentData.pdfs) ? documentData.pdfs : []).forEach((pdf) => {
      if (pdf?.path) paths.add(pdf.path)
      if (pdf?.url) {
        const path = storagePathFromUrl(pdf.url)
        if (path) paths.add(path)
      }
    })
    ;(documentData.content?.source?.options?.files || []).forEach((file) => {
      if (file?.path) paths.add(file.path)
      if (file?.url) {
        const path = storagePathFromUrl(file.url)
        if (path) paths.add(path)
      }
    })
    ;flattenDocumentBlocks(documentData.content?.blocks || []).forEach((block) => {
      ;(block?.snapshot?.matrixFiles || []).forEach((file) => {
        if (file?.path) paths.add(file.path)
        else if (file?.url) {
          const path = storagePathFromUrl(file.url)
          if (path) paths.add(path)
        }
      })
    })
    await Promise.all([...paths].map(async (path) => {
      try {
        await deleteObject(storageRef(storage, path))
      } catch (error) {
        if (error?.code !== 'storage/object-not-found') throw error
      }
    }))
    await syncDocumentAssessment({
      documentId: documentData.id,
      previousGroupId: documentData.assessment?.groupId || null,
    })
    await deleteDoc(doc(db, 'documentos', documentData.id))
    emit('assessment-saved', {
      documentId: documentData.id,
      previousGroupId: documentData.assessment?.groupId || null,
      groupId: null,
      item: null,
    })
    documents.value = documents.value.filter((item) => item.id !== documentData.id)
    documentDeleteDialog.value = false
    documentDeleteTarget.value = null
  } catch (error) {
    documentsError.value = error.message || 'No se ha podido eliminar el documento.'
    console.error('Error al eliminar documento:', error)
  } finally {
    isDeletingDocument.value = false
  }
}

function selectViewerDocument(entry) {
  if (!entry) return
  selectedPreviewTemplateKey.value = entry.templateKey
  previewUrl.value = entry.url
}

function selectAssessmentPreview() {
  selectedPreviewTemplateKey.value = ASSESSMENT_PREVIEW_KEY
}

function previewEntryForTemplate(templateKey) {
  return previewDocuments.value.find((entry) => entry.templateKey === templateKey) || null
}

function documentFileName(entry) {
  const base = String(entry?.name || 'documento')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '') || 'documento'
  return `${base}.pdf`
}

async function documentBlob(entry) {
  if (entry?.blob instanceof Blob) return entry.blob
  if (!entry?.url) throw new Error('El PDF todavía no está disponible.')
  const response = await fetch(browserAssetUrl(entry.url))
  if (!response.ok) throw new Error(`No se ha podido descargar el PDF (HTTP ${response.status}).`)
  return response.blob()
}

async function downloadGeneratedDocument(entry) {
  try {
    const blob = await documentBlob(entry)
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = documentFileName(entry)
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (error) {
    compileError.value = error.message || 'No se ha podido descargar el documento.'
    compileErrorVisible.value = true
  }
}

async function printGeneratedDocument(entry) {
  const printWindow = window.open('', '_blank')
  if (!printWindow) {
    compileError.value = 'El navegador ha bloqueado la ventana de impresión.'
    compileErrorVisible.value = true
    return
  }
  try {
    printWindow.document.write('<p style="font-family:sans-serif">Preparando documento…</p>')
    const blob = await documentBlob(entry)
    const url = URL.createObjectURL(blob)
    let printRequested = false
    const requestPrint = () => {
      if (printRequested || printWindow.closed) return
      printRequested = true
      printWindow.focus()
      printWindow.print()
    }
    printWindow.addEventListener('load', () => {
      setTimeout(() => {
        requestPrint()
      }, 350)
    }, { once: true })
    printWindow.location.replace(url)
    setTimeout(requestPrint, 1500)
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  } catch (error) {
    printWindow.close()
    compileError.value = error.message || 'No se ha podido imprimir el documento.'
    compileErrorVisible.value = true
  }
}

function setOptionalRequiredCount(value) {
  optionalRequiredCount.value = value
  invalidatePreview()
}

function previousStep() {
  if (currentStep.value > 1) currentStep.value -= 1
}

function prepareGeneratedDocument() {
  if (!documentCodeNeedsRegeneration.value && documentCode.value.trim()) return
  if (contentWorkspaceMode.value === 'latex') {
    // La previsualización del editor usa la plantilla actual y el código de
    // entrada; no reutilices un código final de un borrador anterior.
    selectedTemplates.value.forEach((template) => {
      finalCodes[template.key] = generatedCodeForTemplate(template)
    })
  }
  documentCode.value = finalCodes[selectedTemplateKey.value] ?? generatedCode()
}

async function nextStep() {
  await goToVisitedStep(currentStep.value + 1)
}

async function goToVisitedStep(step) {
  if (step === currentStep.value || !canAccessStep(step)) return
  currentStep.value = step
  maxVisitedStep.value = Math.max(maxVisitedStep.value, step)
  if (step === lastStep.value) {
    prepareGeneratedDocument()
    documentCodeNeedsRegeneration.value = false
    await compileDocument()
  }
}

async function compilerRequest(path, options = {}) {
  let response
  try {
    const token = await auth.currentUser?.getIdToken()
    response = await fetch(`${props.compilerBaseUrl}${path}`, {
      ...options,
      signal: options.signal || AbortSignal.timeout(60000),
      headers: { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
  } catch (error) {
    throw new Error(`No se ha podido conectar con el compilador LaTeX (${path}): ${error?.message || 'error de red'}`)
  }
  if (response.ok) return response
  let details = {}
  try { details = await response.json() } catch { /* La API puede devolver texto. */ }
  throw new Error(details.log || details.message || `Error del compilador (${response.status})`)
}

async function compileDocument(force = false, options = {}) {
  if (!selectedTemplates.value.length || isCompiling.value) return
  const templatesToCompile = options.templateKey ? selectedTemplates.value.filter((template) => template.key === options.templateKey) : selectedTemplates.value
  const assetSignature = documentAssetSignature()
  const directSourceCode = typeof options.directSourceCode === 'string' ? options.directSourceCode : null
  const codeForTemplate = (template) => ensureDocumentShortAnswers(directSourceCode === null
    ? activeDocumentCode(template)
    : generatedCodeForTemplate(template, { directSourceCode }), template)
  if (!force && previewDocuments.value.length === templatesToCompile.length && previewDocuments.value.every((entry) => entry.assetSignature === assetSignature && entry.code === codeForTemplate(templatesToCompile.find((template) => template.key === entry.templateKey)))) return
  isCompiling.value = true
  emit('busy-change', true)
  compileError.value = ''
  compileErrorVisible.value = false
  try {
    const entries = []
    const compilationErrors = []
    const assets = await documentAssets()
    for (const template of templatesToCompile) {
      delete templateCompileErrors[template.key]
      let code = ''
      let compilerPreamble = ''
      let compilerBody = ''
      let inputSource = null
      try {
        code = codeForTemplate(template)
        if (directSourceCode === null && code !== activeDocumentCode(template)) finalCodes[template.key] = code
        inputSource = directSourceCode ?? (contentWorkspaceMode.value === 'latex' ? sourceLatexCode.value : null)
        const repairedCode = template.metadata.fullDocument === true ? code : ensureShortAnswerTikzCompatibility(ensureTikzPaddingCompatibility(normalizeAlignedLineBreaks(repairNestedLegacyDocument(code))))
        if (repairedCode !== code) {
          finalCodes[template.key] = repairedCode
          code = repairedCode
        }
        const split = splitFinalDocumentCode(code, template.codigo, { preservePreambleInputs: template.metadata.fullDocument === true })
        compilerPreamble = split.preamble
        compilerBody = split.body
        const compilerName = `document-${codeCompilationId}-${template.key.replace(/[^A-Za-z0-9_-]/g, '-')}.tex`
        await compilerRequest('/preambles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: compilerName, content: compilerPreamble }),
        })
        const response = await compilerRequest('/compile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: compilerBody, preamble_name: compilerName, assets }),
        })
        const blob = await response.blob()
        entries.push({ templateKey: template.key, name: template.nombre || template.metadata.name, code, blob, url: URL.createObjectURL(blob), assetSignature })
      } catch (error) {
        const message = error.message || 'error de compilación'
        const compiledSource = compilerDocumentSource(compilerPreamble, compilerBody)
        const diagnostics = parseLatexDiagnostics(message, { source: code, compiledSource })
        const contentSource = editablePartsForTemplate(code, template).content
        const contentDiagnostics = parseLatexDiagnostics(message, { source: contentSource, compiledSource, bodyOnly: true })
        const localDiagnostics = !compilerPreamble && !compilerBody ? diagnoseLatexStructure(code) : []
        templateCompileErrors[template.key] = {
          templateKey: template.key,
          name: template.nombre || template.metadata.name,
          message,
          source: code,
          diagnostics: localDiagnostics.length ? localDiagnostics : diagnostics,
          contentSource,
          contentDiagnostics,
          inputSource,
          inputDiagnostics: inputSource === null ? [] : parseLatexDiagnostics(message, { source: inputSource, compiledSource, bodyOnly: true }),
        }
        compilationErrors.push(`${template.nombre || template.metadata.name}: ${message}${latexErrorContext(message, compilerPreamble, compilerBody)}`)
      }
    }
    if (!entries.length) throw new Error(compilationErrors.join('\n\n') || 'No se ha podido compilar ningún documento.')
    const oldEntries = previewDocuments.value
    const retainedEntries = options.templateKey ? oldEntries.filter((entry) => entry.templateKey !== options.templateKey) : []
    oldEntries.filter((entry) => !retainedEntries.includes(entry)).forEach((entry) => { if (entry.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url) })
    entries.unshift(...retainedEntries)
    entries.sort((left, right) => selectedTemplates.value.findIndex((template) => template.key === left.templateKey) - selectedTemplates.value.findIndex((template) => template.key === right.templateKey))
    previewDocuments.value = entries
    const active = entries.find((entry) => entry.templateKey === selectedPreviewTemplateKey.value) || entries[0]
    if (active) {
      selectedPreviewTemplateKey.value = active.templateKey
      previewBlob.value = active.blob
      previewCode.value = active.code
      previewAssetSignature.value = active.assetSignature
      previewUrl.value = active.url
    }
    if (compilationErrors.length) {
      compileError.value = compilationErrors.join('\n\n')
      compileErrorVisible.value = true
    }
  } catch (error) {
    compileError.value = error.message || 'No se ha podido compilar el documento.'
    compileErrorVisible.value = true
  } finally {
    isCompiling.value = false
    emit('busy-change', false)
  }
}

async function compileCurrentSourceLatex() {
  const code = String(sourceLatexCode.value || '')
  if (!code.trim() && !selectedTemplates.value.every((template) => template.metadata.allowEmptyContent === true)) {
    compileError.value = 'Escribe o genera primero el código LaTeX que quieres compilar.'
    compileErrorVisible.value = true
    return
  }
  // Esta ruta es deliberadamente independiente de la generación con IA: usa
  // exactamente el borrador visible y se limita a adaptarlo a cada plantilla.
  await compileDocument(true, { directSourceCode: code })
  if (selectedTemplates.value.some((template) => {
    const preview = previewDocuments.value.find((entry) => entry.templateKey === template.key)
    return preview && preview.code === generatedCodeForTemplate(template, { directSourceCode: code })
      && finalCodes[template.key] !== preview.code
  })) documentCodeNeedsRegeneration.value = true
}

function selectPreviewTemplate(templateKey) {
  const entry = previewDocuments.value.find((candidate) => candidate.templateKey === templateKey)
  if (!entry) return
  selectedPreviewTemplateKey.value = templateKey
  documentCode.value = finalCodes[templateKey] ?? entry.code
  previewBlob.value = entry.blob
  previewCode.value = entry.code
  previewAssetSignature.value = entry.assetSignature
  previewUrl.value = entry.url
}

const editingTemplate = computed(() => selectedTemplates.value.find((template) => template.key === codeEditorKey.value))
const currentTemplateAvailable = computed(() => Boolean(editingTemplate.value && props.templates.some((template) => template.archivo === editingTemplate.value.archivo)))
const editingFinalCode = computed({
  get: () => finalCodes[codeEditorKey.value] ?? (previewEntryForTemplate(codeEditorKey.value)?.code || activeDocumentCode(editingTemplate.value)),
  set: (value) => { finalCodes[codeEditorKey.value] = value },
})
const editingDocumentContent = computed({
  get: () => editablePartsForTemplate(editingFinalCode.value, editingTemplate.value).content,
  set: (value) => {
    const parts = editablePartsForTemplate(editingFinalCode.value, editingTemplate.value)
    finalCodes[codeEditorKey.value] = joinEditableParts(parts, value)
  },
})
const editingCodeIsCompiled = computed(() => previewEntryForTemplate(codeEditorKey.value)?.code === editingFinalCode.value)
const editingCompilationError = computed(() => {
  const error = templateCompileErrors[codeEditorKey.value]
  return error ? { ...error, source: error.contentSource, diagnostics: error.contentDiagnostics || [] } : null
})
async function locateDocumentCompileError() {
  const error = Object.values(templateCompileErrors)[0]
  if (!error) return
  openFinalCode(error.templateKey)
  compileErrorVisible.value = false
  await nextTick()
  const diagnostic = (error.contentDiagnostics || []).find((item) => item.line)
  if (diagnostic && editingDocumentContent.value === error.contentSource) finalCodeEditor.value?.goToLine(diagnostic.line, diagnostic.column)
}
function openFinalCode(templateKey) {
  if (!selectedTemplates.value.some((template) => template.key === templateKey)) {
    showAppErrorToast('No se ha encontrado la plantilla ni una copia guardada de su preámbulo.')
    return
  }
  codeEditorKey.value = templateKey
  const code = editingFinalCode.value
  const repaired = repairNestedLegacyDocument(code)
  if (repaired !== code) finalCodes[templateKey] = repaired
  selectedPreviewTemplateKey.value = templateKey
  codeEditorVisible.value = true
}
function regenerateFinalCode() {
  if (!editingTemplate.value) return
  if (!window.confirm('Se sustituirá el código de este documento por el generado desde sus campos, contenido y plantilla. ¿Continuar?')) return
  const layoutSource = editingFinalCode.value
  delete finalCodes[codeEditorKey.value]
  updatedDocumentTemplates[codeEditorKey.value] = true
  // Keep the regenerated code stable until another explicit regeneration.
  finalCodes[codeEditorKey.value] = generatedCodeForTemplate(editingTemplate.value, { layoutSource })
}
function updateDocumentTemplate() {
  if (!editingTemplate.value || !currentTemplateAvailable.value) return
  if (!window.confirm('Se sustituirá la plantilla guardada por la versión actual. El contenido se conservará y tendrás que recompilar el documento. ¿Continuar?')) return
  const content = appendShortAnswers(editingDocumentContent.value, {
    enabled: editingTemplate.value.metadata.content === 'exercises' && templateOption(editingTemplate.value, 'includeAnswers', false),
    supported: templateDefinesCommand(editingTemplate.value, 'soluciones'),
    after: editingTemplate.value.metadata.after,
  })
  updatedDocumentTemplates[codeEditorKey.value] = true
  const fresh = generatedCodeForTemplate(editingTemplate.value, { directSourceCode: '' })
  const parts = editablePartsForTemplate(fresh, editingTemplate.value)
  finalCodes[codeEditorKey.value] = joinEditableParts(parts, content)
}
async function compileEditingFinalCode() {
  if (!editingFinalCode.value.trim() || isCompiling.value) return
  finalCodes[codeEditorKey.value] = editingFinalCode.value
  await compileDocument(true, { templateKey: codeEditorKey.value })
}
async function saveEditingFinalCode() {
  currentStep.value = lastStep.value
  await saveDocument()
}

function documentCardTitle(documentData) {
  const values = documentData.campos || {}
  return values.title || values.titulo || values.subject || values.asignatura || documentData.plantilla?.nombre || 'Documento sin título'
}

function documentCardGroup(documentData) {
  const values = documentData.campos || {}
  const level = String(values.level || values.nivel || documentData.curriculum?.course || '').trim()
  const group = String(values.course || values.curso || values.group || values.grupo || documentData.groupContext?.name || '').trim()
  if (!level) return group || 'Sin nivel o grupo'
  if (!group || normalizeName(group).replace(/\s/g, '').startsWith(normalizeName(level).replace(/\s/g, ''))) return group || level
  return `${level} · ${group}`
}

const toolbarDocument = computed(() => mode.value === 'viewer' && viewedDocument.value
  ? viewedDocument.value
  : { campos: fieldValues, curriculum: documentCurriculum.value, groupContext: creationContext.value, plantilla: selectedTemplate.value })

function documentCardDate(documentData) {
  return formatDocumentDate(documentData.campos?.date || documentData.campos?.fecha || documentData.programming?.date || '')
}

function documentCardTemplates(documentData) {
  if (documentData.isDraft) {
    const state = documentData.state || {}
    return (state.selectedTemplateKeys || []).map((key) => {
      const template = documentTemplates.value.find((item) => item.key === key)
      const saved = (state.selectedTemplateLabels || []).find((item) => item.key === key)
      return template?.nombre || template?.metadata?.name || saved?.nombre || key
    })
  }
  const templates = Array.isArray(documentData.plantillas) && documentData.plantillas.length ? documentData.plantillas : [documentData.plantilla]
  return templates.filter(Boolean).map((template) => template.nombre || template.archivo || 'Plantilla')
}

function documentCardPdf(documentData) {
  return documentData.pdf?.url || documentData.pdfs?.find((pdf) => pdf?.url)?.url || ''
}

async function loadDocuments() {
  isLoadingDocuments.value = true
  documentsError.value = ''
  try {
    const snapshot = await getDocs(collection(db, 'documentos'))
    documents.value = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  } catch (error) {
    documentsError.value = 'No se han podido cargar los documentos de Firestore.'
    console.error('Error al cargar documentos:', error)
  } finally {
    isLoadingDocuments.value = false
  }
}

function storedFinalCode(documentData, template, index) {
  const storedKey = documentData.pdfs?.[index]?.templateKey || documentData.plantillas?.[index]?.key
  return documentData.codigos?.[template?.key] || documentData.codigos?.[storedKey] || documentData.codigos?.[template?.archivo] || (index === 0 ? documentData.codigo || '' : '')
}

function editDocument(documentData) {
  resetWorkflow()
  storedTemplateSnapshots.value = (documentData.plantillas?.length ? documentData.plantillas : [documentData.plantilla]).filter((template) => template?.codigo)
  const storedTemplates = Array.isArray(documentData.plantillas) && documentData.plantillas.length
    ? documentData.plantillas
    : (documentData.plantilla ? [documentData.plantilla] : [])
  const templates = storedTemplates.map((stored) => documentTemplates.value.find((item) => item.archivo === stored.archivo || item.nombre === stored.nombre)).filter(Boolean)
  const template = templates[0]
  if (!template) {
    documentsError.value = 'La plantilla utilizada por este documento ya no está disponible.'
    return
  }
  selectedDocumentId.value = documentData.id
  creationContext.value = documentData.programming && !documentData.programming.hidden
    ? { ...documentData.programming }
    : null
  createdAt.value = documentData.createdAt || null
  selectedTemplateKeys.value = templates.map((item) => item.key)
  selectedTemplateKey.value = template.key
  selectedPreviewTemplateKey.value = template.key
  templates.forEach((item, index) => {
    const code = storedFinalCode(documentData, item, index)
    if (code) finalCodes[item.key] = repairNestedLegacyDocument(code)
  })
  resetFields()
  Object.assign(fieldValues, documentData.campos || {})
  unifiedFields.value.filter((field) => field.type === 'checkbox').forEach((field) => {
    const stored = documentData.campos?.[field.key]
    fieldValues[field.key] = stored === undefined || stored === null
      ? Boolean(field.default)
      : (stored === true || stored === 'true' || stored === 1 || stored === '1')
  })
  const storedAssessment = documentData.assessment || documentData.evaluacion || {}
  documentAssessment.evaluable = Boolean(storedAssessment.evaluable)
  documentAssessment.groupId = storedAssessment.groupId || null
  documentAssessment.shortName = String(storedAssessment.shortName || '').trim()
  documentAssessment.gradebookItemId = storedAssessment.gradebookItemId || null
  documentAssessment.alignment = storedAssessment.alignment ? JSON.parse(JSON.stringify(storedAssessment.alignment)) : null
  documentAssessment.practiceConceptIds = Array.isArray(storedAssessment.practiceConceptIds) ? [...storedAssessment.practiceConceptIds] : null
  unifiedFields.value.filter((field) => field.type === 'date' || field.key === 'date').forEach((field) => {
    fieldValues[field.key] = dateInputValue(fieldValues[field.key])
  })
  const savedCurriculum = documentData.curriculum || {}
  const savedCourse = savedCurriculum.course
    || documentData.course
    || documentData.campos?.course
    || documentData.campos?.curso
  const savedSubjectId = savedCurriculum.subjectId || documentData.subjectId || documentData.asignaturaId
  const savedSubject = mathSubjects.find((subject) => subject.id === savedSubjectId)
    || matchSubject(savedCurriculum.subject || documentData.subject || documentData.campos?.subject, matchCourse(savedCourse))
    || matchSubject(documentData.campos?.subject, matchCourse(savedCourse))
  if (unifiedFields.value.some((field) => field.key === 'level') && !fieldValues.level) fieldValues.level = selectedGroupOption.value?.course || matchCourse(savedCourse) || savedSubject?.course || ''
  const legacyConceptIds = documentData.conceptIds || documentData.conceptos || documentData.curriculum?.concepts
  documentCurriculum.value = {
    ...emptyCurriculum(),
    ...savedCurriculum,
    course: savedCourse || savedSubject?.course || null,
    subjectId: savedSubject?.id || savedSubjectId || null,
    conceptIds: Array.isArray(savedCurriculum.conceptIds)
      ? [...savedCurriculum.conceptIds]
      : (Array.isArray(legacyConceptIds) ? [...legacyConceptIds] : []),
    competencial: Boolean(savedCurriculum.competencial),
  }
  curriculumPickerKey.value += 1
  documentContent.value = documentContentFromRecord(documentData)
  sourceLatexDraft.value = String(documentContent.value.source.options?.code || '')
  sourceFiles.value = (documentContent.value.source.options?.files || []).map((file, index) => ({
    ...file,
    id: file.id || `source-${index + 1}`,
    compilerName: file.compilerName || sourceCompilerName(file, index),
    previewUrl: file.url || '',
    file: null,
  }))
  optionalRequiredCount.value = Number(documentData.optativos?.elegir) || 1
  normalizeQueueSections()
  exerciseQueue.value.forEach((item) => { selectedVersions[item.exerciseId] = Math.max(0, queueVersionIndex(item)) })
  previewUrl.value = documentData.pdf?.url || ''
  previewCode.value = documentData.codigo || ''
  documentCode.value = documentData.codigo || generatedCode()
  documentCodeNeedsRegeneration.value = false
  previewDocuments.value = []
  if (Array.isArray(documentData.pdfs)) {
    previewDocuments.value = documentData.pdfs.map((pdf, index) => ({
      templateKey: templates[index]?.key,
      name: templates[index]?.nombre || templates[index]?.metadata.name,
      url: pdf.url,
      blob: null,
      code: storedFinalCode(documentData, templates[index], index),
      path: pdf.path || '',
      assetSignature: documentAssetSignature(),
    })).filter((entry) => entry.templateKey && entry.url)
  }
  currentStep.value = 1
  maxVisitedStep.value = lastStep.value
  mode.value = 'editor'
  markDocumentBaseline()
}

function copyDocumentWithContext(documentData, context) {
  if (!groupOptions.value.some((group) => group.id === context.groupId)) {
    showAppErrorToast('No se encuentra el grupo de destino. No se ha creado la copia.')
    return
  }
  editDocument(copyVariationData(documentData))
  if (selectedDocumentId.value !== documentData.id) return
  const oldValues = selectedTemplates.value.map((template) => ({
    key: template.key,
    before: renderTemplateWrapper(template.metadata.before, template.metadata, (field) => documentFieldValue(field, template)),
    after: renderTemplateWrapper(template.metadata.after, template.metadata, (field) => documentFieldValue(field, template)),
    header: headerCode(template),
  }))
  const previousCurriculum = { ...documentCurriculum.value }
  selectedDocumentId.value = null
  createdAt.value = null
  creationContext.value = { ...context }
  applyCreationContext()
  if (previousCurriculum.subjectId === documentCurriculum.value.subjectId) {
    documentCurriculum.value = { ...previousCurriculum, course: documentCurriculum.value.course, subjectId: documentCurriculum.value.subjectId }
  }
  documentAssessment.gradebookItemId = null
  documentAssessment.groupId = context.groupId
  documentContent.value.source.options = { ...documentContent.value.source.options, recycledFromDocumentId: documentData.id }
  const unmatched = []
  selectedTemplates.value.forEach((template) => {
    const old = oldValues.find((entry) => entry.key === template.key)
    let code = finalCodes[template.key] || ''
    const updated = {
      before: renderTemplateWrapper(template.metadata.before, template.metadata, (field) => documentFieldValue(field, template)),
      after: renderTemplateWrapper(template.metadata.after, template.metadata, (field) => documentFieldValue(field, template)),
      header: headerCode(template),
    }
    let replaced = false
    for (const key of ['before', 'after']) {
      if (old[key] && old[key] !== updated[key] && code.includes(old[key])) { code = code.replace(old[key], updated[key]); replaced = true }
    }
    if (old.header && old.header !== updated.header && code.includes(old.header)) { code = code.replace(old.header, updated.header); replaced = true }
    if ((old.before !== updated.before || old.after !== updated.after || old.header !== updated.header) && !replaced) {
      unmatched.push(template.nombre || template.metadata.name)
      recycledHeadersToReview[template.key] = code
    }
    finalCodes[template.key] = code
  })
  revokePreview()
  documentCode.value = finalCodes[selectedTemplateKey.value] || ''
  documentCodeNeedsRegeneration.value = false
  currentStep.value = 1
  maxVisitedStep.value = lastStep.value
  if (unmatched.length) showAppErrorToast(`Revisa la cabecera en el código de ${unmatched.join(', ')}: no se ha podido actualizar automáticamente.`)
}

function documentAssessmentPoints() {
  return selectedExercises.value
    .reduce((total, item) => total + (Number(queueMetrics(item).puntuacion) || 0), 0)
}

function documentProgrammingContext() {
  const dateField = unifiedFields.value.find((field) => field.type === 'date' || field.key === 'date')
  const date = dateInputValue(fieldValues[dateField?.key] || creationContext.value?.date)
  const groupId = selectedGroupOption.value?.id || documentAssessment.groupId || creationContext.value?.groupId || null
  if (!groupId || !date) return null
  const context = creationContext.value || {}
  return {
    groupId,
    date,
    ...(context.time ? { time: context.time } : {}),
    ...(Object.hasOwn(context, 'location') ? { location: context.location } : {}),
    ...(context.programmingDayId ? { programmingDayId: context.programmingDayId } : {}),
    ...(context.sessionKey ? { sessionKey: context.sessionKey } : {}),
    ...(context.sessionType ? { sessionType: context.sessionType } : {}),
    ...(context.sessionTitle ? { sessionTitle: context.sessionTitle } : {}),
    ...(context.sessionColor ? { sessionColor: context.sessionColor } : {}),
  }
}

function documentAssessmentItem(documentId) {
  if (!documentAssessment.evaluable) return null
  const shortName = documentAssessment.shortName.trim()
  const fullName = summaryFieldValue(fieldValues, ['title', 'titulo']) || shortName
  return {
    type: 'item',
    id: documentAssessment.gradebookItemId
      || globalThis.crypto?.randomUUID?.()
      || `documento-${documentId}-${Date.now()}`,
    nombre: fullName,
    nombreCorto: shortName,
    programming: documentProgrammingContext(),
    documentAssessment: {
      documentId,
      maxPoints: documentAssessmentPoints(),
      ...(documentAssessment.alignment ? { alignment: JSON.parse(JSON.stringify(documentAssessment.alignment)) } : {}),
      exercises: selectedExercises.value
        .map((item, order) => ({
          exerciseId: item.exerciseId,
          version: Number(item.version) || 0,
          ...(item.versionId ? { versionId: item.versionId } : {}),
          order,
          ...(item.blockId ? { blockId: item.blockId } : {}),
        })),
    },
  }
}

async function saveDocument() {
  if (currentStep.value !== lastStep.value || isSaving.value) return
  if (assessmentEditorDialog.value) {
    const sections = normalizedAssessmentSections(assessmentEditorSections.value)
    if (!sections) {
      const invalid = assessmentEditorSections.value.find((section) => !isValidAssessmentSection(section))
      showAppErrorToast(invalid ? `Revisa los logros y puntuaciones de ${invalid.exerciseLabel}, ${invalid.label}. Deben sumar ${invalid.maximum} puntos y avanzar de 0,25 en 0,25.` : 'La matriz necesita al menos un apartado válido antes de guardar.')
      selectAssessmentPreview()
      return
    }
    applyAssessmentEdits(sections)
  }
  const pendingHeader = Object.keys(recycledHeadersToReview).find((key) => finalCodes[key] === recycledHeadersToReview[key])
  if (pendingHeader) {
    showAppErrorToast('Revisa y actualiza la cabecera del documento en el editor de código antes de guardar la copia.')
    openFinalCode(pendingHeader)
    return
  }
  await compileDocument()
  if (previewDocuments.value.length !== selectedTemplates.value.length || selectedTemplates.value.some((template) => previewEntryForTemplate(template.key)?.code !== activeDocumentCode(template))) {
    showAppErrorToast('Compila correctamente todos los documentos antes de guardar. Hay código pendiente o errores de compilación.')
    return
  }
  isSaving.value = true
  emit('busy-change', true)
  documentsError.value = ''
  try {
    const reference = selectedDocumentId.value
      ? doc(db, 'documentos', selectedDocumentId.value)
      : doc(collection(db, 'documentos'))
    const previousDocument = documents.value.find((item) => item.id === reference.id) || null
    const previousSourcePaths = new Set(
      (previousDocument?.content?.source?.options?.files || [])
        .map((file) => file?.path || storagePathFromUrl(file?.url))
        .filter(Boolean),
    )
    const previousPdfPaths = new Set([
      previousDocument?.pdf?.path || storagePathFromUrl(previousDocument?.pdf?.url),
      ...(previousDocument?.pdfs || []).map((pdf) => pdf?.path || storagePathFromUrl(pdf?.url)),
    ].filter(Boolean))
    const previousMatrixPaths = new Set(
      flattenDocumentBlocks(previousDocument?.content?.blocks || [])
        .flatMap((block) => block?.snapshot?.matrixFiles || [])
        .map((file) => file?.path || storagePathFromUrl(file?.url))
        .filter(Boolean),
    )
    const recycledFrom = documentContent.value.source.options?.recycledFromDocumentId
    if (!selectedDocumentId.value && recycledFrom) {
      for (const block of flattenVariationBlocks(exerciseQueue.value)) {
        for (const file of block.snapshot?.matrixFiles || []) {
          const path = file.path || storagePathFromUrl(file.url)
          const key = `${block.exerciseId}:${file.key}`
          if (!file.url || !path?.startsWith(`documentos/${recycledFrom}/`) || generatedSegmentArtifacts.has(key)) continue
          const response = await fetch(browserAssetUrl(file.url))
          if (!response.ok) throw new Error(`No se ha podido copiar el PDF del ejercicio (HTTP ${response.status}).`)
          generatedSegmentArtifacts.set(key, { exerciseId: block.exerciseId, key: file.key, blob: await response.blob() })
        }
      }
    }
    const uploadedMatrixPaths = []
    for (const artifact of generatedSegmentArtifacts.values()) {
      const safeKey = artifact.key.replace(/[^A-Za-z0-9_-]/g, '-')
      const path = `documentos/${reference.id}/matriz/${artifact.exerciseId}/${safeKey}.pdf`
      await uploadBytes(storageRef(storage, path), artifact.blob, {
        contentType: 'application/pdf',
        customMetadata: { documentId: reference.id, exerciseId: artifact.exerciseId, segment: artifact.key },
      })
      const url = await getDownloadURL(storageRef(storage, path))
      const block = selectedExercises.value.find((item) => item.exerciseId === artifact.exerciseId && item.snapshot)
      if (block) {
        const structure = block.snapshot.structure
        if (artifact.key === 'main-statement') structure.pdfenunciado = url
        else if (artifact.key === 'main-solved') {
          structure.pdfsolucion = url
          structure.pdfsolucioncompleto = url
        } else {
          const partIndex = Number(artifact.key.match(/^part-(\d+)-solved$/)?.[1])
          if (Number.isInteger(partIndex) && structure.apartados?.[partIndex]) structure.apartados[partIndex].pdfsolucion = url
        }
        block.snapshot.matrixFiles = [...(block.snapshot.matrixFiles || []).filter((file) => file.key !== artifact.key), { key: artifact.key, path, url }]
      }
      uploadedMatrixPaths.push(path)
    }
    const uploadedSourceFiles = []
    const activeSourceFiles = [DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(documentContent.value.source.type)
      ? sourceFiles.value
      : []
    for (const [index, sourceFile] of activeSourceFiles.entries()) {
      const originalDocumentId = documentContent.value.source.options?.recycledFromDocumentId || documentContent.value.source.options?.variation?.sourceDocumentId
      const originalPath = sourceFile.path || storagePathFromUrl(sourceFile.url)
      if (!sourceFile.file && sourceFile.url && ((originalDocumentId && !selectedDocumentId.value && originalPath?.startsWith(`documentos/${originalDocumentId}/`)) || (activeDraftId.value && originalPath?.startsWith(`teachers/${auth.currentUser?.uid}/documentDrafts/${activeDraftId.value}/`)))) {
        const response = await fetch(browserAssetUrl(sourceFile.url))
        if (!response.ok) throw new Error(`No se ha podido copiar el adjunto ${sourceFile.name} (HTTP ${response.status}).`)
        sourceFile.file = new File([await response.blob()], sourceFile.name || sourceFile.compilerName || `fuente-${index}`, { type: sourceFile.contentType || response.headers.get('Content-Type') || '' })
      }
      if (!sourceFile.file && sourceFile.url) {
        uploadedSourceFiles.push({
          id: sourceFile.id,
          name: sourceFile.name,
          compilerName: sourceFile.compilerName,
          contentType: sourceFile.contentType || '',
          size: Number(sourceFile.size) || 0,
          path: sourceFile.path || '',
          url: sourceFile.url,
        })
        continue
      }
      if (!sourceFile.file) continue
      const safeName = sourceCompilerName(sourceFile.file, index)
      const path = `documentos/${reference.id}/fuentes/${sourceFile.id}-${safeName}`
      await uploadBytes(storageRef(storage, path), sourceFile.file, {
        contentType: sourceFile.contentType || sourceFile.file.type || 'application/octet-stream',
        customMetadata: { documentId: reference.id, sourceFileId: sourceFile.id },
      })
      uploadedSourceFiles.push({
        id: sourceFile.id,
        name: sourceFile.name,
        compilerName: sourceFile.compilerName || safeName,
        contentType: sourceFile.contentType || sourceFile.file.type || '',
        size: Number(sourceFile.size) || sourceFile.file.size || 0,
        path,
        url: await getDownloadURL(storageRef(storage, path)),
      })
    }
    if ([DOCUMENT_CONTENT_SOURCE_TYPES.IMAGE, DOCUMENT_CONTENT_SOURCE_TYPES.PDF].includes(documentContent.value.source.type)) {
      const replacements = new Map(sourceFiles.value.map((file) => [file.url, uploadedSourceFiles.find((stored) => stored.id === file.id)?.url]))
      const retained = documentContent.value.source.options?.retainedAssets
      if (retained) Object.values(retained).forEach((asset) => { if (replacements.get(asset.url)) asset.url = replacements.get(asset.url) })
      documentContent.value = replaceDocumentContentSource(documentContent.value, {
        type: documentContent.value.source.type,
        revision: documentContent.value.source.revision,
        options: sourceOptionsFor(documentContent.value.source.type, { files: uploadedSourceFiles }),
      }, { touch: false })
    }
    if (!selectedDocumentId.value && recycledFrom) {
      const retained = documentContent.value.source.options?.retainedAssets || {}
      for (const [name, asset] of Object.entries(retained)) {
        if (!asset.url || !storagePathFromUrl(asset.url)?.startsWith(`documentos/${recycledFrom}/`)) continue
        const response = await fetch(browserAssetUrl(asset.url))
        if (!response.ok) throw new Error(`No se ha podido copiar el adjunto ${name} (HTTP ${response.status}).`)
        const path = `documentos/${reference.id}/recursos/${crypto.randomUUID()}-${name.replace(/[^a-zA-Z0-9._-]/g, '-')}`
        await uploadBytes(storageRef(storage, path), await response.blob(), { contentType: response.headers.get('Content-Type') || 'application/octet-stream' })
        asset.url = await getDownloadURL(storageRef(storage, path))
      }
    }
    const uploadedPdfs = []
    for (const [index, entry] of previewDocuments.value.entries()) {
      if (!entry.blob) {
        if (entry.url) uploadedPdfs.push({ templateKey: entry.templateKey, url: entry.url, path: entry.path || '' })
        continue
      }
      const path = `documentos/${reference.id}/documento_${reference.id}_${index + 1}.pdf`
      await uploadBytes(storageRef(storage, path), entry.blob, { contentType: 'application/pdf', customMetadata: { documentId: reference.id } })
      uploadedPdfs.push({ templateKey: entry.templateKey, url: await getDownloadURL(storageRef(storage, path)), path })
    }
    const primaryPdf = uploadedPdfs[0]
    if (!primaryPdf) return
    const now = new Date().toISOString()
    // Completa de forma gradual los documentos antiguos al volver a guardarlos.
    // Nunca se inventa el identificador de una variante aún no persistida.
    selectedExercises.value.forEach((item) => {
      if (!item.versionId) {
        const exercise = exerciseForQueue(item)
        const id = resolveExerciseVersionReference(exercise, item)?.versionId
        if (id) item.versionId = id
      }
    })
    const assessmentItem = documentAssessmentItem(reference.id)
    const data = {
      plantilla: {
        archivo: selectedTemplate.value.archivo,
        nombre: selectedTemplate.value.metadata.name || selectedTemplate.value.nombre,
      },
      plantillas: selectedTemplates.value.map((template) => ({ key: template.key, archivo: template.archivo, nombre: template.nombre || template.metadata.name, codigo: template.codigo })),
      campos: Object.fromEntries(unifiedFields.value.map((field) => [field.key, documentFieldStoredValue(field)])),
      groupContext: selectedGroupOption.value ? {
        id: selectedGroupOption.value.id,
        name: selectedGroupOption.value.title,
        studentCount: selectedGroupOption.value.studentCount,
      } : null,
      programming: documentProgrammingContext(),
      curriculum: {
        course: documentCurriculum.value.course || null,
        subjectId: documentCurriculum.value.subjectId || null,
        conceptIds: [...new Set(documentCurriculum.value.conceptIds || [])],
        competencial: Boolean(documentCurriculum.value.competencial),
      },
      content: serializeDocumentContent(documentContent.value),
      assessment: {
        evaluable: Boolean(documentAssessment.evaluable),
        groupId: documentAssessment.evaluable ? effectiveAssessmentGroupId.value : null,
        groupName: documentAssessment.evaluable ? assessmentGroupOption.value?.title || '' : '',
        shortName: documentAssessment.evaluable ? documentAssessment.shortName.trim() : '',
        gradebookItemId: assessmentItem?.id || null,
        maxPoints: assessmentItem?.documentAssessment?.maxPoints || 0,
        practiceConceptIds: Array.isArray(documentAssessment.practiceConceptIds) ? [...documentAssessment.practiceConceptIds] : null,
        ...(documentAssessment.alignment ? { alignment: JSON.parse(JSON.stringify(documentAssessment.alignment)) } : {}),
      },
      bloques: exerciseQueue.value.map((item, order) => ({ ...item, order })),
      ejercicios: selectedExercises.value.map((item, order) => ({ ...item, order })),
      optativos: {
        disponibles: selectedExercises.value.length,
        elegir: exerciseQueue.value.find((item) => isTool(item) && toolForQueue(item)?.behavior === 'optional-section')?.args?.count || 0,
      },
      codigo: activeDocumentCode(selectedTemplate.value),
      codigos: Object.fromEntries(previewDocuments.value.map((entry) => [entry.templateKey, entry.code])),
      pdfs: uploadedPdfs,
      pdf: { url: primaryPdf.url, path: primaryPdf.path },
      createdAt: createdAt.value || now,
      updatedAt: now,
    }
    await setDoc(reference, data)
    markDocumentBaseline()
    const syncedItem = await syncDocumentAssessment({
      documentId: reference.id,
      previousGroupId: previousDocument?.assessment?.groupId || null,
      groupId: data.assessment.groupId,
      item: assessmentItem,
    })
    if (syncedItem && syncedItem.id !== data.assessment.gradebookItemId) {
      data.assessment.gradebookItemId = syncedItem.id
      await setDoc(reference, { assessment: data.assessment }, { merge: true })
    }
    const retainedPaths = new Set([
      ...uploadedSourceFiles.map((file) => file.path || storagePathFromUrl(file.url)),
      ...uploadedPdfs.map((pdf) => pdf.path || storagePathFromUrl(pdf.url)),
      ...uploadedMatrixPaths,
      ...exerciseQueue.value.flatMap((block) => (block?.snapshot?.matrixFiles || [])
        .map((file) => file?.path || storagePathFromUrl(file?.url))),
    ].filter(Boolean))
    const stalePaths = [...new Set([...previousSourcePaths, ...previousPdfPaths, ...previousMatrixPaths])]
      .filter((path) => !retainedPaths.has(path))
    await Promise.all(stalePaths.map(async (path) => {
      try {
        await deleteObject(storageRef(storage, path))
      } catch (error) {
        if (error?.code !== 'storage/object-not-found') throw error
      }
    }))
    emit('assessment-saved', {
      documentId: reference.id,
      previousGroupId: previousDocument?.assessment?.groupId || null,
      groupId: data.assessment.groupId,
      item: syncedItem,
    })
    const saved = { id: reference.id, ...data }
    const existingIndex = documents.value.findIndex((item) => item.id === reference.id)
    if (existingIndex === -1) documents.value.unshift(saved)
    else documents.value.splice(existingIndex, 1, saved)
    documents.value.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    const completedDraftId = activeDraftId.value
    clearTimeout(draftTimer)
    await draftWrites.catch(() => {})
    if (completedDraftId) {
      try { await deleteDoc(doc(draftCollection(), completedDraftId)); drafts.value = drafts.value.filter((item) => item.id !== completedDraftId) }
      catch (error) { console.error('No se ha podido retirar el borrador guardado:', error) }
    }
    await backToLibrary({ saved: true })
  } catch (error) {
    documentsError.value = error.message || 'No se ha podido guardar el documento.'
    console.error('Error al guardar documento:', error)
  } finally {
    isSaving.value = false
    emit('busy-change', false)
  }
}

onMounted(() => {
  void prepareUtilitySheets()
  void loadDocuments()
  void loadDrafts()
})
onBeforeUnmount(() => {
  utilityDisposed = true
  for (const entry of Object.values(utilityPdfs)) if (entry?.url) URL.revokeObjectURL(entry.url)
  void saveDraft()
  cancelAnimationFrame(filterApplyFrame)
  clearTimeout(filterApplyTimer)
  revokePreview()
  revokeSourceFiles()
  revokeGeneratedSegmentArtifacts()
})

defineExpose({
  newDocument,
  newDocumentWithContext,
  copyDocumentWithContext,
  backToLibrary,
  saveDraft,
  previous: previousStep,
  next: nextStep,
  compile: () => compileDocument(true),
  save: saveDocument,
})
</script>

<template>
  <div class="document-creator">
    <v-alert v-if="draftError && mode !== 'library'" type="error" variant="tonal" density="compact" closable @click:close="draftError = ''">{{ draftError }}</v-alert>
    <div v-if="mode !== 'library' && selectedTemplates.length" class="document-viewer-heading">
      <div class="document-viewer-identity">
        <span class="document-viewer-title" :title="documentCardTitle(toolbarDocument)">{{ documentCardTitle(toolbarDocument) }}</span>
        <span class="document-viewer-separator" aria-hidden="true">|</span>
        <span :title="documentCardGroup(toolbarDocument)">{{ documentCardGroup(toolbarDocument) }}</span>
      </div>
      <v-spacer />
      <v-btn prepend-icon="mdi-auto-fix" variant="tonal" color="primary" :disabled="isCompiling || isSaving || isGeneratingContent || documentVariation.state.busy" @click="openDocumentVariation()">IA: crear una copia</v-btn>
    </div>
    <DocumentVariationDialog :controller="documentVariation" :models="aiModelOptions" :model="documentAiModel" @update:model="documentAiModel = $event" />
    <section v-if="mode === 'library'" class="document-library">
      <v-alert v-if="draftError" type="error" variant="tonal" density="compact" closable @click:close="draftError = ''">{{ draftError }}</v-alert>
      <div class="document-utilities">
        <div class="document-utilities-grid">
          <v-card v-for="sheet in utilitySheets" :key="sheet.key" class="document-library-card document-utility-card" elevation="1">
            <header class="document-library-card-header">
              <div class="document-library-card-meta"><span>Utilidad</span></div>
              <strong :title="sheet.name">{{ sheet.name }}</strong>
            </header>
            <button type="button" class="document-library-thumbnail document-utility-thumbnail" :aria-label="'Visualizar ' + sheet.name" :disabled="utilityBusy[sheet.key]" @click="useUtilitySheet(sheet, 'view')">
              <span v-if="utilityPdfs[sheet.key]?.signature === utilityCenterSignature && utilityPdfs[sheet.key]?.url" class="document-library-paper">
                <ExercisePdfPreview :src="utilityPdfs[sheet.key].url" :title="'Primera página de ' + sheet.name" :aspect-ratio="0.707" thumbnail />
              </span>
              <span v-else class="document-utility-placeholder"><v-icon icon="mdi-file-document-outline" size="28" /><small>{{ utilityPreviewFailed[sheet.key] === utilityCenterSignature ? 'Vista previa no disponible' : 'Preparando vista previa' }}</small></span>
            </button>
            <footer>
              <div class="document-library-templates"><span :title="sheet.description">{{ sheet.description }}</span></div>
              <div class="document-library-actions">
                <v-tooltip text="Descargar PDF" location="top">
                  <template #activator="{ props: tooltipProps }"><v-btn v-bind="tooltipProps" icon="mdi-download" size="x-small" rounded="circle" variant="text" color="primary" :loading="utilityBusy[sheet.key]" :aria-label="'Descargar ' + sheet.name" @click="useUtilitySheet(sheet, 'download')" /></template>
                </v-tooltip>
                <v-tooltip text="Visualizar PDF" location="top">
                  <template #activator="{ props: tooltipProps }"><v-btn v-bind="tooltipProps" icon="mdi-eye-outline" size="x-small" rounded="circle" variant="text" color="primary" :disabled="utilityBusy[sheet.key]" :aria-label="'Visualizar ' + sheet.name" @click="useUtilitySheet(sheet, 'view')" /></template>
                </v-tooltip>
              </div>
            </footer>
          </v-card>
        </div>
        <v-alert v-if="utilityError" type="error" variant="tonal" density="compact" closable @click:close="utilityError = ''">{{ utilityError }}</v-alert>
      </div>
      <div v-if="isLoadingDocuments" class="document-library-empty">
        <v-progress-circular indeterminate color="primary" />
        <span>Cargando documentos…</span>
      </div>
      <div v-else-if="filteredDocuments.length" class="document-library-grid">
        <v-card
          v-for="documentData in filteredDocuments"
          :key="documentData.id"
          class="document-library-card"
          :class="{ 'document-library-card--draft': documentData.isDraft }"
          elevation="1"
        >
          <header class="document-library-card-header">
            <div class="document-library-card-meta">
              <span :title="documentCardGroup(documentData)">{{ documentCardGroup(documentData) }}</span>
              <time v-if="documentCardDate(documentData)">{{ documentCardDate(documentData) }}</time>
            </div>
            <strong :title="documentCardTitle(documentData)">{{ documentCardTitle(documentData) }}</strong>
          </header>
          <button v-if="documentCardPdf(documentData)" type="button" class="document-library-thumbnail" :aria-label="`${documentData.isDraft ? 'Continuar borrador' : 'Visualizar'} ${documentCardTitle(documentData)}`" @click="documentData.isDraft ? editDraft(documentData) : viewDocument(documentData)">
            <span class="document-library-paper"><ExercisePdfPreview :src="documentCardPdf(documentData)" :title="`Primera página de ${documentCardTitle(documentData)}`" :aspect-ratio="0.707" thumbnail /></span>
          </button>
          <button v-else-if="documentData.isDraft" type="button" class="document-library-thumbnail document-library-draft-thumbnail" :aria-label="`Continuar borrador ${documentCardTitle(documentData)}`" @click="editDraft(documentData)"><span class="document-library-draft-stamp" aria-hidden="true">Borrador</span></button>
          <div v-else class="document-library-thumbnail document-library-thumbnail-empty"><v-icon icon="mdi-file-document-outline" size="38" /><span>PDF no disponible</span></div>
          <footer>
            <div class="document-library-templates" aria-label="Plantillas utilizadas">
              <span v-for="(templateName, index) in documentCardTemplates(documentData)" :key="index" :title="templateName">{{ templateName }}</span>
              <span v-if="!documentCardTemplates(documentData).length">Sin plantilla</span>
            </div>
            <div class="document-library-actions">
              <v-tooltip v-if="!documentData.isDraft" text="Crear copia con IA" location="top">
                <template #activator="{ props: tooltipProps }"><v-btn v-bind="tooltipProps" icon="mdi-auto-fix" size="x-small" rounded="circle" variant="text" color="primary" aria-label="Crear copia del documento con IA" @click="openDocumentVariation(documentData)" /></template>
              </v-tooltip>
              <v-tooltip v-if="!documentData.isDraft" text="Visualizar PDF" location="top">
                <template #activator="{ props: tooltipProps }">
                  <v-btn v-bind="tooltipProps" icon="mdi-eye-outline" size="x-small" rounded="circle" variant="text" color="primary" aria-label="Visualizar PDF" :disabled="!documentCardPdf(documentData)" @click="viewDocument(documentData)" />
                </template>
              </v-tooltip>
              <v-tooltip text="Editar documento" location="top">
                <template #activator="{ props: tooltipProps }">
                  <v-btn v-bind="tooltipProps" icon="mdi-pencil-outline" size="x-small" rounded="circle" variant="text" color="primary" aria-label="Editar documento" @click="documentData.isDraft ? editDraft(documentData) : editDocument(documentData)" />
                </template>
              </v-tooltip>
              <v-tooltip text="Eliminar documento" location="top">
                <template #activator="{ props: tooltipProps }">
                  <v-btn v-bind="tooltipProps" icon="mdi-delete-outline" size="x-small" rounded="circle" variant="text" color="error" aria-label="Eliminar documento" @click="documentData.isDraft ? removeDraft(documentData) : requestDeleteDocument(documentData)" />
                </template>
              </v-tooltip>
            </div>
          </footer>
        </v-card>
      </div>
      <div v-else-if="documents.length || drafts.length" class="document-library-empty">
        <v-icon icon="mdi-file-search-outline" size="52" color="primary" />
        <strong>No hay documentos que coincidan con la búsqueda.</strong>
        <span>Prueba con el título, la asignatura, la fecha o el curso.</span>
      </div>
      <div v-else class="document-library-empty">
        <v-icon icon="mdi-file-document-multiple-outline" size="52" color="primary" />
        <strong>Todavía no hay documentos guardados.</strong>
        <span>Crea el primero desde el botón «Nuevo documento».</span>
      </div>
    </section>

    <section v-else-if="mode === 'viewer'" class="document-viewer">
      <div v-if="previewDocuments.length" class="document-viewer-layout">
        <aside class="document-preview-selector" aria-label="Documentos generados">
          <article v-if="viewerDocumentSummary.group || viewerDocumentSummary.items.length" class="document-preview-summary">
            <header>
              <div>
                <span>Grupo</span>
                <strong>{{ viewerDocumentSummary.group || 'Sin grupo' }}</strong>
              </div>
              <small v-if="viewerDocumentSummary.studentCount !== null">
                <v-icon icon="mdi-account-multiple-outline" size="14" />
                {{ viewerDocumentSummary.studentCount }} {{ viewerDocumentSummary.studentCount === 1 ? 'alumno' : 'alumnos' }}
              </small>
            </header>
            <dl v-if="viewerDocumentSummary.items.length">
              <div v-for="item in viewerDocumentSummary.items" :key="item.key">
                <dt><v-icon :icon="item.icon" size="14" />{{ item.label }}</dt>
                <dd>{{ item.value }}</dd>
              </div>
            </dl>
          </article>
          <strong>Documentos generados</strong>
          <div
            v-for="entry in previewDocuments"
            :key="entry.templateKey"
            class="document-preview-selector-item"
            :class="{ active: selectedPreviewTemplateKey === entry.templateKey }"
          >
            <button type="button" class="document-preview-select" @click="selectViewerDocument(entry)">
              <v-icon icon="mdi-file-pdf-box" size="18" />
              <span>{{ entry.name }}</span>
            </button>
            <span class="document-preview-actions">
              <v-btn v-if="!entry.utility" icon="mdi-code-tags" size="x-small" density="comfortable" variant="text" rounded="circle" aria-label="Mostrar código" @click.stop="openFinalCode(entry.templateKey)" />
              <v-btn icon="mdi-download" size="x-small" density="comfortable" variant="text" rounded="circle" aria-label="Descargar documento" :disabled="finalCodes[entry.templateKey] !== undefined && finalCodes[entry.templateKey] !== entry.code" @click.stop="downloadGeneratedDocument(entry)" />
              <v-btn v-if="!entry.utility" icon="mdi-printer-outline" size="x-small" density="comfortable" variant="text" rounded="circle" aria-label="Imprimir documento" :disabled="finalCodes[entry.templateKey] !== undefined && finalCodes[entry.templateKey] !== entry.code" @click.stop="printGeneratedDocument(entry)" />
            </span>
          </div>
          <div
            v-if="viewedDocument?.assessment?.evaluable"
            class="document-preview-selector-item"
            :class="{ active: isAssessmentPreviewSelected }"
          >
            <button type="button" class="document-preview-select" @click="selectAssessmentPreview">
              <v-icon icon="mdi-table-check" size="18" />
              <span>Matriz de evaluación</span>
            </button>
            <span class="document-preview-actions"><v-btn icon="mdi-pencil-outline" size="x-small" density="comfortable" variant="text" rounded="circle" aria-label="Editar matriz de evaluación" title="Editar matriz de evaluación" :loading="assessmentEditorLoading" @click.stop="openAssessmentEditor" /></span>
          </div>
          <div v-if="viewedDocument?.assessment?.evaluable" class="document-preview-selector-item">
            <button type="button" class="document-preview-select" @click="openPracticeMap">
              <v-icon icon="mdi-chart-donut-variant" size="18" />
              <span>Mapa de contenidos</span>
            </button>
          </div>
        </aside>
        <div class="document-preview-render">
          <div v-if="isAssessmentPreviewSelected && viewerAssessmentLoading" class="document-assessment-loading">
            <v-progress-circular indeterminate color="primary" size="34" />
            <span>Cargando matriz de evaluación…</span>
          </div>
          <DocumentAssessmentMatrix
            v-else-if="isAssessmentPreviewSelected"
            :exercises="viewerAssessmentExercises"
            :alignment="viewedDocument?.assessment?.alignment || null"
            subtitle="Resoluciones segmentadas y logros del documento"
          />
          <DocumentPdfPreview v-else :src="previewUrl" :title="documentCardTitle(viewedDocument || {})" />
        </div>
      </div>
      <DocumentPdfPreview v-else :src="previewUrl" :title="documentCardTitle(viewedDocument || {})" />
    </section>

    <section v-else class="document-workflow">
      <ol class="document-stepper" :style="{ '--document-step-count': steps.length }" aria-label="Proceso de creación del documento">
          <li v-for="step in steps" :key="step.number" :class="{ active: currentStep === step.number, complete: currentStep > step.number }">
          <button type="button" :disabled="!canAccessStep(step.number)" @click="goToVisitedStep(step.number)">
            <span class="document-step-number"><v-icon v-if="currentStep > step.number" icon="mdi-check" size="16" /><span v-else>{{ step.number }}</span></span>
            <span class="document-step-title">{{ step.title }}</span>
          </button>
        </li>
      </ol>

      <div class="document-step-content">
        <div v-if="currentStep === 1" class="document-template-step">
          <div class="document-template-cards">
            <div v-if="!documentTemplates.length" class="document-template-empty">
              <v-icon icon="mdi-file-document-plus-outline" size="46" color="primary" />
              <strong>No hay plantillas de documentos disponibles.</strong>
              <span>Crea o edita una desde «Plantillas» y marca sus argumentos con comentarios como <code>%% grupo %%</code> o <code>%% fecha %%</code>.</span>
            </div>
            <button
              v-for="template in documentTemplates"
              :key="template.key"
              type="button"
              class="document-template-card"
              :class="{ selected: selectedTemplateKeys.includes(template.key) }"
              draggable="true"
              @dragstart="startTemplateDrag($event, template)"
              @click="selectTemplate(template)"
            >
              <v-icon icon="mdi-file-document-outline" size="30" />
              <strong>{{ template.nombre || template.metadata.name }}</strong>
              <span>{{ template.descripcion || 'Sin descripción' }}</span>
              <v-icon v-if="selectedTemplateKeys.includes(template.key)" class="document-template-selected" icon="mdi-check-circle" size="22" />
            </button>
          </div>
          <aside class="document-template-queue" @dragover.prevent @drop="dropTemplateQueue">
            <header><v-icon icon="mdi-playlist-plus" size="21" /><strong>Plantillas que se generarán</strong></header>
            <div v-if="selectedTemplates.length" class="document-template-queue-list">
              <article v-for="template in selectedTemplates" :key="template.key" class="document-template-queue-card">
                <div><strong>{{ template.nombre || template.metadata.name }}</strong><span>{{ template.descripcion || 'Sin descripción' }}</span></div>
                <v-btn v-if="selectedTemplates.length > 1" icon="mdi-close" size="x-small" variant="text" aria-label="Quitar plantilla" @click="removeTemplateFromQueue(template.key)" />
              </article>
            </div>
            <div v-else class="document-template-queue-empty"><v-icon icon="mdi-tray-arrow-down" size="28" /><span>Arrastra aquí las plantillas que quieras generar.</span></div>
          </aside>
          <aside class="document-fields-pane" :class="{ empty: !selectedTemplates.length }">
            <template v-if="selectedTemplates.length">
              <div class="document-fields-heading">
                <v-icon icon="mdi-form-textbox" size="22" />
                <div><strong>Datos de los documentos</strong><span>Los campos comunes aparecen una sola vez.</span></div>
              </div>
              <v-select
                v-for="field in unifiedFields.filter((item) => item.type === 'level')"
                :key="field.key"
                v-model="fieldValues[field.key]"
                :items="levelOptions"
                :label="field.label"
                variant="outlined"
                density="comfortable"
                hide-details
                @update:model-value="onFieldInput(field)"
              />
              <v-combobox
                v-for="field in unifiedFields.filter((item) => item.type === 'center')"
                :key="field.key"
                v-model="fieldValues[field.key]"
                :items="centerOptions"
                :label="field.label"
                variant="outlined"
                density="comfortable"
                hide-details
                @update:model-value="onFieldInput(field)"
              />
              <v-select
                v-for="field in unifiedFields.filter((item) => item.type === 'group' || item.type === 'course')"
                :key="field.key"
                v-model="fieldValues[field.key]"
                :items="groupOptions"
                item-title="title"
                item-value="value"
                :label="field.label"
                :placeholder="field.placeholder"
                variant="outlined"
                density="comfortable"
                hide-details
                @update:model-value="onFieldInput(field)"
              />
              <v-select
                v-for="field in unifiedFields.filter((item) => item.type === 'subject')"
                :key="field.key"
                v-model="fieldValues[field.key]"
                :items="subjectOptions"
                :label="field.label"
                :placeholder="field.placeholder"
                :readonly="Boolean(selectedGroupOption?.subject)"
                variant="outlined"
                density="comfortable"
                hide-details
                @update:model-value="onFieldInput(field)"
              />
              <v-text-field
                v-for="field in unifiedFields.filter((item) => item.type === 'date')"
                :key="field.key"
                v-model="fieldValues[field.key]"
                type="date"
                :label="field.label"
                variant="outlined"
                density="comfortable"
                hide-details
                @update:model-value="onFieldInput(field)"
              />
              <v-checkbox
                v-for="field in unifiedFields.filter((item) => item.type === 'checkbox')"
                :key="field.key"
                v-model="fieldValues[field.key]"
                :label="field.label"
                hide-details
                density="comfortable"
                color="primary"
                @update:model-value="onFieldInput(field)"
              />
              <v-text-field
                v-for="field in unifiedFields.filter((item) => !['group', 'course', 'subject', 'level', 'date', 'checkbox', 'center'].includes(item.type))"
                :key="field.key"
                v-model="fieldValues[field.key]"
                :label="field.label"
                :placeholder="field.placeholder"
                variant="outlined"
                density="comfortable"
                hide-details
                @update:model-value="onFieldInput(field)"
              />
              <section v-if="supportsAssessment" class="document-assessment-fields">
                <button
                  type="button"
                  class="document-evaluable-toggle"
                  :class="{ active: documentAssessment.evaluable }"
                  :aria-pressed="documentAssessment.evaluable"
                  @click="toggleEvaluable"
                >
                  <v-icon :icon="documentAssessment.evaluable ? 'mdi-check-circle' : 'mdi-checkbox-blank-circle-outline'" size="19" />
                  <span><strong>Evaluable</strong><small>Añadir el examen al cuaderno de calificaciones</small></span>
                </button>
                <template v-if="documentAssessment.evaluable">
                  <v-select
                    v-if="!selectedGroupOption"
                    v-model="documentAssessment.groupId"
                    :items="groupOptions"
                    item-title="title"
                    item-value="id"
                    label="Grupo"
                    variant="outlined"
                    density="comfortable"
                    hide-details
                  />
                  <v-text-field
                    v-model="documentAssessment.shortName"
                    label="Nombre corto para las listas"
                    placeholder="Examen 1"
                    variant="outlined"
                    density="comfortable"
                    maxlength="24"
                    hide-details
                  />
                </template>
              </section>
            </template>
            <template v-else>
              <v-icon icon="mdi-arrow-left" size="30" />
              <span>Selecciona o arrastra una plantilla para configurar sus campos.</span>
            </template>
          </aside>
        </div>

        <div v-else-if="currentStep === 2" class="document-content-step">
          <header class="document-content-toolbar">
            <v-btn-toggle v-model="contentWorkspaceMode" mandatory density="compact" rounded="pill" class="document-content-modes" aria-label="Origen del contenido">
              <v-btn v-if="requiresExercises" value="exercise-bank" prepend-icon="mdi-view-grid-outline">Ejercicios</v-btn>
              <v-btn value="latex" prepend-icon="mdi-code-tags">LaTeX o archivo</v-btn>
              <v-btn v-if="requiresExercises" value="curriculum" prepend-icon="mdi-chart-donut-variant">Conceptos</v-btn>
            </v-btn-toggle>
            <v-btn
              v-if="contentWorkspaceMode === 'exercise-bank'"
              prepend-icon="mdi-filter-variant"
              size="small"
              rounded="pill"
              variant="text"
              @click="curriculumDialog = true"
            >Filtros</v-btn>
            <v-spacer />
            <v-select
              v-if="!isDirectLatexResource"
              v-model="documentAiModel"
              :items="aiModelOptions"
              item-title="title"
              item-value="value"
              prepend-inner-icon="mdi-brain"
              aria-label="Modelo de inteligencia artificial"
              variant="outlined"
              density="compact"
              rounded="pill"
              single-line
              hide-details
              :disabled="isGeneratingContent || isCompiling"
              class="document-ai-model"
            >
              <template #item="{ props: itemProps, item }">
                <v-list-item v-bind="itemProps">
                  <v-list-item-title class="ai-model-option-title">{{ item.raw.title }}</v-list-item-title>
                  <v-list-item-subtitle>{{ item.raw.subtitle }}</v-list-item-subtitle>
                </v-list-item>
              </template>
            </v-select>
            <v-menu v-if="contentWorkspaceMode === 'curriculum'" :close-on-content-click="false" location="bottom end">
              <template #activator="{ props: menuProps }"><v-btn v-bind="menuProps" icon="mdi-text-box-edit-outline" size="small" variant="text" :color="generationInstructions.trim() ? 'primary' : undefined" aria-label="Indicaciones para generar ejercicios" title="Indicaciones para generar ejercicios" /></template>
              <v-card class="document-ai-instructions"><v-card-text><v-textarea v-model="generationInstructions" label="Indicaciones para los ejercicios (opcional)" placeholder="Por ejemplo: evita las funciones con radicales." rows="3" auto-grow maxlength="3000" variant="outlined" hide-details /></v-card-text></v-card>
            </v-menu>
            <v-btn
              v-if="!isDirectLatexResource"
              prepend-icon="mdi-auto-fix"
              size="small"
              rounded="pill"
              color="primary"
              variant="tonal"
              :loading="isGeneratingContent || isCompiling"
              @click="generateOrRegenerateContent"
            >{{ previewDocuments.length ? 'Regenerar' : 'Generar' }}</v-btn>
            <v-btn v-else prepend-icon="mdi-eye-outline" size="small" variant="tonal" color="primary" :loading="isCompiling" @click="compileCurrentSourceLatex">Previsualizar</v-btn>
          </header>

          <div class="document-content-body">
            <ExerciseCurriculumPicker
              v-if="contentWorkspaceMode === 'curriculum'"
              :key="`curriculum-${curriculumPickerKey}`"
              :model-value="documentCurriculum"
              class="document-curriculum-step"
              :nodes="conceptNodes"
              :subject-selections="subjectSelections"
              :exercise-counts="exerciseCounts"
              @update:model-value="onDocumentCurriculumUpdate"
            />

            <div v-else-if="contentWorkspaceMode === 'latex'" class="document-latex-source-step">
              <section class="document-latex-source-editor">
                <DocumentCodeEditor
                  ref="sourceCodeEditor"
                  :model-value="sourceLatexCode"
                  :compiling="isCompiling"
                  :diagnostics="sourceCompilationError.diagnostics"
                  :error-log="sourceCompilationError.log"
                  :diagnostic-source="sourceCompilationError.source"
                  @update:model-value="updateSourceLatex"
                  @compile="compileCurrentSourceLatex"
                />
                <footer class="document-source-files">
                  <input ref="sourceFileInput" type="file" accept="image/*,image/heic,image/heif,application/pdf,.heic,.heif,.png,.jpg,.jpeg,.webp,.pdf" multiple hidden @change="onSourceFilesSelected">
                  <v-btn prepend-icon="mdi-paperclip-plus" size="small" rounded="pill" variant="text" :loading="isPreparingSourceFiles" :disabled="isPreparingSourceFiles" @click="chooseSourceFiles">Añadir imágenes o PDF</v-btn>
                  <div v-if="sourceFiles.length" class="document-source-file-list">
                    <article v-for="file in sourceFiles" :key="file.id">
                      <img v-if="file.contentType.startsWith('image/')" :src="file.previewUrl" alt="">
                      <v-icon v-else icon="mdi-file-pdf-box" size="22" />
                      <span><strong>{{ file.name }}</strong><small>{{ file.compilerName }}</small></span>
                      <v-btn icon="mdi-close" size="x-small" variant="text" rounded="circle" aria-label="Quitar archivo" @click="removeSourceFile(file.id)" />
                    </article>
                  </div>
                </footer>
              </section>
              <section class="document-latex-source-preview">
                <DocumentPdfPreview v-if="previewUrl" :src="previewUrl" title="Vista previa del contenido" />
                <DocumentPdfPreview
                  v-else-if="sourcePreviewIsPdf && sourcePreviewFile?.previewUrl"
                  :src="sourcePreviewFile.previewUrl"
                  :title="sourcePreviewFile.name"
                />
                <img
                  v-else-if="sourcePreviewIsImage && sourcePreviewFile?.previewUrl"
                  :src="sourcePreviewFile.previewUrl"
                  :alt="sourcePreviewFile.name"
                  class="document-source-image-preview"
                >
                <div v-else class="document-source-preview-empty"><v-icon icon="mdi-file-eye-outline" size="48" /><span>{{ isDirectLatexResource ? 'Pulsa «Previsualizar» para ver el documento.' : 'Genera el contenido para ver la vista previa.' }}</span></div>
              </section>
            </div>

            <div v-else class="document-exercise-step">
          <section class="document-matches-pane">
            <div class="document-exercise-toolbar">
              <v-text-field
                v-model="exerciseQuery"
                aria-label="Buscar ejercicios coincidentes"
                placeholder="Buscar en los ejercicios coincidentes"
                prepend-inner-icon="mdi-magnify"
                variant="outlined"
                density="compact"
                rounded="pill"
                clearable
                hide-details
              />
              <span>{{ matchingExercises.length }} disponibles</span>
            </div>
            <div v-if="matchingExercises.length" ref="matchingExercisesScroll" class="document-matches-scroll" @scroll="handleMatchingExercisesScroll">
              <MasonryGrid :items="matchingExercises" :item-key="(exercise) => exercise.id" :gap="9" :max-columns="2" class="document-matches-grid">
                <template #default="{ item: exercise }">
                  <article
                    class="document-exercise-card"
                    draggable="true"
                    @dragstart="startExerciseDrag($event, exercise)"
                  >
                    <header class="document-exercise-card-header">
                      <div class="document-exercise-card-identity">
                        <span>{{ subjectLabel(exercise) }}</span>
                        <div class="document-exercise-add-actions">
                          <v-btn :icon="versionPublished(exercise) ? 'mdi-eye-outline' : 'mdi-eye-off-outline'" size="x-small" variant="text" :loading="publicationBusy[exercise.id]" :aria-label="versionPublished(exercise) ? 'Despublicar para alumnos' : 'Publicar para alumnos'" :title="versionPublished(exercise) ? 'Despublicar para alumnos' : 'Publicar para alumnos'" @click.stop="emit('toggle-publication', exercise, selectedVersionFor(exercise))" />
                          <v-tooltip text="Añadir ejercicio" location="top">
                            <template #activator="{ props: tooltipProps }"><v-btn v-bind="tooltipProps" icon="mdi-plus" size="x-small" color="primary" variant="text" elevation="0" aria-label="Añadir ejercicio" @click="addExercise(exercise)" /></template>
                          </v-tooltip>
                        </div>
                      </div>
                      <ExerciseVariantSelector
                        :model-value="selectedVersionFor(exercise)"
                        :variations="exercise.variaciones || []"
                        :readiness="documentExerciseVersionReadiness(exercise)"
                        compact
                        show-publication
                        :publication-root="exercise.studentTrainingPublished === true"
                        @update:model-value="setSelectedVersion(exercise, $event)"
                      />
                    </header>
                    <div class="document-exercise-card-pdf">
                      <div v-if="activeThumbnail(exercise)" class="document-exercise-card-thumbnail-frame" :style="activeThumbnailStyle(exercise)">
                        <img
                          :src="activeThumbnail(exercise)"
                          :alt="`Enunciado del ejercicio ${exercise.id}`"
                          :width="activeThumbnailMetadata(exercise)?.width || undefined"
                          :height="activeThumbnailMetadata(exercise)?.height || undefined"
                          class="document-exercise-card-thumbnail"
                          loading="lazy"
                          decoding="async"
                          @load="revealDocumentExerciseThumbnail"
                        >
                      </div>
                      <ExercisePdfPreview v-else-if="activePdf(exercise)" :src="activePdf(exercise)" :aspect-ratio="activePdfAspectRatio(exercise)" :title="`Enunciado de la versión ${selectedVersionFor(exercise)} del ejercicio ${exercise.id}`" thumbnail />
                      <div v-else class="document-exercise-no-pdf"><v-icon icon="mdi-file-pdf-box" size="32" /><span>PDF pendiente</span></div>
                    </div>
                    <footer class="document-exercise-concepts" :title="conceptLabel(exercise)">{{ cardConceptLabel(exercise) }}</footer>
                    <footer class="document-exercise-authors">
                      <span :title="`Autor del enunciado: ${activeVersionAuthors(exercise).statement}`"><strong>Enunciado</strong> · {{ activeVersionAuthors(exercise).statement }}</span>
                      <v-spacer />
                      <span :title="`Autor de la solución: ${activeVersionAuthors(exercise).solution}`"><strong>Solución</strong> · {{ activeVersionAuthors(exercise).solution }}</span>
                    </footer>
                  </article>
                </template>
              </MasonryGrid>
              <div v-if="hasMoreExercises" class="document-matches-load-more" aria-live="polite">
                <v-progress-circular v-if="loadingMoreExercises" indeterminate color="primary" size="22" width="2" />
                <span v-else>Desplázate para cargar más ejercicios</span>
              </div>
            </div>
            <div v-else class="document-exercises-empty">
              <v-progress-circular v-if="hasMoreExercises" indeterminate color="primary" size="30" width="3" />
              <v-icon v-else icon="mdi-file-search-outline" size="42" />
              <span>{{ hasMoreExercises ? 'Buscando ejercicios coincidentes…' : 'No hay ejercicios coincidentes.' }}</span>
            </div>
          </section>

          <section class="document-queue-pane">
            <div class="document-queue-content" @dragover.prevent @drop="dropOnQueueSection($event, 'required')">
              <div class="document-queue-section document-required-section">
                <header class="document-queue-heading">
                  <div><strong>Ejercicios seleccionados</strong><span>Arrastra para cambiar el orden.</span></div>
                  <v-chip size="small" color="primary" variant="tonal">{{ selectedExercises.length }}</v-chip>
                </header>
                <div v-if="exerciseQueue.length" class="document-queue-grid">
                  <article
                    v-for="(item, index) in exerciseQueue"
                    :key="item.blockId"
                    class="document-queue-card"
                    :class="{ 'document-tool-queue-card': isTool(item), [`document-tool-${toolForQueue(item)?.id}`]: isTool(item), 'document-tool-disabled': isTool(item) && toolForQueue(item)?.behavior === 'optional-section' && optionalToolChoiceOptions(index).length === 0 }"
                    draggable="true"
                    @dragstart.stop="startQueueDrag($event, item)"
                    @dragover.prevent
                    @drop.stop="dropOnQueueSection($event, 'required', item.blockId)"
                  >
                    <header v-if="isTool(item)" class="document-tool-queue-header" :class="`document-tool-${toolForQueue(item)?.id}`">
                      <v-icon v-if="toolForQueue(item)?.icon" :icon="toolForQueue(item)?.icon" size="18" />
                      <strong>{{ toolForQueue(item)?.label || 'Herramienta' }}</strong>
                      <v-spacer />
                      <v-btn class="document-tool-remove" icon="mdi-close" size="x-small" variant="text" aria-label="Quitar herramienta" @click="removeQueuedBlock(item)" />
                    </header>
                    <header v-else>
                      <span class="document-queue-order">{{ exerciseOrder(index) }}</span>
                      <strong>{{ subjectLabel(exerciseForQueue(item)) }}</strong>
                      <v-spacer />
                      <v-btn :icon="queueIsSegmented(item) ? 'mdi-file-document-outline' : 'mdi-view-split-horizontal'" size="x-small" variant="text" :aria-label="queueIsSegmented(item) ? 'Mostrar enunciado completo' : 'Mostrar apartados y puntuaciones'" :title="queueIsSegmented(item) ? 'Mostrar enunciado completo' : 'Mostrar apartados y puntuaciones'" :aria-pressed="queueIsSegmented(item)" @click.stop="toggleQueueView(item)" />
                      <v-btn icon="mdi-close" size="x-small" variant="text" color="error" aria-label="Quitar ejercicio" @click="removeQueuedBlock(item)" />
                    </header>
                    <div v-if="isTool(item) && toolForQueue(item)?.behavior === 'optional-section'" class="document-tool-queue-body">
                      <div class="document-tool-choice" role="group" aria-label="Número de ejercicios optativos que deben elegirse">
                        <button
                          v-for="option in optionalToolChoiceOptions(index)"
                          :key="option"
                          type="button"
                          :class="{ selected: Number(item.args?.count) === option }"
                          :aria-pressed="Number(item.args?.count) === option"
                          @click="setToolArgument(item, 'count', option)"
                        >{{ option }}</button>
                        <span v-if="!optionalToolChoiceOptions(index).length">Debe haber al menos dos ejercicios en esta sección</span>
                      </div>
                    </div>
                    <div v-else-if="isTool(item) && (toolForQueue(item)?.arguments || []).length" class="document-tool-queue-body">
                      <v-text-field
                        v-for="argument in toolForQueue(item)?.arguments || []"
                        :key="argument.key"
                        v-model="item.args[argument.key]"
                        :type="argument.type === 'number' ? 'number' : 'text'"
                        :label="argument.label"
                        :min="argument.min"
                        :max="argument.max"
                        density="compact"
                        variant="outlined"
                        hide-details
                        @update:model-value="invalidateContentPreview"
                      />
                    </div>
                    <DocumentQueueChildren
                      v-if="isTool(item) && toolForQueue(item)?.kind === 'environment'"
                      :blocks="item.children || []"
                      :tools="documentTools"
                      :exercises="exercises"
                      :main-pdf="queueMainPdf"
                      :full-pdf="queueExercisePdf"
                      :segmented="queueIsSegmented"
                      :apartados="queueApartados"
                      :apartado-pdf="queueApartadoPdf"
                      :metrics="queueMetrics"
                      :version-readiness="documentExerciseVersionReadiness"
                      :container-id="item.blockId"
                      @drag-start="(event, block) => startQueueDrag(event, block)"
                      @drop-block="(event, target, container) => dropOnQueueSection(event, 'required', target, container)"
                      @remove="removeQueuedBlock"
                      @argument-change="(block, key, value) => setToolArgument(block, key, value)"
                      @metric-change="updateQueueMetric"
                      @version-change="setQueueBlockVersion"
                      @toggle-view="toggleQueueView"
                    />
                    <ExerciseVariantSelector
                      v-if="!isTool(item)"
                      :model-value="queueVersionIndex(item)"
                      :variations="exerciseForQueue(item)?.variaciones || []"
                      :readiness="documentExerciseVersionReadiness(exerciseForQueue(item))"
                      compact
                      @update:model-value="setQueueBlockVersion(item, $event)"
                    />
                    <div v-if="!isTool(item) && !queueIsSegmented(item)" class="document-queue-card-pdf">
                      <ExerciseFullPdfPreview v-if="queueExercisePdf(item)" :src="queueExercisePdf(item)" :title="`Enunciado completo del ejercicio ${index + 1}`" />
                      <div v-else class="document-exercise-no-pdf compact"><v-icon icon="mdi-file-pdf-box" size="24" /><span>PDF completo no disponible</span></div>
                    </div>
                    <div v-if="!isTool(item) && queueIsSegmented(item)" class="document-queue-sections">
                      <section class="document-queue-section">
                        <div class="document-queue-metric-row document-queue-metric-main">
                          <strong>{{ queueApartados(item).length ? 'Total' : 'Ejercicio' }}</strong>
                          <label>Puntos<input :value="queueMetrics(item).puntuacion" type="number" min="0" step="0.25" :disabled="queueApartados(item).length > 0" @change="updateQueueMetric(item, 'puntuacion', $event.target.value)" /></label>
                          <label>Minutos<input :value="queueMetrics(item).tiempo" type="number" min="0" step="1" :disabled="queueApartados(item).length > 0" @change="updateQueueMetric(item, 'tiempo', $event.target.value)" /></label>
                        </div>
                        <div class="document-queue-card-pdf">
                          <ExercisePdfPreview v-if="queueMainPdf(item)" :src="queueMainPdf(item)" :title="queueApartados(item).length ? `Enunciado común del ejercicio ${index + 1}` : `Ejercicio seleccionado ${index + 1}`" crop-bottom thumbnail />
                          <div v-else class="document-exercise-no-pdf compact"><v-icon icon="mdi-file-pdf-box" size="24" /><span>PDF común pendiente</span></div>
                        </div>
                      </section>
                      <section v-for="(apartado, apartadoIndex) in queueApartados(item)" :key="apartado.id || apartadoIndex" class="document-queue-section document-queue-apartado">
                        <div class="document-queue-metric-row">
                          <strong>{{ String.fromCharCode(97 + apartadoIndex) }}.</strong>
                          <label>Puntos<input :value="queueMetrics(item).apartados?.[apartadoIndex]?.puntuacion || 0" type="number" min="0" step="0.25" @change="updateQueueMetric(item, 'puntuacion', $event.target.value, apartadoIndex)" /></label>
                          <label>Minutos<input :value="queueMetrics(item).apartados?.[apartadoIndex]?.tiempo || 0" type="number" min="0" step="1" @change="updateQueueMetric(item, 'tiempo', $event.target.value, apartadoIndex)" /></label>
                        </div>
                        <div class="document-queue-card-pdf">
                          <ExercisePdfPreview v-if="queueApartadoPdf(item, apartadoIndex)" :src="queueApartadoPdf(item, apartadoIndex)" :title="`Apartado ${String.fromCharCode(97 + apartadoIndex)} del ejercicio ${index + 1}`" crop-bottom thumbnail />
                          <div v-else class="document-exercise-no-pdf compact"><v-icon icon="mdi-file-pdf-box" size="24" /><span>PDF pendiente</span></div>
                        </div>
                      </section>
                    </div>
                  </article>
                </div>
                <div v-else class="document-queue-empty compact"><v-icon icon="mdi-tray-arrow-down" size="36" /><span>Suelta aquí ejercicios y herramientas.</span></div>
                <div v-if="exerciseQueue.length" class="document-queue-drop-end" @dragover.prevent @drop.stop="dropOnQueueSection($event, 'required')">Suelta aquí para añadir al final</div>
              </div>
            </div>
          </section>
            <aside class="document-tools-pane" aria-label="Herramientas del documento">
              <header><v-icon icon="mdi-tools" size="18" /><strong>Herramientas</strong></header>
              <div class="document-tools-list">
                <article
                  v-for="tool in documentTools"
                  :key="tool.id"
                  class="document-tool-card"
                  :class="`document-tool-${tool.id}`"
                  draggable="true"
                  role="button"
                  tabindex="0"
                  :aria-label="`Añadir ${tool.label}`"
                  @click="addTool(tool)"
                  @keydown.enter.prevent="addTool(tool)"
                  @keydown.space.prevent="addTool(tool)"
                  @dragstart="startToolDrag($event, tool)"
                >
                  <v-icon v-if="tool.icon" :icon="tool.icon" size="20" />
                  <strong>{{ tool.label }}</strong>
                  <span>{{ tool.description }}</span>
                </article>
              </div>
            </aside>
        </div>
          </div>
        </div>

        <div v-else-if="currentStep === 3" class="document-preview-step" :class="{ 'matrix-selected': isAssessmentPreviewSelected }">
          <div v-if="!isAssessmentPreviewSelected" class="document-preview-display-toolbar">
            <v-spacer />
            <v-btn
              prepend-icon="mdi-refresh"
              size="small"
              rounded="pill"
              variant="text"
              :loading="isCompiling"
              :disabled="isCompiling || !selectedTemplate"
              @click="compileDocument(true)"
            >Recompilar</v-btn>
          </div>
          <div class="document-preview-layout">
            <aside class="document-preview-selector" aria-label="Documentos generados">
              <article v-if="workflowDocumentSummary.group || workflowDocumentSummary.items.length" class="document-preview-summary">
                <header>
                  <div>
                    <span>Grupo</span>
                    <strong>{{ workflowDocumentSummary.group || 'Sin grupo' }}</strong>
                  </div>
                  <small v-if="workflowDocumentSummary.studentCount !== null">
                    <v-icon icon="mdi-account-multiple-outline" size="14" />
                    {{ workflowDocumentSummary.studentCount }} {{ workflowDocumentSummary.studentCount === 1 ? 'alumno' : 'alumnos' }}
                  </small>
                </header>
                <dl v-if="workflowDocumentSummary.items.length">
                  <div v-for="item in workflowDocumentSummary.items" :key="item.key">
                    <dt><v-icon :icon="item.icon" size="14" />{{ item.label }}</dt>
                    <dd>{{ item.value }}</dd>
                  </div>
                </dl>
              </article>
              <strong>Documentos generados</strong>
              <div
                v-for="template in selectedTemplates"
                :key="template.key"
                class="document-preview-selector-item"
                :class="{ active: selectedPreviewTemplateKey === template.key }"
              >
                <button type="button" class="document-preview-select" @click="selectPreviewTemplate(template.key)">
                  <v-icon icon="mdi-file-pdf-box" size="18" />
                  <span>{{ template.nombre || template.metadata.name }}</span>
                </button>
                <span class="document-preview-actions">
                  <v-btn icon="mdi-code-tags" size="x-small" density="comfortable" variant="text" rounded="circle" aria-label="Mostrar código" @click.stop="openFinalCode(template.key)" />
                  <v-btn
                    icon="mdi-download"
                    size="x-small"
                    density="comfortable"
                    variant="text"
                    rounded="circle"
                    aria-label="Descargar documento"
                    :disabled="!previewEntryForTemplate(template.key) || previewEntryForTemplate(template.key).code !== activeDocumentCode(template)"
                    @click.stop="downloadGeneratedDocument(previewEntryForTemplate(template.key))"
                  />
                  <v-btn
                    icon="mdi-printer-outline"
                    size="x-small"
                    density="comfortable"
                    variant="text"
                    rounded="circle"
                    aria-label="Imprimir documento"
                    :disabled="!previewEntryForTemplate(template.key) || previewEntryForTemplate(template.key).code !== activeDocumentCode(template)"
                    @click.stop="printGeneratedDocument(previewEntryForTemplate(template.key))"
                  />
                </span>
              </div>
              <div
                v-if="documentAssessment.evaluable"
                class="document-preview-selector-item"
                :class="{ active: isAssessmentPreviewSelected }"
              >
                <button type="button" class="document-preview-select" @click="selectAssessmentPreview">
                  <v-icon icon="mdi-table-check" size="18" />
                  <span>Matriz de evaluación</span>
                </button>
                <span class="document-preview-actions"><v-btn icon="mdi-pencil-outline" size="x-small" density="comfortable" variant="text" rounded="circle" aria-label="Editar matriz de evaluación" title="Editar matriz de evaluación" :loading="assessmentEditorLoading" @click.stop="openAssessmentEditor" /></span>
              </div>
              <div v-if="documentAssessment.evaluable" class="document-preview-selector-item">
                <button type="button" class="document-preview-select" @click="openPracticeMap">
                  <v-icon icon="mdi-chart-donut-variant" size="18" />
                  <span>Mapa de contenidos</span>
                </button>
              </div>
            </aside>
            <div class="document-preview-render">
              <DocumentAssessmentEditor
                v-if="assessmentEditorDialog"
                v-show="isAssessmentPreviewSelected"
                :sections="assessmentEditorSections"
                :subject-id="documentCurriculum.subjectId || selectedGroupOption?.subjectId || ''"
                :alignment="assessmentEditorAlignment"
                @update:sections="assessmentEditorSections = $event"
                @update:alignment="assessmentEditorAlignment = $event"
                @save="saveAssessmentEdits"
                @cancel="assessmentEditorDialog = false"
              />
              <DocumentAssessmentMatrix
                v-if="isAssessmentPreviewSelected && !assessmentEditorDialog"
                :exercises="assessmentPreviewExercises"
                :alignment="documentAssessment.alignment"
                subtitle="Resoluciones segmentadas y logros del documento"
                :badge="documentAssessment.shortName"
              />
              <DocumentPdfPreview v-else-if="!isAssessmentPreviewSelected" :src="previewUrl" />
            </div>
          </div>
        </div>
      </div>
      <v-alert v-if="compileErrorVisible && !codeEditorVisible && !(currentStep === 2 && contentWorkspaceMode === 'latex' && sourceCompilationError.log)" type="error" variant="tonal" closable class="document-inline-error" @click:close="compileErrorVisible = false">
        <span>{{ compileError }}</span>
        <v-btn v-if="Object.keys(templateCompileErrors).length" variant="text" size="small" @click="locateDocumentCompileError">Ver errores en el código</v-btn>
      </v-alert>
    </section>
  </div>
  <v-dialog v-model="practiceMapDialog" max-width="1180" height="min(88dvh, 860px)" :persistent="practiceMapSaving">
    <v-card class="document-curriculum-dialog document-practice-map-dialog">
      <v-card-title>
        <span>Contenidos de la prueba</span>
        <v-spacer />
        <v-btn prepend-icon="mdi-refresh" size="small" variant="text" :disabled="practiceMapLoading || practiceMapSaving" @click="regeneratePracticeMap">Regenerar desde los ejercicios</v-btn>
        <v-btn icon="mdi-close" size="small" variant="text" aria-label="Cerrar mapa" :disabled="practiceMapSaving" @click="practiceMapDialog = false" />
      </v-card-title>
      <v-card-text>
        <div v-if="practiceMapLoading" class="document-assessment-loading"><v-progress-circular indeterminate color="primary" /><span>Cargando contenidos…</span></div>
        <div v-else-if="practiceMapError" class="pa-4"><v-alert type="error" variant="tonal">{{ practiceMapError }}</v-alert></div>
        <MathConceptMap v-else class="document-curriculum-step" :nodes="conceptNodes" :active-subject-id="practiceMapSubjectId || null" :subject-node-ids="practiceMapSubjectNodes" selection-mode :selected-node-ids="practiceMapSelection" :show-hint="false" :show-curriculum="false" @select-concept="togglePracticeMapConcept" />
      </v-card-text>
      <v-card-actions><span class="document-practice-map-status">{{ practiceMapAutomatic ? 'Contenidos de los ejercicios' : 'Selección personalizada' }}</span><v-spacer /><v-btn variant="text" :disabled="practiceMapSaving" @click="practiceMapDialog = false">Cancelar</v-btn><v-btn color="primary" variant="tonal" :loading="practiceMapSaving" :disabled="practiceMapLoading || Boolean(practiceMapError)" @click="savePracticeMap">Guardar</v-btn></v-card-actions>
    </v-card>
  </v-dialog>
  <v-dialog v-model="codeEditorVisible" fullscreen :persistent="isCompiling || isSaving">
    <v-card class="final-code-dialog">
      <v-card-title class="final-code-toolbar">
        <span>{{ editingTemplate?.nombre }} · Contenido LaTeX</span>
        <v-spacer />
        <v-btn prepend-icon="mdi-restore" variant="text" size="small" :disabled="isCompiling || isSaving" @click="regenerateFinalCode">Regenerar desde los datos</v-btn>
        <v-btn prepend-icon="mdi-file-replace-outline" variant="text" size="small" :disabled="isCompiling || isSaving || !currentTemplateAvailable" :title="currentTemplateAvailable ? 'Actualizar a la plantilla actual conservando el contenido' : 'La plantilla original ya no está disponible'" @click="updateDocumentTemplate">Actualizar plantilla</v-btn>
        <v-tooltip text="Guardar documento" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-save-outline" variant="text" size="small" aria-label="Guardar documento" :loading="isSaving" :disabled="isCompiling" @click="saveEditingFinalCode" /></template></v-tooltip>
        <v-btn icon="mdi-close" variant="text" aria-label="Cerrar código" :disabled="isCompiling || isSaving" @click="codeEditorVisible = false" />
      </v-card-title>
      <div class="final-code-layout">
        <DocumentCodeEditor ref="finalCodeEditor" v-model="editingDocumentContent" :compiling="isCompiling" :diagnostics="editingCompilationError?.diagnostics || []" :error-log="editingCompilationError?.message || ''" :diagnostic-source="editingCompilationError?.source ?? null" @compile="compileEditingFinalCode" />
        <div class="final-code-result">
          <div v-if="!editingCodeIsCompiled" class="final-code-pending">Código pendiente de compilar. El visor muestra el último resultado válido.</div>
          <div v-if="editingCompilationError" class="final-code-error">La compilación ha fallado. Selecciona un error en el editor para localizarlo.<v-btn variant="text" size="small" @click="copyCompileError">Copiar error</v-btn></div>
          <DocumentPdfPreview :src="previewEntryForTemplate(codeEditorKey)?.url || ''" />
        </div>
      </div>
    </v-card>
  </v-dialog>
  <v-dialog v-model="curriculumDialog" max-width="1180" height="min(88dvh, 860px)">
    <v-card class="document-curriculum-dialog exercise-filter-dialog">
      <v-card-title class="exercise-filter-dialog-title">
        <span>Filtrar ejercicios</span>
        <div class="exercise-filter-title-actions">
        <v-tooltip text="Limpiar filtros" location="bottom"><template #activator="{ props: tooltipProps }"><v-btn v-bind="tooltipProps" icon="mdi-filter-off-outline" variant="text" :disabled="!documentFilterCount" aria-label="Limpiar filtros" @click="clearDocumentFilters" /></template></v-tooltip>
        <v-btn icon="mdi-close" size="small" variant="text" rounded="circle" aria-label="Cerrar filtros" @click="curriculumDialog = false" />
        </div>
      </v-card-title>
      <v-divider />
      <v-card-text class="exercise-filter-dialog-content">
        <ExerciseCurriculumPicker
          :key="`filters-${curriculumPickerKey}`"
          :model-value="documentCurriculum"
          class="document-curriculum-step"
          :nodes="conceptNodes"
          :subject-selections="subjectSelections"
          :exercise-counts="documentFilterExerciseCounts"
          @update:model-value="onDocumentCurriculumUpdate"
        >
          <template #tools><ExerciseStatusFilters v-model:completeness="exerciseCompleteness" v-model:publication="exercisePublication" v-model:solution="exerciseSolution" /></template>
        </ExerciseCurriculumPicker>
      </v-card-text>
    </v-card>
  </v-dialog>
  <v-dialog v-model="documentDeleteDialog" max-width="430" persistent>
    <v-card>
      <v-card-title>Eliminar documento</v-card-title>
      <v-card-text>
        ¿Seguro que quieres eliminar «{{ documentDeleteTarget ? documentCardTitle(documentDeleteTarget) : '' }}»? Se borrarán también sus PDFs almacenados.
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" :disabled="isDeletingDocument" @click="documentDeleteDialog = false">Cancelar</v-btn>
        <v-btn color="error" variant="flat" :loading="isDeletingDocument" @click="deleteDocument">Eliminar</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.document-ai-instructions { width:min(420px, calc(100vw - 32px)); border-radius:5px; }
.final-code-dialog { height: 100dvh; display: flex; flex-direction: column; overflow: hidden; }
.final-code-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: 0 0 auto; }
.final-code-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); flex: 1; min-height: 0; overflow: hidden; }
.final-code-result { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.final-code-result > :deep(.document-pdf-preview) { flex: 1; min-height: 0; }
.final-code-pending { padding: 8px 12px; font-size: .8rem; background: #fff3d7; }
.final-code-error { max-height: 180px; overflow: auto; padding: 8px 12px; background: #fff0f0; }
.final-code-error pre { white-space: pre-wrap; font-size: .75rem; }
@media (max-width: 760px) { .final-code-layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) minmax(0, 1fr); } }
.document-creator { display:flex; flex-direction:column; width: 100%; height: 100%; min-height: 0; overflow: hidden; background: #f4f7fb; }
.document-library { position: relative; flex:1 1 0; width: 100%; min-height:0; overflow: auto; padding: 10px; }
.document-utilities { position: sticky; z-index: 2; top: -10px; margin: -10px -10px 12px; padding: 10px; background: #f2f6fb; box-shadow: 0 4px 9px rgba(33, 64, 103, .08); }
.document-utilities-grid { display: flex; gap: 12px; overflow-x: auto; padding: 1px 1px 4px; }
.document-utility-card { flex: 0 0 160px; height: 220px; }
.document-utility-card .document-library-card-header { background: #355d8e; border-bottom-color: #355d8e; }
.document-utility-card .document-library-card-meta { color: #dbe7f5; }
.document-utility-card .document-library-card-header strong { color: #fff; }
.document-utility-thumbnail { cursor: pointer; }
.document-utility-placeholder { display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 3px; width: 100%; height: 100%; color: #8b9bb0; }
.document-utility-placeholder small { font-size: .55rem; }
.document-library-error { position: sticky; z-index: 3; top: 0; margin-bottom: 10px; }
.document-library-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 160px)); grid-auto-rows: 220px; align-content: start; gap: 12px; }
.document-library-card { display: flex; min-width: 0; flex-direction: column; overflow: hidden; border: 1px solid #dce5f0; border-radius: 7px !important; transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease; }
.document-library-card:hover { border-color: #94afd1; box-shadow: 0 9px 24px rgba(33, 64, 103, .12) !important; transform: translateY(-2px); }
.document-library-card-header { min-width: 0; min-height: 52px; padding: 7px 9px; border-bottom: 1px solid #e1e8f1; background: #f8fbff; }
.document-library-card-meta { display: flex; min-width: 0; align-items: baseline; justify-content: space-between; gap: 5px; color: #7286a0; font-size: .55rem; font-weight: 650; }
.document-library-card-meta span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.document-library-card-meta time { flex: none; white-space: nowrap; font-variant-numeric: tabular-nums; }
.document-library-card-header strong { display: -webkit-box; margin-top: 3px; overflow: hidden; color: #26486f; font-size: .6rem; font-weight: 700; line-height: 1.3; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.document-library-card--draft .document-library-card-header { background:#55759b; border-bottom-color:#55759b; }
.document-library-card--draft .document-library-card-meta { color:#e0e9f4; }
.document-library-card--draft .document-library-card-header strong { color:#fff; }
.document-library-thumbnail { display: grid; width: 100%; min-height: 0; flex: 1 1 0; grid-template-rows: minmax(0, 1fr); aspect-ratio: 2.121; place-items: start stretch; padding: 0; border: 0; background: #fff; cursor: pointer; }
.document-library-thumbnail:focus-visible { outline: 3px solid #477ebd; outline-offset: -3px; }
.document-library-paper { display: block; width: 100%; height: 100%; overflow: hidden; background: #fff; }
.document-library-thumbnail-empty { align-content: center; gap: 5px; color: #8293a8; font-size: .72rem; cursor: default; }
.document-library-draft-thumbnail { place-items:center; overflow:hidden; background:#fbfcfe; }
.document-library-draft-stamp { display:inline-block; padding:3px 7px; border:2px solid currentColor; border-radius:2px; color:#a75e61; font-family:ui-monospace, Consolas, monospace; font-size:.83rem; font-weight:800; letter-spacing:.11em; line-height:1; text-transform:uppercase; transform:rotate(-15deg); opacity:.8; }
.document-library-card footer { display: flex; flex-direction: column; border-top: 1px solid #e1e8f1; background: #fff; }
.document-library-templates { display: flex; min-width: 0; max-height: 56px; flex-direction: column; gap: 2px; overflow-y: auto; padding: 6px 9px; color: #6c819b; font-size: .55rem; line-height: 1.25; }
.document-library-templates span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.document-library-actions { display: flex; align-items: center; justify-content: center; gap: 5px; padding: 5px 8px; border-top: 1px solid #e1e8f1; background: #f8fbff; }
.document-library-actions :deep(.v-btn) { width: 24px !important; height: 24px !important; min-width: 24px; }
.document-library-actions :deep(.v-icon) { font-size: 12px; }
.document-library-empty { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; flex-direction: column; gap: 10px; color: #70839b; text-align: center; }
.document-library-empty strong { color: #34577f; }
.document-library-empty span { font-size: .78rem; }
.document-viewer { flex:1 1 0; width: 100%; min-height: 0; overflow: hidden; }
.document-viewer-layout { display: grid; width: 100%; height: 100%; min-height: 0; grid-template-columns: minmax(180px, 1fr) minmax(0, 3fr); overflow: hidden; }

.document-workflow { display: grid; flex:1 1 0; width: 100%; min-height: 0; grid-template-rows: 76px minmax(0, 1fr); overflow: hidden; }
.document-stepper { display: grid; grid-template-columns: repeat(var(--document-step-count, 3), minmax(0, 1fr)); margin: 0; padding: 0 8%; border-bottom: 1px solid #d7e1ed; background: #fff; list-style: none; }
.document-stepper li { position: relative; display: flex; align-items: center; justify-content: center; }
.document-stepper li:not(:last-child)::after { position: absolute; z-index: 0; top: 31px; right: -50%; width: 100%; height: 2px; background: #dbe4ef; content: ''; }
.document-stepper li.complete:not(:last-child)::after { background: #6b94c9; }
.document-stepper button { position: relative; z-index: 1; display: flex; min-width: 105px; align-items: center; justify-content: center; flex-direction: column; gap: 3px; padding: 8px 12px; border: 0; outline: 0; background: #fff; color: #8a98aa; cursor: pointer; }
.document-stepper button:disabled { cursor: default; }
.document-step-number { display: inline-flex; width: 31px; height: 31px; align-items: center; justify-content: center; border: 2px solid #c9d5e4; border-radius: 50%; background: #fff; font-size: .72rem; font-weight: 800; }
.document-step-title { font-size: .7rem; font-weight: 750; }
.document-stepper li.active button { color: #315f97; }
.document-stepper li.active .document-step-number { border-color: #3e75ba; background: #3e75ba; color: #fff; box-shadow: 0 0 0 4px rgba(62, 117, 186, .13); }
.document-stepper li.complete button { color: #4d719e; }
.document-stepper li.complete .document-step-number { border-color: #6b94c9; background: #e6effa; color: #315f97; }
.document-step-content { min-width: 0; min-height: 0; overflow: hidden; }

.document-template-step { display: grid; width: 100%; height: 100%; min-height: 0; grid-template-columns: minmax(0, 1.35fr) minmax(220px, .8fr) minmax(280px, 1fr); grid-template-rows:minmax(0, 1fr); overflow: hidden; }
.document-template-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); align-content: start; gap: 12px; padding: 14px; overflow: auto; }
.document-template-empty { display: flex; min-height: 220px; align-items: center; justify-content: center; grid-column: 1 / -1; flex-direction: column; gap: 9px; padding: 30px; border: 1px dashed #cfdbea; border-radius: 16px; background: rgba(255, 255, 255, .65); color: #71859d; text-align: center; }
.document-template-empty strong { color: #385b82; }
.document-template-empty span { max-width: 510px; font-size: .76rem; line-height: 1.45; }
.document-template-empty code { color: #315f97; font-size: .72rem; font-weight: 750; }
.document-template-card { position: relative; display: flex; min-height: 150px; align-items: flex-start; flex-direction: column; gap: 8px; padding: 18px; border: 1px solid #d5e0ec; border-radius: 16px; outline: 0; background: #fff; color: #66809f; text-align: left; cursor: pointer; transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease; }
.document-template-card:hover { border-color: #8daed5; box-shadow: 0 8px 22px rgba(36, 69, 110, .1); transform: translateY(-2px); }
.document-template-card strong { color: #2f527b; font-size: 1rem; }
.document-template-card span { color: #778ba3; font-size: .76rem; line-height: 1.4; }
.document-template-card.selected { border-color: #3e75ba; box-shadow: 0 0 0 2px rgba(62, 117, 186, .15); }
.document-template-selected { position: absolute; top: 12px; right: 12px; color: #3e75ba; }
.document-template-queue { display: flex; min-width: 0; min-height: 0; flex-direction: column; gap: 10px; padding: 14px; border-left: 1px solid #d8e2ed; border-right: 1px solid #d8e2ed; background: #f5f8fc; overflow: auto; }
.document-template-queue > header { display: flex; align-items: center; gap: 8px; color: #315981; font-size: .78rem; }
.document-template-queue-list { display: flex; flex-direction: column; gap: 8px; }
.document-template-queue-card { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px; border: 1px solid #bfd0e4; border-radius: 10px; background: #fff; box-shadow: 0 2px 7px rgba(25, 54, 91, .06); }
.document-template-queue-card div { display: flex; min-width: 0; flex-direction: column; gap: 3px; }
.document-template-queue-card strong { overflow: hidden; color: #31557e; font-size: .76rem; text-overflow: ellipsis; white-space: nowrap; }
.document-template-queue-card span { overflow: hidden; color: #7c8da2; font-size: .65rem; text-overflow: ellipsis; white-space: nowrap; }
.document-template-queue-empty { display: flex; min-height: 150px; align-items: center; justify-content: center; flex-direction: column; gap: 8px; padding: 18px; border: 1px dashed #bfd0e4; border-radius: 12px; color: #7d8fa5; font-size: .72rem; text-align: center; }
.document-fields-pane { display: flex; min-width:0; min-height: 0; align-items: stretch; justify-content: flex-start; flex-direction: column; gap: 12px; padding: 18px 18px 24px; border-left: 1px solid #d8e2ed; overflow-y: auto; overscroll-behavior:contain; background: #fff; }
.document-fields-pane :deep(.v-input) { flex: 0 0 auto; }
.document-fields-pane.empty { align-items: center; justify-content: center; color: #7d8fa5; text-align: center; font-size: .78rem; }
.document-fields-heading { display: flex; align-items: center; gap: 10px; margin-bottom: 5px; color: #315981; }
.document-fields-heading div { display: flex; flex-direction: column; }
.document-fields-heading span { color: #7e8fa4; font-size: .69rem; }
.document-assessment-fields { display: grid; flex:0 0 auto; gap: 10px; margin-top: 4px; padding-top: 12px; border-top: 1px solid #dbe4ef; }
.document-evaluable-toggle { display: flex; width: 100%; min-height: 48px; align-items: center; gap: 10px; padding: 7px 10px; border: 1px solid #ccd8e6; border-radius: 10px; outline: 0; background: #f7f9fc; color: #708299; font: inherit; text-align: left; cursor: pointer; transition: border-color .15s ease, background .15s ease, color .15s ease; }
.document-evaluable-toggle span { display: flex; min-width: 0; flex-direction: column; }
.document-evaluable-toggle strong { font-size: .75rem; }
.document-evaluable-toggle small { margin-top: 1px; font-size: .61rem; line-height: 1.25; }
.document-evaluable-toggle.active { border-color: #3f72b7; background: #e9f1fb; color: #315f97; }
.document-evaluable-toggle:focus-visible { box-shadow: 0 0 0 3px rgba(63,114,183,.18); }

.document-viewer-heading { display:flex; flex:0 0 auto; align-items:center; gap:12px; min-width:0; min-height:54px; padding:7px 12px; }
.document-viewer-identity { display:flex; align-items:center; gap:10px; min-width:0; color:#315f96; }
.document-viewer-identity span { flex:0 1 auto; overflow:hidden; color:#71839a; font-size:.75rem; font-weight:400; text-overflow:ellipsis; white-space:nowrap; }
.document-viewer-identity .document-viewer-title { color:#315f96; font-size:.9rem; }
.document-viewer-identity .document-viewer-separator { flex:0 0 auto; }
.document-content-step { display: grid; width: 100%; height: 100%; min-height: 0; grid-template-rows: 52px minmax(0, 1fr); overflow: hidden; }
.document-content-toolbar { display: flex; min-width: 0; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid #d7e1ed; background: #fff; }
.document-ai-model { flex: 0 1 230px; max-width: 230px; min-width: 170px; }
.document-ai-model :deep(.v-field) { height: 34px; }
.document-ai-model :deep(.v-field__input) { min-height: 32px; padding-block: 0; font-size: .72rem; font-weight: 750; }
.document-content-modes { flex: 0 0 auto; border: 1px solid #c9d7e7; background: #edf2f8; }
.document-content-modes :deep(.v-btn) { min-width: 126px; color: #6f8198; font-size: .68rem; font-weight: 800; letter-spacing: .035em; }
.document-content-modes :deep(.v-btn--active) { background: #3f72b7; color: #fff; }
.document-content-body { min-width: 0; min-height: 0; overflow: hidden; }
.document-curriculum-step { width: 100%; height: 100%; }
.document-curriculum-dialog { height: 100%; min-height: 0; overflow: hidden; }
.document-curriculum-dialog > .v-card-title { display: flex; align-items: center; padding: 8px 12px; border-bottom: 1px solid #d8e2ed; color: #315981; font-size: .85rem; }
.document-curriculum-dialog > .v-card-text { min-height: 0; padding: 0 !important; overflow: hidden; }
.document-practice-map-dialog { display: flex; flex-direction: column; }
.document-practice-map-dialog > .v-card-text { flex: 1 1 0; }
.document-practice-map-dialog > .v-card-title { gap: 6px; flex-wrap: wrap; }
.document-practice-map-status { padding-left: 8px; color: #71839a; font-size: .75rem; }
.document-latex-source-step { display: grid; width: 100%; height: 100%; min-height: 0; grid-template-columns: minmax(0, 2fr) minmax(300px, 1fr); overflow: hidden; }
.document-latex-source-editor { display: grid; min-width: 0; min-height: 0; grid-template-rows: minmax(0, 1fr) auto; overflow: hidden; border-right: 1px solid #d6e0ec; }
.document-source-files { display: flex; min-width: 0; align-items: center; gap: 8px; padding: 6px 8px; border-top: 1px solid #d7e1ed; background: #f6f9fc; }
.document-source-file-list { display: flex; min-width: 0; align-items: center; gap: 6px; overflow-x: auto; }
.document-source-file-list article { display: flex; min-width: 150px; max-width: 230px; align-items: center; gap: 6px; padding: 4px 5px; border: 1px solid #cdd9e7; border-radius: 8px; background: #fff; color: #456585; }
.document-source-file-list img { width: 30px; height: 30px; flex: 0 0 auto; object-fit: cover; }
.document-source-file-list article > span { display: flex; min-width: 0; flex: 1; flex-direction: column; }
.document-source-file-list strong, .document-source-file-list small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.document-source-file-list strong { font-size: .64rem; }
.document-source-file-list small { color: #8190a3; font-size: .54rem; }
.document-latex-source-preview { min-width: 0; min-height: 0; overflow: hidden; background: #eef2f7; }
.document-source-image-preview { display: block; width: 100%; height: 100%; padding: 12px; object-fit: contain; }
.document-source-preview-empty { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; flex-direction: column; gap: 9px; color: #7a8da4; font-size: .72rem; }
.document-exercise-step { display: grid; width: 100%; height: 100%; min-height: 0; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) 142px; grid-template-rows: minmax(0, 1fr); overflow: hidden; }
.document-matches-pane { display: flex; min-width: 0; min-height: 0; flex-direction: column; overflow: hidden; border-right: 1px solid #d8e2ed; }
.document-exercise-toolbar { display: flex; align-items: center; gap: 12px; padding: 9px 12px; border-bottom: 1px solid #dbe4ef; background: #fff; }
.document-exercise-toolbar .v-text-field { flex: 1; }
.document-exercise-toolbar > span { color: #74879e; font-size: .7rem; font-weight: 700; white-space: nowrap; }
.document-matches-scroll { flex: 1 1 auto; min-height: 0; padding: 9px; overflow: auto; }
.document-matches-grid { width: 100%; }
.document-matches-load-more { display: flex; min-height: 38px; align-items: center; justify-content: center; gap: 8px; padding: 8px; color: #71849b; font-size: .68rem; }
.document-exercise-card { width: 100%; min-width: 0; overflow: hidden; border: 1px solid #d3deeb; border-radius: 13px; background: #fff; cursor: grab; }
.document-exercise-card:active { cursor: grabbing; }
.document-exercise-card > .document-exercise-card-header { display: flex; min-height: 29px; flex-direction: column; padding: 0; background: #eaf1fa; color: #3b5779; font-size: .64rem; font-weight: 800; }
.document-exercise-card-identity { display: flex; min-width: 0; min-height: 29px; align-items: center; gap: 6px; padding: 3px 5px 3px 9px; }
.document-exercise-card-identity > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.document-exercise-add-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 1px; margin-left: auto; }
.document-exercise-add-actions :deep(.v-btn) { width: 25px; height: 25px; box-shadow: none !important; }
.document-exercise-card-header :deep(.exercise-variant-bar) { width: 100%; border-top: 1px solid #d4e0ed; border-bottom: 0; background: #f3f7fc; }
.document-exercise-card-pdf { overflow: hidden; background: #fff; }
.document-exercise-card-thumbnail-frame { position: relative; width: 100%; min-height: 155px; overflow: hidden; background: #e8edf5; }
.document-exercise-card-thumbnail-frame[style] { min-height: 0; }
.document-exercise-card-thumbnail-frame::after { position: absolute; z-index: 0; inset: 0; background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.72) 50%, transparent 65%); content: ''; transform: translateX(-100%); animation: document-thumbnail-shimmer 1.25s ease-in-out infinite; }
.document-exercise-card-thumbnail-frame.is-loaded::after { display: none; }
.document-exercise-card-thumbnail { position: relative; z-index: 1; display: block; width: 100%; height: 100%; margin: 0; opacity: 0; background: #fff; object-fit: contain; transition: opacity .12s ease; }
.document-exercise-card-thumbnail-frame.is-loaded .document-exercise-card-thumbnail { opacity: 1; }
@keyframes document-thumbnail-shimmer { to { transform: translateX(100%); } }
.document-exercise-card-pdf :deep(.exercise-pdf-preview) { min-height: 155px; }
.document-exercise-card-pdf :deep(.exercise-pdf-preview.exercise-pdf-preview-loaded) { min-height: 0; }
.document-exercise-no-pdf { display: flex; min-height: 155px; align-items: center; justify-content: center; flex-direction: column; color: #7d8da2; font-size: .72rem; }
.document-exercise-card > footer { padding: 5px 8px; color: #5a6f8a; font-size: .6rem; line-height: 1.25; }
.document-exercise-concepts { overflow: hidden; border-top: 1px solid #dfe7f0; background: #f7f9fc; text-overflow: ellipsis; white-space: nowrap; }
.document-exercise-authors { display: flex; min-width: 0; min-height: 27px; align-items: center; gap: 6px; border-top: 1px solid #e1e7ef; background: #fff; color: #718198 !important; font-size: .56rem !important; }
.document-exercise-authors > span:not(.v-spacer) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.document-exercise-authors strong { color: #3e5878; font-weight: 800; }
.document-exercises-empty { display: flex; flex: 1; align-items: center; justify-content: center; flex-direction: column; gap: 9px; color: #73859c; }
.document-queue-pane { display: flex; grid-column: 2; min-width: 0; min-height: 0; }
.document-queue-content { flex: 1 1 auto; min-width: 0; min-height: 0; padding-bottom: 28px; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scroll-behavior: auto; -webkit-overflow-scrolling: touch; background: #f4f7fb; }
.document-queue-section { display: flex; min-width: 0; flex: 0 0 auto; flex-direction: column; overflow: visible; }
.document-required-section { background: #f7faff; }
.document-optional-section { background: #fbf8fd; }
.document-queue-heading { display: flex; min-height: 49px; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 12px; border-bottom: 1px solid #dbe4ef; background: rgba(255, 255, 255, .92); }
.document-queue-heading div { display: flex; flex-direction: column; }
.document-queue-heading strong { color: #31557e; font-size: .82rem; }
.document-queue-heading span { color: #7c8da2; font-size: .68rem; }
.document-queue-grid { display: flex; min-height: 0; flex-direction: column; gap: 8px; padding: 8px; overflow: visible; }
.document-queue-drop-end { display: grid; min-height: 42px; margin: 0 8px 8px; place-items: center; border: 1px dashed #b8c9db; border-radius: 4px; color: #71849a; font-size: .65rem; }
.document-queue-card { min-width: 0; overflow: hidden; border: 1px solid #d5e0ec; border-radius: 12px; background: #fff; box-shadow: 0 2px 7px rgba(25, 54, 91, .06); cursor: grab; }
.document-queue-card:active { cursor: grabbing; }
.document-queue-card > header { display: flex; min-height: 34px; align-items: center; gap: 3px; padding: 4px 5px 4px 7px; background: #edf3fb; }
.document-queue-card > header strong { min-width: 0; overflow: hidden; color: #3b5879; font-size: .65rem; text-overflow: ellipsis; white-space: nowrap; }
.document-queue-order { display: inline-flex; width: 25px; height: 25px; align-items: center; justify-content: center; border-radius: 50%; background: #3f72b7; color: #fff; font-size: .7rem; font-weight: 800; }
.document-queue-order.optional { background: #a25091; }
.document-queue-card :deep(.exercise-variant-bar) { border-inline: 0; border-radius: 0; }
.document-queue-sections { display: grid; border-top: 1px solid #dfe7f0; border-bottom: 1px solid #dfe7f0; background: #f9fbfe; }
.document-queue-section { min-width: 0; overflow: hidden; border-top: 1px solid #dfe7f0; }
.document-queue-content > .document-required-section { overflow: visible; }
.document-queue-section:first-child { border-top: 0; }
.document-queue-metric-row { display: grid; min-height: 29px; align-items: center; grid-template-columns: 32px 1fr 1fr; gap: 5px; padding: 3px 7px; border-top: 1px solid #e8edf4; }
.document-queue-metric-row:first-child { border-top: 0; }
.document-queue-metric-row > strong { color: #416185; font-size: .62rem; }
.document-queue-metric-row label { display: flex; min-width: 0; align-items: center; justify-content: flex-end; gap: 3px; color: #77899f; font-size: .49rem; font-weight: 750; text-transform: uppercase; }
.document-queue-metric-row input { width: 58px; height: 23px; padding: 0 5px; border: 1px solid #c9d6e5; border-radius: 5px; outline: 0; background: #fff; color: #31557e; font: inherit; font-size: .64rem; text-align: center; }
.document-queue-metric-row input:focus { border-color: #4b7fbc; box-shadow: 0 0 0 2px rgba(75,127,188,.13); }
.document-queue-metric-row input:disabled { border-color: transparent; background: #e9eff6; color: #60758f; opacity: 1; }
.document-queue-metric-main { background: #edf3fa; }
.document-queue-card-pdf { overflow: hidden; background: #fff; }
.document-queue-card-pdf :deep(.exercise-pdf-preview) { min-height: 135px; }
.document-queue-card-pdf :deep(.exercise-pdf-preview.exercise-pdf-preview-loaded) { min-height: 0; }
.document-queue-apartado .document-queue-metric-row { background: #f5f8fc; }
.document-queue-apartado .document-queue-card-pdf :deep(.exercise-pdf-preview) { min-height: 92px; }
.document-exercise-no-pdf.compact { min-height: 76px; gap: 4px; font-size: .6rem; }
.document-queue-card > footer { min-height: 31px; padding: 6px 8px; color: #5a6f8a; font-size: .62rem; line-height: 1.35; }
.document-optional-divider { display: grid; min-height: 48px; align-items: center; grid-template-columns: minmax(132px, auto) auto minmax(0, 1fr); gap: 10px; padding: 6px 12px; border-top: 1px solid #d7e1ed; border-bottom: 1px solid #d7e1ed; background: #fff; }
.document-optional-divider > div { display: flex; align-items: baseline; gap: 8px; color: #734b76; }
.document-optional-divider strong { font-size: .8rem; }
.document-optional-divider > div span { color: #8c7890; font-size: .65rem; font-weight: 700; text-transform: uppercase; }
.document-optional-divider > .v-chip { justify-self: end; }
.document-optional-count { display: inline-flex; align-items: center; justify-self: start; gap: 3px; padding: 3px; border: 1px solid #d7c9d8; border-radius: 999px; background: #f4edf5; }
.document-optional-count button { display: inline-flex; width: 25px; height: 25px; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 50%; outline: 0; background: transparent; color: #806d82; font: inherit; font-size: .68rem; font-weight: 800; cursor: pointer; }
.document-optional-count button:hover { background: rgba(162, 80, 145, .1); }
.document-optional-count button.selected { background: #a25091; color: #fff; box-shadow: 0 1px 4px rgba(112, 54, 101, .24); }
.document-optional-count button:focus-visible { box-shadow: 0 0 0 2px rgba(162, 80, 145, .28); }
.document-optional-single, .document-optional-empty-label { color: #7f7182; font-size: .68rem; font-weight: 700; }
.document-queue-empty { display: flex; flex: 1; align-items: center; justify-content: center; flex-direction: column; gap: 8px; padding: 24px; color: #71859d; text-align: center; }
.document-queue-empty.compact { min-height: 0; padding: 14px; }
.document-queue-empty strong { color: #3c5d81; }
.document-queue-empty span { font-size: .7rem; }
.document-tool-queue-card { border-color: #b9cce2; background: #f8fbff; }
.document-tool-obligatorios { border-color: #9bb9d8; background: #edf5ff; }
.document-tool-optativos { border-color: #d0afd0; background: #fbf1fb; }
.document-tool-salto-pagina { border-color: #c9b993; background: #fff9ed; }
.document-tool-card.document-tool-obligatorios { border-color: #9bb9d8; background: #edf5ff; color: #315f97; }
.document-tool-card.document-tool-optativos { border-color: #d0afd0; background: #fbf1fb; color: #86517e; }
.document-tool-card.document-tool-salto-pagina { border-color: #c9b993; background: #fff9ed; color: #876b2f; }
.document-tool-queue-header.document-tool-obligatorios { background: #e2effd; color: #315f97; }
.document-tool-queue-header.document-tool-optativos { background: #f6e6f5; color: #86517e; }
.document-tool-queue-header.document-tool-salto-pagina { background: #fff1cf; color: #876b2f; }
.document-tool-card.document-tool-obligatorios,
.document-tool-card.document-tool-optativos,
.document-tool-card.document-tool-salto-pagina,
.document-tool-card.document-tool-seccion {
  border-color: #244f88;
  background: #315f97;
  color: #fff;
  box-shadow: 0 3px 9px rgba(30, 65, 102, .2);
}
.document-tool-queue-header.document-tool-obligatorios,
.document-tool-queue-header.document-tool-optativos,
.document-tool-queue-header.document-tool-salto-pagina,
.document-tool-queue-header.document-tool-seccion {
  background: #315f97;
  color: #fff;
}
.document-tool-queue-card.document-tool-obligatorios,
.document-tool-queue-card.document-tool-optativos,
.document-tool-queue-card.document-tool-salto-pagina,
.document-tool-queue-card.document-tool-seccion {
  border-color: #244f88;
  background: #315f97;
  color: #fff;
}
.document-tool-queue-card {
  border-color: #244f88;
  background: #315f97;
  color: #fff;
}
.document-tool-queue-card > header {
  background: #315f97;
}
.document-tool-queue-card > header strong,
.document-tool-queue-card .document-tool-queue-body,
.document-tool-queue-card .document-tool-queue-body span {
  color: #fff;
}
.document-tool-queue-card .document-tool-queue-body {
  color: rgba(255,255,255,.88);
}
.document-tool-card.document-tool-obligatorios span,
.document-tool-card.document-tool-optativos span,
.document-tool-card.document-tool-salto-pagina span,
.document-tool-card.document-tool-seccion span {
  color: rgba(255,255,255,.82);
}
.document-tool-choice {
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
}
.document-tool-choice button {
  color: rgba(255,255,255,.88);
  border: 1px solid rgba(255,255,255,.52);
}
.document-tool-choice button:hover {
  background: rgba(255,255,255,.16);
}
.document-tool-choice button.selected {
  border-color: #dce9f8;
  background: #dce9f8;
  color: #244f88;
  box-shadow: 0 1px 4px rgba(9, 29, 55, .24);
}
.document-tool-choice button:focus-visible {
  box-shadow: 0 0 0 2px rgba(255,255,255,.62);
}
.document-tool-remove {
  color: rgba(255,255,255,.82) !important;
}
.document-tool-remove:hover {
  background: rgba(255,255,255,.14) !important;
  color: #ffd7d7 !important;
}
.document-tool-disabled { opacity: .55; }
.document-tool-queue-header { min-height: 34px; color: #315f97; }
.document-tool-queue-body { display: grid; gap: 8px; padding: 10px 9px; color: #5d7592; font-size: .66rem; line-height: 1.35; }
.document-tool-queue-body p { margin: 0; }
.document-tool-choice { display: inline-flex; align-items: center; justify-self: end; gap: 4px; width: fit-content; padding: 0; border: 0; background: transparent; }
.document-tool-choice button { display: inline-flex; width: 25px; height: 25px; align-items: center; justify-content: center; padding: 0; border: 1px solid rgba(255,255,255,.52); border-radius: 50%; outline: 0; background: transparent; color: rgba(255,255,255,.88); font: inherit; font-size: .68rem; font-weight: 800; cursor: pointer; }
.document-tool-choice button:hover { background: rgba(255,255,255,.16); }
.document-tool-choice button.selected { border-color: #dce9f8; background: #dce9f8; color: #244f88; box-shadow: 0 1px 4px rgba(9, 29, 55, .24); }
.document-tool-choice button:focus-visible { box-shadow: 0 0 0 2px rgba(255,255,255,.62); }
.document-tool-choice span { max-width: 145px; padding: 3px 5px; color: rgba(255,255,255,.84); font-size: .62rem; }
.document-tools-pane { grid-column: 3; min-width: 0; padding: 8px; border-left: 1px solid #d8e2ed; background: #eef3f9; overflow: auto; }
.document-tools-pane > header { display: flex; align-items: center; gap: 6px; padding: 5px 3px 9px; border-bottom: 1px solid #d3dfec; color: #315981; font-size: .72rem; }
.document-tools-list { display: grid; gap: 8px; padding-top: 8px; }
.document-tool-card { display: flex; min-width: 0; align-items: center; flex-direction: column; gap: 5px; padding: 10px 6px; border: 1px solid #c7d6e7; border-radius: 10px; background: #fff; color: #315f97; text-align: center; cursor: grab; box-shadow: 0 2px 6px rgba(30, 65, 102, .06); }
.document-tool-card:active { cursor: grabbing; }
.document-tool-card strong { font-size: .68rem; }
.document-tool-card span { color: #74879e; font-size: .6rem; line-height: 1.3; }

.document-preview-step { position: relative; display: grid; width: 100%; height: 100%; min-height: 0; grid-template-rows: 43px minmax(0, 1fr); overflow: hidden; }
.document-preview-step.matrix-selected { grid-template-rows: minmax(0, 1fr); }
.document-preview-display-toolbar { display: flex; align-items: center; justify-content: flex-end; padding: 5px 10px; border-bottom: 1px solid #d7e1ed; background: #fff; }
.document-preview-layout { display: grid; min-width: 0; min-height: 0; grid-template-columns: minmax(180px, 1fr) minmax(0, 3fr); overflow: hidden; }
.document-preview-selector { display: flex; min-width: 0; min-height: 0; flex-direction: column; gap: 8px; padding: 12px; border-right: 1px solid #d8e2ed; background: #f4f7fb; overflow: auto; }
.document-preview-summary { overflow: hidden; border: 1px solid #c4d5e8; border-radius: 12px; background: #fff; color: #315981; box-shadow: 0 4px 12px rgba(43, 76, 118, .08); }
.document-preview-summary header { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 11px; background: linear-gradient(135deg, #315f97, #477ebd); color: #fff; }
.document-preview-summary header div { min-width: 0; }
.document-preview-summary header span { display: block; margin-bottom: 1px; color: #cfe0f3; font-size: .54rem; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.document-preview-summary header strong { display: block; overflow: hidden; font-size: .85rem; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
.document-preview-summary header small { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 4px; padding: 4px 7px; border: 1px solid rgba(255,255,255,.28); border-radius: 999px; background: rgba(255,255,255,.14); color: #fff; font-size: .58rem; font-weight: 750; white-space: nowrap; }
.document-preview-summary dl { display: grid; gap: 0; margin: 0; padding: 5px 10px 7px; }
.document-preview-summary dl > div { display: grid; min-width: 0; grid-template-columns: 76px minmax(0, 1fr); align-items: baseline; gap: 7px; padding: 6px 1px; border-bottom: 1px solid #e4ebf3; }
.document-preview-summary dl > div:last-child { border-bottom: 0; }
.document-preview-summary dt { display: inline-flex; align-items: center; gap: 4px; color: #7b8ea6; font-size: .57rem; font-weight: 750; }
.document-preview-summary dd { min-width: 0; margin: 0; overflow: hidden; color: #385a80; font-size: .65rem; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
.document-preview-selector > strong { padding: 2px 4px 7px; color: #315981; font-size: .76rem; }
.document-preview-selector-item { display: flex; min-width: 0; align-items: center; gap: 2px; padding: 3px 4px 3px 6px; border: 1px solid #d2deeb; border-radius: 10px; background: #fff; color: #557292; }
.document-preview-selector-item.active { border-color: #3e75ba; background: #e8f0fb; color: #28588f; box-shadow: 0 0 0 2px rgba(62,117,186,.12); }
.document-preview-select { display: flex; min-width: 0; flex: 1 1 auto; align-items: center; gap: 7px; padding: 7px 3px; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; font-size: .72rem; text-align: left; cursor: pointer; }
.document-preview-select span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.document-preview-actions { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 0; }
.document-preview-actions .v-btn { color: currentColor; }
.document-preview-render { min-width: 0; min-height: 0; overflow: hidden; }
.document-preview-with-code .document-preview-render { display: grid; grid-template-columns: minmax(0, 2fr) minmax(280px, 1fr); }
.document-preview-with-code .document-preview-render .document-pdf-preview { border-left: 1px solid #cbd7e5; }
.document-compile-error { position: absolute; z-index: 4; top: 53px; right: 12px; left: 12px; max-height: 38%; overflow: auto; }
.document-inline-error { flex: 0 0 auto; max-height: 28vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.document-assessment-loading { display: flex; width: 100%; height: 100%; min-height: 220px; align-items: center; justify-content: center; gap: 12px; color: #6f8298; font-size: .74rem; }

@media (max-width: 900px) {
  .document-stepper { padding-inline: 2%; }
  .document-template-step { grid-template-columns: minmax(0, 1.15fr) minmax(190px, .8fr) minmax(250px, 1fr); }
  .document-exercise-step { grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr) 124px; }
  .document-content-modes :deep(.v-btn) { min-width: 0; padding-inline: 10px; }
  .document-latex-source-step { grid-template-columns: minmax(0, 1.45fr) minmax(260px, 1fr); }
}
</style>
