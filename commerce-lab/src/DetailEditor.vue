<script setup>
import {discardChanges} from '../../src/client/services/decision'
import {computed,ref,watch,onUnmounted} from 'vue'
import {designs,index} from '../core.mjs'
const props=defineProps(['edit','project','target','call','busy'])
const emit=defineEmits(['save','open'])
const keys={photo:'底图',decoration:'装饰',eyebrow:'眉题',title:'标题',body:'正文',price:'价格'}
const chosen=ref('title'),image=ref(''),error=ref(''),pending=ref(true)
const layer=computed(()=>props.edit.layers[chosen.value])
const c=computed(()=>props.project.config)
const pageName=id=>index(id)>100?'副本 '+(index(id)-100):'第 '+index(id)+' 屏'
const pages=computed(()=>Object.keys(props.project.slots).filter(k=>k.startsWith('detail-')))
let timer,revision=0
watch(()=>[props.target,props.edit],()=>{
 const seq=++revision
 clearTimeout(timer)
 pending.value=true
 error.value=''
 timer=setTimeout(async()=>{
   try{
     const p=props.project
     const v=await props.call('preview',{id:p.id,revision:p.revision,target:props.target,edit:props.edit})
     if(revision===seq)image.value=v.preview
   }catch(e){if(seq===revision)error.value=e.message}
   finally{if(seq===revision)pending.value=false}
 },180)
},{immediate:true,deep:true})
onUnmounted(()=>{clearTimeout(timer);revision++})
const drag=ref(null)
function down(e){
 if(layer.value.locked)return
 e.currentTarget.setPointerCapture(e.pointerId)
 drag.value={x:e.clientX,y:e.clientY,dx:layer.value.x,dy:layer.value.y,ratio:750/e.currentTarget.clientWidth}
}
function move(e){
 const d=drag.value
 if(!d||layer.value.locked)return
 layer.value.x=Math.round(Math.min(750,Math.max(-750,d.dx+(e.clientX-d.x)*d.ratio)))
 layer.value.y=Math.round(Math.min(1000,Math.max(-1000,d.dy+(e.clientY-d.y)*d.ratio)))
}
const initial=JSON.stringify(props.edit)
async function open(k){
 if(k!==props.target&&(initial===JSON.stringify(props.edit)||await discardChanges('切换后，当前屏的编辑内容将丢失。')))emit('open',k)
}
</script>
<template>
<div class="studio">
 <div class="pages"><button v-for="k in pages" :class="{chosen:k===target}" @click="open(k)"><img loading="lazy" decoding="async" :src="'/api/v1/commerce/file/'+project.slots[k].versions[project.slots[k].current].file" alt="">{{pageName(k)}}</button></div>
 <section class="screen">
  <div class="bar"><b>{{pageName(target)}} · {{edit.template}}</b><small>750 × 1000</small></div>
  <div class="paper" @pointerdown="down" @pointermove="move" @pointerup="drag=null" @pointercancel="drag=null"><img loading="lazy" decoding="async" v-if="image" :src="image" alt="单屏导出预览" draggable="false"></div>
  <p :class="{ink:error}">{{error||(pending?'正在本地排版…':'可拖动当前图层 · 保存前请核对遮挡和裁切')}}</p>
 </section>
 <div class="inspector">
   <div class="fields"><label>版式<select class="w" v-model="edit.template"><option v-for="s in designs">{{s}}</option></select></label>
   <label>关联底图<select class="w" v-model="edit.photo"><option v-for="i in c.counts[0]||c.sources.length" :value="i">{{c.counts[0]?'主图':'实拍'}} {{i}}</option></select></label></div>
   <label class="label">编辑图层</label>
   <div class="layers"><button v-for="(name,k) in keys" :class="{chosen:chosen===k}" @click="chosen=k">{{name}}{{edit.layers[k].locked?' · 锁':''}}</button></div>
   <div class="bar switches"><label><input type="checkbox" v-model="layer.locked">锁定</label><label><input type="checkbox" v-model="layer.hidden" :disabled="layer.locked">隐藏</label><button class="link" :disabled="layer.locked" @click="Object.assign(layer,{x:0,y:0,scale:1,opacity:1,hidden:false,order:Object.keys(keys).indexOf(chosen)})">重置图层</button></div>
   <fieldset :disabled="layer.locked">
    <template v-if="chosen==='photo'">
     <label>裁切缩放<input class="w" type="range" min=".7" max="2" step=".01" v-model.number="edit.zoom"></label>
     <label>水平取景<input class="w" type="range" min="-240" max="240" v-model.number="edit.pan"></label>
     <label>垂直取景<input class="w" type="range" min="-100" max="100" v-model.number="edit.offset"></label>
    </template>
    <textarea v-else-if="chosen==='body'" v-model="edit.body" maxlength="160" :placeholder="edit.template==='参数表'?'每行填写一项，用冒号分隔参数和值':'输入说明'"></textarea>
    <input v-else-if="chosen!=='decoration'" class="w" v-model="edit[chosen]" :maxlength="{title:70,eyebrow:48,price:15}[chosen]" :placeholder="chosen==='price'?'输入价格，留空隐藏':'输入文字'">
    <label v-if="chosen==='title'">字号 {{edit.size}}<input class="w" type="range" min="24" max="48" v-model.number="edit.size"></label>
    <div class="fields"><label v-for="(name,key) in {x:'横移',y:'纵移',order:'层级'}">{{name}}<input class="w" type="number" v-model.number="layer[key]" :min="key==='order'?0:-1000" :max="key==='order'?20:1000"></label></div>
    <label>缩放 {{Math.round(layer.scale*100)}}%<input class="w" type="range" min=".5" max="2" step=".01" v-model.number="layer.scale"></label>
    <label>透明度 {{Math.round(layer.opacity*100)}}%<input class="w" type="range" min="0" max="1" step=".01" v-model.number="layer.opacity"></label>
   </fieldset>
   <div class="bar"><button @click="edit.align=edit.align==='left'?'center':'left'">{{edit.align==='left'?'左对齐':'居中'}} · 切换</button><button @click="edit.dark=!edit.dark">切换底色</button></div>
   <button class="primary w" :disabled="busy||pending||!!error" @click="emit('save')">保存本屏新版本</button>
 </div>
</div>
</template>
<style scoped>
.studio{display:grid;grid-template-columns:86px minmax(0,1fr) 308px;gap:18px;max-height:73vh;overflow:auto}
.pages,.inspector{overflow:auto;min-width:0;padding:3px}
.pages button{display:block;width:100%;padding:5px;margin-bottom:8px;font-size:12px}
.pages img{width:100%;display:block;margin-bottom:4px}
.screen{background:var(--lg-raised);padding:14px;border-radius:12px;min-width:0}
.paper{margin:12px auto;width:min(100%,44vh);aspect-ratio:3/4;background:var(--lg-surface);box-shadow:0 5px 20px #29233c16;touch-action:none;cursor:move}
.paper img{display:block;width:100%;pointer-events:none}
.fields,.layers{display:flex;gap:6px;margin-bottom:12px}
.fields label{flex:1;min-width:0}
.layers{display:grid;grid-template-columns:repeat(3,1fr)}
.layers button{padding:6px}
label{display:block;font-size:13px;color:var(--mut);margin:6px 0}
input,select{padding:7px;margin-top:4px;color:var(--lg-text)}
.switches label{display:flex;align-items:center;gap:5px}
.inspector>.primary{margin-top:16px}
@media(max-width:850px){.studio{display:block}.pages{display:flex;gap:6px}.pages img{height:55px;width:auto}}
</style>