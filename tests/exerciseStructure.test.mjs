import assert from 'node:assert/strict'

import {
  analyzeExerciseLatex,
  aggregateExerciseStructure,
  buildExerciseLatex,
  exerciseDocumentStructure,
  exerciseStructureFromDocument,
  mergeExerciseStructure,
  updateExerciseConceptSelection,
} from '../src/utils/exerciseStructure.js'
import {
  codeForCompiler,
  compilationArtifacts,
  exercisePdfStoragePaths,
  exerciseRenderProfiles,
} from '../functions/exerciseCompilation.js'

const source = String.raw`\ej\M{2,5}\T{12}\\
Enunciado global.
\begin{apartadosc}
\ap\p{1}\t{5} Primer apartado.
\lsol{uno}
\begin{solucion}
Desarrollo uno.
\end{solucion}

\ap\p{1,5}\t{7} Segundo apartado.
\sol{dos}
\begin{solucion}
Desarrollo dos.
\end{solucion}
\end{apartadosc}
\info{Origen}`

const analysis = analyzeExerciseLatex(source, {})
assert.equal(analysis.valid, true)
assert.equal(analysis.structure.apartados.length, 2)
assert.equal(analysis.structure.tiempo, 12)
assert.deepEqual(analysis.structure.apartados.map((part) => part.tiempo), [5, 7])

const structure = mergeExerciseStructure(analysis.structure, {})
structure.apartados[0].gradingCriteria = [{
  id: 'logro-1',
  description: 'Plantea correctamente la relación necesaria.',
  points: 0.5,
  source: 'manual',
}]
const document = exerciseDocumentStructure(structure, {}, 1)
const restored = exerciseStructureFromDocument(document)
const rebuilt = buildExerciseLatex(restored, {
  includeSolutions: true,
  includeAnswers: true,
  preserveApartadosEnvironment: true,
})

assert.match(rebuilt, /\\begin\{apartadosc\}/)
assert.match(rebuilt, /\\lsol\{uno\}/)
assert.match(rebuilt, /\\sol\{dos\}/)
assert.match(rebuilt, /\\info\{Origen\}/)
assert.match(rebuilt, /\\T\{12\}/)
assert.match(rebuilt, /\\t\{5\}/)
assert.match(rebuilt, /\\t\{7\}/)
assert.match(rebuilt, /\\criterios\{[\s\S]*Plantea correctamente[\s\S]*0,5/)
assert.equal(rebuilt.includes('\\\\ \\hline'), true)
assert.equal(rebuilt.includes('\\\\hline'), false)
assert.doesNotMatch(buildExerciseLatex({
  ...restored,
  gradingCriteria: [{ description: 'Trabaja en ℝ y verifica x ≥ 0.', points: 1 }],
}, { includeSolutions: true }), /[ℝ≥]/)
assert.match(buildExerciseLatex({
  ...restored,
  gradingCriteria: [{ description: 'Trabaja en ℝ y verifica x ≥ 0.', points: 1 }],
}, { includeSolutions: true }), /\\ensuremath\{\\mathbb\{R\}\}/)
const unicodeCriterion = 'Determina el dominio (0,1) ∪ (1,+∞) y la intersección A ∩ B.'
const unicodeClient = buildExerciseLatex({ ...restored, gradingCriteria: [{ description: unicodeCriterion, points: 1 }] }, { includeSolutions: true })
assert.match(unicodeClient, /\\ensuremath\{\\cup\}/)
assert.match(unicodeClient, /\\ensuremath\{\\cap\}/)
const unicodeServerDocument = { ...document, gradingCriteria: [{ description: unicodeCriterion, points: 1 }] }
const unicodeServer = compilationArtifacts(unicodeServerDocument, 'demo', 1).find((artifact) => artifact.key === 'pdf.solved').code
assert.doesNotMatch(unicodeServer, /\\criterios\{/)
assert.doesNotMatch(rebuilt, /\\ej[^\n]*\\\\\n\s*\n/)
assert.deepEqual(restored.apartados[0].gradingCriteria, structure.apartados[0].gradingCriteria)
assert.doesNotMatch(buildExerciseLatex(restored, { includeSolutions: false, includeAnswers: false }), /\\criterios\{/)
assert.doesNotMatch(buildExerciseLatex(restored, { includeInfo: false }), /\\info\{Origen\}/)
const achievementOnlyEdit = exerciseDocumentStructure({
  ...restored,
  apartados: restored.apartados.map((part, index) => index === 0
    ? { ...part, gradingCriteria: [{ ...part.gradingCriteria[0], points: 0.75 }] }
    : part),
}, document, 1)
assert.deepEqual(
  compilationArtifacts(achievementOnlyEdit, 'demo', 1).map((artifact) => artifact.code),
  compilationArtifacts(document, 'demo', 1).map((artifact) => artifact.code),
)
assert.equal(achievementOnlyEdit.parts[0].gradingCriteria[0].points, 0.75)

const documentLatex = buildExerciseLatex(restored, {
  includeSolutions: true,
  includeAnswers: true,
  preserveApartadosEnvironment: true,
  includeDurationMetadata: false,
})
assert.match(documentLatex, /\\M\{2,5\}/)
assert.match(documentLatex, /\\p\{1\}/)
assert.doesNotMatch(documentLatex, /\\T\{12\}/)
assert.doesNotMatch(documentLatex, /\\t\{5\}/)
assert.doesNotMatch(documentLatex, /\\t\{7\}/)

const artifacts = compilationArtifacts(document, 'demo', 1)
assert.equal(artifacts.length, 7)
assert.ok(artifacts.some((artifact) => artifact.key === 'pdf.statement'))
assert.ok(artifacts.some((artifact) => artifact.key === 'pdf.solved'))
assert.ok(artifacts.some((artifact) => artifact.key.endsWith('.statement.pdf')))
assert.ok(artifacts.some((artifact) => artifact.key.endsWith('.workedSolution.pdf')))

const originalJob = compilationArtifacts(document, 'demo', 1, 'originalJob')
const variationJob = compilationArtifacts(document, 'demo', 1, 'variationJob')
const otherJob = compilationArtifacts(document, 'demo', 1, 'otherJob')
for (const [index, artifact] of originalJob.entries()) {
  assert.notEqual(artifact.storagePath, variationJob[index].storagePath, 'Una variante no sobrescribe el PDF original aunque coincida la revisión')
  assert.notEqual(artifact.storagePath, otherJob[index].storagePath, 'Dos compilaciones de la misma revisión usan archivos independientes')
}
assert.throws(() => compilationArtifacts(document, 'demo', 1, '../other'), /Identificador/)
const sharedLegacyPdf = 'ejercicios/demo/revisions/1/parts/main/statement.pdf'
const protectedPaths = exercisePdfStoragePaths({ statement: { pdf: { storagePath: 'new.pdf' } }, variaciones: [{ statement: { pdf: { storagePath: sharedLegacyPdf } } }] })
assert.ok(protectedPaths.has(sharedLegacyPdf), 'No se elimina un PDF antiguo que todavía usa otra versión')

const statementArtifact = artifacts.find((artifact) => artifact.key === 'pdf.statement')
const solvedArtifact = artifacts.find((artifact) => artifact.key === 'pdf.solved')
const segmentArtifact = artifacts.find((artifact) => artifact.key.endsWith('.statement.pdf'))

assert.equal(statementArtifact.profile, exerciseRenderProfiles.statement)
assert.equal(solvedArtifact.profile, exerciseRenderProfiles.solved)
assert.equal(segmentArtifact.profile, exerciseRenderProfiles.segment)

const statementCompilerCode = codeForCompiler(statementArtifact.code, statementArtifact.profile)
assert.match(statementCompilerCode, /\\begin\{ejercicios\}/)
assert.match(statementCompilerCode, /\\setlength\{\\parskip\}\{2mm\}/)
assert.match(statementCompilerCode, /\\def\\list#1#2/)
assert.match(statementCompilerCode, /\\ej/)
assert.doesNotMatch(statementCompilerCode, /\\refstepcounter\{ejercicio\}/)
assert.doesNotMatch(statementCompilerCode, /\\T\{12\}/)
assert.doesNotMatch(statementCompilerCode, /\\t\{5\}/)

const segmentCompilerCode = codeForCompiler(segmentArtifact.code, segmentArtifact.profile)
assert.match(segmentCompilerCode, /\\begin\{minipage\}\{8\.5cm\}/)
assert.match(segmentCompilerCode, /\\begin\{minipage\}\{8\.5cm\}\s*\\setlength\{\\parskip\}\{2mm\}/)
assert.doesNotMatch(segmentCompilerCode, /\\begin\{ejercicios\}/)
assert.doesNotMatch(segmentCompilerCode, /\\(?:ej|ap)\b/)

const aggregatedConcepts = aggregateExerciseStructure({
  contenidos: ['concepto-obsoleto'],
  contenidosGenerales: ['compartido'],
  apartados: [
    { id: 'a', contenidos: ['primero'] },
    { id: 'b', contenidos: ['segundo'] },
  ],
})
assert.deepEqual(aggregatedConcepts.apartados[0].contenidos, ['compartido', 'primero'])
assert.deepEqual(aggregatedConcepts.apartados[1].contenidos, ['compartido', 'segundo'])
assert.deepEqual(aggregatedConcepts.contenidos, ['compartido', 'primero', 'segundo'])
assert.equal(aggregatedConcepts.contenidos.includes('concepto-obsoleto'), false)

const standaloneGenerated = { enunciado: 'Enunciado', apartados: [], contenidosGenerales: ['mal'], contenidos: ['mal'] }
const corrected = updateExerciseConceptSelection(standaloneGenerated, 'exercise', ['bien'])
assert.deepEqual(corrected.contenidos, ['bien'], 'Se pueden sustituir los conceptos generales generados por IA')
assert.deepEqual(updateExerciseConceptSelection(corrected, 'exercise', []).contenidos, [], 'Se pueden quitar todos los conceptos')
const restoredConcepts = mergeExerciseStructure(analyzeExerciseLatex(String.raw`\ej Enunciado`).structure, corrected)
assert.deepEqual(restoredConcepts.contenidos, ['bien'], 'La selección editada sobrevive al análisis previo al guardado')
const persistedConcepts = exerciseStructureFromDocument(exerciseDocumentStructure(corrected, {}, 1))
assert.deepEqual(persistedConcepts.contenidos, ['bien'], 'La selección editada sobrevive al guardado y reapertura')
const partCorrected = updateExerciseConceptSelection(aggregatedConcepts, 0, ['nuevo'])
assert.deepEqual(partCorrected.apartados[0].contenidos, ['nuevo'], 'Se pueden quitar conceptos generales de un apartado')
assert.deepEqual(partCorrected.apartados[1].contenidos, ['compartido', 'segundo'], 'Los demás apartados conservan sus conceptos')
assert.deepEqual(partCorrected.contenidos, ['nuevo', 'compartido', 'segundo'])
const persistedParts = exerciseStructureFromDocument(exerciseDocumentStructure(partCorrected, {}, 1))
assert.deepEqual(persistedParts.apartados.map((part) => part.contenidos), [['nuevo'], ['compartido', 'segundo']], 'Los apartados conservan su selección al reabrir')
const globalCorrected = updateExerciseConceptSelection(aggregatedConcepts, 'global', ['compartido', 'nuevo'])
assert.deepEqual(globalCorrected.apartados[0].contenidos, ['compartido', 'nuevo'])
assert.deepEqual(globalCorrected.apartados[1].contenidos, ['compartido', 'nuevo'])

console.log(`exercise integration: ok (${artifacts.length} artifacts)`)
