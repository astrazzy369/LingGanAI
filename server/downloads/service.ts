import type {ShortcutBatchItem} from '../../src/shared/live-shortcut'
import {coverTimeSeconds} from '../../src/shared/live-cut'
import {composition} from '../business/note-delivery'
import {previewBytes} from './preview'
import {shortcutInstallation} from './installation'
import type {Env} from '../../src/worker/env'
import type {R2ObjectBody} from '@cloudflare/workers-types'
import {AuthError} from '../auth/errors'
import {digest,randomToken} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {databaseNowMs} from '../http/sql-time'
import {keys,string} from '../business/schema'
import {AssetService} from '../assets/service'
import {shortcutSessionPath,isShortcutBatch,type ShortcutVideo,type ShortcutBatch,type PublicShortcutBatch} from '../../src/shared/live-shortcut'
// Live rounds occupy a separate namespace from static photo batches.
// No write on scan. At most three claims per item, removed with the link.
function roundPath(round:string,index:number){
 if(!/^[a-f0-9]{32}$/.test(round)||index<0)throw unavailable()
 return '$.live.r'+round+'.i'+index
}
interface Link{photo_batches:string;copy_index:number;topic_selection_json:string|null;copy_run_id:string|null;id:string;user_id:string;asset_ids_json:string;expires_at:number;max_downloads:number;download_count:number;revoked_at:number|null;created_at:number;shortcut_video_job_id:string|null;shortcut_data_json:string|null}
const unavailable=()=>new AuthError(410,'DOWNLOAD_UNAVAILABLE','链接已到期、撤销、次数用尽或文件不可用')
const eligibleVideo=`v.kind='live' AND v.status='succeeded' AND COALESCE(json_extract(v.input_json,'$.creationSettings.targets'),'apple') IN ('apple','both')`
const validFiles=(alias:string)=>`EXISTS(SELECT 1 FROM users u WHERE u.id=${alias}.user_id AND u.status='active' AND u.email_verified_at IS NOT NULL)
 AND (${alias}.shortcut_data_json IS NULL
  OR (json_extract(${alias}.shortcut_data_json,'$.version')=2 AND NOT EXISTS(
   SELECT 1 FROM json_each(${alias}.shortcut_data_json,'$.items') j LEFT JOIN video_jobs v
    ON v.id=json_extract(j.value,'$.videoJobId') AND v.user_id=${alias}.user_id
   WHERE v.id IS NULL OR NOT (${eligibleVideo}) OR v.output_asset_id IS NOT json_extract(j.value,'$.assetId')
    OR json_extract(${alias}.asset_ids_json,'$['||COALESCE(json_extract(j.value,'$.position'),j.key)||']') IS NOT v.output_asset_id))
  OR EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=${alias}.shortcut_video_job_id AND v.user_id=${alias}.user_id
   AND ${eligibleVideo} AND v.output_asset_id=json_extract(${alias}.asset_ids_json,'$[0]')))
 AND NOT EXISTS(SELECT 1 FROM json_each(${alias}.asset_ids_json) j LEFT JOIN assets a ON a.id=j.value AND a.user_id=${alias}.user_id LEFT JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id IS NULL OR g.id IS NULL OR a.status!='active' OR g.status!='active' OR MIN(a.expires_at,g.expires_at)<=MAX(?,${databaseNowMs}))`
export class DownloadService{
 constructor(readonly env:Env,readonly userId='',readonly sessionId=''){}
 private hash(token:string){return digest(this.env.SESSION_PEPPER,'download-link',token)}
 async create(input:Record<string,unknown>){
  if(input.copyRunId!==undefined&&input.assetIds===undefined){
   keys(input,['copyRunId','topics','copyIndex'])
   const id=string(input.copyRunId,100,true)
   if(input.copyIndex!==undefined&&(input.topics!==undefined||typeof input.copyIndex!=='number'||![0,1,2].includes(input.copyIndex)))throw unavailable()
   if(input.topics===undefined)return this.issue([],undefined,id,undefined,Number(input.copyIndex??0))
   const topics=input.topics
   if(!Array.isArray(topics)||!topics.length||new Set(topics).size!==topics.length)throw new AuthError(400,'INVALID_TOPICS','请选择本次推荐的话题')
   const row=await this.env.DB.prepare(`SELECT p.feature,p.result_json,e.titles_json FROM provider_runs p
    LEFT JOIN title_variant_edits e ON e.run_id=p.id AND e.user_id=p.user_id
    WHERE p.id=? AND p.user_id=? AND p.feature IN ('topics','title-variants') AND p.status='succeeded'`).bind(id,this.userId).first<{feature:string;result_json:string;titles_json:string|null}>()
   if(row?.feature==='title-variants'){
    const allowed=new Set(row.titles_json?JSON.parse(row.titles_json):JSON.parse(row.result_json).titles)
    if(topics.some(t=>typeof t!=='string'||!allowed.has(t)))throw unavailable()
    return this.issue([],undefined,id,topics)
   }
   const raw=row?.result_json
   if(!raw)throw unavailable()
   const allowed=new Set<string>((JSON.parse(raw).tags??[]).map((tag:string)=>tag.trim().replace(/^#+/,'').trim()))
   if(topics.some(tag=>typeof tag!=='string'||!tag||!allowed.has(tag)))throw new AuthError(400,'INVALID_TOPICS','话题与当前结果不符')
   return this.issue([],undefined,id,topics)
  }
  keys(input,['assetIds','copyRunId','composition'])
  const ids=input.assetIds
  if(!Array.isArray(ids)||ids.length<1||ids.length>10||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!id||id.length>100))throw new AuthError(400,'INVALID_DOWNLOAD_FILES','请选择1–10个不同的本人有效文件')
  if(input.composition!==undefined){
   if(input.copyRunId!==undefined)throw unavailable()
   const layout=await composition(this.env,this.userId,ids,input.composition)
   const files=[...ids],metadata:ShortcutBatch={version:2,items:[],layout:{staticLimit:0,copy:layout.omitCopy?undefined:layout.copy}}
   let ttl=86400
   for(const [position,id] of ids.entries()){
    const entry=layout.live.find(item=>item.imageId===id&&item.active)
    const source=await new AssetService(this.env,this.userId).row(id)
    if(!source.content_type.startsWith('image/'))throw unavailable()
    if(!entry)continue
    const video=await this.shortcutVideo({videoJobId:entry.jobId})
    files[position]=video.assetId
    ttl=Math.min(ttl,video.ttl)
    metadata.items.push({position,assetId:video.assetId,videoJobId:video.videoJobId,...video.metadata})
   }
   return this.issue(files,{metadata,ttl})
  }
  return this.issue(ids,undefined,input.copyRunId===undefined?undefined:string(input.copyRunId,100,true))
 }
 async createShortcut(input:Record<string,unknown>){
  const video=await this.shortcutVideo(input)
  return this.issue([video.assetId],{videoJobId:video.videoJobId,metadata:video.metadata,ttl:video.ttl})
 }
 async createShortcutBatch(input:Record<string,unknown>){
  keys(input,['videoJobIds'])
  const ids=input.videoJobIds
  if(!Array.isArray(ids)||ids.length<1||ids.length>9||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!id||id.length>100)){
   throw new AuthError(400,'INVALID_SHORTCUT_BATCH','请选择1–9条不同的本人已完成 Live 视频')
  }
  const videos=await Promise.all(ids.map(videoJobId=>this.shortcutVideo({videoJobId})))
  const assetIds=videos.map(video=>video.assetId)
  if(new Set(assetIds).size!==assetIds.length)throw new AuthError(400,'INVALID_SHORTCUT_BATCH','所选视频包含重复文件')
  const metadata:ShortcutBatch={version:2,items:videos.map(({assetId,videoJobId,metadata})=>({assetId,videoJobId,...metadata}))}
  return this.issue(assetIds,{metadata,ttl:videos[0].ttl})
 }
 private async shortcutVideo(input:Record<string,unknown>){
  keys(input,['videoJobId','coverTimestampSeconds'])
  const videoJobId=string(input.videoJobId,100,true)
  const job=await this.env.DB.prepare(`SELECT v.output_asset_id,v.output_json FROM video_jobs v WHERE v.id=? AND v.user_id=? AND ${eligibleVideo}`)
   .bind(videoJobId,this.userId).first<{output_asset_id:string|null;output_json:string|null}>()
  if(!job?.output_asset_id||!job.output_json)throw new AuthError(404,'LIVE_SHORTCUT_VIDEO_NOT_FOUND','没有可用于 iPhone 的已完成视频')
  const output=JSON.parse(job.output_json),video=output.video
  const duration=video?.duration
  if(typeof duration!=='number'||!Number.isFinite(duration)||duration<=0||!['avc1','avc3','h264'].includes(video.codec)){
   throw new AuthError(409,'LIVE_SHORTCUT_UNSUPPORTED_VIDEO','快捷指令需要经过验证的 H.264 MP4')
  }
  const coverTime=input.coverTimestampSeconds===undefined?coverTimeSeconds(output.coverFrame??0):input.coverTimestampSeconds
  if(typeof coverTime!=='number'||!Number.isFinite(coverTime)||coverTime<0||coverTime>=duration)throw new AuthError(400,'LIVE_SHORTCUT_INVALID_COVER','封面时间必须位于当前视频内')
  const {output_asset_id:assetId}=job,asset=await new AssetService(this.env,this.userId).row(assetId)
  if(asset.content_type!=='video/mp4'||asset.asset_type!=='generated_video'||!asset.checksum_sha256||
   !/^[a-f0-9]{64}$/.test(asset.checksum_sha256)||asset.file_size<=0)throw unavailable()
  const local=this.env.APP_ENV==='local'
  const ttl=Number(this.env.LIVE_SHORTCUT_TTL_SECONDS??(local?7200:600))
  if(!Number.isInteger(ttl)||ttl<60||ttl>(local?7200:1800))throw new AuthError(503,'LIVE_SHORTCUT_CONFIG_INVALID','iPhone 下载会话期限配置无效')
  const metadata:ShortcutVideo={durationSeconds:duration,coverTimestampSeconds:coverTime,fileName:asset.filename,contentType:'video/mp4',checksumSha256:asset.checksum_sha256}
  return {assetId,videoJobId,metadata,ttl}
 }
 private async issue(ids:string[],shortcut?:{videoJobId?:string;metadata:ShortcutVideo|ShortcutBatch;ttl:number},copyRunId?:string,topics?:string[],copyIndex=0){
  const assets=new AssetService(this.env,this.userId),rows=await Promise.all(ids.map(id=>assets.row(id)))
  if(rows.some(row=>!assets.public(row).available))throw unavailable()
  for(const row of rows){
   const object=await this.env.MEDIA.head(row.object_key)
   const metadata=shortcut&&this.itemMetadata(shortcut.metadata,row.id)
   if(!object||metadata&&(object.size!==row.file_size||object.customMetadata?.sha256!==metadata.checksumSha256))throw unavailable()
  }
  const batch=shortcut&&isShortcutBatch(shortcut.metadata)?shortcut.metadata:undefined
  let limit=shortcut?3*ids.length:10
  if(!shortcut||batch?.layout){
   const setting=await this.env.DB.prepare("SELECT value_json FROM system_settings WHERE key='download_max_downloads'").first<{value_json:string}>()
   try{if(setting){const value=JSON.parse(setting.value_json);if(Number.isInteger(value)&&value>=1&&value<=100)limit=value}}catch{}
  }
  if(batch?.layout){
   batch.layout.staticLimit=ids.length>batch.items.length?Math.min(limit,100-3*batch.items.length):0
   limit=batch.layout.staticLimit+3*batch.items.length
  }
  const token=randomToken(),id=crypto.randomUUID(),now=Date.now()
  const expires=Math.min(copyRunId?now+86400000:shortcut?now+shortcut.ttl*1000:Infinity,...rows.map(r=>Math.min(r.expires_at,r.group_expires)))
  const hash=await this.hash(token),json=JSON.stringify(ids)
  const insert=this.env.DB.prepare(`INSERT INTO download_links(id,user_id,token_hash,asset_ids_json,created_at,expires_at,max_downloads,shortcut_video_job_id,shortcut_data_json,copy_run_id,topic_selection_json,copy_index)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${validSessionSql()} AND ? > MAX(?,${databaseNowMs})
   AND (? IS NULL OR EXISTS(SELECT 1 FROM provider_runs p WHERE p.id=? AND p.user_id=? AND p.status='succeeded' AND p.result_json IS NOT NULL
    AND p.creation_kind='copywriting' AND p.creation_edit_id IS NULL AND p.creation_task_id IS NOT NULL
    AND ${topics?"p.feature IN ('topics','title-variants') AND p.creation_batch_id IS NULL":ids.length?`p.feature='copywriting' AND p.creation_batch_id IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM json_each(?) chosen WHERE NOT EXISTS(
       SELECT 1 FROM provider_runs image WHERE image.user_id=p.user_id AND image.creation_batch_id=p.creation_batch_id
        AND image.creation_kind='images' AND image.status='succeeded' AND json_extract(image.result_json,'$.assetId')=chosen.value))`
      :`p.feature IN ('copywriting','copywriting-personal') AND p.creation_batch_id IS NULL AND COALESCE(json_array_length(p.result_json,'$.copies'),1)>?`}))
   AND (? IS NULL OR EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=? AND v.user_id=? AND v.output_asset_id=? AND ${eligibleVideo}))
   AND NOT EXISTS(SELECT 1 FROM json_each(?,'$.items') j LEFT JOIN video_jobs v
    ON v.id=json_extract(j.value,'$.videoJobId') AND v.user_id=?
    WHERE v.id IS NULL OR NOT (${eligibleVideo}) OR v.output_asset_id IS NOT json_extract(j.value,'$.assetId'))
   AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN assets a ON a.id=j.value AND a.user_id=? LEFT JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id IS NULL OR g.id IS NULL OR a.status!='active' OR g.status!='active' OR MIN(a.expires_at,g.expires_at)<=MAX(?,${databaseNowMs}) OR MIN(a.expires_at,g.expires_at)<?)
   AND (SELECT COUNT(*) FROM download_links WHERE user_id=? AND revoked_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND download_count<max_downloads)<20`)
   .bind(id,this.userId,hash,json,now,expires,limit,shortcut?.videoJobId??null,shortcut?JSON.stringify(shortcut.metadata):null,copyRunId??null,topics?JSON.stringify(topics):null,copyIndex,
    this.sessionId,this.userId,now,expires,now,copyRunId??null,copyRunId??null,this.userId,...(!topics?(ids.length?[json]:[copyIndex]):[]),shortcut?.videoJobId??null,shortcut?.videoJobId??null,this.userId,ids[0]??null,
    batch?JSON.stringify(batch):'{}',this.userId,json,this.userId,now,expires,this.userId,now)
  const results=await this.env.DB.batch([insert,...(batch?batch.items.map(({assetId})=>this.env.DB.prepare(`INSERT INTO download_link_items(link_id,asset_id)
   SELECT ?,? WHERE EXISTS(SELECT 1 FROM download_links WHERE id=? AND user_id=?)`).bind(id,assetId,id,this.userId)):[])])
  if(results[0].meta.changes!==1)throw new AuthError(409,'DOWNLOAD_LINK_NOT_CREATED','会话、文件权限或活动链接数量已变化，未创建下载链接')
  return {id,token,expiresAt:expires,maxDownloads:limit,remainingDownloads:limit,assetIds:ids}
 }
 async list(){const rows=await this.env.DB.prepare('SELECT id,asset_ids_json,created_at,expires_at,max_downloads,download_count,revoked_at,copy_run_id FROM download_links WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 50').bind(this.userId).all<Link>();return {items:rows.results.map(row=>({id:row.id,...(row.copy_run_id?{copy:true}:{}),assetIds:JSON.parse(row.asset_ids_json),createdAt:row.created_at,expiresAt:row.expires_at,maxDownloads:row.max_downloads,remainingDownloads:row.max_downloads-row.download_count,revokedAt:row.revoked_at}))}}
 async revoke(id:string,admin=false){
  const now=Date.now(),result=await this.env.DB.batch([
   this.env.DB.prepare(`UPDATE download_links SET revoked_at=COALESCE(revoked_at,?) WHERE id=? ${admin?'':'AND user_id=?'} AND ${validSessionSql(admin)}`).bind(now,id,...(admin?[]:[this.userId]),this.sessionId,this.userId,now),
   ...(admin?[this.env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,created_at,expires_at) SELECT ?,?,'download_link_revoked',?,?,? WHERE changes()=1").bind(crypto.randomUUID(),this.userId,id,now,now+180*86400000)]:[])
  ])
  if(result[0].meta.changes!==1)throw new AuthError(404,'NOT_FOUND','下载链接不存在或不可访问');return {revoked:true}
 }
 private itemMetadata(metadata:ShortcutVideo|ShortcutBatch,assetId:string){
  return isShortcutBatch(metadata)?metadata.items.find(item=>item.assetId===assetId):metadata
 }
 private async resolve(token:string,allowExhausted=false){
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw unavailable()
  const row=await this.env.DB.prepare(`SELECT * FROM download_links l WHERE token_hash=? AND revoked_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND (?=1 OR download_count<max_downloads) AND ${validFiles('l')}`).bind(await this.hash(token),Date.now(),allowExhausted?1:0,Date.now()).first<Link>()
  if(!row)throw unavailable();return row
 }
 private async sources(row:Link){
  const service=new AssetService(this.env,row.user_id)
  return Promise.all((JSON.parse(row.asset_ids_json) as string[]).map(async id=>{
   const a=await service.row(id)
   if(!service.public(a).available)throw unavailable()
   const object=await this.env.MEDIA.head(a.object_key)
   const shortcut=row.shortcut_data_json?this.itemMetadata(JSON.parse(row.shortcut_data_json),id):null
   if(!object||shortcut&&(a.checksum_sha256!==shortcut.checksumSha256||object.size!==a.file_size||object.customMetadata?.sha256!==shortcut.checksumSha256))throw unavailable()
   return a
  }))
 }
 private async copyInfo(row:Link,head:boolean,withImages:boolean){
  if(!row.copy_run_id)throw unavailable()
  const raw=await this.env.DB.prepare("SELECT result_json FROM provider_runs WHERE id=? AND user_id=? AND status='succeeded'").bind(row.copy_run_id,row.user_id).first<string>('result_json')
  if(!raw)throw unavailable()
  const data=JSON.parse(raw),{title,body,tags,titles}=data.copies?.[row.copy_index]??data
  const copy=row.topic_selection_json&&Array.isArray(titles)?{title:'',body:'',tags:[],titles:JSON.parse(row.topic_selection_json) as string[]}:row.topic_selection_json?{title:'',body:'',tags:JSON.parse(row.topic_selection_json) as string[]}:{title,body,tags}
  const counted=await this.env.DB.prepare(`UPDATE download_links SET download_count=download_count+? WHERE id=? AND user_id=? AND copy_run_id=? AND revoked_at IS NULL AND download_count<max_downloads AND expires_at>MAX(?,${databaseNowMs}) AND EXISTS(SELECT 1 FROM users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL) RETURNING download_count`)
   .bind(head||withImages?0:1,row.id,row.user_id,row.copy_run_id,Date.now(),row.user_id).first<{download_count:number}>()
  if(!counted)throw unavailable()
  return {copy,expiresAt:row.expires_at,maxDownloads:row.max_downloads,remainingDownloads:row.max_downloads-counted.download_count}
 }
 async info(token:string,head=false,allowCopy=true,round=""){
  const row=await this.resolve(token,true),assets=new AssetService(this.env,row.user_id)
  // Keep authorization and file routes bound to the source, but describe the bytes served.
  const files=await Promise.all((await this.sources(row)).map(async source=>{
   const file=source.asset_type==='generated_image'?await assets.delivery(source):source
   return {id:source.id,filename:file.filename,contentType:file.content_type,size:file.file_size,
    expiresAt:Math.min(source.expires_at,source.group_expires,file.expires_at,file.group_expires)}
  }))
  if(row.copy_run_id){if(!allowCopy)throw unavailable();return {files,...await this.copyInfo(row,head,files.length>0)}}
  const live=await this.resolve(token,true),metadata:ShortcutVideo|ShortcutBatch|null=live.shortcut_data_json?JSON.parse(live.shortcut_data_json):null
  let batch:PublicShortcutBatch|undefined,staticRemaining:number|undefined
  if(metadata&&isShortcutBatch(metadata)){
   const state=await this.env.DB.prepare('SELECT asset_id,download_count,saved_at FROM download_link_items WHERE link_id=?').bind(live.id).all<{asset_id:string;download_count:number;saved_at:number|null}>()
   const progress=round?JSON.parse(live.photo_batches).live?.['r'+round]:undefined
   const items=metadata.items.map((item,index)=>{
    const record=state.results.find(record=>record.asset_id===item.assetId)
    if(!record)throw unavailable()
    return {...item,remainingDownloads:3-record.download_count,savedAt:round?(progress?.["i"+index]?.saved??null):record.saved_at}
   })
   if(metadata.layout&&!items.length&&live.download_count>=live.max_downloads)throw unavailable()
   if(metadata.layout)staticRemaining=Math.max(0,metadata.layout.staticLimit-live.download_count+state.results.reduce((n,i)=>n+i.download_count,0))
   if(items.length)batch={version:2,items,savedCount:items.filter(item=>item.savedAt!==null).length}
  }else if(!metadata&&live.download_count>=live.max_downloads)throw unavailable()
  return {expiresAt:Math.min(live.expires_at,...files.map(f=>f.expiresAt)),maxDownloads:live.max_downloads,remainingDownloads:live.max_downloads-live.download_count,files,
   ...(metadata&&isShortcutBatch(metadata)&&metadata.layout?{mixed:true,staticRemaining,...(allowCopy&&metadata.layout.copy?{copy:metadata.layout.copy}:{})}:{}),
   shortcutBatch:batch,shortcut:metadata&&!isShortcutBatch(metadata)?metadata:undefined,
   shortcutInstallUrl:metadata?((await shortcutInstallation(this.env)).value[batch?'batch':'single']||undefined):undefined}
 }
 async manifest(token:string,origin:string,round=""){
  const info=await this.info(token,false,false,round)
  if(!('shortcutBatch' in info))throw unavailable()
  if(info.shortcutBatch){
   const batch=info.shortcutBatch
   const suffix=round?'?round='+encodeURIComponent(round):''
   return {version:2,totalCount:batch.items.length,savedCount:batch.savedCount,items:batch.items.filter(item=>item.savedAt===null&&item.remainingDownloads>0).map(item=>({
    ...item,videoUrl:origin+shortcutSessionPath+'/'+token+'/video/'+encodeURIComponent(item.assetId)+suffix,savedUrl:origin+shortcutSessionPath+'/'+token+'/saved/'+encodeURIComponent(item.assetId)+suffix
   }))}
  }
  if(!info.shortcut||!info.remainingDownloads)throw unavailable()
  return {version:1,videoUrl:origin+shortcutSessionPath+'/'+token+'/video',...info.shortcut}
 }
 async shortcutFile(token:string,head=false,assetId?:string,round=""){
  const row=await this.resolve(token)
  if(!row.shortcut_data_json)throw unavailable()
  if(isShortcutBatch(JSON.parse(row.shortcut_data_json))){
   if(!assetId||!this.itemMetadata(JSON.parse(row.shortcut_data_json),assetId))throw new AuthError(404,'NOT_FOUND','文件不在此批量链接的授权范围')
   return this.serve(row,assetId,head,"",round)
  }
  if(assetId)throw new AuthError(404,'NOT_FOUND','单张链接没有批量子项')
  return this.serve(row,(JSON.parse(row.asset_ids_json) as string[])[0],head)
 }
 async shortcutSaved(token:string,assetId:string,round=""){
  const row=await this.resolve(token,true)
  if(!row.shortcut_data_json||!isShortcutBatch(JSON.parse(row.shortcut_data_json))||!(JSON.parse(row.asset_ids_json) as string[]).includes(assetId)){
   throw new AuthError(404,'NOT_FOUND','文件不在此批量链接的授权范围')
  }
  await this.sources(row)
  if(round){
   const items:ShortcutBatchItem[]=JSON.parse(row.shortcut_data_json).items
   const path=roundPath(round,items.findIndex(i=>i.assetId===assetId))
   const now=Date.now(),saved=path+'.saved'
   const receipt=await this.env.DB.prepare(`UPDATE download_links AS l SET photo_batches=json_set(photo_batches,?,COALESCE(json_extract(photo_batches,?),?))
    WHERE id=? AND revoked_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND ${validFiles('l')}
    AND json_extract(photo_batches,?) IS NOT NULL RETURNING json_extract(photo_batches,?) AS saved_at`)
    .bind(saved,saved,now,row.id,now,now,path+'.claimed',saved).first<{saved_at:number}>()
   if(!receipt)throw new AuthError(409,'SHORTCUT_DOWNLOAD_REQUIRED','本轮尚未下载此文件')
   return {savedAt:receipt.saved_at}
  }
  const now=Date.now(),saved=await this.env.DB.prepare(`UPDATE download_link_items SET saved_at=COALESCE(saved_at,?)
   WHERE link_id=? AND asset_id=? AND download_count>0 AND EXISTS(SELECT 1 FROM download_links l WHERE l.id=link_id
    AND revoked_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND ${validFiles('l')}) RETURNING saved_at`)
   .bind(now,row.id,assetId,now,now).first<{saved_at:number}>()
  if(!saved)throw new AuthError(409,'SHORTCUT_DOWNLOAD_REQUIRED','当前文件尚未下载，无法确认保存')
  return {savedAt:saved.saved_at}
 }
 async preview(token:string,assetId:string,clip:boolean,head:boolean){
  const row=await this.resolve(token)
  if(!assetId||!(JSON.parse(row.asset_ids_json) as string[]).includes(assetId))throw unavailable()
  const asset=(await this.sources(row)).find(a=>a.id===assetId)
  if(!asset||!(asset.content_type==='video/mp4'||(!clip&&['image/jpeg','image/png','image/webp','image/gif','image/avif'].includes(asset.content_type))))throw unavailable()
  const shortcut=row.shortcut_data_json?this.itemMetadata(JSON.parse(row.shortcut_data_json),assetId):undefined
  const coverMs=clip?0:Math.round((shortcut?.coverTimestampSeconds??0)*1000)
  const bytes=head?null:await previewBytes(this.env,asset,clip,coverMs,row.expires_at)
  // Recheck after transcoding. Never pass a preview through serve(), which claims original-file quota.
  if(!head)await this.resolve(token)
  return new Response(bytes as BodyInit|null,{headers:{'Content-Type':clip?'video/mp4':'image/jpeg','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; sandbox"}})
 }
 async file(token:string,assetId:string,head=false,photoBatch=''){
  if(photoBatch&&!/^[a-f0-9]{32}$/.test(photoBatch))throw unavailable()
  const row=await this.resolve(token,!head&&!!photoBatch)
  if(!(JSON.parse(row.asset_ids_json) as string[]).includes(assetId))throw new AuthError(404,'NOT_FOUND','文件不在此链接的授权范围')
  return this.serve(row,assetId,head,photoBatch)
 }
 private async serve(row:Link,assetId:string,head:boolean,photoBatch='',round=''){
  const source=(await this.sources(row)).find(a=>a.id===assetId)!
  const asset=await new AssetService(this.env,row.user_id).delivery(source),object=head?await this.env.MEDIA.head(asset.object_key):await this.env.MEDIA.get(asset.object_key)
  if(!object)throw unavailable()
  const now=Date.now()
  const metadata:ShortcutVideo|ShortcutBatch|null=row.shortcut_data_json?JSON.parse(row.shortcut_data_json):null
  const mixed=metadata&&isShortcutBatch(metadata)&&metadata.layout
  const batch=metadata&&isShortcutBatch(metadata)&&!!this.itemMetadata(metadata,assetId)
  const path=round&&metadata&&isShortcutBatch(metadata)?roundPath(round,metadata.items.findIndex(i=>i.assetId===assetId)):''
  const mark=path?',photo_batches=json_set(photo_batches,?,?)':''
  const itemCondition=mixed&&!batch?` AND l.download_count-COALESCE((SELECT SUM(i.download_count) FROM download_link_items i WHERE i.link_id=l.id),0)<json_extract(l.shortcut_data_json,'$.layout.staticLimit')`:batch?' AND EXISTS(SELECT 1 FROM download_link_items i WHERE i.link_id=l.id AND i.asset_id=? AND i.download_count<3 AND '+(path?'json_extract(l.photo_batches,?) IS NULL':'i.saved_at IS NULL')+')':''
  const guard=batch?[assetId,...(path?[path+'.saved']:[])]:[]
  const statement=head
   ?this.env.DB.prepare(`SELECT id FROM download_links l WHERE id=? AND revoked_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND download_count<max_downloads AND ${validFiles('l')}${itemCondition}`).bind(row.id,now,now,...guard)
   :this.env.DB.prepare(`UPDATE download_links AS l SET download_count=download_count+1${mark} WHERE id=? AND revoked_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND download_count<max_downloads AND ${validFiles('l')}${itemCondition} RETURNING id`).bind(...(path?[path+'.claimed',now]:[]),row.id,now,now,...guard)
  try{
   const shortcut=metadata?this.itemMetadata(metadata,assetId):null
   if(shortcut&&(object.size!==asset.file_size||object.customMetadata?.sha256!==shortcut.checksumSha256))throw unavailable()
   if(photoBatch&&!head&&!batch&&(!metadata||mixed)&&/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(asset.content_type)&&!/[._]MP\.jpe?g$/i.test(source.filename)){
    // One atomic claim per distinct source. Only the first claim consumes quota.
    const index=(JSON.parse(row.asset_ids_json) as string[]).indexOf(assetId)
    const path='$."'+photoBatch+'"',until=path+'.until',item=path+'.i'+index
    const claim=await this.env.DB.prepare(`UPDATE download_links AS l SET
     download_count=download_count+(json_extract(photo_batches,?) IS NULL),
     photo_batches=json_set(photo_batches,?,coalesce(json_extract(photo_batches,?),?),?,1)
     WHERE id=? AND revoked_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND ${validFiles('l')}
     AND json_extract(photo_batches,?) IS NULL AND (
       (json_extract(photo_batches,?) IS NULL AND download_count<max_downloads${itemCondition})
       OR json_extract(photo_batches,?)>MAX(?,${databaseNowMs}))
     RETURNING id`).bind(until,until,until,now+600000,item,row.id,now,now,item,until,until,now).first()
    if(!claim)throw unavailable()
   }else if(batch&&!head){
    const result=await this.env.DB.batch([statement,this.env.DB.prepare(`UPDATE download_link_items SET download_count=download_count+1
     WHERE link_id=? AND asset_id=? AND changes()=1 RETURNING asset_id`).bind(row.id,assetId)])
    if(!result[0].results.length||!result[1].results.length)throw unavailable()
   }else if(!await statement.first())throw unavailable()
  }catch(error){if(!head)await (object as R2ObjectBody).body.cancel().catch(()=>{});throw error}
  return new Response(head?null:(object as R2ObjectBody).body as unknown as BodyInit,{headers:{'Content-Type':asset.content_type,'Content-Length':String(object.size),'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(asset.filename),'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox"}})
 }
}
