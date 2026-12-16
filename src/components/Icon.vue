<script setup lang="ts">
const props = withDefaults(defineProps<{ name: string; size?: number; strokeWidth?: number }>(), {
  size: 18,
  strokeWidth: 1.6
})

const ICONS: Record<string, string[]> = {
  dashboard: ['M4 4h6v6H4zM14 4h6v4h-6zM14 10h6v10h-6zM4 12h6v8H4z'],
  video: ['M4 7a2 2 0 012-2h8a2 2 0 012 2v10a2 2 0 01-2 2H6a2 2 0 01-2-2z', 'M16 10l4-2.5v9L16 14'],
  pulse: ['M3 12h3.2l2.3-6 3.4 12 2.4-6H21'],
  curve: ['M4 19V5M4 19h16', 'M6 15.6c2.6 0 3.4-6.4 5.6-6.4 1.9 0 2.4 3.6 4 3.6 1.4 0 2.1-2.2 3.4-2.2'],
  weight: ['M5 20V11M10 20V5M15 20v-6M20 20V8'],
  score: ['M12 3l2.6 5.4 5.9.8-4.3 4.2 1 5.9L12 16.5 6.8 19.3l1-5.9L3.5 9.2l5.9-.8z'],
  target: ['M12 3a9 9 0 100 18 9 9 0 000-18z', 'M12 8a4 4 0 100 8 4 4 0 000-8z', 'M12 11.4v1.2'],
  shield: ['M12 3l7 3v6c0 4.2-3 7-7 9-4-2-7-4.8-7-9V6z', 'M9 12l2.2 2.2L15 10'],
  book: ['M4 5.6A2.6 2.6 0 016.6 3H20v15H6.6A2.6 2.6 0 004 20.6z', 'M4 5.6v15'],
  plug: ['M9 3v5M15 3v5M7 8h10v4a5 5 0 01-10 0zM12 17v4'],
  sliders: ['M4 7h9M17 7h3M4 12h4M12 12h8M4 17h11M19 17h1', 'M15 7h2M10 12h2M17 17h2'],
  sync: ['M4 9a8 8 0 0113.4-3.6M20 15a8 8 0 01-13.4 3.6', 'M16 3v4h-4M8 21v-4h4'],
  chevron: ['M9 6l6 6-6 6'],
  alert: ['M12 4l9 16H3z', 'M12 10v4M12 17h.01'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  close: ['M6 6l12 12M18 6L6 18'],
  search: ['M11 4a7 7 0 100 14 7 7 0 000-14z', 'M16.5 16.5L21 21'],
  external: ['M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5'],
  spark: ['M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21M6.2 6.2l2.4 2.4M15.4 15.4l2.4 2.4M17.8 6.2l-2.4 2.4M8.6 15.4l-2.4 2.4'],
  clock: ['M12 3a9 9 0 100 18 9 9 0 000-18z', 'M12 7.5V12l3 1.8'],
  up: ['M12 19V5M6 11l6-6 6 6'],
  down: ['M12 5v14M6 13l6 6 6-6'],
  refresh: ['M4 11a8 8 0 0114-4.6M20 13a8 8 0 01-14 4.6', 'M18 3.5V8h-4.5M6 20.5V16h4.5'],
  play: ['M8.5 5.5l10 6.5-10 6.5z'],
  copy: ['M9 9h9a1 1 0 011 1v9a1 1 0 01-1 1H9a1 1 0 01-1-1z', 'M15 9V5a1 1 0 00-1-1H5a1 1 0 00-1 1v9a1 1 0 001 1h4'],
  download: ['M12 4v10M8 11l4 4 4-4M5 20h14'],
  lock: ['M7.5 11V8a4.5 4.5 0 019 0v3', 'M5 11h14v9H5z'],
  info: ['M12 3a9 9 0 100 18 9 9 0 000-18z', 'M12 11v5M12 8h.01'],
  filter: ['M4 6h16M7 12h10M10 18h4'],
  film: ['M4 5h16v14H4z', 'M4 9h16M4 15h16M8 5v14M16 5v14'],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z'],
  plus: ['M12 5v14M5 12h14'],
  sun: [
    'M12 8.1a3.9 3.9 0 100 7.8 3.9 3.9 0 000-7.8z',
    'M12 2.4v1.7M12 19.9v1.7M4.8 4.8l1.2 1.2M18 18l1.2 1.2M2.4 12h1.7M19.9 12h1.7M4.8 19.2L6 18M18 6l1.2-1.2'
  ],
  moon: ['M20.6 14.8A8.7 8.7 0 019.2 3.4a8.7 8.7 0 1011.4 11.4z'],
  minimize: ['M5 12h14'],
  maximize: ['M5.6 5.6h12.8v12.8H5.6z'],
  restore: ['M9 9h6.2v6.2H9z', 'M6 14.6V6h8.6']
}

const paths = ICONS[props.name] ?? ICONS.info
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    :stroke-width="strokeWidth"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="(d, i) in paths" :key="i" :d="d" />
  </svg>
</template>

<style scoped>
svg {
  flex: none;
  display: block;
}
</style>
