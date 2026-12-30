import {inspirationChoice} from '../../src/shared/natural-reshoot'
import {categories} from '../../src/shared/product-creation'
import {databaseNowMs} from '../http/sql-time'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {AssetService} from '../assets/service'
import {emptyImageTarget} from '../../src/shared/template-target'
import {BusinessRepository,writableTaskSql} from '../business/repository'
import {digest} from '../auth/crypto'
import {keys,string,version} from '../business/schema'
import {validSessionSql} from '../auth/repository'
import {openTaskSpace} from '../settings/limits'
import {InspirationTemplates} from './service'
import {assertSession} from './storage'
import {origin,integer,type Media,missing,conflict,invalid} from './schema'
interface UseRow {user_id:string;request_key:string;fingerprint:string;origin:string;template_id:string;task_id:string;source_id:string;claim:string|null;status:string;lease_until:number;asset_ids_json:string}
export async function useTemplate(env:Env,userId:string,sessionId:string,id:string,input:Record<string,unknown>){
 keys(input,['origin','kind','imageIndex','allImages','expectedVersion','idempotencyKey','target'])
 const source=origin(input.origin),kind=string(input.kind,20,true),index=integer(input.imageIndex,0,0,9),expected=version(input.expectedVersion),key=string(input.idempotencyKey,100,true)
 if(!['images','full-note'].includes(kind)||!/^[A-Za-z0-9_-]{8,100}$/.test(key))throw invalid()
 if(input.allImages!==undefined&&typeof input.allImages!=='boolean')throw invalid()
 const all=kind==='images'&&input.allImages===true
 const dest=input.target as Record<string,unknown>|undefined
 if(dest!==undefined){
  if(!all||!dest||typeof dest!=='object'||Array.isArray(dest))throw invalid()
  keys(dest,['id','version'])
 }
 const target=dest?{id:string(dest.id,100,true),version:version(dest.version)}:undefined
 const changed=()=>new AuthError(409,'TARGET_CHANGED','当前任务已变化或已有创作记录，请刷新后重新选择空白任务')
 const fingerprint=JSON.stringify([source,id,kind,all?'all':index,expected,...(target?[target.id,target.version]:[])]),requestKey=await digest(env.SESSION_PEPPER,'inspiration-use',key),db=env.DB,service=new InspirationTemplates(env,userId,sessionId),records=new BusinessRepository(db,userId,sessionId),assets=new AssetService(env,userId)
 const read=()=>db.prepare('SELECT * FROM inspiration_template_uses WHERE user_id=? AND request_key=?').bind(userId,requestKey).first<UseRow>()
 let use=await read()
 if(use&&use.fingerprint!==fingerprint)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','同一请求标识不能用于不同模板或创作方式')
 if(use?.status==='ready')return {task:await records.get('tasks',use.task_id)}
 if(target){
  const draft=await records.get('tasks',target.id)
  if(draft.version!==target.version||!emptyImageTarget(draft))throw changed()
 }
 const card=await service.card(id,source,true,false)
 if(card.version!==expected)throw conflict()
 if(kind==='full-note'&&!card.canFullNote)throw invalid('此模板不支持整篇创作')
 let media:Media[]=[],sourceAssetIds:string[]=[],sourceAvailable:boolean[]=[]
 if(source==='public')media=JSON.parse((await service.row(id,false)).media_json)
 else {const p=await service.personal(id);sourceAssetIds=p.data.assetIds as string[]??[];for(const assetId of sourceAssetIds){const r=await assets.row(assetId);sourceAvailable.push(assets.public(r).available);media.push({key:r.object_key,contentType:r.content_type,size:r.file_size,filename:r.filename})}}
 if(all&&media.length>10)throw invalid('模板参考图最多支持 10 张')
 if(kind==='images'&&!all){media=media[index]?[media[index]!]:[];if(source==='personal'){sourceAssetIds=sourceAssetIds[index]?[sourceAssetIds[index]!]:[];sourceAvailable=[sourceAvailable[index]??false]}}
 if(sourceAvailable.some(available=>!available))throw new AuthError(410,'ASSET_UNAVAILABLE','参考图片已过期，请重新上传')
 if(!media.length)throw new AuthError(410,'ASSET_UNAVAILABLE','请先导入可用的模板图片')
 const now=Date.now(),claim=crypto.randomUUID(),taskId=use?.task_id??crypto.randomUUID(),sourceId=use?.source_id??crypto.randomUUID()
 await db.prepare(`INSERT INTO inspiration_template_uses(user_id,request_key,fingerprint,origin,template_id,task_id,source_id,claim,lease_until,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${validSessionSql()} ON CONFLICT(user_id,request_key) DO UPDATE SET claim=excluded.claim,status='copying',lease_until=excluded.lease_until,updated_at=excluded.updated_at WHERE inspiration_template_uses.fingerprint=excluded.fingerprint AND inspiration_template_uses.status!='ready' AND (inspiration_template_uses.status='failed' OR inspiration_template_uses.lease_until<?)`).bind(userId,requestKey,fingerprint,source,id,taskId,sourceId,claim,now+300000,now,now,sessionId,userId,now,now).run()
 use=await read();if(!use||use.claim!==claim){await assertSession(env,userId,sessionId);if(use?.status==='ready')return {task:await records.get('tasks',use.task_id)};throw new AuthError(409,'USE_IN_PROGRESS','正在复制模板，请稍后重试同一请求')}
 const copied:string[]=[]
 const discard=async(ids:string[])=>{for(const assetId of ids){try{const r=await assets.row(assetId);if(r.status!=='deleted')await assets.remove(assetId,r.version)}catch{/* AssetService records deleting state for its normal cleanup retry. */}}}
 await discard(JSON.parse(use.asset_ids_json))
 try{
  for(const m of media){
   const intent=await assets.intent({filename:m.filename,assetType:'reference_original',contentType:m.contentType,size:m.size})
   copied.push(intent.id)
   const saved=await db.prepare("UPDATE inspiration_template_uses SET asset_ids_json=?,updated_at=? WHERE user_id=? AND request_key=? AND claim=? AND status='copying'").bind(JSON.stringify(copied),Date.now(),userId,requestKey,claim).run();if(saved.meta.changes!==1)throw conflict()
   const object=await env.MEDIA.get(m.key);if(!object)throw new AuthError(410,'ASSET_UNAVAILABLE','模板图片不可用')
   await assets.upload(intent.id,new Request('https://internal/upload',{method:'PUT',headers:{'Content-Type':m.contentType,'X-Upload-Token':intent.uploadToken},body:await object.arrayBuffer()}))
   await assets.complete(intent.id)
  }
  // Re-read source before committing; SQL repeats all authorization and source checks atomically.
  const latest=await service.card(id,source,true,false);if(latest.version!==expected)throw conflict()
  const withContext=kind==='full-note'||(source==='personal'&&card.importEntry)
  const category=card.categoryName&&Object.hasOwn(categories,card.categoryName)?card.categoryName:undefined
  const imageOptions={reshoot:'v1',productChoice:{...inspirationChoice(),...(category?{category}:{})}}
  const timestamp=Date.now(),sourceData={...(card.author?{author:card.author}:{}),title:card.title,body:card.body,topics:card.topics,sourceUrl:card.sourceUrl,assetIds:copied,imageUrls:[],category:card.categoryId??''},data:Record<string,unknown>={...(all&&!withContext?{templateReferenceIds:copied}:{}),assetIds:copied,noteReferenceIds:copied,referenceStrategy:'per-image',imageCount:copied.length,imageReferenceId:copied[0],imageCategory:'笔记配图',...(imageOptions?{imageOptions}:{}),imageRatio:'3:4',imageMode:'inspire',productFacts:'',requirements:'',...(withContext?{sourcePostId:use.source_id}:{}),...(kind==='full-note'?{style:'通用表达',length:'auto',imitationDegree:'moderate',purpose:'介绍'}:{})}
  const sourceCheck=source==='public'?"EXISTS(SELECT 1 FROM inspiration_templates WHERE id=? AND version=? AND status='published')":"EXISTS(SELECT 1 FROM inspiration_posts WHERE id=? AND version=? AND user_id=? AND deleted_at IS NULL)"
  const activeAssets=`NOT EXISTS(SELECT 1 FROM json_each(?) ref WHERE NOT EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=ref.value AND a.user_id=? AND a.status='active' AND g.status='active' AND a.expires_at>MAX(?,${databaseNowMs}) AND g.expires_at>MAX(?,${databaseNowMs})))`
  const guard=`EXISTS(SELECT 1 FROM inspiration_template_uses WHERE user_id=? AND request_key=? AND claim=? AND status='copying' AND lease_until>?) AND ${validSessionSql()} AND ${sourceCheck} AND ${activeAssets} ${source==='personal'?'AND '+activeAssets:''}`
  const args=[userId,requestKey,claim,timestamp,sessionId,userId,timestamp,id,expected,...(source==='personal'?[userId]:[]),JSON.stringify(copied),userId,timestamp,timestamp,...(source==='personal'?[JSON.stringify(sourceAssetIds),userId,timestamp,timestamp]:[])]
  // Keep the temporary use ID until commit. A failed copy must not reserve the user's tab.
  const finalId=target?.id??use.task_id
  const result=await db.batch([
   target?db.prepare(`UPDATE tasks SET name=CASE WHEN name='图片任务' THEN ? ELSE name END,version=version+1,updated_at=?
     WHERE id=? AND user_id=? AND version=? AND kind='images' AND deleted_at IS NULL AND ${writableTaskSql}
     AND EXISTS(SELECT 1 FROM note_drafts d WHERE d.id=tasks.id AND d.user_id=tasks.user_id AND d.version=tasks.version)
     AND NOT EXISTS(SELECT 1 FROM image_batches b WHERE b.task_id=tasks.id)
     AND NOT EXISTS(SELECT 1 FROM provider_runs r WHERE r.creation_task_id=tasks.id)
     AND NOT EXISTS(SELECT 1 FROM inspiration_template_uses u WHERE u.task_id=tasks.id)
     AND ${guard}`).bind(card.name,timestamp,finalId,userId,target.version,...args)
    :db.prepare(`INSERT INTO tasks(id,user_id,name,kind,data_json,created_at,updated_at,history_expires_at) SELECT ?,?,?,?,'{}',?,?,? WHERE ${guard} AND ${openTaskSpace(kind)}`).bind(finalId,userId,card.name,kind,timestamp,timestamp,timestamp+30*86400000,...args,userId),
   target?db.prepare('UPDATE note_drafts SET data_json=?,updated_at=?,version=version+1 WHERE id=? AND user_id=? AND changes()=1').bind(JSON.stringify(data),timestamp,finalId,userId)
    :db.prepare('INSERT INTO note_drafts(id,user_id,data_json,created_at,updated_at) SELECT id,user_id,?,?,? FROM tasks WHERE id=? AND user_id=? AND changes()=1').bind(JSON.stringify(data),timestamp,timestamp,finalId,userId),
   db.prepare("UPDATE inspiration_template_uses SET task_id=?,status='ready',claim=NULL,lease_until=0,updated_at=? WHERE user_id=? AND request_key=? AND claim=? AND changes()=1").bind(finalId,timestamp,userId,requestKey,claim),
   db.prepare("INSERT INTO inspiration_posts(id,user_id,name,kind,data_json,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE ?=1 AND changes()=1").bind(use.source_id,userId,card.name,card.platform,JSON.stringify(sourceData),timestamp,timestamp,withContext?1:0)
  ])
  if(target&&result[0]!.meta.changes!==1)throw changed()
  if(result[0]!.meta.changes!==1){await assertSession(env,userId,sessionId);const current=await service.card(id,source,true,false);if(current.version!==expected)throw conflict();throw new AuthError(409,'OPEN_LIMIT',kind==='images'?'图片任务已达上限或模板状态变化，请关闭已保存的图片任务或刷新模板':'其他创作任务已达上限或模板状态变化，请关闭已保存的非图片任务或刷新模板')}
  return {task:await records.get('tasks',finalId)}
 }catch(error){
  // A lost confirmation after the atomic commit is recoverable without deleting successful copies.
  const latest=await read();if(latest?.status==='ready')return {task:await records.get('tasks',latest.task_id)}
  await discard(copied)
  await db.prepare("UPDATE inspiration_template_uses SET status='failed',claim=NULL,lease_until=0,updated_at=? WHERE user_id=? AND request_key=? AND claim=? AND status!='ready'").bind(Date.now(),userId,requestKey,claim).run()
  throw error
 }
}
