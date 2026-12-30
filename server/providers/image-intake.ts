import type {Env} from '../../src/worker/env'
import {sealDelivery,openDelivery} from './crypto'
import {containsAnySecret} from './secrets'
import {imageCandidates} from './image-result'
import {AuthError} from '../auth/errors'

const MiB=1048576,limit=32*MiB
const key=(id:string,i:number)=>'delivery-private/intake/'+id+'/'+i
// Track only direct objects of a root data array. Never repair a broken string,
// nested object, error envelope or a remote URL into a generated image.
class Prefix {
 depth=0;quoted=false;escaped=false;array=false;offset=0;start=-1;end=0;tail=''
 feed(chunk:string){
  const tokens=/["\\{}\[\]]/g
  if(this.escaped&&chunk.length){tokens.lastIndex=1;this.escaped=false}
  let match
  while((match=tokens.exec(chunk))){
   const c=match[0],i=match.index
   if(this.quoted){
    if(c==='\\'){tokens.lastIndex++;this.escaped=tokens.lastIndex>chunk.length}
    else if(c==='"')this.quoted=false
    continue
   }
   if(c==='"')this.quoted=true
   if(c==='['||c==='{'){
    if(c==='['&&this.depth===1)this.array=/"data"\s*:\s*$/.test(this.tail+chunk.slice(Math.max(0,i-64),i))
    if(this.depth===2&&this.array&&c==='{')this.start=this.offset+i
    this.depth++
   }
   if(c==='}'||c===']'){
    this.depth--
    if(c==='}'&&this.depth===2&&this.array&&this.start>=0)this.end=this.offset+i+1
    if(this.depth===1)this.array=false
   }
  }
  this.tail=(this.tail+chunk.slice(-64)).slice(-64)
  this.offset+=chunk.length
 }
 recover(raw:string){
  if(!this.end)return
  try{
   const data=JSON.parse(raw.slice(0,this.end)+']}')
   if(Object.keys(data).some(k=>!['created','data','model','id'].includes(k))||!Array.isArray(data.data))return
   if(data.data.every((x:any)=>typeof x?.b64_json==='string'&&Object.keys(x).every(k=>['b64_json','revised_prompt'].includes(k))))return data
  }catch{/* No complete prefix */}
 }
}
// Pure forensic replay. Never fetch URLs, publish assets or touch holds.
export async function replayIntake(env:Env,user:string,id:string,n:number){
 let text=''
 for(let i=0;i<n;i++)text+=await readPart(env,user,id,i)
 let value:any,complete=true
 try{value=JSON.parse(text)}catch{
  complete=false
  const prefix=new Prefix()
  prefix.feed(text)
  value=prefix.recover(text)
 }
 const candidates=imageCandidates(value?.results?{data:value.results}:value)
 const {imageDimensions}=await import('./image-dimensions')
 const {decodeCandidate}=await import('./generated-assets')
 const images=candidates.map(([s,m])=>{
  if(!m.inline)return {copies:m.count,type:'外部链接，未联网'}
  try{
   const image=decodeCandidate(s,[])
   return {copies:m.count,type:image.contentType,bytes:image.bytes.length,dimensions:imageDimensions(image.bytes,image.contentType)}
  }catch{return {copies:m.count,type:'无法解码'}}
 })
 return {complete,images,characters:text.length}
}
export async function purgeIntake(env:Env,id:string,n:number){
 for(let i=0;i<n;i++)await env.MEDIA.delete(key(id,i))
 await env.DB.prepare('UPDATE image_intake SET parts=0 WHERE run_id=?').bind(id).run()
}
// A secret may only become visible after base64 decoding or a credential refresh.
export async function rejectUnsafeIntake(env:Env,id:string){
 const row=await env.DB.prepare("UPDATE image_intake SET state='unsafe',info='{}',expires=0 WHERE run_id=? RETURNING parts").bind(id).first<{parts:number}>()
 if(row?.parts)await purgeIntake(env,id,row.parts)
}
export async function clearNormal(env:Env,id:string){
 const row=await env.DB.prepare("SELECT parts FROM image_intake WHERE run_id=? AND state='complete'").bind(id).first<{parts:number}>()
 if(row?.parts)await purgeIntake(env,id,row.parts)
}
export async function sweepIntake(env:Env){
 const rows=await env.DB.prepare('SELECT run_id,parts FROM image_intake WHERE parts>0 AND expires<=? ORDER BY expires LIMIT 4').bind(Date.now()).all<{run_id:string;parts:number}>()
 for(const r of rows.results)await purgeIntake(env,r.run_id,r.parts)
 await env.DB.prepare('DELETE FROM image_intake WHERE run_id IN (SELECT run_id FROM image_intake WHERE parts=0 AND started<? ORDER BY started LIMIT 200)').bind(Date.now()-30*86400000).run()
}
export async function readPart(env:Env,user:string,id:string,i:number){
 const blob=await env.MEDIA.get(key(id,i))
 if(!blob)throw new AuthError(410,'EXPIRED','响应分段已清理')
 return openDelivery(env,user,id,'raw-'+i,await new Response(blob.body as any).arrayBuffer())
}
export async function intake(env:Env,user:string,id:string,res:Response,signal:AbortSignal,request:string|null,secrets:readonly string[],retainParts=true){
 const started=Date.now(),expires=started+48*3600000
 const headers=Object.fromEntries(['content-length','content-type','content-encoding','retry-after'].map(k=>[k,res.headers.get(k)?.slice(0,160)??null]))
 const info:any={http:res.status,request,headers:containsAnySecret(headers,secrets)?{}:headers,bytes:0,limit}
 const db=env.DB
 let archive=await db.prepare("INSERT INTO image_intake(run_id,started,expires,state,info) VALUES(?,?,?,'reading',?)").bind(id,started,expires,JSON.stringify(info)).run().then(()=>true,()=>false)
 let n=0,pending='',unsafe=false,carry='',state='complete',raw=''
 const prefix=new Prefix(),decoder=new TextDecoder(),reader=res.body?.getReader()
 async function flush(){
  if(!pending)return
  const part=pending;pending=''
  if(!retainParts||!archive||unsafe)return
  try{
   const sealed=await sealDelivery(env,user,id,'raw-'+n,part)
   await db.prepare('UPDATE image_intake SET parts=?,info=? WHERE run_id=?').bind(n+1,JSON.stringify(info),id).run()
   await env.MEDIA.put(key(id,n++),sealed)
  }catch{archive=false;info.archiveFailed=true}
 }
 async function append(text:string){
  if(!text)return
  const scan=carry+text
  if(containsAnySecret(scan,secrets)||/Bearer\s+[\w.-]{8,}|"(?:api[_-]?key|authorization|access_token|password)"\s*:/i.test(scan))unsafe=true
  carry=scan.slice(-1024)
  const before=prefix.end
  prefix.feed(text)
  raw+=text
  pending+=text
  if(pending.length>=MiB||before!==prefix.end&&prefix.end===prefix.offset)await flush()
 }
 const stop=()=>{void reader?.cancel().catch(()=>{})}
 signal.addEventListener('abort',stop,{once:true})
 try{
  while(reader){
   const {done,value}=await reader.read()
   if(done)break
   const remaining=limit-info.bytes
   info.bytes+=value.length
   for(let i=0;i<Math.min(remaining,value.length);i+=65536)await append(decoder.decode(value.subarray(i,Math.min(remaining,i+65536)),{stream:true}))
   if(value.length>remaining){state='oversize';stop();break}
  }
 }catch{state='interrupted'}finally{signal.removeEventListener('abort',stop)}
 if(signal.aborted)state='interrupted'
 await append(decoder.decode())
 await flush()
 let data:any
 try{data=JSON.parse(raw)}catch{
  if(state==='complete')state='invalid'
  if(res.ok&&(state!=='invalid'||/^\s*(?:,\s*|\]\s*)?$/.test(raw.slice(prefix.end)))&&!/"(?:error|refusal|blocked|safety)"\s*:/i.test(raw))data=prefix.recover(raw)
  info.recovered=!!data
 }
 if(!res.ok)state='http_error'
 if(unsafe||containsAnySecret(data,secrets))state='unsafe'
 if(state==='complete'&&data?.error)state='business_error'
 if(state==='complete'&&(!data||typeof data!=='object'))state='invalid'
 if(state!=='unsafe'&&data&&typeof data==='object'){
  const item=data.data??data,content=item?.data?.content??item?.content
  const links=item?.status==='SUCCESS'?[item.result_urls,content?.image_urls,item.result_url,content?.image_url]
   .map(x=>(Array.isArray(x)?x:[x]).filter(v=>typeof v==='string'&&v.startsWith('https://'))).sort((a,b)=>b.length-a.length)[0]:[]
  const entries=imageCandidates(links.length?{data:links}:data.results?{data:data.results}:data)
  info.images=entries.reduce((s,[,v])=>s+v.count,0)
  info.unique=entries.length
  info.lengths=entries.map(([str])=>str.length)
  info.fields=Object.keys(data).slice(0,32).map(k=>k.slice(0,64))
  if(state==='complete'&&info.images!==1)state=info.images?'multiple':'empty'
 }
 info.elapsed=Date.now()-started
 info.saved=archive&&!unsafe&&n>0&&state!=='unsafe'
 await db.prepare('UPDATE image_intake SET state=?,info=? WHERE run_id=?').bind(state,JSON.stringify(info),id).run().catch(()=>{})
 if(state==='unsafe'){
  await purgeIntake(env,id,n).catch(()=>{})
  throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','响应含敏感信息，已阻止访问')
 }
 if(!data||!res.ok)throw new AuthError(502,state==='oversize'?'BODY_TOO_LARGE':state==='interrupted'?'PROVIDER_NETWORK_ERROR':'INVALID_PROVIDER_RESPONSE','图片响应异常，请在后台查看接收记录')
 return data
}
