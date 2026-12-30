import {stopJob} from '../jobs/control'
import type {Env} from '../../src/worker/env'
import {videoMapping} from './admission'
import {ProviderRepository} from '../providers/repository'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys} from '../business/schema'
import {VideoService} from './service'
import {videoForClient} from './client-view'
export async function handleVideos(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),match=/^\/api\/v1\/video-jobs(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(url.pathname);if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new VideoService(env,session.user.id,session.sessionId),method=request.method,id=match[1],action=match[2]
 const admin=session.user.role==='admin'
 const reply=(job:Awaited<ReturnType<typeof service.get>>,status=200)=>json(requestId,status,videoForClient(job,admin))
 if(!['GET','HEAD'].includes(method))validateOrigin(request,env)
 if(method==='POST'&&!action&&(!id||id==='probes'||id==='estimate')){
  const body=await readJson(request)
  if(id==='estimate'){
   await videoMapping(new ProviderRepository(env,session.user.id,session.sessionId),body.modelId,body.credentialVersion,body.mappingVersion)
   return json(requestId,200,{amount:null,source:'personal-api',message:'费用由个人 API 服务商收取，价格以供应商账单为准。'})
  }
  if(id==='probes'&&!admin)throw new AuthError(403,'FORBIDDEN','请使用 Live 图创作')
  return reply(await service.create(body,id==='probes',true))
 }
 if(method==='GET'&&id==='requests'&&action)return reply(await service.byRequest(action))
 if(method==='GET'&&!id){const offset=Number(url.searchParams.get('offset')??0),task=url.searchParams.get('taskId')??undefined;if(!Number.isSafeInteger(offset)||offset<0||offset>100000||task&&task.length>100)throw new AuthError(400,'INVALID_PAGE','分页参数不正确');const page=await service.list(task,offset)
  return json(requestId,200,{items:page.items.map(job=>videoForClient(job,admin)),nextOffset:page.nextOffset})}
 if(method==='GET'&&id&&!action)return reply(await service.get(id))
 if(method==='POST'&&id&&action==='compose'){
  const body=await readJson(request)
  keys(body,['startMs','endMs','speed','coverFrame','expectedAssetId'])
  return reply(await service.compose(id,body))
 }
 if(method==='POST'&&id&&action){keys(await readJson(request),[]);if(action==='resume-batch')return reply(await service.resumeBatch(id));if(action==='recover-output'){await auth.throttle('video-recover',session.user.id,6,3600000);return reply(await service.recoverOutput(id))}if(action==='dispatch')return reply(await service.dispatch(id));if(action==='cancel'||action==='cancel-batch'){
   const ticket=await env.DB.prepare(`SELECT j.id FROM studio_jobs j JOIN video_jobs v ON v.user_id=j.user_id AND COALESCE(v.batch_id,v.id)=j.result_id
    WHERE j.user_id=? AND v.id=? AND j.kind='live' AND j.state IN ('queued','running')`).bind(session.user.id,id).first<string>('id')
   if(ticket){await stopJob(env,session.user.id,ticket);return reply(await service.get(id))}
   return reply(await (action==='cancel'?service.cancel(id):service.cancelBatch(id)))
  }if(action==='work')return json(requestId,200,await service.saveWork(id))}
 throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
}
