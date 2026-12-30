<script setup>
import {computed} from 'vue'
import {BaseEdge,getBezierPath} from '@vue-flow/core'

defineOptions({inheritAttrs:false})
const props=defineProps({
 id:String,sourceX:Number,sourceY:Number,targetX:Number,targetY:Number,
 sourcePosition:String,targetPosition:String,targetHandleId:String,
 selected:Boolean,markerEnd:String,interactionWidth:Number
})
const path=computed(()=>getBezierPath(props)[0])
// Stagger adjacent branches without changing phase when a node moves.
const phase=computed(()=>[...props.id].reduce((h,c)=>(h*31+c.charCodeAt(0))%384,0))
</script>

<template>
 <g class="wire" :class="[targetHandleId==='words'?'words':targetHandleId==='p0'?'main':'aux',{selected}]">
  <path class="halo" :d="path" aria-hidden="true"/>
  <BaseEdge :id="id" :path="path" :marker-end="markerEnd" :interaction-width="interactionWidth"/>
  <g class="pulse" :style="{animationDelay:-phase/100+'s'}" aria-hidden="true">
   <path :d="path" stroke="var(--aura,#138bff)" stroke-opacity=".16" stroke-width="11" stroke-dasharray="0 14 54 316"/>
   <path :d="path" stroke="var(--glow,#25a6ff)" stroke-opacity=".32" stroke-width="7" stroke-dasharray="0 37 31 316"/>
   <path :d="path" stroke="var(--trail,#28adff)" stroke-opacity=".7" stroke-width="4" stroke-dasharray="0 30 36 318"/>
   <path :d="path" stroke="var(--shine,#8ceaff)" stroke-width="2.5" stroke-dasharray="0 44 22 318"/>
   <path :d="path" stroke="var(--spark,#ecfcff)" stroke-width="var(--pulse-width,3)" stroke-dasharray="0 57 9 318"/>
  </g>
 </g>
</template>

<style scoped>
.wire{--wire-ink:#359aff;--wire-focus:#94edff;fill:none}
.wire.words{--wire-ink:#6389ff}
.wire.aux{
 --wire-ink:#8473ce;--wire-focus:#e2c5ff;
 --aura:#973cff;--glow:#ab5aff;--trail:#b175ff;--shine:#d5a0ff;--spark:#f9eaff
}
.wire :deep(.vue-flow__edge-path){stroke:var(--wire-ink);stroke-width:var(--wire-width,2)}
.halo{stroke:var(--wire-ink);stroke-width:7;opacity:.11;pointer-events:none}
.wire:is(:hover,.selected){--wire-ink:var(--wire-focus)}
.wire:is(:hover,.selected) .halo{opacity:.25}
/* One period is 384 canvas units. All layers share a single moving offset. */
.pulse{pointer-events:none;animation:wire-flow 3.84s linear infinite}
@keyframes wire-flow{to{stroke-dashoffset:-384}}
@media (prefers-reduced-motion:reduce){.pulse{display:none;animation:none}}
</style>
