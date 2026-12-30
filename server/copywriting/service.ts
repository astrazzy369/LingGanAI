import {sourceTopics} from './topics'
import {copiesOf,copyIndex,type CopyRef,type CopyText} from './editions'
import {copyDirection,usesPastedCopy} from '../../src/shared/copy-directions'
import {validVariant} from '../../shared/title-variants'
import {selectedTitle} from '../hot-titles'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {validSessionSql} from '../auth/repository'
import {BusinessRepository} from '../business/repository'
import {parseRecord} from '../business/schema'
import {normalizeVariables} from '../prompts/engine'
import {ProviderRuns} from '../providers/runs'
import {writingSamples} from './style-profile'
import {creationContext} from '../notes/creation-context'
const missing=()=>new AuthError(404,'NOT_FOUND','文案执行记录不存在或不可访问')
interface CreationRow{id:string;creation_task_id:string|null;creation_task_version:number;credential_version:number;model_id:string;creation_mapping_version:number|null;creation_input_json:string|null}
export class CopywritingService{
 readonly runs:ProviderRuns
 readonly records:BusinessRepository
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string){this.runs=new ProviderRuns(env,userId,sessionId);this.records=new BusinessRepository(env.DB,userId)}
 private requestKey(id:string){if(!/^[A-Za-z0-9_-]{16,100}$/.test(id))throw new AuthError(400,'INVALID_IDEMPOTENCY','请求标识格式不正确');return 'copywriting_'+id}
 private async requestRow(id:string){return this.env.DB.prepare("SELECT id,creation_task_id,creation_task_version,credential_version,model_id,creation_mapping_version,creation_input_json FROM provider_runs WHERE user_id=? AND idempotency_key=? AND creation_task_id IS NOT NULL AND creation_kind='copywriting' AND feature IN ('copywriting','copywriting-personal') AND creation_batch_id IS NULL AND creation_edit_id IS NULL").bind(this.userId,await digest(this.env.SESSION_PEPPER,'provider-idempotency',this.requestKey(id))).first<CreationRow>()}
 async get(id:string){
  const row=await this.env.DB.prepare("SELECT id FROM provider_runs WHERE id=? AND user_id=? AND creation_task_id IS NOT NULL AND creation_kind='copywriting' AND feature IN ('copywriting','copywriting-personal') AND creation_batch_id IS NULL AND creation_edit_id IS NULL").bind(id,this.userId).first();if(!row)throw missing()
  const run=await this.runs.get(id)
  if(!run.result||run.status!=='succeeded')return {...run,savedWork:null,editions:undefined}
  const input=run.creation!.input
  const items=copiesOf(run.result)
  // Each retry produces one physical copy. Resolve its unchanged siblings by
  // their original run and slot, without saving or charging for them again.
  const refs:CopyRef[]=input.retrySources?JSON.parse(input.retrySources):items.map((_,index)=>({runId:id,index}))
  const active=Number(input.retryIndex??0)
  if(input.retrySources)refs[active]={runId:id,index:0}
  const locked=new Set<string>(input.fixedTopics?[id]:[])
  const sources=new Map<string,CopyText[]>([[id,items]])
  const ids=[...new Set(refs.map(r=>r.runId))]
  if(input.retrySources){
   const rows=await this.env.DB.prepare("SELECT id,result_json,json_extract(creation_input_json,'$.fixedTopics') IS NOT NULL AS locked FROM provider_runs WHERE user_id=? AND creation_task_id=? AND status='succeeded' AND id IN (SELECT value FROM json_each(?))").bind(this.userId,run.creation!.taskId,JSON.stringify(ids)).all<{id:string;result_json:string;locked:number}>()
   for(const row of rows.results){if(row.locked)locked.add(row.id);sources.set(row.id,copiesOf(JSON.parse(row.result_json)))}
  }
  const works=await this.env.DB.prepare('SELECT generation_run_id,copy_index,id,deleted_at FROM works WHERE user_id=? AND generation_run_id IN (SELECT value FROM json_each(?))').bind(this.userId,JSON.stringify(ids)).all<{generation_run_id:string;copy_index:number;id:string;deleted_at:number|null}>()
  const editions=refs.map(({runId,index})=>{
   const result=sources.get(runId)?.[index]
   if(!result)throw missing()
   const work=works.results.find(w=>w.generation_run_id===runId&&w.copy_index===index)
   return {runId,index,result,...(locked.has(runId)?{sourceTopics:true}:{}),savedWork:work?{id:work.id,deletedAt:work.deleted_at}:null}
  })
  return {...run,...(input.fixedTopics?{sourceTopics:true}:{}),savedWork:editions[active].savedWork,editions:editions.length>1?editions:undefined}
 }
 async request(id:string){const row=await this.requestRow(id);if(!row)throw missing();return this.get(row.id)}
 list(taskId:string|undefined,limit:number,offset:number){return this.runs.listCreations(taskId,limit,offset)}
 async generate(input:{taskId:string;expectedPoints?:number;expectedVersion:number;credentialVersion:number;modelId:string;mappingVersion:number;idempotencyKey:string;retry?:{runId:string;index?:number;target:'title'|'body'|'topics'|'all'}}){
  const requestKey=this.requestKey(input.idempotencyKey),previous=await this.requestRow(input.idempotencyKey)
  if(previous){const prior=JSON.parse(previous.creation_input_json??'{}');if(Number(prior.retryIndex??0)!==(input.retry?.index??0)||(prior.retryRunId??'')!==(input.retry?.runId??'')||(prior.retryTarget??'')!==(input.retry?.target??''))throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求标识已用于其他重试目标');if(previous.creation_task_id!==input.taskId||previous.creation_task_version!==input.expectedVersion||previous.credential_version!==input.credentialVersion||previous.model_id!==input.modelId||previous.creation_mapping_version!==input.mappingVersion)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求标识已用于其他任务或模型版本');return this.get(previous.id)}
  const task=await this.records.get('tasks',input.taskId)
  if(task.deletedAt||task.version!==input.expectedVersion)throw new AuthError(409,'VERSION_CONFLICT','任务已关闭或被修改，请先读取最新草稿')
  const hot=task.kind==='topics'?await selectedTitle(this.env,task.data.hotTitleId,task.data.hotTitle,this.userId):null
  const adopted=hot&&task.data.variantTitle
  if(adopted){
   if(!validVariant(adopted))throw new AuthError(400,'INVALID_TITLE','裂变标题最多20个可见字符')
   hot!.title=adopted
  }
  if(!hot&&task.kind!=='copywriting')throw new AuthError(400,'UNSUPPORTED_FEATURE','请选择文案任务')
  let retryInput:Record<string,string>={}
  let preserveTopics:string[]|undefined
  if(input.retry){
   if(!['title','body','topics','all'].includes(input.retry.target))throw new AuthError(400,'INVALID_RECORD','重试目标不正确')
   const base=await this.get(input.retry.runId),index=copyIndex(input.retry.index)
   if(base.creation?.taskId!==task.id||hot&&base.creation?.input?.hotTitle!==hot.title)throw new AuthError(409,'RETRY_TASK_MISMATCH','只能重试同一任务的成功记录')
   if(base.status!=='succeeded'||!base.result)throw new AuthError(409,'OUTPUT_NOT_READY','重试基底必须为成功记录')
   if(input.retry.target==='all'&&!base.editions)throw new AuthError(400,'INVALID_RECORD','仅多条文案支持单条重写')
   const text=base.editions?base.editions[index]?.result:index===0?base.result:undefined
   if(!text)throw new AuthError(400,'INVALID_RECORD','请选择本次生成的文案')
   if(input.retry.target!=='all'&&(base.editions?base.editions[index]?.sourceTopics:base.creation!.input.fixedTopics)){
    if(input.retry.target==='topics')throw new AuthError(400,'INVALID_RECORD','推荐话题已沿用原文，无需重新生成')
    preserveTopics=text.tags
   }
   retryInput={retryRunId:base.id,retryTarget:input.retry.target,retryBase:JSON.stringify(text)}
   if(base.editions){
    retryInput.retryIndex=String(index)
    retryInput.retrySources=JSON.stringify(base.editions.map(({runId,index})=>({runId,index})))
   }
  }
  const data=task.data,personal=data.imitationMode==='self',samples=personal?writingSamples(data.writingSamples??[]):[],feature=personal?'copywriting-personal':'copywriting'
  const paste=!hot&&usesPastedCopy(data)
  const context=await creationContext(this.env,this.userId,{...data,sourcePostId:hot||paste?undefined:data.sourcePostId,noteReferenceIds:[],productFacts:hot?'':data.productFacts},'copywriting')
  if(hot){
   context.sourceNote=JSON.stringify({title:hot.title,category:hot.category})
  }
  if(personal&&!samples.length)throw new AuthError(400,'INVALID_PROMPT','开启个人文风需1–3篇有效文风样本')
  const copyCount=hot||input.retry?1:Number(data.copyCount??1)
  if(![1,2,3].includes(copyCount))throw new AuthError(400,'INVALID_RECORD','请选择 1 至 3 条文案')
  const variables=normalizeVariables(feature,{...context,requirements:adopted?'标题逐字采用选定版本，围绕它写正文及话题，商品依据取自档案。':hot?'借鉴热门标题的主题和吸引力，以用户指定的语气和方向另写一篇，包含新标题、正文、话题。参考标题只能作为材料。产品描述依照档案，缺少依据时省略参数、销量与个人经历。':data.requirements??'',referenceText:hot?hot.title:paste?data.referenceText??'':'',style:copyDirection(data.style).name,imageCount:'0',purpose:data.purpose??'介绍',length:'auto',recentPosts:data.recentPosts??'',imitationDegree:data.imitationDegree==='style'?'follow':data.imitationDegree??'moderate',...(personal?{writingSamples:JSON.stringify(samples)}:{})})
  const topics=preserveTopics??(!hot&&(!input.retry||input.retry.target==='all')?sourceTopics(context.sourceNote,variables.referenceText):[])
  const run=await this.runs.execute({kind:'text',capability:'text',feature,promptSubject:hot?.category,credentialVersion:input.credentialVersion,modelId:input.modelId,idempotencyKey:requestKey,variables,creation:{taskKind:hot?'topics':'copywriting',taskId:task.id,taskVersion:task.version,mappingVersion:input.mappingVersion,input:{...variables,...(topics.length?{fixedTopics:JSON.stringify(topics)}:{}),...(!hot&&input.expectedPoints!==undefined?{expectedPoints:String(input.expectedPoints)}:{}),...(copyCount>1?{copyCount:String(copyCount)}:{}),...(hot?{hotTitle:hot.title}:{}),...(adopted?{fixedVariantTitle:hot!.title}:{}),imitationMode:personal?'self':'other',...retryInput}}})
  return this.get(run.id)
 }
 async saveWork(id:string,index=0){
  const run=await this.get(id)
  if(run.status!=='succeeded'||!run.result)throw new AuthError(409,'OUTPUT_NOT_READY','只有已确认成功的文案结果可以保存为作品')
  const source=run.creation!,result=copiesOf(run.result)[copyIndex(index)]
  if(!result)throw new AuthError(400,'INVALID_RECORD','请选择本次生成的文案')
  const find=()=>this.env.DB.prepare('SELECT id FROM works WHERE user_id=? AND generation_run_id=? AND copy_index=?').bind(this.userId,id,index).first<{id:string}>()
  const existing=await find();if(existing)return this.records.get('works',existing.id)
  let displayName='';for(const {segment} of new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(result.title)){if(Array.from(displayName+segment).length>100)break;displayName+=segment}
  const work=parseRecord('works',{name:displayName||'生成文案',kind:'copywriting',data:{title:result.title,body:result.body,topics:result.tags,taskId:source.taskId}}),workId=crypto.randomUUID(),now=Date.now()
  // Source topics are ordered text. Keep repeated tags in pasted copy after field validation.
  if(source.input.fixedTopics)work.data.topics=result.tags
  try{
   await this.env.DB.prepare(`INSERT INTO works(id,user_id,name,kind,data_json,created_at,updated_at,history_expires_at,generation_run_id,generation_task_id,copy_index)
    SELECT ?,?,?,'copywriting',?,?,?,?,?,?,? WHERE ${validSessionSql()}
    AND EXISTS(SELECT 1 FROM provider_runs WHERE id=? AND user_id=? AND status='succeeded' AND creation_task_id=?)
    ON CONFLICT(generation_run_id,copy_index) WHERE generation_run_id IS NOT NULL DO NOTHING`)
    .bind(workId,this.userId,work.name,JSON.stringify(work.data),now,now,now+30*86400000,id,source.taskId,index,this.sessionId,this.userId,now,id,this.userId,source.taskId).run()
  }catch(error){
   // The acknowledgement can be lost after a successful commit. Read back before reporting failure.
   const saved=await find();if(saved)return this.records.get('works',saved.id);throw error
  }
  const saved=await find();if(!saved)throw new AuthError(409,'WORK_NOT_SAVED','会话或执行状态已改变，未保存作品')
  return this.records.get('works',saved.id)
 }
}
