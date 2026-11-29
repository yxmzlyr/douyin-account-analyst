<script setup lang="ts">
import Icon from './Icon.vue'

withDefaults(defineProps<{ icon?: string; title: string; desc?: string }>(), { icon: 'info' })
</script>

<template>
  <div class="empty">
    <span class="mark"><Icon :name="icon" :size="20" /></span>
    <p class="t-body title">{{ title }}</p>
    <p v-if="desc" class="t-sub desc">{{ desc }}</p>
    <div class="action"><slot /></div>
  </div>
</template>

<style scoped>
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 44px 20px;
  text-align: center;
}

.mark {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  color: var(--sub);
  background: var(--surface-3);
  margin-bottom: 2px;
}

.title {
  color: var(--ink-2);
}

.desc {
  max-width: 340px;
}

.action {
  margin-top: 6px;
}
</style>
