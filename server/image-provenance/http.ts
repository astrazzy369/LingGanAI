import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys} from '../business/schema'
import {detectionConfig} from './providers'
import {ProvenanceService} from './service'
export async function handleImageProvenance(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),m=/^\/api\/v1\/image-provenance(?:\/(config|[a-f0-9-]{36}))?(?:\/(openai|google|manual|download))?$/.exec(url.pathname);if(!m)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new ProvenanceService(env,session.user.id,session.sessionId),id=m[1],action=m[2]
 if(request.method==='GET'){
  if(id==='config'&&!action)return json(requestId,200,{...detectionConfig(env),localTimeoutMs:await waitMs(env,'localDetection'),fetchTimeoutMs:await waitMs(env,'detectionFetch')})
  if(id&&action==='download')return service.download(id)
  if(!action){const offset=Number(url.searchParams.get('offset')??0),asset=url.searchParams.get('assetId')??undefined;if(!Number.isInteger(offset)||offset<0||offset>100000||asset&&asset.length>100)throw new AuthError(400,'INVALID_PAGE','分页参数不正确');return json(requestId,200,id?await service.get(id):await service.list(asset,offset))}
 }
 if(request.method==='POST'){
  validateOrigin(request,env);await auth.throttle('provenance-write',session.user.id,240,600000);const body=await readJson(request,32768)
  if(!id&&!action)return json(requestId,201,await service.create(body))
  if(id&&['openai','google'].includes(action??'')){keys(body,['expectedVersion','consent']);if(!Number.isInteger(body.expectedVersion))throw new AuthError(400,'INVALID_VERSION','报告版本不正确');await auth.throttle('provenance-'+action,session.user.id,60,3600000);return json(requestId,200,await service.external(id,action as 'openai'|'google',body.expectedVersion,body.consent))}
  if(id&&action==='manual'){keys(body,['expectedVersion','result']);if(!Number.isInteger(body.expectedVersion))throw new AuthError(400,'INVALID_VERSION','报告版本不正确');return json(requestId,200,await service.manual(id,body.expectedVersion,body.result))}
 }
 throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
}
