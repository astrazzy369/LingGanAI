import {validSessionSql} from '../auth/repository'
import type {ActiveSession} from '../auth/service'
import {AuthError} from '../auth/errors'
import type {Env} from '../../src/worker/env'
import {resolveMailEnv} from '../email/settings'
import {alertChannel} from '../email/alerts'

export const stages={
 overdue:'结算时效',holds:'积分解冻与退款',receipts:'模型账单结算',capture:'采集任务恢复',hd:'高清解析恢复',
 rewards:'旧记录整理',gifts:'到期积分',resources:'资源预警',usage:'用量检查',usagePrevious:'昨日用量',
 mail:'邮件通知',dependencyNotice:'依赖安全',previews:'缩略图补齐',inventory:'过期资源统计'
}
export type Stage=keyof typeof stages
export type Steps=Partial<Record<Stage,{ok:number;failures:number;at:number;ms:number;reason:string}>>
export function reason(e:unknown){
 const m=e instanceof Error?e.message:''
 if(m==='overdue')return '任务结束超过 30 分钟仍冻结积分'
 if(m==='reconcile')return '供应商回执核对或积分入账未完成'
 if(m.startsWith('binding-'))return '账单渠道绑定校验失败'
 if(m.startsWith('book-'))return '账单匹配或入账失败'
 return /timeout|timed out/i.test(m)?'执行超时':/D1_ERROR|sqlite/i.test(m)?'数据库异常':/network|fetch failed/i.test(m)?'网络异常':'执行异常'
}

export async function health(env:Env,now:number){
 const key=env.APP_ENV+'.maintenance.v1'
 const rows=await env.DB.prepare('SELECT key,value_json,updated_at FROM system_settings WHERE key IN (?,?)').bind(key,key+'.alert').all<{key:string;value_json:string;updated_at:number}>()
 const row=rows.results.find(r=>r.key===key)
 if(!row)return null
 const x=JSON.parse(row.value_json),alert=rows.results.find(r=>r.key===key+'.alert')
 const age=Math.max(0,now-row.updated_at)
 const status=x.state==='running'?(age>=120000?'心跳中断':age>=60000?'心跳延迟':'运行中'):age>720000?'调度延迟':x.state==='ok'?'正常':'部分异常'
 const steps:Steps=x.steps??{}
 return {status,incident:classify(steps),lastFailure:x.lastFailure as {at:number;name:string;reason:string}|undefined,at:row.updated_at,started:x.started??null,interrupted:x.lastInterruptedSlot?x.lastInterruptedSlot*300000:null,
  alert:alert?{at:alert.updated_at,...publicIncident(alert.value_json)}:null,
  steps:(Object.keys(stages) as Stage[]).filter(k=>steps[k]||x.current===k).map(k=>({
   name:stages[k],running:x.state==='running'&&x.current===k,...steps[k]
  }))}
}


const policyKey='maintenance.recipients.v1'
const admins=`SELECT id,email FROM users u WHERE role='admin' AND status='active' AND email_verified_at IS NOT NULL
 AND email NOT LIKE '%.test' AND email NOT LIKE '%.local' AND email NOT LIKE '%.invalid'
 AND NOT EXISTS(SELECT 1 FROM analytics_flags f WHERE f.user_id=u.id AND f.test=1) ORDER BY created_at,id`
export async function recipients(env:Env){
 const [row,users]=await Promise.all([env.DB.prepare('SELECT version,value_json FROM system_settings WHERE key=?').bind(policyKey).first<{version:number;value_json:string}>(),
 env.DB.prepare(admins).all<{id:string;email:string}>()])
 const selected:string[]=row?JSON.parse(row.value_json):users.results.slice(0,1).map(x=>x.id)
 return {version:row?.version??0,users:users.results,selected:selected.filter(id=>users.results.some(u=>u.id===id))}
}
export async function saveRecipients(env:Env,s:ActiveSession,b:Record<string,unknown>){
 const r=await recipients(env),ids=b.selected,now=Date.now()
 if(!Array.isArray(ids)||!ids.length||ids.length>10||new Set(ids).size!==ids.length||ids.some(id=>!r.users.some(u=>u.id===id)))throw new AuthError(400,'INVALID_INPUT','请选择 1 至 10 位已验证管理员')
 if(r.version!==b.version)throw new AuthError(409,'VERSION_CONFLICT','请刷新后重试')
 const [saved]=await env.DB.batch([
 env.DB.prepare(`INSERT INTO system_settings(key,value_json,created_at,updated_at)
 SELECT ?,?,?,? WHERE ${validSessionSql(true)} AND (?!=0 OR NOT EXISTS(SELECT 1 FROM system_settings WHERE key=?))
 ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,version=version+1 WHERE version=?`)
 .bind(policyKey,JSON.stringify(ids),now,now,s.sessionId,s.user.id,now,r.version,policyKey,r.version),
 env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
 SELECT ?,?,'alert_mail_changed',?,?,?,? WHERE changes()=1`).bind(crypto.randomUUID(),s.user.id,policyKey,JSON.stringify({ids}),now,now+180*86400000)])
 if(!saved.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','请刷新后重试')
 return recipients(env)
}

const impacts:Record<Stage,string>={
 overdue:'部分用户可用积分暂时减少',holds:'退款或解冻可能延迟',receipts:'积分结算可能延迟',capture:'采集恢复延迟',hd:'高清转存恢复延迟',
 rewards:'旧记录整理延迟',gifts:'赠分到期处理延迟',resources:'容量预警延迟',usage:'用量提醒延迟',usagePrevious:'昨日统计延迟',
 mail:'通知投递延迟',dependencyNotice:'安全提醒延迟',previews:'缩略图更新延迟',inventory:'过期统计延迟'
}
export function classify(steps:Steps){
 const pending=(Object.keys(stages) as Stage[]).filter(k=>steps[k]?.failures)
 const rank=(k:Stage)=>steps[k]?.reason==='数据库异常'?3:k==='overdue'?2:steps[k]!.failures>=2?2:k==='receipts'&&steps[k]?.reason==='供应商回执核对或积分入账未完成'?0:1
 pending.sort((a,b)=>rank(b)-rank(a))
 const first=pending[0]
 return first?{level:['提示','一般','重要','严重'][rank(first)],rank:rank(first),detail:stages[first]+' · '+steps[first]!.reason,impact:impacts[first],count:pending.length}:null
}
type Incident={slot:number;state:string;rank:number;detail:string;impact:string;delivered:string[];closed:boolean;level:string}
function publicIncident(value:string){const {level,state,detail,impact}=readIncident(value);return {level,state,detail,impact}}
function readIncident(value:string):Incident{return JSON.parse(value)}
export async function notifyMaintenance(env:Env,slot:number,details:string,now:number,steps?:Steps){
 if(env.APP_ENV!=='production')return
 const key='production.maintenance.v1.alert'
 const row=await env.DB.prepare('SELECT value_json FROM system_settings WHERE key=?').bind(key).first<{value_json:string}>()
 const old=row?readIncident(row.value_json):null
 const active=old?.rank&&!old.closed?old:null
 const current=steps?classify(steps):null
 const closed=!details&&!current
 if(closed&&!active||!closed&&!details&&(current?.rank??0)<2)return
 const rank=closed?0:details?3:current!.rank
 if(active&&rank&&active.rank>=rank)return
 const level=closed?'恢复':rank===3?'严重':'重要'
 const detail=closed?active!.detail:details||current!.detail
 const impact=closed?'维护检查已恢复，历史账目请按需复核':details?'维护任务可能延迟':current!.impact
 const record:Incident={slot,state:'待确认',rank,detail,impact,delivered:[],closed,level}
 const claimed=await env.DB.prepare(`INSERT INTO system_settings(key,value_json,version,created_at,updated_at)
 VALUES(?,?,1,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,version=system_settings.version+1
 WHERE system_settings.value_json=? AND json_extract(system_settings.value_json,'$.slot')<? RETURNING version`)
 .bind(key,JSON.stringify(record),now,now,row?.value_json??'',slot).first()
 if(!claimed)return
 record.state='未配置'
 try{
  const mail=await resolveMailEnv(env)
  if(['cloudflare','tencent','resend'].includes(alertChannel(mail))){
   const {users,selected}=await recipients(env)
   const targets=users.filter(u=>selected.includes(u.id)&&(!closed||active!.delivered.includes(u.id)))
   const event=level+'｜'+detail+'｜影响：'+impact+'｜人工：'+(closed?'无需处理':'请复核系统监控')
   const text=event+'。正式站 · 北京时间 '+new Date(now+28800000).toISOString().slice(0,19).replace('T',' ')+'。请查看系统运维 → 系统监控。'
   record.state=targets.length?'投递未确认':closed?'无需通知':'无有效收件人'
   await Promise.all(targets.map(async u=>{
    let timer:ReturnType<typeof setTimeout>|undefined
    try{
     await Promise.race([mail.EMAIL!.send({from:mail.EMAIL_FROM!,to:u.email,subject:'【灵感AI】系统维护'+(closed?'恢复':'异常'),text,html:'<p>'+text+'</p>'}),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),8000)})])
     record.delivered.push(u.id)
    }catch{}finally{clearTimeout(timer)}
   }))
   if(record.delivered.length)record.state=record.delivered.length===targets.length?'已提交':'部分提交'
  }
 }catch{record.state='投递未确认'}
 if(active&&!closed)record.delivered=[...new Set([...active.delivered,...record.delivered])]
 await env.DB.prepare("UPDATE system_settings SET value_json=? WHERE key=? AND json_extract(value_json,'$.slot')=?").bind(JSON.stringify(record),key,slot).run()
}
