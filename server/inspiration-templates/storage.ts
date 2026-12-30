import type {Env} from '../../src/worker/env'
import {AssetService} from '../assets/service'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {type Media,missing,conflict} from './schema'
export async function copyPublicMedia(env:Env,userId:string,templateId:string,ids:string[]){
 const assets=new AssetService(env,userId),media:Media[]=[]
 try{
  for(const id of ids){
   const row=await assets.row(id);if(!assets.public(row).available)throw new AuthError(410,'ASSET_UNAVAILABLE','原始上传已过期，请重新上传')
   if(!['image/jpeg','image/png','image/webp','image/gif','image/avif'].includes(row.content_type))throw new AuthError(400,'INVALID_TEMPLATE','模板仅支持图片文件')
   const key='inspiration-templates/'+templateId+'/'+crypto.randomUUID()
   await env.DB.prepare("INSERT INTO inspiration_template_media(object_key,template_id,status,created_at,updated_at) VALUES(?,?,'staging',?,?)").bind(key,templateId,Date.now(),Date.now()).run()
   media.push({key,contentType:row.content_type,size:row.file_size,filename:row.filename})
   const object=await env.MEDIA.get(row.object_key);if(!object)throw missing()
   await env.MEDIA.put(key,object.body,{httpMetadata:{contentType:row.content_type}})
   if(!assets.public(await assets.row(id)).available)throw conflict()
  }
  return media
 }catch(error){await queueMediaCleanup(env,media);throw error}
}
export async function queueMediaCleanup(env:Env,media:Media[]){
 for(const m of media)await env.DB.prepare("UPDATE inspiration_template_media SET status='cleanup',updated_at=? WHERE object_key=? AND NOT EXISTS(SELECT 1 FROM inspiration_templates t,json_each(t.media_json) m WHERE json_extract(m.value,'$.key')=inspiration_template_media.object_key AND t.status!='deleted')").bind(Date.now(),m.key).run()
}
export function sessionGuard(env:Env,userId:string,sessionId:string,admin=false){return env.DB.prepare('SELECT 1 WHERE '+validSessionSql(admin)).bind(sessionId,userId,Date.now()).first()}
export async function assertSession(env:Env,userId:string,sessionId:string,admin=false){if(!await sessionGuard(env,userId,sessionId,admin))throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')}
