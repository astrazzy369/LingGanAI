import {waitMs} from '../providers/runtime'
import {washPrice} from './points'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys} from '../business/schema'
import {enqueueTool,requireQueue} from '../jobs/queue'
import {WashService} from './service'
export async function handlePhotoWash(request:Request,env:Env,requestId:string){
 const m=/^\/api\/v1\/photo-wash(?:\/(wash-[a-f0-9-]{36}))?(?:\/(next|retry|download|queue))?$/.exec(new URL(request.url).pathname);if(!m)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new WashService(env,session.user.id,session.sessionId),id=m[1],action=m[2]
 if(request.method==='GET'&&!id&&new URL(request.url).searchParams.has('mapSettings'))return json(requestId,200,{locationTimeoutMs:await waitMs(env,'location')})
 if(request.method==='GET'){if(id&&action==='download')return service.zip(id);if(!action)return json(requestId,200,id?await service.get(id):await service.list())}
 if(request.method==='POST'){
  validateOrigin(request,env);await auth.throttle('photo-wash-write',session.user.id,240,600000);const body=await readJson(request)
  const background=body.background===true||action==='queue'
  const expectedPoints=body.expectedPoints
  delete body.expectedPoints
  delete body.background
  if(action!=='next')await washPrice(env,session.user.id,expectedPoints)
  if(background)requireQueue(env)
  const enqueue=async(batch:Awaited<ReturnType<WashService['get']>>)=>{
   const done=batch.items.filter(i=>i.status!=='pending').length
   if(done===batch.items.length)return batch
   const ticket=await enqueueTool(env,session.user.id,session.sessionId,'wash',batch.id+'-'+(action?batch.version+'-'+String(body.queueKey??'retry'):'create'),{expectedPoints:expectedPoints??0},batch.id,batch.items.length,done)
   return {...batch,...ticket}
  }
  if(!id&&!action){
   const batch=await service.create(body)
   return json(requestId,201,background?await enqueue(batch):batch)
  }
  if(id&&action==='queue'){
   keys(body,['expectedVersion','queueKey'])
   if(typeof body.queueKey!=='string'||!/^[-a-z0-9]{36}$/.test(body.queueKey))throw new AuthError(400,'INVALID_VERSION','请重新提交')
   const batch=await service.get(id)
   if(batch.version!==body.expectedVersion)throw new AuthError(409,'INVALID_VERSION','批次已变化，请刷新')
   return json(requestId,202,await enqueue(batch))
  }
  if(id&&await env.DB.prepare("SELECT 1 FROM studio_jobs WHERE user_id=? AND result_id=? AND kind='wash' AND state IN ('queued','running')").bind(session.user.id,id).first())throw new AuthError(409,'TASK_PENDING','批次已在队列中')
  keys(body,['expectedVersion']);if(!Number.isInteger(body.expectedVersion))throw new AuthError(400,'INVALID_VERSION','请提供批次版本')
  if(id&&action==='next')return json(requestId,200,await service.next(id,body.expectedVersion,expectedPoints))
  if(id&&action==='retry'){const batch=await service.retry(id,body.expectedVersion);return json(requestId,200,background?await enqueue(batch):batch)}
 }
 throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
}
