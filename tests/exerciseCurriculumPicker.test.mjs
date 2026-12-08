import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'
import { reactive } from 'vue'

const componentPath = resolve('src/components/ExerciseCurriculumPicker.vue')
let source = compileScript(parse(readFileSync(componentPath, 'utf8')).descriptor, { id: 'curriculum-picker-test' }).content
source = source.replace("import MathConceptMap from './MathConceptMap.vue'", 'const MathConceptMap = {}')
source = source.replace("from '../data/mathCurriculum'", `from ${JSON.stringify(pathToFileURL(resolve('src/data/mathCurriculum.js')).href)}`)
const runtime = resolve('tests/.curriculum-picker-runtime.mjs')
writeFileSync(runtime, source)
try {
  const { default: component } = await import(pathToFileURL(runtime))
  const nodes = [{ id: 'matematicas' }, { id: 'parent', parentId: 'matematicas' }, { id: 'leaf', parentId: 'parent' }]
  const updates = []
  const props = reactive({ modelValue: { subjectId: null, course: null, conceptIds: [] }, nodes, subjectSelections: {}, readonly: false })
  const state = component.setup(props, { expose() {}, emit: (name, value) => updates.push([name, value]) })
  state.updateConcepts(['parent', 'leaf'])
  assert.deepEqual(updates.at(-1)[1].conceptIds, ['parent', 'leaf'], 'Se pueden seleccionar conceptos sin filtrar una asignatura')
  props.modelValue = { subjectId: '1eso-matematicas', course: '1ºESO', conceptIds: [] }
  props.subjectSelections = { '1eso-matematicas': ['leaf'] }
  state.updateConcepts(['parent', 'leaf'])
  assert.deepEqual(updates.at(-1)[1].conceptIds, ['parent', 'leaf'], 'Los padres visibles se pueden seleccionar aunque solo se guardara la hoja')
  state.updateConcepts([])
  assert.deepEqual(updates.at(-1)[1].conceptIds, [], 'Los conceptos se pueden deseleccionar')
  console.log('Selector de contenidos sin asignatura y con ascendientes verificado.')
} finally { unlinkSync(runtime) }
