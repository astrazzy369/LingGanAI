<script setup lang="ts">
import {ref,watch} from 'vue'
import CreationModelSelect from './CreationModelSelect.vue'
import {modelSelectionKey,mappingKey,providerStatus,type ProviderStatus,type Mapping} from '../services/providers'
import {useAuthStore} from '../stores/auth'

const props=defineProps<{taskId?:string;disabled:boolean}>()
const model=defineModel<Mapping>()
const auth=useAuthStore()
const status=ref<ProviderStatus>(),issue=ref(''),retry=ref(0)
function select(value?:ProviderStatus){
 status.value=value
 model.value=value?.mappings.find(m=>m.purpose==='text'&&m.usable)
}
watch([()=>auth.user?.id,()=>auth.identityEpoch,()=>props.taskId,retry],async([owner,epoch,id],old,cleanup)=>{
 const controller=new AbortController()
 cleanup(()=>controller.abort())
 // Carry the untitled draft choice into its first persisted task only.
 const choice=old[0]===owner&&old[1]===epoch&&!old[2]&&id?model.value:undefined
 select()
 issue.value=''
 if(!owner)return
 try{
  const data=await providerStatus(controller.signal,undefined,'topics:'+(id??''))
  if(controller.signal.aborted)return
  const selected=choice&&data.choices?.find(m=>m.purpose==='text'&&mappingKey(m)===mappingKey(choice))
  if(selected){
   data.mappings=[selected,...data.mappings.filter(m=>m!==selected)]
   try{sessionStorage.setItem(modelSelectionKey(data,'text'),mappingKey(selected))}catch{/* Keep in memory. */}
  }
  select(data)
 }catch(e){if(!controller.signal.aborted)issue.value=e instanceof Error?e.message:'标题模型读取失败'}
},{immediate:true,flush:'sync'})
</script>
<template>
 <p v-if="issue" role="alert" class="data-error">{{issue}} <button type="button" class="text-button" @click="retry++">重新加载模型</button></p>
 <CreationModelSelect text-label="标题模型" button-quote v-else :model-value="status" :purposes="['text']" :disabled="disabled||!status" @update:model-value="select"/>
</template>
