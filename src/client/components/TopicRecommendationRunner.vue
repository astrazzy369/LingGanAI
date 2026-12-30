<script setup lang="ts">
import PointPrice from './PointPrice.vue'
import {useGenerationPoints} from '../services/generation-points'
import MobileShareButton from './MobileShareButton.vue'
import CreationModelSelect from './CreationModelSelect.vue'
import CreationEmpty from './CreationEmpty.vue'
import {computed,nextTick,onBeforeUnmount,ref,watch} from 'vue'
import {api,ApiError} from '../services/auth'
import {providerStatus,type MemberRun,type ProviderStatus} from '../services/providers'
import {listRecords,saveRecord,type BusinessRecord} from '../services/business'
import {creationStatus} from '../services/copywriting'
import {useAuthStore} from '../stores/auth'

interface TopicRun extends MemberRun<{tags:string[]}> {creation:{taskId:string;taskVersion:number}}
interface PendingRequest {idempotencyKey:string;taskId:string;taskVersion:number}
const props=defineProps<{actionTarget?:string;modelTarget?:string;task?:BusinessRecord;locked:boolean;prepare:()=>Promise<BusinessRecord>}>()
const emit=defineEmits<{busy:[value:boolean]}>(),auth=useAuthStore()
const settings=ref<ProviderStatus>(),selected=ref<TopicRun>(),history=ref<TopicRun[]>([]),selectedTags=ref<string[]>([]),savedNames=ref(new Set<string>())
const nextOffset=ref<number|null>(null),busy=ref(false),loading=ref(false),error=ref(''),message=ref(''),pending=ref<PendingRequest>()
const mapping=computed(()=>settings.value?.mappings.find(m=>m.purpose==='text'&&m.usable))
const cleanTag=(value:string)=>value.trim().replace(/^#+/,'').trim()
const nameKey=(value:string)=>cleanTag(value).toLocaleLowerCase()
const tags=computed<string[]>(()=>{
 if(selected.value?.status!=='succeeded'||!Array.isArray(selected.value.result?.tags))return []
 const seen=new Set<string>(),result:string[]=[]
 for(const value of selected.value.result.tags){if(typeof value!=='string')continue;const tag=cleanTag(value),key=nameKey(tag);if(tag&&!seen.has(key)){seen.add(key);result.push(tag)}}
 return result
})
const chosen=computed(()=>tags.value.filter(tag=>selectedTags.value.includes(tag)))
const uncertain=computed(()=>selected.value?.status==='submitted'||selected.value?.status==='unknown_provider_state')
const canSave=computed(()=>chosen.value.some(tag=>!savedNames.value.has(nameKey(tag))))
let alive=true,epoch=0,controller:AbortController|undefined
const owner=()=>auth.user?.id??''
const scope=()=>JSON.stringify([owner(),auth.identityEpoch,props.task?.id,props.task?.version])
const storageKey=()=>props.task&&owner()?'linggan-topic-recommendation-pending:'+owner()+':'+props.task.id:''
const current=(turn:number,key:string)=>alive&&turn===epoch&&key===scope()
function setBusy(value:boolean){busy.value=value;emit('busy',value)}
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'操作未完成，请查询原执行记录'}
function remember(key=storageKey(),value:PendingRequest|null=pending.value??null){if(!key)return;try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{}}
function recover(){
 pending.value=undefined
 try{const raw=sessionStorage.getItem(storageKey()),value=raw?JSON.parse(raw):null;if(value&&/^[A-Za-z0-9_-]{16,100}$/.test(value.idempotencyKey)&&value.taskId===props.task?.id&&Number.isSafeInteger(value.taskVersion))pending.value=value}catch{}
}
function accept(run:TopicRun){
 selected.value=run;selectedTags.value=[...tags.value]
 history.value=[run,...history.value.filter(item=>item.id!==run.id)]
}
function settle(run:TopicRun,request:PendingRequest,key:string){
 // Provider unknown and submitted outcomes remain query-only across reloads.
 if(['submitted','unknown_provider_state'].includes(run.status))return
 remember(key,null)
 if(pending.value?.idempotencyKey===request.idempotencyKey)pending.value=undefined
}
async function load(append=false){
 const turn=++epoch,key=scope(),taskId=props.task?.id;controller?.abort();const active=new AbortController();controller=active;loading.value=true;error.value=''
 try{
  const [status,result]=await Promise.all([providerStatus(active.signal,undefined,'topics:'+(props.task?.id??'')),taskId?api<{items:TopicRun[];nextOffset:number|null}>('/topic-recommendations/runs?'+new URLSearchParams({taskId,offset:String(append?nextOffset.value??0:0),limit:'20'}),{signal:active.signal}):Promise.resolve({items:[],nextOffset:null})])
  if(!current(turn,key))return
  settings.value=status;const items=result.items.filter(run=>run.creation?.taskId===taskId)
  history.value=append?[...history.value,...items.filter(run=>!history.value.some(old=>old.id===run.id))]:items;nextOffset.value=result.nextOffset
  if(!append){const run=items.find(item=>item.id===selected.value?.id)??items[0];if(run)accept(run);else{selected.value=undefined;selectedTags.value=[]}}
 }catch(e){if(current(turn,key))report(e)}finally{if(current(turn,key))loading.value=false}
}
async function choose(id:string){
 if(busy.value||loading.value||props.locked||!history.value.some(run=>run.id===id))return
 const turn=++epoch,key=scope();setBusy(true);error.value='';message.value=''
 try{const run=await api<TopicRun>('/topic-recommendations/runs/'+encodeURIComponent(id));if(current(turn,key)&&run.creation?.taskId===props.task?.id)accept(run)}catch(e){if(current(turn,key))report(e)}finally{setBusy(false)}
}
const {pointLabel,verify}=useGenerationPoints(()=>[{module:'topics',model:mapping.value,count:1}],error)
async function generate(){
 if(busy.value||loading.value||props.locked||pending.value||uncertain.value||!props.task||!mapping.value)return
 const account=owner(),taskId=props.task.id,identity=auth.identityEpoch,pin={...mapping.value};setBusy(true);error.value='';message.value=''
 let request:PendingRequest|undefined,requestStorage='',turn=epoch,key=scope()
 try{
  if(!await verify()||!alive||owner()!==account||auth.identityEpoch!==identity||props.task?.id!==taskId)return
  const task=await props.prepare();await nextTick()
  if(!alive||owner()!==account||auth.identityEpoch!==identity||props.task?.id!==taskId||task.id!==taskId||props.task?.version!==task.version)return
  // Saving the prepared task may have started a version-history refresh. Its
  // late response cannot overwrite this new generation result.
  turn=++epoch;key=scope();controller?.abort();loading.value=false
  request={idempotencyKey:crypto.randomUUID(),taskId:task.id,taskVersion:task.version};requestStorage=storageKey();pending.value=request;remember(requestStorage,request)
  selected.value=undefined;selectedTags.value=[]
  const run=await api<TopicRun>('/topic-recommendations/runs',{method:'POST',csrf:auth.csrfToken,body:{taskId:task.id,expectedVersion:task.version,credentialVersion:pin.credentialVersion,modelId:pin.modelId,mappingVersion:pin.version,idempotencyKey:request.idempotencyKey}})
  settle(run,request,requestStorage)
  if(!current(turn,key)||run.creation?.taskId!==task.id||run.creation.taskVersion!==task.version)return
  accept(run)
  if(run.status==='succeeded')message.value='话题推荐已生成，选择后可复制或保存到个人话题资料。'
  else error.value=run.errorMessage??(uncertain.value?'生成状态未确认，请查询原请求，不会自动重新生成。':'话题推荐未成功，请稍后再试。')
 }catch(e){
  if(request&&e instanceof ApiError&&e.status>=400&&e.status<500){remember(requestStorage,null);if(pending.value?.idempotencyKey===request.idempotencyKey)pending.value=undefined}
  if(current(turn,key)){report(e);if(request)error.value+='。先查询本次执行，系统不会自动重发。'}
 }finally{setBusy(false)}
}
async function query(){
 if(!pending.value||busy.value||loading.value||props.locked)return
 const request={...pending.value},requestStorage=storageKey(),turn=++epoch,key=scope();setBusy(true);error.value='';message.value=''
 try{
  const run=await api<TopicRun>('/topic-recommendations/requests/'+encodeURIComponent(request.idempotencyKey))
  settle(run,request,requestStorage)
  if(!current(turn,key)||run.creation?.taskId!==props.task?.id||run.creation.taskVersion!==request.taskVersion)return
  accept(run);message.value='已查询原执行记录，没有重新提交模型请求。'
  if(['submitted','unknown_provider_state'].includes(run.status))error.value=run.errorMessage??'生成状态仍未确认，请稍后刷新记录，系统不会自动重发。'
 }catch(e){if(current(turn,key)){report(e);if(e instanceof ApiError&&e.status===404)error.value+='。服务器暂未找到原请求，请稍后继续查询。'}}finally{setBusy(false)}
}
async function copySelected(){
 if(!chosen.value.length)return
 const turn=epoch,key=scope(),text=chosen.value.map(tag=>'#'+tag).join(' ')
 try{await navigator.clipboard.writeText(text);if(current(turn,key))message.value='所选话题已复制。'}catch{if(current(turn,key))error.value='复制失败，请选中话题文字手动复制。'}
}
async function saveSelected(){
 if(busy.value||loading.value||props.locked||!chosen.value.length||!selected.value||!canSave.value)return
 const turn=epoch,key=scope(),runId=selected.value.id,selection=[...chosen.value],csrf=auth.csrfToken
 const valid=()=>current(turn,key)&&selected.value?.id===runId
 setBusy(true);error.value='';message.value=''
 try{
  const library=await listRecords('topics',{limit:50,offset:0});if(!valid())return
  // The personal library is capped at 20, so one 50-record page covers every
  // active topic. Refuse uncertain pagination rather than risk duplicates.
  if(library.nextOffset!==null)throw Error('个人话题列表尚未读全，请先在话题资料页核对。')
  const existing=library.items.filter(record=>!record.deletedAt),known=new Set(existing.map(record=>nameKey(record.name)))
  savedNames.value=new Set(known)
  const fresh=selection.filter(tag=>!known.has(nameKey(tag)))
  if(existing.length+fresh.length>20)throw Error('个人话题最多 20 项，请减少所选话题或先整理个人资料。')
  let count=0
  for(const tag of fresh){
   if(!valid())return
   await saveRecord('topics',{name:tag,kind:'topic',data:{category:'笔记推荐',favorite:false}},csrf)
   if(!valid())return
   known.add(nameKey(tag));savedNames.value=new Set(known);count++
  }
  if(valid())message.value=count?'已保存 '+count+' 个话题；已有的 '+(selection.length-count)+' 个已跳过。':'所选话题已在个人资料中，没有重复保存。'
 }catch(e){if(valid()){report(e);error.value+='。已成功保存的项目保留，再次保存前会先核对个人话题。'}}finally{setBusy(false)}
}
watch([()=>auth.user?.id,()=>auth.identityEpoch,()=>props.task?.id,()=>props.task?.version],()=>{
 epoch++;controller?.abort();selected.value=undefined;selectedTags.value=[];history.value=[];nextOffset.value=null;savedNames.value=new Set();error.value='';message.value='';recover();void load()
},{immediate:true,flush:'sync'})
onBeforeUnmount(()=>{alive=false;epoch++;controller?.abort()})
</script>
<template>
 <section class="copywriting-runner topic-recommendation-runner" aria-label="话题推荐">
  <Teleport :to="modelTarget||actionTarget||'body'" :disabled="!modelTarget&&!actionTarget" defer>
   <CreationModelSelect button-quote v-model="settings" :purposes="['text']" :disabled="busy||loading||locked" />
  </Teleport>
  <Teleport :to="actionTarget||'body'" :disabled="!actionTarget" defer><div class="data-actions"><button type="button" class="primary" :disabled="busy||loading||locked||!!pending||uncertain||!task||!mapping" @click="generate">{{busy?'正在处理…':'生成推荐话题'}}<PointPrice v-if="!busy" :price="pointLabel"/></button></div></Teleport>
  <div v-if="pending" class="creation-pending"><p class="data-help">本次执行尚待确认，只查询原请求，不自动重新生成。</p><button class="secondary-button" type="button" :disabled="busy||loading||locked" @click="query">查询本次话题执行</button></div>
  <p v-if="error" class="data-error" role="alert">{{error}}</p><p v-if="message" class="data-success" role="status">{{message}}</p>
  <CreationEmpty v-if="!selected&&!busy&&!loading&&!pending" text="适合这篇笔记的话题，在这里找到"/>
  <p v-if="busy&&!tags.length" class="data-help" role="status">正在处理本次话题任务…</p>
  <section v-if="selected" data-testid="topic-recommendation-result" class="provider-result">
   <template v-if="tags.length"><div class="data-heading"><h2>推荐话题</h2><span class="data-help">已选 {{chosen.length}} / {{tags.length}}</span></div><p class="data-help">根据原笔记上下文推荐，可自由选择；推荐结果不代表平台实时热榜。</p>
    <div class="topic-tag-pool"><label v-for="tag in tags" :key="tag" class="topic-tag" :class="{'is-selected':selectedTags.includes(tag)}"><input v-model="selectedTags" type="checkbox" :value="tag" :disabled="busy||locked">#{{tag}}<small v-if="savedNames.has(nameKey(tag))">已保存</small></label></div>
    <div class="data-actions result-delivery-actions">
     <MobileShareButton :asset-ids="[]" :copy-run-id="selected.id" :topics="chosen" :disabled="busy||locked||loading||!chosen.length"/>
     <button type="button" class="secondary-button" :disabled="busy||locked||!chosen.length"  @click="copySelected">复制所选话题</button><button type="button" class="secondary-button" :disabled="busy||locked||loading||!canSave" @click="saveSelected">保存所选到个人话题</button><RouterLink class="text-button" to="/app/topics?library=1">我的话题资料</RouterLink></div>
   </template>
   <p v-else class="data-help">{{creationStatus[selected.status]??selected.status}}{{selected.errorMessage?'：'+selected.errorMessage:''}}</p>
   <button v-if="uncertain" type="button" class="secondary-button" :disabled="busy||loading||locked" @click="choose(selected.id)">刷新生成状态</button>
  </section>
 </section>
</template>
<style scoped>
.topic-recommendation-runner{min-width:0}.topic-tag-pool{display:flex;flex-wrap:wrap;gap:12px;margin:24px 0}.topic-tag{display:flex;align-items:center;gap:7px;border:1px solid var(--line,var(--lg-line));background:var(--lg-raised);border-radius:24px;padding:10px 15px;cursor:pointer;overflow-wrap:anywhere;max-width:100%;font-size:14px}.topic-tag.is-selected{background:var(--lg-field);border-color:var(--lg-accent);color:var(--lg-accent)}.topic-tag input{width:15px;height:15px;margin:0;accent-color:var(--lg-accent)}.topic-tag small{font-size:11px;opacity:.7}.topic-recommendation-runner .provider-result{margin-top:20px}
</style>
