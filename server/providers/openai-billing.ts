import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import {keys,string} from '../business/schema'
import {encryptCredential,decryptCredential} from './crypto'
import {findUsageKeys,keyIdentifier,officialDay} from './openai-report'
import {utcDay,estimateMicros,type DayTotals,type OfficialDay,type BillingState} from '../../shared/openai-billing'

const dayMs=86400000, interval=30*60000
type Binding={channel:string;owner:string;id:string;api_key_id:string;ciphertext:string;iv:string;key_version:number;tail:string;error:string|null;failed_day:string|null;lease_until:number}
// Unbound credentials stay encrypted and never participate in scheduled reads.
// The channel-qualified marker is unique and cannot be accepted as a remote Key ID.
const pendingId=(channel:string)=>'pending:'+channel
const context=(channel:string,keyId:string)=>'openai-ledger:'+channel+':'+keyId
const invalid=(s:string):never=>{throw new AuthError(400,'INVALID_BILLING',s)}
const conflict=():never=>{throw new AuthError(409,'BILLING_CONFLICT','配置已变化、重复绑定或正在对账，请刷新后核对')}
const missing=():never=>{throw new AuthError(404,'NOT_FOUND','该测试渠道不存在')}
function checkDay(day:string){
 const ms=Date.parse(day+'T00:00:00Z')
 if(!Number.isFinite(ms)||utcDay(ms)!==day||ms>Date.now()||ms<Date.now()-dayMs*180)invalid('请选择最近 180 个 UTC 日内的测试日期')
 return ms
}

async function submittedModels(db:Env['DB'],owner:string,channel:string,start:number){
 const result=await db.prepare("SELECT DISTINCT model FROM official_image_activity WHERE owner=? AND channel=? AND kind='openai' AND attempts=1 AND created>=? AND created<?").bind(owner,channel,start,start+dayMs).all<{model:string}>()
 return result.results.map(r=>r.model)
}
function status(local:DayTotals,official:OfficialDay|null){
 if(!official)return '待查询'
 if(official.usd===null||!official.requests)return '待入账或核对 Key ID'
 if(official.mixed||official.imageUsd===null)return '混用或账单归属待核对'
 if(local.unresolved)return '存在未确认请求'
 if(local.returned!==local.preview||local.returned!==local.success)return '返回图片数量异常'
 if((official.images!==null&&official.images!==local.returned)||official.requests!==local.success||
  Object.keys(official.models).some(m=>!Object.hasOwn(local.models,m)||(official.models[m].images!==null&&official.models[m].images!==local.models[m].images)||official.models[m].requests!==local.models[m].requests))return '模型或数量有差异'
 if(official.partial)return '官方明细待更新 · 暂缺输出费'
 if(local.estimate!==null&&Math.abs(local.estimate/1e6-official.imageUsd)>0.000001)return '金额有差异 · 核对折扣或其他用量'
 if(official.images===null)return '请求数吻合 · 官方未提供张数'+(local.rejected?' · 拒绝项待核实':'')
 if(local.rejected)return '成功数量吻合 · 拒绝项待核实'
 return '成功数量吻合'
}
export async function readBilling(env:Env,owner:string):Promise<BillingState[]>{
 const db=env.DB
 const result=await db.prepare(`SELECT c.id AS channel,b.tail,b.api_key_id,b.error,b.failed_day,b.id FROM local_image_channels c
 LEFT JOIN local_openai_billing b ON b.channel=c.id AND b.owner=c.owner WHERE c.kind='openai' AND c.owner=?`).bind(owner).all<Pick<Binding,'channel'|'tail'|'api_key_id'|'error'|'failed_day'|'id'>>()
 if(!result.results.length)return []
 const byChannel=new Map<string,Map<string,DayTotals>>()
 const {results}=await db.prepare(`SELECT channel,date(created/1000,'unixepoch') AS day,model,state,response FROM official_image_activity
 WHERE owner=? AND kind='openai' AND attempts=1 AND created>=? ORDER BY created DESC`).bind(owner,(Math.floor(Date.now()/dayMs)-179)*dayMs).all<{channel:string;day:string;model:string;state:string;response:string|null}>()
 for(const t of results){
  if(!byChannel.has(t.channel))byChannel.set(t.channel,new Map())
  const days=byChannel.get(t.channel)!
  const d:DayTotals=days.get(t.day)??{submitted:0,success:0,rejected:0,unresolved:0,returned:0,preview:0,estimate:0,models:Object.create(null)}
  days.set(t.day,d);d.submitted++
  const r=t.response&&JSON.parse(t.response)
  d.returned+=r?.returned??0;d.preview+=r?.images?.length??0
  if(t.state==='done'&&r?.http===200){
   d.success++
   const m=d.models[t.model]??={requests:0,images:0}
   m.images+=r.returned;m.requests++
   const estimate=estimateMicros(t.model,r.usage)
   d.estimate=estimate===null||d.estimate===null?null:d.estimate+estimate
  }else if(r?.http>=400&&r.http<500)d.rejected++
  else d.unresolved++
 }
 const saved=await db.prepare(`SELECT d.* FROM local_openai_days d JOIN local_openai_billing b ON b.id=d.binding WHERE b.owner=? AND d.day>=?`).bind(owner,utcDay(Date.now()-180*dayMs)).all<{binding:string;day:string;checked:number;summary:string}>()
 const reports=new Map(saved.results.map(x=>[x.binding+x.day,x]))
 return result.results.map(b=>({channel:b.channel,tail:b.tail??'',apiKeyId:keyIdentifier(b.api_key_id)?b.api_key_id:'',error:b.error??'',failedDay:b.failed_day??'',
  days:Array.from(byChannel.get(b.channel)??new Map<string,DayTotals>(),([day,local])=>{
   const entry=reports.get(b.id+day),official:OfficialDay|null=entry?JSON.parse(entry.summary):null
   return {day,local,official,checked:entry?.checked??null,status:status(local,official)}
  })}))
}
const enabled=`EXISTS(SELECT 1 FROM users u WHERE u.id=local_openai_billing.owner AND u.status='active' AND u.role='admin' AND u.email_verified_at IS NOT NULL AND u.mfa_secret_ciphertext IS NOT NULL)`
async function sync(env:Env,b:Binding,day:string,auto=false){
 const now=Date.now(),lease=now+60000
 const claim=await env.DB.prepare(`UPDATE local_openai_billing SET lease_until=? WHERE id=? AND owner=? AND lease_until<? AND ${enabled} ${auto?'AND next_at<=?':''}`)
  .bind(lease,b.id,b.owner,now,...(auto?[now]:[])).run()
 if(!claim.meta.changes){
  if(auto)return
  return conflict()
 }
 try{
  const key=await decryptCredential(env,b.owner,{...b,provider:context(b.channel,b.api_key_id)})
  const report=await officialDay(key,day,b.api_key_id,await submittedModels(env.DB,b.owner,b.channel,checkDay(day)))
  if(report.usd===null||!report.requests){
   const previous=await env.DB.prepare('SELECT summary FROM local_openai_days WHERE binding=? AND day=?').bind(b.id,day).first<{summary:string}>()
   if(previous){
    const last=JSON.parse(previous.summary) as OfficialDay
    if(last.usd!==null&&report.usd===null||last.requests&&!report.requests)
     throw new AuthError(502,'OPENAI_REPORT','官方本次返回不完整，请稍后核对')
   }
  }
  const time=Date.now()
  const changes=await env.DB.batch([
   env.DB.prepare(`INSERT OR REPLACE INTO local_openai_days(binding,day,checked,summary) SELECT id,?,?,? FROM local_openai_billing WHERE id=? AND lease_until=? AND ${enabled}`).bind(day,time,JSON.stringify(report),b.id,lease),
   env.DB.prepare('UPDATE local_openai_billing SET lease_until=0,next_at=?,error=NULL,failed_day=NULL WHERE id=? AND lease_until=?').bind(time+60000,b.id,lease)
  ])
  if(!changes[0].meta.changes)conflict()
 }catch(e){
  const msg=e instanceof AuthError&&e.code==='OPENAI_REPORT'?e.message:'对账未完成，请检查账单密钥和本机配置'
  await env.DB.prepare('UPDATE local_openai_billing SET lease_until=0,next_at=?,error=?,failed_day=? WHERE id=? AND lease_until=?').bind(Date.now()+interval,msg,day,b.id,lease).run()
  throw new AuthError(502,'OPENAI_REPORT',msg)
 }
}

// One pending UTC day per tick. An expired lease can only repeat GETs.
export async function autoBilling(env:Env){
 if(env.APP_ENV!=='local')return
 const now=Date.now()
 if(!await env.DB.prepare("SELECT 1 FROM local_openai_billing WHERE next_at<=? AND lease_until<? AND api_key_id NOT LIKE 'pending:%' LIMIT 1").bind(now,now).first())return
 const b=await env.DB.prepare(`SELECT b.*,t.day FROM local_openai_billing b
 JOIN users u ON u.id=b.owner AND u.role='admin' AND u.status='active' AND u.mfa_secret_ciphertext IS NOT NULL AND u.email_verified_at IS NOT NULL
 JOIN (SELECT owner,channel,date(created/1000,'unixepoch') day,max(created) last_run FROM official_image_activity
 WHERE kind='openai' AND attempts=1 AND created>=? AND state!='running' GROUP BY owner,channel,day) t
 ON t.owner=b.owner AND t.channel=b.channel
 LEFT JOIN local_openai_days d ON d.binding=b.id AND d.day=t.day
 WHERE b.api_key_id NOT LIKE 'pending:%' AND b.next_at<=? AND b.lease_until<? AND (d.checked IS NULL OR d.checked<? OR d.checked<t.last_run)
 ORDER BY coalesce(d.checked,0),t.day DESC LIMIT 1`).bind((Math.floor(now/dayMs)-2)*dayMs,now,now,now-interval).first<Binding&{day:string}>()
 if(b)await sync(env,b,b.day,true)
}

export async function billingAction(env:Env,owner:string,session:string,action:string,body:Record<string,unknown>){
 if(env.APP_ENV!=='local')return missing()
 const db=env.DB,channel=string(body.channel,36,true)
 const source=await db.prepare("SELECT * FROM local_image_channels WHERE id=? AND owner=? AND kind='openai'").bind(channel,owner).first<Binding&{base:string}>()
 if(!source)return missing()
 const guard=validSessionSql(true),auth=()=>[session,owner,Date.now()]
 const existing=await db.prepare('SELECT * FROM local_openai_billing WHERE owner=? AND channel=?').bind(owner,channel).first<Binding>()
 if(action==='/billing-remove'){
  keys(body,['channel','apiKeyId'])
  if(!existing||(existing.api_key_id===pendingId(channel)?'':existing.api_key_id)!==body.apiKeyId)return conflict()
  const result=await db.prepare(`DELETE FROM local_openai_billing WHERE id=? AND ${guard}`).bind(existing.id,...auth()).run()
  if(!result.meta.changes)conflict()
  return {}
 }
 const day=string(body.day,10,true),start=checkDay(day)
 const models=await submittedModels(db,owner,channel,start)
 if(!models.length)return invalid('请选择已有生图提交的 UTC 日期')
 if(action==='/billing-sync'){
  keys(body,['channel','day'])
  if(!existing||!keyIdentifier(existing.api_key_id))return conflict()
  await sync(env,existing,day)
  return {}
 }
 if(!['/billing-find','/billing-save','/billing-draft'].includes(action))return missing()
 keys(body,['channel','day','secret',...(action==='/billing-draft'?[]:['reuseChannel']),...(action==='/billing-save'?['apiKeyId']:[])])
 let reuse:Binding|null=null
 if(body.reuseChannel!==undefined){
  const origin=string(body.reuseChannel,36,true)
  if(body.secret!==''||origin===channel||existing)return invalid('仅未配置渠道可选用已有账单密钥')
  reuse=await db.prepare('SELECT * FROM local_openai_billing WHERE owner=? AND channel=?').bind(owner,origin).first<Binding>()
  if(!reuse||!keyIdentifier(reuse.api_key_id))return missing()
 }
 async function candidates(secret:string){
  const rows=await findUsageKeys(secret,day,models)
  const bound=await db.prepare('SELECT api_key_id FROM local_openai_billing WHERE owner=? AND channel<>?').bind(owner,channel).all<{api_key_id:string}>()
  return rows.filter(k=>!bound.results.some(b=>b.api_key_id===k.id)&&k.models.some(m=>models.includes(m)))
 }
 const draft=existing?.api_key_id===pendingId(channel)?existing:null
 const secret=reuse?await decryptCredential(env,owner,{...reuse,provider:context(reuse.channel,reuse.api_key_id)}):body.secret===''&&draft&&action!=='/billing-draft'
  ?await decryptCredential(env,owner,{...draft,provider:context(channel,draft.api_key_id)})
  :string(body.secret,1024,true)
 const keyRow=source.ciphertext?{...source,provider:'image-lab:openai:'+source.base}:await db.prepare(`SELECT c.* FROM provider_credentials c JOIN official_key_links l ON l.owner=c.user_id AND l.credential=c.id AND l.revision=c.version WHERE l.channel=? AND l.owner=? AND c.provider='openai' AND c.status!='deleted'`).bind(channel,owner).first<Binding&{provider:string}>()
 if(!keyRow||!/^[!-~]{10,1024}$/.test(secret)||secret===await decryptCredential(env,owner,keyRow))return invalid('请填写独立的 OpenAI 管理员账单密钥，不可使用生图密钥')
 if(action==='/billing-draft'){
  if(existing&&!draft)return conflict()
  const id=crypto.randomUUID(),marker=pendingId(channel)
  const cred=await encryptCredential(env,owner,id,secret,context(channel,marker))
  const change=await db.prepare(`INSERT INTO local_openai_billing(channel,owner,id,api_key_id,ciphertext,iv,key_version,tail,created)
   SELECT ?,?,?,?,?,?,?,?,? WHERE ${guard} AND EXISTS(SELECT 1 FROM local_image_channels WHERE id=? AND owner=? AND kind='openai')
   ON CONFLICT(channel) DO UPDATE SET id=excluded.id,ciphertext=excluded.ciphertext,iv=excluded.iv,key_version=excluded.key_version,tail=excluded.tail,created=excluded.created
   WHERE local_openai_billing.owner=excluded.owner AND local_openai_billing.api_key_id=excluded.api_key_id AND local_openai_billing.id=?`)
   .bind(channel,owner,id,marker,cred.ciphertext,cred.iv,cred.keyVersion,secret.slice(-4),Date.now(),...auth(),channel,owner,draft?.id??'').run()
  if(!change.meta.changes)return conflict()
  try{return {saved:true,candidates:await candidates(secret)}}
  catch(e){return {saved:true,issue:e instanceof AuthError&&e.code==='OPENAI_REPORT'?e.message:'查询失败，请稍后重试'}}
 }
 if(action==='/billing-find')return {candidates:await candidates(secret)}
 const apiKeyId=string(body.apiKeyId,160,true)
 if(!keyIdentifier(apiKeyId)||secret.includes(apiKeyId))return invalid('请选择生图项目的 Key ID，不要填入密钥')
 const report=await officialDay(secret,day,apiKeyId,models)
 if(reuse&&!models.some(m=>report.models[m]?.requests>0))return invalid('此 ID 与当前渠道当日生图模型不匹配，未绑定')
 if(!report.requests&&report.usd===null)return invalid(draft&&body.secret===''?'账单 Key 已保留。所选日期暂无该生图 ID 的官方记录，请核对日期或稍后再试':'该日暂无此 Key ID 的官方记录，未变更配置。请核对日期或稍后再试')
 const id=crypto.randomUUID(),credential=await encryptCredential(env,owner,id,secret,context(channel,apiKeyId))
 const now=Date.now()
 // Replacing the binding invalidates old snapshots and outstanding GETs.
 const result=await db.batch([
  db.prepare(`INSERT INTO local_openai_billing(channel,owner,id,api_key_id,ciphertext,iv,key_version,tail,created)
   SELECT ?,?,?,?,?,?,?,?,? WHERE ${guard} AND EXISTS(SELECT 1 FROM local_image_channels WHERE id=? AND owner=?)
   AND NOT EXISTS(SELECT 1 FROM local_openai_billing WHERE owner=? AND api_key_id=? AND channel<>?)
   AND (? IS NULL OR EXISTS(SELECT 1 FROM local_openai_billing WHERE id=? AND owner=?))
   AND coalesce((SELECT id FROM local_openai_billing WHERE channel=?),'')=?
   ON CONFLICT(channel) DO UPDATE SET id=excluded.id,api_key_id=excluded.api_key_id,ciphertext=excluded.ciphertext,iv=excluded.iv,key_version=excluded.key_version,tail=excluded.tail,created=excluded.created,error=NULL,failed_day=NULL,next_at=0,lease_until=0 WHERE local_openai_billing.id=?`)
   .bind(channel,owner,id,apiKeyId,credential.ciphertext,credential.iv,credential.keyVersion,secret.slice(-4),now,...auth(),channel,owner,owner,apiKeyId,channel,reuse?.id??null,reuse?.id??null,owner,channel,existing?.id??'',existing?.id??''),
  db.prepare('DELETE FROM local_openai_days WHERE binding=? AND ?<>?').bind(id,existing?.api_key_id??'',apiKeyId),
  db.prepare('INSERT OR REPLACE INTO local_openai_days(binding,day,checked,summary) SELECT id,?,?,? FROM local_openai_billing WHERE id=?').bind(day,now,JSON.stringify(report),id)
 ])
 if(!result[0].meta.changes)conflict()
 return {}
}
