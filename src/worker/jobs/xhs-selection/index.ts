import type { Env,RankingQueueBody,SyncQueueBatch } from '../../selection-env'
import type { RedFoxClient } from '../../../../server/integrations/redfox/types'
import { RedFoxError } from '../../../../server/integrations/redfox/errors'
import { SelectionError } from '../../../../server/services/xhs-selection/auth'
import { executeRanking,recoverInterrupted,businessDate } from '../../../../server/services/xhs-selection/ranking.service'
import { enabledCategories,maximumRetries,retryBackoff,rankingBudget,scheduleConfig } from '../../../../server/services/xhs-selection/config'
import { businessYesterday } from '../../../../server/integrations/redfox/normalizer'

type Phase='main'|'compensation'
type Source=Pick<RedFoxClient,'getDailyRanking'>
export function automaticEnabled(env:Env){return env.XHS_SYNC_ENABLED==='true'&&env.XHS_DATA_MODE==='live'}
function parseMessage(value:unknown):RankingQueueBody|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const b=value as Record<string,unknown>
  return Object.keys(b).length===4&&b.v===1&&typeof b.jobId==='string'&&b.jobId.length<=200&&typeof b.outboxId==='string'&&b.outboxId.length<=240&&Number.isInteger(b.attempt)&&Number(b.attempt)>=1&&Number(b.attempt)<=4?b as unknown as RankingQueueBody:null
}
export async function publishOutbox(env:Env,now=new Date()){
  if(!automaticEnabled(env)||!env.XHS_QUEUE)return 0
  const at=now.getTime(),db=env.DB,rankDate=businessYesterday(now,env.XHS_SYNC_TIMEZONE)
  // Automatic compensation is limited to this business day. Historical backfill is explicit.
  await db.batch([
    db.prepare("UPDATE xhs_sync_outbox SET state='expired',lease_until=NULL,last_error='AUTO_WINDOW_CLOSED',updated_at=? WHERE state NOT IN ('consumed','expired') AND EXISTS(SELECT 1 FROM xhs_sync_jobs j WHERE j.id=job_id AND j.rank_date<?)").bind(at,rankDate),
    db.prepare("UPDATE xhs_sync_jobs SET status='expired',retryable=0,next_retry_at=NULL,error_code='AUTO_WINDOW_CLOSED',error_message_safe='自动同步日期窗口已关闭；历史回补需管理员操作',updated_at=? WHERE auto_managed=1 AND rank_date<? AND status IN ('queued','deferred_budget_limit','failed')").bind(at,rankDate)
  ])
  // A confirmed send can be delivered repeatedly without repeating the paid attempt.
  // Repair a lost/dead-lettered unstarted delivery on later maintenance, preserving its identity.
  await db.prepare("UPDATE xhs_sync_outbox SET state='pending',updated_at=? WHERE state='sent' AND sent_at<? AND EXISTS(SELECT 1 FROM xhs_sync_jobs j WHERE j.id=job_id AND j.status IN ('queued','deferred_budget_limit') AND j.attempt_count<expected_attempt AND j.rank_date=?)").bind(at,at-900000,rankDate).run()
  const rows=(await db.prepare("SELECT o.* FROM xhs_sync_outbox o JOIN xhs_sync_jobs j ON j.id=o.job_id WHERE j.rank_date=? AND (o.state='pending' OR (o.state='sending' AND o.lease_until<=?)) ORDER BY o.created_at,o.id LIMIT 100").bind(rankDate,at).all<Record<string,any>>()).results
  let sent=0
  for(const row of rows){
    const claim=await db.prepare("UPDATE xhs_sync_outbox SET state='sending',lease_until=?,updated_at=? WHERE id=? AND (state='pending' OR (state='sending' AND lease_until<=?))").bind(at+120000,at,row.id,at).run()
    if(!claim.meta.changes)continue
    try{
      await env.XHS_QUEUE.send({v:1,jobId:row.job_id,attempt:row.expected_attempt,outboxId:row.id})
      await db.prepare("UPDATE xhs_sync_outbox SET state='sent',sent_at=?,lease_until=NULL,last_error=NULL,updated_at=? WHERE id=? AND state='sending'").bind(at,at,row.id).run()
      sent++
    }catch{
      await db.prepare("UPDATE xhs_sync_outbox SET state='pending',lease_until=NULL,last_error='QUEUE_SEND_FAILED',updated_at=? WHERE id=? AND state='sending'").bind(at,row.id).run()
    }
  }
  return sent
}
export async function planDailySync(env:Env,phase:Phase,now=new Date()){
  if(!automaticEnabled(env))return {status:'disabled',planned:0,enqueued:0}
  if(!env.XHS_QUEUE)throw new SelectionError('QUEUE_NOT_CONFIGURED',503,'尚未配置同步队列')
  const cats=enabledCategories(env.XHS_ENABLED_CATEGORIES),retries=maximumRetries(env.XHS_SYNC_MAX_RETRIES_PER_CATEGORY)
  retryBackoff(env.XHS_SYNC_RETRY_BACKOFF_SECONDS);rankingBudget(env.XHS_SYNC_MAX_RANKING_CALLS_PER_DAY)
  const at=now.getTime(),day=businessDate(now,env.XHS_SYNC_TIMEZONE),rankDate=businessYesterday(now,env.XHS_SYNC_TIMEZONE),runId=`${day}:${phase}`,db=env.DB
  await recoverInterrupted(env,at)
  await db.prepare("INSERT OR IGNORE INTO xhs_sync_runs(id,business_date,rank_date,phase,status,created_at,updated_at) VALUES(?,?,?,?,'planning',?,?)").bind(runId,day,rankDate,phase,at,at).run()
  if(!env.REDFOX_API_KEY?.trim()){
    await db.batch([
      db.prepare("UPDATE xhs_sync_runs SET status='blocked_config',error_code='REDFOX_KEY_MISSING',updated_at=? WHERE id=?").bind(at,runId),
      db.prepare('INSERT OR IGNORE INTO xhs_sync_alerts(id,business_date,error_code,message_safe,created_at) VALUES(?,?,?,?,?)').bind(`${day}:REDFOX_KEY_MISSING`,day,'REDFOX_KEY_MISSING','自动同步缺少服务端RedFox Key',at)
    ])
    return {status:'blocked_config',planned:0,enqueued:0}
  }
  if(await db.prepare('SELECT 1 FROM xhs_sync_circuits WHERE business_date=?').bind(day).first()){
    await db.prepare("UPDATE xhs_sync_runs SET status='blocked_circuit',updated_at=? WHERE id=?").bind(at,runId).run()
    return {status:'blocked_circuit',planned:0,enqueued:0}
  }
  let planned=0
  for(const category of cats){
    const jobId=`ranking:${rankDate}:${category}`
    await db.prepare("INSERT OR IGNORE INTO xhs_sync_jobs(id,job_type,rank_date,category,status,request_id,sample,auto_managed,created_at,updated_at) VALUES(?,'ranking_sync',?,?,'queued',?,0,1,?,?)").bind(jobId,rankDate,category,`plan:${runId}`,at,at).run()
    const job=await db.prepare('SELECT * FROM xhs_sync_jobs WHERE id=?').bind(jobId).first<Record<string,any>>()
    if(!job||['success','running','uncertain','blocked_circuit'].includes(job.status))continue
    const first=job.attempt_count===0&&['queued','deferred_budget_limit'].includes(job.status)
    const retry=phase==='compensation'&&job.attempt_count>=1&&job.attempt_count<1+retries&&job.retryable===1&&['failed','queued','deferred_budget_limit'].includes(job.status)&&(job.next_retry_at??0)<=at
    if(!first&&!retry)continue
    const attempt=job.attempt_count+1,outboxId=`${jobId}:attempt:${attempt}`
    await db.batch([
      db.prepare("UPDATE xhs_sync_jobs SET status='queued',auto_managed=1,updated_at=? WHERE id=? AND status NOT IN ('success','running','uncertain') AND attempt_count=?").bind(at,jobId,attempt-1),
      db.prepare("INSERT OR IGNORE INTO xhs_sync_outbox(id,job_id,expected_attempt,state,created_at,updated_at) SELECT ?,?,?,'pending',?,? WHERE EXISTS(SELECT 1 FROM xhs_sync_jobs WHERE id=? AND status='queued' AND attempt_count=?)").bind(outboxId,jobId,attempt,at,at,jobId,attempt-1),
      db.prepare("UPDATE xhs_sync_outbox SET state='pending',updated_at=? WHERE id=? AND state='consumed' AND EXISTS(SELECT 1 FROM xhs_sync_jobs WHERE id=? AND status='queued' AND attempt_count=?)").bind(at,outboxId,jobId,attempt-1)
    ])
    planned++
  }
  const enqueued=await publishOutbox(env,now)
  const pending=await db.prepare("SELECT count(*) count FROM xhs_sync_outbox o JOIN xhs_sync_jobs j ON j.id=o.job_id WHERE j.rank_date=? AND o.state IN ('pending','sending')").bind(rankDate).first<{count:number}>()
  await db.prepare('UPDATE xhs_sync_runs SET status=?,planned_count=?,enqueued_count=enqueued_count+?,updated_at=? WHERE id=?').bind(pending?.count?'delivery_pending':'dispatched',planned,enqueued,at,runId).run()
  return {status:pending?.count?'delivery_pending':'dispatched',rankDate,planned,enqueued}
}
export async function consumeRankingQueue(batch:SyncQueueBatch,env:Env,source?:Source,now=new Date()){
  for(const message of batch.messages){
    const body=parseMessage(message.body)
    if(!body){message.ack();continue}
    try{
      const outbox=await env.DB.prepare('SELECT * FROM xhs_sync_outbox WHERE id=? AND job_id=? AND expected_attempt=?').bind(body.outboxId,body.jobId,body.attempt).first<Record<string,any>>()
      if(!outbox||['consumed','expired'].includes(outbox.state)){message.ack();continue}
      if(!automaticEnabled(env)){
        await env.DB.prepare("UPDATE xhs_sync_outbox SET state='pending',updated_at=? WHERE id=? AND state!='consumed'").bind(now.getTime(),body.outboxId).run()
        message.ack();continue
      }
      if(!['sending','sent'].includes(outbox.state)){message.ack();continue}
      const job=await env.DB.prepare('SELECT rank_date,category,auto_managed FROM xhs_sync_jobs WHERE id=? AND sample=0').bind(body.jobId).first<Record<string,any>>()
      if(!job?.auto_managed){message.ack();continue}
      if(job.rank_date!==businessYesterday(now,env.XHS_SYNC_TIMEZONE)){
        await env.DB.batch([
          env.DB.prepare("UPDATE xhs_sync_outbox SET state='expired',lease_until=NULL,last_error='AUTO_WINDOW_CLOSED',updated_at=? WHERE id=?").bind(now.getTime(),body.outboxId),
          env.DB.prepare("UPDATE xhs_sync_jobs SET status='expired',retryable=0,next_retry_at=NULL,error_code='AUTO_WINDOW_CLOSED',error_message_safe='自动同步日期窗口已关闭；历史回补需管理员操作',updated_at=? WHERE id=? AND status IN ('queued','deferred_budget_limit','failed')").bind(now.getTime(),body.jobId)
        ])
        message.ack();continue
      }
      const result=await executeRanking(env,{rankDate:job.rank_date,category:job.category},source,now,body.attempt)
      if(result.status==='in_progress'){message.retry({delaySeconds:15});continue}
      await env.DB.prepare("UPDATE xhs_sync_outbox SET state='consumed',lease_until=NULL,updated_at=? WHERE id=?").bind(now.getTime(),body.outboxId).run()
      message.ack()
    }catch(error){
      if(error instanceof RedFoxError||error instanceof SelectionError){
        await env.DB.prepare("UPDATE xhs_sync_outbox SET state='consumed',last_error=?,updated_at=? WHERE id=?").bind(error.code,now.getTime(),body.outboxId).run()
        message.ack()
      }else message.retry({delaySeconds:30})
    }
  }
}
export async function runScheduledSync(controller:{cron:string;scheduledTime:number},env:Env){
  if(!automaticEnabled(env))return {status:'disabled',planned:0,enqueued:0}
  const config=scheduleConfig(env)
  const phase=controller.cron===config.main?'main':controller.cron===config.compensation?'compensation':null
  if(!phase)return {status:'unrecognized_cron',planned:0,enqueued:0}
  const now=new Date(controller.scheduledTime)
  if(!Number.isFinite(now.getTime()))throw new SelectionError('INVALID_SCHEDULED_TIME',400,'调度时间无效')
  await env.DB.prepare('DELETE FROM xhs_raw_responses WHERE expires_at<=?').bind(now.getTime()).run()
  return planDailySync(env,phase,now)
}
