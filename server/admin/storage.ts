import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {AuthError} from '../auth/errors'
import {createAuth,requireSession,validateOrigin} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {keys} from '../business/schema'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {databaseNowMs} from '../http/sql-time'

const assetTypes=['generated_image','generated_video'] as const
const maxGroups=500,maxSiblings=50,previewLifetime=600000
type SourceSnapshot={jobId:string;kind:string;sourceId:string;version:number;expiresAt:number;groupId:string;groupVersion:number;groupExpiresAt:number}
type Snapshot={group_id:string;user_id:string;group_version:number;group_created_at:number;group_expires_at:number;target_expires_at:number;assets_json:string;sources_json:string;file_count:number;file_bytes:number}
type Preview={id:string;admin_user_id:string;asset_type:string;retention_ms:number;status:string;summary_json:string;result_json:string|null;expires_at:number}
function policyInput(input:Record<string,unknown>){
 const assetType=input.assetType,retentionMs=input.retentionMs
 if(typeof assetType!=='string'||!assetTypes.includes(assetType as typeof assetTypes[number])||typeof retentionMs!=='number'||!Number.isSafeInteger(retentionMs)||retentionMs<3600000||retentionMs>2592000000)throw new AuthError(400,'INVALID_STORAGE_POLICY','请选择文件类别，保留期限应为1小时至30天')
 return {assetType,retentionMs}
}
async function assertAdmin(env:Env,session:ActiveSession){
 if(!await env.DB.prepare(`SELECT 1 AS storage_admin WHERE ${validSessionSql(true)}`).bind(session.sessionId,session.user.id,Date.now()).first())throw new AuthError(401,'AUTH_REQUIRED','管理员会话已失效，请重新登录')
}
// A group is indivisible. Conservatively leave an owner's inputs alone while a
// model/batch/edit is in flight, including an indeterminate provider submission.
function availableGroup(g:string,clock:string){return `${g}.status='active' AND ${g}.deleted_at IS NULL AND ${g}.cleanup_requested_at IS NULL AND ${g}.cleanup_claim IS NULL AND ${g}.cleanup_lease_until<=${clock} AND ${g}.expires_at>${clock}
 AND EXISTS(SELECT 1 FROM assets live WHERE live.asset_group_id=${g}.id AND live.user_id=${g}.user_id)
 AND NOT EXISTS(SELECT 1 FROM assets unsafe WHERE unsafe.asset_group_id=${g}.id AND unsafe.user_id=${g}.user_id AND (unsafe.status!='active' OR unsafe.deleted_at IS NOT NULL OR unsafe.expires_at<=${clock}))
 AND NOT EXISTS(SELECT 1 FROM provider_runs job WHERE job.user_id=${g}.user_id AND job.status IN ('submitted','unknown_provider_state'))
 AND NOT EXISTS(SELECT 1 FROM image_batches job WHERE job.user_id=${g}.user_id AND job.status='active')
 AND NOT EXISTS(SELECT 1 FROM full_note_edits job WHERE job.user_id=${g}.user_id AND job.status IN ('pending','running','unknown_provider_state'))
 AND NOT EXISTS(SELECT 1 FROM photo_wash_batches job,json_each(job.items_json) item WHERE job.user_id=${g}.user_id AND job.status='running' AND (json_extract(item.value,'$.sourceId') IN (SELECT id FROM assets WHERE asset_group_id=${g}.id AND user_id=${g}.user_id) OR json_extract(item.value,'$.outputId') IN (SELECT id FROM assets WHERE asset_group_id=${g}.id AND user_id=${g}.user_id)))
 AND NOT EXISTS(SELECT 1 FROM video_jobs job WHERE job.user_id=${g}.user_id AND job.status IN ('queued','submitting','polling','saving','unknown_provider_state') AND (job.source_asset_id IN (SELECT id FROM assets WHERE asset_group_id=${g}.id AND user_id=${g}.user_id) OR job.output_asset_id IN (SELECT id FROM assets WHERE asset_group_id=${g}.id AND user_id=${g}.user_id)))
 ${['media_jobs','motion_jobs'].map(table=>`AND NOT EXISTS(SELECT 1 FROM ${table} job WHERE job.user_id=${g}.user_id AND job.status IN ('queued','processing') AND (job.group_id=${g}.id OR job.source_asset_id IN (SELECT id FROM assets WHERE asset_group_id=${g}.id AND user_id=${g}.user_id) OR json_extract(job.cover_json,'$.sourceImageId') IN (SELECT id FROM assets WHERE asset_group_id=${g}.id AND user_id=${g}.user_id)))`).join(' ')}`}

const sourceJobs=`(SELECT id,user_id,group_id,source_asset_id,status,'media_jobs' AS kind FROM media_jobs UNION ALL SELECT id,user_id,group_id,source_asset_id,status,'motion_jobs' AS kind FROM motion_jobs)`
function sourceMatch(g:string){return `j.group_id=${g}.id AND j.user_id=${g}.user_id`}
function validSources(g:string,clock:string){return `(${g}.group_type NOT IN ('paired_media','motion_photo') OR EXISTS(SELECT 1 FROM ${sourceJobs} j WHERE ${sourceMatch(g)}))
 AND NOT EXISTS(SELECT 1 FROM ${sourceJobs} j WHERE ${sourceMatch(g)} AND (j.status!='succeeded' OR NOT EXISTS(SELECT 1 FROM assets original JOIN asset_groups original_group ON original_group.id=original.asset_group_id AND original_group.user_id=original.user_id WHERE original.id=j.source_asset_id AND original.user_id=j.user_id AND original.asset_type='generated_video' AND original.status='active' AND original.deleted_at IS NULL AND original.expires_at>${clock} AND original_group.status='active' AND original_group.deleted_at IS NULL AND original_group.cleanup_requested_at IS NULL AND original_group.cleanup_claim IS NULL AND original_group.cleanup_lease_until<=${clock} AND original_group.expires_at>${clock})))`}
function sourceDeadline(g:string){return `(SELECT MIN(MIN(original.expires_at,original_group.expires_at)) FROM ${sourceJobs} j JOIN assets original ON original.id=j.source_asset_id AND original.user_id=j.user_id JOIN asset_groups original_group ON original_group.id=original.asset_group_id AND original_group.user_id=original.user_id WHERE ${sourceMatch(g)})`}
function sourceSnapshots(g:string){return `(SELECT json_group_array(json_object('jobId',j.id,'kind',j.kind,'sourceId',original.id,'version',original.version,'expiresAt',original.expires_at,'groupId',original_group.id,'groupVersion',original_group.version,'groupExpiresAt',original_group.expires_at)) FROM ${sourceJobs} j JOIN assets original ON original.id=j.source_asset_id AND original.user_id=j.user_id JOIN asset_groups original_group ON original_group.id=original.asset_group_id AND original_group.user_id=original.user_id WHERE ${sourceMatch(g)})`}

async function previewBulk(env:Env,session:ActiveSession,input:Record<string,unknown>){
 keys(input,['assetType','retentionMs','userId']);const {assetType,retentionMs}=policyInput(input),userId=input.userId
 if(userId!==undefined&&(typeof userId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(userId)))throw new AuthError(400,'INVALID_USER','用户标识无效')
 const now=Date.now(),clock=`MAX(${now},${databaseNowMs})`
 // Every row contains only the identities and revisions needed to recheck the
 // snapshot. Object keys, filenames and user content never enter this table.
 const candidates=await env.DB.prepare(`SELECT g.id AS group_id,g.user_id,g.version AS group_version,g.created_at AS group_created_at,g.expires_at AS group_expires_at,
 MIN(g.created_at+?,COALESCE(${sourceDeadline('g')},9007199254740991)) AS target_expires_at,${sourceSnapshots('g')} AS sources_json,
 json_group_array(json_object('id',a.id,'version',a.version,'expiresAt',a.expires_at,'createdAt',a.created_at,'fileSize',a.file_size,'type',a.asset_type)) AS assets_json,
 COUNT(*) AS file_count,SUM(a.file_size) AS file_bytes
 FROM asset_groups g JOIN assets a ON a.asset_group_id=g.id AND a.user_id=g.user_id
 WHERE ${availableGroup('g',clock)} AND ${validSources('g',clock)} AND (? IS NULL OR g.user_id=?)
 AND ${assetType==='generated_image'?"g.group_type='generated_image'":"g.group_type IN ('generated_video','paired_media','motion_photo')"}
 AND EXISTS(SELECT 1 FROM assets category WHERE category.asset_group_id=g.id AND category.user_id=g.user_id AND category.asset_type=?)
 GROUP BY g.id HAVING COUNT(*)<=? AND (target_expires_at!=g.expires_at OR target_expires_at!=MAX(a.expires_at) OR target_expires_at!=MIN(a.expires_at))
 ORDER BY g.created_at,g.id LIMIT ?`).bind(retentionMs,userId??null,userId??null,assetType,maxSiblings,maxGroups+1).all<Snapshot>()
 const groups=candidates.results.slice(0,maxGroups),previewId=crypto.randomUUID(),expiresAt=now+previewLifetime
 // If this batch also shortens an original source, preview the derived files
 // against that source's proposed deadline. The persisted target stays immutable.
 const byId=new Map(groups.map(group=>[group.group_id,group]))
 for(let pass=0;pass<groups.length;pass++){
  let changed=false
  for(const group of groups)for(const source of JSON.parse(group.sources_json) as SourceSnapshot[]){const original=byId.get(source.groupId);if(original&&original.target_expires_at<group.target_expires_at){group.target_expires_at=original.target_expires_at;changed=true}}
  if(!changed)break
 }
 let shortenedGroups=0,shortenedFiles=0,extendedGroups=0,extendedFiles=0
 for(const group of groups){
  const files=JSON.parse(group.assets_json) as {expiresAt:number;sources?:SourceSnapshot[]}[],sources=JSON.parse(group.sources_json) as SourceSnapshot[]
  const shorter=files.filter(file=>group.target_expires_at<file.expiresAt).length,longer=files.filter(file=>group.target_expires_at>file.expiresAt).length
  shortenedFiles+=shorter;extendedFiles+=longer
  if(shorter||group.target_expires_at<group.group_expires_at)shortenedGroups++
  if(longer||group.target_expires_at>group.group_expires_at)extendedGroups++
  files[0]!.sources=sources;group.assets_json=JSON.stringify(files)
 }
 const summary={previewId,expiresAt,assetType,retentionMs,groups:groups.length,files:groups.reduce((n,g)=>n+g.file_count,0),bytes:groups.reduce((n,g)=>n+g.file_bytes,0),expiringFiles:groups.filter(g=>g.target_expires_at<=now).reduce((n,g)=>n+g.file_count,0),expiringBytes:groups.filter(g=>g.target_expires_at<=now).reduce((n,g)=>n+g.file_bytes,0),shortening:shortenedGroups>0,extending:extendedGroups>0,shortenedGroups,shortenedFiles,extendedGroups,extendedFiles,hasMore:candidates.results.length>maxGroups}
 const committed=await env.DB.batch([
  env.DB.prepare(`INSERT INTO storage_bulk_previews(id,admin_user_id,asset_type,retention_ms,user_id,summary_json,created_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE ${validSessionSql(true)} AND (SELECT COUNT(*) FROM storage_bulk_previews WHERE admin_user_id=? AND status='preview' AND expires_at>${databaseNowMs})<20`).bind(previewId,session.user.id,assetType,retentionMs,userId??null,JSON.stringify(summary),now,expiresAt,session.sessionId,session.user.id,now,session.user.id),
  env.DB.prepare(`INSERT INTO storage_bulk_preview_groups(preview_id,group_id,user_id,group_version,group_created_at,group_expires_at,target_expires_at,assets_json,file_count,file_bytes)
   SELECT ?,json_extract(value,'$.group_id'),json_extract(value,'$.user_id'),json_extract(value,'$.group_version'),json_extract(value,'$.group_created_at'),json_extract(value,'$.group_expires_at'),json_extract(value,'$.target_expires_at'),json_extract(value,'$.assets_json'),json_extract(value,'$.file_count'),json_extract(value,'$.file_bytes') FROM json_each(?) WHERE EXISTS(SELECT 1 FROM storage_bulk_previews WHERE id=? AND admin_user_id=?)`).bind(previewId,JSON.stringify(groups),previewId,session.user.id)
 ])
 if(committed[0].meta.changes!==1){await assertAdmin(env,session);throw new AuthError(409,'PREVIEW_LIMIT','未确认预览过多，请应用或等待10分钟后重试')}
 return summary
}

async function applyBulk(env:Env,session:ActiveSession,input:Record<string,unknown>){
 keys(input,['previewId','confirm']);if(typeof input.previewId!=='string'||input.previewId.length>100||input.confirm!==true)throw new AuthError(400,'BULK_CONFIRMATION_REQUIRED','请确认预览后再应用到已有文件')
 const id=input.previewId,load=()=>env.DB.prepare('SELECT id,admin_user_id,asset_type,retention_ms,status,summary_json,result_json,expires_at FROM storage_bulk_previews WHERE id=? AND admin_user_id=?').bind(id,session.user.id).first<Preview>()
 const preview=await load();if(!preview)throw new AuthError(404,'PREVIEW_NOT_FOUND','预览不存在，请重新预览')
 if(preview.status==='applied'){await assertAdmin(env,session);return JSON.parse(preview.result_json!)}
 policyInput({assetType:preview.asset_type,retentionMs:preview.retention_ms})
 const now=Date.now(),claim=crypto.randomUUID(),owns=`EXISTS(SELECT 1 FROM storage_bulk_previews p WHERE p.id=? AND p.claim_token=?)`,clock=`MAX(${now},${databaseNowMs})`
 // D1 batches are transactional. Claim, snapshot eligibility, whole-group CAS,
 // sibling updates, durable result and audit either all commit or all roll back.
 const result=await env.DB.batch([
  env.DB.prepare(`UPDATE storage_bulk_previews SET status='applied',claim_token=?,applied_at=? WHERE id=? AND admin_user_id=? AND status='preview' AND expires_at>MAX(?,${databaseNowMs}) AND ${validSessionSql(true)}`).bind(claim,now,id,session.user.id,now,session.sessionId,session.user.id,now),
  env.DB.prepare(`UPDATE storage_bulk_preview_groups SET applied=1 WHERE preview_id=? AND ${owns} AND EXISTS(SELECT 1 FROM asset_groups g WHERE g.id=storage_bulk_preview_groups.group_id AND g.user_id=storage_bulk_preview_groups.user_id AND ${preview.asset_type==='generated_image'?"g.group_type='generated_image'":"g.group_type IN ('generated_video','paired_media','motion_photo')"} AND g.version=storage_bulk_preview_groups.group_version AND g.created_at=storage_bulk_preview_groups.group_created_at AND g.expires_at=storage_bulk_preview_groups.group_expires_at AND ${availableGroup('g',clock)} AND ${validSources('g',clock)}
   AND (SELECT COUNT(*) FROM ${sourceJobs} j WHERE ${sourceMatch('g')})=COALESCE(json_array_length(json_extract(storage_bulk_preview_groups.assets_json,'$[0].sources')),0)
   AND NOT EXISTS(SELECT 1 FROM json_each(json_extract(storage_bulk_preview_groups.assets_json,'$[0].sources')) saved_source WHERE NOT EXISTS(SELECT 1 FROM ${sourceJobs} j JOIN assets original ON original.id=j.source_asset_id AND original.user_id=j.user_id JOIN asset_groups original_group ON original_group.id=original.asset_group_id AND original_group.user_id=original.user_id WHERE ${sourceMatch('g')} AND j.id=json_extract(saved_source.value,'$.jobId') AND j.kind=json_extract(saved_source.value,'$.kind') AND original.id=json_extract(saved_source.value,'$.sourceId') AND original.version=json_extract(saved_source.value,'$.version') AND original.expires_at=json_extract(saved_source.value,'$.expiresAt') AND original_group.id=json_extract(saved_source.value,'$.groupId') AND original_group.version=json_extract(saved_source.value,'$.groupVersion') AND original_group.expires_at=json_extract(saved_source.value,'$.groupExpiresAt')))
   AND (SELECT COUNT(*) FROM assets a WHERE a.asset_group_id=g.id AND a.user_id=g.user_id)=storage_bulk_preview_groups.file_count
   AND NOT EXISTS(SELECT 1 FROM json_each(storage_bulk_preview_groups.assets_json) saved WHERE NOT EXISTS(SELECT 1 FROM assets a WHERE a.id=json_extract(saved.value,'$.id') AND a.asset_group_id=g.id AND a.user_id=g.user_id AND a.version=json_extract(saved.value,'$.version') AND a.expires_at=json_extract(saved.value,'$.expiresAt') AND a.created_at=json_extract(saved.value,'$.createdAt') AND a.file_size=json_extract(saved.value,'$.fileSize') AND a.asset_type=json_extract(saved.value,'$.type'))))`).bind(id,id,claim),
  // A source cannot move ahead of a live delivery that was omitted by the
  // category/size bound or lost its snapshot eligibility. Propagate rejection
  // back through the dependency graph before changing any actual asset row.
  env.DB.prepare(`WITH RECURSIVE dependencies AS (
   SELECT original.asset_group_id AS source_group_id,original.user_id,child.id AS child_group_id,MIN(child.expires_at,MAX(child_file.expires_at)) AS effective_expires_at
   FROM ${sourceJobs} j JOIN assets original ON original.id=j.source_asset_id AND original.user_id=j.user_id
   JOIN asset_groups child ON child.id=j.group_id AND child.user_id=j.user_id
   JOIN assets child_file ON child_file.asset_group_id=child.id AND child_file.user_id=child.user_id
   WHERE child.status='active' AND child.expires_at>${clock} AND child_file.status='active' AND child_file.deleted_at IS NULL AND child_file.expires_at>${clock}
   GROUP BY original.asset_group_id,original.user_id,child.id
  ),unsafe(group_id) AS (
   SELECT s.group_id FROM storage_bulk_preview_groups s JOIN dependencies d ON d.source_group_id=s.group_id AND d.user_id=s.user_id
   WHERE s.preview_id=? AND s.applied=1 AND s.target_expires_at<s.group_expires_at AND s.target_expires_at<d.effective_expires_at
    AND NOT EXISTS(SELECT 1 FROM storage_bulk_preview_groups child WHERE child.preview_id=s.preview_id AND child.group_id=d.child_group_id AND child.user_id=s.user_id AND child.applied=1 AND child.target_expires_at<=s.target_expires_at)
   UNION
   SELECT s.group_id FROM storage_bulk_preview_groups s JOIN dependencies d ON d.source_group_id=s.group_id AND d.user_id=s.user_id JOIN unsafe rejected ON rejected.group_id=d.child_group_id
   WHERE s.preview_id=? AND s.applied=1 AND s.target_expires_at<s.group_expires_at AND s.target_expires_at<d.effective_expires_at
  ) UPDATE storage_bulk_preview_groups SET applied=0 WHERE preview_id=? AND applied=1 AND group_id IN (SELECT group_id FROM unsafe) AND ${owns}`).bind(id,id,id,id,claim),
  env.DB.prepare(`UPDATE asset_groups SET expires_at=(SELECT target_expires_at FROM storage_bulk_preview_groups s WHERE s.preview_id=? AND s.group_id=asset_groups.id AND s.user_id=asset_groups.user_id AND s.applied=1),updated_at=?,version=version+1 WHERE ${owns} AND EXISTS(SELECT 1 FROM storage_bulk_preview_groups s WHERE s.preview_id=? AND s.group_id=asset_groups.id AND s.user_id=asset_groups.user_id AND s.applied=1 AND s.group_version=asset_groups.version)`).bind(id,now,id,claim,id),
  env.DB.prepare(`UPDATE assets SET expires_at=(SELECT s.target_expires_at FROM storage_bulk_preview_groups s WHERE s.preview_id=? AND s.group_id=assets.asset_group_id AND s.user_id=assets.user_id AND s.applied=1),updated_at=?,version=version+1 WHERE ${owns} AND EXISTS(SELECT 1 FROM storage_bulk_preview_groups s WHERE s.preview_id=? AND s.group_id=assets.asset_group_id AND s.user_id=assets.user_id AND s.applied=1)`).bind(id,now,id,claim,id),
  env.DB.prepare(`UPDATE storage_bulk_previews SET result_json=json_object('previewId',id,'appliedGroups',(SELECT COUNT(*) FROM storage_bulk_preview_groups WHERE preview_id=? AND applied=1),'appliedFiles',COALESCE((SELECT SUM(file_count) FROM storage_bulk_preview_groups WHERE preview_id=? AND applied=1),0),'appliedBytes',COALESCE((SELECT SUM(file_bytes) FROM storage_bulk_preview_groups WHERE preview_id=? AND applied=1),0),'skippedGroups',(SELECT COUNT(*) FROM storage_bulk_preview_groups WHERE preview_id=? AND applied=0),'appliedAt',applied_at) WHERE id=? AND claim_token=?`).bind(id,id,id,id,id,claim),
  env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'storage_bulk_applied',id,json_set(result_json,'$.assetType',asset_type,'$.retentionMs',retention_ms,'$.shortening',json_extract(summary_json,'$.shortening'),'$.extending',json_extract(summary_json,'$.extending')),?,? FROM storage_bulk_previews WHERE id=? AND claim_token=?`).bind(crypto.randomUUID(),session.user.id,now,now+180*86400000,id,claim)
 ])
 if(result[0].meta.changes!==1){await assertAdmin(env,session);const current=await load();if(current?.status==='applied')return JSON.parse(current.result_json!);throw new AuthError(410,'PREVIEW_EXPIRED','预览已过期，请重新预览并确认')}
 return JSON.parse((await load())!.result_json!)
}

function cursorValue(cursor:string|null):[number,string]|null{
 if(!cursor)return null
 try{if(cursor.length>1000)throw Error();const data=JSON.parse(atob(cursor));if(!Array.isArray(data)||data.length!==2||!Number.isSafeInteger(data[0])||typeof data[1]!=='string'||data[1].length>200)throw Error();return data as [number,string]}catch{throw new AuthError(400,'INVALID_CURSOR','分页位置无效，请刷新列表')}
}
async function cleanupRuns(env:Env,url:URL){
 const raw=url.searchParams.get('limit'),limit=raw===null?25:Number(raw),cursor=cursorValue(url.searchParams.get('cursor'))
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new AuthError(400,'INVALID_LIMIT','每页数量应为1至100')
 const rows=await env.DB.prepare(`SELECT * FROM (
 SELECT 'cleanup:'||g.id AS id,'cleanup' AS kind,g.status,g.group_type AS assetType,g.created_at AS createdAt,g.updated_at AS updatedAt,1 AS groups,
 (SELECT COUNT(*) FROM assets a WHERE a.asset_group_id=g.id AND a.user_id=g.user_id) AS files,
 COALESCE((SELECT SUM(a.file_size) FROM assets a WHERE a.asset_group_id=g.id AND a.user_id=g.user_id),0) AS bytes,g.cleanup_attempts AS attempts,
 CASE WHEN g.cleanup_error IS NULL THEN NULL WHEN g.cleanup_error IN ('INVALID_OBJECT_KEY','OBJECT_STILL_PRESENT','STORAGE_CLEANUP_FAILED') THEN g.cleanup_error ELSE 'STORAGE_CLEANUP_FAILED' END AS errorCode,
 g.deleted_at AS deletedAt,g.deleted_bytes AS deletedBytes,NULL AS appliedGroups,NULL AS appliedFiles,NULL AS skippedGroups
 FROM asset_groups g WHERE g.cleanup_attempts>0 OR g.cleanup_requested_at IS NOT NULL OR g.status!='active' OR g.expires_at<=${databaseNowMs}
 UNION ALL
 SELECT 'bulk:'||p.id,'bulk_policy',CASE WHEN p.status='preview' AND p.expires_at<=${databaseNowMs} THEN 'expired' ELSE p.status END,p.asset_type,p.created_at,COALESCE(p.applied_at,p.created_at),
 json_extract(p.summary_json,'$.groups'),json_extract(p.summary_json,'$.files'),json_extract(p.summary_json,'$.bytes'),NULL,NULL,NULL,NULL,
 json_extract(p.result_json,'$.appliedGroups'),json_extract(p.result_json,'$.appliedFiles'),json_extract(p.result_json,'$.skippedGroups') FROM storage_bulk_previews p
 ) WHERE (? IS NULL OR updatedAt<? OR (updatedAt=? AND id<?)) ORDER BY updatedAt DESC,id DESC LIMIT ?`).bind(cursor?.[0]??null,cursor?.[0]??null,cursor?.[0]??null,cursor?.[1]??null,limit+1).all<{id:string;updatedAt:number}>()
 const items=rows.results.slice(0,limit),last=items.at(-1)
 return {items,nextCursor:rows.results.length>limit&&last?btoa(JSON.stringify([last.updatedAt,last.id])):null}
}

export async function handleAdminStorage(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname,base='/api/v1/admin/storage/'
 if(!path.startsWith(base))return null
 const method=request.method,auth=createAuth(request,env),session=await requireSession(request,auth,true)
 if(!['GET','HEAD'].includes(method))validateOrigin(request,env)
 await assertAdmin(env,session)
 let result:unknown
 if(path===base+'policies'&&method==='GET'){
  const [items,summary]=await Promise.all([
   env.DB.prepare("SELECT asset_type AS assetType,retention_ms AS retentionMs,version,updated_at AS updatedAt FROM storage_policies WHERE asset_type IN ('generated_image','generated_video') ORDER BY asset_type").all(),
   env.DB.prepare(`SELECT p.asset_type AS assetType,COUNT(a.id) AS files,COALESCE(SUM(a.file_size),0) AS bytes,
    COALESCE(SUM(CASE WHEN a.status='expired' OR a.expires_at<=${databaseNowMs} OR g.expires_at<=${databaseNowMs} OR g.status!='active' OR g.cleanup_requested_at IS NOT NULL THEN 1 ELSE 0 END),0) AS expiredFiles,
    COALESCE(SUM(CASE WHEN a.status='expired' OR a.expires_at<=${databaseNowMs} OR g.expires_at<=${databaseNowMs} OR g.status!='active' OR g.cleanup_requested_at IS NOT NULL THEN a.file_size ELSE 0 END),0) AS expiredBytes
    FROM storage_policies p LEFT JOIN (
      SELECT f.*,CASE WHEN owner.group_type IN ('generated_video','paired_media','motion_photo') THEN 'generated_video' ELSE f.asset_type END AS policy_type
      FROM assets f JOIN asset_groups owner ON owner.id=f.asset_group_id AND owner.user_id=f.user_id WHERE f.status!='deleted'
    ) a ON a.policy_type=p.asset_type LEFT JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id GROUP BY p.asset_type ORDER BY p.asset_type`).all()
  ]);result={items:items.results,summary:summary.results}
 }else if(path===base+'policies'&&method==='PUT'){
  const input=await readJson(request);keys(input,['assetType','retentionMs','expectedVersion']);const {assetType,retentionMs}=policyInput(input),version=input.expectedVersion
  if(typeof version!=='number'||!Number.isSafeInteger(version)||version<1)throw new AuthError(400,'INVALID_VERSION','请提供保留策略版本')
  const now=Date.now(),changed=await env.DB.batch([
   env.DB.prepare(`UPDATE storage_policies SET retention_ms=?,version=version+1,updated_at=? WHERE asset_type=? AND version=? AND ${validSessionSql(true)}`).bind(retentionMs,now,assetType,version,session.sessionId,session.user.id,now),
   env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'storage_policy_updated',?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),session.user.id,assetType,JSON.stringify({retentionMs,version:version+1}),now,now+180*86400000)
  ])
  if(changed[0].meta.changes!==1){await assertAdmin(env,session);throw new AuthError(409,'VERSION_CONFLICT','保留策略已被修改，请刷新后重试')}
  result={assetType,retentionMs,version:version+1,updatedAt:now}
 }else if(path===base+'preview-bulk-policy'&&method==='POST')result=await previewBulk(env,session,await readJson(request))
 else if(path===base+'apply-bulk-policy'&&method==='POST')result=await applyBulk(env,session,await readJson(request))
 else if(path===base+'cleanup-runs'&&method==='GET')result=await cleanupRuns(env,url)
 else throw new AuthError(404,'NOT_FOUND','存储管理接口不存在或请求方式不正确')
 if(method==='GET')await assertAdmin(env,session)
 return json(requestId,200,result)
}
