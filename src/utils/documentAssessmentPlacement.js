function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

// Actualizar una prueba existente no debe sacarla de su categoría ni moverla.
export function updateDocumentAssessmentStructure(nodes, documentId, item = null) {
  const removedIds = []
  let savedItem = null
  const visit = (items) => (Array.isArray(items) ? items : []).flatMap((node) => {
    if (node?.type === 'item' && node.documentAssessment?.documentId === documentId) {
      if (item && !savedItem) {
        savedItem = { ...clone(item), id: node.id || item.id }
        return [savedItem]
      }
      removedIds.push(node.id)
      return []
    }
    return node?.type === 'group' ? [{ ...node, children: visit(node.children) }] : [node]
  })
  return { structure: visit(nodes), removedIds, item: savedItem }
}
