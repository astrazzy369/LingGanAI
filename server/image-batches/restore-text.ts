import type {D1Database} from '@cloudflare/workers-types'
// Only reopen a running step that still belongs to the active ticket.
// The recovery key is a hard no-POST fence, including when the original
// prompt, credential, source, or cache key no longer matches.
export async function queueStoredText(db:D1Database,user:string,item:string,run:string){
 const result=await db.prepare(`UPDATE image_batch_items AS i SET status='pending',
   retry_count=retry_count+1,request_key='retry_recover_'||lower(hex(randomblob(16))),
   started_at=NULL,completed_at=NULL,error_code=NULL,provider_run_id=NULL,claim_id=NULL
  WHERE i.id=? AND i.user_id=? AND i.provider_run_id=? AND i.stage='plan' AND i.role IS NULL
    AND i.status='running' AND i.cached_run_id IS NULL AND i.plan_retries=0
    AND EXISTS(SELECT 1 FROM provider_runs p
     JOIN image_run_trace t ON t.run_id=p.id
     JOIN image_batches b ON b.id=i.batch_id AND b.user_id=i.user_id
     JOIN studio_jobs j ON j.result_id=b.id AND j.user_id=b.user_id
     WHERE p.id=i.provider_run_id AND p.creation_item_id=i.id AND p.user_id=i.user_id
      AND p.creation_batch_id=b.id AND p.creation_task_id=b.task_id AND p.creation_task_version=b.task_version
      AND p.capability='text' AND p.status='unknown_provider_state'
      AND p.error_code IN ('OUTPUT_PERSISTENCE_FAILED','PROVIDER_TIMEOUT')
      AND json_extract(p.creation_input_json,'$.photoCacheKey') IS NOT NULL
      AND t.plan_response IS NOT NULL AND length(t.plan_response)>0
      AND EXISTS(SELECT 1 FROM model_call_attempts a WHERE a.run_id=p.id AND a.text_end_at IS NOT NULL
        AND a.http_status BETWEEN 200 AND 299 AND a.transport_issue IS NULL)
      AND j.state IN ('queued','running') AND j.stop_requested=0 AND b.status='active' AND b.expires_at>?
      AND json_extract(b.input_json,'$.threeStages')=1
      AND EXISTS(SELECT 1 FROM image_batch_items pic WHERE pic.batch_id=b.id AND pic.group_index=i.group_index
       AND pic.stage='image' AND pic.status='pending' AND pic.provider_run_id IS NULL)
      AND NOT EXISTS(SELECT 1 FROM provider_runs sent JOIN image_batch_items pic ON pic.id=sent.creation_item_id
       WHERE sent.creation_batch_id=b.id AND pic.group_index=i.group_index AND pic.stage='image'))`)
  .bind(item,user,run,Date.now()).run()
 return result.meta.changes===1
}
