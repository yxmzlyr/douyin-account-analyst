<script setup lang="ts">
withDefaults(defineProps<{ title?: string; desc?: string; padded?: boolean; hover?: boolean; tone?: 'plain' | 'accent' }>(), {
  padded: true,
  hover: false,
  tone: 'plain'
})
</script>

<template>
  <section :class="['panel', 'card', { 'card-hover': hover, accent: tone === 'accent' }]">
    <header v-if="title || $slots.actions" class="head">
      <div class="col grow">
        <h3 class="t-section title">{{ title }}</h3>
        <p v-if="desc" class="t-sub desc">{{ desc }}</p>
      </div>
      <div class="row gap-2">
        <slot name="actions" />
      </div>
    </header>
    <div :class="['body', { padded }]">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.accent {
  background: var(--surface);
}

.head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 22px 0;
}

.title {
  letter-spacing: -0.01em;
}

.desc {
  margin-top: 3px;
}

.body {
  min-height: 0;
}

.body.padded {
  padding: 16px 22px 20px;
}
</style>
