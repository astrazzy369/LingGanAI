import {memberRuns} from '../providers/member-delivery'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys,string,version} from '../business/schema'
import {TopicRecommendationService} from './service'
export async function handleTopicRecommendations(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),match=/^\/api\/v1\/topic-recommendations\/(runs|requests)(?:\/([^/]+))?$/.exec(url.pathname)
 if(!match)return null
 const session=await requireSession(request,createAuth(request,env)),service=new TopicRecommendationService(env,session.user.id,session.sessionId)
 if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 let result:any
 if(request.method==='GET'&&match[1]==='requests'&&match[2])result=await service.request(match[2])
 else if(match[1]==='runs'){
  if(request.method==='GET'&&match[2])result=await service.get(match[2])
  else if(request.method==='GET'&&!match[2]){
   const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0),taskId=url.searchParams.get('taskId')??undefined
   if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000||taskId&&taskId.length>100)throw new AuthError(400,'INVALID_PAGE','分页参数不正确')
   result=await service.list(taskId,limit,offset)
  }else if(request.method==='POST'&&!match[2]){
   const body=await readJson(request);keys(body,['taskId','expectedVersion','credentialVersion','modelId','mappingVersion','idempotencyKey'])
   await createAuth(request,env).throttle('provider-calls',session.user.id,30,3600000)
   result=await service.generate({taskId:string(body.taskId,100,true),expectedVersion:version(body.expectedVersion),credentialVersion:version(body.credentialVersion),modelId:string(body.modelId,200,true),mappingVersion:version(body.mappingVersion),idempotencyKey:string(body.idempotencyKey,100,true)})
  }
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 return json(requestId,result.status==='submitted'?202:200,memberRuns(result))
}
