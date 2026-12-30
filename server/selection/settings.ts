import type {Env} from '../../src/worker/env'
import {redfoxModules,type Schedule,type RedfoxSchedules,type RedfoxSettingsView} from '../../shared/redfox-schedules'
import {encryptCredential,decryptCredential} from '../providers/crypto'
import type {ActiveSession} from '../auth/service'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'

interface SettingsRow {schedules_json:string; version:number; ciphertext:string|null; iv:string|null; key_version:number|null}
const identity='studio-system',credentialId='redfox'
const invalid=()=>new AuthError(400,'INVALID_REDFOX_SETTINGS','请检查同步时间、频率和密钥格式')
function fromCron(cron:string,enabled:boolean):Schedule{
  const [minute,hour]=cron.split(' ')
  return {enabled,frequency:hour==='*'?'hourly':'daily',time:String(hour==='*'?0:(Number(hour)+8)%24).padStart(2,'0')+':'+minute.padStart(2,'0'),weekday:1}
}
function defaults(env:Env):RedfoxSchedules {
  const rank=env.XHS_SYNC_ENABLED==='true',comments=rank&&env.XHS_COMMENT_ENABLED==='true'
  return {
    ranking:fromCron(env.XHS_SYNC_MAIN_CRON??'0 12 * * *',rank),
    compensation:fromCron(env.XHS_SYNC_COMPENSATION_CRON??'0 14 * * *',rank),
    submit:fromCron(env.XHS_COMMENT_SUBMIT_CRON??'0 15 * * *',comments),
    poll:fromCron(env.XHS_COMMENT_POLL_CRON??'15 * * * *',comments),
    hotspots:fromCron('0 16 * * *',false)
  }
}
function validate(value:unknown):RedfoxSchedules{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==Object.keys(redfoxModules).length)throw invalid()
  for(const [name,s] of Object.entries(value)){
    if(!Object.hasOwn(redfoxModules,name)||!s||typeof s!=='object'||Object.keys(s).length!==4||
       typeof s.enabled!=='boolean'||!['daily','weekly',...(name==='poll'?['hourly']:[])].includes(s.frequency)||
       typeof s.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)||!Number.isInteger(s.weekday)||s.weekday<1||s.weekday>7)throw invalid()
  }
  return value as RedfoxSchedules
}
async function state(env:Env){
  const row=await env.DB.prepare('SELECT schedules_json,version,ciphertext,iv,key_version FROM redfox_settings WHERE id=1').first<SettingsRow>()
  const view:RedfoxSettingsView={version:row?.version??0,schedules:row?validate(JSON.parse(row.schedules_json)):defaults(env),keySource:row?.ciphertext?'admin':env.REDFOX_API_KEY?.trim()?'deployment':'none'}
  return {row,view}
}
export async function redfoxView(env:Env){return (await state(env)).view}
export async function redfoxRuntime(env:Env){
  const {view,row}=await state(env),s=view.schedules
  const key=row?.ciphertext?await decryptCredential(env,identity,{...row,id:credentialId}):env.REDFOX_API_KEY
  return {managed:!!row,schedules:s,env:{...env,XHS_SCHEDULES:s,REDFOX_API_KEY:key,XHS_HOTSPOT_SYNC_ENABLED:String(s.hotspots.enabled),
    ...(row?{XHS_SYNC_ENABLED:String(s.ranking.enabled||s.compensation.enabled),XHS_COMMENT_ENABLED:String(s.submit.enabled||s.poll.enabled),XHS_COMMENT_INDEPENDENT:'true',XHS_COMMENT_POLL_PAUSED:String(!s.poll.enabled),XHS_COMMENT_SUBMIT_PAUSED:String(!s.submit.enabled)}:{})}}
}
export async function saveRedfox(request:Request,env:Env,session:ActiveSession){
  const body=await readJson(request,8192),schedules=validate(body.schedules),version=body.expectedVersion
  if(typeof version!=='number'||!Number.isSafeInteger(version)||version<0||Object.keys(body).some(k=>!['schedules','expectedVersion','apiKey','useDeploymentKey'].includes(k)))throw invalid()
  const key=body.apiKey
  if(key!==undefined&&(typeof key!=='string'||!key.length||key.length>1024||/[^!-~]/.test(key)))throw invalid()
  if(body.useDeploymentKey!==undefined&&typeof body.useDeploymentKey!=='boolean'||body.useDeploymentKey&&key)throw invalid()
  const {row,view}=await state(env)
  if(view.version!==version)throw new AuthError(409,'VERSION_CONFLICT','配置已变化，请重新读取')
  let ciphertext=row?.ciphertext??null,iv=row?.iv??null,keyVersion=row?.key_version??null
  if(typeof key==='string'){
    const sealed=await encryptCredential(env,identity,credentialId,key)
    ciphertext=sealed.ciphertext;iv=sealed.iv;keyVersion=sealed.keyVersion
  }else if(body.useDeploymentKey){ciphertext=null;iv=null;keyVersion=null}
  const now=Date.now()
  const result=await env.DB.batch([
    env.DB.prepare(`INSERT INTO redfox_settings(id,schedules_json,ciphertext,iv,key_version,version)
      SELECT 1,?,?,?,?,1 WHERE ${validSessionSql(true)}
      ON CONFLICT(id) DO UPDATE SET schedules_json=excluded.schedules_json,ciphertext=excluded.ciphertext,iv=excluded.iv,key_version=excluded.key_version,version=redfox_settings.version+1 WHERE redfox_settings.version=?`)
      .bind(JSON.stringify(schedules),ciphertext,iv,keyVersion,session.sessionId,session.user.id,now,version),
    env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,created_at,expires_at) SELECT ?,?,'setting_changed','redfox',?,? WHERE changes()=1")
      .bind(crypto.randomUUID(),session.user.id,now,now+180*86400000)
  ])
  if(!result[0].meta.changes)throw new AuthError(409,'VERSION_CONFLICT','配置已变化，请刷新后重试')
  return redfoxView(env)
}
