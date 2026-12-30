<script setup>
import {computed,ref} from 'vue'
import {dragPanel,panelSize,panelProfile} from '../node-panel.mjs'
const props=defineProps(['reason','hint','type','media','size','zoom','locked','name'])
const profile=computed(()=>panelProfile(props.type,props.media))
const defaultPanel=computed(()=>panelSize(null,profile.value))
const emit=defineEmits(['resize'])
const drag=ref(null),root=ref(null)
// A native textarea resize leaves an inline height. Resume from that height
// when switching to the panel grip, so the two controls cannot fight.
function editor(){
 return root.value?.querySelector('textarea.panelEditor')
}
function currentSize(){
 const field=editor()
 return field?.style.height?panelSize({...saved.value,preview:field.offsetHeight},profile.value):saved.value
}
const saved=computed(()=>panelSize(props.size,profile.value))
const display=computed(()=>drag.value?.size||saved.value)
function start(e){
 if(props.locked||drag.value||e.button!==0||!e.isPrimary)return
 e.currentTarget.setPointerCapture(e.pointerId)
 const size=currentSize()
 drag.value={id:e.pointerId,x:e.clientX,y:e.clientY,zoom:props.zoom,start:size,size}
}
function move(e){
 const d=drag.value
 if(d?.id===e.pointerId)d.size=dragPanel(d.start,e.clientX-d.x,e.clientY-d.y,d.zoom,profile.value)
}
function finish(e){
 if(drag.value?.id!==e.pointerId)return
 move(e)
 const size=drag.value.size
 drag.value=null
 commit(size)
}
function commit(size){
 if(props.locked)return
 editor()?.style.removeProperty('height')
 if(size.width===saved.value.width&&size.preview===saved.value.preview)return
 emit('resize',size.width===defaultPanel.value.width&&size.preview===defaultPanel.value.preview?null:size)
}
function adjust(e){
 const delta={ArrowRight:[20,0],ArrowLeft:[-20,0],ArrowDown:[0,20],ArrowUp:[0,-20]}[e.key]
 if(!delta)return
 e.stopPropagation()
 e.preventDefault()
 commit(dragPanel(currentSize(),...delta,1,profile.value))
}
</script>

<template>
 <article ref="root" :class="{resizingPanel:drag}" :style="{width:display.width+'px','--preview-height':display.preview+'px','--preview-delta':(display.preview-defaultPanel.preview)+'px'}">
  <slot/>
  <small v-if="reason||hint" class="nodeNote nodrag" :class="{invalid:reason}" :title="hint">{{reason||hint}}</small>
  <div class="panelFoot nodrag nopan" @dblclick.stop>
   <button v-if="size" type="button" class="link" :disabled="locked" @click.stop="commit(defaultPanel)">恢复默认大小</button>
   <button type="button" class="panelGrip" :disabled="locked" :title="locked?'操作结束后可调整大小':'拖动调整宽高，也可用方向键微调，双击恢复默认大小'"
     :aria-label="'调整'+name+'模块大小'" @keydown="adjust" @dblclick.stop="commit(defaultPanel)"
     @pointerdown.stop="start" @pointermove.stop="move" @pointerup.stop="finish"
     @pointercancel="drag=null" @lostpointercapture="drag=null">
    拖动调整大小
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
     <path d="M2 14L14 2M8 14L14 8M13 14L14 13"/>
    </svg>
   </button>
  </div>
 </article>
</template>

<style scoped>
.nodeNote{display:block;white-space:normal;overflow-wrap:anywhere;color:#98bfd0;line-height:1.5;margin-top:6px;font-size:12px}
.nodeNote.invalid{color:#ffb469}
.resizingPanel :deep(textarea.panelEditor){height:var(--preview-height)!important}
.panelFoot{display:flex;align-items:center;justify-content:space-between;margin:-5px -8px -11px 0}
.panelFoot button{font-size:12px;min-height:26px;padding:3px 4px}
.panelFoot .panelGrip{margin-left:auto;padding:3px 5px;display:flex;gap:6px;align-items:center;cursor:nwse-resize;touch-action:none;user-select:none;background:transparent;border:0;color:var(--lg-accent)}
.panelFoot .panelGrip:hover{background:var(--lg-raised)}
.panelFoot .panelGrip:disabled{cursor:wait}
</style>
