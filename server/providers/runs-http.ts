import {memberRun} from './member-delivery'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys,string} from '../business/schema'
import {definition} from '../prompts/engine'
import {ProviderRuns,type RunInput} from './runs'
export async function handleProviderRuns(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname,history=/^\/api\/v1\/providers\/openai\/runs(?:\/([^/]+))?$/.exec(path),debug=/^\/api\/v1\/admin\/prompts\/([^/]+)\/test$/.exec(path)
 const probe=path==='/api/v1/providers/openai/probes',text=path==='/api/v1/providers/openai/text'
 if(!history&&!debug&&!probe&&!text)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth,!!debug),runs=new ProviderRuns(env,session.user.id,session.sessionId),method=request.method
 if(!['GET','HEAD'].includes(method))validateOrigin(request,env)
 let result:Awaited<ReturnType<ProviderRuns['get']>>|Awaited<ReturnType<ProviderRuns['list']>>|undefined
 if(history&&method==='GET'){
  if(history[1])result=await runs.get(history[1])
  else{const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0);if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000)throw new AuthError(400,'INVALID_PAGE','分页参数不正确');result=await runs.list(limit,offset)}
 }else if(method==='POST'){
  const body=await readJson(request,131072),idempotencyKey=string(body.idempotencyKey,128,true)
  const credentialVersion=body.credentialVersion
  if(typeof credentialVersion!=='number'||!Number.isSafeInteger(credentialVersion)||credentialVersion<1)throw new AuthError(400,'INVALID_VERSION','请提供当前凭据版本')
  let input:RunInput
  if(probe){keys(body,['credentialVersion','modelId','capability','prompt','assetId','assetIds','imageRatio','variables','idempotencyKey']);if(typeof body.capability!=='string'||!['text','vision','image_generation','image_edit'].includes(body.capability))throw new AuthError(400,'UNSUPPORTED_CAPABILITY','该能力尚未开放');const capability=body.capability as RunInput['capability'];if(capability!=='text'&&body.variables!==undefined||!['image_edit','vision'].includes(capability)&&body.assetId!==undefined)throw new AuthError(400,'INVALID_PROBE','探测参数不适用于当前能力');if(body.assetIds!==undefined&&capability!=='image_edit'||body.imageRatio!==undefined&&!['image_generation','image_edit'].includes(capability)||body.assetIds!==undefined&&!Array.isArray(body.assetIds))throw new AuthError(400,'INVALID_PROBE','图片组合参数不适用于当前能力');input={assetIds:body.assetIds as string[]|undefined,imageRatio:body.imageRatio as string|undefined,credentialVersion,kind:'probe',capability,modelId:string(body.modelId,200,true),idempotencyKey,variables:body.variables,prompt:body.prompt===undefined?undefined:string(body.prompt,4000,true),assetId:body.assetId===undefined?undefined:string(body.assetId,100,true)}}
  else if(text){keys(body,['credentialVersion','modelId','feature','variables','idempotencyKey']);const feature=body.feature===undefined?'copywriting':string(body.feature,40,true);if(!['copywriting','optimizer'].includes(feature))throw new AuthError(400,'UNSUPPORTED_FEATURE','完整创作管线在后续阶段接入');input={credentialVersion,kind:'text',capability:'text',feature,modelId:body.modelId===undefined?undefined:string(body.modelId,200,true),variables:body.variables,idempotencyKey}}
  else if(debug){keys(body,['area','subject','credentialVersion','modelId','versionId','variables','section','idempotencyKey']);let feature:string;try{feature=decodeURIComponent(debug[1])}catch{throw new AuthError(400,'INVALID_PROMPT','功能ID不正确')}definition(feature);if(feature==='image-analysis')throw new AuthError(400,'VISION_IMAGE_REQUIRED','识图调试需要私有图片，请使用含图片的识图能力探测');input={credentialVersion,kind:'debug',promptArea:body.area===undefined?undefined:string(body.area,20,true),promptSubject:body.subject===undefined?undefined:string(body.subject,80,true),capability:'text',feature,modelId:string(body.modelId,200,true),variables:body.variables,versionId:body.versionId===undefined?undefined:string(body.versionId,200,true),section:body.section===undefined?undefined:string(body.section,40,true),idempotencyKey}}
  else throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  await auth.throttle('provider-calls',session.user.id,30,3600000)
  result=await runs.execute(input)
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 // Administrator diagnostics are specific to explicit model tests. Creation
 // history uses the same delivery format even for an administrator.
 const present=(run:Awaited<ReturnType<ProviderRuns['get']>>)=>
  session.user.role==='admin'&&!run.creation&&(run.kind==='debug'||run.kind==='probe'||run.capability==='text')?run:memberRun(run)
 const delivery='items' in result?{items:result.items.map(present),nextOffset:result.nextOffset}:present(result)
 return json(requestId,'status'in result&&result.status==='submitted'?202:200,delivery)
}
