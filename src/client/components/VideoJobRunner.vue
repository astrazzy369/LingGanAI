<script setup lang="ts">
import LiveDeliveryStatus from './LiveDeliveryStatus.vue'
import {confirmGenerationStop} from '../services/decision'
import PointPrice from './PointPrice.vue'
import {useGenerationPoints} from '../services/generation-points'
import {modelTitle} from "../services/providers"
import LiveClipButton from './LiveClipButton.vue'
import JobProgress from './JobProgress.vue'
import {jobs,trackTicket,progressLabel} from '../services/studio-jobs'
import LiveClipEditor from './LiveClipEditor.vue'
import MobileShareButton from './MobileShareButton.vue'
import CreationModelSelect from './CreationModelSelect.vue'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {onBeforeRouteUpdate,onBeforeRouteLeave,useRoute,useRouter} from 'vue-router'
import {api,ApiError} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {providerStatus,providerModels,type ProviderStatus,type ProviderModel} from '../services/providers'
import {getVideo,listVideos,requestVideo,terminalVideo,videoStatus,type VideoJob} from '../services/videos'
import {imageUrl,uploadImage,type BusinessRecord} from '../services/business'
import {usePrivateImages} from '../composables/usePrivateImages'
import {videoProfileKey,videoSizes} from '../../shared/video-settings'
import {coverTimeSeconds} from '../../shared/live-cut'
import {canBind} from '../../../shared/model-groups'
import {localMotion,motionWarning} from '../../shared/live-motion'
import {liveDurationOptions,liveQualities,liveIssue,manualDuration,androidProfileLabel,isMiniMaxWuxi,liveModelSpec,liveSourceSeconds,liveProofPath,verifiedKeys,liveSeconds,type LiveSettings} from '../../shared/live-settings'
import StudioIcon from './StudioIcon.vue'
import DownloadLinks from './DownloadLinks.vue'
import LiveResultGrid from './LiveResultGrid.vue'
import LiveBatchDownload from './LiveBatchDownload.vue'
import MediaPackagingPanel from './MediaPackagingPanel.vue'
const props=defineProps<{sheet?:import('../pages/live/live-tab').LiveTab;simple?:boolean;inline?:boolean;sourceAssetId?:string;settings?:LiveSettings;requestedSizes?:string[];sourceAssetIds?:string[];probe?:boolean;taskLoading?:boolean;task?:BusinessRecord;draft?:Record<string,any>;locked:boolean;navigationLocked?:boolean;prepare?:()=>Promise<BusinessRecord>;models?:ProviderModel[];credentialVersion?:number;last4?:string|null;configured?:boolean}>()
const emit=defineEmits<{video:[id:string];link:[];busy:[value:boolean];changed:[];result:[job:VideoJob]}>(),auth=useAuthStore(),route=useRoute(),router=useRouter(),status=ref<ProviderStatus>(),items=ref<VideoJob[]>([]),selected=ref<VideoJob>(),busy=ref(false),loading=ref(false),error=ref(''),message=ref(''),model=ref(''),sourceId=ref(''),seconds=ref(3),size=ref('720x1280')
const packagingBusy=ref(false),now=ref(Date.now())
const preview=ref<HTMLVideoElement>(),coverMode=ref<'source_image'|'video_frame'>('source_image'),coverMs=ref(0)
const delivery=computed(()=>selected.value?.input.creationSettings?.quantity?selected.value.input.creationSettings:undefined)
const androidFiles=ref<string[]>([])
const shareAndroid=computed(()=>delivery.value?.targets==='android'&&androidFiles.value.length>0)
const mediaStates=ref<Record<string,string>>({}),mediaRefresh=ref(0)
const iphoneShortcut=computed(()=>selected.value?.kind==='live'&&delivery.value?.targets!=='android'&&
 !!selected.value.output&&['avc1','avc3','h264'].includes(selected.value.output.video.codec))
const currentTargets=computed<Array<'ios'|'android'>>(()=>{
 const targets:Array<'ios'|'android'>=[]
 if(delivery.value?.targets!=='android'&&!selected.value?.input.appleDeliveryMode)targets.push('ios')
 if(delivery.value?.targets!=='apple')targets.push('android')
 return targets
})
const cover=computed(()=>delivery.value?{mode:coverMode.value,timestampMs:coverMode.value==='source_image'?0:coverMs.value}:undefined)
const deliveryState=computed(()=>{
 const states=currentTargets.value.map(target=>mediaStates.value[target])
 if(!states.length)return ''
 if(states.some(state=>state==='failed')&&states.some(state=>state==='succeeded'))return '部分成功'
 if(states.every(state=>state==='failed'))return '封装失败，可下载普通照片和视频'
 if(states.every(state=>state==='succeeded'))return currentTargets.value.includes('ios')?'所选平台格式验证通过':'Android 文件格式验证通过'
 return ''
})
function captureFrame(){
 if(!preview.value||!selected.value?.output)return
 coverMode.value='video_frame'
 coverMs.value=Math.max(0,Math.min(Math.ceil(selected.value.output.video.duration*1000)-1,Math.floor(preview.value.currentTime*1000)))
}
const miniMax=computed(()=>mapping.value?.options?.promptStyle==='h3'||mapping.value?.options?.promptStyle==='en'||((!mapping.value?.options?.promptStyle||mapping.value.options.promptStyle==='auto')&&/^minimax-h3(?:-|$)/i.test(mapping.value?.modelId??'')))
const errorMessages:Record<string,string>={VIDEO_DEADLINE_EXCEEDED:'视频查询超时，已停止自动查询，请核对原任务',VIDEO_SUBMISSION_UNCONFIRMED:'视频提交状态未知，请核对服务商记录。不会自动重新提交',INVALID_ENDPOINT:'请检查接口和视频下载域名设置',CREDENTIAL_CHANGED:'原凭据已变更，未切换其他接口',INVALID_VIDEO_OUTPUT:'请核对视频接口返回格式、状态字段及视频内容',LIVE_REWRITE_FAILED:'英文动作改写未完成，未提交视频。',LIVE_VISION_FAILED:'识图与动作规划未完成，未提交视频。',LIVE_VISION_REQUIRED:'请检查当前账号的识图和文字模型配置。',HOLD_LIMIT:'请求超出安全上限，请检查调用设置',MODEL_POINTS_BLOCKED:'调用已暂停，请检查个人 API 与每日调用上限',VIDEO_FRAMING_FAILED:'3:4 参考图处理失败，未提交生成，请稍后再试',VIDEO_STORAGE_FAILED:'视频入库失败',VIDEO_READ_FAILED:'读取原片失败',MEDIA_PROCESSING_FAILED:'媒体服务处理未完成',VIDEO_MODEL_UNAVAILABLE:'模型已变更，请刷新页面或检查模型绑定',VIDEO_REQUEST_REJECTED:'供应商拒绝了本次提交，请检查模型支持的参数',DAILY_SAFETY_LIMIT:'已达到每日调用或用量上限，请检查 API 设置或北京时间次日重试',COMMUNITY_OFFLINE:'当前为离线模式，未提交模型请求',VIDEO_PROVIDER_UNAVAILABLE:'供应商提交接口暂不可用，本次未取得视频任务编号',VIDEO_PROFILE_MISMATCH:'供应商已完成，原片或处理后视频的尺寸、时长未通过校验，请先核对原任务，避免重复生成',VIDEO_CONTENT_UNAVAILABLE:'视频已生成，文件暂未能下载，正在核对原任务'}
function packagingState(value:boolean){packagingBusy.value=value;emit('busy',value)}
const {assets,add,load:loadImages}=usePrivateImages()
const legacyStorage='linggan-video-pending:'+auth.user!.id
const baseStorage=legacyStorage+(props.probe?':probe':':live')
const storage=props.sheet?baseStorage+':'+props.sheet.id:baseStorage
const pending=ref<{key:string;taskId?:string;probe:boolean;credentialVersion?:number}>()
let alive=true,epoch=0,timer:ReturnType<typeof setInterval>|undefined,controller=new AbortController(),loadingTurn=0,notified=''
let requestedConsumed=false
function initialVideo(){if(props.sheet)return props.sheet.video;if(requestedConsumed)return undefined;if(props.probe||props.task||props.simple)requestedConsumed=true;return typeof route.query.video==='string'?route.query.video:undefined}
try{
 const current=sessionStorage.getItem(storage)
 const fallback=props.sheet&&sessionStorage.getItem(baseStorage)?baseStorage:legacyStorage
 const value=JSON.parse(current??(!props.sheet||props.sheet.initial?sessionStorage.getItem(fallback):null)??'null')
 if(value&&/^[A-Za-z0-9_-]{16,100}$/.test(value.key)&&value.probe===!!props.probe){
  pending.value=value
  if(!current){remember();sessionStorage.removeItem(fallback)}
 }
}catch{}
function remember(){try{if(pending.value)sessionStorage.setItem(storage,JSON.stringify(pending.value));else sessionStorage.removeItem(storage)}catch{}}
function report(e:unknown){if(e instanceof Error&&e.name==='AbortError')return;error.value=e instanceof Error?e.message:'操作未确认，请查询原请求，不会自动重发'}
const mapping=computed(()=>status.value?.mappings.find(m=>m.purpose==='video'&&m.usable)),profile=computed(()=>videoProfileKey(Number(props.draft?.videoDuration??manualDuration),String(props.draft?.videoSize??'720x1280')))
const wuxi=computed(()=>isMiniMaxWuxi(props.probe?model.value:mapping.value?.modelId))
const liveModels=ref<ProviderModel[]>([])
const activeCredential=computed(()=>mapping.value?.credentialVersion)
const activeModel=computed(()=>mapping.value?.modelId??'')
const selectedVision=computed(()=>status.value?.mappings.find(m=>m.purpose==='vision'&&m.usable))
const durations=computed(()=>liveDurationOptions.filter(n=>mapping.value?.options?.seconds.includes(n)))
const spec=computed(()=>{
 const o=mapping.value?.options
 return o?{directDelivery:true,minSeconds:Math.min(...o.seconds),qualities:liveQualities.filter(q=>!o.qualities.length||o.qualities.includes(q)||o.qualities.includes(q+'p'))}:liveModelSpec(activeModel.value)
})
const minimum=computed(()=>spec.value.minSeconds)
const videoProof=computed(()=>liveModels.value.find(m=>m.id===activeModel.value&&m.credentialVersion===mapping.value?.credentialVersion)?.capabilities.video)
const verifiedProfiles=computed(()=>verifiedKeys(videoProof.value?.profiles))
const verifiedSources=computed(()=>verifiedKeys(videoProof.value?.sources))
const durationHint=computed(()=>{
 const selection=props.settings?.seconds??Number(props.draft?.videoDuration??manualDuration)
 if(!activeModel.value)return ''
 if(mapping.value?.options)return selection>=4?'提交 '+selection+' 秒原片，生成后可逐条选段、变速和选封面。':'提交 '+selection+' 秒原片并自动合成。'
 const sizes=props.requestedSizes?.length?props.requestedSizes:[String(props.draft?.videoSize??'')]
 const times=[...new Set(sizes.map(size=>liveSourceSeconds(activeModel.value,selection,size,verifiedProfiles.value,verifiedSources.value,minimum.value)))].sort((a,b)=>a-b)
 const label=times.join(' / ')+' 秒'
 if(selection===manualDuration)return '提交 '+label+'原片，生成后可逐条选段、变速和选封面。'
 return times[0]===selection?'按 '+label+' 提交并自动合成。':'提交 '+label+'原片，自动保留前 '+selection+' 秒。'
})
function supportsSize(seconds:number,size:string){
 if(mapping.value?.options)return !liveIssue(mapping.value.options,seconds,size)
 return !!liveProofPath(activeModel.value,seconds,size,verifiedProfiles.value,verifiedSources.value,minimum.value)
}
const incompatible=computed(()=>{
 const options=mapping.value?.options
 if(!options)return '请先添加并启用视频模型'
 if(!durations.value.length||!spec.value.qualities.length)return '当前视频模型没有兼容的 Live 时长或清晰度'
 if(props.settings?.generationMode==='advanced'&&!selectedVision.value)return '高级生成需要支持图片识别的文字模型'
 if(miniMax.value&&props.settings?.generationMode!=='advanced'&&localMotion(props.settings?.requirements??'')===null)return motionWarning
 const requested=props.settings?.seconds??Number(props.draft?.videoDuration??manualDuration)
 const sizes=props.simple?props.requestedSizes??[]:[String(props.draft?.videoSize??'720x1280')]
 return sizes.map(s=>liveIssue(options,requested,s)).find(Boolean)??''
})
const usable=computed(()=>!!mapping.value&&!incompatible.value&&(!props.simple||!!props.requestedSizes?.length))
const pendingOtherKey=computed(()=>props.probe&&pending.value?.probe&&pending.value.credentialVersion!==undefined&&pending.value.credentialVersion!==props.credentialVersion)
const inScope=(job:VideoJob)=>job.kind===(props.probe?'probe':'live')
const adminProbe=computed(()=>!!props.probe&&auth.user?.role==='admin')
const historicalProbe=(job:VideoJob)=>adminProbe.value&&job.kind==='probe'&&job.credentialVersion!==props.credentialVersion
const ticket=computed(()=>jobs.value.find(j=>j.kind==='live'&&j.resultId===(selected.value?.batch?.[0]?.id||selected.value?.id)))
const livePhase=computed(()=>ticket.value?.state==='queued'?progressLabel(ticket.value):selected.value?.status==='saving'?'正在合成实况图':selected.value?.status==='polling'?'正在生成动态画面':'正在准备视频')
const running=computed(()=>!!selected.value&&!terminalVideo(selected.value.status))
const expiredOutput=computed(()=>!!(selected.value?.output&&selected.value.output.expiresAt<=now.value))
const batchRunning=computed(()=>selected.value?.batch?.some(item=>!terminalVideo(item.status))??false)
const blockedSimple=computed(()=>loading.value||!props.sourceAssetId||running.value||batchRunning.value)
const blockedRequest=computed(()=>busy.value||packagingBusy.value||props.locked||!!pending.value)
const blocked=computed(()=>blockedRequest.value||(props.probe?!canBind({id:model.value},'video')||wuxi.value||!props.configured||!model.value||!sourceId.value:!usable.value||(props.simple?blockedSimple.value:!props.task||!props.draft?.videoSourceId)))
const offerVerification=computed(()=>props.simple&&!!mapping.value&&!spec.value.directDelivery&&!usable.value)
const canVerify=computed(()=>offerVerification.value&&props.settings?.quantity===1&&!blockedRequest.value&&!blockedSimple.value)
watch(()=>props.models,models=>{if(!models?.some(m=>m.id===model.value))model.value=models?.[0]?.id??''},{immediate:true})
async function refresh(preferred?:string){
 const turn=++loadingTurn,scope=epoch;loading.value=true
 try{
  if(props.simple){
   let id=preferred??selected.value?.id
   if(!id){
    const taskId=typeof route.query.task==='string'?route.query.task:undefined
    const candidates=await listVideos(taskId,controller.signal)
    if(!alive||scope!==epoch||turn!==loadingTurn)return
    items.value=candidates.items.filter(inScope)
    if(!id&&(props.sheet?!props.sheet.initial:route.query.source!==undefined))return
    id=candidates.items.find(job=>inScope(job)&&(
     taskId||!terminalVideo(job.status)||(job.taskId===null&&(job.output?.expiresAt??job.editSource?.expiresAt??0)>Date.now())
    ))?.id
   }
   if(id){
    const job=await getVideo(id,controller.signal)
    if(alive&&scope===epoch&&turn===loadingTurn)adopt(job)
   }
   return
  }
  const [configuration,list,models]=await Promise.all([providerStatus(controller.signal,undefined,'live:'+(props.sheet?.id??props.task?.id??'quick')),listVideos(props.probe?undefined:props.task?.id,controller.signal),props.probe?Promise.resolve({items:props.models??[]}):providerModels(controller.signal)])
  if(!alive||scope!==epoch||turn!==loadingTurn)return;status.value=configuration;liveModels.value=models.items;items.value=list.items.filter(inScope)
  const id=preferred??selected.value?.id;if(id){const record=await getVideo(id,controller.signal);if(alive&&scope===epoch&&turn===loadingTurn)adopt(record)}
 }catch(e){if(alive&&scope===epoch&&turn===loadingTurn)report(e)}finally{if(alive&&scope===epoch&&turn===loadingTurn)loading.value=false}
}
const batchSelection=ref<VideoJob[]>([]),shareSnapshot=ref<VideoJob[]>()
const sharing=computed(()=>shareSnapshot.value??batchSelection.value)
const activeIndex=computed(()=>(selected.value?.batch?.findIndex(i=>i.id===selected.value?.id)??0)+1)
const ready=computed(()=>selected.value?.status==='succeeded'&&!!selected.value.output&&(!props.simple||!expiredOutput.value))
function setBusy(value:boolean){busy.value=value;emit('busy',value)}
function composed(job:VideoJob){
 if(!alive)return
 loadingTurn++;loading.value=false
 adopt(job)
 mediaRefresh.value++
 if(props.sheet)emit('link')
}
const grid=computed(()=>!!props.sheet&&(selected.value?.batch?.length??0)>1)
function inspect(job:VideoJob,video?:HTMLVideoElement){
 if(!selected.value?.batch?.some(i=>i.id===job.id))return
 loadingTurn++;loading.value=false
 adopt({...job,batch:selected.value.batch})
 preview.value=video
 emit('link')
}
function adopt(job:VideoJob){
 if(!inScope(job))return
 const previous=selected.value
 if(props.sheet){
  const tab=props.sheet
  if(tab.video!==job.id&&!tab.batch.includes(job.id)){batchSelection.value=[];shareSnapshot.value=undefined;tab.excluded=[]}
  tab.video=job.id
  tab.initial=false
  tab.batch=job.batch?.map(i=>i.id)??[]
 }
 selected.value=job
 if(props.simple&&(previous?.id!==job.id||previous?.output?.assetId!==job.output?.assetId)){
  coverMode.value=job.output?.coverFrame===undefined?'source_image':'video_frame'
  coverMs.value=Math.round(coverTimeSeconds(job.output?.coverFrame??0)*1000)
  mediaStates.value={};androidFiles.value=[];emit('result',job)
 }
 if(props.simple)items.value=[job,...items.value.filter(item=>item.id!==job.id)].slice(0,20)
 if(props.simple&&job.status==='succeeded'&&job.input.verifyProfile&&mapping.value&&notified!==job.id){
  notified=job.id
  void providerModels(controller.signal).then(models=>{if(alive)liveModels.value=models.items}).catch(e=>{if(alive)report(e)})
 }
 if(job.status==='succeeded'&&props.probe&&!historicalProbe(job)&&notified!==job.id){notified=job.id;emit('changed')}
}
async function openResult(job:VideoJob){
 if(props.inline){emit('result',job);return}
 adopt(job)
 if(props.sheet)emit('link')
 else if(props.simple&&route.query.video!==job.id)await router.replace({query:{video:job.id}})
 await refresh(job.id)
}
function rejectedBeforeVideoCreation(e:unknown){
 if(!(e instanceof ApiError))return false
 // Only explicit preflight or storage guard refusals establish that this request did not run.
 // A gateway error or a missing response cannot tell us whether creation succeeded.
 if(e.status===503)return e.code==='MEDIA_PROCESSOR_UNAVAILABLE'||e.code==='VIDEO_QUEUE_UNAVAILABLE'||e.code==='QUEUE_UNAVAILABLE'||e.code==='DISK_WRITE_PROTECTED'
 return e.status>=400&&e.status<500&&e.status!==408&&e.code!=='IDEMPOTENCY_CONFLICT'
}
async function create(redo=false,verifyProfile=false){
 if(verifyProfile?!canVerify.value:blocked.value)return;const scope=epoch;busy.value=true;emit('busy',true);error.value='';message.value=''
 try{
  if(!props.probe&&(!await verify(redo||verifyProfile)||!alive||scope!==epoch))return
  const task=props.probe||props.simple?undefined:await props.prepare!();if(!alive||scope!==epoch)return
  const key=crypto.randomUUID()
  const body=props.probe?{modelId:model.value,credentialVersion:props.credentialVersion,assetId:sourceId.value,seconds:seconds.value,size:size.value,idempotencyKey:key}:{
   ...(task?{taskId:task.id,expectedVersion:task.version}:{sourceAssetId:redo?selected.value?.sourceAssetId:props.sourceAssetId,
    ...(!redo&&props.sourceAssetIds&&props.sourceAssetIds.length>1?{sourceAssetIds:[...props.sourceAssetIds]}:{}),
    ...(props.settings?{minimumSeconds:minimum.value,settings:{...props.settings,seconds:props.settings.seconds,...(redo?{quantity:1}:{})}}:{})}),
   ...(props.settings?.generationMode==='advanced'&&selectedVision.value?{vision:{modelId:selectedVision.value.modelId,credentialVersion:selectedVision.value.credentialVersion,version:selectedVision.value.version}}:{}),
   modelId:mapping.value!.modelId,credentialVersion:mapping.value!.credentialVersion,mappingVersion:mapping.value!.version,idempotencyKey:key,...(verifyProfile?{verifyProfile:true}:{})
  }
  pending.value={key,taskId:task?.id,probe:!!props.probe,credentialVersion:props.probe?body.credentialVersion:undefined};remember()
  const result=await api<VideoJob>('/video-jobs'+(props.probe?'/probes':''),{method:'POST',csrf:auth.csrfToken,body:props.probe?body:{...body,background:true}})
  if(!props.probe)trackTicket()
  if(alive&&scope===epoch){pending.value=undefined;remember();if(!props.simple)message.value='视频任务已入队；刷新或离开不会重新提交生成';await openResult(result)}
 }catch(e){
  if(alive&&scope===epoch){
   if(pending.value&&rejectedBeforeVideoCreation(e)){pending.value=undefined;remember()}
   report(e)
  }
 }finally{if(alive&&scope===epoch){busy.value=false;emit('busy',false)}}
}
async function recover(){
 if(!pending.value||busy.value||props.taskLoading)return
 const scope=epoch,original=pending.value
 setBusy(true);error.value=''
 try{
  const job=await requestVideo(original.key)
  if(!alive||scope!==epoch)return
  if(!inScope(job)||(original.probe&&original.credentialVersion!==undefined&&job.credentialVersion!==original.credentialVersion))throw new Error('原视频请求属于另一用途或凭据版本，请核对执行记录。待确认标记已保留')
  pending.value=undefined;remember();await openResult(job)
 }catch(e){
  if(!alive||scope!==epoch)return
  if(pending.value&&e instanceof ApiError&&e.status===404&&e.code==='NOT_FOUND'){
   error.value='暂时未查到原请求。请核对任务队列和近期记录，确认没有生成任务后再点击「已核对记录，清除本地待确认标记」。'
  }else report(e)
 }finally{if(alive&&scope===epoch)setBusy(false)}
}
function forget(){pending.value=undefined;remember();error.value='';message.value='已清除本地标记。原请求不会因此取消或重新提交。'}
async function action(action:'dispatch'|'cancel'|'cancel-batch'|'work'|'recover-output'){
 if(!selected.value||busy.value)return;const scope=epoch,id=selected.value.id
 if(action==='cancel'||action==='cancel-batch'){
  if(!await confirmGenerationStop(action==='cancel'?'此视频':'本批后续视频')||!alive||scope!==epoch||id!==selected.value?.id||busy.value)return
 }
 busy.value=true;emit('busy',true);error.value=''
 try{await api('/video-jobs/'+id+'/'+action,{method:'POST',csrf:auth.csrfToken,body:{}});if(alive&&scope===epoch){message.value=action==='recover-output'?'正在取回原片，不重新生成':action==='work'?'视频已保存为作品':action==='dispatch'?'已请求恢复原任务，不会重复提交':'已请求停止，已提交的视频仍按实际用量结算。';await refresh(id)}}catch(e){if(alive&&scope===epoch)report(e)}finally{if(alive&&scope===epoch){busy.value=false;emit('busy',false)}}
}
async function upload(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file||busy.value||props.locked)return;const scope=epoch;busy.value=true;emit('busy',true);error.value='';try{const asset=await uploadImage(file,'reference_original',auth.csrfToken);if(alive&&scope===epoch){add(asset);sourceId.value=asset.id}}catch(e){if(alive&&scope===epoch)report(e)}finally{if(alive&&scope===epoch){busy.value=false;emit('busy',false)}}}
watch(()=>props.task?.id,()=>{epoch++;controller.abort();controller=new AbortController();selected.value=undefined;error.value='';message.value='';void refresh(initialVideo())})
async function selectOutput(id:string){
 if(busy.value||loading.value||packagingBusy.value)return
 if(props.sheet){
  if(selected.value?.batch?.some(row=>row.id===id)){
   await refresh(id)
   if(alive&&selected.value?.id===id)inspect(selected.value)
  }else emit('video',id)
  return
 }
 const failure=await router.replace({query:{video:id}})
 if(failure)return
 await refresh(id)
}
const {pointLabel,unitLabel,verify}=useGenerationPoints(()=>{
 const size=props.requestedSizes?.[0]??String(props.draft?.videoSize??'')
 const quality=props.settings?.quality??Math.min(...size.split('x').map(Number))
 const selection=props.settings?.seconds??Number(props.draft?.videoDuration??manualDuration)
 const duration=liveSourceSeconds(activeModel.value,selection,size,verifiedProfiles.value,verifiedSources.value,minimum.value)
 const video={model:props.probe?undefined:mapping.value,count:props.settings?.quantity??1,videoKey:quality+'p'+duration}
 if(props.probe||!mapping.value||props.settings?.generationMode!=='advanced')return [video]
 // One combined analysis per distinct source, even when generating several takes.
 const count=Math.max(1,new Set(props.sourceAssetIds?.filter(Boolean)).size)
 return [video,{model:selectedVision.value,module:'observe' as const,count}]
},error,data=>{
 if(status.value&&data.liveMinimums)status.value.liveMinimums=data.liveMinimums
})
defineExpose({durations,incompatible,pointLabel,unitLabel,minimum,blocked,create,durationHint,miniMax,wuxi,activeModel,activeCredential,spec,supportsSize,verifiedProfiles,offerVerification,canVerify})
const videoPath=route.path,pendingRouteVideos=new Map<string,VideoJob>()
let videoGuardTurn=0
onBeforeRouteUpdate(async(to,from)=>{
 if(props.sheet)return
 const guard=++videoGuardTurn
 const id=typeof to.query.video==='string'?to.query.video:''
 if(!props.simple||to.path!==from.path||to.query.video===from.query.video&&to.query.notice===from.query.notice||!id)return
 // openResult already adopted this job before writing its deep link.
 if(id===selected.value?.id&&to.query.notice===undefined)return
 if(busy.value||loading.value||packagingBusy.value||props.navigationLocked){error.value='当前操作尚未完成，请稍后再查看其他视频';return false}
 const scope=epoch
 try{
  const job=await getVideo(id,controller.signal)
  if(!alive||scope!==epoch||guard!==videoGuardTurn)return false
  if(busy.value||loading.value||packagingBusy.value||props.navigationLocked){error.value='当前操作尚未完成，请稍后再查看其他视频';return false}
  if(!inScope(job))throw new Error('此视频不属于当前创作用途')
  pendingRouteVideos.set(id,job);return true
 }catch(e){if(alive&&scope===epoch)report(e);return false}
})
watch(()=>[route.query.video,route.query.notice],([id,notice],[oldId,oldNotice])=>{
 if(props.sheet||!props.simple||route.path!==videoPath||typeof id!=='string'||id===selected.value?.id&&notice===oldNotice)return
 // A previous polling response is scoped to the old selection.
 loadingTurn++;loading.value=false;error.value='';message.value=''
 const job=pendingRouteVideos.get(id);pendingRouteVideos.delete(id)
 if(job)adopt(job);else void refresh(id)
 if(notice!==oldNotice){mediaStates.value={};androidFiles.value=[];mediaRefresh.value++}
},{flush:'post'})
onBeforeRouteLeave(()=>{videoGuardTurn++;if(props.simple&&(busy.value||packagingBusy.value||props.navigationLocked)){error.value='当前操作尚未完成，请稍后离开';return false}})
onMounted(async()=>{
 if(props.simple)void providerStatus(controller.signal,undefined,'live:'+(props.sheet?.id??props.task?.id??'quick')).then(async configuration=>{
  if(!alive)return
  status.value=configuration
  if(mapping.value){const models=await providerModels(controller.signal);if(alive)liveModels.value=models.items}
 }).catch(e=>{if(alive)report(e)})
 if(props.inline)return
 const preferred=initialVideo()
 if(props.sheet&&preferred){
  // A stale or failed history request must not block opening an existing result.
  void listVideos(undefined,controller.signal).then(list=>{
   if(!alive)return
   const current=selected.value
   items.value=[...(current?[current]:[]),...list.items.filter(item=>inScope(item)&&item.id!==current?.id)]
  }).catch(()=>{if(alive)message.value='暂时无法读取近期视频，请稍后刷新。'})
 }
 await refresh(preferred);if(!alive)return
 if(props.sheet)props.sheet.initial=false
 if(props.probe)try{await loadImages(controller.signal)}catch(e){if(alive)report(e)}
 if(!alive)return
 timer=setInterval(()=>{now.value=Date.now();if(!document.hidden&&alive&&!busy.value&&!loading.value&&(running.value||batchRunning.value))void refresh(selected.value!.id)},3000)
})
onBeforeUnmount(()=>{alive=false;epoch++;controller.abort();clearInterval(timer);emit('busy',false)})
</script>
<template>
 <Teleport v-if="!probe" to="#live-model-choice" :disabled="!simple||inline" defer><CreationModelSelect button-quote v-model="status" :purposes="settings?.generationMode==='advanced'?['video','vision']:['video']" :disabled="busy||loading||(!simple&&locked)" /></Teleport>
 <section class="record-editor glass-panel video-jobs" :class="{'video-jobs--simple':simple}" :aria-label="simple?'生成结果':probe?'视频能力异步探测':'Live原始视频任务'">
  <h2 v-if="!inline">{{simple?'生成结果':probe?'图生视频能力验证':'Live原始视频任务'}}</h2>
  <p v-if="!simple&&mapping" class="data-help">每次1条，由供应商计费。同账号同时可运行一批视频任务。只自动查询状态，提交未知不自动重复生成。</p>
  <template v-if="adminProbe">
   <p class="data-help">本次Key末四位 {{last4??'未配置'}} · 凭据版本 {{credentialVersion}}</p>
   <p class="data-help">按所选接口和视频模型配置提交真实视频生成任务，费用以接口服务商账单为准。</p>
   <fieldset :disabled="locked||busy">
    <label>视频探测模型<select v-model="model" aria-label="视频探测模型"><option value="">请选择模型</option><option v-for="entry in models??[]" :key="entry.id" :value="entry.id">{{entry.name}}</option></select></label>
    <p v-if="wuxi" class="data-help">武戏原片最短 {{status?.liveMinimums?.[model]??5}} 秒。请在 Live 图创作中直接生成，五档清晰度均无需单独验证。</p>
    <p v-else-if="liveModelSpec(model).directDelivery" class="data-help">文戏四档清晰度均可直接生成。此处为可选的付费测试。</p>
    <label>视频探测参考图<select v-model="sourceId" aria-label="视频探测参考图"><option value="">明确选择本人有效私有图片</option><option v-for="asset in assets" :key="asset.id" :value="asset.id">{{asset.filename}}</option></select></label>
    <label>视频探测参考图文件<input type="file" aria-label="视频探测参考图文件" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="upload"></label>
    <label>视频探测时长<select v-model="seconds" aria-label="视频探测时长"><option v-for="value in liveSeconds" :key="value" :value="value">{{value}}秒</option></select></label>
    <label>视频探测尺寸<input v-model.trim="size" aria-label="视频探测尺寸" list="live-probe-sizes" maxlength="9" placeholder="宽x高"></label>
    <datalist id="live-probe-sizes"><option v-for="value in videoSizes" :key="value" :value="value"/></datalist>
   </fieldset>
  </template>
  <template v-else-if="!simple&&mapping">
   <p>{{durationHint}} 当前视频模型：{{mapping?.displayName||'暂无可用模型'}} · 当前组合：{{profile}} · {{mapping?.directUse?'已配置':usable?'已验证':'请配置视频用途'}}</p>
   <p class="data-help">生成读取已保存任务中的参考图、动态配置、商品事实和要求；先保存当前编辑。原始MP4不等同Live Photo。</p>
  </template>
  <p v-else-if="!inline&&status&&!mapping" role="status" class="data-help">请在 <RouterLink to="/app/settings/models">API 与模型</RouterLink> 添加并启用视频模型。已有视频仍可在此查看和封装。</p>
 <p v-if="mapping&&incompatible" role="status" class="data-help">{{incompatible}}</p>
 <template v-if="!inline&&settings?.quantity&&offerVerification">
  <p class="data-help">当前模型尚未验证所选时长和尺寸。<template v-if="verifiedProfiles.length">已验证组合：{{verifiedProfiles.map(value=>value.replace('s_',' 秒 · ')).join('、')}}。</template></p>
  <p v-if="sourceAssetIds&&sourceAssetIds.length>1" class="data-help">请改用已验证的统一比例，或只保留一张原图，分别验证所需尺寸。</p>
 </template>
  <div v-if="!simple" class="data-actions">
   <button class="primary" :disabled="blocked" @click="create()">{{probe?'开始一次视频探测（可能计费）':'创建原始视频任务'}}<PointPrice v-if="!probe" :price="pointLabel"/></button>
   <button class="secondary-button" :disabled="busy||loading||packagingBusy" @click="refresh()">刷新视频执行记录</button>
  </div>
  <div v-if="pending" class="data-help">
   <p v-if="pendingOtherKey">历史Key（冻结凭据版本 {{pending.credentialVersion}}）有视频请求待确认。可查询原记录，不会使用当前Key重新提交。</p>
   <p v-else>有视频请求待确认，只查询原编号，不会自动重发。</p>
   <button class="secondary-button" :disabled="busy||taskLoading" @click="recover">查询原视频请求</button>
   <button class="text-button" :disabled="busy" @click="forget">已核对记录，清除本地待确认标记</button>
  </div>
  <p v-if="error" role="alert" class="data-error">{{error}}</p>
  <p v-if="message" role="status" class="data-success">{{message}}</p>
  <JobProgress v-if="!inline&&!grid&&(running||busy||batchRunning)" :label="livePhase" :waiting="ticket?.state==='queued'" :percent="selected?.progress||undefined"/>
  <LiveDeliveryStatus v-if="!inline&&simple&&selected" :rows="selected.batch?.length?selected.batch:[selected]" :locked="busy||packagingBusy" @refresh="refresh(selected?.id)"/>
  <LiveResultGrid v-if="grid&&selected&&sheet" :waiting="ticket?.state==='queued'?progressLabel(ticket):undefined"  :key="selected.batch?.[0]?.id" :job="selected" :sheet="sheet" :busy="busy||packagingBusy" @choose="inspect" @busy="setBusy" @saved="composed" @selection="batchSelection=$event"/>
  <p v-if="!grid&&simple&&(selected?.batch?.length??0)>1" class="data-help" role="status">本批已生成 {{selected?.batch?.filter(i=>i.status==='succeeded').length}} / {{selected?.batch?.length}} 条</p>
  <nav v-if="!grid&&simple&&(selected?.batch?.length??0)>1" class="data-actions" aria-label="本批生成结果">
   <button v-for="item in selected?.batch" :key="item.id" class="secondary-button" type="button" :aria-pressed="item.id===selected?.id" :disabled="busy||packagingBusy" @click="selectOutput(item.id)">
    第 {{item.outputIndex+1}} 条 · {{('needsEdit' in item&&item.needsEdit)||('editSource' in item&&item.editSource)?'待剪辑':videoStatus[item.status]??item.status}}
   </button>
  </nav>
  <p v-if="simple&&selected?.batch?.some(item=>item.status==='succeeded')&&selected.batch.every(item=>terminalVideo(item.status))&&selected.batch.some(item=>item.status!=='succeeded')" role="status">本批部分成功，已完成的结果可单独导出。</p>
  <button v-if="simple&&batchRunning" type="button" class="text-button" :disabled="busy||packagingBusy" @click="action('cancel-batch')">停止后续视频</button>
  <div v-if="selected&&(!grid||selected.errorCode||selected.dispatchPending||ready&&currentTargets.length)" class="video-job-result" :class="{'video-job-result--waiting':!grid&&simple&&running}">
   <h3 v-if="grid">第 {{activeIndex}} 张</h3>
   <h3 v-if="!simple||selected.status!=='succeeded'">{{selected.canRecoverOutput?'视频已生成，尚未完成本地处理':videoStatus[selected.status]??selected.status}}</h3>
   <p v-if="historicalProbe(selected)" class="data-help">历史视频探测 · 冻结凭据版本 {{selected.credentialVersion}}。仅查询原记录，不代表当前Key的能力验证。</p>
   <p v-if="!simple">{{selected.input.seconds}}秒 · {{selected.input.size}} · {{selected.progress}}%</p>
   <p v-else-if="running&&!grid" class="data-help" role="status">已等待 {{Math.max(0,Math.floor((now-selected.createdAt)/1000))}} 秒</p>


   <p v-if="adminProbe" class="data-help">本地记录 {{selected.id}} · 上游任务 {{selected.providerId??'未取得'}} · 上游请求 {{selected.providerRequestId??'未返回'}}</p>
   <p v-if="selected.recoveryAt" role="status" class="data-help">视频读取中断，{{selected.recoveryAt>now?Math.ceil((selected.recoveryAt-now)/1000)+' 秒后自动恢复':'正在重新读取'}}。只查询原任务并补下载，不会重新生成。</p>
   <p v-else-if="selected.errorCode" class="data-error">{{errorMessages[selected.errorCode]??(adminProbe?selected.errorCode:'视频处理未完成，请稍后再试')}}。<span v-if="adminProbe&&selected.providerRequestId">请求编号 {{selected.providerRequestId}}</span></p>
   <small v-if="!simple&&selected.canRecoverOutput">复用原视频，不重新生成。</small>
   <button v-if="!simple&&selected.canRecoverOutput"  class="secondary-button" :disabled="busy||locked" @click="action('recover-output')">取回已生成原片</button>
   <p v-if="adminProbe" class="data-help">Token：{{selected.usage?.totalTokens??'供应商未返回'}}，未返回不代表零费用。</p>
   <div v-if="!historicalProbe(selected)&&(selected.dispatchPending||running)" class="data-actions">
    <button v-if="selected.dispatchPending" class="secondary-button" :disabled="busy||locked" @click="action('dispatch')">{{selected.status==='unknown_provider_state'?'仅查询上游原任务':'重投未提交的队列任务'}}</button>
    <button v-if="running&&!batchRunning" class="text-button" :disabled="busy" @click="action('cancel')">停止生成</button>
   </div>
   <LiveClipEditor v-if="!grid&&selected.editSource" :cuts="sheet?.cuts" :key="selected.id" :job-id="selected.id" :source="selected.editSource" :size="selected.input.size" @saved="adopt" @busy="busy=$event;emit('busy',$event)"/>
   <p v-if="simple&&expiredOutput" class="data-help">视频文件已到期。</p>
   <template v-else-if="selected.output&&selected.status==='succeeded'">
    <h3 v-if="!simple">原始视频（尚未Live Photo封装）</h3>
    <video v-if="!grid" ref="preview" aria-label="原始视频预览" controls playsinline preload="none" :src="imageUrl(selected.output.assetId)"/>
    <p v-if="!grid" class="data-help">实际{{selected.output.video.duration}}秒 · {{selected.output.video.width}}×{{selected.output.video.height}} · <template v-if="!simple">{{selected.output.video.fps}}fps · </template><template v-if="selected.output.cut">封面 {{selected.output.coverFrame?coverTimeSeconds(selected.output.coverFrame)+' 秒':'首帧'}} · </template>有效至{{new Date(selected.output.expiresAt).toLocaleString()}}</p>
    <LiveClipButton v-if="!grid&&sheet&&selected.output.cut" :job="selected" :cuts="sheet.cuts" :disabled="busy||packagingBusy" @busy="setBusy" @saved="composed"/>
    <DownloadLinks v-if="simple ? !selected.input.appleDeliveryMode&&iphoneShortcut : !selected.input.appleDeliveryMode||!iphoneShortcut" :key="selected.id" :asset-ids="[selected.output.assetId]" :disabled="busy||locked" media="video"/>
    <DownloadLinks v-if="iphoneShortcut&&!simple" :key="selected.id+'-shortcut'" :asset-ids="[selected.output.assetId]" :shortcut-video-job-id="selected.id" :disabled="busy||locked"/>
    <component :is="simple&&!delivery?'details':'div'" v-if="selected.kind==='live'&&currentTargets.length" :key="selected.id+'-formats-'+mediaRefresh" class="video-formats">
     <summary v-if="simple&&!delivery">生成手机动态照片（iPhone / Android）</summary>
     <fieldset v-if="delivery" :disabled="busy||packagingBusy">
      <legend>{{currentTargets.includes('ios')?'交付封面':'Android 交付封面'}}</legend>
      <div class="data-actions">
       <button type="button" class="secondary-button" :aria-pressed="coverMode==='source_image'" @click="coverMode='source_image'">使用静态原图</button>
       <button type="button" class="secondary-button" :aria-pressed="coverMode==='video_frame'" @click="captureFrame">使用当前视频帧</button>
      </div>
      <p class="data-help">{{coverMode==='source_image'?'原图作为封面。首帧与原图是否一致需通过预览确认。':`封面时间 ${(coverMs/1000).toFixed(3)} 秒`}}</p>
     </fieldset>
     <p v-if="delivery&&delivery.androidProfile&&delivery.androidProfile!=='google'&&delivery.targets!=='apple'" class="data-help">{{androidProfileLabel[delivery.androidProfile]}}图库未验证，交付通用 Motion Photo 1.0 文件。</p>
     <p v-if="deliveryState" role="status">{{deliveryState}}</p>
     <MediaPackagingPanel v-for="target in currentTargets" :key="target" :video-job-id="selected.id" :target="target" :primary-share="simple&&delivery?.targets==='android'" @android-files="androidFiles=$event" :cover="cover"  :fallback-image-id="delivery?selected.sourceAssetId:undefined" :fallback-video-id="delivery?selected.output.assetId:undefined" :disabled="busy||packagingBusy||(!delivery&&locked)" @busy="packagingState" @state="mediaStates[target]=$event"/>
    </component>
   </template>
  </div>
  <div v-if="simple&&(items.length>1||(!selected&&items.length))" class="data-actions">
   <label>近期视频记录
    <select :value="selected?.id??''" :disabled="busy||loading||packagingBusy" @change="selectOutput(($event.target as HTMLSelectElement).value)">
     <option v-if="!selected" value="" disabled>选择一条视频记录</option>
     <option v-for="item in items" :key="item.id" :value="item.id">{{new Date(item.createdAt).toLocaleString()}} · {{('needsEdit' in item&&item.needsEdit)||('editSource' in item&&item.editSource)?'待剪辑':videoStatus[item.status]??item.status}}</option>
    </select>
   </label>
  </div>
  <LiveBatchDownload v-if="simple&&!inline" :key="selected?.output?.assetId"/>
    <div v-if="selected&&(ready||grid)" class="data-actions" :class="{'result-delivery-actions':simple,'batch-toolbar':grid}">
     <template v-if="grid">
      <small>扫码已选 {{batchSelection.length}} 张 · {{ready?'单张操作对应第 '+activeIndex+' 张':'播放或选择已完成的卡片进行单张操作'}}</small>
      <MobileShareButton media="video" :asset-ids="sharing.map(j=>j.output!.assetId)" show-count :shortcut-video-job-ids="delivery?.targets==='android'?undefined:sharing.map(j=>j.id)" :disabled="busy||packagingBusy||!batchSelection.length" @opened="shareSnapshot=$event?[...batchSelection]:undefined"/>
     </template>
     <template v-if="ready&&selected.output">
     <MobileShareButton v-if="simple&&(!grid||shareAndroid)" :button-label="grid&&shareAndroid?'扫码取 Android 封装':undefined" :asset-ids="shareAndroid?androidFiles:[selected.output.assetId]" :shortcut-video-job-id="iphoneShortcut?selected.id:undefined" :media="shareAndroid?'android':'video'"  :disabled="busy||packagingBusy"/>
     <a class="secondary-button" :href="'/api/v1/assets/'+selected.output.assetId+'/download'" download>{{selected.input.silentLive?'下载静音MP4':'下载原始MP4'}}</a>
     <button v-if="selected.kind==='live'&&!selected.savedWork" :class="simple?'secondary-button':'primary'" :disabled="busy||locked" @click="action('work')" >{{selected.input.silentLive?'保存 Live 为作品':'保存原始视频为作品'}}</button>
     <RouterLink v-if="selected.savedWork" class="secondary-button" to="/app/works">打开我的作品</RouterLink>
     <button v-if="simple&&delivery&&!blocked&&sourceAssetIds?.includes(selected.sourceAssetId)" type="button" class="secondary-button" @click="create(true)">重新生成（计费）<PointPrice :price="unitLabel"/></button>
     </template>
    </div>

  <div v-if="simple&&!selected&&!inline" class="video-empty" :aria-busy="loading">
   <StudioIcon name="image" aria-hidden="true"/>
   <p>{{loading?'正在加载结果':sourceAssetIds&&sourceAssetIds.length>1?'将按顺序生成 '+sourceAssetIds.length+' 张 Live 图':'让这张图片动起来'}}</p>
  </div>
  <template v-if="!simple">
   <h3>最近视频执行记录</h3>
   <p v-if="!items.length">暂无视频执行记录</p>
   <ul class="video-job-history">
    <li v-for="item in items" :key="item.id">
     <button class="text-button" :disabled="busy||loading||packagingBusy" @click="refresh(item.id)">{{adminProbe&&item.modelId?modelTitle(item.modelId):'Live 图'}}<template v-if="adminProbe"> · 冻结凭据版本 {{item.credentialVersion}}{{historicalProbe(item)?'（历史探测）':'（当前Key）'}}</template> · {{item.output?.video.duration??item.input.seconds}}秒 {{item.input.size}} · {{('needsEdit' in item&&item.needsEdit)||('editSource' in item&&item.editSource)?'待剪辑':videoStatus[item.status]??item.status}} · {{new Date(item.createdAt).toLocaleString()}}</button>
    </li>
   </ul>
  </template>
 </section>
</template>
<style scoped>
.video-jobs{min-width:0}
.video-jobs .batch-toolbar>small{flex-basis:100%;line-height:1.5}
.video-jobs .batch-toolbar{padding-top:10px;gap:7px}
.video-jobs .batch-toolbar.data-actions>:is(button,a){padding-inline:10px}
.video-job-result--waiting :deep(.live-progress){width:min(95%,430px)}
.video-jobs fieldset{min-width:0}
.video-jobs label{display:block;margin:12px 0}
.video-jobs input,.video-jobs select{max-width:100%;width:100%;min-width:0}
.video-job-result{margin:16px 0;border-top:1px solid var(--lg-line);padding-top:16px;overflow-wrap:anywhere}
.video-job-result video{display:block;max-width:100%;max-height:600px;border-radius:14px;background:#16131d}
.video-job-history{padding-left:18px;overflow-wrap:anywhere}
.video-jobs--simple h2{margin-bottom:12px}
.video-jobs--simple h2::before{content:'';display:inline-block;width:7px;height:7px;margin-right:9px;border-radius:50%;background:var(--lg-accent-fill);vertical-align:3px}
.video-jobs--simple .video-job-result{margin:0;border:0;padding:0}
.video-jobs--simple video{margin:0 auto}
.video-empty,.video-job-result--waiting{min-height:clamp(250px,52vh,560px);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10px}
.video-empty .icon{width:46px;height:46px;color:var(--lg-muted);stroke-width:1.15}
.video-empty p{margin:0;font-size:clamp(16px,2vw,21px);color:var(--lg-secondary)}
.video-job-result progress{width:min(220px,100%);accent-color:var(--lg-accent)}
.video-formats summary{margin-top:18px;padding:12px 0;border-top:1px solid var(--lg-line);color:var(--lg-accent);cursor:pointer;font-size:13px}
</style>
