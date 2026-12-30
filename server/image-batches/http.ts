import {readAutoWash} from '../photo-wash/automatic'
import {retryResult} from './retry'
import {memberBatch} from '../providers/member-delivery'
import {stopJob} from '../jobs/control'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys,string,version} from '../business/schema'
import {ImageBatchService} from './service'
export async function handleImageBatches(request:Request,env:Env,requestId:string,taskKind:'images'|'full-note'='images'):Promise<Response|null>{
 const url=new URL(request.url);if(taskKind==='full-note'){if(!url.pathname.startsWith('/api/v1/full-notes'))return null;url.pathname=url.pathname.replace('/api/v1/full-notes','/api/v1/image-batches')}
 const match=/^\/api\/v1\/image-batches(?:\/(requests)\/([^/]+)|\/([^/]+)(?:\/(cancel|work)|\/items\/([^/]+)\/(execute|retry-plan|retry))?)?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new ImageBatchService(env,session.user.id,session.sessionId,taskKind)
 if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 let result:unknown
 if(request.method==='GET'){
  if(match[3]==='versions'&&!match[4]&&!match[5]){
   const taskId=string(url.searchParams.get('taskId'),100,true),offset=Number(url.searchParams.get('offset')??0)
   if(!Number.isInteger(offset)||offset<0||offset>100000)throw new AuthError(400,'INVALID_PAGE','分页参数不正确')
   result=await service.versions(taskId,offset,url.searchParams.get('workId'))
  }else if(match[1])result=await service.request(match[2])
  else if(match[3]&&!match[4]&&!match[5])result=await service.get(match[3])
  else if(!match[3]){const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0),taskId=url.searchParams.get('taskId')??undefined;if(!Number.isInteger(limit)||limit<1||limit>20||!Number.isInteger(offset)||offset<0||offset>100000||taskId&&taskId.length>100)throw new AuthError(400,'INVALID_PAGE','分页参数不正确');result=await service.list(taskId,limit,offset)}
 }else if(request.method==='POST'){
  const body=await readJson(request)
  if(!match[1]&&!match[3]){keys(body,['expectedCopyPoints','scenePolicy','standard','wash','reusePlan','background','taskId','expectedVersion','credentialVersion','models','idempotencyKey']);result=await service.create({expectedCopyPoints:body.expectedCopyPoints,scenePolicy:body.scenePolicy,standard:body.standard===true,wash:await readAutoWash(env,session.user.id,body.wash),reusePlan:body.reusePlan===true,taskId:string(body.taskId,100,true),expectedVersion:version(body.expectedVersion),credentialVersion:version(body.credentialVersion),models:body.models,idempotencyKey:string(body.idempotencyKey,100,true)},body.background===true)}
  else{keys(body,match[4]==='work'?['assetIds','composition']:match[6]==='execute'?['autoSave']:match[6]==='retry'?['expectedCopyPoints','revision','acknowledgeUnknown','replaceMissingText','wash']:[]);if(match[4]==='cancel'){
   const ticket=await env.DB.prepare("SELECT id FROM studio_jobs WHERE user_id=? AND result_id=? AND kind=? AND state IN ('queued','running')").bind(session.user.id,match[3],taskKind).first<string>('id')
   if(ticket){await stopJob(env,session.user.id,ticket);result=await service.get(match[3])}
   else result=await service.cancel(match[3])
  }else if(match[4]==='work')result=await service.saveWork(match[3],body.assetIds,body.composition);else if(match[6]==='retry')result=await retryResult(env,service,match[3],match[5],body.revision,body.acknowledgeUnknown,body.replaceMissingText,await readAutoWash(env,session.user.id,body.wash),body.expectedCopyPoints);else if(match[6]==='retry-plan')result=await service.retryPlan(match[3],match[5]);else if(match[6]){
   const job=await service.execute(match[3],match[5])
   result=job
   if(body.autoSave===true&&job.status==='completed'&&!job.savedWork&&job.items.every(item=>item.status==='succeeded')){
    try{
     await service.saveWork(job.id,undefined,undefined,true)
     result=await service.get(job.id)
    }catch{result={...job,autoSaveFailed:true}}
   }
  }}
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求')
 const viewOnly=match[4]==='work'||(request.method==='GET'&&!match[1]&&(!match[3]||match[3]==='versions'))
 return json(requestId,200,viewOnly?result:memberBatch(result))
}
