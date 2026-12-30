<script setup lang="ts">
import {computed} from 'vue'
import type {BillingModule} from '../../../shared/billing-modules'
import PointPrice from './PointPrice.vue'
import {modelConflict,selectedConflict,type ImageModelInput} from '../services/image-model-support'
import {modelSelectionKey,mappingKey,mappingLabel,type ProviderStatus} from '../services/providers'
const status=defineModel<ProviderStatus>()
const props=defineProps<{imageSpec?:ImageModelInput;textLabel?:string;price?:{hold?:number;listHold?:number};modules?:Record<string,BillingModule>;buttonQuote?:boolean;counts?:Record<string,number>;purposes:string[];disabled:boolean;planning?:boolean;frozen?:Record<string,{modelId:string;credentialVersion?:number}>}>()
function published(p:string,id:string,version?:number){
 const m=status.value?.choices?.find(m=>m.purpose===p&&m.modelId===id&&m.credentialVersion===version)
 return m?mappingLabel(m,status.value?.choices):id
}
const problem=computed(()=>!props.frozen&&props.imageSpec?selectedConflict(status.value,props.purposes,props.imageSpec):'')
const labels:Record<string,string>={text:'文案模型',image_generation:'生图模型',image_edit:'图片编辑模型',video:'视频模型',vision:'识图模型'}
const expected=computed(()=>{
 if(props.price)return props.price
 let total=0,list=0
 for(const p of props.purposes){
  const lock=props.frozen?.[p]
  const row=status.value?.mappings.find(m=>m.purpose===p&&m.usable&&(!lock||lock.modelId===m.modelId&&lock.credentialVersion===m.credentialVersion))
  const key=props.modules?.[p],pair=key&&row?.moduleHolds?.[key]||row
  if(!pair?.hold)return
  list+=(pair.listHold??pair.hold)*(props.counts?.[p]??1)
  total+=pair.hold*(props.counts?.[p]??1)
 }
 return total>0?{hold:total,listHold:list}:undefined
})
function choose(purpose:string,event:Event){
 const state=status.value,key=(event.target as HTMLSelectElement).value
 const model=state?.choices?.find(m=>m.purpose===purpose&&mappingKey(m)===key)
 if(!state||!model||modelConflict(model,props.imageSpec))return
 try{sessionStorage.setItem(modelSelectionKey(state,purpose),key)}catch{/* Selection remains usable in memory */}
 status.value={...state,mappings:[model,...state.mappings.filter(m=>m.purpose!==purpose||mappingKey(m)!==key)]}
}
</script>
<template>
 <div class="creation-picker">
  <label v-for="p in purposes" :key="p"><span>{{p==='text'&&textLabel?textLabel:p==='text'&&planning?'规划模型':labels[p]}}</span>
   <select v-if="frozen?.[p]" disabled><option>{{published(p,frozen[p].modelId,frozen[p].credentialVersion)||'个人模型'}} · 本轮已固定</option></select>
   <select v-else :disabled="disabled||!status?.choices?.some(m=>m.purpose===p)" :value="status?.mappings.filter(m=>m.purpose===p).map(mappingKey)[0]??''" @change="choose(p,$event)">
    <option v-if="!status?.choices?.some(m=>m.purpose===p)" value="">{{status?'暂无可用模型':'加载中…'}}</option>
    <option v-for="(m,i) in status?.choices?.filter(m=>m.purpose===p)" :key="mappingKey(m)"  :title="[m.modelId,m.keyName,modelConflict(m,imageSpec)].filter(Boolean).join(' · ')" :disabled="!!modelConflict(m,imageSpec)" :value="mappingKey(m)">{{mappingLabel(m,status?.choices)}}{{i===0?'（默认）':''}}{{modelConflict(m,imageSpec)?' · '+modelConflict(m,imageSpec):''}}</option>
   </select>
  </label>
  <small v-if="!buttonQuote&&expected" class="estimate" aria-live="polite"><PointPrice inline :price="expected"/>，金额以个人 API 账单为准</small>
  <small v-if="problem" role="alert" class="conflict">{{problem}}</small>
  <small v-if="!frozen&&status" class="manage">
   <span v-if="purposes.some(p=>!status?.choices?.some(m=>m.purpose===p))">请先绑定兼容的个人模型</span>
   <span v-else>费用以个人 API 账单为准</span>
   <RouterLink to="/app/settings/models">管理模型 ↗</RouterLink>
  </small>
 </div>
</template>
<style scoped>
.creation-picker{display:grid;gap:7px;margin:0 0 10px;width:100%;min-width:0}
.creation-picker label{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:8px;font-size:13px;color:var(--lg-text)}
.creation-picker select{box-sizing:border-box;width:100%;min-width:0;height:36px;padding:0 7px;border:1px solid var(--lg-line);border-radius:8px;background:var(--lg-field);color:var(--lg-text);font-size:13px;text-overflow:ellipsis}
.creation-picker select:focus{outline:2px solid color-mix(in srgb,var(--lg-accent) 22%,transparent);border-color:var(--lg-accent)}
.creation-picker select:disabled,.creation-picker small{color:var(--lg-muted)}
.creation-picker .estimate{color:var(--lg-accent);background:var(--lg-tint);padding:5px 8px;border-radius:6px;font-size:12px}
.creation-picker .conflict{color:var(--lg-danger)}
.manage{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:wrap;font-size:12px}
.manage a{color:var(--lg-accent);text-decoration:none}
</style>
