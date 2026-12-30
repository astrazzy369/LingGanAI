import {scope} from './analytics-queries'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'

const day=86400000,zone=8*3600000
const dateOf=(ms:number)=>new Date(ms+zone).toISOString().slice(0,10)
const invalid=():never=>{throw new AuthError(400,'INVALID_REPORT','请选择截至今天的连续 1 至 31 天，检查账号和筛选条件')}
function midnight(d:string){
 const ms=Date.parse(d+'T00:00:00+08:00')
 if(!Number.isFinite(ms)||dateOf(ms)!==d)return invalid()
 return ms
}

// Group by the original operation, never by downstream model calls, attempts or polls.
const population=(tests:string,tier:string)=>`people AS (
 SELECT u.id,u.email,u.role,u.status,u.created_at registered,u.last_login_at lastLogin,p.uid,p.nickname
 FROM member_access u LEFT JOIN member_profiles p ON p.user_id=u.id
 WHERE ${scope(tests)} ${tier?"AND u.membership_tier='"+tier+"'":''} AND (?1='' OR u.role=?1) AND (?2='' OR CAST(p.uid AS TEXT)=?2 OR (NOT(length(?2)=12 AND ?2 NOT GLOB '*[^0-9]*') AND (u.id=?2 OR instr(lower(u.email),lower(?2)) OR instr(lower(p.nickname),lower(?2)))))
)`
const activity=`activity AS (
 SELECT j.user_id AS who,j.created_at AS at_ms,
 CASE WHEN j.kind='copywriting' AND t.kind='topics' THEN 'topics' ELSE j.kind END AS feature, j.state
 FROM studio_jobs j LEFT JOIN tasks t ON t.id=j.task_id AND t.user_id=j.user_id
 WHERE j.created_at>=?3 AND j.created_at<?4
 UNION ALL SELECT user_id,created_at,'template',CASE status WHEN 'ready' THEN 'done' WHEN 'failed' THEN 'failed' ELSE 'running' END
 FROM inspiration_template_uses WHERE created_at>=?3 AND created_at<?4
 UNION ALL SELECT user_id,created_at,'product','done' FROM products WHERE created_at>=?3 AND created_at<?4
), events AS (SELECT a.*,date(at_ms/1000,'unixepoch','+8 hours') AS day FROM activity a JOIN people ON people.id=a.who)`
const devices=`devices AS (
 SELECT d.user_id,max(d.last_seen) AS seen,
 max(CASE WHEN d.last_seen>=?5-600000 AND s.expires_at>?5 AND s.revoked_at IS NULL
 AND s.auth_version=u.auth_version AND u.status='active' AND u.email_verified_at IS NOT NULL
 AND ((u.role!='admin' AND u.mfa_secret_ciphertext IS NULL) OR (s.mfa_verified=1 AND u.mfa_secret_ciphertext IS NOT NULL))
 THEN 1 ELSE 0 END) AS online
 FROM login_devices d JOIN users u ON u.id=d.user_id
 LEFT JOIN sessions s ON s.id=d.session_id AND s.user_id=d.user_id
 WHERE d.expires_at>?5 GROUP BY d.user_id
)`
const logins=`logins AS (
 SELECT a.user_id,date(a.created_at/1000,'unixepoch','+8 hours') AS day
 FROM auth_events a JOIN people p ON p.id=a.user_id
 WHERE a.event='login' AND a.created_at>=?3 AND a.created_at<?4
)`
const counts=`COUNT(*) uses, COUNT(DISTINCT who) users,
 COUNT(*) FILTER(WHERE state='done') done, COUNT(*) FILTER(WHERE state='failed') failed,
 COUNT(*) FILTER(WHERE state IN ('cancelled','stopped')) stopped,
 COUNT(*) FILTER(WHERE state NOT IN ('done','failed','cancelled','stopped')) pending`

export function reportWindow(params:URLSearchParams,now:number){
 const from=params.get('from')??dateOf(now-6*day),to=params.get('to')??dateOf(now)
 const start=midnight(from),end=midnight(to)+day
 if(start>=end||end-start>31*day||end>midnight(dateOf(now))+day)return invalid()
 return {from,to,start,end}
}
export function reportFilters(p:URLSearchParams){
 const tests=p.get('tests')??'exclude',tier=p.get('tier')??''
 if(!['exclude','only','all'].includes(tests)||!['','basic','plus','standard','premium'].includes(tier))return invalid()
 return {tests,tier}
}
export async function usageReports(env:Env,url:URL,now:number){
 const params=url.searchParams
 const {from,to,start,end}=reportWindow(params,now),{tests,tier}=reportFilters(params)
 const people=population(tests,tier)
 const role=params.get('role')??'',q=params.get('q')?.trim()??'',offset=Number(params.get('offset')??0)
 const online=params.get('online')??''
 if(!['','user','admin'].includes(role)||!['','1','0'].includes(online)||q.length>200||!Number.isSafeInteger(offset)||offset<0||offset>1e7)return invalid()
 const args=[role,q,start,end]
 const prepare=(sql:string,...rest:(string|number)[])=>env.DB.prepare(sql).bind(...args,...rest)
 const only=params.get('members')==='1',limit=only?500:25
 const list=prepare(`WITH ${people},${activity},${devices},${logins},
   usage AS (SELECT who,count(*) uses,count(DISTINCT day) activeDays,max(at_ms) lastUse FROM events GROUP BY who),
   visits AS (SELECT user_id,count(*) logins FROM logins GROUP BY user_id)
   SELECT p.uid,p.nickname,p.email,p.role,p.status,p.registered,p.lastLogin,d.seen,coalesce(d.online,0) online,
     coalesce(u.uses,0) uses,coalesce(u.activeDays,0) activeDays,u.lastUse,coalesce(v.logins,0) logins
   FROM people p LEFT JOIN devices d ON d.user_id=p.id LEFT JOIN usage u ON u.who=p.id LEFT JOIN visits v ON v.user_id=p.id
   WHERE ?6='' OR coalesce(d.online,0)=CAST(?6 AS INTEGER)
   ORDER BY online DESC,coalesce(d.seen,p.lastLogin,p.registered) DESC,p.id LIMIT ${limit+1} OFFSET ?7`,now,online,offset)
 if(only){
  const items=await list.all()
  return {members:items.results.slice(0,limit),more:items.results.length>limit}
 }
 const [overview,daily,features,members]=await env.DB.batch([
  prepare(`WITH ${people},${activity},${devices},${logins}
   SELECT count(*) accounts, count(*) FILTER(WHERE registered>=?3 AND registered<?4) registrations,
    coalesce(sum(online),0) AS online, (SELECT count(DISTINCT user_id) FROM logins) AS loginUsers,
    (SELECT count(DISTINCT who) FROM events) AS users,(SELECT count(*) FROM events) AS uses,
    (SELECT count(DISTINCT who) FROM events JOIN people ON people.id=who WHERE registered>=?3 AND registered<?4) activated
   FROM people LEFT JOIN devices ON devices.user_id=people.id`,now),
  prepare(`WITH RECURSIVE ${people},${activity},${logins},
   days(ms) AS (SELECT ?3 UNION ALL SELECT ms+86400000 FROM days WHERE ms+86400000<?4),
   calendar AS (SELECT date(ms/1000,'unixepoch','+8 hours') day FROM days),
   joins AS (SELECT date(registered/1000,'unixepoch','+8 hours') day,count(*) registrations FROM people WHERE registered>=?3 AND registered<?4 GROUP BY day),
   visits AS (SELECT day,count(*) logins,count(DISTINCT user_id) loginUsers FROM logins GROUP BY day),
   totals AS (SELECT day,${counts} FROM events GROUP BY day)
   SELECT * FROM calendar LEFT JOIN joins USING(day) LEFT JOIN visits USING(day) LEFT JOIN totals USING(day) ORDER BY day DESC`),
  prepare(`WITH ${people},${activity} SELECT day,feature,${counts} FROM events GROUP BY day,feature ORDER BY day DESC,uses DESC,feature`),
  list
 ])
 return {from,to,now,summary:overview.results[0],daily:daily.results,features:features.results,members:members.results.slice(0,25),more:members.results.length>25}
}
