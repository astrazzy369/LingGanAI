import {canvasDelivery} from '../../commerce-lab/ai/delivery.mjs'
import {legacyCanvas,canvasError} from './mode'
import {workspace} from './runtime/index.mjs'
import {submitCanvas} from '../jobs/commerce'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,accessFor} from '../auth/http'
import {AuthError} from '../auth/errors'
import {skillMarket} from './skill-market'
import {readJson,readBytes} from '../http/body'
import {commerceModel,catalog} from './billing'

const base='/api/v1/commerce/'
const missing=()=>new AuthError(404,'CANVAS_NOT_FOUND','画布内容不存在')
export async function commerceHttp(req:Request,env:Env){
 const {pathname,search}=new URL(req.url)
 const legacy=legacyCanvas(env),token=env.COMMERCE_TOKEN
 if(legacy&&(!token||token.length<40))throw new AuthError(503,'CANVAS_OFF','画布服务未配置')
 const path=pathname.slice(base.length)
 if(path==='internal'){
  if(!legacy||req.method!=='POST'||req.headers.get('Authorization')!=='Bearer '+token)throw missing()
  return commerceModel(req,env)
 }
 const asset=/^assets\/[\w.-]+\.(js|css|jpg|png|webp|svg|woff2)$/.test(path)
 const receive=/^\/d\/commerce\/[\w-]{20,80}$/.test(pathname)
 const gift=/^gift\/[\w-]{20,80}(\/[\w.-]+)?$/.test(path)
 const editor=pathname==='/app/commerce/editor'
 const instance=legacy?await env.DB.prepare('SELECT instance FROM commerce_storage WHERE id=1').first<string>('instance'):'integrated'
 if(!instance)throw new AuthError(503,'CANVAS_DB','画布数据未就绪')
 const headers=new Headers(legacy?{'X-Lab-Operator':token!,'X-Commerce-DB':instance}:{})
 let context:Parameters<typeof workspace>[1]={}
 let queued:((data:Uint8Array)=>Promise<{queueId:string}|undefined>)|undefined
 const write=req.method==='POST'
 if(!['GET','HEAD','POST'].includes(req.method)||write&&!/^api\/[\w-]+$/.test(path))throw missing()
 if(!asset&&!receive&&!gift){
  if(!editor&&!/^(api\/[\w-]+(\/[\w-]+)?|file\/[\w.-]+)$/.test(path))throw missing()
  if(['api/video-bind','api/connect','api/disconnect','api/sample'].includes(path))throw missing()
  if(editor&&!req.headers.has('Cookie'))return new Response(null,{status:302,headers:{Location:'/login?redirect=%2Fapp%2Fcommerce'}})
  const auth=createAuth(req,env)
  if(write)validateOrigin(req,env)
  const s=await requireSession(req,auth)
  const modules=await accessFor(auth,s.user)
  if(path.startsWith('api/hub/'))throw missing()
  const level=s.user.role==='admin'?'editor':'member'
  if(path==='api/hub'){
   try{
    const value=await skillMarket(req,env,workspace(env,{user:s.user.id,level}),s.user,modules,write?await readJson(req,12*1024*1024):undefined)
    return Response.json(canvasDelivery(value),{headers:{'Cache-Control':'private, no-store'}})
   }catch(e){canvasError(e)}
  }
  if(!modules.includes('canvas'))throw new AuthError(403,'CANVAS_ACCESS','当前账号没有使用权限')
  const actor={modules,user:s.user.id,session:s.sessionId,live:modules.includes('live')}
  const models=path==='api/init'||write?(await catalog(env,actor,!legacy&&path==='api/init')).summary:undefined
  if(write&&['api/pipeline','api/compose','api/quote','api/start','api/batch-start','api/batch-quote','api/script'].includes(path)&&req.headers.get('X-Commerce-Quote')!==models?.profile)
   throw new AuthError(409,'CANVAS_QUOTE_CHANGED','模型绑定或费率已更新，请刷新画布后重新核对')
  if(write&&models)queued=data=>submitCanvas(env,actor.user,actor.session,path,models.profile,data)
  context={...actor,level,models}
  if(legacy)headers.set('X-Commerce',btoa(encodeURIComponent(JSON.stringify(context))))
 }
 const range=req.headers.get('Range')
 if(range)headers.set('Range',range)
 const body=write?await readBytes(req,12*1024*1024):undefined
 if(queued&&body){
  if(!legacy&&(path==='api/compose'||path==='api/pipeline')){
   try{
    const input=JSON.parse(new TextDecoder().decode(body))
    if(input?.resume!==undefined&&(path!=='api/compose'||input.resume!==true||input.confirm)||input?.stop!==undefined&&path!=='api/pipeline')
     throw new AuthError(400,'CANVAS_INPUT','请求类型不正确')
    if(input?.confirm&&!input.stop){
     const {id,revision,target,targets}=input
     const check=await workspace(env,context).post(path,{id,revision,target,targets}) as {token?:string;count?:number;cached?:boolean}
     if(check.cached)return Response.json(canvasDelivery(check),{headers:{'Cache-Control':'private, no-store'}})
     if(!check.count||input.confirm!==check.token||input.allowCloud!==check.count)throw new AuthError(409,'CANVAS_CHANGED','生成计划已变化，请重新确认')
    }
   }catch(e){canvasError(e)}
  }
  const item=await queued(new Uint8Array(body))
  if(item)return Response.json(item,{status:202,headers:{'Cache-Control':'private, no-store'}})
 }
 if(!legacy){
  if(asset||receive||editor){
   const url=new URL('/canvas-static/'+(asset?path.slice(7):receive?'receive.shell':'editor.shell'),req.url)
   const staticRes=await env.ASSETS.fetch(new Request(url))
   if(!staticRes.ok||staticRes.headers.get('Content-Type')?.includes('text/html'))throw missing()
   const h=new Headers(staticRes.headers)
   if(!asset){h.set('Content-Type','text/html; charset=utf-8');h.set('Cache-Control','private, no-store')}
   return new Response(req.method==='HEAD'?null:staticRes.body,{headers:h})
  }
  let input:unknown
  if(write)try{input=JSON.parse(new TextDecoder().decode(body))}catch{throw new AuthError(400,'CANVAS_INPUT','画布参数无效')}
  try{
   const service=workspace(env,context)
   const value=write?await service.post(path,input):await service.get(path,req)
   if(value instanceof Response)return value
   return Response.json(canvasDelivery(value),{headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}})
  }catch(e){canvasError(e)}
 }
 if(write)headers.set('Content-Type','application/json')
 const origin=env.COMMERCE_URL||''
 if(!origin)throw new AuthError(503,'CANVAS_OFF','画布服务未配置')
 let response:Response
 try{
  response=await fetch(origin+(editor||receive?'/':'/'+path)+(search==='?download'?'?download':''),{method:write?'POST':'GET',headers,body:body as BodyInit,redirect:'manual'})
 }catch(error){
  if(env.APP_ENV==='local')console.warn('COMMERCE_TRANSPORT',error instanceof Error?error.name:'offline')
  throw new AuthError(503,'CANVAS_UNAVAILABLE','画布服务暂不可用，请联系管理员检查画布服务')}
 const safe=new Headers({'Cache-Control':'private, no-store'})
 for(const k of ['content-type','content-disposition','accept-ranges','content-range']){
  const value=response.headers.get(k)
  if(value)safe.set(k,value)
 }
 return new Response(response.body,{status:response.status,headers:safe})
}
