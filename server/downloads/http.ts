import type {Env} from '../../src/worker/env'
import {createAuth,accessFor,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys} from '../business/schema'
import {DownloadService} from './service'
import {shortcutSessionPath} from '../../src/shared/live-shortcut'
export function publicDownloadOrigin(request:Request,env:Env){
 const value=env.PUBLIC_DOWNLOAD_ORIGIN
 if(!value)return new URL(request.url).origin
 let url:URL
 try{url=new URL(value)}catch{throw new AuthError(503,'DOWNLOAD_ORIGIN_INVALID','手机下载地址配置不正确')}
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||url.protocol==='http:'&&env.APP_ENV!=='local')throw new AuthError(503,'DOWNLOAD_ORIGIN_INVALID','手机下载地址配置不正确')
 return url.origin
}
function shortcutOrigin(request:Request,env:Env){
 return publicDownloadOrigin(request,env.APP_ENV==='local'&&env.LOCAL_SHORTCUT_ORIGIN
  ?{...env,PUBLIC_DOWNLOAD_ORIGIN:env.LOCAL_SHORTCUT_ORIGIN}:env)
}
export async function handleDownloads(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),publicMatch=/^\/api\/v1\/public-downloads\/([^/]+)(?:\/files\/([^/]+))?$/.exec(url.pathname),method=request.method
 const shortcutMatch=/^\/api\/v1\/live\/shortcut-sessions\/([^/]+)\/(manifest|video|saved)(?:\/([^/]+))?$/.exec(url.pathname)
 const round=url.searchParams.get('round')??''
 if((shortcutMatch||publicMatch)&&round&&!/^[a-f0-9]{32}$/.test(round))throw new AuthError(400,'INVALID_ROUND','保存轮次无效')
 if(shortcutMatch){
  const service=new DownloadService(env)
  if(shortcutMatch[2]==='saved'){
   if(method!=='POST'||!shortcutMatch[3])throw new AuthError(405,'METHOD_NOT_ALLOWED','保存确认需要 POST')
   await request.body?.cancel()
   return json(requestId,200,await service.shortcutSaved(shortcutMatch[1],decodeURIComponent(shortcutMatch[3]),round))
  }
  if(!['GET','HEAD'].includes(method))throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  if(request.headers.has('Range'))throw new AuthError(416,'RANGE_NOT_SUPPORTED','下载链接暂不支持分段续传，请完整下载文件')
  if(shortcutMatch[2]==='video')return service.shortcutFile(shortcutMatch[1],method==='HEAD',shortcutMatch[3]?decodeURIComponent(shortcutMatch[3]):undefined,round)
  if(shortcutMatch[3])throw new AuthError(404,'NOT_FOUND','清单地址不正确')
  const manifest=await service.manifest(shortcutMatch[1],shortcutOrigin(request,env),round)
  return Response.json(manifest,{headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Request-ID':requestId}})
 }
 if(url.pathname===shortcutSessionPath||url.pathname===shortcutSessionPath+'/batch'){
  if(method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  const auth=createAuth(request,env),session=await requireSession(request,auth)
  validateOrigin(request,env)
  const origin=shortcutOrigin(request,env)
  await auth.throttle('download-link-user',session.user.id,60,3600000)
  const service=new DownloadService(env,session.user.id,session.sessionId)
  const result=url.pathname.endsWith('/batch')?await service.createShortcutBatch(await readJson(request)):await service.createShortcut(await readJson(request))
  return json(requestId,201,{...result,downloadUrl:origin+'/d/'+result.token})
 }
 if(publicMatch){
  if(!['GET','HEAD'].includes(method))throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  if(request.headers.has('Range'))throw new AuthError(416,'RANGE_NOT_SUPPORTED','下载链接暂不支持分段续传，请完整下载文件')
  const service=new DownloadService(env)
  if(publicMatch[2])return service.file(publicMatch[1],publicMatch[2],method==='HEAD',request.headers.get('X-Photo-Batch')??'')
  if(url.searchParams.has('preview')){
   return service.preview(publicMatch[1],url.searchParams.get('preview')!,url.searchParams.get('clip')==='1',method==='HEAD')
  }
  return json(requestId,200,await service.info(publicMatch[1],method==='HEAD',true,round))
 }
 const match=/^\/api\/v1\/(admin\/)?download-links(?:\/([^/]+)\/(revoke))?$/.exec(url.pathname)
 if(!match)return null
 const admin=!!match[1],auth=createAuth(request,env),session=await requireSession(request,auth,admin),service=new DownloadService(env,session.user.id,session.sessionId)
 if(method!=='GET')validateOrigin(request,env)
 if(match[2]&&method==='POST'){keys(await readJson(request),[]);return json(requestId,200,await service.revoke(match[2],admin))}
 if(!admin&&!match[2]&&method==='POST'){
  await auth.throttle('download-link-user',session.user.id,60,3600000)
  const input=await readJson(request)
  const origin=input.composition!==undefined?shortcutOrigin(request,env):publicDownloadOrigin(request,env)
  if(input.copyRunId!==undefined||input.composition!==undefined){
   const access=await accessFor(auth,session.user)
   if(!access.some(k=>k==='works'||k==='fullNote'||k==='images'||k==='copywriting'||k==='live'))throw new AuthError(403,'MODULE_FORBIDDEN','当前账号没有使用权限')
  }
  const result=await service.create(input)
  return json(requestId,201,{...result,downloadUrl:origin+'/d/'+result.token})
 }
 if(!admin&&!match[2]&&method==='GET')return json(requestId,200,await service.list())
 throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
}
