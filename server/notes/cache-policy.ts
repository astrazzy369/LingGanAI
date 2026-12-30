import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import type {NotePolicy,NoteReport} from '../../shared/note-cache'

export async function notePolicy(env:Env):Promise<NotePolicy>{
 const row=await env.DB.prepare('SELECT standard_daily AS standardDaily,standard,hd,shared,ttl_hours AS ttlHours,shared_price AS sharedPrice,cooldown,version FROM note_parse_policy WHERE id=1').first<NotePolicy>()
 if(!row)throw new AuthError(503,'NOTE_POLICY','解析规则暂不可用')
 return {...row,standard:!!row.standard,hd:!!row.hd,shared:!!row.shared}
}
export const day=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
export function countNote(env:Env,event:string,n=1,operation?:string){
 const guard=operation?" WHERE EXISTS(SELECT 1 FROM note_hd_receipts WHERE operation=? AND state='ready')":''
 return env.DB.prepare(`INSERT INTO note_parse_metrics(day,event,n) SELECT ?,?,?${guard}
 ON CONFLICT(day,event) DO UPDATE SET n=n+excluded.n`).bind(day(),event,n,...(operation?[operation]:[]))
}
export async function noteReport(env:Env):Promise<NoteReport>{
 const policy=await notePolicy(env),now=Date.now()
 const [metrics,stock]=await env.DB.batch([
  env.DB.prepare('SELECT event,n FROM note_parse_metrics WHERE day=? ORDER BY n DESC').bind(day()),
  env.DB.prepare('SELECT (SELECT count(*) FROM note_hd_pool WHERE snapshot IS NOT NULL AND expires_at>?) stock,(SELECT count(*) FROM note_standard_cache WHERE expires_at>?) web').bind(now,now)
 ])
 const inventory=stock.results[0] as {stock:number;web:number}
 const rows=metrics.results as {event:string;n:number}[]
 const m=Object.fromEntries(rows.map(r=>[r.event,r.n]))
 const failures=rows.filter(r=>r.event.includes('/'))
 const sum=(prefix:string)=>failures.filter(r=>r.event.startsWith(prefix+'/')).reduce((a,b)=>a+b.n,0)
 return {policy,failures,totals:{fresh:m.fresh??0,supplier:m.supplier??0,shared:m.shared??0,points:m.points??0,personal:m.personal??0,
  standard:m.standard??0,freeHits:m.freeHits??0,freeFailed:sum('standard'),hdFailed:sum('hd'),
  stock:inventory.stock,web:inventory.web}}
}
export async function saveNotePolicy(env:Env,s:ActiveSession,b:Record<string,unknown>){
 const integer=(x:unknown,min:number,max:number)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min&&x<=max
 if((b.standardDaily!==undefined&&!integer(b.standardDaily,1,10000))||![b.standard,b.hd,b.shared].every(x=>typeof x==='boolean')||!integer(b.ttlHours,1,2160)||!integer(b.cooldown,30,3600)
   ||!(b.sharedPrice===null||integer(b.sharedPrice,0,1000000))||!integer(b.version,1,Number.MAX_SAFE_INTEGER))
  throw new AuthError(400,'NOTE_POLICY','请核对解析开关、缓存期限、积分和冷却时间')
 const now=Date.now()
 const [saved]=await env.DB.batch([
  env.DB.prepare(`UPDATE note_parse_policy SET standard_daily=COALESCE(?,standard_daily),standard=?,hd=?,shared=?,ttl_hours=?,shared_price=?,cooldown=?,version=version+1
   WHERE id=1 AND version=? AND ${validSessionSql(true)}`)
   .bind(b.standardDaily??null,+!!b.standard,+!!b.hd,+!!b.shared,b.ttlHours,b.sharedPrice,b.cooldown,b.version,s.sessionId,s.user.id,now),
  env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
   SELECT ?,?,'note_cache_changed','note-cache',json_object('standardDaily',standard_daily,'standard',standard,'hd',hd,'shared',shared,'ttlHours',ttl_hours,
    'sharedPrice',shared_price,'cooldown',cooldown,'version',version),?,? FROM note_parse_policy WHERE changes()=1`)
   .bind(crypto.randomUUID(),s.user.id,now,now+180*86400000)
 ])
 if(!saved.meta.changes)throw new AuthError(409,'COST_CONFLICT','解析规则已变化，请重新读取')
 return noteReport(env)
}
