<script setup lang="ts">
import {confirmAction} from '../services/decision'
import PointPrice from './PointPrice.vue'
import {ref,computed,onMounted,onBeforeUnmount} from 'vue'
import {activeJob,trackTicket,type Ticket} from '../services/studio-jobs'
import {api} from '../services/auth'
import {modelConflict} from '../services/image-model-support'
import {providerStatus,mappingLabel,type Mapping} from '../services/providers'
import {useAuthStore} from '../stores/auth'
import type {Subject} from '../../shared/shot-settings'
const props=defineProps<{assetId:string;operation:'locate'|'check';subject?:Subject}>()
const emit=defineEmits<{result:[any];busy:[boolean]}>()
const auth=useAuthStore(),epoch=auth.identityEpoch,models=ref<Mapping[]>([]),selected=ref(0),busy=ref(false),error=ref(''),controller=new AbortController()
const label=computed(()=>props.operation==='locate'?'AI 定位并分割':'检查商品一致性')
onMounted(async()=>{
 try{
  const status=await providerStatus(controller.signal,undefined,'analysis:product')
  models.value=(status.choices??status.mappings).filter(m=>m.purpose==='vision'&&m.usable).map(m=>({...m,...m.moduleHolds?.[props.operation]}))
  if(!models.value.length)error.value='请在「API 与模型」中绑定识图模型'
 }catch{error.value='读取识图模型失败，请重新打开'}
})
onBeforeUnmount(()=>controller.abort())
const issue=(m:Mapping)=>modelConflict(m,{images:props.operation==='check'?2:1})
async function run(){
 const m=models.value[selected.value]
 if(!m||issue(m)||busy.value||epoch!==auth.identityEpoch)return
 if(!await confirmAction('确认本次分析？',(props.operation==='check'?'将逐件比对款式、文字、结构和手部接触。':'')+label.value+'将使用 '+mappingLabel(m,models.value)+'。相同图片、类目和模型配置优先读取已有记录，新请求由供应商计费。','继续分析','warning'))return
 busy.value=true;emit('busy',true);error.value=''
 try{
  let record=await api<{queueId?:string;result:unknown;errorMessage:string;status:string}>('/image-analyses/product',{method:'POST',csrf:auth.csrfToken,
   body:{background:true,assetId:props.assetId,subject:props.subject,operation:props.operation,credentialVersion:m.credentialVersion,modelId:m.modelId,mappingVersion:m.version}})
  if(epoch!==auth.identityEpoch||controller.signal.aborted)return
  if(record.queueId){
   trackTicket();emit('busy',false)
   const id=record.queueId
   for(;;){
    const job=await api<Ticket>('/jobs/'+id,{signal:controller.signal})
    if(epoch!==auth.identityEpoch||controller.signal.aborted)return
    if(!activeJob(job)){
     if(!job.analysis)throw Error(job.error||job.label)
     record=job.analysis as typeof record;break
    }
    await new Promise(resolve=>setTimeout(resolve,2000))
   }
  }
  if(record.status!=='succeeded')throw Error(record.status==='submitted'?'正在分析，请稍后用相同配置查询。':record.errorMessage||'本次分析未成功，未自动重试。可更换模型或手动核对。')
  emit('result',record.result)
 }catch(e){error.value=e instanceof Error?e.message:'分析未确认，请使用相同设置查询'}
 finally{busy.value=false;emit('busy',false)}
}
</script>
<template>
 <div class="vision-call">
  <select v-if="models.length" v-model="selected" aria-label="识图模型" :disabled="busy">
   <option v-for="(model,i) in models" :key="i" :value="i" :disabled="!!issue(model)">{{mappingLabel(model,models)}}{{issue(model)?' · '+issue(model):''}}</option>
  </select>
  <button :disabled="busy||!models.length||!!issue(models[selected])" type="button" @click="run">{{busy?'后台识图中，可关闭查看队列…':label}}<PointPrice v-if="!busy" :price="models[selected]"/></button>
  <small v-if="error" role="alert">{{error}}</small>
 </div>
</template>
<style scoped>
.vision-call{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.vision-call select,.vision-call button{border:1px solid var(--lg-line);background:var(--lg-field);min-width:0;font-size:13px;border-radius:7px;padding:8px}.vision-call select{flex:1 1 130px}.vision-call button{color:var(--lg-inverse);background:var(--lg-action);border-color:var(--lg-action);cursor:pointer}.vision-call button:disabled{opacity:.55;cursor:default}.vision-call small{color:var(--lg-accent);flex-basis:100%}
</style>
