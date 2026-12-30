import {sweepPhotoJobs} from './photo-reconcile'
import type {Env} from '../../src/worker/env'

// The local development host and the independent executor share only durable
// records. No private HTTP route, credentials or user payloads cross the boundary.
export const engineKey='local_job_executor'
export async function localExecution(env:Env){
 if(env.APP_ENV!=='local'||env.localExecutorId)return false
 return !!await env.DB.prepare("SELECT 1 FROM system_settings WHERE key=? AND updated_at>?")
  .bind(engineKey,Date.now()-20000).first()
}

// Called only after the launcher has acquired the machine-wide exclusive lock
// and disposed its previous runtime. Never infer that a slow API call has died.
export async function reclaimLocalJobs(env:Env){
 const owner=env.localExecutorId
 if(env.APP_ENV!=='local'||!owner)throw Error('LOCAL_EXECUTOR_REQUIRED')
 const now=Date.now(),prefix='local:'+owner+':%',db=env.DB
 await sweepPhotoJobs(env,true)
 const orphan="j.state='running' AND j.claim LIKE 'local:%' AND j.claim NOT LIKE ?"
 const interrupted=`SELECT i.provider_run_id FROM studio_jobs j JOIN image_batch_items i
  ON i.batch_id=j.result_id AND i.user_id=j.user_id
  WHERE ${orphan} AND j.kind IN ('images','full-note') AND i.status='running'`
 const lostRead="SELECT run_id FROM delivery_recovery WHERE state='reading' AND lease LIKE 'local:%' AND lease NOT LIKE ?"
 await db.batch([
  // Poll/download leases can be dropped safely. An interrupted submission
  // without an accepted task ID remains subject to the original timeout.
  db.prepare(`UPDATE video_jobs SET lease_token=NULL,lease_until=0,next_poll_at=?
   WHERE ((status IN ('polling','saving') AND provider_id IS NOT NULL) OR (status='queued' AND provider_id IS NULL)) AND lease_token LIKE 'local:%'
    AND lease_token NOT LIKE ?`).bind(now,prefix),
  db.prepare(`UPDATE provider_runs SET status='unknown_provider_state',error_code='PROVIDER_TIMEOUT',updated_at=?,completed_at=?
    WHERE status='submitted' AND capability!='video' AND (id IN (${interrupted}) OR id IN (${lostRead}))
    AND EXISTS(SELECT 1 FROM image_batch_items i WHERE i.provider_run_id=provider_runs.id AND i.user_id=provider_runs.user_id
      AND i.batch_id=provider_runs.creation_batch_id AND i.id=provider_runs.creation_item_id)`).bind(now,now,prefix,prefix),
  db.prepare(`UPDATE delivery_recovery SET state='waiting',next_at=?,lease=NULL,updated_at=?
    WHERE run_id IN (${lostRead})`).bind(now,now,prefix),
  // Revalidate stored text through reusePhotoStep. Its retry guard stops on
  // missing/unusable output, even when the previous attempt was a paid retry.
  db.prepare(`UPDATE image_batch_items AS i SET status='pending',provider_run_id=NULL,claim_id=NULL,
    retry_count=retry_count+1,request_key='retry_recover_'||lower(hex(randomblob(16))),started_at=NULL,completed_at=NULL,error_code=NULL
    WHERE i.status='running' AND i.role IS NULL AND i.stage='plan' AND EXISTS(
     SELECT 1 FROM studio_jobs j JOIN image_batches b ON b.id=j.result_id AND b.user_id=j.user_id
     JOIN provider_runs p ON p.id=i.provider_run_id AND p.creation_item_id=i.id AND p.creation_batch_id=b.id AND p.user_id=b.user_id
     WHERE ${orphan} AND j.stop_requested=0 AND b.id=i.batch_id AND b.user_id=i.user_id AND b.status='active'
      AND json_extract(b.input_json,'$.threeStages')=1 AND p.status='unknown_provider_state' AND p.error_code='PROVIDER_TIMEOUT')`).bind(prefix),
  db.prepare(`UPDATE image_batch_items AS i SET status='unknown_provider_state',error_code='CALL_NOT_CONFIRMED',completed_at=?
    WHERE i.status='running' AND i.provider_run_id IS NULL AND EXISTS(SELECT 1 FROM studio_jobs j
     WHERE ${orphan} AND j.user_id=i.user_id AND j.result_id=i.batch_id AND j.kind IN ('images','full-note'))`).bind(now,prefix),
  db.prepare(`UPDATE studio_jobs AS j SET claim=NULL,lease_until=0,dispatch_at=0,updated_at=?,
    label='执行服务已恢复，正在核对原任务' WHERE ${orphan}`).bind(now,prefix)
 ])
}
