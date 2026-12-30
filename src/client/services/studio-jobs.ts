import {shallowRef} from 'vue'
import {api,ApiError} from './auth'
import {useAuthStore} from '../stores/auth'
export const names={wash:'批量洗图',commerce:'电商画布',vision:'商品识图',capture:'批量解析',images:'图片生成','full-note':'整篇生成',single:'图片生成',copywriting:'文案生成',variants:'标题裂变',live:'Live 图创作'}
export interface Ticket{
 id:string;stopping?:number;operation?:string;analysis?:{result?:{inferredPrompt?:string;verdict?:'match'|'different'|'uncertain';findings?:string[];confidence?:number}};taskId?:string;taskKind?:string;taskName?:string;workId?:string;resultId?:string;kind:keyof typeof names;state:string;label:string;error?:string;total:number;done:number;failed:number;charged:number;ahead:number;createdAt:number;updatedAt:number;idleDeadline?:number;pausing?:number;hd?:number;unit?:number
 notes?:{ordinal:number;name?:string;error?:string;state:string;retryAt:number;charged:number;cached:number}[]
}
export const jobs=shallowRef<Ticket[]>([])
interface PersonalLimits {image:number;video:number;jobs:number;queue:number}
export const personalLimits=shallowRef<PersonalLimits>()
export const activeJob=(job:Ticket)=>job.state==='running'||job.state==='queued'
export const progressLabel=(job:Ticket)=>job.stopping?'正在停止，等待当前项结束':job.state==='queued'?(job.kind==='capture'?'正在启动解析':job.ahead?(['single','images','full-note'].includes(job.kind)?'等待出图 · 还需腾出 '+job.ahead+' 个图片位':'排队中 · 前方 '+job.ahead+' 个任务'):'即将开始'):job.label
let revision=0
export function clearJobs(){revision++;jobs.value=[];personalLimits.value=undefined}
export async function refreshJobs(withLimits=false){
 const request=++revision,auth=useAuthStore(),owner=auth.user?.id,epoch=auth.identityEpoch
 if(!owner)return
 const list=await api<{items:Ticket[];limits?:PersonalLimits}>(withLimits?'/jobs?limits=1':'/jobs')
 if(request!==revision||owner!==auth.user?.id||epoch!==auth.identityEpoch||!Array.isArray(list?.items))return
 const previous=jobs.value
 if(withLimits)personalLimits.value=list.limits
 jobs.value=list.items
 const captured=list.items.some(j=>j.kind==='capture'&&previous.some(p=>p.id===j.id&&p.done!==j.done))
 const changed=list.items.some(j=>{
  const before=previous.find(p=>p.id===j.id)
  return (j.kind==='wash'&&j.charged>(before?.charged??0))||
   (before&&activeJob(before)&&(!activeJob(j)||before.done!==j.done))
 })
 if(captured||changed)window.dispatchEvent(new Event('studio-points-changed'))
 if(captured)window.dispatchEvent(new Event('studio-captured'))
}
export function trackTicket(job?:Ticket){
 if(job?.id){revision++;jobs.value=[job,...jobs.value.filter(j=>j.id!==job.id)]}
 void refreshJobs().catch(()=>{})
}
export async function queuedRun<T>(kind:'reverse'|'single'|'copywriting'|'variants',body:Record<string,unknown>,accepted:()=>void,valid:()=>boolean){
 const auth=useAuthStore(),owner=auth.user?.id,epoch=auth.identityEpoch
 let row=await api<Ticket>('/jobs',{method:'POST',csrf:auth.csrfToken,body:{kind,...body}})
 const check=()=>{if(auth.user?.id!==owner||auth.identityEpoch!==epoch||!valid())throw new DOMException('任务已在后台继续','AbortError')}
 check()
 if(!row?.id)throw new Error('提交结果待确认，请先查看后台任务')
 trackTicket(row)
 accepted()
 while(activeJob(row)){
  await new Promise(resolve=>setTimeout(resolve,2000))
  check()
  row=await api<Ticket>('/jobs/'+row.id)
  check()
 }
 trackTicket(row)
 if(!row.resultId)throw new ApiError(409,'JOB_FAILED',row.error||row.label)
 if(kind==='reverse'){
  const prompt=row.analysis?.result?.inferredPrompt
  if(!prompt)throw new Error(row.error||'未取得提示词，请查看任务记录')
  return {prompt} as T
 }
 const path=kind==='variants'?'/hot-titles/variants/':kind==='single'?'/image-creations/runs/':'/copywriting/runs/'
 const result=await api<T>(path+row.resultId)
 check()
 return result
}

export async function queuedEdit<T>(path:string,valid:()=>boolean,wash?:import('../../shared/photo-wash').WashChoice){
 const auth=useAuthStore(),owner=auth.user?.id,epoch=auth.identityEpoch
 const accepted=await api<T&{queueId?:string}>(path+'/execute',{method:'POST',csrf:auth.csrfToken,body:{background:true,...(wash?{wash}:{})}})
 if(!accepted.queueId)return accepted
 const check=()=>{if(!valid()||auth.user?.id!==owner||auth.identityEpoch!==epoch)throw new DOMException('后台任务仍可在队列中查看','AbortError')}
 check()
 trackTicket()
 for(;;){
  const row=await api<Ticket>('/jobs/'+accepted.queueId)
  check()
  if(!activeJob(row)){
   if(row.error)throw new ApiError(409,'JOB_FAILED',row.error)
   return api<T>(path)
  }
  await new Promise(resolve=>setTimeout(resolve,2000))
  check()
 }
}
