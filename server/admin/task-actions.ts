import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {keys} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {MediaService} from '../media/service'
import {videoUnavailable} from '../videos/client'
import {captureNotifications} from '../notifications/service'

export async function handleAdminTaskActions(request:Request,env:Env,requestId:string){
 const match=/^\/api\/v1\/admin\/tasks\/([A-Za-z0-9_-]{1,160})\/retry$/.exec(new URL(request.url).pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth,true)
 if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','请使用POST提交任务操作')
 validateOrigin(request,env)
 const body=await readJson(request)
 keys(body,['kind','expectedUpdatedAt'])
 if(!['video','media','motion'].includes(String(body.kind))||typeof body.expectedUpdatedAt!=='number'||!Number.isSafeInteger(body.expectedUpdatedAt)||body.expectedUpdatedAt<0)throw new AuthError(400,'INVALID_TASK_ACTION','请提供任务类型及当前版本时间')
 await auth.throttle('admin-task-retry',session.user.id,60,3600000)
 const id=match[1]
 const table=body.kind==='video'?'video_jobs':body.kind==='media'?'media_jobs':'motion_jobs'
 const row=await env.DB.prepare('SELECT user_id,status,updated_at FROM '+table+' WHERE id=?')
  .bind(id).first<{user_id:string;status:string;updated_at:number}>()
 if(!row)throw new AuthError(404,'NOT_FOUND','任务不存在')
 if(row.updated_at!==body.expectedUpdatedAt)throw new AuthError(409,'TASK_CHANGED','任务状态已变化，请刷新列表')
 if(body.kind==='video')throw videoUnavailable()
 // Administrator retries act for the task owner, not the administrator. Preserve
 // the failed outcome before the existing retry replaces it with queued.
 await captureNotifications(env,row.user_id,[String(body.kind)]).catch(()=>{})
 const result=await new MediaService(env,row.user_id,'',body.kind==='motion'?'android':'ios')
  .retryAsAdmin(id,{userId:session.user.id,sessionId:session.sessionId},body.expectedUpdatedAt)
 return json(requestId,200,result)
}
