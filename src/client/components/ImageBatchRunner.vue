<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {photoScenes,type PhotoScene} from '../../shared/photo-scenes'
import LiveDeliveryStatus from './LiveDeliveryStatus.vue'
import GenerationWash from './GenerationWash.vue'
import type {WashChoice} from '../../shared/photo-wash'
const wash=ref<WashChoice>()
import {confirmAction,confirmGenerationStop} from '../services/decision'
import PointPrice from './PointPrice.vue'
import JobProgress from './JobProgress.vue'
import {jobs,progressLabel,trackTicket} from '../services/studio-jobs'
import {useGenerationPoints,remainingCounts,batchLines} from '../services/generation-points'
import LiveClipEditor from './LiveClipEditor.vue'
import ImageVersionLibrary from './ImageVersionLibrary.vue'
import InlineLiveDialog from './InlineLiveDialog.vue'
import {useResultLive} from '../composables/useResultLive'
import PictureProgress from './PictureProgress.vue'
import GeneratedPicture from './GeneratedPicture.vue'
import MobileShareButton from './MobileShareButton.vue'
import CreationModelSelect from './CreationModelSelect.vue'
import CreationEmpty from './CreationEmpty.vue'
import FullNoteEditor from './FullNoteEditor.vue'
import {createNoteBatchSequence,type NoteBatchStage} from '../services/note-batch-sequence'
import {computed,nextTick,onBeforeUnmount,onActivated,onDeactivated,ref,watch} from 'vue'
import {api,ApiError} from '../services/auth'
import {providerStatus,type ProviderStatus} from '../services/providers'
import {getBatch,listBatches,type ImageBatch,type BatchSummary,type BatchItem} from '../services/image-batches'
import {imageFailureReason,shotAction} from '../services/image-shot-status'
import type {BusinessRecord} from '../services/business'
import {useAuthStore} from '../stores/auth'
import {creationStatus} from '../services/copywriting'
import ImageModeSwitch from './ImageModeSwitch.vue'
import {imageModelInput,selectedConflict} from '../services/image-model-support'
const props=defineProps<{imageData?:Record<string,any>;modeTarget?:string;missingCategory?:boolean;linkFirst?:boolean;actionTarget?:string;modelTarget?:string;fullNote?:boolean;task?:BusinessRecord;dirty:boolean;locked:boolean;mode:string;counts?:Record<string,number>;purposes:string[];prepare:()=>Promise<BusinessRecord>}>()
const emit=defineEmits<{busy:[value:boolean]}>(),auth=useAuthStore()
const settings=ref<ProviderStatus>(),job=ref<ImageBatch>(),history=ref<BatchSummary[]>([]),nextOffset=ref<number|null>(null),all=ref(false),busy=ref(false),loading=ref(false),error=ref(''),message=ref(''),unconfirmed=ref(false),missingCreate=ref(false),pendingKey=ref(''),loaded=ref(new Set<string>()),broken=ref(new Set<string>()),clock=ref(Date.now()),previewAttempt=ref(0)
const endpoint=props.fullNote?'/full-notes':'/image-batches'
const storage=()=>(props.fullNote?'linggan-full-note-pending:':'linggan-image-batch-pending:')+(auth.user?.id??'')
function recoverPending(){pendingKey.value='';try{const value=sessionStorage.getItem(storage());if(value&&/^[A-Za-z0-9_-]{16,100}$/.test(value))pendingKey.value=value}catch{}}
function remember(key=storage(),value=pendingKey.value){try{if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key)}catch{}}
function settleCreate(key:string,requestStorage:string){remember(requestStorage,'');if(storage()===requestStorage&&pendingKey.value===key)pendingKey.value=''}
const sceneByTask=ref<Record<string,PhotoScene>>({})
const selectedScene=computed({
 get:()=>job.value?.status==='active'?job.value.input.scenePolicy??'smart':sceneByTask.value[props.task?.id??'']??'smart',
 set:(value:PhotoScene)=>{if(props.task)sceneByTask.value[props.task.id]=value}
})
const advanced=defineModel<boolean>('advanced',{default:false})
const standard=computed(()=>job.value?.status==='active'?!!job.value.input.standard:!advanced.value)
const selectedPurposes=computed(()=>standard.value?props.purposes.filter(p=>p!=='vision'&&(p!=='text'||props.fullNote)):props.purposes)
const pins=computed(()=>Object.fromEntries([...selectedPurposes.value].sort().map(p=>{const m=settings.value?.mappings.find(m=>m.purpose===p&&m.usable);return [p,m?{modelId:m.modelId,mappingVersion:m.version,credentialVersion:m.credentialVersion}:null]})))
const reusePlan=ref(false)
watch(()=>props.task?.id,()=>{reusePlan.value=false;wash.value=undefined})
const stagePricing=computed(()=>!standard.value&&settings.value?.threeStages&&props.purposes.includes('image_edit'))
const priceCounts=computed(()=>{
 const counts=props.counts??{}
 if(standard.value)return {...counts,text:Number(!!props.fullNote),vision:0}
 return stagePricing.value?{...counts,text:(counts.text??0)+(counts.image_edit??0)}:counts
})
const {pointLabel,checking,verify,fullCopyPoints}=useGenerationPoints(()=>{
 const active=job.value?.status==='active'?job.value:undefined
 const counts=active?remainingCounts(active):priceCounts.value
 return batchLines(counts,!!props.fullNote,!!stagePricing.value,p=>{
  const pin=active?.models[p]
  const model=settings.value?.mappings.find(m=>m.purpose===p&&m.usable&&(!pin||
   m.modelId===pin.modelId&&m.version===pin.mappingVersion&&m.credentialVersion===(pin.credentialVersion??active?.credentialVersion)))
  return model
 },active)
},error)
const imageSpec=computed(()=>imageModelInput(props.imageData??props.task?.data,!standard.value))
const configured=computed(()=>selectedPurposes.value.length>0&&selectedPurposes.value.every(p=>!!pins.value[p])&&
 (job.value?.status==='active'||!selectedConflict(settings.value,selectedPurposes.value,imageSpec.value)))
const revisionChanged=computed(()=>!props.task||job.value?.taskId!==props.task.id||job.value.taskVersion!==props.task.version)
const stale=computed(()=>revisionChanged.value||props.dirty)
const copy=computed(()=>job.value?.items.find(i=>i.stage==='copywriting'))
const pendingCopy=computed(()=>copy.value?.status==='pending')
const pendingAnalysis=computed(()=>job.value?.items.some(i=>i.stage==='analysis'&&i.status==='pending'))
const pendingPlans=computed(()=>job.value?.items.some(i=>i.stage==='plan'&&i.status==='pending'))
const pendingImages=computed(()=>job.value?.items.some(i=>i.stage==='image'&&i.status==='pending'))
const hasRunning=computed(()=>job.value?.items.some(i=>i.status==='running'))
const pictureSlots=computed(()=>job.value?.items.filter(i=>i.stage==='image')??[])
const submitting=ref(false)
const initialCount=computed(()=>Math.max(1,Math.min(100,(props.counts?.image_edit??0)+(props.counts?.image_generation??0))))
const saving=computed(()=>job.value?.items.filter(i=>i.restoringText||i.writeAttempts)??[])
const stageName=(stage:BatchItem['stage'])=>({plan:'规划',analysis:'识图',image:'图片',copywriting:'文案'})[stage]
const needsVerification=(item:BatchItem)=>item.status==='unknown_provider_state'||shotAction(item)==='refresh'
function slotState(item:BatchItem){
 const group=job.value?.items.filter(i=>i.groupIndex===item.groupIndex&&['analysis','plan'].includes(i.stage))??[]
 const running=group.find(i=>i.status==='running')
 const recovery=item.recoveryAt||group.some(i=>i.recoveryAt)
 const stopped=!recovery&&(!['pending','running'].includes(item.status)||job.value?.status!=='active')
 const active=!stopped&&(!!recovery||group.some(i=>i.restoringText)||!!running||item.status==='running')
 const repair=group.find(i=>i.restoringText||i.writeAttempts)
 const label=repair?'恢复'+stageName(repair.stage)+'中':item.writeAttempts?'重新保存中':recovery?'正在取回':stopped?(item.status==='cancelled'?'已停止':needsVerification(item)?'结果待核对':'未生成'):item.status==='running'?(item.dispatchPhase||'生成中'):running?.stage==='analysis'?'识图中':running?'规划中':item.dispatchPhase||'排队中'
 const id=job.value?.input.groups?.[item.groupIndex]?.referenceId
 return {label,active,stopped,source:id?'/api/v1/assets/'+encodeURIComponent(id)+'/download?inline=1&preview=640':undefined}
}
const successes=computed(()=>job.value?.items.filter(i=>i.stage==='image'&&i.status==='succeeded')??[])
const failedShots=computed(()=>job.value?.items.filter(i=>i.stage==='image')
 .flatMap((i,index)=>{
  if(!['failed','blocked','unknown_provider_state'].includes(i.status)&&!(i.status==='cancelled'&&job.value?.retryable))return []
  const failed=i.status==='blocked'?job.value?.items.find(p=>['analysis','plan'].includes(p.stage)&&p.groupIndex===i.groupIndex&&['failed','unknown_provider_state'].includes(p.status)):i
  const reason=failed?.stage==='image'?imageFailureReason(failed):
   i.status==='blocked'&&failed?.errorCode==='OUTPUT_PERSISTENCE_FAILED'?'本地保存失败。可重新核对原回复，验证通过后继续，未提交生图。':
   failed?.errorCode==='PHOTO_RESPONSE_UNAVAILABLE'?'未找回可用的原结果。已停止，未再次调用。':
   failed?.run?.errorMessage??(failed?.status==='unknown_provider_state'?'上游结果未确认，未自动重发。':'该张处理未完成，请核对记录。')
  return [{id:i.id,item:i,position:index+1,action:shotAction(i),resave:i.status==='blocked'&&failed?.errorCode==='OUTPUT_PERSISTENCE_FAILED'?stageName(failed.stage):'',replaceText:failed?.errorCode==='PHOTO_RESPONSE_UNAVAILABLE'?(failed.stage==='analysis'?'识图':'规划'):'',reason:i.status==='cancelled'?'上轮未提交。':(i.status==='blocked'?(failed?.stage==='analysis'?'原图识别未成功。':'看图规划未成功。'):'')+reason}]
 })??[])
const imageKey=(item:BatchItem)=>item.id+':'+item.run?.result?.assetId+':'+previewAttempt.value
const available=(item:BatchItem)=>!!item.run?.asset?.available&&item.run.asset.expiresAt>clock.value&&!broken.value.has(imageKey(item))
const resultIds=ref<string[]>([])
const assetOf=(item:BatchItem)=>String(item.run?.result?.assetId??'')
const gallery=computed(()=>pictureSlots.value.flatMap((i,index)=>i.status==='succeeded'&&available(i)?[{id:assetOf(i),index,inspect:!!i.run?.canInspect,asset:i.run?.asset,createdAt:i.run?.createdAt}]:[]))
const selectable=computed(()=>successes.value.filter(available).map(assetOf).filter(Boolean))
const live=useResultLive(()=>job.value?.id,()=>selectable.value,()=>resultIds.value)
const original=computed(()=>{
 try{return JSON.parse(job.value?.input.sourceNote||'null')}catch{return null}
})
type TextMode='generated'|'original'|'none'
const modeText=ref<TextMode>('none')
const draft=ref<Record<string,{title:string;body:string;tags:string}>>({})
const text=computed(()=>draft.value[modeText.value])
const chosenCopy=computed(()=>text.value?{...text.value,tags:text.value.tags.split(/[\s#,，]+/).filter(Boolean)}:undefined)
const layout=computed(()=>({live:live.selected,copy:chosenCopy.value,omitCopy:!text.value}))
const shareLayout=computed(()=>live.count||text.value?{...layout.value,live:live.selected.filter(v=>v.active)}:undefined)
const editorKey=computed(()=>job.value?.id&&auth.user?.id?'delivery:'+auth.user.id+':'+job.value.id:'')
watch(editorKey,key=>{
 draft.value={};modeText.value=props.fullNote?'generated':'none'
 if(!key)return
 try{const state=JSON.parse(sessionStorage.getItem(key)??'null')
 if(state?.draft){draft.value=state.draft;modeText.value=state.mode}
 }catch{}
},{immediate:true,flush:'sync'})
watch([original,()=>copy.value?.run?.result],([source,generated])=>{
 for(const [key,item] of Object.entries({original:source,generated})){
  if(!item||draft.value[key])continue
  const tags=item.tags??item.topics??[]
  draft.value[key]={title:item.title??'',body:item.body??'',tags:Array.isArray(tags)?tags.map((t:string)=>'#'+String(t).replace(/^#/,'')).join(' '):String(tags)}
 }
},{immediate:true})
watch([resultIds,modeText,draft],()=>{
 if(!editorKey.value||!props.linkFirst)return
 try{sessionStorage.setItem(editorKey.value,JSON.stringify({ids:resultIds.value,available:selectable.value,draft:draft.value,mode:modeText.value}))}catch{}
},{deep:true,flush:'post'})
watch([()=>job.value?.id,selectable],([batch,ids],[previous,old])=>{
 if(batch===previous&&old&&ids.length===old.length&&ids.every((id,index)=>id===old[index]))return
 if(!props.linkFirst||batch!==previous){
  resultIds.value=ids
  if(props.linkFirst&&editorKey.value)try{
   const state=JSON.parse(sessionStorage.getItem(editorKey.value)??'null')
   if(state?.ids)resultIds.value=state.ids.join()===state.available.join()?ids:
    [...state.ids.filter((id:string)=>ids.includes(id)),...ids.filter(id=>!state.available.includes(id))]
  }catch{}
  return
 }
 // Parallel responses may arrive out of order. Keep the default ordering tied to
 // the selected sources, but preserve deliberate manual reordering/deselection.
 if(old&&resultIds.value.join()===old.join()){resultIds.value=ids;return}
 resultIds.value=[...resultIds.value.filter(id=>ids.includes(id)),...ids.filter(id=>!old?.includes(id))]
},{immediate:true})
function togglePicture(id:string){
 if(!selectable.value.includes(id))return
 resultIds.value=resultIds.value.includes(id)?resultIds.value.filter(key=>key!==id):[...resultIds.value,id]
}
const ready=(item:BatchItem)=>available(item)&&loaded.value.has(imageKey(item))
const selectionReady=computed(()=>resultIds.value.length>0&&resultIds.value.every(id=>successes.value.some(i=>assetOf(i)===id&&ready(i))))
const savable=computed(()=>!live.running&&!!job.value&&job.value.status!=='active'&&!hasRunning.value&&(!props.fullNote||copy.value?.status==='succeeded')&&selectionReady.value&&(props.linkFirst||resultIds.value.length===successes.value.length))
const nextStage=computed<'copywriting'|'analysis'|'plan'|'image'|undefined>(()=>pendingCopy.value?'copywriting':pendingAnalysis.value?'analysis':pendingPlans.value?'plan':pendingImages.value?'image':undefined)
const nextLabel=computed(()=>nextStage.value?({copywriting:'生成文案',analysis:'分析参考图',plan:'规划配图',image:'生成图片'}[nextStage.value]):'等待执行结果')
let epoch=0,alive=true,stopRequested=false,controller:AbortController|undefined
const scope=()=>JSON.stringify([auth.user?.id,props.task?.id,props.mode])
const sequence=createNoteBatchSequence(value=>{busy.value=value;emit('busy',value)})
const unknownItems=computed(()=>job.value?.items.some(i=>i.status==='unknown_provider_state'||i.status==='submitted'))
const ticket=computed(()=>jobs.value.find(j=>j.resultId===job.value?.id&&j.kind===(props.fullNote?'full-note':'images')))
const recovering=computed(()=>job.value?.items.some(i=>!!i.recoveryAt))
const background=computed(()=>job.value?.background&&job.value.status==='active')
const phasePercent=computed(()=>{
 const lines=job.value?.items??[]
 const ended=lines.filter(i=>!['pending','running'].includes(i.status)).length
 return ended?100*ended/lines.length:undefined
})
const resumable=computed(()=>!background.value&&job.value?.status==='active'&&!stale.value&&!unconfirmed.value&&!hasRunning.value&&(!unknownItems.value||job.value.input.independent)&&!!nextStage.value)
const failedCopy=computed(()=>props.fullNote&&['failed','unknown_provider_state'].includes(copy.value?.status??''))
const retryReady=computed(()=>job.value?.background&&job.value.retryable&&(['completed','cancelled'].includes(job.value.status)||job.value.status==='active'&&job.value.input?.independent))
// A retry is bound to the original server snapshot. Never save or send pending form edits.
const retryBlock=computed(()=>revisionChanged.value?'任务或已保存的版本已变化，无法重试旧批次。':
 loading.value?'正在读取任务，请稍候。':busy.value||props.locked?'当前操作尚未结束，请稍候。':'')
const retryDraftNotice='将沿用本轮原图和原设置，未保存的修改会保留，不参与本次重试。'
async function retryPart(item:BatchItem,label:string,replaceText=''){
 const batch=job.value,turn=epoch,dirtyAtPrompt=props.dirty
 if(!batch||!retryReady.value||retryBlock.value||item.recoveryAt||!['failed','blocked','unknown_provider_state','cancelled'].includes(item.status))return
 const action=shotAction(item)
 if(action==='waiting'||action==='refresh')return
 const missing=batch.items.filter(i=>i.id===item.id||item.stage==='image'&&i.groupIndex===item.groupIndex&&
  ['analysis','plan'].includes(i.stage)&&i.status!=='succeeded')
 const resave=missing.find(i=>i.stage!=='image'&&i.stage!=='copywriting'&&i.errorCode==='OUTPUT_PERSISTENCE_FAILED')
 const unknown=missing.some(i=>i.status==='unknown_provider_state')
 const steps=missing.map(i=>({copywriting:'文案',analysis:'识别',plan:'规划',image:'生图'})[i.stage]).join('、')
 const recover=action==='recover'
 const pin=batch.models.text
 const expectedCopyPoints=item.stage==='copywriting'?fullCopyPoints(settings.value?.mappings.find(m=>m.purpose==='text'&&m.usable&&m.modelId===pin.modelId&&m.version===pin.mappingVersion&&m.credentialVersion===(pin.credentialVersion??batch.credentialVersion))):undefined
 if(item.stage==='copywriting'&&expectedCopyPoints===undefined){error.value='文案报价暂不可用，请刷新后重试';return}
 const retryWash=item.stage==='image'&&!recover?wash.value:undefined
 const info=(dirtyAtPrompt?retryDraftNotice+'\n':'')+(item.stage==='copywriting'?
  (unknown?'上次未收到完整结果。请核对上次账单，继续将发起新的计费请求。':'本次仅重试文案。'):
  replaceText?'上次'+replaceText+'可能已计费。确认后如果仍无法恢复，将重新付费'+replaceText+'，并继续缺失的后续步骤。':
  resave?'重新校验并保存原'+stageName(resave.stage)+'回复，无法复用时停止。验证通过后继续未提交的步骤。':
  recover?'只查询原任务或重新下载图片，不重新生图。':
  item.errorCode==='IMAGE_PROVIDER_FAILED'||item.errorCode==='IMAGE_PROVIDER_UNAVAILABLE_FREE'?'供应商上次明确返回失败。确认后仅对这张图重新发起生图请求。':
  '先复用原识图和规划，尝试取回已有结果。仅对未提交或明确未受理的步骤发起调用（'+steps+'）。原结果不明时停止。')+
  '已成功的步骤不会重做。'+(recover?'':'新增调用由供应商计费。')+
  (retryWash?'新生成的图片将按 '+retryWash.model+' 洗图。':'')+
  (batch.savedWork&&!batch.savedWork.automatic?'已编辑或手动保存的作品不会被覆盖，新结果留在本轮。':'')
 if(!await confirmAction(replaceText?'确认重新付费'+replaceText+'？':resave?'重新保存'+label+'的'+stageName(resave.stage)+'并继续？':recover?'取回'+label+'？':'仅重试'+label+'？',info,replaceText?'确认付费继续':resave?'重新保存并继续':recover?'取回原图':unknown&&item.stage==='copywriting'?'已核对，确认重试':'确认重试','warning','暂不重试'))return
 if(!alive||job.value?.id!==batch.id)return
 const latest=job.value.items.find(i=>i.id===item.id)
 if(epoch!==turn||!retryReady.value||retryBlock.value||dirtyAtPrompt!==props.dirty||!latest||latest.status!==item.status||latest.retryCount!==item.retryCount||latest.recoveryAt||shotAction(latest)!==action){
  error.value=label+'的重试未提交。'+(retryBlock.value||'任务状态已变化，请核对最新进度后再操作。')
  return
 }
 busy.value=true;emit('busy',true);error.value='';message.value=''
 try{
  const value=await api<ImageBatch>(endpoint+'/'+batch.id+'/items/'+item.id+'/retry',{method:'POST',csrf:auth.csrfToken,body:{expectedCopyPoints,...(retryWash?{wash:retryWash}:{}),revision:item.retryCount??0,acknowledgeUnknown:unknown&&item.stage==='copywriting',...(replaceText?{replaceMissingText:true}:{})}})
  if(!alive||epoch!==turn||job.value?.id!==batch.id)return
  accept(value);trackTicket();message.value=(recover?'已申请取回':'已提交')+label+'，其他成功结果已保留。'
 }catch(e){if(alive&&epoch===turn)report(e)}
 finally{if(alive&&epoch===turn){busy.value=false;emit('busy',false)}}
}
const mainLabel=computed(()=>background.value?'后台处理中':job.value?.status==='active'?(resumable.value?(failedCopy.value?'仅继续生成配图':'继续生成未开始项'):'请先确认生成状态'):job.value?(props.fullNote?'重新生成整篇笔记':'重新生成整轮图片'):(props.fullNote?'一键生成整篇笔记':'生成图片'))
const reconnecting=ref(false)
let polling=false
async function syncBatch(){
 const id=job.value?.id,initial=scope()
 if(!id||polling||busy.value||loading.value||(!background.value&&!recovering.value))return
 polling=true
 try{
  const value=await getBatch(id,undefined,!!props.fullNote)
  if(alive&&scope()===initial&&job.value?.id===id){
   accept(value)
   if(value.status!=='active'&&!recovering.value)message.value=value.savedWork&&!value.savedWork.automatic?'本轮已结束，已保留原作品。':value.savedWork?(value.summary.failed||value.summary.unknown?'本轮部分完成，已自动保存成功图片。':'已完成，作品已自动保存。'):'本轮已结束，请核对生成结果。'
  }
 }catch{if(alive&&initial===scope()&&job.value?.id===id)reconnecting.value=true}finally{polling=false}
}
watch(ticket,(current,old)=>{
 if(old&&old.state!=='done'&&['done','failed'].includes(current?.state??'')&&current&&job.value?.id===current.resultId){
  const id=current.resultId
  if(id)void getBatch(id,undefined,!!props.fullNote).then(value=>{if(alive&&job.value?.id===id)accept(value)}).catch(()=>{})
 }
})
const ticker=setInterval(()=>{clock.value=Date.now();if(panelActive.value&&!document.hidden)void syncBatch()},3000)
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'操作未完成，请查询原记录'}
function accept(value:ImageBatch){
 reconnecting.value=false
 // A status read started before a retry may arrive after its POST response.
 if(job.value?.id===value.id&&job.value.items.some(old=>(old.retryCount??0)>(value.items.find(i=>i.id===old.id)?.retryCount??0)))return
 if(job.value?.id!==value.id){previewAttempt.value++;loaded.value=new Set();broken.value=new Set()}job.value=value}
async function load(append=false){
 const current=++epoch;controller?.abort();const active=new AbortController();controller=active;loading.value=true;error.value='';message.value=''
 try{const [status,list]=await Promise.all([providerStatus(active.signal,undefined,'batch:'+(props.task?.id??'')),listBatches(all.value?undefined:props.task?.id,append?nextOffset.value??0:0,active.signal,!!props.fullNote)]);if(!alive||current!==epoch)return;settings.value=status;history.value=append?[...history.value,...list.items]:list.items;nextOffset.value=list.nextOffset
  if(!append){const latest=list.items[0];let choice:string|undefined
   try{const saved=JSON.parse(sessionStorage.getItem('batch-version:'+scope())??'null');if(props.linkFirst&&latest&&latest.status!=='active'&&saved?.latest===latest.id)choice=saved.id}catch{}
   const id=job.value?.id??choice??latest?.id;const value=id?await getBatch(id,active.signal,!!props.fullNote):undefined;if(alive&&current===epoch){if(value&&(!props.linkFirst||value.taskId===props.task?.id))accept(value);else job.value=undefined;unconfirmed.value=false}}
 }catch(e){if(alive&&current===epoch)report(e)}finally{if(current===epoch)loading.value=false}
}
async function refresh(){if(!job.value||busy.value||loading.value)return;const id=job.value.id,current=++epoch;controller?.abort();const active=new AbortController();controller=active;loading.value=true;previewAttempt.value++;loaded.value=new Set();broken.value=new Set();error.value='';message.value='';try{const value=await getBatch(id,active.signal,!!props.fullNote);if(alive&&current===epoch){accept(value);unconfirmed.value=false}}catch(e){if(current===epoch)report(e)}finally{if(current===epoch)loading.value=false}}
async function choose(id:string){if(busy.value||loading.value||props.locked||props.linkFirst&&job.value?.status==='active')return;const current=++epoch;controller?.abort();const active=new AbortController();controller=active;loading.value=true;error.value='';message.value='';try{const value=await getBatch(id,active.signal,!!props.fullNote);if(alive&&current===epoch&&(!props.linkFirst||value.taskId===props.task?.id)){
  accept(value);unconfirmed.value=false
  if(props.linkFirst){
   try{sessionStorage.setItem('batch-version:'+scope(),JSON.stringify({id,latest:history.value[0]?.id}))}catch{}
   message.value='已切换到所选版本，原作品和其他版本均已保留'
  }
 }}catch(e){if(current===epoch)report(e)}finally{if(current===epoch)loading.value=false}}
async function create(chained=false):Promise<boolean>{
 if(busy.value&&!chained||loading.value||props.locked||!configured.value||pendingKey.value||!props.task)return false
 const initialScope=scope(),requestStorage=storage(),models={...pins.value},credentialVersion=(models.text??models.image_edit??models.image_generation)!.credentialVersion;let requestKey=''
 if(!chained){busy.value=true;emit('busy',true)}error.value='';message.value=''
 try{
  const task=await props.prepare();await nextTick()
  if(!alive||scope()!==initialScope||props.task?.id!==task.id||props.task?.version!==task.version||props.dirty)return false
  const textPin=models.text
  const expectedCopyPoints=props.fullNote&&textPin?fullCopyPoints(settings.value?.mappings.find(m=>m.purpose==='text'&&m.usable&&m.modelId===textPin.modelId&&m.version===textPin.mappingVersion&&m.credentialVersion===textPin.credentialVersion)):undefined
  if(props.fullNote&&expectedCopyPoints===undefined){error.value='请刷新后核对文案模型';return false}
  const key=crypto.randomUUID();requestKey=key;pendingKey.value=key;remember(requestStorage,key)
  const value=await api<ImageBatch>(endpoint,{method:'POST',csrf:auth.csrfToken,body:{expectedCopyPoints,standard:standard.value,...(standard.value&&props.purposes.includes('image_edit')?{scenePolicy:selectedScene.value}:{}),background:!!props.linkFirst,...(props.linkFirst&&wash.value?{wash:wash.value}:{}),...(stagePricing.value&&reusePlan.value?{reusePlan:true}:{}),taskId:task.id,expectedVersion:task.version,credentialVersion,models,idempotencyKey:key}})
  settleCreate(key,requestStorage)
  if(!alive||scope()!==initialScope||props.task?.version!==task.version)return false
  accept(value);history.value=[value,...history.value.filter(v=>v.id!==value.id)];if(value.background)trackTicket();message.value=value.background?'':'本轮已创建，尚未调用模型';return true
 }catch(e){if(requestKey&&e instanceof ApiError&&e.status<500)settleCreate(requestKey,requestStorage);if(alive&&scope()===initialScope)report(e);return false}finally{if(!chained){busy.value=false;emit('busy',false)}}
}
async function generateAll(){
 if(busy.value||loading.value||props.locked||pendingKey.value||!configured.value||!props.task||job.value?.status==='active'&&!resumable.value)return
 const needsCheck=recovering.value||unknownItems.value||failedShots.value.some(s=>s.action!=='retry')
 if(job.value?.status!=='active'&&(retryReady.value||needsCheck)&&!await confirmAction('重新生成整轮？',
  (needsCheck?'本轮仍有图片需要核对或取回。请优先查看原任务。':'若只需补齐缺失结果，请返回并使用单项重试。')+
  '继续会重新生成整轮内容并重新计费。','重新生成整轮','warning','返回检查'))return
 if(job.value?.status==='active'&&failedCopy.value&&!await confirmAction('只生成配图？','本轮文案生成失败。继续会消耗配图额度，且不会重试文案。','生成配图','warning'))return
 const initialScope=scope(),existing=job.value?.status==='active',boundId=existing?job.value!.id:undefined
 if(!await verify()||!alive||scope()!==initialScope||busy.value||loading.value||props.locked)return
 if(!existing){submitting.value=true;try{await create()}finally{submitting.value=false}return}
 stopRequested=false
 await sequence.start({
  current:()=>alive&&!stopRequested&&scope()===initialScope&&(!boundId||job.value?.id===boundId),
  create:existing?undefined:()=>create(true),
  stages:props.fullNote?['copywriting','analysis','plan','image']:['analysis','plan','image'],
  run:stage=>run(stage,true),
 })
}
async function copyNote(){
 const result=chosenCopy.value;if(!result)return
 try{await navigator.clipboard.writeText([result.title,result.body,result.tags?.map((tag:string)=>'#'+tag).join(' ')].filter(Boolean).join('\n\n'));if(alive)message.value='标题、正文和话题已复制；图片请使用下载按钮'}catch{if(alive)error.value='复制失败，请选择文案手动复制'}
}
function clearCreate(){pendingKey.value='';missingCreate.value=false;remember();error.value='';message.value='仅清除本地创建标记，不取消服务器批次；可先核对全部历史再创建新一轮'}
async function queryCreate(){
 if(!pendingKey.value||busy.value||loading.value)return
 const initialScope=scope(),account=auth.user?.id,key=pendingKey.value,requestStorage=storage();busy.value=true;emit('busy',true);error.value=''
 try{
  const value=await api<ImageBatch>(endpoint+'/requests/'+encodeURIComponent(key))
  settleCreate(key,requestStorage)
  if(!alive||auth.user?.id!==account)return
  if(scope()!==initialScope)return
  if(all.value||value.taskId===props.task?.id)accept(value)
  message.value=value.taskId===props.task?.id?'已查询原批次，没有重新创建或调用模型':'已查询原批次，属于其他任务；请在全部任务历史中查看';missingCreate.value=false
 }catch(e){if(alive&&scope()===initialScope){if(e instanceof ApiError&&e.status===404)missingCreate.value=true;report(e)}}finally{busy.value=false;emit('busy',false)}
}
async function run(stage:NoteBatchStage,chained=false):Promise<string>{
 if(!job.value||busy.value&&!chained||loading.value||props.locked||stale.value||hasRunning.value||unconfirmed.value||job.value.status!=='active'||(stage==='plan'||stage==='image')&&pendingAnalysis.value||stage==='image'&&pendingPlans.value)return 'stopped'
 const id=job.value.id,initialScope=scope(),version=job.value.taskVersion
 const current=()=>alive&&!stopRequested&&scope()===initialScope&&job.value?.id===id&&props.task?.version===version&&!props.dirty
 if(!chained){stopRequested=false;busy.value=true;emit('busy',true)}error.value='';message.value=''
 try{
  while(current()){
   const item=job.value!.items.find(i=>i.stage===stage&&i.status==='pending');if(!item)return 'succeeded'
   const value=await api<ImageBatch>(endpoint+'/'+id+'/items/'+item.id+'/execute',{method:'POST',csrf:auth.csrfToken,body:{autoSave:!!props.linkFirst}})
   if(!alive||scope()!==initialScope||job.value?.id!==id||props.task?.version!==version)return 'stopped'
   if(!stopRequested||value.status!=='active')accept(value)
   if(value.autoSaveFailed)error.value='生成成功，自动保存未确认。请刷新核对或手动保存，无需重新生成。'
   const outcome=value.items.find(i=>i.id===item.id)
   if(value.input.independent&&outcome&&stage!=='copywriting'&&['failed','blocked','unknown_provider_state'].includes(outcome.status)){
    error.value='部分图片未完成，已保留成功结果并继续处理其他图片。'
    continue
   }
   if(!outcome||outcome.status!=='succeeded'){error.value=props.linkFirst&&outcome?.stage==='image'&&outcome.status==='failed'&&outcome.run?.errorMessage?'':outcome?.run?.errorMessage??(outcome?.status==='unknown_provider_state'?'本阶段状态未知，请先刷新生成状态；未开始项已停止。':'本阶段未成功，后续生成已停止。');return outcome?.status??'stopped'}
   if(value.status!=='active')return value.items.some(i=>i.status==='pending'||i.status==='running'||i.status==='unknown_provider_state')?'stopped':'succeeded'
  }
  return 'stopped'
 }catch(e){if(alive&&scope()===initialScope){report(e);error.value+='。先刷新生成状态，系统不会自动重发';unconfirmed.value=true}return 'unknown_provider_state'}finally{if(alive&&scope()===initialScope&&!error.value)message.value='本次处理已停止；已成功、失败和未知结果分别保留，不自动重试';if(!chained){busy.value=false;emit('busy',false)}}
}
async function retryPlan(item:BatchItem){
 if(!job.value||busy.value||loading.value||props.locked||stale.value||unconfirmed.value)return
 const initialScope=scope(),id=job.value.id,version=job.value.taskVersion,valid=()=>alive&&scope()===initialScope&&job.value?.id===id&&props.task?.version===version
 busy.value=true;emit('busy',true);error.value=''
 try{const value=await api<ImageBatch>(endpoint+'/'+id+'/items/'+item.id+'/retry-plan',{method:'POST',csrf:auth.csrfToken,body:{}});if(valid()){accept(value);message.value='已准备本张唯一一次重试，确认执行后再继续'}}catch(e){if(valid()){report(e);unconfirmed.value=true}}finally{busy.value=false;emit('busy',false)}
}
async function stop(){
 if(job.value?.status!=='active')return
 const id=job.value.id,turn=epoch
 if(!await confirmGenerationStop('本轮生成')||!alive||turn!==epoch||job.value?.id!==id||job.value.status!=='active')return
 stopRequested=true;sequence.cancel();error.value='';try{const value=await api<ImageBatch>(endpoint+'/'+id+'/cancel',{method:'POST',csrf:auth.csrfToken,body:{}});if(alive&&job.value?.id===id){accept(value);message.value='已停止未开始项；已提交的调用不能撤回，结果仍可查询'}}catch(e){report(e)}}
async function chooseImage(item:BatchItem,next:string){
 const current=assetOf(item),batch=job.value?.id,run=item.run?.id
 if(!batch||!run||busy.value||loading.value||live.running||props.locked||current===next)return
 busy.value=true;emit('busy',true);error.value=''
 const ids=[...resultIds.value]
 try{
  await api('/image-creations/runs/'+run+'/candidate',{method:'POST',csrf:auth.csrfToken,body:{current,next}})
  const value=await getBatch(batch,undefined,!!props.fullNote)
  if(!alive||job.value?.id!==batch)return
  accept(value)
  await nextTick()
  if(job.value?.id!==batch)return
  resultIds.value=ids.map(id=>id===current?next:id).filter(id=>selectable.value.includes(id))
  message.value='已切换主图。原作品和已有实况图未被替换。'
 }catch(e){if(job.value?.id===batch)error.value=(e as Error).message}
 finally{busy.value=false;emit('busy',false)}
}
async function save(){if(!job.value||busy.value||loading.value||props.locked||!savable.value)return;const id=job.value.id;busy.value=true;emit('busy',true);error.value='';message.value='';try{await api(endpoint+'/'+id+'/work',{method:'POST',csrf:auth.csrfToken,body:props.linkFirst?{assetIds:[...resultIds.value],composition:live.selected.length||text.value||props.fullNote?layout.value:undefined}:{}});const value=await getBatch(id,undefined,!!props.fullNote);if(alive&&job.value?.id===id){accept(value);message.value='已保存所选内容'}}catch(e){report(e)}finally{busy.value=false;emit('busy',false)}}
function imageEvent(event:Event,success:boolean){const img=event.currentTarget as HTMLImageElement,key=img.dataset.batchImage;if(!key||!job.value?.items.some(i=>imageKey(i)===key))return;if(success&&img.naturalWidth)loaded.value=new Set([...loaded.value,key]);else broken.value=new Set([...broken.value,key])}
watch(()=>auth.user?.id,()=>{recoverPending();settings.value=undefined;missingCreate.value=false;unconfirmed.value=false},{immediate:true,flush:'sync'})
watch([()=>props.task?.id,()=>props.mode,()=>auth.user?.id,all],()=>{sequence.cancel();stopRequested=true;job.value=undefined;history.value=[];nextOffset.value=null;loaded.value=new Set();broken.value=new Set();void load()},{immediate:true})
onBeforeUnmount(()=>{alive=false;stopRequested=true;sequence.cancel();epoch++;controller?.abort();clearInterval(ticker)})
// Keep teleported controls exclusive to the selected tab.
const panelActive=ref(true)
onDeactivated(()=>{panelActive.value=false})
onActivated(()=>{
 if(panelActive.value)return
 panelActive.value=true
 clock.value=Date.now()
 void syncBatch()
})
</script>
<template>
 <section class="record-editor glass-panel copywriting-runner image-batch-runner" :aria-label="fullNote?'整篇生成与执行':'多图规划与执行'">
  <header v-if="!linkFirst" class="data-heading"><div><p class="eyebrow">BOUNDED IMAGE BATCH</p><h2>{{fullNote?'整篇生成与执行':'多图规划与执行'}}</h2><p class="data-help">{{fullNote?'一份文案及一组3–9张配图。文案和图片分别执行，生成结果不覆盖草稿。':'每轮3–9张、最多3组。'}}先创建，再明确规划和逐张生成；关闭页面停止后续调度，重新打开后可查询并继续未开始项。</p></div><button class="secondary-button" :disabled="busy||locked||loading" @click="load()">刷新批次历史</button></header>
  <p v-if="!linkFirst&&!configured" class="data-help">当前任务缺少可用模型，请先在「API 与模型」中完成绑定。</p>
  <Teleport :to="modeTarget||modelTarget||actionTarget||'body'" :disabled="!panelActive||(!modeTarget&&!modelTarget&&!actionTarget)" defer>
   <ImageModeSwitch :standard="standard" @change="advanced=$event"  :disabled="busy||checking||loading||locked||!!pendingKey||job?.status==='active'">
    <label v-if="standard&&purposes.includes('image_edit')" class="photo-scene">场景保留<select v-model="selectedScene"><option v-for="(title,key) in photoScenes" :key="key" :value="key">{{title}}</option></select></label>
   </ImageModeSwitch>
  </Teleport>
  <Teleport :to="modelTarget||actionTarget||'body'" :disabled="!panelActive||(!modelTarget&&!actionTarget)" defer>

   <div v-if="stagePricing"   class="data-help">
    <p>逐张高清识别 → 独立规划 → 生图。复用结果不会再次请求模型。</p>
    <label><input v-model="reusePlan" type="checkbox" :disabled="busy||locked||job?.status==='active'"> 图片和要求相同时复用已有规划</label>
   </div>
   <p v-else-if="linkFirst&&purposes.includes('image_edit')" class="data-help">每张高清原图单独生成一张图片。</p>
   <button v-if="linkFirst&&!auth.canOpen('/app/tools/photo-wash')" type="button" class="secondary-button" @click="auth.denied()">自动洗图</button>
   <GenerationWash v-if="linkFirst&&auth.canOpen('/app/tools/photo-wash')" v-model="wash" :disabled="busy||loading||locked||job?.status==='active'" />
   <CreationModelSelect :image-spec="imageSpec" :button-quote="linkFirst" :price="pointLabel" v-model="settings" :purposes="selectedPurposes" :counts="priceCounts" :text-label="stagePricing?(fullNote?'识别、规划与文案模型':'识别与规划模型'):undefined" :disabled="busy||loading||locked||job?.status==='active'" :planning="!fullNote" :frozen="job?.status==='active'?job.models:undefined" />
  </Teleport>
  <Teleport :to="actionTarget||'body'" :disabled="!panelActive||(!actionTarget)" defer><div class="creation-batch-submit"><button v-if="linkFirst" type="button" class="primary" :disabled="missingCategory&&!resumable||checking||busy||locked||loading||!configured||!!pendingKey||!task||(job?.status==='active'&&!resumable)" @click="generateAll">{{busy?'正在生成…':mainLabel}}<PointPrice v-if="!busy" :price="pointLabel"/></button><template v-else><button v-if="!actionTarget||job?.status!=='active'" class="primary" :disabled="busy||locked||loading||!configured||!!pendingKey||!task||job?.status==='active'" @click="create()">{{fullNote?'创建本轮整篇任务':'创建本轮多图任务'}}</button><template v-else><button type="button" class="primary" :disabled="busy||locked||loading||stale||unconfirmed||hasRunning||!nextStage" @click="nextStage&&run(nextStage)">{{busy?'正在处理…':'继续：'+nextLabel}}</button><p class="data-help">本轮已创建，每个阶段由你确认后执行</p></template></template></div></Teleport>
  <div v-if="pendingKey" class="creation-pending"><p>批次创建响应未确认，请先查询原请求。</p><button class="secondary-button" :disabled="busy||loading" @click="queryCreate">查询本次批次创建</button><p v-if="missingCreate" class="data-help">服务器暂未找到原请求。可以明确清除本地标记；这不取消可能随后创建的批次，服务器仍会限制同时一轮。</p><button v-if="missingCreate" class="secondary-button" :disabled="busy||loading" @click="clearCreate">清除本地批次创建标记</button></div>
  <p v-if="job?.items.some(i=>i.cached)" class="data-help">本轮复用 {{job.items.filter(i=>i.cached&&i.stage==='analysis').length}} 次识别、{{job.items.filter(i=>i.cached&&i.stage==='plan').length}} 次规划。</p>
  <p v-if="error" class="data-error" role="alert">{{error}}</p><p v-if="message" class="data-success" role="status">{{message}}</p>
  <JobProgress v-if="linkFirst&&(background||busy)" :label="ticket?progressLabel(ticket):nextLabel" :waiting="ticket?.state==='queued'" :count="job&&!submitting?'已完成 '+job.summary.succeeded+' / '+job.summary.total+' 张':''" :percent="submitting?undefined:phasePercent"/>
  <JobProgress v-if="live.running" label="正在制作 Live 图" />
  <ImageVersionLibrary v-if="linkFirst&&task" :key="task.id" kind="batch" :task-id="task.id" :full-note="fullNote" :current="job?.id" :disabled="busy||locked||loading||live.running||job?.status==='active'" @choose="choose"/>
  <CreationEmpty v-if="actionTarget&&!job&&!busy&&!loading&&!pendingKey" :text="fullNote?'图文灵感，在这里成为一篇笔记':'创作结果将在这里呈现'"/>
  <section v-if="linkFirst&&submitting" class="link-note-result" aria-label="正在准备创作结果">
   <h2>{{fullNote?'整篇创作结果':'图片创作结果'}}</h2>
   <div class="link-result-grid"><PictureProgress v-for="i in initialCount" :key="i" :index="i-1" :active="i===1" :label="i===1?'准备中':'排队中'"/></div>
  </section>
  <section v-else-if="linkFirst&&job" data-testid="image-batch-result" class="link-note-result" aria-label="创作结果">
   <div class="data-heading"><h2>{{fullNote?'整篇创作结果':'图片创作结果'}}</h2><button v-if="text" class="secondary-button" @click="copyNote">复制全部图文</button></div>
   <p v-if="reconnecting" role="alert" class="data-error">暂时无法读取进度，正在自动重连。已保留上次结果，请勿重复提交。</p>
   <p v-else-if="job.executorOffline" role="alert" class="data-error">模型执行进程暂时失去连接，正在等待恢复并核对原任务。请勿重复提交。</p>
   <div v-if="saving.length" role="status" class="recovery-note">
    <p v-for="part in saving" :key="part.id">
     {{part.stage==='copywriting'?'文案':'第 '+(part.groupIndex+1)+' 张 · '+stageName(part.stage)}} ·
     {{part.restoringText?'正在恢复原回复，校验通过后继续': '正在重新保存（第 '+part.writeAttempts+' 次重试）'}}，不会重复提交该步骤。
    </p>
   </div>
   <div v-if="recovering" role="status" class="recovery-note">
    <strong>正在取回原图 · 已出图 {{job.summary.succeeded}} / {{job.summary.total}} 张</strong>
    <template v-for="(pic,index) in job.items.filter(i=>i.stage==='image')" :key="pic.id">
     <p v-if="pic.recoveryAt">第 {{index+1}} 张 · {{pic.recoveryState==='reading'?'第 '+(pic.recoveryAttempts||1)+' 次取回中':pic.recoveryAt>clock?Math.ceil((pic.recoveryAt-clock)/1000)+' 秒后自动取回':'正在核对原任务'}}，只查询和下载，不会重新生成。</p>
    </template>
   </div>
   <p v-else-if="job.items.some(i=>i.recoveryState==='done'&&i.recoveryAttempts&&i.status==='succeeded')" class="data-success" role="status">已从原任务取回 {{job.items.filter(i=>i.recoveryState==='done'&&i.recoveryAttempts&&i.status==='succeeded').length}} 张图片，未重新生图。</p>
   <div v-if="failedShots.some(s=>!s.item.recoveryAt)" class="data-error"  role="status">
    <p v-for="shot in failedShots.filter(s=>!s.item.recoveryAt)" :key="shot.id">第 {{shot.position}} 张{{needsVerification(shot.item)?'结果待核对':'未生成成功'}}。{{shot.reason}}
     <button v-if="shot.action==='refresh'" type="button" class="secondary-button" :disabled="busy||loading" @click="refresh">刷新原任务</button>
     <button v-else-if="retryReady" type="button" class="secondary-button" :disabled="!!retryBlock" @click="retryPart(shot.item,'第 '+shot.position+' 张')">{{shot.resave?'重新保存第 '+shot.position+' 张'+shot.resave+'并继续':shot.action==='recover'?'仅取回第 '+shot.position+' 张':'仅重试第 '+shot.position+' 张'}}</button>
     <button v-if="retryReady&&shot.replaceText" type="button" class="secondary-button" :disabled="!!retryBlock" @click="retryPart(shot.item,'第 '+shot.position+' 张',shot.replaceText)">重新付费{{shot.replaceText}}并继续</button>
    </p>
    <p v-if="resumable&&pendingImages">点「继续生成未开始项」只生成剩余 {{job.summary.pending}} 张，不会重做已提交的图片。<span v-if="successes.length">也可停止未开始项后保存已成功的 {{successes.length}} 张。</span></p>
   </div>
   <p v-if="retryReady&&(retryBlock||dirty)" class="data-help" role="status">{{retryBlock||retryDraftNotice}}</p>
   <template v-if="failedCopy">
    <p v-if="!error" class="data-error" role="alert">{{copy?.run?.errorMessage||'本轮文案未生成。'}}</p>
    <p v-if="background" class="data-help">配图继续独立生成，文案可单独重试。</p>
    <button v-if="retryReady && copy" type="button" class="secondary-button" :disabled="!!retryBlock" @click="retryPart(copy,'文案')">仅重试文案</button>
    <p v-else-if="job.status==='active'" class="data-help">要重新生成文案，请先点「停止本轮未开始项」，再点「重新生成整篇笔记」。仅继续生成配图不会补写文案。</p>
   </template>
   <p v-if="fullNote&&text" class="data-help">手机扫码可保存已选配图，复制下方选定的文案。</p>
   <div v-if="successes.length" class="picture-selection">
    <span>已选 {{resultIds.length}} / {{successes.length}} 张</span>
    <span v-if="selectable.length<successes.length">{{successes.length-selectable.length}} 张不可用，已排除</span>
    <button type="button" :disabled="!selectable.length||loading||busy" @click="resultIds=resultIds.length===selectable.length?[]:[...selectable]">{{resultIds.length&&resultIds.length===selectable.length?'取消全选':'全选'}}</button>
    <button class="live-batch-link" type="button" :disabled="live.running||busy||loading||!selectable.length" @click="auth.allow('/app/live')&&live.open()">批量生成 Live 图</button>
    <span v-if="resultIds.length">静态 {{resultIds.length-live.count}} 张 · 实况 {{live.count}} 张</span>
   </div>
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
   <div v-if="pictureSlots.length" class="link-result-grid">
    <template v-for="(item,index) in pictureSlots" :key="item.id">
    <PictureProgress v-if="item.status!=='succeeded'" :index="index" v-bind="slotState(item)"/>
    <GeneratedPicture :candidates="item.run?.result?.candidateIds" :choosing-disabled="locked||job?.status==='active'" @choose="chooseImage(item,$event)" :inspect="!!item.run?.canInspect" v-else :gallery="gallery" :asset-id="assetOf(item)" :index="index"
     :phase="live.jobs.find(j=>j.imageId===assetOf(item))?.status" :version="live.versions.find(v=>v.imageId===assetOf(item))" :generating="live.running" @make="live.open(assetOf(item))" @switch="live.toggle(assetOf(item))"
     :ready="ready(item)"  :order="resultIds.indexOf(assetOf(item))+1" :locked="loading||busy" @toggle="togglePicture(assetOf(item))">
     <DisplayPreview v-if="available(item)" :key="imageKey(item)" :data-batch-image="imageKey(item)" :src="'/api/v1/assets/'+item.run?.result?.assetId+'/download?inline=1&preview=640'" decoding="async" alt="生成的笔记配图" @load="imageEvent($event,true)" @error="imageEvent($event,false)"/>
     <p v-else class="data-help">图片已过期或不可用，记录仍保留。</p>
    </GeneratedPicture>
    </template>
   </div>
   <p v-else class="data-help">{{busy?'正在生成图片，成功结果会依次出现在这里。':'图片尚未生成。'}}</p>
   <section v-if="draft.generated||draft.original" class="link-result-copy">
    <div class="picture-selection"><strong>随图文案</strong>
     <button v-if="draft.generated" :aria-pressed="modeText==='generated'" @click="modeText='generated'">生成文案</button>
     <button v-if="draft.original" :aria-pressed="modeText==='original'" @click="modeText='original'">原笔记文案</button>
     <button :aria-pressed="modeText==='none'" @click="modeText='none'">不带文案</button>
    </div>
    <template v-if="text">
     <label>标题<input v-model="text.title" maxlength="200"></label>
     <label>正文<textarea v-model="text.body" rows="6" maxlength="10000"/></label>
     <label>话题<input v-model="text.tags" placeholder="#话题 用空格分开"></label>
    </template>
   </section>
  </section>
  <section v-if="job" :data-testid="linkFirst?'image-batch-record':'image-batch-result'" class="provider-result">
   <template v-if="!linkFirst">
   <h3>本轮生成 · {{job.status==='active'?'处理中':job.status==='cancelled'?'已停止':job.status==='expired'?'已到期':'已结束'}}</h3><p class="data-help">有效至 {{new Date(job.expiresAt).toLocaleString('zh-CN')}}</p>
   <p v-if="stale" class="data-help">本轮来自其他任务或旧草稿版本，可查看和保存已有结果；未开始调用需与绑定草稿一致。</p>
   <p>成功 {{job.summary.succeeded}} · 失败/阻断 {{job.summary.failed}} · 状态未知 {{job.summary.unknown}} · 未开始 {{job.summary.pending}} · 正在执行 {{job.summary.running}}</p>
   <div class="data-actions"><button v-if="fullNote" class="primary" :disabled="busy||locked||loading||stale||unconfirmed||hasRunning||!pendingCopy||job.status!=='active'" @click="run('copywriting')">生成本轮文案</button><button v-if="job.items.some(i=>i.stage==='analysis')" class="primary" :disabled="busy||locked||loading||stale||unconfirmed||hasRunning||!pendingAnalysis||job.status!=='active'" @click="run('analysis')">识图本轮参考</button><button class="primary" :disabled="pendingAnalysis||busy||locked||loading||stale||unconfirmed||hasRunning||!pendingPlans||job.status!=='active'" @click="run('plan')">规划未开始分组</button><button class="primary" :disabled="busy||locked||loading||stale||unconfirmed||hasRunning||pendingPlans||!pendingImages||job.status!=='active'" @click="run('image')">生成未开始图片</button><button class="secondary-button" :disabled="job.status!=='active'" @click="stop">停止本轮未开始项</button><button class="secondary-button" :disabled="busy||loading" @click="refresh">刷新本轮执行记录</button></div>
   <article v-for="item in job.items" :key="item.id" class="batch-item"><h4>{{item.stage==='analysis'?'独立识图':item.stage==='copywriting'?'整篇文案':item.stage==='plan'?'分组规划':'逐张图片'}} · {{job.input.groups[item.groupIndex].name}} · {{creationStatus[item.status]??({pending:'未开始',running:'正在执行',blocked:'已阻断',cancelled:'已停止'} as Record<string,string>)[item.status]??item.status}}</h4>
    <div v-if="!linkFirst&&item.stage==='copywriting'&&item.run?.result" class="note-preview"><h3>{{item.run.result.title}}</h3><p style="white-space:pre-wrap">{{item.run.result.body}}</p><p>{{item.run.result.tags?.join(' · ')}}</p><p class="data-help">本轮文案原文预览，与下方成功配图组合保存；不包含上方草稿的手动编辑。</p></div><p v-if="item.errorCode" class="data-help">{{item.stage==='image'?imageFailureReason(item):item.run?.errorMessage||'本项未能完成。'}}</p><button v-if="(item.stage==='plan'||item.stage==='analysis'&&job.input.threeStages)&&item.status==='failed'&&item.errorCode==='INVALID_MODEL_OUTPUT'&&!job.items.some(p=>p.groupIndex===item.groupIndex&&p.planRetries>0)&&job.input.planRetry&&!job.savedWork" type="button" class="secondary-button" :disabled="busy||locked||loading||stale||unconfirmed" @click="retryPlan(item)">准备一次重试（已预留）</button>
    <template v-if="!linkFirst&&item.stage==='image'&&item.status==='succeeded'"><DisplayPreview v-if="available(item)" :key="imageKey(item)" :data-batch-image="imageKey(item)" :src="'/api/v1/assets/'+item.run?.result?.assetId+'/download?inline=1&preview=640'" decoding="async" class="creation-image" alt="本轮生成图片" @load="imageEvent($event,true)" @error="imageEvent($event,false)"/><p v-else class="data-help">图片已过期或不可用，执行记录仍保留。</p><a v-if="available(item)&&loaded.has(imageKey(item))" class="secondary-button" :href="'/api/v1/assets/'+item.run?.result?.assetId+'/download'">下载本张图片</a></template>
   </article>
   </template>
   <template v-else>
    <p v-if="stale&&job.status==='active'" class="data-help">草稿已更改，请先停止本轮未开始项再重新生成。</p>
    <p v-if="unknownItems||unconfirmed" class="data-help">本次结果尚未确认。请先刷新生成状态，避免重复消耗额度。</p>
    <p v-else-if="job.summary.failed" class="data-help">部分内容未能生成，已成功的结果已保留。</p>
    <div v-if="job.status==='active'||unconfirmed||unknownItems" class="data-actions">
     <button v-if="job.status==='active'" class="secondary-button" @click="stop">停止本轮未开始项</button>
     <button class="secondary-button" :disabled="busy||loading" @click="refresh">刷新生成状态</button>
    </div>
    <template v-for="item in job.items" :key="item.id">
     <button v-if="(item.stage==='plan'||item.stage==='analysis'&&job.input.threeStages)&&item.status==='failed'&&item.errorCode==='INVALID_MODEL_OUTPUT'&&!job.items.some(p=>p.groupIndex===item.groupIndex&&p.planRetries>0)&&job.input.planRetry&&!job.savedWork&&!job.background" class="secondary-button" :disabled="busy||locked||loading||stale||unconfirmed" @click="retryPlan(item)">重试第 {{item.groupIndex+1}} 组{{item.stage==='analysis'?'识别':'规划'}}</button>
    </template>
   </template>
   <p v-if="linkFirst&&successes.length" class="data-help">{{job.savedWork?.automatic?'已自动保存至「我的作品」。调整选图和文案后可确认保存一次。':job.savedWork?'勾选只影响扫码内容，已保存的作品不会改变。':'扫码和保存作品按勾选顺序排列，每轮可保存一次。'}} 实况制作成功后自动切换，可随时切回静态。</p>
   <p v-else class="data-help">{{fullNote?'文案成功且轮次结束后，可组合保存原文与已成功的':'结束或停止本轮后可保存已成功的'}}{{successes.length}}张；失败、未知和未开始项不计成功，任一成功图过期则禁止新保存。到期时间见「我的作品」，保存不延长期限。</p>
   <div class="data-actions result-delivery-actions">
    <MobileShareButton v-if="successes.length" :asset-ids="resultIds" :composition="shareLayout" :disabled="live.running||busy||locked||loading||!selectionReady"/>
    <button class="secondary-button" :disabled="busy||locked||loading||!savable||!!job.savedWork&&!job.savedWork.automatic"  @click="save">{{linkFirst&&resultIds.length!==successes.length?(fullNote?'保存整篇及所选配图':'保存所选图片为作品'):(fullNote?'保存本轮整篇为作品':'保存本轮成功图片为作品')}}</button><RouterLink v-if="!fullNote&&job.savedWork&&!job.savedWork.deletedAt" class="secondary-button" :to="{path:'/app/images',query:{work:job.savedWork.id}}">图片局部编辑</RouterLink><RouterLink class="secondary-button" to="/app/works">打开我的作品</RouterLink></div><p v-if="job.savedWork&&!job.savedWork.automatic" class="data-help">本轮已保存作品{{job.savedWork.deletedAt?'，在回收站可恢复':''}}</p>
  </section>
  <RouterLink v-if="fullNote&&job?.savedWork&&!job.savedWork.deletedAt" class="secondary-button" :to="{path:'/app/full-note',query:{work:job.savedWork.id}}">打开整篇编辑画布</RouterLink>
  <FullNoteEditor v-if="!linkFirst&&fullNote&&job?.savedWork&&!job.savedWork.deletedAt" :key="job.savedWork.id" :work-id="job.savedWork.id" :locked="busy||locked||loading"/>
  <details v-if="!linkFirst" class="creation-history" :open="!actionTarget"><summary>执行历史与恢复</summary><label class="checkbox-label"><input v-model="all" type="checkbox" :disabled="busy||locked||loading">查看全部{{fullNote?'整篇':'多图'}}任务历史</label><p v-if="loading">正在读取批次…</p><article v-for="entry in history" :key="entry.id" class="provider-history"><small>{{new Date(entry.createdAt).toLocaleString('zh-CN')}}</small><button class="secondary-button" :disabled="busy||locked||loading" @click="choose(entry.id)">查看批次 {{entry.id.slice(0,8)}}</button></article><button v-if="nextOffset!==null" class="secondary-button" :disabled="busy||loading" @click="load(true)">加载更多批次</button></details>
 </section>
</template>

<style scoped>
.recovery-note{padding:10px 14px;border-radius:10px;background:color-mix(in srgb,var(--lg-accent) 8%,transparent);color:var(--lg-accent);font-size:14px;font-variant-numeric:tabular-nums}
.recovery-note p{margin:4px 0}
.link-note-result{min-width:0}
.link-result-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:16px 0}
.picture-selection{display:flex;align-items:center;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--lg-muted);margin:12px 0 -5px}
.photo-scene{display:flex;align-items:center;grid-column:1/-1;gap:12px;font-size:13px}
.photo-scene select{flex:1;background:var(--lg-field);color:var(--lg-text);border:1px solid var(--lg-line);padding:8px;border-radius:7px}
.picture-selection .live-batch-link{display:inline-flex;align-items:center;min-height:32px;border:1px solid var(--lg-accent);border-radius:6px;background:var(--lg-accent-fill);color:#fff;padding:0 12px;text-decoration:none;font-weight:600}
.link-result-copy label{display:grid;gap:6px;margin:12px 0;font-weight:600}.link-result-copy :is(input,textarea){border:1px solid var(--line,var(--lg-line));border-radius:8px;padding:10px;line-height:1.65;font:inherit;font-weight:400;resize:vertical;min-width:0}.picture-selection button[aria-pressed=true]{color:var(--lg-accent);background:var(--lg-tint);border-color:var(--lg-accent)}.picture-selection button.live-batch-link:hover{background:var(--lg-ice)}
.picture-selection button.live-batch-link:disabled{background:var(--lg-field);border-color:var(--lg-line);color:var(--lg-muted);opacity:1}
.picture-selection button{border:none;background:none;color:var(--lg-accent);font:inherit;cursor:pointer;padding:4px}
.picture-selection button:disabled{opacity:.6;cursor:default}
.link-result-copy{border-top:1px solid var(--line,var(--lg-line));margin-top:24px;padding-top:16px}.link-note-title{font-size:19px;font-weight:600}.link-note-tags{color:var(--accent,var(--lg-accent));line-height:1.8}@media(max-width:900px){.link-result-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:480px){.link-result-grid{grid-template-columns:1fr}}
</style>
