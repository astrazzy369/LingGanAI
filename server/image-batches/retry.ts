import {pinCopy} from '../points/holds'
import {ProviderRepository} from '../providers/repository'
import type {Env} from '../../src/worker/env'
import type {ImageBatchService} from './service'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {requireQueue,wake} from '../jobs/queue'
import {imageRetryUnderReview} from './retry-policy'

// Retry a visible result, not a whole group. The server resolves dependencies
// from the original batch. A caller cannot supply a new model, prompt or asset.
export async function retryResult(env:Env,service:ImageBatchService,id:string,target:string,revision:unknown,ack:unknown,replaceMissingText?:unknown,wash?:import('../../src/shared/photo-wash').WashChoice,expectedCopyPoints?:unknown){
 requireQueue(env)
 const job=await service.get(id)
 const {userId:user,sessionId:session,taskKind:kind}=service
 const part=job.items.find(i=>i.id===target)
 const unavailable=()=>new AuthError(409,'RETRY_UNAVAILABLE','该项已处理、任务版本已变化或当前不可重试，请刷新核对')
 if(!part||!job.background||!['image','copywriting'].includes(part.stage)||!job.retryable
  ||!(['completed','cancelled'].includes(job.status)||job.status==='active'&&job.input.independent)
  ||part.retryCount!==revision||!['failed','blocked','unknown_provider_state','cancelled'].includes(part.status))throw unavailable()
 const steps=job.items.filter(i=>i.id===target||(part.stage==='image'&&i.groupIndex===part.groupIndex&&
  ['analysis','plan'].includes(i.stage)&&i.status!=='succeeded'))
 if(steps.some(i=>!['failed','blocked','unknown_provider_state','cancelled'].includes(i.status)))throw unavailable()
 if(part.stage==='image'&&part.recoveryOnly)
  throw new AuthError(409,'IMAGE_BILLING_REVIEW','原任务的结果或费用仍待核对，未重新生图。')
 const missingText=steps.find(i=>['analysis','plan'].includes(i.stage)&&i.errorCode==='PHOTO_RESPONSE_UNAVAILABLE')
 if(replaceMissingText===true&&!missingText)throw unavailable()
 if(part.stage==='copywriting'&&steps.some(i=>i.status==='unknown_provider_state')&&ack!==true)
  throw new AuthError(409,'CONFIRM_UNKNOWN','上次供应商结果未确认，可能已计费。请核对后再确认重试。')
 let copySnapshot:string|null=null
 if(part.stage==='copywriting'){
  const pin=job.models.text
  const mapping=(await new ProviderRepository(env,user,session).mappings()).find(m=>m.usable&&m.purpose==='text'&&
    m.modelId===pin.modelId&&m.version===pin.mappingVersion&&m.credentialVersion===(pin.credentialVersion??job.credentialVersion))
  if(!mapping)throw unavailable()
  copySnapshot=await pinCopy(env,user,mapping,'fullCopy',expectedCopyPoints)
 }
 const stamp=crypto.randomUUID(),now=Date.now(),ids=JSON.stringify(steps.map(i=>i.id))
 const db=env.DB
 // The run may have committed successfully just before the worker lost its lease.
 // Only reattach a deliverable that still belongs to this exact task revision and owner.
 const recovered:Record<string,string>={}
 if(part.stage==='image'){
  const rows=await db.prepare(`SELECT p.creation_item_id item,p.id FROM provider_runs p
   JOIN image_batch_items i ON i.id=p.creation_item_id AND i.batch_id=p.creation_batch_id AND i.user_id=p.user_id
   JOIN image_batches b ON b.id=i.batch_id AND b.user_id=i.user_id AND b.task_id=p.creation_task_id AND b.task_version=p.creation_task_version
   WHERE p.user_id=? AND p.creation_batch_id=? AND i.id IN (SELECT value FROM json_each(?))
    AND p.status='succeeded' AND p.result_json IS NOT NULL AND p.creation_kind='images'
    AND (i.stage='plan' OR EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
     WHERE a.id=json_extract(p.result_json,'$.assetId') AND a.user_id=p.user_id AND a.status='active' AND a.expires_at>?
      AND g.status='active' AND g.expires_at>?))`).bind(user,id,ids,now,now).all<{id:string;item:string}>()
  for(const row of rows.results)recovered[row.item]=row.id
  if(steps.some(i=>i.status==='unknown_provider_state'&&!i.run&&!recovered[i.id]))
   throw new AuthError(409,'IMAGE_RECOVERY_UNAVAILABLE','无法核实原提交记录，未重新调用')
 }
 const links=JSON.stringify(recovered)
 // Compare and swap in one D1 transaction. Only the winning request can reset
 // item keys and re-queue the existing ticket. Previous runs remain auditable.
 const ticket="j.result_id=image_batches.id AND j.user_id=image_batches.user_id AND j.kind=image_batches.task_kind AND j.stop_requested=0 AND ((j.state='failed' AND image_batches.status IN ('completed','cancelled')) OR (j.state IN ('queued','running') AND image_batches.status='active' AND json_extract(image_batches.input_json,'$.independent')=1 AND j.session_id=?))"
 const won='EXISTS(SELECT 1 FROM image_batches WHERE id=? AND user_id=? AND retry_stamp=?)'
 const result=await db.batch([
  db.prepare(`UPDATE image_batches SET status='active',updated_at=?,expires_at=max(expires_at,?),retry_stamp=?
   WHERE id=? AND user_id=? AND task_kind=? AND status IN ('active','completed','cancelled') AND ${validSessionSql()}
   AND EXISTS(SELECT 1 FROM studio_jobs j WHERE ${ticket})
   AND EXISTS(SELECT 1 FROM tasks t JOIN note_drafts d ON d.id=t.id AND d.user_id=t.user_id
    WHERE t.id=image_batches.task_id AND t.user_id=image_batches.user_id AND t.deleted_at IS NULL AND t.tab_closed_at IS NULL
    AND t.version=image_batches.task_version AND t.version=d.version AND t.kind=image_batches.task_kind)
   AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.user_id=image_batches.user_id AND j.task_id=image_batches.task_id AND j.result_id IS NOT image_batches.id AND j.state IN ('running','queued'))
   AND NOT EXISTS(SELECT 1 FROM image_batches b WHERE b.user_id=image_batches.user_id AND b.task_id=image_batches.task_id AND b.id!=image_batches.id AND b.status='active' AND b.expires_at>?)
   AND (status='active' OR NOT EXISTS(SELECT 1 FROM image_batch_items WHERE batch_id=? AND (status='pending' OR (status='running' AND NOT EXISTS(SELECT 1 FROM delivery_recovery d WHERE d.run_id=provider_run_id AND d.state='reading')))))
   AND EXISTS(SELECT 1 FROM image_batch_items WHERE batch_id=? AND id=? AND retry_count=? AND status=?)
   AND (SELECT count(*) FROM image_batch_items i WHERE i.batch_id=image_batches.id AND i.user_id=image_batches.user_id
    AND i.id IN (SELECT value FROM json_each(?)) AND i.status IN ('failed','blocked','unknown_provider_state','cancelled')
    AND (i.status!='cancelled' OR (i.started_at IS NULL AND i.provider_run_id IS NULL AND i.role IS NULL AND image_batches.task_kind='full-note'
     AND (image_batches.retry_stamp IS NOT NULL OR EXISTS(SELECT 1 FROM image_batch_items c WHERE c.batch_id=image_batches.id AND c.role='copywriting' AND c.status IN ('failed','unknown_provider_state')))))
    AND NOT EXISTS(SELECT 1 FROM delivery_recovery d WHERE d.run_id=i.provider_run_id AND d.expires_at>?
     AND (d.state='reading' OR (d.state IN ('waiting','watch') AND i.stage='image' AND i.error_code IN ('IMAGE_PROVIDER_UNAVAILABLE_FREE','IMAGE_PROVIDER_FAILED'))))
    AND NOT EXISTS(SELECT 1 FROM provider_runs p WHERE p.creation_item_id=i.id AND p.creation_batch_id=i.batch_id AND ${imageRetryUnderReview})
    AND NOT EXISTS(SELECT 1 FROM provider_runs p WHERE p.creation_item_id=i.id AND p.creation_batch_id=i.batch_id AND p.status IN ('submitted','succeeded')
     AND NOT EXISTS(SELECT 1 FROM json_each(?) l WHERE l.key=i.id AND l.value=p.id AND p.user_id=i.user_id AND p.status='succeeded')))=?`)
   .bind(now,now+3600000,stamp,id,user,kind,session,user,now,session,now,id,id,target,revision,part.status,ids,now,links,steps.length),
  db.prepare(`UPDATE image_batch_items SET copy_snapshot=CASE WHEN role='copywriting' THEN ? ELSE copy_snapshot END,status='pending',retry_count=retry_count+1,request_key=(CASE WHEN id=? THEN 'retry_paid_' ELSE 'retry_' END)||lower(hex(randomblob(16))),
    provider_run_id=NULL,cached_run_id=NULL,claim_id=NULL,started_at=NULL,completed_at=NULL,error_code=NULL
    WHERE batch_id=? AND user_id=? AND id IN (SELECT value FROM json_each(?)) AND ${won}`).bind(copySnapshot,replaceMissingText===true?missingText!.id:null,id,user,ids,id,user,stamp),
  ...Object.entries(recovered).map(([item,run])=>db.prepare(`UPDATE image_batch_items SET provider_run_id=?,status='succeeded',completed_at=?
   WHERE batch_id=? AND id=? AND user_id=? AND status='pending' AND ${won}`).bind(run,now,id,item,user,id,user,stamp)),
  // A running ticket keeps its claim and session. Bind wash opt-in to this image only.
  db.prepare(`UPDATE studio_jobs SET payload=json_set(payload,?,json(?))
    WHERE result_id=? AND user_id=? AND kind=? AND state IN ('queued','running') AND stop_requested=0 AND ${won}`)
    .bind('$.retryWash.'+part.id,JSON.stringify(wash??null),id,user,kind,id,user,stamp),
  db.prepare(`UPDATE studio_jobs SET seq=(SELECT max(seq)+1 FROM studio_jobs),session_id=?,state='queued',dispatch_ref=NULL,claim=NULL,lease_until=0,dispatch_at=0,
    payload=?,label=?,error=NULL,updated_at=?,failed=0,done=(SELECT count(*) FROM image_batch_items WHERE batch_id=? AND status='succeeded')
    WHERE result_id=? AND user_id=? AND kind=? AND state='failed' AND stop_requested=0 AND ${won}`)
   .bind(session,JSON.stringify(part.stage==='image'?{wash}:{}),part.stage==='copywriting'?'仅重试文案':'仅重试所选图片',now,id,id,user,kind,id,user,stamp)
 ])
 if(!result[0].meta.changes)throw unavailable()
 await wake(env,user)
 return service.get(id)
}
