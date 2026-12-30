import {admit} from './admission'
import {beginVideo,retrieveVideo} from './remote'
import {requireModelNetwork} from '../providers/budget'
import {readStaged,dropStaged,prepareLiveSource,hasStaged} from './live-source'
import {videoTiming} from '../providers/timeouts'
import {runtime,waitMs} from '../providers/runtime'
import {coverTimeSeconds,cutFrames,type LiveCut} from '../../src/shared/live-cut'
import {releaseDue} from '../points/holds'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {databaseNowMs} from '../http/sql-time'
import {BusinessRepository} from '../business/repository'
import {AssetService} from '../assets/service'
import {retention} from '../assets/retention'
import {containsAnySecret,loadProviderSecrets} from '../providers/secrets'
import {videoUnavailable,videoContainsSecret} from './client'
import {phase as mediaPhase,cause as mediaCause} from '../providers/image-dispatch'
import {composeClip} from '../media/compose-clip'
import {mediaProcessorEndpoint,processMedia,releaseMedia} from '../media/client'
import {inspectMp4} from './mp4'
import {matchesSourceSize,videoTerminal,type VideoSettings} from './schema'
export interface VideoRow{id:string;user_id:string;session_id:string;kind:'probe'|'live';task_id:string|null;task_version:number|null;source_asset_id:string;model_id:string;credential_version:number;mapping_version:number|null;request_hash:string;input_fingerprint:string;input_json:string;prompt_version_id:string;prompt_snapshot_json:string;status:string;provider_id:string|null;provider_request_id:string|null;provider_state:string|null;progress:number;usage_json:string;lease_token:string|null;lease_until:number;next_poll_at:number;query_attempts:number;content_attempts:number;dispatched_at:number|null;error_code:string|null;output_asset_id:string|null;output_json:string|null;created_at:number;updated_at:number;deadline_at:number;completed_at:number|null;batch_id?:string|null;output_index?:number}
const missing=()=>new AuthError(404,'NOT_FOUND','视频任务不存在或不可访问')
const unavailable=()=>new AuthError(409,'VIDEO_INPUT_CHANGED','视频的会话、来源、任务或模型配置已变化，请刷新核对')
const usageSql=['input','output','total'].map(name=>`${name}_tokens=COALESCE((SELECT json_extract(usage_json,'$.${name}Tokens') FROM video_jobs WHERE id=provider_runs.id),${name}_tokens)`).join(',')
const assetBase=(row:VideoRow)=>JSON.parse(row.input_json).deliveryBase??row.id
function canRecoverOutput(row:VideoRow){
 if(row.kind!=='live'||row.status!=='failed'||!row.provider_id||row.output_json||
  !['completed','succeeded'].includes(row.provider_state??'')||
  !['INVALID_VIDEO_OUTPUT','VIDEO_PROFILE_MISMATCH','VIDEO_READ_FAILED','MEDIA_PROCESSING_FAILED','VIDEO_STORAGE_FAILED','VIDEO_CONTENT_UNAVAILABLE'].includes(row.error_code??''))return false
 const input=JSON.parse(row.input_json)
 return !!input.creationSettings?.quantity
}
export class VideoService{
 constructor(readonly env:Env,readonly userId='',readonly sessionId=''){}
 private prepare(sql:string){return this.env.DB.prepare(sql)}
 private row(id:string){return this.prepare('SELECT * FROM video_jobs WHERE id=? AND user_id=?').bind(id,this.userId).first<VideoRow>()}
 private hash(key:string){return digest(this.env.SESSION_PEPPER,'video-request',key)}
 // Only already received, user-owned footage can enter local post-processing.
 // No model credential is required or consulted to recover a staged clip.
 private guard(row:VideoRow){
  const now=Date.now(),args:(string|number|null)[]=[row.session_id,row.user_id,now,row.source_asset_id,row.user_id,now,now]
  let sql=`${validSessionSql()} AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.status='active' AND g.status='active' AND a.expires_at>MAX(?,${databaseNowMs}) AND g.expires_at>MAX(?,${databaseNowMs}))`
  if(row.task_id){
   sql+=` AND EXISTS(SELECT 1 FROM tasks t JOIN note_drafts d ON d.id=t.id AND d.user_id=t.user_id WHERE t.id=? AND t.user_id=? AND t.kind='live' AND t.deleted_at IS NULL)`
   args.push(row.task_id,row.user_id)
  }
  return {sql,args}
 }
 private async valid(row:VideoRow){const guard=this.guard(row);return !!await this.prepare(`SELECT 1 AS ok WHERE ${guard.sql}`).bind(...guard.args).first()}
 async expire(){
  const now=Date.now(),owner=this.userId?' AND user_id=?':'',args=this.userId?[this.userId]:[]
  const stale=await this.prepare(`SELECT * FROM video_jobs WHERE status IN ('queued','submitting','polling','saving') AND (deadline_at<=? OR (status='submitting' AND lease_until<=?)) AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=COALESCE(video_jobs.batch_id,video_jobs.id) AND j.state='queued')${owner} LIMIT 50`).bind(now,now,...args).all<VideoRow>()
  for(const row of stale.results){
   // A synchronous response can reach private storage just before the executor
   // exits. Resume verification of that object without any new provider call.
   if(row.status==='submitting'&&row.kind==='live'&&await hasStaged(this.env,row)){
    const {timing}=JSON.parse(row.input_json)
    const next=now+videoTiming(timing).videoSaveMs
    const [saved]=await this.env.DB.batch([
     this.prepare(`UPDATE video_jobs SET status='polling',provider_id=COALESCE(provider_id,'sync-'||id),provider_state='completed',progress=99,
      lease_until=0,lease_token=NULL,next_poll_at=0,deadline_at=?,updated_at=? WHERE id=? AND status='submitting' AND (deadline_at<=? OR lease_until<=?)`)
      .bind(next,now,row.id,now,now),
     this.syncDeadline(row)
    ])
    if(saved.meta.changes)await this.enqueue(row.id)
    continue
   }
   await this.terminal(row,row.status==='queued'?'failed':'unknown_provider_state',row.status==='submitting'?'VIDEO_SUBMISSION_UNCONFIRMED':'VIDEO_DEADLINE_EXCEEDED',undefined,now)
  }
 }
 async get(id:string){
  await this.expire();const row=await this.row(id);if(!row)throw missing()
  if(['polling','saving'].includes(row.status)&&row.next_poll_at<=Date.now()&&row.lease_until<=Date.now())await this.enqueue(row.id)
  const siblings=row.batch_id?await this.prepare("SELECT id,status,created_at AS createdAt,updated_at AS updatedAt,error_code AS errorCode,provider_state IN ('completed','succeeded') AS upstreamDone,(status='succeeded' AND output_asset_id IS NULL) AS needsEdit,progress,output_asset_id AS outputAssetId,output_index AS outputIndex,source_asset_id AS sourceAssetId FROM video_jobs WHERE user_id=? AND batch_id=? ORDER BY output_index").bind(this.userId,row.batch_id).all<{id:string;status:string;outputIndex:number;createdAt:number;updatedAt:number;errorCode:string|null;upstreamDone:number|null}>():null
  return {...await this.view(row),batch:siblings?.results??[]}
 }
 private async view(row:VideoRow){const work=await this.prepare('SELECT id,deleted_at FROM works WHERE user_id=? AND generation_run_id=?').bind(row.user_id,row.id).first<{id:string;deleted_at:number|null}>();return {updatedAt:row.updated_at,upstreamDone:['completed','succeeded'].includes(row.provider_state??''),recoveryAt:row.status==='polling'&&row.error_code&&row.provider_id&&row.deadline_at>row.next_poll_at?row.next_poll_at:undefined,recoveryPoints:null,canRecoverOutput:canRecoverOutput(row)&&(!!JSON.parse(row.input_json).options||await hasStaged(this.env,row)),id:row.id,kind:row.kind,status:row.status,taskId:row.task_id,taskVersion:row.task_version,modelId:row.model_id,credentialVersion:row.credential_version,input:JSON.parse(row.input_json),promptVersionId:row.prompt_version_id,sourceAssetId:row.source_asset_id,providerId:row.provider_id,providerRequestId:row.provider_request_id,providerState:row.provider_state,progress:row.progress,usage:JSON.parse(row.usage_json),errorCode:row.error_code,output:row.output_json&&row.output_asset_id?JSON.parse(row.output_json):null,editSource:row.status==='succeeded'&&!row.output_asset_id&&row.output_json?JSON.parse(row.output_json):null,createdAt:row.created_at,deadlineAt:row.deadline_at,completedAt:row.completed_at,dispatchPending:row.status==='queued'&&!row.dispatched_at||row.status==='unknown_provider_state'&&!!row.provider_id&&!!JSON.parse(row.input_json).options,savedWork:work?{id:work.id,deletedAt:work.deleted_at}:null}}
 async byRequest(key:string){const row=await this.prepare('SELECT id FROM video_jobs WHERE user_id=? AND request_hash=?').bind(this.userId,await this.hash(key)).first<{id:string}>();if(!row)throw missing();return this.get(row.id)}
 async list(taskId?:string,offset=0){await this.expire();const rows=await this.prepare(`SELECT * FROM video_jobs WHERE user_id=? ${taskId?'AND task_id=?':''} ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET ?`).bind(this.userId,...(taskId?[taskId]:[]),offset).all<VideoRow>();return {items:await Promise.all(rows.results.slice(0,20).map(r=>this.view(r))),nextOffset:rows.results.length>20?offset+20:null}}
 async create(body:Record<string,unknown>,probe=false,_background=false):ReturnType<VideoService['get']>{
  const key=body.idempotencyKey
  if(typeof key!=='string'||!/^[A-Za-z0-9_-]{16,100}$/.test(key))throw new AuthError(400,'INVALID_REQUEST','请输入有效的请求编号')
  const request=await this.hash(key),fingerprint=await this.hash(JSON.stringify([probe,body]))
  const previous=async()=>{
   const row=await this.prepare('SELECT id,input_fingerprint FROM video_jobs WHERE user_id=? AND request_hash=?').bind(this.userId,request).first<{id:string;input_fingerprint:string}>()
   if(row&&row.input_fingerprint!==fingerprint)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','该请求编号已用于其他视频任务')
   return row?.id
  }
  let id=await previous()
  if(!id){
   try{id=await admit(this.env,this.userId,this.sessionId,body,probe,request,fingerprint)}
   catch(error){id=await previous();if(!id)throw error}
  }
  return this.get(id)
 }
 async enqueue(id:string,delaySeconds=0){if(!this.env.VIDEO_QUEUE)return false;try{await this.env.VIDEO_QUEUE.send({jobId:id},{delaySeconds});await this.prepare('UPDATE video_jobs SET dispatched_at=? WHERE id=?').bind(Date.now(),id).run();return true}catch{return false}}
 async advanceBatch(id:string){
  const current=await this.prepare('SELECT batch_id,user_id,status,output_index FROM video_jobs WHERE id=?').bind(id).first<{batch_id:string|null;user_id:string;status:string;output_index:number}>()
  if(!current?.batch_id||!videoTerminal(current.status))return
  const next=await this.prepare("SELECT id FROM video_jobs WHERE batch_id=? AND user_id=? AND output_index>? AND status='queued' ORDER BY output_index LIMIT 1").bind(current.batch_id,current.user_id,current.output_index).first<{id:string}>()
  if(next)await this.enqueue(next.id)
 }
 async resumeBatch(id:string):ReturnType<VideoService['get']>{
  const row=await this.row(id)
  if(!row?.batch_id)throw missing()
  await this.prepare("UPDATE video_jobs SET error_code=NULL WHERE user_id=? AND batch_id=? AND status='queued' AND error_code='VIDEO_BATCH_PAUSED'").bind(this.userId,row.batch_id).run()
  return this.dispatch(id)
 }
 async dispatch(id:string):ReturnType<VideoService['get']>{
  const row=await this.row(id)
  if(!row)throw missing()
  if(row.status==='unknown_provider_state'&&row.provider_id&&JSON.parse(row.input_json).options){
   const now=Date.now(),deadline=now+videoTiming(JSON.parse(row.input_json).timing).videoRunMs
   await this.env.DB.batch([
    this.prepare("UPDATE video_jobs SET status='polling',error_code=NULL,lease_until=0,lease_token=NULL,next_poll_at=0,updated_at=?,deadline_at=?,completed_at=NULL,session_id=? WHERE id=? AND user_id=? AND status='unknown_provider_state' AND provider_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM video_jobs WHERE user_id=? AND status IN ('submitting','polling','saving'))")
     .bind(now,deadline,this.sessionId,id,this.userId,this.userId),
    this.prepare("UPDATE provider_runs SET status='submitted',deadline_at=?,completed_at=NULL,error_code=NULL,updated_at=? WHERE id=? AND status='unknown_provider_state' AND changes()=1").bind(deadline,now,id)
   ])
  }
  const item=await this.prepare("SELECT id FROM video_jobs WHERE user_id=? AND COALESCE(batch_id,id)=? AND status IN ('queued','polling','saving') ORDER BY output_index LIMIT 1").bind(this.userId,row.batch_id??id).first<{id:string}>()
  if(item)await this.enqueue(item.id)
  return this.get(id)
 }
 async cancelBatch(id:string){
  const row=await this.row(id)
  if(!row?.batch_id)throw missing()
  const now=Date.now()
  await this.env.DB.batch([
   this.prepare(`UPDATE video_jobs SET status='cancelled',error_code='VIDEO_CANCELLED',lease_token=NULL,completed_at=?,updated_at=? WHERE user_id=? AND batch_id=? AND status IN ('queued','submitting','polling','saving') AND ${validSessionSql()}`).bind(now,now,this.userId,row.batch_id,this.sessionId,this.userId,now),
   this.prepare(`UPDATE provider_runs SET status='superseded',error_code='VIDEO_CANCELLED',result_json=NULL,${usageSql},completed_at=?,updated_at=? WHERE user_id=? AND status='submitted' AND EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=provider_runs.id AND v.user_id=provider_runs.user_id AND v.batch_id=? AND v.status='cancelled')`).bind(now,now,this.userId,row.batch_id)
  ])
  const discarded=await this.prepare("SELECT * FROM video_jobs WHERE user_id=? AND batch_id=? AND status='cancelled' AND output_asset_id IS NOT NULL").bind(this.userId,row.batch_id).all<VideoRow>()
  for(const output of discarded.results)await this.discard(output)
  return this.get(id)
 }
 // Recover an existing original only. Never submit a new generation.
 async recoverOutput(id:string){
  const row=await this.row(id)
  if(!row)throw missing()
  if(row.status==='succeeded'||row.status==='polling'||row.status==='saving')return this.get(id)
  if(!canRecoverOutput(row))throw unavailable()
  if(!await hasStaged(this.env,row)&&!JSON.parse(row.input_json).options)throw videoUnavailable()
  mediaProcessorEndpoint(this.env)
  const now=Date.now(),deadline=now+videoTiming(JSON.parse(row.input_json).timing??(await runtime(this.env)).times).videoRunMs
  const guard=this.guard({...row,session_id:this.sessionId})
  // Re-open only an explicitly requested recovery. No provider dispatch, no new tariff.
  await releaseDue(this.env,id)
  const where=`id=? AND user_id=? AND status='failed' AND provider_id=? AND error_code=? AND updated_at=?
    AND output_json IS NULL AND provider_state IN ('completed','succeeded')
    AND EXISTS(SELECT 1 FROM provider_runs WHERE id=? AND user_id=? AND status='failed' AND model_id=? AND credential_version=?)
    AND NOT EXISTS(SELECT 1 FROM video_jobs v WHERE v.user_id=? AND (v.status IN ('submitting','polling','saving') OR (v.status='queued' AND v.batch_id IS NOT video_jobs.batch_id)))
    AND ${guard.sql}`
  const args=[id,this.userId,row.provider_id!,row.error_code!,row.updated_at,id,this.userId,row.model_id,row.credential_version,this.userId,...guard.args]
  const results=await this.env.DB.batch([
   this.prepare(`UPDATE video_jobs SET status='polling',session_id=?,next_poll_at=0,lease_token=NULL,lease_until=0,
    input_json=json_set(CASE WHEN output_asset_id IS NULL THEN input_json ELSE json_set(input_json,'$.deliveryBase',?) END,'$.deliveryRecovered',1),output_asset_id=NULL,
    error_code=NULL,content_attempts=0,query_attempts=0,updated_at=?,deadline_at=?,completed_at=NULL
    WHERE ${where}`).bind(this.sessionId,crypto.randomUUID(),now,deadline,...args),
   this.prepare(`UPDATE provider_runs SET status='submitted',error_code=NULL,updated_at=?,deadline_at=?,completed_at=NULL
    WHERE id=? AND user_id=? AND status='failed' AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND status='polling' AND deadline_at=? AND session_id=?)`)
    .bind(now,deadline,id,this.userId,id,deadline,this.sessionId),
  ])
  if(!results[0].meta.changes){
   const current=await this.row(id)
   if(current&&['polling','saving','succeeded'].includes(current.status))return this.get(id)
   if(await this.prepare("SELECT 1 FROM video_jobs WHERE user_id=? AND status IN ('submitting','polling','saving')").bind(this.userId).first())throw new AuthError(409,'VIDEO_BUSY','正在处理其他视频，请稍后取回原片')
   throw unavailable()
  }
  await this.enqueue(id)
  return this.get(id)
 }
 async cancel(id:string){const row=await this.row(id);if(!row)throw missing();const now=Date.now();await this.env.DB.batch([
  this.prepare(`UPDATE video_jobs SET status='cancelled',error_code='VIDEO_CANCELLED',completed_at=?,updated_at=?,lease_token=NULL WHERE id=? AND user_id=? AND status IN ('queued','submitting','polling','saving') AND ${validSessionSql()}`).bind(now,now,id,this.userId,this.sessionId,this.userId,now),
  this.prepare(`UPDATE provider_runs SET status='superseded',error_code='VIDEO_CANCELLED',result_json=NULL,${usageSql},completed_at=?,updated_at=? WHERE id=? AND user_id=? AND status='submitted' AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND user_id=? AND status='cancelled')`).bind(now,now,id,this.userId,id,this.userId)
 ]);if(row.output_asset_id)await this.discard(row);return this.get(id)}
 // Run in the same D1 batch immediately after changing the job's deadline.
 private syncDeadline(row:VideoRow){
  return this.prepare(`UPDATE provider_runs SET deadline_at=(SELECT deadline_at FROM video_jobs WHERE id=?)
   WHERE id=? AND user_id=? AND status='submitted' AND changes()=1`).bind(row.id,row.id,row.user_id)
 }
 private async terminal(row:VideoRow,status:string,code:string,claim?:string,expiredAt?:number){
  const now=Date.now(),runStatus=status==='cancelled'||status==='superseded'?'superseded':status==='unknown_provider_state'?'unknown_provider_state':'failed'
  await this.env.DB.batch([
   this.prepare(`UPDATE video_jobs SET status=?,error_code=?,completed_at=?,updated_at=?,lease_token=NULL
    WHERE id=? AND status IN ('queued','submitting','polling','saving') ${claim?'AND lease_token=?':''} ${expiredAt?"AND (deadline_at<=? OR (status='submitting' AND lease_until<=?)) AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=COALESCE(video_jobs.batch_id,video_jobs.id) AND j.state='queued')":''}`).bind(status,code,now,now,row.id,...(claim?[claim]:[]),...(expiredAt?[expiredAt,expiredAt]:[])),
   this.prepare(`UPDATE provider_runs SET status=?,error_code=?,${usageSql},provider_request_id=COALESCE((SELECT provider_request_id FROM video_jobs WHERE id=?),provider_request_id),completed_at=?,updated_at=? WHERE id=? AND status='submitted' AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND status=?)`).bind(runStatus,code,row.id,now,now,row.id,row.id,status)
  ]);if(status==='failed'||status==='superseded')await releaseDue(this.env,row.id).catch(()=>{})
  const current=await this.prepare('SELECT * FROM video_jobs WHERE id=?').bind(row.id).first<VideoRow>();if(current&&videoTerminal(current.status)&&current.status!=='succeeded'&&current.output_asset_id)await this.discard(current)
  if(current&&videoTerminal(current.status)&&(!canRecoverOutput(current)||current.error_code==='INVALID_VIDEO_OUTPUT'))await dropStaged(this.env,current).catch(()=>{})
 }
 private async discard(row:VideoRow){
  if(!row.output_asset_id)return
  const service=new AssetService(this.env,row.user_id)
  for(const id of [row.output_asset_id,assetBase(row)+'-source']){
   try{const asset=await service.row(id);if(asset.status!=='active')await service.remove(asset.id,asset.version)}catch{/* Scheduled cleanup revisits unfinished output. */}
  }
 }
 private async reconcile(row:VideoRow){
  if(!row.output_asset_id||row.status==='succeeded')return
  // The job's terminal output pointer is a durable tombstone, even after a group was deleted.
  // Revisit it on Cron so a late/ambiguous R2 write cannot permanently escape cleanup.
  await this.discard(row)
  await this.prepare("UPDATE video_jobs SET next_poll_at=? WHERE id=? AND status NOT IN ('queued','submitting','polling','saving','succeeded')").bind(Date.now()+300000,row.id).run()
 }
 async process(id:string){
  await this.expire();let row=await this.prepare('SELECT * FROM video_jobs WHERE id=?').bind(id).first<VideoRow>();if(!row)return;if(videoTerminal(row.status)){await this.reconcile(row);return}

  const timing=JSON.parse(row.input_json).timing??(await runtime(this.env)).times
  const {modelRunMs,videoProcessingMs,videoRunMs,videoSaveMs}=videoTiming(timing)
  const now=Date.now(),claim=(this.env.localExecutorId?'local:'+this.env.localExecutorId+':':'')+crypto.randomUUID(),guard=this.guard(row)
  if(row.status==='submitting'||row.lease_until>now||row.next_poll_at>now)return
  if(!await this.valid(row)){await this.terminal(row,'superseded','VIDEO_ACCESS_CHANGED');return}
  if(row.status==='queued'){
   if(!JSON.parse(row.input_json).options){await this.terminal(row,'failed','VIDEO_PROVIDER_UNAVAILABLE');return}
   requireModelNetwork(this.env)
   const scheduled=await this.prepare(`UPDATE video_jobs SET lease_token=?,lease_until=?,updated_at=?
    WHERE id=? AND status='queued' AND provider_id IS NULL AND lease_until<=? AND error_code IS NOT 'VIDEO_BATCH_PAUSED'
    AND NOT EXISTS(SELECT 1 FROM video_jobs v WHERE v.user_id=video_jobs.user_id AND (v.status IN ('submitting','polling','saving') OR
      (v.batch_id=video_jobs.batch_id AND v.status='queued' AND v.output_index<video_jobs.output_index)))
    AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=COALESCE(video_jobs.batch_id,video_jobs.id) AND (j.state!='running' OR j.stop_requested=1))
    AND ${guard.sql}`).bind(claim,now+videoRunMs+timing.vision*1000,now,row.id,now,...guard.args).run()
   if(!scheduled.meta.changes)return
   try{
    const accepted=await beginVideo(this.env,row,claim,()=>this.valid(row!))
    if(accepted){
     const current=await this.prepare("SELECT status,next_poll_at FROM video_jobs WHERE id=?").bind(row.id).first<{status:string;next_poll_at:number}>()
     if(current?.status==='polling')await this.enqueue(row.id,Math.max(0,Math.ceil((current.next_poll_at-Date.now())/1000)))
     return
    }
   }catch(error){
    const current=await this.prepare("SELECT * FROM video_jobs WHERE id=? AND lease_token=?").bind(row.id,claim).first<VideoRow>()
    if(!current)return
    const code=error instanceof AuthError?error.code:'VIDEO_SUBMISSION_UNCONFIRMED'
    const waiting=current.status==='queued'&&['PROVIDER_CAPACITY','MODEL_NOT_SENT','COMMUNITY_OFFLINE'].includes(code)
    if(!waiting){
     const unknown=current.status==='submitting'&&code!=='VIDEO_REQUEST_REJECTED'
     await this.terminal(current,unknown?'unknown_provider_state':'failed',unknown?'VIDEO_SUBMISSION_UNCONFIRMED':code,claim)
     return
    }
   }
   await this.prepare("UPDATE video_jobs SET lease_token=NULL,lease_until=0,next_poll_at=? WHERE id=? AND status='queued' AND lease_token=?").bind(Date.now()+3000,row.id,claim).run()
   await this.enqueue(row.id,3)
   return
  }
  const claimed=await this.prepare(`UPDATE video_jobs SET lease_token=?,lease_until=?,query_attempts=query_attempts+1,updated_at=? WHERE id=? AND status IN ('polling','saving') AND lease_until<=? AND next_poll_at<=? AND provider_id IS NOT NULL AND deadline_at>MAX(?,${databaseNowMs}) AND ${guard.sql}`).bind(claim,now+videoRunMs,now,row.id,now,now,now,...guard.args).run();if(claimed.meta.changes!==1)return
  row={...row,lease_token:claim}
  let failureCode='VIDEO_READ_FAILED'
  let secrets:string[]=[]
  try{
   const confirmed=row.kind==='live'&&['completed','succeeded'].includes(row.provider_state??'')
   let raw:Uint8Array|undefined=confirmed?await readStaged(this.env,row):undefined
   if(!raw){
    const options=JSON.parse(row.input_json).options
    if(!options){await this.terminal(row,confirmed?'failed':'unknown_provider_state',confirmed?'VIDEO_CONTENT_UNAVAILABLE':'VIDEO_PROVIDER_UNAVAILABLE',claim);return}
    failureCode='VIDEO_CONTENT_UNAVAILABLE'
    raw=await retrieveVideo(this.env,row,claim)
    if(!raw){await this.enqueue(row.id,options.pollSeconds??8);return}
   }
   secrets=await loadProviderSecrets(this.env,row.user_id)
   if(videoContainsSecret(raw,secrets))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','原片安全校验失败')
   if(row.content_attempts>=5){await this.terminal(row,'failed','VIDEO_CONTENT_UNAVAILABLE',claim);return}
   const contentGuard=this.guard(row),saveAt=Date.now()
   const [saving]=await this.env.DB.batch([
    this.prepare(`UPDATE video_jobs SET status='saving',content_attempts=content_attempts+1,lease_until=?,
     deadline_at=CASE WHEN content_attempts=0 THEN MAX(deadline_at,?) ELSE deadline_at END
     WHERE id=? AND lease_token=? AND status IN ('polling','saving') AND deadline_at>MAX(?,${databaseNowMs}) AND ${contentGuard.sql}`)
     .bind(saveAt+modelRunMs,saveAt+videoSaveMs,row.id,claim,saveAt,...contentGuard.args),
    this.syncDeadline(row)
   ])
   if(saving.meta.changes!==1){await this.terminal(row,'superseded','VIDEO_ACCESS_CHANGED',claim);return}
   const settings=JSON.parse(row.input_json) as VideoSettings&{creationSettings?:{quantity?:number;cameraModel?:string};providerSettings?:VideoSettings;protocol:string;silentLive?:boolean;editBeforeDelivery?:boolean}
   const delivery=!!settings.creationSettings?.quantity||!!row.task_id&&!!settings.providerSettings
   const upstream=settings.providerSettings??settings
   failureCode='MEDIA_PROCESSING_FAILED'
   const {bytes,video}=delivery?await prepareLiveSource(this.env,row,raw,timing.compose*1000):{bytes:raw,video:inspectMp4(raw)}
   failureCode='VIDEO_STORAGE_FAILED'
   // Keep the original even if its native dimensions differ. Editing never
   // calls the video provider, and normalization runs only on confirmation.
   if(delivery&&settings.editBeforeDelivery){
    await this.publish(row,claim,bytes,video,secrets)
    return
   }
   const sizeMatches=matchesSourceSize(row.model_id,settings.protocol,upstream,video)||delivery&&video.width>=settings.width&&video.height>=settings.height
   if(!sizeMatches||(delivery?video.duration+0.001<settings.seconds:Math.abs(video.duration-settings.seconds)>0.5||Math.abs(video.fps-24)>0.1))throw new AuthError(502,'VIDEO_PROFILE_MISMATCH','视频实际参数不符合请求组合，较短视频不会补帧或拉伸')
   if(!await this.valid(row)){await this.terminal(row,'superseded','VIDEO_ACCESS_CHANGED',claim);return}
   if(settings.silentLive||delivery&&!!row.task_id){
    const processingLease=await this.prepare("UPDATE video_jobs SET lease_until=? WHERE id=? AND lease_token=? AND status='saving' AND deadline_at>?").bind(Date.now()+videoProcessingMs,row.id,claim,Date.now()).run()
    if(processingLease.meta.changes!==1)return
    const invocationId=crypto.randomUUID()
    try{
     // Explicit normalization also fixes the frame timeline when the source already matches.
     const targetSize=delivery||settings.providerSettings?settings.size:undefined
     const expected=targetSize?settings:video
     failureCode='MEDIA_PROCESSING_FAILED'
     const processed=await processMedia(this.env,bytes,row.id,'android',{invocationId,timeoutMs:timing.compose*1000,seconds:delivery?settings.seconds:undefined,targetSize,cameraModel:settings.creationSettings?.cameraModel})
     if(processed.video.width!==expected.width||processed.video.height!==expected.height||Math.abs(processed.video.duration-settings.seconds)>1/24+1e-6)throw new AuthError(502,'VIDEO_PROFILE_MISMATCH','静音处理后的视频参数不符')
     if(!await this.valid(row)){await this.terminal(row,'superseded','VIDEO_ACCESS_CHANGED',claim);return}
     failureCode='VIDEO_STORAGE_FAILED'
     await this.publish(row,claim,processed.videoBytes,processed.video,secrets,delivery?{bytes,sourceDuration:video.duration,trimStart:0,trimEnd:processed.video.duration}:undefined)
     return
    }finally{await releaseMedia(this.env,invocationId)}
   }
   await this.publish(row,claim,bytes,video,secrets);return
  }catch(error){
   const code=error instanceof AuthError?error.code:failureCode
   if(['VIDEO_REQUEST_REJECTED','INVALID_ENDPOINT','CREDENTIAL_CHANGED','INVALID_VIDEO_OUTPUT','VIDEO_PROFILE_MISMATCH','UNSAFE_PROVIDER_RESPONSE','VIDEO_INPUT_CHANGED'].includes(code)||row.content_attempts>=4)await this.terminal(row,'failed',code,claim)
   else await this.defer(row,claim,code)
  }
 }
 private async defer(row:VideoRow,claim:string,error?:string){
  // Only retry polling, retrieval or local delivery, never the submit request.
  const delay=error?[10,20,40,60][Math.min(3,row.content_attempts)]:15
  const change=await this.prepare("UPDATE video_jobs SET status='polling',lease_token=NULL,lease_until=0,next_poll_at=?,error_code=?,updated_at=? WHERE id=? AND lease_token=? AND status IN ('polling','saving')").bind(Date.now()+delay*1000,error??null,Date.now(),row.id,claim).run()
  if(change.meta.changes)await this.enqueue(row.id,delay)
 }
 private async publish(row:VideoRow,claim:string,bytes:Uint8Array,video:ReturnType<typeof inspectMp4>,secrets:readonly string[],normalization?:{bytes:Uint8Array;sourceDuration:number;trimStart:number;trimEnd:number}){
  const assertSafe=async(value?:unknown)=>{
   const activeSecrets=await loadProviderSecrets(this.env,row.user_id,secrets)
   for(const file of normalization?[bytes,normalization.bytes]:[bytes])if(videoContainsSecret(file,activeSecrets))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','供应商响应含敏感信息，已阻止保存')
   if(containsAnySecret(value,activeSecrets))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','供应商响应含敏感信息，已阻止保存')
  };await assertSafe()
  const id=assetBase(row)+'-video',group=assetBase(row)+'-group',now=Date.now(),policy=await retention(this.env,'generated_video',now),key='users/'+row.user_id+'/'+group+'/'+id,checksum=await crypto.subtle.digest('SHA-256',bytes as BufferSource),hex=Array.from(new Uint8Array(checksum),b=>b.toString(16).padStart(2,'0')).join(''),guard=this.guard(row)
  const inserted=await this.env.DB.batch([
   this.prepare(`INSERT OR IGNORE INTO asset_groups(id,user_id,group_type,created_at,updated_at,expires_at,retention_policy_version) SELECT ?,?,'generated_video',?,?,?,? WHERE EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND lease_token=? AND status='saving') AND ${guard.sql}`).bind(group,row.user_id,now,now,policy.expiresAt,policy.version,row.id,claim,...guard.args),
   this.prepare("INSERT OR IGNORE INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,checksum_sha256,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at) SELECT ?,?,?,'generated_video',?,?,'video/mp4',?,?,'',0,?,?,g.expires_at FROM asset_groups g WHERE g.id=? AND g.user_id=? AND g.status='active' AND g.expires_at>?").bind(id,row.user_id,group,key,'video-'+row.id.slice(0,8)+'.mp4',bytes.length,hex,now,now,group,row.user_id,now),
   this.prepare("UPDATE video_jobs SET output_asset_id=? WHERE id=? AND lease_token=? AND status='saving' AND EXISTS(SELECT 1 FROM assets WHERE id=? AND user_id=video_jobs.user_id AND status='pending')").bind(id,row.id,claim,id)
  ])
  if(inserted[2].meta.changes!==1)throw unavailable()
  const staged=await new AssetService(this.env,row.user_id).row(id)
  if(staged.status!=='pending'||staged.file_size!==bytes.length||staged.checksum_sha256!==hex)throw new AuthError(502,'VIDEO_STORAGE_CONFLICT','视频重试内容与已登记文件不一致')
  const object=await this.env.MEDIA.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'video/mp4'},customMetadata:{sha256:hex,videoJobId:row.id}})
  if(!object){const existing=await this.env.MEDIA.head(key);if(!existing||existing.size!==bytes.length||existing.customMetadata?.sha256!==hex)throw new AuthError(502,'VIDEO_STORAGE_CONFLICT','视频私有存储内容冲突')}
  const originalId=normalization?assetBase(row)+'-source':null
  if(normalization&&originalId){
   const raw=normalization.bytes,rawKey='users/'+row.user_id+'/'+group+'/'+originalId
   const rawHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw as BufferSource)),b=>b.toString(16).padStart(2,'0')).join('')
   await this.prepare(`INSERT OR IGNORE INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,checksum_sha256,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at)
    SELECT ?,?,?,'generated_video',?,?,'video/mp4',?,?,'',0,?,?,g.expires_at FROM asset_groups g WHERE g.id=? AND g.user_id=? AND g.status='active' AND g.expires_at>?
    AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND status='saving' AND lease_token=?) AND ${guard.sql}`)
    .bind(originalId,row.user_id,group,rawKey,'source-'+row.id.slice(0,8)+'.mp4',raw.length,rawHash,now,now,group,row.user_id,now,row.id,claim,...guard.args).run()
   const rawAsset=await new AssetService(this.env,row.user_id).row(originalId)
   if(rawAsset.status!=='pending'||rawAsset.checksum_sha256!==rawHash||rawAsset.file_size!==raw.length)throw unavailable()
   const written=await this.env.MEDIA.put(rawKey,raw,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'video/mp4'},customMetadata:{sha256:rawHash,videoJobId:row.id}})
   if(!written){const saved=await this.env.MEDIA.head(rawKey);if(saved?.customMetadata?.sha256!==rawHash||saved.size!==raw.length)throw unavailable()}
  }
  const settings=JSON.parse(row.input_json)
  const appleDelivery=!settings.editBeforeDelivery&&settings.appleDeliveryMode==='ios_shortcut'&&['avc1','avc3','h264'].includes(video.codec)?{
   platform:'apple',format:'ios_shortcut_video_source',deliveryMode:'shortcut',validationStatus:'video_validated',
   deviceVerificationStatus:'not_tested',durationSeconds:video.duration,coverTimestampSeconds:0,
   videoCodec:'h264',videoMime:'video/mp4',checksumSha256:hex,fileSize:bytes.length,warnings:[],
  }:undefined
  const asset=await new AssetService(this.env,row.user_id).row(id)
  const output={assetId:id,expiresAt:Math.min(asset.expires_at,asset.group_expires),video,mediaType:'video/mp4',livePhoto:false,...(appleDelivery?{appleDelivery}:{}),...(normalization?{originalAssetId:originalId,normalization:{sourceDuration:normalization.sourceDuration,trimStart:normalization.trimStart,trimEnd:normalization.trimEnd}}:{})}
  const current=await this.prepare('SELECT * FROM video_jobs WHERE id=?').bind(row.id).first<VideoRow>()
  await assertSafe({output,providerRequestId:current?.provider_request_id})
  const done=await this.env.DB.batch([
   this.prepare(`UPDATE video_jobs SET status='succeeded',progress=100,error_code=NULL,
    input_json=CASE WHEN kind='live' AND content_attempts>1 THEN json_set(input_json,'$.deliveryRecovered',1) ELSE input_json END,output_json=?,completed_at=?,updated_at=?,lease_token=NULL WHERE id=? AND lease_token=? AND status='saving' AND deadline_at>MAX(?,${databaseNowMs}) AND ${guard.sql} AND (SELECT COUNT(*) FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id IN (?,?) AND a.user_id=video_jobs.user_id AND a.status='pending' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>MAX(?,${databaseNowMs}))=?`).bind(JSON.stringify(output),Date.now(),Date.now(),row.id,claim,Date.now(),...guard.args,id,originalId,Date.now(),originalId?2:1),
   this.prepare("UPDATE assets SET status='active',updated_at=?,version=version+1 WHERE id IN (?,?) AND user_id=? AND status='pending' AND changes()=1 AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND status='succeeded' AND output_asset_id=?)").bind(Date.now(),id,originalId,row.user_id,row.id,id),
   this.prepare("UPDATE provider_runs SET status='succeeded',result_json=?,provider_request_id=?,input_tokens=?,output_tokens=?,total_tokens=?,output_count=1,completed_at=?,updated_at=? WHERE id=? AND user_id=? AND status='submitted' AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND status='succeeded')").bind(JSON.stringify(output),current?.provider_request_id??null,JSON.parse(current?.usage_json??'{}').inputTokens??null,JSON.parse(current?.usage_json??'{}').outputTokens??null,JSON.parse(current?.usage_json??'{}').totalTokens??null,Date.now(),Date.now(),row.id,row.user_id,row.id),
   ...(settings.editBeforeDelivery?[this.prepare("UPDATE video_jobs SET output_asset_id=NULL WHERE id=? AND user_id=? AND status='succeeded' AND output_asset_id=?").bind(row.id,row.user_id,id)]:[]),

  ])
  if(done[0].meta.changes===1){
   await dropStaged(this.env,row).catch(()=>{})
   await this.refreshTicket(row).catch(()=>{})
  }
  if(done[0].meta.changes===1)await releaseDue(this.env,row.id).catch(()=>{/* Retried by maintenance. */})
  if(done[0].meta.changes!==1)await this.terminal({...row,output_asset_id:id},'superseded','VIDEO_ACCESS_CHANGED',claim)
 }
 // A manually recovered item may belong to an already closed ticket.
 private async refreshTicket(row:VideoRow){
  await this.prepare(`WITH batch AS (
   SELECT count(*) n,sum(status='succeeded') ok FROM video_jobs WHERE user_id=? AND COALESCE(batch_id,id)=?
  ) UPDATE studio_jobs SET done=batch.ok,failed=total-batch.ok,
    state=CASE WHEN batch.ok=total THEN 'done' ELSE 'failed' END,
    label=CASE WHEN batch.ok=total THEN 'Live 图已生成' ELSE '请查看视频详情' END,
    error=CASE WHEN batch.ok=total THEN NULL ELSE error END,updated_at=?
   FROM batch WHERE kind='live' AND user_id=? AND result_id=? AND state='failed' AND stop_requested=0
    AND total=batch.n AND batch.ok>done`)
   .bind(row.user_id,row.batch_id??row.id,Date.now(),row.user_id,row.batch_id??row.id).run()
 }
 async compose(id:string,body:Record<string,unknown>){
  const row=await this.row(id)
  if(!row||row.kind!=='live')throw missing()
  const input=JSON.parse(row.input_json)
  if(!input.editBeforeDelivery||row.status!=='succeeded'||!row.output_json)throw unavailable()
  const previous=JSON.parse(row.output_json)
  const cut={startMs:body.startMs,endMs:body.endMs,speed:body.speed} as LiveCut
  const coverFrame=body.coverFrame===undefined?0:body.coverFrame
  if(typeof coverFrame!=='number'||!Number.isSafeInteger(coverFrame)||coverFrame<0)
   throw new AuthError(400,'INVALID_COVER_FRAME','请选择成片范围内的封面帧')
  // Replays of a committed edit are free. Changing a cut requires the exact
  // version the editor opened, even when two browsers submit at once.
  if(row.output_asset_id&&previous.cut?.startMs===cut.startMs&&previous.cut?.endMs===cut.endMs&&previous.cut?.speed===cut.speed&&(previous.coverFrame??0)===coverFrame)return this.get(id)
  if((body.expectedAssetId??null)!==row.output_asset_id)throw new AuthError(409,'CLIP_VERSION_CHANGED','成片已更新，请刷新后重新剪辑')
  const source=row.output_asset_id?previous.originalSource??{
   assetId:previous.originalAssetId,expiresAt:previous.expiresAt,
   video:{...previous.video,duration:previous.normalization?.sourceDuration}
  }:previous
  if(source.assetId!==assetBase(row)+'-video'||!Number.isFinite(source.video?.duration))throw unavailable()
  const frames=cutFrames(cut,source.video.duration)
  if(frames&&coverFrame>=frames)throw new AuthError(400,'INVALID_COVER_FRAME','封面帧超出成片范围')
  if(!frames)throw new AuthError(400,'INVALID_CUT','请检查所选片段和速度，成片需在 1 至 12 秒之间')
  const service=new AssetService(this.env,this.userId),asset=await service.row(source.assetId)
  if(!service.public(asset).available||asset.asset_type!=='generated_video'||asset.asset_group_id!==assetBase(row)+'-group')
   throw new AuthError(410,'VIDEO_OUTPUT_EXPIRED','原片已到期或不可用')
  const timeoutMs=await waitMs(this.env,'compose')
  const claim=crypto.randomUUID(),now=Date.now()
  const locked=await this.prepare(`UPDATE video_jobs SET lease_token=?,lease_until=? WHERE id=? AND user_id=?
   AND status='succeeded' AND output_asset_id IS ? AND (lease_token IS NULL OR lease_until<=?)
   AND ${validSessionSql()}`).bind(claim,now+timeoutMs+40000,id,this.userId,row.output_asset_id,now,this.sessionId,this.userId,now).run()
  if(!locked.meta.changes)throw new AuthError(409,'CLIP_BUSY','正在合成，请稍后刷新查看')
  const target=id+'-clip-'+claim,key='users/'+this.userId+'/'+asset.asset_group_id+'/'+target
  let stage='读取原片'
  try{
   await mediaPhase(this.env,id,'Live 合成开始',JSON.stringify({cut,coverFrame,size:input.size}))
   const obj=await this.env.MEDIA.get(asset.object_key)
   if(!obj||obj.size!==asset.file_size||obj.size>32*1024*1024)throw unavailable()
   const bytes=new Uint8Array(await obj.arrayBuffer())
   stage='裁剪与转码'
   const {video,videoBytes}=await composeClip(this.env,bytes,id,{timeoutMs,seconds:input.providerSettings?.seconds??input.seconds,cut,targetSize:input.size,cameraModel:input.creationSettings?.cameraModel})
   if(video.width!==input.width||video.height!==input.height||Math.round(video.duration*24)!==frames)
    throw new AuthError(502,'CLIP_PROCESSING_FAILED','合成参数不符，原片已保留，请重试合成')
   const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',videoBytes as BufferSource)),b=>b.toString(16).padStart(2,'0')).join('')
   const appleDelivery=input.appleDeliveryMode==='ios_shortcut'?{
    platform:'apple',format:'ios_shortcut_video_source',deliveryMode:'shortcut',validationStatus:'video_validated',
    deviceVerificationStatus:'not_tested',durationSeconds:video.duration,coverTimestampSeconds:coverTimeSeconds(coverFrame),
    videoCodec:'h264',videoMime:'video/mp4',checksumSha256:hex,fileSize:videoBytes.length,warnings:[],
   }:undefined
   const output=JSON.stringify({assetId:target,expiresAt:source.expiresAt,video,mediaType:'video/mp4',livePhoto:false,
    originalAssetId:asset.id,originalSource:{assetId:asset.id,expiresAt:source.expiresAt,video:row.output_asset_id&&!previous.originalSource?inspectMp4(bytes,false,true,true):source.video},cut,coverFrame,appleDelivery,normalization:{sourceDuration:source.video.duration,trimStart:cut.startMs/1000,trimEnd:cut.endMs/1000}})
   stage='保存视频'
   await this.env.MEDIA.put(key,videoBytes,{httpMetadata:{contentType:'video/mp4'},customMetadata:{sha256:hex}})
   const at=Date.now()
   stage='成片入库'
   const [inserted]=await this.env.DB.batch([
    this.prepare(`INSERT INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,checksum_sha256,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at,status)
     SELECT ?,a.user_id,a.asset_group_id,'generated_video',?,?,'video/mp4',?,?,'',0,?,?,MIN(a.expires_at,g.expires_at),'active'
     FROM assets a JOIN asset_groups g ON a.asset_group_id=g.id AND g.user_id=a.user_id
     WHERE a.id=? AND a.user_id=? AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>MAX(?,${databaseNowMs})
     AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND user_id=a.user_id AND lease_token=? AND status='succeeded' AND output_asset_id IS ?)
     AND ${validSessionSql()}`).bind(target,key,'live-'+id.slice(0,8)+'.mp4',videoBytes.length,hex,at,at,asset.id,this.userId,at,id,claim,row.output_asset_id,this.sessionId,this.userId,at),
    this.prepare("UPDATE video_jobs SET output_asset_id=?,output_json=?,lease_token=NULL,lease_until=0,updated_at=? WHERE id=? AND user_id=? AND lease_token=? AND changes()=1").bind(target,output,at,id,this.userId,claim),
    this.prepare("UPDATE provider_runs SET result_json=?,updated_at=? WHERE id=? AND user_id=? AND status='succeeded' AND changes()=1").bind(output,at,id,this.userId),
    // A saved work is an immutable snapshot of its old MP4. Never let its
    // download button resolve the job's new cut, or reuse it for the new save.
    ...(row.output_asset_id?[this.prepare(`UPDATE works SET generation_run_id=NULL WHERE user_id=? AND generation_run_id=?
     AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND user_id=? AND output_asset_id=?)`).bind(this.userId,id,id,this.userId,target)]:[])
   ])
   if(!inserted.meta.changes)throw unavailable()
   await mediaPhase(this.env,id,'Live 合成完成',video.width+'×'+video.height+' · '+video.duration+'s')
   return await this.get(id)
  }catch(error){
   await mediaPhase(this.env,id,'Live 合成异常',stage+' · '+mediaCause(error))
   // A lost acknowledgement must never remove an already-published clip.
   const saved=await this.row(id)
   if(saved?.output_asset_id===target)return this.get(id)
   // Another tab may already have committed a newer edit after a lost reply.
   if(await this.prepare("SELECT 1 FROM assets WHERE id=? AND user_id=? AND status='active'").bind(target,this.userId).first())throw error
   await this.env.MEDIA.delete(key).catch(()=>{})
   if(error instanceof AuthError)throw error
   throw new AuthError(503,'CLIP_INCOMPLETE',stage+'未完成，原片已保留，请稍后重新确认合成，无需重新生成视频')
  }finally{
   await this.prepare('UPDATE video_jobs SET lease_token=NULL,lease_until=0 WHERE id=? AND user_id=? AND lease_token=?').bind(id,this.userId,claim).run()
  }
 }
 async saveWork(id:string){
  const row=await this.row(id);if(!row||row.kind!=='live')throw missing();const existing=await this.prepare('SELECT id FROM works WHERE user_id=? AND generation_run_id=?').bind(this.userId,id).first<{id:string}>();if(existing)return new BusinessRepository(this.env.DB,this.userId).get('works',existing.id)
  if(row.status!=='succeeded'||!row.output_json||!row.output_asset_id)throw new AuthError(409,'VIDEO_OUTPUT_NOT_READY','视频尚未成功入库')
  const output=JSON.parse(row.output_json),asset=await new AssetService(this.env,this.userId).row(output.assetId);if(!new AssetService(this.env,this.userId).public(asset).available)throw new AuthError(410,'VIDEO_OUTPUT_EXPIRED','视频已到期或不可用')
  const now=Date.now(),work=crypto.randomUUID(),data=JSON.stringify({assetIds:[output.assetId],...(row.task_id?{taskId:row.task_id}:{})})
  await this.prepare(`INSERT INTO works(id,user_id,name,kind,data_json,created_at,updated_at,history_expires_at,generation_run_id,generation_task_id) SELECT ?,?,?,'live',?,?,?,?,?,? WHERE ${validSessionSql()} AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND user_id=? AND status='succeeded' AND output_asset_id=?) AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>MAX(?,${databaseNowMs})) ON CONFLICT DO NOTHING`).bind(work,this.userId,'Live原始视频 · '+id.slice(0,8),data,now,now,now+30*86400000,id,row.task_id,this.sessionId,this.userId,now,id,this.userId,output.assetId,output.assetId,this.userId,now).run()
  const saved=await this.prepare('SELECT id FROM works WHERE user_id=? AND generation_run_id=?').bind(this.userId,id).first<{id:string}>();if(!saved)throw unavailable();return new BusinessRepository(this.env.DB,this.userId).get('works',saved.id)
 }
}
