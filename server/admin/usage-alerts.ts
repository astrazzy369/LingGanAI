import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {safetyDay} from '../points/daily-safety'
import {safetyMetrics,type SafetyMetric} from '../../shared/daily-safety'

export interface Rate {model:string; perCall:number; input:number; output:number}
interface Policy {threshold:number;globalFen:number;userFen:number;rates:Rate[];version:number}
export async function policy(env:Env):Promise<Policy>{
 const row=await env.DB.prepare('SELECT threshold,global_fen AS globalFen,user_fen AS userFen,rates,version FROM usage_alert_policy WHERE id=1').first<Omit<Policy,'rates'>&{rates:string}>()
 if(!row)throw new AuthError(503,'MISSING_POLICY','未初始化告警配置')
 return {...row,rates:JSON.parse(row.rates)}
}
export async function savePolicy(env:Env,s:ActiveSession,input:Record<string,unknown>){
 const {threshold,globalFen,userFen,rates,version}=input as unknown as Policy
 const integer=(v:number,max=1000000000)=>Number.isSafeInteger(v)&&v>=0&&v<=max
 if(!integer(threshold,100)||threshold<1||!integer(globalFen)||!integer(userFen)||!integer(version)||
  !Array.isArray(rates)||rates.length>100||rates.some(r=>!r||typeof r.model!=='string'||!/^[a-zA-Z0-9._:/@+-]{1,160}$/.test(r.model)||
   [r.perCall,r.input,r.output].some(n=>!Number.isFinite(n)||n<0||n>1000000))||new Set(rates.map(r=>r.model)).size!==rates.length)
   throw new AuthError(400,'INVALID_POLICY','请核对预警百分比、预算和模型单价，模型 ID 不可重复')
 const clean=rates.map(({model,perCall,input,output})=>({model,perCall,input,output}))
 const now=Date.now()
 const [saved]=await env.DB.batch([
  env.DB.prepare(`UPDATE usage_alert_policy SET threshold=?,global_fen=?,user_fen=?,rates=?,version=version+1 WHERE id=1 AND version=? AND ${validSessionSql(true)}`).bind(threshold,globalFen,userFen,JSON.stringify(clean),version,s.sessionId,s.user.id,now),
  env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,'usage_alert_changed','usage_alerts',?,?,? WHERE changes()=1").bind(crypto.randomUUID(),s.user.id,JSON.stringify({threshold,globalFen,userFen,rateCount:clean.length}),now,now+180*86400000)
 ])
 if(!saved.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','告警配置已变化，请刷新后重试')
}
export async function usageReport(env:Env,now=Date.now(),notify=false,notifyAt=now){
 const config=await policy(env),day=safetyDay(now),start=Date.parse(day+'T00:00:00+08:00'),end=start+86400000
 const [usage,models,actual]=await env.DB.batch<Record<string,unknown>>([
  env.DB.prepare(`SELECT u.metric,u.subject,sum(u.amount) AS used,CASE WHEN l.global_mode='custom' THEN l.global_limit ELSE 0 END AS site,
   CASE WHEN l.user_mode='custom' THEN l.user_limit ELSE 0 END AS personal
   FROM daily_safety_usage u JOIN daily_safety_limits l ON l.metric=u.metric WHERE u.day=? GROUP BY u.metric,u.subject`).bind(day),
  env.DB.prepare(`SELECT user_id,model_id,count(*) AS calls,sum(coalesce(input_tokens,0)) AS inputs,sum(coalesce(output_tokens,0)) AS outputs,
    sum(CASE WHEN capability IN ('text','vision') AND (input_tokens IS NULL OR output_tokens IS NULL) THEN 1 ELSE 0 END) AS missing
    FROM provider_runs p WHERE created_at>=? AND created_at<? AND NOT EXISTS(SELECT 1 FROM model_receipts WHERE run_id=p.id) GROUP BY user_id,model_id
    UNION ALL SELECT user_id,model_id,count(*),0,0,0 FROM video_jobs v WHERE dispatched_at>=? AND dispatched_at<? AND NOT EXISTS(SELECT 1 FROM provider_runs p WHERE p.id=v.id) GROUP BY user_id,model_id`).bind(start,end,start,end),
  env.DB.prepare(`SELECT p.user_id,SUM(r.micros)/1000000.0 AS cost
   FROM provider_runs p JOIN model_receipts r ON r.run_id=p.id AND r.user_id=p.user_id
   WHERE p.created_at>=? AND p.created_at<? GROUP BY p.user_id`).bind(start,end)
 ])
 const warnings:{owner:string;topic:string;message:string;key:string}[]=[]
 function warn(owner:string,topic:string,message:string,key:string){
  warnings.push({owner,topic,message,key:day+':'+key+':'+owner})
 }
 const sums=new Map<SafetyMetric,number>(),limits=new Map<SafetyMetric,number>()
 function check(owner:string,metric:SafetyMetric,used:number,limit:number){
  if(!limit||!used||BigInt(used)*100n<BigInt(limit)*BigInt(config.threshold))return
  const stage=used>=limit?'已达上限':'接近上限'
  warn(owner,'usage',day+' '+safetyMetrics[metric]+stage+'，已预留 '+used+' / '+limit+'。',metric+stage)
 }
 for(const r of usage.results){
  const metric=r.metric as SafetyMetric
  sums.set(metric,(sums.get(metric)||0)+Number(r.used));limits.set(metric,Number(r.site))
  if(metric!=='redfox_calls')check(String(r.subject),metric,Number(r.used),Number(r.personal))
 }
 for(const [metric,total] of sums)check('',metric,total,limits.get(metric)!)
 const prices=new Map(config.rates.map(r=>[r.model,r])),costs=new Map<string,number>()
 let unknown=0,estimated=0
 const unpriced=new Set<string>()
 for(const r of actual.results){
  costs.set(String(r.user_id),Number(r.cost));estimated+=Number(r.cost)
 }
 for(const r of models.results){
  const owner=String(r.user_id),model=String(r.model_id),rate=prices.get(model)
  if(!rate){unknown+=Number(r.calls);unpriced.add(model);continue}
  if(rate.input||rate.output)unknown+=Number(r.missing)
  const yuan=Number(r.calls)*rate.perCall+(Number(r.inputs)*rate.input+Number(r.outputs)*rate.output)/1e6
  estimated+=yuan;costs.set(owner,(costs.get(owner)||0)+yuan)
 }
 function budget(owner:string,yuan:number,limit:number){
  if(limit>0&&Math.round(yuan*1e6)>=limit*10000)warn(owner,'cost',day+' 模型费用估算 ¥'+yuan.toFixed(2)+'，已达到预警金额 ¥'+(limit/100).toFixed(2)+'。请核对供应商账单。','cost')
 }
 budget('',estimated,config.globalFen)
 for(const [owner,yuan] of costs)budget(owner,yuan,config.userFen)
 if(unknown&&(config.userFen||config.globalFen))warn('','cost','部分调用缺少价格或 Token 数据，费用估算不完整，请核对模型价格。','incomplete')
 if(notify&&warnings.length){
  const statements=warnings.map(w=>env.DB.prepare(`INSERT OR IGNORE INTO account_alerts(id,user_id,topic,message,dedup,created_at,expires_at,audience)
    SELECT lower(hex(randomblob(16))),u.id,?,CASE WHEN ?='' THEN '全站 · ' WHEN u.id=? THEN '我的 · ' ELSE '用户 '||?||' · ' END||?, ?,?,?,CASE WHEN u.id=? THEN 'personal' ELSE 'admin' END
    FROM users u WHERE u.status='active' AND (u.role='admin' OR u.id=?)`).bind(w.topic,w.owner,w.owner,w.owner,w.message,w.key,notifyAt,notifyAt+30*86400000,w.owner,w.owner))
  for(let i=0;i<statements.length;i+=40)await env.DB.batch(statements.slice(i,i+40))
 }
 return {config,day,estimated,unknown,unpriced:[...unpriced].slice(0,100),warnings:warnings.slice(0,100),total:warnings.length}
}

// Local Wrangler does not dispatch production cron. Coalesce the UI heartbeat per database.
const nextScan=new WeakMap<object,number>()
export async function localScan(env:Env,now:number){
 if(env.APP_ENV!=='local'||(nextScan.get(env.DB)??0)>now)return
 nextScan.set(env.DB,now+55000)
 try{await usageReport(env,now,true)}catch(error){nextScan.delete(env.DB);throw error}
}
