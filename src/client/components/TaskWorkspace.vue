<script setup lang="ts">
import {confirmAction} from '../services/decision'
import {previewSession,taskPreviews} from '../services/preview-session'
import {provide,computed,nextTick,onMounted,onBeforeUnmount,ref,watch,useId} from 'vue'
import CreationStudio from './CreationStudio.vue'
import WorkspaceTaskTabs from './WorkspaceTaskTabs.vue'
import CreationChoices from './CreationChoices.vue'
import MobileShareButton from './MobileShareButton.vue'
import CreationEmpty from './CreationEmpty.vue'
import {onBeforeRouteLeave,onBeforeRouteUpdate,useRoute,useRouter} from 'vue-router'
import {api,ApiError} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {listRecords,getRecord,saveRecord,recordAction,type BusinessRecord,type RecordInput} from '../services/business'
import {cacheDraft,readDraft,removeDraft,beginDraftMutation} from '../services/draft-cache'
import ReferencePlanEditor from './ReferencePlanEditor.vue'
import ImageAnalysisRunner from './ImageAnalysisRunner.vue'
import ImageBatchRunner from './ImageBatchRunner.vue'
import ImageCreationRunner from './ImageCreationRunner.vue'
import TitleVariants from './TitleVariants.vue'
import {directions} from '../../../shared/title-variants'
import HotTitleModel from './HotTitleModel.vue'
import HotTitleLibrary from './HotTitleLibrary.vue'
import type {HotTitle} from '../services/hot-titles'
import CopyDirection from './CopyDirection.vue'
import CopywritingRunner from './CopywritingRunner.vue'
import TemplatePicker from './TemplatePicker.vue'
import {usesPastedCopy} from '../../shared/copy-directions'
import NoteLinkInput from './NoteLinkInput.vue'
import WritingSwitch from './WritingSwitch.vue'
import WritingStyleSamples from './WritingStyleSamples.vue'
import type {ShotSettings} from '../../shared/shot-settings'
import ProductCategoryFields from './ProductCategoryFields.vue'
import ProductCreationSettings from './ProductCreationSettings.vue'
import {currentChoice,withChoice,takeHomeSource} from '../services/note-creation-state'
import type {ProductChoice} from '../../shared/product-creation'
import NoteProductPicker from './NoteProductPicker.vue'
import TopicRecommendationRunner from './TopicRecommendationRunner.vue'
import {withSourceNote,withNoteReferences,withDirectReferences,withLinkedProduct,noteInputError,type LinkedProductSelection} from '../services/note-creation-state'
import type {ResolvedNoteLink} from '../services/note-link-input'
import type {CopywritingRun} from '../services/copywriting'
import ImageSettingsEditor from './ImageSettingsEditor.vue'
import QuantityAllocation from './QuantityAllocation.vue'
import PromptOptimizerRunner from './PromptOptimizerRunner.vue'
import AssetPicker from './AssetPicker.vue'
import LiveSettingsEditor from './LiveSettingsEditor.vue'
import VideoJobRunner from './VideoJobRunner.vue'
const props=withDefaults(defineProps<{title:string;feature?:string;focused?:boolean;linkFirst?:boolean}>(),{feature:'full-note',focused:false,linkFirst:false})
const sourceContext=ref('')
const workspaceRoot=ref<HTMLElement>()
const positions=new Map<string,number[]>()
function panels(){return Array.from(workspaceRoot.value?.querySelectorAll<HTMLElement>('.creation-grid > .creation-materials,.creation-grid > .creation-results,.creation-grid > .creation-settings > .creation-settings-scroll')??[])}
// Only cache picture workspaces. A link import may create its first task mid-request.
const cachePictures=computed(()=>props.linkFirst&&['images','full-note'].includes(props.feature))
const tabEpoch=ref(0),firstSourceTask=ref('')
const tabCacheKey=computed(()=>auth.identityEpoch+':'+tabEpoch.value)
const panelKey=computed(()=>cachePictures.value?current.value?.id:props.feature)
const sourceKey=computed(()=>panelKey.value===firstSourceTask.value?'empty':panelKey.value||'empty')
const noteParsing=ref(false),productBusy=ref(false),sourceTab=ref<'link'|'direct'>('link')
const modernQuantities=[1,3,4,6,9].map(value=>({value,label:value+'张'}))
const ratios=computed(()=>['3:4','4:3','9:16','16:9'].map(value=>({value,label:value})))
const imageModes=[{value:'inspire',label:'灵感创作'},{value:'free',label:'自由创作'},{value:'scene-renew',label:'原景出新'}]
const directIds=computed(()=>(form.value?.data.assetIds??[]).filter((id:string)=>id!==form.value?.data.imageOptions?.productAssetId))
const orderedPictures=computed(()=>props.linkFirst&&['images','full-note'].includes(form.value?.kind??props.feature))
const selectedPictureIds=computed<string[]>(()=>form.value?.data.sourcePostId?[...(form.value.data.noteReferenceIds??[])]:[...directIds.value])
const markedIds=computed(()=>((form.value?.data.imageOptions?.shotSettings as ShotSettings|undefined)?.shots??[]).map(s=>s.id))
const pictureQuantity=computed(()=>selectedPictureIds.value.length)
const actionId='creation-actions-'+useId().replace(/[^a-zA-Z0-9_-]/g,'')
const modelId=actionId+'-models'
const modeId=actionId+'-mode'
const modeTarget=computed(()=>props.linkFirst?'#'+modeId:undefined)
const modelTarget=computed(()=>props.linkFirst?'#'+modelId:undefined)
const taskTabs=ref<InstanceType<typeof WorkspaceTaskTabs>>()
const quantityChoices=[1,2,3,4,6,9].map(value=>({value,label:value+'张'}))
const fullNoteQuantities=[3,4,5,6,9].map(value=>({value,label:value+'张'}))


const modeLabel=computed(()=>{const kind=form.value?.kind??props.feature;return kind==='images'?({'free':'自由创作','inspire':'灵感创作','scene-renew':'原景出新','fission':'图片裂变','batch':'模板批量'}[form.value?.data.imageMode as string]??'图片创作'):({copywriting:'文案创作','full-note':'整篇创作',live:'Live 创作',topics:'裂变标题'}[kind]??'创作设置')})
const route=useRoute(),router=useRouter(),auth=useAuthStore(),owner=auth.user!.id,items=ref<BusinessRecord[]>([]),closed=ref(false),current=ref<BusinessRecord>(),form=ref<RecordInput>(),createKind=ref(props.feature),busy=ref(false),uploading=ref(false),error=ref(''),message=ref(''),cached=ref(false),conflict=ref(false),loading=ref(true),topicsInput=ref(''),nextOffset=ref<number|null>(null)
const identityInput=ref('')
let workspaceAlive=true,restoring=false,leaving=false
let saveTurn=0
if(cachePictures.value){
 const session=previewSession()
 provide(taskPreviews,session)
 watch(tabCacheKey,session.clear,{flush:'sync'})
 onBeforeUnmount(session.clear)
}
onBeforeUnmount(()=>{workspaceAlive=false})
watch(()=>current.value?.id,(id,old)=>{
 if(!cachePictures.value)return
 if(old){
  positions.set(old,panels().map(el=>el.scrollTop))
  if(positions.size>50)positions.delete(positions.keys().next().value!)
 }
 if(id)void nextTick(()=>{
  if(workspaceAlive&&current.value?.id===id)panels().forEach((el,i)=>{el.scrollTop=positions.get(id)?.[i]??0})
 })
})
const identityScope=()=>{const user=auth.user?.id,epoch=auth.identityEpoch;return ()=>workspaceAlive&&auth.user?.id===user&&user===owner&&auth.identityEpoch===epoch}
watch(()=>current.value?.id,()=>{sourceTab.value=form.value?.kind==='copywriting'?(usesPastedCopy(form.value.data)?'direct':'link'):form.value?.data.sourcePostId?'link':(directIds.value.length||form.value?.data.templateReferenceIds?.length)?'direct':'link'})
function usesPlanner(d:Record<string,any>){
 return ['fission','batch'].includes(d.imageMode)||Number(d.imageCount)>1||!!d.imageReferenceId||!!d.noteReferenceIds?.length
}
const advancedByTask=ref<Record<string,boolean>>({})
const isMulti=computed(()=>form.value?.kind==='images'&&(usesPlanner(form.value.data)||!!advancedByTask.value[current.value?.id??'']))
const quoteCounts=computed(()=>{
 const d=form.value?.data,full=current.value?.kind==='full-note'
 const groups=!full&&d?.imageMode==='batch'?(d.batchGroups??[]):[{referenceId:d?.imageReferenceId||d?.noteReferenceIds?.[0],quantity:Number(d?.imageCount)||1}]
 const counts:Record<string,number>={text:(groups.some((g:any)=>g.referenceId)?groups.reduce((n:number,g:any)=>n+(Number(g.quantity)||1),0):groups.length)+Number(full),vision:0,image_edit:0,image_generation:0}
 for(const g of groups)counts[g.referenceId?'image_edit':'image_generation']+=Number(g.quantity)||1
 return counts
})
const batchPurposes=computed(()=>[...new Set(['text',...(form.value?.data.imageMode==='batch'?(form.value?.data.batchGroups??[]).map((g:any)=>g.referenceId?'image_edit':'image_generation'):[form.value?.data.imageReferenceId||form.value?.data.noteReferenceIds?.length?'image_edit':'image_generation'])])])
function setupMulti(){if(!form.value||form.value.kind!=='images'||!usesPlanner(form.value.data))return;form.value.data.imageCount??=3;form.value.data.identityFeatures??=[];form.value.data.batchGroups??=[{name:'模板1',quantity:3,referenceId:'',requirements:''}];identityInput.value=form.value.data.identityFeatures.join('\n')}
function setIdentities(event:Event){identityInput.value=(event.target as HTMLTextAreaElement).value;if(form.value)form.value.data.identityFeatures=identityInput.value.split(/[\n，,]/).map(s=>s.trim()).filter(Boolean)}
watch(()=>form.value?.data.imageMode,()=>setupMulti())
const styleBusy=ref(false)
const taskLocked=computed(()=>busy.value||uploading.value||generating.value||analysing.value||planning.value||noteParsing.value||productBusy.value||styleBusy.value)
const planning=ref(false),planDraft=ref(false)
function allowPlanNavigation(){if(planDraft.value||planning.value){error.value='参考分工有未保存修改或正在保存，请先采用或放弃参考分工';return false}return true}
const analysing=ref(false)
const generating=ref(false),productQuery=ref(''),products=ref<BusinessRecord[]>([]),productsLoading=ref(false)
const allKinds=[['images','图片'],['copywriting','文案'],['full-note','整篇笔记'],['live','Live'],['topics','热门标题']]
const pick=(r:BusinessRecord):RecordInput=>({name:r.name,kind:r.kind,data:JSON.parse(JSON.stringify({...r.data,...(['copywriting','full-note'].includes(r.kind)?{imitationDegree:r.data.imitationDegree==='style'?'follow':r.data.imitationDegree??'moderate',recentPosts:r.data.recentPosts??''}:{}),...(r.kind==='full-note'&&r.data.referenceStrategy==='per-image'?{imageMode:'inspire',imageOptions:{...r.data.imageOptions,reshoot:'v1'},length:'auto'}:{}),...(r.kind==='images'?{imageMode:r.data.imageMode??'free',imageCategory:r.data.imageCategory??'',imageReferenceId:r.data.imageReferenceId??'',productFacts:r.data.productFacts??''}:{}),assetIds:r.data.assetIds??[]}))})
// Compare JSON fields independent of insertion order. Image order is significant.
function draftKey(input:RecordInput){
 const data={...input.data}
 if(input.kind==='images'||input.kind==='full-note')data.imageRatio??='3:4'
 if(input.kind==='images'&&usesPlanner(data)){
  data.identityFeatures??=[]
  data.batchGroups??=[{name:'模板1',quantity:3,referenceId:'',requirements:''}]
 }
 return JSON.stringify({name:input.name,kind:input.kind,data},(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
   ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
}
const dirty=computed(()=>!!form.value&&!!current.value&&draftKey(form.value)!==draftKey(pick(current.value)))
const conflictHint='本地编辑已保留，和服务器草稿内容不同。可另存为新任务，或加载服务器版本。'
const kinds=computed(()=>allKinds)
const hasText=computed(()=>!['images','live'].includes(form.value?.kind??''))
let hydrating=false,cacheChain:Promise<unknown>=Promise.resolve()
function report(e:unknown){error.value=e instanceof Error?e.message:'操作未完成，请重试';if(e instanceof ApiError&&e.code==='VERSION_CONFLICT'&&dirty.value){conflict.value=true;error.value=conflictHint}}
async function hydrate(record:BusinessRecord,input?:RecordInput){hydrating=true;current.value=record;form.value=input??pick(record);form.value.data.assetIds??=[]
 if(form.value.kind==='copywriting'&&form.value.data.imageOptions?.productAssetId){
  const d=form.value.data,old=d.imageOptions.productAssetId
  d.assetIds=d.assetIds.filter((id:string)=>id!==old)
  d.imageOptions.productAssetId=''
  d.productFacts=''
 }
 if(['images','full-note'].includes(form.value.kind)&&(!form.value.data.imageRatio||form.value.data.imageRatio==='1:1'))form.value.data.imageRatio='3:4'
 if(['copywriting','full-note'].includes(form.value.kind)){form.value.data.imitationDegree??='moderate';form.value.data.recentPosts??='';}if(form.value.kind==='images'){form.value.data.imageReferenceId??='';form.value.data.imageMode??='free';form.value.data.imageCategory??='';form.value.data.productFacts??='';}topicsInput.value=(form.value.data.topics??[]).join('，');if(form.value.kind==='full-note')identityInput.value=(form.value.data.identityFeatures??[]).join('\n');setupMulti();await nextTick();hydrating=false}
async function clearSnapshot(id:string){
 try{await removeDraft(owner,id)}
 catch{error.value='本地暂存未能清除，重新打开时可能仍会看到旧草稿，请核对服务器版本'}
}
watch(form,()=>{if(hydrating||!form.value||!current.value)return;const revision=beginDraftMutation(owner,current.value.id);if(!dirty.value){const id=current.value.id;cached.value=false;cacheChain=cacheChain.catch(()=>{}).then(()=>clearSnapshot(id));return}cached.value=false;const snapshot=JSON.parse(JSON.stringify({userId:owner,taskId:current.value.id,version:current.value.version,input:form.value,changedAt:Date.now(),revision}));cacheChain=cacheChain.catch(()=>{}).then(()=>cacheDraft(snapshot)).then(()=>{if(current.value?.id===snapshot.taskId&&JSON.stringify(form.value)===JSON.stringify(snapshot.input))cached.value=true}).catch(()=>{error.value='本地暂存失败，请保持页面打开并保存到服务器'})},{deep:true})
async function load(append=false){const valid=identityScope(),result=await listRecords('tasks',{trash:closed.value,kind:props.focused?props.feature:undefined,limit:50,offset:append?nextOffset.value??0:0});if(!valid())return;const visible=result.items.filter(item=>item.kind!=='live'||auth.canOpen('/app/live'));items.value=append?[...items.value,...visible]:visible;nextOffset.value=result.nextOffset;if(!closed.value)items.value.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id))}
let workspaceVersion:number|undefined
async function activate(id:string){
 const valid=identityScope()
 const expected=workspaceVersion??(await api<{version:number}>('/workspace')).version
 if(!valid())return
 try{
  const result=await api<{version:number}>('/workspace',{method:'PATCH',csrf:auth.csrfToken,body:{activeTaskId:id,expectedVersion:expected}})
  if(valid()&&cachePictures.value)workspaceVersion=result.version
 }catch(e){
  workspaceVersion=undefined
  if(!valid())return
  if(e instanceof ApiError&&e.status===409)message.value='另一个设备更新了激活任务；当前草稿仍可独立保存'
  else throw e
 }
}
let syncingTaskQuery=false,routeGuardTurn=0
async function rememberTask(id?:string){
 if(route.path!==workspacePath||auth.user?.id!==owner||route.query.task===id)return
 const query={...route.query};if(id)query.task=id;else delete query.task
 syncingTaskQuery=true
 try{await router.replace({query})}finally{syncingTaskQuery=false}
}
async function openWithSnapshot(remote:BusinessRecord,remember=true,valid=()=>true){
 await cacheChain
 if(!valid())return
 const local=await readDraft(owner,remote.id).catch(()=>{error.value='本地暂存暂不可读取，当前显示服务器版本；如有离线修改请先恢复存储后核对';return undefined})
 if(!valid())return
 if(remember)await rememberTask(remote.id)
 if(!valid())return
 await hydrate(remote,local?.input)
 if(!valid())return
 cached.value=!!local&&dirty.value
 conflict.value=!!local&&cached.value&&local.version!==remote.version
 if(local&&!dirty.value)await clearSnapshot(remote.id)
 if(!valid())return
 if(local&&conflict.value){
  current.value={...remote,version:local.version}
  error.value=conflictHint
 }
 try{await activate(remote.id)}
 catch(e){if(!conflict.value)throw e;error.value+='。未能更新激活任务'}
}
// Only navigation may leave a conflicting edit in this tab. Generation and
// closing the current task still require a confirmed server save.
import {emptyImageTarget,type TemplateTarget} from '../../shared/template-target'
async function prepareTemplate():Promise<boolean|TemplateTarget>{
 if(taskLocked.value||loading.value||!allowPlanNavigation()||!await canSwitch())return false
 const task=current.value
 return task&&!closed.value&&!dirty.value&&!conflict.value&&emptyImageTarget(task)?{id:task.id,version:task.version}:true
}
async function applyTemplate(record:BusinessRecord){
 if(current.value?.id!==record.id||dirty.value||owner!==auth.user?.id)throw Error('当前任务已变化，请刷新查看已带入的模板')
 await applyServerRecord(record)
 sourceTab.value=record.data.sourcePostId?'link':'direct'
 const idx=items.value.findIndex(t=>t.id===record.id)
 if(idx>=0)items.value[idx]=record
 message.value='已将模板参考图带入当前任务'
}
async function canSwitch(){
 if(!dirty.value)return true
 if(!conflict.value&&await save())return true
 if(!conflict.value)return false
 const valid=identityScope(),id=current.value?.id
 await nextTick()
 await cacheChain
 if(!valid()||current.value?.id!==id)return false
 if(!cached.value)error.value='本地草稿还未暂存，请先另存为新任务'
 return cached.value
}
async function open(record:BusinessRecord){
 if(cachePictures.value&&current.value?.id===record.id&&!conflict.value)return
 if(!allowPlanNavigation())return
 if(taskLocked.value||!await canSwitch())return
 error.value='';message.value='';busy.value=true
 try{const remote=await getRecord('tasks',record.id);if(remote.deletedAt||props.focused&&remote.kind!==props.feature)throw new Error('指定任务已关闭或不属于当前创作类型，请核对入口');await openWithSnapshot(remote)}
 catch(e){report(e)}finally{busy.value=false}
}
async function create(){if(!auth.allow('/app/'+createKind.value))return;if(loading.value||route.path!==workspacePath||!allowPlanNavigation())return;if(taskLocked.value||!await canSwitch())return;busy.value=true;error.value='';try{const label=kinds.value.find(([key])=>key===createKind.value)?.[1]??'创作';const record=await saveRecord('tasks',{name:label+'任务',kind:createKind.value,data:{title:'',body:'',topics:[],requirements:'',assetIds:[],...(createKind.value==='topics'?(current.value?emptyTitleSettings():initialTitle.value).data:{}),...(createKind.value==='images'?{imageMode:props.linkFirst?'inspire':'free',...(props.linkFirst?{imageOptions:{reshoot:'v1'}}:{}),imageCategory:props.linkFirst?'笔记配图':'',imageReferenceId:'',productFacts:'',imageRatio:'3:4',imageCount:1}:{}),...(createKind.value==='full-note'?{...(props.linkFirst?{imageMode:'inspire',imageOptions:{reshoot:'v1'}}:{}),imageCount:props.linkFirst?4:3,imageCategory:props.linkFirst?'笔记配图':'',imageReferenceId:'',identityFeatures:[],imageRatio:'3:4'}:{}),...(['copywriting','full-note'].includes(createKind.value)?{productFacts:'',referenceText:'',style:'通用表达',purpose:'介绍',length:'auto',imitationDegree:'moderate',recentPosts:''}:{}),...(props.linkFirst&&['images','full-note'].includes(createKind.value)?{referenceStrategy:'per-image',noteReferenceIds:[],imageCount:0}:{})}},auth.csrfToken);closed.value=false;await load();await rememberTask(record.id);await hydrate(record);cached.value=false;conflict.value=false;await activate(record.id);message.value='新任务已创建'}catch(e){report(e)}finally{busy.value=false}}
async function applyReferencePlan(record:BusinessRecord){if(current.value?.id!==record.id||dirty.value)return;await applyServerRecord(record);await load();message.value='已更新参考分工，原有编辑保留'}
async function applyOptimization(record:BusinessRecord){if(current.value?.id!==record.id||dirty.value)return;await applyServerRecord(record);await load();message.value='已仅更新创作要求，其他内容保留'}
async function applyAnalysis(record:BusinessRecord){if(current.value?.id!==record.id||dirty.value)return;await applyServerRecord(record);await load();message.value='已采用图片分析参考，原有编辑内容保留'}
async function applyServerRecord(record:BusinessRecord){
 await hydrate(record)
 await cacheChain
 cached.value=false;conflict.value=false
 await clearSnapshot(record.id)
}
async function save():Promise<boolean>{
 if(!current.value||!form.value||uploading.value||busy.value)return false
 if(!dirty.value)return true
 const turn=++saveTurn,id=current.value.id,identityValid=identityScope(),valid=()=>identityValid()&&current.value?.id===id
 busy.value=true;error.value='';message.value=''
 try{
  if(titleStudio.value&&form.value.data.hotTitleId){
   form.value.data.titleMode='variants'
   delete form.value.data.variantKeywords
  }
  const snapshot=JSON.parse(JSON.stringify(form.value))
  const baseline=draftKey(pick(current.value))
  const write=(expectedVersion:number)=>api<BusinessRecord>('/drafts/'+id,{method:'PUT',csrf:auth.csrfToken,body:{...snapshot,expectedVersion}})
  let saved:BusinessRecord|undefined
  if(!conflict.value){
   try{saved=await write(current.value.version)}
   catch(e){if(!valid()||!(e instanceof ApiError)||e.code!=='VERSION_CONFLICT')throw e}
  }
  if(!saved){
   const remote=await getRecord('tasks',id)
   if(!valid())return false
   const remoteKey=draftKey(pick(remote))
   if(!remote.deletedAt&&remoteKey===draftKey(snapshot))saved=remote
   else if(!remote.deletedAt&&!conflict.value&&remoteKey===baseline){
    // Version advanced without changing the editing base. Retry at most once.
    saved=await write(remote.version)
   }else{
    conflict.value=true
    error.value=remote.deletedAt?'该任务已关闭，本地编辑已保留，可另存为新任务':conflictHint
    return false
   }
  }
  if(!valid())return false
  if(!form.value||draftKey(form.value)!==draftKey(snapshot)){
   current.value=saved
   conflict.value=false
   if(form.value)form.value=JSON.parse(JSON.stringify(form.value))
   message.value='已保存上一次编辑，最新修改仍保留在当前草稿'
   return false
  }
  await applyServerRecord(saved)
  if(!valid())return false
  await load();if(!valid())return false;message.value='草稿已保存到当前账户';return true
 }catch(e){if(valid())report(e);return false}finally{if(workspaceAlive&&turn===saveTurn&&current.value?.id===id)busy.value=false}
}
async function closeTask(task:BusinessRecord){
 if(!allowPlanNavigation()||taskLocked.value)return
 const selected=current.value?.id===task.id
 if(selected&&dirty.value&&!await save()){await nextTick();await taskTabs.value?.focusActive();return}
 const remaining=items.value.filter(item=>item.id!==task.id),index=items.value.findIndex(item=>item.id===task.id),neighbor=remaining[Math.min(Math.max(index,0),remaining.length-1)]?.id
 busy.value=true;error.value='';message.value=''
 try{
  await recordAction('tasks',selected?current.value!:task,'trash',auth.csrfToken)
  if(cachePictures.value){tabEpoch.value++;firstSourceTask.value=''}
  if(selected){current.value=undefined;form.value=undefined;cached.value=false;conflict.value=false;await rememberTask()}
  await load()
  if(selected){const next=items.value.find(item=>item.id===neighbor)??items.value[0];if(next)await openWithSnapshot(await getRecord('tasks',next.id))}
  message.value='标签已关闭，后台任务会继续。可从「已关闭任务」恢复标签'
 }catch(e){if(selected)report(e);else error.value=e instanceof Error?e.message:'关闭任务失败，当前草稿已保留'}finally{busy.value=false;await nextTick();await taskTabs.value?.focusActive()}
}
async function closeCurrent(){if(current.value)await closeTask(current.value)}
async function restore(record:BusinessRecord){
 busy.value=true;error.value='';message.value=''
 try{
  const restored=await recordAction('tasks',record,'restore',auth.csrfToken)
  closed.value=false;await load()
  await openWithSnapshot(restored)
  if(!conflict.value&&!message.value)message.value='任务已恢复'
 }catch(e){report(e)}finally{busy.value=false}
}
async function showClosed(){if(!allowPlanNavigation())return;if(!await canSwitch())return;closed.value=!closed.value;await load()}
async function saveSeparateTask(){
 if(taskLocked.value||!current.value||!form.value||!conflict.value||!allowPlanNavigation())return
 const valid=identityScope(),id=current.value.id,original=draftKey(form.value)
 const input:RecordInput=JSON.parse(JSON.stringify(form.value))
 input.name=Array.from(input.name).slice(0,90).join('')+' 副本'
 busy.value=true;error.value='';message.value=''
 try{
  const copy=await saveRecord('tasks',input,auth.csrfToken)
  if(!valid()||current.value?.id!==id)return
  await load()
  if(!valid()||current.value?.id!==id)return
  if(!form.value||draftKey(form.value)!==original){message.value='已另存副本，最新编辑仍保留在原任务';return}
  await rememberTask(copy.id)
  if(!valid())return
  await applyServerRecord(copy)
  await clearSnapshot(id)
  await activate(copy.id)
  message.value='已另存为新任务，原任务及生成记录保持不变'
 }catch(e){if(valid())report(e)}finally{if(valid())busy.value=false}
}
async function reloadServer(){
 if(taskLocked.value||!allowPlanNavigation())return
 if(!current.value)return
 busy.value=true;error.value='';message.value=''
 try{
  const valid=identityScope(),id=current.value.id
  const record=await getRecord('tasks',id)
  if(!valid()||current.value?.id!==id)return
  if(record.deletedAt)throw Error('原任务已关闭，请另存为新任务或先恢复原任务')
  if(dirty.value&&typeof window!=='undefined'&&!await confirmAction('加载服务器版本？','加载服务器版本将替换本地未保存的编辑。要保留两份，请取消并选择「另存为新任务」。','确认加载','warning'))return
  await applyServerRecord(record)
  message.value='已加载服务器版本'
 }catch(e){report(e)}finally{busy.value=false}
}
async function saveWork(){if(!current.value||!form.value||busy.value||uploading.value)return;busy.value=true;error.value='';try{const data=form.value.data;await saveRecord('works',{name:form.value.name,kind:form.value.kind==='full-note'?'note':form.value.kind==='images'?'image':form.value.kind==='live'?'live':'copywriting',data:{title:data.title??'',body:data.body??'',topics:data.topics??[],assetIds:data.assetIds??[],taskId:current.value.id}},auth.csrfToken);message.value='作品已保存到我的作品'}catch(e){report(e)}finally{busy.value=false}}
async function prepareImageCreation(){syncPictureSelection();validateNoteInput();if(!current.value||current.value.kind!=='images')throw new Error('请先打开图片任务');if(dirty.value&&!await save())throw new Error('草稿未保存，请先处理版本冲突或输入错误');return current.value!}
async function prepareFullNote(){syncPictureSelection();validateNoteInput();if(!current.value||current.value.kind!=='full-note')throw new Error('请先打开整篇任务');if(dirty.value&&!await save())throw new Error('草稿未保存，请先处理版本冲突或输入错误');return current.value!}
const titleModel=ref<import('../services/providers').Mapping>()
const titleStudio=computed(()=>props.feature==='topics'&&props.linkFirst)
const emptyTitleSettings=():RecordInput=>({name:'热门标题任务',kind:'topics',data:{titleMode:'variants',assetIds:[]}})
const initialTitle=ref(emptyTitleSettings())
const titleData=computed(()=>form.value?.data??initialTitle.value.data)
const favoriteRevision=ref(0)
const variantOptions=directions.map(value=>({value,label:value}))
function clearTitle(){
 if(!form.value||taskLocked.value||loading.value)return
 const d=form.value.data
 if(form.value.name===Array.from(String(d.hotTitle??'')).slice(0,42).join(''))form.value.name='热门标题任务'
 delete d.hotTitleId
 delete d.hotTitle
 delete d.variantTitle
}
watch(()=>current.value?.id,()=>{if(titleStudio.value)initialTitle.value=emptyTitleSettings()})
async function useTitle(item:HotTitle){
 if(taskLocked.value||loading.value)return
 if(form.value?.data.hotTitleId===item.id){clearTitle();return}
 if(!current.value)await create()
 if(!current.value||!form.value||form.value.kind!=='topics'||busy.value)return
 if(form.value.data.sourcePostId&&!form.value.data.hotTitleId){
  const previous=current.value.id
  await create()
  if(!current.value||current.value.id===previous||!form.value)return
 }
 delete form.value.data.variantTitle
 form.value.data.hotTitleId=item.id
 form.value.data.hotTitle=item.title
 form.value.data.titleMode='variants'
 form.value.name=Array.from(item.title).slice(0,42).join('')
}
const referenceLevels=[
 {value:'moderate',label:'适度参考'},
 {value:'follow',label:'风格跟随'},
 {value:'free',label:'自由创作'}
]
function chooseReferenceLevel(value:string){
 if(form.value?.kind==='copywriting')form.value.data.imitationDegree=value
 else if(!current.value)void startCopy({imitationDegree:value})
}
const openProductFor=ref(''),copyProductPanel=ref<HTMLElement>()
const copyProductOpen=computed(()=>!!form.value?.data.productId||!!current.value&&openProductFor.value===current.value.id)
watch(()=>current.value?.id,()=>{openProductFor.value=''}, {flush:'sync'})
async function toggleCopyProduct(){
 if(!current.value){
  if(titleStudio.value)await create()
  else await startCopy({})
 }
 if(!current.value||!form.value||(!titleStudio.value&&form.value.kind!=='copywriting'))return
 if(copyProductOpen.value){
  openProductFor.value=''
  if(form.value.data.productId)selectLinkedProduct(undefined)
 }else{
  openProductFor.value=current.value.id
  await nextTick()
  copyProductPanel.value?.scrollIntoView({block:'nearest'})
 }
}
const copyCounts=[1,2,3].map(value=>({value,label:value+'条'}))
function chooseCopyCount(count:number){
 if(form.value?.kind==='copywriting')form.value.data.copyCount=count
 else if(!current.value)void startCopy({copyCount:count})
}
async function startCopy(settings:Record<string,unknown>){
 try{
  await prepareNoteInput()
  if(form.value?.kind==='copywriting')Object.assign(form.value.data,settings)
 }catch(e){report(e)}
}
async function prepareCopywriting(){
 if(titleStudio.value){
  if(!form.value?.data.hotTitleId)throw Error('请先选择一个热门标题')
 }
 if(copyProductOpen.value&&!form.value?.data.productId)throw Error('请选择产品档案或关闭关联我的商品')
 if(!titleStudio.value)validateNoteInput()
 if(!current.value||(!titleStudio.value&&current.value.kind!=='copywriting'))throw new Error('请先打开文案任务');if(dirty.value&&!await save())throw new Error('草稿未保存，请先处理版本冲突或输入错误');return current.value!}
async function prepareVideo(){if(!current.value||current.value.kind!=='live')throw new Error('请先打开Live任务');if(dirty.value&&!await save())throw new Error('视频设置未保存，请先处理版本冲突或输入错误');return current.value!}
async function prepareNoteInput(){
 if(current.value){if(dirty.value&&!await save())throw Error('草稿未保存，请处理版本冲突后重试');return}
 if(busy.value||loading.value)throw Error('正在读取任务，请稍后重试')
 const valid=identityScope()
 busy.value=true
 try{
  const record=await saveRecord('tasks',{name:props.title+'任务',kind:props.feature,data:{title:'',body:'',topics:[],requirements:'',assetIds:[],noteReferenceIds:[],imageMode:'inspire',...(['images','full-note'].includes(props.feature)?{imageOptions:{reshoot:'v1'}}:{}),imageCategory:'笔记配图',imageReferenceId:'',productFacts:'',referenceText:'',style:'通用表达',purpose:'介绍',length:'auto',imitationDegree:'moderate',recentPosts:'',imageRatio:'3:4',imageCount:['images','full-note'].includes(props.feature)?0:1,...(['images','full-note'].includes(props.feature)?{referenceStrategy:'per-image'}:{}),identityFeatures:[]}},auth.csrfToken)
  if(!valid())return
  if(cachePictures.value)firstSourceTask.value=record.id
  await hydrate(record);closed.value=false;cached.value=false;await load();await activate(record.id)
 }finally{busy.value=false}
}
async function resolveNote(value:ResolvedNoteLink&{taskId?:string}){
 if(!form.value||!current.value||value.taskId!==current.value.id||auth.user?.id!==owner)return
 const identityValid=identityScope(),id=current.value.id,valid=()=>identityValid()&&current.value?.id===id
 try{
  const next=withSourceNote(form.value,value.record.id,value.selectedIds)
  if(next.kind==='copywriting')next.data.copySource='link'
  next.data.noteShareText=value.noteShareText??''
  form.value=next
  const saved=await save();if(!valid())return;if(!saved)throw Error('原笔记已解析，但任务保存失败，请处理冲突后保存草稿');message.value=next.kind==='copywriting'?'':'原笔记已解析，所选图片已作为本任务私有参考图'}catch(e){if(valid())report(e)}
}
function selectNoteReferences(ids:string[]){if(!form.value)return;try{form.value=withNoteReferences(form.value,ids)}catch(e){report(e)}}
function selectDirectReferences(ids:string[]){if(!form.value||form.value.data.sourcePostId)return;try{form.value=withDirectReferences(form.value,ids)}catch(e){report(e)}}
function selectLinkedProduct(value:LinkedProductSelection|undefined){if(!form.value)return;try{form.value=withLinkedProduct(form.value,value)}catch(e){report(e)}}
async function changeSourceTab(value:'link'|'direct'){
 const writing=props.feature==='copywriting'
 if(taskLocked.value||!writing&&value==='direct'&&form.value?.data.sourcePostId)return
 try{
  if(value==='direct'&&(!writing||!current.value))await prepareNoteInput()
  if(writing&&form.value)form.value.data.copySource=value==='direct'?'paste':'link'
  sourceTab.value=value
 }catch(e){report(e)}
}
const missingCategory=computed(()=>{
 if(!orderedPictures.value||!form.value)return false
 const c=currentChoice(form.value)
 return !c.category||c.category==='通用商品'&&!c.item
})
function validateNoteInput(){if(props.linkFirst&&form.value){if(missingCategory.value)throw Error('请先选择商品类目');const problem=noteInputError(form.value);if(problem)throw Error(problem)}}
function changeChoice(choice:ProductChoice,settings?:ShotSettings){
 if(!form.value||taskLocked.value)return
 try{form.value=withChoice(form.value,choice,settings)}catch(e){report(e)}
}
function useNewReshoot(){
 if(!form.value||!['images','full-note'].includes(form.value.kind)||taskLocked.value)return
 const data=form.value.data
 data.imageOptions={...data.imageOptions,reshoot:'v1'}
 changeChoice(currentChoice(form.value))
}
function syncPictureSelection(){
 if(!orderedPictures.value||!form.value)return
 const next=withNoteReferences(form.value,selectedPictureIds.value)
 form.value=withChoice(next,currentChoice(next))
}
async function prepareTopics(){if(!current.value||current.value.kind!=='topics')throw Error('请先解析原笔记');validateNoteInput();if(dirty.value&&!await save())throw Error('草稿未保存，请先处理输入或版本冲突');return current.value!}
function applyCopywriting(run:CopywritingRun){if(!form.value||dirty.value||current.value?.id!==run.creation.taskId||!run.result)return;form.value.data={...form.value.data,title:run.result.title,body:run.result.body,topics:[...run.result.tags]};topicsInput.value=run.result.tags.join('，');message.value='生成结果已应用到当前草稿，请保存草稿；原输入和历史记录保持不变'}
async function findProducts(){if(productsLoading.value)return;productsLoading.value=true;try{products.value=(await listRecords('products',{q:productQuery.value,limit:50})).items}catch(e){report(e)}finally{productsLoading.value=false}}
function importProduct(){const product=products.value.find(p=>p.id===form.value?.data.productId);if(!product||!form.value)return;const facts=[product.name,...['category','material','spec','sellingPoints','scenes'].map(key=>product.data[key]??'')].filter(Boolean).join('\n');form.value.data.productFacts=facts;message.value=Array.from(facts).length>4000?'商品文字超过4000字符，请核对并精简后保存':'商品文字已导入，请在事实框核对后保存'}
watch(()=>form.value?.data.assetIds,ids=>{if(['images','full-note'].includes(form.value?.kind??'')&&form.value?.data.imageReferenceId&&!ids?.includes(form.value.data.imageReferenceId))form.value.data.imageReferenceId=''},{deep:true})
watch(()=>current.value?.kind,kind=>{if(kind==='copywriting'||kind==='full-note')void findProducts()})
onBeforeRouteLeave(async()=>{
 routeGuardTurn++
 if(!allowPlanNavigation())return false
 // A pending initial read must never replace a newer navigation. Keep mutation and dirty checks.
 if(loading.value&&!dirty.value&&(!busy.value||restoring)&&!uploading.value&&!generating.value&&!analysing.value&&!noteParsing.value&&!productBusy.value&&!styleBusy.value){
  leaving=true
  return true
 }
 if(taskLocked.value)return false
 return canSwitch()
})
const workspacePath=route.path,pendingRouteTasks=new Map<string,BusinessRecord>()
const sourceInput=ref<InstanceType<typeof NoteLinkInput>>()
const homeSource=props.linkFirst&&!route.query.task?takeHomeSource(owner,auth.identityEpoch,workspacePath):undefined
let routeTaskTurn=0
onBeforeRouteUpdate(async(to,from)=>{
 const guard=++routeGuardTurn,valid=()=>guard===routeGuardTurn&&route.fullPath===from.fullPath&&auth.user?.id===owner
 const id=typeof to.query.task==='string'?to.query.task:''
 if(syncingTaskQuery||to.path!==from.path||to.query.task===from.query.task&&to.query.notice===from.query.notice||!id)return
 if(taskLocked.value||!allowPlanNavigation()){error.value='当前操作尚未完成，请完成或保存后再查看其他任务';return false}
 try{
  const remote=await getRecord('tasks',id)
  if(!valid())return false
  if(remote.deletedAt||props.focused&&remote.kind!==props.feature)throw new Error('指定任务已关闭或不属于当前创作类型，请核对入口')
  if(taskLocked.value||!allowPlanNavigation())return false
  if(!await canSwitch())return false
  if(!valid())return false
  pendingRouteTasks.set(id,remote)
  return true
 }catch(e){report(e);return false}
})
// Apply only after Router confirms the query change. A cancelled guard must
// never hydrate a different task while the URL still points at the old task.
watch(()=>[route.query.task,route.query.notice],async()=>{
 const id=typeof route.query.task==='string'?route.query.task:''
 if(syncingTaskQuery||route.path!==workspacePath||!id||id===current.value?.id&&!closed.value)return
 const turn=++routeTaskTurn,valid=()=>turn===routeTaskTurn&&route.path===workspacePath&&route.query.task===id&&auth.user?.id===owner
 busy.value=true;error.value='';message.value=''
 try{
  const remote=pendingRouteTasks.get(id)??await getRecord('tasks',id);pendingRouteTasks.delete(id)
  if(!valid())return
  if(remote.deletedAt||props.focused&&remote.kind!==props.feature)throw new Error('指定任务已关闭或不属于当前创作类型，请核对入口')
  if(closed.value){closed.value=false;await load();if(!valid())return}
  await openWithSnapshot(remote,false,valid)
  if(valid()&&!items.value.some(item=>item.id===remote.id))items.value.push(remote)
 }catch(e){if(valid())report(e)}finally{if(turn===routeTaskTurn)busy.value=false}
},{flush:'post'})
onMounted(async()=>{
 try{
  const currentIdentity=identityScope()
  const valid=()=>currentIdentity()&&!leaving&&route.path===workspacePath
  const initial=typeof route.query.task==='string'?route.query.task:''
  const [,state]=await Promise.all([load(),initial||homeSource?undefined:api<{activeTaskId:string|null}>('/workspace')])
  if(!valid())return
  if(homeSource&&!route.query.task&&homeSource.epoch===auth.identityEpoch){
   loading.value=false
   await nextTick()
   if(!workspaceAlive||current.value||route.path!==workspacePath||owner!==auth.user?.id||homeSource.epoch!==auth.identityEpoch)return
   if(homeSource.direct)await changeSourceTab('direct')
   else await sourceInput.value?.startFromHome(homeSource.text,homeSource.hd,homeSource.price)
   return
  }
  const explicit=typeof route.query.task==='string'?route.query.task:''
  if(explicit!==initial)return
  let record=items.value.find(t=>t.id===(explicit||state?.activeTaskId))
  if(explicit&&!record){
   const requested=await getRecord('tasks',explicit)
   if(requested.deletedAt||props.focused&&requested.kind!==props.feature)throw new Error('指定任务已关闭或不属于当前创作类型，请核对入口')
   record=requested;items.value=[requested,...items.value.filter(t=>t.id!==requested.id)]
  }
  if(!explicit&&titleStudio.value&&record?.data.sourcePostId&&!record.data.hotTitleId)record=undefined
  if(!explicit&&!record)record=titleStudio.value?items.value.find(t=>!t.data.sourcePostId||t.data.hotTitleId):items.value[0]
  if(record&&valid()&&!current.value&&!taskLocked.value){
   restoring=true;busy.value=true
   try{
    const remote=await getRecord('tasks',record.id)
    if(!valid()||route.query.task!==undefined&&route.query.task!==remote.id)return
    if(remote.deletedAt||props.focused&&remote.kind!==props.feature)throw new Error('指定任务已关闭或不属于当前创作类型，请核对入口')
    await openWithSnapshot(remote,true,valid)
    if(valid()&&remote.kind==='images'&&typeof history!=='undefined'&&history.state?.quickMissing>0){
     message.value='部分图片尚未确认提交，请核对任务队列，避免重复生成。'
     history.replaceState({...history.state,quickMissing:0},'')
    }
   }finally{restoring=false;busy.value=false}
  }
 }catch(e){report(e)}finally{loading.value=false}
})
</script>
<template>
<section ref="workspaceRoot" class="data-page creation-workspace" :class="{'copy-studio':feature==='copywriting'||titleStudio,'title-studio':titleStudio&&!closed,'note-studio':linkFirst}">
 <CreationStudio :action-id="actionId" :materials-title="titleStudio?'热门标题库':linkFirst?'输入与解析':undefined" :panel-id="!closed&&current?'workspace-task-panel-'+current.id:undefined" :panel-labelledby="!closed&&current?'workspace-task-tab-'+current.id:undefined">
  <template #header>
   <div class="creation-title"><h1>{{title}}</h1><span class="creation-draft-state">{{current?(dirty?(conflict&&cached?'仅本页暂存':'未保存'):'草稿已保存'):'草稿'}}</span></div>
   <div class="creation-task-tools">
    <button v-if="focused&&feature==='full-note'" type="button" class="secondary-button studio-action" :disabled="taskLocked" @click="auth.allow('/app/products')&&router.push({path:'/app/products',query:form?.data.productId?{product:form.data.productId}:{view:'plans'}})">一周内容计划</button>
    <select v-if="!focused" v-model="createKind" aria-label="新任务类型" :disabled="taskLocked"><option v-for="[key,label] in kinds" :key="key" :value="key">{{label}}</option></select>
    <button type="button" class="secondary-button studio-action studio-new" :disabled="loading||taskLocked" @click="create"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 4v16M4 12h16"/></svg>新建任务</button>
    <button v-if="current&&!closed" type="button" class="secondary-button studio-action" :disabled="taskLocked" @click="save"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 3h12l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM7 3v6h9V3M7 21v-8h10v8"/></svg>{{busy?'正在保存…':'保存草稿'}}</button>
    <details v-if="closed" class="creation-task-menu"><summary>{{linkFirst?'已关闭任务':'任务记录'}} <span>{{items.length}}</span></summary><div class="creation-task-list">
     <button v-for="task in items" v-show="!closed" :key="task.id" type="button" class="task-tab" :class="{selected:current?.id===task.id}" :disabled="taskLocked" @click="open(task)">{{task.name}}</button>
     <button v-if="!closed&&nextOffset!==null" type="button" class="secondary-button" :disabled="taskLocked" @click="load(true)">加载更多任务</button><button type="button" class="text-button" :disabled="taskLocked" @click="showClosed">{{closed?'返回打开任务':'已关闭任务'}}</button>
    </div></details>
   </div>
  </template>
  <template v-if="!closed" #taskbar><WorkspaceTaskTabs ref="taskTabs" :items="items" :active-id="current?.id" :busy="loading||taskLocked" :dirty="dirty" :cached="cached" @select="open" @close="closeTask" @create="create" @history="showClosed"/></template>
  <template #notices>
   <p v-if="error" class="data-error" role="alert">{{error}}</p><p v-if="message&&!((feature==='copywriting'||titleStudio)&&['草稿已保存到当前账户','原笔记已解析，所选图片已作为本任务私有参考图','新任务已创建'].includes(message))" class="data-success" role="status">{{message}}</p>
   <div v-if="conflict" class="creation-conflict"><span>{{cached?'本页已暂存，可以切换或新建任务':'本地编辑待保存'}}</span><button type="button" class="primary" :disabled="taskLocked" @click="saveSeparateTask">另存为新任务</button><button type="button" class="secondary-button" :disabled="taskLocked" @click="reloadServer">加载服务器版本</button></div>
  </template>
  <template #materials>
   <template v-if="titleStudio&&!closed">
    <p v-if="form?.data.sourcePostId&&!form.data.hotTitleId" class="data-help">这是旧版话题任务。选择标题会新建任务，保留旧草稿。</p>
    <HotTitleLibrary :selected="form?.data.hotTitleId" :disabled="loading||taskLocked" @select="useTitle" :favorite-revision="favoriteRevision" @removed="item=>{if(item.id===form?.data.hotTitleId)clearTitle();favoriteRevision++}"/>
   </template>
   <template v-else-if="linkFirst&&!closed">
    <div v-if="['images','copywriting'].includes(feature)" class="note-source-tabs" role="group" aria-label="参考来源方式"><button type="button" :aria-pressed="sourceTab==='link'" :disabled="taskLocked||loading" @click="changeSourceTab('link')">粘贴笔记链接</button><button type="button" :aria-pressed="sourceTab==='direct'" :disabled="taskLocked||loading||feature!=='copywriting'&&!!form?.data.sourcePostId" @click="changeSourceTab('direct')">{{feature==='copywriting'?'直接粘贴文案':'直接导入参考图'}}</button></div>
    <KeepAlive :key="tabCacheKey" :max="cachePictures?4:1">
    <NoteLinkInput v-if="sourceTab==='link'||!['images','copywriting'].includes(feature)" ref="sourceInput"  :marked-ids="markedIds" @context="sourceContext=$event" :text-only="feature==='copywriting'" :compact="feature==='copywriting'" :original-share="form?.data.noteShareText" :key="sourceKey" :task-id="current?.id" :source-post-id="form?.data.sourcePostId" :selected-ids="form?.data.noteReferenceIds??[]" :max-selected="orderedPictures?10:form?.data.imageOptions?.productAssetId?4:5" :disabled="loading||busy||uploading||generating||productBusy" :prepare="prepareNoteInput" @resolved="resolveNote" @update:selected-ids="selectNoteReferences" @busy="noteParsing=$event" @error="report">
     <template v-if="feature==='images'" #linkAction>
      <TemplatePicker :disabled="taskLocked||loading" :prepare="prepareTemplate" :apply="applyTemplate"/>
     </template>
    </NoteLinkInput></KeepAlive>
    <div v-if="sourceTab==='direct'&&feature==='copywriting'&&form" class="creation-source-card">
     <div class="creation-card-heading"><h2>参考文案</h2><span>{{(form.data.referenceText??'').length}} / 6000</span></div>
     <textarea v-model="form.data.referenceText" :disabled="taskLocked" aria-label="参考文案" rows="14" maxlength="6000" placeholder="粘贴原文，可包含标题、正文和话题。保留换行和表情即可。"/>
     <p class="data-help">末尾的 #话题 会按原顺序保留，没有话题时由 AI 推荐。</p>
    </div>
    <div v-show="sourceTab==='direct'&&feature==='images'&&form" class="creation-source-card"><h2>原图 / 参考图</h2><KeepAlive :key="tabCacheKey" :max="4"><AssetPicker v-if="sourceTab==='direct'&&feature==='images'&&form" :key="panelKey" :marked-ids="markedIds" :template-ids="form.data.templateReferenceIds" :model-value="directIds" :max-count="10" studio :disabled="taskLocked" @update:model-value="selectDirectReferences" @busy="uploading=$event"/></KeepAlive><p class="data-help">本地上传或从私有素材库选择，最多10张；按选图顺序逐张重绘，商品图单独关联。</p></div>
   </template>
   <template v-else-if="current&&form&&!closed">

    <fieldset :disabled="taskLocked" class="creation-source-fields">
     <div v-if="form.kind!=='copywriting'" class="creation-source-card">
      <div class="creation-card-heading"><h2>原图 / 参考图</h2><span>{{form.kind==='images'&&form.data.imageMode!=='free'?'按模式选择':'选填'}}</span></div>
      <AssetPicker v-if="form.kind!=='topics'" v-model="form.data.assetIds" studio :disabled="taskLocked" @busy="uploading=$event"/><label v-if="form.kind==='images'&&form.data.imageMode!=='batch'&&(form.data.assetIds.length||form.data.imageMode!=='free')">本次参考图<select v-model="form.data.imageReferenceId" aria-label="本次参考图"><option value="">不使用参考图（仅自由创作）</option><option v-for="(id,index) in form.data.assetIds" :key="id" :value="id">参考图 {{Number(index)+1}}</option></select></label>
     </div>
     <div v-if="['copywriting','full-note'].includes(form.kind)" class="creation-source-card">
      <h2>商品资料</h2>
      <div class="creation-product-search"><input v-model="productQuery" aria-label="搜索个人商品" placeholder="搜索你的商品"><button type="button" class="text-button" :disabled="productsLoading" @click="findProducts">搜索</button></div>
      <label>关联商品<select v-model="form.data.productId" aria-label="关联商品"><option value="">不关联商品</option><option v-for="product in products" :key="product.id" :value="product.id">{{product.name}}</option></select></label>
      <button type="button" class="secondary-button" :disabled="!products.some(p=>p.id===form!.data.productId)" @click="importProduct">导入商品文字</button>
      <label>已确认商品事实<textarea v-model="form.data.productFacts" aria-label="已确认商品事实" rows="4" maxlength="4000" placeholder="商品材质、颜色、卖点等已确认事实"/></label>
     </div>
     <div v-if="form.kind==='images'" class="creation-source-card"><h2>商品资料</h2><label>图片类别<ProductCategoryFields v-model="form.data.imageCategory"/></label><label class="creation-label-only"><span class="sr-only">商品事实</span><textarea v-model="form.data.productFacts" aria-label="商品事实" rows="4" maxlength="4000" placeholder="填写已确认的商品材质、颜色、外观与卖点"/></label></div>
     <div v-if="['copywriting','full-note'].includes(form.kind)" class="creation-source-card"><h2>参考原文</h2><textarea v-model="form.data.referenceText" aria-label="参考原文" rows="6" maxlength="6000" placeholder="粘贴参考内容，借鉴结构和语气"/></div>
     <details v-if="['copywriting','full-note'].includes(form.kind)" class="creation-disclosure"><summary>近期文案 · 去重参考</summary><label>近期已发布文案<textarea v-model="form.data.recentPosts" aria-label="近期已发布文案" rows="4" placeholder="帮助避免重复标题和开头，最多6000码点"/></label><small>{{Array.from(String(form.data.recentPosts??'')).length}} / 6000</small></details>
    </fieldset>
    <details v-if="['images','full-note'].includes(current.kind)" class="creation-disclosure">
     <summary>识图与参考分析</summary>
     <ImageAnalysisRunner :task="current" :dirty="dirty" :locked="busy||uploading||generating||planning" @busy="analysing=$event" @apply="applyAnalysis"/>
     <p v-if="form.data.referenceAnalysisId&&!form.data.referencePlan?.length" class="data-help">已采用图片分析作为视觉参考。<button type="button" class="text-button" :disabled="taskLocked" @click="form.data.referenceAnalysisId=''">移除分析参考（保存草稿后生效）</button></p>
    </details>
    <details v-if="['images','full-note'].includes(current.kind)" class="creation-disclosure"><summary>多参考分工</summary><ReferencePlanEditor :task="current" :dirty="dirty" :locked="busy||uploading||generating||analysing" @busy="planning=$event" @guarded="planDraft=$event" @apply="applyReferencePlan"/></details>
    <details class="creation-disclosure"><summary>任务资料与手工草稿</summary>
     <fieldset :disabled="taskLocked">
      <label>任务名称<input v-model="form.name" aria-label="任务名称" maxlength="100" required></label>
      <div v-if="hasText" class="task-copy-fields"><label>标题<input v-model="form.data.title" aria-label="标题" placeholder="最多20个可见字符"></label><label>正文<textarea v-model="form.data.body" aria-label="正文" rows="8" maxlength="10000"/></label><label>话题<input :value="topicsInput" aria-label="话题" placeholder="逗号分隔" @input="topicsInput=($event.target as HTMLInputElement).value;form.data.topics=topicsInput.split(/[,，#]/).map(t=>t.trim()).filter(Boolean)"></label></div>
     </fieldset>
     <div class="data-actions"><button type="button" class="secondary-button" :disabled="taskLocked" @click="saveWork">{{['copywriting','images','full-note'].includes(form.kind)?'保存当前草稿为手工作品':'保存为作品'}}</button><button type="button" class="text-button" :disabled="taskLocked" @click="closeCurrent">关闭当前任务</button></div>
     <p class="data-help">草稿版本 {{current.version}}<span v-if="cached&&dirty"> · 本地已暂存，等待保存</span></p>
    </details>
   </template>
   <div v-else class="creation-source-card creation-source-placeholder"><h2>原图 / 参考图</h2><div class="creation-upload-empty"><span>从素材开始创作</span><button type="button" class="primary" :disabled="loading||closed||busy" @click="create">新建并添加素材</button></div></div>
  </template>
  <template #results>
   <div v-if="closed" class="closed-tasks"><h2>已关闭任务</h2><p v-if="!items.length">暂无已关闭任务</p><div v-for="task in items" :key="task.id" class="closed-task"><span>{{task.name}}</span><button type="button" class="secondary-button" :disabled="taskLocked" :aria-label="'恢复 '+task.name" @click="restore(task)">恢复</button></div><button v-if="nextOffset!==null" type="button" class="secondary-button" @click="load(true)">加载更多</button></div>
   <div v-else-if="titleStudio&&!form?.data.hotTitleId" class="title-intro">
    <CreationEmpty :text="loading?'正在读取创作任务…':'从左侧选择一个热门标题'"/>
    <p>选好参考标题后，按所选方向生成一批新标题。</p>
    <MobileShareButton :asset-ids="[]" disabled/>
   </div>
   <template v-else-if="current">
    <KeepAlive :key="tabCacheKey+'-article'" :max="cachePictures?4:1">
    <ImageBatchRunner :image-data="form?.data" :mode-target="modeTarget" v-model:advanced="advancedByTask[current.id]" :counts="quoteCounts" :link-first="linkFirst" v-if="current.kind==='full-note'" :key="panelKey" full-note :model-target="modelTarget" :action-target="'#'+actionId" :task="current" :dirty="dirty" :missing-category="missingCategory" :locked="busy||uploading||analysing||planning||planDraft||noteParsing||productBusy" mode="full-note" :purposes="['text',form?.data.imageReferenceId||form?.data.noteReferenceIds?.length?'image_edit':'image_generation']" :prepare="prepareFullNote" @busy="generating=$event;if($event)message=''"/>
    </KeepAlive>
    <KeepAlive :key="tabCacheKey+'-batch'" :max="cachePictures?4:1">
    <ImageBatchRunner :image-data="form?.data" :mode-target="modeTarget" v-model:advanced="advancedByTask[current.id]" :counts="quoteCounts" :link-first="linkFirst" v-if="current.kind==='images'&&isMulti" :key="panelKey" :model-target="modelTarget" :action-target="'#'+actionId" :task="current" :dirty="dirty" :missing-category="missingCategory" :locked="busy||uploading||analysing||planning||planDraft||noteParsing||productBusy" :mode="form?.data.imageMode" :purposes="batchPurposes" :prepare="prepareImageCreation" @busy="generating=$event;if($event)message=''"/>
    </KeepAlive>
    <KeepAlive :key="tabCacheKey+'-single'" :max="cachePictures?4:1">
    <ImageCreationRunner :image-data="form?.data" :key="panelKey" :mode-target="modeTarget" @advanced="advancedByTask[current.id]=$event" :link-first="linkFirst" v-if="current.kind==='images'&&!isMulti" :model-target="modelTarget" :action-target="'#'+actionId" :task="current" :dirty="dirty" :missing-category="missingCategory" :locked="busy||uploading||analysing||planning||planDraft||noteParsing||productBusy" :capability="form?.data.imageReferenceId?'image_edit':'image_generation'" :prepare="prepareImageCreation" @busy="generating=$event;if($event)message=''"/>
    </KeepAlive>
    <section v-if="titleStudio&&form?.data.hotTitle" class="selected-hot-title"><div class="reference-label"><small>参考标题</small><button type="button" :disabled="taskLocked" @click="clearTitle">取消选择 ×</button></div><h3>{{form.data.hotTitle}}</h3>
    </section>
    <TitleVariants v-if="titleStudio&&form?.data.hotTitleId" :key="current.id" :task-id="current.id" :source-id="form.data.hotTitleId" :reference="form.data.hotTitle" :count="form.data.variantCount||'5'" :model="titleModel" :action-target="'#'+actionId" :locked="taskLocked" :prepare="prepareCopywriting" :favorite-revision="favoriteRevision" @busy="generating=$event" @favorite="favoriteRevision++"/>
    <CopywritingRunner :count="form?.data.copyCount??1" :link-first="linkFirst" v-if="current.kind==='copywriting'" :model-target="modelTarget" :action-target="'#'+actionId" :task="current" :dirty="dirty" :locked="busy||uploading||analysing||planning||planDraft||noteParsing||productBusy||styleBusy" :prepare="prepareCopywriting" @busy="generating=$event;if($event)message=''" @apply="applyCopywriting"/>
    <VideoJobRunner v-if="current.kind==='live'&&auth.canOpen('/app/live')"  :task-loading="loading" :task="current" :draft="form?.data" :locked="busy||uploading||analysing||planning||planDraft||noteParsing||productBusy" :prepare="prepareVideo" @busy="generating=$event"/>
    <TopicRecommendationRunner v-if="current.kind==='topics'&&linkFirst&&!titleStudio" :model-target="modelTarget" :action-target="'#'+actionId" :task="current" :locked="busy||uploading||noteParsing||productBusy" :prepare="prepareTopics" @busy="generating=$event"/>
    <CreationEmpty v-if="current.kind==='topics'&&!linkFirst" text="整理你的话题与手工草稿"/>
   </template>
   <CreationEmpty v-else :text="loading?'正在读取创作任务…':'创作结果将在这里呈现'"/>
  </template>
  <template #mode><span>{{modeLabel}}</span></template>
  <template #settings>
    <template v-if="titleStudio&&!closed">
     <fieldset class="note-structured-settings variant-settings" :disabled="taskLocked||loading">
      <CreationChoices :model-value="titleData.variantDirection||'智能推荐'" label="裂变方向" :options="variantOptions" @update:model-value="titleData.variantDirection=$event"/>
      <CreationChoices :model-value="titleData.variantCount||'5'" label="生成数量" :options="['3','5','10'].map(value=>({value,label:value+' 条'}))" @update:model-value="titleData.variantCount=$event"/>
     </fieldset>
    </template>
    <template v-if="form?.kind==='copywriting'&&current&&!closed">
     <CopyDirection v-model="form.data.style" :disabled="taskLocked"/>
    </template>
    <template v-else-if="feature==='copywriting'&&!current&&!closed">
     <CopyDirection :disabled="loading||taskLocked" @update:model-value="startCopy({style:$event})"/>
    </template>
    <CreationChoices v-if="!closed&&(form?.kind==='copywriting'||!current&&feature==='copywriting')"
     label="生成条数" :disabled="loading||taskLocked" :options="copyCounts"
     :model-value="form?.data.copyCount??1" @update:model-value="chooseCopyCount(Number($event))"/>
    <CreationChoices v-if="!closed&&(form?.kind==='copywriting'||!current&&feature==='copywriting')"
     label="原文参考程度" :disabled="loading||taskLocked" :options="referenceLevels"
     :model-value="form?.data.imitationDegree==='style'?'follow':form?.data.imitationDegree||'moderate'"
     @update:model-value="chooseReferenceLevel(String($event))"/>
     <WritingStyleSamples v-if="form?.kind==='copywriting'&&current&&!closed" :key="current.id" v-model="form.data.writingSamples" v-model:mode="form.data.imitationMode" :task-id="current.id" :disabled="busy||uploading||generating||noteParsing||productBusy" @busy="styleBusy=$event"/>
     <WritingStyleSamples v-else-if="feature==='copywriting'&&!current&&!closed" task-id="new-copy" :disabled="loading||taskLocked" @update:mode="startCopy({imitationMode:$event})"/>
    <p v-if="!closed&&feature==='copywriting'" class="data-help">正文 250 字以内，标题和话题另计。</p>
    <section v-if="(feature==='copywriting'||titleStudio)&&!closed" ref="copyProductPanel" class="copy-product-settings">
     <WritingSwitch label="关联我的商品" :checked="copyProductOpen" :disabled="loading||taskLocked" @toggle="toggleCopyProduct"/>
     <NoteProductPicker v-if="copyProductOpen&&form&&current" :key="current.id" writing profile-only :title-only="titleStudio" :sku="form.data.productSku" :product-id="form.data.productId" :disabled="taskLocked" @select="selectLinkedProduct" @busy="productBusy=$event" @error="report"/>
    </section>
   <template v-if="linkFirst&&form&&current&&!closed">
    <div v-if="['images','full-note'].includes(form.kind)" :id="modeId"></div>
    <fieldset :disabled="taskLocked" class="note-structured-settings">
     <CreationChoices v-if="form.kind==='images'" v-model="form.data.imageMode" label="图片创作模式" :options="imageModes"/>
     <div v-if="orderedPictures" class="creation-choice-field"><label class="creation-count-readonly">生成图片数量<span class="count-follow">随选图同步</span><input type="number" aria-label="生成图片数量" :value="pictureQuantity" disabled readonly></label><p class="data-help">由左侧选图自动确定，一张原图生成一张。</p></div>
     <CreationChoices v-if="['images','full-note'].includes(form.kind)" v-model="form.data.imageRatio" label="图片比例" :options="ratios"/>
     <label v-if="form.kind==='images'&&(current.data.requirements||current.name.startsWith('同款 · '))">创作要求<textarea v-model="form.data.requirements" aria-label="创作要求" rows="4" maxlength="4000"/></label>

     <template v-if="form.kind==='full-note'">
      <CopyDirection v-model="form.data.style" :disabled="taskLocked"/>
      <CreationChoices v-model="form.data.imitationDegree" label="原文参考程度" :disabled="taskLocked" :options="referenceLevels"/>
      <span class="data-help">正文 250 字以内，标题和话题另计。</span>
     </template>

    </fieldset>
    <KeepAlive :key="tabCacheKey+'-product'" :max="cachePictures?4:1">
    <ProductCreationSettings v-if="orderedPictures" :key="current.id" :image-only="form.kind==='images'" :choice="currentChoice(form)" :ids="selectedPictureIds" :data="form.data" :context="sourceContext" :disabled="taskLocked" :inspiration="form.data.imageMode==='inspire'" @upgrade="useNewReshoot" @change="changeChoice" @select="selectLinkedProduct" @busy="productBusy=$event" @error="report"/>
    </KeepAlive>
    <NoteProductPicker v-if="form.kind!=='copywriting'&&!orderedPictures&&form.kind!=='topics'" :key="current.id" :sku="form.data.productSku" :product-id="form.data.productId" :asset-id="form.data.imageOptions?.productAssetId" :disabled="taskLocked" @select="selectLinkedProduct" @busy="productBusy=$event" @error="report"/>


   </template>
   <template v-else-if="current&&form&&!closed">
    <fieldset :disabled="taskLocked">
     <template v-if="form.kind==='images'">
      <label>图片创作模式<select v-model="form.data.imageMode" aria-label="图片创作模式"><option value="free">自由创作</option><option value="inspire">灵感创作</option><option value="scene-renew">原景出新</option><option value="fission">去同质化裂变</option><option value="batch">模板分组批量</option></select></label>


      <template v-if="['free','inspire','scene-renew'].includes(form.data.imageMode)"><CreationChoices :model-value="form.data.imageCount??1" @update:model-value="form.data.imageCount=$event" label="生成数量" :options="quantityChoices"/><label class="creation-number-label">自由创作图片数量<input v-model.number="form.data.imageCount" type="number" min="1" max="9" aria-label="自由创作图片数量"></label></template>
      <template v-if="form.data.imageMode==='fission'"><span class="data-help">每张按所选图片和要求单独处理</span><label>本轮图片数量<input v-model.number="form.data.imageCount" type="number" min="3" max="9" aria-label="本轮图片数量"></label></template>
      <label v-if="isMulti&&['fission','batch'].includes(form.data.imageMode)">商品身份特征<textarea :value="identityInput" aria-label="商品身份特征" rows="3" placeholder="每行一项，3–6个已确认特征" @input="setIdentities"/></label>
      <details v-if="form.data.imageMode==='batch'" class="creation-disclosure" open><summary>模板分组</summary><QuantityAllocation :groups="form.data.batchGroups??[]" @update:groups="form.data.batchGroups=$event"/><fieldset v-for="(group,index) in form.data.batchGroups" :key="index" class="batch-group"><legend>模板组 {{Number(index)+1}}</legend><label>组名称<input v-model="group.name" :aria-label="'模板'+(Number(index)+1)+'名称'" maxlength="100"></label><label>本组数量<input v-model.number="group.quantity" type="number" min="1" max="9" :aria-label="'模板'+(Number(index)+1)+'数量'"></label><label>本组参考图<select v-model="group.referenceId" :aria-label="'模板'+(Number(index)+1)+'参考图'"><option value="">无参考图</option><option v-for="(id,n) in form.data.assetIds" :key="id" :value="id">参考图 {{Number(n)+1}}</option></select></label><label>本组要求<textarea v-model="group.requirements" :aria-label="'模板'+(Number(index)+1)+'要求'" rows="2" maxlength="4000"/></label><button type="button" class="text-button" @click="form.data.batchGroups.splice(Number(index),1)">移除此组</button></fieldset><button type="button" class="secondary-button" :disabled="(form.data.batchGroups?.length??0)>=3" @click="form.data.batchGroups??=[];form.data.batchGroups.push({name:'模板'+(form.data.batchGroups.length+1),quantity:1,referenceId:'',requirements:''})">添加模板组</button><p class="data-help">最多3组，总计3–9张。</p></details>
     </template>
     <template v-if="form.kind==='full-note'">
      <label>图片类别<ProductCategoryFields v-model="form.data.imageCategory"/></label>
      <CreationChoices v-model="form.data.imageCount" label="配图数量" :options="fullNoteQuantities"/>
      <label class="creation-number-label">本轮图片数量<input v-model.number="form.data.imageCount" type="number" min="3" max="9" aria-label="本轮图片数量"></label>
      <label>商品身份特征<textarea :value="identityInput" aria-label="商品身份特征" rows="3" placeholder="每行一项，3–6个已确认特征" @input="setIdentities"/></label>
      <label>明确选择参考图<select v-model="form.data.imageReferenceId" aria-label="明确选择参考图"><option value="">无参考图，使用图片生成</option><option v-for="(id,n) in form.data.assetIds" :key="id" :value="id">参考图 {{Number(n)+1}}</option></select></label>
     </template>
     <template v-if="form.kind==='full-note'">
      <label>原文参考程度<select v-model="form.data.imitationDegree" aria-label="原文参考程度"><option value="follow">跟随参考结构</option><option value="moderate">适度改写</option><option value="style">仅借鉴风格</option></select></label>
      <CopyDirection v-model="form.data.style" :disabled="taskLocked"/>
      <label>内容目的<input v-model="form.data.purpose" aria-label="内容目的" maxlength="100" placeholder="介绍"></label>
      <span v-if="form.kind==='full-note'" class="data-help">正文 250 字以内，标题和话题另计。</span>
     </template>
     <ImageSettingsEditor v-if="['images','full-note'].includes(form.kind)" v-model="form.data.imageOptions" v-model:ratio="form.data.imageRatio" :asset-ids="form.data.assetIds" :mode="form.data.imageMode" studio/>
     <label>创作要求<textarea v-model="form.data.requirements" aria-label="创作要求" rows="4" maxlength="4000" placeholder="填写想要调整的内容"/></label><p class="creation-character-count">{{Array.from(String(form.data.requirements??'')).length}} / 4000</p>
     <details v-if="current&&advancedByTask[current.id]&&(isMulti||form.kind==='full-note')" class="creation-disclosure"><summary>规划选项</summary><label class="checkbox-label"><input v-model="form.data.planRetry" type="checkbox" aria-label="预留一次识别或规划重试">预留一次识别或规划重试</label><p class="data-help">每张图共用一次机会。返回格式无效时可手动重试，确认执行后按新请求计费。</p></details>
    </fieldset>
    <LiveSettingsEditor v-if="form.kind==='live'&&auth.canOpen('/app/live')"  :key="current.id" v-model="form.data" :disabled="taskLocked"/>
    <details v-if="['images','full-note','copywriting'].includes(current.kind)" class="creation-disclosure"><summary>优化创作要求</summary><PromptOptimizerRunner :task="current" :dirty="dirty" :locked="busy||uploading||generating||analysing||planning||planDraft" :prepare="current.kind==='images'?prepareImageCreation:current.kind==='full-note'?prepareFullNote:prepareCopywriting" @busy="generating=$event" @apply="applyOptimization"/></details>
   </template>
   <p v-else class="data-help">{{titleStudio?"选中标题后可预览生成结果。":feature==='copywriting'?"解析笔记链接、直接粘贴文案或关联商品即可开始。":linkFirst?"先在左侧解析笔记，再选择本次创作参数。":"新建或打开一份任务后，在这里分别调整创作参数。"}}</p>
   <div v-if="linkFirst" :id="modelId" class="note-models">
    <HotTitleModel v-if="titleStudio&&!closed" v-model="titleModel" :task-id="current?.id" :disabled="loading||taskLocked"/>
   </div>
  </template>
  <template #footer><button v-if="titleStudio&&!closed&&!form?.data.hotTitleId" disabled class="primary">请先选择标题</button><button v-if="!linkFirst&&!current&&!closed" type="button" class="primary" :disabled="loading||busy" @click="create">开始新的创作</button><p class="creation-cost-note">使用个人 API，生成费用以供应商账单为准。</p></template>
 </CreationStudio>
</section>
</template>

<style>
.copy-studio .copy-source{margin-top:14px}

.title-studio .creation-materials{display:flex;flex-direction:column;min-height:0}
.title-studio .creation-materials>.creation-region-heading{display:none}
.title-intro{display:flex;flex:1;flex-direction:column;justify-content:center;gap:14px;text-align:center;font-size:13px;line-height:1.7;color:var(--lg-muted)}
.title-intro p{margin:0 auto;max-width:245px}
.title-studio .title-intro .creation-result-empty p{display:none}
.title-studio .title-intro button,.title-studio .variants > button.mobile-share:disabled{margin-top:auto;padding:11px;background:var(--lg-field);color:var(--lg-accent);border:0;border-radius:8px;width:100%}
.title-studio .title-intro .creation-result-empty{flex:0;margin-top:auto}
.title-studio .reference-label{display:flex;align-items:center;justify-content:space-between;gap:8px}
.title-studio .reference-label button{border:0;background:transparent;font-size:12px;color:var(--lg-accent);cursor:pointer;padding:4px}
.title-studio .variant-settings{display:grid;gap:10px;margin-bottom:10px;container-type:inline-size}
.title-studio .variant-settings .creation-choice-field,.title-studio .variant-settings label{margin:0}
.title-studio .variant-settings .creation-choice-field:first-child .creation-choices{grid-auto-flow:row;grid-template-columns:repeat(4,minmax(0,1fr))}
.title-studio .variant-settings .creation-choices button{white-space:normal;line-height:1.3}
@container(max-width:225px){.title-studio .variant-settings .creation-choice-field:first-child .creation-choices{grid-template-columns:repeat(2,minmax(0,1fr))}}
.title-studio .selected-hot-title{border-radius:10px;padding:12px 15px;background:var(--lg-field);margin:0 0 16px;color:var(--lg-accent);overflow-wrap:anywhere}
.title-studio .selected-hot-title h3{margin:5px 0 0;font-size:15px;line-height:1.55;color:var(--lg-text)}
.title-studio .creation-results .creation-result-empty{min-height:200px}
.title-studio .creation-results .creation-result-empty h2{font-size:17px}
.title-studio .creation-submit>.primary{width:100%;height:44px}
@media(min-width:1181px){
 .title-studio .creation-grid{grid-template-columns:minmax(0,1fr) repeat(2,clamp(280px,28%,340px))}
 .title-studio .creation-materials{padding:18px;overflow:hidden}
 .title-studio .creation-results{padding:18px 16px}
}
@media(min-width:980px) and (max-width:1180px){
 .title-studio .creation-grid{grid-template-columns:minmax(0,1fr) repeat(2,clamp(260px,30%,310px));align-items:stretch}
 .title-studio .creation-settings{grid-column:auto;border-left:1px solid var(--lg-line);border-top:none}
 .title-studio .creation-settings-scroll{columns:auto}
 .title-studio .creation-materials,.title-studio .creation-results{padding:16px 12px}
}
.copy-product-settings{margin:15px 0 20px;break-inside:avoid}
.creation-settings-scroll .copy-product-settings .note-product-picker{margin:10px 0 0}
</style>
