<script setup>
import MathText from './MathText.vue'
import DocumentScoreEditor from './DocumentScoreEditor.vue'
import { newDocumentAssessment, resetDocumentScore, setManualDocumentScore, toggleDocumentAchievement } from '../utils/documentAssessmentScore'
import { computed, ref, watch } from 'vue'
import DocumentAssessmentMatrix from './DocumentAssessmentMatrix.vue'
import RubricAlignmentBadges from './RubricAlignmentBadges.vue'
import { loadDocumentAssessmentExercises } from '../services/documentAssessmentLoader'
import {
  createRubricAssessment,
  rubricRangeValues,
  setRubricCategoryScore,
} from '../utils/rubricAssessment'
import { showAppErrorToast } from '../composables/useAppErrorToast'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  item: { type: Object, default: null },
  student: { type: Object, default: null },
  result: { type: [Object, String, Number], default: null },
})

const emit = defineEmits(['update:modelValue', 'save'])
const localResult = ref(null)
const exercises = ref([])
const loading = ref(false)
const changed = ref(false)
// La matriz no depende del alumno, solo del documento evaluable. Mantener una
// única matriz activa evita reconstruirla y volver a montar sus PDF al pasar
// de un alumno a otro en el aula, sin retener recursos de documentos antiguos.
let activeDocumentMatrix = null
const dialog = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})
const isRubric = computed(() => Boolean(props.item?.rubric))
const isMerits = computed(() => Boolean(props.item?.merits))
const isDocument = computed(() => Boolean(props.item?.documentAssessment))
const selectedAchievementIds = computed(() => new Set(localResult.value?.selectedAchievementIds || []))
const total = computed(() => Number(localResult.value?.total) || 0)

const clone = (value) => value === undefined || value === null ? null : JSON.parse(JSON.stringify(value))

function documentMatrixKey(item) {
  const assessment = item?.documentAssessment || {}
  return assessment.documentId ? `${assessment.documentId}:${item?.id || ''}` : ''
}

async function initialize() {
  changed.value = false
  if (isMerits.value) {
    exercises.value = []
    const transactions = Array.isArray(props.result?.transactions) ? clone(props.result.transactions) : []
    localResult.value = {
      type: 'merits',
      schemaVersion: 1,
      transactions,
      total: transactions.reduce((sum, entry) => sum + (Number(entry?.points) || 0), 0),
    }
    return
  }
  if (isRubric.value) {
    exercises.value = []
    localResult.value = createRubricAssessment(
      props.item.rubric,
      props.result?.type === 'rubric' ? clone(props.result) : null,
    )
    return
  }
  if (isDocument.value) {
    localResult.value = props.result?.type === 'document'
      ? clone(props.result)
      : newDocumentAssessment(props.result)
    const matrixKey = documentMatrixKey(props.item)
    if (matrixKey && activeDocumentMatrix?.key === matrixKey) {
      // No vaciamos `exercises`: si Vuetify conserva el diálogo montado, los
      // visores PDF permanecen intactos; si no, al menos reutilizan la matriz.
      exercises.value = activeDocumentMatrix.exercises
      return
    }
    exercises.value = []
    loading.value = true
    try {
      const loadedExercises = await loadDocumentAssessmentExercises(props.item)
      activeDocumentMatrix = { key: matrixKey, exercises: loadedExercises }
      exercises.value = loadedExercises
    } catch (error) {
      showAppErrorToast(error?.message || 'No se ha podido abrir la matriz de evaluación.')
      dialog.value = false
    } finally {
      loading.value = false
    }
  }
}

function appendMeritsTransaction(points, label, kind = 'conduct') {
  if (!localResult.value) return
  localResult.value.transactions ||= []
  localResult.value.transactions.push({
    id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    points,
    label,
    kind,
    createdAt: new Date().toISOString(),
  })
  localResult.value.total = localResult.value.transactions.reduce((sum, entry) => sum + (Number(entry?.points) || 0), 0)
  localResult.value.updatedAt = new Date().toISOString()
  changed.value = true
}

function spendMerits(cost) {
  if ((Number(localResult.value?.total) || 0) < cost || !globalThis.confirm(`¿Canjear ${cost} méritos por Premio ${cost}?`)) return
  appendMeritsTransaction(-cost, `Premio ${cost}`, 'reward')
}

function categoryScore(category) {
  return localResult.value?.categories?.[category.id] || null
}

function chooseCategoryScore(category, value) {
  if (!localResult.value) return
  setRubricCategoryScore(localResult.value, category, value)
  changed.value = true
}

function toggleAchievement(achievement) {
  if (!localResult.value) return
  toggleDocumentAchievement(localResult.value, achievement, exercises.value)
  localResult.value.updatedAt = new Date().toISOString()
  changed.value = true
}

function changeDocumentScore(value) {
  if (!localResult.value || !setManualDocumentScore(localResult.value, value)) return
  localResult.value.updatedAt = new Date().toISOString()
  changed.value = true
}

function restoreDocumentScore() {
  if (!localResult.value) return
  resetDocumentScore(localResult.value, exercises.value)
  localResult.value.updatedAt = new Date().toISOString()
  changed.value = true
}

function close() {
  if (localResult.value && (changed.value || !props.result || typeof props.result !== 'object')) {
    emit('save', clone(localResult.value))
  }
  dialog.value = false
}

watch(() => props.modelValue, (open) => {
  if (open) void initialize()
})
</script>

<template>
  <v-dialog v-model="dialog" :max-width="isDocument ? 1500 : 1120" width="calc(100% - 24px)" height="calc(100dvh - 28px)" persistent>
    <v-card class="student-assessment-dialog">
      <v-card-title class="student-assessment-title">
        <div>
          <small>{{ item?.nombre }}</small>
          <strong>{{ isMerits ? 'Méritos' : isRubric ? item?.rubric?.title : student?.nombre || student?.nombreCorto || student?.id }}</strong>
          <span v-if="isRubric || isMerits">{{ student?.nombre || student?.nombreCorto || student?.id }}</span>
        </div>
        <DocumentScoreEditor v-if="isDocument" :total="total" :maximum="Number(item?.documentAssessment?.maxPoints) || 0" :manual="Number.isFinite(localResult?.manualTotal)" :disabled="loading || !localResult" @manual-score="changeDocumentScore" @reset-score="restoreDocumentScore" />
        <div v-else class="student-assessment-total"><span>Total</span><strong>{{ new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(total) }}</strong></div>
        <v-btn icon="mdi-close" rounded="circle" variant="text" aria-label="Cerrar evaluación" @click="close" />
      </v-card-title>
      <v-divider />

      <v-card-text v-if="loading" class="student-assessment-loading">
        <v-progress-circular indeterminate color="primary" />
        <span>Cargando instrumento…</span>
      </v-card-text>

      <v-card-text v-else-if="isRubric && localResult" class="student-rubric-categories">
        <article v-for="(category, categoryIndex) in item.rubric.categories" :key="category.id" class="student-rubric-category">
          <header><span>{{ categoryIndex + 1 }}</span><div><strong>{{ category.title }}</strong><small>{{ categoryScore(category)?.points === null ? 'Neutro' : `${categoryScore(category)?.points ?? 0} puntos` }}</small></div></header>
          <div v-if="category.type === 'range'" class="student-rubric-range">
            <p><MathText :text="category.range.description" /></p>
            <div class="student-rubric-buttons">
              <button v-for="points in rubricRangeValues(category)" :key="points" type="button" :class="{ selected: categoryScore(category)?.points === points }" @click="chooseCategoryScore(category, points)">{{ points }}</button>
            </div>
          </div>
          <div v-else class="student-rubric-levels">
            <button v-for="level in category.levels" :key="level.id" type="button" :class="{ selected: categoryScore(category)?.levelId === level.id }" @click="chooseCategoryScore(category, level.id)">
              <span>{{ level.points === null ? 'Neutro' : `${level.points} pt` }}</span><strong><MathText :text="level.description" /></strong>
            </button>
          </div>
          <RubricAlignmentBadges :alignment="category.alignment" />
        </article>
      </v-card-text>

      <v-card-text v-else-if="isMerits && localResult" class="student-rubric-categories">
        <article class="student-rubric-category merits-category">
          <header><span>−</span><div><strong>Convivencia y respeto</strong><small>Registra la conducta observada.</small></div></header>
          <div class="student-rubric-levels merits-options">
            <button type="button" @click="appendMeritsTransaction(-5, 'Actitud gravemente perjudicial')"><span>−5 pt</span><strong>Actitud perjudicial para la convivencia, el aula o falta grave de respeto.</strong></button>
            <button v-for="points in [-5, -3, -1]" :key="points" type="button" @click="appendMeritsTransaction(points, 'Actitud molesta o falta de respeto')"><span>{{ points }} pt</span><strong>Actitud molesta para el aula o falta de respeto.</strong></button>
          </div>
        </article>
        <article class="student-rubric-category merits-category merits-positive">
          <header><span>+</span><div><strong>Iniciativa y colaboración</strong><small>Reconoce contribuciones positivas a la comunidad.</small></div></header>
          <div class="student-rubric-levels merits-options">
            <button v-for="points in [1, 2, 3]" :key="points" type="button" @click="appendMeritsTransaction(points, 'Iniciativa de ayuda')"><span>+{{ points }} pt</span><strong>Iniciativa que ayuda a compañeros, profesor o comunidad educativa.</strong></button>
          </div>
        </article>
        <article class="student-rubric-category merits-rewards">
          <header><span>★</span><div><strong>Canjear méritos</strong><small>El premio se registra como un descuento en el acumulado.</small></div></header>
          <div class="student-rubric-buttons">
            <button v-for="cost in [5, 10, 15, 20]" :key="cost" type="button" :disabled="Number(localResult.total) < cost" @click="spendMerits(cost)">Premio {{ cost }}</button>
          </div>
        </article>
      </v-card-text>

      <v-card-text v-else-if="isDocument" class="student-document-matrix">
        <DocumentAssessmentMatrix
          :exercises="exercises"
          :selected-achievement-ids="selectedAchievementIds"
          :alignment="item?.documentAssessment?.alignment || null"
          :title="''"
          selectable
          @toggle-achievement="toggleAchievement"
        />
      </v-card-text>

      <v-divider />
      <v-card-actions class="px-6 py-3"><v-spacer /><v-btn color="primary" variant="flat" @click="close">Cerrar</v-btn></v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.student-assessment-dialog { display: flex; height: 100%; min-height: 0; flex-direction: column; overflow: hidden; }
.student-assessment-title { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 16px; color: #315f94; }
.student-assessment-title > div:first-child { display: grid; min-width: 0; gap: 1px; }
.student-assessment-title small, .student-assessment-title span { color: #7a8ea7; font-size: .73rem; }
.student-assessment-total { display: grid; justify-items: end; }
.student-assessment-total span { font-size: .66rem; text-transform: uppercase; }
.student-assessment-loading { display: grid; flex: 1; place-content: center; justify-items: center; gap: 10px; }
.student-rubric-categories { min-height: 0; flex: 1; overflow: auto; display: grid; align-content: start; gap: 10px; padding: 14px; }
.student-rubric-category { display: grid; gap: 10px; padding: 12px; border: 1px solid #d7e1ed; border-radius: 7px; }
.student-rubric-category > header { display: flex; align-items: center; gap: 10px; color: #315f94; }
.student-rubric-category > header > span { width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; color: #fff; background: #477bb4; }
.student-rubric-category > header div { display: grid; }
.student-rubric-category small { color: #7c8fa0; }
.student-rubric-range { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; }
.student-rubric-range p { margin: 0; }
.student-rubric-buttons, .student-rubric-levels { display: flex; flex-wrap: wrap; gap: 7px; }
.student-rubric-buttons button { min-width: 34px; height: 34px; border: 1px solid #bdccdc; border-radius: 17px; color: #315f94; background: #f3f7fa; }
.student-rubric-levels button { flex: 1 1 180px; min-height: 62px; display: grid; gap: 4px; padding: 9px; border: 1px solid #cbd8e6; border-radius: 7px; color: #466688; background: #f7f9fc; text-align: left; }
.student-rubric-buttons button.selected, .student-rubric-levels button.selected { border-color: #315f94; color: #fff; background: #315f94; }
.student-rubric-levels button span { font-size: .7rem; font-weight: 800; }
.merits-category > header > span { background: #8c3d4d; }.merits-positive > header > span { background: #357a55; }.merits-rewards > header > span { background: #9d7731; }
.merits-options { grid-template-columns: repeat(auto-fit, minmax(185px, 1fr)); }
.merits-rewards .student-rubric-buttons { padding: 0; }.merits-rewards .student-rubric-buttons button { padding-inline: 11px; font-weight: 800; }.merits-rewards .student-rubric-buttons button:disabled { opacity: .42; cursor: default; }
.student-document-matrix { min-height: 0; flex: 1; padding: 0; overflow: hidden; }
@media (max-width: 700px) { .student-assessment-title { gap: 7px; padding-inline: 10px; } .student-rubric-range { grid-template-columns: 1fr; } }
</style>
