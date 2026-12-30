import release from '../src/shared/release.json'
import type {Env} from '../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from './auth/http'
import {validSessionSql} from './auth/repository'
import {AuthError} from './auth/errors'
import {keys,string,version,safeUrl} from './business/schema'
import {readJson} from './http/body'
import {json} from './http/response'
import {imageSignature} from './assets/service'
import {imageDimensions} from './providers/image-dimensions'

const invalid=(message:string)=>new AuthError(400,'INVALID_RECORD',message)
const conflict=()=>new AuthError(409,'VERSION_CONFLICT','内容已变动，请重新读取最新版本')
function label(value:unknown){
 const v=string(value,24,true).toUpperCase()
 if(!/^V\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v))throw invalid('请输入完整的用户版本号，例如 V0.1.0')
 return v
}
function actions(raw:unknown,limit:number){
 if(!Array.isArray(raw)||raw.length>limit)throw invalid('请检查链接和按钮数量')
 return raw.map((item:unknown)=>{
  if(!item||typeof item!=='object'||Array.isArray(item))throw invalid('请填写链接名称和地址')
  const o=item as Record<string,unknown>
  keys(o,['label','url'])
  const name=string(o.label,60,true),href=string(o.url,2048,true)
  if(/[\x00-\x20\\]/.test(href))throw invalid('请使用有效的网址')
  if(href.startsWith('/app/')&&new URL(href,'https://app.invalid').pathname.startsWith('/app/'))return {label:name,url:href}
  return {label:name,url:safeUrl(href)}
 })
}
export function decodeCover(raw:unknown){
 if(typeof raw!=='string')throw invalid('请上传图片')
 const m=/^data:(image\/(?:jpeg|png|webp));base64,/.exec(raw)
 if(!m)throw invalid('仅支持 JPG、PNG 和 WebP')
 let bytes:Uint8Array
 try{bytes=Uint8Array.from(atob(raw.slice(m[0].length)),c=>c.charCodeAt(0))}catch{throw invalid('图片无法读取')}
 const dimensions=imageDimensions(bytes,m[1])
 if(!imageSignature(bytes,m[1])||!dimensions||dimensions.width*dimensions.height>24000000||bytes.length>3*1024*1024)throw invalid('图片无效或超过 3 MB、2400 万像素限制')
 return {bytes,type:m[1]}
}
const filters:Record<string,string>={
 all:'1',notices:"category<>'update' AND placement<>'only'",updates:"category='update' AND placement<>'only'",
 popups:"placement IN ('both','only')"
}
export async function announcements(request:Request,env:Env,requestId:string){
 const url=new URL(request.url)
 const match=/^\/api\/v1\/(admin\/)?announcements(?:\/(version|[a-f0-9-]{36})(\/image)?)?$/.exec(url.pathname)
 if(!match)return null
 const admin=!!match[1],id=match[2],auth=createAuth(request,env)
 const session=await requireSession(request,auth,admin),db=env.DB,user=session.user.id,now=Date.now()
 const guard=[session.sessionId,user,now]
 const respond=async(data:unknown)=>{await assertCurrentSession(auth,session,admin);return json(requestId,200,data)}
 const audit=(action:string,target:string,meta:object)=>db.prepare('INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1')
  .bind(crypto.randomUUID(),user,action,target,JSON.stringify(meta),now,now+180*86400000)
 if(id==='version'){
  if(request.method==='GET'){
   const row=await db.prepare("SELECT json_extract(value_json,'$.label') label,version FROM system_settings WHERE key='home.public-version'").first<{label:string;version:number}>()
   // Follow the community build only for the untouched installation default.
   const display=!row||(row.version===1&&row.label==='V0.2.0')?'V'+release.version:row.label
   return respond(admin&&row?{...row,label:display}:{label:display})
  }
  if(!admin||request.method!=='PATCH')throw new AuthError(405,'METHOD_NOT_ALLOWED','不可修改')
  validateOrigin(request,env)
  const b=await readJson(request,1024)
  keys(b,['label','expectedVersion'])
  const next=label(b.label),current=version(b.expectedVersion)
  const [saved]=await db.batch([db.prepare("UPDATE system_settings SET value_json=?,version=version+1,updated_at=? WHERE key='home.public-version' AND version=? AND "+validSessionSql(true))
   .bind(JSON.stringify({label:next}),now,current,...guard),audit('home_version_updated','home.public-version',{label:next})])
  if(!saved.meta.changes)throw conflict()
  return respond({label:next,version:current+1})
 }
 if(match[3]){
  if(request.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','图片仅供读取')
  const key=await db.prepare('SELECT cover_key FROM studio_announcements WHERE id=?'+(admin?'':' AND published_at IS NOT NULL')).bind(id).first<string>('cover_key')
  const obj=key?.startsWith('home-notices/'+id+'/')?await env.MEDIA.get(key):null
  if(!obj)throw new AuthError(404,'NOT_FOUND','图片不可用')
  await assertCurrentSession(auth,session,admin)
  return new Response(obj.body as unknown as ReadableStream<Uint8Array<ArrayBuffer>>,{headers:{'Content-Type':obj.httpMetadata?.contentType??'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
 }
 if(request.method==='GET'&&!id){
  const offset=Number(url.searchParams.get('offset')??0),feed=url.searchParams.get('feed')??'all'
  if(!Number.isSafeInteger(offset)||offset<0||!Object.hasOwn(filters,feed))throw invalid('页码或内容类型不正确')
  const {results}=await db.prepare("SELECT id,title,body,category,pinned,placement,details,cover_key IS NOT NULL AS cover,published_at AS publishedAt,updated_at AS updatedAt"+
   (admin?',version':'')+' FROM studio_announcements WHERE '+filters[feed]+
   (admin?' ORDER BY updated_at DESC,id':' AND published_at IS NOT NULL ORDER BY pinned DESC,(id=\'b3230000-8510-4767-8a19-180000000001\') DESC,published_at DESC,id')+' LIMIT 21 OFFSET ?').bind(offset).all()
  const items=results.slice(0,20).map(({details,cover,...row})=>({
   ...row,...JSON.parse(String(details)),image:cover?url.pathname+'/'+row.id+'/image?v='+row.updatedAt:''
  }))
  return respond({items,nextOffset:results.length>20?offset+20:null})
 }
 if(!admin||request.method!==(id?'PATCH':'POST'))throw new AuthError(405,'METHOD_NOT_ALLOWED','此操作不可用')
 validateOrigin(request,env)
 const input=await readJson(request,5*1024*1024)
 keys(input,['title','body','category','pinned','published','placement','image','links','buttons','release',...(id?['expectedVersion']:[])])
 const title=string(input.title,100,true),body=string(input.body,12000,true),category=string(input.category,12,true)
 const placement=string(input.placement??'inline',8,true)
 if(!['inline','both','only'].includes(placement)||!['notice','update','guide'].includes(category)||typeof input.published!=='boolean'||typeof input.pinned!=='boolean')throw invalid('请核对公告设置')
 const details=JSON.stringify({links:actions(input.links??[],8),buttons:actions(input.buttons??[],3),release:category==='update'&&input.release?label(input.release):''})
 const target=id??crypto.randomUUID(),expected=id?version(input.expectedVersion):0
 const prior=id?await db.prepare('SELECT cover_key FROM studio_announcements WHERE id=? AND version=?').bind(id,expected).first<{cover_key:string|null}>():null
 if(id&&!prior)throw conflict()
 const old=prior?.cover_key??null
 const cover=input.image==null?null:decodeCover(input.image)
 const key=cover?'home-notices/'+target+'/'+crypto.randomUUID():input.image===null?null:old
 const fields=[title,body,category,+input.pinned,placement,details,key]
 const statement=id?db.prepare("UPDATE studio_announcements SET title=?,body=?,category=?,pinned=?,placement=?,details=?,cover_key=?,published_at=CASE WHEN ?=1 THEN COALESCE(published_at,?) ELSE NULL END,updated_at=?,updated_by=?,version=version+1 WHERE id=? AND version=? AND "+validSessionSql(true))
    .bind(...fields,+input.published,now,now,user,target,expected,...guard)
  :db.prepare("INSERT INTO studio_announcements(id,title,body,category,pinned,placement,details,cover_key,published_at,updated_at,updated_by) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE "+validSessionSql(true))
    .bind(target,...fields,input.published?now:null,now,user,...guard)
 if(cover&&key)await env.MEDIA.put(key,cover.bytes,{httpMetadata:{contentType:cover.type}})
 const [saved]=await db.batch([statement,audit(id?'announcement_updated':'announcement_created',target,{published:input.published,pinned:input.pinned,category,placement})])
 if(!saved.meta.changes){
  if(cover&&key)await env.MEDIA.delete(key).catch(()=>{})
  throw conflict()
 }
 if(old&&old!==key&&old.startsWith('home-notices/'+target+'/'))await env.MEDIA.delete(old).catch(()=>{})
 return respond({id:target})
}
