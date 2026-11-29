import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse, compileScript } from 'vue/compiler-sfc'

const componentPath = resolve('src/components/DocumentAssessmentEditor.vue')
const sourceFile = readFileSync(componentPath, 'utf8')
let source = compileScript(parse(sourceFile).descriptor, { id: 'global-alignment-test' }).content
const law = JSON.parse(readFileSync(resolve('src/data/lomloeMathLaw.json'), 'utf8'))
source = source.replace(/import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2/g, (statement, bindings, quote, target) => {
  if (target.endsWith('lomloeMathLaw.json')) return 'const ' + bindings.trim() + ' = ' + JSON.stringify(law) + ';'
  if (target.endsWith('.vue')) return 'const ' + bindings.trim() + ' = {};'
  if (target.includes('/services/rubricRepository')) return 'const loadSubjectLaw = async () => { throw new Error("offline"); };'
  if (!target.startsWith('.')) return statement
  return 'import ' + bindings + ' from ' + JSON.stringify(new URL(target.endsWith('.js') ? target : target + '.js', pathToFileURL(componentPath)).href)
})
const runtimePath = resolve('tests/.document-assessment-alignment-runtime.mjs')
writeFileSync(runtimePath, source)
const oldWarn = console.warn
console.warn = () => {}
try {
  const { default: component } = await import(pathToFileURL(runtimePath))
  const subjectEntry = Object.entries(law.subjects).find(([, subject]) => (
    (subject.evaluationCriteria || []).length || (subject.specificCompetencies || []).some((competency) => (competency.criteria || []).length)
  ))
  assert.ok(subjectEntry, 'El catálogo contiene criterios seleccionables')
  const events = []
  const sections = [{ blockId: 'ex', segmentId: 'exercise', maximum: 1, achievements: [{ id: 'a', description: 'Calcula', points: 1, alignment: { criterionIds: ['legacy'] } }] }]
  const state = component.setup({ sections, subjectId: subjectEntry[0], alignment: null }, { expose() {}, emit: (name, value) => events.push([name, value]) })
  state.openAlignment()
  const criterionId = state.criteria.value[0].id
  state.setCriteria([criterionId])
  state.setStrength(criterionId, 'strong')
  state.acceptAlignment()
  state.save()
  const saved = events.findLast(([name]) => name === 'save')[1]
  assert.deepEqual(saved.alignment.criterionIds, [criterionId])
  assert.deepEqual(saved.alignment.criterionEvidence, [{ criterionId, strength: 'strong' }])
  assert.equal(saved.sections[0].achievements[0].points, 1)
  assert.equal(sections[0].achievements[0].alignment.criterionIds[0], 'legacy', 'Editar la prueba no modifica los datos originales')
  state.openAlignment()
  state.clearAlignmentDraft()
  assert.equal(state.sections[0].achievements[0].alignment.criterionIds[0], 'legacy', 'La limpieza no se aplica antes de aceptar')
  state.acceptAlignment()
  state.save()
  const cleared = events.findLast(([name]) => name === 'save')[1]
  assert.deepEqual(cleared.alignment.criterionIds, [], 'Se puede borrar toda la vinculación global')
  assert.deepEqual(cleared.sections[0].achievements[0].alignment.criterionIds, [], 'También se borran las vinculaciones antiguas ocultas')
  assert.doesNotMatch(sourceFile, /suggestRubricAlignment|Vincular todos con IA/, 'El editor no ofrece vinculación por IA')
  console.log('Editor de vinculación global de la prueba: correcto.')
} finally {
  console.warn = oldWarn
  unlinkSync(runtimePath)
}
