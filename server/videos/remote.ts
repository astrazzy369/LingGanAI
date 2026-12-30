import type {Env} from '../../src/worker/env'
import type {VideoRow} from './service'
import {videoTiming} from '../providers/timeouts'
import {safetyReservation,safetyDay,defaultDailyModelLimit} from '../points/daily-safety'
import {requireUserModule} from '../auth/http'
import {requireLiveProcessor} from '../media/client'
import {AuthError} from '../auth/errors'
import {acquire} from '../providers/concurrency'
import {ProviderRepository} from '../providers/repository'
import {encryptCredential,decryptCredential} from '../providers/crypto'
import {sourceRatio} from '../../src/shared/live-settings'
import {loadProviderSecrets} from '../providers/secrets'
import {videoContainsSecret} from './client'
import {cnyMicros} from './receipt'
import {stageSource} from './live-source'
import {planQueuedLive} from './live-pipeline'
import {original,videoMapping} from './admission'
import {submit,status,download,type VideoResponse} from './adapter'

function reference(file:{type:string;bytes:Uint8Array}){
 let text=''
 for(let p=0;p<file.bytes.length;p+=32768)text+=String.fromCharCode(...file.bytes.subarray(p,p+32768))
 return 'data:'+file.type+';base64,'+btoa(text)
}

// The final pre-send transaction is the boundary between restartable local
// preparation and an ambiguous transport. Each job has exactly one reservation.
async function reserve(env:Env,row:VideoRow,claim:string){
 const now=Date.now(),db=env.DB,user=row.user_id
 const safety=safetyReservation(env,user,row.id,{model_calls:1},now,{
  sql:"EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND status='queued' AND lease_token=? AND deadline_at>?) AND COALESCE((SELECT SUM(amount) FROM daily_safety_usage WHERE day=? AND subject=? AND metric='model_calls'),0)<COALESCE((SELECT daily_limit FROM community_model_limits WHERE user_id=?),?)",
  args:[row.id,claim,now,safetyDay(now),user,user,defaultDailyModelLimit]
 })
 const [,saved]=await db.batch([
  safety,
  db.prepare("UPDATE video_jobs SET status='submitting',updated_at=? WHERE id=? AND status='queued' AND lease_token=? AND changes()=1").bind(now,row.id,claim),
  db.prepare("UPDATE provider_runs SET prompt_snapshot_json=?,updated_at=? WHERE id=? AND status='submitted' AND changes()=1").bind(row.prompt_snapshot_json,now,row.id)
 ])
 if(!saved.meta.changes)throw new AuthError(429,'DAILY_SAFETY_LIMIT','未能预约本次调用，已停止提交')
}

async function record(env:Env,row:VideoRow,claim:string,result:VideoResponse,initial:boolean){
 const {options,timing}=JSON.parse(row.input_json)
 const {videoRunMs}=videoTiming(timing),now=Date.now(),pending=result.state==='pending'
 const amount=cnyMicros(result.usage)
 const link=result.url?await encryptCredential(env,row.user_id,row.id,result.url,'live-download'):null
 const [saved]=await env.DB.batch([
  env.DB.prepare("UPDATE video_jobs SET status='polling',provider_id=?,provider_state=?,provider_request_id=?,progress=?,error_code=NULL,updated_at=?,deadline_at=CASE WHEN ? THEN ? ELSE deadline_at END,lease_until=CASE WHEN ? THEN 0 ELSE lease_until END,lease_token=CASE WHEN ? THEN NULL ELSE lease_token END,next_poll_at=?,usage_json=json_set(usage_json,'$.sealedDownload',json(?)) WHERE id=? AND lease_token=? AND status IN ('submitting','polling','saving')")
   .bind(result.id,result.state,result.id,result.progress??(pending?0:99),now,Number(initial),now+videoRunMs,Number(pending),Number(pending),pending?now+(options.pollSeconds??8)*1000:0,JSON.stringify(link),row.id,claim),
  env.DB.prepare("UPDATE provider_runs SET provider_request_id=?,deadline_at=(SELECT deadline_at FROM video_jobs WHERE id=?),charge_cny_micros=COALESCE(charge_cny_micros,?),charge_basis=CASE WHEN ? IS NOT NULL THEN 'receipt' ELSE charge_basis END,billing_request=CASE WHEN ? IS NOT NULL THEN ? ELSE billing_request END,updated_at=? WHERE id=? AND status='submitted' AND changes()=1")
   .bind(result.id,row.id,amount,amount,amount,result.id,now,row.id)
 ])
 return !!saved.meta.changes
}

export async function beginVideo(env:Env,row:VideoRow,claim:string,valid:()=>Promise<boolean>){
 const {options,timing,width,height,seconds,size}=JSON.parse(row.input_json)
 const {requestMs,videoRunMs}=videoTiming(timing)
 const {user_id:user,credential_version:version,model_id:model}=row
 await requireUserModule(env,user,'live')
 const repo=new ProviderRepository(env,user,row.session_id)
 const mapping=await videoMapping(repo,model,version,row.mapping_version)
 if(JSON.stringify(options)!==JSON.stringify(mapping.options))throw new AuthError(409,'VIDEO_MODEL_UNAVAILABLE','视频模型配置已变化，请核对')
 if(row.kind==='live')await requireLiveProcessor(env)
 const {live}=JSON.parse(row.prompt_snapshot_json)
 if(!live)throw new AuthError(409,'VIDEO_INPUT_CHANGED','缺少原视频任务设置')
 if(!await planQueuedLive(env,row,live))return false
 const {submittedPrompt:prompt}=JSON.parse(row.prompt_snapshot_json)
 if(!prompt?.trim())throw new AuthError(409,'PROMPT_NOT_FOUND','未找到有效视频指令')
 const file=await original(env,user,row.source_asset_id)
 if(videoContainsSecret(file.bytes,await loadProviderSecrets(env,user)))throw new AuthError(400,'VIDEO_INPUT_INVALID','请检查参考素材')
 const image=reference(file)
 await acquire(env,'openai','video',user,row.id,videoRunMs,undefined,model,version)
 const result=await submit(env,user,version,model,options,{prompt,images:[image],seconds,resolution:Math.min(width,height),size,ratio:sourceRatio(size),operation:row.id},AbortSignal.timeout(requestMs),async()=>{
  if(!await valid())throw new AuthError(409,'VIDEO_INPUT_CHANGED','视频任务已失效')
  await reserve(env,row,claim)
 })
 // Save the accepted ID before fetching remote content. For a synchronous
 // response with no ID the staging object is itself the recovery evidence.
 if(result.bytes)await stageSource(env,row,result.bytes)
 if(!await record(env,row,claim,result,true))return true
 if(result.state==='completed')await env.DB.prepare("UPDATE video_jobs SET lease_until=0,lease_token=NULL WHERE id=? AND lease_token=?").bind(row.id,claim).run()
 if(result.state==='failed')throw new AuthError(400,'VIDEO_REQUEST_REJECTED','视频接口拒绝任务')
 return true
}

export async function retrieveVideo(env:Env,row:VideoRow,claim:string){
 const {options,timing}=JSON.parse(row.input_json)
 if(!options)throw new AuthError(409,'VIDEO_PROVIDER_UNAVAILABLE','此历史视频没有保存可查询的接口')
 const {user_id:user,credential_version:version,model_id:model}=row
 const sealed=JSON.parse(row.usage_json).sealedDownload
 const url=sealed?await decryptCredential(env,user,{provider:'live-download',id:row.id,ciphertext:sealed.ciphertext,iv:sealed.iv,key_version:sealed.keyVersion}):undefined
 const completed=['completed','succeeded'].includes(row.provider_state??'')
 const result:VideoResponse=completed?{id:row.provider_id!,state:'completed',url}:await status(env,user,version,model,options,row.provider_id!,AbortSignal.timeout(Math.min(60000,timing.video*1000)))
 if(!completed&&(!await record(env,row,claim,result,false)||result.state==='pending'))return
 if(result.state==='failed')throw new AuthError(400,'VIDEO_REQUEST_REJECTED','视频任务失败')
 let bytes:Uint8Array
 try{
  bytes=result.bytes??await download(env,user,version,model,options,result,AbortSignal.timeout(timing.videoFetch*1000))
 }catch(error){
  // Signed URLs can expire while offline. After a second failed read, ask
  // for a fresh result using only the accepted task ID on the next poll.
  if(completed&&result.url&&!result.id.startsWith('sync-')&&row.error_code==='VIDEO_CONTENT_UNAVAILABLE'){
   await env.DB.prepare("UPDATE video_jobs SET provider_state='pending',usage_json=json_remove(usage_json,'$.sealedDownload') WHERE id=? AND lease_token=? AND status='polling'").bind(row.id,claim).run()
  }
  throw error
 }
 await stageSource(env,row,bytes)
 return bytes
}
