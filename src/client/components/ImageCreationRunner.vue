<script setup lang="ts">
import LiveDeliveryStatus from './LiveDeliveryStatus.vue'
import GenerationWash from './GenerationWash.vue'
import type {WashChoice} from '../../shared/photo-wash'
const wash=ref<WashChoice>()
import PointPrice from './PointPrice.vue'
import {queuedRun,activeJob,jobs,progressLabel} from '../services/studio-jobs'
import JobProgress from './JobProgress.vue'
import {useGenerationPoints} from '../services/generation-points'
import LiveClipEditor from './LiveClipEditor.vue'
import ImageVersionLibrary from './ImageVersionLibrary.vue'
import InlineLiveDialog from './InlineLiveDialog.vue'
import {useResultLive} from '../composables/useResultLive'
import PictureProgress from './PictureProgress.vue'
import GeneratedPicture from './GeneratedPicture.vue'
import MobileShareButton from './MobileShareButton.vue'
import CreationModelSelect from './CreationModelSelect.vue'
import CreationEmpty from './CreationEmpty.vue'
import {computed,nextTick,onBeforeUnmount,onActivated,onDeactivated,ref,watch} from 'vue'
import {useRoute} from 'vue-router'
import {api,ApiError} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {providerStatus,type ProviderStatus} from '../services/providers'
import {listImageCreationRuns,getImageCreationRun,type ImageCreationRun} from '../services/image-creations'
import {creationStatus} from '../services/copywriting'
import type {BusinessRecord} from '../services/business'
import ImageModeSwitch from './ImageModeSwitch.vue'
import {imageModelInput,modelConflict} from '../services/image-model-support'
const props=defineProps<{imageData?:Record<string,any>;modeTarget?:string;missingCategory?:boolean;linkFirst?:boolean;actionTarget?:string;modelTarget?:string;task?:BusinessRecord;dirty:boolean;locked:boolean;capability:'image_generation'|'image_edit';prepare:()=>Promise<BusinessRecord>}>()
const emit=defineEmits<{advanced:[value:boolean];busy:[value:boolean]}>(),auth=useAuthStore(),route=useRoute()
const status=ref<ProviderStatus>(),items=ref<ImageCreationRun[]>([]),selected=ref<ImageCreationRun>(),nextOffset=ref<number|null>(null),all=ref(false),busy=ref(false),loading=ref(false),error=ref(''),message=ref('')
type PendingRequest={idempotencyKey:string;taskId:string}
const pending=ref<PendingRequest>(),pendingStorage=()=>'linggan-image-creation-pending:'+(auth.user?.id??'')
const executionScope=()=>JSON.stringify([auth.user?.id,auth.identityEpoch,props.task?.id,props.capability])
const mapping=computed(()=>status.value?.mappings.find(m=>m.purpose===props.capability&&m.usable===true)),model=computed(()=>mapping.value?.modelId)
const imageSpec=computed(()=>imageModelInput(props.imageData??props.task?.data))
const incompatible=computed(()=>modelConflict(mapping.value,imageSpec.value))
const {pointLabel,verify}=useGenerationPoints(()=>[{module:'image',model:mapping.value,count:1}],error)
let generation=0,alive=true,controller:AbortController|undefined
function recoverPending(){pending.value=undefined;try{const raw=sessionStorage.getItem(pendingStorage()),value=raw?JSON.parse(raw):null;if(value&&typeof value.idempotencyKey==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(value.idempotencyKey)&&typeof value.taskId==='string')pending.value=value}catch{}}
function remember(key=pendingStorage(),value:PendingRequest|null=pending.value??null){try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{}}
function settlePending(request:PendingRequest,key:string){remember(key,null);if(pendingStorage()===key&&pending.value?.idempotencyKey===request.idempotencyKey)pending.value=undefined}
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'操作未完成，请查询执行记录'}
async function load(preferred?:string,append=false,allowCrossTask=false){
 const epoch=++generation;controller?.abort();const active=new AbortController();controller=active;loading.value=true
 error.value='';message.value=''
 const taskId=props.task?.id,showAll=all.value
 try{
  const [settings,history]=await Promise.all([providerStatus(active.signal,undefined,'batch:'+(props.task?.id??'')),listImageCreationRuns(showAll?undefined:taskId,append?nextOffset.value??0:0,active.signal)])
  if(!alive||epoch!==generation)return;status.value=settings;items.value=append?[...items.value,...history.items]:history.items;nextOffset.value=history.nextOffset
  if(append&&!preferred)return
  const routeId=typeof route.query.run==='string'?route.query.run:undefined
  let choice:string|undefined
  try{const saved=JSON.parse(sessionStorage.getItem('single-version:'+executionScope())??'null');if(props.linkFirst&&saved?.latest===history.items[0]?.id)choice=saved?.id}catch{}
  const id=preferred??(routeId&&history.items.some(r=>r.id===routeId)?routeId:undefined)??history.items.find(r=>r.id===selected.value?.id)?.id??choice??history.items[0]?.id
  const run=id?await getImageCreationRun(id,active.signal):undefined
  if(alive&&epoch===generation)selected.value=run&&(allowCrossTask||showAll||!taskId||run.creation.taskId===taskId)?run:undefined
 }catch(e){if(alive&&epoch===generation)report(e)}finally{if(epoch===generation)loading.value=false}
}
async function choose(id:string){
 if(busy.value||props.locked||loading.value||!props.linkFirst&&!items.value.some(run=>run.id===id))return
 const epoch=++generation,taskId=props.task?.id,showAll=all.value;controller?.abort();const active=new AbortController();controller=active
 busy.value=true;emit('busy',true);error.value='';message.value=''
 try{const run=await getImageCreationRun(id,active.signal);if(alive&&epoch===generation&&(showAll||!taskId||run.creation.taskId===taskId)){
  selected.value=run;checked.value=true
  if(props.linkFirst){
   try{sessionStorage.setItem('single-version:'+executionScope(),JSON.stringify({id,latest:items.value[0]?.id}))}catch{}
   message.value='已切换到所选版本，原作品和其他版本均已保留'
  }
 }}catch(e){if(alive&&epoch===generation)report(e)}finally{busy.value=false;emit('busy',false)}
}
async function query(){
 if(!pending.value||busy.value||props.locked||loading.value)return
 const scope=executionScope(),version=props.task?.version,request={...pending.value},storage=pendingStorage();busy.value=true;emit('busy',true);error.value='';message.value=''
 const valid=()=>alive&&executionScope()===scope&&props.task?.version===version
 try{
  const run=await api<ImageCreationRun>('/image-creations/requests/'+encodeURIComponent(request.idempotencyKey))
  if(run.status!=='submitted')settlePending(request,storage)
  if(!valid())return
  selected.value=run;await load(run.id,false,true)
  if(valid())message.value='已查询服务器图片记录，没有重新提交模型请求'
 }catch(e){if(valid())report(e)}finally{busy.value=false;emit('busy',false)}
}
async function generate(){
 if(busy.value||props.locked||loading.value||pending.value||!props.task||!model.value||incompatible.value)return
 const scope=executionScope(),storage=pendingStorage(),credentialVersion=mapping.value!.credentialVersion,modelId=mapping.value!.modelId,mappingVersion=mapping.value!.version
 let request:PendingRequest|undefined,version:number|undefined
 const valid=()=>alive&&executionScope()===scope&&(version===undefined||props.task?.version===version)
 busy.value=true;emit('busy',true);error.value='';message.value=''
 try{
  if(!await verify()||!valid())return
  selected.value=undefined
  const task=await props.prepare();await nextTick()
  if(!valid()||task.id!==props.task?.id||task.version!==props.task?.version)return
  version=task.version;request={idempotencyKey:crypto.randomUUID(),taskId:task.id};pending.value=request;remember(storage,request)
  const run=await queuedRun<ImageCreationRun>('single',{...(props.linkFirst&&wash.value?{wash:wash.value}:{}),autoSave:!!props.linkFirst,taskId:task.id,expectedVersion:task.version,credentialVersion,modelId,mappingVersion,idempotencyKey:request.idempotencyKey},()=>{settlePending(request!,storage);emit('busy',false)},valid)
  if(run.status!=='submitted')settlePending(request,storage)
  if(!valid())return
  selected.value=run;await load(run.id)
  if(!valid())return
  if(run.autoSaveFailed)error.value='图片生成成功，自动保存未确认，请刷新核对或手动保存。';else if(run.status==='succeeded')message.value=run.savedWork?'已自动保存至「我的作品」':'图片生成成功，草稿内容保持当前编辑';else error.value=run.errorMessage??'执行未完成，请核对记录'
 }catch(e){
  if(request&&e instanceof ApiError&&e.status>=400&&e.status<500)settlePending(request,storage)
  if(valid()){report(e);if(request&&pending.value?.idempotencyKey===request.idempotencyKey)error.value+='。先查询本次执行或刷新历史，系统不会自动重发'}
 }finally{busy.value=false;emit('busy',false)}
}
const checked=ref(true)
async function saveWork(){
 if(!selected.value||selected.value.status!=='succeeded'||!available.value||!checked.value||live.running||busy.value||props.locked||loading.value)return;const id=selected.value.id,epoch=generation;busy.value=true;emit('busy',true);error.value='';message.value=''
 try{const work=await api<BusinessRecord>('/image-creations/runs/'+id+'/work',{method:'POST',csrf:auth.csrfToken,body:live.selected.length?{composition:{live:live.selected}}:{}});if(!alive||epoch!==generation)return;const run=await getImageCreationRun(id);if(!alive||epoch!==generation)return;selected.value=run;message.value=work.deletedAt?'该作品已在回收站，请到我的作品恢复':'作品已保存，可在我的作品继续编辑'}catch(e){if(alive&&epoch===generation)report(e)}finally{busy.value=false;emit('busy',false)}
}
function clearPending(){pending.value=undefined;remember();message.value='本地查询标记已清除；这不会取消已提交的调用，请先核对记录再发起新请求'}
async function chooseImage(next:string){
 const run=selected.value?.id,current=singleId.value
 if(!run||props.locked||current===next||busy.value||loading.value||live.running)return
 busy.value=true;emit('busy',true);error.value=''
 try{
  await api('/image-creations/runs/'+run+'/candidate',{method:'POST',csrf:auth.csrfToken,body:{current,next}})
  if(selected.value?.id===run){await load(run);message.value='已切换主图，原作品保留。'}
 }catch(e){error.value=(e as Error).message}
 finally{busy.value=false;emit('busy',false)}
}
function resetHistory(){selected.value=undefined;items.value=[];nextOffset.value=null;error.value='';message.value='';void load()}
watch(()=>props.task?.id,()=>wash.value=undefined)
watch(()=>auth.user?.id,()=>{recoverPending();status.value=undefined},{immediate:true,flush:'sync'})
watch([()=>auth.user?.id,()=>auth.identityEpoch,()=>props.task?.id,()=>props.capability,all],resetHistory,{immediate:true,flush:'sync'})
const clock=ref(Date.now()),previewError=ref(false),previewReady=ref(false),previewAttempt=ref(0),ticker=setInterval(()=>{clock.value=Date.now()},1000)
const metadataAvailable=computed(()=>!!selected.value?.asset?.available&&selected.value.asset.expiresAt>clock.value&&!previewError.value)
const available=computed(()=>metadataAvailable.value&&previewReady.value),previewKey=computed(()=>selected.value?.id+':'+selected.value?.result?.assetId)
const singleId=computed(()=>String(selected.value?.result?.assetId??''))
const live=useResultLive(()=>selected.value?.id,()=>available.value?[singleId.value]:[],()=>checked.value?[singleId.value]:[])
watch(previewKey,()=>{checked.value=true})
watch(()=>selected.value,()=>{previewError.value=false;previewReady.value=false;previewAttempt.value++},{flush:'sync'})
function previewEvent(event:Event,success:boolean){const img=event.currentTarget as HTMLImageElement;if(img.dataset.previewKey!==previewKey.value||img.dataset.previewAttempt!==String(previewAttempt.value))return;if(success)previewReady.value=metadataAvailable.value&&img.naturalWidth>0;else{previewError.value=true;previewReady.value=false}}
onBeforeUnmount(()=>{clearInterval(ticker);alive=false;generation++;controller?.abort()})
const ticket=computed(()=>jobs.value.find(j=>!j.workId&&j.taskId===props.task?.id&&j.kind==='single'&&activeJob(j)))
watch(ticket,(current,old)=>{
 if(!current&&old?.taskId&&old.taskId===props.task?.id&&alive&&!busy.value)void load()
})
// Keep teleported controls exclusive to the selected tab.
const panelActive=ref(true)
onDeactivated(()=>{panelActive.value=false})
onActivated(()=>{
 if(panelActive.value)return
 panelActive.value=true
 clock.value=Date.now()
 
})
</script>
<template>
 <section class="record-editor glass-panel copywriting-runner image-creation-runner" aria-label="单张图片生成与执行记录">
  <JobProgress v-if="live.running" label="正在制作 Live 图"/>
  <JobProgress v-else-if="ticket||busy" :label="ticket?progressLabel(ticket):'正在准备创作'" :waiting="ticket?.state==='queued'" count="出图 0 / 1"/>
  <header v-if="!linkFirst" class="data-heading"><div><p class="eyebrow">IMAGE CREATION</p><h2>单张图片生成与执行记录</h2><p class="data-help">根据已保存任务生成一张图片，结果独立预览，由你决定何时保存。</p></div><button class="secondary-button" :disabled="busy||locked||loading" @click="load()">刷新图片执行记录</button></header>
  <p v-if="!linkFirst&&!model" class="data-help">请在「API 与模型」中绑定图片模型。</p>
  <div v-if="ticket||pending&&busy" style="max-width:320px;margin:16px auto"><PictureProgress :index="0" :active="ticket?.state==='running'" :label="ticket?.state==='running'?'生成中':'排队中'"/></div>
  <p v-if="!linkFirst&&!task" class="data-help">新建或打开图片任务后开始生成，仍可查看历史执行。</p>
  <Teleport :to="modeTarget||modelTarget||actionTarget||'body'" :disabled="!panelActive||(!modeTarget&&!modelTarget&&!actionTarget)" defer>
   <ImageModeSwitch standard :disabled="busy||loading||locked||!!pending" @change="emit('advanced',$event)"/>
  </Teleport>
  <Teleport :to="modelTarget||actionTarget||'body'" :disabled="!panelActive||(!modelTarget&&!actionTarget)" defer>
   <button v-if="linkFirst&&!auth.canOpen('/app/tools/photo-wash')" type="button" class="secondary-button" @click="auth.denied()">自动洗图</button>
   <GenerationWash v-if="linkFirst&&auth.canOpen('/app/tools/photo-wash')" v-model="wash" :disabled="busy||loading||locked" />
   <CreationModelSelect :image-spec="imageSpec" button-quote v-model="status" :purposes="[capability]" :disabled="busy||loading||locked" />
  </Teleport>
  <Teleport :to="actionTarget||'body'" :disabled="!panelActive||(!actionTarget)" defer><div class="data-actions"><button type="button" class="primary" :disabled="missingCategory||busy||locked||loading||!!pending||!!ticket||!task||!model||!!incompatible" @click="generate">{{busy?'正在处理…':'生成一张图片'}}<PointPrice v-if="!busy" :price="pointLabel"/></button><Teleport :to="modelTarget||'body'" :disabled="!panelActive||(!modelTarget)" defer><span v-if="dirty" class="data-help">生成前先保存当前草稿，版本冲突时停止。</span></Teleport></div></Teleport>
  <div v-if="pending" class="creation-pending"><p class="data-help">存在待确认的图片请求，断线不代表没有消耗。只查询，不自动重新生成。</p><button type="button" class="secondary-button" :disabled="busy||locked||loading" @click="query">查询本次图片执行</button><button type="button" class="text-button" :disabled="busy||locked" @click="clearPending">清除本地图片查询标记</button></div>
  <p v-if="error" role="alert" class="data-error">{{error}}</p><p v-if="message" role="status" class="data-success">{{message}}</p>
  <ImageVersionLibrary v-if="linkFirst&&task" :key="task.id" kind="single" :task-id="task.id" :current="selected?.id" :disabled="busy||loading||locked||live.running" @choose="choose"/>
  <CreationEmpty v-if="actionTarget&&!selected&&!busy&&!loading&&!pending&&!ticket" text="创作结果将在这里呈现"/>
  <section v-if="selected" data-testid="image-creation-result" class="provider-result">
   <template v-if="!linkFirst">
   <h3>本次图片结果 · {{creationStatus[selected.status]??selected.status}}</h3>
   <p v-if="selected.errorMessage" class="data-error">{{selected.errorMessage}}</p>
   </template>
   <template v-else-if="selected.status!=='succeeded'">
    <p class="data-help">{{selected.errorMessage||creationStatus[selected.status]||'请稍后刷新状态'}}</p>
    <button v-if="['unknown_provider_state','submitted'].includes(selected.status)" type="button" class="secondary-button" :disabled="busy||locked||loading" @click="choose(selected.id)">刷新生成状态</button>
   </template>
   <template v-if="selected.status==='succeeded'&&selected.result">
    <InlineLiveDialog v-if="live.dialog" v-bind="live.dialog" :existing="live.versions.map(v=>v.imageId)" @close="live.dialog=undefined" @submitted="live.submitted"/>
   <p v-if="live.error" class="data-error">{{live.error}}</p>
   <LiveDeliveryStatus v-if="live.jobs.length" :rows="live.jobs" :locked="busy||live.composing" @refresh="live.refresh"/>
   <template v-for="(clip,index) in live.jobs" :key="clip.id">
    <div v-if="clip.editSource&&clip.size">
     <strong>实况图 {{index+1}} · 待确认</strong>
     <LiveClipEditor :locked="live.composing" :job-id="clip.id" :source="clip.editSource" :size="clip.size" @busy="live.composing=$event" @saved="live.acceptVideo"/>
    </div>
   </template>
   <p v-for="failed in live.jobs.filter(j=>j.status==='failed'&&!j.upstreamDone)" :key="failed.id" class="data-help">
    实况图尚未交付。<RouterLink :to="{path:'/app/live',query:{video:failed.id}}">查看原任务及取回选项</RouterLink>，请先核对，避免重复生成。
   </p>
   <p v-if="live.composing" role="status" class="data-help">正在合成所选片段…</p>
   <p v-else-if="live.running" role="status" class="data-help">实况图制作中 · 已完成 {{live.jobs.filter(j=>j.status==='succeeded').length}} / {{live.jobs.length}}，可继续调整文案和选图。 <button class="text-button" @click="live.stop">停止生成</button></p>
   <GeneratedPicture :gallery="[{id:selected.result.assetId,index:0,inspect:!!selected.canInspect,asset:selected.asset,createdAt:selected.createdAt}]" :choosing-disabled="locked" :candidates="selected.result.candidateIds" @choose="chooseImage" :inspect="!!selected.canInspect" :version="live.versions[0]" :phase="live.jobs[0]?.status" :generating="live.running" @make="live.open(singleId)" @switch="live.toggle(singleId)" v-if="metadataAvailable"  single :index="0" :asset-id="selected.result.assetId" :order="checked?1:0" :ready="available" :locked="busy||loading" @toggle="checked=!checked">
     <img :key="previewKey+':'+previewAttempt" :data-preview-key="previewKey" :data-preview-attempt="previewAttempt" class="creation-image" :src="'/api/v1/assets/'+encodeURIComponent(selected.result.assetId)+'/download?inline=1'" alt="本次生成图片" @load="previewEvent($event,true)" @error="previewEvent($event,false)">
    </GeneratedPicture>
    <p v-if="metadataAvailable&&!previewReady" class="data-help">正在加载当前图片，加载成功后可以保存。</p><p v-if="!metadataAvailable" class="data-help">图片已过期或不可用，执行记录仍保留。无法解码的图片不会用于当前预览或保存。</p>
    <p v-if="selected.asset" class="data-help">图片保留至 {{new Date(selected.asset.expiresAt).toLocaleString('zh-CN')}}，保存作品不延长文件期限。</p>
    <div class="data-actions result-delivery-actions">
     <MobileShareButton :composition="live.count?{live:live.selected}:undefined" :asset-ids="[selected.result.assetId]" :disabled="live.running||busy||locked||loading||!available||!checked"/>
     <button type="button" class="secondary-button" :disabled="live.running||busy||locked||loading||!available||!checked||!!selected.savedWork&&!selected.savedWork.automatic"  @click="saveWork">保存生成图片为作品</button><a v-if="available" class="secondary-button" :href="'/api/v1/assets/'+encodeURIComponent(selected.result.assetId)+'/download'">下载生成图片</a><RouterLink v-if="selected.savedWork&&!selected.savedWork.deletedAt" class="secondary-button" :to="{path:'/app/images',query:{work:selected.savedWork.id}}">图片局部编辑</RouterLink><RouterLink class="secondary-button" to="/app/works">打开我的作品</RouterLink></div>
    <p v-if="selected.savedWork" class="data-help">{{selected.savedWork.deletedAt?'作品已在回收站，可在我的作品恢复':'本次生成已保存为作品'}}</p>
    <p v-if="!linkFirst" class="data-help">保存本次生成的原始图片，不替换任务中的参考图。同次执行只保存一份作品；可在我的作品编辑说明，来源和原图片引用保留。</p>
   </template>
   <template v-if="!linkFirst">
   <p v-if="selected.status==='unknown_provider_state'" class="data-help">结果尚未确认，请先刷新生成状态，避免重复生成。</p>
   </template>
  </section>
  <details v-if="!linkFirst" class="creation-history" :open="!actionTarget"><summary>执行历史与恢复</summary><label class="checkbox-label"><input v-model="all" type="checkbox" :disabled="busy||locked||loading">查看全部图片任务历史</label><p v-if="loading">正在读取图片执行记录…</p><p v-if="!loading&&!items.length" class="data-help">暂无图片创作记录。</p><article v-for="run in items" :key="run.id" class="provider-history"><strong>{{creationStatus[run.status]??run.status}}</strong><small>{{new Date(run.createdAt!).toLocaleString('zh-CN')}}</small><button type="button" class="secondary-button" :disabled="busy||locked||loading" @click="choose(run.id)">查看图片执行 {{run.id.slice(0,8)}}</button></article><button v-if="nextOffset!==null" type="button" class="secondary-button" :disabled="busy||locked||loading" @click="load(undefined,true)">加载更多图片执行记录</button></details>
 </section>
</template>

<style scoped>
.link-result-label{font-size:13px;font-weight:500;color:var(--muted,var(--lg-muted));margin-top:22px}
</style>
