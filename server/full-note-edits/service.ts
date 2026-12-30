import {checkQueue} from '../providers/scheduling'
import {promptPins,promptPinsSql} from '../prompts/photography'
import {assertAllowed,modelPolicy} from '../providers/limits'
import {generatedStrategy,productOrigin} from '../image-analyses/product'
import {profileVerified} from '../../src/shared/image-settings'
import {arrangeNoteImages,sameNoteImages} from '../../src/shared/note-images'
import {validateNoteSelection,replaceNoteSelection} from '../../src/shared/note-selection'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {withDatabaseTime} from '../http/sql-time'
import {BusinessRepository,mapBusinessRecord,type Row} from '../business/repository'
import {AssetService} from '../assets/service'
import {ProviderRuns} from '../providers/runs'
import {ProviderRepository,modelEligibility} from '../providers/repository'
import {normalizeVariables} from '../prompts/engine'
import {keys,version} from '../business/schema'
import {target,revisions,textValue,type Target} from './schema'
export interface EditInput{repairAssetId?:string;workId:string;target:Target;slot?:number;selection?:unknown;expectedRevision:number;credentialVersion:number;modelId:string;mappingVersion:number;instructions:string;idempotencyKey:string}
interface EditRow{id:string;user_id:string;work_id:string;task_id:string;task_version:number;target:Target;slot:number|null;target_path:string;revision_path:string;target_revision:number;credential_version:number;model_id:string;mapping_version:number;request_hash:string;input_fingerprint:string;input_json:string;status:string;provider_run_id:string|null;error_code:string|null;created_at:number;expires_at:number;applied_at:number|null}
interface WorkRow{copy_index:number;id:string;user_id:string;kind:string;data_json:string;target_revisions_json:string;generation_task_id:string;generation_batch_id:string|null;generation_run_id:string|null;deleted_at:number|null;input_json:string;sourceSubject?:string}
const missing=()=>new AuthError(404,'NOT_FOUND','作品或局部修改不存在或不可访问')
function selectionValue(body:string,input:unknown){try{return validateNoteSelection(body,input)}catch(e){throw new AuthError(400,'INVALID_SELECTION',e instanceof Error?e.message:'正文选区不正确')}}
const conflict=()=>new AuthError(409,'TARGET_CHANGED','原目标已被修改，请核对当前内容后重新生成；其他编辑已保留')
import {requireQueue,wake} from '../jobs/queue'
export class FullNoteEdits{
 readonly runs:ProviderRuns;readonly records:BusinessRepository;readonly assets:AssetService
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string,readonly workKind:'note'|'image'|'copywriting'='note'){this.runs=new ProviderRuns(env,userId,sessionId);this.records=new BusinessRepository(env.DB,userId);this.assets=new AssetService(env,userId)}
 private prepare(sql:string){return this.env.DB.prepare(withDatabaseTime(sql))}
 private row(id:string){return this.prepare('SELECT * FROM full_note_edits WHERE id=? AND user_id=? AND EXISTS(SELECT 1 FROM works w WHERE w.id=full_note_edits.work_id AND w.user_id=full_note_edits.user_id AND w.kind=?)').bind(id,this.userId,this.workKind).first<EditRow>()}
 private async workRow(id:string){const taskKind=this.workKind==='note'?'full-note':this.workKind==='image'?'images':'copywriting';const row=await this.prepare("SELECT w.*,COALESCE(b.input_json,r.creation_input_json) AS input_json,json_extract(r.prompt_snapshot_json,'$.promptScope.subject') AS sourceSubject FROM works w LEFT JOIN image_batches b ON b.id=w.generation_batch_id AND b.user_id=w.user_id LEFT JOIN provider_runs r ON r.id=w.generation_run_id AND r.user_id=w.user_id WHERE w.id=? AND w.user_id=? AND w.kind=? AND ((b.task_kind=? AND b.task_id=w.generation_task_id) OR (r.status='succeeded' AND r.creation_kind=? AND r.creation_task_id=w.generation_task_id AND r.creation_batch_id IS NULL AND r.creation_edit_id IS NULL AND r.feature!='optimizer'))").bind(id,this.userId,this.workKind,taskKind,this.workKind==='image'?'images':'copywriting').first<WorkRow>();if(!row)throw missing();return row}
 private allowTarget(name:Target){if(this.workKind==='image'&&name!=='image'||this.workKind==='copywriting'&&name==='image')throw new AuthError(400,'INVALID_TARGET','此作品类型不支持该修改目标')}

 async work(id:string){await this.workRow(id);return this.records.get('works',id)}
 private async hash(key:string){if(!/^[A-Za-z0-9_-]{16,100}$/.test(key))throw new AuthError(400,'INVALID_IDEMPOTENCY','请求标识不正确');return digest(this.env.SESSION_PEPPER,this.workKind==='note'?'full-note-edit-request':this.workKind+'-work-edit-request',key)}
 private byRequest(key:string){return this.hash(key).then(hash=>this.prepare('SELECT * FROM full_note_edits WHERE user_id=? AND request_hash=? AND EXISTS(SELECT 1 FROM works w WHERE w.id=full_note_edits.work_id AND w.user_id=full_note_edits.user_id AND w.kind=?)').bind(this.userId,hash,this.workKind).first<EditRow>())}
 async request(key:string){const row=await this.byRequest(key);if(!row)throw missing();return this.get(row.id)}
 async list(workId:string,offset=0){await this.workRow(workId);const rows=await this.prepare("SELECT id,target,slot,status,created_at AS createdAt,applied_at AS appliedAt,json_type(input_json,'$.selection')='object' AS isSelection FROM full_note_edits WHERE work_id=? AND user_id=? ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET ?").bind(workId,this.userId,offset).all();return {items:rows.results.slice(0,20),nextOffset:rows.results.length>20?offset+20:null}}
 async get(id:string){
  let row=await this.row(id);if(!row)throw missing()
  await this.prepare("UPDATE full_note_edits SET status='cancelled',error_code='EDIT_EXPIRED',completed_at=? WHERE id=? AND user_id=? AND status='pending' AND expires_at<=? AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=full_note_edits.id AND j.user_id=full_note_edits.user_id AND j.state='queued')").bind(Date.now(),id,this.userId,Date.now()).run()
  row=(await this.row(id))!
  let run=row.provider_run_id?await this.runs.get(row.provider_run_id):null
  if(row.status==='running'&&run&&run.status!=='submitted')await this.prepare("UPDATE full_note_edits SET status=?,error_code=?,completed_at=? WHERE id=? AND user_id=? AND status='running'").bind(run.status==='superseded'?'failed':run.status,run.errorCode,Date.now(),id,this.userId).run()
  row=(await this.row(id))!;if(row.provider_run_id&&(run?.id!==row.provider_run_id||!['pending','running'].includes(row.status)&&run?.status!==row.status))run=await this.runs.get(row.provider_run_id);let asset=null
  if(typeof run?.result?.assetId==='string')try{asset=this.assets.public(await this.assets.row(run.result.assetId))}catch(error){if(!(error instanceof AuthError&&error.status===404))throw error}
  return {id:row.id,workId:row.work_id,taskId:row.task_id,taskVersion:row.task_version,target:row.target,slot:row.slot,targetRevision:row.target_revision,credentialVersion:row.credential_version,modelId:row.model_id,mappingVersion:row.mapping_version,input:JSON.parse(row.input_json),status:row.status,errorCode:row.error_code,createdAt:row.created_at,expiresAt:row.expires_at,appliedAt:row.applied_at,run:run?{...run,asset}:null}
 }
 async create(input:EditInput){
  const {idempotencyKey,...canonical}=input,requestHash=await this.hash(idempotencyKey),fingerprint=await digest(this.env.SESSION_PEPPER,'full-note-edit-input',JSON.stringify(canonical)),previous=await this.byRequest(idempotencyKey)
  if(previous){if(previous.input_fingerprint!==fingerprint)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求标识已用于其他修改');return this.get(previous.id)}
  this.allowTarget(input.target)
  const chosen=target(input.target,input.slot),work=await this.workRow(input.workId),content=JSON.parse(work.data_json),rev=revisions(work.target_revisions_json),revision=chosen.name==='image'?rev.images[chosen.slot!]:rev[chosen.name]
  if(work.deleted_at)throw new AuthError(409,'IN_TRASH','请先恢复作品');if(revision!==input.expectedRevision)throw conflict()
  if(Object.hasOwn(input,'selection')&&chosen.name!=='body')throw new AuthError(400,'INVALID_SELECTION','只有正文支持选区改写')
  const selection=Object.hasOwn(input,'selection')?selectionValue(content.body??'',input.selection):undefined
  if(chosen.name==='image'&&!content.assetIds?.[chosen.slot!])throw new AuthError(400,'INVALID_TARGET','图片位置不正确')
  const task=await this.records.get('tasks',work.generation_task_id);if(task.deletedAt||task.kind!==(this.workKind==='note'?'full-note':this.workKind==='image'?'images':'copywriting'))throw new AuthError(409,'TASK_UNAVAILABLE','请先恢复来源创作任务')
  const snapshot=JSON.parse(work.input_json),purpose=chosen.name==='image'?'image_edit':'text',feature=chosen.name==='image'?'note-image-redo':'note-rewrite',variables=normalizeVariables(feature,chosen.name==='image'?{category:snapshot.category??'',productFacts:snapshot.productFacts??'',identityFeatures:Array.isArray(snapshot.identityFeatures)?snapshot.identityFeatures.join('；'):snapshot.identityFeatures??'',instructions:input.instructions,ratio:snapshot.imageRatio??snapshot.ratio??'1:1'}:{target:chosen.name,productFacts:snapshot.productFacts,currentTitle:content.title??'',currentBody:selection?.text??content.body??'',currentTopics:JSON.stringify(content.topics??[]),instructions:input.instructions}),assetId=chosen.name==='image'?content.assetIds[chosen.slot!]:undefined
  if(input.repairAssetId&&(!assetId||assetId!==input.repairAssetId))throw conflict()
  const original=input.repairAssetId?await productOrigin(this.env.DB,this.userId,input.repairAssetId):undefined
  if(original){
   if(original.work?.id!==work.id||original.work.slot!==chosen.slot)throw conflict()
   if(!this.assets.public(await this.assets.row(original.referenceId)).available)throw new AuthError(410,'ASSET_UNAVAILABLE','商品原图已过期，无法按原图修复')
   variables.category=[original.subject.category,original.subject.item].filter(Boolean).join(' / ')
  }
  if(assetId&&!this.assets.public(await this.assets.row(assetId)).available)throw new AuthError(410,'ASSET_UNAVAILABLE','目标图片已过期或不可用')
  const source=assetId?await generatedStrategy(this.env.DB,this.userId,assetId):undefined
  const choice=original?.subject??(source?.choice?JSON.parse(source.choice):snapshot.imageOptions?.productChoice)
  const promptSubject=(choice&&[choice.category,choice.item].filter(Boolean).join(' / '))||source?.subject||work.sourceSubject||snapshot.category
  const repo=new ProviderRepository(this.env,this.userId,this.sessionId),credential=await repo.credential(input.credentialVersion),mappings=await repo.mappings(),saved={promptPins:await promptPins(this.env.DB),taskKind:task.kind,feature,variables,promptSubject,...(original?{productReference:original.referenceId}:{}),...(selection?{selection}:{}),...(assetId?{assetId}:{})}
  if(credential.version!==input.credentialVersion||!mappings.some(m=>m.purpose===purpose&&m.usable&&m.modelId===input.modelId&&m.version===input.mappingVersion&&m.credentialVersion===input.credentialVersion))throw new AuthError(409,'MODEL_MAPPING_CHANGED','模型、用途或Key已变化，请刷新确认')
  assertAllowed((await modelPolicy(this.env)).limits,purpose,input.modelId)
  if(chosen.name==='image'&&!mappings.some(m=>m.purpose===purpose&&m.modelId===input.modelId&&m.credentialVersion===input.credentialVersion&&m.directUse)&&!profileVerified((await repo.model(input.modelId,input.credentialVersion))?.capabilities.image_edit,variables.ratio,original?2:1))throw new AuthError(409,'IMAGE_PROFILE_UNVERIFIED',original?'请先验证目标比例的双参考图编辑能力':'请先验证目标比例的单参考图编辑能力')
  await repo.assertNoSecret(saved)
  const id=crypto.randomUUID(),now=Date.now()
  await this.prepare(`INSERT INTO full_note_edits(id,user_id,work_id,task_id,task_version,target,slot,target_path,revision_path,target_revision,credential_version,model_id,mapping_version,request_hash,input_fingerprint,input_json,created_at,expires_at)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${validSessionSql()}
   AND EXISTS(SELECT 1 FROM works WHERE id=? AND user_id=? AND deleted_at IS NULL AND COALESCE(json_extract(target_revisions_json,?),1)=?)
   AND EXISTS(SELECT 1 FROM tasks WHERE id=? AND user_id=? AND kind=? AND version=? AND deleted_at IS NULL)
   AND EXISTS(SELECT 1 FROM generation_keys WHERE user_id=? AND version=? AND status!='deleted')
   AND EXISTS(SELECT 1 FROM generation_mappings x JOIN generation_models m ON m.user_id=x.user_id AND m.model_id=x.model_id AND m.credential_version=x.credential_version WHERE x.user_id=? AND x.purpose=? AND x.model_id=? AND x.version=? AND x.credential_version=? AND m.available=1 AND (x.direct_use=1 OR json_extract(m.capabilities_json,?)='verified') AND ${modelEligibility})
   AND NOT EXISTS(SELECT 1 FROM image_batches WHERE user_id=? AND status='active' AND expires_at>? AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.result_id=image_batches.id AND j.user_id=image_batches.user_id AND j.state IN ('running','queued')))
   AND NOT EXISTS(SELECT 1 FROM full_note_edits WHERE user_id=? AND status IN ('pending','running') AND expires_at>?)
   ON CONFLICT(user_id,request_hash) DO NOTHING`).bind(id,this.userId,work.id,task.id,task.version,chosen.name,chosen.slot,chosen.path,chosen.revisionPath,revision,input.credentialVersion,input.modelId,input.mappingVersion,requestHash,fingerprint,JSON.stringify(saved),now,now+3600000,this.sessionId,this.userId,now,work.id,this.userId,chosen.revisionPath,revision,task.id,this.userId,task.kind,task.version,this.userId,input.credentialVersion,this.userId,purpose,input.modelId,input.mappingVersion,input.credentialVersion,'$.'+purpose+'.status',this.userId,now,this.userId,now).run()
  const created=await this.byRequest(idempotencyKey);if(!created)throw new AuthError(409,'EDIT_LIMIT','请先结束进行中的修改或生成批次，并确认作品及模型设置仍可用');if(created.input_fingerprint!==fingerprint)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求标识已被占用');return this.get(created.id)
 }
 async enqueue(id:string,wash?:import('../../src/shared/photo-wash').WashChoice){
  requireQueue(this.env)
  const detail=await this.get(id)
  if(!['pending','running'].includes(detail.status))return detail
  const key='edit-'+id,now=Date.now()
  await checkQueue(this.env,this.userId,detail.target==='image'?'single':'copywriting')
  await this.prepare(`INSERT INTO studio_jobs(id,user_id,session_id,kind,task_id,request_key,result_id,payload,created_at,updated_at,prompt_pins)
   SELECT ?,user_id,?,CASE WHEN target='image' THEN 'single' ELSE 'copywriting' END,task_id,?,id,?,?,?,${promptPinsSql}
   FROM full_note_edits WHERE id=? AND user_id=? AND status='pending' AND expires_at>?
   ON CONFLICT(user_id,request_key) DO NOTHING`)
   .bind(crypto.randomUUID(),this.sessionId,key,JSON.stringify({workKind:this.workKind,wash}),now,now,id,this.userId,now).run()
  const queueId=await this.prepare('SELECT id FROM studio_jobs WHERE user_id=? AND request_key=?').bind(this.userId,key).first<string>('id')
  if(!queueId)return this.get(id)
  await wake(this.env,this.userId)
  return {...detail,queueId}
 }
 async execute(id:string,background=false){
  if(!background&&await this.prepare("SELECT 1 FROM studio_jobs WHERE user_id=? AND request_key=? AND state IN ('queued','running')").bind(this.userId,'edit-'+id).first())throw new AuthError(409,'TASK_PENDING','此修改已进入任务队列')
  const view=await this.get(id);if(view.status!=='pending')return view
  const row=(await this.row(id))!,saved=JSON.parse(row.input_json)
  try{await this.runs.execute({promptPins:saved.promptPins,kind:'text',capability:row.target==='image'?'image_edit':'text',feature:saved.feature,promptSubject:saved.promptSubject,variables:saved.variables,imageRatio:saved.variables.ratio,assetId:saved.assetId,...(saved.productReference?{assetIds:[saved.assetId,saved.productReference]}:{}),modelId:row.model_id,credentialVersion:row.credential_version,idempotencyKey:'noteedit_'+row.id,creation:{kind:row.target==='image'?'images':'copywriting',taskKind:saved.taskKind??'full-note',taskId:row.task_id,taskVersion:row.task_version,mappingVersion:row.mapping_version,input:saved.variables,edit:{id:row.id,workId:row.work_id}}})}
  catch(error){if(error instanceof AuthError&&error.status<500&&!['PROVIDER_CAPACITY','PROVIDER_BUSY','CALL_NO_LONGER_VALID'].includes(error.code))await this.prepare("UPDATE full_note_edits SET status='failed',error_code=?,completed_at=? WHERE id=? AND user_id=? AND status='pending' AND provider_run_id IS NULL").bind(error.code,Date.now(),id,this.userId).run();else throw error}
  return this.get(id)
 }
 async cancel(id:string){if(!await this.row(id))throw missing();await this.prepare(`UPDATE full_note_edits SET status='cancelled',completed_at=? WHERE id=? AND user_id=? AND status='pending' AND ${validSessionSql()}`).bind(Date.now(),id,this.userId,this.sessionId,this.userId,Date.now()).run();return this.get(id)}
 async patch(workId:string,name:Target,expected:number,value:unknown){
  this.allowTarget(name)
  const chosen=target(name),normalized=textValue(name,value),work=await this.workRow(workId),now=Date.now()
  const changed=await this.prepare(`UPDATE works SET data_json=json_set(data_json,?,json(?)),target_revisions_json=json_set(target_revisions_json,?,?),version=version+1,generation_edited=1,updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL AND COALESCE(json_extract(target_revisions_json,?),1)=? AND ${validSessionSql()} RETURNING *`).bind(chosen.path,JSON.stringify(normalized),chosen.revisionPath,expected+1,now,work.id,this.userId,chosen.revisionPath,expected,this.sessionId,this.userId,now).first<Row>()
  if(!changed)throw conflict();return mapBusinessRecord(changed)
 }
 async images(workId:string,input:unknown,expected:number,active?:unknown){
  this.allowTarget('image')
  const work=await this.workRow(workId),content=JSON.parse(work.data_json),rev=revisions(work.target_revisions_json)
  const stale=()=>new AuthError(409,'IMAGE_LIST_CHANGED','图片列表已变化，请采用已保存图片后重新调整；文字编辑已保留')
  if(work.deleted_at)throw new AuthError(409,'IN_TRASH','请先恢复作品');if(rev.imageList!==expected)throw stale()
  let ids:string[];try{ids=arrangeNoteImages(content.assetIds,input)}catch(error){throw new AuthError(400,'INVALID_IMAGE_LIST',error instanceof Error?error.message:'图片列表不正确')}
  const variants:import('../../src/shared/note-delivery').LiveVariant[]=(content.liveVariants??[]).filter((v:{imageId:string})=>ids.includes(v.imageId))
  if(active!==undefined){
   if(!Array.isArray(active)||new Set(active).size!==active.length||active.some(id=>!variants.some(v=>v.imageId===id)))throw new AuthError(400,'INVALID_IMAGE_LIST','请使用本作品已有的实况版本')
   for(const v of variants)v.active=active.includes(v.imageId)
  }
  if(sameNoteImages(content.assetIds,ids)&&JSON.stringify(variants)===JSON.stringify(JSON.parse(work.data_json).liveVariants??[]))return this.work(workId)
  const now=Date.now(),row=await this.prepare(`UPDATE works SET data_json=CASE WHEN json_type(data_json,'$.liveVariants') IS NULL THEN json_set(data_json,'$.assetIds',json(?)) ELSE json_set(data_json,'$.assetIds',json(?),'$.liveVariants',json(?)) END,target_revisions_json=json_set(target_revisions_json,'$.imageList',?,'$.images',json(?)),version=version+1,generation_edited=1,updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL AND COALESCE(json_extract(target_revisions_json,'$.imageList'),1)=? AND ${validSessionSql()} RETURNING *`).bind(JSON.stringify(ids),JSON.stringify(ids),JSON.stringify(variants),expected+1,JSON.stringify(rev.images.map(n=>n+1)),now,work.id,this.userId,expected,this.sessionId,this.userId,now).first<Row>()
  if(!row)throw stale();return mapBusinessRecord(row)
 }
 async replaceImage(workId:string,slot:number,assetId:string,expected:number){
  this.allowTarget('image');const chosen=target('image',slot),work=await this.workRow(workId),data=JSON.parse(work.data_json),rev=revisions(work.target_revisions_json)
  if(work.deleted_at)throw new AuthError(409,'IN_TRASH','请先恢复作品');if(!data.assetIds?.[slot]||rev.images[slot]!==expected)throw conflict()
  const asset=await this.assets.row(assetId);if(!this.assets.public(asset).available)throw new AuthError(410,'ASSET_UNAVAILABLE','替换图片已过期或不可用')
  if(data.assetIds[slot]===assetId)return this.work(workId);if(data.assetIds.includes(assetId))throw new AuthError(400,'INVALID_IMAGE_LIST','当前作品已有这张图片，不能重复添加')
  const now=Date.now(),row=await this.prepare(`UPDATE works SET data_json=json_set(data_json,?,?),target_revisions_json=json_set(target_revisions_json,?,?,'$.imageList',COALESCE(json_extract(target_revisions_json,'$.imageList'),1)+1),version=version+1,generation_edited=1,updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL AND COALESCE(json_extract(target_revisions_json,?),1)=? AND ${validSessionSql()}
   AND NOT EXISTS(SELECT 1 FROM json_each(works.data_json,'$.assetIds') image WHERE image.value=? AND CAST(image.key AS INTEGER)!=?) AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.status='active' AND a.expires_at>? AND g.status='active' AND g.expires_at>?) RETURNING *`).bind(chosen.path,assetId,chosen.revisionPath,expected+1,now,work.id,this.userId,chosen.revisionPath,expected,this.sessionId,this.userId,now,assetId,slot,assetId,this.userId,now,now).first<Row>()
  if(!row)throw conflict();return mapBusinessRecord(row)
 }
 async reference(workId:string){
  const work=await this.workRow(workId),snapshot=JSON.parse(work.input_json)
  if(work.generation_run_id){const original=await this.prepare('SELECT result_json FROM provider_runs WHERE id=? AND user_id=?').bind(work.generation_run_id,this.userId).first<{result_json:string}>(),raw=JSON.parse(original?.result_json??'{}'),result=raw.copies?.[work.copy_index]??raw;return {title:result.title??'',body:result.body??'',topics:result.tags??[],assetIds:result.assetId?[result.assetId]:[],productFacts:snapshot.productFacts??'',category:snapshot.category??'',requirements:snapshot.requirements??''}}
  const rows=(await this.prepare("SELECT i.stage,i.role,r.result_json FROM image_batch_items i JOIN provider_runs r ON r.id=i.provider_run_id AND r.user_id=i.user_id WHERE i.batch_id=? AND i.user_id=? AND i.status='succeeded' AND r.status='succeeded' ORDER BY i.ordinal").bind(work.generation_batch_id,this.userId).all<{stage:string;role:string|null;result_json:string}>()).results
  const copy=rows.find(r=>r.role==='copywriting'),text=copy?JSON.parse(copy.result_json):{}
  return {title:text.title??'',body:text.body??'',topics:text.tags??[],assetIds:rows.filter(r=>r.stage==='image').map(r=>JSON.parse(r.result_json).assetId),productFacts:snapshot.productFacts??'',category:snapshot.category??'',requirements:snapshot.requirements??''}
 }
 async content(workId:string,input:unknown){
  this.allowTarget('body')
  if(!input||typeof input!=='object'||Array.isArray(input))throw new AuthError(400,'INVALID_CONTENT','请提供要保存的文字字段')
  const fields=input as Record<string,unknown>;keys(fields,['title','body','topics']);const names=(['title','body','topics'] as const).filter(name=>Object.hasOwn(fields,name));if(!names.length)throw new AuthError(400,'INVALID_CONTENT','没有要保存的文字')
  const changes=names.map(name=>{const raw=fields[name];if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new AuthError(400,'INVALID_CONTENT','文字保存格式不正确');const patch=raw as Record<string,unknown>;keys(patch,['value','expectedRevision']);return {name,value:textValue(name,patch.value),revision:version(patch.expectedRevision)}})
  const work=await this.workRow(workId),now=Date.now(),values=changes.flatMap(c=>['$.'+c.name,JSON.stringify(c.value)]),revisions=changes.flatMap(c=>['$.'+c.name,c.revision+1]),guards=changes.flatMap(c=>['$.'+c.name,c.revision])
  const row=await this.prepare(`UPDATE works SET data_json=json_set(data_json,${changes.map(()=> '?,json(?)').join(',')}),target_revisions_json=json_set(target_revisions_json,${changes.map(()=> '?,?').join(',')}),version=version+1,generation_edited=1,updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL AND ${changes.map(()=> 'COALESCE(json_extract(target_revisions_json,?),1)=?').join(' AND ')} AND ${validSessionSql()} RETURNING *`).bind(...values,...revisions,now,work.id,this.userId,...guards,this.sessionId,this.userId,now).first<Row>()
  if(!row)throw conflict();return mapBusinessRecord(row)
 }
 async apply(id:string){
  const view=await this.get(id),row=(await this.row(id))!;if(row.applied_at)return this.work(row.work_id)
  if(view.status!=='succeeded'||!view.run?.result)throw new AuthError(409,'OUTPUT_NOT_READY','只有已确认成功的候选可以应用')
  let value=row.target==='image'?view.run.result.assetId:textValue(row.target,view.run.result.value,true)
  const saved=JSON.parse(row.input_json)
  if(row.target==='body'&&saved.selection){const current=await this.workRow(row.work_id);if(revisions(current.target_revisions_json).body!==row.target_revision)throw conflict();try{value=replaceNoteSelection(JSON.parse(current.data_json).body??'',saved.selection,value as string)}catch(e){throw new AuthError(400,'INVALID_SELECTION',e instanceof Error?e.message:'正文选区不正确')}}
  if(row.target==='image'&&(!view.run.asset?.available||view.run.asset.assetType!=='generated_image'))throw new AuthError(410,'ASSET_UNAVAILABLE','新图片已过期或不可用，原图保持不变')
  const now=Date.now(),guard=row.target==='image'?"AND NOT EXISTS(SELECT 1 FROM json_each(works.data_json,'$.assetIds') image WHERE image.value=? AND CAST(image.key AS INTEGER)!=?) AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.asset_type='generated_image' AND a.status='active' AND a.expires_at>? AND g.status='active' AND g.expires_at>?)":''
  const result=await this.env.DB.batch([
   this.prepare(`UPDATE works SET data_json=json_set(data_json,?,json(?)),target_revisions_json=json_set(target_revisions_json,?,?${row.target==='image'?",'$.imageList',COALESCE(json_extract(target_revisions_json,'$.imageList'),1)+1":''}),version=version+1,generation_edited=1,updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL AND COALESCE(json_extract(target_revisions_json,?),1)=? AND ${validSessionSql()}
    AND EXISTS(SELECT 1 FROM tasks WHERE id=? AND user_id=? AND version=? AND deleted_at IS NULL)
    AND EXISTS(SELECT 1 FROM full_note_edits e JOIN provider_runs r ON r.id=e.provider_run_id AND r.user_id=e.user_id WHERE e.id=? AND e.user_id=? AND e.work_id=works.id AND e.status='succeeded' AND e.applied_at IS NULL AND r.status='succeeded') ${guard} RETURNING *`).bind(row.target_path,JSON.stringify(value),row.revision_path,row.target_revision+1,now,row.work_id,this.userId,row.revision_path,row.target_revision,this.sessionId,this.userId,now,row.task_id,this.userId,row.task_version,id,this.userId,...(row.target==='image'?[value,row.slot,value,this.userId,now,now]:[])),
   this.prepare('UPDATE full_note_edits SET applied_at=? WHERE id=? AND user_id=? AND applied_at IS NULL AND changes()=1').bind(now,id,this.userId),
  ])
  if(result[0].meta.changes===1&&result[0].results[0])return mapBusinessRecord(result[0].results[0] as unknown as Row)
  if(!(await this.row(id))?.applied_at)throw conflict();return this.work(row.work_id)
 }
}
