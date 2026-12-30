import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {digest} from '../auth/crypto'
import {BusinessRepository} from '../business/repository'
import {creationContext} from '../notes/creation-context'
import {normalizeVariables} from '../prompts/engine'
import {ProviderRuns} from '../providers/runs'
interface Input{taskId:string;expectedVersion:number;credentialVersion:number;modelId:string;mappingVersion:number;idempotencyKey:string}
interface RequestRow{id:string;creation_task_id:string;creation_task_version:number;credential_version:number;model_id:string;creation_mapping_version:number}
const missing=()=>new AuthError(404,'NOT_FOUND','话题推荐记录不存在或不可访问')
export class TopicRecommendationService{
 readonly runs:ProviderRuns;readonly records:BusinessRepository
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string){this.runs=new ProviderRuns(env,userId,sessionId);this.records=new BusinessRepository(env.DB,userId)}
 private key(id:string){if(!/^[A-Za-z0-9_-]{16,100}$/.test(id))throw new AuthError(400,'INVALID_IDEMPOTENCY','请求标识格式不正确');return 'topics_'+id}
 private async requestRow(key:string){return this.env.DB.prepare("SELECT id,creation_task_id,creation_task_version,credential_version,model_id,creation_mapping_version FROM provider_runs WHERE user_id=? AND idempotency_key=? AND feature='topics' AND capability='text' AND creation_task_id IS NOT NULL AND creation_batch_id IS NULL AND creation_edit_id IS NULL").bind(this.userId,await digest(this.env.SESSION_PEPPER,'provider-idempotency',this.key(key))).first<RequestRow>()}
 async get(id:string){if(!await this.env.DB.prepare("SELECT id FROM provider_runs WHERE id=? AND user_id=? AND feature='topics' AND capability='text' AND creation_task_id IS NOT NULL AND creation_batch_id IS NULL AND creation_edit_id IS NULL").bind(id,this.userId).first())throw missing();return this.runs.get(id)}
 async request(key:string){const previous=await this.requestRow(key);if(!previous)throw missing();return this.get(previous.id)}
 list(taskId:string|undefined,limit:number,offset:number){return this.runs.listCreations(taskId,limit,offset,'copywriting','topics')}
 async generate(input:Input){
  const previous=await this.requestRow(input.idempotencyKey)
  if(previous){if(previous.creation_task_id!==input.taskId||previous.creation_task_version!==input.expectedVersion||previous.credential_version!==input.credentialVersion||previous.model_id!==input.modelId||previous.creation_mapping_version!==input.mappingVersion)throw new AuthError(409,'IDEMPOTENCY_CONFLICT','请求标识已用于其他任务或模型版本');return this.get(previous.id)}
  const task=await this.records.get('tasks',input.taskId)
  if(task.deletedAt||task.version!==input.expectedVersion)throw new AuthError(409,'VERSION_CONFLICT','任务已关闭或被修改，请先读取最新草稿')
  if(task.kind!=='topics')throw new AuthError(400,'UNSUPPORTED_FEATURE','请选择话题任务')
  const context=await creationContext(this.env,this.userId,task.data)
  if(!context.sourceNote)throw new AuthError(400,'SOURCE_REQUIRED','请先解析原笔记，再推荐相关话题')
  const variables=normalizeVariables('topics',{...context,requirements:task.data.requirements??'',style:task.data.style??'自然'})
  // The existing DB creation_kind CHECK remains unchanged. Feature and taskKind
  // distinguish topics; copywriting history and work saving explicitly exclude it.
  const run=await this.runs.execute({kind:'text',capability:'text',feature:'topics',variables,credentialVersion:input.credentialVersion,modelId:input.modelId,idempotencyKey:this.key(input.idempotencyKey),creation:{kind:'copywriting',taskKind:'topics',taskId:task.id,taskVersion:task.version,mappingVersion:input.mappingVersion,input:variables}})
  return this.get(run.id)
 }
}
