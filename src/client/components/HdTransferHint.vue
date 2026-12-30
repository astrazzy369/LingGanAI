<script setup lang="ts">
import {ref,watch,onBeforeUnmount} from 'vue'
import {api} from '../services/auth'
import {useAuthStore} from '../stores/auth'
const props=defineProps<{share:string;busy:boolean;failed:boolean}>()
const auth=useAuthStore(),hint=ref(''),reading=ref(false)
let polls=0
let controller:AbortController|undefined,timer:ReturnType<typeof setTimeout>|undefined
function clear(){polls=0;clearTimeout(timer);controller?.abort();controller=undefined;reading.value=false;hint.value=''}
async function refresh(){
 if(reading.value||!props.share.trim())return
 const c=controller=new AbortController()
 reading.value=true
 try{
  const {transfer:t}=await api<{transfer:null|{done:number;total:number;missing?:number[];lease:number;state:string;due:number|null}}>('/notes/hd',{method:'POST',csrf:auth.csrfToken,signal:c.signal,body:{progressFor:props.share}})
  if(c.signal.aborted||!t)return
  const count=t.total?`${t.done}/${t.total} 张 · `:''
  const failed=t.missing?.length?'第 '+t.missing.join('、')+' 张待补 · ':''
  hint.value=count+failed+(t.state==='ready'?'已保存':t.state==='saving'?'正在转存，网络异常会自动重试':t.state==='retry_files'?
    t.lease>Date.now()?'后台补取中':t.done===t.total?props.busy?'已补齐，正在保存':'已补齐，再次解析即可保存':t.due?(props.busy?'等待自动补下载，成功后自动显示':'等待后台补下载，可先处理其他任务'):'请点击原解析按钮补存':'正在核对回执')
 }catch{if(!c.signal.aborted)hint.value='暂时无法读取进度'}finally{if(controller===c){reading.value=false;clearTimeout(timer);if(props.busy&&++polls<12)timer=setTimeout(refresh,polls<4?3500:8500)}}
}
watch(()=>[props.share,props.busy,props.failed,auth.identityEpoch],()=>{
 clear()
 if(props.busy)timer=setTimeout(refresh,4500)
},{immediate:true})
onBeforeUnmount(clear)
</script>
<template>
 <div v-if="hint||failed" class="hd-hint" role="status"><span>{{hint||'仅补下载，不重复请求解析'}}</span><button type="button" :disabled="reading" @click="refresh">{{reading?'读取中…':'查看进度'}}</button></div>
</template>
<style scoped>
.hd-hint{display:flex;gap:8px;align-items:center;justify-content:space-between;border-radius:10px;background:color-mix(in srgb,var(--lg-accent) 8%,transparent);padding:10px;font-size:12px;line-height:1.6}
.hd-hint button{color:var(--lg-accent);white-space:nowrap;background:none;border:none;cursor:pointer}
</style>
