import type {Env} from '../src/worker/env'
import {drainDisplays} from '../server/assets/auto-preview'
import {VideoService} from '../server/videos/service'
import {engineKey,reclaimLocalJobs} from '../server/jobs/local-runtime'
import {sweepPhotoJobs} from '../server/jobs/photo-reconcile'
import {first} from '../server/jobs/queue'
import {processJob} from '../server/jobs/runner'
import {processVideoMessage} from '../server/videos/queue'
import {recoverCommerce} from '../server/commerce/billing'
import {sweepDeliveries} from '../server/recovery/worker'

// Bundled independently of Wrangler. Only the owning supervisor can tick it.
// Direct dispatch keeps the request alive until all model I/O and writes finish.
export default {
 async fetch(request:Request,env:Env&{EXECUTOR_SECRET:string},ctx:{waitUntil(job:Promise<unknown>):void}){
  if(env.APP_ENV!=='local'||!env.localExecutorId||!env.EXECUTOR_SECRET||
     request.method!=='POST'||request.headers.get('authorization')!==env.EXECUTOR_SECRET)
   return new Response(null,{status:404})
  let rendering=false
  env={...env,wakeDisplays(){
   if(rendering)return
   rendering=true
   ctx.waitUntil(drainDisplays(env).catch(()=>{}).finally(()=>{rendering=false}))
  }}
  const op=new URL(request.url).pathname.slice(1),db=env.DB,now=Date.now()
  if(op==='start'){
   await reclaimLocalJobs(env)
  }else if(op==='heartbeat'){
   await db.prepare(`INSERT INTO system_settings(key,value_json,created_at,updated_at) VALUES(?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
    .bind(engineKey,JSON.stringify({owner:env.localExecutorId}),now,now).run()
  }else if(op==='scan'){
   const [jobs,videos,due]=await db.batch<{id:string}>([
    db.prepare(`SELECT id FROM studio_jobs j WHERE state IN ('queued','running') AND kind NOT IN ('live','capture')
      AND claim IS NULL AND lease_until<=? AND ${first}
      AND (kind!='commerce' OR stop_requested=1 OR json_extract(dispatch_ref,'$.pollOnly') IS NOT 1 OR updated_at<=?)
      ORDER BY seq LIMIT 32`).bind(now,now-15000),
    db.prepare(`SELECT id FROM video_jobs v WHERE
      ((status='queued' AND dispatched_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM studio_jobs j
        WHERE j.result_id=coalesce(v.batch_id,v.id) AND (j.state!='running' OR j.stop_requested=1)))
       OR (status IN ('polling','saving') AND next_poll_at<=? AND lease_until<=?))
      ORDER BY created_at LIMIT 16`).bind(now,now),
    db.prepare(`SELECT 1 FROM delivery_recovery d WHERE (state IN ('waiting','reading') AND next_at<=?)
      OR (state='watch' AND EXISTS(SELECT 1 FROM provider_runs p WHERE p.id=d.run_id AND (p.status!='submitted' OR p.deadline_at<=?)))
      OR (cleaned=0 AND (state='done' OR expires_at<=?)) LIMIT 1`).bind(now,now,now)
   ])
   return Response.json([...jobs.results.map(r=>'job/'+r.id),...videos.results.map(r=>'video/'+r.id),...(due.results.length?['recover']:[])])
  }else if(op==='recover'){
   await sweepPhotoJobs(env)
   await new VideoService(env).expire()
   await sweepDeliveries(env)
   await recoverCommerce(env)
  }
  else if(/^job\/[a-f0-9-]{36}$/i.test(op))await processJob(env,op.slice(4))
  else if(/^video\/[a-f0-9-]{36}$/i.test(op))await processVideoMessage(env,op.slice(6))
  else return new Response(null,{status:404})
  return new Response(null,{status:204})
 }
}
