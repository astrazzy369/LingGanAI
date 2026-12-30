import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {validSessionSql} from '../auth/repository'
import {notePolicy} from './cache-policy'
import type {NotePolicy} from '../../shared/note-cache'
import {expirePool,mapLink} from './note-cache'
import {runtime} from '../providers/runtime'
import {AuthError} from '../auth/errors'
import {safetyReservation} from '../points/daily-safety'

export type Receipt={
 transfer_due?:number|null;transfer_done?:number;transfer_total?:number;transfer_lease?:number;transfer_attempts?:number;transfer_trace?:string|null;shared_hit?:number;user_id:string;note_id:string;operation:string;post_id:string;amount:number
 state:'requesting'|'saving'|'ready'|'retry_files'|'blocked'
 created_at:number;updated_at:number;payload:string|null;error_code:string|null
}
export function receipt(env:Env,user:string,id:string){
 return env.DB.prepare('SELECT * FROM note_hd_receipts WHERE user_id=? AND note_id=?').bind(user,id).first<Receipt>()
}
const cooldownMs=120000
export function retryDelay(row:Receipt,now=Date.now(),cooldown=cooldownMs){
 return Math.max(0,Math.ceil((row.updated_at+cooldown-now)/1000))
}
export function locked(seconds:number,message='上次高清解析未完成，可稍后重试或使用标准解析。',status=409,code='HD_BLOCKED'){
 return new AuthError(status,code,message,seconds)
}
export async function claim(env:Env,s:Pick<ActiveSession,'user'|'sessionId'>,id:string,expected:number,previous?:Receipt,alias?:string,options?:{policy:NotePolicy;pool?:string}){
 const db=env.DB,user=s.user.id,now=Date.now(),token=crypto.randomUUID()
 const amount=0
 const policy=options?.policy??await notePolicy(env)
 if(!policy.hd)throw new AuthError(409,'HD_PAUSED','高清原图解析已暂停')
 const cooldown=policy.cooldown*1000
 const shared=!!options?.pool||!!(previous?.state==='retry_files'&&previous.shared_hit)
 const resume=previous?.state==='retry_files'
 const retry=previous?.state==='blocked'
 const condition=resume?"state='retry_files' AND payload IS NOT NULL AND transfer_lease<=unixepoch()*1000":"state='blocked' AND payload IS NULL AND updated_at<=?"
 const guard={sql:`${validSessionSql()}
  AND ${previous?`EXISTS(SELECT 1 FROM note_hd_receipts WHERE user_id=? AND note_id=? AND operation=? AND ${condition})`:"NOT EXISTS(SELECT 1 FROM note_hd_receipts WHERE user_id=? AND note_id=?)"}`,
  args:[s.sessionId,user,now,user,id,...(previous?[previous.operation]:[]),...(retry?[now-cooldown]:[])]}
 guard.sql+=' AND EXISTS(SELECT 1 FROM note_parse_policy WHERE version=? AND hd=1)'
 guard.args.push(policy.version)
 if(!id.startsWith('short:')){
  guard.sql+=' AND NOT EXISTS(SELECT 1 FROM note_hd_aliases WHERE user_id=? AND link_hash=?)'
  guard.args.push(user,'canonical:'+id)
 }
 // Recheck both the public pool and competing imports inside the claim transaction.
 // The winner creates the private receipt before a different account can reserve a supplier call.
 if(policy.shared&&!resume){
  if(options?.pool){
   guard.sql+=' AND EXISTS(SELECT 1 FROM note_hd_pool WHERE token=? AND note_id=? AND snapshot IS NOT NULL AND expires_at>?)'
   guard.args.push(options.pool,id,now)
  }else{
   guard.sql+=` AND NOT EXISTS(SELECT 1 FROM note_hd_pool WHERE note_id=? AND snapshot IS NOT NULL AND expires_at>?)
    AND NOT EXISTS(SELECT 1 FROM note_hd_receipts WHERE note_id=? AND state IN ('requesting','saving','retry_files'))`
   guard.args.push(id,now,id)
  }
  if(alias){
   guard.sql+=' AND NOT EXISTS(SELECT 1 FROM note_link_map WHERE hash=? AND note_id<>? AND expires_at>?)'
   guard.args.push(alias,id,now)
  }
 }
 // Bind a short URL in the same transaction as the claim. Concurrent lookups
 // can disagree on the canonical ID if one of their public reads timed out.
 if(alias){
  guard.sql+=' AND NOT EXISTS(SELECT 1 FROM note_hd_aliases WHERE user_id=? AND link_hash=? AND note_id<>?)'
  guard.args.push(user,alias,id)
 }
 const reserve=!resume
 const gate=reserve?'EXISTS(SELECT 1 FROM daily_safety_usage WHERE operation=?)':guard.sql
 const args=reserve?[token]:guard.args
 // Keep short-link aliases but use a fresh operation and asset namespace on a new supplier attempt.
 const update=retry?
   db.prepare(`UPDATE note_hd_receipts SET operation=?,post_id=?,amount=?,transfer_total=0,transfer_done=0,transfer_trace=NULL,transfer_due=NULL,transfer_attempts=0,transfer_lease=0,state='requesting',created_at=?,updated_at=?,error_code=NULL
    WHERE user_id=? AND note_id=? AND operation=? AND ${condition} AND ${gate}`)
    .bind(token,crypto.randomUUID(),amount,now,now,user,id,previous.operation,now-cooldown,...args):
   previous?
   db.prepare(`UPDATE note_hd_receipts SET operation=?,amount=?,state='saving',transfer_due=NULL,transfer_lease=0,updated_at=?,error_code=NULL
    WHERE user_id=? AND note_id=? AND state='retry_files' AND operation=? AND ${gate}`)
    .bind(token,amount,now,user,id,previous.operation,...args):
   db.prepare(`INSERT INTO note_hd_receipts(user_id,note_id,post_id,operation,state,amount,created_at,updated_at)
    SELECT ?,?,?,?,'requesting',?,?,? WHERE ${gate}`).bind(user,id,crypto.randomUUID(),token,amount,now,now,...args)
 // A single transaction wins the note and the applicable daily limits.
 await db.batch([
  ...(reserve?[safetyReservation(env,user,token,shared?{note_hd:1}:{note_hd:1,redfox_calls:1},now,guard)]:[]),
  update,
  db.prepare('UPDATE note_hd_receipts SET shared_hit=? WHERE user_id=? AND operation=?').bind(Number(shared),user,token),
  ...(policy.shared&&alias?[mapLink(env,alias,id,now+policy.ttlHours*3600000,token)]:[]),
  ...(options?.pool?[db.prepare(`UPDATE note_hd_pool SET expires_at=MAX(expires_at,?) WHERE token=?
    AND EXISTS(SELECT 1 FROM note_hd_receipts WHERE user_id=? AND operation=?)`).bind(now+120000,options.pool,user,token)]:[]),
  ...(alias?[db.prepare(`INSERT OR IGNORE INTO note_hd_aliases(user_id,link_hash,note_id)
    SELECT user_id,?,note_id FROM note_hd_receipts WHERE user_id=? AND operation=?`).bind(alias,user,token)]:[]),
 ])
 const row=await receipt(env,user,id)
 if(row?.operation===token)return row
 if(alias&&await db.prepare('SELECT 1 FROM note_hd_aliases WHERE user_id=? AND link_hash=? AND note_id<>?').bind(user,alias,id).first())
  throw locked(1,'同一链接正在解析，请稍后查看。',409,'HD_PENDING')
 if(policy.shared&&!resume&&!options?.pool&&await db.prepare(`SELECT 1 FROM note_hd_pool WHERE note_id=? AND expires_at>? AND snapshot IS NOT NULL
  UNION ALL SELECT 1 FROM note_hd_receipts WHERE note_id=? AND state IN ('requesting','saving','retry_files') LIMIT 1`).bind(id,now,id).first())
  throw locked(2,'该笔记正在转存，请稍后查看。',409,'HD_PENDING')
 if(row?.state==='blocked'&&retryDelay(row,now,cooldown))throw locked(retryDelay(row,now,cooldown))
 if(row&&row.operation!==previous?.operation){
  if(row.state==='requesting'||row.state==='saving')throw locked(Math.max(1,retryDelay(row)),'高清解析正在进行，请稍后查看。',409,'HD_PENDING')
  throw new AuthError(409,'HD_PENDING','解析状态已更新，请再次查看结果。')
 }
 throw new AuthError(429,'DAILY_SAFETY_LIMIT','高清解析未获额度，请检查每日上限或登录状态')
}

export async function refund(env:Env,row:Receipt,code:string){
 const {operation,user_id:user}=row,now=Date.now()
 // A recovery scan may race a response, a newly saved file or final publication.
 const guard=code==='INTERRUPTED'?' AND state=? AND updated_at=?':''
 const observed=guard?[row.state,row.updated_at]:[]
 await env.DB.prepare(`UPDATE note_hd_receipts SET state=CASE WHEN payload IS NULL THEN 'blocked' ELSE 'retry_files' END,
   transfer_due=CASE WHEN payload IS NOT NULL AND transfer_attempts<3 THEN ? ELSE NULL END,updated_at=?,error_code=? WHERE operation=? AND user_id=? AND state IN ('requesting','saving')${guard}`)
   .bind(now+30000,code==='INTERRUPTED'?row.updated_at:now,code,operation,user,...observed).run()
}
export async function hdTimeouts(env:Env){
 const {times}=await runtime(env)
 // A live request may have a longer configured timeout. Recovery never starts another cooldown.
 return {requesting:Math.max(cooldownMs,times.noteHd*1000),saving:Math.max(cooldownMs,times.noteImage*1000)}
}
export async function recoverHd(env:Env){
 const timeout=await hdTimeouts(env),now=Date.now()
 const rows=await env.DB.prepare(`SELECT * FROM note_hd_receipts WHERE (state='requesting' AND updated_at<=?)
   OR (state='saving' AND updated_at<=?) ORDER BY updated_at LIMIT 20`).bind(now-timeout.requesting,now-timeout.saving).all<Receipt>()
 for(const r of rows.results)await refund(env,r,'INTERRUPTED')
 await env.DB.prepare("UPDATE note_hd_receipts SET state='blocked',payload=NULL,transfer_due=NULL,error_code='FILE_EXPIRED' WHERE state='retry_files' AND transfer_lease<=unixepoch()*1000 AND created_at<?").bind(Date.now()-7*86400000).run()
 const due=await env.DB.prepare("SELECT post_id FROM note_hd_receipts WHERE state='retry_files' AND transfer_due IS NOT NULL AND transfer_attempts<3 AND transfer_due<=? AND transfer_lease<=? ORDER BY transfer_due LIMIT 1").bind(now,now).first<string>('post_id')
 if(due)await (await import('./hd')).prefetchHd(env,due)
 await expirePool(env)
}
