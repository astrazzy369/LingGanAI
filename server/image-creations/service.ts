import {threeStages} from '../prompts/observation'
import {composeWork} from '../business/note-delivery'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {BusinessRepository} from '../business/repository'
import {AssetService} from '../assets/service'
import {ProviderRuns} from '../providers/runs'
import {normalizeVariables} from '../prompts/engine'
import {withDatabaseTime} from '../http/sql-time'
import {categoryLabel} from '../../src/shared/product-creation'
import {parseImageOptions} from '../../src/shared/image-settings'
import {creationContext,selectedPrimary} from '../notes/creation-context'
interface ImageInput{directPrompt?:boolean;taskId:string;expectedVersion:number;credentialVersion:number;modelId:string;mappingVersion:number;idempotencyKey:string}
export class ImageCreationService{
 readonly runs:ProviderRuns
 readonly records:BusinessRepository
 readonly assets:AssetService
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string){this.runs=new ProviderRuns(env,userId,sessionId);this.records=new BusinessRepository(env.DB,userId);this.assets=new AssetService(env,userId)}
 private prepare(sql:string){return this.env.DB.prepare(withDatabaseTime(sql))}
 private key(id:string){if(!/^[A-Za-z0-9_-]{16,100}$/.test(id))throw new AuthError(400,'INVALID_IDEMPOTENCY','请求标识格式不正确');return 'image_creation_'+id}
 private async requestRow(id:string){return this.prepare("SELECT id,creation_task_id,creation_task_version,credential_version,model_id,creation_mapping_version FROM provider_runs WHERE user_id=? AND idempotency_key=? AND creation_task_id IS NOT NULL AND creation_kind='images' AND creation_batch_id IS NULL AND creation_edit_id IS NULL AND capability IN ('image_generation','image_edit')").bind(this.userId,await digest(this.env.SESSION_PEPPER,'provider-idempotency',this.key(id))).first<{id:string;creation_task_id:string;creation_task_version:number;credential_version:number;model_id:string;creation_mapping_version:number}>()}
 async get(id:string){
  if(!await this.prepare("SELECT id FROM provider_runs WHERE id=? AND user_id=? AND creation_task_id IS NOT NULL AND creation_kind='images' AND creation_batch_id IS NULL AND creation_edit_id IS NULL AND capability IN ('image_generation','image_edit')").bind(id,this.userId).first())throw new AuthError(404,'NOT_FOUND','图片执行不存在或不可访问')
  const run=await this.runs.get(id),savedWork=await this.prepare('SELECT id,deleted_at AS deletedAt,(auto_saved=1 AND version=1 AND deleted_at IS NULL AND generation_edited=0) AS automatic FROM works WHERE user_id=? AND generation_run_id=?').bind(this.userId,id).first<{id:string;deletedAt:number|null;automatic:number}>()
  let asset:ReturnType<AssetService['public']>|null=null
  if(typeof run.result?.assetId==='string')try{asset=this.assets.public(await this.assets.row(run.result.assetId))}catch(error){if(!(error instanceof AuthError&&error.status===404))throw error}
  return {...run,savedWork,asset}
 }
 async request(id:string){const row=await this.requestRow(id);if(!row)throw new AuthError(404,'NOT_FOUND','图片执行不存在或不可访问');return this.get(row.id)}
 list(taskId:string|undefined,limit:number,offset:number){return this.runs.listCreations(taskId,limit,offset,'images')}
 async generate(input:ImageInput){
  const previous=await this.requestRow(input.idempotencyKey)
  if(previous){if(previous.creation_task_id!==input.taskId||previous.creation_task_version!==input.expectedVersion||previous.credential_version!==input.credentialVersion||previous.model_id!==input.modelId||previous.creation_mapping_version!==input.mappingVersion)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求标识已用于其他任务或模型版本');return this.get(previous.id)}
  const task=await this.records.get('tasks',input.taskId)
  if(task.deletedAt||task.version!==input.expectedVersion)throw new AuthError(409,'VERSION_CONFLICT','任务已关闭或被修改，请先读取最新草稿')
  if(task.kind!=='images')throw new AuthError(400,'UNSUPPORTED_FEATURE','请选择图片任务')
  if(Number(task.data.imageCount??1)>1||task.data.referenceStrategy==='per-image'&&((task.data.noteReferenceIds as string[]|undefined)?.length!==1||task.data.imageCount!==1))throw new AuthError(400,'MULTI_PLAN_REQUIRED','多张创作请先创建整体差异规划批次')
  const mode=task.data.imageMode??'free',feature=mode==='free'?'image-free':mode==='inspire'?'image-inspire':mode==='scene-renew'?'image-scene':null
  if(!feature)throw new AuthError(400,'INVALID_IMAGE_INPUT','单图模式不受支持')
  const context=await creationContext(this.env,this.userId,task.data)
  const ids=task.data.assetIds as string[]|undefined,reference=selectedPrimary(task.data)
  if(await threeStages(this.env.DB,this.env.promptPins)){
   if(reference)throw new AuthError(400,'MULTI_PLAN_REQUIRED','带参考图时请使用图片生成的逐张识别、规划和生图流程')
   context.sourceNote=''
  }
  if(!reference&&!context.sourceNote&&!String(task.data.requirements??'').trim())throw new AuthError(400,'INVALID_IMAGE_INPUT','请选择有效参考图或填写明确创作要求')
  if(mode!=='free'&&!reference)throw new AuthError(400,'IMAGE_REQUIRED','此模式需要选择一张有效参考图')
  if(reference){if(!ids?.includes(reference))throw new AuthError(400,'INVALID_IMAGE_INPUT','参考图必须来自当前任务图片');if(!this.assets.public(await this.assets.row(reference)).available)throw new AuthError(410,'ASSET_UNAVAILABLE','参考图已过期或不可用')}
  const choice=parseImageOptions(task.data.imageOptions).productChoice
  if(task.data.referenceStrategy==='per-image'&&(!choice||choice.category==='通用商品'&&!choice.item))throw new AuthError(400,'CATEGORY_REQUIRED','请先选择商品类目')
  const variables=normalizeVariables(feature,{...context,category:input.directPrompt?'通用商品':choice?categoryLabel(choice):task.data.imageCategory||(task.data.sourcePostId?'笔记配图':''),requirements:task.data.requirements??'',ratio:String(task.data.imageRatio??'1:1')})
  if(input.directPrompt&&(mode!=='free'||reference||!String(task.data.requirements??'').trim()))throw new AuthError(400,'INVALID_IMAGE_INPUT','请填写生图提示词')
  const run=await this.runs.execute({directPrompt:input.directPrompt,kind:'text',capability:reference?'image_edit':'image_generation',feature,variables,assetId:reference||undefined,credentialVersion:input.credentialVersion,modelId:input.modelId,idempotencyKey:this.key(input.idempotencyKey),creation:{kind:'images',taskId:task.id,taskVersion:task.version,mappingVersion:input.mappingVersion,input:{...variables,imageMode:String(mode),imageReferenceId:reference}}})
  return this.get(run.id)
 }
 async saveWork(id:string,layout?:unknown,automatic=false){
  const run=await this.get(id)
  if(run.status!=='succeeded'||typeof run.result?.assetId!=='string')throw new AuthError(409,'OUTPUT_NOT_READY','只有成功的图片执行可以保存为作品')
  if(run.savedWork&&(automatic||!run.savedWork.automatic))return this.records.get('works',run.savedWork.id)
  if(!run.asset?.available||run.asset.assetType!=='generated_image')throw new AuthError(410,'ASSET_UNAVAILABLE','生成图片已过期或不可用，记录仍保留')
  const now=Date.now(),workId=crypto.randomUUID(),data=JSON.stringify({assetIds:[run.result.assetId],taskId:run.creation!.taskId,...await composeWork(this.env,this.userId,[run.result.assetId],layout,false)})
  try{
   await this.prepare(`INSERT INTO works(id,user_id,name,kind,data_json,created_at,updated_at,history_expires_at,generation_run_id,generation_task_id,auto_saved)
    SELECT ?,?,'单图作品','image',?,?,?,?,?,?,? WHERE ${validSessionSql()}
    AND EXISTS(SELECT 1 FROM provider_runs WHERE id=? AND user_id=? AND status='succeeded' AND creation_kind='images' AND creation_batch_id IS NULL AND creation_edit_id IS NULL AND json_extract(result_json,'$.assetId')=?)
    AND EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=? AND a.user_id=? AND a.asset_type='generated_image' AND a.status='active' AND a.expires_at>? AND g.status='active' AND g.expires_at>?)
    ON CONFLICT(generation_run_id,copy_index) WHERE generation_run_id IS NOT NULL DO UPDATE SET
    target_revisions_json=CASE WHEN json_extract(works.data_json,'$.assetIds') IS json_extract(excluded.data_json,'$.assetIds')
     THEN works.target_revisions_json ELSE json_set(works.target_revisions_json,'$.imageList',2,'$.images',json_array(2,2,2,2,2,2,2,2,2,2)) END,
    data_json=excluded.data_json,updated_at=excluded.updated_at,auto_saved=0,version=works.version+1
    WHERE excluded.auto_saved=0 AND works.user_id=excluded.user_id AND works.auto_saved=1 AND works.version=1 AND works.generation_edited=0 AND works.deleted_at IS NULL`)
    .bind(workId,this.userId,data,now,now,now+30*86400000,id,run.creation!.taskId,Number(automatic),this.sessionId,this.userId,now,id,this.userId,run.result.assetId,run.result.assetId,this.userId,now,now).run()
  }catch(error){const saved=await this.prepare('SELECT id FROM works WHERE user_id=? AND generation_run_id=?').bind(this.userId,id).first<{id:string}>();if(saved)return this.records.get('works',saved.id);throw error}
  const saved=await this.prepare('SELECT id FROM works WHERE user_id=? AND generation_run_id=?').bind(this.userId,id).first<{id:string}>()
  if(!saved)throw new AuthError(409,'WORK_NOT_SAVED','会话或文件状态已改变，未保存作品')
  return this.records.get('works',saved.id)
 }
}
