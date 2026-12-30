import {localMotion,motionWarning} from '../../src/shared/live-motion'
import {englishH3} from './live-skills'
import type {Env} from '../../src/worker/env'
import {ProviderRepository} from '../providers/repository'
import {ProviderRuns} from '../providers/runs'
import {loadSkills,type Release} from '../prompts/skills'
import {loadProviderSecrets,containsAnySecret} from '../providers/secrets'
import {AuthError} from '../auth/errors'
import {compileLive,plannerText,readPlan,savedScenes,needsRewrite,type LivePlan,type LiveSeed} from './live-skills'
import type {VideoRow} from './service'

type Input={providerSettings?:{seconds:number};seconds:number;requirements?:string;creationSettings?:{
 generationMode?:'standard'|'advanced';motionAmplitude?:string;motionType?:string;requirements?:string;sceneDisplay?:string}}
type Snap={submittedPrompt:string;versionId?:string|null;feature:string;photographyVersion?:string;strategyVersion?:string;live?:LivePlan}
export function liveSeed(p:Snap,input:Input,subject:string,model:string,strategy?:string,multi=false):LiveSeed{
 const c=input.creationSettings
 return {generationMode:c?.generationMode??'standard',feature:p.feature,model,subject,action:c?.motionType??'subtle',manual:c?.sceneDisplay,
  seconds:String(input.providerSettings?.seconds??input.seconds),moderate:c?.motionAmplitude==='moderate',
  requirements:c?.requirements??input.requirements??'',legacy:p.submittedPrompt,photo:p.photographyVersion,
  strategy:p.strategyVersion??strategy,multi:multi||p.feature.endsWith('-multi'),custom:!!p.versionId&&!p.versionId.startsWith('craft-')}
}
// A batch has one movement note. The text rewrite is independent of the image.
export function rewriteSeed(seed:LiveSeed):LiveSeed{
 const {feature,model,action,moderate,requirements,seconds}=seed
 return {feature,model,action,moderate,requirements,seconds,subject:'通用商品',legacy:''}
}
export async function prepareLive(env:Env,repo:ProviderRepository,set:Release,sources:string[],seeds:LiveSeed[],vision?:{modelId:string;credentialVersion:number;version:number}){
 const db=env.DB,scenes=await savedScenes(db,repo.userId,sources)
 const model=seeds.some(seed=>seed.generationMode==='advanced')?(await repo.mappings()).find(m=>m.usable&&m.purpose==='vision'&&(!vision||m.modelId===vision.modelId&&m.credentialVersion===vision.credentialVersion&&m.version===vision.version)):undefined
 return Promise.all(seeds.map(async(seed,i)=>{
  if(seed.generationMode!=='advanced'&&englishH3(set,seed)&&localMotion(seed.requirements)===null)throw new AuthError(400,'LIVE_MOTION_UNKNOWN',motionWarning)
  const live:LivePlan={seed,evidence:scenes.get(sources[i])??{},release:set.id}
  if(seed.generationMode==='advanced'){
   const analysis=plannerText(set,seed)
   if(!model||!analysis)throw new AuthError(409,'LIVE_VISION_REQUIRED','高级生成需要可用的识图文字模型和已启用的识图规则。')
   live.analysis=analysis
   live.mapping={modelId:model.modelId,credentialVersion:model.credentialVersion,version:model.version}
  }
  const compiled=await compileLive(db,set,seed,live.evidence)
  return {live,submittedPrompt:compiled.messages[0].content,skills:compiled.trace}
 }))
}

// The original job stays queued until its plan is durable. No provider video submission
// can be claimed with the provisional prompt. Alternate takes share one vision run per source.
export async function planQueuedLive(env:Env,row:VideoRow,live:LivePlan){
 const {analysis,mapping}=live
 if(!analysis||!mapping||live.planId)return true
 const runs=new ProviderRuns(env,row.user_id,row.session_id)
 const rewrite=!!live.rewrite
 const result=await runs.execute({kind:'text',capability:rewrite?'text':'vision',
  liveVision:{instructions:analysis,release:live.release,seed:rewrite?rewriteSeed(live.seed):{...live.seed,legacy:''}},
  modelId:mapping.modelId,credentialVersion:mapping.credentialVersion,mappingVersion:mapping.version,
  assetId:rewrite?undefined:row.source_asset_id,
  idempotencyKey:rewrite?'h3_en_'+(row.batch_id??row.id):'lv2_'+(row.batch_id??row.id)+'_'+row.source_asset_id})
 if(result.status==='submitted')return false
 if(result.status!=='succeeded')throw new AuthError(409,rewrite?'LIVE_REWRITE_FAILED':'LIVE_VISION_FAILED',rewrite?'英文动作改写未完成，未提交视频。':'识图与动作规划未完成，未提交视频。')
 const evidence=rewrite?{...live.evidence,en:{...live.evidence.en,requirements:result.result.description.trim()}}:readPlan(result.result.description)
 const set=await loadSkills(env.DB,{'@skills':live.release})
 if(!set)throw new AuthError(409,'PROMPT_NOT_FOUND','找不到创建任务时的 Live 规则')
 const compiled=await compileLive(env.DB,set,live.seed,evidence)
 const next={...JSON.parse(row.prompt_snapshot_json),live:{...live,planId:result.id,evidence},skills:compiled.trace,submittedPrompt:compiled.messages[0].content}
 if(containsAnySecret(next,await loadProviderSecrets(env,row.user_id)))throw new AuthError(400,'SECRET_IN_INPUT','创作资料含有敏感信息')
 const saved=JSON.stringify(next)
 const r=await env.DB.prepare(`UPDATE video_jobs SET prompt_snapshot_json=?,updated_at=?
  WHERE id=? AND user_id=? AND status='queued' AND provider_id IS NULL AND prompt_snapshot_json=?
  AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.user_id=video_jobs.user_id AND j.result_id=COALESCE(video_jobs.batch_id,video_jobs.id) AND j.stop_requested=1)`)
  .bind(saved,Date.now(),row.id,row.user_id,row.prompt_snapshot_json).run()
 if(!r.meta.changes)return false
 row.prompt_snapshot_json=saved
 return true
}
