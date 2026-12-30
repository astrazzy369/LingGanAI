import {protection} from './protection'
import {health} from './maintenance-health'
import {analytics,flagAccount} from './analytics'
import {usageReports} from './usage-reports'
import {parseModules,parseModelRates} from '../points/module-rates'
import {dependencySecurity} from './dependency-security'
import {releaseMatrix} from './release-matrix'
import {environmentState} from './environment'
import {resolveMailEnv} from '../email/settings'
import {modules} from '../../shared/module-access'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {redfoxView,saveRedfox} from '../selection/settings'
import {emailProvider} from '../email/provider'
import {digest} from '../auth/crypto'
import {usagePanel} from './cloud-usage'
import {resources,platformReading} from './resource-monitor'
import promptFeatures from '../prompts/features.json'
import {validLimit,type LimitKey} from '../settings/limits'

// A deliberately narrow projection. Admin monitoring never selects provider input,
// prompt snapshots, outputs, file paths, session tokens or encrypted credentials.
const taskSql=`SELECT p.id,p.user_id,'provider' AS source,
 CASE WHEN p.capability IN ('image_generation','image_edit') THEN 'image' WHEN p.feature IN ('copywriting','copywriting-personal') THEN 'copywriting' ELSE 'text' END AS kind,
 p.status,p.model_id,p.error_code,p.created_at,p.updated_at,p.completed_at,p.latency_ms AS duration_ms,p.total_tokens
 FROM provider_runs p WHERE NOT EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=p.id)
 UNION ALL SELECT id,user_id,'video','video',status,model_id,error_code,created_at,updated_at,completed_at,
 CASE WHEN completed_at IS NOT NULL THEN MAX(0,completed_at-created_at) END,json_extract(usage_json,'$.totalTokens') FROM video_jobs
 UNION ALL SELECT id,user_id,'media','media',status,NULL,error_code,created_at,updated_at,
 CASE WHEN status IN ('succeeded','failed','cancelled') THEN updated_at END,
 CASE WHEN status IN ('succeeded','failed','cancelled') THEN MAX(0,updated_at-created_at) END,NULL FROM media_jobs
 UNION ALL SELECT id,user_id,'motion','motion',status,NULL,error_code,created_at,updated_at,
 CASE WHEN status IN ('succeeded','failed','cancelled') THEN updated_at END,
 CASE WHEN status IN ('succeeded','failed','cancelled') THEN MAX(0,updated_at-created_at) END,NULL FROM motion_jobs`
const active="'queued','processing','submitted','submitting','polling','saving'"
type Row=Record<string,unknown>
const invalid=()=>new AuthError(400,'INVALID_ADMIN_QUERY','管理查询参数不正确')
function integer(value:string|null,fallback:number,min:number,max:number){if(value===null)return fallback;if(!/^\d+$/.test(value))throw invalid();const n=Number(value);if(!Number.isSafeInteger(n)||n<min||n>max)throw invalid();return n}
function query(url:URL){const q=url.searchParams.get('q')??'';if(q.length>200)throw invalid();return q}
function pagination(url:URL){return {offset:integer(url.searchParams.get('offset'),0,0,1000000),limit:integer(url.searchParams.get('limit'),50,1,100)}}
// D1/workerd limits LIKE pattern complexity even for long literal emails.
// Parameterized INSTR preserves literal substring searches (including %, _ and
// backslashes) without turning user input into a wildcard pattern.
const code=(value:unknown)=>typeof value==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(value)?value:null
const event=(value:unknown)=>typeof value==='string'&&/^[a-z][a-z0-9_-]{0,79}$/.test(value)?value:null
function page(items:Row[],offset:number,limit:number){return {items:items.slice(0,limit),nextOffset:items.length>limit?offset+limit:null}}
const publicTask=(r:Row)=>({...(r.note_kind?{noteKind:r.note_kind}:{}),id:r.id,userId:r.user_id,userEmail:r.user_email,source:r.source,kind:r.kind,status:r.status,modelId:r.model_id,errorCode:code(r.error_code),createdAt:r.created_at,updatedAt:r.updated_at,completedAt:r.completed_at,durationMs:r.duration_ms,totalTokens:r.total_tokens})

async function overview(env:Env,now:number){
 const [users,tasks,storage]=await Promise.all([
  env.DB.prepare("SELECT COUNT(*) AS total,COALESCE(SUM(status='active'),0) AS active,COALESCE(SUM(status!='active'),0) AS disabled FROM users").first(),
  env.DB.prepare(`WITH jobs AS (${taskSql}) SELECT COUNT(*) AS total,COALESCE(SUM(status='succeeded'),0) AS succeeded,COALESCE(SUM(status IN ('failed','unknown_provider_state')),0) AS failed,COALESCE(SUM(status IN (${active})),0) AS active FROM jobs`).first<Row>(),
  env.DB.prepare("SELECT COUNT(*) AS files,COALESCE(SUM(a.file_size),0) AS bytes,COALESCE(SUM(MIN(a.expires_at,g.expires_at)<=?),0) AS expiredFiles,COALESCE(SUM(CASE WHEN MIN(a.expires_at,g.expires_at)<=? THEN a.file_size ELSE 0 END),0) AS expiredBytes FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.status!='deleted'").bind(now,now).first(),
 ])
 return {users,tasks,storage,errors:Number(tasks?.failed??0),sources:{storage:'D1 file metadata; deleted files excluded',tasks:'provider runs, video jobs and media packaging jobs; video provider rows deduplicated'}}
}

async function usage(env:Env,url:URL,now:number){
 const count=integer(url.searchParams.get('days'),7,7,30);if(count!==7&&count!==30)throw invalid()
 const day=86400000,zoneOffset=8*3600000,start=Math.floor((now+zoneOffset)/day)*day-zoneOffset-(count-1)*day,end=start+count*day
 const [jobs,registrations,activity,failures,models]=await Promise.all([
  env.DB.prepare(`WITH jobs AS (${taskSql}) SELECT strftime('%Y-%m-%d',created_at/1000,'unixepoch','+8 hours') AS date,COUNT(*) AS tasks,SUM(status='succeeded') AS succeeded,SUM(status IN ('failed','unknown_provider_state')) AS failed,SUM(kind='image') AS images,SUM(kind='video') AS videos,SUM(kind='copywriting') AS copywriting,AVG(duration_ms) AS averageDurationMs FROM jobs WHERE created_at>=? AND created_at<? GROUP BY date`).bind(start,end).all<Row>(),
  env.DB.prepare("SELECT strftime('%Y-%m-%d',created_at/1000,'unixepoch','+8 hours') AS date,COUNT(*) AS registrations FROM users WHERE created_at>=? AND created_at<? GROUP BY date").bind(start,end).all<Row>(),
  env.DB.prepare(`WITH activity AS (SELECT user_id,created_at FROM auth_events WHERE event='login' UNION ALL SELECT user_id,created_at FROM (${taskSql})) SELECT strftime('%Y-%m-%d',created_at/1000,'unixepoch','+8 hours') AS date,COUNT(DISTINCT user_id) AS activeUsers FROM activity WHERE created_at>=? AND created_at<? GROUP BY date`).bind(start,end).all<Row>(),
  env.DB.prepare(`WITH jobs AS (${taskSql}) SELECT error_code AS code,COUNT(*) AS count FROM jobs WHERE created_at>=? AND created_at<? AND status IN ('failed','unknown_provider_state') GROUP BY error_code ORDER BY count DESC LIMIT 50`).bind(start,end).all<Row>(),
  env.DB.prepare(`WITH jobs AS (${taskSql}) SELECT model_id AS modelId,COUNT(*) AS calls,CASE WHEN COUNT(total_tokens)=COUNT(*) THEN SUM(total_tokens) END AS totalTokens FROM jobs WHERE created_at>=? AND created_at<? AND model_id IS NOT NULL GROUP BY model_id ORDER BY calls DESC LIMIT 100`).bind(start,end).all<Row>(),
 ])
 const days=Array.from({length:count},(_,i)=>{const date=new Date(start+i*day+zoneOffset).toISOString().slice(0,10);return {date,registrations:0,activeUsers:0,images:0,videos:0,copywriting:0,tasks:0,succeeded:0,failed:0,averageDurationMs:null,...jobs.results.find(r=>r.date===date),...registrations.results.find(r=>r.date===date),...activity.results.find(r=>r.date===date)}})
 return {days,failures:failures.results.map(r=>({code:code(r.code)??'UNSPECIFIED',count:r.count})),models:models.results,timeZone:'Asia/Shanghai',activeUsersSource:'Distinct users with recorded login or generation/packaging task creation; not page views',tokenSource:'Recorded provider usage; null when any call has unknown usage'}
}

async function platform(env:Env,request:Request,now:number){
 const started=performance.now();await env.DB.prepare('SELECT 1 AS healthy').first();const latencyMs=Math.max(0,Math.round(performance.now()-started))
 const [queue,mail,cleanup,api,processing,platformData,usage]=await Promise.all([
  env.DB.prepare(`WITH jobs AS (${taskSql}) SELECT source,COUNT(*) AS pending,SUM(status='queued') AS queued,SUM(status IN ('processing','submitting','polling','saving','submitted')) AS processing FROM jobs WHERE status IN (${active}) GROUP BY source`).all(),
  env.DB.prepare("SELECT status,COUNT(*) AS count FROM email_events WHERE created_at>=? GROUP BY status").bind(now-86400000).all(),
  env.DB.prepare("SELECT status,COUNT(*) AS groups,COALESCE(SUM(expires_at<=?),0) AS expiredGroups FROM asset_groups GROUP BY status").bind(now).all(),
  env.DB.prepare('SELECT COUNT(*) AS requests,COALESCE(SUM(status>=500),0) AS serverErrors,AVG(duration_ms) AS averageDurationMs,CASE WHEN COUNT(*)>0 THEN 1.0*SUM(status>=500)/COUNT(*) END AS errorRate FROM request_logs WHERE created_at>=? AND expires_at>?').bind(now-86400000,now).first(),
  env.DB.prepare(`WITH jobs AS (${taskSql}) SELECT source,COUNT(*) AS tasks,COALESCE(SUM(status='succeeded'),0) AS succeeded,COALESCE(SUM(status IN ('failed','unknown_provider_state')),0) AS failed,AVG(duration_ms) AS averageDurationMs FROM jobs WHERE created_at>=? GROUP BY source`).bind(now-86400000).all(),
  platformReading(env,now),usagePanel(env,now).catch(()=>null),
 ])
 const cloudflare={...platformData,usage,queueDepth:platformData.queueDepth as number|null}
 if(usage?.queues.length){
  const available=usage.queues.filter(q=>q.count!=null)
  const complete=available.length===usage.queues.length
  const count=available.reduce((n,q)=>n+(q.count??0),0)
  cloudflare.queueDepth=complete?count:null
  cloudflare.available||=available.length>0
  cloudflare.resources=platformData.resources.map(r=>r.name==='queues'?{
    name:r.name,source:'Cloudflare queue bindings',status:complete?'available':'unavailable',
    metrics:complete?{backlog_count:count,backlog_bytes:available.reduce((n,q)=>n+(q.bytes??0),0)} as Record<string,number>:{}
  }:r)
 }
 env=await resolveMailEnv(env)
 let mailReady=false;try{emailProvider(env,new URL(request.url).hostname);mailReady=true}catch{/* Configuration inspection only: no mail is sent. */}
 return {maintenance:await health(env,now).catch(()=>null),database:{available:true,latencyMs,source:'D1 SELECT probe'},bindings:{database:!!env.DB,storage:!!env.MEDIA,queue:!!env.VIDEO_QUEUE,mediaProcessor:!!(env.MEDIA_PROCESSOR||env.MEDIA_PROCESSOR_URL||env.APP_ENV==='local'&&env.MEDIA_PROCESSOR_TOKEN)},queue:{configured:!!env.VIDEO_QUEUE,items:queue.results,source:'D1 durable jobs; not Cloudflare queue depth'},mail:{mode:env.EMAIL_MODE??'disabled',ready:mailReady,windowHours:24,events:mail.results,source:'D1 email delivery events'},cleanup:{items:cleanup.results,source:'D1 asset group lifecycle'},api:{...api!,windowHours:24,source:'D1 application request logs'},processing:{items:processing.results,windowHours:24,source:'D1 generation and packaging task timestamps; duration includes queue time'},cloudflare,resources:await resources(env,now,platformData).catch(()=>null)}
}

async function users(env:Env,url:URL,now:number){
 const {offset,limit}=pagination(url),q=query(url),status=url.searchParams.get('status')??''
 const tier=url.searchParams.get('tier')??'',term=url.searchParams.get('term')??''
 if(tier && !['basic','plus','standard','premium'].includes(tier) || term && !['permanent','expiring','expired'].includes(term))throw invalid()
 if(status&&!['active','disabled','locked'].includes(status))throw invalid()
 const rows=await env.DB.prepare(`SELECT u.id,u.email,u.role,u.status,mp.uid,(SELECT max(ends) FROM member_grants WHERE buyer=u.id AND ends>unixepoch()*1000) AS cardPremiumUntil,
 EXISTS(SELECT 1 FROM member_review WHERE user_id=u.id) AS reviewTier,m.membership_tier AS membershipTier,m.membership_expires_at AS membershipExpiresAt,u.auth_version AS authVersion,u.last_login_at AS lastLoginAt,u.created_at AS createdAt,
 u.permissions_version AS permissionsVersion,u.blocked_modules_json AS blockedModulesJson,(u.mfa_secret_ciphertext IS NOT NULL) AS mfaEnabled,
 COALESCE(tm.enabled,0) AS templateMaintainer,COALESCE(tm.version,0) AS templateVersion,
 (SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.auth_version=u.auth_version AND s.revoked_at IS NULL AND s.expires_at>? AND u.status='active' AND u.email_verified_at IS NOT NULL AND (u.role!='admin' OR (s.mfa_verified=1 AND u.mfa_secret_ciphertext IS NOT NULL))) AS sessionCount
 FROM users u JOIN member_access m ON m.id=u.id LEFT JOIN template_maintainers tm ON tm.user_id=u.id LEFT JOIN member_profiles mp ON mp.user_id=u.id WHERE (?='' OR CAST(mp.uid AS TEXT)=? OR instr(lower(mp.nickname),lower(?)) OR instr(lower(u.id),lower(?))>0 OR instr(lower(u.email),lower(?))>0) AND (?='' OR u.status=?) AND (?='' OR (u.role='user' AND m.membership_tier=?))
 AND (?='' OR (u.role='user' AND CASE ? WHEN 'permanent' THEN m.membership_expires_at IS NULL WHEN 'expired' THEN m.membership_expires_at<=? WHEN 'expiring' THEN m.membership_expires_at>? AND m.membership_expires_at<=? END))
 ORDER BY u.created_at DESC,u.id DESC LIMIT ? OFFSET ?`).bind(now,q,q,q,q,q,status,status,tier,tier,term,term,now,now,now+7*86400000,limit+1,offset).all<Row>()
 const keys=await Promise.all(rows.results.map(r=>digest(env.SESSION_PEPPER,'rate:password-errors',String(r.email).toLowerCase().trim())))
 if(keys.length){
  const locks=await env.DB.prepare('SELECT key_hash,count,window_start FROM auth_rate_limits WHERE window_start>? AND key_hash IN ('+keys.map(()=>'?').join(',')+')').bind(now-900000,...keys).all<Row>()
  const byKey=new Map(locks.results.map(r=>[r.key_hash,r]))
  rows.results.forEach((r,i)=>{const lock=byKey.get(keys[i]);if(lock){r.passwordErrors=lock.count;r.unlockAt=Number(lock.window_start)+900000}})
 }
 return page(rows.results.map(({blockedModulesJson,cardPremiumUntil,...row})=>({...row,...(Number(cardPremiumUntil)>now?{cardPremiumUntil}:{}),blockedModules:JSON.parse(String(blockedModulesJson))})),offset,limit)
}

async function mutateUser(request:Request,env:Env,session:Awaited<ReturnType<typeof requireSession>>,id:string,action:string,now:number){
 const body=await readJson(request,4096)
 if(action==='unlock-login'){
  const email=await env.DB.prepare('SELECT email FROM users WHERE id=?').bind(id).first<string>('email')
  if(!email||!Number.isSafeInteger(body.expectedVersion))throw invalid()
  const key=await digest(env.SESSION_PEPPER,'rate:password-errors',email.trim().toLowerCase())
  const [change]=await env.DB.batch([
   env.DB.prepare(`DELETE FROM auth_rate_limits WHERE key_hash=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND email=? AND auth_version=?) AND ${validSessionSql(true)}`).bind(key,id,email,body.expectedVersion,session.sessionId,session.user.id,now),
   env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'login_unlocked',?,'{}',?,? WHERE changes()=1").bind(crypto.randomUUID(),session.user.id,id,now,now+180*86400000)])
  if(!change.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','登录限制已变化，请刷新')
  return {unlocked:true}
 }
 if(action==='permissions'){
  const {blockedModules,expectedVersion}=body
  if(!Array.isArray(blockedModules)||blockedModules.length>modules.length||blockedModules.some(v=>!modules.includes(v))||
    !Number.isSafeInteger(expectedVersion)||typeof expectedVersion!=='number'||expectedVersion<0||
    Object.keys(body).some(k=>!['expectedVersion','blockedModules'].includes(k)))throw invalid()
  const disabled=modules.filter(m=>blockedModules.includes(m))
  const [change]=await env.DB.batch([
   env.DB.prepare(`UPDATE users SET blocked_modules_json=?,permissions_version=permissions_version+1,updated_at=? WHERE id=? AND role='user' AND permissions_version=? AND ${validSessionSql(true)}`)
    .bind(JSON.stringify(disabled),now,id,expectedVersion,session.sessionId,session.user.id,now),
   env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'module_permissions_changed',?,?,?,? WHERE changes()=1")
    .bind(crypto.randomUUID(),session.user.id,id,JSON.stringify({blockedModules:disabled,version:expectedVersion+1}),now,now+180*86400000)])
  if(!change.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','账号权限已变化，请刷新后重试')
  return {blockedModules:disabled,version:expectedVersion+1}
 }
 if(action==='template-maintenance'){
  const {enabled,expectedVersion}=body
  if(typeof enabled!=='boolean'||typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||(!expectedVersion&&!enabled)||Object.keys(body).some(k=>!['enabled','expectedVersion'].includes(k)))throw invalid()
  const eligible=`EXISTS(SELECT 1 FROM users WHERE id=? AND role='user' AND (?=0 OR status='active')) AND ${validSessionSql(true)}`
  const guard=[id,+enabled,session.sessionId,session.user.id,now]
  const statement=expectedVersion===0
   ?env.DB.prepare(`INSERT INTO template_maintainers(user_id,enabled,updated_by,updated_at) SELECT ?,1,?,? WHERE ${eligible} ON CONFLICT(user_id) DO NOTHING`).bind(id,session.user.id,now,...guard)
   :env.DB.prepare(`UPDATE template_maintainers SET enabled=?,version=version+1,updated_by=?,updated_at=? WHERE user_id=? AND version=? AND enabled!=? AND ${eligible}`).bind(+enabled,session.user.id,now,id,expectedVersion,+enabled,...guard)
  const [change]=await env.DB.batch([statement,
   env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'template_maintenance_changed',?,?,?,? WHERE changes()=1")
    .bind(crypto.randomUUID(),session.user.id,id,JSON.stringify({enabled,version:expectedVersion+1}),now,now+180*86400000)])
  if(!change.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','权限已更新或账号不可用，请刷新后重试')
  return {enabled,version:expectedVersion+1}
 }
 if(Object.keys(body).some(k=>k!=='expectedVersion')||typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1)throw new AuthError(400,'INVALID_VERSION','请提供账户版本')
 const target=await env.DB.prepare('SELECT id,role,status,auth_version FROM users WHERE id=?').bind(id).first<Row>()
 if(!target)throw new AuthError(404,'NOT_FOUND','账户不存在')
 if(id===session.user.id||target.role==='admin')throw new AuthError(403,'ADMIN_TARGET_PROTECTED','不能修改本人或管理员账户')
 const auditId=crypto.randomUUID(),version=body.expectedVersion,status=action==='disable'?'disabled':action==='enable'?'active':null
 const ipHash=await digest(env.SESSION_PEPPER,'admin-ip',env.APP_ENV==='local'?'loopback':request.headers.get('CF-Connecting-IP')??'unavailable')
 const result=await env.DB.batch([
  env.DB.prepare(`UPDATE users SET auth_version=auth_version+1,status=COALESCE(?,status),updated_at=? WHERE id=? AND id!=? AND role='user' AND auth_version=? AND ${validSessionSql(true)}`).bind(status,now,id,session.user.id,version,session.sessionId,session.user.id,now),
  env.DB.prepare('INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1').bind(auditId,session.user.id,'user_'+action.replaceAll('-','_'),id,JSON.stringify({previousVersion:version,authVersion:version+1,previousStatus:target.status,status:status??target.status,ipHash}),now,now+180*86400000),
  env.DB.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM admin_audit_logs WHERE id=?)').bind(now,id,auditId),
 ])
 if(result[0].meta.changes!==1){if(!await env.DB.prepare(`SELECT 1 WHERE ${validSessionSql(true)}`).bind(session.sessionId,session.user.id,Date.now()).first())throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录');throw new AuthError(409,'VERSION_CONFLICT','账户已被修改，请刷新后重试')}
 return {updated:true,id,authVersion:version+1,status:status??undefined,revokedSessions:result[2].meta.changes}
}

// Only task metadata is needed for diagnosis. Keep note content, credentials,
// download URLs and private asset identifiers out of this projection.
async function creationDetails(env:Env,id:string){
 const run=await env.DB.prepare(`SELECT p.id,p.user_id AS owner,t.kind,p.creation_task_id AS taskId,p.creation_task_version AS version,
    p.model_id AS model,p.capability,p.feature,p.creation_mapping_version AS mappingVersion,p.credential_version AS keyVersion,
    p.prompt_version_id AS promptVersion,p.status,p.error_code AS errorCode,p.provider_request_id AS requestId,
    p.created_at AS createdAt,p.completed_at AS completedAt,p.latency_ms AS latency,p.total_tokens AS tokens,
    p.creation_batch_id AS batchId,b.status AS batchStatus,coalesce(json_extract(b.input_json,'$.callBudget'),b.reserved_calls) AS reserved,b.expires_at AS expiresAt
   FROM provider_runs p JOIN tasks t ON t.id=p.creation_task_id AND t.user_id=p.user_id
   LEFT JOIN image_batches b ON b.id=p.creation_batch_id AND b.task_id=t.id AND b.user_id=t.user_id
   WHERE p.id=? AND t.kind IN ('images','full-note','topics')`).bind(id).first<Row>()
 if(!run)throw new AuthError(404,'NOT_FOUND','未找到创作任务')
 const {owner,...current}=run
 const [history,steps,links]=await env.DB.batch<Row>([
  env.DB.prepare(`SELECT id,status,feature,created_at AS createdAt FROM provider_runs
    WHERE user_id=? AND creation_task_id=? ORDER BY created_at DESC,id DESC LIMIT 50`).bind(owner,run.taskId),
  env.DB.prepare(`SELECT i.ordinal,CASE WHEN i.role='copywriting' THEN 'copywriting' WHEN i.is_analysis=1 THEN 'analysis' ELSE i.stage END AS stage,i.status,i.error_code AS errorCode FROM image_batch_items i
    JOIN image_batches b ON b.user_id=i.user_id AND b.id=i.batch_id
    WHERE i.user_id=? AND b.task_id=? AND b.id=? ORDER BY i.ordinal`).bind(owner,run.taskId,run.batchId),
  env.DB.prepare(`SELECT substr(id,1,8) AS ref,created_at AS createdAt,expires_at AS expiresAt,revoked_at AS revokedAt,
    json_array_length(asset_ids_json) AS files,download_count AS used,max_downloads AS quota,
    CASE WHEN copy_run_id IS NOT NULL THEN '文案' WHEN shortcut_video_job_id IS NOT NULL THEN '实况' ELSE '文件' END AS type
    FROM download_links WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 50`).bind(owner)
 ])
 return {current:{...current,errorCode:code(current.errorCode)},history:history.results,
  steps:steps.results.map(item=>({...item,errorCode:code(item.errorCode)})),links:links.results}
}

async function tasks(env:Env,url:URL){
 const {offset,limit}=pagination(url),q=query(url),kind=url.searchParams.get('kind')??'',status=url.searchParams.get('status')??''
 if(kind&&!['full-note','topics','note-images','provider','text','image','images','image_generation','image_edit','copywriting','video','media','motion'].includes(kind))throw invalid()
 if(status&&!['queued','processing','submitted','submitting','polling','saving','succeeded','failed','unknown_provider_state','superseded','cancelled'].includes(status))throw invalid()
 const normalizedKind=['images','image_generation','image_edit'].includes(kind)?'image':kind
 const noteFilter=kind==='note-images'?'images':['full-note','topics'].includes(kind)?kind:''
 const rows=await env.DB.prepare(`WITH jobs AS (${taskSql}) SELECT jobs.*,u.email AS user_email,t.kind AS note_kind FROM jobs LEFT JOIN users u ON u.id=jobs.user_id
   LEFT JOIN provider_runs p ON jobs.source='provider' AND p.id=jobs.id AND p.user_id=jobs.user_id
   LEFT JOIN tasks t ON t.id=p.creation_task_id AND t.user_id=jobs.user_id AND t.kind IN ('images','full-note','topics')
   WHERE (?='' OR jobs.user_id=(SELECT user_id FROM member_profiles WHERE CAST(uid AS TEXT)=?) OR instr(lower(jobs.id),lower(?))>0 OR instr(lower(jobs.user_id),lower(?))>0 OR instr(lower(jobs.model_id),lower(?))>0 OR instr(lower(u.email),lower(?))>0 OR instr(lower(t.id),lower(?))>0)
   AND (?='' OR jobs.kind=? OR jobs.source=? OR t.kind=?) AND (?='' OR jobs.status=?) ORDER BY jobs.created_at DESC,jobs.id DESC,source DESC LIMIT ? OFFSET ?`).bind(q,q,q,q,q,q,q,normalizedKind,normalizedKind,normalizedKind,noteFilter,status,status,limit+1,offset).all<Row>()
 return page(rows.results.map(publicTask),offset,limit)
}

function auditMetadata(action:unknown,value:unknown,targetId:unknown){
 let parsed:unknown,input:Row={};try{parsed=JSON.parse(String(value));if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))input=parsed as Row}catch{/* Invalid historical metadata is omitted. */}
 const safe:Row={}
 const integerField=(key:string,min=0,max=Number.MAX_SAFE_INTEGER)=>{if(typeof input[key]==='number'&&Number.isSafeInteger(input[key])&&Number(input[key])>=min&&Number(input[key])<=max)safe[key]=input[key]}
 const assetType=()=>{if(['generated_image','generated_video','product_original','reference_original'].includes(String(input.assetType)))safe.assetType=input.assetType}
 if(typeof action==='string'&&/^user_(disable|enable|revoke_sessions)$/.test(action)){
  for(const k of ['previousVersion','authVersion'])if(Number.isSafeInteger(input[k])&&Number(input[k])>0)safe[k]=input[k]
  if(['active','disabled'].includes(String(input.status)))safe.status=input.status
  if(['active','disabled','locked'].includes(String(input.previousStatus)))safe.previousStatus=input.previousStatus
  if(typeof input.ipHash==='string'&&/^(?:[A-Za-z0-9_-]{43}|[a-f0-9]{64})$/.test(input.ipHash))safe.ipHash=input.ipHash
 }
 if(action==='mail_service_save'||action==='mail_service_test'||action==='mail_service_publish'){
  if(input.provider==='cloudflare'||input.provider==='resend'||input.provider==='tencent')safe.provider=input.provider
  if(typeof input.deviceEmail==='boolean')safe.deviceEmail=input.deviceEmail
  integerField('codeMinutes',1,30);integerField('deviceMemoryDays',1,90)
 }
 if(action==='alert_mail_changed'){
  for(const key of ['login','usage','cost'])if(typeof input[key]==='boolean')safe[key]=input[key]
  if(['off','simulation','cloudflare','resend','tencent'].includes(String(input.channel)))safe.channel=input.channel
 }
 if(action==='usage_alert_changed'){integerField('threshold',1,100);integerField('globalFen');integerField('userFen');integerField('rateCount',0,100)}
 if(action==='daily_safety_changed'){
  integerField('globalLimit');integerField('userLimit')
  for(const key of ['globalMode','userMode'])if(['custom','unlimited','paused'].includes(String(input[key]))&&typeof input[key]==='string')safe[key]=input[key]
 }
 if(action==='model_tariff_changed'){
  for(const k of ['enabled','fx','per_yuan','openai','max_points'])integerField(k)
  if(input.modules)try{safe.modules=parseModules(input.modules)}catch{/* Omit invalid historical data. */}
  if(input.modelRates)try{safe.modelRates=parseModelRates(input.modelRates)}catch{/* Omit invalid historical data. */}
 }
 if(action==='model_charge_review'){integerField('amount');if(typeof input.waive==='boolean')safe.waive=input.waive}
 if(action==='points_cost_changed')integerField('amount',0,1000000)
 if(action==='points_adjusted')integerField('delta',-1000000,1000000)
 if(action==='points_cards_issued'){integerField('amount',1,1000000);integerField('quantity',1,50)}
 if(action==='points_rule_changed'){integerField('amount',0,1000000);if(input.cadence==='daily'||input.cadence==='monthly')safe.cadence=input.cadence}
 if(action==='membership_changed')for(const k of ['previous','tier'])if(input[k]==='plus'||input[k]==='basic'||input[k]==='standard'||input[k]==='premium')safe[k]=input[k]
 if(action==='membership_expiry_changed'){
  for(const key of ['previous','expires']){if(input[key]===null)safe[key]=null;else integerField(key)}
  if(['permanent','set','extend','shorten'].includes(String(input.mode)))safe.mode=input.mode
 }
 if(action==='setting_changed'){
  if(targetId==='membership_modules')for(const key of modules)if(['basic','plus','standard','premium','closed'].includes(String(input[key])))safe[key]=input[key]
  if(targetId==='auth_limits')integerField('sendIntervalSeconds',60,3600)
  else if(targetId==='registration_mode'&&['open','invite_only'].includes(String(parsed)))safe.value=parsed
  else if(targetId==='download_max_downloads'&&typeof parsed==='number'&&Number.isSafeInteger(parsed)&&parsed>=1&&parsed<=100)safe.value=parsed
  // Keep historical audit entries readable after retiring the hourly cap.
  else if(targetId==='video_hourly_limit'&&typeof parsed==='number'&&Number.isInteger(parsed)&&parsed>=1&&parsed<=4)safe.value=parsed
  else if(typeof targetId==='string'&&['upload_max_bytes','task_open_limit'].includes(targetId)&&validLimit(targetId as LimitKey,parsed))safe.value=parsed
 }
 if(action==='shortcut_installation_updated'){
  integerField('version',1)
  for(const key of ['singleConfigured','batchConfigured'])if(typeof input[key]==='boolean')safe[key]=input[key]
 }
 if(action==='storage_policy_updated'){integerField('retentionMs',3600000,2592000000);integerField('version',1)}
 if(action==='storage_bulk_applied'){
  assetType();integerField('retentionMs',3600000,2592000000)
  for(const key of ['appliedGroups','appliedFiles','appliedBytes','skippedGroups','appliedAt'])integerField(key)
  for(const key of ['shortening','extending'])if(typeof input[key]==='boolean'||input[key]===0||input[key]===1)safe[key]=Boolean(input[key])
 }
 if(['prompt_draft_created','prompt_version_published','prompt_version_rolled_back'].includes(String(action))&&typeof input.feature==='string'&&Object.hasOwn(promptFeatures,input.feature))safe.feature=input.feature
 if(action==='media_task_retried'&&['ios','android'].includes(String(input.target)))safe.target=input.target
 return safe
}
async function logs(env:Env,url:URL,audit=false){
 const {offset,limit}=pagination(url),q=query(url),action=url.searchParams.get('action')??''
 if(action.length>80)throw invalid()
 if(audit){const rows=await env.DB.prepare("SELECT a.id,a.admin_user_id AS adminUserId,u.email AS userEmail,target.email AS targetEmail,a.action,a.target_id AS targetId,a.metadata_json,a.created_at AS createdAt FROM admin_audit_logs a LEFT JOIN users u ON u.id=a.admin_user_id LEFT JOIN users target ON a.target_id=target.id AND a.action IN ('membership_changed','membership_expiry_changed','user_disable','user_enable','user_revoke_sessions') WHERE a.expires_at>? AND (?='' OR a.action=?) AND (?='' OR instr(lower(a.id),lower(?))>0 OR instr(lower(target_id),lower(?))>0 OR instr(lower(admin_user_id),lower(?))>0 OR instr(lower(u.email),lower(?))>0 OR instr(lower(target.email),lower(?))>0) ORDER BY a.created_at DESC,a.id DESC LIMIT ? OFFSET ?").bind(Date.now(),action,action,q,q,q,q,q,q,limit+1,offset).all<Row>();return page(rows.results.map(({metadata_json,...r})=>({...r,action:event(r.action),metadata:auditMetadata(r.action,metadata_json,r.targetId)})),offset,limit)}
 const kind=url.searchParams.get('kind')??'auth';let sql:string
 if(kind==='login')sql="SELECT a.id,a.user_id,a.event,a.created_at,d.ip,d.location,d.browser,d.os,d.device,d.fingerprint,d.risk FROM auth_events a LEFT JOIN login_devices d ON d.event_id=a.id AND d.user_id=a.user_id WHERE a.expires_at>? AND a.event='login'"
 else if(kind==='auth')sql='SELECT id,user_id,event,created_at FROM auth_events WHERE expires_at>?'
 else if(kind==='email')sql='SELECT id,NULL AS user_id,purpose,status,created_at FROM email_events WHERE expires_at>?'
 else if(kind==='api')sql='SELECT id,NULL AS user_id,method,route,status,duration_ms,created_at FROM request_logs WHERE expires_at>?'
 else if(kind==='task')sql=`SELECT id,user_id,source,kind,status,error_code,created_at FROM (${taskSql})`
 else if(kind==='cleanup')sql="SELECT id,user_id,status,cleanup_error AS error_code,updated_at AS created_at FROM asset_groups WHERE status IN ('deleting','cleanup_failed','deleted')"
 else throw invalid()
 const rows=await env.DB.prepare(`SELECT records.*,u.email AS user_email FROM (${sql}) records LEFT JOIN users u ON u.id=records.user_id WHERE (?='' OR instr(lower(records.id),lower(?))>0 OR instr(lower(records.user_id),lower(?))>0 OR instr(lower(u.email),lower(?))>0) ORDER BY records.created_at DESC,records.id DESC LIMIT ? OFFSET ?`).bind(...(['login','auth','email','api'].includes(kind)?[Date.now()]:[]),q,q,q,q,limit+1,offset).all<Row>()
 return page(rows.results.map(r=>({id:r.id,kind,userId:r.user_id,userEmail:r.user_email,event:event(r.event),purpose:event(r.purpose),status:r.status,source:r.source,taskKind:r.kind,errorCode:code(r.error_code),createdAt:r.created_at,...kind==='login'?{ip:r.ip,location:r.location,browser:r.browser,os:r.os,device:r.device,fingerprint:r.fingerprint,risk:r.risk}:{},...kind==='api'?{method:r.method,route:r.route,durationMs:r.duration_ms}:{}})),offset,limit)
}

async function providers(env:Env,url:URL){
 const {offset,limit}=pagination(url),q=query(url)
 const rows=await env.DB.prepare(`SELECT c.id,c.user_id AS userId,u.email AS userEmail,c.provider,c.status,c.version,c.key_last4 AS keyLast4,c.is_default AS isDefault,c.last_tested_at AS lastTestedAt,c.models_updated_at AS modelsUpdatedAt,c.last_error_code AS errorCode,c.created_at AS createdAt,c.updated_at AS updatedAt,
 (SELECT COUNT(*) FROM provider_models m WHERE m.user_id=c.user_id AND m.credential_version=c.version) AS modelCount,
 (SELECT COUNT(*) FROM provider_models m WHERE m.user_id=c.user_id AND m.credential_version=c.version AND m.available=1) AS availableModelCount
 FROM provider_credentials c LEFT JOIN users u ON u.id=c.user_id WHERE c.provider='openai' AND (?='' OR instr(lower(c.id),lower(?))>0 OR instr(lower(c.user_id),lower(?))>0 OR instr(lower(u.email),lower(?))>0) ORDER BY c.created_at DESC,c.id DESC LIMIT ? OFFSET ?`).bind(q,q,q,q,limit+1,offset).all<Row>()
 const capabilityKeys=['text','vision','image_generation','image_edit','video']
 const aggregates=capabilityKeys.flatMap(key=>['verified','unsupported'].map(status=>`SUM(json_extract(capabilities_json,'$.${key}.status')='${status}') AS ${key}_${status}`)).join(',')
 const models=await env.DB.prepare(`SELECT model_id AS modelId,COUNT(*) AS cachedBindings,SUM(available=1) AS availableBindings,MAX(updated_at) AS updatedAt,${aggregates} FROM provider_models GROUP BY model_id ORDER BY cachedBindings DESC,model_id LIMIT 100`).all<Row>()
 return {...page(rows.results.map(r=>({...r,errorCode:code(r.errorCode),keyLast4:typeof r.keyLast4==='string'&&r.keyLast4.length===4?r.keyLast4:null})),offset,limit),models:models.results.map(r=>({modelId:r.modelId,cachedBindings:r.cachedBindings,availableBindings:r.availableBindings,updatedAt:r.updatedAt,capabilities:Object.fromEntries(capabilityKeys.map(key=>{const verified=Number(r[key+'_verified']??0),unsupported=Number(r[key+'_unsupported']??0);return [key,{verified,unsupported,unverified:Number(r.cachedBindings)-verified-unsupported}]}))}))}
}

async function settings(auth:ReturnType<typeof createAuth>){
 const [registrationMode,authLimits,downloadMaxDownloads,uploadMaxBytes,taskOpenLimit]=await Promise.all([auth.repo.setting('registration_mode','invite_only'),auth.repo.setting('auth_limits',{}),auth.repo.setting('download_max_downloads',10),auth.repo.setting('upload_max_bytes',8*1024*1024),auth.repo.setting('task_open_limit',10)])
 const raw=authLimits.value&&typeof authLimits.value==='object'&&!Array.isArray(authLimits.value)?authLimits.value as Row:{}
 const sendIntervalSeconds=Math.max(60,Math.min(3600,Number(raw.sendIntervalSeconds)||60))
 return {registrationMode,authLimits:{...authLimits,value:typeof raw.sendIntervalSeconds==='number'?{sendIntervalSeconds:raw.sendIntervalSeconds}:{}},downloadMaxDownloads,uploadMaxBytes,taskOpenLimit,effectiveLimits:[
  {key:'email.sendIntervalSeconds',value:sendIntervalSeconds,source:'system_settings.auth_limits, clamped by server/auth/service.ts to 60–3600 seconds',editable:true},
  {key:'email.perIp',value:10,windowSeconds:600,source:'server/auth/service.ts',editable:false},
  {key:'login.perEmail',value:10,windowSeconds:900,source:'server/auth/service.ts',editable:false},
  {key:'login.perIp',value:50,windowSeconds:900,source:'server/auth/service.ts',editable:false},
  {key:'downloads.maxDownloads',value:downloadMaxDownloads.value,source:'system_settings.download_max_downloads; snapshot for newly created links',editable:true},
  {key:'uploads.maxImageBytes',value:uploadMaxBytes.value,source:'system_settings.upload_max_bytes; server/assets/service.ts; private original image uploads',editable:true},
  {key:'tasks.openPerUser',value:taskOpenLimit.value,source:'system_settings.task_open_limit; server/business/repository.ts',editable:true},
  {key:'uploads.hardMaxImageBytes',value:8*1024*1024,source:'server/assets/service.ts; structural maximum',editable:false},
  {key:'video.maxSourceImageBytes',value:8*1024*1024,source:'server/videos/service.ts',editable:false},
  {key:'media.maxSourceVideoBytes',value:16*1024*1024,source:'server/media/service.ts',editable:false},
  {key:'video.activePerUser',value:1,source:'migrations/0020_p5_video_jobs.sql; unique active-job index',editable:false},
  {key:'provider.activePerUser',value:1,source:'server/providers/runs.ts; active provider run SQL guard',editable:false},
  {key:'media.maxAttempts',value:3,source:'server/media/service.ts',editable:false},
  {key:'media.deadlineSeconds',value:((await auth.repo.setting('runtime_policy',{})).value as {times?:{package?:number}}).times?.package??600,source:'runtime_policy',editable:true},
  {key:'downloads.activeLinksPerUser',value:20,source:'server/downloads/service.ts',editable:false},
 ]}
}

export async function handleAdminManagement(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const url=new URL(request.url),path=url.pathname,base='/api/v1/admin',mutation=new RegExp('^'+base+'/users/([^/]+)/(disable|enable|unlock-login|revoke-sessions|template-maintenance|permissions)$').exec(path)
 const flag=path===base+'/analytics/flag'
 const security=path===base+'/dashboard/dependencies'
 const shield=path===base+'/dashboard/protection'
 const routes=['/dashboard/protection','/dashboard/dependencies','/analytics','/analytics/flag','/usage-reports','/dashboard/versions','/environment','/dashboard/overview','/dashboard/usage','/dashboard/platform-metrics','/users','/tasks','/logs','/audit-logs','/providers','/settings/detail','/settings/redfox']
 const creation=/^\/api\/v1\/admin\/tasks\/([^/]+)\/creation$/.exec(path)
 if(!creation&&!mutation&&!routes.some(r=>path===base+r))return null
 const redfox=path===base+'/settings/redfox'
 const method=mutation||flag||(shield||security||redfox)&&request.method==='POST'?'POST':'GET'
 if(request.method!==method){const response=json(requestId,405,null,'METHOD_NOT_ALLOWED','不支持此请求方式');response.headers.set('Allow',method);return response}
 if(method==='POST')validateOrigin(request,env)
 const auth=createAuth(request,env),session=await requireSession(request,auth,true),now=auth.now()
 let data:unknown
 if(mutation){let id:string;try{id=decodeURIComponent(mutation[1]!)}catch{throw invalid()}if(id.length>200)throw invalid();data=await mutateUser(request,env,session,id,mutation[2]!,now)}
 else if(shield)data=await protection(env,request,session.user.id,session.sessionId,now)
 else if(security)data=await dependencySecurity(env,request,session,now)
 else if(path===base+'/dashboard/versions')data=await releaseMatrix(env)
 else if(path===base+'/environment')data=await environmentState(env)
 else if(redfox)data=method==='POST'?await saveRedfox(request,env,session):await redfoxView(env)
 else if(path===base+'/dashboard/overview')data=await overview(env,now)
 else if(path===base+'/dashboard/usage')data=await usage(env,url,now)
 else if(path===base+'/dashboard/platform-metrics')data=await platform(env,request,now)
 else if(flag)data=await flagAccount(env,request,session.user.id,session.sessionId,now)
 else if(path===base+'/analytics')data=await analytics(env,url,now)
 else if(path===base+'/usage-reports')data=await usageReports(env,url,now)
 else if(path===base+'/users')data=await users(env,url,now)
 else if(creation)data=await creationDetails(env,creation[1]!)
 else if(path===base+'/tasks')data=await tasks(env,url)
 else if(path===base+'/logs'||path===base+'/audit-logs')data=await logs(env,url,path===base+'/audit-logs')
 else if(path===base+'/providers')data=await providers(env,url)
 else data=await settings(auth)
 if(!mutation)await assertCurrentSession(auth,session,true)
 return json(requestId,200,data)
}
