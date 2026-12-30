<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import RollingProgress from './RollingProgress.vue'
import DeliveryBadge from './DeliveryBadge.vue'
import GenerationWash from './GenerationWash.vue'
import type {WashChoice} from '../../shared/photo-wash'
const wash=ref<WashChoice>()
import {confirmAction} from '../services/decision'
import {queuedEdit} from '../services/studio-jobs'
import CreationModelSelect from './CreationModelSelect.vue'
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {onBeforeRouteLeave,onBeforeRouteUpdate,useRouter,type RouteLocationNormalized} from 'vue-router'
import {useNoteImages,type ImageAck} from '../composables/useNoteImages'
import {moveNoteImage,selectedImageSlot,arrangeNoteImages,sameNoteImages} from '../../shared/note-images'
import ImageReplacementPicker from './ImageReplacementPicker.vue'
import NoteReference from './NoteReference.vue'
import NotePreview from './NotePreview.vue'
import {validateNoteSelection,replaceNoteSelection,selectionFromTextarea,textareaNoteValue,type NoteSelection} from '../../shared/note-selection'
import {captureNoteDocument,documentFingerprint,renderNoteText,noteFilename,type NoteDocument} from '../../shared/note-document'
import {prepareNoteHtml,downloadNoteFile} from '../services/note-export'
import {api,ApiError} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {providerStatus,type ProviderStatus} from '../services/providers'
import {editEndpoint,editWork as fetchEditWork,getEdit as fetchEdit,editHistory as fetchHistory,type EditableWorkKind,type NoteEdit,type EditSummary,type TextTarget,type EditTarget} from '../services/full-note-edits'
import {imageUrl,type BusinessRecord} from '../services/business'
import {cacheDraft,readDraft,removeDraft,beginDraftMutation,protectDraftUnload,type CachedDraft} from '../services/draft-cache'
import {creationStatus} from '../services/copywriting'
import {workComposition,type LiveVariant} from '../../shared/note-delivery'
import DownloadLinks from './DownloadLinks.vue'
const router=useRouter(),pendingNavigation=ref(''),navigationChecking=ref(false)
let allowNavigation=false,cacheSequence=0
const props=withDefaults(defineProps<{workId:string;locked:boolean;kind?:EditableWorkKind;imageLayout?:boolean}>(),{kind:'note'}),auth=useAuthStore(),owner=auth.user!.id
const editWork=(id:string,signal?:AbortSignal)=>fetchEditWork(id,signal,props.kind),getEdit=(id:string,signal?:AbortSignal)=>fetchEdit(id,signal,props.kind),editHistory=(id:string,offset=0,signal?:AbortSignal)=>fetchHistory(id,offset,signal,props.kind)
function workApi<T>(path:string,options?:Parameters<typeof api>[1]){return api<T>(path.replace('/full-note-edits',editEndpoint(props.kind)),options)}
const recoveryError=ref(''),recoveryKind=ref<'read'|'images'>('read')
let recoveryLocal:CachedDraft|undefined
const pictures=useNoteImages(),imageIds=pictures.ids,overrides=ref<string[]>([])
const imagesDirty=computed(()=>pictures.dirty.value||overrides.value.length>0)
const variants=computed(()=>(work.value?.data.liveVariants as LiveVariant[]??[]).filter(v=>imageIds.value.includes(v.imageId)).map(v=>({...v,active:overrides.value.includes(v.imageId)?!v.active:v.active})))
const versionOf=(id:string)=>variants.value.find(v=>v.imageId===id)
function toggleVersion(id:string){
 if(imageControlsLocked.value)return
 overrides.value=overrides.value.includes(id)?overrides.value.filter(i=>i!==id):[...overrides.value,id]
 imageSequence++
}
const delivery=computed(()=>{
 const data=work.value?.data
 if(!data?.composed)return
 const copy=props.kind==='image'?undefined:{title:buffers.value.title,body:buffers.value.body,tags:buffers.value.topics.split(/[,，#\n]/).map(v=>v.trim()).filter(Boolean)}
 return workComposition({...data,liveVariants:variants.value},imageIds.value,copy)
})
let imageSequence=0
const selectedText=ref<{body:string;range:NoteSelection}>()
function captureSelection(event:Event){const input=event.currentTarget as HTMLTextAreaElement;try{if(input.value!==textareaNoteValue(buffers.value.body))throw new Error();selectedText.value={body:buffers.value.body,range:selectionFromTextarea(buffers.value.body,input.selectionStart,input.selectionEnd)}}catch{selectedText.value=undefined}}
const fields:TextTarget[]=props.kind==='image'?[]:['title','body','topics'],labels={title:'标题',body:'正文',topics:'话题'}
const work=ref<BusinessRecord>(),settings=ref<ProviderStatus>(),buffers=ref({title:'',body:'',topics:''}),bases=ref({title:'',body:'',topics:''}),baseRevisions=ref({title:1,body:1,topics:1}),touched=ref({title:false,body:false,topics:false}),workBusy=ref(false),slot=ref(0),instructions=ref(''),job=ref<NoteEdit>(),history=ref<EditSummary[]>([]),nextOffset=ref<number|null>(null),busy=ref(false),loading=ref(false),ready=ref(false),saving=ref(''),cached=ref(false),error=ref(''),message=ref(''),pendingKey=ref(''),missingCreate=ref(false),unconfirmed=ref(false),loaded=ref(new Set<string>()),broken=ref(new Set<string>()),clock=ref(Date.now()),previewAttempt=ref(0)
let alive=true,epoch=0,controller:AbortController|undefined,hydrating=false,cacheChain:Promise<unknown>=Promise.resolve()
const cacheId=(id:string)=>'note-work-'+id,storageId=(id:string)=>'linggan-note-edit-pending:'+owner+':'+id
const dirty=(field:TextTarget)=>touched.value[field]||buffers.value[field]!==bases.value[field]
const inputSequence={title:0,body:0,topics:0}
function touch(field:TextTarget){touched.value[field]=true;inputSequence[field]++}
const hasTextDirty=computed(()=>fields.some(dirty)),hasDirty=computed(()=>hasTextDirty.value||imagesDirty.value),ticker=setInterval(()=>clock.value=Date.now(),1000)
const parseTopics=(value:string)=>value.split(/[,，#\n]/).map(s=>s.trim()).filter(Boolean)
const format=(record:BusinessRecord,field:TextTarget)=>field==='topics'?(record.data.topics??[]).join('，'):record.data[field]??''
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'操作未确认，请查询原记录'}
type FieldAck={field:TextTarget;buffer:string;expectedRevision:number}
function merge(record:BusinessRecord,ack?:FieldAck|FieldAck[],imageAck?:ImageAck){
 const acks=ack?(Array.isArray(ack)?ack:[ack]):[]
 if(work.value?.id===record.id&&record.version<work.value.version)return false
 let confirmed=true
 for(const field of fields){
  const text=format(record,field),revision=record.targetRevisions?.[field]??1
  const receipt=acks.find(a=>a.field===field)
  if(receipt){
   if(revision!==receipt.expectedRevision+1){touched.value[field]=true;confirmed=false;continue}
   const keep=buffers.value[field]!==receipt.buffer
   if(!keep)buffers.value[field]=text
   touched.value[field]=keep;bases.value[field]=text;baseRevisions.value[field]=revision
  }else if(!work.value||work.value.id!==record.id||!dirty(field)){buffers.value[field]=text;bases.value[field]=text;baseRevisions.value[field]=revision;touched.value[field]=false}
 }
 if(!work.value||work.value.id!==record.id||imageAck)overrides.value=[]
 if(overrides.value.length&&pictures.revision.value!==(record.targetRevisions?.imageList??1))pictures.reviewRequired.value=true
 else if(!pictures.sync(record.data.assetIds??[],record.targetRevisions?.imageList??1,!work.value||work.value.id!==record.id,imageAck))confirmed=false
 work.value=record;return confirmed
}
function remember(id:string,key:string){try{if(key)sessionStorage.setItem(storageId(id),key);else sessionStorage.removeItem(storageId(id))}catch{}}
function readPending(id:string){try{const value=sessionStorage.getItem(storageId(id));pendingKey.value=value&&/^[A-Za-z0-9_-]{16,100}$/.test(value)?value:''}catch{pendingKey.value=''}}
function draftSnapshot(){return JSON.parse(JSON.stringify({values:buffers.value,bases:bases.value,revisions:baseRevisions.value,touched:touched.value,images:pictures.snapshot()}))}
watch([buffers,bases,baseRevisions,touched,imageIds,pictures.baseIds,pictures.revision],()=>{
 if(hydrating||recoveryError.value||!work.value)return;cached.value=false;const sequence=++cacheSequence,id=work.value.id,version=work.value.version,shouldSave=hasDirty.value,revision=beginDraftMutation(owner,cacheId(id)),snapshot=draftSnapshot()
 cacheChain=cacheChain.catch(()=>{}).then(()=>shouldSave?cacheDraft({userId:owner,taskId:cacheId(id),version,input:{name:'局部编辑暂存',kind:'note',data:snapshot},changedAt:Date.now(),revision}):removeDraft(owner,cacheId(id))).then(()=>{if(sequence===cacheSequence&&work.value?.id===id&&JSON.stringify(buffers.value)===JSON.stringify(snapshot.values)&&JSON.stringify(pictures.snapshot())===JSON.stringify(snapshot.images))cached.value=shouldSave}).catch(()=>{if(sequence===cacheSequence){cached.value=false;error.value='整篇编辑本地暂存失败，请保存文字和图片调整后再刷新'}})
},{deep:true})
async function load(append=false){
 if(busy.value||loading.value||saving.value||workBusy.value||recoveryError.value)return
 const turn=++epoch,id=props.workId;controller?.abort();const active=new AbortController();controller=active;loading.value=true;error.value=''
 try{const [record,status,list]=await Promise.all([editWork(id,active.signal),providerStatus(active.signal,undefined,'editor:'+props.workId),editHistory(id,append?nextOffset.value??0:0,active.signal)]);if(!alive||turn!==epoch)return;merge(record);settings.value=status;history.value=append?[...history.value,...list.items]:list.items;nextOffset.value=list.nextOffset;if(!append){const selected=job.value?.id??list.items[0]?.id;if(selected){const detail=await getEdit(selected,active.signal);if(alive&&turn===epoch&&detail.workId===id){job.value=detail;unconfirmed.value=false}}}}
 catch(e){if(turn===epoch)report(e)}finally{if(turn===epoch)loading.value=false}
}
async function openScope(){
 const turn=++epoch,id=props.workId;instructions.value='';slot.value=0;selectedText.value=undefined;cacheSequence++;pendingNavigation.value='';stopExport();closePreview();controller?.abort();job.value=undefined;work.value=undefined;pictures.reset();history.value=[];nextOffset.value=null;error.value='';message.value='';recoveryError.value='';recoveryKind.value='read';recoveryLocal=undefined;loaded.value=new Set();broken.value=new Set();unconfirmed.value=false;missingCreate.value=false;readPending(id);ready.value=false;cached.value=false;hydrating=true;touched.value={title:false,body:false,topics:false};workBusy.value=false;loading.value=true
 try{
  await cacheChain;const record=await editWork(id);if(!alive||turn!==epoch)return;merge(record)
  let local:CachedDraft|undefined
  try{
   local=await readDraft(owner,cacheId(id));if(!alive||turn!==epoch)return
   if(local){const data=local.input?.data
    if(!data||typeof data!=='object'||Array.isArray(data)||fields.some(field=>typeof data.values?.[field]!=='string'||typeof data.bases?.[field]!=='string'||!Number.isSafeInteger(data.revisions?.[field])||data.revisions[field]<1))throw new Error('本地草稿格式不正确')
    for(const field of fields)if(data.touched?.[field]===true||data.values[field]!==data.bases[field]){buffers.value[field]=data.values[field];bases.value[field]=data.bases[field];baseRevisions.value[field]=data.revisions[field];touched.value[field]=true}
    if(Object.hasOwn(data,'images'))try{pictures.restore(data.images)}catch{recoveryKind.value='images';recoveryLocal=local;recoveryError.value='本地图片草稿恢复失败，已暂停编辑以保护原缓存；文字草稿已读出，请重试或明确放弃损坏的图片调整'}
   }
  }catch{if(alive&&turn===epoch){recoveryKind.value='read';recoveryLocal=undefined;recoveryError.value='本地草稿恢复失败，已暂停编辑以保护未读取内容；请重试恢复，或明确放弃无法读取的本地图文草稿'}}
  slot.value=0;cached.value=!!local&&hasDirty.value&&!recoveryError.value;await nextTick()
 }catch(e){if(turn===epoch)report(e)}finally{if(turn===epoch){hydrating=false;loading.value=false;ready.value=!!work.value&&!recoveryError.value}}
 if(alive&&turn===epoch&&!recoveryError.value)void load()
}
async function discardRecovery(){
 if(loading.value||workBusy.value||!recoveryError.value)return
 const turn=epoch,id=props.workId;workBusy.value=true
 try{
  await cacheChain;if(!alive||turn!==epoch)return
  if(recoveryKind.value==='images'&&recoveryLocal&&work.value){
   pictures.adopt(work.value.data.assetIds??[],work.value.targetRevisions?.imageList??1)
   const repair=hasDirty.value?cacheDraft({...recoveryLocal,version:work.value.version,input:{name:'整篇编辑暂存',kind:'note',data:draftSnapshot()},changedAt:Date.now()}):removeDraft(owner,cacheId(id));cacheChain=repair.catch(()=>{});await repair
   if(!alive||turn!==epoch)return;recoveryError.value='';recoveryLocal=undefined;cached.value=hasDirty.value;ready.value=true;message.value='已放弃损坏的图片调整，文字草稿已保留'
  }else{const discard=removeDraft(owner,cacheId(id));cacheChain=discard.catch(()=>{});await discard;if(!alive||turn!==epoch)return;beginDraftMutation(owner,cacheId(id));recoveryError.value='';workBusy.value=false;await openScope();return}
 }catch{if(turn===epoch){recoveryError.value='本地草稿恢复失败，暂时无法完成明确放弃操作；原缓存仍保留，请恢复浏览器存储后重试';ready.value=false}}finally{if(turn===epoch)workBusy.value=false}
 if(alive&&turn===epoch&&!recoveryError.value)void load()
}

async function saveField(field:TextTarget){
 if(!work.value||saving.value||loading.value||workBusy.value||props.locked)return false;if(!dirty(field))return true
 const id=work.value.id,turn=epoch,buffer=buffers.value[field],expectedRevision=baseRevisions.value[field];saving.value=field;error.value=''
 try{const result=await workApi<BusinessRecord>('/full-note-edits/works/'+id+'/target',{method:'PATCH',csrf:auth.csrfToken,body:{target:field,expectedRevision,value:field==='topics'?parseTopics(buffer):buffer}});if(alive&&turn===epoch&&work.value?.id===id){const confirmed=merge(result,{field,buffer,expectedRevision});if(!confirmed){error.value='原目标修订已变化，本地输入保留；请加载已保存内容核对';return false}message.value='仅保存了'+labels[field]+'，其他未保存输入保持不变'}return true}catch(e){if(turn===epoch)report(e);return false}finally{if(turn===epoch)saving.value=''}
}
async function saveAll(){
 if(!work.value||saving.value||loading.value||workBusy.value||props.locked||!hasTextDirty.value)return
 const id=work.value.id,turn=epoch,acks=fields.filter(dirty).map(field=>({field,buffer:buffers.value[field],expectedRevision:baseRevisions.value[field]})),patch=Object.fromEntries(acks.map(a=>[a.field,{value:a.field==='topics'?parseTopics(a.buffer):a.buffer,expectedRevision:a.expectedRevision}]))
 saving.value='all';error.value='';message.value=''
 try{const result=await workApi<BusinessRecord>('/full-note-edits/works/'+id+'/content',{method:'PATCH',csrf:auth.csrfToken,body:{fields:patch}});if(alive&&turn===epoch&&work.value?.id===id){if(!merge(result,acks))error.value='原目标修订已变化，本地输入保留；请加载已保存内容核对';else message.value='已保存提交的文字；保存期间的新输入保持不变'}}catch(e){if(turn===epoch)report(e)}finally{if(turn===epoch)saving.value=''}
}
const preview=ref<NoteDocument>(),previewDialog=ref<HTMLDialogElement>(),exporting=ref(false),exportProgress=ref('')
let exportController:AbortController|undefined,exportSnapshot:NoteDocument|undefined
const imagesReady=computed(()=>!!work.value&&imageIds.value.every((id:string)=>loaded.value.has(imageKey(id))&&!broken.value.has(imageKey(id))))
function currentDocument(){if(!work.value||!ready.value)throw new Error('请先读取当前作品');return captureNoteDocument({...work.value,data:{...work.value.data,assetIds:imageIds.value}},buffers.value)}
async function showPreview(){try{preview.value=currentDocument();await nextTick();previewDialog.value?.showModal()}catch(e){report(e)}}
function closePreview(){previewDialog.value?.close();preview.value=undefined}
function stopExport(message='导出已取消'){if(exportController){exportController.abort(new Error(message));error.value=message}}
function matchesCurrent(note:NoteDocument){try{return documentFingerprint(note)===documentFingerprint(currentDocument())}catch{return false}}
async function exportHtml(note?:NoteDocument){
 if(exporting.value)return
 let snapshot:NoteDocument;try{snapshot=note??currentDocument();if(!matchesCurrent(snapshot))throw new Error('编辑已变化，请返回编辑后重新预览');if(!imagesReady.value)throw new Error('当前图片尚未全部加载，请核对后重试')}catch(e){report(e);return}
 const scopeId=props.workId,active=new AbortController();exportController=active;exportSnapshot=snapshot;exporting.value=true;error.value='';message.value=''
 try{const html=await prepareNoteHtml(snapshot,fetch,active.signal,(done,total)=>exportProgress.value=`正在读取图片 ${done}/${total}`);if(!alive||scopeId!==props.workId||exportController!==active||active.signal.aborted)return;if(!matchesCurrent(snapshot))throw new Error('编辑已变化，请重新导出');downloadNoteFile(html,noteFilename(snapshot,'html'),'text/html;charset=utf-8');message.value='已导出当前整篇 HTML，图片内嵌，可离线打开'}catch(e){if(alive&&scopeId===props.workId&&exportController===active)report(e)}finally{if(exportController===active){exportController=undefined;exportSnapshot=undefined;exporting.value=false;exportProgress.value=''}}
}
function exportText(){try{const snapshot=currentDocument();downloadNoteFile(renderNoteText(snapshot),noteFilename(snapshot,'txt'),'text/plain;charset=utf-8');message.value='已导出当前文案 TXT'}catch(e){report(e)}}
watch(()=>[buffers.value.title,buffers.value.body,buffers.value.topics,imageIds.value],()=>{if(exportController&&exportSnapshot&&!matchesCurrent(exportSnapshot))stopExport('编辑已变化，已停止本次导出，请重新导出')},{deep:true,flush:'sync'})
async function guardNavigation(to:RouteLocationNormalized){
 if(auth.user?.id!==owner||to.path==='/login'||to.path==='/admin/login'||recoveryError.value)return true
 navigationChecking.value=true
 await nextTick();await cacheChain
 if(!allowNavigation&&hasDirty.value&&!cached.value){pendingNavigation.value=to.fullPath;error.value='本地暂存失败，未保存编辑不能安全离开；请先保存文字和图片调整，或明确放弃后离开';navigationChecking.value=false;return false}
 return true
}
async function discardAndLeave(){const path=pendingNavigation.value;if(!path)return;allowNavigation=true;try{beginDraftMutation(owner,cacheId(props.workId));await removeDraft(owner,cacheId(props.workId)).catch(()=>{});await router.push(path)}catch(e){report(e)}finally{allowNavigation=false}}
const removeAfterNavigation=router.afterEach(()=>navigationChecking.value=false),removeNavigationError=router.onError(()=>navigationChecking.value=false)
onBeforeRouteLeave(guardNavigation)
onBeforeRouteUpdate(guardNavigation)
const imageControlsLocked=computed(()=>props.locked||loading.value||workBusy.value||saving.value==='images'||navigationChecking.value)
const imageConflict=computed(()=>imagesDirty.value&&pictures.revision.value!==(work.value?.targetRevisions?.imageList??1))
const imageAligned=computed(()=>!!work.value&&!recoveryError.value&&!imagesDirty.value&&pictures.revision.value===(work.value.targetRevisions?.imageList??1)&&sameNoteImages(imageIds.value,work.value.data.assetIds??[]))
const imageStrip=ref<HTMLElement>()
if(props.imageLayout) watch(slot, index=>{
 const strip=imageStrip.value
 const target=strip?.children[index]
 if(strip && target) strip.scrollTop+=target.getBoundingClientRect().top-strip.getBoundingClientRect().top
},{flush:'post'})
const selectedImageId=computed(()=>imageIds.value[slot.value]??'')
function changeImages(next:string[]){if(imageControlsLocked.value||!ready.value)return;try{imageIds.value=arrangeNoteImages(imageIds.value,next);imageSequence++;message.value=imagesDirty.value?'图片调整尚未保存；预览与导出已使用当前列表':'已恢复已保存图片顺序，没有未保存图片调整'}catch(e){report(e)}}
function moveImage(index:number,direction:number){if(imageControlsLocked.value)return;try{changeImages(moveNoteImage(imageIds.value,index,direction))}catch(e){report(e)}}
function setCover(index:number){if(index>0)changeImages([imageIds.value[index],...imageIds.value.filter((_,i)=>i!==index)])}
function removeImage(index:number){if(imageControlsLocked.value)return;changeImages(imageIds.value.filter((_,i)=>i!==index))}
async function saveImages(){
 if(!work.value||saving.value||loading.value||workBusy.value||props.locked||!imagesDirty.value)return
 const id=work.value.id,turn=epoch,submitted=[...imageIds.value],revision=pictures.revision.value;saving.value='images';error.value='';message.value=''
 try{const record=await workApi<BusinessRecord>('/full-note-edits/works/'+id+'/images',{method:'PATCH',csrf:auth.csrfToken,body:{assetIds:submitted,expectedRevision:revision,liveImageIds:overrides.value.length?variants.value.filter(v=>v.active).map(v=>v.imageId):undefined}});if(alive&&turn===epoch&&work.value?.id===id){if(!merge(record,undefined,{ids:submitted,revision}))error.value='图片修订已变化，本地调整保留，请刷新作品核对';else message.value='已保存图片调整，标题、正文和话题编辑保持不变'}}catch(e){if(turn===epoch){report(e);if(!(e instanceof ApiError)||e.status>=500)error.value+='。保存结果未确认，本地图片调整保留，请刷新作品核对，不会自动重试'}}finally{if(turn===epoch)saving.value=''}
}
async function discardImages(){
 if(!work.value||saving.value||loading.value||workBusy.value)return
 const id=work.value.id,turn=epoch,sequence=imageSequence;workBusy.value=true;error.value=''
 try{const record=await editWork(id);if(alive&&turn===epoch&&work.value?.id===id&&record.version>=work.value.version){if(sequence===imageSequence){overrides.value=[];pictures.adopt(record.data.assetIds??[],record.targetRevisions?.imageList??1)}merge(record);message.value='已采用已保存图片，其他文字输入保留'}}catch(e){if(turn===epoch)report(e)}finally{if(turn===epoch)workBusy.value=false}
}
watch(imageIds,(next,previous)=>slot.value=selectedImageSlot(previous,next,slot.value),{flush:'sync'})
const pin=(target:EditTarget)=>settings.value?.mappings.find(m=>m.purpose===(target==='image'?'image_edit':'text')&&m.usable)
function imageKey(assetId:string){return props.workId+':'+assetId+':'+previewAttempt.value}
const candidateKey=computed(()=>job.value?.id+':'+job.value?.run?.result?.assetId+':'+previewAttempt.value)
const targetChanged=computed(()=>{const e=job.value;if(!e||!work.value)return true;return e.target==='image'?!imageAligned.value||!work.value.data.assetIds[e.slot!]||(work.value.targetRevisions?.images[e.slot!]??1)!==e.targetRevision:baseRevisions.value[e.target]!==e.targetRevision||dirty(e.target)})
const candidateAvailable=computed(()=>!!job.value?.run?.asset?.available&&job.value.run.asset.expiresAt>clock.value&&!broken.value.has(candidateKey.value))
const visibleCandidate=computed(()=>{const e=job.value,result=e?.run?.result;if(!e||e.run?.status!=='succeeded'||!result)return false;return e.target==='image'?typeof result.assetId==='string':e.target==='topics'?Array.isArray(result.value)&&result.value.every((v:unknown)=>typeof v==='string'):typeof result.value==='string'&&!!result.value.trim()})
const selectionCandidateError=computed(()=>{const e=job.value;if(!e?.input?.selection||!visibleCandidate.value||!work.value||typeof e.run?.result?.value!=='string')return '';try{replaceNoteSelection(buffers.value.body,e.input.selection,e.run.result.value);return ''}catch(error){return error instanceof Error?error.message:'选区候选不可应用'}})
const selectionContext=computed(()=>{const e=job.value,w=work.value;if(!e?.input?.selection||!w||(w.targetRevisions?.body??1)!==e.targetRevision)return;try{const body=w.data.body??'',range=validateNoteSelection(body,e.input.selection),prefix=textareaNoteValue(body.slice(0,range.start)).split('\n');return {before:Array.from(body.slice(0,range.start)).slice(-24).join(''),after:Array.from(body.slice(range.end)).slice(0,24).join(''),line:prefix.length,column:Array.from(prefix.at(-1)??'').length+1}}catch{return}})
const canApply=computed(()=>!!job.value&&visibleCandidate.value&&!selectionCandidateError.value&&job.value.workId===work.value?.id&&job.value.status==='succeeded'&&!job.value.appliedAt&&!targetChanged.value&&(job.value.target!=='image'||candidateAvailable.value&&loaded.value.has(candidateKey.value)))
async function executeCreated(){
 if(!job.value||job.value.status!=='pending'||busy.value||loading.value||props.locked||unconfirmed.value)return
 if(job.value.target==='image'&&(!imageAligned.value||targetChanged.value)){error.value='图片列表或原目标已变化，请先核对或取消旧图片任务；未调用模型';return}
 const id=job.value.id,turn=epoch;busy.value=true;error.value='';message.value=''
 try{const detail=await queuedEdit<NoteEdit>(editEndpoint(props.kind)+'/'+id,()=>alive&&turn===epoch,job.value?.target==='image'?wash.value:undefined);if(alive&&turn===epoch&&detail.workId===props.workId)job.value=detail}catch(e){if(turn===epoch){report(e);error.value+='。请先查询局部修改记录，不会自动重发';unconfirmed.value=true}}finally{if(turn===epoch)busy.value=false}
}
async function generate(target:EditTarget,selectionOnly=false){
 if(!work.value||busy.value||loading.value||props.locked||saving.value||pendingKey.value||!pin(target)||!instructions.value.trim())return
 if(target==='image'&&(!imageAligned.value||!selectedImageId.value)){error.value='请先保存或放弃图片调整，再重做当前图片';return}
 const id=work.value.id,turn=epoch,selectedSlot=slot.value,model=pin(target)!,credentialVersion=model.credentialVersion,captured=selectionOnly?selectedText.value:undefined,capturedSequence=inputSequence.body,requestedInstructions=instructions.value
 if(selectionOnly&&(!captured||captured.body!==buffers.value.body)){error.value='正文已变化，请重新选择文字';return}
 if(target!=='image'&&dirty(target)){const saved=await saveField(target);if(!alive||turn!==epoch||work.value?.id!==id||!saved)return;if(captured&&(inputSequence.body!==capturedSequence||buffers.value.body!==captured.body||dirty('body'))){error.value='正文保存期间已有输入或内容变化，请重新选择文字';return}if(dirty(target))return}if(!alive||turn!==epoch||work.value.id!==id)return
 if(captured&&(inputSequence.body!==capturedSequence||buffers.value.body!==captured.body)){error.value='正文保存后已变化，请重新选择文字';return}
 busy.value=true;error.value='';message.value='';const key=crypto.randomUUID();pendingKey.value=key;remember(id,key)
 try{const detail=await workApi<NoteEdit>('/full-note-edits',{method:'POST',csrf:auth.csrfToken,body:{workId:id,target,...(target==='image'?{slot:selectedSlot}:{}),...(captured?{selection:captured.range}:{}),expectedRevision:target==='image'?work.value.targetRevisions?.images[selectedSlot]??1:baseRevisions.value[target],modelId:model.modelId,mappingVersion:model.version,credentialVersion,instructions:requestedInstructions,idempotencyKey:key}});if(!alive||turn!==epoch)return;job.value=detail;pendingKey.value='';remember(id,'');unconfirmed.value=false;busy.value=false;await executeCreated()}
 catch(e){if(turn===epoch){if(e instanceof ApiError&&e.status<500){pendingKey.value='';remember(id,'')}report(e);error.value+='。创建响应未确认时请查询原请求'}}finally{if(turn===epoch)busy.value=false}
}
async function query(){
 if(busy.value||loading.value||saving.value||workBusy.value||!work.value)return;previewAttempt.value++;const id=work.value.id,turn=epoch;busy.value=true;workBusy.value=true;error.value=''
 try{const detail=pendingKey.value?await workApi<NoteEdit>('/full-note-edits/requests/'+encodeURIComponent(pendingKey.value)):job.value?await getEdit(job.value.id):undefined;if(!alive||turn!==epoch)return;if(detail&&detail.workId===id){job.value=detail;pendingKey.value='';remember(id,'');unconfirmed.value=false;missingCreate.value=false;const record=await editWork(id);if(alive&&turn===epoch)merge(record)}}catch(e){if(turn===epoch){if(pendingKey.value&&e instanceof ApiError&&e.status===404)missingCreate.value=true;report(e)}}finally{if(turn===epoch){busy.value=false;workBusy.value=false}}
}
async function apply(){
 if(!job.value||!canApply.value||busy.value||loading.value||saving.value||workBusy.value||props.locked)return
 const e=job.value,turn=epoch,ack=e.target==='image'?undefined:{field:e.target,buffer:buffers.value[e.target],expectedRevision:e.targetRevision};busy.value=true;workBusy.value=true;error.value=''
 try{const record=await workApi<BusinessRecord>('/full-note-edits/'+e.id+'/apply',{method:'POST',csrf:auth.csrfToken,body:{}});if(!alive||turn!==epoch)return;const confirmed=merge(record,ack);if(!confirmed)error.value='原目标修订已变化，本地输入保留；请加载已保存内容核对';job.value={...e,appliedAt:Date.now()};message.value=confirmed?'已应用到原目标，其他图片与编辑保持不变':''}catch(errorValue){if(turn===epoch){report(errorValue);error.value+='。可查询记录核对是否已应用'}}finally{if(turn===epoch){busy.value=false;workBusy.value=false}}
}
async function discardField(field:TextTarget){
 if(!work.value||loading.value||saving.value||workBusy.value)return
 const id=work.value.id,turn=epoch,sequence=inputSequence[field];saving.value=field;workBusy.value=true
 try{const record=await editWork(id);if(alive&&turn===epoch&&record.version>=work.value.version){
  if(inputSequence[field]===sequence){buffers.value[field]=format(record,field);bases.value[field]=buffers.value[field];baseRevisions.value[field]=record.targetRevisions?.[field]??1;touched.value[field]=false}
  merge(record)
 }}catch(e){if(turn===epoch)report(e)}finally{if(turn===epoch){saving.value='';workBusy.value=false}}
}
async function choose(id:string){if(busy.value||loading.value||saving.value)return;const turn=epoch;error.value='';loading.value=true;try{const detail=await getEdit(id);if(alive&&turn===epoch&&detail.workId===props.workId)job.value=detail}catch(e){if(turn===epoch)report(e)}finally{if(turn===epoch)loading.value=false}}
async function cancel(){if(!job.value||busy.value||loading.value)return;const id=job.value.id,turn=epoch
 if(!await confirmAction('取消未开始的修改？','取消后不会提交本次修改。','确认取消','danger','保留修改')||!alive||turn!==epoch||id!==job.value?.id||job.value.status!=='pending'||busy.value||loading.value)return
 busy.value=true;try{const detail=await workApi<NoteEdit>('/full-note-edits/'+id+'/cancel',{method:'POST',csrf:auth.csrfToken,body:{}});if(alive&&turn===epoch)job.value=detail}catch(e){if(turn===epoch)report(e)}finally{if(turn===epoch)busy.value=false}}
function clearPending(){pendingKey.value='';remember(props.workId,'');missingCreate.value=false}
function imageEvent(event:Event){const img=event.currentTarget as HTMLImageElement,key=img.dataset.noteEditImage;if(!key)return;if(img.complete&&img.naturalWidth){loaded.value=new Set([...loaded.value,key]);broken.value.delete(key)}else broken.value=new Set([...broken.value,key])}
watch(()=>buffers.value.body,()=>selectedText.value=undefined,{flush:'sync'})
watch(()=>props.workId,()=>{busy.value=false;saving.value='';void openScope()},{immediate:true})
const protectPendingUnload=(event:BeforeUnloadEvent)=>protectDraftUnload(event,{dirty:hasDirty.value,cached:cached.value,saving:!!saving.value})
onMounted(()=>window.addEventListener('beforeunload',protectPendingUnload))
onBeforeUnmount(()=>{window.removeEventListener('beforeunload',protectPendingUnload);alive=false;epoch++;removeAfterNavigation();removeNavigationError();controller?.abort();stopExport();closePreview();clearInterval(ticker)})
</script>
<template>
 <section class="note-local-editor glass-panel" aria-label="作品局部编辑">
  <Teleport v-if="imageLayout" to="#image-work-refresh" defer><button class="secondary-button" :disabled="busy||loading||!!saving||!!recoveryError" @click="load()">刷新作品与修改历史</button></Teleport>
  <template v-else>
  <header class="data-heading"><div><h2>{{kind==='image'?'图片作品编辑':kind==='copywriting'?'文案作品编辑':'作品局部编辑'}}</h2><p class="data-help">编辑已保存作品的当前内容。生成只产生候选，明确应用时仅更新原目标；任务草稿和原始批次保留。修改要求最多2000字符。</p></div><button class="secondary-button" :disabled="busy||loading||!!saving||!!recoveryError" @click="load()">刷新作品与修改历史</button></header><CreationModelSelect :modules="kind==='image'||kind==='copywriting'?{}:{text:'fullCopy',image_edit:'fullImage'}" v-model="settings" :purposes="kind==='image'?['image_edit']:kind==='copywriting'?['text']:['text','image_edit']" :disabled="busy||loading||locked" />
  </template>
  <section v-if="recoveryError" class="note-recovery"><p class="data-error" role="alert">{{recoveryError}}</p><div class="data-actions"><button class="secondary-button" :disabled="loading||workBusy" @click="openScope">重试恢复本地草稿</button><button class="secondary-button" :disabled="loading||workBusy" @click="discardRecovery">{{recoveryKind==='images'?'放弃损坏的图片调整，保留文字草稿':'放弃无法读取的本地图文草稿'}}</button></div></section>
  <p v-if="error" class="data-error" role="alert">{{error}}</p><button v-if="pendingNavigation" class="secondary-button" @click="discardAndLeave">放弃本地未保存编辑并离开</button><p v-if="message" class="data-success" role="status">{{message}}</p>
  <template v-if="work&&!work.deletedAt&&ready">
   <p v-if="!imageLayout" class="data-help">{{kind==='image'?'图片调整':'文字'}}独立保存。</p><p v-if="hasDirty" class="data-help">{{cached?'未保存编辑已本地暂存':'局部输入正在暂存，请保持页面打开'}}</p><p v-if="!imageLayout" class="data-help">生成读取已保存作品，其他未保存输入保持原样。每次只执行一项修改，供应商按实际调用计费。</p>
   <fieldset class="note-canvas-fields" :disabled="navigationChecking"><div class="note-canvas-grid">
   <aside v-if="imageLayout" class="image-source">
    <NoteReference :work-id="work.id" :kind="kind"/>
    <section class="image-history"><h3>修改历史</h3><div id="image-work-history"/><div id="image-work-versions"/></section>
   </aside>
   <NoteReference v-else :work-id="work.id" :kind="kind"/><section class="note-current"><h3>当前编辑</h3><p v-if="kind!=='image'" class="data-help">文字可继续编辑；预览、HTML 和 TXT 使用当前内容。清空字段会保留为空。</p>
   <div class="data-actions"><button v-if="kind!=='image'" class="primary" :disabled="!!saving||loading||locked||workBusy||!hasTextDirty" @click="saveAll">保存全部文字</button><button class="secondary-button" @click="showPreview">{{kind==='image'?'图集预览':kind==='copywriting'?'文案预览':'整篇预览'}}</button><button class="secondary-button" :disabled="exporting||!imagesReady" @click="exportHtml()">{{kind==='image'?'导出图集 HTML':kind==='copywriting'?'导出文案 HTML':'导出整篇 HTML'}}</button><button v-if="kind!=='image'" class="secondary-button" @click="exportText">导出文案 TXT</button></div><p v-if="!imagesReady" class="data-help">图片未全部加载。请核对图片或刷新作品后再导出整篇 HTML；仍可导出文字。<button class="text-button" @click="previewAttempt++">重新加载当前图片</button></p><p v-if="exporting" role="status">{{exportProgress}} <button class="text-button" @click="stopExport()">取消导出</button></p>
   <div v-if="kind!=='copywriting'" ref="imageStrip" class="note-edit-images"><figure v-for="(assetId,index) in imageIds" :key="assetId" data-testid="note-current-image" :data-asset-id="assetId" style="position:relative"><DeliveryBadge v-if="!versionOf(assetId)?.active" :image="assetId"/><video v-if="versionOf(assetId)?.active" :src="imageUrl(versionOf(assetId)!.videoId!)" :poster="imageUrl(assetId)" style="width:100%;max-height:260px" controls playsinline muted loop preload="none"/><DisplayPreview v-show="!versionOf(assetId)?.active" :key="imageKey(assetId)" :src="imageUrl(assetId)+'&preview=640'" decoding="async" :data-note-edit-image="imageKey(assetId)" :alt="'作品第'+(Number(index)+1)+'张图片'" @load="imageEvent" @error="imageEvent"/><figcaption>第{{Number(index)+1}}张图片 <button v-if="versionOf(assetId)" type="button" :disabled="imageControlsLocked" class="text-button" @click="toggleVersion(assetId)">{{versionOf(assetId)?.active?'实况 · 切回静态':'静态 · 使用实况'}}</button></figcaption><div class="note-image-actions"><button class="secondary-button" :aria-label="'第'+(index+1)+'张设为封面'" :disabled="imageControlsLocked||index===0" @click="setCover(index)">{{index===0?'当前封面':'设为封面'}}</button><button class="secondary-button" :aria-label="'第'+(index+1)+'张图片前移'" :disabled="imageControlsLocked||index===0" @click="moveImage(index,-1)">前移</button><button class="secondary-button" :aria-label="'第'+(index+1)+'张图片后移'" :disabled="imageControlsLocked||index===imageIds.length-1" @click="moveImage(index,1)">后移</button><button class="text-button" :aria-label="'移除第'+(index+1)+'张图片'" :disabled="imageControlsLocked" @click="removeImage(index)">移除</button></div></figure></div>
   <p v-if="kind!=='copywriting'" class="data-help">当前{{imageIds.length}}张图片。排序或移除立即用于预览和导出；移除仅影响当前作品，不删除原始文件。</p><p v-if="kind!=='copywriting'&&!imageIds.length" class="data-help">当前作品没有图片，预览和导出只含文字。</p><p v-if="imageConflict" class="data-error">已保存图片列表有新版本，请采用已保存图片后重新调整；当前图片草稿和文字仍保留。</p><div v-if="kind!=='copywriting'" class="data-actions"><button class="primary" :disabled="!!saving||loading||locked||workBusy||!imagesDirty||imageConflict" @click="saveImages">保存图片调整</button><button v-if="imagesDirty" class="secondary-button" :disabled="!!saving||loading||workBusy" @click="discardImages">放弃未保存图片调整</button></div>
   <DownloadLinks :composition="delivery" hide-history v-if="kind!=='copywriting'" :key="work.id" :asset-ids="imageIds" :disabled="locked||navigationChecking||!ready" />
   <div v-for="field in fields" :key="field" class="note-edit-field"><label>作品{{labels[field]}}<input v-if="field!=='body'" v-model="buffers[field]" @input="touch(field)" :aria-label="'作品'+labels[field]"><textarea v-else v-model="buffers.body" @input="touch('body')" aria-label="作品正文" rows="7" @select="captureSelection"/></label><div class="data-actions"><button class="secondary-button" :disabled="!!saving||loading||locked||workBusy||!dirty(field)" @click="saveField(field)">保存{{labels[field]}}</button><button v-if="dirty(field)" class="text-button" :disabled="!!saving||loading||workBusy" @click="discardField(field)">放弃此项未保存修改</button></div></div>
   <p v-if="kind!=='image'" class="data-help">在正文中选择要改写的文字，再填写右侧局部修改要求；生成候选后可核对并明确应用。</p><div v-if="selectedText" class="note-selection-box"><strong>当前正文选区 · {{Array.from(selectedText.range.text).length}}字</strong><p class="note-selection-original">{{selectedText.range.text}}</p><button class="text-button" @click="selectedText=undefined">清除正文选区</button></div>
   </section><aside class="note-tools" aria-label="局部修改工具"><h3>局部修改</h3><p v-if="!imageLayout" class="data-help">候选需要明确应用后才会进入当前编辑和导出。</p>
   <label v-if="imageLayout">重做图片位置
    <select v-model.number="slot" aria-label="重做图片位置" :disabled="!imageIds.length">
     <option v-for="(_,index) in imageIds" :key="index" :value="index">第{{Number(index)+1}}张图片</option>
    </select>
   </label>
   <label>局部修改要求<textarea v-model="instructions" aria-label="局部修改要求" maxlength="2000" rows="3" placeholder="只描述本次目标需要怎样修改"/></label>
   <CreationModelSelect v-if="imageLayout" v-model="settings" :modules="{}" :purposes="['image_edit']" :disabled="busy||loading||locked"/>
   <button v-if="pin('image')&&!auth.canOpen('/app/tools/photo-wash')" type="button" class="secondary-button" @click="auth.denied()">自动洗图</button>
   <GenerationWash v-if="pin('image')&&auth.canOpen('/app/tools/photo-wash')" v-model="wash" :disabled="busy" />
   <p v-if="imageLayout" class="data-help">仅以选中图为参考，候选需应用后才会替换和导出。</p><p v-else-if="kind==='image'" class="data-help">单图重做模型：{{pin('image')?.displayName||(pin('image')?'已配置':'暂无可用模型')}}，使用当前选中图片作唯一参考。</p><p v-if="kind!=='image'" class="data-help">文本：{{pin('body')?.displayName||(pin('body')?'已配置':'暂无可用模型')}}，单图重做：{{pin('image')?.displayName||(pin('image')?'已配置':'暂无可用模型')}}。单图使用当前选中图作唯一参考，不改其他位置。</p>

   <div class="data-actions"><button v-for="field in fields" :key="field" class="secondary-button" :disabled="busy||loading||locked||!!saving||!!pendingKey||!pin(field)||!instructions.trim()" @click="generate(field)">{{field==='title'?'换个标题':field==='body'?'重写正文':'重写话题'}}</button></div>
   <button v-if="kind!=='image'" class="secondary-button" :disabled="busy||loading||locked||!!saving||!!pendingKey||!pin('body')||!instructions.trim()||!selectedText" @click="generate('body',true)">改写选中文字</button>
   <div v-if="kind!=='copywriting'" class="data-actions"><label v-if="!imageLayout">重做图片位置<select v-model.number="slot" aria-label="重做图片位置" :disabled="!imageIds.length"><option v-for="(_,index) in imageIds" :key="index" :value="index">第{{Number(index)+1}}张图片</option></select></label><button class="primary" :disabled="busy||loading||locked||!!saving||!!pendingKey||!pin('image')||!instructions.trim()||!imageAligned||!selectedImageId||!loaded.has(imageKey(selectedImageId))||broken.has(imageKey(selectedImageId))" @click="generate('image')">重做这张</button></div>
   <ImageReplacementPicker :version-target="imageLayout?'#image-work-versions':undefined" v-if="kind!=='copywriting'" :work="work" :slot="slot" :kind="kind" :disabled="busy||loading||locked||!!saving||workBusy||!imageAligned" @busy="workBusy=$event" @saved="merge($event)"/><p v-if="imagesDirty" class="data-help">图片顺序或数量有未保存调整。请先保存或放弃图片调整，再重做图片或应用图片候选；文字改写仍可使用。</p>
   <div v-if="pendingKey" class="creation-pending"><p>局部修改创建未确认，先查询原请求；查询不调用模型。</p><button v-if="missingCreate" class="secondary-button" @click="clearPending">清除本地局部修改标记</button></div>
   <Teleport to="#image-work-history" :disabled="!imageLayout" defer><button class="secondary-button" :disabled="busy||loading||!!saving||!job&&!pendingKey" @click="query">查询局部修改记录</button></Teleport>
   <section v-if="job" data-testid="note-edit-result" class="provider-result"><h3>原目标：{{job.target==='image'?'第'+(job.slot!+1)+'张图片':job.input?.selection?'正文选区':labels[job.target]}} · {{job.appliedAt?'已应用':creationStatus[job.status]??({pending:'未开始',running:'正在执行',cancelled:'已取消'} as Record<string,string>)[job.status]??job.status}}</h3>
    <RollingProgress v-if="job.status==='running'||(job.status==='pending'&&busy)" compact label="局部重做进度"/>
    <div v-if="job.input?.selection" class="note-selection-box"><h4>原选区</h4><template v-if="selectionContext"><p class="data-help">原正文第{{selectionContext.line}}行，第{{selectionContext.column}}个字符起</p><p data-testid="note-selection-context" class="note-selection-original"><span>{{selectionContext.before}}</span><mark data-testid="note-selection-original">{{job.input.selection.text}}</mark><span>{{selectionContext.after}}</span></p></template><p v-else data-testid="note-selection-original" class="note-selection-original">{{job.input.selection.text}}</p><h4>替换候选</h4></div><p v-if="selectionCandidateError&&!job.appliedAt" class="data-help">{{selectionCandidateError}}</p>
    <template v-if="job.run?.result"><div v-if="job.target==='image'&&candidateAvailable&&job.run.result.assetId" style="position:relative"><DeliveryBadge :image="job.run.result.assetId"/><img :key="candidateKey" :src="imageUrl(job.run.result.assetId)" :data-note-edit-image="candidateKey" class="creation-image" alt="单图重做候选" @load="imageEvent" @error="imageEvent"></div><p v-else-if="job.target==='image'" class="data-help">候选图片已过期或无法加载，原图保持不变。</p><p v-else class="note-patch-preview">{{Array.isArray(job.run.result.value)?(job.run.result.value.join(' · ')||'候选无话题，应用后将清空话题'):job.run.result.value}}</p></template>
    <p v-if="targetChanged&&!job.appliedAt" class="data-help">原目标有未保存输入或修订已变化，候选不会覆盖当前编辑。保存原目标后旧候选仍会因修订变化受到保护。</p><p v-if="job.errorCode" class="data-help">{{job.run?.errorMessage||'本次修改未能完成，请重新检查修改要求。'}}</p>
    <div class="data-actions"><button class="primary" :disabled="busy||loading||locked||!!saving||!canApply" @click="apply">应用到原目标</button><button v-if="job.status==='pending'" class="secondary-button" :disabled="busy||loading||locked||unconfirmed||job.target==='image'&&(!imageAligned||targetChanged)" @click="executeCreated">执行已创建修改</button><button v-if="job.status==='pending'" class="secondary-button" :disabled="busy||loading" @click="cancel">取消未开始修改</button></div>
   </section>
   <Teleport to="#image-work-history" :disabled="!imageLayout" defer>
   <p v-if="imageLayout&&!history.length" class="data-help">暂无修改记录</p>
   <div class="creation-history"><article v-for="entry in history" :key="entry.id"><button class="text-button" :disabled="busy||loading" @click="choose(entry.id)">查看局部修改 {{entry.id.slice(0,8)}} · {{entry.target==='image'?'第'+(entry.slot!+1)+'张':entry.isSelection?'正文选区':labels[entry.target]}}</button></article><button v-if="nextOffset!==null" class="secondary-button" :disabled="busy||loading||!!saving||workBusy" @click="load(true)">加载更多局部修改</button></div></Teleport>
   </aside></div></fieldset>
  </template><p v-else class="data-help">{{loading?'正在读取已保存作品…':recoveryError?'本地草稿尚未恢复，编辑已暂停；请重试或明确放弃。':'作品不可编辑，请核对作品状态。'}}</p>
  <dialog ref="previewDialog" class="note-preview-dialog" :aria-label="kind==='image'?'图集预览':kind==='copywriting'?'文案预览':'整篇预览'" @close="preview=undefined"><template v-if="preview"><header class="data-heading"><div><h2>{{kind==='image'?'图集预览':kind==='copywriting'?'文案预览':'整篇预览'}}</h2><p class="data-help">包含打开时的当前编辑，含未保存文字和图片调整。</p></div><button class="secondary-button" @click="closePreview">返回编辑</button></header><p v-if="error" role="alert" class="data-error">{{error}}</p><div class="data-actions"><button class="primary" :disabled="exporting||!imagesReady" @click="exportHtml(preview)">导出当前预览 HTML</button><button v-if="exporting" class="secondary-button" @click="stopExport()">取消导出</button><span v-if="exporting" role="status">{{exportProgress}}</span></div><NotePreview :key="preview.capturedAt" :note="preview"/></template></dialog>
 </section>
</template>
