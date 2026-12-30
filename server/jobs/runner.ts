import {taskModule} from '../../shared/module-access'
import {userLimits} from '../providers/scheduling'
import {legacyCanvas} from '../commerce/mode'
import {canvasStep,interruptCanvas} from './commerce'
import {WashService} from '../photo-wash/service'
import {productInput} from '../image-analyses/http'
import {ImageAnalyses} from '../image-analyses/service'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {AuthService,publicUser} from '../auth/service'
import {validSessionSql,type UserRow} from '../auth/repository'
import {requireModule,accessFor} from '../auth/http'
import {FullNoteEdits} from '../full-note-edits/service'
import {ImageBatchService} from '../image-batches/service'
import {CopywritingService} from '../copywriting/service'
import {ImageCreationService} from '../image-creations/service'
import {generateCopy} from '../copywriting/http'
import {generateSingle} from '../image-creations/http'
import {generateVariants} from '../title-variants'
import {VideoService} from '../videos/service'
import {videoTerminal} from '../videos/schema'
import {captureNotifications} from '../notifications/service'
import {captureStep} from './capture'
import {diagnostic,recoverPhotoJob,tracePhoto} from './photo-reconcile'
import {runPhotoPairs} from './photo-pairs'
import {active,first,imageAhead,wake,type Job} from './queue'

interface Step {total?:number;done:number;failed:number;label:string;state:string;error?:string|null;result?:string;delay?:number}
async function step(env:Env,j:Job):Promise<Step>{
 const db=env.DB,user=j.user_id,session=j.session_id,id=j.result_id!,auth=new AuthService(env)
 const check=async()=>{
  const row=await db.prepare(`SELECT id,email,role,membership_tier,membership_expires_at,NULL card_premium_until,(SELECT mfa_secret_ciphertext IS NOT NULL FROM users WHERE id=member_access.id) AS mfa_secret_ciphertext FROM member_access WHERE id=? AND ${validSessionSql()}`)
   .bind(user,session,user,Date.now()).first<UserRow>()
  if(!row)throw new AuthError(401,'AUTH_REQUIRED','登录已失效，任务已停止')
  const actor={user:publicUser(row),sessionId:session}
  await requireModule(auth,actor,j.request_key.startsWith('edit-')&&JSON.parse(j.payload).workKind==='image'?'imageEdit':taskModule(j.kind,j.kind==='capture'&&!!JSON.parse(j.payload).hd))
  if(env.autoWash){
   try{await requireModule(auth,actor,'autoWash')}catch{env.autoWash=undefined}
  }
  return actor
 }
 if(j.kind==='commerce'&&j.dispatch_ref)return canvasStep(env,j,legacyCanvas(env)?undefined:await check())
 if(j.stop_requested&&j.kind!=='live'){
  // A stop can arrive while a lost worker still owns an in-flight image. Reconcile
  // the recorded call without executing another slot, even if this was the last image.
  if(j.kind==='images'||j.kind==='full-note'){
   const service=new ImageBatchService(env,user,session,j.kind)
   const batch=await service.get(id)
   if(batch.status==='active'&&!batch.items.some(i=>i.status==='running'))await service.cancel(id)
  }
  return {done:j.done,failed:j.failed,state:'stopped',label:'已停止'}
 }
 // A video job has its own lifecycle, cancellation and final settlement.
 if(j.kind==='live'){
  const rows=(await db.prepare('SELECT id,status,error_code FROM video_jobs WHERE user_id=? AND COALESCE(batch_id,id)=? ORDER BY output_index').bind(user,id).all<{id:string;status:string;error_code:string|null}>()).results
  if(!rows.length)throw new AuthError(404,'NOT_FOUND','视频任务不存在')
  const head=rows.find(r=>!videoTerminal(r.status))
  const done=rows.filter(r=>r.status==='succeeded').length,failed=rows.filter(r=>videoTerminal(r.status)).length-done
  if(head?.error_code==='VIDEO_BATCH_PAUSED')return {done,failed,state:'running',label:'连续两条交付异常，后续视频已暂停',delay:30}
  if(head?.status==='queued')await new VideoService(env).enqueue(head.id)
  return {done,failed,state:head?'running':failed?'failed':'done',label:head?'生成 Live 图 '+(done+failed+1)+' / '+j.total:failed?'请查看视频详情':'Live 图已生成',delay:5}
 }
 const actor=await check()
 if(j.kind==='full-note'){
  const plan=await db.prepare("SELECT c.period,json_extract(c.snapshot,'$.sku') sku,json_extract(c.snapshot,'$.brand.id') brand FROM content_plan_entries e JOIN content_plans c ON e.plan_id=c.id WHERE e.batch_id=? AND e.user_id=?").bind(id,user).first<{period:number;sku?:string;brand?:string}>()
  if(plan){
   const rights=await accessFor(auth,actor.user)
   if(!rights.includes(plan.period===30?'monthlyPlan':plan.period===7?'weeklyPlan':'planCreate')||plan.sku&&!rights.includes('productVariants')||plan.brand&&!rights.includes('brandBook'))throw new AuthError(403,'MODULE_FORBIDDEN','当前账号没有使用权限，未继续提交计划')
  }
 }
 const stopping=async()=>!!await db.prepare('SELECT stop_requested FROM studio_jobs WHERE id=?').bind(j.id).first<number>('stop_requested')
 if(await stopping())return {done:j.done,failed:j.failed,state:'stopped',label:'已停止'}
 if(j.kind==='commerce')return canvasStep(env,j,actor)
 if(j.kind==='wash'){
  const wash=new WashService(env,user,session)
  let batch=await wash.get(id)
  if(batch.leaseUntil>Date.now())return {state:'running',done:j.done,failed:j.failed,label:'等待上一张完成',delay:3}
  if(batch.items.some(i=>i.status==='pending')&&!await stopping())batch=await wash.next(id,batch.version,JSON.parse(j.payload).expectedPoints,j.id)
  const failed=batch.items.filter(i=>i.status==='failed').length
  const done=batch.items.filter(i=>i.status==='success'||i.status==='skipped').length
  const running=batch.items.some(i=>i.status==='pending')
  return {done,failed,state:running?'running':failed?'failed':'done',label:running?'正在处理第 '+(done+failed+1)+' 张':failed?'有未完成图片，可在洗图页重试':'处理完成，含跳过 '+batch.items.filter(i=>i.status==='skipped').length+' 张'}
 }
 if(j.kind==='vision'){
  const body=JSON.parse(j.payload),reverse=j.request_key.startsWith('reverse-')
  const input=reverse?{kind:'text' as const,capability:'vision' as const,reversePrompt:true,assetId:body.assetId,modelId:body.modelId,mappingVersion:body.mappingVersion,credentialVersion:body.credentialVersion,idempotencyKey:j.request_key}:await productInput(env,user,body)
  if(!reverse&&input.idempotencyKey!==body.fingerprint)throw new AuthError(409,'PRODUCT_CHANGED','商品依据已变更，请重新确认')
  if(!id)await auth.throttle('provider-calls',user,30,3600000)
  if(await stopping())return {done:0,failed:0,state:'stopped',label:'已停止'}
  const service=new ImageAnalyses(env,user,session)
  const r=id?await service.runs.get(id):await service.runs.execute(input)
  if(r.status==='submitted')return {done:0,failed:0,state:'running',label:'正在识图',result:r.id,delay:4}
  const ok=r.status==='succeeded'
  return {done:Number(ok),failed:Number(!ok),state:ok?'done':'failed',label:ok?'已完成，查看分析结果':'分析未成功，请核对记录',result:r.id,error:r.errorMessage}
 }
 if(j.kind==='capture')return captureStep(auth,actor,j,async()=>{await check()})
 if(j.kind==='images'||j.kind==='full-note'){
  const service=new ImageBatchService(env,user,session,j.kind)
  let batch=await service.get(id)
  // Each lane owns its own pending slots. Never infer a retry from a missing
  // response, including on redelivery after the worker lost its claim.
  const uncertain=()=>batch.items.some(i=>i.stage!=='copywriting'&&i.status==='unknown_provider_state')
  const halt=()=>!batch.input.independent&&uncertain()
  const copy=batch.items.find(i=>i.stage==='copywriting')
  const pending=!halt()&&batch.items.find(i=>i.stage!=='copywriting'&&i.status==='pending')
  if(batch.status==='active'&&!halt()&&(batch.input.independent||copy?.status==='pending')){
   const lanes:Promise<unknown>[]=[]
   if(copy?.status==='pending'&&!batch.input.independent){
    await db.prepare("UPDATE studio_jobs SET label=? WHERE id=? AND claim=? AND stop_requested=0")
     .bind(pending?'正在创作文案和配图':'正在创作文案',j.id,j.claim).run()
    lanes.push(service.execute(id,copy.id,true))
   }
   if(batch.input.independent&&(pending||copy?.status==='pending'))lanes.push(runPhotoPairs(env,j,service,async()=>{await requireModule(auth,actor,'autoWash')}))
   else if(pending&&pending.stage!=='image'&&!batch.items.some(i=>i.stage!=='copywriting'&&i.status==='running'))lanes.push(service.execute(id,pending.id,true))
   const results=await Promise.allSettled(lanes)
   for(const result of results)if(result.status==='rejected'){
    const e=result.reason
    if(e instanceof AuthError&&['PROVIDER_CAPACITY','BATCH_BUSY'].includes(e.code))continue
    throw e
   }
   batch=await service.get(id)
  }else if(batch.status==='active'&&!batch.items.some(i=>i.status==='running')&&pending){
   await db.prepare('UPDATE studio_jobs SET label=? WHERE id=? AND claim=?').bind(
    pending.stage==='image'?'正在生成第 '+(batch.summary.succeeded+batch.summary.failed+1)+' 张':pending.stage==='analysis'?'正在识别商品':'正在规划画面',j.id,j.claim).run()
   if(pending.stage!=='image')batch=await service.execute(id,pending.id,true)
   else{
    // A batch may share the three slots with earlier single shots. Stop at the next
    // analysis/plan barrier. Only take another slot after a confirmed completion.
    const remaining=batch.items.filter(i=>i.status==='pending')
    const barrier=remaining.findIndex(i=>i.stage!=='image')
    const ready=remaining.slice(0,barrier<0?undefined:barrier)
    const prior=await db.prepare(`SELECT ${imageAhead} AS n FROM studio_jobs j WHERE j.id=?`).bind(j.id).first<number>('n')
    const imageLimit=(await userLimits(env,j.user_id)).image
    const width=Math.min(ready.length,Math.max(0,imageLimit-(prior??0)))
    let blocked=false
    const start=Date.now()
    const take=async()=>{
     while(!blocked&&ready.length&&Date.now()-start<120000){
      if(await stopping())return
      const item=blocked?undefined:ready.shift()
      if(!item)return
      try{
       const next=await service.execute(id,item.id,true)
       if(next.status!=='active'||next.items.some(i=>i.stage!=='copywriting'&&i.status==='unknown_provider_state'))blocked=true
       const counts=next.items.filter(i=>i.status==='succeeded').length
       await db.prepare("UPDATE studio_jobs SET done=max(done,?),label=? WHERE id=? AND claim=? AND stop_requested=0")
        .bind(counts,'已出图 '+next.summary.succeeded+' 张，共 '+next.summary.total+' 张',j.id,j.claim).run()
       await wake(env,user)
      }catch(e){
       blocked=true
       if(e instanceof AuthError&&e.code==='PROVIDER_CAPACITY')return
       throw e
      }
     }
    }
    await db.prepare("UPDATE studio_jobs SET label=? WHERE id=? AND claim=?").bind('正在生成 '+width+' 张图片',j.id,j.claim).run()
    const workers=Array.from({length:width},take)
    // An earlier batch may return its last pictures while this batch is still
    // working. Do not wait for our own first slow picture to release another slot.
    if(width>0&&width<imageLimit&&ready.length){
     const grow=async()=>{
      while(!blocked&&ready.length&&workers.length<imageLimit&&Date.now()-start<120000){
       await new Promise(resolve=>setTimeout(resolve,1000))
       if(blocked||!ready.length)return
       const ahead=await db.prepare(`SELECT ${imageAhead} AS n FROM studio_jobs j WHERE j.id=?`).bind(j.id).first<number>('n')
       const limit=Math.min(imageLimit-(ahead??0),workers.length+ready.length)
       while(workers.length<limit){
        const work=take()
        void work.catch(()=>{blocked=true})
        workers.push(work)
       }
      }
     }
     // Retain rejected promises until all originally claimed siblings settle.
     for(const work of workers)void work.catch(()=>{blocked=true})
     try{await grow()}catch(err){blocked=true;await Promise.allSettled(workers);throw err}
    }
    const settled=await Promise.allSettled(workers)
    const rejected=settled.find(r=>r.status==='rejected')
    if(rejected)throw rejected.reason
    batch=await service.get(id)
    if(blocked&&batch.status==='active'&&!halt())return {state:'running',done:batch.items.filter(i=>i.status==='succeeded').length,failed:batch.summary.failed,label:'等待可用图片位',delay:2}
   }
  }
  const done=batch.items.filter(i=>i.status==='succeeded').length,failed=batch.items.filter(i=>!['running','pending','succeeded'].includes(i.status)).length
  if(halt()){
   if(batch.status==='active')await service.cancel(id)
   return {done,failed,state:'failed',label:uncertain()?'模型结果未确认，本轮已停止，请核对调用记录':'本轮已停止，请核对已生成的内容'}
  }
  const running=batch.status==='active'
  let label=running?(batch.input.independent?'等待可用位置，已出图 '+batch.summary.succeeded+' / '+batch.summary.total:'准备下一步'):failed?'已出图 '+batch.summary.succeeded+' / '+batch.summary.total+'，其余请核对记录':'已完成'
  if(uncertain())label='有图片提交状态待核对，未重复提交 · 已出图 '+batch.summary.succeeded+' / '+batch.summary.total
  const writing=batch.items.find(i=>i.stage==='copywriting')
  if(writing&&writing.status!=='succeeded'){
   const message=writing.status==='unknown_provider_state'?'文案结果待核对':writing.status==='failed'?'文案失败':'文案处理中'
   label=message+' · 已出图 '+batch.summary.succeeded+' / '+batch.summary.total
  }
  if(!running&&batch.summary.succeeded>0&&batch.status==='completed'&&(!batch.savedWork||batch.savedWork.automatic)&&(!writing||writing.status==='succeeded')){
   try{await service.saveWork(id,undefined,undefined,true)}catch{label='已生成，请核对作品保存状态'}
  }
  return {done,failed,label,state:running?'running':failed||batch.status!=='completed'?'failed':'done',delay:batch.items.some(i=>i.status==='running')?5:running?2:0}
 }
 const body=JSON.parse(j.payload)
 if(j.kind==='single')delete body.wash
 if(j.request_key.startsWith('edit-')){
  await db.prepare("UPDATE full_note_edits SET expires_at=MAX(expires_at,?) WHERE user_id=? AND id=? AND status='pending'").bind(Date.now()+3600000,user,id).run()
  const result=await new FullNoteEdits(env,user,session,body.workKind).execute(id,true)
  if(result.status==='running')return {done:0,failed:0,state:'running',label:'正在生成候选',delay:5}
  const ok=result.status==='succeeded'
  return {done:Number(ok),failed:Number(!ok),state:ok?'done':'failed',label:ok?'候选已生成，请在作品中确认采用':'修改未完成，请查看作品记录'}
 }
 const result=j.kind==='variants'?await generateVariants(auth,user,session,body):
  j.kind==='single'?await generateSingle(new ImageCreationService(env,user,session),body):
  await generateCopy(new CopywritingService(env,user,session),body,auth)
 const ok=result.status==='succeeded'
 return {done:Number(ok),failed:Number(!ok),result:result.id,state:ok?'done':'failed',label:ok?('autoSaveFailed' in result&&result.autoSaveFailed?'请核对作品保存状态':'已生成'):'生成未完成，请查看任务记录'}
}

export async function processJob(env:Env,id:string){
 const token=crypto.randomUUID()
 try{await executeTicket(env,id,token)}
 catch(e){
  // Also cover progress/finalization writes outside step(). Match this exact owner.
  const job=await env.DB.prepare("SELECT * FROM studio_jobs WHERE id=? AND claim=? AND kind IN ('images','full-note')")
   .bind(id,(env.APP_ENV==='local'&&env.localExecutorId?'local:'+env.localExecutorId+':':'')+token).first<Job>()
  if(!job)throw e
  const reason='调度写入 · '+diagnostic(e)
  await tracePhoto(env,job,'执行中断',reason)
  if(!await recoverPhotoJob(env,job,reason))throw e
 }
}
async function executeTicket(env:Env,id:string,token:string){
 const prefix=env.APP_ENV==='local'&&env.localExecutorId?'local:'+env.localExecutorId+':':''
 const now=Date.now(),claim=prefix+token,db=env.DB
 const owner=await db.prepare('SELECT user_id FROM studio_jobs WHERE id=?').bind(id).first<string>('user_id')
 if(!owner)return
 const limits=await userLimits(env,owner)
 const job=await db.prepare(`UPDATE studio_jobs AS j SET claim=?,lease_until=CASE WHEN kind='capture' THEN ? WHEN kind='commerce' AND json_extract(dispatch_ref,'$.pollOnly')=1 THEN ? ELSE ? END,updated_at=?,state='running',
  dispatch_ref=CASE WHEN kind='capture' THEN json_object('ordinal',(SELECT MIN(ordinal) FROM studio_job_notes WHERE job_id=j.id AND state='waiting')) ELSE dispatch_ref END,
  label=CASE WHEN state!='queued' THEN label WHEN request_key LIKE 'edit-%' THEN '正在生成候选'
    WHEN kind='wash' THEN '正在批量洗图' WHEN kind='vision' THEN '正在识图' WHEN kind='commerce' THEN '正在准备画布'
    WHEN kind='copywriting' THEN '正在生成文案' WHEN kind='single' THEN '正在生成图片'
    WHEN kind='variants' THEN '正在裂变标题' WHEN kind='capture' THEN '正在解析第 '||(done+1)||' 篇'
    ELSE '正在启动' END
  WHERE id=? AND ${active} AND lease_until<=? AND (kind!='capture' OR claim IS NULL) AND ${first}
  AND (j.stop_requested=1 OR (SELECT count(*) FROM studio_jobs t WHERE t.user_id=j.user_id AND t.kind=j.kind AND t.id!=j.id AND t.state='running' AND t.claim IS NOT NULL AND t.lease_until>?)<?)
  RETURNING *`)
 .bind(claim,now,now+180000,now+3600000,now,id,now,now,limits.jobs).first<Job>()
 if(!job){
  const waiting=await db.prepare("UPDATE studio_jobs SET dispatch_at=0 WHERE id=? AND state IN ('queued','running') AND claim IS NULL AND lease_until<=?").bind(id,now).run()
  if(waiting.meta.changes)await wake(env,owner,5,id)
  return
 }
 let result:Step
 try{
  if(job.kind==='vision')await db.prepare(`UPDATE studio_jobs SET dispatch_ref=json_object('operation',json_extract(payload,'$.operation')) WHERE id=?`).bind(id).run()
  if(job.kind==='live'){
   await db.prepare("UPDATE video_jobs SET deadline_at=MAX(deadline_at,?+(deadline_at-created_at)) WHERE user_id=? AND COALESCE(batch_id,id)=? AND status='queued' AND dispatched_at IS NULL AND NOT EXISTS (SELECT 1 FROM video_jobs b WHERE COALESCE(b.batch_id,b.id)=? AND b.dispatched_at IS NOT NULL)").bind(now,job.user_id,job.result_id,job.result_id).run()
  }
  if(job.kind==='images'||job.kind==='full-note')await db.prepare("UPDATE image_batches SET expires_at=MAX(expires_at,?) WHERE user_id=? AND id=? AND status='active'").bind(now+3600000,job.user_id,job.result_id).run()
  const pins=JSON.parse(job.prompt_pins??'{}')
  const choice=['images','full-note','single','commerce'].includes(job.kind)&&JSON.parse(job.payload).wash
  const scoped=Object.keys(pins).length||choice?{...env,promptPins:pins}:env
  if(choice)scoped.autoWash={choice,job:id,user:job.user_id,session:job.session_id,success:0,failed:0}
  result=await step(scoped,job)
  if(scoped.autoWash?.failed||choice&&!scoped.autoWash)result.label+=' · 洗图未完成，已保留原图'
  else if(scoped.autoWash?.success)result.label+=' · 已洗图'
 }catch(e){
  if(e instanceof AuthError&&e.code==='PROVIDER_CAPACITY'){
   await db.prepare("UPDATE studio_jobs SET claim=NULL,lease_until=0,dispatch_at=0,label='等待可用模型位置' WHERE id=? AND claim=?").bind(id,claim).run()
   await wake(env,job.user_id,2,job.id)
   return
  }
  if((job.kind==='images'||job.kind==='full-note')&&job.result_id){
   const reason=diagnostic(e)
   await tracePhoto(env,job,'调度异常',reason).catch(()=>console.warn('PHOTO_TRACE_FAILED',id))
   if(!(e instanceof AuthError)&&await recoverPhotoJob(env,job,reason)){
    await wake(env,job.user_id)
    return
   }
  }
  if(job.kind==='commerce')await interruptCanvas(env,job)
  const error=e instanceof AuthError?e.message:'执行结果未确认，请核对原记录'
  result={done:job.done,failed:Math.max(1,job.failed),label:'任务已停止',error,state:'failed'}
  if(job.request_key.startsWith('edit-'))await db.prepare("UPDATE full_note_edits SET status='cancelled',completed_at=? WHERE user_id=? AND id=? AND status='pending' AND provider_run_id IS NULL").bind(Date.now(),job.user_id,job.result_id).run()
  if((job.kind==='images'||job.kind==='full-note')&&job.result_id){
   const service=new ImageBatchService(env,job.user_id,job.session_id,job.kind)
   const batch=await service.get(job.result_id).catch(()=>null)
   if(batch){
    result.done=batch.items.filter(i=>i.status==='succeeded').length
    result.failed=batch.items.filter(i=>!['running','pending','succeeded'].includes(i.status)).length
    if(batch.status==='completed'&&result.done===batch.items.length&&result.done>0){
     result={done:result.done,failed:0,label:'已完成，已保留原结果',state:'done'}
    }else result.label='已出图 '+batch.summary.succeeded+' / '+batch.summary.total+'，请核对异常项'
    if(job.dispatch_ref&&result.state==='failed'&&JSON.parse(job.dispatch_ref).interruptions>=5){
     result.error='连续恢复未成功，已暂停自动提交，请联系管理员核对执行记录'
     result.label='自动恢复暂停 · 已出图 '+batch.summary.succeeded+' / '+batch.summary.total
    }
    if(!batch.input.independent||job.stop_requested)await service.cancel(job.result_id).catch(()=>{})
   }
  }
 }
 const ended=result.state!=='running'
 await db.prepare(`UPDATE studio_jobs SET
   total=COALESCE(?,total),
   state=CASE WHEN stop_requested=1 AND ? THEN 'stopped' WHEN ? AND json_extract(payload,'$.pause')=1 THEN 'paused' ELSE ? END,
   label=CASE WHEN stop_requested=1 AND ? THEN '已停止，已完成内容保留' WHEN ? AND json_extract(payload,'$.pause')=1 THEN '已暂停' ELSE ? END,done=?,failed=?,error=?,result_id=COALESCE(?,result_id),
   dispatch_ref=CASE WHEN kind IN ('images','full-note') AND ?='running' THEN NULL ELSE dispatch_ref END,
   payload=CASE WHEN ? AND kind!='capture' THEN '{}' ELSE payload END,claim=NULL,lease_until=0,dispatch_at=0,updated_at=? WHERE id=? AND claim=?`)
  .bind(result.total??null,Number(ended||!['commerce','live'].includes(job.kind)),Number(!ended&&job.kind==='capture'),result.state,Number(ended||!['commerce','live'].includes(job.kind)),Number(!ended&&job.kind==='capture'),result.label,result.done,result.failed,result.error??null,result.result??null,result.state,Number(ended),Date.now(),id,claim).run()
 if(ended)await captureNotifications(env,job.user_id).catch(()=>{})
 await wake(env,job.user_id,ended?0:result.delay??0,job.id)
}
