<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from 'vue'
import {useAuthStore} from '../../stores/auth'
import {listRecords,recordAction,type BusinessRecord} from '../../services/business'

const emit=defineEmits<{close:[];restored:[]}>()
const auth=useAuthStore(),dialog=ref<HTMLDialogElement>()
const rows=ref<BusinessRecord[]>([]),next=ref<number|null>(null)
const busy=ref(false),error=ref(''),restoring=ref('')
const controller=new AbortController()
async function read(offset=0){
 if(busy.value)return
 busy.value=true
 error.value=''
 try{
  const page=await listRecords('inspiration-posts',{trash:true,limit:12,offset},controller.signal)
  rows.value=offset?[...rows.value,...page.items]:page.items
  next.value=page.nextOffset
 }catch(e){error.value=e instanceof Error?e.message:'读取失败，请重试'}
 finally{busy.value=false}
}
async function restore(row:BusinessRecord){
 if(busy.value)return
 busy.value=true
 restoring.value=row.id
 error.value=''
 try{
  await recordAction('inspiration-posts',row,'restore',auth.csrfToken)
  if(!controller.signal.aborted)emit('restored')
 }catch(e){error.value=e instanceof Error?e.message:'恢复失败，请重试'}
 finally{busy.value=false;restoring.value=''}
}
onMounted(()=>{dialog.value?.showModal();void read()})
onBeforeUnmount(()=>controller.abort())
</script>

<template>
 <dialog ref="dialog" aria-label="笔记回收站" @cancel.prevent="!restoring&&emit('close')">
  <header><h2>笔记回收站</h2><button aria-label="关闭回收站" :disabled="!!restoring" @click="emit('close')">×</button></header>
  <section>
   <p v-if="error" role="alert">{{error}} <button :disabled="busy" @click="read()">刷新</button></p>
   <p v-else-if="!rows.length">{{busy?'正在加载…':'回收站里还没有笔记'}}</p>
   <article v-for="row in rows" :key="row.id">
    <div><strong>{{row.name}}</strong><small v-if="row.deletedAt">{{new Date(row.deletedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}} 删除</small></div>
    <button :disabled="busy" @click="restore(row)">{{restoring===row.id?'恢复中…':'恢复'}}</button>
   </article>
   <button v-if="next!==null" :disabled="busy" @click="read(next)">加载更多</button>
  </section>
 </dialog>
</template>

<style scoped>
dialog{margin:auto;width:min(92vw,520px);padding:0;background:var(--lg-raised);color:var(--lg-text);border:1px solid var(--lg-line);border-radius:18px}
dialog::backdrop{background:#0008;backdrop-filter:blur(4px)}
header,article{display:flex;justify-content:space-between;gap:20px;align-items:center;border-bottom:1px solid var(--lg-line)}
header{padding:16px 20px}
h2{font-size:18px;margin:0}
section{max-height:60vh;overflow:auto;padding:0 20px 16px}
article{padding:16px 0;font-size:14px;overflow-wrap:anywhere}
small,p{display:block;color:var(--lg-muted);margin-top:6px}
button{flex:none;padding:7px 12px;color:var(--lg-accent);border:1px solid var(--lg-line);background:var(--lg-field);border-radius:8px;cursor:pointer}
header button{color:var(--lg-secondary);font-size:20px;padding:2px 9px}
button:hover{background:var(--lg-tint)}
section>button{margin-top:12px}
</style>
