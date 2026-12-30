import type {Env} from '../../src/worker/env'
import {allowedModel} from '../../shared/model-limits'
import type {ModelOptions} from '../../shared/custom-api'
import {defaultLiveSettings,liveBatchLimit,liveIssue,type LiveSettings} from '../../src/shared/live-settings'
import {subjectKey} from '../../src/shared/prompt-scopes'
import {strategyFeature} from '../../src/shared/product-creation'
import {AuthError} from '../auth/errors'
import {requireUserModule} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AssetService,imageSignature} from '../assets/service'
import {BusinessRepository} from '../business/repository'
import {ProviderRepository} from '../providers/repository'
import {requireModelNetwork,readModelBudget} from '../providers/budget'
import {checkQueue} from '../providers/scheduling'
import {runtime} from '../providers/runtime'
import {videoTiming} from '../providers/timeouts'
import {imageDimensions} from '../providers/image-dimensions'
import {loadSkills} from '../prompts/skills'
import {photography,promptPins} from '../prompts/photography'
import {PromptRepository} from '../prompts/repository'
import {requireLiveProcessor} from '../media/client'
import {batchTicket,requireQueue,wake} from '../jobs/queue'
import {configuredVideo,liveSettings,probeVideoSettings,videoSettings} from './schema'
import {prepareLive,liveSeed} from './live-pipeline'
import {videoUnavailable} from './client'

const invalid=()=>new AuthError(400,'INVALID_VIDEO_SETTINGS','请检查参考图、视频参数和所选模型')
export async function original(env:Env,user:string,source:string){
 const service=new AssetService(env,user),asset=await service.row(source)
 if(!service.public(asset).available||!asset.content_type.startsWith('image/')||asset.file_size>8*1024*1024)throw invalid()
 const file=await env.MEDIA.get(asset.object_key)
 if(!file||file.size!==asset.file_size)throw invalid()
 const bytes=new Uint8Array(await file.arrayBuffer())
 if(bytes.length!==asset.file_size||!imageSignature(bytes,asset.content_type))throw invalid()
 return {bytes,type:asset.content_type}
}
export async function videoMapping(repo:ProviderRepository,model:unknown,version:unknown,mappingVersion:unknown){
 const state=await repo.modelState()
 const chosen=state.mappings.find(m=>m.purpose==='video'&&m.usable&&m.credentialVersion===version&&m.modelId===model&&(mappingVersion===undefined||m.version===mappingVersion))
 if(!chosen||!chosen.options||!allowedModel(state.policy.limits,'video',chosen.modelId))throw videoUnavailable()
 return {...chosen,options:chosen.options as ModelOptions}
}
export async function admit(env:Env,user:string,session:string,body:Record<string,unknown>,probe:boolean,request:string,fingerprint:string){
 const repo=new ProviderRepository(env,user,session)
 const mapping=await videoMapping(repo,body.modelId,body.credentialVersion,body.mappingVersion)
 requireModelNetwork(env)
 requireQueue(env)
 await requireUserModule(env,user,'live')
 await checkQueue(env,user,'live')
 const task=typeof body.taskId==='string'?await new BusinessRepository(env.DB,user).get('tasks',body.taskId):undefined
 if(task&&(task.kind!=='live'||task.version!==body.expectedVersion))throw invalid()
 const legacy=task?.data as Record<string,unknown>|undefined
 const ids=probe?[body.assetId]:legacy?[legacy.videoSourceId]:body.sourceAssetIds??[body.sourceAssetId]
 if(!Array.isArray(ids)||!ids.length||ids.length>liveBatchLimit||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(id)))throw invalid()
 const fixed=probe?probeVideoSettings(body.seconds,body.size):legacy?videoSettings(legacy.videoDuration??5,legacy.videoSize??'720x1280'):null
 const settings:LiveSettings=fixed?{...defaultLiveSettings(),seconds:fixed.seconds,quality:String(Math.min(fixed.width,fixed.height)) as LiveSettings['quality'],motionAmplitude:/适中|中等|moderate/.test(String(legacy?.motionAmplitude??''))?'moderate':'gentle',requirements:String(legacy?.motionDirection??'')}:liveSettings(body.settings)
 const count=settings.quantity??1
 if(ids.length>1&&ids.length!==count)throw invalid()
 const required=count+(settings.generationMode==='advanced'?ids.length:0)
 if((await readModelBudget(env,user)).remaining<required)throw new AuthError(429,'DAILY_SAFETY_LIMIT','本批调用次数超过今日剩余额度，尚未提交')
 const {modelId,options}=mapping
 const inputs=[]
 for(const id of ids){
  const file=await original(env,user,id)
  const dims=imageDimensions(file.bytes,file.type)
  if(!dims)throw invalid()
  const dimsOut=fixed??configuredVideo(settings,dims.width/dims.height)
  const problem=liveIssue(options,dimsOut.seconds,dimsOut.size)
  if(problem)throw new AuthError(409,'VIDEO_INPUT_INVALID',problem)
  inputs.push(dimsOut)
 }
 if(!probe)await requireLiveProcessor(env)
 const pins=await promptPins(env.DB),release=await loadSkills(env.DB,pins)
 if(!release)throw new AuthError(409,'PROMPT_NOT_FOUND','请先启用工作台基础 Skill')
 const subject=subjectKey([settings.productSubject?.category,settings.productSubject?.item].filter(Boolean).join(' / '))
 const h3=options.promptStyle==='h3'||options.promptStyle==='en'||((!options.promptStyle||options.promptStyle==='auto')&&/^minimax-h3(?:-|$)/i.test(modelId))
 const feature=h3?'live-h3':'live-delivery'
 const base=await new PromptRepository(env.DB).preview(feature,{duration:String(settings.seconds),requirements:settings.requirements,
  ...(!h3?{direction:settings.motionType??'subtle',amplitude:settings.motionAmplitude==='moderate'?'适中':'轻柔',productFacts:legacy?.productFacts??''}:{})},
  {area:'base',section:'i2v',subject,modelId,versionId:pins[feature],promptPins:pins,photographyId:pins[photography]})
 const snap={...base,strategyVersion:pins[strategyFeature],submittedPrompt:[base.sections.system,base.sections.i2v].filter(Boolean).join('\n')}
 const seeds=inputs.map(dim=>({...liveSeed(snap,{...dim,creationSettings:settings},subject,modelId),promptStyle:options.promptStyle}))
 const plans=await prepareLive(env,repo,release,ids,seeds,body.vision as Parameters<typeof prepareLive>[5])
 await repo.assertNoSecret({settings,plans,snap})
 const timing={...(await runtime(env)).times,...(options.timeoutSeconds?{video:options.timeoutSeconds}:{})}
 const now=Date.now(),deadline=now+videoTiming(timing).videoQueueMs(options.protocol,count)
 const batch=crypto.randomUUID(),statements=[]
 for(let i=0;i<count;i++){
  const id=i?crypto.randomUUID():batch,slot=ids.length===1?0:i
  const input={...inputs[slot],timing,options,protocol:options.protocol,providerSettings:inputs[slot],
   ...(!probe?{creationSettings:settings,silentLive:true,editBeforeDelivery:settings.seconds>=4,
    ...(settings.targets!=='android'?{appleDeliveryMode:'ios_shortcut'}:{})}:{})}
  const snapshot=JSON.stringify({...snap,...plans[slot]})
  statements.push(env.DB.prepare('INSERT INTO video_jobs(id,user_id,session_id,kind,task_id,task_version,source_asset_id,model_id,credential_version,mapping_version,request_hash,input_fingerprint,input_json,prompt_version_id,prompt_snapshot_json,created_at,updated_at,deadline_at,batch_id,output_index) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE '+validSessionSql())
   .bind(id,user,session,probe?'probe':'live',task?.id??null,task?.version??null,ids[slot],modelId,mapping.credentialVersion,mapping.version,i?request+':'+i:request,fingerprint,JSON.stringify(input),base.versionId,snapshot,now,now,deadline,count>1?batch:null,i,session,user,now))
  statements.push(env.DB.prepare("INSERT INTO provider_runs(id,user_id,model_id,credential_version,kind,capability,feature,idempotency_key,input_fingerprint,prompt_version_id,prompt_snapshot_json,status,deadline_at,created_at,updated_at,source_asset_id,billing_module) SELECT id,user_id,model_id,credential_version,?,'video','live','live-'||request_hash,input_fingerprint,prompt_version_id,prompt_snapshot_json,'submitted',deadline_at,created_at,updated_at,source_asset_id,'live' FROM video_jobs WHERE id=? AND user_id=?")
   .bind(probe?'probe':'text',id,user))
 }
 statements.push(batchTicket(env,user,session,'live',batch,count))
 const result=await env.DB.batch(statements)
 if(!result[0]?.meta.changes)throw new AuthError(409,'VIDEO_INPUT_CHANGED','会话已过期，请登录后继续')
 await wake(env,user).catch(()=>{/* durable queue is scanned again */})
 return batch
}
