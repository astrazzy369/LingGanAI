import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {readBytes} from '../http/body'

const graphql='https://api.cloudflare.com/client/v4/graphql'
const maximumBytes=65536
type Name='workers'|'d1'|'r2'|'queues'|'containers'
type ObjectValue=Record<string,unknown>
export interface CloudflareResource {name:Name;status:'available'|'unconfigured'|'unavailable';metrics:Record<string,number>;source:string;reason?:string}
const object=(value:unknown):ObjectValue=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as ObjectValue:{}
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:undefined
function pick(value:unknown,keys:string[]){const input=object(value),result:Record<string,number>={};for(const key of keys){const n=number(input[key]);if(n!==undefined)result[key]=n}return result}
function row(payload:unknown,dataset:string){const data=object(object(payload).data),accounts=object(data.viewer).accounts;if(!Array.isArray(accounts)||accounts.length!==1)throw new Error('invalid response');const rows=object(accounts[0])[dataset];if(!Array.isArray(rows)||rows.length>1)throw new Error('invalid response');return rows.length?object(rows[0]):null}
export async function read(url:string,token:string,timeout:number,query?:string){
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),timeout)
 try{
  const response=await fetch(url,{method:query?'POST':'GET',redirect:'manual',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(query?{'Content-Type':'application/json'}:{})},...(query?{body:JSON.stringify({query})}:{}),signal:abort.signal})
  if(!response.ok){await response.body?.cancel();throw new Error('telemetry unavailable')}
  const length=response.headers.get('Content-Length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>maximumBytes)){await response.body?.cancel();throw new Error('invalid response')}
  const bytes=await readBytes(response,maximumBytes,abort.signal)
  if(abort.signal.aborted)throw new Error('telemetry timeout')
  const payload=JSON.parse(new TextDecoder().decode(bytes)) as unknown,body=object(payload)
  if(Array.isArray(body.errors)&&body.errors.length||body.errors&&!Array.isArray(body.errors)||body.success===false)throw new Error('telemetry unavailable')
  return payload
 }finally{clearTimeout(timer)}
}

// Scope every query to a configured resource; values are encoded as GraphQL
// string literals, never concatenated as GraphQL syntax. Token goes only in the
// Authorization header to these fixed Cloudflare endpoints. No external errors
// or arbitrary returned fields reach the admin response.
// Wrangler omits UUID separators. Analytics may use either spelling.
export function containerScope(id=''){
 if(!/^[a-f0-9]{32}$/i.test(id))return 'applicationId:'+JSON.stringify(id)
 const uuid=id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
 return 'applicationId_in:'+JSON.stringify([id,uuid])
}
export async function cloudflareTelemetry(env:Env,now=Date.now()){
 const account=env.CF_ACCOUNT_ID,token=env.CF_ANALYTICS_TOKEN,start=new Date(now-86400000).toISOString(),end=new Date(now).toISOString(),literal=JSON.stringify
 const accountQuery=(body:string)=>`query { viewer { accounts(filter:{accountTag:${literal(account)}}) { ${body} } } }`
 const window=`datetime_geq:${literal(start)},datetime_leq:${literal(end)}`
 const configurations:Array<{name:Name;id:string|undefined;source:string;dataset?:string;query?:string;project:(row:ObjectValue)=>Record<string,number>}>= [
  {name:'workers',id:env.CF_WORKER_SCRIPT,source:'Cloudflare GraphQL Workers analytics, last 24 hours',dataset:'workersInvocationsAdaptive',query:accountQuery(`workersInvocationsAdaptive(limit:1,filter:{scriptName:${literal(env.CF_WORKER_SCRIPT??'')},${window}}) { sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 } }`),project:r=>{const metrics={...pick(r.sum,['requests','errors']),...pick(r.quantiles,['cpuTimeP50','cpuTimeP99'])};return {...metrics,...metrics.requests!==undefined&&metrics.requests>0&&metrics.errors!==undefined?{errorRate:metrics.errors/metrics.requests}:{}}}},
  {name:'d1',id:env.CF_D1_DATABASE_ID,source:'Cloudflare GraphQL D1 UTC date buckets intersecting the last 24 hours',dataset:'d1AnalyticsAdaptiveGroups',query:accountQuery(`d1AnalyticsAdaptiveGroups(limit:1,filter:{databaseId:${literal(env.CF_D1_DATABASE_ID??'')},date_geq:${literal(start.slice(0,10))},date_leq:${literal(end.slice(0,10))}}) { sum { readQueries writeQueries rowsRead rowsWritten } }`),project:r=>pick(r.sum,['readQueries','writeQueries','rowsRead','rowsWritten'])},
  {name:'r2',id:env.CF_R2_BUCKET_NAME,source:'Cloudflare GraphQL R2 latest storage snapshot within the last 24 hours',dataset:'r2StorageAdaptiveGroups',query:accountQuery(`r2StorageAdaptiveGroups(limit:1,filter:{bucketName:${literal(env.CF_R2_BUCKET_NAME??'')},${window}},orderBy:[datetime_DESC]) { max { payloadSize objectCount } dimensions { datetime } }`),project:r=>pick(r.max,['payloadSize','objectCount'])},
  {name:'queues',id:env.CF_QUEUE_ID,source:'Cloudflare Queues REST point-in-time backlog',project:r=>pick(r,['backlog_count','backlog_bytes','oldest_message_timestamp_ms'])},
  {name:'containers',id:env.CF_CONTAINER_APPLICATION_ID,source:'Cloudflare GraphQL Containers workload metrics, last 24 hours',dataset:'containersMetricsAdaptiveGroups',query:accountQuery(`containersMetricsAdaptiveGroups(limit:1,filter:{${containerScope(env.CF_CONTAINER_APPLICATION_ID)},${window}}) { sum { cpuTimeSec } max { memory diskUsage } }`),project:r=>({...pick(r.sum,['cpuTimeSec']),...pick(r.max,['memory','diskUsage'])})},
 ]
 const resources:CloudflareResource[]=await Promise.all(configurations.map(async config=>{
  const base={name:config.name,metrics:{},source:config.source}
  if(!account||!token||!config.id)return {...base,status:'unconfigured' as const,reason:'Required server-side analytics credentials or resource scope are not configured'}
  if(!/^[a-fA-F0-9]{32}$/.test(account)||!/^[A-Za-z0-9_-]{10,512}$/.test(token)||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/.test(config.id))return {...base,status:'unavailable' as const,reason:'Invalid server-side telemetry configuration'}
  try{
   const url=config.name==='queues'?`https://api.cloudflare.com/client/v4/accounts/${account}/queues/${encodeURIComponent(config.id)}/metrics`:graphql
   const payload=await read(url,token,await waitMs(env,'monitor'),config.name==='queues'?undefined:config.query)
   const data=config.dataset?row(payload,config.dataset):object(object(payload).result)
   if(!data&&config.name==='containers')return {...base,status:'available' as const}
   const metrics=data?config.project(data):{}
   return Object.keys(metrics).length?{...base,status:'available' as const,metrics}:{...base,status:'unavailable' as const,reason:'No telemetry data returned for this resource'}
  }catch{return {...base,status:'unavailable' as const,reason:'Cloudflare telemetry request failed or returned an unsupported response'}}
 }))
 const available=resources.some(r=>r.status==='available'),workers=resources.find(r=>r.name==='workers')!.metrics,queue=resources.find(r=>r.name==='queues')!.metrics,r2=resources.find(r=>r.name==='r2')!.metrics
 return {available,resources,...!available?{reason:'Cloudflare telemetry is not configured or currently unavailable'}:{},requests:workers.requests??null,errorRate:workers.errorRate??null,cpuTimeMs:null,queueDepth:queue.backlog_count??null,r2Bytes:r2.payloadSize??null}
}
