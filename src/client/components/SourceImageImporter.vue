<script setup lang="ts">
import {ref,computed} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import type {Asset,BusinessRecord} from '../services/business'
const props=defineProps<{record:BusinessRecord;disabled:boolean;dirty:boolean}>()
const emit=defineEmits<{busy:[boolean];saved:[BusinessRecord];failed:[unknown]}>()
const auth=useAuthStore(),pending=ref<number|null>(null)
const sources=computed(()=>(props.record.data.imageUrls??[]) as string[])
async function importImage(sourceIndex:number){
 if(props.disabled||props.dirty||pending.value!==null)return
 const current=props.record;pending.value=sourceIndex;emit('busy',true)
 try{
  const result=await api<{record:BusinessRecord;asset:Asset}>('/inspiration-posts/'+encodeURIComponent(current.id)+'/import-image',{method:'POST',csrf:auth.csrfToken,body:{sourceIndex,expectedVersion:current.version}})
  if(props.record.id===current.id)emit('saved',result.record)
 }catch(error){emit('failed',error)}finally{pending.value=null;emit('busy',false)}
}
</script>
<template><section class="public-image-sources" aria-label="来源图片导入"><p class="data-help">公开图片地址仅作来源记录；点击导入后保存为本人私有参考图，长期保存。单张最多8MB，每份素材最多9张；来源限制或失效时可手动上传。</p><p v-if="dirty" class="data-help">素材有未保存修改，请先保存资料再导入来源图片。</p><div v-for="(url,index) in sources" :key="url" class="data-actions"><a :href="url" target="_blank" rel="noopener noreferrer">查看公开图片来源 {{index+1}}</a><button type="button" class="secondary-button" :aria-label="'导入来源图片 '+(index+1)" :disabled="disabled||dirty||pending!==null" @click="importImage(index)">{{pending===index?'正在导入…':'导入为私有参考图 '+(index+1)}}</button></div></section></template>
