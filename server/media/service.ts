import {enqueueDisplay} from '../assets/auto-preview'
import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {databaseNowMs} from '../http/sql-time'
import {readBytes} from '../http/body'
import {keys} from '../business/schema'
import {AssetService,imageSignature} from '../assets/service'
import {retention} from '../assets/retention'
import {inspectMp4} from '../videos/mp4'
import {processMedia,releaseMedia,type MediaOptions} from './client'
import {pairedZip,validatePairedZip} from './zip'
import {buildMotionPhoto,validateMotionPhoto} from '../../media/motion-format'
interface Row{cover_json?:string|null;export_number?:number|null;admin_retry_user_id?:string|null;admin_retry_session_id?:string|null;id:string;user_id:string;session_id:string;video_job_id:string;source_asset_id:string;request_hash:string;pair_id:string;group_id:string;status:string;attempts:number;lease_token:string|null;lease_until:number;next_attempt_at:number;error_code:string|null;result_json:string|null;created_at:number;updated_at:number;deadline_at:number;expires_at:number}
interface Cover {mode:'source_image'|'video_frame';timestampMs:number;sourceImageId?:string}
function coverOptions(value:unknown,duration:number):Cover{
 if(value===undefined)return {mode:'source_image',timestampMs:0}
 if(!value||typeof value!=='object'||Array.isArray(value))throw new AuthError(400,'INVALID_COVER','封面设置不正确')
 const cover=value as Record<string,unknown>;keys(cover,['mode','timestampMs'])
 if(cover.mode==='source_image'&&cover.timestampMs===0)return {mode:'source_image',timestampMs:0}
 if(cover.mode==='video_frame'&&typeof cover.timestampMs==='number'&&Number.isInteger(cover.timestampMs)&&cover.timestampMs>=0&&cover.timestampMs<duration*1000)return {mode:'video_frame',timestampMs:cover.timestampMs}
 throw new AuthError(400,'INVALID_COVER','请选择视频有效时间内的封面帧')
}
const missing=()=>new AuthError(404,'NOT_FOUND','媒体封装任务不存在或不可访问')
const changed=()=>new AuthError(410,'MEDIA_SOURCE_UNAVAILABLE','原视频、会话或文件期限已变化，不能继续封装')
const sha=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as BufferSource)),b=>b.toString(16).padStart(2,'0')).join('')
export class MediaService{
 constructor(readonly env:Env,readonly userId='',readonly sessionId='',readonly target:'ios'|'android'='ios'){}
 // Only these service-owned tables may vary; no client SQL/table names are accepted.
 private prepare(sql:string){return this.env.DB.prepare(sql.replace(/\bmedia_jobs\b/g,this.target==='android'?'motion_jobs':'media_jobs'))}
 private row(id:string){return this.prepare('SELECT * FROM media_jobs WHERE id=? AND user_id=?').bind(id,this.userId).first<Row>()}
 private view(row:Row){return {id:row.id,target:this.target,videoJobId:row.video_job_id,status:row.status,attempts:row.attempts,errorCode:row.error_code,createdAt:row.created_at,expiresAt:row.expires_at,result:row.result_json?JSON.parse(row.result_json):null}}
 private guard(row:Row){
  const admin=!!row.admin_retry_session_id
  return {
   sql:validSessionSql(admin)+` AND EXISTS(SELECT 1 FROM users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL) AND EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND user_id=? AND status='succeeded' AND output_asset_id=?) AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.status='active' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>MAX(?,${databaseNowMs}))`,
   args:[admin?row.admin_retry_session_id:row.session_id,admin?row.admin_retry_user_id:row.user_id,Date.now(),row.user_id,row.video_job_id,row.user_id,row.source_asset_id,row.source_asset_id,row.user_id,Date.now()]
  }
 }
 private async valid(row:Row){const g=this.guard(row);return !!await this.prepare('SELECT 1 AS ok WHERE '+g.sql).bind(...g.args).first()}
 async get(id:string){const row=await this.row(id);if(!row)throw missing();return this.view(row)}
 async list(videoId:string){const row=await this.prepare('SELECT * FROM media_jobs m WHERE user_id=? AND video_job_id=? AND EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=m.video_job_id AND v.user_id=m.user_id AND v.output_asset_id=m.source_asset_id)').bind(this.userId,videoId).first<Row>();return {items:row?[this.view(row)]:[]}}
 async create(body:Record<string,unknown>){
  keys(body,['videoJobId','idempotencyKey','cover']);if(typeof body.videoJobId!=='string'||typeof body.idempotencyKey!=='string'||!/^[A-Za-z0-9_-]{16,100}$/.test(body.idempotencyKey))throw new AuthError(400,'INVALID_MEDIA_INPUT','视频任务和请求编号不正确')
  const hash=await digest(this.env.SESSION_PEPPER,'media-request',body.idempotencyKey),previous=await this.prepare('SELECT * FROM media_jobs WHERE user_id=? AND request_hash=?').bind(this.userId,hash).first<Row>()
  if(previous){if(previous.video_job_id!==body.videoJobId)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求编号已用于其他视频');return this.view(previous)}
  const existing=await this.list(body.videoJobId);if(existing.items.length)return existing.items[0]
  if(!this.env.VIDEO_QUEUE)throw new AuthError(503,'VIDEO_QUEUE_UNAVAILABLE','媒体队列尚未配置')
  const source=await this.prepare("SELECT output_asset_id,source_asset_id,input_json,output_json FROM video_jobs WHERE id=? AND user_id=? AND status='succeeded' AND kind='live'").bind(body.videoJobId,this.userId).first<{output_asset_id:string;source_asset_id:string;input_json:string;output_json:string}>();if(!source?.output_asset_id)throw missing()
  const service=new AssetService(this.env,this.userId),asset=await service.row(source.output_asset_id);if(!service.public(asset).available||asset.content_type!=='video/mp4')throw changed()
  const input=JSON.parse(source.input_json)
  if(this.target==='ios'&&input.appleDeliveryMode==='ios_shortcut')throw new AuthError(409,'LIVE_SHORTCUT_DELIVERY_REQUIRED','此视频请使用 iPhone 快捷指令交付')
  const settings=input.creationSettings
  let cover:Cover|undefined
  if(settings?.quantity){
   if(settings.targets!=='both'&&settings.targets!==(this.target==='ios'?'apple':'android'))throw new AuthError(409,'LIVE_TARGET_NOT_SELECTED','此视频没有选择该交付平台')
   cover=coverOptions(body.cover,Number(JSON.parse(source.output_json).video?.duration))
   if(cover.mode==='source_image'){
    const photo=await service.row(source.source_asset_id)
    if(!service.public(photo).available||!photo.content_type.startsWith('image/'))throw new AuthError(410,'LIVE_COVER_UNAVAILABLE','原图已失效，请选择视频帧')
    cover.sourceImageId=photo.id
   }
  }else if(body.cover!==undefined)throw new AuthError(400,'INVALID_COVER','历史视频使用原封面规则')
  const now=Date.now(),id=(this.target==='android'?'motion-':'media-')+crypto.randomUUID(),row={id,user_id:this.userId,session_id:this.sessionId,video_job_id:body.videoJobId,source_asset_id:asset.id} as Row,g=this.guard(row),expires=Math.min(asset.expires_at,asset.group_expires)
  const ios=this.target==='ios'
  // Android keeps one packaging slot per video. Replace only a terminal slot
  // from a different cut, giving the new request its own id and output files.
  const conflict=ios?'ON CONFLICT DO NOTHING':`ON CONFLICT(user_id,video_job_id) DO UPDATE SET
   id=excluded.id,session_id=excluded.session_id,source_asset_id=excluded.source_asset_id,request_hash=excluded.request_hash,
   pair_id=excluded.pair_id,group_id=excluded.group_id,created_at=excluded.created_at,updated_at=excluded.updated_at,
   deadline_at=excluded.deadline_at,expires_at=excluded.expires_at,cover_json=excluded.cover_json,
   status='queued',attempts=0,lease_token=NULL,lease_until=0,next_attempt_at=0,error_code=NULL,result_json=NULL,
   admin_retry_user_id=NULL,admin_retry_session_id=NULL
   WHERE media_jobs.source_asset_id<>excluded.source_asset_id AND media_jobs.status IN ('succeeded','failed','cancelled')
   ON CONFLICT DO NOTHING`
  const exportColumn=ios?',export_number':''
  const exportNumber=ios?',(SELECT COALESCE(MAX(export_number),0)+1 FROM media_jobs WHERE user_id=? AND export_number IS NOT NULL)':''
  await this.prepare(`INSERT INTO media_jobs(id,user_id,session_id,video_job_id,source_asset_id,request_hash,pair_id,group_id,created_at,updated_at,deadline_at,expires_at,cover_json${exportColumn})
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?${exportNumber} WHERE ${g.sql} ${conflict}`).bind(id,this.userId,this.sessionId,body.videoJobId,asset.id,hash,crypto.randomUUID().toUpperCase(),id+'-group',now,now,Math.min(now+await waitMs(this.env,'package'),expires),expires,cover?JSON.stringify(cover):null,...(ios?[this.userId]:[]),...g.args).run()
  const stored=await this.prepare('SELECT * FROM media_jobs WHERE user_id=? AND video_job_id=?').bind(this.userId,body.videoJobId).first<Row>();if(!stored||stored.source_asset_id!==asset.id)throw changed();if(stored.id===id)await this.enqueue(id);return this.view(stored)
 }
 async enqueue(id:string,delaySeconds=0){try{await this.env.VIDEO_QUEUE?.send({jobId:id},{delaySeconds})}catch{/* Cron recovers the durable queued row. */}}
 async dispatch(id:string){
  const row=await this.row(id);if(!row)throw missing()
  const now=Date.now()
  if(row.status!=='queued'||row.next_attempt_at>now||row.lease_until>now||row.deadline_at<=now||row.attempts>=3)throw new AuthError(409,'MEDIA_NOT_READY_TO_DISPATCH','封装尚未到重试时间或已开始处理')
  if(!await this.valid(row))throw changed()
  if(!this.env.VIDEO_QUEUE)throw new AuthError(503,'VIDEO_QUEUE_UNAVAILABLE','媒体队列尚未配置')
  try{await this.env.VIDEO_QUEUE.send({jobId:id})}catch{throw new AuthError(503,'VIDEO_QUEUE_UNAVAILABLE','无法继续原封装，可稍后重试')}
  return this.view(row)
 }
 async cancel(id:string){const row=await this.row(id);if(!row)throw missing();await this.prepare(`UPDATE media_jobs SET status='cancelled',lease_token=NULL,updated_at=? WHERE id=? AND user_id=? AND status IN ('queued','processing') AND ${validSessionSql()}`).bind(Date.now(),id,this.userId,this.sessionId,this.userId,Date.now()).run();await this.requestCleanup(id);return this.get(id)}
 async retry(id:string,requestedCover?:unknown){const row=await this.row(id);if(!row)throw missing();if(row.status!=='failed')throw new AuthError(409,'MEDIA_ALREADY_STARTED','仅失败封装可明确重试');const current={...row,session_id:this.sessionId,admin_retry_user_id:null,admin_retry_session_id:null};if(!await this.valid(current))throw changed();const g=this.guard(current)
  let coverJson=row.cover_json??null
  if(requestedCover!==undefined){
   if(!coverJson)throw new AuthError(400,'INVALID_COVER','历史视频使用原封面规则')
   const source=await this.prepare('SELECT source_asset_id,output_json FROM video_jobs WHERE id=? AND user_id=?').bind(row.video_job_id,row.user_id).first<{source_asset_id:string;output_json:string}>()
   if(!source)throw changed()
   const cover=coverOptions(requestedCover,Number(JSON.parse(source.output_json).video?.duration))
   if(cover.mode==='source_image')cover.sourceImageId=source.source_asset_id
   coverJson=JSON.stringify(cover)
  }
  await this.requestCleanup(id)
  // A failed attempt's group may already be deleting. Use a new isolated group for an explicit retry.
  const updated=await this.prepare(`UPDATE media_jobs SET status='queued',admin_retry_user_id=NULL,admin_retry_session_id=NULL,session_id=?,group_id=?,cover_json=?,attempts=0,lease_token=NULL,lease_until=0,next_attempt_at=0,error_code=NULL,deadline_at=?,updated_at=? WHERE id=? AND status='failed' AND group_id=? AND ${g.sql}`).bind(this.sessionId,id+'-group-'+crypto.randomUUID(),coverJson,Math.min(Date.now()+await waitMs(this.env,'package'),row.expires_at),Date.now(),id,row.group_id,...g.args).run()
  if(updated.meta.changes===1)await this.enqueue(id)
  return this.get(id)
 }
 async retryAsAdmin(id:string,actor:{userId:string;sessionId:string},expectedUpdatedAt:number){
  const row=await this.row(id)
  if(!row)throw missing()
  if(row.status!=='failed'||row.updated_at!==expectedUpdatedAt)throw new AuthError(409,'MEDIA_CHANGED','任务状态已变化，请刷新后重试')
  if(!this.env.VIDEO_QUEUE)throw new AuthError(503,'VIDEO_QUEUE_UNAVAILABLE','媒体队列尚未配置')
  const current={...row,admin_retry_user_id:actor.userId,admin_retry_session_id:actor.sessionId}
  const g=this.guard(current),now=Date.now()
  const results=await this.env.DB.batch([
   this.prepare(`INSERT OR IGNORE INTO media_cleanup_groups(group_id) SELECT group_id FROM media_jobs WHERE id=? AND status='failed' AND group_id=? AND updated_at=? AND ${g.sql}`).bind(id,row.group_id,expectedUpdatedAt,...g.args),
   this.prepare(`UPDATE media_jobs SET status='queued',admin_retry_user_id=?,admin_retry_session_id=?,group_id=?,attempts=0,lease_token=NULL,lease_until=0,next_attempt_at=0,error_code=NULL,result_json=NULL,deadline_at=?,updated_at=? WHERE id=? AND user_id=? AND status='failed' AND group_id=? AND updated_at=? AND ${g.sql}`)
    .bind(actor.userId,actor.sessionId,id+'-group-'+crypto.randomUUID(),Math.min(now+await waitMs(this.env,'package'),row.expires_at),now,id,row.user_id,row.group_id,expectedUpdatedAt,...g.args),
   this.env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'media_task_retried',?,?,?,? WHERE changes()=1")
    .bind(crypto.randomUUID(),actor.userId,id,JSON.stringify({target:this.target}),now,now+180*86400000)
  ])
  if(results[1].meta.changes!==1)throw new AuthError(409,'MEDIA_CHANGED','管理员权限、任务或来源文件已变化，请刷新后核对')
  await this.enqueue(id)
  return {id,status:'queued'}
 }
 private async requestCleanup(id:string){
  await this.prepare("INSERT OR IGNORE INTO media_cleanup_groups(group_id) SELECT group_id FROM media_jobs WHERE id=? AND status IN ('failed','cancelled') AND (cover_json IS NOT NULL OR EXISTS(SELECT 1 FROM asset_groups WHERE id=media_jobs.group_id))").bind(id).run()
  const row=await this.prepare("SELECT group_id FROM media_jobs WHERE id=? AND status IN ('failed','cancelled')").bind(id).first<{group_id:string}>();if(row)await this.reconcileGroup(row.group_id)
 }
 private async reconcileGroup(id:string){
  const group=await this.prepare('SELECT status FROM asset_groups WHERE id=?').bind(id).first<{status:string}>()
  if(!group){
   // New deliveries share the video group. Only this failed generation's
   // individual pending files may be cleaned, never the shared group.
   for(const suffix of ['cover','mp4','motion','mov','zip']){
    const file=await this.prepare('SELECT id,object_key,status FROM assets WHERE id=?').bind(id+'-'+suffix).first<{id:string;object_key:string;status:string}>()
    if(!file||file.status==='active')continue
    if(file.status==='deleted'&&!await this.env.MEDIA.head(file.object_key))continue
    await this.prepare("UPDATE assets SET status='deleting',updated_at=? WHERE id=? AND status!='active'").bind(Date.now(),file.id).run()
   }
   return
  }
  if(group.status==='deleted'){
   const files=await this.prepare('SELECT object_key FROM assets WHERE asset_group_id=?').bind(id).all<{object_key:string}>();let reappeared=false
   for(const file of files.results)if(await this.env.MEDIA.head(file.object_key)){reappeared=true;break}
   // Keep the durable tombstone, but do not consume global cleanup slots for an empty deleted group.
   if(!reappeared)return
  }
  await this.env.DB.prepare("UPDATE asset_groups SET status='cleanup_failed',cleanup_requested_at=COALESCE(cleanup_requested_at,?),cleanup_lease_until=0,cleanup_error='MEDIA_OUTPUT_DISCARDED' WHERE id=? AND NOT EXISTS(SELECT 1 FROM media_jobs WHERE group_id=? AND status='succeeded') AND NOT EXISTS(SELECT 1 FROM motion_jobs WHERE group_id=? AND status='succeeded')").bind(Date.now(),id,id,id).run()
 }
 async recover(){
  const now=Date.now();await this.prepare("UPDATE media_jobs SET status='failed',error_code='MEDIA_DEADLINE_EXCEEDED',lease_token=NULL,updated_at=? WHERE status IN ('queued','processing') AND (deadline_at<=? OR (attempts>=3 AND lease_until<=?))").bind(now,now,now).run()
  const rows=await this.prepare("SELECT id,status FROM media_jobs WHERE (status IN ('queued','processing') AND lease_until<=? AND next_attempt_at<=? AND deadline_at>?) OR (status IN ('failed','cancelled') AND next_attempt_at<=?) ORDER BY next_attempt_at,created_at LIMIT 20").bind(now,now,now,now).all<{id:string;status:string}>()
  for(const row of rows.results)if(['failed','cancelled'].includes(row.status)){await this.requestCleanup(row.id);await this.prepare('UPDATE media_jobs SET next_attempt_at=? WHERE id=?').bind(now+300000,row.id).run()}else await this.enqueue(row.id)
  const discarded=await this.prepare('SELECT group_id FROM media_cleanup_groups WHERE next_attempt_at<=? ORDER BY next_attempt_at,group_id LIMIT 20').bind(now).all<{group_id:string}>()
  for(const row of discarded.results){await this.reconcileGroup(row.group_id);await this.prepare('UPDATE media_cleanup_groups SET next_attempt_at=? WHERE group_id=?').bind(now+300000,row.group_id).run()}
 }
 async process(id:string){
  const row=await this.prepare('SELECT * FROM media_jobs WHERE id=?').bind(id).first<Row>();if(!row)return
  if(['failed','cancelled'].includes(row.status)){await this.requestCleanup(id);return}if(row.status==='succeeded'||row.lease_until>Date.now()||row.next_attempt_at>Date.now())return
  if(!await this.valid(row)||row.deadline_at<=Date.now()){await this.fail(row,'MEDIA_SOURCE_UNAVAILABLE');return}
  const claim=crypto.randomUUID(),now=Date.now(),g=this.guard(row),claimed=await this.prepare(`UPDATE media_jobs SET status='processing',lease_token=?,lease_until=?,attempts=attempts+1,updated_at=? WHERE id=? AND status IN ('queued','processing') AND lease_until<=? AND attempts<3 AND deadline_at>MAX(?,${databaseNowMs}) AND group_id=? AND session_id=? AND deadline_at=? AND ${g.sql}`).bind(claim,now+70000+await waitMs(this.env,'compose'),now,id,now,now,row.group_id,row.session_id,row.deadline_at,...g.args).run();if(claimed.meta.changes!==1)return
  const invocationId=crypto.randomUUID()
  try{
   const asset=await new AssetService(this.env,row.user_id).row(row.source_asset_id),object=await this.env.MEDIA.get(asset.object_key);if(!object)throw changed();const bytes=await readBytes(object as any,16*1024*1024);if(bytes.length!==asset.file_size||!asset.checksum_sha256||await sha(bytes)!==asset.checksum_sha256)throw changed();const original=inspectMp4(bytes)
   const cover=row.cover_json?JSON.parse(row.cover_json) as Cover:undefined
   const cameraModel=await this.prepare("SELECT json_extract(input_json,'$.creationSettings.cameraModel') AS model FROM video_jobs WHERE id=? AND user_id=?").bind(row.video_job_id,row.user_id).first<string>('model')
   const options:MediaOptions={invocationId,normalized:!!cover,coverMs:cover?.timestampMs,cameraModel:cameraModel??undefined}
   if(cover?.sourceImageId){
    const service=new AssetService(this.env,row.user_id),photo=await service.row(cover.sourceImageId)
    const source=service.public(photo).available?await this.env.MEDIA.get(photo.object_key):null
    if(!source||source.size!==photo.file_size||source.size>8*1024*1024)throw new AuthError(410,'LIVE_COVER_UNAVAILABLE','原图封面不可用')
    const image=await readBytes(source as any,8*1024*1024)
    if(!imageSignature(image,photo.content_type)||await sha(image)!==photo.checksum_sha256)throw new AuthError(410,'LIVE_COVER_UNAVAILABLE','原图封面不可用')
    options.sourceImage={bytes:image,mime:photo.content_type}
   }
   const result=await processMedia(this.env,bytes,row.pair_id,this.target,options)
   if(result.video.width!==original.width||result.video.height!==original.height||Math.abs(result.video.duration-original.duration)>0.1)throw new AuthError(502,'MEDIA_PROFILE_MISMATCH','封装参数与原视频不一致')
   if(!await this.valid(row))throw changed();await this.publish(row,claim,result,row.cover_json?asset.asset_group_id:row.group_id)
  }catch(error){
   const current=await this.prepare('SELECT status FROM media_jobs WHERE id=?').bind(id).first<{status:string}>();if(current?.status==='succeeded')return
   if(current?.status==='cancelled'){await this.requestCleanup(id);return}
   const code=error instanceof AuthError?error.code:'MEDIA_PROCESSING_FAILED'
   if(['MEDIA_SOURCE_UNAVAILABLE','MEDIA_PROCESSOR_UNAVAILABLE','LIVE_COVER_UNAVAILABLE'].includes(code)||row.attempts>=2){await this.fail(row,code,claim);return}
   await this.prepare("UPDATE media_jobs SET status='queued',error_code=?,lease_token=NULL,lease_until=0,next_attempt_at=?,updated_at=? WHERE id=? AND lease_token=? AND status='processing'").bind(code,Date.now()+30000,Date.now(),id,claim).run();await this.enqueue(id,30)
  }finally{await releaseMedia(this.env,invocationId)}
 }
 private async fail(row:Row,code:string,claim?:string){await this.prepare(`UPDATE media_jobs SET status='failed',error_code=?,lease_token=NULL,updated_at=? WHERE id=? AND group_id=? AND session_id=? AND status IN ('queued','processing') ${claim?'AND lease_token=?':''}`).bind(code,Date.now(),row.id,row.group_id,row.session_id,...claim?[claim]:[]).run();await this.requestCleanup(row.id)}
 private async publish(row:Row,claim:string,result:Awaited<ReturnType<typeof processMedia>>,storageGroup:string){
  const now=Date.now(),g=this.guard(row),policy=await retention(this.env,'generated_video',now),expires=Math.min(row.expires_at,policy.expiresAt)
  const stem=this.target==='android'?'Motion-'+row.pair_id:row.export_number?'IMG_'+String(row.export_number).padStart(4,'0'):'Live-'+row.pair_id
  const cover=row.cover_json?JSON.parse(row.cover_json) as Cover:undefined
  const manifest={version:1,target:this.target,pairId:row.pair_id,stillTime:result.stillTime,video:result.video,deviceVerified:false,format:this.target==='ios'?'apple_live_photo_pair':'android_motion_photo',formatVersion:'1.0',validatorVersion:'1',validationStatus:'passed',deviceVerificationStatus:'not_tested',durationMs:Math.round(result.video.duration*1000),coverTimestampUs:Math.round(result.stillTime*1000000),videoCodec:'h264',audioCodec:null,coverMode:cover?.mode??'video_frame',warnings:cover?.mode==='source_image'?['SOURCE_FRAME_MATCH_NOT_VERIFIED']:[]}
  let androidMetadata:Record<string,unknown>={}
  let files:Array<{suffix:string;filename:string;contentType:string;assetType:string;bytes:Uint8Array}>
  if(this.target==='android'){
   const timestampUs=Math.round(result.stillTime*1000000),motion=buildMotionPhoto(result.cover,result.videoBytes,timestampUs),checked=validateMotionPhoto(motion)
   if(checked.presentationTimestampUs!==timestampUs||checked.videoLength!==result.videoBytes.length)throw new AuthError(502,'INVALID_MOTION_PHOTO','Android文件结构校验失败')
   androidMetadata={androidProfile:'google',motionPhotoVersion:'1.0',videoBytes:checked.videoLength,videoOffset:checked.videoOffset,xmpValidated:true,totalBytes:motion.length}
   files=[{suffix:'cover',filename:stem+'.jpg',contentType:'image/jpeg',assetType:'generated_image',bytes:result.cover},{suffix:'mp4',filename:stem+'.mp4',contentType:'video/mp4',assetType:'generated_video',bytes:result.videoBytes},{suffix:'motion',filename:stem+(cover?'_MP.jpg':'.MP.jpg'),contentType:'image/jpeg',assetType:'generated_video',bytes:motion}]
  }else{
   const jpeg=stem+(row.export_number?'.JPG':'.jpg'),mov=stem+'.MOV'
   const entries=[{name:jpeg,bytes:result.cover},{name:mov,bytes:result.videoBytes},cover?{name:'README.txt',bytes:new TextEncoder().encode('请以原文件方式传输并解压，将同名 JPG 和 MOV 一起保留。照片图库识别与导入方式取决于设备和系统版本。\n')}:{name:stem+'.json',bytes:new TextEncoder().encode(JSON.stringify({...manifest,files:[jpeg,mov]},null,2))}]
   const zip=pairedZip(entries,row.created_at)
   validatePairedZip(zip,entries,row.created_at)
   files=[{suffix:'cover',filename:jpeg,contentType:'image/jpeg',assetType:'generated_image',bytes:result.cover},{suffix:'mov',filename:mov,contentType:'video/quicktime',assetType:'generated_video',bytes:result.videoBytes},{suffix:'zip',filename:stem+'.zip',contentType:'application/zip',assetType:'generated_video',bytes:zip}]
  }
  const guarded=`EXISTS(SELECT 1 FROM media_jobs WHERE id=? AND status='processing' AND lease_token=? AND group_id=? AND session_id=? AND ${g.sql})`
  if(!cover)await this.prepare(`INSERT OR IGNORE INTO asset_groups(id,user_id,group_type,created_at,updated_at,expires_at,retention_policy_version) SELECT ?,?,?, ?,?,?,? WHERE ${guarded}`).bind(row.group_id,row.user_id,this.target==='android'?'motion_photo':'paired_media',now,now,expires,policy.version,row.id,claim,row.group_id,row.session_id,...g.args).run()
  const fileMetadata:Array<{id:string;filename:string;bytes:number;checksumSha256:string;mime:string}>=[]
  for(const file of files){
   const id=row.group_id+'-'+file.suffix,key='users/'+row.user_id+'/'+row.group_id+'/'+id,hash=await sha(file.bytes)
   fileMetadata.push({id,filename:file.filename,bytes:file.bytes.length,checksumSha256:hash,mime:file.contentType})
   await this.prepare(`INSERT OR IGNORE INTO assets(id,user_id,asset_group_id,asset_type,object_key,filename,content_type,file_size,checksum_sha256,upload_token_hash,upload_expires_at,created_at,updated_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,'',0,?,?,g.expires_at FROM asset_groups g WHERE g.id=? AND g.user_id=? AND g.status='active' AND ${guarded}`).bind(id,row.user_id,storageGroup,file.assetType,key,file.filename,file.contentType,file.bytes.length,hash,now,now,storageGroup,row.user_id,row.id,claim,row.group_id,row.session_id,...g.args).run()
   const staged=await new AssetService(this.env,row.user_id).row(id);if(staged.status!=='pending'||staged.file_size!==file.bytes.length||staged.checksum_sha256!==hash||!await this.valid(row))throw changed()
   const put=await this.env.MEDIA.put(key,file.bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:file.contentType},customMetadata:{sha256:hash}});if(!put){const object=await this.env.MEDIA.head(key);if(!object||object.size!==file.bytes.length||object.customMetadata?.sha256!==hash)throw changed()}
  }
  const group=await this.prepare('SELECT expires_at FROM asset_groups WHERE id=?').bind(storageGroup).first<{expires_at:number}>(),output={...manifest,...androidMetadata,files:fileMetadata,expiresAt:group!.expires_at,coverAssetId:row.group_id+'-cover',...(this.target==='android'?{motionAssetId:row.group_id+'-motion',mp4AssetId:row.group_id+'-mp4'}:{movAssetId:row.group_id+'-mov',zipAssetId:row.group_id+'-zip'})}
  const ids=fileMetadata.map(file=>file.id)
  const done=await this.env.DB.batch([
   this.prepare(`UPDATE media_jobs SET status='succeeded',result_json=?,lease_token=NULL,error_code=NULL,updated_at=? WHERE id=? AND status='processing' AND lease_token=? AND group_id=? AND session_id=? AND deadline_at=? AND deadline_at>MAX(?,${databaseNowMs}) AND ${g.sql} AND (SELECT COUNT(*) FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id WHERE a.asset_group_id=? AND a.id IN (?,?,?) AND a.user_id=media_jobs.user_id AND a.status='pending' AND g.status='active' AND MIN(a.expires_at,g.expires_at)>MAX(?,${databaseNowMs}))=3`).bind(JSON.stringify(output),Date.now(),row.id,claim,row.group_id,row.session_id,row.deadline_at,Date.now(),...g.args,storageGroup,...ids,Date.now()),
   this.prepare("UPDATE assets SET status='active',version=version+1,updated_at=? WHERE asset_group_id=? AND id IN (?,?,?) AND status='pending' AND changes()=1 AND EXISTS(SELECT 1 FROM media_jobs WHERE id=? AND status='succeeded' AND group_id=?)").bind(Date.now(),storageGroup,...ids,row.id,row.group_id)
  ]);if(done[0].meta.changes!==1)throw changed()
  for(const f of fileMetadata)if(f.mime.startsWith('image/'))await enqueueDisplay(this.env,'asset',f.id)
 }
}
