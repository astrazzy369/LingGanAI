import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {wake,active,type Job} from './queue'

// Do not invalidate a lease or a submitted provider run. Only withdraw unclaimed work.
export async function stopJob(env:Env,user:string,id:string,expected?:'queued'|'running'){
 const db=env.DB,now=Date.now()
 const job=await db.prepare('SELECT * FROM studio_jobs WHERE id=? AND user_id=?').bind(id,user).first<Job>()
 if(!job)throw new AuthError(404,'NOT_FOUND','任务不存在')
 const guard="EXISTS(SELECT 1 FROM studio_jobs WHERE id=? AND user_id=? AND stop_requested=1)"
 const statements=[db.prepare(`UPDATE studio_jobs SET stop_requested=1,updated_at=?,dispatch_at=0,
  label=CASE WHEN state='queued' THEN '已取消排队' ELSE '停止中，等待当前项结束' END,
  payload=CASE WHEN state='queued' AND kind!='capture' THEN '{}' ELSE payload END,
  state=CASE WHEN state='queued' THEN 'cancelled' ELSE state END
  WHERE user_id=? AND id=? AND ${active} AND stop_requested=0 AND (? IS NULL OR state=?)`).bind(now,user,id,expected??null,expected??null)]
 const source=job.result_id
 if(job.kind==='live')statements.push(db.prepare(`UPDATE video_jobs SET status='cancelled',error_code='VIDEO_CANCELLED',updated_at=?,completed_at=?
   WHERE user_id=? AND COALESCE(batch_id,id)=? AND status='queued' AND ${guard}`).bind(now,now,user,source,id,user),
  db.prepare("UPDATE provider_runs SET status='superseded',error_code='VIDEO_CANCELLED',completed_at=?,updated_at=? WHERE user_id=? AND status='submitted' AND id IN (SELECT id FROM video_jobs WHERE user_id=? AND COALESCE(batch_id,id)=? AND status='cancelled')").bind(now,now,user,user,source))
 if(job.kind==='images'||job.kind==='full-note'){
  statements.push(db.prepare(`UPDATE image_batches SET status='cancelled',updated_at=? WHERE user_id=? AND id=? AND status='active'
   AND ${guard} AND NOT EXISTS(SELECT 1 FROM image_batch_items WHERE batch_id=? AND status='running')`).bind(now,user,source,id,user,source))
  statements.push(db.prepare(`UPDATE image_batch_items SET status='cancelled',completed_at=? WHERE user_id=? AND batch_id=? AND status='pending' AND ${guard}`).bind(now,user,source,id,user))
 }
 if(job.request_key.startsWith('edit-'))statements.push(db.prepare(`UPDATE full_note_edits SET status='cancelled',completed_at=?
  WHERE user_id=? AND id=? AND status='pending' AND provider_run_id IS NULL AND ${guard}`).bind(now,user,source,id,user))
 if(job.kind==='commerce'){
  // Only signal projects owned by this dispatched ticket, never a later run on the same board.
  const dispatched="EXISTS(SELECT 1 FROM studio_jobs WHERE id=? AND user_id=? AND state='running' AND stop_requested=1 AND dispatch_ref IS NOT NULL)"
  statements.push(db.prepare(`UPDATE commerce_projects SET doc=json_set(doc,'$.stop',json('true')) WHERE owner=? AND json_extract(doc,'$.running') IN
   (SELECT value FROM json_each((SELECT json_extract(dispatch_ref,'$.runs') FROM studio_jobs WHERE id=?))) AND ${dispatched}`).bind(user,id,id,user))
  statements.push(db.prepare(`UPDATE commerce_pipelines SET status='stopping',detail='当前节点结束后停止' WHERE owner=? AND status='running'
   AND board=(SELECT json_extract(dispatch_ref,'$.pipeline') FROM studio_jobs WHERE id=?) AND ${dispatched}`).bind(user,id,id,user))
 }
 const [updated]=await db.batch(statements)
 if(!updated.meta.changes&&!job.stop_requested)throw new AuthError(409,'TASK_CHANGED','任务状态已变化，请刷新队列后确认')
 await wake(env,user)
}
