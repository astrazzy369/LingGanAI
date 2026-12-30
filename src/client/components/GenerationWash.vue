<script setup lang="ts">
import {ref,onMounted,defineAsyncComponent,watch} from 'vue'
import {washModels,type WashChoice} from '../../shared/photo-wash'
const choice=defineModel<WashChoice>()
const props=defineProps<{disabled?:boolean;toolbar?:boolean}>()
const LocationPicker=defineAsyncComponent(()=>import('../pages/photo-wash/LocationPicker.vue'))
const options=ref<HTMLDialogElement>(),showMap=ref(false),timeoutMs=ref(10000)
watch(()=>[props.disabled,choice.value?.model],()=>{showMap.value=false})
function openMap(){
 showMap.value=true
 void fetch('/api/v1/photo-wash?mapSettings=1',{cache:'no-store'}).then(async res=>{
  if(res.ok)timeoutMs.value=(await res.json()).data.locationTimeoutMs??10000
 }).catch(()=>{})
}
function selectPlace(location?:WashChoice['location']){
 if(choice.value&&!props.disabled)choice.value={...choice.value,location}
 showMap.value=false
}
function changeCleanup(event:Event){
 if(choice.value)choice.value={...choice.value,clearCredentials:(event.target as HTMLInputElement).checked}
}
const unit=ref<number>()
onMounted(async()=>{
 try{
  const res=await fetch('/api/v1/points/costs',{cache:'no-store'})
  if(!res.ok)return
  const rows=(await res.json()).data as {action:string;amount:number}[]
  const price=rows.find(x=>x.action==='photo_wash')?.amount
  if(price!==undefined&&Number.isSafeInteger(price)&&price>=0)unit.value=price
 }catch{/* Do not offer a paid option without its price. */}
})
function change(e:Event){
 const model=(e.target as HTMLSelectElement).value
 choice.value=model&&unit.value!==undefined?{clearCredentials:true,...choice.value,model,expectedPoints:unit.value}:undefined
}
</script>
<template>
 <button v-if="toolbar" type="button" class="wash-tools" @click="options?.showModal()">{{choice?choice.model+(choice.location?' · 已选地点':''):'拍摄机型'}}</button>
 <component :is="toolbar?'dialog':'div'" ref="options" class="wash-options" :class="{toolbar}" aria-label="拍摄机型">
 <header v-if="toolbar"><strong>拍摄机型</strong><button type="button" @click="options?.close()">完成</button></header>
 <div class="auto-wash" title="仅处理新生成的静态图，下载时使用洗图副本。">
  <span>拍摄机型</span>
  <select aria-label="拍摄机型" :value="choice?.model||''" :disabled="disabled||unit===undefined" @change="change">
   <option value="">不设置</option>
   <option v-for="m in washModels" :key="m" :value="m">{{m}}</option>
  </select>
  <template v-if="choice">
   <div class="wash-location" :class="{picked:choice.location}">
    <button type="button" :disabled="disabled" @click="openMap" aria-haspopup="dialog">
     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
     <span>{{choice.location?(choice.location.address||choice.location.lat.toFixed(5)+'，'+choice.location.lng.toFixed(5)):'地图选点'}}</span>
    </button>
    <button v-if="choice.location" type="button" :disabled="disabled" @click="selectPlace()">清除地点</button>
   </div>
   <label class="wash-credentials"><input type="checkbox" :checked="!!choice.clearCredentials" :disabled="disabled" @change="changeCleanup">清理副本来源信息</label>
   <span class="wash-hint">{{choice.clearCredentials?'仅移除下载副本的内容凭证，原图保留。':'含来源信息时跳过洗图。'}}</span>
   <Teleport to="body"><LocationPicker v-if="showMap" :timeout-ms="timeoutMs" :location="choice.location??null" :count="0" @save="selectPlace" @close="showMap=false"/></Teleport>
  </template>
 </div>
 </component>
</template>
<style scoped>
.wash-options{max-width:100%;min-width:0}
.wash-options.toolbar{margin:auto;width:min(350px,92vw);box-sizing:border-box;border-radius:14px;padding:18px;background:#1c1d22;color:#ebf5fb;border:1px solid #393d49}
.wash-options.toolbar::backdrop{background:#0a0a0e99}
.wash-tools,.wash-options header button{font-size:12px;padding:7px 11px;border-radius:8px;border:1px solid #475160;color:#9ceafa;background:#22262e;cursor:pointer}
.wash-options header{display:flex;align-items:center;justify-content:space-between;margin-bottom:18px}

.auto-wash{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;min-width:0;color:inherit}
.auto-wash select{flex:1;min-width:120px;width:auto;max-width:100%;min-height:32px;padding:5px 9px;background:#212127;color:#eee;border:1px solid #41414a;border-radius:8px;font:inherit}
.auto-wash small{font-size:12px;color:#8de5ed;margin-left:auto;white-space:nowrap}
.wash-location,.wash-credentials{display:flex;gap:6px;align-items:center;min-width:0}
.wash-location{flex:1 0 115px;max-width:100%}
.wash-location.picked{flex-basis:100%}
.wash-location button{display:flex;align-items:center;gap:5px;border:1px solid #41414a;background:#212127;color:#a2eaf6;padding:6px 9px;border-radius:8px;font:inherit;white-space:nowrap;cursor:pointer;min-height:32px}
.wash-location button:first-child{flex:1;min-width:0;justify-content:center}
.wash-location button:disabled{opacity:.6;cursor:default}
.wash-location button span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wash-location svg{flex:none;width:15px;height:15px}
.auto-wash label.wash-credentials{display:flex;flex-direction:row;margin:0;min-height:22px;font-size:12px;cursor:pointer;white-space:nowrap}
.wash-credentials input{width:15px;height:15px;accent-color:#81e4ef;margin:0}
.wash-hint{font-size:12px;line-height:1.45;color:#a8b2c2;white-space:normal}
.wash-options:not(.toolbar) .auto-wash{font-size:12px;gap:8px 6px;line-height:1.5}
.wash-options:not(.toolbar) .auto-wash>span{width:6.25em;flex:none}
.wash-options:not(.toolbar) .auto-wash>select{height:34px;font-size:12px;flex:1 1 calc(100% - 6.25em - 6px);padding:5px 8px;min-width:0}
</style>
