<script setup lang="ts">
import {onBeforeUnmount,ref,watch} from 'vue'
import {personalHistory,capabilityLabel,type PersonalCall,type ProviderCredential} from '../../services/providers'
import {statusLabel} from '../../services/admin'
import StudioIcon from '../../components/StudioIcon.vue'
const props=defineProps<{version:number;credentials:ProviderCredential[]}>()
const history=ref<PersonalCall[]>([]),total=ref(0),failed=ref(false),loading=ref(false),offset=ref(0)
let active:AbortController|undefined
async function load(start=0){
 active?.abort()
 const request=new AbortController()
 active=request
 failed.value=false;loading.value=true
 try{
  const result=await personalHistory(request.signal,start)
  if(request.signal.aborted)return
  history.value=result.items;total.value=result.total;offset.value=start
 }catch{if(!request.signal.aborted)failed.value=true}
 finally{if(!request.signal.aborted)loading.value=false}
}
function keyName(v:number){return (props.credentials.find(c=>c.version===v)?.name||'接口')+' #'+v}
function receipt(v:number|null){return v==null?'费用未知':'¥'+(v/1000000).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:6})}
watch(()=>props.version,()=>load(),{immediate:true})
onBeforeUnmount(()=>active?.abort())
</script>

<template>
 <details class="api-history">
  <summary><StudioIcon name="history"/>调用记录<small>{{failed?'读取失败':loading?'加载中…':'共 '+total+' 条'}}</small></summary>
  <div class="toolbar">
   <small>{{failed?'暂时无法读取调用记录。':'仅显示当前账号的记录。金额取自已确认的供应商回执，状态未知时请先核对原请求。'}}</small>
   <button :disabled="loading" @click="load()">{{failed?'重试':'刷新记录'}}</button>
  </div>
  <p v-if="!failed&&!loading&&!history.length">暂无调用记录</p>
  <details v-for="r in history" :key="r.id" class="run">
   <summary>
    <strong>{{capabilityLabel[r.capability]||r.feature}} · {{r.modelId}}</strong>
    <span>{{statusLabel[r.status]||r.status}}</span>
    <span>{{receipt(r.micros)}}</span>
    <small>{{new Date(r.createdAt).toLocaleString('zh-CN')}}</small>
   </summary>
   <p>{{keyName(r.credentialVersion)}} · {{r.feature}}<template v-if="r.latencyMs!=null"> · {{r.latencyMs}} ms</template></p>
   <p>输入 / 输出 Token　{{r.inputTokens??'未返回'}} / {{r.outputTokens??'未返回'}}<template v-if="r.outputCount!=null"> · 产出 {{r.outputCount}}</template></p>
   <p>本地请求 {{r.id}}<template v-if="r.providerRequestId"> · 供应商请求 {{r.providerRequestId}}</template></p>
   <p v-if="r.errorCode||r.errorMessage" class="error">{{r.errorCode}} {{r.errorMessage}}</p>
  </details>
  <nav v-if="offset||total>history.length"><button :disabled="loading||offset===0" @click="load(Math.max(0,offset-50))">上一页</button>
   <small>{{offset+1}}–{{offset+history.length}} / {{total}}</small><button :disabled="loading||offset+history.length>=total" @click="load(offset+50)">下一页</button>
  </nav>
 </details>
</template>

<style scoped>
.api-history{display:block;background:var(--lg-surface);border:1px solid var(--lg-line);border-radius:17px;padding:0 20px}
.api-history[open]{padding-bottom:14px}
summary,.toolbar,nav{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
summary{cursor:pointer;min-height:57px;font-size:15px;list-style:none}
summary::after{content:'';width:6px;height:6px;border:solid var(--lg-edge);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:0 4px}
details[open]>summary::after{transform:rotate(225deg)}
summary small{margin-left:auto}
summary :deep(svg){width:18px;height:18px;color:var(--lg-accent)}
small,p{font-size:13px;color:var(--lg-muted)}
.error{color:var(--lg-danger)}
button{color:var(--lg-accent);background:transparent;border:0;cursor:pointer;font:inherit}
button:disabled{opacity:.55;cursor:default}
.toolbar{justify-content:space-between;margin-bottom:12px}
nav{justify-content:center;margin-top:16px}
.run{border-top:1px solid var(--lg-line);overflow-wrap:anywhere}
.run summary{min-height:42px;font-size:13px;padding:8px 0}
.run summary span{color:var(--lg-accent)}
</style>
