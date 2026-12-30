import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys} from '../business/schema'
import {MediaService} from './service'
export async function handleMedia(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),match=/^\/api\/v1\/(media-jobs|motion-jobs)(?:\/((?:media|motion)-[A-Za-z0-9_-]+))?(?:\/(cancel|retry|dispatch))?$/.exec(url.pathname);if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new MediaService(env,session.user.id,session.sessionId,match[1]==='motion-jobs'?'android':'ios'),id=match[2],action=match[3]
 if(request.method==='POST'){validateOrigin(request,env);await auth.throttle('media-write',session.user.id,30,3600000);const body=await readJson(request);if(!id)return json(requestId,201,await service.create(body));if(action==='retry'){keys(body,['cover']);return json(requestId,200,await service.retry(id,body.cover))}keys(body,[]);if(action==='cancel')return json(requestId,200,await service.cancel(id));if(action==='dispatch')return json(requestId,200,await service.dispatch(id))}
 if(request.method==='GET'){if(id)return json(requestId,200,await service.get(id));const video=url.searchParams.get('videoJobId');if(!video||video.length>100)throw new AuthError(400,'INVALID_MEDIA_INPUT','请指定原视频任务');return json(requestId,200,await service.list(video))}
 throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
}
