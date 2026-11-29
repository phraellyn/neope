import {
  collection,
  deleteField,
  doc,
  getDocs,
  runTransaction,
  writeBatch,
} from 'firebase/firestore'
import { db } from './firebase.js'
import { updateDocumentAssessmentStructure } from '../utils/documentAssessmentPlacement.js'

function clone(value, fallback = null) {
  if (value === undefined || value === null) return fallback
  return JSON.parse(JSON.stringify(value))
}

async function clearStudentResults(groupId, itemIds = []) {
  if (!groupId || !itemIds.length) return
  const snapshot = await getDocs(collection(db, 'grupos', groupId, 'alumnos'))
  if (snapshot.empty) return
  const batch = writeBatch(db)
  snapshot.docs.forEach((student) => {
    const updates = { updatedAt: new Date().toISOString() }
    itemIds.forEach((itemId) => { updates[`results.${itemId}`] = deleteField() })
    batch.update(student.ref, updates)
  })
  await batch.commit()
}

async function updateGroupAssessment(groupId, documentId, item = null) {
  if (!groupId || !documentId) return { item: null, removedIds: [] }
  let savedItem = null
  let removedIds = []
  await runTransaction(db, async (transaction) => {
    const reference = doc(db, 'grupos', groupId)
    const snapshot = await transaction.get(reference)
    if (!snapshot.exists()) throw new Error('El grupo elegido para evaluar ya no existe.')
    const data = snapshot.data() || {}
    const evaluation = clone(data.evaluation, {}) || {}
    const updated = updateDocumentAssessmentStructure(evaluation.structure, documentId, item)
    removedIds = updated.removedIds
    const structure = updated.structure
    // Los documentos programados no ocupan una columna hasta que se evalúa
    // por primera vez a un alumno. Si la columna ya existe, una edición del
    // documento sí debe mantenerla actualizada.
    savedItem = updated.item
    transaction.update(reference, {
      evaluation: { ...evaluation, structure },
      updatedAt: new Date().toISOString(),
    })
  })
  await clearStudentResults(groupId, removedIds)
  return { item: savedItem, removedIds }
}

/** Actualiza el ítem si ya fue evaluado; los documentos pendientes no crean columnas. */
export async function syncDocumentAssessment({ documentId, previousGroupId = null, groupId = null, item = null }) {
  if (previousGroupId && previousGroupId !== groupId) await updateGroupAssessment(previousGroupId, documentId, null)
  if (!groupId || !item) {
    if (previousGroupId === groupId && groupId) await updateGroupAssessment(groupId, documentId, null)
    return null
  }
  const result = await updateGroupAssessment(groupId, documentId, item)
  return result.item
}
