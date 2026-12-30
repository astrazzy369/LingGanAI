import app from './index'
import type {Env} from './env'
import executor from '../../scripts/model-worker'
import {hashPassword,validPassword} from '../../server/auth/password'
import {equal} from '../../server/auth/crypto'
import {readJson} from '../../server/http/body'
import {validateOrigin} from '../../server/auth/http'
import {AuthError} from '../../server/auth/errors'

type Runtime=Env & {COMMUNITY_DISK:Env["ASSETS"];COMMUNITY_SETUP_TOKEN:string;COMMUNITY_OFFLINE:string;EXECUTOR_SECRET:string}
const result=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const missing=()=>result({message:'本机社区版未提供此服务'},404)
async function setup(request:Request,env:Runtime,path:string){
 const initialized=Boolean(await env.DB.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").first())
 if(path==='/api/community/state'&&request.method==='GET')return result({initialized,offline:env.COMMUNITY_OFFLINE==='1'})
 if(path!=='/api/community/setup'||request.method!=='POST')return missing()
 if(initialized)return result({message:'管理员已创建'},409)
 validateOrigin(request,env)
 const data=await readJson(request,4096) as Record<string,unknown>
 const {token,password}=data,email=String(data.email||'').trim().toLowerCase()
 if(!env.COMMUNITY_SETUP_TOKEN||typeof token!=='string'||!equal(token.trim(),env.COMMUNITY_SETUP_TOKEN))return result({message:'请核对本次启动窗口中的初始化口令'},403)
 if(!validPassword(password)||Array.from(password).length<12||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email))return result({message:'请使用有效邮箱和 12–20 位密码'},400)
 const now=Date.now()
 const r=await env.DB.prepare("INSERT INTO users(id,email,password_hash,role,email_verified_at,created_at,updated_at,member_plan) SELECT ?,?,?,'admin',?,?,?,'basic' WHERE NOT EXISTS(SELECT 1 FROM users WHERE role='admin')")
 .bind(crypto.randomUUID(),email,await hashPassword(password),now,now,now).run()
 return r.meta.changes===1?result({initialized:true}):result({message:'管理员已创建'},409)
}
export default {
 queue(batch:Parameters<typeof app.queue>[0],env:Runtime,ctx:Parameters<typeof app.queue>[2]){return app.queue(batch,{...env,localExecutorId:undefined},ctx)},
 async fetch(request:Request,env:Runtime,ctx:{waitUntil(job:Promise<unknown>):void}){
  const {pathname:path,origin}=new URL(request.url)
  if(path.startsWith('/_executor/')){
   if(!env.EXECUTOR_SECRET||request.headers.get('authorization')!==env.EXECUTOR_SECRET)return missing()
   if(path==='/_executor/maintain'&&request.method==='POST'){
    await app.scheduled(undefined,env)
    return new Response(null,{status:204})
   }
   return executor.fetch(new Request(origin+path.slice(10),request),env,ctx)
  }
  if(!env.AUTH_ORIGINS?.split(',').includes(origin))return missing()
  if(path==='/community-source.zip'&&request.method==='GET')return env.ASSETS.fetch(request)
  if(path.startsWith('/api/community/')){
   try{return await setup(request,env,path)}
   catch(e){return e instanceof AuthError?result({message:e.message},e.status):result({message:'本机初始化失败'},500)}
  }
  if(/^\/api\/v1\/(?:admin\/)?(?:config-sync|sale-reconcile|store|recharge|membership-cards|rewards|referrals|campaigns|platform-models|site-applications|site-operations|site-visit|image-lab|marketing|platform|point-rules|member-cards|point-cards|cards|points-admin)(?:\/|$)/.test(path))return missing()
  if(['PUT','POST'].includes(request.method)&&/^\/api\/v1\/(?:assets|images?|image-creations|image-batches|full-notes|copywriting|video-jobs|commerce\/api\/(?:compose|pipeline|upload|start)|media-jobs|motion-jobs|photo-wash)(?:\/|$)/.test(path)){
   const probe=await env.COMMUNITY_DISK.fetch(new Request('http://storage.internal/'))
   if(!probe.ok||((await probe.json()) as {protected:boolean}).protected)
    return result({ok:false,error:{code:'LOCAL_STORAGE_PROTECTED',message:'存储探测异常或磁盘占用已达 85%，请先释放空间。'}},507)
  }
  const response=await app.fetch(request,{...env,localExecutorId:undefined},ctx)
  if(response.headers.get('content-type')?.includes('text/html')&&env.COMMUNITY_OFFLINE==='1'){
   const headers=new Headers(response.headers)
   headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'")
   return new Response(response.body,{headers,status:response.status})
  }
  return response
 }
}
