import {recipients} from './maintenance-health'
import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {validSessionSql} from '../auth/repository'
import {readJson} from '../http/body'
import {AuthError} from '../auth/errors'
import {resolveMailEnv} from '../email/settings'
import {excluded} from '../email/recipient'
import {alertChannel} from '../email/alerts'

const reportKey='ops.security.v1', policyKey='ops.security.policy.v1'
type Policy={mail:boolean;notes:{key:string;reason:string;until:number}[]}
type Report={at:number;incident?:number;alerts:string[];rows:{name:string;version:string;detail:string;risk:boolean}[]}
async function state(env:Env){
 const {results}=await env.DB.prepare('SELECT key,value_json,version FROM system_settings WHERE key IN (?,?)').bind(reportKey,policyKey).all<{key:string;value_json:string;version:number}>()
 const r=results.find(x=>x.key===reportKey),p=results.find(x=>x.key===policyKey)
 return {report:r?JSON.parse(r.value_json) as Report:null,version:p?.version??0,policy:p?JSON.parse(p.value_json) as Policy:{mail:false,notes:[]}}
}
export async function dependencySecurity(env:Env,request:Request,s:ActiveSession,now:number){
 const {policy,version,report}=await state(env)
 if(request.method==='GET')return {policy,version,report,site:env.APP_ENV}
 const b=await readJson(request,4096)
 const conflict=()=>new AuthError(409,'VERSION_CONFLICT','检查结果或设置已更新，请刷新')
 if(b.version!==version||b.at!==report?.at)throw conflict()
 const invalid=()=>new AuthError(400,'INVALID_INPUT','请核对检查项、复核原因或提醒选项')
 if(b.action==='mail'&&typeof b.enabled==='boolean'&&env.APP_ENV==='production')policy.mail=b.enabled
 else if(b.action==='review'&&typeof b.key==='string'&&typeof b.reason==='string'&&b.reason.trim().length<=120&&
  report?.rows.some(r=>r.risk&&[r.name,r.version,r.detail].join('|')===b.key)){
  policy.notes=policy.notes.filter(n=>n.key!==b.key&&n.until>now)
  if(b.reason.trim())policy.notes.push({key:b.key,reason:b.reason.trim(),until:now+30*86400000})
  if(policy.notes.length>100)throw invalid()
 }else throw invalid()
 const [change]=await env.DB.batch([
  env.DB.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at)
   SELECT ?,?,1,?,? WHERE (?=0 OR EXISTS(SELECT 1 FROM system_settings WHERE key=? AND version=?))
    AND EXISTS(SELECT 1 FROM system_settings WHERE key=? AND updated_at=?) AND ${validSessionSql(true)}
   ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,version=version+1,updated_at=excluded.updated_at WHERE version=?`)
   .bind(policyKey,JSON.stringify(policy),now,now,version,policyKey,version,reportKey,report!.at,s.sessionId,s.user.id,now,version),
  env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'dependency_review',?,?,?,? WHERE changes()=1")
   .bind(crypto.randomUUID(),s.user.id,policyKey,JSON.stringify({action:b.action,key:b.key,mail:policy.mail,version:version+1}),now,now+180*86400000)
 ])
 if(!change.meta.changes)throw conflict()
 return {saved:true}
}

// Hourly production maintenance. One claim per incident, including unknown delivery outcomes.
export async function dependencyNotice(env:Env,now:number){
 if(env.APP_ENV!=='production')return
 const {policy,report}=await state(env)
 if(!policy.mail||!report?.alerts.length||now-report.at>8*86400000)return
 env=await resolveMailEnv(env)
 if(!['cloudflare','tencent'].includes(alertChannel(env)))return
 const {users,selected}=await recipients(env)
 const admins=users.filter(u=>selected.includes(u.id))
 if(!admins.length)return
 const claim=await env.DB.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at)
  VALUES('ops.security.notice.v1',?,1,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,version=version+1 WHERE updated_at<excluded.updated_at`)
  .bind(JSON.stringify({status:'pending'}),now,report.incident??report.at).run()
 if(!claim.meta.changes)return
 let status='unknown'
 try{
  await Promise.all(admins.map(async u=>{if(!await excluded(env,u.email))await env.EMAIL!.send({from:env.EMAIL_FROM!,to:u.email,html:'<p>发现需优先核对的安全更新，请登录正式后台核对安全与依赖管理。</p>',subject:'【灵感AI】依赖安全提醒',text:'发现需优先核对的安全更新，请登录正式后台，在系统运维 → 安全与依赖管理中复核。'})}))
  status='accepted'
 }finally{
  await env.DB.prepare("UPDATE system_settings SET value_json=? WHERE key='ops.security.notice.v1' AND updated_at=?").bind(JSON.stringify({status}),report.incident??report.at).run()
 }
}
