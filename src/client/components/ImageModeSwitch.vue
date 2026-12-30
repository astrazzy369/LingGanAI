<script setup lang="ts">
defineProps<{standard:boolean;disabled:boolean}>()
const emit=defineEmits<{change:[advanced:boolean]}>()
</script>
<template>
 <fieldset class="image-mode" :disabled="disabled">
  <legend>生成方式</legend>
  <button type="button" :aria-pressed="standard" @click="emit('change',false)">标准生成</button>
  <button type="button" :aria-pressed="!standard" @click="emit('change',true)">高级生成</button>
  <slot/>
 </fieldset>
</template>
<style scoped>
.image-mode{display:grid;grid-template-columns:1fr 1fr;gap:6px;border:0;padding:0;margin:10px 0;min-width:0}
.image-mode legend{font-size:13px;margin-bottom:7px}
.image-mode button{padding:8px;border-radius:7px;border:1px solid var(--lg-line);background:var(--lg-field);color:var(--lg-text)}
.image-mode button[aria-pressed=true]{background:var(--lg-accent-fill);color:var(--lg-accent);border-color:currentColor}
</style>
