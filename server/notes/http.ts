import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {followHd,importHd,resumeOwnedHd,hdProgress} from './hd'
import {assertCurrentSession,createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {standardNote,countStandardResult} from './note-cache'
import {extractInput} from './service'
import {importSourceImage} from './image-import'
export async function handleNotes(request:Request,env:Env,requestId:string,defer?:(job:Promise<unknown>)=>void){
 const path=new URL(request.url).pathname,importMatch=/^\/api\/v1\/inspiration-posts\/([^/]+)\/import-image$/.exec(path)
 if(path!=='/api/v1/notes/text'&&path!=='/api/v1/notes/extract'&&path!=='/api/v1/notes/hd'&&!importMatch)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth);validateOrigin(request,env)
 if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 if(path==='/api/v1/notes/text'){
  const input=await readJson(request,65536)
  await auth.throttle('note-text',session.user.id,120,3600000)
  if(input.action==='web')await auth.throttle('public-note-extract',session.user.id,30,3600000)
  const result=await (await import('./repair')).repair(env,session,input)
  await assertCurrentSession(auth,session)
  return json(requestId,200,result)
 }
 if(path==='/api/v1/notes/hd'){
  const body=await readJson(request,65536)
  await auth.throttle('hd-note-extract',session.user.id,90,3600000)
  if(typeof body.progressFor==='string')return json(requestId,200,{transfer:await hdProgress(env,session.user.id,body.progressFor)})
  if(typeof body.followPost==='string'){
   const result=await followHd(env,session,body.followPost,Number(body.expectedPoints),body.fetchMissing===true)
   await assertCurrentSession(auth,session)
   return json(requestId,200,result)
  }
  const job=typeof body.resumePost==='string'?resumeOwnedHd(env,session,body.resumePost,Number(body.expectedPoints)):importHd(env,session,body,()=>assertCurrentSession(auth,session))
  defer?.(job.then(()=>{},()=>{}))
  const result=await job
  await assertCurrentSession(auth,session)
  return json(requestId,200,result)
 }
 if(importMatch){
  const input=await readJson(request,4*1024*1024+8192)
  await auth.throttle('source-image-import',session.user.id,60,3600000)
  const authorize=async()=>{if(!await auth.session((await import('../auth/http')).cookieToken(request)))throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')}
  return json(requestId,200,await importSourceImage(env,session.user.id,session.sessionId,importMatch[1],input,authorize))
 }
 const input=extractInput(await readJson(request,65536))
 await auth.throttle('public-note-extract',session.user.id,30,3600000)
 const result=await standardNote(env,input)
 // A slow public request must not return account data after revocation.
 const active=await auth.session((await import('../auth/http')).cookieToken(request));if(!active)throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
 await countStandardResult(env,session.user.id,result)
 return json(requestId,200,{...result,frameTimeoutMs:await waitMs(env,'frame')})
}
