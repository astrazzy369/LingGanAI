import {resolveMailEnv} from './settings'
import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {digest} from '../auth/crypto'

type Topic='login'|'usage'|'cost'
type Channel='cloudflare'|'resend'|'tencent'|'simulation'|'off'
interface Policy {channel:Channel;login_since:number|null;usage_since:number|null;cost_since:number|null;version:number}
interface Delivery {id:string;topic:Topic;message:string;created_at:number;email:string}
const day=86400000
const topics:Record<Topic,string>={login:'异常登录提醒',usage:'用量与额度提醒',cost:'模型费用提醒'}

export function alertChannel(env:Env):Channel{
 if((env.EMAIL_MODE==='cloudflare'||env.EMAIL_MODE==='resend'||env.EMAIL_MODE==='tencent')&&env.EMAIL_DOMAIN_VERIFIED==='true'&&env.EMAIL?.send&&env.EMAIL_FROM)return env.EMAIL_MODE
 return env.APP_ENV==='local'&&env.EMAIL_MODE==='console'?'simulation':'off'
}

export function alertTemplate(topic:Topic,message:string,created:number){
 const time=new Date(created+8*3600000).toISOString().slice(0,19).replace('T',' ')+'（北京时间）'
 const risk=topic==='cost'&&message.startsWith('退款产生未追回积分')
 const title=risk?'退款风险提醒':topics[topic]
 const action=risk?'请在后台邀请与推广的退款风险页复核。':topic==='login'?'请打开灵感AI 的「设置 → 登录设备」核对登录记录。如非本人操作，请退出其他设备并修改密码。':
  topic==='usage'?'请核对今天的操作记录。积分与 Token 按预留量统计，实际余额和流水可在个人中心查看。':
  '费用按后台单价及可用用量估算，实际扣费请以供应商账单为准。'
 const detail=message.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,360)
 const safe=detail.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
 const footer='灵感AI 自动提醒，请勿回复或提供密码、验证码。'
 return {subject:'【灵感AI】'+title,text:[title,time,detail,action,footer].join('\n\n'),
  html:`<div style="font:15px/1.7 sans-serif;color:#312c39;max-width:540px;margin:auto;padding:24px"><strong style="color:#be183a">灵感AI</strong><h2>${title}</h2><small>${time}</small><p style="padding:16px;background:#fff2f3;border-radius:10px">${safe}</p><p>${action}</p><small>${footer}</small></div>`}
}

export async function alertMailSettings(env:Env){
 env=await resolveMailEnv(env)
 const now=Date.now()
 const row=await env.DB.prepare('SELECT * FROM alert_mail_policy WHERE id=1').first<Policy>()
 if(!row)throw new AuthError(503,'MAIL_CONFIG_MISSING','请先初始化邮件通知配置')
 const events=await env.DB.prepare(`SELECT topic,mail_status AS status,mail_at AS at FROM account_alerts
  WHERE mail_at IS NOT NULL AND expires_at>? ORDER BY mail_at DESC LIMIT 20`).bind(now).all()
 return {channel:alertChannel(env),savedChannel:row.channel,version:row.version,
  login:row.login_since!==null,usage:row.usage_since!==null,cost:row.cost_since!==null,
  events:events.results,examples:{
   login:alertTemplate('login','新设备登录 · Safari / iOS · 地区未知',now).text,
   usage:alertTemplate('usage','我的 · 积分预扣额度接近上限，已预留 800 / 1000。',now).text,
   cost:alertTemplate('cost','我的 · 模型费用估算 ¥25.60，已达到预警金额 ¥25.00。',now).text
  }}
}

export async function setAlertMail(env:Env,s:ActiveSession,body:Record<string,unknown>){
 env=await resolveMailEnv(env)
 const {version,login,usage,cost,channel}=body
 if(typeof version!=='number'||!Number.isSafeInteger(version)||typeof login!=='boolean'||typeof usage!=='boolean'||typeof cost!=='boolean')
  throw new AuthError(400,'INVALID_INPUT','请核对邮件提醒开关')
 if(channel!==alertChannel(env))throw new AuthError(409,'MAIL_CHANNEL_CHANGED','邮件服务已变化，请刷新后再次确认')
 if(channel==='off'&&(login||usage||cost))throw new AuthError(409,'EMAIL_NOT_READY','邮件服务未配置，站内提醒不受影响')
 const now=Date.now()
 // Keep existing activation dates on an unchanged channel. No historical sends on re-enable.
 const field=(name:Topic)=>`CASE WHEN ? THEN COALESCE(CASE WHEN channel=? THEN ${name}_since END,?) END`
 const [result]=await env.DB.batch([
  env.DB.prepare(`UPDATE alert_mail_policy SET login_since=${field('login')},usage_since=${field('usage')},cost_since=${field('cost')},
    channel=?,version=version+1 WHERE id=1 AND version=? AND ${validSessionSql(true)}`)
    .bind(+login,channel,now,+usage,channel,now,+cost,channel,now,channel,version,s.sessionId,s.user.id,now),
  env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
    SELECT ?,?,'alert_mail_changed','alert_mail',?,?,? WHERE changes()=1`)
    .bind(crypto.randomUUID(),s.user.id,JSON.stringify({channel,login,usage,cost}),now,now+180*day)
 ])
 if(!result.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','配置已变化，请刷新后重试')
 return alertMailSettings(env)
}

// Claim each durable in-app alert once. A timeout is ambiguous, so do not submit it a second time.
const eligible=`NOT EXISTS (SELECT 1 FROM analytics_flags f WHERE f.user_id=u.id AND f.test=1)
 AND u.email NOT LIKE '%.test' AND u.email NOT LIKE '%.invalid' AND u.email NOT LIKE '%.local' AND a.created_at>=? AND a.expires_at>? AND p.channel=?
 AND a.created_at>=CASE a.topic WHEN 'login' THEN p.login_since WHEN 'usage' THEN p.usage_since WHEN 'cost' THEN p.cost_since END
 AND u.id=a.user_id AND u.status='active' AND u.email_verified_at IS NOT NULL
 AND (a.audience='personal' OR (a.audience='admin' AND u.role='admin' AND a.topic IN ('usage','cost')))`
async function deliver(env:Env,id:string,channel:Channel,now:number){
 const mailTimeout=await waitMs(env,'mail')
 const claim=await env.DB.prepare(`UPDATE account_alerts SET mail_status='sending',mail_at=? WHERE id=? AND mail_status IS NULL`).bind(now,id).run()
 if(!claim.meta.changes)return
 const mail=await env.DB.prepare(`SELECT a.id,a.topic,a.message,a.created_at,u.email
  FROM account_alerts a,users u,alert_mail_policy p WHERE a.id=? AND a.mail_status='sending' AND ${eligible}`)
  .bind(id,now-day,now,channel).first<Delivery>()
 if(!mail||(channel!=='cloudflare'&&channel!=='resend'&&channel!=='tencent')){
  await env.DB.prepare("UPDATE account_alerts SET mail_status=? WHERE id=? AND mail_status='sending'").bind(mail?'simulated':'skipped',id).run()
  return
 }
 const hash=await digest(env.SESSION_PEPPER,'email-log',mail.email)
 const content=alertTemplate(mail.topic,mail.topic==='cost'&&!mail.message.startsWith('退款产生未追回积分')?'模型用量已达到提醒阈值，请登录系统核对。':mail.message,mail.created_at)
 let timer:ReturnType<typeof setTimeout>|undefined
 let accepted=false
 try{
  await Promise.race([env.EMAIL!.send({from:env.EMAIL_FROM!,to:mail.email,...content}),
   new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('MAIL_TIMEOUT')),mailTimeout)})])
  accepted=true
 }catch{ /* No raw service error or recipient is written to a log. */ }
 finally{clearTimeout(timer)}
 const at=Date.now()
 await env.DB.batch([
  env.DB.prepare("UPDATE account_alerts SET mail_status=?,mail_at=? WHERE id=? AND mail_status='sending'").bind(accepted?'accepted':'unknown',at,id),
  env.DB.prepare(`INSERT INTO email_events(id,email_hash,purpose,status,provider_message_id,created_at,expires_at)
    SELECT ?,?,?,?,NULL,?,? WHERE changes()=1`).bind(crypto.randomUUID(),hash,'alert_'+mail.topic,accepted?'accepted':'failed',at,at+30*day)
 ])
}
export async function dispatchAlertMail(env:Env,loginOnly=false){
 env=await resolveMailEnv(env)
 const channel=alertChannel(env)
 if(channel==='off')return
 const now=Date.now()
 if(!loginOnly)await env.DB.prepare("UPDATE account_alerts SET mail_status='unknown' WHERE mail_status='sending' AND mail_at<?").bind(now-300000).run()
 const rows=await env.DB.prepare(`SELECT a.id FROM account_alerts a JOIN users u ON u.id=a.user_id CROSS JOIN alert_mail_policy p
   WHERE a.mail_status IS NULL AND ${eligible} ${loginOnly?"AND a.topic='login'":''} ORDER BY a.created_at,a.id LIMIT ${loginOnly?4:12}`)
   .bind(now-day,now,channel).all<{id:string}>()
 for(let i=0;i<rows.results.length;i+=4){
  await Promise.all(rows.results.slice(i,i+4).map(r=>deliver(env,r.id,channel,now)))
 }
}
