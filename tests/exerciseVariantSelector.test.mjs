import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse, compileScript } from 'vue/compiler-sfc'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { exerciseReadinessSummary } from '../src/utils/exerciseReadinessSummary.js'
import { trainingReadiness } from '../functions/studentTrainingLogic.js'

const source = readFileSync(resolve('src/components/ExerciseVariantSelector.vue'), 'utf8')
const descriptor = parse(source).descriptor
const runtimePath = resolve('tests/.variant-selector-runtime.mjs')
writeFileSync(runtimePath, compileScript(descriptor, { id: 'variant-selector-test', inlineTemplate: true }).content)
try {
  const { default: Selector } = await import(pathToFileURL(runtimePath))
  const html = await renderToString(createSSRApp({ render: () => h(Selector, {
    modelValue: 1,
    showPublication: true,
    variations: [{ studentTrainingPublished: true }, { studentTrainingPublished: false }, { studentTrainingPublished: true }],
    readiness: [{ complete: true }, { complete: false, missing: ['conceptos'] }, { complete: true }, { complete: true }],
  }) }))
  const buttons = [...html.matchAll(/<button\b[^>]*><\/button>/g)].map((match) => match[0])
  assert.equal(buttons.length, 4)
  assert.match(buttons[0], /exercise-variant-option-original/)
  assert.match(buttons[1], /exercise-variant-option-incomplete/)
  assert.match(buttons[1], /exercise-variant-option-active/)
  assert.match(buttons[1], /Falta: conceptos/)
  assert.match(buttons[2], /exercise-variant-option-unpublished/)
  assert.doesNotMatch(buttons[2], /exercise-variant-option-incomplete/)
  assert.match(buttons[3], /exercise-variant-option-published/)
  assert.doesNotMatch(buttons[3], /exercise-variant-option-incomplete/)
  const incompleteOriginal = await renderToString(createSSRApp({ render: () => h(Selector, { variations: [{}], readiness: [{ complete: false, reasons: ['Falta la solución.'] }, { complete: true }] }) }))
  assert.match(incompleteOriginal, /exercise-variant-option-original exercise-variant-option-incomplete/)
  const noVariants = await renderToString(createSSRApp({ render: () => h(Selector, { readiness: [{ complete: false, reasons: ['Faltan criterios.'] }] }) }))
  assert.match(noVariants, /exercise-variant-option-original exercise-variant-option-incomplete/, 'Un ejercicio incompleto también se señala aunque no tenga variantes')
  const completeOriginal = await renderToString(createSSRApp({ render: () => h(Selector, { readiness: [{ complete: true }] }) }))
  assert.match(completeOriginal, /exercise-variant-bar/, 'La barra también aparece para un original completo sin variantes')
  assert.equal([...completeOriginal.matchAll(/<button\b[^>]*><\/button>/g)].length, 1, 'Solo se muestra el selector del original')
  const options = { exerciseId: 'ex', bucketName: 'bucket' }
  const complete = { statement: { latex: 'Pregunta' }, pdf: { statement: { storagePath: 'ejercicios/ex/e.pdf' }, solved: { storagePath: 'ejercicios/ex/s.pdf' } }, parts: [{ id: 'a', points: 1, statement: { latex: 'Apartado', pdf: { storagePath: 'ejercicios/ex/a.pdf' } }, workedSolution: { latex: 'Solución', pdf: { storagePath: 'ejercicios/ex/as.pdf' } }, contentIds: ['concepto'], gradingCriteria: [{ id: 'c', description: 'Calcula', points: 1 }] }] }
  const missingConcept = structuredClone(complete)
  missingConcept.parts[0].contentIds = []
  assert.deepEqual(exerciseReadinessSummary(missingConcept, trainingReadiness(missingConcept, options)), ['conceptos'], 'No atribuye como ausentes los criterios ni la solución cuando solo faltan conceptos')
  const missingCriteria = structuredClone(complete)
  missingCriteria.parts[0].gradingCriteria = []
  assert.deepEqual(exerciseReadinessSummary(missingCriteria, trainingReadiness(missingCriteria, options)), ['criterios'])
  const missingPdf = structuredClone(complete)
  missingPdf.pdf.solved = null
  assert.deepEqual(exerciseReadinessSummary(missingPdf, trainingReadiness(missingPdf, options)), ['PDF'], 'Los PDF ausentes no se confunden con la solución en código')
  console.log('Selector: original, publicación, selección y versiones incompletas verificados.')
} finally {
  unlinkSync(runtimePath)
}
