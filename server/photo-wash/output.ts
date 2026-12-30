import {enqueueDisplay} from '../assets/auto-preview'
import {publishAndCharge} from './points'
import type {Env} from '../../src/worker/env'
import {AssetService} from '../assets/service'
import {retention} from '../assets/retention'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
export async function publishWashOutput(env:Env,userId:string,sessionId:string,batchId:string,lease:string,id:string,sourceId:string,filename:string,mime:string,bytes:Uint8Array,unit=0){
 if(bytes.length>9*1024*1024)throw new AuthError(422,'OUTPUT_TOO_LARGE','输出超过9MB，请缩小原图后重试')
 const assets=new AssetService(env,userId),now=Date.now(),policy=await retention(env,'reference_original',now),key=`users/${userId}/${id}-group/${id}`,checksum=await crypto.subtle.digest('SHA-256',bytes as BufferSource),hex=Array.from(new Uint8Array(checksum),b=>b.toString(16).padStart(2,'0')).join('')
 if(env.autoWash){
  const source=await assets.row(sourceId)
  policy.expiresAt=Math.min(policy.expiresAt,source.expires_at,source.group_expires)
 }
 await env.DB.batch([
  env.DB.prepare("INSERT OR IGNORE INTO asset_groups(id,user_id,group_type,created_at,updated_at,expires_at,retention_policy_version) VALUES(?,?,'reference_original',?,?,?,?)").bind(id+'-group',userId,now,now,policy.expiresAt,policy.version),
  env.DB.prepare("INSERT OR IGNORE INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,status,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at) VALUES(?,?,?,'reference_original',?,?,?,?,'pending','',?,?,?,?)").bind(id,userId,id+'-group',key,filename,mime,bytes.length,now+150000,now,now,policy.expiresAt)
 ])
 const row=await assets.row(id)
 if(row.status==='active'){
  if(!assets.public(row).available||row.checksum_sha256!==hex)throw new AuthError(409,'OUTPUT_CHANGED','已保存结果发生变化，请重试失败项')
  const old=await env.MEDIA.head(row.object_key);if(!old||old.size!==bytes.length||old.customMetadata?.sha256!==hex)throw new AuthError(409,'OUTPUT_CHANGED','已保存文件不可用，请重试失败项')
  return id
 }
 if(row.status!=='pending'||row.object_key!==key||row.file_size!==bytes.length||row.content_type!==mime||row.expires_at<=now||row.group_status!=='active')throw new AuthError(410,'OUTPUT_UNAVAILABLE','暂存结果已失效，请重试失败项')
 try{
 const object=await env.MEDIA.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:mime},customMetadata:{sha256:hex},sha256:checksum})
 if(!object){const old=await env.MEDIA.head(key);if(!old||old.size!==bytes.length||old.customMetadata?.sha256!==hex)throw new AuthError(409,'OUTPUT_CHANGED','暂存结果不一致，请重试失败项')}
 const saved=await publishAndCharge(env,userId,id,unit,(guard,args)=>env.DB.prepare(`UPDATE assets SET status='active',checksum_sha256=?,version=version+1,updated_at=? WHERE id=? AND user_id=? AND status='pending' AND expires_at>? AND EXISTS(SELECT 1 FROM asset_groups g WHERE g.id=assets.asset_group_id AND g.user_id=assets.user_id AND g.status='active' AND g.expires_at>?) AND ${validSessionSql()} AND EXISTS(SELECT 1 FROM photo_wash_batches WHERE id=? AND user_id=? AND lease_token=? AND lease_until>?) AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>?) AND (? IS NULL OR EXISTS(SELECT 1 FROM studio_jobs WHERE id=? AND user_id=? AND state='running' AND stop_requested=0))`+guard).bind(hex,Date.now(),id,userId,Date.now(),Date.now(),sessionId,userId,Date.now(),batchId,userId,lease,Date.now(),sourceId,userId,Date.now(),env.autoWash?.job??null,env.autoWash?.job??null,userId,...args))
 if(saved.meta.changes!==1)throw new AuthError(409,'OUTPUT_NOT_PUBLISHED','登录、原图或暂存状态已变化，结果未发布，请重新登录后重试')
 await enqueueDisplay(env,'asset',id)
 return id
 }catch(error){
  // A late put can complete after removal already marked its group deleted.
  // Restore a durable cleanup marker before attempting compensation; never
  // delete an active winner from a concurrent recovery.
  await env.DB.batch([
   env.DB.prepare("UPDATE assets SET status='deleting',version=version+1,updated_at=? WHERE id=? AND user_id=? AND status!='active'").bind(Date.now(),id,userId),
   env.DB.prepare("UPDATE asset_groups SET status='cleanup_failed',cleanup_error='WASH_UNPUBLISHED',cleanup_requested_at=COALESCE(cleanup_requested_at,?),updated_at=? WHERE id=? AND user_id=? AND NOT EXISTS(SELECT 1 FROM assets WHERE asset_group_id=? AND user_id=? AND status='active')").bind(Date.now(),Date.now(),id+'-group',userId,id+'-group',userId)
  ])
  const latest=await assets.row(id)
  if(latest.status!=='active')await assets.remove(id,latest.version).catch(()=>{})
  throw error
 }
}
