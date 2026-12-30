import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {generationClient} from '../providers/channels'
import {normalizeImageResult} from '../providers/image-result'
import {resolveImage} from '../providers/custom-images'
import {ProviderRepository} from '../providers/repository'
import {runSecretReader,containsAnySecret} from '../providers/secrets'
import {providerUsage} from '../providers/openai'
import {releaseDue} from '../points/holds'
import {storage,unbase} from './runtime/storage.mjs'
import {VideoPending,videoWindow} from './runtime/video-collect.mjs'

const unavailable=()=>new AuthError(409,'CANVAS_IMAGE_REVIEW','原图片请求待核对，请检查原模型和接口，未重新提交')
const pending=()=>new VideoPending('正在取回已提交的图片，未重新生成')

// Only the server-held task and original credential version can authorize readback.
// A status check is never allowed to fall through to a second generation request.
export async function recoverCanvasImage(env:Env,user:string,operation:string){
 if(env.COMMUNITY_OFFLINE!=='0')throw unavailable()
 const db=env.DB,now=Date.now()
 const p=await db.prepare(`SELECT p.id,p.updated_at,p.credential_version,p.status,t.task_id,t.options
  FROM provider_runs p JOIN community_image_tasks t ON t.run_id=p.id
  JOIN provider_models m ON m.user_id=p.user_id AND m.credential_version=p.credential_version AND m.model_id=p.model_id AND m.available=1
  WHERE p.user_id=? AND p.idempotency_key=? AND p.input_fingerprint=? AND p.feature='commerce'
  AND p.capability IN ('image_generation','image_edit') AND p.status IN ('submitted','unknown_provider_state','succeeded')
  AND coalesce(p.error_code,'') NOT IN ('UNSAFE_PROVIDER_RESPONSE','IMAGE_PROVIDER_FAILED') AND p.created_at>?
  AND json_extract(m.capabilities_json,'$.enabled') IS NOT 0`)
  .bind(user,'commerce:'+operation,operation,now-videoWindow)
  .first<{id:string;updated_at:number;credential_version:number;status:string;task_id:string;options:string}>()
 if(!p)throw unavailable()
 const repo=new ProviderRepository(env,user)
 const key=await repo.secret(await repo.credential(p.credential_version))
 const secrets=await runSecretReader(env,user)([key])
 const timeout=15000
 const read:typeof fetch=(input,init)=>{
  if((init?.method??'GET').toUpperCase()!=='GET')throw unavailable()
  return fetch(input,init)
 }
 const api=generationClient('openai',env,user,p.id,key,read,secrets,async()=>{throw unavailable()},timeout,timeout)
 const claimed=await db.prepare(`UPDATE provider_runs SET status='submitted',updated_at=?,deadline_at=?,completed_at=NULL
   WHERE id=? AND user_id=? AND updated_at=? AND status=?`).bind(now,now+60000,p.id,user,p.updated_at,p.status).run()
 if(!claimed.meta.changes)throw pending()
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout)
 try{
  const endpoint=await api.endpoint()
  if(!endpoint)throw unavailable()
  const raw=await resolveImage(endpoint,JSON.parse(p.options),null,controller.signal,secrets,undefined,p.task_id)
  await api.recordUsage?.(raw.usage,p.task_id)
  const result=await normalizeImageResult(raw,read,async()=>{},timeout,endpoint.media)
  const content=result.data?.[0]?.b64_json
  if(!content||containsAnySecret(content,secrets))throw unavailable()
  const usage=providerUsage(raw.usage),end=Date.now()
  await storage(env,user).put(operation+'.result',unbase(content))
  await db.prepare(`UPDATE provider_runs SET status='succeeded',provider_request_id=?,output_count=1,input_tokens=?,output_tokens=?,total_tokens=?,
   error_code=NULL,completed_at=?,updated_at=? WHERE id=? AND user_id=? AND status='submitted'`)
   .bind(p.task_id,usage.inputTokens,usage.outputTokens,usage.totalTokens,end,end,p.id,user).run()
  await releaseDue(env,p.id).catch(()=>{})
  return {providerRequestId:p.task_id,usage}
 }catch(e){
  const code=e instanceof AuthError?e.code:'CANVAS_IMAGE_PENDING'
  const failed=code==='IMAGE_PROVIDER_FAILED'
  await db.prepare("UPDATE provider_runs SET status=?,error_code=?,updated_at=? WHERE id=? AND user_id=? AND status='submitted' AND updated_at=?")
   .bind(failed?'failed':'unknown_provider_state',code,Date.now(),p.id,user,now).run()
  if(failed)await releaseDue(env,p.id).catch(()=>{})
  if(failed||code==='UNSAFE_PROVIDER_RESPONSE'||e instanceof AuthError&&e.status<500)throw unavailable()
  throw pending()
 }finally{clearTimeout(timer)}
}
