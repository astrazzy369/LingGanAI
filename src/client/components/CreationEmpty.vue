<script setup lang="ts">
withDefaults(defineProps<{text?:string}>(),{text:'创作结果将在这里呈现'})
</script>
<template><div class="creation-result-empty"><svg width="52" height="58" viewBox="0 0 52 58" fill="none" aria-hidden="true"><rect x="2" y="2" width="48" height="54" rx="8" stroke="currentColor" stroke-width="2"/><path d="m3 42 14-15 11 12 8-8 13 13" stroke="currentColor" stroke-width="2"/></svg><h2>{{text}}</h2><p>选择素材、调整设置，开始你的创作</p></div></template>
