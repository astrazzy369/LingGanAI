import {washPrice} from './points'
import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {washOutputPrefix,parseWashSettings,beijingWashTime,type WashBatch,type WashItem} from '../../src/shared/photo-wash'
import {AuthError} from '../auth/errors'
import {AssetService} from '../assets/service'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {processWash} from './client'
import {filesZip} from '../media/zip'
import {publishWashOutput} from './output'
interface Row{id:string;user_id:string;request_json:string;settings_json:string;items_json:string;status:WashBatch['status'];version:number;lease_token:string|null;lease_until:number;created_at:number;updated_at:number}
const invalid=(message='批量洗图参数不正确')=>new AuthError(400,'INVALID_WASH_INPUT',message)
const changed=()=>new AuthError(409,'WASH_CONFLICT','批次已被其他页面更新或正在处理，请刷新批次')
export class WashService{
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string){}
 private async row(id:string){const row=await this.env.DB.prepare('SELECT * FROM photo_wash_batches WHERE id=? AND user_id=?').bind(id,this.userId).first<Row>();if(!row)throw new AuthError(404,'NOT_FOUND','批次不存在或不可访问');return row}
 private view(r:Row):WashBatch{
  const items:WashItem[]=JSON.parse(r.items_json)
  // A reserved ID may be needed for retries but is not a downloadable asset.
  for(const item of items)if(item.status!=='success')delete item.outputId
  return {id:r.id,status:r.status,version:r.version,settings:JSON.parse(r.settings_json),items,createdAt:r.created_at,updatedAt:r.updated_at,leaseUntil:r.lease_until}}
 async get(id:string){return this.view(await this.row(id))}
 async list(){const rows=await this.env.DB.prepare('SELECT * FROM photo_wash_batches WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 20').bind(this.userId).all<Row>();return {items:rows.results.map(r=>this.view(r)),locationTimeoutMs:await waitMs(this.env,'location')}}
 private async session(){if(!await this.env.DB.prepare('SELECT 1 AS ok WHERE '+validSessionSql()).bind(this.sessionId,this.userId,Date.now()).first())throw new AuthError(401,'UNAUTHENTICATED','登录已失效，请重新登录')}
 async create(input:Record<string,unknown>,automatic=false){
  if(Object.keys(input).some(k=>!['assetIds','settings','idempotencyKey'].includes(k))||!Array.isArray(input.assetIds)||input.assetIds.length<1||input.assetIds.length>100||new Set(input.assetIds).size!==input.assetIds.length||input.assetIds.some(x=>typeof x!=='string'||x.length>100)||typeof input.idempotencyKey!=='string'||!/^[A-Za-z0-9_-]{16,100}$/.test(input.idempotencyKey))throw invalid('每批选择1–100张不重复图片')
  let settings;try{settings=parseWashSettings(input.settings)}catch(e){throw invalid((e as Error).message)}
  const request=JSON.stringify({assetIds:input.assetIds,settings}),key=await digest(this.env.SESSION_PEPPER,automatic?'generation-wash':'photo-wash',input.idempotencyKey)
  const old=await this.env.DB.prepare('SELECT * FROM photo_wash_batches WHERE user_id=? AND request_key=?').bind(this.userId,key).first<Row>()
  if(old){if(old.request_json!==request)throw changed();return this.view(old)}
  const assets=new AssetService(this.env,this.userId);let size=0,time=settings.timeMode==='custom'?Date.parse(settings.capturedAt+'+08:00'):Date.now()
  const items:WashItem[]=[],used=new Set<number>()
  for(const id of input.assetIds){
   const a=await assets.row(id);size+=a.file_size
   if(!assets.public(a).available||!['image/jpeg','image/png','image/webp'].includes(a.content_type)||a.file_size>8*1024*1024)throw invalid('请选择有效且不超过8MB的JPEG、PNG或WebP图片')
   if(size>32*1024*1024)throw invalid('每批原图总大小不得超过32MB，请拆分批次')
   let n;do{n=55+crypto.getRandomValues(new Uint32Array(1))[0]%7946}while(used.has(n));used.add(n)
   items.push({sourceId:id,name:a.filename,time:beijingWashTime(time),filename:'IMG_'+String(n).padStart(4,'0')+(a.content_type==='image/png'?'.png':'.jpg'),status:'pending'})
   time+=(settings.interval==='seconds'?1+crypto.getRandomValues(new Uint32Array(1))[0]%5:(1+crypto.getRandomValues(new Uint32Array(1))[0]%3)*60)*1000
  }
  await this.session();const id='wash-'+crypto.randomUUID(),now=Date.now()
  await this.env.DB.prepare('INSERT OR IGNORE INTO photo_wash_batches(id,user_id,request_key,request_json,settings_json,items_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').bind(id,this.userId,key,request,JSON.stringify(settings),JSON.stringify(items),now,now).run()
  const saved=await this.env.DB.prepare('SELECT * FROM photo_wash_batches WHERE user_id=? AND request_key=?').bind(this.userId,key).first<Row>()
  if(!saved||saved.request_json!==request)throw changed();return this.view(saved)
 }
 async retry(id:string,version:unknown){
  const r=await this.row(id);if(version!==r.version||r.lease_until>Date.now())throw changed()
  const items:WashItem[]=JSON.parse(r.items_json)
  for(const i of items)if(i.status==='failed'){i.status='pending';delete i.message}
  const result=await this.env.DB.prepare("UPDATE photo_wash_batches SET items_json=?,status='ready',version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND lease_until<=?").bind(JSON.stringify(items),Date.now(),id,this.userId,version,Date.now()).run()
  if(!result.meta.changes)throw changed();return this.get(id)
 }
 async next(id:string,version:unknown,expectedPoints?:unknown,jobId?:string){
  const r=await this.row(id);if(version!==r.version||r.lease_until>Date.now())throw changed()
  const items:WashItem[]=JSON.parse(r.items_json),index=items.findIndex(i=>i.status==='pending');if(index<0)return this.view(r)
  const unit=await washPrice(this.env,this.userId,expectedPoints)
  await this.session();const token=crypto.randomUUID(),now=Date.now(),item=items[index],assets=new AssetService(this.env,this.userId)
  if(item.outputId){const previous=await assets.row(item.outputId).catch(()=>null);if(!previous||!assets.public(previous).available&&(previous.status!=='pending'||previous.upload_expires_at<=now||previous.group_status!=='active'))delete item.outputId}
  item.outputId??=washOutputPrefix+crypto.randomUUID()
  const claim=await this.env.DB.prepare("UPDATE photo_wash_batches SET items_json=?,status='running',lease_token=?,lease_until=?,version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=? AND lease_until<=? AND (? IS NULL OR EXISTS(SELECT 1 FROM studio_jobs j WHERE j.id=? AND j.user_id=photo_wash_batches.user_id AND j.result_id=photo_wash_batches.id AND j.state='running' AND j.stop_requested=0))").bind(JSON.stringify(items),token,now+40000+await waitMs(this.env,'wash'),now,id,this.userId,version,now,jobId??null,jobId??null).run()
  if(!claim.meta.changes)throw changed()
  let transient:AuthError|undefined
  try{
   const source=await assets.row(item.sourceId);if(!assets.public(source).available)throw new AuthError(410,'SOURCE_UNAVAILABLE','原图已过期或已删除')
   const object=await this.env.MEDIA.get(source.object_key);if(!object)throw new AuthError(410,'SOURCE_UNAVAILABLE','原图文件不可用')
   const input=new Uint8Array(await object.arrayBuffer()),sourceHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input as BufferSource)),b=>b.toString(16).padStart(2,'0')).join('')
   if(input.length!==source.file_size||sourceHash!==source.checksum_sha256)throw new AuthError(410,'SOURCE_CHANGED','原图文件校验失败，请重新上传')
   const result=await processWash(this.env,input,JSON.parse(r.settings_json),item.time)
   await this.session();if(!assets.public(await assets.row(item.sourceId)).available)throw new AuthError(410,'SOURCE_UNAVAILABLE','处理期间原图已失效')
   if(result.status==='skipped'){item.status='skipped';item.message=result.message}
   else{
    const outputId=await publishWashOutput(this.env,this.userId,this.sessionId,id,token,item.outputId!,item.sourceId,item.filename,result.mime,result.bytes,unit)
    Object.assign(item,{status:'success',outputId,charged:unit,message:result.message,pixelHash:result.pixelHash,converted:result.converted,capturedAt:result.capturedAt})
   }
  }catch(e){
   if(e instanceof AuthError&&([503,401,402,429].includes(e.status)||e.code==='PRICE_CHANGED')){transient=e}
   else{item.status='failed';item.message=e instanceof AuthError?e.message:'图片处理或保存未完成，可重试失败项'}
  }
  const result=await this.env.DB.prepare('UPDATE photo_wash_batches SET items_json=?,status=?,lease_token=NULL,lease_until=0,version=version+1,updated_at=? WHERE id=? AND user_id=? AND lease_token=?').bind(JSON.stringify(items),items.some(i=>i.status==='pending')?'ready':'done',Date.now(),id,this.userId,token).run()
  if(!result.meta.changes)throw changed();if(transient)throw transient
  return this.get(id)
 }
 async zip(id:string){
  const batch=await this.get(id),assets=new AssetService(this.env,this.userId),files:Array<{name:string;bytes:Uint8Array}>=[];let size=0
  for(const item of batch.items.filter(i=>i.status==='success')){
   const row=await assets.row(item.outputId!);if(!assets.public(row).available)throw new AuthError(410,'OUTPUT_UNAVAILABLE','部分结果已过期或被删除，请重新处理原图')
   const obj=await this.env.MEDIA.get(row.object_key);if(!obj)throw new AuthError(410,'OUTPUT_UNAVAILABLE','结果文件不可用')
   size+=obj.size;if(size>34*1024*1024)throw invalid('结果过大，请逐张下载')
   files.push({name:item.filename,bytes:new Uint8Array(await obj.arrayBuffer())})
  }
  if(!files.length)throw invalid('没有可下载的成功结果')
  for(const item of batch.items.filter(i=>i.status==='success'))if(!assets.public(await assets.row(item.outputId!)).available)throw new AuthError(410,'OUTPUT_UNAVAILABLE','结果文件已失效')
  return new Response(filesZip(files,batch.createdAt) as BodyInit,{headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="washed-photos.zip"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
 }
}
