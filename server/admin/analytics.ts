import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {readJson} from '../http/body'
import {analysisNames,type Analysis,type Row} from '../../shared/analytics'
import {moduleNames} from '../../shared/billing-modules'
import {population,definition,summary} from './analytics-queries'
import {reportWindow,reportFilters} from './usage-reports'

// Advance the cursor atomically with the rollup. Concurrent readers recheck the
// cursor inside the same D1 transaction. No write on a clean read.
async function rollup(db:Env['DB']){
 const row=await db.prepare('SELECT seq,(SELECT max(seq) FROM studio_jobs) hi FROM analytics_cursor WHERE id=1').first<{seq:number;hi:number|null}>()
 if(!row?.hi||row.hi<=row.seq)return
 await db.batch([
 db.prepare(`INSERT INTO analytics_activity(day,user_id,uses)
 SELECT (created_at+28800000)/86400000,user_id,count(*) FROM studio_jobs
 WHERE seq>(SELECT seq FROM analytics_cursor WHERE id=1) AND seq<=? GROUP BY 1,2
 ON CONFLICT(day,user_id) DO UPDATE SET uses=analytics_activity.uses+excluded.uses`).bind(row.hi),
 db.prepare('UPDATE analytics_cursor SET seq=max(seq,?) WHERE id=1').bind(row.hi)])
}
const invalid=()=>new AuthError(400,'INVALID_ANALYTICS','请检查报表名称、12 位 UID 和筛选条件')
export async function analytics(env:Env,url:URL,now:number){
 const p=url.searchParams,report=(p.get('report')??'overview') as Analysis
 const {start,end}=reportWindow(p,now),{tests,tier}=reportFilters(p)
 const uid=p.get('uid')?.trim()??'',role=p.get('role')??'',offset=Number(p.get('offset')||0)
 if(!analysisNames.includes(report)||uid&&!/^\d{12}$/.test(uid)||!['','user','admin'].includes(role)||!Number.isSafeInteger(offset)||offset<0||offset>1e7)throw invalid()
 const limit=p.get('export')==='1'?1000:report==='heat'?168:100
 const page=' LIMIT '+(limit+1)+' OFFSET '+offset
 const {columns,sql}=definition(report,tests,page),base=population(tests)
 const include=p.get('export')!=='1'&&!offset&&report!=='accounts'&&p.get('detail')!=='1'
 if(include||['retention','overview'].includes(report))await rollup(env.DB)
 const prep=(stmt:string,lo=start,hi=end)=>env.DB.prepare(base+stmt).bind(lo,hi,uid,role,tier,now)
 const [items,current,previous]=await env.DB.batch<Row>([prep(sql+page),...(include?[prep(summary),prep(summary,start-(end-start),start)]:[])])
 const rows=items.results.slice(0,limit)
 if(report==='cost')for(const r of rows){
  if(typeof r.module==='string'&&Object.hasOwn(moduleNames,r.module))r.module=moduleNames[r.module as keyof typeof moduleNames]
  if(r.provider&&r.provider!=='openai')r.provider='已停用渠道'
 }
 return {report,columns,rows,more:items.results.length>limit,time:now,summary:current?.results[0]??{},previous:previous?.results[0]??{}}
}
export async function flagAccount(env:Env,request:Request,admin:string,sid:string,now:number){
 const {uid,test,version}=await readJson(request,1024)
 if(typeof uid!=='string'||!/^\d{12}$/.test(uid)||typeof test!=='boolean'||typeof version!=='number'||!Number.isSafeInteger(version)||version<0)throw invalid()
 const [result]=await env.DB.batch([
 env.DB.prepare(`INSERT INTO analytics_flags(user_id,test,version,changed,actor)
 SELECT p.user_id,?,1,?,? FROM member_profiles p WHERE p.uid=? AND ${validSessionSql(true)}
 AND coalesce((SELECT version FROM analytics_flags WHERE user_id=p.user_id),0)=?
 ON CONFLICT(user_id) DO UPDATE SET test=excluded.test,version=analytics_flags.version+1,changed=excluded.changed,actor=excluded.actor`)
 .bind(Number(test),now,admin,uid,sid,admin,now,version),
 env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
 SELECT ?,?,'analytics_test_flag',user_id,?,?,? FROM member_profiles WHERE uid=? AND changes()=1`)
 .bind(crypto.randomUUID(),admin,JSON.stringify({uid,test,version:version+1}),now,now+90*86400000,uid)])
 if(result.meta.changes!==1)throw new AuthError(409,'VERSION_CONFLICT','账号标记已变化或账号不存在，请刷新后重试')
 return {version:version+1}
}
