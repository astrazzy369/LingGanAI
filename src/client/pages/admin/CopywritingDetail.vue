<script setup lang="ts">
import {ref,computed} from 'vue'
import {useAdmin,date,statusLabel} from '../../services/admin'
interface History{id:string;createdAt:number;status:string;retryTarget:string|null}
interface Detail extends History{
 taskId:string;taskVersion:number;model:string;keyVersion:number;mappingVersion:number;feature:string;promptVersion:string
 errorCode:string;requestId:string;latency:number;inputTokens:number;outputTokens:number;totalTokens:number
 completedAt:number;deadline:number;bodyLimit:number;maxTokens:number;productMode:string;samples:number;hasSource:number;direction?:string;imageCount?:number
}
const {read,load,error,loading}=useAdmin()
const dialog=ref<HTMLDialogElement>(),data=ref<{current:Detail;history:History[]}>()
const current=computed(()=>data.value?.current)
const target=(t:string|null)=>t?({title:'重试标题',body:'重试正文',topics:'重试话题',all:'重写当前文案'}[t]??'重试'):'生成'
function open(id:string){
 if(loading.value)return
 data.value=undefined
 dialog.value?.showModal()
 void load(async()=>{data.value=await read('/admin/tasks/'+encodeURIComponent(id)+'/copywriting')})
}
defineExpose({open})
</script>
<template>
 <dialog ref="dialog" aria-label="文案任务详情">
  <header><h2>文案任务详情</h2><button class="secondary-button" @click="dialog?.close()">关闭</button></header>
  <p v-if="error" role="alert">{{error}}</p><p v-if="loading">正在读取…</p>
  <template v-if="current">
   <h3>模型与提示词规则</h3>
   <p>{{current.model}} · {{current.feature==='copywriting-personal'?'个人文风开启':'个人文风关闭'}} · 模板版本 {{current.promptVersion||'—'}}</p>
   <p v-if="current.direction">{{current.direction}} · {{current.imageCount||0}} 张图片</p>
   <p v-if="current.bodyLimit">正文上限 {{current.bodyLimit}} 字 · 模型输出上限 {{current.maxTokens}} Token</p>
   <RouterLink to="/admin/prompts">管理文案配置与创作方向 →</RouterLink>
   <h3>执行信息与日志</h3>
   <p>{{statusLabel[current.status]||current.status}} · {{date(current.createdAt)}} · {{current.latency??'—'}} ms</p>
   <p>执行 ID {{current.id}}<br>供应商请求 {{current.requestId||'未返回'}}<br>错误码 {{current.errorCode||'无'}}</p>
   <p>Token 输入 / 输出 / 合计　{{current.inputTokens??'—'}} / {{current.outputTokens??'—'}} / {{current.totalTokens??'—'}}</p>
   <h3>执行历史与快照</h3>
   <p>{{target(current.retryTarget)}} · 草稿版本 {{current.taskVersion??'—'}} · 模型绑定版本 {{current.mappingVersion??'—'}} · 凭据版本 {{current.keyVersion}}</p>
   <p>{{current.hasSource?'有关联笔记':'无关联笔记'}} · {{current.productMode==='own-product'?'关联商品':'未关联自有商品'}} · 样稿 {{current.samples}} 篇</p>
   <p v-if="data?.history.length">同一任务最近 50 次执行，点击切换快照</p>
   <button v-for="row in data?.history" :key="row.id" class="entry" :aria-pressed="row.id===current.id" @click="open(row.id)">{{date(row.createdAt)}} · {{target(row.retryTarget)}} · {{statusLabel[row.status]||row.status}} · {{row.id.slice(0,8)}}</button>
  </template>
 </dialog>
</template>
<style scoped>
dialog{margin:auto;width:min(640px,94vw);max-height:85dvh;overflow:auto;padding:0 22px 22px;border:0;border-radius:16px;font-size:14px;line-height:1.7;overflow-wrap:anywhere;color:var(--lg-text)}
dialog::backdrop{background:#1d182a66}header{display:flex;position:sticky;top:0;background:var(--lg-surface);align-items:center;justify-content:space-between}
h2{font-size:18px}h3{border-top:1px solid var(--lg-line);padding-top:14px;margin:16px 0 4px;font-size:15px}p{margin:5px 0}
.entry{display:block;width:100%;text-align:left;border:0;padding:10px;background:var(--lg-raised);cursor:pointer}.entry[aria-pressed=true]{color:var(--lg-accent);background:var(--lg-tint)}
</style>
