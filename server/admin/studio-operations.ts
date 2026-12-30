import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys,string,version} from '../business/schema'
import {actualCost,estimatedCost} from '../points/recorded-cost'
import {scope} from './analytics-queries'

const bad=()=>new AuthError(400,'SUPPORT_INVALID','请核对反馈编号和内容')
const select='id,category,message,status,reply,updated'
export async function studioOperations(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),admin=url.pathname==='/api/v1/admin/studio-operations',q=url.searchParams
 const auth=createAuth(request,env),session=await requireSession(request,auth,admin),user=session.user.id,db=env.DB
 const done=(data:unknown)=>json(requestId,200,data),now=Date.now()
 if(request.method==='GET'){
  if(!admin){
   const job=string(q.get('job'),80,true)
   return done({item:await db.prepare('SELECT '+select+' FROM studio_support WHERE user_id=? AND job_id=?').bind(user,job).first()})
  }
  const status=q.get('status')||'',filter=q.get('q')?.trim()||'',offset=Number(q.get('offset')||0)
  if(!['','open','active','closed'].includes(status)||filter.length>80||!Number.isSafeInteger(offset)||offset<0||offset>20000)throw bad()
  if(q.get('view')==='plans'){
   if(filter&&!/^\d{12}$/.test(filter))throw new AuthError(400,'INVALID_UID','请输入 12 位 UID')
   // Indexed keyset, then aggregate only the selected rows. No prompts or asset IDs.
   const tests=q.get('tests')==='only'?'only':'exclude'
   const before=Number(q.get('before')||now+1),afterId=q.get('afterId')||''
   if(!Number.isSafeInteger(before)||before<=0||afterId.length>40)throw bad()
   const rows=await db.prepare(`WITH page AS MATERIALIZED (
    SELECT c.id,c.created,c.user_id,c.period,c.budget,m.uid
    FROM content_plans c JOIN users u ON u.id=c.user_id LEFT JOIN member_profiles m ON m.user_id=c.user_id
    WHERE c.created<=? AND (c.created<? OR c.id>?) AND u.role='user' AND ${scope(tests)}
    ${filter?'AND c.user_id=(SELECT user_id FROM member_profiles WHERE uid=?)':''} ORDER BY c.created DESC,c.id LIMIT 21
   ), totals AS (
    SELECT page.id,count(*) articles,count(e.batch_id) submitted,sum(e.copy_cap+e.image_cap*json_array_length(e.shots)) allocated
    FROM page JOIN content_plan_entries e ON e.plan_id=page.id AND e.user_id=page.user_id GROUP BY page.id
   ), ordered AS (
    SELECT page.id,p.id run,h.state,h.amount,h.paid,CASE WHEN coalesce(p.charge_basis,'receipt')!='tokens' THEN ${actualCost} END actual,
    ${estimatedCost} estimate,p.status FROM page JOIN content_plan_entries e ON e.plan_id=page.id AND e.user_id=page.user_id
    JOIN image_batch_items i ON i.batch_id=e.batch_id AND i.user_id=page.user_id
    JOIN provider_runs p ON p.creation_item_id=i.id AND p.user_id=page.user_id
    LEFT JOIN model_holds h ON h.run_id=p.id AND h.user_id=p.user_id LEFT JOIN model_receipts r ON r.run_id=p.id AND r.user_id=p.user_id
   ), costs AS (
    SELECT id,count(*) calls,sum(paid) paid,sum(CASE WHEN state='held' THEN amount ELSE 0 END) held,
    sum(actual) actual,sum(estimate) estimated,sum(actual IS NULL AND status='succeeded') unverified FROM ordered GROUP BY id
   )
   SELECT page.id,page.created,page.uid,page.period,page.budget,t.articles,t.submitted,t.allocated,c.calls,c.paid,c.held,c.actual,c.estimated,c.unverified
   FROM page JOIN totals t ON t.id=page.id LEFT JOIN costs c ON c.id=page.id ORDER BY page.created DESC,page.id`)
    .bind(before,before,afterId,...filter?[filter]:[]).all()
   await assertCurrentSession(auth,session,true)
   return done({items:rows.results.slice(0,20),more:rows.results.length>20})
  }
  // Limit the page before resolving receipts. A task may contain other, unrelated orders.
  const clause=[status?'s.status=?':'',filter?/^\d{12}$/.test(filter)?'s.user_id=(SELECT user_id FROM member_profiles WHERE uid=?)':'s.id=?':''].filter(Boolean).join(' AND ')
  const [tickets,plans]=await db.batch<Record<string,unknown>>([
   db.prepare(`WITH page AS MATERIALIZED (
    SELECT s.* FROM studio_support s ${clause?'WHERE '+clause:''} ORDER BY s.updated DESC,s.id LIMIT 26 OFFSET ?
   ), runs AS (
    SELECT page.id,p.id run FROM page JOIN studio_jobs j ON j.id=page.job_id AND j.user_id=page.user_id
    JOIN image_batch_items i ON i.batch_id=j.result_id AND i.user_id=j.user_id JOIN provider_runs p ON p.creation_item_id=i.id AND p.user_id=j.user_id
    UNION SELECT page.id,p.id FROM page JOIN studio_jobs j ON j.id=page.job_id AND j.user_id=page.user_id
     JOIN provider_runs p ON p.id=j.result_id AND p.user_id=page.user_id
   ), cost AS (
    SELECT r.id,sum(h.paid) paid,sum(CASE WHEN h.state='held' THEN h.amount ELSE 0 END) held,
    sum(h.amount-CASE WHEN h.state='held' THEN h.amount ELSE h.paid END) returned FROM runs r JOIN model_holds h ON h.run_id=r.run GROUP BY r.id
   )
   SELECT page.id,page.category,page.message,page.status,page.reply,page.updated,page.job_id jobId,j.kind,j.state,
   m.uid,c.paid,c.held,c.returned,e.plan_id planId FROM page LEFT JOIN member_profiles m ON m.user_id=page.user_id
   LEFT JOIN studio_jobs j ON j.id=page.job_id AND j.user_id=page.user_id LEFT JOIN cost c ON c.id=page.id
   LEFT JOIN content_plan_entries e ON e.batch_id=j.result_id AND e.user_id=page.user_id ORDER BY page.updated DESC,page.id`)
    .bind(...[status,filter].filter(Boolean),offset),
   db.prepare(`SELECT count(DISTINCT p.id) plans,count(e.id) articles,count(e.batch_id) submitted,
     coalesce(sum(e.confirmed),0) extended,count(DISTINCT p.user_id) people
     FROM content_plans p JOIN users u ON u.id=p.user_id JOIN content_plan_entries e ON e.plan_id=p.id
     WHERE p.created>=? AND u.role='user' AND ${scope('exclude')}`).bind(now-30*86400000)
  ])
  await assertCurrentSession(auth,session,true)
  return done({items:tickets.results.slice(0,25),more:tickets.results.length>25,metrics:plans.results[0]})
 }
 if(request.method!=='POST')throw bad()
 validateOrigin(request,env)
 const body=await readJson(request,5000)
 if(!admin){
  keys(body,['category','message','job'])
  const job=string(body.job,80,true),category=string(body.category,12,true),message=string(body.message,400,true)
  if(!['扣分疑问','生成失败','下载异常','作品质量','其他'].includes(category))throw bad()
  const id='LG-'+crypto.randomUUID().replace(/-/g,'').slice(0,18).toUpperCase()
  await db.prepare('INSERT OR IGNORE INTO studio_support(id,user_id,job_id,category,message,created,updated) SELECT ?,?,?,?,?,?,? WHERE '+validSessionSql()+
   ' AND EXISTS(SELECT 1 FROM studio_jobs WHERE id=? AND user_id=?) AND (SELECT count(*) FROM studio_support WHERE user_id=? AND updated>=?)<30')
   .bind(id,user,job,category,message,now,now,session.sessionId,user,now,job,user,user,now-86400000).run()
  const item=await db.prepare('SELECT '+select+' FROM studio_support WHERE user_id=? AND job_id=?').bind(user,job).first()
  if(!item)throw new AuthError(409,'SUPPORT_UNAVAILABLE','未找到本人任务或今日反馈已达上限')
  return done({item})
 }
 keys(body,['id','updated','status','reply'])
 const id=string(body.id,32,true),reply=string(body.reply,500,true),status=string(body.status,10,true),stamp=version(body.updated)
 if(!['active','closed'].includes(status))throw bad()
 await assertCurrentSession(auth,session,true)
 const saved=await db.prepare("UPDATE studio_support SET reply=?,status=?,updated=max(updated+1,?) WHERE id=? AND updated=? AND "+validSessionSql(true))
  .bind(reply,status,now,id,stamp,session.sessionId,user,now).run()
 if(!saved.meta.changes)throw new AuthError(409,'SUPPORT_CHANGED','反馈已变更，请刷新后再处理')
 return done({ok:true})
}
