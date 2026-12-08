<script setup>
import { computed, reactive, ref, watch } from 'vue'
import lomloeMathLaw from '../data/lomloeMathLaw.json'
import { criterionStrength, criterionDescriptorIds } from '../utils/criterionEvidence'
import { clearCurricularAlignments, hasCurricularAlignment } from '../utils/curricularAlignment'
import { loadSubjectLaw } from '../services/rubricRepository'
import { assessmentSectionTotal as total, isValidAssessmentSection as validSection, normalizedAssessmentSections } from '../utils/documentAssessmentEditor'
import RubricAlignmentBadges from './RubricAlignmentBadges.vue'

const props = defineProps({ sections: { type: Array, required: true }, subjectId: { type: String, default: '' }, alignment: { type: Object, default: null } })
const emit = defineEmits(['save', 'cancel', 'update:sections', 'update:alignment'])
const copy = (value) => JSON.parse(JSON.stringify(value))
const emptyAlignment = () => ({ criterionIds: [], criterionEvidence: [], descriptorEvidence: [], source: 'manual' })
const sections = reactive(copy(props.sections))
const alignment = ref(props.alignment ? copy(props.alignment) : null)
const alignmentDialog = ref(false)
const alignmentDraft = ref(emptyAlignment())
const clearLegacyOnAccept = ref(false)
watch(sections, () => emit('update:sections', copy(sections)), { deep: true, flush: 'sync' })
watch(alignment, (value) => emit('update:alignment', value ? copy(value) : null), { deep: true, flush: 'sync' })
const loadedLaw = ref(null)
const law = computed(() => loadedLaw.value || lomloeMathLaw.subjects?.[{
  '1eso-refuerzo-matematicas': '1eso-matematicas',
  '2eso-refuerzo-matematicas': '2eso-matematicas',
}[props.subjectId] || props.subjectId] || {})
let lawRequest = 0
watch(() => props.subjectId, async (subjectId) => {
  const request = ++lawRequest
  loadedLaw.value = null
  if (!subjectId) return
  try {
    const result = await loadSubjectLaw(subjectId)
    if (request === lawRequest) loadedLaw.value = result
  } catch {
    // El catálogo incluido permite seguir trabajando si falla la conexión.
  }
}, { immediate: true })
const competencies = computed(() => law.value.specificCompetencies || [])
const criteria = computed(() => [...new Map([...(law.value.evaluationCriteria || []), ...competencies.value.flatMap((competency) => (competency.criteria || []).map((criterion) => ({ ...criterion, competenceId: criterion.competenceId || competency.id })))].map((criterion) => [criterion.id, criterion])).values()])
const criterionOptions = computed(() => criteria.value.map((criterion) => ({ value: criterion.id, title: `${criterion.code} · ${criterion.description}` })))
const valid = computed(() => sections.every(validSection))
const legacyAchievements = computed(() => sections.flatMap((section) => section.achievements || []))
const hasLegacyAlignments = computed(() => legacyAchievements.value.some((achievement) => hasCurricularAlignment(achievement.alignment)))
function add(section) {
  section.achievements.push({ id: globalThis.crypto.randomUUID(), description: '', points: 0, alignment: emptyAlignment() })
}
function openAlignment() {
  alignmentDraft.value = alignment.value ? copy(alignment.value) : emptyAlignment()
  clearLegacyOnAccept.value = false
  alignmentDialog.value = true
}
function clearAlignmentDraft() {
  alignmentDraft.value = emptyAlignment()
  clearLegacyOnAccept.value = true
}
function setCriteria(ids) {
  const selected = [...new Set(ids || [])]
  const previous = alignmentDraft.value
  alignmentDraft.value = {
    criterionIds: selected,
    criterionEvidence: selected.map((id) => ({ criterionId: id, strength: criterionStrength(previous, id, criterionDescriptorIds(law.value, id)) || 'medium' })),
    descriptorEvidence: [],
    source: 'manual',
  }
}
function strengthFor(id) { return criterionStrength(alignmentDraft.value, id, criterionDescriptorIds(law.value, id)) || 'medium' }
function setStrength(id, strength) {
  const current = alignmentDraft.value
  alignmentDraft.value = { ...current, criterionEvidence: [...(current.criterionEvidence || []).filter((item) => item.criterionId !== id), { criterionId: id, strength }], source: 'manual' }
}
function acceptAlignment() {
  if (clearLegacyOnAccept.value) clearCurricularAlignments(legacyAchievements.value)
  alignment.value = copy(alignmentDraft.value)
  alignmentDialog.value = false
}
function save() {
  const normalized = normalizedAssessmentSections(sections)
  if (normalized) emit('save', { sections: normalized, alignment: alignment.value ? copy(alignment.value) : null })
}
</script>

<template>
  <div class="matrix-editor">
    <header class="matrix-editor-toolbar"><strong><v-icon icon="mdi-pencil-outline" size="18" /> Editar matriz de evaluación</strong><v-spacer /><v-btn size="small" variant="tonal" color="primary" prepend-icon="mdi-link-variant" @click="openAlignment">Vinculación curricular</v-btn><v-tooltip text="Guardar cambios" location="bottom"><template #activator="{ props }"><v-btn v-bind="props" icon="mdi-content-save-outline" variant="text" size="small" aria-label="Guardar cambios" :disabled="!valid || !sections.length" @click="save" /></template></v-tooltip><v-btn icon="mdi-close" size="small" variant="text" aria-label="Cerrar editor" @click="emit('cancel')" /></header>
    <div class="matrix-editor-body">
      <div class="matrix-editor-global-alignment"><strong>Vinculación curricular de la prueba</strong><RubricAlignmentBadges v-if="hasCurricularAlignment(alignment)" :alignment="alignment" /><span v-else>Sin vinculación global</span></div>
      <p v-if="!alignment && hasLegacyAlignments" class="matrix-editor-hint">Esta prueba conserva vinculaciones antiguas por logro. Al elegir una vinculación global, esta tendrá prioridad.</p>
      <p class="matrix-editor-hint">Modifica los logros de este documento. Los puntos van de 0,25 en 0,25 y deben sumar el total del apartado. Las notas guardadas no se recalculan automáticamente.</p>
      <div v-for="section in sections" :key="`${section.blockId}:${section.segmentId}`" class="matrix-editor-section">
        <header class="matrix-editor-section-heading"><strong>{{ section.exerciseLabel }} · {{ section.label }}</strong><span :class="{ invalid: !validSection(section) }">{{ total(section).toLocaleString('es-ES') }} / {{ section.maximum.toLocaleString('es-ES') }} pt</span></header>
        <div v-for="(achievement, index) in section.achievements" :key="achievement.id || index" class="matrix-editor-achievement">
          <div class="matrix-editor-row">
            <v-textarea v-model="achievement.description" label="Logro" variant="outlined" density="compact" rows="1" auto-grow hide-details />
            <v-text-field v-model="achievement.points" label="Puntos" type="number" min="0" step="0.25" variant="outlined" density="compact" hide-details />
            <v-btn icon="mdi-delete-outline" variant="text" size="small" color="error" aria-label="Eliminar logro" @click="section.achievements.splice(index, 1)" />
          </div>
        </div>
        <v-btn size="small" variant="text" prepend-icon="mdi-plus" @click="add(section)">Añadir logro</v-btn>
        <p v-if="!validSection(section)" class="matrix-editor-error">Completa los textos y usa puntos en múltiplos de 0,25 hasta alcanzar el total.</p>
      </div>
      <div v-if="!sections.length" class="matrix-editor-hint">No hay ejercicios en la matriz.</div>
    </div>
    <v-dialog v-model="alignmentDialog" max-width="700">
      <v-card>
        <v-card-title>Vinculación curricular de la prueba</v-card-title>
        <v-card-text class="matrix-editor-link-dialog">
          <p>La puntuación total de la prueba se asociará a los criterios seleccionados.</p>
          <v-select :model-value="alignmentDraft.criterionIds || []" :items="criterionOptions" label="Criterios de evaluación" multiple chips closable-chips variant="outlined" density="compact" hide-details :disabled="!criteria.length" @update:model-value="setCriteria" />
          <p v-if="!criteria.length" class="matrix-editor-error">No hay criterios disponibles para la asignatura seleccionada.</p>
          <p v-if="clearLegacyOnAccept" class="matrix-editor-hint">Al aceptar se borrarán también las vinculaciones antiguas por logro.</p>
          <div v-for="criterionId in alignmentDraft.criterionIds || []" :key="criterionId" class="matrix-editor-evidence">
            <span :title="criteria.find(item => item.id === criterionId)?.description">{{ criteria.find(item => item.id === criterionId)?.code || criterionId }}</span>
            <v-btn-toggle :model-value="strengthFor(criterionId)" density="compact" color="primary" @update:model-value="value => { if (value) setStrength(criterionId, value) }">
              <v-btn value="weak" size="x-small">Débil</v-btn><v-btn value="medium" size="x-small">Media</v-btn><v-btn value="strong" size="x-small">Fuerte</v-btn>
            </v-btn-toggle>
          </div>
        </v-card-text>
        <v-card-actions><v-btn variant="text" color="error" prepend-icon="mdi-link-off" :disabled="!hasCurricularAlignment(alignmentDraft) && (!hasLegacyAlignments || clearLegacyOnAccept)" @click="clearAlignmentDraft">Borrar vinculaciones</v-btn><v-spacer /><v-btn variant="text" @click="alignmentDialog = false">Cancelar</v-btn><v-btn color="primary" variant="flat" @click="acceptAlignment">Aceptar</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.matrix-editor { display: flex; flex-direction: column; height: 100%; min-height: 0; background: #fff; }
.matrix-editor-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 14px; border-bottom: 1px solid #dce4ed; color: #244b76; flex-shrink: 0; }
.matrix-editor-body { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding: 16px; }
.matrix-editor-global-alignment { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: #315981; font-size: .8rem; }.matrix-editor-global-alignment > span { color: #71839a; }
.matrix-editor-hint { color: #52677d; font-size: .84rem; margin: 0; }
.matrix-editor-section { border: 1px solid #dce4ed; border-radius: 5px; padding: 12px; }
.matrix-editor-section-heading { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 10px; color: #244b76; font-size: .9rem; }
.matrix-editor-section-heading span { white-space: nowrap; }.matrix-editor-section-heading span.invalid, .matrix-editor-error { color: #b00020; }
.matrix-editor-achievement { padding: 8px 0; border-bottom: 1px solid #edf1f5; }.matrix-editor-row { display: grid; grid-template-columns: minmax(0, 1fr) 105px 40px; gap: 8px; align-items: center; margin-bottom: 8px; }
.matrix-editor-link-dialog { display: grid; gap: 12px; }.matrix-editor-evidence { display: flex; align-items: center; gap: 10px; color: #315981; font-size: .76rem; }.matrix-editor-evidence > span { min-width: 40px; font-weight: 650; }
.matrix-editor-error { margin: 4px 0 0; font-size: .75rem; }
@media (max-width: 500px) { .matrix-editor-row { grid-template-columns: minmax(0, 1fr) 82px 36px; gap: 4px; }.matrix-editor-evidence { flex-wrap: wrap; } }
</style>
