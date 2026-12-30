import {memberRuns} from '../providers/member-delivery'
import {taskCategory} from '../../src/shared/prompt-scopes'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {BusinessRepository} from '../business/repository'
import {keys,string,version} from '../business/schema'
import {ProviderRuns,type RunRow} from '../providers/runs'
import {digest} from '../auth/crypto'
export async function handlePromptOptimizations(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),match=/^\/api\/v1\/prompt-optimizations(?:\/(requests)\/([^/]+)|\/([^/]+)(?:\/(apply))?)?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),user=session.user.id,runs=new ProviderRuns(env,user,session.sessionId),records=new BusinessRepository(env.DB,user,session.sessionId)
 const missing=()=>new AuthError(404,'NOT_FOUND','优化执行不存在或不可访问'),key=(v:string)=>'prompt_optimization_'+v
 const byId=async(id:string)=>{const row=await env.DB.prepare("SELECT * FROM provider_runs WHERE id=? AND user_id=? AND feature='optimizer' AND creation_task_id IS NOT NULL").bind(id,user).first<RunRow>();if(!row)throw missing();return row}
 const byRequest=async(v:string)=>{const row=await env.DB.prepare("SELECT * FROM provider_runs WHERE user_id=? AND idempotency_key=? AND feature='optimizer' AND creation_task_id IS NOT NULL").bind(user,await digest(env.SESSION_PEPPER,'provider-idempotency',key(v))).first<RunRow>();if(!row)throw missing();return row}
 if(request.method==='GET'){
  if(match[1])return json(requestId,200,memberRuns(await runs.get((await byRequest(match[2])).id)))
  if(match[3])return json(requestId,200,memberRuns(await runs.get((await byId(match[3])).id)))
  const taskId=string(url.searchParams.get('taskId'),100,true),rows=await env.DB.prepare("SELECT id FROM provider_runs WHERE user_id=? AND creation_task_id=? AND feature='optimizer' ORDER BY created_at DESC,id DESC LIMIT 20").bind(user,taskId).all<{id:string}>()
  return json(requestId,200,memberRuns({items:await Promise.all(rows.results.map(r=>runs.get(r.id)))}))
 }
 if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 validateOrigin(request,env);const body=await readJson(request)
 if(match[3]&&match[4]){
  keys(body,['expectedVersion']);const row=await byId(match[3]),run=await runs.get(row.id),expected=version(body.expectedVersion)
  if(run.status!=='succeeded'||typeof run.result?.prompt!=='string')throw new AuthError(409,'OUTPUT_NOT_READY','只有成功优化可以应用')
  const task=await records.get('tasks',row.creation_task_id!)
  if(task.deletedAt||expected!==task.version||expected!==row.creation_task_version)throw new AuthError(409,'VERSION_CONFLICT','任务已有新编辑，请保留当前内容并重新优化')
  return json(requestId,200,await records.update('tasks',task.id,{name:task.name,kind:task.kind,data:{...task.data,requirements:run.result.prompt}},expected))
 }
 if(match[1]||match[3])throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 keys(body,['taskId','expectedVersion','credentialVersion','modelId','mappingVersion','idempotencyKey'])
 const taskId=string(body.taskId,100,true),expected=version(body.expectedVersion),credentialVersion=version(body.credentialVersion),mappingVersion=version(body.mappingVersion),modelId=string(body.modelId,200,true),requestKey=string(body.idempotencyKey,100,true)
 if(!/^[A-Za-z0-9_-]{16,100}$/.test(requestKey))throw new AuthError(400,'INVALID_IDEMPOTENCY','请求标识不正确')
 // Resolve replay before reading a possibly edited task; a repeat never triggers another paid call.
 let previous:RunRow|undefined;try{previous=await byRequest(requestKey)}catch(e){if(!(e instanceof AuthError&&e.status===404))throw e}
 if(previous){if(previous.creation_task_id!==taskId||previous.creation_task_version!==expected||previous.credential_version!==credentialVersion||previous.model_id!==modelId||previous.creation_mapping_version!==mappingVersion)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求标识已用于其他输入');return json(requestId,200,memberRuns(await runs.get(previous.id)))}
 const task=await records.get('tasks',taskId)
 if(task.deletedAt||task.version!==expected)throw new AuthError(409,'VERSION_CONFLICT','任务已修改，请保存后重试')
 if(!['images','full-note','copywriting'].includes(task.kind))throw new AuthError(400,'UNSUPPORTED_FEATURE','此任务不支持要求优化')
 const variables={requirements:String(task.data.requirements??''),productFacts:String(task.data.productFacts??''),category:String(task.data.imageCategory??''),ratio:String(task.data.imageRatio??'1:1')}
 await auth.throttle('provider-calls',user,30,3600000)
 const result=await runs.execute({kind:'text',capability:'text',feature:'optimizer',promptSubject:taskCategory(task.data),variables,modelId,credentialVersion,idempotencyKey:key(requestKey),creation:{taskKind:task.kind as 'images'|'full-note'|'copywriting',kind:task.kind==='copywriting'?'copywriting':'images',taskId,taskVersion:expected,mappingVersion,input:variables}})
 return json(requestId,result.status==='submitted'?202:200,memberRuns(result))
}
