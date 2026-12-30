import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,assertCurrentSession} from '../auth/http'
import {AuthError} from '../auth/errors'
import {json} from '../http/response'
import {notePolicy} from '../notes/cache-policy'
import {costRules} from './costs'
import {promptTrace,traceAsset} from './prompt-trace'

// Only keep the import-policy compatibility endpoint and read-only creative diagnostics.
// These URLs never accept account, price, payment or ledger mutations.
const paths=new Set(['/api/v1/points/costs','/api/v1/admin/points/note-quality',
 '/api/v1/admin/points/prompt-trace','/api/v1/admin/points/trace-asset'])

export async function handlePoints(request:Request,env:Env,requestId:string,_approval?:unknown):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname
 if(!/^\/api\/v1\/(?:admin\/)?points(?:\/|$)/.test(path))return null
 if(request.method!=='GET'||!paths.has(path))throw new AuthError(404,'NOT_FOUND','接口不存在')
 const admin=path.startsWith('/api/v1/admin/'),auth=createAuth(request,env)
 const s=await requireSession(request,auth,admin),user=s.user.id
 const run=url.searchParams.get('run')??''
 let data:unknown
 if(!admin){
  const [rules,p]=await Promise.all([costRules(env),notePolicy(env)])
  data=rules.map(r=>r.action==='note_hd'?{...r,standardDaily:p.standardDaily,standard:p.standard,hd:p.hd,sharedPrice:0}:r)
 }else if(path.endsWith('/note-quality')){
  data=await (await import('../notes/repair')).review(env,user,Number(url.searchParams.get('offset')||0),url.searchParams.get('mixed')==='1')
 }else if(path.endsWith('/prompt-trace')){
  data=await promptTrace(env,run,user)
 }else{
  const response=await traceAsset(env,run,url.searchParams.get('asset')??'',user)
  await assertCurrentSession(auth,s,true)
  return response
 }
 await assertCurrentSession(auth,s,admin)
 const result=json(requestId,200,data)
 result.headers.set('Cache-Control','private, no-store')
 return result
}
