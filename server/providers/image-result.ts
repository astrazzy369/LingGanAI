import {modelRequestMs} from './timeouts'
import {AuthError} from '../auth/errors'
import {readBytes} from '../http/body'
import {isPublicAddress} from '../notes/transport'

// Accept only structured image outputs, never links embedded in prose. n=1
// still means one published asset, even if a gateway sends several candidates.
// Private normalisation metadata, never taken from a provider JSON field.
const multiplicities=new WeakMap<object,number>()
export const multiplicity=(item:object)=>multiplicities.get(item)??1
export function imageCandidates(response:any){
 const list=(v:any)=>Array.isArray(v)?v.slice(0,16):v?[v]:[]
 const entries=new Map<string,{inline:boolean;count:number}>()
 function remember(value:string,inline:boolean){
  const previous=entries.get(value)
  if(previous)previous.count++
  else entries.set(value,{inline,count:1})
 }
 function add(value:unknown,encoded=false){
  if(typeof value!=='string'||!value.trim())return
  const raw=value.trim(),prefix=/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.exec(raw)
  if(prefix||encoded&&!/^https?:/i.test(raw)){
   const b64_json=raw.slice(prefix?.[0].length??0).replace(/[\r\n\t ]/g,'')
   if(b64_json)remember(b64_json,true)
  }else remember(raw,false)
 }
 function entry(item:any){
  if(typeof item==='string'){add(item);return}
  const direct=[item?.b64_json,item?.base64].find(x=>typeof x==='string'&&x.trim())
  if(direct)add(direct,true)
  else add(item?.url||item?.image_url?.url||item?.image_url)
 }
 for(const item of list(response?.data))entry(item)
 if(!response?.data)entry(response)
 for(const item of list(response?.images))entry(item)
 for(const item of list(response?.output))if(item?.type==='image_generation_call')add(item.result,true)
 for(const c of list(response?.candidates))for(const item of list(c?.content?.parts)){
  const blob=item?.inlineData??item?.inline_data
  if(/^image\//i.test(blob?.mimeType??blob?.mime_type??''))add(blob.data,true)
 }
 for(const choice of list(response?.choices)){
  const message=choice?.message
  for(const item of list(message?.images))entry(item)
  if(Array.isArray(message?.content))for(const item of list(message.content))if(item?.type==='image_url')entry(item)
 }
 return [...entries].slice(0,16)
}

// Save only structured HTTPS download references, never inline image bytes or provider prose.
export function retryLinks(data:unknown){
 return imageCandidates(data).filter(([v,e])=>!e.inline&&v.startsWith('https://')&&v.length<=4096).map(([v])=>v)
}

// Custom endpoints are host-scoped. Legacy callers keep the official-host fallback.
// Never attach the model credential to artifact or DNS requests; redirects stay closed.
import {resource} from './resource'
export async function normalizeImageResult(data:any,fetcher:typeof fetch,beforeDownload?:()=>Promise<void>,timeoutMs=modelRequestMs,media?:(url:string,init?:RequestInit)=>Promise<Response>){
 const entries=imageCandidates(data)
 if(!entries.length)return data??{}
 const images:{b64_json:string}[]=[]
 const until=Date.now()+timeoutMs
 let total=0,failed=false,started=false
 for(const [value,{inline,count}] of entries){
  try{
   if(!inline&&Date.now()>=until){failed=true;continue}
   const encoded=inline?value:await resource('imageDownload',()=>downloadCandidate(value,fetcher,async()=>{
    if(!started){await beforeDownload?.();started=true}
   },Math.max(1,until-Date.now()),media))
   // Keep the Workers heap bounded, including when a gateway sends many large URLs.
   if(total+encoded.length>32*1024*1024)continue
   total+=encoded.length
   const item={b64_json:encoded}
   if(count>1)multiplicities.set(item,count)
   images.push(item)
  }catch{failed=true}
 }
 if(!images.length&&failed)throw new AuthError(502,'IMAGE_DOWNLOAD_FAILED','没有可以下载的图片，不会自动重发')
 return {...data,data:images}
}
async function downloadCandidate(address:string,fetcher:typeof fetch,beforeDownload:()=>Promise<void>,timeoutMs:number,media?:(url:string,init?:RequestInit)=>Promise<Response>){
 const reject=()=>new AuthError(502,'IMAGE_DOWNLOAD_FAILED','图片已生成但下载失败，请核对供应商记录，系统不会自动重新生成')
 let url:URL;try{url=new URL(address)}catch{throw reject()}
 if(!media&&(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||url.hostname!=='api.openai.com'))throw reject()
 await beforeDownload?.()
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs)
 let listener=()=>{}
 const timeout=new Promise<never>((_,fail)=>{listener=()=>fail(reject());controller.signal.addEventListener('abort',listener,{once:true})})
 const get=(target:string,accept:string)=>Promise.race([fetcher(target,{method:'GET',redirect:'manual',credentials:'omit',headers:{Accept:accept},signal:controller.signal}),timeout])
 const discard=(response:Response)=>{void response.body?.cancel().catch(()=>{})}
 try{
  if(!media){
  const addresses=(await Promise.all(['A','AAAA'].map(async type=>{
   const response=await get('https://dns.alidns.com/resolve?'+new URLSearchParams({name:url.hostname,type}),'application/dns-json')
   if(!response.ok){discard(response);throw reject()}
   const dns=JSON.parse(new TextDecoder().decode(await Promise.race([readBytes(response,65536,controller.signal),timeout])))
   if(dns.Status!==0&&dns.Status!==3)throw reject()
   return (Array.isArray(dns.Answer)?dns.Answer:[]).filter((a:any)=>a.type===1||a.type===28).map((a:any)=>a.data)
  }))).flat()
  if(!addresses.length||addresses.some(ip=>typeof ip!=='string'||!isPublicAddress(ip)))throw reject()
  }
  const accept='image/png,image/jpeg,image/webp,image/gif,image/avif'
  const response=await (media?Promise.race([media(url.href,{headers:{Accept:accept},signal:controller.signal}),timeout]):get(url.href,accept)),type=(response.headers.get('Content-Type')??'').split(';')[0].trim().toLowerCase()
  if(!response.ok||response.status>=300||!['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(type)||Number(response.headers.get('Content-Length')??0)>8*1024*1024){discard(response);throw reject()}
  const bytes=await Promise.race([readBytes(response,8*1024*1024,controller.signal),timeout])
  let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
  // Existing decoding, signature, secret and requested-ratio checks still gate publication.
  return btoa(binary)
 }catch{throw reject()}finally{clearTimeout(timer);controller.signal.removeEventListener('abort',listener);controller.abort()}
}
