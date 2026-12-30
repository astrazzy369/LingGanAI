<script setup lang="ts">
import {confirmAction} from '../services/decision'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {useAuthStore} from '../stores/auth'
import {api} from '../services/auth'
import {jobs,refreshJobs,trackTicket,clearJobs,activeJob,progressLabel,names,personalLimits,type Ticket} from '../services/studio-jobs'
import JobProgress from './JobProgress.vue'
import JobSupport from './JobSupport.vue'
const supportFor=ref('')
const auth=useAuthStore(),dialog=ref<HTMLDialogElement>(),detail=ref<Ticket>(),error=ref(''),price=ref<number>(),busy=ref(false),now=ref(Date.now())
const active=computed(()=>jobs.value.filter(activeJob))
const remaining=computed(()=>detail.value?.notes?.filter(n=>n.state!=='done')??[])
const untilCheck=computed(()=>Math.max(0,Math.ceil(((detail.value?.idleDeadline??0)-now.value)/1000)))
const wait=computed(()=>Math.max(0,...remaining.value.map(n=>Math.ceil((n.retryAt-now.value)/1000))))
let tick=0,last=0,loading=false,turn=0,lastLimits=0,pendingOpen=false
async function inspect(id:string,reload=false){
 const token=++turn
 if(!reload){detail.value=undefined;price.value=undefined;error.value=''}
 try{
  const item=await api<Ticket>('/jobs/'+id)
  if(token!==turn)return
  detail.value=item
  if(item.kind==='capture'&&!activeJob(item)&&item.state!=='done'&&price.value===undefined){
   const amount=item.hd?(await api<{action:string;amount:number}[]>('/points/costs')).find(i=>i.action==='note_hd')?.amount:0
   if(token===turn)price.value=amount
  }
 }catch(e){if(token===turn)error.value=(e as Error).message}
}
async function update(){
 if(loading)return
 loading=true;last=Date.now()
 const withLimits=dialog.value?.open&&(!personalLimits.value||last-lastLimits>=30000)
 try{await refreshJobs(withLimits);if(withLimits)lastLimits=last;if(dialog.value?.open&&detail.value&&activeJob(detail.value))await inspect(detail.value.id,true)}
 catch(e){if(dialog.value?.open)error.value=(e as Error).message}
 finally{
  loading=false
  if(pendingOpen){pendingOpen=false;if(dialog.value?.open)void update()}
 }
}
function open(){
 if(!dialog.value?.open)dialog.value?.showModal()
 turn++;error.value='';detail.value=undefined;supportFor.value='';lastLimits=0
 if(loading)pendingOpen=true
 else void update()
}
async function pause(){
 if(!detail.value||busy.value)return
 const id=detail.value.id
 busy.value=true;error.value=''
 try{
  await api<Ticket>('/jobs/'+id+'/pause',{method:'POST',csrf:auth.csrfToken,body:{}})
  if(detail.value?.id===id){await inspect(id);void update()}
 }catch(e){if(detail.value?.id===id){await inspect(id);error.value=(e as Error).message}}
 finally{busy.value=false}
}
async function retry(){
 if(!detail.value||busy.value||wait.value||price.value===undefined)return
 const id=detail.value.id
 busy.value=true;error.value=''
 try{
  const item=await api<Ticket>('/jobs/'+id+'/retry',{method:'POST',csrf:auth.csrfToken,body:{expectedPoints:price.value}})
  if(detail.value?.id===id){detail.value=item;price.value=undefined;trackTicket(item)}
 }catch(e){if(detail.value?.id===id){await inspect(id);error.value=(e as Error).message}}
 finally{busy.value=false}
}
const verdict={match:'可见特征一致',different:'发现商品差异',uncertain:'建议人工核对'}
async function stop(item:Ticket){
 const queued=item.state==='queued'
 if(busy.value||!activeJob(item)||item.stopping)return
 if(!await confirmAction(queued?'取消排队？':'停止任务？',queued?'取消排队中的「'+(item.operation==='reverse'?'反推提示词':names[item.kind])+'」？未执行项不会提交。':'停止「'+(item.operation==='reverse'?'反推提示词':names[item.kind])+'」的后续步骤？已完成内容会保留，已提交的请求会等待结果，未执行项不会提交。',queued?'取消排队':'停止任务','danger'))return
 busy.value=true;error.value=''
 const epoch=auth.identityEpoch
 try{
  const updated=await api<Ticket>('/jobs/'+item.id+(queued?'/cancel':'/stop'),{method:'POST',csrf:auth.csrfToken,body:{}})
  if(epoch!==auth.identityEpoch)return
  if(detail.value?.id===item.id){turn++;detail.value=updated;if(updated.state==='stopped')await inspect(item.id,true)}
  trackTicket(updated)
 }catch(e){if(epoch===auth.identityEpoch){error.value=(e as Error).message;void update()}}
 finally{busy.value=false}
}
function destination(item:Ticket){
 if(item.kind==='commerce')return {path:'/app/commerce'}
 if(item.kind==='wash')return {path:'/app/tools/photo-wash',query:{batch:item.resultId}}
 if(item.workId)return {path:'/app/'+(item.taskKind==='topics'?'copywriting':item.taskKind),query:{work:item.workId}}
 if(item.kind==='capture')return {path:'/app/assets',query:{tab:'imported'}}
 if(item.kind==='live')return {path:'/app/live',query:{video:item.resultId}}
 return {path:'/app/'+(item.kind==='single'?'images':item.kind==='variants'||item.taskKind==='topics'?'topics':item.kind),query:{task:item.taskId}}
}
function resume(){if(!document.hidden&&Date.now()-last>=2500)void update()}
function reset(){turn++;clearJobs();supportFor.value='';pendingOpen=false;detail.value=undefined;dialog.value?.close()}
watch([()=>auth.user?.id,()=>auth.identityEpoch],()=>{reset();void update()})
onMounted(()=>{
 void update()
 window.addEventListener('studio-open-jobs',open)
 if(new URLSearchParams(location.search).get('queue')==='open')open()
 document.addEventListener('visibilitychange',resume)
 tick=window.setInterval(()=>{
  if(document.hidden)return
  const time=Date.now(),opened=dialog.value?.open
  if(opened)now.value=time
  if(time-last>=(active.value.length?2500:opened?15000:120000))void update()
 },1000)
})
onBeforeUnmount(()=>{document.removeEventListener('visibilitychange',resume);window.clearInterval(tick);window.removeEventListener('studio-open-jobs',open);reset()})
</script>
<template>
 <button class="job-trigger" type="button" aria-label="后台任务" @click="open">
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M7 5h10M7 10h10M7 15h10M3 5h.2M3 10h.2M3 15h.2"/></svg>
  任务队列 <b v-if="active.length">{{active.length}}</b>
 </button>
 <Teleport to="body"><dialog ref="dialog" class="job-hub" aria-label="任务队列" @close="supportFor=''">
  <header><strong>任务队列</strong><button @click="dialog?.close()" aria-label="关闭任务队列">×</button></header>
  <p v-if="personalLimits">个人并发上限 · 图片 {{personalLimits.image}} 张 / 视频 {{personalLimits.video}} 个<br>
   每项功能最多同时执行 {{personalLimits.jobs}} 个任务、等待 {{personalLimits.queue}} 个。实际启动还受模型、供应商和服务器负载限制。</p>
  <p v-else>正在核对个人并发上限。任务按当前可用资源公平调度。</p>
  <p v-if="error" role="alert">{{error}}</p>
  <div v-if="detail?.kind==='vision'">
   <button @click="open">← 返回列表</button>
   <h3>{{detail.operation==='reverse'?'反推提示词':detail.operation==='locate'?'商品定位':'商品一致性检查'}}</h3>
   <div v-if="detail.operation==='reverse'">
    <p>根据图片推测的提示词，可复制到首页 AI 图片使用。</p>
    <textarea readonly rows="7" aria-label="反推提示词结果" style="width:100%;line-height:1.6" :value="detail.analysis?.result?.inferredPrompt||'未取得完整结果'" @focus="($event.target as HTMLTextAreaElement).select()"/>
   </div>
   <template v-else-if="detail.analysis?.result?.verdict">
    <strong>{{verdict[detail.analysis.result.verdict]}} · 置信度 {{Math.round((detail.analysis.result.confidence??0)*100)}}%</strong>
    <ul><li v-for="finding in detail.analysis.result.findings" :key="finding">{{finding}}</li></ul>
   </template>
   <p v-else>定位结果已保存，回到原图选择相同配置即可复用。</p>
  </div>
  <div v-else-if="detail">
   <button @click="open">← 返回列表</button>
   <h3>批量解析 · 成功 {{detail.done}} / {{detail.total}} 篇</h3>
   <JobProgress v-if="activeJob(detail)" :waiting="detail.state==='queued'" :label="progressLabel(detail)" :percent="(detail.done||detail.failed)?(detail.done+detail.failed)*100/detail.total:undefined"/>
   <p v-if="detail.idleDeadline">{{untilCheck?'若无新进度，'+untilCheck+' 秒后自动检查超时':'正在核对解析结果'}} · 不自动重发付费请求</p>
   <button v-if="activeJob(detail)" class="stop-job" :disabled="busy||!!detail.stopping||!!detail.pausing" @click="stop(detail)">{{detail.state==='queued'?'取消排队':'停止任务'}}</button>
   <button v-if="activeJob(detail)&&!detail.stopping" :disabled="busy||!!detail.pausing" @click="pause">{{detail.pausing?'当前篇完成后暂停':'暂停解析'}}</button>
   <p>失败 {{detail.failed}} 篇</p>
   <div v-if="!activeJob(detail)&&detail.state!=='cancelled'&&remaining.length" class="retry">
    <p>{{detail.error||'只处理失败及未开始项，已成功的笔记会跳过。'}}</p>
    <button :disabled="busy||!!wait||price===undefined" @click="retry">{{wait?'可重试倒计时 '+wait+' 秒':price===undefined?'正在读取解析设置':(detail.failed?'重试未完成 ':'继续解析 ')+remaining.length+' 篇'}}</button>
   </div>
   <div v-for="note in detail.notes" :key="note.ordinal" class="job-line"><span>{{note.ordinal+1}}. {{note.name||'待解析笔记'}}</span><small>{{note.state==='done'?(note.cached?'已缓存 · 免费':'已完成'):note.error||'待处理'}}</small></div>
  </div>
  <template v-else>
   <p v-if="!jobs.length">暂无后台任务</p>
   <article v-for="item in jobs" :key="item.id">
    <div class="job-line"><strong>{{item.workId?(item.kind==='single'?'单张重做':'局部改写'):item.operation==='check'?'商品一致性检查':item.operation==='locate'?'商品定位':(item.operation==='reverse'?'反推提示词':names[item.kind])}} · {{item.kind==='images'||item.kind==='full-note'?'步骤 ':''}}{{item.done}} / {{item.total}}{{item.kind==='capture'?' 篇':item.kind==='live'||item.kind==='wash'?' 张':''}}</strong><small>{{new Date(item.createdAt).toLocaleString('zh-CN')}}</small></div>
    <p v-if="item.kind==='wash'">批量洗图</p>
    <p v-if="item.taskName" class="job-name">{{item.taskName}}</p>
    <JobProgress v-if="activeJob(item)" :waiting="item.state==='queued'" :label="progressLabel(item)" :percent="(item.done||item.failed)?(item.done+item.failed)*100/item.total:undefined"/>
    <p v-else>{{item.error||item.label}}</p>
    <button v-if="item.kind==='capture'" @click="inspect(item.id)">{{item.failed?'查看并重试':item.state==='paused'?'查看并继续':'解析明细'}}</button>
    <button v-if="item.kind==='vision'&&item.done" @click="inspect(item.id)">查看结果</button>
    <button v-if="activeJob(item)" class="stop-job" :disabled="busy||!!item.stopping||!!item.pausing" @click="stop(item)">{{item.stopping?'停止中…':item.state==='queued'?'取消排队':'停止任务'}}</button>
    <RouterLink v-if="item.kind!=='vision'" :to="destination(item)" @click="dialog?.close()">{{item.kind==='capture'?'我导入的笔记':'查看任务'}} →</RouterLink>
    <button type="button" class="support-toggle" :aria-expanded="supportFor===item.id" @click="supportFor=supportFor===item.id?'':item.id">{{supportFor===item.id?'收起任务反馈':'任务反馈'}}</button>
    <JobSupport v-if="supportFor===item.id" :job-id="item.id"/>
   </article>
  </template>
 </dialog></Teleport>
</template>
<style scoped>
.job-hub button{display:inline-flex;align-items:center;gap:6px;background:var(--lg-field);color:var(--lg-text);padding:7px 10px;border:1px solid var(--lg-line);border-radius:9px;cursor:pointer;white-space:nowrap;font-size:13px}
.job-trigger b{color:var(--lg-accent)}
.job-hub{width:min(500px,94vw);padding:22px;max-height:85dvh;border-radius:18px;background:var(--lg-surface);border:1px solid var(--lg-line);color:var(--lg-text);font-size:14px;overflow:auto}
.job-hub::backdrop{background:#05081299;backdrop-filter:blur(4px)}
.job-hub header,.job-line{display:flex;align-items:center;gap:12px;justify-content:space-between}
.job-hub header{font-size:19px}
.job-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.job-line{margin:10px 0;overflow-wrap:anywhere}
.job-hub article{padding:12px 0;border-top:1px solid var(--lg-line)}
.job-hub p,.job-hub small{color:var(--lg-muted);font-size:12px;line-height:1.6}
.job-hub a{margin-left:10px;color:var(--lg-accent);font-size:13px}
.job-hub .support-toggle{margin:5px 0 5px 10px}
.job-hub [role=alert],.retry button{color:#fcac87}
.job-hub .stop-job{color:#ffb8ad;background:#f6766612;border-color:#fb887447;margin-right:8px}
.job-hub .stop-job:hover:enabled{background:#f6766628}
.job-hub button:disabled{opacity:.6}
</style>
