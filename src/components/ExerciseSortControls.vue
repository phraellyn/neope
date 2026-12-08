<script setup>
defineProps({ modelValue: { type: String, default: '' } })
const emit = defineEmits(['update:modelValue'])
const options = [
  { value: 'updated', icon: 'mdi-clock-outline', title: 'Más recientes primero' },
  { value: 'course', icon: 'mdi-school-outline', title: 'Ordenar por curso' },
  { value: 'score', icon: 'mdi-numeric', title: 'Mayor puntuación primero' },
]
</script>

<template>
  <div class="exercise-map-sort-controls" role="group" aria-label="Ordenar ejercicios">
    <v-tooltip v-for="option in options" :key="option.value" :text="option.title" location="start">
      <template #activator="{ props }"><v-btn v-bind="props" :icon="option.icon" variant="text" class="exercise-map-status-button" :class="{ 'exercise-map-sort-active': modelValue === option.value }" :aria-label="option.title" :aria-pressed="modelValue === option.value" @click="emit('update:modelValue', modelValue === option.value ? '' : option.value)" /></template>
    </v-tooltip>
  </div>
</template>
