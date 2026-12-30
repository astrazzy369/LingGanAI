import {redfoxSlot} from '../../providers/concurrency'
import {waitMs} from '../../providers/runtime'
import type { Env } from '../../../src/worker/selection-env'
import type { RedFoxClient } from '../../integrations/redfox/types'
import {reserveDaily} from '../../points/daily-safety'
import { HttpRedFoxClient } from '../../integrations/redfox/http-client'
import { RedFoxError } from '../../integrations/redfox/errors'
import { normalizeNote,businessYesterday,validateRankDate } from '../../integrations/redfox/normalizer'
import { parseProviderTime,normalizeComment } from '../../integrations/redfox/comment-normalizer'
import { businessDate,recoverInterrupted } from './ranking.service'
import { enabledCategories } from './config'
import { commentConfig,commentsEnabled,commentScheduleConfig } from './comment-config'
import { SelectionError } from './auth'
export type CommentSource=Pick<RedFoxClient,'submitComments'|'getCommentResult'>
type Row=Record<string,any>
const safeError=(e:unknown)=>e instanceof RedFoxError||e instanceof SelectionError?e:new SelectionError('COMMENT_STORAGE_FAILED',500,'评论任务存储未完成，需核对任务状态')
const active="NOT EXISTS(SELECT 1 FROM xhs_comment_jobs active WHERE active.sample=0 AND active.lease_until>?) AND NOT EXISTS(SELECT 1 FROM xhs_sync_jobs active WHERE active.sample=0 AND active.status='running')"
const circuit="NOT EXISTS(SELECT 1 FROM xhs_sync_circuits WHERE business_date=?)"
function circuitCommands(env:Env,error:{code:string;message:string},day:string,id:string,at:number){
  if(!['REDFOX_AUTH_FAILED','REDFOX_CREDIT_LIMIT'].includes(error.code))return []
  return [
    env.DB.prepare('INSERT OR IGNORE INTO xhs_sync_circuits(business_date,error_code,created_at) VALUES(?,?,?)').bind(day,error.code,at),
    env.DB.prepare('INSERT OR IGNORE INTO xhs_sync_alerts(id,business_date,job_id,error_code,message_safe,created_at) VALUES(?,?,?,?,?,?)').bind(day+':'+error.code,day,id,error.code,error.message,at)
  ]
}
export async function recoverCommentJobs(env:Env,now=new Date()){
  const at=now.getTime(),db=env.DB,interval=commentConfig(env).pollInterval*1000
  await recoverInterrupted(env,at)
  await db.batch([
    db.prepare("UPDATE xhs_api_usage SET status='uncertain',provider_status='COMMENT_WORKER_INTERRUPTED' WHERE status='reserved' AND comment_job_id IN(SELECT id FROM xhs_comment_jobs WHERE sample=0 AND lease_until<=? AND status IN ('submitting','polling'))").bind(at),
    db.prepare("UPDATE xhs_comment_jobs SET status='uncertain',lease_until=NULL,error_code='COMMENT_SUBMIT_UNCERTAIN',error_message_safe='提交中断，可能已扣费；不会自动重复提交',updated_at=? WHERE sample=0 AND status='submitting' AND lease_until<=?").bind(at,at),
    db.prepare("UPDATE xhs_comment_jobs SET status=CASE WHEN poll_attempts>=? THEN 'failed' ELSE 'processing' END,lease_until=NULL,next_poll_at=?,error_code='COMMENT_POLL_INTERRUPTED',error_message_safe='上次结果查询中断，已记录次数并延后检查',updated_at=? WHERE sample=0 AND status='polling' AND lease_until<=?").bind(commentConfig(env).maxTaskPolls,at+interval,at,at),
    db.prepare("UPDATE xhs_comment_outbox SET state='consumed',lease_until=NULL,updated_at=? WHERE state IN ('pending','sending','sent') AND EXISTS(SELECT 1 FROM xhs_comment_jobs j WHERE j.id=job_id AND ((operation='submit' AND j.submit_attempts>=sequence AND j.status!='submitting') OR (operation='poll' AND j.poll_attempts>=sequence AND j.status!='polling')))").bind(at)
  ])
}
export async function ensureCommentOutbox(env:Env,id:string,operation:'submit'|'poll',sequence:number,at:number){
  const outboxId=`${id}:${operation}:${sequence}`,counter=operation==='submit'?'submit_attempts':'poll_attempts'
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO xhs_comment_outbox(id,job_id,operation,sequence,state,created_at,updated_at) VALUES(?,?,?,?,'pending',?,?)").bind(outboxId,id,operation,sequence,at,at),
    env.DB.prepare(`UPDATE xhs_comment_outbox SET state='pending',updated_at=? WHERE id=? AND state='consumed' AND EXISTS(SELECT 1 FROM xhs_comment_jobs WHERE id=? AND ${counter}<?)`).bind(at,outboxId,id,sequence)
  ])
}
export async function selectCommentCandidates(env:Env,rankDate:string,now=new Date()){
  if(!validateRankDate(rankDate,now,env.XHS_SYNC_TIMEZONE??'Asia/Shanghai'))throw new SelectionError('INVALID_RANK_DATE',400,'评论候选日期须为近30天有效榜单日期')
  const categories=enabledCategories(env.XHS_ENABLED_CATEGORIES)
  const rows=(await env.DB.prepare(`WITH candidates AS (
    SELECT n.id,n.external_note_id,n.note_url,n.title,s.category,s.metrics_json,
    json_extract(s.metrics_json,'$.add_interactive.value') heat,json_extract(s.metrics_json,'$.add_collected.value') collected,
    json_extract(s.metrics_json,'$.add_comment.value') comments,json_extract(s.metrics_json,'$.add_share.value') shares,
    coalesce(json_extract(s.note_payload_json,'$.fans.value'),n.fans_value) fans,
    row_number() OVER(PARTITION BY n.id ORDER BY json_extract(s.metrics_json,'$.add_interactive.value') DESC,s.category) rn
    FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id JOIN xhs_sync_jobs sj ON sj.id=s.source_sync_job_id
    WHERE s.rank_date=? AND s.sample=0 AND n.sample=0 AND sj.sample=0 AND sj.status='success' AND s.category IN (${categories.map(()=>'?').join(',')})
    AND json_extract(s.metrics_json,'$.add_interactive.value')>0
    AND NOT EXISTS(SELECT 1 FROM xhs_comment_jobs j WHERE (j.note_id=n.id OR lower(j.opus_id)=lower(n.external_note_id)) AND j.sample=0 AND (j.submit_attempts>0 OR j.status!='expired'))
  ) SELECT * FROM candidates WHERE rn=1 ORDER BY heat DESC,collected DESC,comments DESC,shares DESC,fans ASC,id LIMIT 1000`).bind(rankDate,...categories).all<Row>()).results
  const valid:Row[]=[]
  for(const row of rows){
    if(!/^[a-fA-F0-9]{24}$/.test(row.external_note_id??''))continue
    try{const identity=await normalizeNote({photoJumpUrl:row.note_url},false);if(identity.external_note_id===row.external_note_id)valid.push(row)}catch{}
  }
  return valid
}
export async function prepareCommentSubmissions(env:Env,now=new Date(),input:{rankDate?:string;limit?:number}={}){
  if(!commentsEnabled(env))return {status:'disabled',planned:0}
  const cfg=commentConfig(env),db=env.DB,at=now.getTime(),day=businessDate(now,env.XHS_SYNC_TIMEZONE),rankDate=input.rankDate??businessYesterday(now,env.XHS_SYNC_TIMEZONE)
  if(input.limit!==undefined&&(!Number.isInteger(input.limit)||input.limit<1||input.limit>cfg.maxSubmits))throw new SelectionError('INVALID_COMMENT_LIMIT',400,'评论候选数量超出当日配置上限')
  await recoverCommentJobs(env,now)
  await db.batch([
    db.prepare("UPDATE xhs_comment_outbox SET state='expired',lease_until=NULL,updated_at=? WHERE operation='submit' AND state NOT IN ('consumed','expired') AND EXISTS(SELECT 1 FROM xhs_comment_jobs j WHERE j.id=job_id AND j.business_date<? AND j.submit_attempts=0)").bind(at,day),
    db.prepare("UPDATE xhs_comment_jobs SET status='expired',error_code='COMMENT_WINDOW_CLOSED',error_message_safe='当日评论提交窗口已关闭',updated_at=? WHERE sample=0 AND business_date<? AND submit_attempts=0 AND status IN ('queued','deferred_budget_limit','blocked_circuit')").bind(at,day)
  ])
  if(await db.prepare('SELECT 1 FROM xhs_sync_circuits WHERE business_date=?').bind(day).first())return {status:'blocked_circuit',planned:0}
  if(!env.REDFOX_API_KEY?.trim())throw new SelectionError('REDFOX_KEY_MISSING',503,'评论同步缺少服务端Key')
  const existing=(await db.prepare("SELECT id FROM xhs_comment_jobs WHERE sample=0 AND business_date=? AND submit_attempts=0 AND status IN ('queued','deferred_budget_limit')").bind(day).all<Row>()).results
  if(input.limit!==undefined&&existing.length)throw new SelectionError('COMMENT_PENDING_SUBMISSIONS',409,'存在未处理评论提交任务，请先检查状态；单篇验收没有投递积压任务')
  for(const row of existing)await ensureCommentOutbox(env,row.id,'submit',1,at)
  const candidates=await selectCommentCandidates(env,rankDate,now)
  let planned=0;const jobIds:string[]=[]
  for(const candidate of candidates){
    if(planned>=(input.limit??cfg.maxSubmits))break
    const id=`comments:${rankDate}:${candidate.id}`,priority=JSON.stringify({method:'rules',heat:candidate.heat,collected:candidate.collected,comments:candidate.comments,shares:candidate.shares,fans:candidate.fans})
    const inserted=await db.prepare("INSERT OR IGNORE INTO xhs_comment_jobs(id,note_id,rank_date,opus_id,requested_count,status,sample,business_date,priority_json,created_at,updated_at) SELECT ?,?,?,?,?,'queued',0,?,?,?,? WHERE (SELECT count(*) FROM xhs_comment_jobs WHERE sample=0 AND business_date=?)<? AND NOT EXISTS(SELECT 1 FROM xhs_comment_jobs other WHERE lower(other.opus_id)=lower(?) AND other.sample=0 AND (other.submit_attempts>0 OR other.status!='expired'))").bind(id,candidate.id,rankDate,candidate.external_note_id,cfg.dataNum,day,priority,at,at,day,cfg.maxSubmits,candidate.external_note_id).run()
    if(inserted.meta.changes){planned++;jobIds.push(id);await ensureCommentOutbox(env,id,'submit',1,at)}
  }
  return {status:'planned',rankDate,planned,jobIds}
}
export async function prepareCommentPolls(env:Env,now=new Date()){
  if(!commentsEnabled(env))return {status:'disabled',planned:0}
  await recoverCommentJobs(env,now)
  const rows=(await env.DB.prepare("SELECT id,poll_attempts FROM xhs_comment_jobs WHERE sample=0 AND status IN ('waiting_visible','processing') AND provider_task_id IS NOT NULL AND visible_after_time<=? AND next_poll_at<=? ORDER BY next_poll_at,id LIMIT 100").bind(now.getTime(),now.getTime()).all<Row>()).results
  for(const row of rows)await ensureCommentOutbox(env,row.id,'poll',row.poll_attempts+1,now.getTime())
  return {status:'planned',planned:rows.length}
}
export async function executeCommentSubmit(env:Env,id:string,injected?:CommentSource,now=new Date()){
  if(!commentsEnabled(env))return {status:'disabled'}
  const cfg=commentConfig(env),db=env.DB,at=now.getTime(),day=businessDate(now,env.XHS_SYNC_TIMEZONE),requestId=crypto.randomUUID()
  await recoverCommentJobs(env,now)
  const row=await db.prepare('SELECT * FROM xhs_comment_jobs WHERE id=? AND sample=0').bind(id).first<Row>()
  if(!row||row.submit_attempts>0)return {status:row?.status==='submitting'?'busy':'skipped'}
  if(row.business_date!==day){await db.prepare("UPDATE xhs_comment_jobs SET status='expired',updated_at=? WHERE id=? AND submit_attempts=0").bind(at,id).run();return {status:'expired'}}
  if(!['queued','deferred_budget_limit'].includes(row.status))return {status:'skipped'}
  if(await db.prepare('SELECT 1 FROM xhs_sync_circuits WHERE business_date=?').bind(day).first()){
    await db.prepare("UPDATE xhs_comment_jobs SET status='blocked_circuit',updated_at=? WHERE id=? AND submit_attempts=0").bind(at,id).run();return {status:'blocked_circuit'}
  }
  if(!Number.isInteger(row.requested_count)||row.requested_count<1||row.requested_count>cfg.maxData||!/^[a-fA-F0-9]{24}$/.test(row.opus_id??''))throw new SelectionError('INVALID_COMMENT_JOB',400,'评论任务参数无效')
  const n=await db.prepare('SELECT note_url,external_note_id FROM xhs_notes WHERE id=? AND sample=0').bind(row.note_id).first<Row>()
  if(!n||(await normalizeNote({photoJumpUrl:n.note_url},false)).external_note_id!==row.opus_id||n.external_note_id!==row.opus_id)throw new SelectionError('INVALID_COMMENT_JOB',400,'评论作品ID未经验证')
  const source=injected??new HttpRedFoxClient({slot:ms=>redfoxSlot(env,'radar',ms),timeoutMs:await waitMs(env,'radar'),apiKey:env.REDFOX_API_KEY??'',beforeRequest:()=>reserveDaily(env,'system:redfox',{redfox_calls:1})})
  const claim=await db.prepare(`UPDATE xhs_comment_jobs SET status='submitting',submit_attempts=1,request_id=?,started_at=?,lease_until=?,updated_at=? WHERE id=? AND sample=0 AND status IN ('queued','deferred_budget_limit') AND submit_attempts=0 AND NOT EXISTS(SELECT 1 FROM xhs_comment_jobs other WHERE other.id!=? AND lower(other.opus_id)=lower(?) AND other.sample=0 AND other.submit_attempts>0) AND ${active} AND ${circuit}`).bind(requestId,at,at+Math.max(120000,await waitMs(env,'radar')+60000),at,id,id,row.opus_id,at,day).run()
  if(!claim.meta.changes)return {status:'busy'}
  const units=Math.ceil(row.requested_count/20)
  const reserved=await db.prepare("INSERT INTO xhs_api_usage(id,called_at,interface_type,target,status,estimated_units,business_date,request_id,comment_job_id) SELECT ?,?,'comment_submit',?,'reserved',?,?,?,? WHERE (SELECT count(*) FROM xhs_api_usage WHERE business_date=? AND interface_type='comment_submit' AND status!='cancelled_before_send')<? AND (SELECT coalesce(sum(estimated_units),0) FROM xhs_api_usage WHERE business_date=? AND interface_type='comment_submit' AND status!='cancelled_before_send')+?<=?").bind(requestId,at,row.opus_id,units,day,requestId,id,day,cfg.maxSubmits,day,units,cfg.maxUnits).run()
  if(!reserved.meta.changes){await db.prepare("UPDATE xhs_comment_jobs SET status='deferred_budget_limit',submit_attempts=0,lease_until=NULL,error_code='COMMENT_DAILY_LIMIT',error_message_safe='今日评论篇数或计费单位预算不足',updated_at=? WHERE id=? AND request_id=?").bind(at,id,requestId).run();return {status:'deferred_budget_limit'}}
  const started=Date.now()
  try{
    const response=await source.submitComments({opusId:row.opus_id,dataNum:row.requested_count}),receipt=response.data
    if(response.code!==2000||!receipt||!/^[a-zA-Z0-9_-]{1,128}$/.test(receipt.taskId)||receipt.status!=='pending')throw new RedFoxError('REDFOX_INVALID_RESPONSE')
    const visible=parseProviderTime(receipt.visibleAfterTime,env.XHS_SYNC_TIMEZONE)
    if(visible<at-60000||visible>at+7*86400000)throw new SelectionError('COMMENT_INVALID_TIME',502,'评论可查询时间超出合理范围，未自动重提')
    await db.batch([
      db.prepare("INSERT INTO xhs_comment_commits(request_id,job_id,allowed) VALUES(?,?,(SELECT count(*) FROM xhs_comment_jobs WHERE id=? AND request_id=? AND status='submitting'))").bind(requestId,id,id,requestId),
      db.prepare("UPDATE xhs_comment_jobs SET status='waiting_visible',provider_task_id=?,visible_after_time=?,next_poll_at=?,submitted_at=?,provider_status='pending',lease_until=NULL,error_code=NULL,error_message_safe=NULL,updated_at=? WHERE id=? AND request_id=?").bind(receipt.taskId,visible,Math.max(visible,at),at,at,id,requestId),
      db.prepare("UPDATE xhs_api_usage SET status='success',duration_ms=?,provider_status='2000:pending' WHERE id=? AND status='reserved'").bind(Date.now()-started,requestId)
    ])
    return {status:'waiting_visible'}
  }catch(error){
    const safe=safeError(error),known=error instanceof RedFoxError&&['REDFOX_AUTH_FAILED','REDFOX_FORBIDDEN','REDFOX_CREDIT_LIMIT','REDFOX_RATE_LIMITED','REDFOX_BUSINESS_ERROR'].includes(error.code),status=known?'failed':'uncertain'
    await db.batch([
      db.prepare("UPDATE xhs_comment_jobs SET status=?,lease_until=NULL,error_code=?,error_message_safe=?,updated_at=? WHERE id=? AND request_id=? AND status='submitting'").bind(status,safe.code,status==='uncertain'?'提交结果不确定，可能已扣费；不会自动重复提交':safe.message,at,id,requestId),
      db.prepare("UPDATE xhs_api_usage SET status=?,duration_ms=?,provider_status=? WHERE id=? AND status='reserved'").bind(status,Date.now()-started,safe.code,requestId),
      ...circuitCommands(env,safe,day,id,at)
    ])
    return {status}
  }
}
/** Explicit result-only recovery. Never creates a job, reserves submit budget or calls submitComments. */
export async function retryFailedCommentResult(env:Env,id:string,expectedPollAttempts:number,injected?:CommentSource,now=new Date()){
 if(!commentsEnabled(env))return {status:'disabled'}
 if(!Number.isSafeInteger(expectedPollAttempts)||expectedPollAttempts<0)throw new SelectionError('INVALID_COMMENT_ATTEMPT',400,'请提供现有查询次数')
 const row=await env.DB.prepare('SELECT * FROM xhs_comment_jobs WHERE id=? AND sample=0').bind(id).first<Row>()
 if(!row)throw new SelectionError('NOT_FOUND',404,'评论任务不存在')
 if(row.status!=='failed')return {status:'skipped'}
 if(row.poll_attempts!==expectedPollAttempts)throw new SelectionError('COMMENT_VERSION_CONFLICT',409,'评论任务已变化，请重新读取状态')
 if(row.submit_attempts<1||typeof row.provider_task_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(row.provider_task_id))throw new SelectionError('COMMENT_RECEIPT_REQUIRED',409,'没有已提交任务回执，不能恢复结果查询')
 if(!Number.isFinite(row.visible_after_time)||row.visible_after_time>now.getTime())return {status:'not_due'}
 if(row.poll_attempts>=commentConfig(env).maxTaskPolls)throw new SelectionError('COMMENT_POLL_LIMIT',409,'已有任务查询次数达到上限')
 const at=now.getTime(),claim=await env.DB.prepare("UPDATE xhs_comment_jobs SET status='processing',next_poll_at=?,updated_at=? WHERE id=? AND sample=0 AND status='failed' AND submit_attempts>=1 AND poll_attempts=? AND provider_task_id=? AND visible_after_time<=?").bind(at,at,id,expectedPollAttempts,row.provider_task_id,at).run()
 if(!claim.meta.changes)return {status:'changed'}
 return executeCommentPoll(env,id,expectedPollAttempts+1,injected,now)
}

export async function executeCommentPoll(env:Env,id:string,attempt:number,injected?:CommentSource,now=new Date()){
  if(!commentsEnabled(env))return {status:'disabled'}
  const cfg=commentConfig(env),db=env.DB,at=now.getTime(),day=businessDate(now,env.XHS_SYNC_TIMEZONE),requestId=crypto.randomUUID()
  await recoverCommentJobs(env,now)
  const row=await db.prepare('SELECT * FROM xhs_comment_jobs WHERE id=? AND sample=0').bind(id).first<Row>()
  if(!row||row.poll_attempts>=attempt)return {status:'skipped'}
  if(row.status==='polling')return {status:'busy'}
  if(!['waiting_visible','processing'].includes(row.status)||!row.provider_task_id||row.poll_attempts!==attempt-1)return {status:'skipped'}
  if(row.visible_after_time>at||row.next_poll_at>at)return {status:'not_due'}
  if(row.poll_attempts>=cfg.maxTaskPolls){await db.prepare("UPDATE xhs_comment_jobs SET status='failed',error_code='COMMENT_POLL_LIMIT',error_message_safe='评论结果查询次数已达上限',next_poll_at=NULL,updated_at=? WHERE id=?").bind(at,id).run();return {status:'failed'}}
  if(await db.prepare('SELECT 1 FROM xhs_sync_circuits WHERE business_date=?').bind(day).first())return {status:'blocked_circuit'}
  const source=injected??new HttpRedFoxClient({slot:ms=>redfoxSlot(env,'radar',ms),timeoutMs:await waitMs(env,'radar'),apiKey:env.REDFOX_API_KEY??'',beforeRequest:()=>reserveDaily(env,'system:redfox',{redfox_calls:1})})
  const claim=await db.prepare(`UPDATE xhs_comment_jobs SET status='polling',poll_attempts=?,request_id=?,started_at=?,lease_until=?,updated_at=? WHERE id=? AND status IN ('waiting_visible','processing') AND poll_attempts=? AND visible_after_time<=? AND next_poll_at<=? AND ${active} AND ${circuit}`).bind(attempt,requestId,at,at+Math.max(120000,await waitMs(env,'radar')+60000),at,id,attempt-1,at,at,at,day).run()
  if(!claim.meta.changes)return {status:'busy'}
  const reserved=await db.prepare("INSERT INTO xhs_api_usage(id,called_at,interface_type,target,status,estimated_units,business_date,request_id,comment_job_id) SELECT ?,?,'comment_result',?,'reserved',0,?,?,? WHERE (SELECT count(*) FROM xhs_api_usage WHERE business_date=? AND interface_type='comment_result')<?").bind(requestId,at,row.provider_task_id,day,requestId,id,day,cfg.maxPolls).run()
  if(!reserved.meta.changes){await db.prepare("UPDATE xhs_comment_jobs SET status=?,poll_attempts=?,lease_until=NULL,next_poll_at=?,error_code='COMMENT_POLL_DAILY_LIMIT',error_message_safe='今日结果查询次数已达上限，延后检查',updated_at=? WHERE id=? AND request_id=?").bind(row.status,attempt-1,at+cfg.pollInterval*1000,at,id,requestId).run();return {status:'deferred_poll_budget'}}
  const started=Date.now()
  try{
    const response=await source.getCommentResult({taskId:row.provider_task_id}),data=response.data
    if(response.code!==2000||!data||data.taskId!==row.provider_task_id)throw new RedFoxError('REDFOX_TASK_MISMATCH')
    if(!['pending','processing','completed'].includes(data.status)||!Array.isArray(data.commentList)||data.commentList.length>2000||!Number.isSafeInteger(data.received)||data.received<0||!Number.isSafeInteger(data.dataNum)||data.dataNum<0)throw new RedFoxError('REDFOX_INVALID_RESPONSE')
    const prior=(await db.prepare('SELECT c.external_comment_id FROM xhs_comment_job_comments m JOIN xhs_comments c ON c.id=m.comment_id WHERE m.job_id=?').bind(id).all<Row>()).results
    const seen=new Set(prior.map(x=>x.external_comment_id)),accepted:NonNullable<ReturnType<typeof normalizeComment>>[]=[]
    let rejected=0,duplicates=0
    for(const raw of data.commentList){
      const comment=normalizeComment(raw,row.opus_id)
      if(!comment){rejected++;continue}
      if(seen.has(comment.external_comment_id)){duplicates++;continue}
      seen.add(comment.external_comment_id)
      if(prior.length+accepted.length<row.requested_count)accepted.push(comment);else rejected++
    }
    if(data.commentList.length&&!accepted.length&&!prior.length&&rejected===data.commentList.length)throw new SelectionError('COMMENT_NO_VALID_COMMENTS',502,'返回评论均无效，未伪装为完成空结果')
    const received=prior.length+accepted.length,exhausted=data.status!=='completed'&&attempt>=cfg.maxTaskPolls
    const status=exhausted?'failed':data.status==='completed'?(received>=row.requested_count||(!data.received&&!data.commentList.length&&!received)?'completed':'partial'):'processing'
    const terminal=['completed','partial','failed'].includes(status)
    const commands=[db.prepare("INSERT INTO xhs_comment_commits(request_id,job_id,allowed) VALUES(?,?,(SELECT count(*) FROM xhs_comment_jobs WHERE id=? AND request_id=? AND status='polling'))").bind(requestId,id,id,requestId)]
    for(const c of accepted){
      commands.push(db.prepare('INSERT OR IGNORE INTO xhs_comments(id,note_id,external_comment_id,content,source_created_at,like_count,reply_count,comment_task_id,fetched_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(row.note_id+':comment:'+c.external_comment_id,row.note_id,c.external_comment_id,c.content,c.source_created_at,c.like_count,c.reply_count,id,at,at))
      commands.push(db.prepare('INSERT OR IGNORE INTO xhs_comment_job_comments(job_id,comment_id) SELECT ?,id FROM xhs_comments WHERE note_id=? AND external_comment_id=?').bind(id,row.note_id,c.external_comment_id))
    }
    commands.push(db.prepare('UPDATE xhs_comment_jobs SET status=?,received_count=?,provider_received=?,provider_status=?,rejected_count=rejected_count+?,duplicate_count=duplicate_count+?,poll_failures=0,next_poll_at=?,completed_at=?,lease_until=NULL,error_code=?,error_message_safe=?,updated_at=? WHERE id=? AND request_id=?').bind(status,received,data.received,data.status,rejected,duplicates,terminal?null:at+cfg.pollInterval*1000,terminal?at:null,exhausted?'COMMENT_POLL_LIMIT':null,exhausted?'评论结果查询次数已达上限，保留已获取部分':null,at,id,requestId))
    commands.push(db.prepare("UPDATE xhs_api_usage SET status='success',duration_ms=?,provider_status=? WHERE id=? AND status='reserved'").bind(Date.now()-started,'2000:'+data.status,requestId))
    await db.batch(commands);return {status}
  }catch(error){
    const safe=safeError(error),transient=error instanceof RedFoxError&&(['REDFOX_NETWORK_ERROR','REDFOX_TIMEOUT','REDFOX_RATE_LIMITED'].includes(error.code)||(error.code==='REDFOX_UNAVAILABLE'&&(error.providerStatus??0)>=500))
    const status=transient&&row.poll_failures+1<3&&attempt<cfg.maxTaskPolls?'processing':'failed'
    const providerStatus=error instanceof RedFoxError&&Number.isSafeInteger(error.providerStatus)&&Number(error.providerStatus)>=0?String(error.providerStatus):null
    await db.batch([
      db.prepare("UPDATE xhs_comment_jobs SET status=?,poll_failures=poll_failures+1,lease_until=NULL,next_poll_at=?,error_code=?,error_message_safe=?,provider_status=?,updated_at=? WHERE id=? AND request_id=? AND status='polling'").bind(status,status==='processing'?at+cfg.pollInterval*1000:null,safe.code,safe.message,providerStatus,at,id,requestId),
      db.prepare("UPDATE xhs_api_usage SET status='failed',duration_ms=?,provider_status=? WHERE id=? AND status='reserved'").bind(Date.now()-started,safe.code+(providerStatus===null?'':':'+providerStatus),requestId),
      ...circuitCommands(env,safe,day,id,at)
    ])
    return {status}
  }
}

export async function commentRuntime(env:Env,now=new Date()){
  const cfg=commentConfig(env),day=businessDate(now,env.XHS_SYNC_TIMEZONE),db=env.DB
  const submits=await db.prepare("SELECT count(*) calls,coalesce(sum(estimated_units),0) units FROM xhs_api_usage WHERE interface_type='comment_submit' AND business_date=? AND status!='cancelled_before_send'").bind(day).first<{calls:number;units:number}>()
  const polls=await db.prepare("SELECT count(*) calls FROM xhs_api_usage WHERE interface_type='comment_result' AND business_date=?").bind(day).first<{calls:number}>()
  const statuses=(await db.prepare('SELECT status,count(*) count FROM xhs_comment_jobs WHERE sample=0 GROUP BY status').all<{status:string;count:number}>()).results
  const next=await db.prepare("SELECT min(next_poll_at) at FROM xhs_comment_jobs WHERE sample=0 AND status IN ('waiting_visible','processing')").first<{at:number|null}>()
  return {enabled:commentsEnabled(env),queueConfigured:!!env.XHS_COMMENT_QUEUE,maxSubmitsPerDay:cfg.maxSubmits,maxUnitsPerDay:cfg.maxUnits,defaultDataNum:cfg.dataNum,maxDataNum:cfg.maxData,submitsToday:submits?.calls??0,unitsToday:submits?.units??0,pollsToday:polls?.calls??0,maxPollsPerDay:cfg.maxPolls,maximumPollsPerTask:cfg.maxTaskPolls,pollIntervalSeconds:cfg.pollInterval,submitCron:commentScheduleConfig(env).submit,pollCron:commentScheduleConfig(env).poll,jobCounts:Object.fromEntries(statuses.map(x=>[x.status,x.count])),nextPollAt:next?.at??null}
}
