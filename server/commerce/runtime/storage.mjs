import {canvasWashName} from '../../assets/wash-status'
import {washCanvas} from '../../photo-wash/automatic'
import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import {check,kind,active} from '../../../commerce-lab/core.mjs'
import {renderInput,noteVersion} from '../../../commerce-lab/render-input.mjs'
import {mediaProcessorEndpoint,releaseMedia} from '../../media/client'

export const encode=s=>new TextEncoder().encode(s)
export const decode=b=>new TextDecoder().decode(b)
export const hash=value=>bytesToHex(sha256(typeof value==='string'?encode(value):value))
export const uid=()=>crypto.randomUUID()
export const unbase=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0))
export function base64(bytes){
 let s=''
 for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384))
 return btoa(s)
}
export function database(db){
 const stmt=(q,...v)=>db.prepare(q).bind(...v)
 const row=(q,...v)=>stmt(q,...v).first()
 const all=async(q,...v)=>(await stmt(q,...v).all()).results
 const sql=async(q,...v)=>(await stmt(q,...v).run()).meta
 return {stmt,row,all,sql,batch:statements=>db.batch(statements)}
}
export const musicFile=(id,track)=>hash(JSON.stringify([id,track]))+'.music.wav'
export function storage(env,user){
 const {row,sql}=database(env.DB)
 const key=(owner,f)=>{
  check(owner&&typeof f==='string'&&/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+){1,3}$/.test(f),'文件名无效')
  return 'commerce/'+encodeURIComponent(owner)+'/'+f
 }
 async function asset(o,file){
  check(typeof file==='string'&&await row('SELECT 1 FROM commerce_assets WHERE owner=? AND file=?',o,file),'素材不可用',404)
 }
 async function readKey(owner,f){
  if(!f.startsWith('gallery-'))return key(owner,f)
  const asset=await row('SELECT original FROM gallery_inputs WHERE file=? AND owner=?',f,owner)
  check(asset,'画廊素材不可用',404)
  return 'gallery/'+asset.original
 }
 const exists=async f=>!!await env.MEDIA.head(await readKey(user,f))
 async function bytes(f){
  const obj=await env.MEDIA.get(await readKey(user,f))
  check(obj,'原文件不可用，未重新提交',404)
  return new Uint8Array(await obj.arrayBuffer())
 }
 async function fingerprint(f){
  const meta=await env.MEDIA.head(await readKey(user,f))
  check(meta,'原文件不可用',404)
  const digest=meta.customMetadata?.sha256
  return digest&&/^[0-9a-f]{64}$/.test(digest)?digest:hash(await bytes(f))
 }
 async function put(f,data,publish=false,generated=false){
  check(data?.length,'文件为空')
  const k=key(user,f)
  await env.MEDIA.put(k,data,{customMetadata:{sha256:hash(data)}})
  if(publish){
   await sql('INSERT OR IGNORE INTO commerce_assets(file,owner) VALUES(?,?)',f,user)
   await asset(user,f)
   if(generated&&env.autoWash&&/\.(jpg|png)$/.test(f)){
    const copy=canvasWashName(user,f)
    await washCanvas(env,user,f,copy,key(user,copy),data)
   }
  }
  return f
 }
 async function file(req,owner,f){
  await asset(owner,f)
  const copy=canvasWashName(owner,f)
  const useCopy=new URL(req.url).searchParams.has('download')&&/\.(jpg|png)$/.test(f)&&await row('SELECT 1 FROM commerce_assets WHERE owner=? AND file=?',owner,copy)
  const k=await readKey(owner,useCopy?copy:f),range=req.headers.get('Range')
  const match=f.endsWith('.mp4')&&range&&/^bytes=(\d+)-(\d*)$/.exec(range)
  const head=await env.MEDIA.head(k)
  check(head,'文件不可用',404)
  const offset=match?Number(match[1]):0,end=Math.min(match?.[2]?Number(match[2]):head.size-1,head.size-1)
  check(offset<=end,'片段越界',416)
  const length=end-offset+1
  const mime={mp4:'video/mp4',mp3:'audio/mpeg',jpg:'image/jpeg',png:'image/png',m4a:'audio/mp4'}[f.split('.').pop()]
  const headers={'Content-Type':mime||'application/octet-stream','Content-Length':String(length),'Accept-Ranges':'bytes','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
  if(match)headers['Content-Range']='bytes '+offset+'-'+end+'/'+head.size
  if(new URL(req.url).searchParams.has('download'))headers['Content-Disposition']='attachment;filename="'+f+'"'
  const obj=req.method==='HEAD'?null:await env.MEDIA.get(k,match?{range:{offset,length}}:{})
  check(obj||req.method==='HEAD','文件不可用',404)
  return new Response(obj?.body,{headers,status:match?206:200})
 }
 // Only files selected by the server are staged. Raw caches never get a public asset record.
 async function native(op,x,files=[],extra={}){
  const endpoint=mediaProcessorEndpoint(env)
  const id=uid(),entries=[],parts=[]
  let total=0
  function add(name,part){
   total+=part.size??part.byteLength
   check(total<=78*1024*1024,'本次素材过大，请减少片段')
   entries.push([name,part.size??part.byteLength]);parts.push(part)
  }
  for(const name of new Set(files.filter(Boolean))){
   const obj=await env.MEDIA.head(await readKey(user,name))
   check(obj,'画布源文件不可用',404)
   add(name,{size:obj.size,name})
  }
  for(const [name,data] of Object.entries(extra))add(name,data)
  const meta=encode(JSON.stringify({op,x,entries})),prefix=new Uint8Array(4)
  new DataView(prefix.buffer).setUint32(0,meta.length)
  // Open one R2 body at a time, only as fast as the media service consumes it.
  async function* chunks(){
   yield prefix
   yield meta
   for(const part of parts){
    if(!part.name){yield part;continue}
    const obj=await env.MEDIA.get(await readKey(user,part.name))
    check(obj&&obj.size===part.size,'画布源文件已变化',409)
    const reader=obj.body.getReader()
    try{
     for(;;){
      const next=await reader.read()
      if(next.done)break
      yield next.value
     }
    }finally{await reader.cancel().catch(()=>{})}
   }
  }
  const source=chunks()
  const stream=new ReadableStream({
   async pull(controller){
    const next=await source.next()
    if(next.done)controller.close()
    else controller.enqueue(next.value)
   },
   async cancel(){await source.return()}
  })
  try{
   const req=new Request(endpoint+'/process/commerce',{method:'POST',headers:{Authorization:'Bearer '+env.MEDIA_PROCESSOR_TOKEN,'X-Media-Invocation':id,'Content-Type':'application/octet-stream'},redirect:'manual',body:stream,duplex:'half',signal:AbortSignal.timeout(600000)})
   const res=await (env.MEDIA_PROCESSOR?env.MEDIA_PROCESSOR.fetch(req):fetch(req))
   if(!res.ok){
    const detail=await res.json().catch(()=>({}))
    check(false,detail.message||(res.status===503?'共享媒体服务繁忙，请稍后再试':'请确认共享媒体服务已更新'),res.status===503?503:422)
   }
   const raw=new Uint8Array(await res.arrayBuffer())
   const n=new DataView(raw.buffer).getUint32(0)
   check(n+4<=raw.length,'媒体响应无效')
   return {value:JSON.parse(decode(raw.subarray(4,4+n))),bytes:raw.subarray(4+n)}
  }finally{await releaseMedia(env,id)}
 }
 function tracks(id,mix){
  return [mix?.brand?.logo,mix?.soundMode==='upload'?musicFile(id,mix.voiceTrack):null,mix?.music==='upload'?musicFile(id,mix.track):null]
 }
 async function render(p,id,plan,cloud,preview=false){
  if(kind(id)==='note')return noteVersion(p,id,plan,cloud)
  const {files,c,i,edit,old}=renderInput(p,id,plan,cloud)
  if(kind(id)==='image'&&!cloud?.image&&c.sources.length)files.push(c.sources[c.mapping[i]??i%c.sources.length]||c.sources[0])
  if(kind(id)==='movie')files.push(...tracks(p.id,edit?.mix??old?.mix),...Object.values(cloud?.videos||{}))
  const data=await native('render',{p,id,plan,preview,cloud:cloud?.image?{...cloud,image:true}:cloud},files,cloud?.image?{'cloud.bin':cloud.image}:{})
  if(preview)return data
  await put(data.value.file,data.bytes,true,kind(id)!=='movie')
  return data.value
 }
 async function demo(){
  const res=await env.ASSETS.fetch(new Request('https://assets.local/canvas-static/demo0.jpg'))
  check(res.ok&&res.headers.get('Content-Type')==='image/jpeg','未找到样例图')
  return new Uint8Array(await res.arrayBuffer())
 }
 const size=async f=>(await env.MEDIA.head(await readKey(user,f)))?.size
 return {asset,exists,size,bytes,fingerprint,put,file,native,tracks,render,demo}
}
