<script setup lang="ts">
import PromptTrace from '../../components/PromptTrace.vue'
import {ref} from 'vue'
import {date,statusLabel,useAdmin} from '../../services/admin'

interface Run {id:string;feature:string;status:string;createdAt:number}
interface Current extends Run {
 kind:'images'|'topics'|'full-note';taskId:string;version:number;model:string;capability:string
 mappingVersion:number|null;keyVersion:number;promptVersion:string|null;requestId:string|null
 latency:number|null;tokens:number|null;errorCode:string|null;completedAt:number|null
 batchId:string|null;batchStatus:string|null;reserved:number|null;expiresAt:number|null
}
interface Step {stage:string;status:string;errorCode:string|null}
interface Grant {ref:string;createdAt:number;expiresAt:number;revokedAt:number|null;files:number;used:number;quota:number;type:string}
interface Detail {current:Current;history:Run[];steps:Step[];links:Grant[]}
const titles={images:'图片生成',topics:'热门标题','full-note':'整篇生成'}
const stages:Record<string,string>={copywriting:'文案',analysis:'识图',plan:'规划',image:'配图'}
const status=(s:string)=>statusLabel[s]||({blocked:'已阻断',running:'执行中',active:'进行中',expired:'已到期'} as Record<string,string>)[s]||s
const {read,load,error,loading}=useAdmin()
const dialog=ref<HTMLDialogElement>(),data=ref<Detail>()
function open(id:string){
 if(loading.value)return
 data.value=undefined
 if(!dialog.value?.open)dialog.value?.showModal()
 dialog.value?.scrollTo(0,0)
 void load(async()=>{data.value=await read<Detail>('/admin/tasks/'+encodeURIComponent(id)+'/creation')})
}
defineExpose({open})
</script>
<template>
 <dialog ref="dialog" aria-label="创作任务详情">
  <header><h2>{{data?titles[data.current.kind]:'创作'}} · 任务详情</h2><button class="secondary-button" @click="dialog?.close()">关闭</button></header>
  <p v-if="error" role="alert">{{error}}</p><p v-if="loading">正在读取…</p>
  <template v-if="data">
   <h3>模型与调用说明</h3>
   <PromptTrace v-if="data.current.capability.startsWith('image_')||data.current.feature.endsWith('-plan')&&data.current.feature.startsWith('image-')" :run="data.current.id"/>
   <p>{{data.current.model}} · {{data.current.feature}} · {{data.current.capability}}</p>
   <p>模型绑定版本 {{data.current.mappingVersion??'—'}} · 凭据版本 {{data.current.keyVersion}} · 提示词版本 {{data.current.promptVersion||'—'}}</p>
   <h3>任务记录</h3>
   <p>任务 {{data.current.taskId}} · 草稿版本 {{data.current.version}}</p>
   <p>执行 {{data.current.id}} · {{status(data.current.status)}} · {{date(data.current.createdAt)}}</p>
   <p>供应商请求 {{data.current.requestId||'未返回'}} · 错误码 {{data.current.errorCode||'无'}}</p>
   <p>耗时 {{data.current.latency??'—'}} ms · 总 Token {{data.current.tokens??'—'}}</p>
   <template v-if="data.current.batchId">
    <p>批次 {{data.current.batchId}} · {{status(data.current.batchStatus||'—')}} · 预留 {{data.current.reserved}} 次调用 · {{date(data.current.expiresAt)}} 到期</p>
    <ol><li v-for="(step,index) in data.steps" :key="index">{{stages[step.stage]||step.stage}} · {{status(step.status)}} {{step.errorCode}}</li></ol>
   </template>
   <details open><summary>执行历史与恢复 · 本任务最近 {{data.history.length}} 条</summary>
    <p>切换记录只查看当次调用，不会重新生成或扣费。</p>
    <button v-for="row in data.history" :key="row.id" class="entry" :aria-pressed="row.id===data.current.id" @click="open(row.id)">{{date(row.createdAt)}} · {{row.feature}} · {{status(row.status)}} · {{row.id.slice(0,8)}}</button>
   </details>
   <details><summary>下载授权记录（该账号最近50条）</summary>
    <p>按任务所属账号显示，包含其他作品的授权，不包含下载链接。</p>
    <p v-if="!data.links.length">暂无下载授权</p>
    <div v-for="(item,i) in data.links" :key="i" class="entry">
     {{item.ref}} · {{item.type}} {{item.files||''}} · {{date(item.createdAt)}} · 已用 {{item.used}} / {{item.quota}}
     <br>{{item.revokedAt?'已撤销':item.expiresAt<=Date.now()?'已过期':item.used>=item.quota?'次数已用尽':'有效'}} · {{date(item.expiresAt)}} 到期
    </div>
   </details>
  </template>
 </dialog>
</template>
<style scoped>
dialog{margin:auto;width:min(700px,94vw);max-height:85dvh;overflow:auto;padding:0 22px 22px;border:0;border-radius:16px;font-size:14px;line-height:1.7;overflow-wrap:anywhere;color:var(--lg-text)}
dialog::backdrop{background:#1d182a66}header{display:flex;align-items:center;position:sticky;top:0;background:var(--lg-surface);justify-content:space-between}
h2{font-size:18px}summary,h3{border-top:1px solid var(--lg-line);padding-top:14px;margin:16px 0 4px;font-size:15px;font-weight:600}
summary,button{cursor:pointer}p{margin:5px 0}.entry{display:block;width:100%;margin:4px 0;text-align:left;border:0;padding:9px 12px;background:var(--lg-raised);border-radius:8px}
.entry[aria-pressed=true]{color:var(--lg-accent);background:var(--lg-tint)}
</style>
