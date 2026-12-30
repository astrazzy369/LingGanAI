import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,cookieToken,authenticatedRequestOwner} from '../auth/http'
import {AuthError} from '../auth/errors'
import {keys} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {NotificationService,captureNotifications} from './service'
const invalid=()=>new AuthError(400,'INVALID_NOTIFICATION_QUERY','通知参数不正确，请刷新后重试')
export async function handleNotifications(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),match=/^\/api\/v1\/notifications(?:\/(summary|read-all)|\/([A-Za-z0-9:_-]{1,240})\/(read))?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new NotificationService(env,session.user.id,session.sessionId)
 let result:unknown
 if(request.method==='GET'&&(!match[1]&&!match[2]||match[1]==='summary')){
  for(const [key] of url.searchParams)if(!['limit','unread','cursor'].includes(key)||url.searchParams.getAll(key).length!==1)throw invalid()
  const limit=Number(url.searchParams.get('limit')??20),unread=url.searchParams.get('unread')??'0',raw=url.searchParams.get('cursor')
  if(!Number.isInteger(limit)||limit<1||limit>50||!['0','1'].includes(unread))throw invalid()
  let cursor:[number,number]|undefined
  if(raw){try{if(raw.length>150)throw Error();const value=JSON.parse(atob(raw));if(!Array.isArray(value)||value.length!==2||value.some(n=>!Number.isSafeInteger(n)||n<0))throw Error();cursor=value as [number,number]}catch{throw invalid()}}
  result=await service.list({limit,unread:unread==='1',cursor},match[1]==='summary')
 }else if(request.method==='POST'&&(match[1]==='read-all'||match[3]==='read')){
  validateOrigin(request,env);await auth.throttle('notification-read',session.user.id,240,3600000)
  const body=await readJson(request,1024)
  if(match[1]==='read-all'){keys(body,['through']);if(!Number.isSafeInteger(body.through)||Number(body.through)<0)throw invalid();result=await service.markAll(Number(body.through))}
  else{keys(body,[]);result=await service.markRead(match[2])}
 }else throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此通知操作')
 const response=json(requestId,200,result);response.headers.set('Cache-Control','no-store');return response
}
// Isolated from task responses: failures here never rewrite a task's result or
// trigger a provider request. Reading the notification feed repairs missed writes.
export async function captureRequestNotifications(request:Request,env:Env,before=false){
 const match=/^\/api\/v1\/(copywriting|image-creations|image-batches|full-notes|full-note-edits|image-work-edits|copywriting-work-edits|video-jobs|media-jobs|motion-jobs|photo-wash)(\/|$)/.exec(new URL(request.url).pathname)
 if(!match)return
 if(before&&!/\/(retry|retry-plan)$/.test(new URL(request.url).pathname))return
 const source=['copywriting','image-creations'].includes(match[1])?'provider':['image-batches','full-notes'].includes(match[1])?'batch':match[1].endsWith('work-edits')||match[1]==='full-note-edits'?'edit':match[1]==='video-jobs'?'video':match[1]==='media-jobs'?'media':match[1]==='motion-jobs'?'motion':'wash'
 try{
  const owner=authenticatedRequestOwner(request)??(before?(await createAuth(request,env).session(cookieToken(request)))?.user.id:undefined)
  if(owner)await captureNotifications(env,owner,[source])
 }catch{/* Feed reads retry notification persistence independently. */}
}
