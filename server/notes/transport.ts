import {noteId,noteUrl,trustedNoteOrigin} from '../../src/shared/public-note'
import type {PublicFailureCode} from '../../src/shared/public-note'
import {readBytes} from '../http/body'
import {AuthError} from '../auth/errors'
export class PublicReadError extends Error{constructor(readonly code:PublicFailureCode,message:string){super(message);this.name='PublicReadError'}}
// Read the platform's public mobile HTML representation consistently. No cookies,
// login state, user-selected headers or fallback identity rotation are used.
const publicH5Headers={'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',Referer:'https://www.xiaohongshu.com/'}
export function isPublicAddress(ip:string):boolean{
 if(/^\d+\.\d+\.\d+\.\d+$/.test(ip)){
  const a=ip.split('.').map(Number);if(a.some(n=>n>255))return false
  const [x,y,z]=a
  return !(x===0||x===10||x===127||x>=224||x===100&&y>=64&&y<=127||x===169&&y===254||x===172&&y>=16&&y<=31||x===192&&(y===168||y===0&&(z===0&&![9,10].includes(a[3])||z===2)||y===88&&z===99)||x===198&&(y===18||y===19||y===51&&z===100)||x===203&&y===0&&z===113)
 }
 // Ordinary global unicast only; conservatively exclude special protocol ranges.
 let normalized:string;try{normalized=new URL('https://['+ip+']/').hostname.slice(1,-1)}catch{return false}
 if(!/^[23][a-f0-9]{3}:/i.test(normalized)||!/^[a-f0-9:]+$/i.test(normalized))return false
 const words=normalized.split(':'),first=parseInt(words[0],16),second=parseInt(words[1]||'0',16)
 return !(first===0x2001&&(second<0x200||second===0xdb8)||first===0x2002||first===0x3fff&&second<0x1000)
}
export async function readPublicPage(input:string,fetcher:typeof fetch=fetch,timeoutMs=20000,onNote?:(id:string)=>void):Promise<{url:string;html:string;blocked:boolean}>{
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs)
 let phase:'dns'|'page'='dns'
 const timeout=()=>new PublicReadError(phase==='dns'?'DNS_TIMEOUT':'PAGE_TIMEOUT',phase==='dns'?'公开地址DNS校验超时，请检查网络或稍后再试':'公开笔记页面读取超时，请稍后再试')
 const timed=async<T>(job:Promise<T>):Promise<T>=>{
  if(controller.signal.aborted)throw timeout()
  let listener:()=>void=()=>{};const abort=new Promise<never>((_,reject)=>{listener=()=>reject(timeout());controller.signal.addEventListener('abort',listener,{once:true})})
  try{return await Promise.race([job,abort])}finally{controller.signal.removeEventListener('abort',listener)}
 }
 const get=(url:string,accept:string)=>timed(fetcher(url,{method:'GET',redirect:'manual',credentials:'omit',headers:{Accept:accept,...(accept==='application/dns-json'?{}:publicH5Headers)},signal:controller.signal}))
 const cancel=(r:Response)=>timed(Promise.resolve().then(()=>r.body?.cancel()).catch(()=>{}))
 try{
  let url=noteUrl(input),targetId=noteId(url.href)
  let canonicalTried=false
  for(let hop=0;hop<=3;hop++){
   phase='dns'
   const answers=await Promise.all(['A','AAAA'].map(async type=>{
    const response=await get('https://cloudflare-dns.com/dns-query?'+new URLSearchParams({name:url.hostname,type}),'application/dns-json')
    if(!response.ok){await cancel(response);throw new PublicReadError('DNS_UNAVAILABLE','公开地址DNS服务暂不可用，请检查网络或稍后再试')}
    const bytes=await timed(readBytes(response,65536,controller.signal)),data=JSON.parse(new TextDecoder().decode(bytes))
    if(data.Status!==0&&data.Status!==3)throw new PublicReadError('DNS_UNAVAILABLE','公开地址DNS查询失败，请稍后再试')
    return (Array.isArray(data.Answer)?data.Answer:[]).filter((a:any)=>a.type===1||a.type===28).map((a:any)=>a.data)
   }))
   const ips=answers.flat();if(!ips.length)throw new PublicReadError('DNS_UNAVAILABLE','公开地址暂未解析到可用记录，请检查链接或稍后再试')
   if(ips.some(ip=>typeof ip!=='string'||!isPublicAddress(ip)))throw new PublicReadError('UNSAFE_ADDRESS','公开页面地址检查未通过，已停止读取')
   phase='page'
   const response=await get(url.href,'text/html,application/xhtml+xml')
   if([301,302,303,307,308].includes(response.status)){
    await cancel(response);if(hop===3)throw new PublicReadError('REDIRECT_REJECTED','公开链接重定向过多，已停止读取')
    const location=response.headers.get('Location');if(!location)throw new PublicReadError('REDIRECT_REJECTED','公开链接重定向无效')
    let next:URL;try{next=new URL(location,url)}catch{throw new PublicReadError('REDIRECT_REJECTED','公开链接重定向地址无效')}
    // Never request HTTP. Only rewrite explicit note paths on the exact public site.
    if(['www.xiaohongshu.com','xiaohongshu.com'].includes(next.hostname)&&!next.username&&!next.password&&!next.port){
     const profile=/^\/user\/profile\/[a-f0-9]{24}\/([a-f0-9]{24})\/?$/i.exec(next.pathname)
     if(profile)next.pathname='/explore/'+profile[1]
     if(noteId(next.href)&&next.href.length<=8192){
      if(next.protocol==='http:')next.protocol='https:'
      next.hash=''
      if(next.href.length>2048){
       const keep=new URLSearchParams()
       for(const key of ['xsec_token','xsec_source','app_platform','app_version']){
        const value=next.searchParams.get(key)
        if(value)keep.set(key,value)
       }
       next.search=keep.toString()
      }
     }
    }
    // Regional handoff only after the mainland site has established the note ID.
    if(next.origin==='https://www.rednote.com'&&!next.username&&!next.password&&
       ['www.xiaohongshu.com','xiaohongshu.com'].includes(url.hostname)&&targetId&&noteId(next.href)===targetId&&
       /^\/(?:discovery\/item|explore)\/[a-f0-9]{24}\/?$/i.test(next.pathname)&&next.href.length<=2048){
     next.hash=''
     url=next
     continue
    }
    if(!trustedNoteOrigin(next))throw new PublicReadError('REDIRECT_REJECTED','公开链接跳转地址检查未通过，目标不属于受信任的 HTTPS 笔记站点')
    // Access-control destinations are never fetched, even on a trusted host.
    if(/\/(?:login|404|captcha|security|website-login)(?:\/|$)/i.test(next.pathname))return {url:url.href,html:'',blocked:true}
    let validated:URL
    try{validated=noteUrl(next.href)}catch{
     // The public H5 landing page sometimes redirects to a platform navigation
     // route. Never fetch that route. Resolve only the already validated ID once
     // through the canonical public URL under the same hop and time limits.
     if(!canonicalTried&&targetId&&/^\/discovery\/item\//i.test(url.pathname)&&
        ['www.xiaohongshu.com','xiaohongshu.com'].includes(url.hostname)&&next.origin===url.origin&&
        !/(login|verify|auth|captcha|challenge|security|forbidden|blocked|error|404|risk)/i.test(next.pathname)&&
        !/[a-f0-9]{24}/i.test(next.pathname)){
      canonicalTried=true
      url=noteUrl('https://www.xiaohongshu.com/explore/'+targetId)
      continue
     }
     throw new PublicReadError('REDIRECT_REJECTED','公开链接跳转地址检查未通过，目标不是可识别的公开笔记页')
    }
    const nextId=noteId(validated.href)
    if(targetId&&nextId&&targetId!==nextId)throw new PublicReadError('REDIRECT_REJECTED','公开链接跳转到了不同笔记，已停止提取')
    if(nextId){
     targetId=nextId
     if(validated.hostname==='xiaohongshu.com'||validated.hostname==='www.xiaohongshu.com')onNote?.(nextId)
    }
    url=validated;continue
   }
   if([401,403,429,451].includes(response.status)){await cancel(response);return {url:url.href,html:'',blocked:true}}
   if(!response.ok){await cancel(response);throw new PublicReadError('PAGE_UNAVAILABLE','公开笔记暂不可读取，可能已删除或不可见')}
   if(!/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(response.headers.get('Content-Type')??'')||Number(response.headers.get('Content-Length')??0)>2*1024*1024){await cancel(response);throw new PublicReadError('UNSUPPORTED_PAGE','公开页面类型或大小不受支持')}
   const bytes=await timed(readBytes(response,2*1024*1024,controller.signal));if(controller.signal.aborted)throw timeout()
   return {url:url.hostname==='www.rednote.com'?'https://www.xiaohongshu.com/explore/'+targetId:url.href,html:new TextDecoder().decode(bytes),blocked:false}
  }
  throw new PublicReadError('PAGE_UNAVAILABLE','公开链接不可用')
 }catch(error){
  if(error instanceof PublicReadError)throw error
  if(controller.signal.aborted)throw timeout()
  if(phase==='page'&&error instanceof AuthError&&error.status===413)throw new PublicReadError('UNSUPPORTED_PAGE','公开页面超过大小限制，已停止读取')
  throw new PublicReadError(phase==='dns'?'DNS_UNAVAILABLE':'PAGE_UNAVAILABLE',phase==='dns'?'公开地址DNS校验失败，请检查网络或稍后再试':'公开页面网络读取失败，请检查网络或稍后再试')
 }finally{clearTimeout(timer);controller.abort()}
}
