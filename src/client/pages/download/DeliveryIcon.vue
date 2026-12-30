<script setup lang="ts">
const paths = {
  album: 'M3 7h18v14H3z M6 3h12 M3 18l6-6 5 5 3-3 4 4 M15 11h.1',
  live: 'M12 2a10 10 0 1 1-10 10 M12 6a6 6 0 1 1-6 6 6 6 0 0 1 6-6 M12 10a2 2 0 1 1-2 2 2 2 0 0 1 2-2 M3 8h.05 M5 5h.05 M8 3h.05',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  share: 'M12 15V2m-4 4 4-4 4 4 M7 9H4v12h16V9h-3',
  check: 'M5 12l5 5 9-10',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  clock: 'M12 3a9 9 0 1 1-9 9 9 9 0 0 1 9-9 M12 7v5l3 2',
  shortcut: 'M2 9l10-6 10 6-10 6z M2 15l10 6 10-6',
  close: 'M5 5l14 14 M5 19 19 5',
  alert: 'M12 3a9 9 0 1 1-9 9 9 9 0 0 1 9-9 M12 7v6m0 4v-.2',
}
defineProps<{ name: keyof typeof paths }>()
</script>
<template>
  <svg
    aria-hidden="true"
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.8"
  >
    <path :d="paths[name]" />
  </svg>
</template>
