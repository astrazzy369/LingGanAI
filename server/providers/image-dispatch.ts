import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'

export const imageGap=1000,personalGap=2000
export const clock="CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)"
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
export async function phase(env:Env,id:string,name:string,detail=''){
 try{
  await env.DB.prepare('INSERT INTO image_dispatch_events(run_id,at,phase,detail) VALUES(?,?,?,?)')
   .bind(id,Date.now(),name,detail.slice(0,500)).run()
 }catch{console.warn('DISPATCH_TRACE_UNAVAILABLE',id,name)}
}
// Only record diagnostic categories and known database errors, never request payloads.
export function cause(e:unknown){
 const err=e as {message?:string;code?:string;cause?:{message?:string}}
 const raw=[err?.code,err?.message,err?.cause?.message].join(' ')
 const code=raw.match(/\b(?:SQLITE_[A-Z_]+|D1_ERROR|RESOURCE_QUEUE_TIMEOUT|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b/g)?.join(' · ')
 const reason=raw.match(/database (?:is locked|is busy|table is locked)|too many requests|overloaded|connection reset|network connection lost|timeout|unique constraint failed|internal error|no such table|storage operation exceeded|database unavailable/i)?.[0]
 const kind=e instanceof TypeError?'TypeError':e instanceof RangeError?'RangeError':e instanceof SyntaxError?'SyntaxError':''
 const site=e instanceof Error?e.stack?.match(/(?:[a-zA-Z0-9_-]+\.(?:[cm]?js|ts):\d+:\d+)/)?.[0]:''
 return [code,reason,kind,site,e instanceof AuthError?e.code+' '+e.message:''].filter(Boolean).join(' · ')||'本地操作异常，未取得安全错误描述'
}
const stopped=new AuthError(409,'MODEL_NOT_SENT','任务状态已变化，未提交')
export const eligibleImage="p.status='submitted' AND p.deadline_at>? AND p.provider_request_id IS NULL AND NOT EXISTS(SELECT 1 FROM model_call_attempts a WHERE a.run_id=p.id) AND NOT EXISTS(SELECT 1 FROM model_receipts r WHERE r.run_id=p.id) AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=p.creation_batch_id AND j.user_id=p.user_id AND j.stop_requested=1 AND j.state IN ('running','queued'))"

// Serialise the instant of dispatch across workers, not the lifetime of the request.
// A short lease expires even if a process dies before handing off to fetch.
export class ImageDispatch {
 token=''
 stage='连接资源'
 sent=false
 constructor(readonly env:Env,readonly user:string,readonly id:string,readonly signal?:AbortSignal|null){}
 log(name:string,detail=''){return phase(this.env,this.id,name,detail)}
 async ready(){
  if(this.signal?.aborted)throw stopped
  const ok=await this.env.DB.prepare('SELECT 1 FROM provider_runs p WHERE id=? AND user_id=? AND '+eligibleImage)
   .bind(this.id,this.user,Date.now()).first()
  if(!ok)throw stopped
 }
 async lock(){
  this.stage='全局排队'
  await this.log('等待提交','个人 2 秒 · 全局 1 秒')
  const token=crypto.randomUUID(),start=Date.now()
  while(Date.now()-start<30000){
   if(this.signal?.aborted)throw stopped
   const row=await this.env.DB.prepare('UPDATE image_dispatch_gate SET token=?,available='+clock+'+5000 WHERE id=1 AND available<='+clock+' AND NOT EXISTS(SELECT 1 FROM image_personal_send WHERE user_id=? AND available>'+clock+') RETURNING id').bind(token,this.user).first()
   if(row){
    this.token=token
    await this.ready()
    await this.log('取得提交位','排队 '+(Date.now()-start)+' ms')
    return
   }
   const left=await this.env.DB.prepare('SELECT max(available,coalesce((SELECT available FROM image_personal_send WHERE user_id=?),0))-'+clock+' AS ms FROM image_dispatch_gate WHERE id=1').bind(this.user).first<number>('ms')
   await wait(Math.max(40,Math.min(600,left??100))+Math.random()*60)
  }
  throw new AuthError(429,'DISPATCH_BUSY','全局提交队列繁忙')
 }
 async release(){
  const token=this.token
  this.token=''
  if(!token)return
  try{
   const db=this.env.DB
   const unlock=db.prepare('UPDATE image_dispatch_gate SET token=NULL,available='+clock+'+? WHERE id=1 AND token=?')
    .bind(this.sent?imageGap:0,token)
   if(this.sent)await db.batch([
    db.prepare('INSERT INTO image_personal_send(user_id,available) SELECT ?,'+clock+'+? FROM image_dispatch_gate WHERE id=1 AND token=? ON CONFLICT(user_id) DO UPDATE SET available=excluded.available').bind(this.user,personalGap,token),
    unlock
   ])
   else await unlock.run()
  }catch{await this.log('释放异常','提交位等待租约到期')}
 }
 async execute<T>(work:()=>Promise<T>){
  for(let i=0;;i++){
   try{
    this.stage='核对原请求'
    await this.ready()
    this.stage='连接资源'
    await this.log(i?'恢复提交':'等待连接','第 '+(i+1)+' 次准备')
    return await work()
   }catch(e){
    if(this.sent){await this.log('提交后异常','已进入网络发送，禁止重发 · '+cause(e));throw e}
    await this.release()
    const why=cause(e)
    await this.log('提交前异常',this.stage+' · '+why)
    if(e===stopped||this.signal?.aborted||e instanceof AuthError&&![429,503].includes(e.status))throw e
    if(i>=4){
     await this.ready()
     throw new AuthError(429,'MODEL_NOT_SENT','提交准备多次失败，未发送')
    }
    const delay=[1000,3000,8000,15000][i]+Math.floor(Math.random()*150)
    await this.log('等待恢复',delay+' ms 后复查原请求')
    await wait(delay)
   }
  }
 }
}
