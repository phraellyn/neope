<script setup>
defineProps({
  modelValue: { type: Number, default: 0 },
  variations: { type: Array, default: () => [] },
  compact: { type: Boolean, default: false },
  showPublication: { type: Boolean, default: false },
  publicationRoot: { type: Boolean, default: false },
  readiness: { type: Array, default: () => [] },
})

const emit = defineEmits(['update:modelValue'])
</script>

<template>
  <div
    class="exercise-variant-bar"
    :class="{ 'exercise-variant-bar-compact': compact }"
    aria-label="Versión del ejercicio"
  >
    <button
      v-for="version in variations.length + 1"
      :key="version - 1"
      type="button"
      class="exercise-variant-option"
      :class="{ 'exercise-variant-option-active': modelValue === version - 1, 'exercise-variant-option-original': version === 1, 'exercise-variant-option-published': version > 1 && showPublication && variations[version - 2].studentTrainingPublished === true, 'exercise-variant-option-unpublished': version > 1 && showPublication && variations[version - 2].studentTrainingPublished !== true, 'exercise-variant-option-incomplete': readiness[version - 1]?.complete === false }"
      :title="`${version === 1 ? 'Ejercicio original' : `Variante ${version - 1}`}${showPublication ? ((version === 1 ? publicationRoot : (variations[version - 2].studentTrainingPublished === true)) ? ' · publicada' : ' · sin publicar') : ''}${readiness[version - 1]?.complete === false ? ` · Falta: ${(readiness[version - 1].missing || ['datos']).join(', ')}` : ''}`"
      :aria-label="`${version === 1 ? 'Ejercicio original' : `Variación ${version - 1}`}${showPublication ? ((version === 1 ? publicationRoot : (variations[version - 2].studentTrainingPublished === true)) ? ', publicada' : ', sin publicar') : ''}${readiness[version - 1]?.complete === false ? `, falta: ${(readiness[version - 1].missing || ['datos']).join(', ')}` : ''}`"
      :aria-pressed="modelValue === version - 1"
      @click.stop="emit('update:modelValue', version - 1)"
    />
  </div>
</template>

<style scoped>
.exercise-variant-bar {
  display: flex;
  min-width: 0;
  min-height: 26px;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  padding: 3px 8px;
  border-top: 1px solid rgba(48, 82, 124, .12);
  border-bottom: 1px solid rgba(48, 82, 124, .12);
  background: #f3f7fc;
}

.exercise-variant-option {
  position: relative;
  display: block;
  width: 13px;
  height: 13px;
  aspect-ratio: 1;
  box-sizing: border-box;
  flex: 0 0 13px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  outline: 0;
  background: transparent;
  color: #486f9d;
  cursor: pointer;
  transition: color .15s ease;
}

.exercise-variant-option::before {
  content: '';
  position: absolute;
  inset: 0;
  margin: auto;
  width: 7px;
  height: 7px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: currentColor;
}

.exercise-variant-option:focus-visible {
  outline: 2px solid #315f9e;
  outline-offset: 1px;
}

.exercise-variant-option-active::after {
  content: '';
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border: 1px solid #315f9e;
  border-radius: 50%;
}
.exercise-variant-option-original { color: #1b1b1b; }
.exercise-variant-option-published { color: #5686c2; }
.exercise-variant-option-unpublished { color: #b9c9dc; }
.exercise-variant-option-incomplete { color: #cf7100; }
.exercise-variant-option-original.exercise-variant-option-incomplete { color: #bd2836; }

.exercise-variant-bar-compact {
  min-height: 23px;
  padding: 2px 6px;
}
</style>
