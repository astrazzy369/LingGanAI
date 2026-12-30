<script setup lang="ts">
defineProps<{name:'phone'|'save'|'copy'|'refresh'}>()
</script>
<template>
 <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <g v-if="name==='phone'"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/></g>
  <path v-else-if="name==='save'" d="M4 3h12l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM7 3v6h9V3M7 21v-8h10v8"/>
  <g v-else-if="name==='copy'"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M5 16H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1"/></g>
  <path v-else d="M21 4v6h-6M21 10a9 9 0 1 0-2 8"/>
 </svg>
</template>
<style scoped>svg{flex:none;vertical-align:middle}</style>
