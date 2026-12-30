import type {Env} from '../../src/worker/env'
import {createAuth,requireModule,requireSession,validateOrigin,assertCurrentSession} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {readJson} from '../http/body'
import {keys,version} from '../business/schema'
import {origin,integer} from './schema'
import {InspirationTemplates} from './service'
import {candidates,candidateImage,review} from './candidates'
import {useTemplate} from './use'
export {cleanupTemplateMedia} from './cleanup'
export async function handleInspirationTemplates(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),match=/^\/api\/v1\/(admin\/)?inspiration-templates(?:\/([^/]+))?(?:\/(favorite|view|use|images|category)(?:\/(\d+))?)?$/.exec(url.pathname)
 const category=/^\/api\/v1\/admin\/inspiration-templates\/categories\/([^/]+)$/.exec(url.pathname)
 const candidate=/^\/api\/v1\/admin\/inspiration-templates\/candidates(?:\/([a-f0-9]{24})\/(review|images\/([0-9])))?$/.exec(url.pathname)
 if(candidate){
  const auth=createAuth(request,env),session=await requireSession(request,auth,true)
  const service=new InspirationTemplates(env,session.user.id,session.sessionId,true)
  const note=candidate[1]
  let result
  if(!note&&request.method==='GET')result=await candidates(service,url)
  else if(note&&candidate[3]!==undefined&&request.method==='GET')return candidateImage(service,note,Number(candidate[3]),url.searchParams.get('revision')??'')
  else if(note&&candidate[2]==='review'&&request.method==='POST'){
   validateOrigin(request,env)
   result=await review(service,note,await readJson(request))
  }else throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  await assertCurrentSession(auth,session,true)
  return json(requestId,200,result)
 }
 if(!match&&!category)return null
 if(category){if(request.method!=='PATCH')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式');validateOrigin(request,env);const auth=createAuth(request,env),session=await requireSession(request,auth,true),service=new InspirationTemplates(env,session.user.id,session.sessionId,true);const result=await service.categorySave(await readJson(request),category[1]);return json(requestId,200,result)}
 if(!match)return null
 const admin=Boolean(match[1]),id=match[2],action=match[3],method=request.method
 if(!['GET','HEAD'].includes(method))validateOrigin(request,env)
 const gallerySave=!admin&&!action&&!!id&&((id==='maintenance'&&method==='POST')||method==='PATCH')
 const requiresAdmin=admin||gallerySave||method==='DELETE'
 const auth=createAuth(request,env),session=await requireSession(request,auth,requiresAdmin)
 const service=new InspirationTemplates(env,session.user.id,session.sessionId,requiresAdmin)
 let result:unknown
 // Category IDs use the same third path slot as template actions.
 if(admin&&id==='shuffle'&&!action&&method==='POST'){
  await assertCurrentSession(auth,session,true)
  result=await env.DB.prepare('UPDATE gallery_order SET seed=seed%999999+1 WHERE id=1 RETURNING seed').first()
 }else if(admin&&id==='publish-import'&&!action&&method==='POST'){
  result=await service.publishImport(await readJson(request))
 }else if(id==='categories'){
  if(method==='GET'&&!action)result={...await service.categories(),canMaintain:session.user.role==='admin',canAddTitles:session.user.role==='admin'||await service.canAddTitles()}
  else if(admin&&method==='POST'&&!action)result=await service.categorySave(await readJson(request))
 }else if(!admin&&id&&action==='category'&&match[4]===undefined&&method==='PUT'){
  result=await service.classify(id,await readJson(request))
 }else if(gallerySave){
  result=await service.save(await readJson(request,512*1024),method==='POST'?undefined:id,true)
 }else if(!id){if(method==='GET')result=await service.collection(url);else if(admin&&method==='POST')result=await service.save(await readJson(request,512*1024))}
 else if(admin&&!action&&method==='PATCH')result=await service.save(await readJson(request,512*1024),id)
 else if(admin&&!action&&method==='DELETE'){const input=await readJson(request);keys(input,['expectedVersion']);result=await service.remove(id,version(input.expectedVersion))}
 else if(!action&&method==='GET')result=await service.card(id,admin?'public':origin(url.searchParams.get('origin')??undefined),true)
 else if(action==='images'&&method==='GET'&&match[4]!==undefined)return service.image(id,integer(Number(match[4]),0,0,9),version(Number(url.searchParams.get('version'))),url.searchParams.get('preview')==='640',request.headers.get('X-LG-Preview'))
 else if(!admin&&action==='favorite'&&method==='PUT'){const input=await readJson(request);keys(input,['origin','favorite']);if(typeof input.favorite!=='boolean')throw new AuthError(400,'INVALID_TEMPLATE','收藏状态不正确');result=await service.state(id,origin(input.origin),'favorite',input.favorite)}
 else if(!admin&&action==='view'&&method==='POST'){const input=await readJson(request);keys(input,['origin']);result=await service.state(id,origin(input.origin),'view')}
 else if(!admin&&action==='use'&&method==='POST'){
  const input=await readJson(request)
  await requireModule(auth,session,input.kind==='full-note'?'fullNote':'images')
  result=await useTemplate(env,session.user.id,session.sessionId,id,input)
 }
 if(result===undefined)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
 await assertCurrentSession(auth,session,requiresAdmin)
 return json(requestId,200,result)
}
