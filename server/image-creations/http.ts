import {memberRuns} from '../providers/member-delivery'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys,string,version} from '../business/schema'
import {chooseOption} from '../providers/image-options'
import {ImageCreationService} from './service'
export async function handleImageCreations(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),match=/^\/api\/v1\/image-creations\/(runs|requests)(?:\/([^/]+))?(?:\/(work|candidate))?$/.exec(url.pathname)
 if(!match)return null
 const session=await requireSession(request,createAuth(request,env)),service=new ImageCreationService(env,session.user.id,session.sessionId)
 if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 let result:any
 if(request.method==='GET'&&match[1]==='requests'&&match[2]&&!match[3])result=await service.request(match[2])
 else if(match[1]==='runs'){
  if(request.method==='POST'&&match[2]&&match[3]==='candidate'){
   const b=await readJson(request)
   keys(b,['current','next'])
   result=await chooseOption(env,session.user.id,session.sessionId,match[2],string(b.current,100,true),string(b.next,100,true))
  }else if(request.method==='GET'&&match[2]&&!match[3])result=await service.get(match[2])
  else if(request.method==='GET'&&!match[2]){
   const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0),taskId=url.searchParams.get('taskId')??undefined
   if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000||taskId&&taskId.length>100)throw new AuthError(400,'INVALID_PAGE','分页参数不正确')
   result=await service.list(taskId,limit,offset)
  }else if(request.method==='POST'&&!match[2]){
   const body=await readJson(request);result=await generateSingle(service,body)
  }else if(request.method==='POST'&&match[2]&&match[3]==='work'){const body=await readJson(request);keys(body,['composition']);result=await service.saveWork(match[2],body.composition)}
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 return json(requestId,result.status==='submitted'?202:200,match[3]?result:memberRuns(result))
}

export async function generateSingle(service:ImageCreationService,body:Record<string,unknown>){
   let result
   keys(body,['directPrompt','autoSave','taskId','expectedVersion','credentialVersion','modelId','mappingVersion','idempotencyKey'])
   result=await service.generate({directPrompt:body.directPrompt===true,taskId:string(body.taskId,100,true),expectedVersion:version(body.expectedVersion),credentialVersion:version(body.credentialVersion),modelId:string(body.modelId,200,true),mappingVersion:version(body.mappingVersion),idempotencyKey:string(body.idempotencyKey,100,true)})
   if(body.autoSave===true&&result.status==='succeeded'&&!result.savedWork){
    try{
     await service.saveWork(result.id,undefined,true)
     result=await service.get(result.id)
    }catch{result={...result,autoSaveFailed:true}}
   }
   return result
}
