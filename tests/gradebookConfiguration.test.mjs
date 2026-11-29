import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse, compileScript } from 'vue/compiler-sfc'
import { createRenderer, nextTick } from 'vue'

const componentPath = resolve('src/components/Gradebook.vue')
let source = compileScript(parse(readFileSync(componentPath, 'utf8')).descriptor, { id: 'gradebook-test' }).content
source = source.replace(/import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2/g, (statement, bindings, quote, target) => {
  if (!target.startsWith('.')) return statement
  if (target.endsWith('.vue')) return `const ${bindings.trim()} = {};`
  if (target.includes('/services/')) {
    const names = bindings.replace(/[{}\s]/g, '').split(',').filter(Boolean)
    return names.map((name) => {
      if (name === 'loadStudentIdentitiesForGroup') return `const ${name} = async () => new Map([['student', { nombre: '', nombreCorto: '' }]]);`
      if (name === 'studentIdentityDiagnostics') return `const ${name} = () => ({ failed: false });`
      if (name === 'loadRubricById') return `const ${name} = (...args) => globalThis.__testLoadRubric(...args);`
      return `const ${name} = async () => [];`
    }).join('\n')
  }
  const path = new URL(target.endsWith('.js') ? target : `${target}.js`, pathToFileURL(componentPath))
  return `import ${bindings} from ${JSON.stringify(path.href)}`
})
const runtimePath = resolve('tests/.gradebook-configuration-runtime.mjs')
writeFileSync(runtimePath, source)
const oldWarn = console.warn
console.warn = () => {}
try {
  const { default: component } = await import(pathToFileURL(runtimePath))
  const renderer = createRenderer({
    createElement: (type) => ({ type }), createText: (text) => ({ text }), createComment: () => ({}),
    setText() {}, setElementText() {}, patchProp() {}, insert() {}, remove() {}, parentNode() {}, nextSibling() {},
  })
  const group = { id: 'group', nombre: '2 ESO A', alumnos: [{ id: 'student' }], evaluaciones: { estructura: [
    { id: 'item', type: 'item', nombre: 'Prueba' }, { id: 'target', type: 'group', nivel: 2, nombre: 'Grupo', children: [] },
  ], resultados: {}, pesos: {} } }
  const vm = renderer.createApp(component, { group, configurationMode: true }).mount({})
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 0))
  await nextTick()
  const state = vm.$.setupState
  assert.deepEqual(vm.getStudentChanges(), { identities: false, roster: false })
  state.moveItemIntoGroup('item', 'target')
  assert.equal(state.localGroup.evaluaciones.estructura[0].children[0].id, 'item')
  assert.equal(state.meanCell(state.localGroup.evaluaciones.estructura[0]).isFinal, true, 'Una categoría raíz debe usar el estilo de media final, también si es de nivel 2')
  const nested = { id: 'nested', type: 'group', nivel: 2, nombre: 'Intermedia', children: [] }
  state.localGroup.evaluaciones.estructura.push({ id: 'outer', type: 'group', nivel: 1, nombre: 'Final', children: [nested] })
  assert.equal(state.meanCell(state.localGroup.evaluaciones.estructura[1].children[0]).isFinal, false, 'Una categoría anidada debe usar el estilo de media intermedia')
  const outer = state.localGroup.evaluaciones.estructura[1]
  outer.nombreCorto = 'EV1'
  assert.equal(state.headerLayout.rows[0].find((cell) => cell.node?.id === 'outer').label, 'Final', 'La categoría desplegada muestra el nombre completo')
  outer.colapsado = true
  assert.equal(state.headerLayout.rows[0].find((cell) => cell.node?.id === 'outer').label, 'EV1', 'La categoría colapsada muestra el nombre corto')
  assert.equal(state.headerLayout.rows[0].find((cell) => cell.node?.id === 'outer').title, 'Final', 'El nombre completo sigue disponible en la ayuda')
  state.localGroup.evaluaciones.estructura.pop()
  state.openWeightDialog(state.localGroup.evaluaciones.estructura[0])
  state.weightDialogMeanSettings.mode = 'truncate'
  state.weightDialogMeanSettings.showBoth = true
  state.saveWeightDialog()
  assert.deepEqual(vm.getGroup().evaluaciones.estructura[0].meanDisplay, { mode: 'truncate', showBoth: true }, 'Las opciones de media deben conservarse en el grupo guardado')
  state.openWeightDialog(state.localGroup.evaluaciones.estructura[0])
  state.weightDialogWeights.item = '42.5'
  Object.assign(state.weightDialogMeanSettings, { mode: 'conditional', threshold: '4', belowMode: 'truncate', aboveMode: 'nearest', showBoth: true })
  state.saveWeightDialog()
  assert.equal(vm.getGroup().evaluaciones.pesos.target.item, 42.5, 'El peso decimal se guarda sin redondearlo a entero')
  assert.deepEqual(vm.getGroup().evaluaciones.estructura[0].meanDisplay, { mode: 'conditional', showBoth: true, threshold: 4, belowMode: 'truncate', aboveMode: 'nearest' }, 'La regla condicional se guarda con la categoría')
  state.openWeightDialog(state.localGroup.evaluaciones.estructura[0])
  assert.equal(state.weightDialogWeights.item, 42.5, 'El peso se recupera al volver a abrir la configuración')
  assert.equal(state.weightDialogMeanSettings.threshold, 4, 'La regla condicional se recupera al volver a abrir la configuración')
  state.weightDialog = false
  state.localGroup.evaluaciones.resultados.student = { item: '6,75' }
  assert.equal(state.weightedNodeMean('student', state.localGroup.evaluaciones.estructura[0]), 6.75, 'La presentación no debe redondear los datos empleados para calcular medias')
  state.openWeightDialog(state.localGroup.evaluaciones.estructura[0])
  state.weightDialogMeanSettings.minimum = '1'
  state.saveWeightDialog()
  assert.equal(vm.getGroup().evaluaciones.estructura[0].meanDisplay.minimum, 1, 'La nota mínima se guarda con la categoría')
  state.localGroup.evaluaciones.resultados.student.item = '0,25'
  assert.equal(state.weightedNodeMean('student', state.localGroup.evaluaciones.estructura[0]), 1, 'La media respeta el mínimo configurado')
  assert.equal(state.weightedNodeMean('student', { type: 'group', children: [state.localGroup.evaluaciones.estructura[0]] }), 1, 'La categoría superior recibe la nota mínima aplicada')
  state.localGroup.evaluaciones.resultados.student.item = '6,75'
  assert.equal(state.weightedNodeMean('student', state.localGroup.evaluaciones.estructura[0]), 6.75, 'Las notas superiores al mínimo no cambian')
  state.openWeightDialog(state.localGroup.evaluaciones.estructura[0])
  state.weightDialogMeanSettings.minimum = ''
  state.saveWeightDialog()
  assert.equal(vm.getGroup().evaluaciones.estructura[0].meanDisplay.minimum, undefined, 'El mínimo se puede quitar')
  const exam = { id: 'exam', type: 'item', documentAssessment: { maxPoints: 11 } }
  const shortExam = { id: 'short', type: 'item', documentAssessment: { maxPoints: 5 } }
  const rubric = { id: 'rubric', type: 'item', rubric: { categories: [
    { id: 'a', type: 'levels', levels: [{ points: 0 }, { points: 4 }] },
    { id: 'b', type: 'range', range: { max: 6 } },
  ] } }
  const category = { id: 'calificaciones', type: 'group', children: [exam, shortExam, rubric] }
  state.localGroup.evaluaciones.resultados.student = {
    exam: { type: 'document', total: 10, manualTotal: 10 },
    short: { type: 'document', total: 4 },
    rubric: { type: 'rubric', total: 2, categories: { a: { points: 2 }, b: { points: null } } },
  }
  assert.equal(state.weightedNodeMean('student', exam), 10, 'Diez puntos en un examen de once siguen siendo un diez')
  assert.equal(state.weightedNodeMean('student', shortExam), 8, 'Una prueba sobre cinco se convierte a diez')
  assert.equal(state.weightedNodeMean('student', rubric), 5, 'Los criterios neutros no añaden puntos máximos a una rúbrica')
  const sevenPointRubric = { id: 'seven', type: 'item', rubricScaleToTen: true, rubric: { categories: [{ id: 'work', type: 'range', range: { max: 7 } }] } }
  state.localGroup.evaluaciones.resultados.student.seven = { type: 'rubric', total: 4, categories: { work: { points: 4 } } }
  assert.equal(state.formattedRubricResult('student', sevenPointRubric), '5,71', 'La rúbrica decimalizada muestra dos decimales')
  assert.equal(state.weightedNodeMean('student', sevenPointRubric), 5.71, 'La media recibe la nota decimalizada sin convertirla dos veces')
  state.localGroup.evaluaciones.resultados.student.seven.total = 7
  assert.equal(state.formattedRubricResult('student', sevenPointRubric), '10,00', 'La puntuación máxima se muestra con dos decimales')
  sevenPointRubric.rubricScaleToTen = false
  assert.equal(state.formattedRubricResult('student', sevenPointRubric), '7', 'Sin activar la opción se conserva la puntuación natural')
  assert.equal(state.weightedNodeMean('student', category), 23 / 3)
  state.localGroup.evaluaciones.resultados.student.exam = { type: 'document', total: 11, manualTotal: 11 }
  assert.equal(state.weightedNodeMean('student', exam), 11, 'El punto extra debe beneficiar a quien lo consigue')
  state.localGroup.evaluaciones.pesos.calificaciones = { exam: 2, short: 1, rubric: 1 }
  assert.equal(state.weightedNodeMean('student', category), 8.75, 'Los pesos se aplican después de normalizar cada prueba')
  assert.equal(state.weightedNodeMean('student', { id: 'outer-test', type: 'group', children: [category] }), 8.75, 'Las categorías anidadas conservan el punto extra y la precisión')
  state.localGroup.evaluaciones.resultados.student.short.total = 6
  assert.equal(state.weightedNodeMean('student', shortExam), 11, 'Una nota de examen no supera once al normalizarse')
  state.localGroup.evaluaciones.resultados.student.item = '12'
  assert.equal(state.weightedNodeMean('student', { id: 'item', type: 'item' }), 10, 'Las notas que no son exámenes quedan entre cero y diez')
  state.openTrainingDateDialog()
  state.trainingDateDraft = '2026-09-01'
  state.saveTrainingDateRange()
  assert.equal(vm.getGroup().evaluaciones.trainingStartDate, '2026-09-01', 'La fecha inicial debe acompañar a la configuración del grupo')
  assert.deepEqual(vm.getStudentChanges(), { identities: false, roster: false }, 'Moving columns must not require saving student identities')
  vm.addStudent()
  assert.deepEqual(vm.getStudentChanges(), { identities: true, roster: true }, 'Adding a student must still validate and save their identity')
  const appSource = readFileSync(resolve('src/App.vue'), 'utf8')
  const saveSource = appSource.slice(appSource.indexOf('async function saveGradebook('), appSource.indexOf('async function toggleGradebookConfiguration('))
  let identityWrites = 0
  let cloudWrites = 0
  const scope = {
    gradebookSavePromise: null, gradebookDirty: { value: true }, gradebookValid: { value: false },
    firestoreError: { value: '' }, isSavingGradebook: { value: false }, currentTeacherId: { value: 'teacher' },
    teacherGroups: { value: [{ id: 'group', alumnos: [] }] },
    gradebookRef: { value: {
      getStudentChanges: () => ({ identities: false, roster: false }), getRevision: () => 1,
      getGroup: () => ({ id: 'group', alumnos: [] }), persistLocalIdentities: async () => { identityWrites += 1 },
      markSaved: () => { scope.gradebookDirty.value = false },
    } },
    saveGroup: async (group) => { cloudWrites += 1; return group },
    scheduleGradebookAccessCodeSync: () => new Promise(() => {}),
  }
  const save = Function('scope', `with (scope) { ${saveSource}; return saveGradebook }`)(scope)
  assert.equal(await save({ includeIdentities: true }), true, 'Existing missing names cannot block a structure-only change')
  assert.equal(cloudWrites, 1)
  assert.equal(identityWrites, 0)
  scope.gradebookDirty.value = true
  scope.gradebookRef.value.getStudentChanges = () => ({ identities: true, roster: true })
  assert.equal(await save({ includeIdentities: true }), false, 'Invalid newly changed identities must still block their save')
  assert.equal(cloudWrites, 1)
  const rubricDefinition = {
    id: 'rubric', course: '2º ESO', subjectId: 'math', title: 'Rúbrica', shortName: 'RU',
    categories: [{ id: 'category', type: 'levels', title: 'Proceso', levels: [{ id: 'good', description: 'Bien', points: 2 }], defaultLevelId: 'good', alignment: { criterionIds: ['old'], descriptorEvidence: [] } }],
  }
  const assessed = { type: 'rubric', total: 2, categories: { category: { type: 'level', levelId: 'good', points: 2 } } }
  const rubricGroup = { id: 'rubric-group', alumnos: [], evaluaciones: { estructura: [{ id: 'rubric-item', type: 'item', nombre: 'Rúbrica', nombreCorto: 'RU', rubric: rubricDefinition }], resultados: { student: { 'rubric-item': assessed } }, pesos: {} } }
  const rubricVm = renderer.createApp(component, { group: rubricGroup, configurationMode: true }).mount({})
  await nextTick()
  const rubricState = rubricVm.$.setupState
  const oldLoader = globalThis.__testLoadRubric
  try {
    const latest = structuredClone(rubricDefinition)
    latest.categories[0].alignment = { criterionIds: ['new'], descriptorEvidence: [{ descriptorId: 'new-descriptor', strength: 'medium' }] }
    globalThis.__testLoadRubric = async () => latest
    rubricState.openNodeEditDialog(rubricState.findNode('rubric-item').node)
    await rubricState.reloadNodeRubric()
    assert.equal(rubricState.findNode('rubric-item').node.rubric.categories[0].alignment.criterionIds[0], 'old', 'Recargar prepara el cambio sin aplicarlo antes de guardar')
    rubricState.saveNodeEdit()
    assert.equal(rubricState.findNode('rubric-item').node.rubric.categories[0].alignment.criterionIds[0], 'new')
    assert.deepEqual(rubricState.localGroup.evaluaciones.resultados.student['rubric-item'], assessed, 'La recarga conserva el resultado y los niveles guardados')
    const incompatible = structuredClone(latest)
    incompatible.categories[0].levels[0].points = 3
    globalThis.__testLoadRubric = async () => incompatible
    rubricState.openNodeEditDialog(rubricState.findNode('rubric-item').node)
    await rubricState.reloadNodeRubric()
    assert.match(rubricState.rubricReloadError, /incompatibles/, 'Se avisa si cambian los puntos')
    assert.equal(rubricState.rubricReloadCandidate, null)
    assert.equal(rubricState.findNode('rubric-item').node.rubric.categories[0].levels[0].points, 2)
    assert.deepEqual(rubricState.localGroup.evaluaciones.resultados.student['rubric-item'], assessed)
  } finally {
    globalThis.__testLoadRubric = oldLoader
  }
  const calendar = { types: [{ id: 'start', eventKey: 'inicio-curso', lectivo: true }, { id: 'end', eventKey: 'fin-curso', lectivo: true }, { id: 'holiday', lectivo: false }], days: { '2026-11-01': 'start', '2026-11-30': 'holiday', '2026-12-31': 'end' } }
  const newItemGroup = { id: 'new-item-group', subjectId: 'math', horario: [0, 1, 2, 3, 4].map((dia) => ({ dia, tramo: 0, subjectId: 'math' })), alumnos: [], evaluaciones: { estructura: [], resultados: {}, pesos: {} } }
  const newItemVm = renderer.createApp(component, { group: newItemGroup, calendar, configurationMode: true }).mount({})
  await nextTick()
  const newItemState = newItemVm.$.setupState
  await newItemState.openItemDialog()
  newItemState.rubrics = [rubricDefinition]
  newItemState.chooseItemRubric(rubricDefinition)
  newItemState.itemForm.rubricScaleToTen = true
  newItemState.itemForm.programmingDate = '2026-11-29'
  newItemState.addItem()
  assert.equal(newItemState.visibleStructure.length, 0, 'Un domingo no se puede añadir un ítem')
  assert.equal(newItemState.isTeachingDate(new Date(2026, 10, 30)), false, 'El festivo está deshabilitado')
  assert.equal(newItemState.isTeachingDate(new Date(2026, 11, 1)), true, 'El día de clase está habilitado')
  newItemState.itemForm.programmingDate = '2026-12-01'
  newItemState.addItem()
  assert.equal(newItemState.visibleStructure.length, 1, 'Una rúbrica creada en el cuaderno aparece inmediatamente aunque tenga fecha y aún no esté evaluada')
  const addedRubric = newItemState.visibleStructure[0]
  assert.equal(addedRubric.rubric.id, 'rubric')
  assert.equal(addedRubric.rubricScaleToTen, true, 'La opción se guarda en el ítem')
  assert.equal(addedRubric.programming.date, '2026-12-01')
  assert.equal(addedRubric.programming.source, 'gradebook')
  newItemState.localGroup.evaluaciones.estructura.push({ ...JSON.parse(JSON.stringify(addedRubric)), id: 'scheduled', programming: { date: '2026-11-29', instrumentId: 'programmed-rubric' } })
  assert.deepEqual(newItemState.visibleStructure.map((item) => item.id), [addedRubric.id], 'Una actividad añadida desde la programación sigue oculta hasta evaluarse')
  newItemState.localGroup.evaluaciones.resultados.student = { scheduled: { type: 'rubric', evaluatedAt: '2026-11-29T12:00:00Z' } }
  assert.ok(newItemState.visibleStructure.some((item) => item.id === 'scheduled'), 'La actividad programada aparece cuando se evalúa')
  const reopened = renderer.createApp(component, { group: newItemVm.getGroup(), configurationMode: true }).mount({})
  await nextTick()
  assert.ok(reopened.$.setupState.visibleStructure.some((item) => item.id === addedRubric.id), 'La rúbrica añadida sigue visible después de guardar y reabrir el grupo')
  assert.equal(reopened.$.setupState.findNode(addedRubric.id).node.rubricScaleToTen, true, 'La opción persiste al reabrir el cuaderno')
  const dragGroup = { id: 'drag-group', alumnos: [], evaluaciones: { estructura: [
    { id: 'outer', type: 'group', nivel: 1, children: [
      { id: 'inner', type: 'group', nivel: 2, children: [
        { id: 'one', type: 'item', nombre: 'Uno' }, { id: 'two', type: 'item', nombre: 'Dos' }, { id: 'three', type: 'item', nombre: 'Tres' },
      ] },
      { id: 'direct', type: 'item', nombre: 'Directo' },
    ] },
    { id: 'root-item', type: 'item', nombre: 'Fuera' },
  ], resultados: { student: { one: '7', two: '8' } }, pesos: { inner: { one: 20, two: 30 } } } }
  const dragVm = renderer.createApp(component, { group: dragGroup, configurationMode: true }).mount({})
  await nextTick()
  const fusionGroup = { id: 'fusion-group', alumnos: [], evaluaciones: { estructura: [
    { id: 'first', type: 'group', nivel: 2, nombre: 'Primera', children: [{ id: 'first-item', type: 'item', nombre: 'Uno' }] },
    { id: 'second', type: 'group', nivel: 2, nombre: 'Segunda', children: [{ id: 'second-item', type: 'item', nombre: 'Dos' }] },
  ], resultados: { student: { 'first-item': '7', 'second-item': '8' } }, pesos: { first: { 'first-item': 50 }, second: { 'second-item': 80 } } } }
  const fusionVm = renderer.createApp(component, { group: fusionGroup, configurationMode: true }).mount({})
  await nextTick()
  const fusion = fusionVm.$.setupState
  fusion.draggedNode = { id: 'second', type: 'group', nivel: 2 }
  fusion.performDrop(fusion.findNode('first').node)
  assert.equal(fusion.fusionDialog, true, 'Dos categorías intermedias independientes abren la creación de una categoría superior')
  fusion.fusionForm.nombre = 'Primera evaluación'
  fusion.fusionForm.nombreCorto = 'EV1'
  fusion.confirmFusion()
  const createdCategory = fusion.localGroup.evaluaciones.estructura[0]
  assert.equal(createdCategory.nivel, 1)
  assert.deepEqual(createdCategory.children.map((item) => item.id), ['first', 'second'])
  assert.equal(fusion.localGroup.evaluaciones.resultados.student['second-item'], '8', 'Reunir categorías conserva sus calificaciones')
  assert.equal(fusion.localGroup.evaluaciones.pesos.second['second-item'], 80, 'Reunir categorías conserva sus pesos internos')
  fusion.draggedNode = { id: 'second-item', type: 'item', nivel: 3 }
  fusion.performDrop(createdCategory)
  assert.deepEqual(fusion.localGroup.evaluaciones.estructura.map((node) => node.id), ['second-item', createdCategory.id], 'Un ítem de una subcategoría queda inmediatamente a la izquierda de la categoría principal')
  assert.equal(fusion.findNode('second').node.children.length, 0, 'La categoría de origen se conserva aunque quede vacía')
  assert.equal(fusion.localGroup.evaluaciones.resultados.student['second-item'], '8', 'Moverlo no modifica su calificación')
  fusion.draggedNode = { id: 'first-item', type: 'item', nivel: 3 }
  fusion.performDrop(createdCategory)
  assert.deepEqual(fusion.localGroup.evaluaciones.estructura.map((node) => node.id), ['second-item', 'first-item', createdCategory.id], 'Cada ítem se inserta inmediatamente antes de la categoría')
  const positionVm = renderer.createApp(component, { group: dragGroup, configurationMode: true }).mount({})
  await nextTick()
  const position = positionVm.$.setupState
  position.draggedNode = { id: 'root-item', type: 'item', nivel: 3 }
  position.performDrop(position.findNode('outer').node)
  assert.deepEqual(position.localGroup.evaluaciones.estructura.map((item) => item.id), ['root-item', 'outer'], 'Un ítem independiente queda antes de la categoría principal')
  position.performDrop(position.findNode('inner').node)
  assert.deepEqual(position.findNode('outer').node.children.map((item) => item.id), ['root-item', 'inner', 'direct'], 'Al soltarlo sobre una categoría intermedia se inserta como hermano anterior')
  assert.deepEqual(position.headerLayout.resultColumns.map((cell) => cell.node.id), ['root-item', 'one', 'two', 'three', 'inner', 'direct', 'outer'], 'El orden visual coincide con el orden al arrastrar')
  assert.equal(position.localGroup.evaluaciones.resultados.student.one, '7', 'El movimiento conserva las calificaciones')
  const innerGroup = position.findNode('outer').node
  innerGroup.children.push({ id: 'pizarra', type: 'group', nivel: 2, nombre: 'Pizarra 1', nombreCorto: 'P1', children: [{ id: 'pizarra-item', type: 'item', nombre: 'Pizarra' }] })
  position.localGroup.evaluaciones.pesos.outer = { inner: 30, pizarra: 70 }
  position.localGroup.evaluaciones.pesos.outer['root-item'] = 0
  position.localGroup.evaluaciones.pesos.outer.direct = 0
  assert.equal(position.subcategoryWeightLabel(position.findNode('inner').node), '30 %', 'Se muestra el peso relativo de cada subcategoría')
  assert.equal(position.subcategoryWeightLabel(position.findNode('pizarra').node), '70 %')
  assert.equal(position.subcategoryWeightLabel(position.findNode('direct').node), '0 %', 'También se muestra el peso de los ítems sin hijos')
  position.localGroup.evaluaciones.resultados.student['pizarra-item'] = '8'
  position.draggedNode = { id: 'pizarra', type: 'group', nivel: 2 }
  position.performDrop(position.findNode('inner').node)
  assert.deepEqual(innerGroup.children.map((item) => item.id), ['root-item', 'pizarra', 'inner', 'direct'], 'Una subcategoría se coloca inmediatamente antes de su hermana')
  assert.deepEqual(position.headerLayout.rows[1].filter((cell) => cell.kind === 'group').map((cell) => cell.node.id), ['pizarra', 'inner'], 'La cabecera refleja el nuevo orden')
  assert.equal(position.localGroup.evaluaciones.pesos.outer.pizarra, 70, 'Reordenar conserva los pesos')
  assert.equal(position.localGroup.evaluaciones.resultados.student['pizarra-item'], '8', 'Reordenar conserva las calificaciones')
  position.draggedNode = { id: 'inner', type: 'group', nivel: 2 }
  position.performDrop(position.findNode('pizarra').node)
  assert.deepEqual(innerGroup.children.map((item) => item.id), ['root-item', 'inner', 'pizarra', 'direct'], 'También funciona al mover la categoría en la otra dirección')
  position.draggedNode = { id: 'pizarra', type: 'group', nivel: 2 }
  position.performDrop(position.findNode('root-item').node)
  assert.deepEqual(innerGroup.children.map((item) => item.id), ['pizarra', 'root-item', 'inner', 'direct'], 'Una categoría puede colocarse antes de un ítem hermano')
  position.draggedNode = { id: 'pizarra', type: 'group', nivel: 2 }
  position.performDrop(position.findNode('direct').node)
  assert.deepEqual(innerGroup.children.map((item) => item.id), ['root-item', 'inner', 'pizarra', 'direct'], 'Una categoría puede moverse en cualquier dirección sobre un ítem')
  const columns = position.headerLayout.resultColumns.map((cell) => cell.node.id)
  assert.equal(columns.indexOf('direct'), columns.indexOf('pizarra') + 1, 'La media no se intercala entre la categoría y el ítem destino')
  position.draggedNode = { id: 'direct', type: 'item', nivel: 3 }
  position.performDrop(position.findNode('pizarra').node)
  assert.deepEqual(innerGroup.children.map((item) => item.id), ['root-item', 'inner', 'direct', 'pizarra'], 'El ítem hermano también puede ir antes de la categoría')
  const drag = dragVm.$.setupState
  drag.draggedNode = { id: 'three', type: 'item', nivel: 3 }
  drag.performDrop(drag.findNode('one').node)
  assert.deepEqual(drag.findNode('inner').node.children.map((item) => item.id), ['three', 'one', 'two'], 'En la misma categoría se inserta antes del destino')
  assert.equal(drag.fusionDialog, false, 'Reordenar no crea una categoría nueva')
  drag.draggedNode = { id: 'one', type: 'item', nivel: 3 }
  drag.performDrop(drag.findNode('two').node)
  assert.deepEqual(drag.findNode('inner').node.children.map((item) => item.id), ['three', 'one', 'two'], 'Un elemento ya anterior queda en su posición')
  const savedDocument = globalThis.document
  try {
    globalThis.document = { elementFromPoint: () => ({ closest: (selector) => selector === '[data-gradebook-root-target]' ? {} : null }) }
    drag.draggedNode = { id: 'two', type: 'item', nivel: 3 }
    drag.touchDrag = { startX: 0, startY: 0, active: false, label: 'Dos' }
    drag.movePointerDrag({ clientX: 20, clientY: 20, preventDefault() {} })
    assert.equal(drag.dropTargetId, '__gradebook-root__', 'La cabecera de alumnos acepta la salida del grupo')
    drag.performDrop({ type: 'root' })
    assert.equal(drag.findNode('two').parent, null)
    assert.equal(drag.localGroup.evaluaciones.resultados.student.two, '8', 'Sacar un ítem conserva su calificación')
    const rootItemElement = { dataset: { gradebookNodeId: 'root-item' } }
    globalThis.document = { elementFromPoint: () => ({ closest: (selector) => selector === '[data-gradebook-node-id]' ? rootItemElement : null }) }
    drag.draggedNode = { id: 'direct', type: 'item', nivel: 3 }
    drag.touchDrag = { startX: 0, startY: 0, active: false, label: 'Directo' }
    drag.movePointerDrag({ clientX: 20, clientY: 20, preventDefault() {} })
    assert.equal(drag.dropTargetId, '__gradebook-root__', 'La cabecera de un ítem independiente también permite salir de la categoría')
    drag.performDrop({ type: 'root' })
    assert.equal(drag.findNode('direct').parent, null)
    globalThis.document = { elementFromPoint: () => ({ closest: (selector) => selector === '[data-gradebook-root-target]' ? {} : null }) }
    drag.draggedNode = { id: 'inner', type: 'group', nivel: 2 }
    drag.touchDrag = { startX: 0, startY: 0, active: false, label: 'Grupo' }
    drag.movePointerDrag({ clientX: 20, clientY: 20, preventDefault() {} })
    assert.equal(drag.dropTargetId, '__gradebook-root__', 'También se acepta un grupo de segundo nivel')
    drag.performDrop({ type: 'root' })
    assert.equal(drag.findNode('inner').parent, null)
    assert.deepEqual(drag.findNode('inner').node.children.map((item) => item.id), ['three', 'one'], 'Sacar una categoría conserva sus ítems')
    assert.equal(drag.localGroup.evaluaciones.pesos.inner.one, 20, 'Sacar una categoría conserva sus pesos')
  } finally {
    globalThis.document = savedDocument
  }
  console.log('La agrupación de columnas no modifica identidades; añadir alumnos sí.')
} finally {
  console.warn = oldWarn
  unlinkSync(runtimePath)
}
