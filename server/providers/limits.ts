import type {Env} from '../../src/worker/env'
import {allowedModel,modelScopes,type ModelLimits} from '../../shared/model-limits'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {createAuth,requireSession,assertCurrentSession,validateOrigin} from '../auth/http'
import {keys,version} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {modelId} from './openai'

export async function modelPolicy(env:Env){
 const row=await env.DB.prepare("SELECT value_json,version FROM system_settings WHERE key='creation_model_limits'").first<{value_json:string;version:number}>()
 if(!row)throw new AuthError(503,'MODEL_SETTINGS_MISSING','请先完成模型配置迁移')
 return {version:row.version,limits:JSON.parse(row.value_json) as ModelLimits}
}
export function assertAllowed(limits:ModelLimits,purpose:string,id:string,topics=false){
 if(!allowedModel(limits,purpose,id,topics))throw new AuthError(403,'MODEL_NOT_ALLOWED','该模型不在当前功能允许范围内，请刷新并重新选择模型')
}
export async function handleModelLimits(request:Request,env:Env,requestId:string){
 const auth=createAuth(request,env),session=await requireSession(request,auth,true)
 if(request.method==='PUT'){
  validateOrigin(request,env)
  const body=await readJson(request)
  keys(body,['limits','expectedVersion'])
  const input=body.limits
  if(!input||typeof input!=='object'||Array.isArray(input))throw new AuthError(400,'INVALID_LIMITS','请检查模型限制')
  const limits:ModelLimits={}
  for(const [key,ids] of Object.entries(input)){
   if(!Object.hasOwn(modelScopes,key)||!Array.isArray(ids)||ids.length>200)throw new AuthError(400,'INVALID_LIMITS','每项最多选择 200 个模型')
   limits[key as keyof ModelLimits]=[...new Set(ids.map(modelId))]
  }
  const now=Date.now(),expected=version(body.expectedVersion)
  const [changed]=await env.DB.batch([
   env.DB.prepare(`UPDATE system_settings SET value_json=?,version=version+1,updated_at=? WHERE key='creation_model_limits' AND version=? AND ${validSessionSql(true)}`)
    .bind(JSON.stringify(limits),now,expected,session.sessionId,session.user.id,now),
   env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
    SELECT ?,?,'settings.update','creation_model_limits',?,?,? WHERE changes()=1`)
    .bind(crypto.randomUUID(),session.user.id,JSON.stringify({version:expected+1,scopes:Object.keys(limits)}),now,now+180*86400000)
  ])
  if(!changed.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','设置或会话已变化，请重新读取')
 }else if(request.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此操作')
 const policy=await modelPolicy(env)
 const rows=await env.DB.prepare(`SELECT DISTINCT model_id FROM provider_models WHERE provider='openai' AND available=1 UNION SELECT model_id FROM provider_model_catalog WHERE enabled=1 ORDER BY model_id`).all<{model_id:string}>()
 await assertCurrentSession(auth,session,true)
 return json(requestId,200,{...policy,models:rows.results.map(r=>r.model_id)})
}
