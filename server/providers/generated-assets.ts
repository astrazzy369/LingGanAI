import {jpegKey,previewKey} from '../assets/preview'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {imageSignature} from '../assets/service'
import {retention} from '../assets/retention'
import {containsAnySecret} from './secrets'
import {imageDimensions} from './image-dimensions'

export function decodeGeneratedImage(data:any,secret:string|readonly string[],ratio:string){
 const [w,h]=ratio.split(':').map(Number)
 if(data?.error)throw new AuthError(502,'IMAGE_RESULT_ERROR','图片服务返回了业务错误')
 if(data?.choices?.[0]?.message?.refusal||data?.promptFeedback?.blockReason||['SAFETY','IMAGE_SAFETY'].includes(data?.candidates?.[0]?.finishReason))
  throw new AuthError(502,'IMAGE_RESULT_REFUSED','图片服务拒绝了本次生成')
 const candidates=Array.isArray(data?.data)?data.data:[]
 let invalid:AuthError|undefined
 for(const candidate of candidates){
  if(typeof candidate?.b64_json!=='string'||!candidate.b64_json)continue
  try{
   const image=decodeCandidate(candidate.b64_json,secret)
   const dimensions=imageDimensions(image.bytes,image.contentType)
   if(dimensions&&Math.abs(dimensions.width/dimensions.height-w/h)<=0.02)return image
   invalid=new AuthError(502,'IMAGE_RATIO_MISMATCH','输出比例不正确，未发布或验证该比例能力')
  }catch(error){
   if(!(error instanceof AuthError)||error.code!=='INVALID_IMAGE_OUTPUT')throw error
   invalid??=error
  }
 }
 if(invalid)throw invalid
 if(Array.isArray(data?.data)&&!candidates.length||data?.data===null||data?.images?.length===0||data?.candidates?.[0]?.finishReason==='NO_IMAGE')
  throw new AuthError(502,'IMAGE_RESULT_EMPTY','图片服务返回了空结果')
 throw new AuthError(502,'IMAGE_RESULT_UNSUPPORTED','图片服务返回的格式无法识别')
}

export function decodeCandidate(encoded:string,secret:string|readonly string[]){
 if(encoded.length>22369624||!encoded.length||encoded.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))throw new AuthError(502,'INVALID_IMAGE_OUTPUT','图片编码或大小不正确')
 let bytes:Uint8Array;try{const binary=atob(encoded)
  // Provider credentials are ASCII. Check the decoded payload, including image metadata.
  if(containsAnySecret(binary,typeof secret==='string'?[secret]:secret))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','供应商响应含敏感信息，已阻止保存')
  bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i)}catch(error){if(error instanceof AuthError)throw error;throw new AuthError(502,'INVALID_IMAGE_OUTPUT','图片编码不正确')}
 if(bytes.length>16*1024*1024)throw new AuthError(502,'INVALID_IMAGE_OUTPUT','生成图片超过16MiB限制')
 const contentType=['image/png','image/jpeg','image/webp','image/gif','image/avif'].find(type=>imageSignature(bytes,type))
 if(!contentType)throw new AuthError(502,'INVALID_IMAGE_OUTPUT','供应商返回内容不是支持的图片')
 return {bytes,contentType}
}
export async function discardGenerated(env:Env,user:string,id:string){
 const row=await env.DB.prepare('SELECT object_key,asset_group_id FROM assets WHERE id=? AND user_id=?').bind(id,user).first<{object_key:string;asset_group_id:string}>();if(!row)return
 // Never discard an active asset, even after an ambiguous acknowledgement from D1.
 const claimed=await env.DB.batch([
  env.DB.prepare("UPDATE assets SET status='deleting',version=version+1,updated_at=? WHERE id=? AND user_id=? AND asset_type='generated_image' AND status IN ('pending','deleted','deleting')").bind(Date.now(),id,user),
  env.DB.prepare("UPDATE asset_groups SET status='deleting',cleanup_requested_at=COALESCE(cleanup_requested_at,?),version=version+1,updated_at=? WHERE id=? AND user_id=? AND changes()=1").bind(Date.now(),Date.now(),row.asset_group_id,user),
 ])
 if(claimed[0].meta.changes!==1)return
 try{
  await env.MEDIA.delete([jpegKey(row.object_key),previewKey(row.object_key),row.object_key])
  if(await env.MEDIA.head(row.object_key))throw new Error('DELETE_NOT_CONFIRMED')
  await env.DB.batch([
   env.DB.prepare("UPDATE assets SET status='deleted',deleted_at=?,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND status='deleting'").bind(Date.now(),Date.now(),id,user),
   env.DB.prepare("UPDATE asset_groups SET status='deleted',deleted_at=?,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND NOT EXISTS(SELECT 1 FROM assets WHERE asset_group_id=? AND user_id=? AND status!='deleted')").bind(Date.now(),Date.now(),row.asset_group_id,user,row.asset_group_id,user)
  ])
 }catch{await env.DB.prepare("UPDATE asset_groups SET status='cleanup_failed',cleanup_error='OUTPUT_DISCARD_PENDING',updated_at=? WHERE id=? AND user_id=? AND status!='deleted'").bind(Date.now(),row.asset_group_id,user).run()}
}
export async function persistGenerated(env:Env,user:string,credentialVersion:number,image:{bytes:Uint8Array;contentType:string}){
 const id=crypto.randomUUID(),group=crypto.randomUUID(),now=Date.now(),policy=await retention(env,'generated_image',now),expires=policy.expiresAt,key=`users/${user}/${group}/${id}`,checksum=await crypto.subtle.digest('SHA-256',image.bytes as BufferSource),hex=Array.from(new Uint8Array(checksum),b=>b.toString(16).padStart(2,'0')).join('')
 const guard="EXISTS(SELECT 1 FROM generation_keys WHERE user_id=? AND version=? AND status!='deleted')"
 const result=await env.DB.batch([
  env.DB.prepare(`INSERT INTO asset_groups(id,user_id,group_type,created_at,updated_at,expires_at,retention_policy_version) SELECT ?,?,'generated_image',?,?,?,? WHERE ${guard}`).bind(group,user,now,now,expires,policy.version,user,credentialVersion),
  env.DB.prepare("INSERT INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,checksum_sha256,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at) SELECT ?,?,?,'generated_image',?,?,?,?,?,'',0,?,?,? WHERE EXISTS(SELECT 1 FROM asset_groups WHERE id=? AND user_id=?)").bind(id,user,group,key,'model-test.'+(image.contentType==='image/jpeg'?'jpg':image.contentType.split('/')[1]),image.contentType,image.bytes.length,hex,now,now,expires,group,user),
 ])
 if(result[0].meta.changes!==1)return null
 try{
  const object=await env.MEDIA.put(key,image.bytes,{onlyIf:{etagDoesNotMatch:'*'},sha256:checksum,httpMetadata:{contentType:image.contentType}})
  if(!object)throw new Error('Conditional R2 write failed')
  // Keep bytes private and pending until the run's terminal D1 transaction commits.
  return {assetId:id,expiresAt:expires}
 }catch{await discardGenerated(env,user,id).catch(()=>{});throw new AuthError(502,'OUTPUT_PERSISTENCE_FAILED','生成已返回但文件保存失败，请核对OpenAI记录，系统不会重发生成请求')}
}
