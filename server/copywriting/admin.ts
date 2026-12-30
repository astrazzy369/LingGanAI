import {outputTokens} from '../../shared/output-tokens'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,assertCurrentSession,validateOrigin} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys,version} from '../business/schema'
import {copyPolicy} from './policy'

// Project diagnostic fields in SQL. Never send original notes, style samples,
// provider payloads or a rendered prompt to the admin task viewer.
const projection=`id,creation_task_id AS taskId,creation_task_version AS taskVersion,model_id AS model,
 credential_version AS keyVersion,creation_mapping_version AS mappingVersion,feature,prompt_version_id AS promptVersion,
 status,error_code AS errorCode,provider_request_id AS requestId,latency_ms AS latency,
 input_tokens AS inputTokens,output_tokens AS outputTokens,total_tokens AS totalTokens,
 created_at AS createdAt,completed_at AS completedAt,deadline_at AS deadline,
 json_extract(prompt_snapshot_json,'$.copyDirection') AS direction,
 coalesce(json_array_length(prompt_snapshot_json,'$.visualRefs'),0) AS imageCount,
 json_extract(prompt_snapshot_json,'$.writingPolicy.bodyLimit') AS bodyLimit,
 json_extract(prompt_snapshot_json,'$.writingPolicy.maxTokens') AS maxTokens,
 json_extract(creation_input_json,'$.retryTarget') AS retryTarget,
 json_extract(creation_input_json,'$.productMode') AS productMode,
 CASE WHEN json_extract(creation_input_json,'$.writingSamples') IS NOT NULL
 THEN json_array_length(json_extract(creation_input_json,'$.writingSamples')) ELSE 0 END AS samples,
 CASE WHEN length(json_extract(creation_input_json,'$.sourceNote'))>0 OR length(json_extract(creation_input_json,'$.referenceText'))>0 THEN 1 ELSE 0 END AS hasSource`
const scope="feature IN ('copywriting','copywriting-personal') AND capability='text'"
export async function handleCopyAdmin(request:Request,env:Env,requestId:string){
 const path=new URL(request.url).pathname
 const task=/^\/api\/v1\/admin\/tasks\/([^/]+)\/copywriting$/.exec(path)
 if(!task&&path!=='/api/v1/admin/settings/copywriting')return null
 const auth=createAuth(request,env),session=await requireSession(request,auth,true)
 if(request.method==='PUT'&&!task){
  validateOrigin(request,env)
  const body=await readJson(request)
  keys(body,['maxTokens','expectedVersion'])
  const expected=version(body.expectedVersion),value=body.maxTokens,now=Date.now()
  if(typeof value!=='number'||!Number.isInteger(value)||value<512||value>outputTokens.copyPolicyMax)throw new AuthError(400,'INVALID_LIMIT','输出 Token 上限应为 512–40960 的整数')
  const [changed]=await env.DB.batch([
   env.DB.prepare(`UPDATE system_settings SET value_json=?,version=version+1,updated_at=?
    WHERE key='copywriting_max_tokens' AND version=? AND ${validSessionSql(true)}`)
    .bind(String(value),now,expected,session.sessionId,session.user.id,now),
   env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
    SELECT ?,?,'settings.update','copywriting_max_tokens',?,?,? WHERE changes()=1`)
    .bind(crypto.randomUUID(),session.user.id,JSON.stringify({maxTokens:value,version:expected+1}),now,now+180*86400000)
  ])
  if(!changed.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','配置或会话已变化，请刷新核对')
 }else if(request.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 let data
 if(task){
  const current=await env.DB.prepare(`SELECT ${projection} FROM provider_runs WHERE id=? AND ${scope}`).bind(task[1]).first()
  if(!current)throw new AuthError(404,'NOT_FOUND','未找到文案记录')
  const history=current.taskId?(await env.DB.prepare(`SELECT id,created_at AS createdAt,status,json_extract(creation_input_json,'$.retryTarget') AS retryTarget
    FROM provider_runs WHERE creation_task_id=? AND user_id=(SELECT user_id FROM provider_runs WHERE id=?) AND ${scope}
    ORDER BY created_at DESC,id DESC LIMIT 50`).bind(current.taskId,current.id).all()).results:[]
  data={current,history}
 }else data=await copyPolicy(env)
 await assertCurrentSession(auth,session,true)
 return json(requestId,200,data)
}
