import type { Env,CommentQueueBody,SyncQueueBatch } from '../../selection-env'
import { commentsEnabled,commentScheduleConfig } from '../../../../server/services/xhs-selection/comment-config'
import { prepareCommentSubmissions,prepareCommentPolls,executeCommentSubmit,executeCommentPoll,type CommentSource } from '../../../../server/services/xhs-selection/comment.service'
import { RedFoxError } from '../../../../server/integrations/redfox/errors'
import { SelectionError } from '../../../../server/services/xhs-selection/auth'
import { businessDate } from '../../../../server/services/xhs-selection/ranking.service'
export async function publishCommentOutbox(env:Env,now=new Date(),filter:{operation?:'submit'|'poll';jobIds?:string[]}={}){
  if(!commentsEnabled(env)||(filter.operation??'submit')==='submit'&&env.XHS_COMMENT_SUBMIT_PAUSED==='true')return 0
  if(!env.XHS_COMMENT_QUEUE)throw new SelectionError('COMMENT_QUEUE_MISSING',503,'评论队列未配置')
  const db=env.DB,at=now.getTime(),day=businessDate(now,env.XHS_SYNC_TIMEZONE)
  await db.prepare("UPDATE xhs_comment_outbox SET state='pending',updated_at=? WHERE state='sent' AND sent_at<=? AND EXISTS(SELECT 1 FROM xhs_comment_jobs j WHERE j.id=job_id AND ((operation='submit' AND j.submit_attempts<sequence AND j.business_date=? AND j.status IN ('queued','deferred_budget_limit')) OR (operation='poll' AND j.poll_attempts<sequence AND j.status IN ('waiting_visible','processing'))))").bind(at,at-840000,day).run()
  const rows=(await db.prepare("SELECT o.* FROM xhs_comment_outbox o JOIN xhs_comment_jobs j ON j.id=o.job_id WHERE (o.state='pending' OR (o.state='sending' AND o.lease_until<=?)) AND j.sample=0 AND ((o.operation='submit' AND j.business_date=? AND j.submit_attempts=0 AND j.status IN ('queued','deferred_budget_limit')) OR (o.operation='poll' AND j.status IN ('waiting_visible','processing') AND j.visible_after_time<=? AND j.next_poll_at<=? AND j.poll_attempts<o.sequence)) AND o.operation=? ORDER BY o.created_at,o.id LIMIT 100").bind(at,day,at,at,filter.operation??'submit').all<Record<string,any>>()).results
  let sent=0
  for(const row of rows){
    if(filter.jobIds&&!filter.jobIds.includes(row.job_id))continue
    const claim=await db.prepare("UPDATE xhs_comment_outbox SET state='sending',lease_until=?,updated_at=? WHERE id=? AND (state='pending' OR (state='sending' AND lease_until<=?))").bind(at+120000,at,row.id,at).run()
    if(!claim.meta.changes)continue
    try{
      await env.XHS_COMMENT_QUEUE.send({v:1,type:row.operation==='submit'?'comment_submit':'comment_poll',jobId:row.job_id,attempt:row.sequence,outboxId:row.id})
      await db.prepare("UPDATE xhs_comment_outbox SET state='sent',lease_until=NULL,sent_at=?,last_error=NULL,updated_at=? WHERE id=? AND state='sending'").bind(at,at,row.id).run();sent++
    }catch{await db.prepare("UPDATE xhs_comment_outbox SET state='pending',lease_until=NULL,last_error='COMMENT_QUEUE_SEND_FAILED',updated_at=? WHERE id=? AND state='sending'").bind(at,row.id).run()}
  }
  return sent
}
export async function planCommentSubmissions(env:Env,now=new Date(),input:{rankDate?:string;limit?:number}={}){
  const result=await prepareCommentSubmissions(env,now,input)
  return {...result,enqueued:await publishCommentOutbox(env,now,{operation:'submit',...(input.limit!==undefined?{jobIds:'jobIds' in result?result.jobIds:[]}:{})})}
}
export async function planDueCommentResults(env:Env,now=new Date()){
  const result=await prepareCommentPolls(env,now)
  return {...result,enqueued:await publishCommentOutbox(env,now,{operation:'poll'})}
}
function parse(value:unknown):CommentQueueBody|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const b=value as Record<string,unknown>
  return Object.keys(b).length===5&&b.v===1&&['comment_submit','comment_poll'].includes(String(b.type))&&typeof b.jobId==='string'&&b.jobId.length<=200&&typeof b.outboxId==='string'&&b.outboxId.length<=260&&Number.isInteger(b.attempt)&&Number(b.attempt)>=1&&Number(b.attempt)<=72&&(b.type!=='comment_submit'||b.attempt===1)?b as unknown as CommentQueueBody:null
}
export async function consumeCommentQueue(batch:SyncQueueBatch,env:Env,source?:CommentSource,now=new Date()){
  for(const message of batch.messages){
    const body=parse(message.body);if(!body){message.ack();continue}
    try{
      const outbox=await env.DB.prepare('SELECT state FROM xhs_comment_outbox WHERE id=? AND job_id=? AND operation=? AND sequence=?').bind(body.outboxId,body.jobId,body.type==='comment_submit'?'submit':'poll',body.attempt).first<{state:string}>()
      if(!outbox||['consumed','expired'].includes(outbox.state)){message.ack();continue}
      if(!commentsEnabled(env)||(body.type==='comment_submit'?env.XHS_COMMENT_SUBMIT_PAUSED:env.XHS_COMMENT_POLL_PAUSED)==='true'){await env.DB.prepare("UPDATE xhs_comment_outbox SET state='pending',updated_at=? WHERE id=?").bind(now.getTime(),body.outboxId).run();message.ack();continue}
      if(!['sent','sending'].includes(outbox.state)){message.ack();continue}
      const result=body.type==='comment_submit'?await executeCommentSubmit(env,body.jobId,source,now):await executeCommentPoll(env,body.jobId,body.attempt,source,now)
      if(result.status==='busy'){message.retry({delaySeconds:15});continue}
      await env.DB.prepare("UPDATE xhs_comment_outbox SET state='consumed',lease_until=NULL,updated_at=? WHERE id=?").bind(now.getTime(),body.outboxId).run();message.ack()
    }catch(error){
      if(error instanceof SelectionError||error instanceof RedFoxError){
        await env.DB.prepare("UPDATE xhs_comment_outbox SET state='consumed',last_error=?,updated_at=? WHERE id=?").bind(error.code,now.getTime(),body.outboxId).run();message.ack()
      }else message.retry({delaySeconds:30})
    }
  }
}
export async function runCommentSchedule(controller:{cron:string;scheduledTime:number},env:Env){
  if(!commentsEnabled(env))return {status:'disabled',planned:0,enqueued:0}
  const cfg=commentScheduleConfig(env),now=new Date(controller.scheduledTime)
  if(!Number.isFinite(now.getTime()))throw new SelectionError('INVALID_SCHEDULED_TIME',400,'调度时间无效')
  if(controller.cron===cfg.submit)return planCommentSubmissions(env,now)
  if(controller.cron===cfg.poll){const result=await planDueCommentResults(env,now);return {...result,repairedSubmissions:await publishCommentOutbox(env,now,{operation:'submit'})}}
  return {status:'unrecognized_cron',planned:0,enqueued:0}
}
