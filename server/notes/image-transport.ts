import {imageSourceUrl} from '../../src/shared/public-note'
import {AuthError} from '../auth/errors'
import {readBytes} from '../http/body'
import {imageSignature} from '../assets/service'
import {isPublicAddress} from './transport'
const rejected=()=>new AuthError(422,'IMAGE_SOURCE_REJECTED','来源图片不可读取或格式不受支持，请检查来源或手动上传')
export type ImageTrace={host?:string;dns?:number;http?:number;type?:string;stage?:string;fallback?:boolean;ms?:number;error?:string;index?:number;attempt?:number}
export async function readPublicImage(input:string,fetcher:typeof fetch=fetch,timeoutMs=20000,trace:ImageTrace={},fallback=false):Promise<{bytes:Uint8Array;contentType:string}>{
 const started=Date.now()
 trace.stage='url';trace.fallback=fallback
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs)
 const timed=async<T>(job:Promise<T>):Promise<T>=>{
  if(controller.signal.aborted)throw new AuthError(504,'IMAGE_SOURCE_TIMEOUT','来源图片读取超时，请稍后再试')
  let listener=()=>{};const abort=new Promise<never>((_,reject)=>{listener=()=>reject(new AuthError(504,'IMAGE_SOURCE_TIMEOUT','来源图片读取超时，请稍后再试'));controller.signal.addEventListener('abort',listener,{once:true})})
  try{return await Promise.race([job,abort])}finally{controller.signal.removeEventListener('abort',listener)}
 }
 const get=(url:string,headers:Record<string,string>)=>timed(fetcher(url,{method:'GET',redirect:'manual',credentials:'omit',headers,...(fallback?{cache:'no-store' as const}:{}),signal:controller.signal}))
 const discard=(response:Response)=>{void response.body?.cancel().catch(()=>{})}
 try{
  let url:URL;try{url=new URL(imageSourceUrl(input))}catch{throw rejected()}
  trace.host=url.hostname;trace.stage='dns'
  const answers=await Promise.all(['A','AAAA'].map(async type=>{
   const response=await get('https://cloudflare-dns.com/dns-query?'+new URLSearchParams({name:url.hostname,type}),{Accept:'application/dns-json'})
   if(!response.ok){discard(response);throw rejected()}
   const data=JSON.parse(new TextDecoder().decode(await timed(readBytes(response,65536,controller.signal))))
   if(data.Status!==0&&data.Status!==3)throw rejected()
   return (Array.isArray(data.Answer)?data.Answer:[]).filter((a:any)=>a.type===1||a.type===28).map((a:any)=>a.data)
  }))
  trace.dns=Date.now()-started
  const ips=answers.flat();if(!ips.length||ips.some(ip=>typeof ip!=='string'||!isPublicAddress(ip)))throw rejected()
  trace.stage='network'
  const response=await get(url.href,{Accept:'image/jpeg,image/png,image/webp,image/gif,image/avif',...(fallback?{}:{Referer:'https://www.xiaohongshu.com/'})})
  const contentType=(response.headers.get('Content-Type')??'').split(';')[0].trim().toLowerCase()
  trace.http=response.status;trace.stage='http'
  if(response.status!==200){discard(response);throw rejected()}
  const allowed=['image/png','image/jpeg','image/webp','image/gif','image/avif']
  const generic=contentType==='application/octet-stream'
  trace.type=generic||allowed.includes(contentType)?contentType:'other'
  trace.stage='mime'
  if(!generic&&!allowed.includes(contentType)){discard(response);throw rejected()}
  trace.stage='size'
  if(Number(response.headers.get('Content-Length')??0)>8388608){discard(response);throw rejected()}
  trace.stage='body'
  const bytes=await timed(readBytes(response,8388608,controller.signal))
  trace.stage='signature'
  const type=generic?allowed.find(t=>imageSignature(bytes,t)):contentType
  if(bytes.length<16||!type||!imageSignature(bytes,type))throw rejected()
  trace.stage='ok'
  return {bytes,contentType:type}
 }catch(error){if(error instanceof AuthError&&error.code==='IMAGE_SOURCE_TIMEOUT')throw error;if(controller.signal.aborted)throw new AuthError(504,'IMAGE_SOURCE_TIMEOUT','来源图片读取超时，请稍后再试');throw rejected()}
 finally{trace.ms=Date.now()-started;if(trace.stage==='dns')trace.dns=trace.ms;clearTimeout(timer);controller.abort()}
}
