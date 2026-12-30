<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import RollingProgress from './RollingProgress.vue'
defineProps<{index:number;label:string;active?:boolean;stopped?:boolean;source?:string}>()
</script>
<template>
 <div class="pending-frame" :class="{active,stopped}" :style="{'--delay':-(index%5)*.34+'s'}">
  <div class="ghost">
   <DisplayPreview v-if="source" :src="previewUrl(source)" alt="" decoding="async"/>
   <div class="scan"></div>
   <div class="state">
    <svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
     <circle cx="18" cy="18" r="16" stroke-dasharray="46 12 6 5 8 24"/>
     <path d="M18 9v9l6 3" v-if="!active"/>
     <path v-else d="M18 10q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8" fill="currentColor"/>
    </svg>
    <strong>{{label}}</strong>
    <RollingProgress v-if="!stopped" compact :label="'图片 '+(index+1)+' · '+label" :waiting="!active"/>
   </div>
   <small>图片 {{index+1}}</small>
  </div>
 </div>
</template>
<style scoped>
.pending-frame{--tone:#c5bedf;min-width:0;border:1px solid var(--lg-line);border-radius:12px;background:#191b22;overflow:hidden;display:grid}
.active{--tone:#82f4ff}
.ghost{position:relative;isolation:isolate;overflow:hidden;aspect-ratio:3/4;width:100%;display:grid;place-items:center;color:var(--tone);background:radial-gradient(ellipse at 20% 0%,#8170c033,transparent 75%),linear-gradient(145deg,#1b1d27,#14151a)}
.active .ghost{background:radial-gradient(ellipse at 70% 80%,#28b4be38,transparent 75%),linear-gradient(145deg,#242237,#141823)}
.ghost img,.scan{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
.ghost img{object-fit:cover;opacity:.18;filter:blur(6px) saturate(.7);transform:scale(1.12)}
.scan{background:linear-gradient(110deg,transparent 33%,#dbd8fe10,transparent 67%);animation:sweep 3.6s var(--delay) infinite}
.active .scan{background:linear-gradient(110deg,transparent 30%,#a6ebff21,transparent 70%);animation-duration:2.4s}
.state{display:grid;justify-items:center;gap:10px;width:100%;font:500 13px system-ui}
svg{width:clamp(24px,2vw,36px)}
circle{transform-origin:center;animation:orbit 6s linear infinite}
.active circle{animation-duration:1.65s}
.lg-roll{width:76%}
small{position:absolute;bottom:8px;left:8px;font-size:11px;background:#14151eb0;padding:3px 6px;border-radius:4px}
.stopped .scan,.stopped svg{display:none}
@keyframes orbit{to{transform:rotate(1turn)}}
@keyframes sweep{from{transform:translateX(-85%)}to{transform:translateX(85%)}}
@media(prefers-reduced-motion:reduce){.scan,circle{animation:none}}
</style>
