import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {cause,clock,imageGap,personalGap} from '../providers/image-dispatch'

const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
const busy=()=>new AuthError(409,'BATCH_BUSY','该图片已被领取或正在排队')
type Slot={stage:string;status:string;request_key:string;retry_count:number;stopped:number}
type Mark=(phase:string,detail?:string)=>Promise<void>

// A preparation slot counts only until the item is claimed. The two clocks survive
// early failure, worker changes and retries. No lock is held during remote generation.
export async function prepareImage<T>(env:Env,user:string,batch:string,item:string,work:(mark:Mark,key?:string)=>Promise<T>){
 const db=env.DB,token=crypto.randomUUID()
 let stage='读取单图任务',key:string|undefined
 const mark=async(name:string,detail='',at=Date.now())=>{
  stage=name
  try{
   await db.prepare('INSERT INTO image_item_events(item_id,batch_id,at,phase,detail) SELECT id,batch_id,?,?,? FROM image_batch_items WHERE id=? AND batch_id=? AND user_id=? AND stage=\'image\'')
    .bind(at,name,detail.slice(0,500),item,batch,user).run()
  }catch{console.warn('IMAGE_PREP_TRACE_UNAVAILABLE',item)}
 }
 const check=()=>db.prepare(`SELECT i.stage,i.status,i.request_key,i.retry_count,
  (b.status!='active' OR i.claim_id IS NOT NULL OR i.provider_run_id IS NOT NULL OR
   EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=b.id AND j.user_id=i.user_id AND j.stop_requested=1 AND j.state IN ('queued','running')) OR
   (i.retry_count=0 AND EXISTS(SELECT 1 FROM provider_runs p WHERE p.creation_item_id=i.id))) stopped
  FROM image_batch_items i JOIN image_batches b ON b.id=i.batch_id WHERE i.id=? AND i.batch_id=? AND i.user_id=?`).bind(item,batch,user).first<Slot>()
 for(let attempt=0;;attempt++){
  let leased=false,claimedAt=0
  try{
   const row=await check()
   if(!row||row.stage!=='image'||row.status!=='pending'){
    if(attempt)throw busy()
    return work(async()=>{})
   }
   if(row.stopped||key&&row.request_key!==key)throw busy()
   key=row.request_key
   await mark(attempt?'恢复领取':'等待领取','个人 2 秒 · 全局 1 秒 · 最多同时准备 4 张')
   const start=Date.now()
   for(;;){
    const claimed=await db.prepare(`INSERT INTO image_preparation(item_id,batch_id,user_id,token,started,expires)
     SELECT i.id,i.batch_id,i.user_id,?,${clock},${clock}+90000 FROM image_batch_items i
     WHERE i.id=? AND i.batch_id=? AND i.user_id=? AND i.request_key=? AND i.status='pending' AND i.claim_id IS NULL AND i.provider_run_id IS NULL
     AND NOT EXISTS(SELECT 1 FROM image_preparation WHERE started>${clock}-?)
     AND NOT EXISTS(SELECT 1 FROM image_preparation WHERE user_id=? AND started>${clock}-?)
     AND (SELECT count(*) FROM image_preparation a JOIN image_batch_items x ON a.item_id=x.id WHERE a.expires>${clock} AND x.status='pending' AND x.claim_id IS NULL)<4
     ON CONFLICT(item_id) DO UPDATE SET token=excluded.token,started=excluded.started,expires=excluded.expires
     WHERE image_preparation.expires<=${clock} RETURNING started`).bind(token,item,batch,user,key,imageGap,user,personalGap).first<{started:number}>()
    if(claimed){leased=true;claimedAt=claimed.started;break}
    if(Date.now()-start>30000)throw busy()
    const other=await db.prepare('SELECT 1 FROM image_preparation WHERE item_id=? AND expires>'+clock).bind(item).first()
    if(other)throw busy()
    const left=await db.prepare(`SELECT max(coalesce((SELECT max(started) FROM image_preparation WHERE user_id=?)+?,0),coalesce((SELECT max(started) FROM image_preparation)+?,0))-${clock} ms`).bind(user,personalGap,imageGap).first<number>('ms')
    await wait(Math.max(200,Math.min(personalGap,left??500))+20+Math.random()*100)
    const current=await check()
    if(!current||current.stopped||current.status!=='pending'||current.request_key!==key)throw busy()
   }
   await mark('领取单图','等待 '+(claimedAt-start)+' ms',claimedAt)
   const valid=await check()
   if(!valid||valid.stopped||valid.status!=='pending'||valid.request_key!==key)throw busy()
   return await work(mark,key)
  }catch(e){
   const reason=cause(e)
   await mark('准备异常',stage+' · '+reason)
   // Never infer permission from the error message alone. Re-read the durable slot
   // before retrying and keep its original request key on every attempt.
   if(attempt>=4||e instanceof AuthError||!/(SQLITE_BUSY|SQLITE_LOCKED|database (is |table is )?(busy|locked|unavailable)|overloaded|RESOURCE_QUEUE_TIMEOUT|timeout|connection reset|network connection lost|storage operation exceeded)/i.test(reason))throw e
   let state:Slot|null=null
   for(const delay of [0,150,450]){
    if(delay)await wait(delay)
    try{state=await check();break}catch{ /* No retry of work until the original slot is confirmed. */ }
   }
   if(!state||state.stage!=='image'||state.stopped||state.status!=='pending'||state.retry_count||key&&state.request_key!==key){
    await mark('停止恢复','原任务状态不明确或已有运行记录，禁止重发')
    throw e
   }
   key=state.request_key
  }finally{
   if(leased)await db.prepare('UPDATE image_preparation SET expires=0 WHERE item_id=? AND token=?').bind(item,token).run().catch(()=>{})
  }
  const delay=[1000,3000,8000,15000][attempt]+Math.floor(Math.random()*150)
  await mark('等待恢复','第 '+(attempt+1)+' 次 · '+delay+' ms 后重新核对')
  await wait(delay)
 }
}
