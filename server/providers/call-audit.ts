import {ImageDispatch,eligibleImage} from './image-dispatch'
import {resource} from './resource'
import {acquire} from './concurrency'
import {ProviderError} from './openai'
import {imageDimensions} from './image-dimensions'
import {imageSignature} from '../assets/service'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {estimateTable,type VideoQuote} from '../points/holds'
import {estimateCost} from '../../shared/model-estimate'
import {configOf} from './endpoint'

// Count structured outputs before normalisation. One object with both URL and base64
// is one candidate. Alternative representations of the same result are not added.
export function imageCount(data:any,asyncResult=false):number|null{
 const list=(x:unknown)=>Array.isArray(x)?x:x==null?[]:[x]
 const valid=(s:unknown)=>typeof s==='string'&&s.trim().length>0
 const candidate=(x:any)=>[x,x?.b64_json,x?.base64,x?.url,x?.image_url?.url,x?.image_url].some(valid)
 const count=(x:any)=>list(x).filter(candidate).length
 if(asyncResult){
  const content=data?.data?.content??data?.content
  return Math.max(count(data?.result_urls),count(data?.result_url),count(content?.image_urls),count(content?.image_url),count(data?.images))||
   (Array.isArray(content?.image_urls)&&!content.image_urls.length?0:null)
 }
 const values=[count(data?.data),count(data?.images),candidate(data)?1:0,
  list(data?.output).filter(x=>x?.type==='image_generation_call'&&valid(x.result)).length,
  list(data?.candidates).reduce((n,c)=>n+list(c?.content?.parts).filter(p=>/^image\//i.test((p?.inlineData??p?.inline_data)?.mimeType)&&valid((p?.inlineData??p?.inline_data)?.data)).length,0),
  list(data?.choices).reduce((n,c)=>n+Math.max(count(c?.message?.images),list(c?.message?.content).filter(p=>p?.type==='image_url'&&candidate(p)).length),0)]
 return Math.max(...values)||([data?.data,data?.images].some(x=>Array.isArray(x)&&!x.length)?0:null)
}

type Reason='initial'|'plan_invalid'|'rewrite_title'|'rewrite_body'|'rewrite_topics'|'edit'
export function attemptReason(input?:Record<string,unknown>,edit=false):Reason{
 if(input?.retryTarget==='all')return 'edit'
 if(input?.planningRetry==='1')return 'plan_invalid'
 if(input?.retryTarget==='title'||input?.retryTarget==='topics'||input?.retryTarget==='body')return 'rewrite_'+input.retryTarget as Reason
 return edit?'edit':'initial'
}

// Only store fixed diagnostic categories, never arbitrary upstream text or URLs.
export function transportIssue(error:unknown,aborted:boolean){
 if(aborted)return '客户端请求超时'
 const e=error as {cause?:{code?:string};code?:string;message?:string}
 const description=[e?.cause?.code,e?.code,e?.message].join(' ')
 if(/ECONNRESET|socket hang up|connection reset/i.test(description))return '连接被重置'
 if(/timeout|ETIMEDOUT|timed out/i.test(description))return '网络连接超时'
 if(/ENOTFOUND|EAI_AGAIN|DNS/i.test(description))return '域名解析失败'
 if(/ECONNREFUSED/i.test(description))return '连接被拒绝'
 if(/TLS|CERTIFICATE/i.test(description))return '加密连接失败'
 if(/disconnected|network lost|connection lost/i.test(description))return '连接中断'
 return '网络异常，未收到 HTTP 响应'
}
export function modelAudit(env:Env,user:string,run:string,reason:Reason='initial',video?:VideoQuote,existingAttempt=0){
 const upstream=globalThis.fetch.bind(globalThis)
 let last=existingAttempt,headerSaved=false
 // Evidence writes after dispatch must never cause another generation or invalidate an output.
 async function record(sql:string,...args:(number|string|null)[]){
  try{await env.DB.prepare('UPDATE model_call_attempts SET '+sql+' WHERE run_id=? AND attempt=?').bind(...args,run,last).run()}
  catch{console.warn('MODEL_AUDIT_RESULT_UNAVAILABLE',run,last)}
 }
 const fetcher:typeof fetch=async (input,init)=>{
  if(init?.method!=='POST')return upstream(input,init)
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url)
  const target=await env.DB.prepare(`SELECT p.capability,e.config,m.capabilities_json FROM provider_runs p
   LEFT JOIN community_endpoints e ON e.user_id=p.user_id AND e.version=p.credential_version
   JOIN generation_keys k ON k.user_id=p.user_id AND k.version=p.credential_version AND k.ready=1
   LEFT JOIN provider_models m ON m.user_id=p.user_id AND m.credential_version=p.credential_version AND m.model_id=p.model_id
   WHERE p.id=? AND p.user_id=? AND p.status='submitted'`).bind(run,user).first<{capability:string;config:string|null;capabilities_json:string|null}>()
  const path=target?.capability==='image_edit'?'/images/edits':target?.capability==='image_generation'?'/images/generations':'/chat/completions'
  const opts=JSON.parse(target?.capabilities_json??'{}').options
  const endpoint=opts?.submitPath??(opts?.protocol==='chat-image'?'/chat/completions':opts?.protocol==='async-image'?'/images/generations':path)
  if(!target||url.href!==configOf(target.config).baseUrl+endpoint)
   throw new ProviderError(400,'INVALID_PROVIDER','不支持的模型请求，未提交')
  const gate=path.startsWith('/images/')?new ImageDispatch(env,user,run,init.signal):null
  const work=()=>resource('network',async()=>{
  if(gate)gate.stage='读取模型配置'
  const info=await env.DB.prepare(`SELECT p.provider,p.capability,p.model_id,p.credential_version,s.estimates,s.version
   FROM provider_runs p JOIN store_policy s ON s.id=1 WHERE p.id=? AND p.user_id=? AND p.status='submitted'`)
   .bind(run,user).first<{provider:string;capability:string;model_id:string;credential_version:number;estimates:string;version:number}>()
  if(!info||info.provider!=='openai'||info.capability==='video')throw new AuthError(409,'MODEL_AUDIT_INACTIVE','调用状态已变化，未提交')
  const cost=estimateCost(estimateTable(info.version,info.estimates),info.provider+'|'+info.model_id,info.capability,
   video?Math.min(video.width,video.height):undefined,video?.seconds)
  const image=info.capability==='image_edit'||info.capability==='image_generation'
  const fields=image&&typeof init.body==='string'?JSON.parse(init.body):null
  const n=Number(init.body instanceof FormData?init.body.get('n'):fields?.n)
  const quality=init.body instanceof FormData?init.body.get('quality'):fields?.quality??fields?.resolution??fields?.metadata?.resolution
  const size=video?video.width+'x'+video.height:
   init.body instanceof FormData?init.body.get('size'):fields?.size??(fields?.width?fields.width+'x'+fields.height:
    fields?.metadata?.width?fields.metadata.width+'x'+fields.metadata.height:fields?.aspectRatio??fields?.aspect_ratio??fields?.metadata?.ratio)
  if(init.signal?.aborted)throw new AuthError(504,'MODEL_NOT_SENT','提交前已超时')
  const lane=video||info.capability==='video'?'video':image?'image':info.capability==='vision'?'vision':'text'
  if(gate){
   gate.stage='申请并发位置'
   await gate.log('等待并发',info.provider+' · '+info.model_id)
  }
  try{
   await acquire(env,info.provider,lane,user,run,30000,init.signal??undefined,info.model_id,info.credential_version)
  }catch(e){
   if(gate)throw e
   throw new ProviderError(429,'MODEL_NOT_SENT','供应商并发已满或状态已变化，本次未提交，请稍后再试',false)
  }
  if(init.signal?.aborted)throw new AuthError(504,'MODEL_NOT_SENT','等待期间超时，未提交')
  if(gate){
   await gate.log('取得并发位置')
   await gate.lock()
   gate.stage='写入提交凭证'
  }
  const previousAttempt=gate?0:last
  const row=await env.DB.prepare(`INSERT INTO model_call_attempts(run_id,attempt,operation,reason,policy_version,estimate_micros,requested_images,requested_size,quality,started_at,outcome)
   SELECT p.id,1+COALESCE((SELECT MAX(attempt) FROM model_call_attempts WHERE run_id=p.id),0),?,?,?,?,?,?,?,?,'dispatching'
   FROM provider_runs p WHERE p.id=? AND p.user_id=? AND p.status='submitted'
   ${gate?"AND "+eligibleImage+" AND EXISTS(SELECT 1 FROM image_dispatch_gate WHERE id=1 AND token=? AND available>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)+1000)":''}
   AND NOT EXISTS (SELECT 1 FROM model_call_attempts a WHERE a.run_id=p.id AND (a.attempt>? OR a.outcome='dispatching'))
   AND NOT EXISTS (SELECT 1 FROM image_guard_state g WHERE g.provider=p.provider AND g.model=p.model_id AND g.paused=1 AND p.capability IN ('image_edit','image_generation')) RETURNING attempt`)
   .bind(path,reason,info.version,Number.isSafeInteger(cost)?cost:null,image&&Number.isSafeInteger(n)&&n>0?n:null,
    typeof size==='string'&&/^\d{1,5}[x:*]\d{1,5}$/.test(size)?size:null,
    typeof quality==='string'&&/^(auto|low|medium|high|standard|hd|[124]k)$/i.test(quality)?quality:null,Date.now(),run,user,...(gate?[Date.now(),gate.token]:[]),previousAttempt).first<{attempt:number}>()
  if(!row&&await env.DB.prepare('SELECT 1 FROM model_call_attempts WHERE run_id=? LIMIT 1').bind(run).first())
   throw new AuthError(409,'MODEL_NOT_SENT','已有提交记录，请等待原请求结果')
  if(!row&&image)throw new AuthError(409,'IMAGE_MODEL_PAUSED','图片模型暂停或调用已结束，未提交')
  if(!row)throw new AuthError(409,'MODEL_AUDIT_INACTIVE','调用状态已变化，未提交')
  last=row.attempt
  if(init.signal?.aborted){
   await record("outcome='aborted',responded_at=?",Date.now())
   throw new AuthError(504,'MODEL_NOT_SENT','提交前已超时')
  }
  try{
   if(gate)gate.sent=true
   const pending=upstream(input,init)
   const released=gate?Promise.all([gate.release(),gate.log('生成中','已调用上游，等待响应')]):undefined
   const response=await pending
   await released
   await record("outcome='http',http_status=?,responded_at=?",response.status,Date.now())
   return response
  }catch(error){
   await gate?.release()
   await record('outcome=?,responded_at=?,transport_issue=?',init.signal?.aborted?'timeout':'network',Date.now(),transportIssue(error,!!init.signal?.aborted))
   try{
    await env.DB.prepare("UPDATE image_run_trace SET metadata=json_set(metadata,'$.connectionError',?) WHERE run_id=? AND json_type(metadata)='object'")
     .bind(transportIssue(error,!!init.signal?.aborted),run).run()
   }catch{/* The failed transport remains authoritative. */}
   throw error
  }
  })
  if(gate)return gate.execute(work)
  return work().catch(error=>{
   if(error?.code==='RESOURCE_QUEUE_TIMEOUT')throw new ProviderError(429,'MODEL_NOT_SENT','本机连接额度已满，未发出请求',false)
   throw error
  })
 }
 async function dimensions(input:Uint8Array|string){
  try{
   if(!last)return
   const bytes=typeof input==='string'?Uint8Array.from(atob(input.slice(0,131072)),c=>c.charCodeAt(0)):input
   const type=['image/png','image/jpeg','image/webp','image/gif','image/avif'].find(t=>imageSignature(bytes,t))
   const size=type&&imageDimensions(bytes,type)
   if(size)await record('returned_size=?',size.width+'x'+size.height)
  }catch{/* Incomplete or unsupported header. No content is retained. */}
 }
 async function delivery(d:import('./text-stream').Delivery,unsafe?:(value:string)=>Promise<boolean>){
  if(!last)return
  await record('text_mode=?,first_text_at=?,last_data_at=?,text_end_at=?,transport_issue=COALESCE(transport_issue,?)',d.mode,d.first,d.last,d.end,d.issue)
  if(d.requestId&&!headerSaved){
   if(unsafe&&await unsafe(d.requestId))return
   try{await env.DB.prepare("UPDATE provider_runs SET provider_request_id=? WHERE id=? AND user_id=? AND provider_request_id IS NULL AND status='submitted'").bind(d.requestId,run,user).run();headerSaved=true}
   catch{console.warn('MODEL_HEADER_NOT_SAVED',run)}
  }
 }
 return {fetcher,dimensions,delivery,images:async (data:unknown,asyncResult=false)=>{
  try{
   const count=imageCount(data,asyncResult)
   if(!last||count==null)return
   // Record once, in observation order, without re-counting duplicate callbacks.
   await env.DB.batch([
    env.DB.prepare('UPDATE model_call_attempts SET returned_images=? WHERE run_id=? AND attempt=? AND returned_images IS NULL').bind(count,run,last),
    env.DB.prepare(` INSERT INTO image_guard_state(provider,model,streak,paused,last_run,updated)
 SELECT provider,model_id,m.returned_images>coalesce(m.requested_images,1),0,m.run_id,m.started_at
 FROM provider_runs JOIN model_call_attempts m ON m.run_id=provider_runs.id WHERE changes()=1 AND m.run_id=? AND m.attempt=? AND capability IN ('image_generation','image_edit')
 ON CONFLICT(provider,model) DO UPDATE SET
 streak=CASE WHEN excluded.streak=1 THEN image_guard_state.streak+1 ELSE 0 END,
 last_run=excluded.last_run,updated=excluded.updated
 WHERE image_guard_state.paused=0`).bind(run,last),
    env.DB.prepare(`UPDATE image_guard_state SET paused=1 WHERE last_run=? AND (SELECT stop FROM image_guard_policy) BETWEEN 1 AND streak`).bind(run),
    env.DB.prepare(`INSERT OR IGNORE INTO image_return_alerts(run_id,created_at)
     SELECT run_id,? FROM model_call_attempts WHERE run_id=? AND attempt=? AND returned_images>coalesce(requested_images,1)`).bind(Date.now(),run,last)
   ])
  }
  catch{console.warn('MODEL_AUDIT_COUNT_UNAVAILABLE',run,last)}
 }}
}
