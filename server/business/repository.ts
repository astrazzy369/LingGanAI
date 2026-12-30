import {noteId} from '../../src/shared/public-note'
import {openTaskSpace} from '../settings/limits'
import {revisions} from '../full-note-edits/schema'
import type { D1Database } from '@cloudflare/workers-types'
import { AuthError } from '../auth/errors'
import {databaseNowMs} from '../http/sql-time'
import {validSessionSql} from '../auth/repository'
import { resources,type Resource,type RecordInput,type BusinessRecord } from './schema'
const missing=()=>new AuthError(404,'NOT_FOUND','资料不存在或不可访问')
const conflict=()=>new AuthError(409,'VERSION_CONFLICT','资料已被其他设备修改，请保留当前内容并加载服务器版本')
export type Row={tab_closed_at?:number|null;target_revisions_json?:string;id:string;name:string;kind:string;data_json:string;draft_json?:string;version:number;created_at:number;updated_at:number;deleted_at:number|null;history_expires_at:number|null;generation_batch_id?:string|null;generation_run_id?:string|null;generation_task_id?:string|null;generation_edited?:number}
export const mapBusinessRecord=(row:Row):BusinessRecord=>({... (['note','image','copywriting'].includes(row.kind)&&(row.generation_batch_id||row.generation_run_id)?{targetRevisions:revisions(row.target_revisions_json)}:{}),... ((row.generation_run_id||row.generation_batch_id)&&(row.generation_task_id||row.kind==='live'&&row.generation_run_id)?{generation:{...(row.generation_run_id?{runId:row.generation_run_id}:{batchId:row.generation_batch_id!}),taskId:row.generation_task_id??null,edited:row.generation_edited===1}}:{}),id:row.id,name:row.name,kind:row.kind,data:JSON.parse(row.draft_json??row.data_json),version:row.version,createdAt:row.created_at,updatedAt:row.updated_at,deletedAt:row.deleted_at,historyExpiresAt:row.history_expires_at})
const map=mapBusinessRecord
// A draft save (including save-before-close) must not invalidate a queued image batch.
const generatingImagesSql=`EXISTS(SELECT 1 FROM studio_jobs j WHERE j.user_id=tasks.user_id AND j.task_id=tasks.id
 AND j.kind IN ('images','full-note') AND j.state IN ('queued','running'))`
export const writableTaskSql=`tab_closed_at IS NULL AND NOT ${generatingImagesSql}`
const workspaceRecord=(row:Row)=>map({...row,deleted_at:row.tab_closed_at??row.deleted_at})
export class BusinessRepository{
 constructor(readonly db:D1Database,readonly userId:string,readonly sessionId?:string){}
 private get now(){return Date.now()}
 private select(resource:Resource){const table=resources[resource];return resource==='tasks'?`SELECT r.*,d.data_json AS draft_json FROM tasks r JOIN note_drafts d ON d.id=r.id AND d.user_id=r.user_id`:`SELECT r.* FROM ${table} r`}
 private query(resource:Resource,id:string){return this.db.prepare(this.select(resource)+' WHERE r.id=? AND r.user_id=?').bind(id,this.userId)}
 async get(resource:Resource,id:string){const row=await this.query(resource,id).first<Row>();if(!row)throw missing();return map(row)}
 async list(resource:Resource,options:{limit:number;offset:number;q:string;trash:boolean;kind?:string;fileStatus?:string;taskKinds?:string[]}){
  const q='%'+options.q.replace(/[\\%_]/g,'\\$&')+'%'
  const scope=resource==='activities'?"r.id GLOB 'promo-*'":'r.user_id=?'
  const args:unknown[]=resource==='activities'?[q]:[this.userId,q];let filters=''
  if(options.kind){filters+=' AND r.kind=?';args.push(options.kind)}
  if(resource==='tasks'&&options.taskKinds){
   filters+=' AND r.kind IN (SELECT value FROM json_each(?))'
   args.push(JSON.stringify(options.taskKinds))
  }
  if(resource==='works'&&options.fileStatus){
   const unavailable=`EXISTS(SELECT 1 FROM json_each(r.data_json,'$.assetIds') item WHERE NOT EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=item.value AND a.user_id=r.user_id AND a.status='active' AND a.expires_at>? AND g.status='active' AND g.expires_at>?))`
   if(options.fileStatus==='none')filters+=" AND json_array_length(COALESCE(json_extract(r.data_json,'$.assetIds'),'[]'))=0"
   else {filters+=options.fileStatus==='expired'?` AND ${unavailable}`:` AND json_array_length(COALESCE(json_extract(r.data_json,'$.assetIds'),'[]'))>0 AND NOT ${unavailable}`;args.push(this.now,this.now)}
  }
  const result=await this.db.prepare(this.select(resource)+` WHERE ${scope} AND ${resource==='tasks'?'coalesce(r.tab_closed_at,r.deleted_at)':'r.deleted_at'} IS ${options.trash?'NOT ':''}NULL AND r.name LIKE ? ESCAPE '\\'${filters} ORDER BY r.updated_at DESC,r.id DESC LIMIT ? OFFSET ?`).bind(...args,options.limit+1,options.offset).all<Row>()
  return {items:result.results.slice(0,options.limit).map(workspaceRecord),nextOffset:result.results.length>options.limit?options.offset+options.limit:null}
 }
 private references(resource:Resource,input:RecordInput,currentId?:string){
  const args:unknown[]=[JSON.stringify(input.data.assetIds??[]),this.userId,this.now,this.now]
  const oldTable=resource==='tasks'?'note_drafts':resources[resource]
  const old=currentId?` OR (a.user_id=? AND EXISTS(SELECT 1 FROM ${oldTable} old,json_each(old.data_json,'$.assetIds') prev WHERE old.id=? AND old.user_id=? AND prev.value=a.id))`:''
  if(old)args.push(this.userId,currentId,this.userId)
  let sql=`NOT EXISTS(SELECT 1 FROM json_each(?) item WHERE NOT EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=item.value AND a.user_id=? AND ((a.status='active' AND a.expires_at>? AND g.status='active' AND g.expires_at>?)${old})))`
  if(resource==='tasks'&&Array.isArray(input.data.templateReferenceIds)){
   sql+=' AND NOT EXISTS(SELECT 1 FROM json_each(?) item WHERE NOT EXISTS(SELECT 1 FROM assets a WHERE a.id=item.value AND a.user_id=?))'
   args.push(JSON.stringify(input.data.templateReferenceIds),this.userId)
  }
  const shots=(input.data.imageOptions as import('../../src/shared/image-settings').ImageOptions|undefined)?.shotSettings?.shots
  if(resource==='tasks'&&shots?.length){
   const details=shots.flatMap(s=>s.detail?[s.detail.assetId]:[])
   if(details.length){
    const retainedDetail=currentId?` OR EXISTS(SELECT 1 FROM note_drafts old,json_each(old.data_json,'$.imageOptions.shotSettings.shots') prev
     WHERE old.id=? AND old.user_id=a.user_id AND json_extract(prev.value,'$.detail.assetId')=a.id)`:''
    sql+=` AND NOT EXISTS(SELECT 1 FROM json_each(?) d WHERE NOT EXISTS(
     SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
     WHERE a.id=d.value AND a.user_id=? AND a.asset_type='reference_original' AND ((a.status='active' AND g.status='active' AND a.expires_at>? AND g.expires_at>?)${retainedDetail})))`
    args.push(JSON.stringify(details),this.userId,this.now,this.now,...(currentId?[currentId]:[]))
   }
  }
  for(const [key,table] of [['productId','products'],['sourcePostId','inspiration_posts'],['taskId','tasks']] as const)if(input.data[key]){
   const retained=currentId?` OR EXISTS(SELECT 1 FROM ${oldTable} old WHERE old.id=? AND old.user_id=? AND json_extract(old.data_json,'$.${key}')=source.id)`:''
   sql+=` AND EXISTS(SELECT 1 FROM ${table} source WHERE source.id=? AND source.user_id=? AND (source.deleted_at IS NULL${retained}))`
   args.push(input.data[key],this.userId,...(currentId?[currentId,this.userId]:[]))
  }
  if(resource==='tasks'&&input.data.sourcePostId&&Array.isArray(input.data.noteReferenceIds)&&input.data.noteReferenceIds.length){
   sql+=` AND EXISTS(SELECT 1 FROM inspiration_posts source WHERE source.id=? AND source.user_id=? AND source.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM json_each(?) ref WHERE NOT EXISTS(SELECT 1 FROM json_each(source.data_json,'$.assetIds') asset WHERE asset.value=ref.value)))`
   args.push(input.data.sourcePostId??'',this.userId,JSON.stringify(input.data.noteReferenceIds))
  }
  if(resource==='tasks'&&Array.isArray(input.data.referencePlan)&&input.data.referencePlan.length){
   const retained=currentId?" OR EXISTS(SELECT 1 FROM note_drafts old WHERE old.id=? AND old.user_id=? AND json_extract(old.data_json,'$.referencePlan')=?)":''
   sql+=` AND NOT EXISTS(SELECT 1 FROM json_each(?) item WHERE NOT EXISTS(SELECT 1 FROM provider_runs p JOIN assets a ON a.id=p.source_asset_id AND a.user_id=p.user_id JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE p.id=json_extract(item.value,'$.analysisId') AND p.source_asset_id=json_extract(item.value,'$.assetId') AND p.user_id=? AND p.kind='text' AND p.capability='vision' AND p.feature='image-analysis' AND p.status='succeeded' AND ((a.status='active' AND g.status='active' AND a.expires_at>MAX(?,${databaseNowMs}) AND g.expires_at>MAX(?,${databaseNowMs}) AND EXISTS(SELECT 1 FROM json_each(?) ref WHERE ref.value=a.id))${retained})))`
   args.push(JSON.stringify(input.data.referencePlan),this.userId,this.now,this.now,JSON.stringify(input.data.assetIds??[]),...(currentId?[currentId,this.userId,JSON.stringify(input.data.referencePlan)]:[]))
  }
  if(resource==='tasks'&&input.data.referenceAnalysisId){sql+=" AND EXISTS(SELECT 1 FROM provider_runs analysis WHERE analysis.id=? AND analysis.user_id=? AND analysis.kind='text' AND analysis.capability='vision' AND analysis.feature='image-analysis' AND analysis.status='succeeded')";args.push(input.data.referenceAnalysisId,this.userId)}
  if(resource==='tasks'&&this.sessionId){sql+=` AND ${validSessionSql()}`;args.push(this.sessionId,this.userId,this.now)}
  return {sql,args}
 }
 async create(resource:Resource,input:RecordInput,entry?:'creation'|'capture'){
  // Legacy activity IDs belong to private notebooks. Only new announcements are shared.
  const id=(resource==='activities'?'promo-':'')+crypto.randomUUID(),table=resources[resource],refs=this.references(resource,input),limit=resource==='tasks'?10:resource==='topics'?20:null
  const quota=limit?resource==='tasks'?' AND '+openTaskSpace(input.kind):' AND (SELECT COUNT(*) FROM topics WHERE user_id=? AND deleted_at IS NULL)<?':''
  const statements=[this.db.prepare(`INSERT INTO ${table}(id,user_id,name,kind,data_json,created_at,updated_at,history_expires_at) SELECT ?,?,?,?,?,?,?,? WHERE ${refs.sql}${quota}`).bind(id,this.userId,input.name,input.kind,resource==='tasks'?'{}':JSON.stringify(input.data),this.now,this.now,resource==='works'||resource==='tasks'?this.now+30*86400000:null,...refs.args,...(limit?[this.userId,...(resource==='tasks'?[]:[limit])]:[]))]
  if(resource==='inspiration-posts'&&entry&&input.kind==='xiaohongshu'&&input.data.sourceUrl){
   const original=noteId(String(input.data.sourceUrl))
   statements.push(this.db.prepare('INSERT INTO inspiration_imports(post_id,user_id,note_id,entry) SELECT id,user_id,?,? FROM inspiration_posts WHERE id=? AND user_id=?').bind(original||null,entry,id,this.userId))
  }
  if(resource==='tasks')statements.push(this.db.prepare('INSERT INTO note_drafts(id,user_id,data_json,created_at,updated_at) SELECT id,user_id,?,?,? FROM tasks WHERE id=? AND user_id=?').bind(JSON.stringify(input.data),this.now,this.now,id,this.userId))
  statements.push(this.query(resource,id))
  const result=await this.db.batch(statements)
  if(result[0].meta.changes!==1){await this.assertReferences(resource,input);throw new AuthError(409,'OPEN_LIMIT',resource==='tasks'?(input.kind==='images'?'图片任务已达上限，请先关闭已保存的图片任务':'其他创作任务已达上限，请先关闭已保存的非图片任务'):'我的话题最多 20 项')}
  return map(result[result.length-1].results[0] as unknown as Row)
 }
 private async assertReferences(resource:Resource,input:RecordInput,currentId?:string){if(resource==='tasks'&&this.sessionId&&!await this.db.prepare(`SELECT 1 WHERE ${validSessionSql()}`).bind(this.sessionId,this.userId,this.now).first())throw new AuthError(401,'AUTH_REQUIRED','会话已失效，请重新登录');const r=this.references(resource,input,currentId);const row=await this.db.prepare(`SELECT 1 AS ok WHERE ${r.sql}`).bind(...r.args).first();if(!row)throw missing()}
 async update(resource:Resource,id:string,input:RecordInput,expected:number){
  const old=await this.get(resource,id);if(old.deletedAt)throw new AuthError(409,'IN_TRASH','请先从回收站恢复资料')
  if(resource==='tasks'&&old.data.sourcePostId&&(old.data.sourcePostId!==input.data.sourcePostId||old.data.noteShareText&&(old.data.noteShareText!==input.data.noteShareText)))throw new AuthError(409,'NOTE_SOURCE_LOCKED','原笔记已锁定，更换链接请新建任务')
  if(resource==='works'&&old.generation&&(input.kind!==old.kind||(input.data.taskId??null)!==old.generation.taskId))throw new AuthError(409,'GENERATION_SOURCE_IMMUTABLE','AI作品的类型与来源任务不可修改或移除，可继续编辑名称、标题、正文和话题')
  if(resource==='works'&&old.generation&&['image','note','live'].includes(old.kind)&&JSON.stringify(input.data.assetIds)!==JSON.stringify(old.data.assetIds))throw new AuthError(409,'GENERATION_SOURCE_IMMUTABLE','AI作品的原始文件引用不可修改，可另存手工作品')
  if(resource==='inspiration-posts'&&(input.kind!==old.kind||input.data.sourceUrl!==old.data.sourceUrl)&&await this.db.prepare('SELECT 1 FROM inspiration_imports WHERE user_id=? AND post_id=?').bind(this.userId,id).first()){
   throw new AuthError(409,'IMPORT_SOURCE_FIXED','导入笔记的来源不可替换，请重新解析链接')
  }
  const switchGroup=resource==='tasks'&&(old.kind==='images')!==(input.kind==='images')
  const refs=this.references(resource,input,id)
  if(switchGroup){refs.sql+=' AND '+openTaskSpace(input.kind);refs.args.push(this.userId)}
  const revisionsSql=resource==='works'?",target_revisions_json=json_set(target_revisions_json,"+['title','body','topics'].map(key=>"'$."+key+"',COALESCE(json_extract(target_revisions_json,'$."+key+"'),1)+CASE WHEN json_extract(data_json,'$."+key+"') IS json_extract(?,'$."+key+"') THEN 0 ELSE 1 END").join(',')+")":''
  const statements=[this.db.prepare(`UPDATE ${resources[resource]} SET name=?,kind=?,data_json=?,version=version+1,updated_at=?${revisionsSql}${resource==='works'?",generation_edited=CASE WHEN generation_run_id IS NOT NULL OR generation_batch_id IS NOT NULL THEN 1 ELSE 0 END":''} WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL ${resource==='tasks'?`AND ${writableTaskSql}`:''} AND ${refs.sql}`).bind(input.name,input.kind,resource==='tasks'?'{}':JSON.stringify(input.data),this.now,...(resource==='works'?Array(3).fill(JSON.stringify(input.data)):[]),id,this.userId,expected,...refs.args)]
  if(resource==='tasks')statements.push(this.db.prepare('UPDATE note_drafts SET data_json=?,version=version+1,updated_at=? WHERE id=? AND user_id=? AND changes()=1').bind(JSON.stringify(input.data),this.now,id,this.userId))
  statements.push(this.query(resource,id));const result=await this.db.batch(statements)
  if(result[0].meta.changes!==1){
   if(resource==='tasks'&&await this.db.prepare(`SELECT 1 FROM tasks WHERE id=? AND user_id=? AND ${generatingImagesSql}`).bind(id,this.userId).first())
    throw new AuthError(409,'TASK_GENERATING','后台正在生成图片，请等生成完成后再保存当前修改。')
   await this.assertReferences(resource,input,id);throw conflict()
  }
  return map(result[result.length-1].results[0] as unknown as Row)
 }
 // Only the workspace treats a hidden tab as closed. Workers must read the
 // original task and draft with the version accepted at submission time.
 async workspaceTask(id:string){
  const row=await this.query('tasks',id).first<Row>()
  if(!row)throw missing()
  return workspaceRecord(row)
 }
 private async taskTab(id:string,expected:number,restore:boolean){
  const task=await this.workspaceTask(id),now=this.now
  if(task.version!==expected)throw conflict()
  if(Boolean(task.deletedAt)!==restore)throw new AuthError(409,'INVALID_STATE',restore?'任务已打开':'任务已关闭')
  // Decide inside the same write as the close. A queued job can exist before
  // its first provider call, and the last image may still be waiting on a plan.
  const change=restore
   ?this.db.prepare(`UPDATE tasks SET version=version+(tab_closed_at IS NULL),tab_closed_at=NULL,deleted_at=NULL,updated_at=?
     WHERE user_id=? AND id=? AND version=? AND coalesce(tab_closed_at,deleted_at) IS NOT NULL AND ${openTaskSpace(task.kind)}`)
     .bind(now,this.userId,id,expected,this.userId)
   :this.db.prepare(`UPDATE tasks SET updated_at=?,(tab_closed_at,deleted_at,version)=(
     SELECT CASE WHEN busy THEN ? END,CASE WHEN NOT busy THEN ? END,tasks.version+(NOT busy) FROM (
      SELECT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.user_id=tasks.user_id AND j.task_id=tasks.id AND j.state IN ('queued','running'))
       OR EXISTS(SELECT 1 FROM image_batches b WHERE b.user_id=tasks.user_id AND b.task_id=tasks.id AND b.status='active' AND b.expires_at>?)
       OR EXISTS(SELECT 1 FROM video_jobs v WHERE v.user_id=tasks.user_id AND v.task_id=tasks.id AND v.status IN ('queued','submitting','polling','saving'))
       AS busy))
     WHERE user_id=? AND id=? AND version=? AND deleted_at IS NULL AND tab_closed_at IS NULL`)
     .bind(now,now,now,now,this.userId,id,expected)
  const statements=[change,this.db.prepare(`UPDATE note_drafts SET version=version+1,updated_at=? WHERE user_id=? AND id=? AND changes()=1
    AND EXISTS(SELECT 1 FROM tasks t WHERE t.user_id=note_drafts.user_id AND t.id=note_drafts.id AND t.version=note_drafts.version+1)`).bind(now,this.userId,id)]
  if(!restore)statements.push(this.db.prepare(`UPDATE workspace_state SET active_task_id=NULL,version=version+1,updated_at=?
    WHERE user_id=? AND active_task_id=? AND EXISTS(SELECT 1 FROM tasks WHERE user_id=? AND id=? AND coalesce(tab_closed_at,deleted_at) IS NOT NULL)`)
    .bind(now,this.userId,id,this.userId,id))
  const result=await this.db.batch([...statements,this.query('tasks',id)])
  if(result[0].meta.changes!==1)throw conflict()
  return workspaceRecord(result.at(-1)!.results[0] as unknown as Row)
 }
 async trash(resource:Resource,id:string,expected:number,restore=false){
  if(resource==='tasks')return this.taskTab(id,expected,restore)
  const current=await this.get(resource,id),limit=resource==='topics'?20:null
  if(Boolean(current.deletedAt)!==restore)throw new AuthError(409,'INVALID_STATE',restore?'资料已恢复':'资料已在回收站')
  const quota=restore&&limit?' AND (SELECT COUNT(*) FROM topics WHERE user_id=? AND deleted_at IS NULL)<?':''
  const statements=[this.db.prepare(`UPDATE ${resources[resource]} SET deleted_at=?,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND version=? AND deleted_at IS ${restore?'NOT ':''}NULL${quota}`).bind(restore?null:this.now,this.now,id,this.userId,expected,...(restore&&limit?[this.userId,limit]:[]))]
  statements.push(this.query(resource,id));const result=await this.db.batch(statements);if(result[0].meta.changes!==1)throw conflict();return map(result[result.length-1].results[0] as unknown as Row)
 }
 async copy(resource:Resource,id:string,expected:number){const original=resource==='tasks'?await this.workspaceTask(id):await this.get(resource,id);if(original.version!==expected)throw conflict();if(original.deletedAt)throw new AuthError(409,'IN_TRASH','请先恢复资料');return this.create(resource,{name:original.name.slice(0,90)+' 副本',kind:original.kind,data:original.data})}
 async workspace(){const row=await this.db.prepare('SELECT active_task_id,version FROM workspace_state WHERE user_id=?').bind(this.userId).first<{active_task_id:string|null;version:number}>();return {activeTaskId:row?.active_task_id??null,version:row?.version??0}}
 async activate(id:string|null,expected:number){
  if(id){const task=await this.workspaceTask(id);if(task.deletedAt)throw missing()}
  const result=await this.db.prepare(`INSERT INTO workspace_state(user_id,active_task_id,version,created_at,updated_at) SELECT ?,?,1,?,? WHERE (? IS NULL OR EXISTS(SELECT 1 FROM tasks WHERE id=? AND user_id=? AND deleted_at IS NULL AND tab_closed_at IS NULL)) AND (?=0 OR EXISTS(SELECT 1 FROM workspace_state WHERE user_id=?)) ON CONFLICT(user_id) DO UPDATE SET active_task_id=excluded.active_task_id,version=workspace_state.version+1,updated_at=excluded.updated_at WHERE workspace_state.version=?`).bind(this.userId,id,this.now,this.now,id,id,this.userId,expected,this.userId,expected).run()
  if(result.meta.changes!==1)throw conflict();return {activeTaskId:id,version:expected+1}
 }
}
