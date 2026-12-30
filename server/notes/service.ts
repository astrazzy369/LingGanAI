import {AuthError} from '../auth/errors'
import {keys,string} from '../business/schema'
import {noteUrl} from '../../src/shared/public-note'
import {emptyResult,parsePublicPage,shareFallback} from './parser'
import {PublicReadError,readPublicPage} from './transport'
export function extractInput(input:Record<string,unknown>){
 keys(input,['shareText','url','requestImages'])
 const shareText=input.shareText===undefined?'':string(input.shareText,12000),explicit=input.url===undefined?'':string(input.url,2048)
 if(input.requestImages!==undefined&&input.requestImages!==false)throw new AuthError(400,'INVALID_EXTRACTION','本阶段不自动下载外链图片，请手动上传参考图')
 const links=Array.from(shareText.matchAll(/https?:\/\/[^\s<>"“”]+/gi),m=>m[0].replace(/[，。；！）)]+$/,''))
 if(links.length>1||explicit&&links[0]&&explicit!==links[0])throw new AuthError(400,'INVALID_EXTRACTION','请一次提供一条笔记，链接与分享文字须一致')
 if(!explicit&&!shareText)throw new AuthError(400,'INVALID_EXTRACTION','请输入公开笔记链接或分享文字')
 return {shareText,url:explicit||links[0]||''}
}
export async function extractPublicNote(input:ReturnType<typeof extractInput>,timeoutMs?:number,onNote?:(id:string)=>void){
 let url:string
 try{url=noteUrl(input.url).href}catch{return {...shareFallback(input.shareText,''),status:'unsupported' as const,warnings:['仅支持小红书公开笔记链接，请核对来源或手动补充']}}
 let result
 try{const page=await readPublicPage(url,undefined,timeoutMs,onNote);result=page.blocked?{...emptyResult(page.url,'blocked'),failureCode:'PLATFORM_ACCESS_RESTRICTED' as const,warnings:['平台要求登录、验证或限制匿名访问，请手动粘贴原文；不会尝试登录或绕过验证']}:parsePublicPage(page.html,page.url);if(result.status==='blocked')result.failureCode='PLATFORM_ACCESS_RESTRICTED'}catch(error){result={...emptyResult(url),failureCode:error instanceof PublicReadError?error.code:'PAGE_UNAVAILABLE' as const,warnings:[error instanceof PublicReadError?error.message:'公开页面暂不可读取','已有输入保留，可手动粘贴原文或上传参考图']}}
 if(['blocked','failed'].includes(result.status)){const fallback=shareFallback(input.shareText,result.sourceUrl);if(fallback.contentSource==='share-text')result={...result,title:fallback.title,body:fallback.body,contentSource:fallback.contentSource,warnings:[...result.warnings,...fallback.warnings]}}
 return result
}
