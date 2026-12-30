import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {withDatabaseTime} from '../http/sql-time'
import {BusinessRepository,writableTaskSql} from '../business/repository'
import {keys,version} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {resolveReferencePlan} from './reference'
import {parseReferencePlan} from '../../src/shared/reference-plan'
export async function handleReferencePlans(request:Request,env:Env,requestId:string){
 const match=/^\/api\/v1\/reference-plans\/tasks\/([^/]+)$/.exec(new URL(request.url).pathname);if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),records=new BusinessRepository(env.DB,session.user.id),prepare=(sql:string)=>env.DB.prepare(withDatabaseTime(sql))
 if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 validateOrigin(request,env);const input=await readJson(request);keys(input,['expectedVersion','references']);const expected=version(input.expectedVersion)
 let plan:ReturnType<typeof parseReferencePlan>;try{plan=parseReferencePlan(input.references)}catch(error){throw new AuthError(400,'INVALID_REFERENCE_PLAN',(error as Error).message)}
 const task=await records.get('tasks',match[1]),user=session.user.id
 if(task.deletedAt)throw new AuthError(404,'NOT_FOUND','任务不存在或不可访问')
 if(task.version!==expected||!['images','full-note'].includes(task.kind))throw new AuthError(409,'VERSION_CONFLICT','任务已改变或不支持参考分工，请保留当前编辑后核对')
 await resolveReferencePlan(env,user,plan,(task.data.assetIds??[]) as string[])
 const now=Date.now(),encoded=JSON.stringify(plan)
 const guards=`NOT EXISTS(SELECT 1 FROM json_each(?) item WHERE NOT EXISTS(SELECT 1 FROM provider_runs r JOIN assets a ON a.id=r.source_asset_id AND a.user_id=r.user_id JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE r.id=json_extract(item.value,'$.analysisId') AND r.user_id=? AND r.source_asset_id=json_extract(item.value,'$.assetId') AND r.kind='text' AND r.capability='vision' AND r.feature='image-analysis' AND r.status='succeeded' AND a.status='active' AND g.status='active' AND a.expires_at>? AND g.expires_at>? AND EXISTS(SELECT 1 FROM note_drafts d,json_each(d.data_json,'$.assetIds') ref WHERE d.id=tasks.id AND d.user_id=tasks.user_id AND d.version=tasks.version AND ref.value=a.id)))`
 const result=await env.DB.batch([
  prepare(`UPDATE tasks SET version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL AND ${writableTaskSql} AND kind IN ('images','full-note') AND ${validSessionSql()} AND EXISTS(SELECT 1 FROM note_drafts d WHERE d.id=tasks.id AND d.user_id=tasks.user_id AND d.version=tasks.version) AND ${guards}`).bind(now,task.id,user,expected,session.sessionId,user,now,encoded,user,now,now),
  prepare("UPDATE note_drafts SET data_json=json_set(data_json,'$.referencePlan',json(?)),version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND changes()=1").bind(encoded,now,task.id,user,expected),
 ])
 if(result[0].meta.changes!==1){
  if(!await prepare(`SELECT 1 WHERE ${validSessionSql()}`).bind(session.sessionId,user,Date.now()).first())throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
  await resolveReferencePlan(env,user,plan,(task.data.assetIds??[]) as string[])
  throw new AuthError(409,'VERSION_CONFLICT','任务或参考来源已改变，未覆盖现有编辑')
 }
 return json(requestId,200,await records.get('tasks',task.id))
}
