import type {Env} from '../../src/worker/env'
import type {MessageBatch} from '@cloudflare/workers-types'
import {pruneStaged} from './live-source'
import {VideoService} from './service'
import {MediaService} from '../media/service'
import {captureVideoJobNotifications} from '../notifications/service'
export async function processVideoMessage(env:Env,id:string){
 try{
  if(id.startsWith('media-'))await new MediaService(env).process(id)
  else if(id.startsWith('motion-'))await new MediaService(env,'','','android').process(id)
  else{
   const service=new VideoService(env)
   await service.process(id)
   await service.advanceBatch(id)
  }
 }finally{await captureVideoJobNotifications(env,id).catch(()=>{})}
}
export async function consumeVideos(batch:MessageBatch<{jobId:string}>,env:Env){
 for(const message of batch.messages){
  if(!message.body||typeof message.body.jobId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(message.body.jobId)){message.ack();continue}
  try{await processVideoMessage(env,message.body.jobId);message.ack()}catch{message.retry({delaySeconds:30})}
 }
}
export async function recoverVideos(env:Env){
 await pruneStaged(env).catch(()=>{})
 if(!env.VIDEO_QUEUE)return
 const service=new VideoService(env);await service.expire();const now=Date.now(),rows=await env.DB.prepare("SELECT id FROM video_jobs WHERE NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=COALESCE(video_jobs.batch_id,video_jobs.id) AND j.state='queued') AND error_code IS NOT 'VIDEO_BATCH_PAUSED' AND (status='queued' OR (status IN ('polling','saving') AND lease_until<=? AND next_poll_at<=?)) AND deadline_at>? AND (dispatched_at IS NULL OR dispatched_at<?) ORDER BY created_at LIMIT 20").bind(now,now,now,now-30000).all<{id:string}>()
 for(const row of rows.results)await service.enqueue(row.id)
 const tombstones=await env.DB.prepare("SELECT id FROM video_jobs WHERE output_asset_id IS NOT NULL AND status NOT IN ('queued','submitting','polling','saving','succeeded') AND next_poll_at<=? ORDER BY next_poll_at,id LIMIT 20").bind(now).all<{id:string}>()
 for(const row of tombstones.results)await service.process(row.id)
}
