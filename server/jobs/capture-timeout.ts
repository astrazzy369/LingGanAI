import type {Env} from '../../src/worker/env'
import {noteId,noteUrl} from '../../src/shared/public-note'
import {digest} from '../auth/crypto'
import {AuthError} from '../auth/errors'
import {receipt,refund,type Receipt} from '../notes/hd-billing'
import {runtime} from '../providers/runtime'
import type {Job} from './queue'

export async function captureIdleMs(env:Env,hd:boolean){
 const {times:t}=await runtime(env)
 return Math.max(t.captureIdle,t.note,t.noteImage,hd?t.noteHd:0)*1000
}
export async function heartbeat(env:Env,job:Job,ms:number,operation?:string){
 const now=Date.now()
 const changed=await env.DB.prepare(`UPDATE studio_jobs SET updated_at=?,lease_until=?,
  dispatch_ref=CASE WHEN ? IS NULL THEN dispatch_ref ELSE json_set(dispatch_ref,'$.operation',?) END
  WHERE id=? AND user_id=? AND kind='capture' AND state='running' AND claim=?`)
  .bind(now,now+ms,operation??null,operation??null,job.id,job.user_id,job.claim).run()
 if(!changed.meta.changes)throw new AuthError(409,'CAPTURE_TIMEOUT','批量解析超时，已停止当前篇')
}

type Stale=Job & {updated_at:number;lease_until:number}
type Note={ordinal:number;url:string;state:string}
async function currentReceipt(env:Env,job:Stale,note:Note,operation?:string){
 if(operation)return env.DB.prepare('SELECT * FROM note_hd_receipts WHERE user_id=? AND operation=?').bind(job.user_id,operation).first<Receipt>()
 // Older workers did not record the operation. Resolve the exact original URL locally only.
 let href:string
 try{href=noteUrl(note.url).href}catch{return null}
 const id=noteId(href)||await env.DB.prepare('SELECT note_id FROM note_hd_aliases WHERE user_id=? AND link_hash=?')
  .bind(job.user_id,await digest(env.SESSION_PEPPER,'note-hd-alias',href)).first<string>('note_id')
 return id?receipt(env,job.user_id,id):null
}

// A lost task must never re-enter the paid path. Reconcile the same attempt and
// release this account's queue. The user can later retry only unfinished notes.
async function reconcile(env:Env,job:Stale,now:number){
 const db=env.DB,ref=JSON.parse(job.dispatch_ref||'{}'),hd=!!JSON.parse(job.payload).hd
 const ms=job.dispatch_ref&&job.lease_until>job.updated_at?job.lease_until-job.updated_at:await captureIdleMs(env,hd)
 if(job.updated_at+ms>now)return
 const notes=(await db.prepare('SELECT ordinal,url,state FROM studio_job_notes WHERE job_id=? ORDER BY ordinal').bind(job.id).all<Note>()).results
 const note=ref.ordinal!=null?notes.find(n=>n.ordinal===ref.ordinal):
  notes.filter(n=>n.state!=='waiting').length===job.done+job.failed?notes.find(n=>n.state==='waiting'):undefined
 const guard="id=? AND user_id=? AND kind='capture' AND state='running' AND claim=? AND updated_at=? AND lease_until=?"
 const args=[job.id,job.user_id,job.claim,job.updated_at,job.lease_until]
 const statements:ReturnType<typeof db.prepare>[]=[]
 let message='批量解析超时，已保留完成项，请核对后手动重试'
 if(note?.state==='waiting'){
  let row=hd?await currentReceipt(env,job,note,ref.operation):null
  if(row&&(row.state==='requesting'||row.state==='saving')){
   if(row.updated_at+ms>now)return
   await refund(env,row,'INTERRUPTED')
   const operation=row.operation
   row=await receipt(env,job.user_id,row.note_id)
   if(row?.operation!==operation)row=null
   if(row?.state==='requesting'||row?.state==='saving')return
  }
  const ready=row?.state==='ready'?row:null
  const charged=ready&&(ref.operation===ready.operation||!job.dispatch_ref&&ready.created_at>=job.updated_at)?ready.amount:0
  if(hd&&!ready)message=row?.state==='retry_files'?'图片转存超时，重试将优先复用已有结果':'高清解析超时，未自动重发。供应商结果未确认，请核对后再重试'
  statements.push(db.prepare(`UPDATE studio_job_notes SET state=?,error=?,charged=?,cached=?,
   post_id=COALESCE(?,post_id),url=CASE WHEN ? THEN '' ELSE url END,
   name=COALESCE((SELECT name FROM inspiration_posts WHERE id=? AND user_id=?),name)
   WHERE job_id=? AND ordinal=? AND state='waiting' AND EXISTS(SELECT 1 FROM studio_jobs WHERE ${guard})`)
   .bind(ready?'done':'failed',ready?null:message,charged,Number(ready&&!charged),ready?.post_id??null,Number(ready),ready?.post_id??null,job.user_id,job.id,note.ordinal,...args))
 }
 const done="(SELECT count(*) FROM studio_job_notes WHERE job_id=studio_jobs.id AND state='done')"
 const failed="(SELECT count(*) FROM studio_job_notes WHERE job_id=studio_jobs.id AND state='failed')"
 statements.push(db.prepare(`UPDATE studio_jobs SET done=${done},failed=${failed},claim=NULL,lease_until=0,dispatch_at=0,dispatch_ref=NULL,updated_at=?,
  state=CASE WHEN ${done}=total THEN 'done' WHEN stop_requested=1 THEN 'stopped' WHEN ${done}+${failed}<total THEN 'paused' ELSE 'failed' END,
  label=CASE WHEN ${done}=total THEN '已存入我导入的笔记' WHEN stop_requested=1 THEN '已停止' ELSE '解析超时，已保留完成项' END,
  error=CASE WHEN ${done}=total THEN NULL ELSE ? END WHERE ${guard}`).bind(now,message,...args))
 await db.batch(statements)
}
export async function recoverCaptures(env:Env,user?:string,id?:string){
 const now=Date.now()
 const rows=await env.DB.prepare(`SELECT * FROM studio_jobs WHERE state='running' AND kind='capture' AND claim IS NOT NULL
   AND (lease_until<=? OR dispatch_ref IS NULL) AND (? IS NULL OR user_id=?) AND (? IS NULL OR id=?) ORDER BY updated_at LIMIT 20`)
   .bind(now,user??null,user??null,id??null,id??null).all<Stale>()
 for(const row of rows.results)await reconcile(env,row,now)
}
export async function watchCapture(env:Env,token:string){
 const [id,claim]=token.split(':')
 const row=await env.DB.prepare("SELECT user_id,lease_until FROM studio_jobs WHERE kind='capture' AND state='running' AND claim=? AND id=?")
  .bind(claim,id).first<{user_id:string;lease_until:number}>()
 if(!row)return
 if(row.lease_until>Date.now()){
  await (env.CAPTURE_QUEUE??env.VIDEO_QUEUE)?.send({jobId:'capture-watch-'+token},{delaySeconds:Math.max(1,Math.ceil((row.lease_until-Date.now())/1000))})
  return
 }
 await recoverCaptures(env,row.user_id,id)
 // A newer receipt or a concurrent pause can defer reconciliation.
 if(await env.DB.prepare("SELECT 1 FROM studio_jobs WHERE id=? AND claim=? AND state='running'").bind(id,claim).first()){
  await (env.CAPTURE_QUEUE??env.VIDEO_QUEUE)?.send({jobId:'capture-watch-'+token},{delaySeconds:10})
 }
 return row.user_id
}
