<script setup lang="ts">
defineProps<{label:string;checked:boolean;disabled:boolean}>()
const emit=defineEmits<{toggle:[]}>()
</script>
<template>
 <div class="voice-row">
  <strong>{{label}}（可选）</strong>
  <slot/>
  <button type="button" role="switch" :aria-label="label+'（可选）'" :aria-checked="checked" :disabled="disabled" @click="emit('toggle')"><span/></button>
 </div>
</template>
<style scoped>
.voice-row{display:flex;align-items:center;gap:10px;font-size:13px}
.voice-row strong{margin-right:auto}
.voice-row button[role=switch]{padding:3px;width:38px;height:22px;border:0;border-radius:99px;cursor:pointer;background:var(--lg-muted)}
.voice-row button[role=switch] span{display:block;background:#fff;box-shadow:0 1px 3px #0003;width:16px;height:16px;border-radius:50%}
.voice-row button[aria-checked=true]{background:var(--lg-accent)}
.voice-row button[aria-checked=true] span{transform:translateX(16px);background:var(--lg-inverse)}

.voice-row button:disabled{opacity:.45;cursor:not-allowed}
</style>
