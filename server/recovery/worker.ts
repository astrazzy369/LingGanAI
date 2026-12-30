import type {Env} from '../../src/worker/env'
import {ImageBatchService} from '../image-batches/service'
import {releaseDue} from '../points/holds'
import {settle} from '../points/model-billing'
import {afterDelivery,cleanDelivery,wakeDelivery} from './checkpoint'
import {AuthError} from '../auth/errors'

const delays=[10,30,90,180]
type Target={user_id:string;session_id:string;batch:string;item:string;task_kind:'images'|'full-note';status:string;reason:string;attempts:number;expires_at:number}

// Never dispatch the creation queue. The id and lease are mandatory and checked again
// in the original image slot's compare-and-swap. A missing checkpoint fails closed.
export async function recoverDelivery(env:Env,id:string){
 const db=env.DB,now=Date.now(),lease=(env.localExecutorId?'local:'+env.localExecutorId+':':'')+crypto.randomUUID()
 const row=await db.prepare(`SELECT p.user_id,j.session_id,b.id batch,i.id item,b.task_kind,p.status,p.error_code reason,
  d.attempts,d.expires_at FROM delivery_recovery d JOIN provider_runs p ON p.id=d.run_id
  JOIN users u ON u.id=p.user_id AND u.status='active'
  JOIN image_batches b ON b.user_id=p.user_id AND b.id=p.creation_batch_id
  JOIN image_batch_items i ON i.id=p.creation_item_id AND i.provider_run_id=p.id AND i.batch_id=b.id AND i.user_id=b.user_id AND i.stage='image'
  JOIN studio_jobs j ON j.user_id=b.user_id AND j.result_id=b.id AND j.kind=b.task_kind
  WHERE d.run_id=? AND d.source!='stream' AND d.state IN ('waiting','reading') AND d.next_at<=?
  AND p.capability IN ('image_edit','image_generation') AND j.stop_requested=0
  AND ((j.state IN ('failed','done') AND b.status='completed') OR
       (j.state IN ('queued','running') AND b.status='active' AND json_extract(b.input_json,'$.independent')=1)) AND b.expires_at>? AND d.expires_at>? AND d.attempts<4`).bind(id,now,now,now).first<Target>()
 if(!row){
  // The batch may still have other photos in flight. Defer without consuming a read attempt.
  const moved=await db.prepare(`UPDATE delivery_recovery SET next_at=? WHERE run_id=? AND state='waiting' AND next_at<=? AND expires_at>?
   AND EXISTS(SELECT 1 FROM provider_runs p JOIN studio_jobs j ON j.result_id=p.creation_batch_id AND j.user_id=p.user_id
    WHERE p.id=run_id AND j.state IN ('queued','running') AND j.stop_requested=0)`).bind(now+15000,id,now,now).run()
  if(moved.meta.changes)await wakeDelivery(env,id,15)
  return
 }
 if(row.status==='submitted')return
 const claim=await db.prepare(`UPDATE delivery_recovery SET state='reading',lease=?,attempts=attempts+1,next_at=?,updated_at=?
   WHERE run_id=? AND state IN ('waiting','reading') AND next_at<=? AND attempts=? AND expires_at>?`)
  .bind(lease,now+180000,now,id,now,row.attempts,now).run()
 if(!claim.meta.changes)return
 const service=new ImageBatchService(env,row.user_id,row.session_id,row.task_kind)
 let reason:string|null=null
 try{
  if(row.status!=='succeeded')await service.execute(row.batch,row.item,true,{id,lease})
 }catch(error){reason=error instanceof AuthError?error.code:'READ_INTERRUPTED'}
 const run=await db.prepare("SELECT status,error_code FROM provider_runs WHERE id=? AND user_id=?").bind(id,row.user_id).first<{status:string;error_code:string|null}>()
 const success=run?.status==='succeeded'
 const delay=delays[row.attempts+1]
 const retry=!success&&delay&&(!reason||['READ_INTERRUPTED','BATCH_BUSY','PROVIDER_CAPACITY'].includes(reason))&&
   ['IMAGE_RECOVERY_PENDING','PROVIDER_TIMEOUT','OUTPUT_PERSISTENCE_FAILED','IMAGE_DOWNLOAD_FAILED'].includes(run?.error_code??'')&&Date.now()+delay*1000<row.expires_at
 if(success){
  const batch=await service.get(row.batch)
  const done=batch.items.filter(i=>i.status==='succeeded').length
  const failed=batch.items.filter(i=>['cancelled','failed','blocked','unknown_provider_state'].includes(i.status)).length
  const complete=done===batch.items.length
  if(batch.status==='completed'&&!batch.items.some(i=>i.status==='running')){
   await service.saveWork(row.batch,undefined,undefined,true).catch(()=>{reason='WORK_NOT_MERGED'})
   await db.prepare(`UPDATE studio_jobs SET state=?,done=?,failed=?,label=?,error=CASE WHEN ? THEN NULL ELSE error END,updated_at=?
     WHERE result_id=? AND user_id=? AND state='failed' AND stop_requested=0 AND done<=?
     AND NOT EXISTS(SELECT 1 FROM image_batch_items WHERE batch_id=? AND status IN ('pending','running'))`)
     .bind(complete?'done':'failed',done,failed,complete?'原图已自动取回':'部分图片已自动取回',Number(complete),Date.now(),row.batch,row.user_id,done,row.batch).run()
  }
  // Reactivate only an existing, unspent reservation. A late file cannot authorize a new debit.
  await db.prepare(`UPDATE model_receipts SET state='pending' WHERE run_id=? AND user_id=? AND state='exempt' AND points>0
   AND EXISTS(SELECT 1 FROM model_holds h WHERE h.run_id=? AND h.user_id=? AND h.state='held') AND EXISTS(SELECT 1 FROM provider_runs p WHERE p.id=? AND p.status='succeeded')`)
   .bind(id,row.user_id,id,row.user_id,id).run()
  await settle(env,id)
 }
 const end=Date.now()
 await db.prepare(`UPDATE delivery_recovery SET state=?,next_at=?,lease=NULL,reason=?,updated_at=? WHERE run_id=? AND lease=?`)
  .bind(success?'done':retry?'waiting':'manual',retry?end+delay*1000:end,reason??run?.error_code??null,end,id,lease).run()
 if(retry)await wakeDelivery(env,id,delay)
 if(success)await cleanDelivery(env,id)
 await releaseDue(env,id)
}

import {sweepIntake} from '../providers/image-intake'
export async function sweepDeliveries(env:Env){
 await sweepIntake(env).catch(()=>{})
 await env.DB.batch([
  env.DB.prepare('DELETE FROM image_item_events WHERE seq IN (SELECT seq FROM image_item_events WHERE at<? ORDER BY at LIMIT 1000)').bind(Date.now()-30*86400000),
  env.DB.prepare('DELETE FROM image_preparation WHERE item_id IN (SELECT item_id FROM image_preparation WHERE started<? LIMIT 500)').bind(Date.now()-86400000),
  env.DB.prepare('DELETE FROM image_personal_send WHERE available<?').bind(Date.now()-86400000)
 ]).catch(()=>console.warn('PREPARATION_CLEANUP_FAILED'))
 await env.DB.prepare('DELETE FROM image_dispatch_events WHERE seq IN (SELECT seq FROM image_dispatch_events WHERE at<? ORDER BY at LIMIT 1000)')
  .bind(Date.now()-30*86400000).run().catch(()=>console.warn('IMAGE_DISPATCH_CLEANUP_FAILED'))
 const now=Date.now(),db=env.DB
 await db.prepare(`UPDATE provider_runs SET status='unknown_provider_state',error_code='PROVIDER_TIMEOUT',updated_at=?,completed_at=deadline_at
  WHERE id IN (SELECT p.id FROM provider_runs p WHERE p.status='submitted' AND p.capability!='video' AND p.deadline_at<=?
   AND (EXISTS(SELECT 1 FROM delivery_recovery d WHERE d.run_id=p.id) OR EXISTS(SELECT 1 FROM model_holds h WHERE h.run_id=p.id AND h.state='held')) LIMIT 20)`).bind(now,now).run()
 const stale=await db.prepare(`SELECT run_id FROM delivery_recovery d WHERE state='watch'
  AND EXISTS(SELECT 1 FROM provider_runs p WHERE p.id=d.run_id AND p.status!='submitted') LIMIT 20`).all<{run_id:string}>()
 for(const r of stale.results)await afterDelivery(env,r.run_id)
 await db.prepare(`UPDATE delivery_recovery SET state='manual',lease=NULL,reason='RECOVERY_WINDOW_CLOSED',updated_at=?
  WHERE state IN ('waiting','reading') AND next_at<=?
    AND (attempts>=4 OR NOT EXISTS(SELECT 1 FROM provider_runs p JOIN image_batch_items i ON i.id=p.creation_item_id AND i.provider_run_id=p.id
     JOIN image_batches b ON b.id=p.creation_batch_id AND b.user_id=p.user_id JOIN studio_jobs j ON j.result_id=b.id AND j.user_id=b.user_id
     JOIN users u ON u.id=p.user_id WHERE p.id=run_id AND u.status='active' AND b.status IN ('active','completed') AND b.expires_at>? AND j.stop_requested=0))
    AND NOT EXISTS(SELECT 1 FROM provider_runs p WHERE p.id=run_id AND p.status='submitted')`).bind(now,now,now).run()
 const due=await db.prepare(`SELECT run_id FROM delivery_recovery WHERE state IN ('waiting','reading') AND next_at<=? AND expires_at>?
   ORDER BY expires_at LIMIT 5`).bind(now,now).all<{run_id:string}>()
 for(const row of due.results)await recoverDelivery(env,row.run_id).catch(()=>console.warn('DELIVERY_DEFERRED',row.run_id))
 const expired=await db.prepare("SELECT run_id FROM delivery_recovery WHERE cleaned=0 AND (expires_at<=? OR state='done') LIMIT 20").bind(now).all<{run_id:string}>()
 for(const row of expired.results)await cleanDelivery(env,row.run_id)
}
