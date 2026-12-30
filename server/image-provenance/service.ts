import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {AssetService} from '../assets/service'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {parseLocalC2pa,classifyProvenance,type ProvenanceReport,type ProviderResult} from '../../src/shared/image-provenance'
import {runDetectionProvider,DetectionError,type DetectionProvider} from './providers'
interface Row{id:string;user_id:string;asset_id:string;request_key:string;request_hash:string;source_sha256:string;filename:string;content_type:string;local_json:string;openai_json:string;google_json:string;manual_json:string;version:number;created_at:number;expires_at:number}
const sha=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as BufferSource)),b=>b.toString(16).padStart(2,'0')).join('')
const bad=(message='检测参数不正确')=>new AuthError(400,'INVALID_DETECTION_INPUT',message)
export class ProvenanceService{
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string){}
 private async row(id:string){const r=await this.env.DB.prepare('SELECT * FROM image_provenance_reports WHERE id=? AND user_id=?').bind(id,this.userId).first<Row>();if(!r)throw new AuthError(404,'NOT_FOUND','检测报告不存在或不可访问');if(r.expires_at<=Date.now())throw new AuthError(410,'REPORT_EXPIRED','检测报告已到期');return r}
 private view(r:Row):ProvenanceReport{
  const local=parseLocalC2pa(JSON.parse(r.local_json),true),provider=(raw:string):ProviderResult=>{const value=JSON.parse(raw);return value.status==='running'&&(value.deadlineAt??value.startedAt+90000)<Date.now()?{...value,status:'unknown',errorCode:'PROVIDER_REQUEST_UNKNOWN'}:value},openai=provider(r.openai_json),google=provider(r.google_json)
  return {id:r.id,assetId:r.asset_id,filename:r.filename,contentType:r.content_type,sourceSha256:r.source_sha256,local,openai,google,manual:JSON.parse(r.manual_json),overall:classifyProvenance(local,openai,google),version:r.version,createdAt:r.created_at,expiresAt:r.expires_at}
 }
 async get(id:string){return this.view(await this.row(id))}
 async list(assetId?:string,offset=0){
  const rows=await this.env.DB.prepare('SELECT * FROM image_provenance_reports WHERE user_id=? AND expires_at>?'+(assetId?' AND asset_id=?':'')+' ORDER BY created_at DESC,id DESC LIMIT 51 OFFSET ?').bind(this.userId,Date.now(),...(assetId?[assetId]:[]),offset).all<Row>()
  return {items:rows.results.slice(0,50).map(r=>this.view(r)),nextOffset:rows.results.length>50?offset+50:null}
 }
 private async source(assetId:string){const assets=new AssetService(this.env,this.userId),row=await assets.row(assetId);if(!assets.public(row).available||!['image/jpeg','image/png','image/webp'].includes(row.content_type)||row.file_size>8*1024*1024)throw new AuthError(410,'SOURCE_UNAVAILABLE','请选择有效且不超过8MB的JPEG、PNG或WebP图片');return row}
 async create(body:Record<string,unknown>){
  if(Object.keys(body).some(k=>!['assetId','sourceSha256','local','requestKey'].includes(k))||typeof body.assetId!=='string'||body.assetId.length>100||typeof body.sourceSha256!=='string'||!/^[a-f0-9]{64}$/.test(body.sourceSha256)||typeof body.requestKey!=='string'||!/^[A-Za-z0-9_-]{16,100}$/.test(body.requestKey))throw bad()
  let local;try{local=parseLocalC2pa(body.local)}catch(e){throw bad((e as Error).message)}
  const requestHash=await digest(this.env.SESSION_PEPPER,'provenance-request',JSON.stringify({assetId:body.assetId,sourceSha256:body.sourceSha256,local})),key=await digest(this.env.SESSION_PEPPER,'provenance-key',body.requestKey),old=await this.env.DB.prepare('SELECT * FROM image_provenance_reports WHERE user_id=? AND request_key=?').bind(this.userId,key).first<Row>()
  if(old){if(old.request_hash!==requestHash)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求编号已用于其他检测，请重新开始');return this.get(old.id)}
  const source=await this.source(body.assetId),object=await this.env.MEDIA.get(source.object_key)
  if(!object)throw new AuthError(410,'SOURCE_UNAVAILABLE','原图文件不可用')
  if(object.size!==source.file_size){await object.body.cancel();throw new AuthError(409,'SOURCE_CHANGED','原图文件大小不一致')}
  const bytes=new Uint8Array(await object.arrayBuffer()),fingerprint=await sha(bytes)
  if(bytes.length!==source.file_size||fingerprint!==source.checksum_sha256||fingerprint!==body.sourceSha256)throw new AuthError(409,'SOURCE_CHANGED','原图指纹与检测结果不一致，请重新检测')
  const id=crypto.randomUUID(),now=Date.now(),result=await this.env.DB.prepare(`INSERT OR IGNORE INTO image_provenance_reports(id,user_id,asset_id,request_key,request_hash,source_sha256,filename,content_type,local_json,created_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${validSessionSql()} AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.version=? AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>?)`).bind(id,this.userId,source.id,key,requestHash,fingerprint,source.filename,source.content_type,JSON.stringify(local),now,Math.min(source.expires_at,source.group_expires),this.sessionId,this.userId,now,source.id,this.userId,source.version,now).run()
  const row=await this.env.DB.prepare('SELECT * FROM image_provenance_reports WHERE user_id=? AND request_key=?').bind(this.userId,key).first<Row>()
  if(!row||row.request_hash!==requestHash)throw new AuthError(result.meta.changes?409:401,'REPORT_NOT_SAVED','登录或原图状态已变化，报告未保存')
  return this.view(row)
 }
 async external(id:string,provider:DetectionProvider,version:unknown,consent:unknown){
  if(consent!==true)throw new AuthError(403,'EXTERNAL_CONSENT_REQUIRED','请先同意将这张图片发送给所选检测服务')
  const row=await this.row(id),column=provider==='openai'?'openai_json':'google_json',old:ProviderResult=JSON.parse(row[column])
  if(version!==row.version)throw new AuthError(409,'REPORT_CONFLICT','报告已更新，请读取最新结果')
  if(['completed','running','unknown'].includes(old.status))return this.view(row)
  const source=await this.source(row.asset_id),object=await this.env.MEDIA.get(source.object_key)
  if(!object)throw new AuthError(410,'SOURCE_UNAVAILABLE','原图文件不可用')
  const bytes=new Uint8Array(await object.arrayBuffer());if(bytes.length!==source.file_size||await sha(bytes)!==row.source_sha256)throw new AuthError(409,'SOURCE_CHANGED','原图已变化，不能沿用旧检测报告')
  const pendingMs=await waitMs(this.env,'detection')+55000,startedAt=Date.now(),running={status:'running',deadlineAt:startedAt+pendingMs,startedAt,consentAt:startedAt,consentVersion:'2026-12-11'},claim=await this.env.DB.prepare(`UPDATE image_provenance_reports SET ${column}=?,version=version+1 WHERE id=? AND user_id=? AND version=? AND expires_at>? AND ${validSessionSql()} AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.version=? AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>?) AND (SELECT COALESCE(SUM(CASE WHEN json_extract(openai_json,'$.status')='running' AND json_extract(openai_json,'$.startedAt')>? THEN 1 ELSE 0 END + CASE WHEN json_extract(google_json,'$.status')='running' AND json_extract(google_json,'$.startedAt')>? THEN 1 ELSE 0 END),0) FROM image_provenance_reports WHERE user_id=?)<2`).bind(JSON.stringify(running),id,this.userId,row.version,startedAt,this.sessionId,this.userId,startedAt,source.id,this.userId,source.version,startedAt,startedAt-pendingMs,startedAt-pendingMs,this.userId).run()
  if(claim.meta.changes!==1)throw new AuthError(409,'DETECTION_BUSY','检测并发已满或报告已更新，请稍后刷新')
  let result:ProviderResult
  const beforeSubmit=async()=>{
   const valid=await this.env.DB.prepare(`SELECT 1 AS ok WHERE ${validSessionSql()} AND EXISTS(SELECT 1 FROM image_provenance_reports WHERE id=? AND user_id=? AND expires_at>? AND json_extract(${column},'$.status')='running' AND json_extract(${column},'$.startedAt')=?) AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.version=? AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>?)`).bind(this.sessionId,this.userId,Date.now(),id,this.userId,Date.now(),startedAt,source.id,this.userId,source.version,Date.now()).first()
   if(!valid)throw new DetectionError('SOURCE_OR_SESSION_CHANGED','failed')
  }
  try{result=await runDetectionProvider(this.env,provider,bytes,source.content_type,beforeSubmit)}catch(e){result=e instanceof DetectionError?{status:e.status,errorCode:e.code,checkedAt:Date.now()}:{status:'unknown',errorCode:'PROVIDER_REQUEST_UNKNOWN',checkedAt:Date.now()}}
  const saved=await this.env.DB.prepare(`UPDATE image_provenance_reports SET ${column}=?,version=version+1 WHERE id=? AND user_id=? AND json_extract(${column},'$.status')='running' AND json_extract(${column},'$.startedAt')=? AND ${validSessionSql()}`).bind(JSON.stringify({...result,startedAt,consentAt:startedAt,consentVersion:'2026-12-11'}),id,this.userId,startedAt,this.sessionId,this.userId,Date.now()).run()
  if(saved.meta.changes!==1)throw new AuthError(401,'REPORT_NOT_SAVED','登录已失效，外部结果未发布；已发送的请求不会自动重复')
  return this.get(id)
 }
 async manual(id:string,version:unknown,result:unknown){
  await this.row(id);if(!['detected','not_detected','inconclusive'].includes(result as string))throw bad('请选择官方人工复核结果')
  const now=Date.now(),saved=await this.env.DB.prepare(`UPDATE image_provenance_reports SET manual_json=?,version=version+1 WHERE id=? AND user_id=? AND version=? AND ${validSessionSql()}`).bind(JSON.stringify({status:'manual_official_check',result,checkedAt:now}),id,this.userId,version,this.sessionId,this.userId,now).run()
  if(saved.meta.changes!==1)throw new AuthError(409,'REPORT_CONFLICT','报告或登录状态已变化，请刷新')
  return this.get(id)
 }
 async download(id:string){return new Response(JSON.stringify({schemaVersion:'1.0',...await this.get(id),verificationScope:'本地C2PA摘要由当前浏览器验证并提交；服务器核对文件SHA-256，不重复验签。外部结果由服务器调用官方接口；人工记录由用户确认。'},null,2),{headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="provenance-report.json"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})}
}
