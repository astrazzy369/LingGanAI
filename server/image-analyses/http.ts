import {memberRuns} from '../providers/member-delivery'
import {enqueueTool} from '../jobs/queue'
import {isScene} from '../../src/shared/product-creation'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {keys,string,version} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {parseSubject} from '../../src/shared/shot-settings'
import {digest} from '../auth/crypto'
import {productOrigin} from './product'
import {ImageAnalyses} from './service'
export async function handleImageAnalyses(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),match=/^\/api\/v1\/image-analyses(?:\/(requests)\/([^/]+)|\/([^/]+)(?:\/(apply))?)?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new ImageAnalyses(env,session.user.id,session.sessionId)
 if(match[3]==='product'&&!match[4]){
  if(request.method==='GET')return json(requestId,200,await productOrigin(env.DB,session.user.id,string(url.searchParams.get('assetId'),100,true)))
  if(request.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','请求方式不正确')
  validateOrigin(request,env)
  const body=await readJson(request)
  keys(body,['background','assetId','subject','operation','credentialVersion','mappingVersion','modelId'])
  const input=await productInput(env,session.user.id,body)
  if(body.background===true){
   const previous=await env.DB.prepare("SELECT id FROM provider_runs WHERE user_id=? AND idempotency_key=? AND status='succeeded'").bind(session.user.id,await digest(env.SESSION_PEPPER,'provider-idempotency',input.idempotencyKey)).first<string>('id')
   if(previous)return json(requestId,200,memberRuns(await service.runs.get(previous)))
   const active=await env.DB.prepare("SELECT id FROM studio_jobs WHERE user_id=? AND kind='vision' AND state IN ('queued','running') AND json_extract(payload,'$.fingerprint')=?").bind(session.user.id,input.idempotencyKey).first<string>('id')
   if(active)return json(requestId,202,{queueId:active})
   const latest=await env.DB.prepare("SELECT MAX(seq) AS n FROM studio_jobs WHERE user_id=? AND kind='vision' AND state IN ('cancelled','failed','stopped') AND json_extract(payload,'$.fingerprint')=?").bind(session.user.id,input.idempotencyKey).first<number>('n')
   return json(requestId,202,await enqueueTool(env,session.user.id,session.sessionId,'vision',input.idempotencyKey+'-'+(latest||0),{...body,fingerprint:input.idempotencyKey}))
  }
  await auth.throttle('provider-calls',session.user.id,30,3600000)
  const result=await service.runs.execute(input)
  return json(requestId,result.status==='submitted'?202:200,memberRuns(result))
 }
 if(request.method==='GET'){
  if(match[1])return json(requestId,200,memberRuns(await service.request(match[2])))
  if(match[3]&&!match[4])return json(requestId,200,memberRuns(await service.get(match[3])))
  if(!match[3]){const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0),assetId=url.searchParams.get('assetId')??undefined;if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000||assetId&&assetId.length>100)throw new AuthError(400,'INVALID_PAGE','分页参数不正确');return json(requestId,200,memberRuns(await service.list(limit,offset,assetId)))}
 }
 if(request.method==='POST'){
  validateOrigin(request,env);const input=await readJson(request)
  if(match[4]){keys(input,['taskId','expectedVersion']);return json(requestId,200,await service.apply(match[3],string(input.taskId,100,true),version(input.expectedVersion)))}
  if(!match[1]&&!match[3]){
   keys(input,['taskId','assetId','requirements','modelId','mappingVersion','credentialVersion','idempotencyKey'])
   const data={taskId:input.taskId===undefined?undefined:string(input.taskId,100,true),assetId:string(input.assetId,100,true),requirements:input.requirements===undefined?'':string(input.requirements,2000),modelId:string(input.modelId,200,true),credentialVersion:version(input.credentialVersion),mappingVersion:version(input.mappingVersion),idempotencyKey:string(input.idempotencyKey,100,true)}
   await auth.throttle('provider-calls',session.user.id,30,3600000)
   const result=await service.generate(data);return json(requestId,result.status==='submitted'?202:200,memberRuns(result))
  }
 }
 throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
}

export async function productInput(env:Env,user:string,body:Record<string,unknown>){
  const id=string(body.assetId,100,true),operation=body.operation
  if(operation!=='locate'&&operation!=='check')throw new AuthError(400,'INVALID_OPERATION','请指定定位或检查')
  const origin=operation==='check'?await productOrigin(env.DB,user,id):undefined
  let subject
  try{subject=origin?.subject??parseSubject(body.subject)}catch{throw new AuthError(400,'INVALID_PRODUCT','商品类目无效')}
  if(isScene(subject))throw new AuthError(400,'INVALID_PRODUCT','非商品类不支持商品定位')
  const modelId=string(body.modelId,200,true),credentialVersion=version(body.credentialVersion),mappingVersion=version(body.mappingVersion)
  const assetIds=origin?[origin.referenceId,id]:[id],feature='product-'+operation
  const variables={subject:[subject.category,subject.item].filter(Boolean).join(' / ')}
  const key=await digest(env.SESSION_PEPPER,'product-vision',JSON.stringify({feature,assetIds,variables,modelId,credentialVersion,mappingVersion}))
  const idempotencyKey='product_'+key
  return {kind:'text' as const,capability:'vision' as const,productVision:true,feature,assetIds,assetId:assetIds[0],variables,modelId,credentialVersion,mappingVersion,idempotencyKey}
}
