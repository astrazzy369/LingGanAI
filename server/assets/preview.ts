import type {Env} from '../../src/worker/env'

// Only server-resolved, immutable original keys may be used to locate a derivative.
export const previewKey=(key:string)=>key+'.preview-640-v1.webp'
export const jpegKey=(key:string)=>key+'.preview-480-v1.jpg'
export async function derivative(env:Env,key:string){
 const file=await env.MEDIA.get(previewKey(key)).catch(()=>null)
 if(file){
  if(file.httpMetadata?.contentType==='image/webp')return file
  await file.body.cancel().catch(()=>{})
 }
 const jpg=await env.MEDIA.get(jpegKey(key)).catch(()=>null)
 if(jpg&&jpg.httpMetadata?.contentType!=='image/jpeg'){await jpg.body.cancel().catch(()=>{});return null}
 return jpg
}
export async function readPicture(env:Env,key:string,type:string,size:number,preview:boolean,known:string|null=null){
 const original=async()=>({object:await env.MEDIA.get(key),preview:false})
 if(!preview||size<48000||!['image/jpeg','image/png','image/webp'].includes(type))return original()
 // Revalidate existing thumbnails via metadata only. No image bytes are read on a hit.
 if(known&&/^[a-f0-9]{32,64}$/i.test(known)){
  const webp=await env.MEDIA.head(previewKey(key)).catch(()=>null)
  const entry=webp??await env.MEDIA.head(jpegKey(key)).catch(()=>null)
  if(entry&&entry.etag===known&&entry.size>0&&entry.size<size&&entry.httpMetadata?.contentType===(webp?'image/webp':'image/jpeg')
    &&(await env.MEDIA.head(key).catch(()=>null))?.size===size){
   return {object:{...entry,body:new ReadableStream<Uint8Array>({start(c){c.close()}})},preview:true}
  }
 }
 const small=await derivative(env,key)
 if(!small)return original()
 if(small.size>=size||!small.size){
  await small.body.cancel().catch(()=>{})
  return original()
 }
 // A derivative is never proof that the original is still present.
 const source=await env.MEDIA.head(key).catch(()=>null)
 if(!source||source.size!==size){
  await small.body.cancel().catch(()=>{})
  return original()
 }
 return {object:small,preview:true}
}

// Fold the first visible row into the already authenticated list response.
// Read at most 5 x 128 KiB. Clients use the normal authenticated URL for misses.
export async function inlineCover(env:Env,key:string,size:number){
 if(size<48000)return
 const file=await derivative(env,key)
 if(!file)return
 if(file.size>131072||file.size>=size||!file.size){
  await file.body.cancel().catch(()=>{})
  return
 }
 const data=new Uint8Array(await file.arrayBuffer())
 let encoded=''
 if('toBase64' in data&&typeof data.toBase64==='function')encoded=data.toBase64()
 else{
  for(let i=0;i<data.length;i+=12288)encoded+=btoa(String.fromCharCode(...data.subarray(i,i+12288)))
 }
 return 'data:'+file.httpMetadata!.contentType+';base64,'+encoded
}

// Called only after the handler has rechecked owner, expiry, version and session.
export function previewResponse(response:Response,tag:string|undefined,known:string|null){
 if(!tag||!/^[a-f0-9]{32,64}$/i.test(tag))return response
 if(tag===known){
  void response.body?.cancel().catch(()=>{})
  return new Response(null,{status:204,headers:{'Cache-Control':'private, no-store','X-LG-Preview':tag,'X-LG-Preview-Size':response.headers.get('Content-Length')||'0'}})
 }
 response.headers.set('X-LG-Preview',tag)
 return response
}
