import type {Env} from '../../src/worker/env'
import {discardStagedVideo} from './video-provider'
import {storage} from './runtime/storage.mjs'
import {collect,VideoPending,videoWindow} from './runtime/video-collect.mjs'

type Reader=(env:Env,user:string,action:'status'|'download',run:string)=>Promise<Response>

// Poll only a previously accepted operation owned by this exact board edit.
// No session is impersonated. There is no send/quote path in this worker.
export async function recoverBoardVideos(env:Env,read:Reader){
 const now=Date.now(),db=env.DB
 const rows=await db.prepare(`SELECT p.id,p.user_id owner,p.updated_at,e.key,e.created FROM provider_runs p
  JOIN commerce_edits e ON e.owner=p.user_id AND e.key=p.input_fingerprint
  WHERE p.feature='commerce' AND p.capability='video' AND p.idempotency_key='commerce:'||e.key
  AND p.status IN ('submitted','unknown_provider_state','succeeded','failed') AND length(p.billing_request)>0
  AND e.status IN ('pending','unknown') AND (e.request IS NULL OR e.request=p.id)
  AND p.created_at>? AND p.updated_at<? AND EXISTS(SELECT 1 FROM commerce_outputs a WHERE a.job=e.key)
  AND NOT EXISTS(SELECT 1 FROM studio_jobs j JOIN commerce_outputs a ON a.job=e.key
   WHERE j.user_id=e.owner AND j.kind='commerce' AND j.state='running'
   AND coalesce(json_extract(j.dispatch_ref,'$.pipeline'),json_extract(j.dispatch_ref,'$.board'))=a.board)
  ORDER BY p.updated_at LIMIT 3`).bind(now-videoWindow,now-60000).all<{id:string;owner:string;key:string;created:number;updated_at:number}>()
 for(const {id,owner,key,created,updated_at} of rows.results){
  const claimed=await db.prepare('UPDATE provider_runs SET updated_at=? WHERE id=? AND user_id=? AND updated_at=?').bind(now,id,owner,updated_at).run()
  if(!claimed.meta.changes)continue
  const files=storage(env,owner),file=key+'.mp4'
  const mark=(state:string)=>db.prepare("UPDATE commerce_edits SET status=?,request=? WHERE key=? AND owner=? AND status IN ('pending','unknown') AND (request IS NULL OR request=?)").bind(state,id,key,owner,id).run()
  try{
   await mark('unknown')
   await collect({
    status:async()=> (await read(env,owner,'status',id)).json(),
    download:async()=>new Uint8Array(await (await read(env,owner,'download',id)).arrayBuffer())
   },id,files,file,()=>mark('failed'),created)
   await db.batch([
    db.prepare('INSERT OR IGNORE INTO commerce_assets VALUES(?,?)').bind(file,owner),
    db.prepare("UPDATE commerce_edits SET status='complete',file=? WHERE owner=? AND key=? AND request=? AND status IN ('pending','unknown')").bind(file,owner,key,id)
   ])
   await discardStagedVideo(env,owner,id)
  }catch(e){
   if(!(e instanceof VideoPending))console.warn('CANVAS_VIDEO_RECHECK',id)
  }
 }
}
