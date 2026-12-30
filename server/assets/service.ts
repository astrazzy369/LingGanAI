import {generatedWashKey} from './wash-status'
import {enqueueDisplay} from '../assets/auto-preview'
import type { Env } from '../../src/worker/env'
import { AuthError } from '../auth/errors'
import { digest,equal,randomToken } from '../auth/crypto'
import { keys,string,version } from '../business/schema'
import { readBytes } from '../http/body'
import {jpegKey,previewKey,readPicture,previewResponse} from './preview'
import {retention} from './retention'
import {readLimit} from '../settings/limits'
const day=86400000,maxSize=8*1024*1024
const types=['image/png','image/jpeg','image/webp','image/gif','image/avif']
export interface AssetRow{id:string;user_id:string;asset_group_id:string;asset_type:string;object_key:string;filename:string;content_type:string;file_size:number;checksum_sha256:string|null;status:string;upload_token_hash:string;upload_expires_at:number;version:number;created_at:number;updated_at:number;expires_at:number;deleted_at:number|null;group_status:string;group_expires:number}
const gone=()=>new AuthError(410,'ASSET_UNAVAILABLE','图片已过期、被删除或尚未完成上传，请重新上传')
const invalid=(message='图片类型、大小或内容不正确')=>new AuthError(400,'INVALID_IMAGE',message)
const conflict=()=>new AuthError(409,'ASSET_CONFLICT','上传状态已改变或文件不完整，请刷新后重试')
export function imageSignature(bytes:Uint8Array,type:string){
 const ascii=(start:number,end:number)=>String.fromCharCode(...bytes.slice(start,end))
 if(type==='image/png')return bytes.length>=24&&bytes.slice(0,8).every((b,i)=>b===[137,80,78,71,13,10,26,10][i])&&ascii(12,16)==='IHDR'
 if(type==='image/jpeg')return bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217
 if(type==='image/webp')return bytes.length>=16&&ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(ascii(12,16))
 if(type==='image/gif')return bytes.length>=10&&['GIF87a','GIF89a'].includes(ascii(0,6))
 return type==='image/avif'&&bytes.length>=16&&ascii(4,8)==='ftyp'&&/avif|avis/.test(ascii(8,Math.min(bytes.length,64)))
}
export class AssetService{
 constructor(readonly env:Env,readonly userId:string){}
 private get now(){return Date.now()}
 async availablePictures(ids:string[]){
  type Picture={id:string;object_key:string;file_size:number;content_type:string}
  if(!ids.length)return new Map<string,Picture>()
  // Resolve only the current account's page, including group status and expiry.
  const {results}=await this.env.DB.prepare(`SELECT a.id,a.object_key,a.file_size,a.content_type FROM assets a
   JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
   WHERE a.user_id=? AND a.id IN (SELECT value FROM json_each(?))
   AND a.status='active' AND g.status='active' AND min(a.expires_at,g.expires_at)>?`)
   .bind(this.userId,JSON.stringify([...new Set(ids)]),this.now).all<Picture>()
  return new Map(results.map(r=>[r.id,r]))
 }
 async metadata(ids:string[]){
  const rows=await this.env.DB.prepare('SELECT a.*,g.status AS group_status,g.expires_at AS group_expires FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.user_id=? AND a.id IN (SELECT value FROM json_each(?))')
   .bind(this.userId,JSON.stringify(ids)).all<AssetRow>()
  return {items:rows.results.map(row=>this.public(row))}
 }
 async row(id:string){const row=await this.env.DB.prepare('SELECT a.*,g.status AS group_status,g.expires_at AS group_expires FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=?').bind(id,this.userId).first<AssetRow>();if(!row)throw new AuthError(404,'NOT_FOUND','文件不存在或不可访问');return row}
 public(row:AssetRow){if(row.user_id!==this.userId)throw new AuthError(404,'NOT_FOUND','文件不存在或不可访问');const available=row.status==='active'&&row.expires_at>this.now&&row.group_status==='active'&&row.group_expires>this.now;return {id:row.id,assetType:row.asset_type,filename:row.filename,contentType:row.content_type,size:row.file_size,status:row.status,version:row.version,createdAt:row.created_at,expiresAt:Math.min(row.expires_at,row.group_expires),available}}
 async intent(input:Record<string,unknown>,reserved?:{id:string;token:string}){
  keys(input,['filename','assetType','contentType','size'])
  const filename=string(input.filename,200,true).replace(/[\x00-\x1f\x7f/\\]/g,'_'),contentType=string(input.contentType,80),assetType=string(input.assetType,40),size=input.size
  if(!types.includes(contentType)||!['product_original','reference_original'].includes(assetType)||typeof size!=='number'||!Number.isInteger(size)||size<16||size>maxSize)throw invalid('仅支持不超过 8MB 的 JPEG / PNG / WebP / GIF / AVIF 图片')
  const configuredMax=await readLimit(this.env.DB,'upload_max_bytes')
  if(size>configuredMax)throw invalid('当前站点上传上限为 '+(configuredMax/1048576).toFixed(1)+'MB')
  if(!this.env.MEDIA)throw new AuthError(503,'STORAGE_NOT_READY','文件服务尚未配置')
  // Internal source imports use a stable identity; public JSON cannot set it.
  const id=reserved?.id??crypto.randomUUID(),groupId=reserved?id+'-group':crypto.randomUUID(),token=reserved?.token??randomToken(),created=this.now,policy=await retention(this.env,assetType,created),expires=policy.expiresAt,key=`users/${this.userId}/${groupId}/${id}`
  const insert=reserved?'INSERT OR IGNORE':'INSERT'
  await this.env.DB.batch([
   this.env.DB.prepare(insert+' INTO asset_groups(id,user_id,group_type,created_at,updated_at,expires_at,retention_policy_version) VALUES(?,?,?,?,?,?,?)').bind(groupId,this.userId,assetType,created,created,expires,policy.version),
   this.env.DB.prepare(insert+' INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,this.userId,groupId,assetType,key,filename,contentType,size,await digest(this.env.SESSION_PEPPER,'upload:'+id,token),this.now+300000,this.now,this.now,expires),
  ])
  return {id,uploadToken:token,uploadExpiresAt:this.now+300000,expiresAt:expires}
 }
 async upload(id:string,request:Request){
  const row=await this.row(id)
  if(row.status!=='pending'||row.checksum_sha256)throw conflict()
  if(row.upload_expires_at<=this.now||row.expires_at<=this.now||row.group_status!=='active')throw gone()
  if(!equal(await digest(this.env.SESSION_PEPPER,'upload:'+id,request.headers.get('X-Upload-Token')??''),row.upload_token_hash))throw new AuthError(403,'UPLOAD_REJECTED','上传授权无效')
  if(request.headers.get('Content-Type')?.toLowerCase()!==row.content_type)throw invalid()
  const bytes=await readBytes(request,maxSize)
  if(bytes.length!==row.file_size||!imageSignature(bytes,row.content_type))throw invalid()
  const checksum=await crypto.subtle.digest('SHA-256',bytes as BufferSource),hex=Array.from(new Uint8Array(checksum),b=>b.toString(16).padStart(2,'0')).join('')
  if(row.upload_expires_at<=this.now||row.expires_at<=this.now)throw gone()
  const result=await this.env.MEDIA.put(row.object_key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:row.content_type},customMetadata:{sha256:hex},sha256:checksum})
  if(!result){const existing=await this.env.MEDIA.head(row.object_key);if(!existing||existing.size!==row.file_size||existing.httpMetadata?.contentType!==row.content_type||existing.customMetadata?.sha256!==hex)throw conflict()}
  if(row.upload_expires_at<=this.now||row.expires_at<=this.now){await this.discardUnpublished(id);throw gone()}
  const saved=await this.env.DB.prepare("UPDATE assets SET checksum_sha256=?,version=version+1,updated_at=? WHERE id=? AND user_id=? AND status='pending' AND upload_expires_at>? AND version=?").bind(hex,this.now,id,this.userId,this.now,row.version).run()
  if(saved.meta.changes!==1){
   // A matching retry may lose the CAS while the winning upload still awaits completion.
   const latest=await this.row(id)
   if(latest.status==='deleting'||latest.status==='deleted')await this.discardUnpublished(id)
   throw conflict()
  }
  return {uploaded:true}
 }
 async complete(id:string){
  const row=await this.row(id)
  if(row.status==='active'){if(!this.public(row).available)throw gone();return this.public(row)}
  if(row.status!=='pending'||row.upload_expires_at<=this.now||row.expires_at<=this.now||row.group_status!=='active')throw gone()
  const object=await this.env.MEDIA.head(row.object_key)
  if(!object||!row.checksum_sha256||object.size!==row.file_size||object.httpMetadata?.contentType!==row.content_type||object.customMetadata?.sha256!==row.checksum_sha256)throw conflict()
  if(row.upload_expires_at<=this.now||row.expires_at<=this.now)throw gone()
  const result=await this.env.DB.prepare("UPDATE assets SET status='active',version=version+1,updated_at=? WHERE id=? AND user_id=? AND status='pending' AND version=? AND upload_expires_at>? AND expires_at>? AND EXISTS(SELECT 1 FROM asset_groups WHERE id=assets.asset_group_id AND user_id=assets.user_id AND status='active' AND expires_at>?)").bind(this.now,id,this.userId,row.version,this.now,this.now,this.now).run()
  if(result.meta.changes!==1)throw conflict()
  await enqueueDisplay(this.env,'asset',id)
  return this.public(await this.row(id))
 }
 async delivery(source:AssetRow){
  if(source.user_id!==this.userId||!this.public(source).available)throw gone()
  if(source.asset_type!=='generated_image')return source
  const key=await generatedWashKey(this.env,source.id)
  const output=await this.env.DB.prepare(`SELECT json_extract(items_json,'$[0].outputId') output FROM photo_wash_batches
   WHERE user_id=? AND request_key=? AND json_extract(items_json,'$[0].sourceId')=? AND json_extract(items_json,'$[0].status')='success'`)
   .bind(this.userId,key,source.id).first<string>('output')
  if(!output?.startsWith('wash-output-'))return source
  const copy=await this.row(output).catch(()=>null)
  return copy&&this.public(copy).available?copy:source
 }
 async download(id:string,inline:boolean,small=false,known:string|null=null){
  const source=await this.row(id);if(!this.public(source).available)throw gone()
  const row=inline?source:await this.delivery(source)
  const {object,preview}=await readPicture(this.env,row.object_key,row.content_type,row.file_size,inline&&small,known)
  if(!object)throw gone()
  try{
   const current=await this.row(row.id)
   if(row.id!==id&&!this.public(await this.row(id)).available)throw gone()
   if(!this.public(current).available||current.object_key!==row.object_key||current.checksum_sha256!==row.checksum_sha256||
    current.file_size!==row.file_size||(!preview&&current.file_size!==object.size)||current.content_type!==row.content_type||
    (!preview&&object.customMetadata?.sha256&&object.customMetadata.sha256!==current.checksum_sha256))throw gone()
  }catch(error){
   await object.body.cancel().catch(()=>{})
   throw error
  }
  return previewResponse(new Response(object.body as unknown as BodyInit,{headers:{'Content-Type':preview?object.httpMetadata!.contentType!:row.content_type,'Content-Length':String(object.size),'Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(preview?"preview.webp":row.filename)}`,'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-Type-Options':'nosniff'}}),preview?object.etag:undefined,known)
 }
 private async discardUnpublished(id:string){
  // A concurrent, completed upload may already own the object. Never delete that winner.
  const latest=await this.row(id)
  if(latest.status!=='active')await this.remove(id,latest.version).catch(()=>{})
 }
 async remove(id:string,expected:unknown){
  const row=await this.row(id),v=version(expected)
  if(row.version!==v)throw conflict()
  if(row.asset_type==='generated_image'&&row.status==='pending')throw conflict()
  const changed=await this.env.DB.batch([
   this.env.DB.prepare("UPDATE assets SET status='deleting',version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND NOT(asset_type='generated_image' AND status='pending')").bind(this.now,id,this.userId,v),
   this.env.DB.prepare("UPDATE asset_groups SET status='cleanup_failed',cleanup_error='ASSET_REMOVAL_PENDING',cleanup_requested_at=COALESCE(cleanup_requested_at,?),updated_at=? WHERE id=? AND user_id=? AND changes()=1 AND NOT EXISTS(SELECT 1 FROM assets WHERE asset_group_id=? AND user_id=? AND id!=? AND status!='deleted')").bind(this.now,this.now,row.asset_group_id,this.userId,row.asset_group_id,this.userId,id)
  ])
  if(changed[0].meta.changes!==1)throw conflict()
  await this.env.MEDIA.delete([jpegKey(row.object_key),previewKey(row.object_key),row.object_key])
  if(await this.env.MEDIA.head(row.object_key))throw new AuthError(503,'DELETE_NOT_CONFIRMED','文件删除尚未确认，请稍后查询；不会显示已清理')
  await this.env.DB.batch([
   this.env.DB.prepare("UPDATE assets SET status='deleted',deleted_at=?,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND status='deleting'").bind(this.now,this.now,id,this.userId),
   this.env.DB.prepare("UPDATE asset_groups SET status='deleted',deleted_at=?,cleanup_error=NULL,cleanup_claim=NULL,cleanup_lease_until=0,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND NOT EXISTS(SELECT 1 FROM assets WHERE asset_group_id=? AND user_id=? AND status!='deleted')").bind(this.now,this.now,row.asset_group_id,this.userId,row.asset_group_id,this.userId),
  ])
  return this.public(await this.row(id))
 }
 async list(limit:number,offset:number){const rows=await this.env.DB.prepare('SELECT a.*,g.status AS group_status,g.expires_at AS group_expires FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.user_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT ? OFFSET ?').bind(this.userId,limit+1,offset).all<AssetRow>();return {items:rows.results.slice(0,limit).map(row=>this.public(row)),nextOffset:rows.results.length>limit?offset+limit:null}}
}
