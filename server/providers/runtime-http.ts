import {analysisDefaults,timeKeys,maxTimeout,type TimeValues} from '../../src/shared/runtime-settings'
import {modelGroup} from '../../shared/model-groups'
import {AuthError} from '../auth/errors'
import {assertCurrentSession,createAuth,requireSession,validateOrigin} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {keys} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import type {Env} from '../../src/worker/env'
import {modelId} from './openai'
import {ProviderRepository} from './repository'
import {runtime} from './runtime'

export async function runtimeHttp(request:Request,env:Env,requestId:string){
 const auth=createAuth(request,env),session=await requireSession(request,auth,true)
 if(request.method==='PUT'){
  validateOrigin(request,env)
  const body=await readJson(request)
  keys(body,['times','minimums','expectedVersion','analysis'])
  const {expectedVersion:v,times,minimums}=body
  const invalid=()=>new AuthError(400,'INVALID_RUNTIME','请检查视频最低秒数、各功能等待秒数和设置版本')
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0||!times||typeof times!=='object'||Array.isArray(times)||
    !minimums||typeof minimums!=='object'||Array.isArray(minimums)||Object.keys(minimums).length>200)throw invalid()
  keys(times as Record<string,unknown>,timeKeys)
  const settings=times as TimeValues
  if(timeKeys.some(k=>!Number.isInteger(settings[k])||settings[k]<1||settings[k]>maxTimeout))throw invalid()
  const entries=Object.entries(minimums).map(([id,n])=>{
   if(typeof n!=='number'||!Number.isInteger(n)||n<1||n>5)throw invalid()
   return [modelId(id).toLowerCase(),n] as const
  })
  const models=Object.fromEntries(entries)
  if(Object.keys(models).length!==entries.length)throw invalid()
  const analysis=body.analysis??(await runtime(env)).analysis
  if(!analysis||typeof analysis!=='object'||Array.isArray(analysis))throw invalid()
  keys(analysis as Record<string,unknown>,Object.keys(analysisDefaults))
  if(Object.keys(analysis).length!==4||Object.values(analysis).some(v=>![0,1024,1536,2048].includes(v)))throw new AuthError(400,'INVALID_RUNTIME','请选择可用的分析图长边')
  const now=Date.now(),value=JSON.stringify({times:settings,minimums:models,analysis})
  const guard=[session.sessionId,session.user.id,now]
  const save=v===0?env.DB.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at)
    SELECT 'runtime_policy',?,1,?,? WHERE ${validSessionSql(true)} ON CONFLICT(key) DO NOTHING`).bind(value,now,now,...guard):
   env.DB.prepare(`UPDATE system_settings SET value_json=?,updated_at=?,version=version+1 WHERE key='runtime_policy' AND version=? AND ${validSessionSql(true)}`).bind(value,now,v,...guard)
  const [changed]=await env.DB.batch([save,env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
    SELECT ?,?,'settings.update','runtime_policy',?,?,? WHERE changes()=1`)
    .bind(crypto.randomUUID(),session.user.id,JSON.stringify({version:v+1,times:settings,minimums:models,analysis}),now,now+180*86400000)])
  if(changed.meta.changes!==1)throw new AuthError(409,'VERSION_CONFLICT','设置已更改，请刷新')
 }else if(request.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此操作')
 const policy=await runtime(env)
 const rows=await env.DB.prepare("SELECT DISTINCT model_id FROM provider_models WHERE provider='openai' AND available=1 AND user_id=? UNION SELECT model_id FROM provider_model_catalog WHERE enabled=1 ORDER BY model_id").bind(session.user.id).all<{model_id:string}>()
 const bindings=(await new ProviderRepository(env,session.user.id).mappings()).filter(m=>m.purpose==='video')
  .map(({modelId,provider,usable,published})=>({modelId,provider,usable,published}))
 const models=rows.results.map(r=>r.model_id).filter(id=>modelGroup({id})==='video')
 await assertCurrentSession(auth,session,true)
 return json(requestId,200,{...policy,models,bindings})
}
