import type {D1Database} from '@cloudflare/workers-types'
import type {Env} from '../../src/worker/env'
import type {ActiveSession} from './service'
import {digest} from './crypto'
import {AuthError} from './errors'
import {validSessionSql} from './repository'

const history = 30*86400000
export async function loginContext(env:Env,request:Request|undefined,user:string){
 if(!request)return
 const agent=(request.headers.get('User-Agent')||'').slice(0,512)
 const os=/iPhone|iPad|iPod/.test(agent)?'iOS':/Android/.test(agent)?'Android':/Windows/.test(agent)?'Windows':/Macintosh/.test(agent)?'macOS':/Linux/.test(agent)?'Linux':'未知系统'
 const device=/iPad|Tablet/.test(agent)?'平板':/Mobile|iPhone|Android/.test(agent)?'手机':'电脑或其他'
 const browser=/MicroMessenger/.test(agent)?'微信':/Edg/.test(agent)?'Edge':/Firefox|FxiOS/.test(agent)?'Firefox':/Chrome|CriOS/.test(agent)?'Chrome':/Safari/.test(agent)?'Safari':'其他浏览器'
 const value=request.headers.get('X-Studio-Device')||''
 const seed=/^[a-f0-9-]{36}$/i.test(value)?value:crypto.randomUUID()
 const fingerprint=(await digest(env.SESSION_PEPPER,'device',[user,seed,os,browser].join('|'))).slice(0,22)
 const cf=(request as Request & {cf?:Record<string,unknown>}).cf
 const remote=request.headers.get('CF-Connecting-IP')||''
 const ip=/^[\da-f.:]{2,45}$/i.test(remote)?remote:null
 // Local emulators provide example geography even on loopback.
 const location=env.APP_ENV==='local'||!ip?null:[cf?.country,cf?.region,cf?.city].filter(v=>typeof v==='string'&&v.length<80).join(' · ')||null
 return {fingerprint,ip,location,browser,os,device}
}
export type LoginContext=Awaited<ReturnType<typeof loginContext>>
export function recordDevice(db:D1Database,info:LoginContext,user:string,session:string,event:string,now:number){
 if(!info)return []
 const {fingerprint,ip,location,browser,os,device}=info
 return [
  db.prepare(`INSERT INTO login_devices(event_id,session_id,user_id,fingerprint,ip,location,browser,os,device,created_at,last_seen,expires_at,risk)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,CASE
    WHEN ? IS NOT NULL AND ?<>(SELECT location FROM login_devices WHERE user_id=? AND location IS NOT NULL AND expires_at>? ORDER BY created_at DESC LIMIT 1) THEN '登录地区变化'
    WHEN EXISTS(SELECT 1 FROM login_devices WHERE user_id=? AND expires_at>?)
     AND NOT EXISTS(SELECT 1 FROM login_devices WHERE user_id=? AND fingerprint=? AND expires_at>?) THEN '新设备登录'
    ELSE NULL END WHERE EXISTS(SELECT 1 FROM sessions WHERE id=? AND user_id=?)`)
   .bind(event,session,user,fingerprint,ip,location,browser,os,device,now,now,now+history,location,location,user,now,user,now,user,fingerprint,now,session,user),
  db.prepare(`INSERT INTO account_alerts(id,user_id,topic,message,dedup,created_at,expires_at,audience)
   SELECT ?,user_id,'login',risk||' · '||browser||' / '||os||' · '||COALESCE(location,ip,'地区未知')||'。如非本人，请退出该设备并修改密码。',event_id,created_at,expires_at,'personal'
   FROM login_devices WHERE event_id=? AND risk IS NOT NULL`).bind(crypto.randomUUID(),event)
 ]
}
export async function deviceList(env:Env,s:ActiveSession,remove?:string){
 const now=Date.now(),user=s.user.id
 const rows=await env.DB.prepare(`SELECT s.id,s.created_at AS createdAt,s.expires_at AS expiresAt,d.last_seen AS lastSeen,
 d.ip,d.location,d.browser,d.os,d.device,d.fingerprint,d.risk FROM sessions s LEFT JOIN login_devices d ON d.session_id=s.id AND d.user_id=s.user_id
 WHERE s.user_id=? AND s.revoked_at IS NULL AND s.expires_at>? AND s.auth_version=? ORDER BY s.id=? DESC,s.created_at DESC`)
 .bind(user,now,s.row.auth_version,s.sessionId).all<{id:string}>()
 const items=[]
 for(const {id,...row} of rows.results){
  const ref=await digest(env.SESSION_PEPPER,'device-ref',user+'|'+id)
  if(remove===ref&&id!==s.sessionId){
   const res=await env.DB.batch([
    env.DB.prepare(`UPDATE sessions SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL AND id<>? AND ${validSessionSql()}`).bind(now,id,user,s.sessionId,s.sessionId,user,now),
    env.DB.prepare("INSERT INTO auth_events(id,user_id,event,created_at,expires_at) SELECT ?,?,'device_revoked',?,? WHERE changes()=1").bind(crypto.randomUUID(),user,now,now+history)
   ])
   if(!res[0].meta.changes)break
   return {removed:true}
  }
  items.push({...row,ref,current:id===s.sessionId})
 }
 if(remove!==undefined)throw new AuthError(404,'DEVICE_NOT_FOUND','设备已退出或不可操作')
 return {items}
}

