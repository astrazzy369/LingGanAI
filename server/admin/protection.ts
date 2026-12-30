import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {readJson} from '../http/body'
export const defaults={user:100,site:500,blocked:100,errors:20,daily:10,disk:85,cpu:95,mem:92,samples:3,paused:false}
const limits={user:1000000,site:10000000,blocked:100000,errors:100000,daily:100000,disk:99,cpu:100,mem:100,samples:60}
export function parsePolicy(raw:Record<string,unknown>){
 const policy={...defaults}
 for(const key of Object.keys(limits) as (keyof typeof limits)[]){
  const n=raw[key]
  if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>limits[key])throw new AuthError(400,'INVALID_THRESHOLD','请填写有效的正整数阈值')
  policy[key]=n
 }
 if(typeof raw.paused!=='boolean'||policy.site<policy.user)throw new AuthError(400,'INVALID_THRESHOLD','全站上限不能小于个人上限')
 policy.paused=raw.paused
 return policy
}
export const costSql="coalesce(r.micros,p.charge_cny_micros,case when h.state='released' then 0 else coalesce(h.reserved_cost_micros,0) end)"
export const costs=" FROM model_holds h JOIN provider_runs p ON p.id=h.run_id LEFT JOIN model_receipts r ON r.run_id=h.run_id AND r.currency='CNY' WHERE h.created_at>=?"
export function dayStart(now:number){return Math.floor((now+28800000)/86400000)*86400000-28800000}
export async function protection(env:Env,req:Request,uid:string,sid:string,now:number){
 if(req.method==='GET'&&new URL(req.url).searchParams.get('storage')==='1'){
  return {disk:(env as Env&{HK_DISK?:()=>unknown}).HK_DISK?.()??null}
 }
 const key='security12'
 if(req.method==='POST'){
  const b=await readJson(req,2048),v=b.version
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw new AuthError(400,'VERSION_REQUIRED','请先刷新')
  const value=JSON.stringify(parsePolicy(b))
  const op=v===0?env.DB.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at) SELECT ?,?,1,?,? WHERE ${validSessionSql(true)} ON CONFLICT(key) DO NOTHING`).bind(key,value,now,now,sid,uid,now):
  env.DB.prepare(`UPDATE system_settings SET value_json=?,version=version+1,updated_at=? WHERE key=? AND version=? AND ${validSessionSql(true)}`).bind(value,now,key,v,sid,uid,now)
  const [res]=await env.DB.batch([op,env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'security_thresholds',?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),uid,key,value,now,now+15552000000)])
  if(!res.meta.changes)throw new AuthError(409,'STALE','请刷新后重试')
 }
 const row=await env.DB.prepare('SELECT value_json,version FROM system_settings WHERE key=?').bind(key).first<{value_json:string;version:number}>()
 const used=await env.DB.prepare('SELECT sum('+costSql+') as total'+costs).bind(dayStart(now)).first<number>("total")
 return {version:row?.version??0,policy:row?parsePolicy(JSON.parse(row.value_json)):defaults,used:Number(used??0)/1e6,metrics:(env as Env&{HK_METRICS?:()=>unknown}).HK_METRICS?.()??null}
}
