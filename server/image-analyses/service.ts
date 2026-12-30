import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {withDatabaseTime} from '../http/sql-time'
import {AssetService} from '../assets/service'
import {BusinessRepository,writableTaskSql} from '../business/repository'
import {ProviderRuns,type RunRow,publicRun} from '../providers/runs'
import {taskCategory} from '../../src/shared/prompt-scopes'
import {analysisReference} from './reference'
export class ImageAnalyses{
 readonly runs:ProviderRuns
 readonly records:BusinessRepository
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string){this.runs=new ProviderRuns(env,userId,sessionId);this.records=new BusinessRepository(env.DB,userId)}
 private key(key:string){if(!/^[A-Za-z0-9_-]{16,100}$/.test(key))throw new AuthError(400,'INVALID_IDEMPOTENCY','请求标识格式不正确');return 'image_analysis_'+key}
 private prepare(sql:string){return this.env.DB.prepare(withDatabaseTime(sql))}
 async get(id:string){
  if(!await this.prepare("SELECT id FROM provider_runs WHERE id=? AND user_id=? AND kind='text' AND capability='vision' AND feature='image-analysis'").bind(id,this.userId).first())throw new AuthError(404,'NOT_FOUND','识图记录不存在或不可访问')
  return this.runs.get(id)
 }
 async request(key:string){const row=await this.prepare("SELECT id FROM provider_runs WHERE user_id=? AND idempotency_key=? AND kind='text' AND capability='vision' AND feature='image-analysis'").bind(this.userId,await digest(this.env.SESSION_PEPPER,'provider-idempotency',this.key(key))).first<{id:string}>();if(!row)throw new AuthError(404,'NOT_FOUND','服务器暂无此请求记录，请查询分析历史，不要直接重复调用');return this.get(row.id)}
 async list(limit:number,offset:number,assetId?:string){
  await this.runs.list(1,0)
  const rows=await this.prepare(`SELECT * FROM provider_runs WHERE user_id=? AND kind='text' AND capability='vision' AND feature='image-analysis' ${assetId?'AND source_asset_id=?':''} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`).bind(this.userId,...(assetId?[assetId]:[]),limit+1,offset).all<RunRow>()
  return {items:rows.results.slice(0,limit).map(publicRun),nextOffset:rows.results.length>limit?offset+limit:null}
 }
 async generate(input:{taskId?:string;assetId:string;requirements:string;credentialVersion:number;modelId:string;mappingVersion:number;idempotencyKey:string}){
  const task=input.taskId?await this.records.get('tasks',input.taskId):undefined
  return this.runs.execute({kind:'text',capability:'vision',feature:'image-analysis',promptSubject:task?taskCategory(task.data):undefined,promptArea:task?.kind==='full-note'?'full':undefined,assetId:input.assetId,variables:{requirements:input.requirements},credentialVersion:input.credentialVersion,modelId:input.modelId,mappingVersion:input.mappingVersion,idempotencyKey:this.key(input.idempotencyKey)})
 }
 async apply(id:string,taskId:string,expected:number){
  const run=await this.get(id),task=await this.records.get('tasks',taskId)
  if(task.deletedAt||task.version!==expected)throw new AuthError(409,'VERSION_CONFLICT','任务已改变，请保留当前编辑并加载服务器版本')
  if(!['images','full-note','copywriting'].includes(task.kind)||run.status!=='succeeded')throw new AuthError(409,'ANALYSIS_NOT_READY','只可将成功分析用于图片、文案或整篇任务')
  if(Array.isArray(task.data.referencePlan)&&task.data.referencePlan.length)throw new AuthError(409,'REFERENCE_PLAN_ACTIVE','当前采用了多参考分工，请先明确清空分工再采用单图分析')
  const reference=await analysisReference(this.env,this.userId,id,(task.data.assetIds??[]) as string[]),now=Date.now()
  const guard=`${validSessionSql()} AND EXISTS(SELECT 1 FROM note_drafts d,json_each(d.data_json,'$.assetIds') item WHERE d.id=tasks.id AND d.user_id=tasks.user_id AND d.version=tasks.version AND item.value=?) AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.status='active' AND g.status='active' AND a.expires_at>? AND g.expires_at>?) AND EXISTS(SELECT 1 FROM provider_runs WHERE id=? AND user_id=? AND status='succeeded' AND capability='vision' AND source_asset_id=?)`
  const result=await this.env.DB.batch([
   this.prepare(`UPDATE tasks SET version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL AND ${writableTaskSql} AND kind IN ('images','full-note','copywriting') AND ${guard}`).bind(now,taskId,this.userId,expected,this.sessionId,this.userId,now,reference.assetId,reference.assetId,this.userId,now,now,id,this.userId,reference.assetId),
   this.prepare("UPDATE note_drafts SET data_json=json_set(data_json,'$.referenceAnalysisId',?),version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND changes()=1").bind(id,now,taskId,this.userId,expected),
  ])
  if(result[0].meta.changes!==1){
   if(!await this.prepare(`SELECT 1 WHERE ${validSessionSql()}`).bind(this.sessionId,this.userId,Date.now()).first())throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
   const assets=new AssetService(this.env,this.userId);if(!assets.public(await assets.row(reference.assetId)).available)throw new AuthError(410,'ASSET_UNAVAILABLE','分析来源图片已过期或不可用')
   throw new AuthError(409,'VERSION_CONFLICT','任务或分析已改变，未覆盖当前草稿')
  }
  return this.records.get('tasks',taskId)
 }
}
