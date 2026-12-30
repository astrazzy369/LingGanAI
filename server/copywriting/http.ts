import {copiesOf,copyIndex} from './editions'
import {handleCopyAdmin} from './admin'
import {memberRuns} from './member'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys,string,version} from '../business/schema'
import {WritingStyleProfile} from './style-profile'
import {CopywritingService} from './service'
export async function handleCopywriting(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url)
 if(url.pathname.startsWith('/api/v1/admin/'))return handleCopyAdmin(request,env,requestId)
 if(url.pathname==='/api/v1/copywriting/style-profile'){
  const session=await requireSession(request,createAuth(request,env)),profile=new WritingStyleProfile(env.DB,session.user.id,session.sessionId)
  if(request.method==='GET')return json(requestId,200,await profile.get())
  if(request.method==='PUT'){validateOrigin(request,env);return json(requestId,200,await profile.put(await readJson(request)))}
  throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 }
 const match=/^\/api\/v1\/copywriting\/(runs|requests)(?:\/([^/]+))?(?:\/(work))?$/.exec(url.pathname)
 if(!match)return null
 const session=await requireSession(request,createAuth(request,env)),service=new CopywritingService(env,session.user.id,session.sessionId)
 if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 let result:any
 if(request.method==='GET'&&match[1]==='requests'&&match[2]&&!match[3])result=await service.request(match[2])
 else if(match[1]==='runs'){
  if(request.method==='GET'&&match[2]&&!match[3])result=await service.get(match[2])
  else if(request.method==='GET'&&!match[2]){
   const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0),taskId=url.searchParams.get('taskId')??undefined
   if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000||taskId&&taskId.length>100)throw new AuthError(400,'INVALID_PAGE','分页参数不正确')
   result=await service.list(taskId,limit,offset)
  }else if(request.method==='POST'&&!match[2]){
   const body=await readJson(request);result=await generateCopy(service,body,createAuth(request,env))
  }else if(request.method==='POST'&&match[2]&&match[3]==='work'){const body=await readJson(request);keys(body,['index']);result=await service.saveWork(match[2],copyIndex(body.index))}
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 return json(requestId,result.status==='submitted'?202:200,match[3]?result:memberRuns(result))
}

export async function generateCopy(service:CopywritingService,body:Record<string,unknown>,auth:import('../auth/service').AuthService){
   let result
   keys(body,['autoSave','expectedPoints','taskId','expectedVersion','credentialVersion','modelId','mappingVersion','idempotencyKey','retry'])
   let retry:{runId:string;index:number;target:'title'|'body'|'topics'|'all'}|undefined
   if(body.retry!==undefined){if(!body.retry||typeof body.retry!=='object'||Array.isArray(body.retry))throw new AuthError(400,'INVALID_RECORD','重试参数不正确');const value=body.retry as Record<string,unknown>;keys(value,['runId','target','index']);if(typeof value.target!=='string'||!['title','body','topics','all'].includes(value.target))throw new AuthError(400,'INVALID_RECORD','重试目标不正确');retry={index:copyIndex(value.index),runId:string(value.runId,100,true),target:value.target as 'title'|'body'|'topics'|'all'}}
   await auth.throttle('provider-calls',service.userId,30,3600000)
   if(body.expectedPoints!==undefined&&(!Number.isSafeInteger(body.expectedPoints)||Number(body.expectedPoints)<0))throw new AuthError(400,'INVALID_RECORD','文案报价无效')
   result=await service.generate({retry,expectedPoints:body.expectedPoints as number|undefined,taskId:string(body.taskId,100,true),expectedVersion:version(body.expectedVersion),credentialVersion:version(body.credentialVersion),modelId:string(body.modelId,200,true),mappingVersion:version(body.mappingVersion),idempotencyKey:string(body.idempotencyKey,100,true)})
   if(body.autoSave===true&&result.status==='succeeded'&&(!result.savedWork||result.editions?.some(e=>!e.savedWork))){
    try{
     const runId=result.id
     const results=await Promise.allSettled(copiesOf(result.result).map((_,i)=>service.saveWork(runId,i)))
     if(results.some(r=>r.status==='rejected'))throw Error('部分文案未保存')
     result=await service.get(result.id)
    }catch{result={...result,autoSaveFailed:true}}
   }
   return result
}
