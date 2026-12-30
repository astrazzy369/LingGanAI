import {readAutoWash} from '../photo-wash/automatic'
import {legacyCanvas,canvasError} from '../commerce/mode'
import {workspace} from '../commerce/runtime/index.mjs'
import type {Env} from '../../src/worker/env'
import type {ActiveSession} from '../auth/service'
import {AuthService} from '../auth/service'
import {accessFor} from '../auth/http'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {userLimits} from '../providers/scheduling'
import {catalog} from '../commerce/billing'
import {enqueueTool,type Job} from './queue'
import {stopJob} from './control'

export async function submitCanvas(env:Env,user:string,session:string,path:string,profile:string,bytes:Uint8Array){
 if(!['api/start','api/run-flow','api/batch-start','api/compose','api/pipeline','api/script'].includes(path))return
 const raw=new TextDecoder().decode(bytes)
 let body
 try{body=JSON.parse(raw)}catch{throw new AuthError(400,'CANVAS_INPUT','画布参数无效')}
 if(!body||typeof body!=='object')throw new AuthError(400,'CANVAS_INPUT','画布参数无效')
 if(path==='api/pipeline'&&(body.stop||!body.confirm))return
 if(path==='api/compose'&&!body.confirm&&!body.resume)return
 if(path==='api/script'&&!body.confirm&&body.engine!=='local')return
 const wash=await readAutoWash(env,user,body.wash)
 delete body.wash
 const key=await digest(env.SESSION_PEPPER,'studio-canvas',JSON.stringify([path,body,profile]))
 const prior=await env.DB.prepare("SELECT id,state,seq FROM studio_jobs WHERE user_id=? AND kind='commerce' AND substr(request_key,1,?)=? ORDER BY seq DESC LIMIT 1").bind(user,key.length+10,'commerce-'+key+'-').first<{id:string;state:string;seq:number}>()
 if(prior&&['queued','running'].includes(prior.state))return {queueId:prior.id}
 return enqueueTool(env,user,session,'commerce',key+'-'+(prior?.seq||0),{path,body,profile,wash})
}

type Ref={runs?:string[];pipeline?:string;board?:string;target?:string;starting?:boolean;script?:boolean}
const unavailable=()=>new AuthError(409,'CANVAS_TASK','未确认画布执行结果，请在原项目核对，系统不会重复提交')
export async function canvasStep(env:Env,j:Job,actor?:Pick<ActiveSession,'user'|'sessionId'>){
 if(!legacyCanvas(env)){
  if(!actor)throw unavailable()
  try{return await integratedStep(env,j,actor)}catch(e){canvasError(e)}
 }
 const db=env.DB,user=j.user_id
 let ref:Ref=j.dispatch_ref?JSON.parse(j.dispatch_ref):{}
 if(!j.dispatch_ref){
  if(!actor)throw unavailable()
  const {path,body,profile}=JSON.parse(j.payload)
  const modules=await accessFor(new AuthService(env),actor.user),live=modules.includes('live')
  const identity={modules,user,session:j.session_id,live,ticket:j.id}
  const {summary:models}=await catalog(env,identity)
  if(models.profile!==profile)throw new AuthError(409,'CANVAS_QUOTE_CHANGED','模型或费率已变更，请返回画布重新核对')
  const origin=env.COMMERCE_URL||''
  const instance=await db.prepare('SELECT instance FROM commerce_storage WHERE id=1').first<string>('instance')
  if(!origin||!env.COMMERCE_TOKEN||!instance)throw unavailable()
  const level=actor.user.role==='admin'?'editor':['standard','premium'].includes(actor.user.membershipTier??'basic')?'member':'guest'
  const claim=await db.prepare("UPDATE studio_jobs SET dispatch_ref=?,label='正在启动画布' WHERE id=? AND claim=? AND stop_requested=0 AND dispatch_ref IS NULL").bind(JSON.stringify({starting:true}),j.id,j.claim).run()
  if(!claim.meta.changes)throw unavailable()
  const response=await fetch(origin+'/'+path,{method:'POST',redirect:'manual',headers:{
   'Content-Type':'application/json','X-Commerce-DB':instance,'X-Lab-Operator':env.COMMERCE_TOKEN,
   'X-Commerce':btoa(encodeURIComponent(JSON.stringify({...identity,level,models})))
  },body:JSON.stringify(body)})
  const result=await response.json() as any
  if(!response.ok)throw new AuthError(409,'CANVAS_FAILED',typeof result?.message==='string'?result.message:'画布未接受任务，请重新核对')
  if(path==='api/batch-start'){
   const list=await db.prepare("SELECT id FROM commerce_runs WHERE owner=? AND json_extract(doc,'$.key')=?").bind(user,result.token).all<{id:string}>()
   ref={runs:list.results.map(r=>r.id)}
  }else if(path==='api/pipeline')ref={pipeline:body.id}
  else if(path==='api/compose')ref={board:body.id,target:body.target}
  else if(path==='api/script')ref={script:true}
  else ref={runs:result.running?[result.running]:[]}
  const saved=await db.prepare("UPDATE studio_jobs SET dispatch_ref=?,response_json=?,payload=CASE WHEN json_type(payload,'$.wash')='object' THEN json_object('wash',json_extract(payload,'$.wash')) ELSE '{}' END WHERE id=? AND claim=? RETURNING stop_requested").bind(JSON.stringify(ref),JSON.stringify(result),j.id,j.claim).first<{stop_requested:number}>()
  if(saved?.stop_requested)await stopJob(env,user,j.id)
 }
 if(ref.starting)throw unavailable()
 let total=1,done=0,failed=0,busy=false
 if(ref.pipeline){
  const p=await db.prepare('SELECT status,progress,total FROM commerce_pipelines WHERE board=? AND owner=?').bind(ref.pipeline,user).first<{status:string;progress:number;total:number}>()
  if(!p)throw unavailable()
  total=p.total;done=p.progress;busy=['running','stopping'].includes(p.status);failed=Number(!busy&&p.status!=='complete')
 }else if(ref.board){
  const status=await db.prepare("SELECT e.status FROM commerce_outputs o JOIN commerce_edits e ON e.key=o.job WHERE e.owner=? AND o.board=? AND o.target=? ORDER BY e.created DESC LIMIT 1").bind(user,ref.board,ref.target).first<string>('status')
  busy=status==='pending';done=Number(status==='complete');failed=Number(!busy&&!done)
 }else if(ref.runs?.length){
  const rows=await db.prepare("SELECT json_array_length(doc,'$.plan.list') n,json_array_length(doc,'$.completed') done,json_extract(doc,'$.state') state FROM commerce_runs WHERE owner=? AND id IN (SELECT value FROM json_each(?))").bind(user,JSON.stringify(ref.runs)).all<{n:number;done:number;state:string}>()
  if(rows.results.length!==ref.runs.length)throw unavailable()
  total=0
  for(const row of rows.results){total+=row.n;done+=row.done;busy ||= row.state==='running';failed+=Number(['partial','stopped'].includes(row.state))}
 }else done=1
 return {total,done,failed,state:busy?'running':failed?'failed':'done',label:busy?'画布正在制作':failed?'请核对画布未完成项':'画布制作完成',delay:3}
}

type Progress={integrated:true;pending?:string;keys?:string[];profile:string;runs?:string[];board?:string;pipeline?:string;targets?:string[]}
async function integratedStep(env:Env,j:Job,actor:Pick<ActiveSession,'user'|'sessionId'>){
 const db=env.DB,user=j.user_id
 const modules=await accessFor(new AuthService(env),actor.user),live=modules.includes('live')
 const identity={modules,user,session:j.session_id,live,ticket:j.id}
 const {summary:models}=await catalog(env,identity)
 const level=actor.user.role==='admin'?'editor':['standard','premium'].includes(actor.user.membershipTier??'basic')?'member':'guest'
 // A board's first step only validates the signed plan and writes its
 // checkpoint. With that marker alone there cannot be a submitted node.
 const input=JSON.parse(j.payload)
 const starting=j.dispatch_ref==='{"starting":true}'&&['api/compose','api/pipeline'].includes(input.path)
 const ref:Progress=j.dispatch_ref&&!starting?JSON.parse(j.dispatch_ref):{integrated:true,profile:input.profile}
 if(!ref.integrated)throw unavailable()
 if(ref.profile!==models.profile&&!j.stop_requested)throw new AuthError(409,'CANVAS_QUOTE_CHANGED','模型或费率已变更，请返回画布重新核对')
 const service=workspace(env,{...identity,level,models,limits:await userLimits(env,user)},ref,()=>db.prepare(
  "UPDATE studio_jobs SET dispatch_ref=? WHERE id=? AND user_id=? AND claim=?"
 ).bind(JSON.stringify(ref),j.id,user,j.claim))
 if(!j.dispatch_ref||starting){
  const {path,body}=input
  const claim=await db.prepare("UPDATE studio_jobs SET dispatch_ref=?,label='正在启动画布' WHERE id=? AND claim=? AND stop_requested=0 AND dispatch_ref IS ?").bind('{"starting":true}',j.id,j.claim,j.dispatch_ref).run()
  if(!claim.meta.changes)throw unavailable()
  const result=await service.post(path,body)
  const saved=await db.prepare("UPDATE studio_jobs SET dispatch_ref=?,response_json=?,payload=CASE WHEN json_type(payload,'$.wash')='object' THEN json_object('wash',json_extract(payload,'$.wash')) ELSE '{}' END WHERE id=? AND claim=? RETURNING stop_requested").bind(JSON.stringify(ref),ref.board?null:JSON.stringify(result),j.id,j.claim).first<{stop_requested:number}>()
  if(!saved)throw unavailable()
  if(saved.stop_requested)await stopJob(env,user,j.id)
  if(ref.targets||ref.runs?.length)return {state:'running',total:ref.targets?.length||ref.runs!.length,done:0,failed:0,label:'已准备画布任务',delay:0}
 }
 const result=await service.advance(j.done,!!j.stop_requested)
 // A single node has no pipeline to poll. Deliver the refreshed board only after completion.
 const response=ref.board&&result.state==='done'?JSON.stringify({board:await service.get('api/boards/'+ref.board,new Request('https://commerce.internal/'))}):null
 await db.prepare('UPDATE studio_jobs SET dispatch_ref=?,response_json=COALESCE(?,response_json) WHERE id=? AND claim=?').bind(JSON.stringify(ref),response,j.id,j.claim).run()
 return result
}

// Release project locks after a session expires or the admin changes a model mid-run.
export async function interruptCanvas(env:Env,j:Job){
 if(legacyCanvas(env))return
 const db=env.DB
 const record=await db.prepare('SELECT dispatch_ref FROM studio_jobs WHERE id=? AND claim=? AND user_id=?').bind(j.id,j.claim,j.user_id).first<string>('dispatch_ref')
 if(!record)return
 const ref=JSON.parse(record) as Progress
 if(!ref.integrated)return
 if(ref.pending)await db.prepare("UPDATE commerce_edits SET status='unknown' WHERE key=? AND owner=? AND status='pending'").bind(ref.pending,j.user_id).run()
 if(ref.keys?.length)await db.prepare("UPDATE commerce_edits SET status='unknown' WHERE key IN (SELECT value FROM json_each(?)) AND owner=? AND status='pending'").bind(JSON.stringify(ref.keys),j.user_id).run()
 if(ref.pipeline)await db.prepare("UPDATE commerce_pipelines SET status='stopped',detail='制作中断，请核对原任务' WHERE board=? AND owner=? AND status IN ('running','stopping')").bind(ref.pipeline,j.user_id).run()
 if(ref.runs?.length){
  const ids=JSON.stringify(ref.runs)
  await db.batch([
   db.prepare("UPDATE commerce_projects SET doc=json_set(doc,'$.running',NULL,'$.processing',NULL,'$.state','partial','$.revision',json_extract(doc,'$.revision')+1) WHERE owner=? AND json_extract(doc,'$.running') IN (SELECT value FROM json_each(?))").bind(j.user_id,ids),
   db.prepare("UPDATE commerce_runs SET doc=json_set(doc,'$.state','partial') WHERE owner=? AND id IN (SELECT value FROM json_each(?)) AND json_extract(doc,'$.state')='running'").bind(j.user_id,ids)
  ])
 }
}
