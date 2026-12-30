<script setup lang="ts">
import {nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {onBeforeRouteUpdate,useRoute} from 'vue-router'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import type {WashBatch} from '../../shared/photo-wash'
const props=defineProps<{locked:boolean}>(),emit=defineEmits<{restore:[batch:WashBatch]}>()
const route=useRoute(),auth=useAuthStore(),owner=auth.user?.id,dialog=ref<HTMLDialogElement>(),record=ref<WashBatch>(),error=ref('')
let alive=true,turn=0,guardTurn=0,prepared:WashBatch|undefined
const controller=new AbortController(),path=route.path
function id(value:unknown){return typeof value==='string'?value:''}
async function show(){
 const batchId=id(route.query.batch),epoch=++turn
 if(!batchId||route.path!==path){record.value=undefined;error.value='';dialog.value?.close();return}
 try{
  const batch=prepared?.id===batchId?prepared:await api<WashBatch>('/photo-wash/'+encodeURIComponent(batchId),{signal:controller.signal});prepared=undefined
  if(!alive||epoch!==turn||auth.user?.id!==owner||id(route.query.batch)!==batchId)return
  if(props.locked)throw Error('当前图片处理尚未完成，请稍后查看通知批次')
  record.value=batch;error.value='';await nextTick()
  if(alive&&epoch===turn&&!dialog.value?.open)dialog.value?.showModal()
 }catch(e){if(alive&&epoch===turn&&auth.user?.id===owner)error.value=e instanceof Error?e.message:'通知批次暂不可用'}
}
onBeforeRouteUpdate(async(to,from)=>{
 const epoch=++guardTurn,batchId=id(to.query.batch)
 if(to.path!==from.path||!batchId||to.query.batch===from.query.batch&&to.query.notice===from.query.notice)return
 if(props.locked){error.value='当前图片处理尚未完成，请稍后查看通知批次';return false}
 try{
  const batch=await api<WashBatch>('/photo-wash/'+encodeURIComponent(batchId),{signal:controller.signal})
  if(!alive||epoch!==guardTurn||auth.user?.id!==owner||props.locked)return false
  prepared=batch;return true
 }catch(e){if(alive&&epoch===guardTurn)error.value=e instanceof Error?e.message:'通知批次暂不可用';return false}
})
watch(()=>[route.query.batch,route.query.notice],()=>void show())
watch(()=>auth.user?.id,value=>{if(value!==owner){turn++;guardTurn++;prepared=undefined;record.value=undefined;error.value='';controller.abort();dialog.value?.close()}},{flush:'sync'})
onMounted(()=>void show())
onBeforeUnmount(()=>{alive=false;turn++;guardTurn++;controller.abort()})
function restore(){if(record.value&&!props.locked){dialog.value?.close();emit('restore',record.value)}}
</script>
<template>
 <p v-if="error" role="alert" class="data-error">{{error}}</p>
 <dialog ref="dialog" class="notification-wash-preview" aria-label="通知批次结果">
  <template v-if="record"><h2>通知批次结果</h2><p>{{new Date(record.createdAt).toLocaleString('zh-CN')}} · {{record.items.length}} 张</p>
   <p>当前待处理图片和创作设置已保留。恢复批次将载入该批次的输入与参数。</p>
   <div class="data-actions"><button type="button" class="secondary-button" @click="dialog?.close()">关闭批次预览</button><button type="button" class="secondary-button" :disabled="locked" @click="restore">恢复此批次到工作区</button><a v-if="record.items.some(i=>i.status==='success')" :href="'/api/v1/photo-wash/'+encodeURIComponent(record.id)+'/download'">下载本批 ZIP</a></div>
   <ol><li v-for="item in record.items" :key="item.sourceId"><strong>{{item.name}}</strong><p>{{{pending:'待处理',success:'成功',skipped:'跳过',failed:'失败'}[item.status]}} · {{item.message}}</p><a v-if="item.status==='success'&&item.outputId" :href="'/api/v1/assets/'+encodeURIComponent(item.outputId)+'/download'">下载本张图片</a></li></ol>
  </template>
 </dialog>
</template>
<style scoped>.notification-wash-preview{width:min(640px,calc(100vw - 32px));max-height:80dvh;overflow:auto;border:1px solid var(--lg-line);border-radius:18px;padding:24px;box-sizing:border-box}.notification-wash-preview::backdrop{background:#24202b55}.notification-wash-preview p{font-size:13px;line-height:1.7}.notification-wash-preview li{padding:10px 0;overflow-wrap:anywhere}</style>
