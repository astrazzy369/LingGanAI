import type {Queue} from '@cloudflare/workers-types'
import type {Env} from '../../src/worker/env'
import {cycle,type CloudUsage,type QueueReading,type Daily} from '../../src/shared/cloud-usage'
import {waitMs} from '../providers/runtime'
import {read,containerScope} from './cloudflare'

type Fields=Record<string,unknown>
const map=(x:unknown):Fields=>x&&typeof x==='object'&&!Array.isArray(x)?x as Fields:{}
function value(n:unknown){
 if(typeof n!=='number'||!Number.isFinite(n)||n<0)throw Error('invalid metric')
 return n
}
async function queue(title:string,binding:unknown):Promise<QueueReading>{
 let timer:ReturnType<typeof setTimeout>|undefined
 try{
  const result=await Promise.race([(binding as Queue).metrics(),new Promise<never>((_,reject)=>{timer=setTimeout(reject,2500)})])
  return {title,count:value(result.backlogCount),bytes:value(result.backlogBytes),
   oldest:result.oldestMessageTimestamp?value(result.oldestMessageTimestamp.getTime()):undefined}
 }catch{return {title,count:null,bytes:null}}
 finally{if(timer!==undefined)clearTimeout(timer)}
}

type History=Omit<CloudUsage,'queues'>
let cached:{scope:string;data:History}|undefined
async function history(env:Env,at:number,account:string,token:string){
 const {start,end,days}=cycle(at)
 const scope=JSON.stringify([start,env.APP_ENV,account,env.CF_WORKER_SCRIPT,env.CF_D1_DATABASE_ID,env.CF_R2_BUCKET_NAME,env.CF_USAGE_QUEUE_IDS,env.CF_CONTAINER_APPLICATION_ID])
 if(cached?.scope===scope&&at>=cached.data.at&&at-cached.data.at<(cached.data.missing.length?60000:900000))return cached.data
 const q=JSON.stringify
 const dates='date_geq:'+q(start)+',date_leq:'+q(days[days.length-1].date)
 const times='datetime_geq:'+q(start+'T00:00:00Z')+',datetime_leq:'+q(new Date(at).toISOString().slice(0,19)+'Z')
 const timeout=Math.min(8000,await waitMs(env,'monitor'))
 const missing:string[]=[]
 async function fetchRows(dataset:string,filter:string,select:string,limit=32,order=''){
  const query='query { viewer { accounts(filter:{accountTag:'+q(account)+'}) { '+dataset+'(limit:'+limit+',filter:{'+filter+'}'+order+') { '+select+' } } } }'
  const payload=await read('https://api.cloudflare.com/client/v4/graphql',token,timeout,query)
  const accounts=map(map(map(payload).data).viewer).accounts
  if(!Array.isArray(accounts)||accounts.length!==1)throw Error('scope')
  const rows=map(accounts[0])[dataset]
  if(!Array.isArray(rows)||rows.length>limit)throw Error('result')
  return rows.map(map)
 }
 async function series(label:string,id:string|undefined,dataset:string,filter:string,select:string,project:(r:Fields)=>Partial<Daily>){
  try{
   if(!id||!(/^[a-zA-Z0-9_.-]+$/.test(id)||label==='队列'&&/^[a-f0-9]{32}(,[a-f0-9]{32}){2}(?:,[a-f0-9]{32},[a-f0-9]{32})?$/.test(id)))throw Error('scope')
   const rows=await fetchRows(dataset,filter,'dimensions { date } '+select)
   if(!rows.length&&label!=='队列'&&label!=='容器')throw Error('no samples')
   const seen=new Map<string,Partial<Daily>>()
   for(const row of rows){
    const date=String(map(row.dimensions).date)
    if(!days.some(d=>d.date===date)||seen.has(date))throw Error('bucket')
    seen.set(date,project(row))
   }
   for(const d of days)Object.assign(d,seen.get(d.date))
  }catch{missing.push(label)}
 }
 const app=env.CF_CONTAINER_APPLICATION_ID
 const queues=env.CF_USAGE_QUEUE_IDS
 const container=containerScope(app)+','+times
 let placements:number|null=null,lastActive:number|null=null,limited=false
 async function activity(){
  if(!app||!/^[a-f0-9]{32}$/.test(app)){missing.push('活动');return}
  try{
   const rows=await fetchRows('containersMetricsAdaptiveGroups',container,'dimensions { placementId datetimeHour } sum { cpuTimeSec }',300,',orderBy:[datetimeHour_DESC]')
   const ids=new Set<string>()
   for(const r of rows){
    const {placementId,datetimeHour}=map(r.dimensions)
    if(typeof placementId!=='string'||!placementId||typeof datetimeHour!=='string'||!Number.isFinite(Date.parse(datetimeHour)))throw Error('invalid activity')
    ids.add(placementId)
   }
   placements=ids.size
   limited=rows.length===300
   if(rows.length)lastActive=Date.parse(String(map(rows[0].dimensions).datetimeHour))
  }catch{missing.push('活动')}
 }
 await Promise.all([
  series('Worker',env.CF_WORKER_SCRIPT,'workersInvocationsAdaptive','scriptName:'+q(env.CF_WORKER_SCRIPT)+','+times,'sum { requests errors }',r=>({requests:value(map(r.sum).requests),errors:value(map(r.sum).errors)})),
  series('D1',env.CF_D1_DATABASE_ID,'d1AnalyticsAdaptiveGroups','databaseId:'+q(env.CF_D1_DATABASE_ID)+','+dates,'sum { rowsRead rowsWritten }',r=>({reads:value(map(r.sum).rowsRead),writes:value(map(r.sum).rowsWritten)})),
  series('R2',env.CF_R2_BUCKET_NAME,'r2StorageAdaptiveGroups','bucketName:'+q(env.CF_R2_BUCKET_NAME)+','+times,'max { payloadSize }',r=>({storage:value(map(r.max).payloadSize)})),
  series('队列',queues,'queueMessageOperationsAdaptiveGroups','queueId_in:'+q(queues?.split(','))+','+times,'sum { billableOperations }',r=>({operations:value(map(r.sum).billableOperations)})),
  series('容器',app,'containersUsageAdaptiveGroups',container,'sum { cpuTimeSec allocatedMemory allocatedDisk txBytes }',r=>({
   cpu:value(map(r.sum).cpuTimeSec),memory:value(map(r.sum).allocatedMemory)/1073741824,
   disk:value(map(r.sum).allocatedDisk)/1e9,out:value(map(r.sum).txBytes)
  })),activity()
 ])
 const data={at,start,end,days,missing:missing.sort(),placements,limited,lastActive}
 cached={scope,data}
 return data
}
export async function usagePanel(env:Env,at:number):Promise<CloudUsage|null>{
 const account=env.CF_ACCOUNT_ID,token=env.CF_ANALYTICS_TOKEN
 if(!account||!/^[a-fA-F0-9]{32}$/.test(account)||!token||!/^[A-Za-z0-9_-]{10,512}$/.test(token)||!env.CF_USAGE_QUEUE_IDS)return null
 const [more,video,ranking,comments,usage]=await Promise.all([
  env.CF_USAGE_QUEUE_IDS.split(',').length===5?Promise.all([queue('创作任务',env.STUDIO_QUEUE),queue('笔记解析',env.CAPTURE_QUEUE)]):[],
  queue('视频任务',env.VIDEO_QUEUE),queue('榜单同步',env.XHS_QUEUE),queue('评论采集',env.XHS_COMMENT_QUEUE),
  history(env,at,account,token)
 ])
 return {...usage,queues:[...more,video,ranking,comments]}
}

