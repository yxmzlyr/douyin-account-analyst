<script setup lang="ts">
defineProps<{ modelValue: boolean; label?: string }>()
const emit = defineEmits<{ 'update:modelValue': [boolean] }>()
</script>

<template>
  <button
    type="button"
    class="switch"
    :class="{ on: modelValue }"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="label"
    @click="emit('update:modelValue', !modelValue)"
  >
    <span class="knob" />
  </button>
</template>

<style scoped>
.switch {
  width: 38px;
  height: 22px;
  border-radius: 99px;
  background: var(--line-strong);
  padding: 2px;
  transition: background 0.2s var(--ease);
  flex: none;
}

.switch.on {
  background: var(--accent);
}

.knob {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(28, 27, 25, 0.2);
  transition: transform 0.2s var(--ease);
}

.switch.on .knob {
  transform: translateX(16px);
}
</style>
