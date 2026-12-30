import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
export const defaults={
 server:{text:15,vision:10,image:10,video:6,hd:5,radar:2,wash:2,washProcess:2,network:12,imageDownload:4,videoDownload:2,thumbnail:2,ffmpeg:1,poll:4,workers:8,cpu:85,memory:85},
 basic:{text:1,vision:1,image:1,video:1,hd:1,radar:1,wash:1,jobs:1,queue:3},
 plus:{text:1,vision:2,image:2,video:1,hd:1,radar:1,wash:1,jobs:2,queue:6},
 standard:{text:1,vision:2,image:2,video:1,hd:1,radar:1,wash:1,jobs:3,queue:10},
 premium:{text:3,vision:4,image:4,video:2,hd:3,radar:2,wash:2,jobs:5,queue:20},
 admin:{text:5,vision:6,image:6,video:3,hd:5,radar:3,wash:2,jobs:5,queue:50}
}
export type Limits=typeof defaults.standard
export type Schedule=typeof defaults & {
 users:{uid:string;until:number;limits:Limits}[]
 routes:{provider:string;model:string;credential:string;limit:number}[]
}
export const initial=():Schedule=>({...structuredClone(defaults),users:[],routes:[]})
type DB=Pick<Env,'DB'>
export const policy='ops.provider-concurrency.v1'
export function validateSchedule(s:Schedule,providers:Record<string,string>){
 const bad=()=>{throw new AuthError(400,'INVALID_INPUT','请检查并发数、UID、渠道和有效期，规则不能重复')}
 const int=(n:number,max=200)=>{if(!Number.isSafeInteger(n)||n<1||n>max)bad()}
 const limits=(row:Limits|Schedule['server'],template:object)=>{
  if(!row||Object.keys(row).sort().join()!==Object.keys(template).sort().join())bad()
  for(const [k,v] of Object.entries(row))int(v,['ffmpeg','washProcess','thumbnail'].includes(k)?8:k==='workers'?100:['cpu','memory'].includes(k)?95:200)
 }
 for(const k of ['basic','plus','standard','premium','admin','server'] as const)limits(s[k],defaults[k])
 if(!Array.isArray(s.users)||!Array.isArray(s.routes)||s.users.length>100||s.routes.length>100)bad()
 const seen=new Set<string>()
 for(const r of s.users){
  if(!r||typeof r.uid!=='string'||!/^\d{1,16}$/.test(r.uid)||seen.has(r.uid)||!Number.isSafeInteger(r.until)||r.until<0)bad()
  limits(r.limits,defaults.standard);seen.add(r.uid)
 }
 for(const r of s.routes){
  if(!r||!Object.hasOwn(providers,r.provider)||typeof r.model!=='string'||typeof r.credential!=='string'||(!r.model&&!r.credential)||r.model.length>160||r.credential.length>100)bad()
  int(r.limit)
  const key=JSON.stringify([r.provider,r.model,r.credential]);if(seen.has(key))bad();seen.add(key)
 }
 return s
}
export async function identity(env:DB,user:string,provider='',version=0){
 if(!user)return {uid:'',tier:'admin' as const,credential:''}
 const row=await env.DB.prepare(`SELECT coalesce(cast(m.uid as text),'') uid,
 CASE WHEN u.role='admin' THEN 'admin' ELSE u.membership_tier END tier,
 coalesce(
 (SELECT id FROM provider_credentials WHERE user_id=u.id AND provider=? AND version=? LIMIT 1),'') credential
 FROM member_access u LEFT JOIN member_profiles m ON m.user_id=u.id WHERE u.id=?`).bind(provider,version,user).first<{uid:string;tier:'basic'|'plus'|'standard'|'premium'|'admin';credential:string}>()
 return row??{uid:'',tier:'standard' as const,credential:''}
}
export function personal(s:Schedule,i:Awaited<ReturnType<typeof identity>>){
 return s.users.find(r=>r.uid===i.uid&&(!r.until||r.until>Date.now()))?.limits??s[i.tier]??defaults[i.tier]
}
export async function userLimits(env:DB,user:string){
 const data=await env.DB.prepare('SELECT value_json FROM system_settings WHERE key=?').bind(policy).first<string>('value_json')
 return personal(data?JSON.parse(data).schedule??initial():initial(),await identity(env,user))
}
// Evaluate the queue limit inside the same write transaction that reserves a plan slot.
export const queueRoom="(SELECT count(*) FROM studio_jobs WHERE user_id=? AND kind=? AND state IN ('queued','running') AND state='queued') < ?"
export async function checkQueue(env:DB,user:string,kind:string){
 const limits=await userLimits(env,user)
 const n=await env.DB.prepare("SELECT count(*) n FROM studio_jobs WHERE user_id=? AND kind=? AND state='queued'").bind(user,kind).first<number>('n')
 if((n??0)>=limits.queue)throw new AuthError(429,'QUEUE_FULL','该功能排队已满，请先完成或取消已有任务')
}
