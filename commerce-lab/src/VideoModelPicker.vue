<script setup>
import {computed,ref,onBeforeUnmount,nextTick,watch} from 'vue'
import {ChevronDown,Check} from 'lucide-vue-next'
const props=defineProps(['model','items','locked','id'])
const emit=defineEmits(['choose'])
const selected=computed(()=>props.items.find(r=>r.model===props.model))
const trigger=ref(),list=ref(),open=ref(false),placement=ref({})
const fee=r=>r.disabled?'不可用':r.status==='已生成'?'已复用':'供应商计费'
const tone=r=>r.disabled?'off':r.issue?'warn':'ok'
function place(){
 const box=trigger.value.getBoundingClientRect(),width=Math.min(innerWidth-24,Math.max(392,box.width))
 const above=box.top>innerHeight-box.bottom
 // On a zoomed canvas, use open space beside the node instead of clipping half the list.
 if(Math.max(box.top,innerHeight-box.bottom)<505&&(box.left>width+20||innerWidth-box.right>width+20)){
  placement.value={width:width+'px',left:Math.max(12,Math.min(innerWidth-width-12,box.left>width+20?box.left-width-8:box.right+8))+'px',
   top:Math.max(12,Math.min(innerHeight-590,box.top-190))+'px',maxHeight:'min(570px, 100vh - 24px)'}
  return
 }
 placement.value={width:width+'px',left:Math.max(12,Math.min(box.left,innerWidth-width-12))+'px',
  [above?'bottom':'top']:Math.max(12,(above?innerHeight-box.top:box.bottom)+6)+'px',
  maxHeight:Math.max(120,(above?box.top:innerHeight-box.bottom)-18)+'px'}
}
function close(focus=false){
 open.value=false
 if(focus)trigger.value?.focus({preventScroll:true})
}
function outside(e){
 if(!list.value?.contains(e.target)&&!trigger.value?.contains(e.target))close()
}
function focusAt(i){
 const items=list.value?.querySelectorAll('[role=option]')
 if(!items?.length)return
 const target=items[(i+items.length)%items.length]
 target.focus({preventScroll:true})
 target.scrollIntoView({block:'nearest'})
}
async function toggle(){
 if(open.value)return close(true)
 place();open.value=true
 await nextTick()
 focusAt(props.items.indexOf(selected.value))
}
function choose(r){
 if(r.disabled||props.locked)return
 emit('choose',r.model)
 close(true)
}
function key(e,i){
 if(e.key==='Escape'||e.key==='Tab')return close(true)
 const pos={ArrowUp:i-1,ArrowDown:i+1,Home:0,End:props.items.length-1}[e.key]
 if(pos!=null){e.preventDefault();focusAt(pos)}
}
function detach(){
 document.removeEventListener('pointerdown',outside,true)
 window.removeEventListener('resize',place)
 document.removeEventListener('scroll',outside,true)
}
watch(open,v=>{
 if(!v)return detach()
 document.addEventListener('pointerdown',outside,true)
 document.addEventListener('scroll',outside,true)
 window.addEventListener('resize',place)
})
watch(()=>props.locked,v=>{if(v)close()})
onBeforeUnmount(detach)
</script>
<template>
 <section class="vSelect nodrag nopan nowheel" v-if="selected" @keydown.stop>
  <div class="vTitle">视频模型 <span :class="tone(selected)" aria-live="polite">{{selected.status}}</span></div>
  <button type="button" ref="trigger" aria-haspopup="listbox" :aria-expanded="open" :aria-controls="'video-list-'+id"
    :aria-label="'视频模型 '+selected.label+' '+fee(selected)" :disabled="locked" @click.stop="toggle" @keydown.down.prevent="toggle">
   <b>{{selected.label}}</b><strong>{{fee(selected)}}</strong><ChevronDown :size="15"/>
  </button>
  <small>{{selected.range}} · {{selected.quality}}</small>
  <small>{{selected.support}}</small>
  <small class="warn" role="alert" v-if="selected.issue">{{selected.issue}}</small>
  <Teleport to="body">
   <div v-if="open" ref="list" class="vMenu nodrag nopan nowheel" role="listbox" aria-label="视频模型" :id="'video-list-'+id"
     :style="placement" @keydown.stop @wheel.stop @pointerdown.stop @dblclick.stop>
    <button v-for="(r,i) in items" :key="r.model" role="option" type="button" tabindex="-1" :aria-selected="r===selected"
      :aria-disabled="r.disabled" @click.stop="choose(r)" @keydown="key($event,i)">
     <div><Check v-if="r===selected" :size="14"/><b>{{r.label}}</b><strong>{{fee(r)}}</strong></div>
     <small>{{r.range}} · {{r.quality}} · {{r.support}}</small>
     <small :class="tone(r)">{{r.status==='待上游完成'?r.issue:r.status+(r.issue?' · '+r.issue:'')}}</small>
    </button>
    <small class="vFoot">视频、音频各限 1 段。— 表示当前参数暂无报价。</small>
   </div>
  </Teleport>
 </section>
</template>
<style scoped>
.vSelect,.vMenu{min-width:0;text-align:left;color:var(--lg-text);font-size:13px}
.vTitle,.vSelect button,.vMenu button div{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.vTitle{justify-content:space-between;margin-bottom:5px}
.vSelect button,.vMenu button{width:100%;padding:9px 10px;color:inherit;border:1px solid var(--lg-line);background:var(--lg-raised);border-radius:9px;font:inherit;text-align:left;white-space:normal;height:auto}
.vSelect button:hover,.vSelect button[aria-expanded=true]{border-color:var(--lg-accent)}
.vMenu{position:fixed;z-index:5000;overflow-y:auto;overscroll-behavior:contain;background:var(--lg-surface);border:1px solid var(--lg-line);border-radius:15px;padding:6px;box-shadow:0 12px 42px #0008;scrollbar-width:thin;scrollbar-color:#627985 transparent}
.vMenu button{display:block;padding:8px 10px;border-color:transparent;background:transparent}
.vMenu button[aria-selected=true]{background:color-mix(in srgb,var(--lg-accent) 9%,var(--lg-surface));border-color:color-mix(in srgb,var(--lg-accent) 36%,transparent)}
.vMenu button[aria-disabled=true]{cursor:not-allowed;color:var(--lg-muted)}
.vMenu button:hover:not([aria-disabled=true]){background:var(--lg-raised)}
.vMenu button:focus-visible{outline:2px solid var(--lg-accent);outline-offset:-2px}
.vMenu strong,.vSelect strong{margin-left:auto;white-space:nowrap;color:var(--lg-accent);font-size:12px}
.vMenu small,.vSelect small{display:block;line-height:1.5;margin-top:3px;font-size:12px;color:var(--lg-muted)}
.vMenu .vFoot{padding:7px 10px;border-top:1px solid var(--lg-line)}
.vSelect .ok,.vMenu .ok{color:var(--lg-accent)}
.vSelect .warn,.vMenu .warn{color:#ffbb74}
.off{color:var(--lg-muted)}
</style>
