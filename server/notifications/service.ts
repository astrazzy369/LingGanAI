import type {Env} from '../../src/worker/env'
import {validSessionSql} from '../auth/repository'
import {databaseNowMs} from '../http/sql-time'
import {AuthError} from '../auth/errors'

const historyMs=30*86400000
// A notification contains identifiers and fixed labels only, never a prompt,
// provider output, URL, credential, task name or arbitrary provider error text.
const sources=`
 SELECT 'provider' AS source,p.id AS source_id,p.creation_kind AS category,p.status AS outcome,p.creation_task_id AS task_id,NULL AS video_id,COALESCE(p.completed_at,p.updated_at) AS occurred_at
 FROM provider_runs p WHERE p.user_id=? AND p.created_at>=? AND p.kind='text' AND p.creation_task_id IS NOT NULL AND p.creation_batch_id IS NULL AND p.creation_edit_id IS NULL
 AND ((p.creation_kind='images' AND p.capability IN ('image_generation','image_edit')) OR (p.creation_kind='copywriting' AND p.capability='text' AND p.feature IN ('copywriting','copywriting-personal')))
 AND p.status IN ('succeeded','failed','unknown_provider_state') AND (p.status!='succeeded' OR p.result_json IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=p.id)
 UNION ALL
 SELECT 'batch',b.id,b.task_kind,
 CASE WHEN EXISTS(SELECT 1 FROM image_batch_items i WHERE i.batch_id=b.id AND i.user_id=b.user_id AND i.status='unknown_provider_state') THEN 'unknown_provider_state'
 WHEN EXISTS(SELECT 1 FROM image_batch_items i WHERE i.batch_id=b.id AND i.user_id=b.user_id AND i.status!='succeeded') THEN 'failed' ELSE 'succeeded' END,
 b.task_id,NULL,b.updated_at FROM image_batches b WHERE b.user_id=? AND b.created_at>=? AND b.status='completed'
 UNION ALL
 SELECT 'edit',id,'edit',status,task_id,NULL,COALESCE(completed_at,started_at,created_at) FROM full_note_edits WHERE user_id=? AND created_at>=? AND status IN ('succeeded','failed','unknown_provider_state')
 UNION ALL
 SELECT 'video',id,'live',status,task_id,id,COALESCE(completed_at,updated_at) FROM video_jobs WHERE user_id=? AND created_at>=? AND kind='live' AND status IN ('succeeded','failed','unknown_provider_state') AND (status!='succeeded' OR output_asset_id IS NOT NULL)
 UNION ALL
 SELECT 'media',id,'media',status,NULL,video_job_id,updated_at FROM media_jobs WHERE user_id=? AND created_at>=? AND status IN ('succeeded','failed')
 UNION ALL
 SELECT 'motion',id,'motion',status,NULL,video_job_id,updated_at FROM motion_jobs WHERE user_id=? AND created_at>=? AND status IN ('succeeded','failed')
 UNION ALL
 SELECT 'wash',id,'wash',CASE WHEN EXISTS(SELECT 1 FROM json_each(items_json) i WHERE json_extract(i.value,'$.status')='failed') THEN 'failed' ELSE 'succeeded' END,NULL,NULL,updated_at
 FROM photo_wash_batches WHERE user_id=? AND created_at>=? AND status='done' AND json_valid(items_json)
`
export function notificationCaptureStatements(env:Env,userId:string,only?:string[]){
 const now=Date.now(),since=now-historyMs
 // workerd's SQLite limits compound SELECT terms. Keep one bounded source per
 // statement and commit the source projections in the same D1 batch.
 const statements=sources.split('\n UNION ALL\n').filter(sql=>!only||only.some(source=>sql.trimStart().startsWith("SELECT '"+source+"'"))).map(sql=>env.DB.prepare(`WITH event(source,source_id,category,outcome,task_id,video_id,occurred_at) AS (${sql})
 INSERT OR IGNORE INTO notifications(id,user_id,source,source_id,category,outcome,task_id,video_id,occurred_at,created_at,expires_at)
 SELECT source||':'||source_id||':'||outcome||':'||occurred_at,?,source,source_id,category,outcome,task_id,video_id,occurred_at,?,occurred_at+?
 FROM event WHERE occurred_at>? AND occurred_at<=?`).bind(userId,since,userId,now,historyMs,since,now))
 return statements
}
export async function captureNotifications(env:Env,userId:string,only?:string[]){
 const statements=notificationCaptureStatements(env,userId,only)
 if(statements.length)await env.DB.batch(statements)
}
export async function cleanupNotifications(env:Env){await env.DB.prepare(`DELETE FROM notifications WHERE expires_at<=${databaseNowMs}`).run()}
export async function captureVideoJobNotifications(env:Env,id:string){
 const row=await env.DB.prepare('SELECT user_id FROM video_jobs WHERE id=? UNION SELECT user_id FROM media_jobs WHERE id=? UNION SELECT user_id FROM motion_jobs WHERE id=? LIMIT 1').bind(id,id,id).first<{user_id:string}>()
 if(row)await captureNotifications(env,row.user_id,[id.startsWith('media-')?'media':id.startsWith('motion-')?'motion':'video'])
}
export class NotificationService{
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string){}
 async list(options:{limit:number;unread:boolean;cursor?:[number,number]},summaryOnly=false){
  await captureNotifications(this.env,this.userId)
  const now=Date.now(),cursor=options.cursor,queries=[this.env.DB.prepare(`SELECT 1 AS valid WHERE ${validSessionSql()}`).bind(this.sessionId,this.userId,now),this.env.DB.prepare('SELECT COUNT(CASE WHEN read_at IS NULL THEN 1 END) AS unreadCount,COALESCE(MAX(seq),0) AS through FROM notifications WHERE user_id=? AND expires_at>?').bind(this.userId,now)]
  if(!summaryOnly)queries.push(this.env.DB.prepare(`SELECT id,source,source_id AS sourceId,CASE WHEN category='copywriting' AND EXISTS (SELECT 1 FROM tasks t WHERE t.id=notifications.task_id AND t.user_id=notifications.user_id AND t.kind='topics') THEN 'topics' ELSE category END AS category,outcome,task_id AS taskId,video_id AS videoId,occurred_at AS occurredAt,read_at AS readAt,seq FROM notifications WHERE user_id=? AND expires_at>? ${options.unread?'AND read_at IS NULL':''} ${cursor?'AND (occurred_at<? OR (occurred_at=? AND seq<?))':''} ORDER BY occurred_at DESC,seq DESC LIMIT ?`).bind(this.userId,now,...(cursor?[cursor[0],cursor[0],cursor[1]]:[]),options.limit+1))
  const results=await this.env.DB.batch(queries)
  if(!results[0].results.length)throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
  const summary=results[1].results[0] as {unreadCount:number;through:number}
  if(summaryOnly)return {...summary,updatedAt:now}
  const rows=results[2].results as unknown as {id:string;seq:number;occurredAt:number}[],more=rows.length>options.limit,last=rows[options.limit-1]
  return {...summary,updatedAt:now,items:rows.slice(0,options.limit).map(({seq,...row})=>row),nextCursor:more?btoa(JSON.stringify([last.occurredAt,last.seq])):null}
 }
 async markRead(id:string){
  const now=Date.now(),result=await this.env.DB.prepare(`UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND user_id=? AND expires_at>MAX(?,${databaseNowMs}) AND ${validSessionSql()}`).bind(now,id,this.userId,now,this.sessionId,this.userId,now).run()
  if(result.meta.changes!==1)throw new AuthError(404,'NOTIFICATION_NOT_FOUND','通知不存在、已过期或不可访问')
  return {read:true}
 }
 async markAll(through:number){
  const now=Date.now(),results=await this.env.DB.batch([
   this.env.DB.prepare(`SELECT 1 AS valid WHERE ${validSessionSql()}`).bind(this.sessionId,this.userId,now),
   this.env.DB.prepare(`UPDATE notifications SET read_at=? WHERE user_id=? AND seq<=? AND read_at IS NULL AND expires_at>MAX(?,${databaseNowMs}) AND ${validSessionSql()}`).bind(now,this.userId,through,now,this.sessionId,this.userId,now)
  ])
  if(!results[0].results.length)throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录')
  return {read:true,changed:results[1].meta.changes}
 }
}
