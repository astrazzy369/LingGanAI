import {readAutoWash} from '../photo-wash/automatic'
import {memberEdit} from '../providers/member-delivery'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys,string,version} from '../business/schema'
import {modelId} from '../providers/openai'
import {FullNoteEdits} from './service'
import {target} from './schema'
export async function handleFullNoteEdits(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),prefix=url.pathname.startsWith('/api/v1/image-work-edits')?'image-work-edits':url.pathname.startsWith('/api/v1/copywriting-work-edits')?'copywriting-work-edits':'full-note-edits',workKind=prefix==='image-work-edits'?'image':prefix==='copywriting-work-edits'?'copywriting':'note';url.pathname=url.pathname.replace('/api/v1/'+prefix,'/api/v1/full-note-edits');const match=/^\/api\/v1\/full-note-edits(?:\/(requests)\/([^/]+)|\/(works)\/([^/]+)(?:\/(target|content|reference|images|replace-image))?|\/([^/]+)(?:\/(execute|apply|cancel))?)?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth),service=new FullNoteEdits(env,session.user.id,session.sessionId,workKind);if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 let result:unknown
 if(request.method==='GET'){
  if(match[1])result=await service.request(match[2]);else if(match[3]&&match[5]==='reference')result=await service.reference(match[4]);else if(match[3]&&!match[5])result=await service.work(match[4]);else if(match[6]&&!match[7])result=await service.get(match[6]);else if(!match[1]&&!match[3]&&!match[6]){const workId=string(url.searchParams.get('workId'),100,true),offset=Number(url.searchParams.get('offset')??0);if(!Number.isInteger(offset)||offset<0||offset>100000)throw new AuthError(400,'INVALID_PAGE','分页参数不正确');result=await service.list(workId,offset)}
 }else if(request.method==='POST'||request.method==='PATCH'){
  const body=await readJson(request,match[5]==='content'?131072:65536)
  if(request.method==='PATCH'&&match[5]==='replace-image'){keys(body,['slot','assetId','expectedRevision']);const chosen=target('image',body.slot);result=await service.replaceImage(match[4],chosen.slot!,string(body.assetId,100,true),version(body.expectedRevision))}
  else if(request.method==='PATCH'&&match[5]==='images'){keys(body,['assetIds','expectedRevision','liveImageIds']);result=await service.images(match[4],body.assetIds,version(body.expectedRevision),body.liveImageIds)}
  else if(request.method==='PATCH'&&match[5]==='content'){keys(body,['fields']);result=await service.content(match[4],body.fields)}
  else if(request.method==='PATCH'&&match[5]==='target'){keys(body,['target','expectedRevision','value']);const selected=target(body.target);result=await service.patch(match[4],selected.name,version(body.expectedRevision),body.value)}
  else if(request.method==='POST'&&!match[1]&&!match[3]&&!match[6]){keys(body,['workId','target','slot','selection','repairAssetId','expectedRevision','credentialVersion','modelId','mappingVersion','instructions','idempotencyKey']);const selected=target(body.target,body.slot);result=await service.create({workId:string(body.workId,100,true),target:selected.name,...(body.repairAssetId===undefined?{}:{repairAssetId:string(body.repairAssetId,100,true)}),...(Object.hasOwn(body,'selection')?{selection:body.selection}:{}),...(selected.slot===null?{}:{slot:selected.slot}),expectedRevision:version(body.expectedRevision),credentialVersion:version(body.credentialVersion),modelId:modelId(body.modelId),mappingVersion:version(body.mappingVersion),instructions:string(body.instructions,2000,true),idempotencyKey:string(body.idempotencyKey,100,true)})}
  else if(request.method==='POST'&&match[7]){keys(body,match[7]==='execute'?['background','wash']:[]);if(match[7]==='execute'){result=body.background===true?await service.enqueue(match[6],await readAutoWash(env,session.user.id,body.wash)):await service.execute(match[6])}else if(match[7]==='apply')result=await service.apply(match[6]);else result=await service.cancel(match[6])}
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求')
 const workOrList=match[3]||match[7]==='apply'||(request.method==='GET'&&!match[1]&&!match[6])
 return json(requestId,200,workOrList?result:memberEdit(result))
}
