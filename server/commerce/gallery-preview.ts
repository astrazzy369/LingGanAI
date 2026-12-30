import type {Env} from '../../src/worker/env'
import {mediaProcessorEndpoint, releaseMedia} from '../media/client'
import {digest,seal,variants,type Ticket,type Rendition} from '../../shared/gallery-preview'

const prefix='gallery-preview/v1/'
const max=24*1024*1024
type Job={file:string;due:number;attempts:number;variants:string}
async function render(env:Env,file:string,kind:Rendition,body:ArrayBuffer){
 const invocation=crypto.randomUUID()
 try{
  const headers=new Headers({'X-Gallery-Kind':kind,'X-Gallery-Format':file.split('.')[1],
   'X-Media-Invocation':invocation,'Content-Type':'application/octet-stream'})
  if(env.MEDIA_PROCESSOR_TOKEN)headers.set('Authorization','Bearer '+env.MEDIA_PROCESSOR_TOKEN)
  const req=new Request(mediaProcessorEndpoint(env)+'/process/gallery',{method:'POST',body,headers,redirect:'error',signal:AbortSignal.timeout(175000)})
  const r=env.MEDIA_PROCESSOR?await env.MEDIA_PROCESSOR.fetch(req):await fetch(req)
  if(!r.ok){
   await r.body?.cancel()
   throw Error(r.status===503?'busy':r.status===422?'format':'service')
  }
  const data=await r.arrayBuffer()
  if(data.byteLength<32||data.byteLength>max)throw Error('format')
  return data
 }finally{await releaseMedia(env,invocation)}
}
const errors:Record<string,string>={busy:'媒体服务繁忙',source:'原文件缺失或完整性异常',format:'无法转码，请检查格式、时长和文件完整性',service:'媒体服务不可用',store:'预览文件写入失败'}
export async function processGallery(env:Env,file?:string){
 const now=Date.now(),due=now+450000
 // One durable lease across web workers and scheduler. A restart makes the lease reclaimable.
 const job=await env.DB.prepare(`UPDATE gallery_previews SET state='running',due=?,attempts=attempts+1,updated=?
 WHERE file=(SELECT file FROM gallery_previews WHERE state IN ('pending','running') AND due<=? AND (?='' OR file=?)
 ORDER BY due LIMIT 1) AND NOT EXISTS(SELECT 1 FROM gallery_previews WHERE state='running' AND due>?)
 RETURNING file,attempts,due,variants`).bind(due,now,now,file||'',file||'',now).first<Job>()
 if(!job)return false
 let reason='service'
 try{
  const src=await env.MEDIA.get('gallery/'+job.file)
  if(!src||src.size>64*1024*1024)throw Error('source')
  const bytes=await src.arrayBuffer()
  if(await digest(bytes)!==job.file.slice(0,64))throw Error('source')
  const ready:Partial<Record<Rendition,Ticket>>=JSON.parse(job.variants)
  for(const kind of variants(job.file)){
   if(ready[kind]&&await env.MEDIA.head(prefix+ready[kind]!.id))continue
   reason='service'
   const result=await render(env,job.file,kind,bytes)
   reason='store'
   const {ticket,encrypted}=await seal(result)
   if(!await env.MEDIA.put(prefix+ticket.id,encrypted))throw Error('store')
   ready[kind]=ticket
   const saved=await env.DB.prepare("UPDATE gallery_previews SET variants=?,updated=? WHERE file=? AND state='running' AND due=?")
    .bind(JSON.stringify(ready),Date.now(),job.file,due).run()
   if(!saved.meta.changes)return false
  }
  await env.DB.prepare("UPDATE gallery_previews SET state='ready',error='',updated=?,due=0 WHERE file=? AND state='running' AND due=?").bind(Date.now(),job.file,due).run()
 }catch(e){
  if(e instanceof Error&&Object.hasOwn(errors,e.message))reason=e.message
  const retry=job.attempts<3||reason==='busy'
  await env.DB.prepare("UPDATE gallery_previews SET state=?,error=?,due=?,updated=? WHERE file=? AND state='running' AND due=?")
   .bind(retry?'pending':'failed',errors[reason],Date.now()+60000,Date.now(),job.file,due).run()
 }
 return true
}
export async function previewObject(req:Request,env:Env){
 const url=new URL(req.url),match=/^\/assets\/gallery-v1\/([a-f0-9]{64})\.bin$/.exec(url.pathname)
 if(!match||url.search||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404})
 const key=prefix+match[1]
 const o=req.method==='HEAD'?await env.MEDIA.head(key):await env.MEDIA.get(key)
 if(!o)return new Response(null,{status:404})
 return new Response('body' in o?o.body as ReadableStream:null,{headers:{
  'Content-Type':'application/octet-stream','Content-Length':String(o.size),'X-Content-Type-Options':'nosniff',
  'Cache-Control':'public,max-age=2592000,s-maxage=15552000,immutable','Cross-Origin-Resource-Policy':'same-origin'
 }})
}
