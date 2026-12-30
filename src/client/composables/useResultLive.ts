import {computed,onBeforeUnmount,reactive,ref,watch} from 'vue'
import {liveBatchLimit} from '../../shared/live-settings'
import {confirmGenerationStop} from '../services/decision'
import {api,ApiError} from '../services/auth'
import {useAuthStore} from '../stores/auth'
import {getVideo,terminalVideo,type VideoJob,type LiveProgressRow} from '../services/videos'
import type {LiveVariant} from '../../shared/note-delivery'
interface Progress extends LiveProgressRow{imageId:string;id:string;status:string;editSource?:VideoJob['editSource'];size?:string}
export function useResultLive(scope:()=>string|undefined,available:()=>string[],ordered:()=>string[]){
 const auth=useAuthStore(),jobs=ref<Progress[]>([]),versions=ref<LiveVariant[]>([])
 const error=ref(''),dialog=ref<{initial:string[];single:boolean;ids:string[]}>()
 const key=computed(()=>auth.user?.id&&scope()?'result-live:'+auth.user.id+':'+scope():'')
 const composing=ref(false)
 const running=computed(()=>composing.value||jobs.value.some(j=>!terminalVideo(j.status)))
 // Edits can finish out of order. Save in the user's publishing order.
 const selected=computed(()=>ordered().flatMap(id=>versions.value.filter(v=>v.imageId===id)))
 const count=computed(()=>selected.value.filter(v=>v.active).length)
 let turn=0,timer:ReturnType<typeof setTimeout>|undefined
 function store(){
  if(!key.value)return
  try{sessionStorage.setItem(key.value,JSON.stringify({jobs:jobs.value,versions:versions.value}))}catch{}
 }
 function toggle(imageId:string){
  const item=versions.value.find(v=>v.imageId===imageId)
  if(item){item.active=!item.active;store()}
 }
 function open(id?:string){
  const ids=available()
  if(!ids.length||running.value)return
  if(jobs.value.some(j=>j.editSource)){error.value='请先确认当前原片的剪辑，完成后可继续生成。';return}
  const initial=id?[id]:ordered().filter(i=>ids.includes(i)&&!versions.value.some(v=>v.imageId===i))
  dialog.value={ids:id?[id]:ids,single:!!id,initial:initial.length>liveBatchLimit?[]:[...initial]}
 }
 function acceptVideo(video:VideoJob){
  const j=jobs.value.find(item=>item.id===video.id&&item.imageId===video.sourceAssetId)
  if(!j)return false
  if(video.editSource&&video.editSource.expiresAt>Date.now()){
   j.editSource=video.editSource;j.size=video.input.size
  }else if(video.output&&video.output.expiresAt>Date.now()){
   j.editSource=undefined
   versions.value=[...versions.value.filter(v=>v.imageId!==j.imageId),{imageId:j.imageId,jobId:j.id,videoId:video.output.assetId,active:true}]
  }else{j.editSource=undefined;return false}
  j.status='succeeded';j.needsEdit=!!j.editSource;error.value='';store()
  return true
 }
 function submitted(job:VideoJob){
  const allowed=dialog.value?.ids??[]
  dialog.value=undefined
  const list=job.batch?.length?job.batch:[job]
  if(list.some(item=>!item.sourceAssetId||!allowed.includes(item.sourceAssetId))){error.value='已找回另一批视频，请在 Live 图创作中查看。';return}
  jobs.value=list.map(item=>({imageId:item.sourceAssetId!,id:item.id,status:'queued'}))
  store();void refresh()
 }
 async function refresh(recheckFailures=false){
  const current=++turn
  clearTimeout(timer)
  try{
   const pending=jobs.value.filter(j=>!terminalVideo(j.status)||recheckFailures&&(j.status==='failed'||j.status==='unknown_provider_state'||j.editSource))
   if(!pending.length)return
   const head=await getVideo(pending[0].id)
   if(turn!==current)return
   for(const j of jobs.value){
    const info=j.id===head.id?head:head.batch?.find(i=>i.id===j.id)
    if(!info||!pending.includes(j)&&info.status===j.status)continue
    const status=info.status
    Object.assign(j,{createdAt:info.createdAt,updatedAt:info.updatedAt,progress:info.progress,errorCode:info.errorCode,upstreamDone:info.upstreamDone})
    if(!status)continue
    if(status==='succeeded'){
     const video=j.id===head.id?head:await getVideo(j.id)
     if(turn!==current)return
     if(!acceptVideo(video)){j.status='failed';continue}
    }
    j.status=status
   }
   error.value='';store()
  }catch(e){
   if(current!==turn)return
   if(e instanceof ApiError&&[403,404,410].includes(e.status)){
    for(const task of jobs.value)if(!terminalVideo(task.status))task.status='failed'
    store();error.value='实况任务已无法查询。请先在 Live 图创作核对记录，避免重复提交。'
   }else error.value='进度暂时无法读取，稍后自动查询，不会重新提交。'
  }
  finally{if(current===turn&&running.value)timer=setTimeout(()=>void refresh(),error.value?12000:3500)}
 }
 async function stop(){
  const j=jobs.value.find(i=>!terminalVideo(i.status))
  if(!j)return
  const keyAtClick=key.value,batch=jobs.value.length>1
  if(!await confirmGenerationStop(batch?'本批后续视频':'此视频')||key.value!==keyAtClick||batch!==(jobs.value.length>1)||!jobs.value.some(i=>i.id===j.id&&!terminalVideo(i.status)))return
  try{await api('/video-jobs/'+j.id+(batch?'/cancel-batch':'/cancel'),{method:'POST',csrf:auth.csrfToken,body:{}});void refresh()}
  catch(e){error.value=e instanceof Error?e.message:'停止未确认'}
 }
 watch(key,k=>{
  turn++;clearTimeout(timer);composing.value=false;jobs.value=[];versions.value=[];dialog.value=undefined;error.value=''
  if(!k)return
  try{const stored=JSON.parse(sessionStorage.getItem(k)??'null')
   if(stored){jobs.value=stored.jobs;versions.value=stored.versions;if(running.value||jobs.value.some(j=>j.status==='failed'||j.status==='unknown_provider_state'||j.editSource))void refresh(true)}
  }catch{}
 },{immediate:true,flush:'sync'})
 onBeforeUnmount(()=>{turn++;jobs.value=[];clearTimeout(timer)})
 return reactive({dialog,open,submitted,refresh:()=>refresh(true),error,composing,acceptVideo,jobs,versions,selected,count,running,toggle,stop})
}
