import {resolveImage} from '../providers/custom-images'
import {linkDeadline,watchDelivery,checkpointInline,readInline} from '../recovery/checkpoint'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {decryptCredential,encryptCredential} from '../providers/crypto'
import {normalizeImageResult,retryLinks} from '../providers/image-result'
import type {OpenAIClient} from '../providers/openai'
import {containsAnySecret} from '../providers/secrets'
import {imageRetryUnderReview} from './retry-policy'

type Slot={id:string;itemId:string}
type Prior={
 id:string;idempotency_key:string;provider:string;credential_version:number;model_id:string
 provider_request_id:string|null;task:string|null;inline:number|null;links:string|null;attempt:number|null
 status:string;error_code:string|null;created_at:number;updated_at:number
}
const unavailable=()=>new AuthError(409,'IMAGE_RECOVERY_UNAVAILABLE','原请求可能已计费，暂无可取回的图片。已停止，未重新生图。')

// The identifier comes only from the original provider response. Never accept a task ID or URL from the browser.
export async function rememberImage(env:Env,user:string,id:string,ref:{data:unknown}){
 let field:string,value:string,expires:number|undefined
 const urls=retryLinks(ref.data)
 if(!urls.length){
  if(!await checkpointInline(env,user,id,ref.data))return
  field='inline';value='1'
 }else{
  expires=linkDeadline(urls)
  const sealed=await encryptCredential(env,user,id,JSON.stringify(urls),'image-download')
  field='links';value=JSON.stringify(sealed)
 }
 await env.DB.prepare(`INSERT INTO image_run_trace(run_id,metadata)
  SELECT id,json_object(?,?) FROM provider_runs WHERE id=? AND user_id=? AND creation_item_id IS NOT NULL AND status='submitted'
  ON CONFLICT(run_id) DO UPDATE SET metadata=json_set(metadata,?,?)`)
  .bind(field,value,id,user,'$.'+field,value).run()
 if(field==='links')await watchDelivery(env,id,field,expires)
}

export async function previousImage(env:Env,user:string,slot:Slot,provider:string,model:string,version:number,refs:string[],ratio:string){
 // Look across retries. A failed refresh, or an empty item left by a restart, must not hide the accepted job.
 const prior=await env.DB.prepare(`SELECT p.id,p.idempotency_key,p.provider,p.credential_version,p.model_id,p.provider_request_id,
  p.status,p.error_code,p.created_at,p.updated_at,json_extract(t.metadata,'$.task') task,json_extract(t.metadata,'$.links') links,json_extract(t.metadata,'$.inline') AS inline,
  json_extract(p.prompt_snapshot_json,'$.editReferences') refs,json_extract(p.creation_input_json,'$.imageRatio') ratio,
  (SELECT max(attempt) FROM model_call_attempts WHERE run_id=p.id) attempt
  FROM provider_runs p LEFT JOIN image_run_trace t ON t.run_id=p.id
  WHERE p.user_id=? AND p.creation_batch_id=? AND p.creation_item_id=? AND p.capability IN ('image_generation','image_edit')
   AND (p.status IN ('submitted','succeeded','unknown_provider_state') OR p.charge_cny_micros>0
    OR EXISTS(SELECT 1 FROM model_receipts r WHERE r.run_id=p.id AND r.user_id=p.user_id AND r.micros>0)
    OR ${imageRetryUnderReview}
    OR (p.error_code IS NOT 'IMAGE_PROVIDER_FAILED'
      AND p.error_code IS NOT 'IMAGE_PROVIDER_UNAVAILABLE_FREE'
      AND (
      json_type(t.metadata,'$.task') IS NOT NULL OR json_type(t.metadata,'$.links') IS NOT NULL OR json_type(t.metadata,'$.inline') IS NOT NULL
      OR p.error_code IN ('IMAGE_DOWNLOAD_FAILED','OUTPUT_PERSISTENCE_FAILED','IMAGE_BYTES_REQUIRED','IMAGE_RATIO_MISMATCH')
      OR EXISTS(SELECT 1 FROM model_call_attempts a WHERE a.run_id=p.id AND
        (a.returned_images>0 OR a.http_status BETWEEN 200 AND 299 OR a.http_status>=500 OR a.outcome IN ('dispatching','network','timeout'))))))
  ORDER BY p.created_at DESC LIMIT 1`).bind(user,slot.id,slot.itemId).first<Prior&{refs:string|null;ratio:string|null}>()
 if(!prior)return
 if(['UNSAFE_PROVIDER_RESPONSE','IMAGE_RESULT_REFUSED','IMAGE_RESULT_ERROR'].includes(prior.error_code??''))throw unavailable()
 if(!['failed','unknown_provider_state'].includes(prior.status)||prior.provider!==provider||prior.credential_version!==version||
    prior.model_id!==model||prior.refs!==JSON.stringify(refs)||prior.ratio!==ratio)throw unavailable()
 if(provider!=='openai'||(!prior.task&&!prior.links&&!prior.inline)||prior.created_at<Date.now()-30*86400000)throw unavailable()
 return prior
}

// Reopen the same run and never create a second hold. Only the winning consumer can read the upstream artifact.
export async function claimRecovery(env:Env,user:string,slot:Slot,prior:Prior,guard:string,args:unknown[],now:number,deadline:number,lease?:string){
 const pending=lease?guard.replace("i.status='running' AND i.claim_id=?","i.status IN ('failed','unknown_provider_state') AND i.provider_run_id=?"):guard.replace("i.status='running' AND i.claim_id=?","i.status='pending' AND i.claim_id IS NULL AND ? IS NOT NULL")
 const result=await env.DB.batch([
  env.DB.prepare(`UPDATE image_batch_items SET status='running',claim_id=?,provider_run_id=?,started_at=?,completed_at=NULL,retry_count=retry_count+${lease?1:0}
   WHERE user_id=? AND batch_id=? AND id=? AND ${lease?`stage='image' AND status IN ('failed','unknown_provider_state') AND provider_run_id=?
    AND EXISTS(SELECT 1 FROM delivery_recovery d WHERE d.run_id=provider_run_id AND d.lease=? AND d.state='reading' AND d.expires_at>?)`:"status='pending' AND provider_run_id IS NULL AND retry_count>0"}
    AND NOT EXISTS(SELECT 1 FROM studio_jobs WHERE user_id=? AND result_id=? AND stop_requested=1)
    AND EXISTS(SELECT 1 FROM provider_runs p WHERE p.id=? AND p.user_id=? AND p.creation_batch_id=? AND p.creation_item_id=? AND p.status=? AND p.updated_at=?)
    AND ${pending}`).bind(prior.id,prior.id,now,user,slot.id,slot.itemId,...(lease?[prior.id,lease,now]:[]),user,slot.id,prior.id,user,slot.id,slot.itemId,prior.status,prior.updated_at,...args),
  env.DB.prepare(`UPDATE provider_runs SET status='submitted',deadline_at=?,updated_at=?,completed_at=NULL,finalization_id=NULL
   WHERE changes()=1 AND id=? AND user_id=? AND status=?`).bind(deadline,now,prior.id,user,prior.status),
  env.DB.prepare(`UPDATE image_run_trace SET metadata=json_set(metadata,'$.recoveryCount',coalesce(json_extract(metadata,'$.recoveryCount'),0)+1,
    '$.recoveredFrom',?,'$.lastRecoveryAt',?) WHERE run_id=? AND changes()=1`).bind(prior.error_code,now,prior.id)
 ])
 if(result[1].meta.changes!==1)throw new AuthError(409,'BATCH_BUSY','该图片正在恢复或状态已变化，请刷新')
}

export async function fetchRecovered(env:Env,user:string,prior:Pick<Prior,'id'|'task'|'links'|'inline'|'provider_request_id'>,_client:OpenAIClient,send:typeof fetch,
 secrets:readonly string[],beforeDownload:()=>Promise<void>,timeout:number){
 if(prior.inline){
  const images=await readInline(env,user,prior.id)
  if(!images?.length)throw unavailable()
  return {data:{data:images,usage:undefined},providerRequestId:prior.provider_request_id}
 }
 const ep=await _client.endpoint()
 if(prior.task&&!prior.links&&ep){
  const row=await env.DB.prepare('SELECT task_id,options FROM community_image_tasks WHERE run_id=? AND task_id=?').bind(prior.id,prior.task).first<{task_id:string;options:string}>()
  if(!row)throw unavailable()
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout)
  try{
   const output=await resolveImage(ep,JSON.parse(row.options),null,controller.signal,secrets,undefined,row.task_id)
   await rememberImage(env,user,prior.id,{data:output})
   await _client.recordUsage?.(output.usage,row.task_id)
   return {data:await normalizeImageResult(output,send,beforeDownload,timeout,ep.media),providerRequestId:row.task_id}
  }finally{clearTimeout(timer)}
 }
 if(!prior.links)throw unavailable()
 const sealed=JSON.parse(prior.links)
 const urls:string[]=JSON.parse(await decryptCredential(env,user,{...sealed,id:prior.id,key_version:sealed.keyVersion,provider:'image-download'}))
 if(!urls.length||containsAnySecret(urls,secrets))throw unavailable()
 const data=await normalizeImageResult({data:urls.map(url=>({url}))},send,beforeDownload,timeout,ep?.media)
 return {data,providerRequestId:prior.provider_request_id}
}
