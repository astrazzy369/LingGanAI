import type { Env } from '../../src/worker/env'
import { createAuth,requireSession,validateOrigin } from '../auth/http'
import { AuthError } from '../auth/errors'
import { json } from '../http/response'
import { readJson } from '../http/body'
import { keys } from '../business/schema'
import {washStatus} from './wash-status'
import {limited} from '../admin/traffic'
import { AssetService } from './service'
export async function handleAssets(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),match=/^\/api\/v1\/assets(?:\/([^/]+))?(?:\/(upload|complete|download))?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),method=request.method,id=match[1],action=match[2]
 if(!['GET','HEAD'].includes(method))validateOrigin(request,env,action!=='upload')
 if(action==='download'&&method==='GET'){
  const inline=url.searchParams.get('inline')==='1'
  const wait=env.HK_TRAFFIC?.limited((inline?'inline:':'download:')+session.user.id,inline?1200:180)
  if(wait)return limited(wait)
 }
 const service=new AssetService(env,session.user.id)
 let result:unknown,status=200
 if(id==='metadata'&&!action&&method==='GET'){
  const ids=url.searchParams.getAll('id')
  if(!ids.length||ids.length>20||ids.some(key=>!/^[a-zA-Z0-9_-]{1,100}$/.test(key)))throw new AuthError(400,'INVALID_IDS','素材编号无效')
  return json(requestId,200,await service.metadata(ids))
 }
 if(id==='wash-status'&&!action&&method==='GET')return json(requestId,200,await washStatus(env,session.user.id,url))
 if(id==='upload-intents'&&!action&&method==='POST'){await auth.throttle('upload-user',session.user.id,60,600000);result=await service.intent(await readJson(request));status=201}
 else if(!id&&method==='GET'){
  const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0)
  if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000)throw new AuthError(400,'INVALID_PAGE','分页参数不正确')
  result=await service.list(limit,offset)
 }else if(id&&action==='download'&&['GET','HEAD'].includes(method))return service.download(id,url.searchParams.get('inline')==='1',url.searchParams.get('preview')==='640',request.headers.get('X-LG-Preview'))
 else if(id&&action==='upload'&&method==='PUT')result=await service.upload(id,request)
 else if(id&&action==='complete'&&method==='POST'){keys(await readJson(request),[]);result=await service.complete(id)}
 else if(id&&!action&&method==='GET')result=service.public(await service.row(id))
 else if(id&&!action&&method==='DELETE'){const input=await readJson(request);keys(input,['expectedVersion']);result=await service.remove(id,input.expectedVersion)}
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 return json(requestId,status,result)
}
