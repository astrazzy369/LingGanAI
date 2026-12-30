import {checkQueue} from '../providers/scheduling'
import {promptPinsSql} from '../prompts/photography'
export const canvasPinsSql="(SELECT json_object('@canvasSkills',active) FROM canvas_skill_state WHERE id=1)"
import {recoverCaptures} from './capture-timeout'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'

export type JobKind='capture'|'images'|'full-note'|'single'|'copywriting'|'variants'|'live'|'wash'|'vision'|'commerce'
export interface Job {
 prompt_pins?:string;id:string;user_id:string;session_id:string;kind:JobKind;payload:string;task_id:string|null;request_key:string
 stop_requested:number;dispatch_ref:string|null;result_id:string|null;seq:number;state:string;claim:string;created_at:number;total:number;done:number;failed:number
}
export function requireQueue(env:Env){
 if(!env.VIDEO_QUEUE)throw new AuthError(503,'QUEUE_UNAVAILABLE','后台任务服务暂不可用，请稍后再试')
}
// Insert together with the source batch. A rejected INSERT must not leave a queue ticket.
export function batchTicket(env:Env,user:string,session:string,kind:'images'|'full-note'|'live',id:string,total:number,wash?:import('../../src/shared/photo-wash').WashChoice){
 const table=kind==='live'?'video_jobs':'image_batches'
 return env.DB.prepare(`INSERT INTO studio_jobs(id,user_id,session_id,kind,task_id,request_key,result_id,total,created_at,updated_at,prompt_pins,payload)
  SELECT ?,user_id,?,?,task_id,?,?,?,created_at,created_at,${promptPinsSql},? FROM ${table} WHERE user_id=? AND id=?`)
 .bind(crypto.randomUUID(),session,kind,kind+'-'+id,id,total,JSON.stringify({wash}),user,id)
}
export const active="state IN ('queued','running')"
// Count remaining pictures, excluding plans, completed entries and unrelated lanes.
const pictures="('single','images','full-note')"

const preceding="x.user_id=j.user_id AND x.kind=j.kind AND x.seq<j.seq AND x.state IN ('running','queued')"
export const imageAhead=`(SELECT COALESCE(sum(CASE WHEN x.kind='single' THEN 1 ELSE
 (SELECT count(*) FROM image_batch_items i WHERE i.user_id=x.user_id AND i.batch_id=x.result_id
  AND i.stage='image' AND i.status IN ('pending','running')
  AND (i.status='running' OR EXISTS(SELECT 1 FROM image_batch_items p WHERE p.batch_id=i.batch_id AND p.user_id=i.user_id
   AND p.group_index=i.group_index AND p.stage='plan' AND p.role IS NULL AND p.is_analysis=0 AND p.status='succeeded')
   OR NOT EXISTS(SELECT 1 FROM image_batches b WHERE b.id=i.batch_id AND json_extract(b.input_json,'$.independent')=1 AND json_extract(b.input_json,'$.standard') IS NOT 1))) END),0)
 FROM studio_jobs x WHERE ${preceding} AND x.kind IN ${pictures})`
export const planAhead=`(SELECT count(*) FROM studio_jobs x JOIN image_batch_items p ON p.user_id=x.user_id AND p.batch_id=x.result_id
 WHERE ${preceding} AND x.kind IN ('images','full-note') AND p.stage='plan' AND p.role IS NULL AND p.is_analysis=0 AND p.status IN ('pending','running'))`
// A photo job can be runnable on either lane. A pending image without a plan does not reserve an editor.
export const ahead=`CASE WHEN j.kind='capture' THEN 0
 WHEN j.kind IN ('images','full-note') AND EXISTS(SELECT 1 FROM image_batches b WHERE b.id=j.result_id AND json_extract(b.input_json,'$.independent')=1 AND json_extract(b.input_json,'$.standard') IS NOT 1)
 THEN CASE WHEN j.stop_requested OR j.state='running' THEN 0 ELSE max(0,${planAhead}-2) END
 WHEN j.kind='commerce' THEN (SELECT count(*) FROM studio_jobs x WHERE ${preceding}
  AND json_extract(x.dispatch_ref,'$.pollOnly') IS NOT 1)
 WHEN j.kind IN ${pictures} THEN max(0,${imageAhead}-2)
 ELSE (SELECT count(*) FROM studio_jobs x WHERE ${preceding}) END`
export const first=`(${ahead})=0`
export function lane(env:Env,kind:string){
 if(kind==='live')return env.VIDEO_QUEUE
 if(kind==='capture')return env.CAPTURE_QUEUE??env.VIDEO_QUEUE
 return env.STUDIO_QUEUE??env.VIDEO_QUEUE
}

// Messages carry only an opaque job identifier. Each step is claimed again in D1.
export async function wake(env:Env,user?:string,delay=0,delayedId?:string){
 if(!env.VIDEO_QUEUE)return
 await recoverCaptures(env,user)
 const now=Date.now()
 // A Worker restart can orphan the hour-long queue claim after a shorter model deadline.
 // Only release a matching overdue call. The next claim reconciles the batch before any dispatch.
 await env.DB.prepare(`UPDATE studio_jobs AS j SET claim=NULL,lease_until=0,dispatch_at=0,label='正在核对超时结果'
  WHERE j.state='running' AND j.kind IN ('images','full-note') AND j.claim IS NOT NULL
  AND (? IS NULL OR j.user_id=?) AND EXISTS(
   SELECT 1 FROM image_batch_items i JOIN provider_runs p ON p.id=i.provider_run_id AND p.user_id=i.user_id
    AND p.creation_batch_id=i.batch_id AND p.creation_item_id=i.id
   WHERE i.batch_id=j.result_id AND i.user_id=j.user_id AND i.status IN ('running','unknown_provider_state')
    AND (j.stop_requested=1 OR p.created_at>=j.updated_at) AND p.deadline_at<=? AND p.status IN ('submitted','unknown_provider_state'))
  AND NOT EXISTS(SELECT 1 FROM provider_runs r WHERE r.creation_batch_id=j.result_id AND r.user_id=j.user_id
   AND r.status='submitted' AND r.deadline_at>?)`).bind(user??null,user??null,now,now).run()
 const rows=await env.DB.prepare(`UPDATE studio_jobs AS j SET dispatch_at=?+CASE WHEN id=? THEN ? ELSE 0 END WHERE ${active} AND ${first}
  AND (kind!='capture' OR claim IS NULL) AND lease_until<=? AND dispatch_at<=? AND (? IS NULL OR user_id=?) RETURNING id,kind`)
 .bind(now+45000,delayedId??null,delay*1000,now,now,user??null,user??null).all<{id:string;kind:string}>()
 for(const {id,kind} of rows.results){
  try{await lane(env,kind)!.send({jobId:'studio-'+id},{delaySeconds:id===delayedId?delay:0})}
  catch{await env.DB.prepare('UPDATE studio_jobs SET dispatch_at=0 WHERE id=?').bind(id).run()}
 }
}

export async function enqueueTool(env:Env,user:string,session:string,kind:'wash'|'vision'|'commerce',key:string,payload:object,resultId:string|null=null,total=1,done=0){
 requireQueue(env)
 await checkQueue(env,user,kind)
 const id=crypto.randomUUID(),now=Date.now(),data=JSON.stringify(payload)
 const row=await env.DB.prepare(`INSERT INTO studio_jobs(id,user_id,session_id,kind,request_key,payload,result_id,total,done,created_at,updated_at,prompt_pins)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,${kind==='commerce'?canvasPinsSql:promptPinsSql} WHERE NOT EXISTS(SELECT 1 FROM studio_jobs WHERE user_id=? AND kind=? AND result_id=? AND ${active})
 ON CONFLICT(user_id,request_key) DO NOTHING RETURNING id`)
 .bind(id,user,session,kind,kind+'-'+key,data,resultId,total,done,now,now,user,kind,resultId).first<{id:string}>()
 const saved=row??await env.DB.prepare(`SELECT id FROM studio_jobs WHERE user_id=? AND kind=? AND (request_key=? OR (result_id=? AND ${active})) ORDER BY seq DESC LIMIT 1`)
 .bind(user,kind,kind+'-'+key,resultId).first<{id:string}>()
 if(!saved)throw new AuthError(409,'TASK_CHANGED','任务状态已变化，请查看队列')
 await wake(env,user)
 return {queueId:saved.id}
}
