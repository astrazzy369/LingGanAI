import {saveManual} from './manual'
import {readModelBudget,saveModelBudget} from './budget'
import {threeStages} from '../prompts/observation'
import {runtimeHttp} from './runtime-http'
import {handleClassification} from './classification'
import {handleModelLimits} from './limits'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys,string} from '../business/schema'
import {ProviderRepository,expectedVersion} from './repository'
import {modelId} from './openai'
import {validSessionSql} from '../auth/repository'
export async function handleProviders(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname,isAdmin=path==='/api/v1/admin/model-catalog'
 if(path==='/api/v1/admin/model-classification')return handleClassification(request,env,requestId)
 if(path==='/api/v1/admin/runtime-settings')return runtimeHttp(request,env,requestId)
 if(path==='/api/v1/admin/model-limits')return handleModelLimits(request,env,requestId)
 if(!path.startsWith('/api/v1/providers')&&!isAdmin)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth,isAdmin),method=request.method
 if(!['GET','HEAD'].includes(method))validateOrigin(request,env)
 if(path==='/api/v1/providers/budget'){
  if(method==='GET')return json(requestId,200,await readModelBudget(env,session.user.id))
  if(method!=='PUT')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  const input=await readJson(request)
  keys(input,['dailyLimit'])
  await auth.throttle('provider-settings',session.user.id,60,600000)
  return json(requestId,200,await saveModelBudget(env,session.user.id,session.sessionId,input.dailyLimit))
 }
 const repo=new ProviderRepository(env,session.user.id,session.sessionId);let result:unknown
 const scoped=(id:unknown)=>new ProviderRepository(env,session.user.id,session.sessionId,id===undefined?undefined:string(id,100,true)),queryId=url.searchParams.get('credentialId')??undefined
 if(path==='/api/v1/providers/history'&&method==='GET'){
  const page=(key:string,def:number,max:number)=>Math.max(0,Math.min(max,Math.floor(Number(url.searchParams.get(key)))||def))
  const [count,rows]=await env.DB.batch([
   env.DB.prepare('SELECT count(*) total FROM provider_runs WHERE user_id=?').bind(session.user.id),
   env.DB.prepare('SELECT id,model_id modelId,feature,capability,credential_version credentialVersion,created_at createdAt,status,latency_ms latencyMs,error_code errorCode,provider_request_id providerRequestId,input_tokens inputTokens,output_tokens outputTokens,total_tokens totalTokens,output_count outputCount,charge_cny_micros micros FROM provider_runs WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').bind(session.user.id,page('limit',50,100),page('offset',0,1000000))
  ])
  result={total:(count.results[0] as {total:number}).total,items:rows.results}
 }
 else if(path==='/api/v1/providers/openai/models/manual'&&['PUT','DELETE'].includes(method)){
  const b=await readJson(request)
  keys(b,['credentialId','credentialVersion','modelId','name','enabled','makeDefault','previousId','options'])
  await auth.throttle('provider-settings',session.user.id,60,600000)
  result=await saveManual(scoped(b.credentialId),b,method==='DELETE')
 }
 else if(path==='/api/v1/providers'&&method==='GET')result={...await scoped(queryId).status(),threeStages:await threeStages(env.DB)}
 else if(path==='/api/v1/providers/openai/credentials'&&method==='POST'){const input=await readJson(request);keys(input,['name','key','idempotencyKey','baseUrl','auth','mediaHosts']);await auth.throttle('provider-settings',session.user.id,60,600000);result=await repo.createKey(input.name,input.key,input.idempotencyKey,'openai',input)}
 else if(path==='/api/v1/providers/openai/credential'&&method==='PUT'){const input=await readJson(request);keys(input,['key','expectedVersion','credentialId','baseUrl','auth','mediaHosts']);result=await scoped(input.credentialId).setKey(input.key,expectedVersion(input.expectedVersion),input)}
 else if(path==='/api/v1/providers/openai/credential'&&method==='DELETE'){const input=await readJson(request);keys(input,['expectedVersion','credentialId']);result=await scoped(input.credentialId).removeKey(expectedVersion(input.expectedVersion))}
 else if((path==='/api/v1/providers/openai/models/refresh'||path==='/api/v1/providers/openai/test')&&method==='POST'){
  const input=await readJson(request);keys(input,['credentialId'])
  await auth.throttle('provider-models',session.user.id,20,600000)
  result=await scoped(input.credentialId).refresh('openai')
 }
 else if(path==='/api/v1/providers/openai/models'&&method==='GET')result=await scoped(queryId).models()
 else if(path==='/api/v1/providers/openai/model-bindings'&&method==='PUT'){
  const input=await readJson(request);if(input.group!==undefined){
   keys(input,['group','models','expectedVersions'])
   result=await repo.replaceGroupBindings(input.group,input.models,input.expectedVersions)
  }else{
   keys(input,['purpose','models','expectedVersion'])
   result=await repo.replaceBindings(input.purpose,input.models,expectedVersion(input.expectedVersion))
  }
 }
 else if(path==='/api/v1/providers/openai/model-mapping'&&method==='PUT'){const input=await readJson(request);keys(input,['purpose','modelId','expectedVersion','credentialVersion','directUse']);if(input.directUse!==undefined&&typeof input.directUse!=='boolean')throw new AuthError(400,'INVALID_INPUT','模型使用方式无效');result=await repo.map(input.purpose,input.modelId,expectedVersion(input.expectedVersion),input.credentialVersion,input.directUse===true)}
 else if(isAdmin&&method==='GET')result=(await env.DB.prepare('SELECT model_id AS modelId,display_name AS name,evidence_note AS evidenceNote,version,enabled,updated_at AS updatedAt FROM provider_model_catalog ORDER BY model_id LIMIT 1000').all()).results
 else if(isAdmin&&method==='POST'){
  const input=await readJson(request);keys(input,['modelId','name','evidenceNote','expectedVersion','enabled']);const id=modelId(input.modelId),name=string(input.name,200,true),note=string(input.evidenceNote,2000,true),v=expectedVersion(input.expectedVersion),enabled=input.enabled===undefined?true:input.enabled
  if(typeof enabled!=='boolean'||note.length<10)throw new AuthError(400,'INVALID_CATALOG','请填写至少10字的核实依据')
  const revision=await repo.revision()
  await repo.assertNoSecret([id,name,note])
  const now=Date.now(),rows=await env.DB.batch([
   env.DB.prepare(`INSERT INTO provider_model_catalog(model_id,display_name,evidence_note,created_by,enabled,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE (?=0 OR EXISTS(SELECT 1 FROM provider_model_catalog WHERE model_id=?))
    AND ${validSessionSql(true)}
    AND COALESCE((SELECT MAX(version) FROM provider_credentials WHERE user_id=?),0)=? ON CONFLICT(model_id) DO UPDATE SET display_name=excluded.display_name,evidence_note=excluded.evidence_note,enabled=excluded.enabled,version=provider_model_catalog.version+1,updated_at=excluded.updated_at WHERE provider_model_catalog.version=?`).bind(id,name,note,session.user.id,enabled?1:0,now,now,v,id,session.sessionId,session.user.id,now,session.user.id,revision,v),
   env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'model_catalog_updated',?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),session.user.id,id,JSON.stringify({version:v+1}),now,now+180*86400000),
   env.DB.prepare("INSERT INTO provider_model_registry(model_id,display_name,discovered_at) SELECT ?,?,? WHERE changes()=1 ON CONFLICT(model_id) DO UPDATE SET model_id=excluded.model_id").bind(id,id,now),
   env.DB.prepare("UPDATE provider_models SET available=0,capabilities_json='{}',updated_at=? WHERE model_id=? AND source='catalog' AND ?=0 AND changes()=1").bind(now,id,enabled?1:0),
  ]);if(rows[0].meta.changes!==1)throw new AuthError(409,'VERSION_CONFLICT','候选资料已修改，请刷新');result={modelId:id,version:v+1}
 }
 if(result===undefined)throw new AuthError(404,'NOT_FOUND','接口不存在或尚未开放')
 return json(requestId,200,result)
}
