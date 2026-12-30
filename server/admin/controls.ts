import {capacityReport,saveCapacity} from '../providers/concurrency'
import {mailService,changeMail} from './mail-service'
import {safetyLabel,safetyMetrics,type SafetyMetric} from '../../shared/daily-safety'
import {recipients,saveRecipients} from './maintenance-health'
import {alertMailSettings,setAlertMail} from '../email/alerts'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession,isAdminApiPath,checkAdminEntry} from '../auth/http'
import {deviceList} from '../auth/devices'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {usageReport,savePolicy,localScan} from './usage-alerts'

const labels:Record<string,string>={
 analytics:'修改报表测试账号标记',
 'mail-service':'邮件服务','provider-concurrency':'供应商并发管理','alert-mail':'告警邮件设置',users:'账号管理',storage:'存储策略',settings:'系统设置',tasks:'任务恢复',
 prompts:'提示词版本',invites:'邀请码','model-classification':'模型分类','model-limits':'模型限制','runtime-settings':'视频时长与超时设置',
 help:'使用教程',announcements:'首页公告','hot-titles':'热门标题','inspiration-templates':'灵感模板','usage-alerts':'费用告警','xhs-selection':'选品雷达',
}
function describe(path:string,b:Record<string,unknown>){
 const parts=path.slice('/api/v1/admin/'.length).split('/')
 const op=parts[0],action=parts.at(-1)!
 if(op==='studio-operations')return {operation:'处理任务反馈',target:String(b.id).slice(0,30),summary:b.status==='closed'?'回复并关闭反馈。':'回复并标记为跟进中。'}
 if(op==='invite-applications')return {operation:'邀请码申请审核',target:String(b.id).slice(0,36),summary:b.action==='approve'?'通过申请，生成 7 天有效的单次邮箱专属邀请码。申请人凭原凭证查询。':'拒绝本次申请，不发放邀请码。'}
 if(op==='gallery'){
  if(b.action==='retryPreview')return {operation:'重新处理画廊预览',target:String(b.file).slice(0,12),summary:'仅重建预览文件，保留原件'}
  const item=b.item as Record<string,unknown>|undefined
  return {operation:b.action==='upload'?'上传画廊素材':b.action==='batch'?'批量调整画廊状态':'保存画廊模板',target:String(item?.title||b.name||'探索画廊').slice(0,60),summary:item?'状态 '+item.status+' · 原版本 '+item.revision:Array.isArray(b.rows)?b.rows.length+' 份 · '+b.status:'添加到私有素材库'}
 }
 const names:Record<string,string>={'hd-prefetch':'补下载原图','recovery-read':'取回已有图片','note-cache':'解析缓存',limits:'每日上限',revoke:'作废',publish:'发布',rollback:'回滚',disable:'禁用账号',enable:'恢复账号','revoke-sessions':'退出全部设备',permissions:'调整账号模块权限','template-maintenance':'模板管理权限'}
 const operation=(labels[op]||'管理配置')+(names[action]?' · '+names[action]:'')
 const details:Record<string,string>={quantity:'数量',maxUses:'次数',expiresAt:'到期时间',expectedVersion:'版本'}
 const fields=Object.entries(details).flatMap(([key,name])=>typeof b[key]==='number'?[name+' '+b[key]]:[])
 if(op==='analytics'&&typeof b.uid==='string'&&/^\d{12}$/.test(b.uid))fields.push('UID '+b.uid,b.test?'标记为测试账号':'纳入正常统计')
 if(op==='announcements'&&action==='version')fields.push('修改首页用户版本号',String(b.label??'').slice(0,24))
 else if(op==='help')fields.push(String(b.topic??''),b.published?'发布使用教程':'保存为未上架')
 else if(op==='announcements')fields.push(b.published?'发布至首页':'保存为草稿，首页不可见',b.pinned?'置顶':'不置顶')
 if(op==='points'&&action==='limits'){
  if(typeof b.metric==='string'&&Object.hasOwn(safetyMetrics,b.metric))fields.push(safetyMetrics[b.metric as SafetyMetric])
  fields.push('全站 '+safetyLabel(b.globalMode,b.globalLimit),'单用户 '+safetyLabel(b.userMode,b.userLimit))
 }
 for(const key of ['tier','previous','cadence','action','assetType']){
  if(typeof b[key]==='string'&&/^[a-z_]{1,45}$/.test(b[key]))fields.push(key+' '+b[key])
 }
 if(op==='mail-service')fields.push(action==='test'?'发送测试邮件至当前管理员邮箱':action==='publish'?'确认已收到测试邮件并启用配置':'仅保存草稿')
 if(op==='alert-mail'){
  fields.push(b.channel==='cloudflare'||b.channel==='resend'||b.channel==='tencent'?'正式投递':b.channel==='simulation'?'本地演练':'通道未配置')
  for(const [name,label] of [['login','异常登录'],['usage','用量预警'],['cost','模型费用']])fields.push(label+(b[name]?'开启':'关闭'))
 }
 const target=
  op==='settings'&&typeof b.key==='string'&&/^[a-z_]{1,65}$/.test(b.key)?b.key:
  parts.slice(1).filter(p=>/^[a-zA-Z0-9_-]{1,80}$/.test(p)).join('/').slice(0,150)||op
 return {operation,target,summary:fields.join(' · ')}
}
async function priorPolicy(env:Env,path:string,b:Record<string,unknown>){
 const key=(k:string)=>typeof b[k]==='string'?b[k]:''
 if(path==='/api/v1/admin/points/limits'){
  const r=await env.DB.prepare('SELECT global_limit,user_limit,global_mode,user_mode FROM daily_safety_limits WHERE metric=?').bind(key('metric')).first()
  if(r)return '原全站 '+safetyLabel(r.global_mode,r.global_limit)+'，原单用户 '+safetyLabel(r.user_mode,r.user_limit)
 }
 if(path==='/api/v1/admin/usage-alerts'){
  const r=await env.DB.prepare('SELECT threshold,global_fen,user_fen FROM usage_alert_policy WHERE id=1').first()
  if(r)return '原比例 '+r.threshold+'%，原预算（分）全站 '+r.global_fen+' / 个人 '+r.user_fen
 }
 return ''
}
// Two independent requests. No form body, credential, confirmation proof or session ID goes into the audit history.
// Only these non-committing operations skip the confirmation dialog.
// They still require the same verified administrator, origin and CSRF checks.
function isAdminPreview(path:string){
 return /^\/api\/v1\/admin\/prompts\/[^/]+\/preview$/.test(path)||
  path==='/api/v1/admin/storage/preview-bulk-policy'||path==='/api/v1/admin/usage-alerts/check'
}
export interface ConfirmedChange {
 readonly requestId:string
 readonly adminId:string
 readonly sessionId:string
}
export async function guardAdminRequest(request:Request,env:Env,requestId:string):Promise<ConfirmedChange|Response|undefined>{
 const url=new URL(request.url),path=url.pathname
 if(!isAdminApiPath(path))return
 const read=request.method==='GET'||request.method==='HEAD'
 if(!read){
  if(!['POST','PUT','DELETE','PATCH'].includes(request.method))throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持此请求方式')
  validateOrigin(request,env)
 }
 const auth=createAuth(request,env)
 const current=await checkAdminEntry(request,auth)
 if(read||(request.method==='POST'&&isAdminPreview(path)))return
 const body=await readJson(request.clone(),path==='/api/v1/admin/gallery'?(url.searchParams.has('upload')?30*1024*1024:1800000):/^\/api\/v1\/admin\/(?:announcements(?:\/[a-f0-9-]{36})?|help(?:\/[a-z0-9-]{1,40})?)$/.test(path)?5*1024*1024:1024*1024)
 await assertCurrentSession(auth,current,true)
 const {operation,target,summary:fields}=describe(path,body)
 const before=await priorPolicy(env,path,body)
 const summary=before?before+' → '+fields:fields
 const signature=await digest(env.SESSION_PEPPER,'admin-change',JSON.stringify([request.method,path,url.search,body]))
 const proof=request.headers.get('X-Studio-Confirm'),now=Date.now(),admin=current.user.id
 if(!proof){
  const id=crypto.randomUUID()
  const grant=await env.DB.prepare(`INSERT INTO admin_confirmations(id,admin_id,session_id,signature,created_at,expires_at)
    SELECT ?,?,?,?,?,? WHERE ${validSessionSql(true)}`)
   .bind(id,admin,current.sessionId,signature,now,now+120000,current.sessionId,admin,now).run()
  if(!grant.meta.changes)throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
  return json(requestId,428,{id,operation,target,summary},'CONFIRM_CHANGE','请在两分钟内确认本次操作')
 }
 const [used]=await env.DB.batch([
  env.DB.prepare(`UPDATE admin_confirmations SET used_at=? WHERE id=? AND admin_id=? AND session_id=? AND signature=? AND used_at IS NULL AND expires_at>? AND ${validSessionSql(true)}`)
   .bind(now,proof,admin,current.sessionId,signature,now,current.sessionId,admin,now),
  env.DB.prepare(`INSERT INTO admin_changes(id,admin_id,operation,target,summary,device_event,created_at,expires_at)
    SELECT ?,?,?,?,?, (SELECT event_id FROM login_devices WHERE user_id=? AND session_id=?),?,? WHERE changes()=1`)
   .bind(requestId,admin,operation,target,summary,admin,current.sessionId,now,now+180*86400000)
 ])
 if(!used.meta.changes)throw new AuthError(409,'CONFIRM_EXPIRED','确认已失效，请重新核对后提交')
 return {requestId,adminId:admin,sessionId:current.sessionId}
}
export async function controls(request:Request,env:Env,id:string){
 const url=new URL(request.url),p=url.pathname.slice('/api/v1'.length)
 if(!url.pathname.startsWith('/api/v1/')||!['/devices','/devices/revoke','/account-alerts','/account-alerts/read','/admin/usage-alerts','/admin/usage-alerts/check','/admin/changes','/admin/provider-concurrency','/admin/maintenance-recipients','/admin/alert-mail','/admin/mail-service','/admin/mail-service/test','/admin/mail-service/publish'].includes(p))return null
 const method=request.method
 if(method!=='GET')validateOrigin(request,env)
 const s=await requireSession(request,createAuth(request,env),p.startsWith('/admin/'))
 const user=s.user.id,now=Date.now()
 const ok=(data:unknown)=>json(id,200,data)
 if(p==='/admin/mail-service'&&method==='GET')return ok(await mailService(env,s))
 if(p==='/admin/mail-service'&&method==='PUT')return ok(await changeMail(env,s,await readJson(request),'save'))
 if(p==='/admin/mail-service/test'&&method==='POST')return ok(await changeMail(env,s,await readJson(request),'test'))
 if(p==='/admin/mail-service/publish'&&method==='POST')return ok(await changeMail(env,s,await readJson(request),'publish'))
 if(p==='/admin/provider-concurrency'&&method==='GET')return ok(await capacityReport(env))
 if(p==='/admin/provider-concurrency'&&method==='PUT')return ok(await saveCapacity(env,s,await readJson(request)))
 if(p==='/admin/maintenance-recipients'&&method==='GET')return ok(await recipients(env))
 if(p==='/admin/maintenance-recipients'&&method==='PUT')return ok(await saveRecipients(env,s,await readJson(request)))
 if(p==='/admin/alert-mail'&&method==='GET')return ok(await alertMailSettings(env))
 if(p==='/admin/alert-mail'&&method==='PUT')return ok(await setAlertMail(env,s,await readJson(request)))
 if(p==='/devices'&&method==='GET')return ok(await deviceList(env,s))
 if(p==='/devices/revoke'&&method==='POST'){
  const {ref}=await readJson(request)
  if(typeof ref!=='string'||!ref)throw new AuthError(400,'INVALID_INPUT','请选择需要退出的设备')
  return ok(await deviceList(env,s,ref))
 }
 const visibleAlert="user_id=? AND expires_at>? AND (topic='login' OR ?='admin' OR message LIKE '我的%')"
 if(p==='/account-alerts'&&method==='GET'){
  await localScan(env,now)
  await env.DB.prepare('UPDATE login_devices SET last_seen=? WHERE user_id=? AND session_id=? AND last_seen<?').bind(now,user,s.sessionId,now-300000).run()
  const rows=await env.DB.prepare(`SELECT id,topic,CASE WHEN topic='cost' THEN '模型用量已达到提醒阈值，请在用量记录中检查明细。' ELSE message END AS message,created_at AS createdAt,read_at AS readAt,SUM(read_at IS NULL) OVER () AS unread FROM account_alerts WHERE ${visibleAlert} ORDER BY read_at IS NULL DESC,created_at DESC LIMIT 30`).bind(user,now,s.user.role).all()
  return ok({items:rows.results.map(({unread,...item})=>item),unread:rows.results[0]?.unread??0})
 }
 if(p==='/account-alerts/read'&&method==='POST'){
  const body=await readJson(request)
  const all=body.all===true&&body.id===undefined
  if(!all&&(typeof body.id!=='string'||body.all!==undefined))throw new AuthError(400,'INVALID_INPUT','请选择提醒')
  await env.DB.prepare(`UPDATE account_alerts SET read_at=? WHERE ${visibleAlert}
    AND read_at IS NULL ${all?'':'AND id=?'} AND ${validSessionSql()}`)
    .bind(now,user,now,s.user.role,...(all?[]:[body.id]),s.sessionId,user,now).run()
  return ok({read:true})
 }
 if(p==='/admin/changes'&&method==='GET'){
  const offset=Number(url.searchParams.get('offset')||0)
  if(!Number.isSafeInteger(offset)||offset<0)throw new AuthError(400,'INVALID_PAGE','页码无效')
  const rows=await env.DB.prepare(`SELECT c.id,c.created_at AS createdAt,u.email,c.operation,c.target,c.summary,c.status,d.ip,d.browser,d.fingerprint FROM admin_changes c
   LEFT JOIN users u ON u.id=c.admin_id LEFT JOIN login_devices d ON d.event_id=c.device_event AND d.user_id=c.admin_id AND d.expires_at>?
   WHERE c.expires_at>? ORDER BY c.created_at DESC,c.id DESC LIMIT 21 OFFSET ?`).bind(now,now,offset).all()
  return ok({items:rows.results.slice(0,20),more:rows.results.length>20})
 }
 if(p==='/admin/usage-alerts'&&method==='GET')return ok(await usageReport(env))
 if(p==='/admin/usage-alerts'&&method==='PUT'){
  await savePolicy(env,s,await readJson(request))
  return ok(await usageReport(env,Date.now(),true))
 }
 if(p==='/admin/usage-alerts/check'&&method==='POST')return ok(await usageReport(env,now,true))
 throw new AuthError(405,'METHOD_NOT_ALLOWED','请求方式不支持')
}
