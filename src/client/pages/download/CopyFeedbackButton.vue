<script setup lang="ts">
defineProps<{label:string;successId:number}>()
</script>

<template>
 <button type="button" :aria-label="label" :class="{copied:successId}">
  <span class="label">{{label}}</span>
  <span v-if="successId" :key="successId" class="confirmation" aria-hidden="true">
   <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10" stroke-width="1.8"/>
    <path d="M7 12l3.4 3.4L17.5 8.5" stroke-width="2.4"/>
   </svg>
   已复制
  </span>
 </button>
</template>

<style scoped>
button{display:inline-grid;place-items:center;color:var(--lg-accent);background:var(--lg-tint);font-size:14px;font-weight:600;border:0;padding:11px;border-radius:9px;cursor:pointer;line-height:22px;transition:background-color .16s,color .16s}
button:disabled{opacity:.5;cursor:default}
.all{width:100%;color:#fff;background:var(--lg-accent-fill);padding:15px;font-size:16px}
.label,.confirmation{grid-area:1/1;white-space:nowrap}
.copied{color:#ff697d;background:var(--lg-danger-bg);box-shadow:inset 0 0 0 1px #ff697d}
.copied .label{visibility:hidden}
.confirmation{display:inline-flex;align-items:center;gap:6px;animation:appear .24s ease-out}
svg{width:20px;height:20px}
path{stroke-dasharray:16;animation:draw .32s .06s ease-out backwards}
@keyframes draw{from{stroke-dashoffset:16}to{stroke-dashoffset:0}}
@keyframes appear{from{transform:scale(.86);opacity:0}70%{transform:scale(1.06)}to{transform:scale(1);opacity:1}}
@media(prefers-reduced-motion:reduce){button{transition:none}.confirmation,path{animation:none}}
</style>
