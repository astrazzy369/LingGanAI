import {diagnostic,tracePhoto} from './photo-reconcile'
import {userLimits} from '../providers/scheduling'
import type {Env} from '../../src/worker/env'
import {ImageBatchService} from '../image-batches/service'
import {AuthError} from '../auth/errors'
import {imageAhead,planAhead,wake,type Job} from './queue'

type Item={role:string|null;is_analysis:number;id:string;stage:'plan'|'image';group_index:number;status:string}

// Feed both lanes from durable item states. The provider INSERT enforces the
// account-wide maximum even if two workers see free capacity simultaneously.
export async function runPhotoPairs(env:Env,j:Job,service:ImageBatchService,authorizeWash:()=>Promise<void>){
 const limits=await userLimits(env,j.user_id)
 const db=env.DB,batchId=j.result_id!,until=Date.now()+120000
 const workers=new Map<string,Promise<void>>()
 const deferred=new Set<string>()
 let failure:unknown,interruption:unknown
 async function start(item:Item,overrides:Record<string,import('../../src/shared/photo-wash').WashChoice|null>){
  try{
   let executor=service
   if(item.stage==='image'&&Object.hasOwn(overrides,item.id)){
    const choice=overrides[item.id]
    const scoped={...env,autoWash:undefined} as Env
    if(choice){
     try{
      await authorizeWash()
      scoped.autoWash={choice,job:j.id,user:j.user_id,session:j.session_id,success:0,failed:0}
     }catch{/* Keep the original when wash permission is gone. */}
    }
    executor=new ImageBatchService(scoped,service.userId,service.sessionId,service.taskKind)
   }
   await executor.execute(batchId,item.id,true)
  }catch(e){
   if(e instanceof AuthError&&['PROVIDER_CAPACITY','BATCH_BUSY'].includes(e.code)){
    // Never resubmit an accepted call. Capacity refusals remain pending.
    deferred.add(item.id)
   }else{
    await tracePhoto(env,j,'单项异常',diagnostic(e),item.id)
    if(!(e instanceof AuthError)){
     // Let independent siblings finish. Do not mark a local preflight failure as a supplier refusal.
     const failures=await db.prepare("SELECT count(*) n FROM image_item_events WHERE item_id=? AND phase='单项异常' AND detail LIKE ?").bind(item.id,j.id+'%').first<number>('n')
     if((failures??0)<=4){deferred.add(item.id);interruption=e;return}
    }
    // Only fail an unclaimed slot. Submitted runs belong to reconciliation.
    deferred.add(item.id)
    await db.prepare("UPDATE image_batch_items SET status='failed',error_code=?,completed_at=? WHERE batch_id=? AND user_id=? AND id=? AND status='pending' AND provider_run_id IS NULL AND claim_id IS NULL")
     .bind(e instanceof AuthError?e.code:'IMAGE_EXECUTION_FAILED',Date.now(),batchId,j.user_id,item.id).run()
   }
  }
 }
 try{
  while((Date.now()<until||workers.size)&&!failure){
   const [head,rows]=await db.batch([
    db.prepare(`SELECT json_extract(payload,'$.retryWash') overrides,${planAhead} planners,${imageAhead} editors,
      (SELECT count(*) FROM image_batch_items c WHERE c.batch_id=j.result_id AND c.role='copywriting' AND c.status='succeeded') written FROM studio_jobs j
     WHERE j.id=? AND j.claim=? AND j.stop_requested=0 AND j.state='running'`).bind(j.id,j.claim),
    db.prepare(`SELECT id,role,stage,is_analysis,group_index,status FROM image_batch_items
     WHERE batch_id=? AND user_id=? ORDER BY ordinal`).bind(batchId,j.user_id)
   ])
   const priority=head.results[0] as {overrides:string|null;planners:number;editors:number;written:number}|undefined
   if(!priority)break
   const all=rows.results as Item[],items=all.filter(i=>!i.role)
   const overrides=JSON.parse(priority.overrides??'{}')
   function launch(item:Item){
    workers.set(item.id,start(item,overrides).catch(e=>{failure=e}).finally(()=>{workers.delete(item.id)}))
   }
   const copy=all.find(i=>i.role==='copywriting')
   if(copy?.status==='pending'&&!workers.has(copy.id)&&!deferred.has(copy.id))launch(copy)
   const analyses=items.filter(i=>i.is_analysis)
   const waiting=new Set(analyses.filter(i=>i.status!=='succeeded').map(i=>i.group_index))
   const needsPlan=new Set(items.filter(i=>i.stage==='plan').map(i=>i.group_index))
   const ready=new Set(items.filter(i=>!i.is_analysis&&i.stage==='plan'&&i.status==='succeeded').map(i=>i.group_index))
   const busy=(i:Item)=>i.status==='running'||workers.has(i.id)
   const remaining={plan:Math.max(limits.vision,limits.text)-priority.planners,image:limits.image-priority.editors}
   for(const item of items)if(busy(item))remaining[item.stage]--
   for(const item of items){
    if(item.status!=='pending'||workers.has(item.id)||deferred.has(item.id)||remaining[item.stage]<=0)continue
    if(item.stage==='plan'&&!item.is_analysis&&waiting.has(item.group_index))continue
    if(item.stage==='image'&&needsPlan.has(item.group_index)&&!ready.has(item.group_index))continue
    remaining[item.stage]--
    launch(item)
   }
   const wait=[...workers.values()]
   const planned=ready.size,completed=items.filter(i=>i.stage==='image'&&i.status==='succeeded').length
   await db.prepare(`UPDATE studio_jobs SET done=max(done,?),label=? WHERE id=? AND claim=? AND stop_requested=0`)
    .bind(analyses.length-waiting.size+planned+completed+priority.written,(analyses.length?'已识别 '+(analyses.length-waiting.size)+' 张 · ':'')+(needsPlan.size?'已规划 '+planned+' 张 · ':'')+'已出图 '+completed+' 张',j.id,j.claim).run()
   if(!wait.length)break
   // A different failed slot can be retried while a slow sibling is in flight.
   // Wake on a timer only when there is a reason to re-read the durable slots.
   const listen=all.some(i=>['failed','blocked','unknown_provider_state','cancelled'].includes(i.status))||
    ((priority.planners||priority.editors)&&items.some(i=>i.status==='pending'&&!workers.has(i.id)))
   let timer:ReturnType<typeof setTimeout>|undefined
   if(listen)wait.push(new Promise<void>(resolve=>{timer=setTimeout(resolve,1200)}))
   try{await Promise.race(wait)}finally{if(timer)clearTimeout(timer)}
   if(workers.size<wait.length-Number(!!listen))await wake(env,j.user_id)
  }
 }finally{await Promise.allSettled([...workers.values()])}
 if(failure)throw failure
 if(interruption)throw interruption
 return service.get(batchId)
}
