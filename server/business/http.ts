import {taskModule} from '../../shared/module-access'
import type { Env } from '../../src/worker/env'
import { accessFor,createAuth,requireSession,requireModule,validateOrigin } from '../auth/http'
import { AuthError } from '../auth/errors'
import { json } from '../http/response'
import { readJson } from '../http/body'
import { resources,parseRecord,version,keys,type Resource } from './schema'
import {withArchiveImages} from './archive-images'
import {optionGallery} from '../providers/image-options'
import {workGallery} from './work-gallery'
import { BusinessRepository } from './repository'
export async function handleBusiness(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),match=/^\/api\/v1\/(products|works|inspiration-posts|activities|topics|tasks|drafts|workspace)(?:\/([^/]+))?(?:\/(restore|copy))?$/.exec(url.pathname)
 if(!match)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth,match[1]==='activities'&&request.method!=='GET')
 if(!['GET','HEAD'].includes(request.method))validateOrigin(request,env)
 const method=request.method,group=match[1],id=match[2],action=match[3]
 let owner=session.user.id
 if(group==='activities'){
  if(session.user.role!=='admin'&&(method!=='GET'||url.searchParams.get('trash')==='1'))
   throw new AuthError(403,'FORBIDDEN','仅管理员可以管理活动公告')
  if(id){
   const row=await env.DB.prepare("SELECT user_id FROM activities WHERE id=? AND id GLOB 'promo-*' AND (deleted_at IS NULL OR ?=1)").bind(id,Number(session.user.role==='admin')).first<{user_id:string}>()
   if(!row)throw new AuthError(404,'NOT_FOUND','活动不存在')
   owner=row.user_id
  }
 }
 const repo=new BusinessRepository(env.DB,owner,session.sessionId)
 if(group==='works'&&id==='candidates'&&!action&&method==='GET')
  return json(requestId,200,await optionGallery(env,session.user.id,Number(url.searchParams.get('page')||0)))
 const body=()=>readJson(request,group==='tasks'||group==='drafts'?131072:65536)
 async function permittedTask(taskId:string){
  const task=await repo.workspaceTask(taskId)
  await requireModule(auth,session,taskModule(task.kind))
  return task
 }
 async function editableRecord(resource:Resource,input:Record<string,unknown>){
  const record=parseRecord(resource,input)
  if(resource==='products'){
   const brand=record.data.brandId
   if(brand){
    await requireModule(auth,session,'brandBook')
    if(!await env.DB.prepare('SELECT 1 FROM product_brands WHERE user_id=? AND id=?').bind(owner,brand).first())throw new AuthError(404,'NOT_FOUND','品牌不可用')
   }
   if((record.data.variants as unknown[])?.length)await requireModule(auth,session,'productVariants')
  }
  if(resource==='tasks'){
   if(id)await permittedTask(id)
   if(record.data.productSku){
    await requireModule(auth,session,'productVariants')
    const product=await repo.get('products',String(record.data.productId))
    const variant=(product.data.variants as import('../../shared/content-plans').Variant[]|undefined)?.find(v=>v.sku===record.data.productSku)
    const photo=(record.data.imageOptions as {productAssetId?:string}|undefined)?.productAssetId
    if(product.deletedAt||!variant||photo&&!variant.assetIds.includes(photo))throw new AuthError(409,'SKU_CHANGED','款式或参考图已调整，请重新选择')
    if(product.data.brandId)await requireModule(auth,session,'brandBook')
   }
   await requireModule(auth,session,taskModule(record.kind))
  }
  return record
 }
 let result:unknown,status=200
 if(group==='workspace'&&!id){
  if(method==='GET'){
   const workspace=await repo.workspace()
   if(workspace.activeTaskId){
    try{await permittedTask(workspace.activeTaskId)}catch(error){
     if(!(error instanceof AuthError)||![403,404].includes(error.status))throw error
     workspace.activeTaskId=null
    }
   }
   result=workspace
  }
  else if(method==='PATCH'){const input=await body();keys(input,['activeTaskId','expectedVersion']);if(input.activeTaskId!==null&&typeof input.activeTaskId!=='string'||!Number.isSafeInteger(input.expectedVersion)||Number(input.expectedVersion)<0)throw new AuthError(400,'INVALID_WORKSPACE','工作区参数不正确');if(typeof input.activeTaskId==='string')await permittedTask(input.activeTaskId);result=await repo.activate(input.activeTaskId as string|null,input.expectedVersion as number)}
 }else if(group==='drafts'&&id&&!action){
  if(method==='GET')result=await permittedTask(id)
  else if(method==='PUT'){const input=await body();result=await repo.update('tasks',id,await editableRecord('tasks',input),version(input.expectedVersion))}
 }else if(group in resources){
  const resource=group as Resource
  if(!id&&method==='GET'){
   const limit=Number(url.searchParams.get('limit')??20),offset=Number(url.searchParams.get('offset')??0),q=url.searchParams.get('q')??'',trash=url.searchParams.get('trash')==='1'
   if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000||q.length>100)throw new AuthError(400,'INVALID_PAGE','分页或搜索参数不正确')
   const kind=url.searchParams.get('kind')||undefined,fileStatus=url.searchParams.get('fileStatus')||undefined
   if(kind&&(resource!=='works'&&resource!=='tasks'||!(resource==='tasks'?['images','copywriting','full-note','live','topics']:['note','image','copywriting','live']).includes(kind))||fileStatus&&(resource!=='works'||!['available','expired','none'].includes(fileStatus)))throw new AuthError(400,'INVALID_FILTER','不支持的筛选条件')
   let taskKinds:string[]|undefined
   if(resource==='tasks'){
    const access=await accessFor(auth,session.user)
    taskKinds=['images','copywriting','full-note','topics','live'].filter(k=>access.includes(taskModule(k)))
   }
   if(resource==='works'&&url.searchParams.get('view')==='gallery'){
    const sort=url.searchParams.get('sort')??'updated'
    if(!['updated','created','name'].includes(sort))throw new AuthError(400,'INVALID_FILTER','作品排序不受支持')
    result=await workGallery(env.DB,session.user.id,{limit,offset,q,trash,kind,fileStatus,sort:sort as 'updated'|'created'|'name'})
   }else result=await repo.list(resource,{limit,offset,q,trash,kind,fileStatus,taskKinds})
  }else if(!id&&method==='POST'){result=await withArchiveImages(env,session.user.id,resource,await editableRecord(resource,await body()),record=>repo.create(resource,record,url.searchParams.get('entry')==='capture'?'capture':'creation'));status=201}
  else if(id&&!action&&method==='GET')result=resource==='tasks'?await permittedTask(id):await repo.get(resource,id)
  else if(id&&!action&&method==='PATCH'){const input=await body();result=await withArchiveImages(env,session.user.id,resource,await editableRecord(resource,input),record=>repo.update(resource,id,record,version(input.expectedVersion)))}
  else if(id&&(method==='DELETE'&&!action||method==='POST'&&action)){
   const input=await body();keys(input,['expectedVersion']);const expected=version(input.expectedVersion)
   if(resource==='tasks')await permittedTask(id)
   result=action==='copy'?await repo.copy(resource,id,expected):await repo.trash(resource,id,expected,action==='restore');if(action==='copy')status=201
  }
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 return json(requestId,status,result)
}
