import type {Env} from '../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from './auth/http'
import {validSessionSql} from './auth/repository'
import {AuthError} from './auth/errors'
import {string,version,keys} from './business/schema'
import {readJson} from './http/body'
import {json} from './http/response'
import {decodeCover} from './announcements'

const invalid=()=>new AuthError(400,'INVALID_RECORD','请核对教程标题、步骤、图片及排序')
const limit=5*1024*1024
export async function helpCenter(request:Request,env:Env,requestId:string){
 const m=/^\/api\/v1\/(admin\/)?help(?:\/([a-z0-9-]{1,40})(?:\/image\/([a-f0-9-]{36}))?)?$/.exec(new URL(request.url).pathname)
 if(!m)return null
 const admin=!!m[1],id=m[2],image=m[3],auth=createAuth(request,env)
 const session=await requireSession(request,auth,admin),db=env.DB
 const where=admin?'1':'published=1'
 if(request.method==='GET'&&!id){
  const rows=await db.prepare('SELECT * FROM studio_help WHERE '+where+' ORDER BY position,id').all<{id:string;content:string;version:number;position:number;published:number}>()
  await assertCurrentSession(auth,session,admin)
  return json(requestId,200,{items:rows.results.map(r=>({id:r.id,...JSON.parse(r.content),...(admin?{version:r.version,position:r.position,published:!!r.published}:{})}))})
 }
 if(request.method==='GET'&&image){
  const content=await db.prepare('SELECT content FROM studio_help WHERE id=? AND '+where).bind(id).first<string>('content')
  const obj=content&&JSON.parse(content).steps.some((s:{image:string})=>s.image===image)?await env.MEDIA.get('help/'+id+'/'+image):null
  if(!obj)throw new AuthError(404,'NOT_FOUND','截图不可用')
  await assertCurrentSession(auth,session,admin)
  return new Response(obj.body as unknown as ReadableStream<Uint8Array<ArrayBuffer>>,{headers:{'Content-Type':obj.httpMetadata?.contentType??'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
 }
 if(!admin||image||request.method!==(id?'PATCH':'POST'))throw new AuthError(405,'METHOD_NOT_ALLOWED','此操作不可用')
 validateOrigin(request,env)
 const data=await readJson(request,limit)
 keys(data,['topic','title','intro','path','tip','position','published','steps','expectedVersion'])
 const {position,published,steps}=data
 if(typeof position!=='number'||!Number.isInteger(position)||position<0||position>9999||typeof published!=='boolean'||!Array.isArray(steps)||steps.length<1||steps.length>20)throw invalid()
 const key=id||crypto.randomUUID(),v=id?version(data.expectedVersion):0
 const previous=id?await db.prepare('SELECT content FROM studio_help WHERE id=? AND version=?').bind(id,v).first<string>('content'):null
 const conflict=()=>new AuthError(409,'VERSION_CONFLICT','教程已在别处更新，请刷新后再编辑')
 if(id&&!previous)throw conflict()
 const prior:string[]=previous?JSON.parse(previous).steps.map((s:{image:string})=>s.image):[]
 const uploads=new Map<string,ReturnType<typeof decodeCover>>()
 const content={topic:string(data.topic,30,true),title:string(data.title,90,true),intro:string(data.intro,600),tip:string(data.tip,600),path:string(data.path,100),steps:steps.map(s=>{
  if(!s||typeof s!=='object')throw invalid()
  keys(s,['title','text','image'])
  let ref=s.image
  if(typeof ref!=='string')throw invalid()
  if(ref.startsWith('data:')){
   const uid=crypto.randomUUID()
   uploads.set(uid,decodeCover(ref));ref=uid
  }else if(ref&&!prior.includes(ref))throw invalid()
  return {title:string(s.title,100,true),text:string(s.text,1200,true),image:ref}
 })}
 if(content.path&&!/^\/app\/[a-z0-9/-]+$/.test(content.path))throw invalid()
 const now=Date.now(),guard=[session.sessionId,session.user.id,now],values=[JSON.stringify(content),position,Number(published),now,key]
 const save=id?db.prepare('UPDATE studio_help SET content=?,position=?,published=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND '+validSessionSql(true)).bind(...values,v,...guard)
 :db.prepare('INSERT INTO studio_help(content,position,published,updated_at,id) SELECT ?,?,?,?,? WHERE '+validSessionSql(true)).bind(...values,...guard)
 const asset=(uid:string)=>'help/'+key+'/'+uid
 const remove=async(ids:string[])=>{for(const uid of ids)await env.MEDIA.delete(asset(uid)).catch(()=>{})}
 for(const [uid,file] of uploads)await env.MEDIA.put(asset(uid),file.bytes,{httpMetadata:{contentType:file.type}})
 const [result]=await db.batch([save,db.prepare('INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),session.user.id,'help_updated',key,JSON.stringify({published,version:v+1}),now,now+180*86400000)])
 if(!result.meta.changes){await remove([...uploads.keys()]);throw conflict()}
 await remove(prior.filter(uid=>uid.length===36&&!content.steps.some(s=>s.image===uid)))
 return json(requestId,200,{id:key})
}
