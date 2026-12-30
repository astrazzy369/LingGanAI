import {actualCost,estimatedCost} from '../points/recorded-cost'
import {categories,legacyCategories} from '../../src/shared/product-creation'
import type {Analysis} from '../../shared/analytics'

// A manual override has priority over the reserved fixture domain.
const classified=`coalesce((select test from analytics_flags f where f.user_id=u.id),
 case when lower(substr(u.email,instr(u.email,'@')+1))='example.test' then 1 else 0 end)`
export const scope=(tests:string)=>tests==='all'?'1':classified+'='+(tests==='only'?1:0)
const day=(c:string)=>`CAST((${c}+28800000)/86400000 AS INTEGER)`
const date=(c:string)=>`date(${c}*86400,'unixepoch')`
const stamp=(c:string)=>`datetime(${c}/1000,'unixepoch','+8 hours')`
const within=(c:string)=>`${c}>=?1 AND ${c}<?2`
export function population(tests:string){
 return `WITH RECURSIVE people AS (
 SELECT u.id,cast(mp.uid as text) uid,u.created_at registered,u.last_login_at lastLogin,u.role,u.status,
 u.membership_tier tier,mp.nickname,u.email,u.email_verified_at verified,u.membership_expires_at expiry
 FROM member_access u LEFT JOIN member_profiles mp ON mp.user_id=u.id
 WHERE ?6>0 AND (?3='' OR mp.uid=?3) AND (?4='' OR u.role=?4) AND (?5='' OR u.membership_tier=?5) AND ${scope(tests)}
 ), days(n) AS (SELECT ${day('?1')} UNION ALL SELECT n+1 FROM days WHERE n+1<${day('?2')})`
}
const activity=`active AS (SELECT a.* FROM analytics_activity a
 WHERE a.user_id IN (SELECT id FROM people) AND a.day>=${day('?1')} AND a.day<${day('?2')})`
export const summary=`,${activity}
 SELECT (SELECT count(*) FROM people WHERE ${within('registered')}) signup,
 count(distinct user_id) active,coalesce(sum(uses),0) tasks FROM active`
type Definition={columns:Record<string,string>;sql:string}
const overview:Definition={
 columns:{day:'日期',registered:'新增用户',logins:'登录人数',active:'活跃人数',tasks:'任务数'},
 sql:`,${activity},
 daily AS (SELECT day n,count(*) active,sum(uses) tasks FROM active GROUP BY day),
 joins AS (SELECT ${day('registered')} n,count(*) num FROM people WHERE ${within('registered')} GROUP BY 1),
 visits AS (SELECT ${day('a.created_at')} n,count(distinct user_id) num FROM auth_events a JOIN people u ON u.id=a.user_id WHERE event='login' AND ${within('a.created_at')} GROUP BY 1)
 SELECT ${date('days.n')} day,coalesce(j.num,0) registered,coalesce(v.num,0) logins,coalesce(d.active,0) active,coalesce(d.tasks,0) tasks
 FROM days LEFT JOIN daily d USING(n) LEFT JOIN joins j USING(n) LEFT JOIN visits v USING(n)
 ORDER BY days.n DESC`}
const intervals=[1,3,7,30]
const retention:Definition={
 columns:{day:'日期',cohort:'新增',dau:'DAU',wau:'WAU',mau:'MAU',inactive:'近 30 天未使用',d1:'次日 %',d3:'第 3 日 %',d7:'第 7 日 %',d30:'第 30 日 %'},
 sql:`, cohorts AS (SELECT ${day('registered')} n,count(*) cohort,${intervals.map(i=>`
 CASE WHEN ${day('registered')}+${i}<${day('?6')} THEN round(100.0*sum(EXISTS(SELECT 1 FROM analytics_activity a WHERE a.user_id=p.id AND a.day=${day('registered')}+${i}))/count(*),1) END d${i}`).join(',')}
 FROM people p WHERE ${within('registered')} GROUP BY 1),
 -- Each active date contributes until the next use or the end of its
 -- rolling window. Subtract at the exclusive end instead of joining every
 -- report day to 30 days of history and rechecking the account for each row.
 periods AS MATERIALIZED (
 SELECT a.day d,lead(a.day,1,a.day+30) OVER(PARTITION BY a.user_id ORDER BY a.day) nxt
 FROM analytics_activity a WHERE a.day>=${day('?1')}-29 AND a.day<${day('?2')}
 AND a.user_id IN (SELECT id FROM people)),
 changes(n,dau,w,m) AS (
 SELECT d,count(*),count(*),count(*) FROM periods GROUP BY d
 UNION ALL SELECT min(d+7,nxt),0,-count(*),0 FROM periods GROUP BY 1
 UNION ALL SELECT min(d+30,nxt),0,0,-count(*) FROM periods GROUP BY 1
 UNION ALL SELECT n,0,0,0 FROM days),
 rolling AS (SELECT n,sum(dau) dau,sum(sum(w)) OVER(ORDER BY n) wau,sum(sum(m)) OVER(ORDER BY n) mau FROM changes GROUP BY n),
 base AS (SELECT count(*) prior FROM people WHERE registered<?1)
 SELECT ${date('r.n')} day,coalesce(cohort,0) cohort,dau,wau,mau,
 (SELECT prior FROM base)+sum(coalesce(cohort,0)) OVER(ORDER BY r.n)-mau inactive,d1,d3,d7,d30 FROM rolling r LEFT JOIN cohorts USING(n) WHERE r.n>=${day('?1')} AND r.n<${day('?2')} ORDER BY r.n DESC`}
const heat:Definition={
 columns:{weekday:'星期（1 至 7）',hour:'小时',tasks:'任务数',users:'人数',done:'完成',failed:'失败',queued:'仍排队',running:'执行中',avgSec:'平均耗时秒',maxSec:'最长耗时秒'},
 sql:` SELECT (${day('j.created_at')}+3)%7+1 weekday,(j.created_at+28800000)/3600000%24 hour,count(*) tasks,count(distinct j.user_id) users,
 sum(j.state='done') done,sum(j.state='failed') failed,sum(j.state='queued') queued,sum(j.state='running') running,
 round(avg(j.updated_at-j.created_at) filter(where j.state in ('done','failed'))/1000.0,1) avgSec,
 round(max(j.updated_at-j.created_at) filter(where j.state in ('done','failed'))/1000.0,1) maxSec FROM studio_jobs j
 WHERE j.user_id IN (SELECT id FROM people) AND ${within('j.created_at')} GROUP BY 1,2 ORDER BY tasks DESC,1,2`}
const accounts:Definition={
 columns:{uid:'UID',name:'昵称 / 邮箱',role:'角色',tier:'档位',flag:'统计分组',source:'标记来源',joined:'注册时间',login:'上次登录',version:'版本'},
 sql:` SELECT u.uid,coalesce(nullif(u.nickname,''),u.email) name,case u.role when 'admin' then '管理员' else '用户' end role,
 case u.tier when 'premium' then '超级' when 'standard' then '高级' when 'plus' then '标准' else '基础' end tier,case when ${classified}=1 then '测试' else '正常' end flag,
 case when f.version is null then '默认规则' else '手动' end source,${stamp('u.registered')} joined,${stamp('u.lastLogin')} login,coalesce(f.version,0) version
 FROM people u LEFT JOIN analytics_flags f ON f.user_id=u.id ORDER BY u.registered DESC,u.id`}

// Only group safe, scalar operational fields. Never project prompts or provider responses.
const runs=(subset=false)=>`runs AS (
 SELECT p.user_id,p.model_id model,p.provider,coalesce(p.billing_module,p.feature) module,p.status,p.total_tokens tokens,p.latency_ms latency,
 CASE WHEN coalesce(p.charge_basis,'receipt')!='tokens' THEN ${actualCost} END actual,
 ${estimatedCost} estimate,CASE WHEN h.state='charged' THEN h.paid WHEN h.state IS NULL AND r.state='charged' THEN r.points ELSE 0 END pts,
 CASE WHEN h.state='charged' AND h.list_amount IS NOT NULL THEN max(0,h.list_amount-h.paid) ELSE 0 END saved,
 CASE WHEN h.state='held' THEN h.amount ELSE 0 END frozen,t.per_yuan rate
 FROM ${subset?'selected u CROSS JOIN provider_runs p INDEXED BY idx_provider_runs_owner ON p.user_id=u.id':'provider_runs p'} LEFT JOIN model_receipts r ON r.run_id=p.id AND r.user_id=p.user_id
 LEFT JOIN model_holds h ON h.run_id=p.id AND h.user_id=p.user_id LEFT JOIN model_tariffs t ON t.version=coalesce(r.tariff_version,p.tariff_version)
 WHERE ${within('p.created_at')} AND p.kind!='probe' AND p.status!='superseded' ${subset?'':'AND p.user_id IN (SELECT id FROM people)'})`
const metrics=`count(*) calls,sum(pts) points,sum(frozen) frozen,sum(saved) saved,
 coalesce(sum(actual),0)/1e6 actual,coalesce(sum(estimate) filter(where actual is null),0)/1e6 estimate,
 count(*)-count(coalesce(actual,estimate)) missing,
 round(sum(CASE WHEN coalesce(actual,estimate) IS NOT NULL AND (rate>0 OR pts=0) THEN coalesce(pts*1.0/rate,0)-coalesce(actual,estimate)/1e6 END),6) pricedMargin,
 CASE WHEN count(*)=count(coalesce(actual,estimate)) AND count(*) filter(where pts>0 AND coalesce(rate,0)<=0)=0
 THEN round(sum(coalesce(pts*1.0/rate,0)-coalesce(actual,estimate)/1e6),6) END margin`
const money={points:'模型实扣分',frozen:'仍冻结分',saved:'已记录原价预留差额分',actual:'供应商实扣 ¥',estimate:'估算成本 ¥',missing:'未核价笔数',pricedMargin:'已核价部分贡献 ¥',margin:'全部模型贡献 ¥'}
const cost:Definition={
 columns:{module:'功能',provider:'渠道',model:'模型',calls:'调用',users:'用户',rateOk:'成功率 %',tokens:'已记录 Token',latency:'平均耗时秒',avgCost:'已知均价 ¥',...money},
 sql:`,${runs()} SELECT module,provider,model,${metrics},count(distinct user_id) users,round(avg(status='succeeded')*100,1) rateOk,sum(tokens) tokens,
 round(avg(latency)/1000,2) latency,round(avg(coalesce(actual,estimate))/1e6,6) avgCost FROM runs GROUP BY 1,2,3 ORDER BY calls DESC,1,2,3`}
// First rank the matching accounts using only counts and monetary events.
// Join the larger billing tables only for the selected page.
const dictionary={...legacyCategories,家居:'家居生活',服装:'服装穿搭',...Object.fromEntries(Object.keys(categories).map(k=>[k,k]))}
const category:Definition={
 columns:{category:'一级类目',users:'用户数',images:'静态生图',done:'生图成功',redo:'单张重做',rate:'重做占比 %',live:'Live 调用',videos:'画布视频',templates:'使用模板',stars:'新增仍收藏'},
 sql:`, events AS (
 SELECT p.user_id,CASE WHEN p.capability='video' THEN CASE WHEN p.feature='commerce' THEN 'video' ELSE 'live' END ELSE 'image' END kind,
 p.feature='note-image-redo' redo,p.status='succeeded' ok,
 coalesce(CASE WHEN json_valid(v.input_json) THEN json_extract(v.input_json,'$.creationSettings.productSubject.category') END,
 CASE WHEN json_valid(p.creation_input_json) THEN json_extract(p.creation_input_json,'$.category') END) raw
 FROM provider_runs p LEFT JOIN video_jobs v ON v.id=p.id AND v.user_id=p.user_id WHERE ${within('p.created_at')} AND p.capability in ('image_generation','image_edit','video') AND p.kind!='probe' AND p.status!='superseded'
 UNION ALL SELECT x.user_id,'template',0,1,c.name FROM inspiration_template_uses x JOIN inspiration_templates t ON t.id=x.template_id LEFT JOIN inspiration_categories c ON c.id=t.category_id WHERE x.status='ready' AND ${within('x.created_at')}
 UNION ALL SELECT x.user_id,'star',0,1,c.name FROM inspiration_user_state x JOIN inspiration_templates t ON t.id=x.template_id LEFT JOIN inspiration_categories c ON c.id=t.category_id WHERE x.favorite=1 AND ${within('x.favorite_at')})
 SELECT case trim(substr(raw,1,instr(raw||'/','/')-1)) ${Object.entries(dictionary).map(([k,v])=>`when '${k}' then '${v}'`).join(' ')} else '未分类' end category,
 count(distinct user_id) users,sum(kind='image') images,sum(kind='image' AND ok) done,sum(redo) redo,round(sum(redo)*100.0/nullif(sum(kind='image'),0),1) rate,
 sum(kind='live') live,sum(kind='video') videos,sum(kind='template') templates,sum(kind='star') stars
 FROM events e WHERE e.user_id IN (SELECT id FROM people) GROUP BY 1 ORDER BY images DESC,templates DESC,1`}
export function definition(report:Analysis,tests:string,page=''):Definition{
 return {overview,retention,cost,category,heat,accounts}[report]
}
