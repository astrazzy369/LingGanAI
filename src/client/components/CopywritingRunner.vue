<script setup lang="ts">
import PointPrice from './PointPrice.vue'
import {queuedRun,activeJob,jobs,progressLabel} from '../services/studio-jobs'
import JobProgress from './JobProgress.vue'
import {useGenerationPoints} from '../services/generation-points'
import MobileShareButton from './MobileShareButton.vue'
import CreationModelSelect from './CreationModelSelect.vue'
import CopyActionIcon from './CopyActionIcon.vue'
import CreationEmpty from './CreationEmpty.vue'
import {computed,nextTick,onBeforeUnmount,ref,watch} from 'vue'
import {useRoute} from 'vue-router'
import {api,ApiError} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {providerStatus,type ProviderStatus} from '../services/providers'
import {listCopywritingRuns,getCopywritingRun,creationStatus,type CopywritingRun} from '../services/copywriting'
import type {BusinessRecord} from '../services/business'
const props=defineProps<{count?:number;titleModel?:import('../services/providers').Mapping;hotTitle?:string;linkFirst?:boolean;actionTarget?:string;modelTarget?:string;task?:BusinessRecord;dirty:boolean;locked:boolean;prepare:()=>Promise<BusinessRecord>}>()
const emit=defineEmits<{busy:[value:boolean];apply:[run:CopywritingRun]}>(),auth=useAuthStore(),route=useRoute()
const status=ref<ProviderStatus>(),selected=ref<CopywritingRun>(),busy=ref(false),loading=ref(false),error=ref(''),message=ref('')
const editionIndex=ref(0)
const currentCopy=computed(()=>{
 const run=selected.value
 if(!run?.result)return
 return run.editions?.[editionIndex.value]??{sourceTopics:run.sourceTopics,runId:run.id,index:0,result:run.result,savedWork:run.savedWork}
})
watch(()=>selected.value?.id,()=>{editionIndex.value=Number(selected.value?.creation.input.retryIndex??0)},{flush:'sync'})
function showEdition(index:number){
 editionIndex.value=index
 message.value=''
}
type RetryTarget='title'|'body'|'topics'|'all'
type PendingRequest={idempotencyKey:string;taskId:string;retry?:{runId:string;index?:number;target:RetryTarget}}
const pending=ref<PendingRequest>(),pendingStorage=()=>'linggan-copywriting-pending:'+(auth.user?.id??'')
const executionScope=()=>JSON.stringify([auth.user?.id,auth.identityEpoch,props.task?.id])
const differentTitle=computed(()=>!!props.hotTitle&&!!selected.value&&props.hotTitle!==selected.value.creation.input.hotTitle)
const mapping=computed(()=>props.hotTitle?props.titleModel:status.value?.mappings.find(m=>m.purpose==='text'&&m.usable===true)),model=computed(()=>mapping.value?.modelId)
const {pointLabel,unitLabel,verify}=useGenerationPoints(()=>[{module:'copy',model:mapping.value,count:1,copyCount:props.hotTitle?1:props.count}],error)
let generation=0,alive=true,controller:AbortController|undefined
function recoverPending(){pending.value=undefined;try{const raw=sessionStorage.getItem(pendingStorage()),value=raw?JSON.parse(raw):null;if(value&&typeof value.idempotencyKey==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(value.idempotencyKey)&&typeof value.taskId==='string')pending.value=value}catch{}}
function remember(key=pendingStorage(),value:PendingRequest|null=pending.value??null){try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{}}
function settlePending(request:PendingRequest,key:string){remember(key,null);if(pendingStorage()===key&&pending.value?.idempotencyKey===request.idempotencyKey)pending.value=undefined}
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'操作未完成，请查询执行记录'}
async function load(preferred?:string,allowCrossTask=false){
 const epoch=++generation;controller?.abort();const active=new AbortController();controller=active;loading.value=true
 error.value='';message.value=''
 const taskId=props.task?.id
 try{
  const [settings,history]=await Promise.all([props.hotTitle?undefined:providerStatus(active.signal,undefined,'copy:'+(props.task?.id??'')),listCopywritingRuns(taskId,0,active.signal)])
  if(!alive||epoch!==generation)return;status.value=settings
  const routeId=typeof route.query.run==='string'?route.query.run:undefined
  const id=preferred??(routeId&&history.items.some(r=>r.id===routeId)?routeId:undefined)??history.items.find(r=>r.id===selected.value?.id)?.id??history.items[0]?.id
  let run=id?await getCopywritingRun(id,active.signal):undefined
  // A failed block retry remains in history; reopening the task should still
  // present its last successful three-part base rather than a blank result.
  if(!preferred&&run&&run.status!=='succeeded'&&typeof run.creation?.input?.retryRunId==='string'&&alive&&epoch===generation){
   const base=await getCopywritingRun(run.creation.input.retryRunId,active.signal)
   if(alive&&epoch===generation&&base.status==='succeeded'&&base.creation.taskId===run.creation.taskId){error.value=run.errorMessage??'最近一次重试未成功，已保留原文案';run=base}
  }
  if(alive&&epoch===generation)selected.value=run&&(allowCrossTask||!taskId||run.creation.taskId===taskId)?run:undefined
 }catch(e){if(alive&&epoch===generation)report(e)}finally{if(epoch===generation)loading.value=false}
}
async function query(){
 if(!pending.value||busy.value||props.locked||loading.value)return
 const scope=executionScope(),version=props.task?.version,request={...pending.value},storage=pendingStorage();busy.value=true;emit('busy',true);error.value='';message.value=''
 const valid=()=>alive&&executionScope()===scope&&props.task?.version===version
 try{
  const run=await api<CopywritingRun>('/copywriting/requests/'+encodeURIComponent(request.idempotencyKey))
  if(run.status!=='submitted')settlePending(request,storage)
  if(!valid())return
  if(request.retry&&run.status!=='succeeded'){
   if(selected.value?.id!==request.retry.runId){const base=await getCopywritingRun(request.retry.runId);if(!valid())return;selected.value=base}
   if(!valid())return
   await load(request.retry.runId,true)
   if(valid()&&run.status!=='submitted')error.value=run.errorMessage??'本次重试未成功，原文案已保留'
  }else{selected.value=run;await load(run.id,true)}
  if(valid())message.value='已查询服务器文案记录，没有重新提交模型请求'
 }catch(e){if(valid())report(e)}finally{busy.value=false;emit('busy',false)}
}
async function generate(target?:RetryTarget){
 if(busy.value||props.locked||loading.value||pending.value||!props.task||!model.value)return
 const base=target?selected.value:undefined
 if(target&&(!base||base.status!=='succeeded'||!base.result||base.creation.taskId!==props.task.id))return
 const scope=executionScope(),storage=pendingStorage(),credentialVersion=mapping.value!.credentialVersion,modelId=mapping.value!.modelId,mappingVersion=mapping.value!.version
 let request:PendingRequest|undefined,version:number|undefined
 const valid=()=>alive&&executionScope()===scope&&(version===undefined||props.task?.version===version)
 busy.value=true;emit('busy',true);error.value='';message.value=''
 try{
  if(!await verify(!!target)||!valid())return
  const expectedPoints=(target?unitLabel:pointLabel).value?.hold
  if(!target)selected.value=undefined
  const task=await props.prepare();await nextTick()
  if(!valid()||task.id!==props.task?.id||task.version!==props.task?.version)return
  version=task.version;request={idempotencyKey:crypto.randomUUID(),taskId:task.id,...(target&&base?{retry:{runId:base.id,target,...(base.editions?{index:editionIndex.value}:{})}}:{})};pending.value=request;remember(storage,request)
  const run=await queuedRun<CopywritingRun>('copywriting',{autoSave:!!props.linkFirst,...(!props.hotTitle&&expectedPoints!=null?{expectedPoints}:{}),taskId:task.id,expectedVersion:task.version,credentialVersion,modelId,mappingVersion,idempotencyKey:request.idempotencyKey,...(request.retry?{retry:request.retry}:{})},()=>{settlePending(request!,storage);emit('busy',false)},valid)
  if(run.status!=='submitted')settlePending(request,storage)
  if(!valid())return
  if(target&&run.status!=='succeeded'){selected.value=base;await load(base!.id)}else{selected.value=run;await load(run.id)}
  if(!valid())return
  if(run.autoSaveFailed)error.value='文案生成成功，自动保存未确认，请刷新核对或手动保存。';else if(run.status!=='succeeded')error.value=run.errorMessage??'执行未完成，请核对记录'
 }catch(e){
  if(request&&e instanceof ApiError&&e.status>=400&&e.status<500)settlePending(request,storage)
  if(valid()){report(e);if(request&&pending.value?.idempotencyKey===request.idempotencyKey)error.value+='。先查询本次执行或刷新页面，系统不会自动重发'}
 }finally{busy.value=false;emit('busy',false)}
}
async function copyAll(){
 if(!currentCopy.value||selected.value?.status!=='succeeded')return
 error.value='';message.value=''
 try{const result=currentCopy.value.result;await navigator.clipboard.writeText([result.title,result.body,result.tags.map((t:string)=>'#'+t).join(' ')].filter(Boolean).join('\n\n'));message.value='已复制全套文案'}catch{error.value='未能访问剪贴板，请使用HTTPS或手动复制文案'}
}
async function saveWork(){
 if(!currentCopy.value||!selected.value||selected.value.status!=='succeeded'||busy.value||props.locked||loading.value)return
 const id=selected.value.id,edition=currentCopy.value,epoch=generation;busy.value=true;emit('busy',true);error.value='';message.value=''
 try{const work=await api<BusinessRecord>('/copywriting/runs/'+edition.runId+'/work',{method:'POST',csrf:auth.csrfToken,body:edition.index?{index:edition.index}:{}});if(!alive||epoch!==generation)return;const run=await getCopywritingRun(id);if(!alive||epoch!==generation)return;selected.value=run;message.value=work.deletedAt?'该作品已在回收站，请到我的作品恢复':'作品已保存，可在我的作品继续编辑'}catch(e){if(alive&&epoch===generation)report(e)}finally{busy.value=false;emit('busy',false)}
}
function clearPending(){pending.value=undefined;remember();message.value='本地查询标记已清除；这不会取消已提交的调用，请先核对记录再发起新请求'}

function resetHistory(){selected.value=undefined;error.value='';message.value='';void load()}
watch(()=>auth.user?.id,()=>{recoverPending();status.value=undefined},{immediate:true,flush:'sync'})
watch([()=>auth.user?.id,()=>auth.identityEpoch,()=>props.task?.id],resetHistory,{immediate:true,flush:'sync'})
onBeforeUnmount(()=>{alive=false;generation++;controller?.abort()})
const ticket=computed(()=>jobs.value.find(j=>!j.workId&&j.taskId===props.task?.id&&j.kind==='copywriting'&&activeJob(j)))
watch(ticket,(current,old)=>{
 if(!current&&old?.taskId&&old.taskId===props.task?.id&&alive&&!busy.value)void load()
})
</script>
<template>
 <section class="record-editor glass-panel copywriting-runner" aria-label="生成文案">
  <JobProgress v-if="ticket||busy" :label="ticket?progressLabel(ticket):'正在准备创作'" :waiting="ticket?.state==='queued'" count="01 / 01"/>
  <p v-if="!hotTitle&&!loading&&!model" class="data-help">暂无可用文本模型，请先在「API 与模型」中完成绑定。</p>
  <Teleport v-if="!hotTitle" :to="modelTarget||actionTarget||'body'" :disabled="!modelTarget&&!actionTarget" defer>
   <CreationModelSelect button-quote v-model="status" :purposes="['text']" :disabled="busy||loading||locked" />
  </Teleport>
  <Teleport :to="actionTarget||'body'" :disabled="!actionTarget" defer><div class="data-actions"><button type="button" class="primary" :disabled="busy||locked||loading||!!pending||!!ticket||!task||!model||!!ticket" @click="generate()">{{busy?'正在处理…':linkFirst?(count&&count>1&&!hotTitle?'生成文案 · '+count+'条':'生成文案'):'生成一次文案'}}<PointPrice :fixed="!hotTitle" v-if="!busy" :price="pointLabel"/></button><Teleport :to="modelTarget||'body'" :disabled="!modelTarget" defer><span v-if="dirty" class="data-help">生成前会先保存当前草稿；版本冲突时停止提交。</span></Teleport></div></Teleport>
  <div v-if="pending" class="creation-pending"><p class="data-help">存在待确认的本次请求。网络中断不代表未产生调用；只查询，不自动重发。</p><button type="button" class="secondary-button" :disabled="busy||locked||loading" @click="query">查询本次执行</button><button type="button" class="text-button" :disabled="busy||locked" @click="clearPending">清除本地查询标记</button></div>
  <p v-if="error" role="alert" class="data-error">{{error}}</p><p v-if="message" role="status" class="data-success">{{message}}</p>
  <div v-if="hotTitle&&!selected&&!pending" class="title-wait" role="status">
   <svg viewBox="0 0 36 36" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="6" y="3" width="24" height="30" rx="4"/><path d="M12 11h12m-12 7h12m-12 7h7"/></svg>
   <h3>{{busy?'正在创作文案…':loading?'正在读取任务…':'标题已选好'}}</h3>
   <p v-if="!busy&&!loading">点击「生成文案」，在这里查看标题、正文和话题。</p>
  </div>
  <CreationEmpty v-else-if="actionTarget&&!selected&&!busy&&!loading&&!pending" text="让好文案，从这里开始"/>
  <section v-if="selected" data-testid="copywriting-result" class="provider-result">
   <p v-if="selected.status!=='succeeded'" role="status">{{selected.errorMessage||creationStatus[selected.status]}}</p>
   <template v-if="selected.status==='succeeded'&&currentCopy">
    <div v-if="selected.editions?.length" class="copy-editions" role="group" aria-label="选择生成的文案">
     <button v-for="(edition,i) in selected.editions" :key="edition.runId+'-'+edition.index" type="button" :aria-pressed="editionIndex===i" :disabled="busy||loading||!!ticket" @click="showEdition(i)">文案 {{i+1}}</button>
     <button type="button" class="rewrite-one" aria-label="重写当前文案" :disabled="busy||locked||loading||!!pending||!!ticket||!model||task?.id!==selected.creation.taskId" @click="generate('all')"><span class="retry-label"><CopyActionIcon name="refresh"/>重写当前文案</span><PointPrice :fixed="!hotTitle" :price="unitLabel"/></button>
    </div>
    <p v-if="differentTitle" class="data-help">以下是上次生成的文案。已更换参考标题，请点击「生成文案」更新。</p>
    <section class="copy-block"><header><h3>生成标题</h3><button type="button" aria-label="重新生成标题" :disabled="busy||locked||loading||!!pending||differentTitle||!!ticket||!model||task?.id!==selected.creation.taskId" @click="generate('title')"><span class="retry-label"><CopyActionIcon name="refresh"/>重新生成</span><PointPrice :fixed="!hotTitle" :price="unitLabel"/></button></header><p class="copy-title">{{currentCopy.result.title}}</p></section>
    <section class="copy-block"><header><h3>生成正文</h3><button type="button" aria-label="重新生成正文" :disabled="busy||locked||loading||!!pending||differentTitle||!!ticket||!model||task?.id!==selected.creation.taskId" @click="generate('body')"><span class="retry-label"><CopyActionIcon name="refresh"/>重新生成</span><PointPrice :fixed="!hotTitle" :price="unitLabel"/></button></header><p class="copywriting-body">{{currentCopy.result.body}}</p></section>
    <section class="copy-block"><header><h3>推荐话题</h3><span v-if="currentCopy.sourceTopics" class="data-help">沿用原文话题</span><button v-else type="button" aria-label="重新生成话题" :disabled="busy||locked||loading||!!pending||differentTitle||!!ticket||!model||task?.id!==selected.creation.taskId" @click="generate('topics')"><span class="retry-label"><CopyActionIcon name="refresh"/>重新生成</span><PointPrice :fixed="!hotTitle" :price="unitLabel"/></button></header><div class="copy-topics"><span v-for="(tag,i) in currentCopy.result.tags" :key="i">#{{tag}}</span><p v-if="!currentCopy.result.tags.length" class="data-help">本次没有推荐话题，可以重新生成话题。</p></div></section>
    <div class="data-actions copy-actions result-delivery-actions">
     <MobileShareButton :asset-ids="[]" :copy-run-id="currentCopy.runId" :copy-index="currentCopy.index||undefined" :disabled="busy||locked||loading"/>
     <button type="button" class="secondary-button" :disabled="busy||locked||loading||!!currentCopy.savedWork" @click="saveWork"><CopyActionIcon name="save"/>{{currentCopy.savedWork?'已保存为作品':'保存为作品'}}</button>
     <RouterLink class="secondary-button" :to="currentCopy.savedWork&&!currentCopy.savedWork.deletedAt?{path:'/app/copywriting',query:{work:currentCopy.savedWork.id}}:'/app/works'">打开文案作品</RouterLink>
     <button type="button" class="secondary-button" :disabled="busy||locked" @click="copyAll"><CopyActionIcon name="copy"/>一键复制全套文案</button>
    </div>
    <button v-if="!linkFirst" type="button" class="secondary-button" :disabled="busy||locked||loading||dirty||task?.id!==selected.creation.taskId" @click="emit('apply',{...selected,result:currentCopy.result})">应用到当前草稿</button>
    <p v-if="currentCopy.savedWork" class="data-help">{{currentCopy.savedWork.deletedAt?'作品已在回收站，可在我的作品恢复':'本次生成已保存为作品'}}</p>
    <p v-if="!linkFirst" class="data-help">保存的是本次生成原文。可保存后到我的作品编辑，来源保留并标记已编辑。应用到草稿只替换标题、正文和话题，未保存修改时不能应用。</p>
   </template>
  </section>
  <MobileShareButton v-if="hotTitle&&!(selected?.status==='succeeded'&&selected.result)" :asset-ids="[]" disabled/>
 </section>
</template>

<style scoped>
.copy-editions{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}
.copy-editions button{min-width:84px;min-height:34px;color:var(--lg-text);background:var(--lg-surface);border:1px solid var(--lg-line);border-radius:7px;font-size:13px;cursor:pointer}
.copy-editions .rewrite-one{display:flex;align-items:center;gap:10px;margin-left:auto;padding:6px 10px;flex-wrap:wrap}
.copy-editions button:disabled{opacity:.55;cursor:not-allowed}
.copy-editions button[aria-pressed=true]{color:var(--lg-accent);background:var(--lg-tint);border-color:var(--lg-accent);font-weight:600}

.title-wait{text-align:center;margin:auto;padding:48px 10px;color:var(--lg-muted);font-size:13px;line-height:1.8}
.title-wait svg{color:var(--lg-accent);width:38px}
.title-wait h3{font-size:17px;margin:10px 0;color:var(--lg-text)}
.title-wait p{max-width:240px;margin:auto}
.copy-block>header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}.copy-block h3{font-size:13px;margin:0}.copy-block header button{border:1px solid var(--lg-edge);border-radius:7px;background:var(--lg-field);color:var(--lg-text);font-size:13px;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:102px;min-height:36px;font-weight:600;cursor:pointer}.copy-block header button:disabled{opacity:.45;cursor:not-allowed}.copy-title,.copy-block .copywriting-body{border:1px solid var(--lg-line);background:var(--lg-bg);border-radius:8px;padding:13px 14px;font-size:13px;line-height:1.9;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--lg-text)}.copy-topics{display:flex;gap:7px;flex-wrap:wrap;border:1px solid var(--lg-line);border-radius:8px;padding:12px}.copy-topics span{background:var(--lg-raised);border:1px solid var(--lg-line);border-radius:5px;padding:4px 7px;font-size:11px;color:var(--lg-secondary)}

.copywriting-runner .provider-result{border:none;padding:0;margin:0;gap:0}
.copy-block{border:1px solid var(--lg-line);border-radius:10px;background:var(--lg-surface);padding:14px 16px;margin:0 0 12px}
.retry-label{display:inline-flex;align-items:center;gap:5px}
.copy-block header button:hover:enabled{color:var(--lg-accent);border-color:currentColor;background:var(--lg-field)}
.copy-block .copy-title,.copy-block .copywriting-body,.copy-block .copy-topics{border:none;padding:0}
.copywriting-runner .provider-result{container-type:inline-size}
</style>
