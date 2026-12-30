import {pinCopy} from '../points/holds'
import {ProviderRepository} from '../providers/repository'
import {taskModule} from '../../shared/module-access'
import {checkQueue,userLimits} from '../providers/scheduling'
import {readAutoWash} from '../photo-wash/automatic'
import {canvasDelivery} from '../../commerce-lab/ai/delivery.mjs'
import {memberRun} from '../providers/member-delivery'
import {promptPinsSql} from '../prompts/photography'
import {stopJob} from './control'
import type {Env} from '../../src/worker/env'
import {createAuth,requireModule,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {string,keys,version} from '../business/schema'
import {batchNoteLinks} from '../../src/shared/batch-note-links'
import {requireQueue,wake,active,ahead} from './queue'

const invalid=()=>new AuthError(400,'JOB_INPUT','请检查任务参数、链接和分类')
const columns=`SELECT id,kind,task_id taskId,result_id resultId,stop_requested stopping,state,label,error,total,done,failed,updated_at updatedAt,created_at createdAt,
 CASE WHEN kind='vision' THEN COALESCE(json_extract(dispatch_ref,'$.operation'),json_extract(payload,'$.operation')) END operation,
 CASE WHEN j.request_key LIKE 'edit-%' THEN (SELECT e.work_id FROM full_note_edits e WHERE e.id=j.result_id AND e.user_id=j.user_id) END workId,
 (SELECT t.kind FROM tasks t WHERE t.user_id=j.user_id AND t.id=j.task_id) taskKind,
 (SELECT t.name FROM tasks t WHERE t.user_id=j.user_id AND t.id=j.task_id) taskName,
 CASE WHEN kind='capture' AND state='running' AND claim IS NOT NULL AND dispatch_ref IS NOT NULL AND lease_until>0 THEN lease_until END idleDeadline,
 CASE WHEN kind='capture' THEN json_extract(payload,'$.pause') END pausing,
 CASE WHEN kind='capture' THEN json_extract(payload,'$.hd') END hd,
 CASE WHEN kind='capture' THEN json_extract(payload,'$.expectedPoints') END unit,
 CASE WHEN kind='wash' THEN (SELECT COALESCE(SUM(json_extract(i.value,'$.charged')),0) FROM photo_wash_batches b,json_each(b.items_json) i WHERE b.id=j.result_id AND b.user_id=j.user_id) ELSE (SELECT COALESCE(SUM(charged),0) FROM studio_job_notes WHERE job_id=j.id) END charged,
 ${ahead} ahead FROM studio_jobs j WHERE user_id=?`
export async function handleJobs(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),match=/^\/api\/v1\/jobs(?:\/([a-z0-9-]+)(?:\/(retry|pause|stop|cancel))?)?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),actor=await requireSession(request,auth),user=actor.user.id,db=env.DB
 const get=async(id:string)=>{
  const row=await db.prepare(columns+' AND id=?').bind(user,id).first()
  if(!row)throw new AuthError(404,'NOT_FOUND','任务不存在')
  if(row.kind==='capture')row.notes=(await db.prepare("SELECT ordinal,state,name,charged,cached,error,retry_at retryAt FROM studio_job_notes WHERE job_id=? ORDER BY ordinal").bind(id).all()).results
  if(row.kind==='vision'&&row.done&&row.resultId){
   const {ProviderRuns}=await import('../providers/runs')
   row.analysis=memberRun(await new ProviderRuns(env,user,actor.sessionId).get(String(row.resultId)))
  }
  if(row.kind==='commerce'){
   const data=await db.prepare('SELECT response_json FROM studio_jobs WHERE user_id=? AND id=?').bind(user,id).first<string>('response_json')
   if(data)row.canvas=canvasDelivery(JSON.parse(data))
  }
  return row
 }
 // Recovery is deliberately lookup-only: unlike dispatch or status polling,
 // this path never creates a job, wakes the executor, or submits a provider request.
 // The user/request_key unique index also covers completed and cancelled tickets.
 if(request.method==='POST'&&match[1]==='lookup'&&!match[2]){
  validateOrigin(request,env)
  const body=await readJson(request,1024)
  keys(body,['kind','tokens'])
  const {kind,tokens}=body
  if((kind!=='single'&&kind!=='reverse')||!Array.isArray(tokens)||!tokens.length||
    tokens.length>(kind==='single'?4:1)||new Set(tokens).size!==tokens.length||
    !tokens.every(k=>typeof k==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(k)))throw invalid()
  const {results}=await db.prepare(`SELECT k.key position,j.id,j.task_id taskId,j.state
     FROM json_each(?) k LEFT JOIN studio_jobs j ON j.user_id=? AND j.request_key=(?||k.value)
     ORDER BY k.key`).bind(JSON.stringify(tokens),user,kind+'-').all()
  return json(requestId,200,{items:results})
 }
 if(request.method==='GET'){
  if(match[1]){
   const row=await get(match[1])
   if(!['capture','images','full-note'].includes(String(row.kind))||row.state!=='running')return json(requestId,200,row)
   await wake(env,user)
   return json(requestId,200,await get(match[1]))
  }
  const list=await db.prepare(columns+` ORDER BY CASE WHEN ${active} THEN 0 ELSE 1 END,CASE WHEN ${active} THEN seq ELSE -updated_at END LIMIT 100`).bind(user).all()
  if(list.results.some(row=>row.state==='queued'||row.state==='running'))await wake(env,user)
  if(url.searchParams.get('limits')==='1'){
   const {image,video,jobs,queue}=await userLimits(env,user)
   return json(requestId,200,{items:list.results,limits:{image,video,jobs,queue}})
  }
  return json(requestId,200,{items:list.results})
 }
 if(request.method!=='POST'||match[1]&&!match[2])throw invalid()
 validateOrigin(request,env)
 if(match[2]==='stop'||match[2]==='cancel'){
  await stopJob(env,user,match[1],match[2]==='cancel'?'queued':'running')
  return json(requestId,200,await get(match[1]))
 }
 requireQueue(env)

 const body=await readJson(request,256*1024),now=Date.now()
 if(match[2]==='pause'){
  keys(body,[])
  const result=await db.prepare(`UPDATE studio_jobs SET
   payload=json_set(payload,'$.pause',CASE WHEN claim IS NULL THEN 0 ELSE 1 END),
   state=CASE WHEN claim IS NULL THEN 'paused' ELSE state END,
   label=CASE WHEN claim IS NULL THEN '已暂停' ELSE '当前篇完成后暂停' END,updated_at=?
   WHERE user_id=? AND id=? AND kind='capture' AND stop_requested=0 AND ${active}`).bind(now,user,match[1]).run()
  if(!result.meta.changes)throw new AuthError(409,'TASK_CHANGED','解析状态已更新，请查看最新进度')
  await wake(env,user)
  return json(requestId,200,await get(match[1]))
 }
 if(match[2]){
  keys(body,['expectedPoints'])
  const id=match[1],row=await get(id)
  if(row.kind!=='capture'||!['failed','paused','stopped'].includes(String(row.state)))throw invalid()
  await requireModule(auth,actor,taskModule('capture',!!row.hd))
  const price=0
  const changed=await db.batch([
   db.prepare(`UPDATE studio_jobs SET seq=(SELECT MAX(seq)+1 FROM studio_jobs),stop_requested=0,session_id=?,state='queued',label='等待重试',failed=0,error=NULL,dispatch_at=0,
    updated_at=?,payload=json_set(payload,'$.expectedPoints',?,'$.pause',0) WHERE id=? AND user_id=? AND state IN ('failed','paused','stopped')
    AND NOT EXISTS(SELECT 1 FROM studio_job_notes WHERE job_id=? AND state='failed' AND retry_at>?)
    AND EXISTS(SELECT 1 FROM studio_job_notes WHERE job_id=? AND state!='done')`).bind(actor.sessionId,now,price,id,user,id,now,id),
   db.prepare("UPDATE studio_job_notes SET state='waiting',error=NULL,retry_at=0 WHERE job_id=? AND state='failed' AND changes()=1").bind(id)
  ])
  if(!changed[0].meta.changes)throw new AuthError(409,'NOT_READY','任务正在执行或尚未到重试时间')
  await wake(env,user)
  return json(requestId,202,await get(id))
 }
 const reverse=body.kind==='reverse',kind=reverse?'vision':string(body.kind,30,true),token=string(body.idempotencyKey,100,true)
 if(!/^[A-Za-z0-9_-]{16,100}$/.test(token)||!reverse&&!['single','variants','copywriting','capture'].includes(kind))throw invalid()
 await requireModule(auth,actor,taskModule(kind,body.hd===true))
 const key=(reverse?'reverse':kind)+'-'+token
 const previous=await db.prepare('SELECT id FROM studio_jobs WHERE user_id=? AND request_key=?').bind(user,key).first<string>('id')
 if(previous)return json(requestId,200,await get(previous))
 let payload:Record<string,unknown>,links:string[]=[],taskId:string|null=null
 if(reverse){
  keys(body,['kind','idempotencyKey','assetId','modelId','mappingVersion','credentialVersion'])
  const assetId=string(body.assetId,100,true)
  const {AssetService}=await import('../assets/service')
  const assets=new AssetService(env,user)
  if(!assets.public(await assets.row(assetId)).available)throw invalid()
  payload={operation:'reverse',assetId,modelId:string(body.modelId,200,true),mappingVersion:version(body.mappingVersion),credentialVersion:version(body.credentialVersion)}
 }else if(kind==='capture'){
  keys(body,['kind','idempotencyKey','links','category','hd','expectedPoints'])
  if(!Array.isArray(body.links)||!body.links.every(x=>typeof x==='string')||typeof body.hd!=='boolean')throw invalid()
  links=batchNoteLinks(body.links.join('\n')).links
  const category=string(body.category,100,true)
  if(!links.length||!await db.prepare('SELECT 1 FROM inspiration_categories WHERE id=? AND enabled=1').bind(category).first())throw invalid()
  payload={category,hd:body.hd,expectedPoints:0}
 }else{
  const {kind:_,...rest}=body
  taskId=string(rest.taskId,100,true)
  if(!await db.prepare('SELECT id FROM tasks WHERE user_id=? AND id=? AND deleted_at IS NULL AND tab_closed_at IS NULL AND version=?').bind(user,taskId,Number(rest.expectedVersion)).first())throw new AuthError(409,'TASK_CHANGED','请刷新后确认任务版本')
  if(kind==='single'&&rest.wash!==undefined)rest.wash=await readAutoWash(env,user,rest.wash)
  payload=rest
 }
 const id=crypto.randomUUID()
 await checkQueue(env,user,kind)
 let copySnapshot:string|null=null
 if(kind==='copywriting'&&taskId){
  const draft=await db.prepare(`SELECT json_extract(d.data_json,'$.copyCount') n FROM tasks t
    JOIN note_drafts d ON d.id=t.id AND d.user_id=t.user_id WHERE t.id=? AND t.user_id=? AND t.kind='copywriting'`)
   .bind(taskId,user).first<{n:number|null}>()
  if(draft){
   const m=(await new ProviderRepository(env,user,actor.sessionId).mappings()).find(x=>x.usable&&x.purpose==='text'&&
    x.modelId===payload.modelId&&x.credentialVersion===payload.credentialVersion&&x.version===payload.mappingVersion)
   if(!m)throw new AuthError(409,'MODEL_MAPPING_CHANGED','文案模型已变化，请刷新后重新选择')
   copySnapshot=await pinCopy(env,user,m,'copy',payload.expectedPoints,payload.retry?1:draft.n??1)
  }
 }
 const records=[db.prepare(`INSERT INTO studio_jobs(id,user_id,session_id,kind,task_id,request_key,payload,total,created_at,updated_at,copy_snapshot,prompt_pins)
  SELECT ?,?,?,?,?,?,?,?,?,?,?,${promptPinsSql} WHERE NOT EXISTS(SELECT 1 FROM studio_jobs WHERE user_id=? AND task_id=? AND ${active})
  AND (? IS NULL OR EXISTS(SELECT 1 FROM tasks WHERE user_id=? AND id=? AND version=? AND deleted_at IS NULL AND tab_closed_at IS NULL))
  ON CONFLICT(user_id,request_key) DO NOTHING`).bind(id,user,actor.sessionId,kind,taskId,key,JSON.stringify(payload),links.length||1,now,now,copySnapshot,user,taskId,taskId,user,taskId,taskId?Number(payload.expectedVersion):null)]
 if(links.length)records.push(db.prepare(`INSERT INTO studio_job_notes(job_id,ordinal,url) SELECT ?,key,value FROM json_each(?) WHERE changes()=1`).bind(id,JSON.stringify(links)))
 const saved=await db.batch(records)
 const ticket=saved[0].meta.changes?id:await db.prepare('SELECT id FROM studio_jobs WHERE user_id=? AND request_key=?').bind(user,key).first<string>('id')
 if(!ticket)throw new AuthError(409,'TASK_PENDING','本任务已在排队或执行中')
 await wake(env,user)
 return json(requestId,202,await get(ticket))
}
