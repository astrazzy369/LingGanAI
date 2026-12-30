import type {ModelOptions} from '../../shared/custom-api'
import {recoverBoardVideos} from './video-recovery'
import {submitCanvasVideo,readCanvasVideo,type VideoPayload} from './video-provider'
import {mergeCanvasReference} from '../prompts/canvas-h3'
import {generationClient} from '../providers/channels'
import {billingModule} from '../../shared/billing-modules'
import {containsSystemEcho} from '../providers/system-echo'
import {compileSkills,loadCanvasSkills,skillContext} from '../prompts/skills'
import {saveOptions} from '../providers/image-options'
import {modelAudit} from '../providers/call-audit'
import type {Env} from '../../src/worker/env'
import {validSessionSql} from '../auth/repository'
import {accessFor,createAuth} from '../auth/http'
import {AuthError} from '../auth/errors'
import {ProviderRepository} from '../providers/repository'
import {allowedModel} from '../../shared/model-limits'
import {checkPersonalModel,tariff} from '../points/model-billing'
import {releaseDue} from '../points/holds'
import {reserveDaily} from '../points/daily-safety'
import {ProviderError,providerUsage} from '../providers/openai'
import {runtime} from '../providers/runtime'
import {containsAnySecret,runSecretReader} from '../providers/secrets'
import {readJson} from '../http/body'

const canvasFeature=(cap:unknown)=>cap==='video'?'canvasVideo':cap==='image_generation'||cap==='image_edit'?'canvasImage':'canvasText'
export type Actor={modules?:import('../../shared/module-access').MemberModule[];user:string;session:string;live:boolean}
const conflict=()=>new AuthError(409,'CANVAS_CHANGED','画布模型或凭据已变更，请刷新后重新确认')
const forbidden=()=>new AuthError(403,'CANVAS_FORBIDDEN','画布授权已失效，请重新登录')
type Route={route:string;channel:string;options?:ModelOptions;model:string;displayName?:string;version:number;provider:import('../../shared/model-billing').Vendor;points:number;listPoints:number}
const caps=['text','vision','image_generation','image_edit','video']
function publicRoute({route,model,displayName,channel,points,listPoints,options:o}:Route){
 return {route,model,displayName,channel,points,listPoints,options:o&&{
  maxImages:o.maxImages,purposes:o.purposes,ratios:o.ratios,qualities:o.qualities,seconds:o.seconds,
  firstLast:o.firstLast,videoReference:o.videoReference,audioReference:o.audioReference,textToVideo:o.textToVideo,promptStyle:o.promptStyle
 }}
}
async function digest(value:unknown){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function catalog(env:Env,actor:Actor,editor=false){
 const {user}=actor
 const [state,current,timing]=await Promise.all([new ProviderRepository(env,user).modelState(),tariff(env),runtime(env)])
 const routes=new Map<string,Route>(),all=new Map<string,Route[]>()
 for(const m of state.mappings){
  if(actor.modules&&!actor.modules.includes(canvasFeature(m.purpose)))continue
  if(!m.usable||!caps.includes(m.purpose)||!allowedModel(state.policy.limits,m.purpose,m.modelId))continue
  if(m.provider!=='openai'||m.purpose==='video'&&(!actor.live||!m.options?.purposes.includes('video')))continue
  const route=await digest([user,m.credentialVersion,m.modelId])
  const item:Route={route,model:m.modelId,channel:m.keyName||'个人 API',options:m.options,displayName:m.displayName,version:m.credentialVersion,provider:m.provider,points:0,listPoints:0}
  if(!routes.has(m.purpose))routes.set(m.purpose,item)
  if(!all.has(m.purpose))all.set(m.purpose,[])
  all.get(m.purpose)!.push(item)
 }
 const profile=await digest([user,...all,current.version,state.policy.version])
 const choices=Object.fromEntries([...routes].map(([k,v])=>[k,publicRoute(v)]))
 const alternatives=Object.fromEntries([...all].map(([k,list])=>[k,list.map(publicRoute)]))
 return {routes,all,current,summary:{profile,choices,alternatives,...(editor?{videoPrices:{}}:{}),charging:false,timeout:timing.times.video},times:timing.times}
}
function bytes(v:unknown){
 if(typeof v!=='string'||!v.length||v.length>14e6)throw conflict()
 const raw=atob(v)
 return {bytes:Uint8Array.from(raw,c=>c.charCodeAt(0)),contentType:raw.startsWith('\x89PNG')?'image/png':'image/jpeg'}
}
export async function recoverCommerce(env:Env){
 if(env.COMMUNITY_OFFLINE==='0')await recoverBoardVideos(env,readCanvasVideo)
 // Keep a record of uncertain operations. There is no fallback provider for old requests.
 await env.DB.prepare(`UPDATE provider_runs SET status='unknown_provider_state',updated_at=?,error_code='CANVAS_TIMEOUT'
 WHERE feature='commerce' AND status='submitted' AND deadline_at<?`).bind(Date.now(),Date.now()).run()
}
// Invoked only from the authenticated renderer. Recheck membership and the quoted binding on every step.
export async function commerceModel(request:Request,env:Env,canvas?:VideoPayload,ticket?:string){
 const b=await readJson(request,40*1024*1024)
 const {user,session,action,capability,operation}=b
 if(typeof user!=='string'||typeof session!=='string')throw forbidden()
 const u=await env.DB.prepare(`SELECT id,role,membership_tier AS membershipTier,membership_expires_at AS membershipExpiresAt FROM member_access WHERE id=? AND ${validSessionSql()}`)
 .bind(user,session,user,Date.now()).first<{id:string;role:'admin'|'user';membershipTier:import('../../shared/membership').MembershipTier;membershipExpiresAt:number|null}>()
 if(!u)throw forbidden()
 const access=await accessFor(createAuth(request,env),u)
 if(!access.includes('canvas')||action==='send'&&!access.includes(canvasFeature(capability))||((action!=='send'||capability==='video')&&!access.includes('live')))throw forbidden()
 if((capability==='video')!==!!canvas)throw conflict()
 if(action!=='send'||typeof operation!=='string'||!/^[0-9a-f]{64}$/.test(operation)||typeof capability!=='string'||!caps.includes(capability))throw conflict()
 const checkStop=async()=>{
  if(await env.DB.prepare("SELECT 1 FROM studio_jobs WHERE user_id=? AND kind='commerce' AND state='running' AND stop_requested=1 AND (? IS NULL OR id=?)").bind(user,ticket??null,ticket??null).first())throw new AuthError(409,'CANVAS_STOPPED','已停止后续生成')
 }
 await checkStop()
 const {routes,all,current,summary,times}=await catalog(env,{user,session,modules:access,live:access.includes('live')})
 const route=b.route?all.get(capability)?.find(m=>m.route===b.route):routes.get(capability)
 if(!route||route.model!==b.model||summary.profile!==b.profile)throw conflict()
 const repo=new ProviderRepository(env,user)
 const key=await repo.secret(await repo.credential(route.version))
 const readSecrets=runSecretReader(env,user)
 let secrets=await readSecrets([key])
 const unsafe=async(value:unknown)=>{secrets=await readSecrets(secrets);return containsAnySecret(value,secrets)}
 const id=crypto.randomUUID(),now=Date.now()
 const timeout=canvas?Math.max(300,route.options?.timeoutSeconds||times.video)*1000:times[capability==='image_edit'?'edit':capability==='image_generation'?'image':capability==='vision'?'vision':'copy']*1000
 const queued=env.promptPins?null:await env.DB.prepare("SELECT prompt_pins FROM studio_jobs WHERE user_id=? AND session_id=? AND kind='commerce' AND state='running' AND (? IS NULL OR id=?) LIMIT 1").bind(user,session,ticket??null,ticket??null).first<{prompt_pins:string|null}>()
 const pins=env.promptPins??(queued?JSON.parse(queued.prompt_pins??'{}'):undefined)
 const image=capability==='image_edit'||capability==='image_generation'
 // Store only the text projection. Never log upload bytes, data URLs or attachment URLs.
 const canvasSource=typeof b.prompt==='string'?[{role:'user',content:b.prompt}]:
  Array.isArray(b.prompt)?b.prompt.map(m=>({role:m?.role,content:typeof m?.content==='string'?m.content:
   Array.isArray(m?.content)?m.content.map((p:any)=>p?.type==='text'?p.text:'[图片附件]').join('\n'):''})):[]
 const serialized=JSON.stringify(canvasSource)
 const release=await loadCanvasSkills(env.DB,pins),context=skillContext('commerce',capability,canvas&&route.options?.promptStyle==='h3'?'minimax-h3-wenxi':route.model,{})
 const compiled=compileSkills(release,context,image?canvasSource:[])
 const recordable=compiled.trace?.parts&&canvasSource.length&&new TextEncoder().encode(serialized).length<120000&&
  !/data:image\/[^;]+;base64,/i.test(serialized)&&!containsAnySecret(canvasSource,secrets)
 const snapshot={skills:compiled.trace,...(recordable?{canvasSource,messages:image?compiled.messages:[...compiled.messages,...canvasSource]}:{})}
 const prefix=compiled.messages[0]?.content
 if(prefix){
  if(prefix.length>8000)throw new AuthError(400,'INVALID_SKILL','画布技能过长，请精简')
  if(canvas&&route.options?.promptStyle==='h3'&&typeof b.prompt==='string'&&b.prompt.startsWith('{'))b.prompt=mergeCanvasReference(b.prompt,prefix)
  else if(image&&typeof b.prompt==='string')b.prompt=compiled.messages.map(m=>m.content).join('\n')
  else if(Array.isArray(b.prompt))b.prompt=[...compiled.messages,...b.prompt]
  else if(typeof b.prompt==='string')b.prompt=prefix+'\n'+b.prompt
 }
 const saved=await env.DB.prepare(`INSERT INTO provider_runs(billing_module,id,user_id,provider,model_id,credential_version,kind,capability,feature,idempotency_key,input_fingerprint,status,deadline_at,created_at,updated_at,tariff_version,prompt_snapshot_json)
 SELECT ?,?,?,?,?,?,'text',?,'commerce',?,?,'submitted',?,?,?,?,?
 WHERE ${validSessionSql()} AND (SELECT MAX(version) FROM model_tariffs)=?
 ON CONFLICT(user_id,idempotency_key) DO NOTHING`)
 .bind(billingModule('commerce',capability),id,user,route.provider,route.model,route.version,capability,'commerce:'+operation,operation,now+timeout+60000,now,now,current.version,JSON.stringify(snapshot),session,user,now,current.version).run()
 if(!saved.meta.changes)throw new AuthError(409,'CANVAS_DUPLICATE','任务已登记或模型配置已变更，未重复提交')
 let sent=false,returned=false
 try{
  await checkPersonalModel(env,user,id)
  const reserve=async(tokens=0)=>{
   await checkStop()
   await reserveDaily(env,user,{model_calls:1,...(tokens?{output_tokens:tokens}:{})})
   sent=true
  }
  if(canvas){
   if(!route.options||typeof b.prompt!=='string')throw conflict()
   return await submitCanvasVideo(env,{user,id,version:route.version,model:route.model,options:route.options},canvas,b.prompt,operation,reserve)
  }
  const audit=modelAudit(env,user,id)
  const api=generationClient(route.provider,env,user,id,key,audit.fetcher,secrets,reserve,timeout,times.imageFetch*1000)
  api.onImages=audit.images
  api.onDelivery=delivery=>audit.delivery(delivery,unsafe)
  let candidates:any[]=[]
  let content:string,usage,ref
  if(capability==='text'||capability==='vision'){
   if(!Array.isArray(b.prompt))throw conflict()
   const reply=await api.chat(route.model,b.prompt,4096)
   if(prefix&&containsSystemEcho({text:reply.content},compiled))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','已阻止输出系统规则')
   content=reply.content;usage=reply.usage;ref=reply.providerRequestId
  }else{
   if(typeof b.prompt!=='string'||typeof b.size!=='string'||!/^\d{3,4}x\d{3,4}$/.test(b.size))throw conflict()
   const sources=Array.isArray(b.sources)?b.sources.map(bytes):[]
   if(Boolean(sources.length)!==(capability==='image_edit'))throw conflict()
   const reply=await api.image(route.model,b.prompt,sources,b.size)
   candidates=reply.data?.data??[]
   content=reply.data?.data?.[0]?.b64_json;usage=providerUsage(reply.data?.usage);ref=reply.providerRequestId
   if(typeof content==='string')await audit.dimensions(content)
  }
  if(await unsafe([ref,content,candidates]))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','已阻止含敏感信息的响应')
  if(!content)throw new AuthError(502,'CANVAS_EMPTY','模型未返回可用内容')
  returned=true
  const end=Date.now()
  await env.DB.prepare(`UPDATE provider_runs SET status='succeeded',provider_request_id=?,input_tokens=?,output_tokens=?,total_tokens=?,output_count=1,updated_at=?,completed_at=?,latency_ms=? WHERE id=? AND user_id=?`)
   .bind(ref??null,usage.inputTokens,usage.outputTokens,usage.totalTokens,end,end,end-now,id,user).run()
  await releaseDue(env,id).catch(()=>{})
  if(candidates.length>1)await saveOptions(env,user,id,route.version,candidates,secrets,String(b.size).replace('x',':')).catch(()=>console.warn('IMAGE_OPTIONS_UNAVAILABLE',id))
  return Response.json({content,usage,providerRequestId:ref})
 }catch(e){
  const error=e instanceof ProviderError?e:null
  const safeId=error?.providerRequestId&&!await unsafe(error.providerRequestId).catch(()=>true)?error.providerRequestId:null
  const reason=e instanceof AuthError?e.code:error?.code
  const accepted=image&&sent&&!['IMAGE_PROVIDER_FAILED','UNSAFE_PROVIDER_RESPONSE'].includes(reason??'')&&
   await env.DB.prepare("SELECT task_id FROM community_image_tasks WHERE run_id=?").bind(id).first<string>('task_id')
  const uncertain=!!accepted||returned||sent&&(!error||error.uncertain)&&!(e instanceof AuthError&&e.code==='VIDEO_REQUEST_REJECTED')
  await env.DB.prepare(`UPDATE provider_runs SET status=?,provider_request_id=?,error_code=?,updated_at=?,completed_at=? WHERE id=? AND user_id=? AND status='submitted'`)
   .bind(uncertain?'unknown_provider_state':'failed',accepted||safeId,reason??'CANVAS_FAILED',Date.now(),Date.now(),id,user).run()
  if(accepted)return Response.json({pendingImage:true})
  if(!uncertain)await releaseDue(env,id)
  if(!sent&&e instanceof AuthError){
   // Retry is safe only when the supplier request never left this process.
   await env.DB.prepare("UPDATE provider_runs SET idempotency_key='commerce-denied:'||id WHERE id=? AND user_id=? AND status='failed' AND feature='commerce'").bind(id,user).run()
   return Response.json({notSent:true,reason:e.code,message:e.message},{status:e.status})
  }
  throw e
 }
}
