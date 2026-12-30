<script setup>
import {computed, useId} from 'vue'

const props = defineProps({viewport: {type: Object, required: true}})
const patternId = 'canvas-dots-' + useId()
const spacing = computed(() => {
  // At distant zoom levels keep every second dot instead of crowding the grid.
  const scale = props.viewport.zoom
  if (!(scale > 0)) return 16
  return 16 * scale * 2 ** Math.max(0, Math.ceil(Math.log2(0.5 / scale)))
})
</script>

<template>
  <svg class="canvas-dots" aria-hidden="true" width="100%" height="100%">
    <defs>
      <pattern :id="patternId" patternUnits="userSpaceOnUse"
        :width="spacing" :height="spacing"
        :x="(viewport.x + 8 * viewport.zoom) % spacing - spacing / 2"
        :y="(viewport.y + 8 * viewport.zoom) % spacing - spacing / 2">
        <circle :cx="spacing / 2 + 0.5" :cy="spacing / 2 + 0.5" r="0.6" fill="#474747"/>
      </pattern>
    </defs>
    <rect width="100%" height="100%" :fill="'url(#' + patternId + ')'"/>
  </svg>
</template>

<style scoped>
.canvas-dots{position:absolute;inset:0;pointer-events:none;background:#1a1a1a}
</style>
