import {createEndpoint,configOf,type Endpoint} from './endpoint'
import {watchDelivery} from '../recovery/checkpoint'
import {streamForModel} from './text-transport'
import type {Vendor} from '../../shared/model-billing'
import {ProviderError,OpenAIClient,type ModelInfo} from './openai'
import {cnyMicros} from '../videos/receipt'
import type {Env} from '../../src/worker/env'

// Discovery can show unsupported entries, but they cannot be bound or probed.
export function directoryOnly(v:string,id:string,protocol?:string){
 if(v!=='openai')return true
 return protocol==='openai-video'||/(?:^|[._-])(?:sora|audio|tts|transcribe|whisper|embedding|moderation|realtime|rerank)(?:[._-]|$)/i.test(id)
}
// Discovery never filters by model name, family or supported generation protocol.
export async function listModels(v:Vendor,key:string,timeout:number,secrets:readonly string[],send?:typeof fetch,endpoint?:Endpoint):Promise<ModelInfo[]>{
 if(v!=='openai')throw new ProviderError(400,'INVALID_PROVIDER','未支持的服务商')
 const client=new OpenAIClient(key,send,secrets,undefined,timeout,undefined,v)
 client.endpoint=async()=>endpoint
 const rows=await client.models()
 if(!rows.length)throw new ProviderError(502,'EMPTY_MODEL_LIST','供应商返回空清单，已保留此前的模型')
 return rows
}
export function generationClient(v:Vendor,env:Env,user:string,id:string,key:string,send:typeof fetch,secrets:readonly string[],reserve:(n:number)=>Promise<void>,ms:number,download:number){
 if(v!=='openai')throw new ProviderError(400,'INVALID_PROVIDER','未支持的服务商')
 const client=new OpenAIClient(key,send,secrets,reserve,ms,download,v)
 let cached:Endpoint|undefined
 client.endpoint=async()=>{
  if(cached)return cached
  const route=await env.DB.prepare(`SELECT e.config,m.capabilities_json,p.capability FROM provider_runs p
    JOIN generation_keys k ON k.user_id=p.user_id AND k.version=p.credential_version AND k.ready=1
    LEFT JOIN community_endpoints e ON e.user_id=p.user_id AND e.version=p.credential_version
    LEFT JOIN provider_models m ON m.user_id=p.user_id AND m.credential_version=p.credential_version AND m.model_id=p.model_id
    WHERE p.id=? AND p.user_id=? AND p.status='submitted'`).bind(id,user).first<{config:string|null;capabilities_json:string|null;capability:string}>()
  if(!route)throw new ProviderError(409,'CREDENTIAL_CHANGED','接口凭据或任务已变化')
  const caps=JSON.parse(route.capabilities_json??'{}')
  if(caps.enabled===false||caps.options&&!caps.options.purposes.includes(route.capability))throw new ProviderError(409,'UNSUPPORTED_CAPABILITY','模型未启用或用途不兼容')
  cached=createEndpoint(env,configOf(route.config),key,send,caps.options)
  return cached
 }
 client.saveTask=async(task,options)=>{
  await env.DB.batch([
   env.DB.prepare('INSERT INTO community_image_tasks(run_id,task_id,options,created_at) VALUES(?,?,?,?)').bind(id,task,JSON.stringify(options),Date.now()),
   env.DB.prepare("INSERT INTO image_run_trace(run_id,metadata) VALUES(?,json_object('task',?)) ON CONFLICT(run_id) DO UPDATE SET metadata=json_set(metadata,'$.task',?)").bind(id,task,task),
   env.DB.prepare("UPDATE provider_runs SET provider_request_id=? WHERE id=? AND user_id=?").bind(task,id,user)
  ])
  await watchDelivery(env,id,'task')
 }
 client.streamFor=async model=>(await client.endpoint())?.options?.stream??streamForModel(env,model)
 // Only authoritative per-request amounts. Never apportion a provider's daily total.
 const capture=async(ref:string|null,usage:unknown)=>{
  const amount=cnyMicros(usage)
  if(amount==null)return
  await env.DB.prepare(`UPDATE provider_runs SET billing_request=?,charge_cny_micros=?,charge_basis='receipt',provider_finished_at=?
    WHERE id=? AND user_id=? AND provider=? AND status='submitted' AND charge_cny_micros IS NULL`)
    .bind(ref||'local:'+id,amount,Date.now(),id,user,v).run().catch(()=>{/* Do not retry a delivered request. */})
 }
 client.recordUsage=async(u,requestId)=>{
  await capture(requestId,u)
  const text=u?.input_tokens_details?.text_tokens,image=u?.input_tokens_details?.image_tokens,output=u?.output_tokens
  if([text,image,output].every(x=>Number.isSafeInteger(x)&&x>=0)&&text+image===u.input_tokens&&text+image+output===u.total_tokens)
   await env.DB.prepare("INSERT OR IGNORE INTO official_image_usage SELECT id,? FROM provider_runs WHERE id=? AND user_id=? AND provider='openai'").bind(JSON.stringify({text,image,output}),id,user).run().catch(()=>{ /* Retain delivery when usage capture is unavailable. */ })
 }
 return client
}
