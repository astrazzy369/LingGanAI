<script setup lang="ts">
import RollingProgress from './RollingProgress.vue'
import {computed} from 'vue'
const props=defineProps<{progress?:number;status:string;compact?:boolean}>()
const percent=computed(()=>props.progress&&props.progress>0?Math.min(100,Math.round(props.progress)):undefined)
const label=computed(()=>props.status==='queued'?'等待生成':props.status==='saving'?'正在保存':props.status==='submitting'?'正在提交':'生成中')
</script>
<template>
 <div class="live-progress" :class="{compact}">
  <div class="signal" aria-hidden="true"><span v-for="n of 7" :key="n" :style="{animationDelay:(n*-0.16)+'s'}"/></div>
  <div class="caption">{{label}} <b v-if="percent">{{percent}}%</b></div>
  <RollingProgress compact :waiting="status==='queued'" :value="percent" label="Live 图生成进度"/>

 </div>
</template>
<style scoped>
.live-progress{color:var(--lg-accent);display:grid;place-items:center;gap:12px;padding:28px 12px;background:radial-gradient(ellipse at 50% 40%,color-mix(in srgb,var(--lg-tint) 53%,transparent),transparent 65%),var(--lg-surface);border-radius:12px}
.live-progress.compact{position:absolute;inset:0;padding:8px;background:linear-gradient(150deg,color-mix(in srgb,var(--lg-surface) 47%,transparent),color-mix(in srgb,var(--lg-tint) 79%,transparent));align-content:center}
.caption{font-size:12px;font-weight:600;display:flex;gap:6px;font-variant-numeric:tabular-nums}
.signal{height:38px;display:flex;gap:4px;align-items:center}
.signal span{height:100%;width:4px;border-radius:9px;background:linear-gradient(var(--lg-accent-fill),var(--lg-accent-fill) 60%,var(--lg-accent-fill));animation:wave 1.45s ease-in-out infinite;box-shadow:0 3px 10px color-mix(in srgb,var(--lg-accent) 21%,transparent)}
.lg-roll{width:min(80%,310px)}
@keyframes wave{0%,100%{transform:scaleY(.23)}50%{transform:scaleY(1)}}
@media(prefers-reduced-motion:reduce){.signal span{animation:none}.signal span:nth-child(odd){transform:scaleY(.5)}}
</style>
