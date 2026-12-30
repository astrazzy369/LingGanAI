<script setup lang="ts">
import RollingProgress from './RollingProgress.vue'
import {computed} from 'vue'
const props=defineProps<{label:string;count?:string;percent?:number;waiting?:boolean}>()
const value=computed(()=>props.percent==null?undefined:Math.min(100,Math.max(0,Math.round(props.percent))))
</script>
<template>
 <div class="job-progress" :class="{waiting}">
  <div class="phase"><i aria-hidden="true"><b v-for="n in 5" :key="n" :style="{animationDelay:-(n*.21)+'s'}"/></i><span>{{label}}</span><em>{{count}}</em><strong v-if="value!==undefined">{{value}}%</strong></div>
  <RollingProgress :value="value" :label="label" :waiting="waiting"/>
 </div>
</template>
<style scoped>
.job-progress{--beam:#66e1ee;position:relative;overflow:hidden;border-radius:13px;padding:15px 16px 16px;margin:12px 0;background:radial-gradient(ellipse at top right,#5145af33,transparent 62%),linear-gradient(110deg,#192630,#191c27);color:#dceffb;box-shadow:inset 0 0 0 1px #93cfff1a}
.job-progress:before{content:'';position:absolute;inset:0;background-image:radial-gradient(#badfff22 1px,transparent 1px);background-size:9px 9px;mask-image:linear-gradient(to left,#000,transparent 60%)}
.phase{display:flex;align-items:center;position:relative;gap:10px;font-size:13px;line-height:20px;font-weight:550}
.phase em,.phase strong{font:500 12px ui-monospace,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;color:#b3c3da}
.phase em{margin-left:auto}
.phase strong{font-size:18px;color:var(--beam)}
i{display:flex;align-items:center;gap:2px;height:16px}
i b{background:var(--beam);width:2px;height:90%;border-radius:2px;animation:wave 1s ease-in-out infinite alternate}
.lg-roll{margin-top:12px}
.waiting{--beam:#b6b4fa}
@keyframes wave{from{transform:scaleY(.25)}to{transform:scaleY(1)}}
@media(prefers-reduced-motion:reduce){i b{animation:none}}
</style>
