import type {Env} from '../../src/worker/env'
import {openDelivery,sealDelivery} from '../providers/crypto'
import {imageCandidates} from '../providers/image-result'

export const grace=15*60000
const object=(id:string)=>'delivery-private/v1/'+id
type Source='stream'|'links'|'task'|'inline'

// Only normalized artifact fields are retained. A rolling snapshot bounds space even on long SSE streams.
export function linkDeadline(urls:string[],now=Date.now()){
 let deadline=now+86400000
 for(const raw of urls){
  try{
   const q=new URL(raw).searchParams
   const unix=q.get('Expires')??q.get('expires')
   if(unix&&/^\d{10}$/.test(unix))deadline=Math.min(deadline,Number(unix)*1000)
   const stamp=q.get('X-Amz-Date')??q.get('X-Goog-Date'),duration=q.get('X-Amz-Expires')??q.get('X-Goog-Expires')
   const parts=stamp?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/)
   if(parts&&duration&&/^\d{1,7}$/.test(duration)){
    const [,y,m,d,h,i,s]=parts.map(Number)
    deadline=Math.min(deadline,Date.UTC(y,m-1,d,h,i,s)+Number(duration)*1000)
   }
  }catch{/* Malformed URLs cannot pass the separate downloader. */}
 }
 return deadline
}
export async function watchDelivery(env:Env,id:string,source:Source,expires=Date.now()+86400000){
 const now=Date.now()
 await env.DB.prepare(`INSERT OR IGNORE INTO delivery_recovery(run_id,source,state,next_at,expires_at,updated_at)
  SELECT id,?,'watch',deadline_at,?,? FROM provider_runs WHERE id=? AND status='submitted'`)
  .bind(source,expires,now,id).run()
}
export function streamSaver(env:Env,user:string,id:string){
 let ready=false
 return async(text:string,stopped:boolean)=>{
  if(!ready){await watchDelivery(env,id,'stream');ready=true}
  await store(env,user,id,JSON.stringify({text,stopped}),'stream')
 }
}
async function store(env:Env,user:string,id:string,body:string,source:Source){
 const encrypted=await sealDelivery(env,user,id,source,body)
 await env.MEDIA.put(object(id),encrypted)
}
export async function checkpointInline(env:Env,user:string,id:string,data:unknown){
 const images=imageCandidates(data).filter(([,m])=>m.inline).map(([b64_json])=>({b64_json}))
 if(!images.length||images.reduce((n,i)=>n+i.b64_json.length,0)>32*1024*1024)return false
 await watchDelivery(env,id,'inline')
 await store(env,user,id,JSON.stringify(images),'inline')
 return true
}
export async function stoppedText(env:Env,user:string,id:string){
 const blob=await env.MEDIA.get(object(id))
 if(!blob)return
 const value=JSON.parse(await openDelivery(env,user,id,'stream',await new Response(blob.body as any).arrayBuffer()))
 if(value.stopped===true&&typeof value.text==='string'&&new TextEncoder().encode(value.text).length<=90000&&
  !/data:image\/[^,]+;base64,/i.test(value.text.replace(/\s/g,'')))return value.text as string
}
export async function readInline(env:Env,user:string,id:string){
 const row=await env.DB.prepare("SELECT 1 FROM delivery_recovery WHERE run_id=? AND source='inline' AND cleaned=0 AND expires_at>?").bind(id,Date.now()).first()
 if(!row)return
 const blob=await env.MEDIA.get(object(id))
 if(!blob)return
 return JSON.parse(await openDelivery(env,user,id,'inline',await new Response(blob.body as any).arrayBuffer()))
}
export async function cleanDelivery(env:Env,id:string){
 const row=await env.DB.prepare("SELECT source FROM delivery_recovery WHERE run_id=? AND cleaned=0 AND (state='done' OR expires_at<=?)").bind(id,Date.now()).first<{source:string}>()
 if(row)await removeDeliveryCopy(env,id,row.source)
}
async function removeDeliveryCopy(env:Env,id:string,source:string){
 if(['inline','stream'].includes(source))await env.MEDIA.delete(object(id))
 await env.DB.batch([
  env.DB.prepare("UPDATE image_run_trace SET metadata=json_remove(metadata,'$.links','$.inline') WHERE run_id=?").bind(id),
  env.DB.prepare("UPDATE delivery_recovery SET cleaned=1,state=CASE WHEN state='done' THEN state ELSE 'expired' END WHERE run_id=?").bind(id)
 ])
}
export async function wakeDelivery(env:Env,id:string,seconds:number){
 await env.VIDEO_QUEUE?.send({jobId:'delivery-'+id},{delaySeconds:Math.max(1,Math.ceil(seconds))}).catch(()=>{})
}
export async function afterDelivery(env:Env,id:string){
 const now=Date.now()
 const job=await env.DB.prepare(`UPDATE delivery_recovery SET
 state=CASE WHEN p.status='succeeded' THEN 'done'
  WHEN source!='stream' AND p.status IN ('failed','unknown_provider_state') AND coalesce(p.error_code,'') IN
  ('IMAGE_DOWNLOAD_FAILED','OUTPUT_PERSISTENCE_FAILED','IMAGE_RECOVERY_PENDING','PROVIDER_TIMEOUT','PROVIDER_NETWORK_ERROR','PROVIDER_UNAVAILABLE','IMAGE_BYTES_REQUIRED','UNKNOWN_PROVIDER_STATE')
   AND EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=p.creation_batch_id AND j.user_id=p.user_id AND j.kind IN ('images','full-note') AND j.stop_requested=0)
   THEN 'waiting' ELSE 'manual' END,
 next_at=min(?,max(?,expires_at-30000)),updated_at=?,reason=p.error_code FROM provider_runs p
 WHERE p.id=run_id AND run_id=? AND state='watch' AND p.status!='submitted' RETURNING state,next_at,source,cleaned`)
 .bind(now+10000,now+1000,now,id).first<{state:string;next_at:number;source:string;cleaned:number}>()
 if(job?.state==='waiting')await wakeDelivery(env,id,(job.next_at-now)/1000)
 if(job?.state==='done'&&!job.cleaned)await removeDeliveryCopy(env,id,job.source)
}
