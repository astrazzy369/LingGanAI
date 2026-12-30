import {monitor} from './resource'
import {vendorNames} from '../../shared/model-billing'
import {AuthError} from '../auth/errors'
import {validSessionSql} from '../auth/repository'
import type {ActiveSession} from '../auth/service'
import type {Env} from '../../src/worker/env'

import {policy,initial,identity,personal,validateSchedule,type Schedule} from './scheduling'
const ledger='ops.capacity.shared.v2'
export const providers={...vendorNames,redfox:'RedFox'}
export const lanes={text:'文本',vision:'识图',image:'图片',video:'视频',hd:'高清解析',radar:'选品雷达'}
type Lane=keyof typeof lanes
type Caps=Partial<Record<Lane|'total'|'user',number>>
type Rules=Record<string,Caps>
type Lease={provider:string;model:string;credential:string;id:string;user:string;lane:Lane;until:number}
type Row={version:number;value_json:string}
export function columns(provider:string){
 return provider==='redfox'?['total','user','hd','radar'] as const:['total','user','text','vision','image','video'] as const
}
async function rules(env:Pick<Env,'DB'>){
 const row=await env.DB.prepare('SELECT version,value_json FROM system_settings WHERE key=?').bind(policy).first<Row>()
 const values:Rules=row?JSON.parse(row.value_json):{}
 const schedule=(values as unknown as {schedule?:Schedule}).schedule??initial()
 schedule.routes=(schedule.routes??[]).filter(route=>Object.hasOwn(providers,route.provider))
 schedule.basic??=initial().basic
 schedule.plus??=initial().plus
 schedule.server={...initial().server,...schedule.server}
 return {version:row?.version??0,values,schedule}
}
// A single CAS ledger makes cross-provider user limits atomic across processes.
async function active(env:Pick<Env,'DB'>,now:number){
 const row=await env.DB.prepare(`SELECT version,(SELECT json_group_array(json(j.value)) FROM json_each(s.value_json) j
 LEFT JOIN provider_runs p ON p.id=json_extract(j.value,'$.id')
 WHERE (p.status='submitted' AND p.deadline_at>?) OR (json_extract(j.value,'$.provider')='redfox' AND json_extract(j.value,'$.until')>?)) AS value_json
 FROM system_settings s WHERE key=?`).bind(now,now,ledger).first<Row>()
 return {version:row?.version??0,items:(row?JSON.parse(row.value_json):[]) as Lease[]}
}
export async function capacityReport(env:Pick<Env,'DB'>){
 const config=await rules(env),{items:all}=await active(env,Date.now())
 const jobs=(await env.DB.prepare(`SELECT cast(m.uid as text) uid,j.kind,j.state,j.label,j.created_at FROM studio_jobs j LEFT JOIN member_profiles m ON m.user_id=j.user_id WHERE j.state IN ('queued','running') ORDER BY j.seq LIMIT 100`).all<{uid:string;kind:string;state:string;label:string;created_at:number}>()).results
 const keys=(await env.DB.prepare("SELECT id,provider,name FROM provider_credentials WHERE provider='openai' AND status!='deleted' AND user_id IN (SELECT id FROM users WHERE role='admin') LIMIT 200").all<{id:string;provider:string;name:string}>()).results
 const people=(await env.DB.prepare("SELECT user_id,cast(uid as text) uid FROM member_profiles WHERE user_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(all.map(a=>a.user))).all<{user_id:string;uid:string}>()).results
 const usage=all.filter(item=>Object.hasOwn(providers,item.provider)).map(({provider,user,lane,model,credential})=>({provider,uid:people.find(p=>p.user_id===user)?.uid??(user?'未分配':'系统'),lane,model,credential}))
 const rows=await Promise.all(Object.entries(providers).map(async ([id,name])=>{
  const items=all.filter(i=>i.provider===id)
  return {id,name,limits:columns(id).map(key=>({key,label:key==='total'?'全部任务':key==='user'?'每位用户':lanes[key],
   limit:config.values[id]?.[key]??0,used:key==='user'?null:key==='total'?items.length:items.filter(x=>x.lane===key).length}))}
 }))
 return {metrics:monitor(),version:config.version,rows,schedule:config.schedule,usage,jobs,keys}
}
export async function saveCapacity(env:Pick<Env,'DB'>,s:ActiveSession,b:Record<string,unknown>){
 const values:Rules={},v=b.version,now=Date.now()
 const bad=()=>new AuthError(400,'INVALID_INPUT','并发上限应为 0–200 的整数')
 if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0||!b.values||typeof b.values!=='object')throw bad()
 for(const id of Object.keys(providers)){
  const row=(b.values as Rules)[id]
  values[id]={}
  for(const key of columns(id)){
   const n=row?.[key]
   if(typeof n!=='number'||!Number.isInteger(n)||n<0||n>200)throw bad()
   values[id][key]=n
  }
 }
 const schedule=b.schedule===undefined?(await rules(env)).schedule:validateSchedule(b.schedule as Schedule,providers)
 if(schedule.users.length){
  const found=await env.DB.prepare('SELECT count(*) n FROM member_profiles WHERE uid IN (SELECT CAST(value AS INTEGER) FROM json_each(?))').bind(JSON.stringify(schedule.users.map(r=>r.uid))).first<number>('n')
  if(found!==schedule.users.length)throw new AuthError(400,'INVALID_INPUT','UID 不存在或已重复')
 }
 const body=JSON.stringify({...values,schedule})
 const [result]=await env.DB.batch([
  env.DB.prepare(`INSERT INTO system_settings(key,value_json,created_at,updated_at)
 SELECT ?,?,?,? WHERE ${validSessionSql(true)} AND (?=0 OR EXISTS(SELECT 1 FROM system_settings WHERE key=?))
 ON CONFLICT(key) DO UPDATE SET version=version+1,value_json=excluded.value_json,updated_at=excluded.updated_at WHERE version=?`)
 .bind(policy,body,now,now,s.sessionId,s.user.id,now,v,policy,v),
 env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at)
 SELECT ?,?,'provider_concurrency_changed',?,?,?,? WHERE changes()=1`).bind(crypto.randomUUID(),s.user.id,policy,body,now,now+180*86400000)])
 if(!result.meta.changes)throw new AuthError(409,'VERSION_CONFLICT','并发配置已更新，请刷新后重试')
 return capacityReport(env)
}

export async function acquire(env:Pick<Env,'DB'>,provider:string,lane:Lane,user:string,id:string,timeout:number,signal?:AbortSignal,model='',credentialVersion=0){
 const start=Date.now(),key=ledger,who=await identity(env,user,provider,credentialVersion)
 if(!Object.hasOwn(providers,provider))throw new AuthError(400,'INVALID_PROVIDER','未识别的供应商')
 for(let attempt=0;;attempt++){
  const now=Date.now()
  if(signal?.aborted||attempt>=80||now-start>=Math.min(30000,timeout))throw new AuthError(429,'MODEL_NOT_SENT','供应商繁忙，本次未提交，请稍后再试')
  const config=await rules(env),cap=config.values[provider]??{}
  const {version,items}=await active(env,now)
  if(items.some(x=>x.id===id))return
  const full=blocked(config,items,provider,lane,user,who,model)
  if(!full){
   items.push({id,user,lane,until:now+timeout,provider,model,credential:who.credential})
   const saved=await env.DB.prepare(`INSERT INTO system_settings(key,value_json,created_at,updated_at)
    SELECT ?,?,?,? WHERE COALESCE((SELECT version FROM system_settings WHERE key=?),0)=?
    AND (?='redfox' OR EXISTS(SELECT 1 FROM provider_runs WHERE id=? AND user_id=? AND status='submitted' AND deadline_at>?))
    ON CONFLICT(key) DO UPDATE SET version=version+1,value_json=excluded.value_json,updated_at=excluded.updated_at WHERE version=?`)
    .bind(key,JSON.stringify(items),now,now,policy,config.version,provider,id,user,now,version).run()
   if(saved.meta.changes)return
   if(provider!=='redfox'&&!await env.DB.prepare("SELECT 1 FROM provider_runs WHERE id=? AND user_id=? AND status='submitted' AND deadline_at>?").bind(id,user,Date.now()).first())
    throw new AuthError(409,'MODEL_NOT_SENT','等待中的任务已结束，未提交')
  }
  const delay=full?Math.min(3000,400*2**Math.min(attempt,3)):40+Math.random()*100
  await new Promise(r=>setTimeout(r,Math.min(delay,Math.max(0,start+Math.min(timeout,30000)-Date.now()))))
 }
}
export async function redfoxSlot(env:Pick<Env,'DB'>,lane:'hd'|'radar',timeout:number,user=''){
 const id=crypto.randomUUID()
 await acquire(env,'redfox',lane,user,id,timeout)
 return async()=>{await env.DB.prepare(`UPDATE system_settings SET value_json=(SELECT json_group_array(json(value)) FROM json_each(value_json) WHERE json_extract(value,'$.id')!=?),version=version+1 WHERE key=?`).bind(id,ledger).run().catch(()=>console.warn('REDFOX_SLOT_EXPIRY'))}
}

function atLimit(cap:Caps,items:Lease[],lane:Lane,user:string){
 return (cap.total&&items.length>=cap.total)||(cap.user&&items.filter(x=>x.user===user).length>=cap.user)||
   (cap[lane]&&items.filter(x=>x.lane===lane).length>=cap[lane]!)
}
function blocked(config:Awaited<ReturnType<typeof rules>>,items:Lease[],provider:string,lane:Lane,user:string,who:Awaited<ReturnType<typeof identity>>,model:string){
 const own=items.filter(x=>x.provider===provider),pool=items.filter(x=>x.lane===lane)
 if(atLimit(config.values[provider]??{},own,lane,user)||pool.length>=config.schedule.server[lane])return true
 if(user&&pool.filter(x=>x.user===user).length>=personal(config.schedule,who)[lane])return true
 return config.schedule.routes.some(r=>r.provider===provider&&(!r.model||r.model===model)&&(!r.credential||r.credential===who.credential)&&
  own.filter(x=>(!r.model||x.model===r.model)&&(!r.credential||x.credential===r.credential)).length>=r.limit)
}
export async function capacityBefore(env:Pick<Env,'DB'>,provider:string,user:string,lane:Lane,model='',version=0){
 const config=await rules(env),who=await identity(env,user,provider,version)
 return {limit:personal(config.schedule,who)[lane],full:blocked(config,(await active(env,Date.now())).items,provider,lane,user,who,model)}
}
export async function videoFull(env:Env,provider:string,user:string,model='',version=0){
 return (await capacityBefore(env,provider,user,'video',model,version)).full
}
