import { defineSecret } from 'firebase-functions/params'
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https'
import { onDocumentCreated } from 'firebase-functions/v2/firestore'
import { getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { getAuth } from 'firebase-admin/auth'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
export { getCalendarPushPublicKey, sendCalendarReminders } from './calendarPush.js'
export {
  acceptTeacherInvitation,
  bootstrapAdminAccount,
  claimStudentAccount,
  createTeacherInvitation,
  getStudentDashboard,
  getStudentDashboardV2,
  inspectStudentAccess,
  inspectTeacherInvitation,
  listTeacherInvitations,
  resetStudentAccess,
  revokeTeacherInvitation,
  syncStudentAccessCodes,
} from './auth.js'
import { codeForCompiler, compilationArtifacts, exercisePdfStoragePaths, pdfStoragePaths, sourceHash } from './exerciseCompilation.js'
import { validateExerciseSolutionSource } from './exerciseSolutionSource.js'
import { normalizeGeneratedCriterionMath } from './criteriaLatex.js'
import { curriculumPromptContext } from './curriculumContext.js'
import { teacherStylePrompt } from './solutionStyle.js'
import { cleanGenerationInstructions, documentGenerationInstructions, solutionGenerationInstruction, latexMathRowSpacingInstruction } from './generationInstructions.js'
import { variationStrategyFromAnalysis } from './variationStrategy.js'
import { allocateQuarterPoints, applyReferenceCriterionPoints, exerciseVariationMode, validReferenceCriteria, validateConceptVariation } from './exerciseVariationModes.js'
import { achievementGranularityInstructions, criterionMathInstructions } from './achievementGranularity.js'
import { generateExerciseRaster, prepareVisualVariation, regenerateTikzFigure, visualMessageContent, visualModelCatalog, visualVariationFormat } from './visualGeneration.js'
import { graphicReferences, tikzFigures } from './exerciseVisualsShared.js'
import { documentVariationHandlers } from './documentVariations.js'
import { studentTrainingHandlers } from './studentTraining.js'
import {
  ensureAlignedInDisplayMath,
  hasLegacyDisplayMathDelimiters,
  hasTrailingInfoCommand,
  normalizeDisplayMathDelimiters,
  normalizeLatexTextAccents,
  normalizeModelEscapedNewlines,
  splitAlignedRows,
  splitOverloadedCompactRows,
} from './solutionLayout.js'

if (!getApps().length) initializeApp()

const adminDb = getFirestore()
const adminStorage = getStorage()
const lomloeMathLaw = JSON.parse(readFileSync(new URL('./lomloeMathLaw.json', import.meta.url), 'utf8'))

const lomloeSubjectAliases = Object.freeze({
  '1eso-refuerzo-matematicas': '1eso-matematicas',
  '2eso-refuerzo-matematicas': '2eso-matematicas',
})

function lomloeCatalogForSubject(subjectId) {
  const baseSubjectId = lomloeSubjectAliases[subjectId] || subjectId
  const catalog = lomloeMathLaw.subjects?.[baseSubjectId]
  if (!catalog) return null
  return subjectId === baseSubjectId
    ? catalog
    : { ...catalog, subjectId, subjectTitle: 'Refuerzo de Matemáticas' }
}

function requireTeacherAccess(request) {
  if (!request.auth || request.auth.token.role !== 'teacher') {
    throw new HttpsError('permission-denied', 'Esta operación requiere una cuenta de profesor.')
  }
}

async function teacherSolutionStyleContext(request) {
  const snapshot = await adminDb.collection('teachers').doc(request.auth.uid).get()
  const ids = Array.isArray(request.data?.styleConceptIds)
    ? request.data.styleConceptIds.filter(id => typeof id === 'string').slice(0, 200)
    : []
  return teacherStylePrompt(snapshot.data()?.perfil, ids)
}

const openRouterApiKey = defineSecret('OPENROUTER_API_KEY')
const visualCallableOptions = { region: 'europe-west1', enforceAppCheck: true, secrets: [openRouterApiKey], memory: '512MiB' }

// Resolve the default bucket only when an operation needs it: function discovery
// can load this module before the runtime has supplied its storage configuration.
const studentTrainingBucket = {
  get name() { return adminStorage.bucket().name },
  file(path) { return adminStorage.bucket().file(path) },
}
const studentTraining = studentTrainingHandlers({ db: adminDb, bucket: studentTrainingBucket, auth: getAuth() })
const studentTrainingOptions = { region: 'europe-west1', enforceAppCheck: true, memory: '512MiB', timeoutSeconds: 120 }
export const getExerciseVersionSchema = onCall({ region: 'europe-west1' }, (request) => {
  requireTeacherAccess(request)
  return { version: 1 }
})
export const loadStudentTraining = onCall(studentTrainingOptions, (request) => studentTraining.load(request))
export const startStudentTraining = onCall(studentTrainingOptions, (request) => studentTraining.start(request))
export const getStudentTrainingPdf = onCall(studentTrainingOptions, (request) => studentTraining.pdf(request))
export const updateStudentTraining = onCall(studentTrainingOptions, (request) => studentTraining.update(request))
export const manageStudentMessages = onCall(studentTrainingOptions, (request) => studentTraining.studentMessages(request))
export const manageTeacherStudentMessages = onCall(studentTrainingOptions, (request) => studentTraining.teacherMessages(request))
export const getTeacherStudentTrainingProgress = onCall(studentTrainingOptions, (request) => studentTraining.teacherProgress(request))
export const getStudentExam = onCall(studentTrainingOptions, (request) => studentTraining.publishedExam(request))
export const getStudentTrainingReadiness = onCall(studentTrainingOptions, (request) => studentTraining.readiness(request))

const documentVariations = documentVariationHandlers({ db: adminDb, resolveModel: resolveAiModel, apiKey: () => openRouterApiKey.value(), requestModel: requestOpenRouterWithRetry, choiceContent, validateVariation: validateLatexVariation })
export const planDocumentVariation = onCall({ ...visualCallableOptions, timeoutSeconds: 180 }, async (request) => {
  requireTeacherAccess(request)
  return documentVariations.plan(request)
})
export const generateDocumentExerciseVariation = onCall({ ...visualCallableOptions, timeoutSeconds: 270 }, async (request) => {
  requireTeacherAccess(request)
  return documentVariations.generate(request)
})

export const listAiModelCapabilities = onCall({ ...visualCallableOptions, timeoutSeconds: 60 }, async (request) => {
  requireTeacherAccess(request)
  const models = await visualModelCatalog(openRouterApiKey.value())
  const teacher = await adminDb.doc(`teachers/${request.auth.uid}`).get()
  const configured = teacher.data()?.perfil?.modelos
  const allowed = new Set(Array.isArray(configured) ? configured.map((entry) => String(entry?.openRouterId || '').trim()) : Object.keys(aiModels))
  return { checkedAt: new Date().toISOString(), models: models.filter((model) => allowed.has(model.id)).map(({ parameters, ...model }) => model) }
})

export const generateExerciseImage = onCall({ ...visualCallableOptions, timeoutSeconds: 240 }, async (request) => {
  requireTeacherAccess(request)
  await resolveAiModel(request, request.data?.imageModel)
  return generateExerciseRaster(request.data || {}, openRouterApiKey.value())
})

export const regenerateExerciseTikz = onCall({ ...visualCallableOptions, timeoutSeconds: 180 }, async (request) => {
  requireTeacherAccess(request)
  const model = await resolveAiModel(request, request.data?.model)
  return regenerateTikzFigure(request.data || {}, openRouterApiKey.value(), model)
})
const compilerOrigin = 'http://51.170.57.25:5000'

async function deleteStudentAccounts(accessCodes) {
  const auth = getAuth()
  const userIds = [...new Set(accessCodes.docs.map((entry) => entry.data()?.authUid).filter(Boolean))]
  for (const uid of userIds) {
    try {
      await auth.deleteUser(uid)
    } catch (error) {
      if (error?.code !== 'auth/user-not-found') throw error
    }
  }
  return userIds.length
}

async function detachDocumentsFromGroup(groupId) {
  const fields = ['assessment.groupId', 'programming.groupId', 'groupContext.id']
  const snapshots = await Promise.all(fields.map((field) => (
    adminDb.collection('documentos').where(field, '==', groupId).get()
  )))
  const documents = new Map()
  snapshots.flatMap((snapshot) => snapshot.docs).forEach((entry) => documents.set(entry.id, entry))
  const entries = [...documents.values()]
  for (let offset = 0; offset < entries.length; offset += 400) {
    const batch = adminDb.batch()
    entries.slice(offset, offset + 400).forEach((entry) => {
      const data = entry.data() || {}
      const updates = { updatedAt: new Date().toISOString() }
      if (data.assessment?.groupId === groupId) {
        updates.assessment = {
          ...data.assessment,
          evaluable: false,
          groupId: null,
          gradebookItemId: null,
        }
      }
      if (data.programming?.groupId === groupId) {
        updates.programming = { ...data.programming, groupId: null, hidden: true }
      }
      if (data.groupContext?.id === groupId) updates.groupContext = FieldValue.delete()
      batch.update(entry.ref, updates)
    })
    await batch.commit()
  }
  return entries.length
}

async function removeGroupFromTeacherCalendar(teacherId, groupId) {
  const reference = adminDb.doc(`teachers/${teacherId}`)
  const snapshot = await reference.get()
  if (!snapshot.exists) return false
  const calendars = structuredClone(snapshot.data()?.calendariosEscolares || {})
  let changed = false
  Object.values(calendars).forEach((calendar) => {
    if (!Array.isArray(calendar?.types)) return
    calendar.types = calendar.types.map((type) => {
      if (!Array.isArray(type?.cursos) || !type.cursos.includes(groupId)) return type
      changed = true
      return { ...type, cursos: type.cursos.filter((id) => id !== groupId) }
    })
  })
  if (changed) await reference.set({ calendariosEscolares: calendars }, { merge: true })
  return changed
}

async function deleteGroupStorage(teacherId, groupId) {
  const bucket = adminStorage.bucket()
  const prefix = `teachers/${teacherId}/programacion/${groupId}/`
  const [files] = await bucket.getFiles({ prefix })
  await Promise.all(files.map((file) => file.delete({ ignoreNotFound: true })))
  return files.length
}

export const deleteTeacherGroup = onCall({
  region: 'europe-west1',
  timeoutSeconds: 120,
  memory: '256MiB',
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)
  const groupId = String(request.data?.groupId || '').trim()
  if (!groupId) throw new HttpsError('invalid-argument', 'Falta el identificador del grupo.')

  const groupReference = adminDb.doc(`grupos/${groupId}`)
  const group = await groupReference.get()
  if (!group.exists || group.data()?.teacherId !== request.auth.uid) {
    throw new HttpsError('permission-denied', 'El grupo no pertenece al profesor.')
  }

  const [students, accessCodes] = await Promise.all([
    groupReference.collection('alumnos').get(),
    adminDb.collection('studentAccessCodes').where('groupId', '==', groupId).get(),
  ])

  // Todo lo que vive fuera del árbol del grupo se limpia antes del borrado
  // recursivo. Cada paso es repetible: si una ejecución se interrumpe, el
  // usuario puede volver a confirmar sin dejar referencias huérfanas.
  const [deletedAccounts, detachedDocuments, calendarUpdated, deletedFiles] = await Promise.all([
    deleteStudentAccounts(accessCodes),
    detachDocumentsFromGroup(groupId),
    removeGroupFromTeacherCalendar(request.auth.uid, groupId),
    deleteGroupStorage(request.auth.uid, groupId),
  ])
  if (!accessCodes.empty) {
    const batch = adminDb.batch()
    accessCodes.docs.forEach((entry) => batch.delete(entry.ref))
    await batch.commit()
  }
  await adminDb.recursiveDelete(groupReference)
  return {
    studentIds: students.docs.map((student) => student.id),
    cleanup: {
      deletedAccounts,
      deletedAccessCodes: accessCodes.size,
      detachedDocuments,
      deletedFiles,
      calendarUpdated,
    },
  }
})

const proxyResponseHeaders = Object.freeze([
  'accept-ranges',
  'cache-control',
  'content-disposition',
  'content-length',
  'content-range',
  'content-type',
  'etag',
  'last-modified',
])

async function relayResponse(upstream, response) {
  response.status(upstream.status)
  for (const header of proxyResponseHeaders) {
    const value = upstream.headers.get(header)
    if (value) response.setHeader(header, value)
  }
  if (upstream.status === 204) {
    response.end()
    return
  }
  response.send(Buffer.from(await upstream.arrayBuffer()))
}

function proxyPath(request, prefix) {
  const originalUrl = request.originalUrl || request.url || ''
  const path = originalUrl.replace(new RegExp(`^${prefix}`), '')
  return path.startsWith('/') ? path : `/${path}`
}

export const compilerProxy = onRequest({
  region: 'europe-west1',
  timeoutSeconds: 120,
  memory: '512MiB',
  maxInstances: 2,
  cors: false,
}, async (request, response) => {
  try {
    const authorization = String(request.get('authorization') || '')
    const match = authorization.match(/^Bearer\s+(.+)$/i)
    if (!match) {
      response.status(401).send('Autenticación necesaria')
      return
    }
    const token = await getAuth().verifyIdToken(match[1])
    if (token.role !== 'teacher') {
      response.status(403).send('Acceso reservado al profesorado')
      return
    }
  } catch {
    response.status(401).send('Sesión no válida')
    return
  }
  const path = proxyPath(request, '/compiler-api')
  const allowedMethod = ['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)
  if (!allowedMethod) {
    response.setHeader('Allow', 'GET, POST, PUT, DELETE')
    response.status(405).send('Método no permitido')
    return
  }
  if (!path.startsWith('/v1/')) {
    response.status(404).send('Ruta no encontrada')
    return
  }

  try {
    const headers = {}
    for (const name of ['accept', 'content-type']) {
      const value = request.get(name)
      if (value) headers[name] = value
    }
    const hasBody = !['GET', 'HEAD'].includes(request.method)
    const body = hasBody
      ? (request.rawBody?.length ? request.rawBody : Buffer.from(JSON.stringify(request.body ?? {})))
      : undefined
    const upstream = await fetch(`${compilerOrigin}${path}`, {
      method: request.method,
      headers,
      body,
      signal: AbortSignal.timeout(115_000),
    })
    await relayResponse(upstream, response)
  } catch (error) {
    console.error('Compiler proxy failed', { path, error })
    response.status(error?.name === 'TimeoutError' ? 504 : 502).json({
      status: 'error',
      message: error?.name === 'TimeoutError'
        ? 'El compilador LaTeX ha tardado demasiado en responder.'
        : 'No se ha podido contactar con el compilador LaTeX.',
    })
  }
})

function compilationTarget(exercise, variationIndex = null) {
  if (variationIndex === null) return exercise
  return Array.isArray(exercise.variaciones) ? exercise.variaciones[variationIndex] : null
}

function compilationAssets(exercise = {}, target = exercise) {
  const files = Array.isArray(target.archivos) ? target.archivos : (Array.isArray(exercise.archivos) ? exercise.archivos : [])
  return Object.fromEntries(files
    .filter((file) => file?.compilerName && file?.url)
    .map((file) => [file.compilerName, { url: file.url }]))
}

function compilationContext(preambleName, assets) {
  const assetSignature = Object.entries(assets).sort(([left], [right]) => left.localeCompare(right))
  return JSON.stringify({ preambleName, assets: assetSignature })
}

async function compileExerciseArtifact(artifact, preambleName, assets) {
  const upstream = await fetch(`${compilerOrigin}/v1/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: artifact.compilerCode || codeForCompiler(artifact.code, artifact.profile),
      preamble_name: preambleName,
      assets,
    }),
    signal: AbortSignal.timeout(115_000),
  })
  if (!upstream.ok) {
    const responseText = await upstream.text()
    let details = {}
    try {
      details = JSON.parse(responseText)
    } catch {
      // Algunos errores de infraestructura llegan como texto plano o HTML.
    }
    const compilerDetails = details.log || details.message || responseText.trim()
      || `El compilador ha respondido con HTTP ${upstream.status}.`
    throw new Error(`Vista ${artifact.key}:\n${compilerDetails}`)
  }

  const pdfBuffer = Buffer.from(await upstream.arrayBuffer())
  const pageMetrics = pdfFirstPageMetrics(pdfBuffer)
  const bucket = adminStorage.bucket()
  const file = bucket.file(artifact.storagePath)
  const downloadToken = randomUUID()
  await file.save(pdfBuffer, {
    resumable: false,
    contentType: 'application/pdf',
    metadata: {
      cacheControl: 'private, max-age=31536000, immutable',
      metadata: {
        firebaseStorageDownloadTokens: downloadToken,
        sourceHash: artifact.sourceHash,
        ...(pageMetrics ? {
          pageWidth: String(pageMetrics.width),
          pageHeight: String(pageMetrics.height),
          pageAspectRatio: String(pageMetrics.aspectRatio),
        } : {}),
      },
    },
  })
  return {
    storagePath: artifact.storagePath,
    downloadUrl: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(artifact.storagePath)}?alt=media&token=${downloadToken}`,
    sourceHash: artifact.sourceHash,
    revision: artifact.revision,
    updatedAt: new Date().toISOString(),
    ...(pageMetrics || {}),
  }
}

function pdfFirstPageMetrics(buffer) {
  const source = buffer.toString('latin1')
  const boxes = [...source.matchAll(/\/(?:CropBox|MediaBox)\s*\[\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s+(-?(?:\d+(?:\.\d*)?|\.\d+))\s+(-?(?:\d+(?:\.\d*)?|\.\d+))\s+(-?(?:\d+(?:\.\d*)?|\.\d+))\s*\]/g)]
  for (const box of boxes) {
    const [, left, bottom, right, top] = box.map(Number)
    const width = Math.abs(right - left)
    const height = Math.abs(top - bottom)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue
    return {
      width: Math.round(width * 1000) / 1000,
      height: Math.round(height * 1000) / 1000,
      aspectRatio: Math.round((width / height) * 1_000_000) / 1_000_000,
    }
  }
  return null
}

function applyArtifactReferences(target, references) {
  const updated = structuredClone(target)
  if (!updated.pdf || typeof updated.pdf !== 'object') updated.pdf = { statement: null, solved: null }

  for (const [key, reference] of references) {
    if (key === 'pdf.statement') updated.pdf.statement = reference
    else if (key === 'pdf.solved') updated.pdf.solved = reference
    else if (key === 'statement.pdf' && updated.statement) updated.statement.pdf = reference
    else if (key === 'workedSolution.pdf' && updated.workedSolution) updated.workedSolution.pdf = reference
    else {
      const match = key.match(/^parts\.([^.]+)\.(statement|workedSolution)\.pdf$/)
      if (!match) continue
      const part = updated.parts?.find((candidate) => candidate.id === match[1])
      if (part?.[match[2]]) part[match[2]].pdf = reference
    }
  }

  if (!updated.workedSolution?.latex?.trim()) {
    if (updated.workedSolution) updated.workedSolution.pdf = null
  }
  for (const part of updated.parts || []) {
    if (!part.workedSolution?.latex?.trim() && part.workedSolution) part.workedSolution.pdf = null
  }
  const hasSolutions = Boolean(updated.workedSolution?.latex?.trim()
    || (updated.parts || []).some((part) => part.workedSolution?.latex?.trim()))
  if (!hasSolutions) updated.pdf.solved = null
  return updated
}

async function deleteStoragePaths(paths) {
  const bucket = adminStorage.bucket()
  await Promise.all([...new Set(paths)].map(async (storagePath) => {
    if (!storagePath) return
    try {
      await bucket.file(storagePath).delete({ ignoreNotFound: true })
    } catch (error) {
      console.warn('Exercise PDF cleanup failed', { storagePath, error })
    }
  }))
}

export const saveExerciseThumbnail = onCall({
  region: 'europe-west1',
  timeoutSeconds: 30,
  memory: '256MiB',
  invoker: 'public',
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)
  const exerciseId = String(request.data?.exerciseId || '').trim()
  const sourceUrl = String(request.data?.sourceUrl || '').trim()
  const encodedImage = String(request.data?.imageBase64 || '')
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(exerciseId) || !sourceUrl || !encodedImage) {
    throw new HttpsError('invalid-argument', 'Faltan datos de la miniatura del ejercicio.')
  }

  const image = Buffer.from(encodedImage, 'base64')
  if (!image.length || image.length > 500_000) {
    throw new HttpsError('invalid-argument', 'La miniatura supera el tamaño permitido.')
  }

  const exerciseReference = adminDb.collection('ejercicios').doc(exerciseId)
  const snapshot = await exerciseReference.get()
  if (!snapshot.exists) throw new HttpsError('not-found', 'El ejercicio no existe.')
  const exercise = snapshot.data() || {}
  const currentSourceUrl = exercise.pdf?.statement?.downloadUrl
    || exercise.pdf?.statement?.url
    || exercise.pdf?.enunciado
    || ''
  if (currentSourceUrl !== sourceUrl) {
    throw new HttpsError('failed-precondition', 'El PDF cambió antes de guardar la miniatura.')
  }

  const storagePath = `ejercicios/${exerciseId}/miniaturas/enunciado_${Date.now()}_${randomUUID()}.webp`
  const downloadToken = randomUUID()
  const bucket = adminStorage.bucket()
  await bucket.file(storagePath).save(image, {
    resumable: false,
    contentType: 'image/webp',
    metadata: {
      cacheControl: 'public,max-age=31536000,immutable',
      metadata: { firebaseStorageDownloadTokens: downloadToken },
    },
  })

  const thumbnail = {
    url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(storagePath)}?alt=media&token=${downloadToken}`,
    storagePath,
    sourceUrl,
    width: Math.max(0, Number(request.data?.width) || 0),
    height: Math.max(0, Number(request.data?.height) || 0),
    aspectRatio: Math.max(0, Number(request.data?.aspectRatio) || 0),
    createdAt: new Date().toISOString(),
  }
  const previousPath = exercise.preview?.enunciado?.storagePath
  await exerciseReference.update({ 'preview.enunciado': thumbnail })
  if (previousPath && previousPath !== storagePath) await deleteStoragePaths([previousPath])
  return thumbnail
})

export const queueExerciseCompilation = onCall({
  region: 'europe-west1',
  timeoutSeconds: 30,
  invoker: 'public',
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)
  const exerciseId = String(request.data?.exerciseId || '').trim()
  const rawVariationIndex = request.data?.variationIndex
  const variationIndex = Number.isInteger(rawVariationIndex) && rawVariationIndex >= 0 ? rawVariationIndex : null
  const mode = request.data?.mode === 'full' ? 'full' : 'selective'
  const preambleName = String(request.data?.preambleName || 'ejercicio.tex').trim()
  if (!exerciseId) throw new HttpsError('invalid-argument', 'Falta el identificador del ejercicio.')

  const exerciseReference = adminDb.collection('ejercicios').doc(exerciseId)
  const snapshot = await exerciseReference.get()
  if (!snapshot.exists) throw new HttpsError('not-found', 'El ejercicio no existe.')
  const exercise = snapshot.data()
  const target = compilationTarget(exercise, variationIndex)
  if (!target || Number(target.schemaVersion || exercise.schemaVersion) < 3) {
    throw new HttpsError('failed-precondition', 'El ejercicio todavía no utiliza el modelo estructurado.')
  }

  const revision = Number(target.revision) || 1
  const jobReference = adminDb.collection('compileJobs').doc()
  const now = new Date().toISOString()
  await jobReference.set({
    exerciseId,
    variationIndex,
    revision,
    mode,
    preambleName,
    status: 'queued',
    attempts: 0,
    requestedAt: now,
    startedAt: null,
    completedAt: null,
    error: null,
  })

  if (variationIndex === null) {
    await exerciseReference.update({
      'compilation.requestedRevision': revision,
      'compilation.status': 'queued',
      'compilation.requestedAt': now,
      'compilation.error': null,
    })
  } else {
    const variations = [...(exercise.variaciones || [])]
    variations[variationIndex] = {
      ...target,
      compilation: {
        ...(target.compilation || {}),
        requestedRevision: revision,
        status: 'queued',
        requestedAt: now,
        error: null,
      },
    }
    await exerciseReference.update({ variaciones: variations })
  }
  return { jobId: jobReference.id, revision, status: 'queued' }
})

export const processExerciseCompilation = onDocumentCreated({
  document: 'compileJobs/{jobId}',
  region: 'europe-west1',
  timeoutSeconds: 540,
  memory: '1GiB',
  maxInstances: 2,
  retry: false,
}, async (event) => {
  const jobReference = event.data?.ref
  const job = event.data?.data()
  if (!jobReference || !job || job.status !== 'queued') return
  const exerciseReference = adminDb.collection('ejercicios').doc(job.exerciseId)
  const startedAt = new Date().toISOString()
  const uploadedPaths = []
  await jobReference.update({ status: 'compiling', attempts: Number(job.attempts) + 1, startedAt })

  try {
    const exerciseSnapshot = await exerciseReference.get()
    if (!exerciseSnapshot.exists) throw new Error('El ejercicio ya no existe.')
    const exercise = exerciseSnapshot.data()
    const target = compilationTarget(exercise, job.variationIndex)
    if (!target || Number(target.revision) !== Number(job.revision)) {
      await jobReference.update({ status: 'obsolete', completedAt: new Date().toISOString() })
      return
    }

    if (job.variationIndex === null) {
      await exerciseReference.update({ 'compilation.status': 'compiling' })
    }

    const assets = compilationAssets(exercise, target)
    const context = compilationContext(job.preambleName, assets)
    const artifacts = compilationArtifacts(target, job.exerciseId, job.revision, event.params.jobId).map((artifact) => {
      const compilerCode = codeForCompiler(artifact.code, artifact.profile)
      return {
        ...artifact,
        compilerCode,
        revision: job.revision,
        sourceHash: sourceHash(compilerCode, context),
      }
    })
    const pendingArtifacts = job.mode === 'full'
      ? artifacts
      : artifacts.filter((artifact) => (
        !artifact.current?.storagePath || artifact.current.sourceHash !== artifact.sourceHash
      ))

    const references = new Map()
    for (const artifact of pendingArtifacts) {
      const reference = await compileExerciseArtifact(artifact, job.preambleName, assets)
      references.set(artifact.key, reference)
      uploadedPaths.push(reference.storagePath)
    }

    let pathsToDelete = []
    const published = await adminDb.runTransaction(async (transaction) => {
      const latestSnapshot = await transaction.get(exerciseReference)
      if (!latestSnapshot.exists) return false
      const latest = latestSnapshot.data()
      const latestTarget = compilationTarget(latest, job.variationIndex)
      if (!latestTarget || Number(latestTarget.revision) !== Number(job.revision)) return false
      const updatedTarget = applyArtifactReferences(latestTarget, references)
      const updatedExercise = job.variationIndex === null
        ? updatedTarget
        : { ...latest, variaciones: (latest.variaciones || []).map((variation, index) => index === job.variationIndex ? updatedTarget : variation) }
      const nextPaths = exercisePdfStoragePaths(updatedExercise)
      pathsToDelete = [
        ...(latestTarget.pendingStorageCleanup || []),
        ...[...pdfStoragePaths(latestTarget)].filter((path) => !nextPaths.has(path)),
      ].filter((path) => !nextPaths.has(path))
      updatedTarget.pendingStorageCleanup = []
      const completedAt = new Date().toISOString()
      if (job.variationIndex === null) {
        transaction.update(exerciseReference, {
          ...updatedTarget,
          compilation: {
            ...(latest.compilation || {}),
            requestedRevision: job.revision,
            readyRevision: job.revision,
            status: 'ready',
            completedAt,
            error: null,
          },
        })
      } else {
        const variations = [...(latest.variaciones || [])]
        variations[job.variationIndex] = {
          ...updatedTarget,
          compilation: {
            ...(updatedTarget.compilation || {}),
            requestedRevision: job.revision,
            readyRevision: job.revision,
            status: 'ready',
            completedAt,
            error: null,
          },
        }
        transaction.update(exerciseReference, { variaciones: variations })
      }
      transaction.update(jobReference, { status: 'ready', completedAt, error: null })
      return true
    })
    if (!published) {
      await deleteStoragePaths(uploadedPaths)
      await jobReference.update({ status: 'obsolete', completedAt: new Date().toISOString() })
      return
    }
    await deleteStoragePaths(pathsToDelete)
  } catch (error) {
    const message = error?.message || 'No se ha podido compilar el ejercicio.'
    console.error('Background exercise compilation failed', { jobId: event.params.jobId, error })
    await deleteStoragePaths(uploadedPaths)
    const completedAt = new Date().toISOString()
    await jobReference.update({ status: 'error', completedAt, error: message })
    if (job.variationIndex === null) {
      const snapshot = await exerciseReference.get()
      if (snapshot.exists && Number(snapshot.data()?.revision) === Number(job.revision)) {
        await exerciseReference.update({
          'compilation.status': 'error',
          'compilation.completedAt': completedAt,
          'compilation.error': message,
        })
      }
    } else {
      const snapshot = await exerciseReference.get()
      if (snapshot.exists) {
        const latest = snapshot.data()
        const variations = [...(latest.variaciones || [])]
        const target = variations[job.variationIndex]
        if (target && Number(target.revision) === Number(job.revision)) {
          variations[job.variationIndex] = {
            ...target,
            compilation: {
              ...(target.compilation || {}),
              status: 'error',
              completedAt,
              error: message,
            },
          }
          await exerciseReference.update({ variaciones: variations })
        }
      }
    }
  }
})

const aiModels = Object.freeze({
  'openai/gpt-5-mini': { reasoningEffort: 'minimal', label: 'GPT-5 Mini' },
  'google/gemini-3-flash-preview': { reasoningEffort: 'minimal', label: 'Gemini 3 Flash' },
  'google/gemini-3.7-flash': { reasoningEffort: 'low', label: 'Gemini 3.7 Flash' },
  'google/gemini-3.8-flash': { reasoningEffort: 'low', label: 'Gemini 3.8 Flash' },
  'openai/gpt-5.6-luna': { reasoningEffort: 'minimal', label: 'GPT-5.6 Luna' },
  'openai/gpt-5.6-terra': { reasoningEffort: 'minimal', label: 'GPT-5.6 Terra' },
  'openai/gpt-5.6-sol': { reasoningEffort: 'minimal', label: 'GPT-5.6 Sol' },
  'openai/gpt-6-astra': { reasoningEffort: 'minimal', label: 'GPT-6 Astra' },
  'anthropic/claude-fable-5.1': { reasoningEffort: 'minimal', label: 'Claude Fable 5.1' },
  'anthropic/claude-sonnet-5.5': { reasoningEffort: 'minimal', label: 'Claude Sonnet 5.5' },
  'moonshotai/kimi-k3': { reasoningEffort: 'minimal', label: 'Kimi K3' },
})

async function resolveAiModel(request, requestedModel) {
  const model = String(requestedModel || 'google/gemini-3-flash-preview').trim().slice(0, 180)
  const teacher = await adminDb.doc(`teachers/${request.auth.uid}`).get()
  const configuredModels = teacher.data()?.perfil?.modelos
  if (Array.isArray(configuredModels)) {
    const configured = configuredModels.find((item) => String(item?.openRouterId || '').trim() === model)
    if (!configured) throw new HttpsError('invalid-argument', 'El modelo de IA seleccionado no está configurado en tu perfil.')
    return {
      id: model,
      label: String(configured.nombre || model).trim().slice(0, 160) || model,
      description: String(configured.descripcion || '').trim().slice(0, 500),
      reasoningEffort: 'minimal',
    }
  }
  const legacy = aiModels[model]
  if (!legacy) throw new HttpsError('invalid-argument', 'El modelo de IA seleccionado no está permitido.')
  return { id: model, ...legacy }
}

const variationResponseFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'exercise_variation',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        enunciado: { type: 'string', minLength: 1, maxLength: 60_000 },
      },
      required: ['enunciado'],
      additionalProperties: false,
    },
  },
}

const solutionResponseFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'solved_exercise',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        enunciado: { type: 'string', minLength: 1, maxLength: 60_000 },
      },
      required: ['enunciado'],
      additionalProperties: false,
    },
  },
}

const exerciseAnalysisResponseFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'exercise_variation_strategy',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        core: { type: 'string' },
        skills: { type: 'array', items: { type: 'string' } },
        difficulty: { type: 'string' },
        solutionOutline: { type: 'string' },
        transformationPlan: { type: 'string' },
        invariants: { type: 'array', items: { type: 'string' } },
      },
      required: ['core', 'skills', 'difficulty', 'solutionOutline', 'transformationPlan', 'invariants'],
      additionalProperties: false,
    },
  },
}

const rubricAlignmentResponseFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'rubric_curriculum_alignment',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        criterionIds: {
          type: 'array',
          items: { type: 'string' },
          uniqueItems: true,
        },
        criterionEvidence: {
          type: 'array',
          items: {
            type: 'object',
            properties: { criterionId: { type: 'string' }, strength: { type: 'string', enum: ['weak', 'medium', 'strong'] } },
            required: ['criterionId', 'strength'],
            additionalProperties: false,
          },
        },
        descriptorEvidence: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              descriptorId: { type: 'string' },
              strength: { type: 'string', enum: ['weak', 'medium', 'strong'] },
            },
            required: ['descriptorId', 'strength'],
            additionalProperties: false,
          },
        },
      },
      required: ['criterionIds', 'criterionEvidence', 'descriptorEvidence'],
      additionalProperties: false,
    },
  },
}

const exerciseGradingResponseFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'exercise_grading_breakdown',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        segments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              segmentId: { type: 'string' },
              gradingCriteria: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    description: { type: 'string' },
                    points: { type: 'number', minimum: 0 },
                  },
                  required: ['description', 'points'],
                  additionalProperties: false,
                },
              },
            },
            required: ['segmentId', 'gradingCriteria'],
            additionalProperties: false,
          },
        },
      },
      required: ['segments'],
      additionalProperties: false,
    },
  },
}

const documentAchievementSchema = {
  type: 'object',
  properties: {
    description: { type: 'string' },
    points: { type: 'number', minimum: 0 },
    criterionIds: { type: 'array', items: { type: 'string' }, uniqueItems: true },
    descriptorEvidence: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          descriptorId: { type: 'string' },
          strength: { type: 'string', enum: ['weak', 'medium', 'strong'] },
        },
        required: ['descriptorId', 'strength'],
        additionalProperties: false,
      },
    },
  },
  required: ['description', 'points', 'criterionIds', 'descriptorEvidence'],
  additionalProperties: false,
}

const documentGeneratedPartSchema = {
  type: 'object',
  properties: {
    statement: { type: 'string' },
    answer: { type: 'string' },
    workedSolution: { type: 'string' },
    points: { type: 'number', minimum: 0 },
    durationMinutes: { type: 'number', minimum: 0 },
    contentIds: { type: 'array', items: { type: 'string' }, uniqueItems: true },
    achievements: { type: 'array', items: documentAchievementSchema },
  },
  required: ['statement', 'answer', 'workedSolution', 'points', 'durationMinutes', 'contentIds', 'achievements'],
  additionalProperties: false,
}

const documentContentResponseFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'neope_document_content',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        beforeExercisesLatex: { type: 'string' },
        generatedExercises: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              statement: { type: 'string' },
              answer: { type: 'string' },
              workedSolution: { type: 'string' },
              points: { type: 'number', minimum: 0 },
              durationMinutes: { type: 'number', minimum: 0 },
              sourcePage: { type: 'integer', minimum: 1 },
              partsEnvironment: { type: 'string', enum: ['none', 'apartados', 'apartadosc'] },
              parts: { type: 'array', items: documentGeneratedPartSchema },
              info: { type: 'string' },
              competencial: { type: 'boolean' },
              contentIds: { type: 'array', items: { type: 'string' }, uniqueItems: true },
              achievements: { type: 'array', items: documentAchievementSchema },
            },
            required: ['statement', 'answer', 'workedSolution', 'points', 'durationMinutes', 'sourcePage', 'partsEnvironment', 'parts', 'info', 'competencial', 'contentIds', 'achievements'],
            additionalProperties: false,
          },
        },
        alignments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sourceBlockId: { type: 'string' },
              segmentIndex: { type: 'integer', minimum: -1 },
              contentIds: { type: 'array', items: { type: 'string' }, uniqueItems: true },
              achievements: { type: 'array', items: documentAchievementSchema },
            },
            required: ['sourceBlockId', 'segmentIndex', 'contentIds', 'achievements'],
            additionalProperties: false,
          },
        },
        afterExercisesLatex: { type: 'string' },
        inferredCourse: { type: 'string' },
        inferredSubjectId: { type: 'string' },
      },
      required: ['beforeExercisesLatex', 'generatedExercises', 'alignments', 'afterExercisesLatex', 'inferredCourse', 'inferredSubjectId'],
      additionalProperties: false,
    },
  },
}

const analysisSystemPrompt = String.raw`Analiza un ejercicio de Matemáticas de Secundaria o Bachillerato diseñado por un profesor. No redactes una variación ni LaTeX: extrae una estrategia de diseño para crear después una variante pedagógicamente sustancial.

Identifica la estructura matemática esencial, las destrezas evaluadas, la dificultad, el esquema de solución y los elementos que deben preservarse. Propón un plan de transformación que cambie de manera estructural el objeto, la restricción, la magnitud, la representación o la pregunta, sin reducir la dificultad ni convertirlo en un simple cambio de datos. El nuevo ejercicio deberá poder resolverse con un esquema de razonamiento comparable, pero no ser clónico del original.

Si recibes un MARCO CURRICULAR OBLIGATORIO, úsalo como límite estricto al analizar la dificultad, los prerrequisitos y el plan de transformación. Sé breve: utiliza frases cortas, entre dos y cuatro elementos por lista y no más de 200 palabras en total.`

const systemPrompt = String.raw`Eres un profesor de Matemáticas de Secundaria y Bachillerato que redacta ejercicios rigurosos en LaTeX.

Escribe el código en líneas físicas reales y legibles: separa los apartados, entornos, figuras y pasos de cálculo con sangría coherente. No escribas la secuencia literal \n para saltar de línea: utiliza saltos de línea reales. No añadas líneas en blanco dentro de aligned ni modifiques comandos LaTeX existentes.
${latexMathRowSpacingInstruction}

Genera UNA variación pedagógicamente sustancial del ejercicio recibido. Debe evaluar los mismos conceptos y destrezas, conservar dificultad y extensión comparables, pero cambiar de manera razonable los datos, el enfoque, la representación o lo que se pide. No te limites a sustituir números.

Si el usuario incluye un MARCO CURRICULAR OBLIGATORIO, respétalo estrictamente: el nuevo ejercicio no puede requerir conocimientos o métodos de cursos posteriores, aunque pudieran simplificar la resolución.

Contrato obligatorio de salida:
- Devuelve exclusivamente el ejercicio LaTeX completo como formato de intercambio con Neope: sin Markdown, sin explicaciones, sin preámbulo y sin \begin{document} ni \end{document}. Neope descompondrá después el resultado en enunciado general, apartados, respuestas, resoluciones e información; no devuelvas JSON, rutas de Storage ni referencias a PDF.
- Conserva la estructura indicada en el contrato que acompaña al ejercicio: \ej, \ap, \info, el entorno de apartados y los demás comandos estructurales presentes. No los conviertas en texto ordinario. Si el contrato fija el contenido de \info, respétalo literalmente.
- Los comandos \M{...}, \P{...}, \p{...}, \T{...} y \t{...} son proyecciones de campos estructurados gestionados por Neope: consérvalos literalmente, en la misma posición y con el mismo valor; no recalcules, redistribuyas ni inventes puntuaciones o tiempos. Conserva también literalmente cada comentario de identidad «% neope:part id=...» y no intercambies esos identificadores entre apartados.
- Ignora por completo los comandos heredados \sol y \lsol: no los copies, no los generes y no añadas \soluciones. Las soluciones solo se conservan si aparecen explícitamente dentro de \begin{solucion} ... \end{solucion}.
- Antes de responder, comprueba mentalmente que todas las variables están definidas, los datos son compatibles y cada apartado tiene respuesta. No modifiques metadatos estructurados para corregir o cuadrar puntuaciones.
- En cualquier solución de geometría vectorial que conserves o generes, no hagas álgebra con puntos: usa vectores posición respecto de un origen, por ejemplo \Vec{OB}=\Vec{OA}+\Vec{AB}, y no B=A+\Vec{AB}.
- Si el ejercicio pide razonar a partir de una gráfica o figura, trata la gráfica como la única fuente de información: no uses ni menciones la expresión analítica, parámetros, coordenadas de control o comandos internos de TikZ/pgfplots, salvo que estén mostrados explícitamente al alumno. Toda afirmación de la solución debe poder inferirse visualmente de la gráfica proporcionada.
- Conserva todas las barras invertidas, equilibra llaves y entornos, y usa & únicamente dentro de pmatrix, matrizp, matrix, array, aligned, align o tabular.
- Si hay un entorno solucion, reescribe una solución completa y correcta para los nuevos datos; si no lo hay, no inventes soluciones.
- Conserva exactamente el entorno de apartados del original, incluido \begin{apartadosc}...\end{apartadosc}. La aplicación generará una copia temporal en una sola columna únicamente al compilar la versión resuelta; no hagas esa sustitución en el código devuelto.
- Las reglas de diseño de 8 cm se aplican SOLO dentro de \begin{solucion}...\end{solucion}; no alteres el enunciado para adaptarte a ellas. En cada solución deja una línea en blanco antes de \begin{solucion}, usa matrizp, detp y sistemap en lugar de matrices estándar, compón las cadenas largas con aligned solo cuando lo necesiten y no pongas dos matrices compactas en una misma fila de aligned. Si la solución incluye una figura, sigue las mismas reglas de composición con TikZ. No uses nunca \begin{center} ni \end{center} dentro de una solución: para centrar un tikzpicture usa \noindent\hfill antes y \hfill\mbox{}\par después. Todo símbolo o comando matemático debe estar dentro de $...$ o de $$...$$; en particular, no escribas \text, \mathrm, \frac, \sqrt, ^, _ ni variables matemáticas en texto normal. Comprueba que cada $ tiene su pareja antes de responder. En problemas de geometría o modelización espacial que describan una construcción, transformación o relación entre figuras, el TikZ explicativo es obligatorio.
- Evita copiar literalmente el enunciado original y las variaciones anteriores.`

const conceptVariationSystemPrompt = String.raw`Eres profesor de Matemáticas de Secundaria y Bachillerato. Diseña un ejercicio nuevo, riguroso y creativo que evalúe los conceptos seleccionados y sea apropiado para el curso y asignatura indicados. El ejercicio original sirve como referencia de nivel, puntuación y contenidos; no copies su enunciado ni necesitas conservar su número de apartados o su estructura. Evita contenidos de niveles posteriores y comprueba las hipótesis, la coherencia y las soluciones.

Escribe LaTeX legible con líneas reales y sangría para apartados, entornos y cálculos; nunca uses la secuencia literal \n como salto. No insertes líneas en blanco dentro de aligned.
${latexMathRowSpacingInstruction}

Devuelve un único ejercicio Neope en LaTeX: un comando \ej con puntuación total positiva \M{...}; si tiene apartados, usa un entorno apartados o apartadosc y un comando \ap con \p{...} positivo por apartado. La suma de las puntuaciones debe coincidir con \M. Incluye la solución completa de cada apartado en su propio entorno solucion, o una solución al final si no hay apartados. Deja una línea en blanco antes de cada \begin{solucion}; usa aligned solo dentro de matemáticas y sin líneas en blanco en su interior. No generes identificadores % neope:part: Neope los asignará. Coloca \info al final con el valor solicitado. No añadas preámbulo, documento ni criterios de calificación al LaTeX; estos se generan por separado. No uses \sol ni \lsol. Usa matemática entre $...$ o $$...$$, entornos y llaves equilibrados y respeta la guía del profesor y las opciones de imagen.`

const solutionSystemPrompt = String.raw`Eres un profesor de Matemáticas de Secundaria y Bachillerato. Incorpora al ejercicio recibido una solución completa, rigurosa y pedagógica.

Escribe las soluciones con líneas físicas reales y sangría legible para entornos y cálculos. Nunca escribas la secuencia literal \n para saltar de línea. Conserva exactamente el enunciado y evita líneas en blanco dentro de aligned.
${latexMathRowSpacingInstruction}

Si el usuario incluye un MARCO CURRICULAR OBLIGATORIO, ajusta vocabulario, profundidad y método de resolución a ese curso. No uses técnicas de cursos posteriores cuando exista un procedimiento correcto propio del nivel indicado.

Contrato obligatorio de salida:
- Devuelve exclusivamente el EJERCICIO COMPLETO como formato de intercambio LaTeX con Neope: sin Markdown, sin explicaciones externas, sin preámbulo y sin \begin{document} ni \end{document}. Neope descompondrá después el resultado en campos estructurados; no devuelvas JSON, rutas de Storage ni referencias a PDF.
- Conserva literalmente el enunciado y su estructura. Los comandos \M{...}, \P{...}, \p{...}, \T{...} y \t{...} son proyecciones de campos gestionados por Neope: no cambies sus valores ni su posición. Conserva también literalmente cada comentario «% neope:part id=...». Añade solamente las soluciones y coloca \info al final según la regla indicada por el usuario.
- Si una afirmación del enunciado es falsa, faltan hipótesis o la función no está definida en algún punto necesario, demuéstralo y explícalo dentro de la solución. No inventes ni modifiques datos, funciones, intervalos o preguntas para hacer que el apartado sea cierto. No apliques teoremas sin comprobar sus hipótesis.
- Ignora por completo \sol, \lsol y \soluciones: no los copies ni los generes.
- Si el ejercicio tiene apartados (\ap), añade exactamente un entorno \begin{solucion} ... \end{solucion} completo después del contenido de CADA apartado y antes del siguiente \ap o del cierre del entorno de apartados original. Si no hay \ap, añade un único entorno \begin{solucion} ... \end{solucion} al final del ejercicio, antes de \info.
- Conserva exactamente \begin{apartadosc}...\end{apartadosc} si aparece en el enunciado. La aplicación sustituirá esos delimitadores solo en la copia temporal destinada a compilar el PDF resuelto; el código fuente devuelto debe mantener el entorno original.
- Aunque haya muchos apartados o cada uno incluya un dibujo TikZ largo, no agrupes las soluciones al final ni omitas ninguna: cuenta los comandos \ap del enunciado y coloca exactamente una solución inmediatamente después de cada uno.
- Deja siempre una línea en blanco real entre el final del enunciado o apartado y cada \begin{solucion}. Es decir, debe haber dos saltos de línea antes de iniciar ese entorno; no basta con una nueva línea sangrada.
- Resuelve todos los apartados con cálculos, justificaciones y resultados correctos. No dejes marcadores pendientes ni afirmaciones sin justificar.
- En geometría vectorial, no hagas álgebra con puntos: nunca escribas B=A+\Vec{AB}. Formula las relaciones con vectores posición respecto de un origen, por ejemplo \Vec{OB}=\Vec{OA}+\Vec{AB}, y distingue con precisión puntos, vectores y coordenadas.
- Cuando el enunciado pida razonar sobre una gráfica o figura, la solución debe usar exclusivamente la información visible para el alumno: no deduzcas ni emplees la fórmula analítica, parámetros, puntos de control o comandos internos de TikZ/pgfplots que aparezcan en el código fuente. Justifica límites, continuidad, crecimiento, valores o tangencias solo a partir de lo que se lee en la gráfica.
- Usa únicamente LaTeX compilable, con llaves y entornos equilibrados. No uses \[ ... \]; para matemáticas destacadas usa siempre $$ ... $$. Todo comando o símbolo matemático (incluidos \text, \mathrm, \frac, \sqrt, ^ y _) debe estar dentro de $...$ o $$...$$; revisa que cada signo $ quede emparejado, también en las etiquetas de TikZ.
- Para matrices, determinantes y sistemas usa SIEMPRE los entornos compactos que ya define la plantilla: \begin{matrizp} ... \end{matrizp}, \begin{detp} ... \end{detp} y \begin{sistemap} ... \end{sistemap}. No uses pmatrix, bmatrix, matrix, vmatrix, Vmatrix, cases ni array para ellos. Para un vector de dos componentes usa \c{a}{b}.
- Actúa también como un diseñador editorial: la columna útil mide 8 cm y debes anticipar la anchura REAL compuesta, no aplicar reglas mecánicas según el número de signos. Antes de responder, revisa visualmente cada bloque matemático y asegúrate de que ninguna fila puede exceder esos 8 cm.
- Usa aligned solo cuando mejore la composición. Divide una cadena de igualdades o implicaciones en filas cuando no quepa con comodidad; entonces mantén una transformación legible por fila, por ejemplo A&=B=\\ &=C=\\ &=D=E, o A&\implies B\implies\\ \implies{}&C\implies D. No dejes nunca líneas en blanco dentro de aligned: cada línea física debe contener una fila matemática o el separador \\. No fragmentes una cadena simbólica corta que sí cabe, como C^6&=C^3\cdot C^3=I.
- No pongas dos matrices, determinantes o sistemas compactos en una misma fila de aligned: incluso compactos, dos 3×3 se salen de la columna. En esos casos usa nombres intermedios y una composición vertical, por ejemplo C^2&=C\cdot C\\ &=\begin{matrizp}...\end{matrizp}. Una fila puede contener como máximo una matriz compacta.
- Cuando un dibujo, esquema geométrico, gráfica, diagrama de árbol o representación visual ayude de forma relevante a justificar o entender la solución, inclúyelo con TikZ. En problemas de geometría o modelización espacial que describan una construcción, transformación o relación entre figuras, es OBLIGATORIO incluir un TikZ explicativo antes de plantear las ecuaciones. Por ejemplo, para una cartulina que se pliega en un cilindro, dibuja de forma compacta el rectángulo y/o el cilindro resultante, etiqueta qué lado es la altura h y qué lado se convierte en la circunferencia 2\pi r. El dibujo debe ser matemáticamente correcto, sobrio y compacto, caber en la columna útil de 8 cm y aportar información: no uses TikZ como mero adorno ni repitas una figura ya suficiente en el enunciado. Importante: no uses \begin{center}, \end{center}, figure ni otros entornos flotantes. Para centrar un dibujo utiliza exactamente \noindent\hfill antes de \begin{tikzpicture} y \hfill\mbox{}\par después de \end{tikzpicture}.
- Usa & únicamente dentro de un entorno de alineación o matriz.`

const alignedEnvironments = new Set([
  'align', 'align*', 'aligned', 'array', 'bmatrix', 'matrix', 'matriz', 'matrizp', 'detp', 'sistemap',
  'pmatrix', 'smallmatrix', 'tabular', 'tabular*', 'vmatrix', 'Vmatrix',
])

function countMatches(text, pattern) {
  return [...text.matchAll(pattern)].length
}

function choiceContent(choice) {
  const rawContent = choice?.message?.content
  return typeof rawContent === 'string'
    ? rawContent
    : Array.isArray(rawContent)
      ? rawContent.map((part) => typeof part === 'string' ? part : part?.text || '').join('')
      : choice?.message?.parsed && typeof choice.message.parsed === 'object'
        ? JSON.stringify(choice.message.parsed)
        : rawContent && typeof rawContent === 'object'
          ? JSON.stringify(rawContent)
          : ''
}

// MiMo 2.6 puede devolver la salida como texto aunque el proveedor acepte la
// interfaz compatible con OpenAI. Mantener el identificador en un único sitio
// permite usar JSON mode cuando está disponible y, a la vez, aceptar una
// respuesta LaTeX directa sin convertirla en un falso «resultado vacío».
function isMiMo26Model(model = '') {
  return /^xiaomi\/mimo-v2\.6-(?:flash|pro|pro-ultraspeed)$/i.test(String(model).trim())
}

function responseFormatForModel(model, schema) {
  return isMiMo26Model(model) ? { type: 'json_object' } : schema
}

function structuredText(content, key = 'enunciado') {
  const value = String(content || '').trim()
  if (!value) return ''
  try {
    const parsed = JSON.parse(value)
    if (typeof parsed === 'string') return parsed.trim()
    if (parsed && typeof parsed[key] === 'string') return parsed[key].trim()
  } catch {
    // Algunos proveedores de MiMo ignoran JSON mode y devuelven directamente
    // el LaTeX solicitado. En ese caso el texto ya es la respuesta útil.
  }
  return value
}

function jsonModeInstruction(model, key = 'enunciado') {
  if (!isMiMo26Model(model)) return ''
  return `\n\nFORMATO DE TRANSPORTE OBLIGATORIO: responde únicamente con un objeto JSON válido, sin Markdown ni texto fuera del JSON, con una sola propiedad «${key}» cuyo valor sea el contenido solicitado.`
}

const transientOpenRouterStatuses = new Set([408, 409, 425, 429, 500, 502, 503, 504])

function openRouterErrorText(payload, status) {
  const message = String(payload?.error?.message || '').trim()
  if (message && !/^provider returned error\.?$/i.test(message)) return message.slice(0, 600)
  if (status === 429) return 'El proveedor está limitando temporalmente las solicitudes.'
  if ([502, 503, 504].includes(status)) return 'El proveedor del modelo no está disponible temporalmente.'
  return message || `OpenRouter ha respondido con HTTP ${status}.`
}

function isTransientOpenRouterError(status, payload) {
  if (transientOpenRouterStatuses.has(status)) return true
  return /provider returned error|deadline|timed?\s*out|temporar|overload|rate.?limit|unavailable/i
    .test(String(payload?.error?.message || ''))
}

async function waitForRetry(milliseconds) {
  await new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function requestOpenRouterWithRetry({ body, model, modelLabel = model, deadlineAt, maximumAttempts = 3 }) {
  let lastFailure = null
  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    const remainingMs = deadlineAt - Date.now()
    if (remainingMs < 5_000) break
    let response
    try {
      response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterApiKey.value()}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://neope.web.app',
          'X-Title': 'Neope',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(remainingMs),
      })
    } catch (error) {
      if (error?.name === 'TimeoutError') throw error
      lastFailure = {
        status: null,
        message: 'Se ha interrumpido temporalmente la conexión con OpenRouter.',
        provider: null,
        requestId: null,
      }
      console.warn('OpenRouter network request failed', { model, attempt, error: error?.message || error })
      if (attempt === maximumAttempts) break
      const delayMs = attempt === 1 ? 1_500 : 4_000
      if (deadlineAt - Date.now() <= delayMs + 5_000) break
      await waitForRetry(delayMs)
      continue
    }
    const payload = await response.json().catch(() => ({}))
    if (response.ok) return { payload, attempt }

    const transient = isTransientOpenRouterError(response.status, payload)
    lastFailure = {
      status: response.status,
      message: openRouterErrorText(payload, response.status),
      provider: payload?.error?.metadata?.provider_name || payload?.provider || null,
      requestId: response.headers.get('x-request-id') || null,
    }
    console.warn('OpenRouter request rejected', {
      model,
      attempt,
      transient,
      ...lastFailure,
    })
    if (!transient || attempt === maximumAttempts) break
    const delayMs = attempt === 1 ? 1_500 : 4_000
    if (deadlineAt - Date.now() <= delayMs + 5_000) break
    await waitForRetry(delayMs)
  }

  throw new HttpsError(
    'unavailable',
    `Fallo temporal de ${modelLabel || model} en OpenRouter tras varios intentos. ${lastFailure?.message || 'Vuelve a intentarlo dentro de unos instantes.'}`,
    {
      provider: lastFailure?.provider,
      status: lastFailure?.status,
      requestId: lastFailure?.requestId,
    },
  )
}

function stripLegacySolutionCommands(text) {
  const commandPattern = /\\(?:sol|lsol)\s*\{/g
  let result = ''
  let cursor = 0

  for (const match of text.matchAll(commandPattern)) {
    const openingBrace = match.index + match[0].lastIndexOf('{')
    let depth = 1
    let end = openingBrace + 1
    for (; end < text.length && depth > 0; end += 1) {
      if (text[end] === '{') depth += 1
      if (text[end] === '}') depth -= 1
    }
    if (depth !== 0) break
    result += text.slice(cursor, match.index)
    cursor = end
  }

  return `${result}${text.slice(cursor)}`.replace(/\n{3,}/g, '\n\n').trim()
}

function removeBlankLinesInsideAligned(text) {
  return text.replace(/\\begin\s*\{aligned\}([\s\S]*?)\\end\s*\{aligned\}/g, (match, body) => (
    `\\begin{aligned}${body.replace(/\r?\n[ \t]*(?:\r?\n[ \t]*)+/g, '\n')}\\end{aligned}`
  ))
}

function compactAlignedChains(text) {
  return removeBlankLinesInsideAligned(text).replace(/\\begin\s*\{aligned\}([\s\S]*?)\\end\s*\{aligned\}/g, (match, body) => {
    const normalizedBody = body.replace(/\r?\n[ \t]*(?:\r?\n[ \t]*)+/g, '\n')
    const rows = splitAlignedRows(normalizedBody).flatMap((row) => {
      const equalityCount = countMatches(row, /=/g)
      const equalityMatch = equalityCount > 2 && row.length > 72 && row.match(/^([\s\S]*?&\s*=\s*)([\s\S]*)$/)
      if (equalityMatch) {
        const terms = equalityMatch[2].split('=').map((term) => term.trim()).filter(Boolean)
        if (terms.length >= 3) {
          const formatted = [`${equalityMatch[1]}${terms[0]}=`]
          for (let index = 1; index < terms.length - 2; index += 1) formatted.push(`&=${terms[index]}=`)
          formatted.push(`&=${terms.at(-2)}=${terms.at(-1)}`)
          return formatted
        }
      }

      const implicationCount = countMatches(row, /\\implies\b/g)
      const implicationMatch = implicationCount > 2 && row.length > 72 && row.match(/^([\s\S]*?&\s*\\implies\s*)([\s\S]*)$/)
      if (implicationMatch) {
        const terms = implicationMatch[2].split(/\\implies\b/).map((term) => term.trim()).filter(Boolean)
        if (terms.length >= 3) {
          const formatted = [`${implicationMatch[1]}${terms[0]} \\implies`]
          for (let index = 1; index < terms.length - 2; index += 1) formatted.push(`\\implies{}&${terms[index]} \\implies`)
          formatted.push(`\\implies{}&${terms.at(-2)} \\implies ${terms.at(-1)}`)
          return formatted
        }
      }

      return [row]
    })
    return `\\begin{aligned}${rows.join('\\\\\n')}\\end{aligned}`
  })
}

function infoContent(text) {
  const match = text.match(/\\info\s*\{([^{}]*)\}/)
  return match?.[1]?.trim() || ''
}

function scoreMetadata(text) {
  return [...String(text || '').matchAll(/\\(M|P|p|T|t)\s*\{([^{}]*)\}/g)]
    .map((match) => `${match[1]}:${match[2].trim()}`)
}

function partMarkerIds(text) {
  return [...String(text || '').matchAll(/^[ \t]*%[ \t]*neope:part[ \t]+id=([A-Za-z0-9_-]+)/gm)]
    .map((match) => match[1])
}

function validateLatexVariation(original, variation, expectedInfo = '') {
  const issues = []
  const requiredPatterns = [
    ['\\ej', /\\ej\b/g],
    ['\\M', /\\M\s*\{/g],
    ['\\T', /\\T\s*\{/g],
    ['\\ap', /\\ap\b/g],
    ['\\p', /\\p\s*\{/g],
    ['\\t', /\\t\s*\{/g],
    ['\\info', /\\info\s*\{/g],
    ['apartados', /\\begin\s*\{apartados\}/g],
    ['apartadosc', /\\begin\s*\{apartadosc\}/g],
    ['solucion', /\\begin\s*\{solucion\}/g],
  ]

  for (const [label, pattern] of requiredPatterns) {
    const originalCount = countMatches(original, pattern)
    if (!originalCount) continue
    const variationCount = countMatches(variation, pattern)
    if (variationCount !== originalCount) {
      issues.push(`Debe conservar ${originalCount} aparición(es) de ${label}; contiene ${variationCount}.`)
    }
  }

  const originalScores = scoreMetadata(original)
  const generatedScores = scoreMetadata(variation)
  if (originalScores.join('|') !== generatedScores.join('|')) {
    issues.push('Debe conservar literalmente y en el mismo orden los valores de puntuación y tiempo gestionados por Neope.')
  }

  const originalPartIds = partMarkerIds(original)
  const generatedPartIds = partMarkerIds(variation)
  if (originalPartIds.join('|') !== generatedPartIds.join('|')) {
    issues.push('Debe conservar literalmente los identificadores % neope:part de cada apartado.')
  }

  if (expectedInfo && countMatches(original, /\\info\s*\{/g) && !variation.includes(`\\info{${expectedInfo}}`)) {
    issues.push(`El contenido de \\info debe ser exactamente "${expectedInfo}".`)
  }

  const originalSolutionEnvironments = [...original.matchAll(/\\begin\s*\{solucion\}([\s\S]*?)\\end\s*\{solucion\}/g)]
  if (originalSolutionEnvironments.length) {
    const generatedSolutionEnvironments = [...variation.matchAll(/\\begin\s*\{solucion\}([\s\S]*?)\\end\s*\{solucion\}/g)]
    if (generatedSolutionEnvironments.some((match) => !match[1].trim())) {
      issues.push('Los entornos solucion no pueden estar vacíos.')
    }
  }

  const environmentStack = []
  const tokenPattern = /\\(begin|end)\s*\{([^}]+)\}/g
  for (const match of variation.matchAll(tokenPattern)) {
    if (match[1] === 'begin') {
      environmentStack.push(match[2])
    } else if (match[1] === 'end') {
      const openEnvironment = environmentStack.pop()
      if (openEnvironment !== match[2]) {
        issues.push(`Entornos desordenados: se cierra ${match[2]} pero estaba abierto ${openEnvironment || 'ninguno'}.`)
        break
      }
    }
  }
  if (environmentStack.length) issues.push(`Falta cerrar el entorno ${environmentStack.at(-1)}.`)

  let braceDepth = 0
  for (let index = 0; index < variation.length; index += 1) {
    const character = variation[index]
    if (character !== '{' && character !== '}') continue
    let slashCount = 0
    for (let cursor = index - 1; cursor >= 0 && variation[cursor] === '\\'; cursor -= 1) slashCount += 1
    if (slashCount % 2) continue
    braceDepth += character === '{' ? 1 : -1
    if (braceDepth < 0) break
  }
  if (braceDepth !== 0) issues.push('Las llaves no están equilibradas.')

  return [...new Set(issues)]
}

function validateSolvedExercise(original, solvedExercise, expectedInfo) {
  const issues = [
    ...validateExerciseSolutionSource(original, solvedExercise),
    ...validateLatexVariation(original, solvedExercise, expectedInfo),
  ]
  const partCount = countMatches(original, /\\ap\b/g)
  const solutionCount = countMatches(solvedExercise, /\\begin\s*\{solucion\}/g)

  if (partCount ? solutionCount !== partCount : solutionCount !== 1) {
    issues.push(partCount
      ? `Debe haber una solución por apartado (${partCount}); hay ${solutionCount}.`
      : `El ejercicio debe contener un único entorno solucion; hay ${solutionCount}.`)
  }
  if (countMatches(solvedExercise, /\\info\s*\{/g) !== 1) {
    issues.push('El ejercicio resuelto debe contener una única orden \\info.')
  }
  if (partCount) {
    const solvedParts = [...solvedExercise.matchAll(/\\ap\b([\s\S]*?)(?=\\ap\b|\\end\s*\{apartadosc?\})/g)]
    if (solvedParts.length !== partCount || solvedParts.some((part) => !/\\begin\s*\{solucion\}[\s\S]*?\\end\s*\{solucion\}/.test(part[1]))) {
      issues.push('Cada apartado debe contener su propio entorno solucion antes del siguiente apartado.')
    }
  }
  if (hasLegacyDisplayMathDelimiters(solvedExercise)) {
    issues.push('Usa $$ ... $$ en lugar de \\[ ... \\].')
  }
  const generatedSolutions = [...solvedExercise.matchAll(/\\begin\s*\{solucion\}([\s\S]*?)\\end\s*\{solucion\}/g)]
  const missingSolutionSpacing = [...solvedExercise.matchAll(/\\begin\s*\{solucion\}/g)].some((solution) => (
    !/\n[ \t]*\n[ \t]*$/.test(solvedExercise.slice(0, solution.index))
  ))
  if (missingSolutionSpacing) {
    issues.push('Debe haber una línea en blanco antes de cada entorno solucion.')
  }
  const standardMatrix = /\\begin\s*\{(?:pmatrix|bmatrix|matrix|vmatrix|Vmatrix|cases)\}/.test(generatedSolutions.map((solution) => solution[1]).join('\n'))
  if (standardMatrix) {
    issues.push('Las soluciones deben usar matrizp, detp o sistemap en lugar de matrices estándar.')
  }
  const overloadedMatrixRow = generatedSolutions.some((solution) => (
    [...solution[1].matchAll(/\\begin\s*\{aligned\}([\s\S]*?)\\end\s*\{aligned\}/g)].some((aligned) => (
      splitAlignedRows(aligned[1]).some((row) => countMatches(row, /\\begin\s*\{(?:matrizp|detp|sistemap)\}/g) > 1)
    ))
  ))
  if (overloadedMatrixRow) {
    issues.push('Una fila de aligned no puede contener dos matrices o determinantes compactos.')
  }
  if (!hasTrailingInfoCommand(solvedExercise, expectedInfo)) {
    issues.push('\\info debe ser el último comando del ejercicio.')
  }

  return [...new Set(issues)]
}

function validateSolutionLayout(fragment) {
  const issues = []
  const generatedSolutions = [...fragment.matchAll(/\\begin\s*\{solucion\}([\s\S]*?)\\end\s*\{solucion\}/g)]
  if (!generatedSolutions.length) return issues

  const missingSolutionSpacing = [...fragment.matchAll(/\\begin\s*\{solucion\}/g)].some((solution) => (
    !/\n[ \t]*\n[ \t]*$/.test(fragment.slice(0, solution.index))
  ))
  if (missingSolutionSpacing) issues.push('Debe haber una línea en blanco antes de cada entorno solucion.')

  const standardMatrix = /\\begin\s*\{(?:pmatrix|bmatrix|matrix|vmatrix|Vmatrix|cases)\}/.test(generatedSolutions.map((solution) => solution[1]).join('\n'))
  if (standardMatrix) issues.push('Las soluciones deben usar matrizp, detp o sistemap en lugar de matrices estándar.')

  const centerEnvironment = /\\(?:begin|end)\s*\{center\}/.test(generatedSolutions.map((solution) => solution[1]).join('\n'))
  if (centerEnvironment) issues.push('No se puede usar el entorno center dentro de una solución.')

  const overloadedMatrixRow = generatedSolutions.some((solution) => (
    [...solution[1].matchAll(/\\begin\s*\{aligned\}([\s\S]*?)\\end\s*\{aligned\}/g)].some((aligned) => (
      splitAlignedRows(aligned[1]).some((row) => countMatches(row, /\\begin\s*\{(?:matrizp|detp|sistemap)\}/g) > 1)
    ))
  ))
  if (overloadedMatrixRow) issues.push('Una fila de aligned no puede contener dos matrices o determinantes compactos.')

  const unescapedDollars = (fragment.replace(/\\\$/g, '').match(/\$/g) || []).length
  if (unescapedDollars % 2 !== 0) issues.push('Todos los delimitadores $ de modo matemático deben estar emparejados.')

  return issues
}

export const generateExerciseVariation = onCall({
  region: 'europe-west1',
  timeoutSeconds: 120,
  memory: '512MiB',
  secrets: [openRouterApiKey],
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)
  const startedAt = Date.now()
  const enunciado = typeof request.data?.enunciado === 'string' ? request.data.enunciado.trim() : ''
  const tags = Array.isArray(request.data?.tags) ? request.data.tags.filter((tag) => typeof tag === 'string').slice(0, 40) : []
  const variaciones = Array.isArray(request.data?.variaciones)
    ? request.data.variaciones.filter((variation) => typeof variation === 'string').slice(-8).map(stripLegacySolutionCommands)
    : []
  const model = typeof request.data?.model === 'string' ? request.data.model : 'google/gemini-3-flash-preview'
  const variationMode = exerciseVariationMode(request.data?.variationMode)
  const conceptMode = variationMode === 'concepts'
  const experimental = conceptMode || request.data?.experimental === true
  const instructions = cleanGenerationInstructions(request.data?.instructions)
  const curriculumContext = curriculumPromptContext(request.data?.curriculum)
  const styleContext = await teacherSolutionStyleContext(request)

  if (!enunciado || enunciado.length > 60_000) {
    throw new HttpsError('invalid-argument', 'El enunciado es obligatorio y no puede superar 60.000 caracteres.')
  }
  if (conceptMode && (!request.data?.curriculum?.subjectId || !Array.isArray(request.data?.curriculum?.conceptPaths) || !request.data.curriculum.conceptPaths.some((path) => Array.isArray(path) && path.some((item) => typeof item === 'string' && item.trim())))) {
    throw new HttpsError('invalid-argument', 'Asigna una asignatura y al menos un concepto antes de crear una variante por contenidos.')
  }
  const modelConfig = await resolveAiModel(request, model)
  const exerciseForGeneration = normalizeDisplayMathDelimiters(stripLegacySolutionCommands(enunciado))
  const visual = await prepareVisualVariation(request.data || {}, model, openRouterApiKey.value())
  const modelLabel = modelConfig.label

  try {
    console.info('OpenRouter variation request started', {
      model,
      inputCharacters: exerciseForGeneration.length,
      previousVariations: variaciones.length,
      curriculumSubjectId: request.data?.curriculum?.subjectId || null,
    })
    const solutionEnvironmentCount = countMatches(exerciseForGeneration, /\\begin\s*\{solucion\}/g)
    const solutionRequirement = conceptMode ? 'REQUISITO DE SOLUCIONES: incluye una resolución completa y rigurosa para cada apartado del ejercicio nuevo.' : solutionEnvironmentCount
      ? `REQUISITO DE SOLUCIONES: conserva y recalcula ${solutionEnvironmentCount} entorno(s) solucion. Ninguna solución puede estar vacía.`
      : 'REQUISITO DE SOLUCIONES: el original no contiene soluciones; no añadas ninguna.'
    const expectedInfo = experimental ? `Variación experimental -- ${modelLabel}` : `Generado por ${modelLabel}`
    const infoRequirement = experimental
      ? `REGLA DE \\info: añade exactamente \\info{${expectedInfo}} como último comando del ejercicio.`
      : countMatches(exerciseForGeneration, /\\info\s*\{/g)
      ? `REGLA DE \\info: escribe exactamente \\info{${expectedInfo}}.`
      : 'REGLA DE \\info: no añadas este comando si el original no lo contiene.'
    const structureSummary = [
      ['\\ej', /\\ej\b/g],
      ['\\M', /\\M\s*\{/g],
      ['\\T', /\\T\s*\{/g],
      ['\\ap', /\\ap\b/g],
      ['\\p', /\\p\s*\{/g],
      ['\\t', /\\t\s*\{/g],
      ['\\info', /\\info\s*\{/g],
      ['apartados', /\\begin\s*\{apartados\}/g],
      ['apartadosc', /\\begin\s*\{apartadosc\}/g],
    ].map(([name, pattern]) => `${name}: ${countMatches(exerciseForGeneration, pattern)}`).join(', ')
    const gradingReference = Array.isArray(request.data?.gradingReference)
      ? request.data.gradingReference.slice(0, 24).map((segment) => ({ label: String(segment?.label || '').slice(0, 100), criteria: (Array.isArray(segment?.criteria) ? segment.criteria : []).slice(0, 30).map((criterion) => ({ description: String(criterion?.description || '').slice(0, 1200), points: Number(criterion?.points) || 0 })) }))
      : []
    let experimentalStrategy = ''
    if (experimental) {
      console.info('OpenRouter experimental variation analysis started', { model })
      const analysisResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterApiKey.value()}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://neope.web.app',
          'X-Title': 'Neope',
        },
        body: JSON.stringify({
          model,
          reasoning: { effort: modelConfig.reasoningEffort, exclude: true },
          messages: [
            { role: 'system', content: analysisSystemPrompt },
            { role: 'user', content: visualMessageContent([curriculumContext, instructions && `INDICACIONES DEL PROFESOR PARA LA NUEVA VARIANTE: ${instructions}`, 'EJERCICIO BASE:', exerciseForGeneration].filter(Boolean).join('\n\n'), visual?.files || []) },
          ],
          response_format: exerciseAnalysisResponseFormat,
          provider: { require_parameters: true, data_collection: 'deny' },
          max_tokens: 3_000,
        }),
        signal: AbortSignal.timeout(Math.max(1, 40_000 - (Date.now() - startedAt))),
      })
      const analysisPayload = await analysisResponse.json().catch(() => ({}))
      const analysisContent = analysisResponse.ok ? choiceContent(analysisPayload.choices?.[0]) : ''
      if (!analysisResponse.ok) throw new HttpsError('unavailable', openRouterErrorText(analysisPayload, analysisResponse.status))
      const analysisResult = variationStrategyFromAnalysis(analysisContent)
      experimentalStrategy = analysisResult.strategy
      if (analysisResult.usedFallback) console.warn('OpenRouter experimental analysis incomplete; requesting internal analysis during generation', { model, finishReason: analysisPayload.choices?.[0]?.finish_reason || null, outputCharacters: analysisContent.length, completionTokens: analysisPayload.usage?.completion_tokens || 0 })
    }
    const originalRequest = [
      curriculumContext,
      styleContext,
      instructions && `INDICACIONES DEL PROFESOR PARA LA NUEVA VARIANTE (respétalas siempre que sean compatibles con las reglas matemáticas y técnicas):\n${instructions}`,
      `ETIQUETAS: ${tags.length ? tags.join(', ') : 'sin etiquetas'}`,
      conceptMode ? 'Crea libremente la estructura del ejercicio a partir de los contenidos seleccionados; no copies identificadores de apartados del original.' : `CONTRATO DE ESTRUCTURA: ${structureSummary}. Conserva exactamente esas cantidades cuando sean mayores que cero.`,
      conceptMode && `CURSO Y CONTENIDOS SELECCIONADOS: ${JSON.stringify({ course: request.data.curriculum.course || '', subjectId: request.data.curriculum.subjectId, conceptPaths: request.data.curriculum.conceptPaths.slice(0, 50) })}`,
      gradingReference.length && `CRITERIOS DEL ORIGINAL (${conceptMode ? 'úsalos como referencia de las habilidades y del tipo de evaluación; adapta el desglose al nuevo ejercicio' : 'mantén las mismas habilidades evaluadas y puntuaciones, adaptando las referencias al nuevo enunciado'}):\n${JSON.stringify(gradingReference)}`,
      solutionRequirement,
      infoRequirement,
      experimentalStrategy,
      visual?.instruction,
      'EJERCICIO ORIGINAL:',
      exerciseForGeneration,
      variaciones.length ? `VARIACIONES YA EXISTENTES (no repetir):\n${variaciones.join('\n\n---\n\n')}` : '',
    ].filter(Boolean).join('\n\n')
    let variation = null
    let validationIssues = []

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const repairRequest = attempt === 2
        ? String.raw`CORRIGE EL SIGUIENTE BORRADOR. No simplifiques ni elimines comandos LaTeX.

PROBLEMAS DETECTADOS:
${validationIssues.join('\n')}

BORRADOR INVÁLIDO:
${variation?.enunciado || ''}`
        : ''
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterApiKey.value()}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://neope.web.app',
          'X-Title': 'Neope',
        },
        body: JSON.stringify({
          model,
          reasoning: { effort: modelConfig.reasoningEffort, exclude: true },
          messages: [
            { role: 'system', content: `${conceptMode ? conceptVariationSystemPrompt : variationMode === 'original' ? systemPrompt.replace('Genera UNA variación pedagógicamente sustancial del ejercicio recibido. Debe evaluar los mismos conceptos y destrezas, conservar dificultad y extensión comparables, pero cambiar de manera razonable los datos, el enfoque, la representación o lo que se pide. No te limites a sustituir números.', 'Genera UNA variante fiel al ejercicio original. Conserva su estructura, conceptos, destrezas, dificultad y criterios de evaluación; cambia los datos y adapta los cálculos sin alterar lo que se evalúa.') : systemPrompt}${visual ? '\n\nUsa una envoltura JSON de transporte con enunciado e imagePlan. El campo enunciado contiene exclusivamente el ejercicio LaTeX.' : ''}` },
            { role: 'user', content: visualMessageContent([originalRequest, repairRequest].filter(Boolean).join('\n\n'), visual?.files || []) },
          ],
          response_format: visual ? visualVariationFormat : variationResponseFormat,
          provider: {
            require_parameters: true,
            data_collection: 'deny',
          },
          max_tokens: 6_000,
        }),
        signal: AbortSignal.timeout(Math.max(1, 105_000 - (Date.now() - startedAt))),
      })

      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        console.error('OpenRouter variation request rejected', {
          model,
          attempt,
          status: response.status,
          elapsedMs: Date.now() - startedAt,
          providerMessage: payload.error?.message,
        })
        throw new HttpsError('unavailable', payload.error?.message || `OpenRouter ha respondido con HTTP ${response.status}.`)
      }

      const choice = payload.choices?.[0]
      const rawContent = choice?.message?.content
      const content = typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((part) => typeof part === 'string' ? part : part?.text || '').join('')
          : ''
      try { variation = content ? JSON.parse(content) : null }
      catch {
        const truncated = choice?.finish_reason === 'length'
        console.warn('OpenRouter variation returned invalid JSON', { model, attempt, finishReason: choice?.finish_reason || null, outputCharacters: content.length })
        if (attempt < 2 && Date.now() - startedAt < 90_000) {
          validationIssues = [truncated ? 'La respuesta anterior se cortó: devuelve JSON completo y conciso.' : 'La respuesta anterior no era JSON válido: devuelve el objeto completo con el LaTeX correctamente escapado.']
          variation = null
          continue
        }
        throw new HttpsError('internal', truncated ? 'El modelo ha cortado la respuesta antes de terminar. Prueba de nuevo o selecciona otro modelo.' : 'El modelo ha devuelto una respuesta con un formato no válido. Prueba de nuevo o selecciona otro modelo.')
      }
      if (!variation?.enunciado?.trim()) {
        console.error('OpenRouter variation response had no usable content', {
          model,
          attempt,
          elapsedMs: Date.now() - startedAt,
          finishReason: choice?.finish_reason,
          contentType: Array.isArray(rawContent) ? 'array' : typeof rawContent,
          reasoningTokens: payload.usage?.completion_tokens_details?.reasoning_tokens,
          completionTokens: payload.usage?.completion_tokens,
        })
        throw new HttpsError('internal', 'La IA terminó sin generar el ejercicio. Prueba de nuevo o selecciona otro modelo.')
      }

      variation.enunciado = splitOverloadedCompactRows(normalizeDisplayMathDelimiters(compactAlignedChains(stripLegacySolutionCommands(normalizeModelEscapedNewlines(variation.enunciado.trim())))))
      validationIssues = conceptMode
        ? [...validateLatexVariation(variation.enunciado, variation.enunciado, expectedInfo), ...validateConceptVariation(variation.enunciado)]
        : validateLatexVariation(exerciseForGeneration, variation.enunciado, expectedInfo)
      if (visual) {
        const references = graphicReferences(variation.enunciado)
        const generated = references.some((entry) => entry.name === 'neope_generated_1')
        if (generated !== Boolean(variation.imagePlan?.needed)) validationIssues.push('imagePlan.needed debe coincidir con el uso de neope_generated_1.')
        if (variation.imagePlan?.needed && !variation.imagePlan.prompt?.trim()) validationIssues.push('La imagen nueva necesita una especificación completa en imagePlan.prompt.')
        if (visual.output === 'tikz' && references.length) validationIssues.push('Dibuja las figuras directamente en TikZ; no uses imágenes externas.')
        if (visual.mode === 'required' && (visual.output === 'tikz' ? !tikzFigures(variation.enunciado).length : !generated)) validationIssues.push(visual.output === 'tikz' ? 'Debes incluir la figura TikZ nueva solicitada.' : 'Debes incluir la imagen externa nueva solicitada.')
        if (visual.mode === 'auto') {
          const statement = variation.enunciado.replace(/\\begin\s*\{solucion\}[\s\S]*?\\end\s*\{solucion\}/g, '')
          if (visual.hasTikz && !tikzFigures(statement).length && !/\\tikz\b/.test(statement)) validationIssues.push('El enunciado original usa TikZ; incluye una figura TikZ nueva en el enunciado de la variante.')
          if (visual.hasExternalImage && visual.output === 'raster' && !graphicReferences(statement).some((entry) => entry.name === 'neope_generated_1')) validationIssues.push('El enunciado original incluye una imagen externa; incluye una imagen nueva neope_generated_1 en el enunciado de la variante.')
          if (visual.hasExternalImage && visual.output === 'tikz' && !tikzFigures(statement).length && !/\\tikz\b/.test(statement)) validationIssues.push('El enunciado original incluye una imagen; incorpora una figura TikZ nueva en el enunciado de la variante.')
        }
        if (visual.mode === 'none' && references.length) validationIssues.push('No debes incluir imágenes externas en esta variante.')
        if (references.some((entry) => entry.name !== 'neope_generated_1')) validationIssues.push('Sustituye las imágenes del original por una figura TikZ nueva o neope_generated_1 para que los datos del dibujo correspondan a la variante; no inventes nombres de archivo.')
      }
      if (experimental && !variation.enunciado.includes(`\\info{${expectedInfo}}`)) {
        validationIssues.push(`La variación experimental debe terminar con \\info{${expectedInfo}}.`)
      }
      if (solutionEnvironmentCount || conceptMode) validationIssues.push(...validateSolutionLayout(variation.enunciado))
      validationIssues = [...new Set(validationIssues)]
      if (!validationIssues.length) break
      console.warn('OpenRouter variation failed LaTeX validation', {
        model,
        attempt,
        elapsedMs: Date.now() - startedAt,
        issues: validationIssues,
      })
    }

    if (validationIssues.length) {
      throw new HttpsError('internal', `La IA no ha conservado la estructura LaTeX: ${validationIssues[0]}`)
    }

    console.info('OpenRouter variation request completed', {
      model,
      elapsedMs: Date.now() - startedAt,
      outputCharacters: variation.enunciado.length,
    })

    return {
      enunciado: variation.enunciado.trim(),
      model,
      ...(visual ? { imagePlan: variation.imagePlan } : {}),
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (error?.name === 'TimeoutError') {
      console.error('OpenRouter variation request timed out', { model, elapsedMs: Date.now() - startedAt })
      throw new HttpsError('deadline-exceeded', 'La IA ha tardado demasiado en responder. Prueba de nuevo o selecciona otro modelo.')
    }
    console.error('OpenRouter variation generation failed', { model, elapsedMs: Date.now() - startedAt, error })
    throw new HttpsError('internal', 'No se ha podido generar la variación con IA.')
  }
})

export const generateExerciseSolution = onCall({
  region: 'europe-west1',
  timeoutSeconds: 120,
  memory: '512MiB',
  secrets: [openRouterApiKey],
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)
  const startedAt = Date.now()
  const enunciado = typeof request.data?.enunciado === 'string' ? request.data.enunciado.trim() : ''
  const model = typeof request.data?.model === 'string' ? request.data.model : 'google/gemini-3-flash-preview'
  const previousAttempt = typeof request.data?.previousAttempt === 'string' ? request.data.previousAttempt.trim().slice(0, 60_000) : ''
  const compileError = typeof request.data?.compileError === 'string' ? request.data.compileError.trim().slice(0, 2_000) : ''
  const curriculumContext = curriculumPromptContext(request.data?.curriculum)
  const styleContext = await teacherSolutionStyleContext(request)
  const solutionInstruction = solutionGenerationInstruction(request.data?.instructions)

  if (!enunciado || enunciado.length > 60_000) {
    throw new HttpsError('invalid-argument', 'El enunciado es obligatorio y no puede superar 60.000 caracteres.')
  }
  const modelConfig = await resolveAiModel(request, model)
  if (/\\begin\s*\{solucion\}/.test(enunciado)) {
    throw new HttpsError('failed-precondition', 'Esta variante ya tiene una solución.')
  }

  const exerciseForSolution = normalizeDisplayMathDelimiters(stripLegacySolutionCommands(enunciado))
  const expectedInfo = infoContent(exerciseForSolution) || `Generado por ${modelConfig.label}`
  try {
    console.info('OpenRouter solution request started', {
      model,
      inputCharacters: exerciseForSolution.length,
      curriculumSubjectId: request.data?.curriculum?.subjectId || null,
    })
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openRouterApiKey.value()}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://neope.web.app',
        'X-Title': 'Neope',
      },
      body: JSON.stringify({
        model,
        reasoning: { effort: modelConfig.reasoningEffort, exclude: true },
        messages: [
          { role: 'system', content: `${solutionSystemPrompt}${jsonModeInstruction(model)}` },
          {
            role: 'user',
            content: `${curriculumContext ? `${curriculumContext}\n\n` : ''}${styleContext ? `${styleContext}\n\n` : ''}${solutionInstruction ? `${solutionInstruction}\n\n` : ''}REGLA OBLIGATORIA PARA \\info: usa exactamente \\info{${expectedInfo}} y sitúalo como último comando del ejercicio.\n\nEJERCICIO A RESOLVER:\n\n${exerciseForSolution}${previousAttempt ? `\n\nINTENTO ANTERIOR NO COMPILABLE: corrige este intento, conservando el enunciado y su solución matemática, pero reescribiendo el LaTeX defectuoso. No expliques el error; devuelve solamente el ejercicio completo compilable.\nERROR DEL COMPILADOR:\n${compileError || 'Error de sintaxis LaTeX.'}\n\nINTENTO A REPARAR:\n${previousAttempt}` : ''}`,
          },
        ],
        response_format: responseFormatForModel(model, solutionResponseFormat),
        provider: {
          require_parameters: true,
          data_collection: 'deny',
        },
        max_tokens: 12_000,
      }),
      signal: AbortSignal.timeout(105_000),
    })

    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      console.error('OpenRouter solution request rejected', {
        model,
        status: response.status,
        elapsedMs: Date.now() - startedAt,
        providerMessage: payload.error?.message,
      })
      throw new HttpsError('unavailable', payload.error?.message || `OpenRouter ha respondido con HTTP ${response.status}.`)
    }

    const content = choiceContent(payload.choices?.[0])
    let solvedExercise = structuredText(content)
      ? splitOverloadedCompactRows(normalizeDisplayMathDelimiters(compactAlignedChains(stripLegacySolutionCommands(normalizeModelEscapedNewlines(structuredText(content))))))
      : ''
    if (!solvedExercise) {
      console.error('OpenRouter solution response had no usable content', {
        model,
        elapsedMs: Date.now() - startedAt,
        finishReason: payload.choices?.[0]?.finish_reason,
        contentType: Array.isArray(payload.choices?.[0]?.message?.content) ? 'array' : typeof payload.choices?.[0]?.message?.content,
        refusal: payload.choices?.[0]?.message?.refusal || null,
        reasoningTokens: payload.usage?.completion_tokens_details?.reasoning_tokens,
        completionTokens: payload.usage?.completion_tokens,
      })
      throw new HttpsError('internal', 'La IA terminó sin generar el ejercicio resuelto.')
    }
    let latexIssues = [...new Set([
      ...validateSolvedExercise(exerciseForSolution, solvedExercise, expectedInfo),
      ...validateSolutionLayout(solvedExercise),
    ])]
    const needsLayoutRepair = latexIssues.includes('Una fila de aligned no puede contener dos matrices o determinantes compactos.')
      || latexIssues.includes('No se puede usar el entorno center dentro de una solución.')
      || latexIssues.includes('Todos los delimitadores $ de modo matemático deben estar emparejados.')
      || latexIssues.some((issue) => issue.includes('Cada apartado debe contener su propio entorno solucion'))
      || latexIssues.some((issue) => issue.includes('Debe haber una solución por apartado'))
      || latexIssues.some((issue) => issue.includes('Debe conservar') && issue.includes('apartadosc'))
    if (needsLayoutRepair) {
      console.info('OpenRouter solution layout repair started', { model })
      const repairResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterApiKey.value()}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://neope.web.app',
          'X-Title': 'Neope',
        },
        body: JSON.stringify({
          model,
          reasoning: { effort: modelConfig.reasoningEffort, exclude: true },
          messages: [
            {
              role: 'system',
              content: `${String.raw`Eres el corrector final y maquetador profesional de ejercicios de Matemáticas. Devuelve el ejercicio LaTeX completo que recibes, preservando literalmente el enunciado, sus datos, dibujos, resultados y la orden final \info.

Corrige también la estructura obligatoria de las soluciones: cuenta los comandos \ap del enunciado y coloca exactamente un entorno \begin{solucion}...\end{solucion} después de cada apartado, antes del siguiente \ap o del cierre del entorno de apartados. No agrupes soluciones al final, no omitas apartados y no dejes un apartado sin solución. Conserva exactamente \begin{apartadosc}...\end{apartadosc} si aparece en el original; la aplicación hará una sustitución temporal solo al compilar el PDF resuelto. Conserva literalmente, en su posición y sin recalcular, todos los comandos \M{...}, \P{...}, \p{...}, \T{...}, \t{...} y comentarios «% neope:part id=...»: son metadatos estructurados gestionados por Neope.

Solo corrige la composición para una columna útil de 8 cm: dentro de aligned nunca pueden aparecer dos matrices, determinantes o sistemas en una misma fila; reescribe los productos largos mediante nombres intermedios y una sola matriz resultado por fila. Conserva los entornos compactos matrizp, detp y sistemap. Dentro de solucion no uses center, figure ni flotantes: si hay tikzpicture, céntralo con \noindent\hfill antes y \hfill\mbox{}\par después. Todo comando matemático debe estar dentro de $...$ o $$...$$ y cada $ debe estar emparejado, también dentro de TikZ. Devuelve solo LaTeX, sin Markdown.`}${jsonModeInstruction(model)}`,
            },
            { role: 'user', content: `RECOMPÓN ESTE EJERCICIO. Defectos detectados: ${latexIssues.join(' ')}

EJERCICIO ORIGINAL COMPLETO (fuente de verdad para recuperar cualquier apartado o dibujo que falte):
${exerciseForSolution}

Borrador generado que debes corregir:
${solvedExercise}` },
          ],
          response_format: responseFormatForModel(model, solutionResponseFormat),
          provider: { require_parameters: true, data_collection: 'deny' },
          max_tokens: 12_000,
        }),
        signal: AbortSignal.timeout(45_000),
      })
      const repairPayload = await repairResponse.json().catch(() => ({}))
      const repairContent = repairResponse.ok ? choiceContent(repairPayload.choices?.[0]) : ''
      const repairedExercise = structuredText(repairContent)
        ? splitOverloadedCompactRows(normalizeDisplayMathDelimiters(compactAlignedChains(stripLegacySolutionCommands(normalizeModelEscapedNewlines(structuredText(repairContent))))))
        : ''
      if (repairedExercise) {
        solvedExercise = repairedExercise
        latexIssues = [...new Set([
          ...validateSolvedExercise(exerciseForSolution, solvedExercise, expectedInfo),
          ...validateSolutionLayout(solvedExercise),
        ])]
      }
    }
    if (latexIssues.length) {
      throw new HttpsError('internal', `El ejercicio resuelto generado no cumple el formato: ${latexIssues[0]}`)
    }

    console.info('OpenRouter solution request completed', {
      model,
      elapsedMs: Date.now() - startedAt,
      outputCharacters: solvedExercise.length,
    })
    return { enunciado: solvedExercise, model }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (error?.name === 'TimeoutError') {
      console.error('OpenRouter solution request timed out', { model, elapsedMs: Date.now() - startedAt })
      throw new HttpsError('deadline-exceeded', 'La IA ha tardado demasiado en generar la solución.')
    }
    console.error('OpenRouter solution generation failed', { model, elapsedMs: Date.now() - startedAt, error })
    throw new HttpsError('internal', 'No se ha podido generar la solución con IA.')
  }
})

export const suggestRubricAlignment = onCall({
  region: 'europe-west1',
  timeoutSeconds: 120,
  memory: '512MiB',
  secrets: [openRouterApiKey],
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)

  const model = typeof request.data?.model === 'string' ? request.data.model : 'google/gemini-3-flash-preview'
  const modelConfig = await resolveAiModel(request, model)

  const text = (value, maximum = 4_000) => typeof value === 'string' ? value.trim().slice(0, maximum) : ''
  const criteria = (Array.isArray(request.data?.criteria) ? request.data.criteria : []).slice(0, 120).map((criterion) => ({
    id: text(criterion?.id, 120),
    code: text(criterion?.code, 80),
    competenceId: text(criterion?.competenceId, 120),
    description: text(criterion?.description, 2_500),
    descriptorIds: (Array.isArray(criterion?.descriptorIds) ? criterion.descriptorIds : []).slice(0, 30).map((id) => text(id, 120)),
  })).filter((criterion) => criterion.id && criterion.description)
  const competencies = (Array.isArray(request.data?.competencies) ? request.data.competencies : []).slice(0, 40).map((competency) => ({
    id: text(competency?.id, 120),
    code: text(competency?.code, 80),
    description: text(competency?.description || competency?.title, 3_000),
    descriptorIds: (Array.isArray(competency?.descriptorIds) ? competency.descriptorIds : []).slice(0, 30).map((id) => text(id, 120)),
  })).filter((competency) => competency.id)
  const descriptors = (Array.isArray(request.data?.descriptors) ? request.data.descriptors : []).slice(0, 100).map((descriptor) => ({
    id: text(descriptor?.id, 120),
    code: text(descriptor?.code, 80),
    keyCompetencyId: text(descriptor?.keyCompetencyId, 120),
    description: text(descriptor?.description, 2_500),
  })).filter((descriptor) => descriptor.id && descriptor.description)

  const categoryTitle = text(request.data?.categoryTitle, 500)
  const assessmentDefinition = text(request.data?.levelDescription, 8_000)
  if (!categoryTitle || !assessmentDefinition || !criteria.length) {
    throw new HttpsError('invalid-argument', 'La categoría, su definición de puntuación y el catálogo de criterios son obligatorios.')
  }

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openRouterApiKey.value()}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://neope.web.app',
        'X-Title': 'Neope',
      },
      body: JSON.stringify({
        model,
        reasoning: { effort: modelConfig.reasoningEffort, exclude: true },
        messages: [
          {
            role: 'system',
            content: 'Eres especialista en evaluación competencial LOMLOE. Vincula la categoría o logro exclusivamente con los identificadores del catálogo legal proporcionado. Selecciona solo los criterios que permite observar realmente. Para cada criterio seleccionado devuelve exactamente una entrada criterionEvidence con criterionId y fuerza weak, medium o strong según la calidad y directitud de la evidencia. Para cada descriptor operativo relacionado que produzca evidencia indica también su fuerza. No inventes identificadores, no selecciones por mera afinidad temática y devuelve solo el JSON solicitado.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              context: {
                course: text(request.data?.course, 80),
                subjectId: text(request.data?.subjectId, 120),
                subjectTitle: text(request.data?.subjectTitle, 200),
                rubricTitle: text(request.data?.rubricTitle, 500),
                categoryTitle,
                assessmentDefinition,
                score: request.data?.score || {},
              },
              competencies,
              evaluationCriteria: criteria,
              operationalDescriptors: descriptors,
            }),
          },
        ],
        response_format: rubricAlignmentResponseFormat,
        provider: { require_parameters: true, data_collection: 'deny' },
        max_tokens: 2_500,
      }),
      signal: AbortSignal.timeout(105_000),
    })

    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new HttpsError('unavailable', payload.error?.message || `OpenRouter ha respondido con HTTP ${response.status}.`)
    }
    const content = choiceContent(payload.choices?.[0])
    const suggestion = content ? JSON.parse(content) : null
    if (!suggestion) throw new HttpsError('internal', 'La IA no ha devuelto una vinculación curricular.')

    const allowedCriteria = new Set(criteria.map((criterion) => criterion.id))
    const allowedDescriptors = new Set(descriptors.map((descriptor) => descriptor.id))
    const criterionIds = [...new Set((suggestion.criterionIds || []).filter((id) => allowedCriteria.has(id)))]
    const criterionEvidence = (Array.isArray(suggestion.criterionEvidence) ? suggestion.criterionEvidence : [])
      .filter((item) => criterionIds.includes(item?.criterionId) && ['weak', 'medium', 'strong'].includes(item?.strength))
      .filter((item, index, items) => items.findIndex((candidate) => candidate.criterionId === item.criterionId) === index)
    const descriptorEvidence = (suggestion.descriptorEvidence || [])
      .filter((item) => allowedDescriptors.has(item?.descriptorId) && ['weak', 'medium', 'strong'].includes(item?.strength))
      .filter((item, index, items) => items.findIndex((candidate) => candidate.descriptorId === item.descriptorId) === index)

    return { criterionIds, criterionEvidence, descriptorEvidence, model }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (error?.name === 'TimeoutError') throw new HttpsError('deadline-exceeded', 'La IA ha tardado demasiado en proponer la vinculación curricular.')
    console.error('Rubric alignment suggestion failed', { model, error })
    throw new HttpsError('internal', 'No se ha podido generar la vinculación curricular con IA.')
  }
})

export const suggestExerciseGradingCriteria = onCall({
  region: 'europe-west1',
  timeoutSeconds: 120,
  memory: '512MiB',
  secrets: [openRouterApiKey],
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)

  const model = typeof request.data?.model === 'string' ? request.data.model : 'google/gemini-3-flash-preview'
  const modelConfig = await resolveAiModel(request, model)

  const cleanText = (value, maximum = 8_000) => typeof value === 'string' ? value.trim().slice(0, maximum) : ''
  const course = cleanText(request.data?.course, 80)
  const subjectId = cleanText(request.data?.subjectId, 120)
  const gradingContext = (Array.isArray(request.data?.gradingContext) ? request.data.gradingContext : []).slice(0, 24).map((segment) => ({ label: cleanText(segment?.label, 120), criteria: (Array.isArray(segment?.criteria) ? segment.criteria : []).slice(0, 30).map((criterion) => ({ description: cleanText(criterion?.description, 1200), points: Number(criterion?.points) || 0 })) }))

  if ((Array.isArray(request.data?.segments) ? request.data.segments : []).some((segment) => Array.isArray(segment?.referenceCriteria) && segment.referenceCriteria.length > 30)) {
    throw new HttpsError('invalid-argument', 'Un apartado no puede tener más de 30 criterios de referencia.')
  }

  const segments = (Array.isArray(request.data?.segments) ? request.data.segments : [])
    .slice(0, 24)
    .map((segment) => ({
      id: cleanText(segment?.id, 120),
      label: cleanText(segment?.label, 120),
      points: Math.max(0, Math.round((Number(segment?.points) || 0) * 100) / 100),
      statement: cleanText(segment?.statement, 18_000),
      answer: cleanText(segment?.answer, 5_000),
      workedSolution: cleanText(segment?.workedSolution, 20_000),
      contentIds: (Array.isArray(segment?.contentIds) ? segment.contentIds : []).slice(0, 80).map((id) => cleanText(id, 160)).filter(Boolean),
      referenceCriteria: (Array.isArray(segment?.referenceCriteria) ? segment.referenceCriteria : []).slice(0, 30).map((criterion) => ({ description: cleanText(criterion?.description, 1200), points: Math.round((Number(criterion?.points) || 0) * 100) / 100 })),
    }))
    .filter((segment) => segment.id && segment.statement && segment.points > 0)
  if (!segments.length) {
    throw new HttpsError('invalid-argument', 'No hay ningún segmento evaluable con enunciado y puntuación.')
  }
  if (segments.some((segment) => Math.abs(segment.points * 4 - Math.round(segment.points * 4)) > 1e-8)) throw new HttpsError('failed-precondition', 'La puntuación de cada apartado debe ser un múltiplo de 0,25 para generar sus criterios.')
  if (segments.some((segment) => segment.referenceCriteria.length && !validReferenceCriteria(segment.referenceCriteria, segment.points))) {
    throw new HttpsError('failed-precondition', 'Los criterios originales no suman la puntuación del apartado. Revísalos antes de usarlos como referencia.')
  }

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openRouterApiKey.value()}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://neope.web.app',
        'X-Title': 'Neope',
      },
      body: JSON.stringify({
        model,
        reasoning: { effort: modelConfig.reasoningEffort, exclude: true },
        messages: [
          {
            role: 'system',
          content: `Eres especialista en corrección analítica y diseño de ejercicios de Matemáticas. Descompón la puntuación de cada segmento en criterios de calificación observables, independientes y corregibles. No redactes niveles de desempeño, referencias legales ni criterios genéricos; describe exactamente qué debe demostrar el alumno en ese ejercicio. Usa el enunciado, la respuesta breve, la resolución, el curso y los contenidos como contexto, pero no premies dos veces la misma acción. Cuando un segmento incluya referenceCriteria, conserva exactamente su número y orden y adapta las descripciones a la variante sin cambiar la habilidad evaluada. Todas las puntuaciones de los criterios deben ser múltiplos positivos de 0,25 y sumar exactamente la puntuación del segmento. No generes más criterios que cuartos de punto disponibles. Si las puntuaciones de referencia no son múltiplos de 0,25 se ajustarán proporcionalmente.

${achievementGranularityInstructions(course)}

${criterionMathInstructions}

Antes de devolver la respuesta, revisa que ninguna descripción contenga varias acciones evaluables que deban tener puntuación independiente y que la suma de cada segmento sea exacta. Devuelve todos los segmentos solicitados y únicamente el JSON del esquema.`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              context: {
                course,
                subjectId,
              subjectTitle: cleanText(request.data?.subjectTitle, 200),
                curriculum: curriculumPromptContext(request.data?.curriculum),
                completeLatex: cleanText(request.data?.latex, 60_000),
                originalGradingCriteria: gradingContext,
              },
              segments,
            }),
          },
        ],
        response_format: exerciseGradingResponseFormat,
        provider: { require_parameters: true, data_collection: 'deny' },
        max_tokens: 8_000,
      }),
      signal: AbortSignal.timeout(105_000),
    })

    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new HttpsError('unavailable', payload.error?.message || `OpenRouter ha respondido con HTTP ${response.status}.`)
    }
    const content = choiceContent(payload.choices?.[0])
    const suggestion = content ? JSON.parse(content) : null
    if (!suggestion?.segments?.length) throw new HttpsError('internal', 'La IA no ha generado ningún logro evaluable.')

    const segmentById = new Map(segments.map((segment) => [segment.id, segment]))
    const normalizedSegments = []

    for (const generatedSegment of suggestion.segments) {
      const segment = segmentById.get(generatedSegment?.segmentId)
      if (!segment || normalizedSegments.some((item) => item.segmentId === segment.id)) continue
      let gradingCriteria = (Array.isArray(generatedSegment.gradingCriteria) ? generatedSegment.gradingCriteria : [])
        .slice(0, segment.referenceCriteria.length ? 30 : 10)
        .map((criterion) => {
          return {
            id: `criterion-${randomUUID()}`,
            description: normalizeGeneratedCriterionMath(cleanText(criterion?.description, 1_200)),
            points: Math.max(0, Number(criterion?.points) || 0),
            source: 'ai',
            model,
          }
        })
        .filter((criterion) => criterion.description)

      if (!gradingCriteria.length) continue
      if (segment.referenceCriteria.length) {
        const adapted = applyReferenceCriterionPoints(gradingCriteria, segment.referenceCriteria)
        if (!adapted) throw new HttpsError('failed-precondition', 'La IA no ha conservado todos los criterios originales. Vuelve a intentarlo o revísalos manualmente.')
        gradingCriteria = adapted
        normalizedSegments.push({ segmentId: segment.id, gradingCriteria })
        continue
      }
      gradingCriteria = allocateQuarterPoints(gradingCriteria, segment.points)
      if (!gradingCriteria) throw new HttpsError('failed-precondition', `La IA ha propuesto demasiados criterios para ${segment.label}; no puede darse al menos 0,25 puntos a cada uno. Vuelve a intentarlo.`)
      normalizedSegments.push({ segmentId: segment.id, gradingCriteria })
    }

    const missingSegments = segments.filter((segment) => !normalizedSegments.some((item) => item.segmentId === segment.id))
    if (missingSegments.length) {
      throw new HttpsError('internal', `La IA no ha desglosado ${missingSegments.map((segment) => segment.label).join(', ')}.`)
    }
    return { segments: normalizedSegments, model }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (error?.name === 'TimeoutError') throw new HttpsError('deadline-exceeded', 'La IA ha tardado demasiado en generar los criterios de calificación.')
    console.error('Exercise grading suggestion failed', { model, subjectId, error })
    throw new HttpsError('internal', 'No se han podido generar los criterios de calificación con IA.')
  }
})

function normalizeGeneratedAchievements(achievements, points, law, model, { preserveDescriptions = false } = {}) {
  const criterionById = new Map((law.criteria || []).map((item) => [item.id, item]))
  const competencyById = new Map((law.competencies || []).map((item) => [item.id, item]))
  const descriptorIds = new Set((law.descriptors || []).map((item) => item.id))
  let result = (Array.isArray(achievements) ? achievements : []).slice(0, 12).map((achievement) => {
    const criterionIds = [...new Set((achievement?.criterionIds || []).filter((id) => criterionById.has(id)))]
    const allowedDescriptors = new Set(criterionIds.flatMap((criterionId) => {
      const criterion = criterionById.get(criterionId)
      return [...(criterion?.descriptorIds || []), ...(competencyById.get(criterion?.competenceId)?.descriptorIds || [])]
    }))
    return {
      id: `achievement-${randomUUID()}`,
      description: preserveDescriptions ? String(achievement?.description || '').trim().slice(0, 1_200) : normalizeGeneratedCriterionMath(String(achievement?.description || '').trim().slice(0, 1_200)),
      points: Math.max(0, Number(achievement?.points) || 0),
      alignment: {
        criterionIds,
        descriptorEvidence: (Array.isArray(achievement?.descriptorEvidence) ? achievement.descriptorEvidence : [])
          .filter((item) => descriptorIds.has(item?.descriptorId)
            && allowedDescriptors.has(item.descriptorId)
            && ['weak', 'medium', 'strong'].includes(item?.strength))
          .filter((item, index, values) => values.findIndex((candidate) => candidate.descriptorId === item.descriptorId) === index),
        source: 'ai',
        model,
      },
    }
  }).filter((item) => item.description)
  const targetCents = Math.max(0, Math.round((Number(points) || 0) * 100))
  if (!targetCents || !result.length) return []
  if (!preserveDescriptions) {
    const allocated = allocateQuarterPoints(result, points)
    if (!allocated) throw new HttpsError('failed-precondition', 'No se pueden repartir los criterios en múltiplos de 0,25 con la puntuación y el número de logros propuestos. Revisa la puntuación del ejercicio o vuelve a intentarlo.')
    return allocated
  }
  const rawTotal = result.reduce((sum, item) => sum + item.points, 0)
  if (rawTotal <= 0) result = result.map((item) => ({ ...item, points: 1 }))
  const weight = result.reduce((sum, item) => sum + item.points, 0)
  let assigned = 0
  return result.map((item, index) => {
    const cents = index === result.length - 1
      ? targetCents - assigned
      : Math.max(0, Math.round((item.points / weight) * targetCents))
    assigned += cents
    return { ...item, points: cents / 100 }
  }).filter((item) => item.points > 0)
}

export const generateDocumentContent = onCall({
  region: 'europe-west1',
  timeoutSeconds: 300,
  memory: '1GiB',
  secrets: [openRouterApiKey],
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)
  const startedAt = Date.now()
  const clean = (value, maximum = 20_000) => typeof value === 'string' ? value.trim().slice(0, maximum) : ''
  const model = clean(request.data?.model, 180) || 'google/gemini-3-flash-preview'
  const modelConfig = await resolveAiModel(request, model)
  const mode = request.data?.mode === 'align' ? 'align' : request.data?.mode === 'exercise' ? 'exercise' : 'generate'
  const teacherStyle = mode === 'align' ? '' : await teacherSolutionStyleContext(request)
  const sourceType = clean(request.data?.sourceType, 40)
  const course = clean(request.data?.course, 80)
  const subjectId = clean(request.data?.subjectId, 160)
  const catalog = lomloeCatalogForSubject(subjectId)
  if (!catalog && mode !== 'exercise') throw new HttpsError('failed-precondition', 'Selecciona un curso y una asignatura con datos LOMLOE antes de generar.')

  const stage = catalog?.stage || (course.includes('BTO') ? 'Bachillerato' : 'ESO')
  const law = {
    competencies: (catalog?.specificCompetencies || []).map((item) => ({ id: item.id, code: item.code, description: item.description, descriptorIds: item.descriptorIds || [] })),
    criteria: (catalog?.evaluationCriteria || []).map((item) => ({ id: item.id, code: item.code, competenceId: item.competenceId, description: item.description, descriptorIds: item.descriptorIds || [] })),
    descriptors: (lomloeMathLaw.global?.operationalDescriptors || [])
      .filter((item) => !item.stage || item.stage === stage)
      .map((item) => ({ id: item.id, code: item.code, keyCompetencyId: item.keyCompetencyId, description: item.description })),
  }
  const concepts = (Array.isArray(request.data?.concepts) ? request.data.concepts : []).slice(0, 2000).map((item) => ({
    id: clean(item?.id, 180),
    title: clean(item?.title, 300),
    path: clean(item?.path, 1_000),
    selected: Boolean(item?.selected),
  })).filter((item) => item.id)
  const allowedConceptIds = new Set(concepts.map((item) => item.id))
  const sourceExercises = (Array.isArray(request.data?.exercises) ? request.data.exercises : []).slice(0, 24).map((item) => ({
    sourceBlockId: clean(item?.sourceBlockId, 180),
    latex: clean(item?.latex, 60_000),
    segments: (Array.isArray(item?.segments) ? item.segments : []).slice(0, 24).map((segment) => ({
      segmentIndex: Math.max(-1, Math.floor(Number(segment?.segmentIndex) || 0)),
      points: Math.max(0, Number(segment?.points) || 0),
      statement: clean(segment?.statement, 18_000),
      answer: clean(segment?.answer, 5_000),
      workedSolution: clean(segment?.workedSolution, 24_000),
      contentIds: (Array.isArray(segment?.contentIds) ? segment.contentIds : []).filter((id) => allowedConceptIds.has(id)),
      gradingCriteria: (Array.isArray(segment?.gradingCriteria) ? segment.gradingCriteria : []).slice(0, 16).map((criterion) => ({
        id: clean(criterion?.id, 180),
        description: clean(criterion?.description, 1_200),
        points: Math.max(0, Number(criterion?.points) || 0),
      })).filter((criterion) => criterion.description),
    })),
  })).filter((item) => item.sourceBlockId && item.latex)
  if (mode === 'align' && !sourceExercises.length) throw new HttpsError('invalid-argument', 'No hay ejercicios que analizar.')

  const files = (Array.isArray(request.data?.files) ? request.data.files : []).slice(0, 6).map((file) => ({
    name: clean(file?.name, 240),
    compilerName: clean(file?.compilerName, 240),
    mimeType: clean(file?.mimeType, 120),
    dataUrl: clean(file?.dataUrl, 7_500_000),
  })).filter((file) => /^data:(?:image\/(?:png|jpeg)|application\/pdf);base64,/i.test(file.dataUrl))
  if (files.reduce((sum, file) => sum + file.dataUrl.length, 0) > 7_500_000) {
    throw new HttpsError('invalid-argument', 'Los archivos seleccionados superan el tamaño máximo para analizarlos con IA.')
  }

  const rawLatexCapabilities = request.data?.latexCapabilities && typeof request.data.latexCapabilities === 'object'
    ? request.data.latexCapabilities
    : {}
  const cleanStringList = (values, limit, itemLimit = 120) => [...new Set(
    (Array.isArray(values) ? values : []).slice(0, limit).map((value) => clean(value, itemLimit)).filter(Boolean),
  )]
  const latexCapabilities = {
    packages: cleanStringList(rawLatexCapabilities.packages, 80),
    customCommands: cleanStringList(rawLatexCapabilities.customCommands, 120),
    environments: cleanStringList(rawLatexCapabilities.environments, 80),
    standardConstructs: cleanStringList(rawLatexCapabilities.standardConstructs, 40),
    headerFields: (Array.isArray(rawLatexCapabilities.headerFields) ? rawLatexCapabilities.headerFields : []).slice(0, 30).map((field) => ({
      key: clean(field?.key, 100),
      label: clean(field?.label, 200),
      value: clean(field?.value, 1_000),
    })).filter((field) => field.key || field.label),
    headerInvocations: (Array.isArray(rawLatexCapabilities.headerInvocations) ? rawLatexCapabilities.headerInvocations : []).slice(0, 8).map((header) => ({
      template: clean(header?.template, 200),
      latex: clean(header?.latex, 4_000),
    })).filter((header) => header.latex),
  }
  const imageSourceCount = files.filter((file) => /^image\//i.test(file.mimeType)).length
  const expectedPageCount = files.length > 0 && imageSourceCount === files.length ? imageSourceCount : null

  const task = mode === 'align'
    ? 'No reescribas ni alteres los ejercicios. Devuelve únicamente alignments para todos sus segmentos evaluables, conservando sourceBlockId y segmentIndex.'
    : mode === 'exercise'
      ? sourceType === 'exercise-instructions'
        ? 'Crea un único ejercicio Neope editable conforme a las indicaciones del profesor, el curso y asignatura y los conceptos seleccionados. Usa los archivos adjuntos como referencias relacionadas con sus indicaciones, no como material que debas transcribir por defecto. Respeta las opciones de generación y genera respuestas y resoluciones únicamente cuando se solicite.'
        : 'Transcribe el material aportado como un único ejercicio Neope editable. Infiere curso, asignatura, contenidos, criterios de calificación y si es competencial; genera respuestas y resoluciones únicamente cuando se solicite.'
    : sourceType === 'curriculum'
      ? 'Diseña un conjunto breve y coherente de ejercicios nuevos que evalúe los conceptos seleccionados, con dificultad adecuada al curso, solución completa, respuestas breves, segmentación y desglose competencial.'
      : 'Reconstruye fielmente el documento aportado como LaTeX editable y ejercicios Neope estructurados. Conserva no solo las preguntas, sino también su estructura visual, instrucciones, tablas de recogida de datos, espacios de respuesta, recuadros, líneas, rejillas, diagramas y dibujos; completa después respuestas, resoluciones, segmentación, contenidos y logros evaluables.'
  const teacherInstructions = documentGenerationInstructions(mode, sourceType, request.data?.instructions)
  const promptPayload = {
    task,
    ...(teacherInstructions ? { teacherInstructions } : {}),
    context: {
      course,
      subjectId,
      subjectTitle: clean(request.data?.subjectTitle, 200) || catalog?.subjectTitle || '',
      sourceType,
      sourceFiles: files.map((file, index) => ({ page: index + 1, name: file.name, compilerName: file.compilerName, mimeType: file.mimeType })),
      expectedPageCount,
      requestedConceptIds: (Array.isArray(request.data?.selectedConceptIds) ? request.data.selectedConceptIds : []).filter((id) => allowedConceptIds.has(id)),
      sourceLatex: clean(request.data?.latex, 100_000),
      generationOptions: request.data?.generationOptions || {},
      subjectCatalog: (Array.isArray(request.data?.subjectCatalog) ? request.data.subjectCatalog : []).slice(0, 80),
    },
    sourceExercises,
    concepts,
    latexCapabilities,
    evaluationCriteria: law.criteria,
    operationalDescriptors: law.descriptors,
  }
  const userContent = [{ type: 'text', text: JSON.stringify(promptPayload) }]
  files.forEach((file) => {
    userContent.push({ type: 'text', text: `Archivo de referencia: ${file.name || 'archivo'}${file.compilerName ? ` (nombre para LaTeX: ${file.compilerName})` : ''}.` })
    if (file.mimeType === 'application/pdf') {
      userContent.push({ type: 'file', file: { filename: file.name || 'documento.pdf', file_data: file.dataUrl } })
    } else {
      userContent.push({ type: 'image_url', image_url: { url: file.dataUrl } })
    }
  })

  try {
    console.info('Document content generation started', {
      model,
      mode,
      sourceType,
      sourceExerciseCount: sourceExercises.length,
      fileCount: files.length,
      fileCharacters: files.reduce((sum, file) => sum + file.dataUrl.length, 0),
      promptCharacters: JSON.stringify(promptPayload).length,
    })
    const { payload, attempt } = await requestOpenRouterWithRetry({
      model,
      modelLabel: modelConfig.label,
      deadlineAt: startedAt + 270_000,
      body: {
        model,
        reasoning: { effort: modelConfig.reasoningEffort, exclude: true },
        messages: [{
          role: 'system',
          content: `Eres un profesor experto en diseño editorial de documentos y ejercicios de Matemáticas. Devuelve exclusivamente el JSON solicitado. Cada ejercicio generado debe ser correcto y autosuficiente${course ? `, apropiado para ${course}` : ''}.

${sourceType === 'exercise-instructions' && mode === 'exercise' ? `INDICACIONES Y REFERENCIAS:
- Las indicaciones del profesor y los conceptos seleccionados definen el ejercicio solicitado. Úsalos conjuntamente; conserva el curso y la asignatura elegidos cuando estén indicados, no inventes restricciones ni conviertas automáticamente los archivos en una transcripción.
- Los archivos son referencias opcionales. Identifícalos por su nombre original en context.sourceFiles y relaciónalos con las indicaciones; si es pertinente utilizar directamente una imagen adjunta en el enunciado, usa su compilerName con \\includegraphics. Si corresponde dibujar una figura matemática nueva, utiliza TikZ.
- Si no hay archivos, genera el ejercicio a partir de las indicaciones y los conceptos disponibles.` : `RECONSTRUCCIÓN VISUAL OBLIGATORIA:
- Antes de redactar, haz internamente un inventario completo y ordenado de todo lo visible en todas las páginas. No omitas elementos porque no sean preguntas matemáticas.
- Reproduce las instrucciones, cuestionarios previos, tablas de recogida de datos, líneas para responder, cajas de trabajo, divisiones internas, rejillas, rectas numéricas, esquemas y dibujos. En una transcripción desde imagen o PDF prima la fidelidad: no conviertas una ficha de trabajo en una simple lista de enunciados.
- latexCapabilities.headerInvocations muestra exactamente las cabeceras que Neope insertará antes de tu contenido. No repitas en beforeExercisesLatex ni en los ejercicios ningún dato ya visible allí: nombre del instituto, asignatura, nivel/curso/grupo, título y fecha. Del documento fotografiado elimina también su antiguo membrete institucional cuando la plantilla ya aporta uno. Esto no autoriza a eliminar instrucciones ni preguntas.
- Puedes omitir un campo para datos personales ya cubierto inequívocamente por la cabecera (por ejemplo, «Nombre y apellidos»). Conserva todas las demás preguntas del cuestionario inicial, aunque sean datos académicos previos.
- Usa cualquier construcción LaTeX declarada en latexCapabilities y también construcciones estándar compatibles: tabular, array, minipage, parbox, makebox, fbox, framebox, rule, hspace, vspace y TikZ. Cuando una figura sea relevante, recréala con TikZ; no la describas con palabras ni insertes la fotografía original como sustituto.
- Reserva en el documento una superficie de respuesta comparable a la del original. Las líneas, cajas y dibujos forman parte del contenido y no deben desaparecer de la versión enunciado.`}

${sourceType === 'exercise-instructions' && mode === 'exercise' ? '' : `
PAGINACIÓN Y MAQUETACIÓN:
- sourcePage indica la página de origen en la que empieza cada ejercicio. Asígnalo con precisión y en orden no decreciente; Neope introducirá el salto cuando cambie de página. Si un mismo ejercicio atraviesa una página, coloca \\newpage en el punto exacto dentro de su statement o del statement del apartado correspondiente.
- ${expectedPageCount ? `Se han recibido ${expectedPageCount} imágenes de página: el resultado debe ocupar exactamente ${expectedPageCount} páginas y conservar la frontera entre ellas.` : 'Conserva el número y las fronteras de página que puedas identificar en la fuente.'}
- Maqueta de forma conservadora dentro de \\linewidth. La suma de anchuras de columnas, separaciones y márgenes nunca debe excederla. No uses desplazamientos negativos ni superposiciones para forzar el parecido.
- Antes de devolver el JSON, revisa mentalmente cada página para detectar desbordamientos, solapamientos y grandes espacios muertos. Si dos cajas, textos o dibujos no caben holgadamente en horizontal, apílalos verticalmente. Prefiere tabular con columnas p{...}, minipage y TikZ con bounding box explícito antes que coordenadas absolutas frágiles.
- Reparte la altura disponible de manera coherente con el original: conserva espacio suficiente para responder, pero compacta separaciones decorativas si fueran a provocar una página adicional.`}

CONTRATO DE SEGMENTACIÓN:
- beforeExercisesLatex contiene solo el material situado entre la cabecera de la plantilla y el primer ejercicio: instrucciones, cuestionarios o tablas globales. afterExercisesLatex contiene únicamente material posterior al último ejercicio. En modo align ambos deben ser cadenas vacías.
- beforeExercisesLatex y afterExercisesLatex no pueden contener begin/end document, begin/end ejercicios, ej, ap ni info.
- No incluyas \\ej, \\ap, \\info, \\begin{document} ni entornos estructurales en statement, answer o workedSolution: Neope los añadirá.
- Si hay contenido común a varios apartados, inclúyelo en statement. Incluye en cada parts[i].statement todas las líneas, cajas, diagramas y espacios que pertenecen solo a ese apartado. Esto conserva la segmentación sin perder la maquetación.
- Si hay apartados, usa partsEnvironment apartados o apartadosc. Si no los hay, usa none y parts vacío. La suma de puntos de los apartados debe coincidir con la del ejercicio.

REGLAS MATEMÁTICAS Y DE EVALUACIÓN:
- Usa LaTeX puro, sin Markdown. En matemáticas destacadas usa $$...$$, nunca \\[...\\]. Escribe apartados, entornos y cálculos en líneas físicas reales y legibles; nunca uses la secuencia literal \\n como salto de línea.
- Escribe directamente todos los caracteres españoles en UTF-8 (á, é, í, ó, ú, ü, ñ, ¿, ¡). No uses formas heredadas como \\'o, \\~n o \\c{c}; hacen el código innecesariamente ilegible.
- aligned no activa el modo matemático: todo bloque \\begin{aligned}...\\end{aligned} debe estar completamente envuelto en $$...$$. Nunca escribas aligned directamente en modo texto ni dentro de center sin esos delimitadores.
- ${latexMathRowSpacingInstruction}
- Los logros deben ser observables, independientes y corregibles. Cuando un segmento incluya gradingCriteria, conserva exactamente ese desglose y sus puntuaciones: tu tarea es vincularlo curricularmente, no reescribirlo. contentIds, criterionIds y descriptorId solo pueden proceder de los catálogos recibidos; no inventes identificadores.
- Aplica las indicaciones opcionales teacherInstructions del profesor a las partes solicitadas, siempre que sean compatibles con la corrección matemática y los requisitos técnicos.
${criterionMathInstructions}
${mode === 'exercise' ? `- Devuelve inferredCourse e inferredSubjectId eligiendo exclusivamente una combinación incluida en subjectCatalog. Si generationOptions.inferClassification es false, conserva los valores recibidos en context.
- Devuelve exactamente un ejercicio. competencial será true únicamente si exige aplicar matemáticas en un contexto real o significativo, modelizar, interpretar o tomar decisiones; no por el mero hecho de tener texto.
- Si generationOptions.generateSolutions es false, answer y workedSolution deben ser cadenas vacías. Si generationOptions.generateGradingCriteria es false, achievements debe ser vacío. Si generationOptions.inferConcepts es false, contentIds debe conservar los aportados o quedar vacío.` : '- Devuelve inferredCourse e inferredSubjectId con los valores recibidos en context.'}
${achievementGranularityInstructions(course)}
- Antes de devolver la respuesta, revisa que ninguna descripción contenga varias acciones evaluables que deban tener puntuación independiente y que la suma de los logros de cada segmento sea exacta.
- Mantén las soluciones en un ancho editorial de 8 cm y sin líneas vacías dentro de aligned. Emplea comandos y entornos propios únicamente si figuran en latexCapabilities; en otro caso usa construcciones estándar compatibles.
- En cada segmento, asigna los conceptos más específicos que correspondan, eligiendo exclusivamente identificadores del catálogo. No sustituyas un concepto final por su padre cuando el concepto final esté disponible.
- Para nuevos criterios, utiliza puntuaciones positivas en múltiplos de 0,25, con suma exactamente igual a la puntuación del segmento. Si la fuente no indica puntuación, propone una puntuación positiva en múltiplos de 0,25; no cambies puntuaciones explícitas de la fuente.
${teacherStyle ? `\nGUÍA PERSONAL DEL PROFESOR PARA SOLUCIONES Y EXPLICACIONES:\nAplica íntegramente estas instrucciones a las soluciones y gráficos que generes, respetando los comandos disponibles y ${sourceType === 'exercise-instructions' ? 'las indicaciones del profesor' : 'la fidelidad al material original'}:\n${teacherStyle}` : ''}`,
        }, { role: 'user', content: userContent }],
        response_format: documentContentResponseFormat,
        provider: { require_parameters: true, data_collection: 'deny', allow_fallbacks: true, sort: 'throughput' },
        max_tokens: 20_000,
      },
    })
    const raw = choiceContent(payload.choices?.[0])
    const generated = raw ? JSON.parse(raw) : null
    if (!generated) throw new HttpsError('internal', 'La IA no ha devuelto contenido utilizable.')

    const normalizeGeneratedLatex = (value, maximum) => normalizeLatexTextAccents(
      ensureAlignedInDisplayMath(normalizeDisplayMathDelimiters(
        normalizeModelEscapedNewlines(clean(value, maximum))
          .replace(/^```(?:latex|tex)?\s*/i, '')
          .replace(/\s*```$/i, ''),
      )),
    )
    const normalizeContentIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter((id) => allowedConceptIds.has(id)))]
    const normalizeSegment = (segment) => ({
      statement: normalizeGeneratedLatex(segment?.statement, 30_000),
      answer: normalizeGeneratedLatex(segment?.answer, 8_000),
      workedSolution: normalizeGeneratedLatex(segment?.workedSolution, 40_000),
      points: Math.max(0, Math.round((Number(segment?.points) || 0) * 100) / 100),
      durationMinutes: Math.max(0, Math.round(Number(segment?.durationMinutes) || 0)),
      contentIds: normalizeContentIds(segment?.contentIds),
    })
    const generatedExercises = (generated.generatedExercises || []).slice(0, 16).map((exercise) => {
      const normalized = normalizeSegment(exercise)
      const parts = (Array.isArray(exercise?.parts) ? exercise.parts : []).slice(0, 20).map((part) => {
        const item = normalizeSegment(part)
        return { ...item, achievements: normalizeGeneratedAchievements(part?.achievements, item.points, law, model) }
      }).filter((part) => part.statement)
      const points = parts.length ? parts.reduce((sum, part) => sum + part.points, 0) : normalized.points
      return {
        ...normalized,
        points,
        sourcePage: Math.max(1, Math.floor(Number(exercise?.sourcePage) || 1)),
        achievements: parts.length ? [] : normalizeGeneratedAchievements(exercise?.achievements, points, law, model),
        partsEnvironment: parts.length && exercise?.partsEnvironment === 'apartadosc' ? 'apartadosc' : (parts.length ? 'apartados' : 'none'),
        parts,
        info: clean(exercise?.info, 1_000) || `Generado por ${modelConfig.label}`,
        competencial: Boolean(exercise?.competencial),
      }
    }).filter((exercise) => exercise.statement)
    if (mode === 'exercise') {
      const options = request.data?.generationOptions || {}
      for (const exercise of generatedExercises) {
        const segments = exercise.parts.length ? exercise.parts : [exercise]
        if (options.generateSolutions && segments.some((segment) => !segment.workedSolution)) {
          throw new HttpsError('failed-precondition', 'La IA no ha generado una solución para cada apartado. Vuelve a intentarlo con otro modelo.')
        }
        if (options.inferConcepts && segments.some((segment) => !segment.contentIds.length)) {
          throw new HttpsError('failed-precondition', 'La IA no ha asignado conceptos válidos a todos los apartados. Vuelve a intentarlo o asígnalos manualmente.')
        }
        if (options.generateGradingCriteria && segments.some((segment) => !segment.achievements.length)) {
          throw new HttpsError('failed-precondition', 'La IA no ha generado criterios con puntuación para todos los apartados. Vuelve a intentarlo.')
        }
      }
    }
    const beforeExercisesLatex = mode === 'align'
      ? ''
      : normalizeGeneratedLatex(generated.beforeExercisesLatex, 60_000)
    const afterExercisesLatex = mode === 'align'
      ? ''
      : normalizeGeneratedLatex(generated.afterExercisesLatex, 60_000)
    const alignments = (generated.alignments || []).slice(0, 400).map((alignment) => {
      const source = sourceExercises.find((exercise) => exercise.sourceBlockId === alignment?.sourceBlockId)
      const segment = source?.segments.find((item) => item.segmentIndex === Number(alignment?.segmentIndex))
      if (!source || !segment) return null
      return {
        sourceBlockId: source.sourceBlockId,
        segmentIndex: segment.segmentIndex,
        contentIds: normalizeContentIds(alignment?.contentIds),
        achievements: normalizeGeneratedAchievements(alignment?.achievements, segment.points, law, model, { preserveDescriptions: Boolean(segment.gradingCriteria?.length) }),
      }
    }).filter(Boolean)
    if (mode === 'align' && !alignments.length) throw new HttpsError('internal', 'La IA no ha generado el análisis de los ejercicios.')
    if (mode !== 'align' && !generatedExercises.length) throw new HttpsError('internal', 'La IA no ha generado ningún ejercicio.')
    console.info('Document content generation completed', {
      model,
      resolvedModel: payload.model || model,
      provider: payload.provider || null,
      attempt,
      elapsedMs: Date.now() - startedAt,
      generatedExerciseCount: generatedExercises.length,
      alignmentCount: alignments.length,
      beforeExercisesCharacters: beforeExercisesLatex.length,
      afterExercisesCharacters: afterExercisesLatex.length,
    })
    return {
      beforeExercisesLatex,
      generatedExercises,
      alignments,
      afterExercisesLatex,
      inferredCourse: clean(generated.inferredCourse, 80) || course,
      inferredSubjectId: clean(generated.inferredSubjectId, 160) || subjectId,
      model: payload.model || model,
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (error?.name === 'TimeoutError') {
      console.error('Document content generation timed out', { model, sourceType, elapsedMs: Date.now() - startedAt })
      throw new HttpsError('deadline-exceeded', `La generación con ${modelConfig.label} ha superado 4 minutos y medio.`)
    }
    console.error('Document content generation failed', { model, sourceType, elapsedMs: Date.now() - startedAt, error })
    throw new HttpsError('internal', 'No se ha podido generar el contenido del documento con IA.')
  }
})

export const syncLomloeCatalog = onCall({
  region: 'europe-west1',
  timeoutSeconds: 60,
  memory: '256MiB',
  enforceAppCheck: true,
}, async (request) => {
  requireTeacherAccess(request)

  const batch = adminDb.batch()
  batch.set(adminDb.doc('law/lomloe'), {
    ...lomloeMathLaw.global,
    catalogVersion: '2022-1',
    updatedAt: new Date(),
  })
  for (const [subjectId, catalog] of Object.entries(lomloeMathLaw.subjects)) {
    batch.set(adminDb.doc(`especialidades/Matemáticas/asignaturas/${subjectId}/law/lomloe`), {
      ...catalog,
      catalogVersion: '2022-1',
      updatedAt: new Date(),
    })
  }
  await batch.commit()

  return {
    subjects: Object.keys(lomloeMathLaw.subjects).length,
    descriptors: lomloeMathLaw.global.operationalDescriptors.length,
    criteria: Object.values(lomloeMathLaw.subjects).reduce((total, catalog) => total + catalog.evaluationCriteria.length, 0),
  }
})
