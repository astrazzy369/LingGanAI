import type {Env} from '../../src/worker/env'
import {previewBytes} from '../downloads/preview'
import {imageDimensions} from '../providers/image-dimensions'
import {jpegKey,previewKey} from './preview'

type Source={object_key:string;file_size:number;content_type:string;checksum_sha256:string|null}
type Work={object_key:string;kind:'asset'|'template';attempts:number}
const assets=`SELECT a.object_key,a.file_size,a.content_type,a.checksum_sha256 FROM assets a
 JOIN asset_groups g ON a.asset_group_id=g.id AND g.user_id=a.user_id
 WHERE a.object_key='users/'||a.user_id||'/'||a.asset_group_id||'/'||a.id
 AND a.status='active' AND g.status='active' AND min(a.expires_at,g.expires_at)>?
 AND a.file_size BETWEEN 48000 AND 16777216 AND a.content_type IN ('image/jpeg','image/webp','image/png')`
const templates=`SELECT m.object_key,json_extract(j.value,'$.size') file_size,json_extract(j.value,'$.contentType') content_type,NULL checksum_sha256
 FROM inspiration_template_media m JOIN inspiration_templates t ON t.id=m.template_id
 JOIN json_each(t.media_json) j ON json_extract(j.value,'$.key')=m.object_key
 WHERE m.status='active' AND t.status='published'
 AND substr(m.object_key,1,length(t.id)+23)='inspiration-templates/'||t.id||'/'
 AND json_extract(j.value,'$.size') BETWEEN 48000 AND 16777216
 AND json_extract(j.value,'$.contentType') IN ('image/jpeg','image/png','image/webp')`

export async function enqueueDisplay(env:Env,kind:Work['kind'],id:string){
 if(!env.MEDIA_PROCESSOR&&!env.MEDIA_PROCESSOR_TOKEN)return
 const now=Date.now()
 try{
  const select=kind==='asset'?assets+' AND a.id=?':templates+' AND t.id=?'
  const inserted=await env.DB.prepare(`INSERT OR IGNORE INTO display_previews(object_key,kind,due,created_at,updated_at,original_bytes)
   SELECT object_key,?,?,?,?,file_size FROM (${select})`).bind(kind,now,now,now,...kind==='asset'?[now,id]:[id]).run()
  if(inserted.meta.changes)env.wakeDisplays?.()
 }catch{console.warn('PREVIEW_ENQUEUE_UNAVAILABLE')}
}
function lookup(env:Env,job:Work){
 return (job.kind==='asset'?env.DB.prepare(assets+' AND a.object_key=?').bind(Date.now(),job.object_key)
  :env.DB.prepare(templates+' AND m.object_key=?').bind(job.object_key)).first<Source>()
}
async function render(env:Env,job:Work){
 const key=job.object_key,source=await lookup(env,job)
 if(!source)return 0
 const existing=await env.MEDIA.head(previewKey(key))??await env.MEDIA.head(jpegKey(key))
 if(existing)return existing.size
 const before=await env.MEDIA.head(key)
 if(!before||before.size!==source.file_size)return 0
 const bytes=await previewBytes(env,source,false,0,Date.now()+30000)
 const dims=imageDimensions(bytes,'image/jpeg')
 if(!dims||dims.width>480||dims.height>480||bytes.length>=source.file_size)return 0
 if(!await lookup(env,job)||(await env.MEDIA.head(key))?.etag!==before.etag)return 0
 const written=await env.MEDIA.put(jpegKey(key),new Uint8Array(bytes),{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'image/jpeg',cacheControl:'private, no-store'}})
 if(!written)return 0
 if(!await lookup(env,job)||!(await env.MEDIA.head(key))){
  await env.MEDIA.delete(jpegKey(key))
  return 0
 }
 return bytes.length
}
// D1 serializes the claim. A crashed worker's lease expires without replaying any generation.
export async function drainDisplays(env:Env,limit=10){
 if(!env.MEDIA_PROCESSOR&&!env.MEDIA_PROCESSOR_TOKEN)return
 const start=Date.now()
 for(let i=0;i<limit&&Date.now()-start<18000;i++){
  const now=Date.now()
  const job=await env.DB.prepare(`UPDATE display_previews SET state='running',due=?,updated_at=?,attempts=attempts+1
   WHERE object_key=(SELECT object_key FROM display_previews WHERE state IN ('waiting','running') AND due<=? ORDER BY due LIMIT 1)
   AND NOT EXISTS(SELECT 1 FROM display_previews WHERE state='running' AND due>?)
   RETURNING object_key,kind,attempts`).bind(now+90000,now,now,now).first<Work>()
  if(!job)return
  let size=0,state='failed'
  try{
   if(job.attempts<=3){size=await render(env,job);state=size?'ready':'skipped'}
  }catch{state=job.attempts<3?'waiting':'failed'}
  const end=Date.now()
  await env.DB.prepare("UPDATE display_previews SET state=?,updated_at=?,due=?,display_bytes=? WHERE object_key=? AND state='running' AND attempts=?")
   .bind(state,end,end+job.attempts*60000,size,job.object_key,job.attempts).run()
 }
}
