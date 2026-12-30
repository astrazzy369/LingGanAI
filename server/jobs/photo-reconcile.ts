import type {Env} from '../../src/worker/env'
import type {Job} from './queue'
import {cause} from '../providers/image-dispatch'
import {releaseDue} from '../points/holds'

const generic='执行结果未确认，请核对原记录'
const kinds="j.kind IN ('images','full-note') AND j.stop_requested=0 AND j.request_key NOT LIKE 'edit-%'"
const current=`NOT EXISTS(SELECT 1 FROM studio_jobs newer WHERE newer.user_id=j.user_id
 AND newer.result_id=j.result_id AND newer.seq>j.seq)`
const relevant=`b.id=j.result_id AND b.user_id=j.user_id AND b.task_kind=j.kind AND b.status='active'
 AND json_extract(b.input_json,'$.independent')=1`
const ready=`i.status='pending' AND i.provider_run_id IS NULL AND i.claim_id IS NULL AND i.cached_run_id IS NULL
 AND i.started_at IS NULL AND NOT EXISTS(SELECT 1 FROM provider_runs p WHERE p.creation_item_id=i.id
 AND (i.retry_count=0 OR p.status IN ('submitted','succeeded','unknown_provider_state')))`
const outstanding=`EXISTS(SELECT 1 FROM image_batch_items i WHERE i.batch_id=j.result_id AND i.user_id=j.user_id
 AND (i.status='running' OR (${ready})))`

// Only safe diagnostics enter the administrator timeline. Never persist raw prompts,
// response bodies, SQL arguments, headers or file paths from arbitrary exceptions.
export function diagnostic(error:unknown){
 const frames=error instanceof Error?error.stack?.match(/[a-zA-Z0-9_.-]+\.(?:[cm]?js|ts):\d+:\d+/g):[]
 const context=error instanceof Error?error.message.match(/(?:Cannot (?:read|set) properties of (?:undefined|null)|[\w.]+ is not (?:a function|defined)|(?:no such (?:table|column)|(?:UNIQUE|NOT NULL) constraint failed): [\w., ]+|too many SQL variables|Too many subrequests|memory limit exceeded|Unexpected end of JSON input|Invalid string length|Maximum call stack size exceeded)/i)?.[0]:''
 return [cause(error),context,...new Set(frames)].filter(Boolean).join(' · ').slice(0,1600)
}
export async function tracePhoto(env:Env,j:Job,phase:string,detail:string,item?:string){
 await env.DB.prepare(`INSERT INTO image_item_events(item_id,batch_id,at,phase,detail)
 SELECT i.id,i.batch_id,?,?,?||' · '||CASE WHEN i.role IS NOT NULL THEN '文案' WHEN i.is_analysis THEN '识别'
 WHEN i.stage='plan' THEN '规划' ELSE '生图' END||' / '||i.status||coalesce(' · '||i.provider_run_id,'')
 FROM image_batch_items i WHERE i.batch_id=? AND i.user_id=? AND (? IS NULL OR i.id=?)`)
 .bind(Date.now(),phase,j.id+' · '+detail,j.result_id,j.user_id,item??null,item??null).run()
}

// Never infer non-delivery from a missing response. Only a new transactional preflight
// marker plus the absence of every send fence permits retiring a provider reservation.
async function retireUnsent(env:Env,job:string,claim:string){
 const db=env.DB,now=Date.now()
 const rows=await db.prepare(`SELECT i.id,i.provider_run_id run FROM studio_jobs j JOIN image_batches b ON ${relevant}
 JOIN image_batch_items i ON i.batch_id=b.id AND i.user_id=b.user_id
 WHERE j.id=? AND j.claim=? AND ${kinds} AND ${current} AND i.status='running' AND i.retry_count<3
 AND i.provider_run_id=i.claim_id AND b.expires_at>?`).bind(job,claim,now).all<{id:string;run:string}>()
 for(const {id,run} of rows.results){
  const [closed]=await db.batch([
   db.prepare(`UPDATE provider_runs AS p SET status='failed',error_code='MODEL_NOT_SENT',updated_at=?,completed_at=?
    WHERE p.id=? AND p.creation_item_id=? AND p.status='submitted' AND p.provider_request_id IS NULL
    AND p.charge_cny_micros IS NULL AND NOT EXISTS(SELECT 1 FROM model_call_attempts a WHERE a.run_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM model_receipts r WHERE r.run_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM delivery_recovery d WHERE d.run_id=p.id)
    AND EXISTS(SELECT 1 FROM image_item_events e WHERE e.item_id=p.creation_item_id AND e.phase='发送前登记' AND e.detail=p.id)
    AND NOT EXISTS(SELECT 1 FROM image_item_events e WHERE e.item_id=p.creation_item_id AND e.phase='进入外部请求' AND e.detail=p.id)
    AND EXISTS(SELECT 1 FROM studio_jobs j JOIN image_batch_items i ON i.batch_id=j.result_id AND i.user_id=j.user_id
     WHERE j.id=? AND j.claim=? AND ${kinds} AND i.id=p.creation_item_id AND i.provider_run_id=p.id AND i.status='running'
     AND p.creation_batch_id=i.batch_id AND p.user_id=i.user_id)`).bind(now,now,run,id,job,claim),
   db.prepare(`UPDATE image_batch_items SET status='pending',claim_id=NULL,provider_run_id=NULL,started_at=NULL,
    completed_at=NULL,error_code=NULL,request_key='retry_unsent_'||lower(hex(randomblob(16))),retry_count=retry_count+1
    WHERE id=? AND provider_run_id=? AND changes()=1`).bind(id,run),
   db.prepare(`INSERT INTO image_item_events(item_id,batch_id,at,phase,detail)
    SELECT id,batch_id,?,'恢复未发送步骤',? FROM image_batch_items WHERE id=? AND changes()=1`).bind(now,run,id)
  ])
  if(closed.meta.changes)await releaseDue(env,run)
 }
}

export async function recoverPhotoJob(env:Env,j:Job,reason:string){
 const db=env.DB,now=Date.now()
 if(j.stop_requested||!j.result_id||!['images','full-note'].includes(j.kind))return false
 const count=await db.prepare(`SELECT coalesce(json_extract(dispatch_ref,'$.interruptions'),0) n FROM studio_jobs
  WHERE id=? AND claim=? AND state='running'`).bind(j.id,j.claim).first<number>('n')
 if(count===null)return false
 const delay=[2,5,15,30,60][count]
 if(!delay){
  await tracePhoto(env,j,'自动恢复暂停',reason+' · 连续异常达到上限，请人工核对')
  return false
 }
 await retireUnsent(env,j.id,j.claim)
 const [changed]=await db.batch([
  db.prepare(`UPDATE studio_jobs AS j SET state='running',claim=NULL,lease_until=?,dispatch_at=0,error=NULL,
   dispatch_ref=json_object('interruptions',?),updated_at=?,label=?,
   done=(SELECT count(*) FROM image_batch_items WHERE batch_id=j.result_id AND status='succeeded'),
   failed=(SELECT count(*) FROM image_batch_items WHERE batch_id=j.result_id AND status IN ('failed','blocked','unknown_provider_state','cancelled'))
   WHERE j.id=? AND j.claim=? AND ${kinds} AND ${current} AND ${outstanding}
    AND EXISTS(SELECT 1 FROM image_batches b WHERE ${relevant} AND b.expires_at>?)`)
    .bind(now+delay*1000,count+1,now,'正在恢复 · 已完成步骤保留，'+delay+' 秒后核对剩余任务',j.id,j.claim,now),
  db.prepare(`INSERT INTO image_item_events(item_id,batch_id,at,phase,detail)
   SELECT id,batch_id,?,'调度恢复',?||' · '||status||coalesce(' · '||provider_run_id,'')
   FROM image_batch_items WHERE batch_id=? AND changes()=1`).bind(now,j.id+' · '+reason+' · 第 '+(count+1)+' 次，延时 '+delay+' 秒',j.result_id)
 ])
 return !!changed.meta.changes
}

// One bounded grace window at the expiry boundary. Never reopen a terminal batch.
export const extendInterrupted=`UPDATE image_batches AS b SET expires_at=expires_at+600000
 WHERE b.status='active' AND b.expires_at<=? AND b.expires_at>? AND EXISTS(
 SELECT 1 FROM studio_jobs j WHERE ${relevant} AND ${current} AND ${kinds} AND ${outstanding}
 AND j.updated_at>=b.expires_at-3600000 AND b.expires_at<=b.created_at+86400000 AND (
 (j.state='running' AND (j.claim IS NOT NULL OR json_extract(j.dispatch_ref,'$.interruptions')>0))
 OR (j.state='failed' AND j.error='${generic}' AND j.dispatch_ref IS NULL)))`

// Run on restart and maintenance ticks, never revive expired/cancelled batches or an older ticket.
export async function sweepPhotoJobs(env:Env,startup=false){
 const db=env.DB,now=Date.now()
 await db.prepare(extendInterrupted).bind(now,now-600000).run()
 const lost=startup&&env.localExecutorId?"(j.claim LIKE 'local:%' AND j.claim NOT LIKE ?)":"0"
 const rows=await db.prepare(`SELECT j.* FROM studio_jobs j JOIN image_batches b ON ${relevant}
  WHERE ${kinds} AND ${current} AND b.expires_at>? AND (
   (j.state='running' AND j.claim IS NOT NULL AND (j.lease_until<=? OR ${lost}))
   OR (j.state='failed' AND j.error=? AND j.claim IS NULL AND j.dispatch_ref IS NULL AND ${outstanding}))
  ORDER BY j.seq LIMIT 32`).bind(now,now,...(startup&&env.localExecutorId?['local:'+env.localExecutorId+':%']:[]),generic).all<Job>()
 for(const j of rows.results){
  if(j.claim){
   await retireUnsent(env,j.id,j.claim)
   if(startup&&j.claim.startsWith('local:')&&!j.claim.startsWith('local:'+env.localExecutorId+':')){
    await tracePhoto(env,j,'执行进程重启','保留成功结果，已有关联运行只核对原记录')
    continue // reclaimLocalJobs also restores download and text checkpoints.
   }
  }
  await db.batch([
   db.prepare(`UPDATE studio_jobs AS j SET state='running',claim=NULL,lease_until=0,dispatch_at=0,updated_at=?,
    dispatch_ref=json_object('interruptions',1),error=NULL,label='巡检恢复 · 正在核对已完成步骤'
    WHERE j.id=? AND j.state=? AND j.claim IS ? AND j.lease_until<=? AND ${kinds} AND ${current}
    AND EXISTS(SELECT 1 FROM image_batches b WHERE ${relevant} AND b.expires_at>?)`).bind(now,j.id,j.state,j.claim,now,now),
   db.prepare(`INSERT INTO image_item_events(item_id,batch_id,at,phase,detail)
    SELECT id,batch_id,?,'巡检恢复',?||' · '||status||coalesce(' · '||provider_run_id,'')
    FROM image_batch_items WHERE batch_id=? AND changes()=1`).bind(now,j.id+' · '+(j.claim?'执行租约到期':generic),j.result_id)
  ])

 }
}
