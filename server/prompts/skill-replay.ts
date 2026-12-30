import {photography,promptPins,readPhotography} from './photography'
import {shotContext} from './photo-workflow'
import {apparelContext} from './shot-context'
import {liveSeed,rewriteSeed} from '../videos/live-pipeline'
import {compileLive,savedScenes,plannerText,needsRewrite} from '../videos/live-skills'
import {motionWarning} from '../../src/shared/live-motion'
import {compileCanvasReference,mergeCanvasReference} from './canvas-h3'
import {compileSkills,skillContext,type Release} from './skills'
import {photoScene} from './skill-layers'
import {imageOutputRule,stripOutputCounts} from './image-output'
import type {SkillContext,SkillTrace} from '../../src/shared/skills'
import {general,splitBody,type Overrides} from '../../src/shared/prompt-scopes'
import type {D1Database} from '@cloudflare/workers-types'

type Message={role:string;content:string}
export interface RecordInput {
 id?:string;user_id?:string;batchFirstReference?:string
 feature:string;capability:string;model_id:string;prompt_snapshot_json:string|null;creation_input_json:string|null
}
export function replayInput(row:RecordInput,oldBodies:Map<string,string>){
 const snap=JSON.parse(row.prompt_snapshot_json||'null')??{}
 const inputs=JSON.parse(row.creation_input_json||'null')??{}
 const saved:SkillTrace|undefined=snap.skills
 const submitted:Message[]=snap.messages??(snap.submittedPrompt?[{role:'system',content:snap.submittedPrompt}]:[])
 if(!submitted.length||submitted.some(m=>typeof m.content!=='string'))return
 const context:SkillContext={...(saved?.context??skillContext(row.feature,row.capability,row.model_id,snap))}
 if(inputs.scenePolicy)context.scenePolicy=inputs.scenePolicy
 else if(inputs.photoPipeline==='v1')context.scenePolicy='advanced'
 const controls=typeof inputs.imageSettings==='string'?JSON.parse(inputs.imageSettings)?.controls:null
 if(controls?.action)context.action=controls.action
 if(controls?.productMode)context.product=controls.productMode
 if(context.stage==='image'&&!snap.observation&&inputs.shotPrompt)Object.assign(context,photoScene(inputs.shotPrompt))
 if(row.feature==='commerce'&&Array.isArray(snap.canvasSource))return {source:snap.canvasSource as Message[],context,previous:{messages:submitted,trace:saved},version:'画布节点'}
 const source=submitted.map(m=>({...m}))
 if(context.stage==='plan'||context.stage==='image')Object.assign(context,shotContext(snap))
 if(saved?.planSource&&source[saved.planSource.index]?.role==='user')source[saved.planSource.index].content=saved.planSource.content
 const system=source.find(m=>m.role==='system')
 // Never strip by a loose substring or guess the body of a historical rule.
 if(saved&&system){
  if(saved.singleImage&&system.content.startsWith(imageOutputRule)){
   system.content=system.content.slice(imageOutputRule.length).replace(/^\n/,'')
  }
  if(saved.planLead){
   const lead=stripOutputCounts(saved.planLead)
   if(system.content.startsWith(lead+'\n'))system.content=system.content.slice(lead.length+1)
   else if(system.content===lead)system.content=''
  }
  if(saved.removed.includes('已用展示方式和允许动作替换通用分镜')){
   if(!snap.sections?.i2v)return
   system.content=[snap.sections.system,snap.sections.i2v].filter(Boolean).join('\n\n')
  }else{
   const blocks=saved.parts?.map(p=>p.text)??saved.hits.map(h=>oldBodies.get(h.id)?.trim())
   if(blocks.some(b=>!b))return
   const suffix=saved.singleImage?stripOutputCounts(blocks.join('\n')):blocks.join('\n')
   if(suffix){
    if(saved.singleImage&&system.content===suffix)system.content=''
    else if(system.content.endsWith('\n'+suffix))system.content=system.content.slice(0,-suffix.length-1)
    else return
   }
  }
 }
 return {source,context,previous:{messages:submitted,trace:saved},version:snap.versionId,scope:snap.promptScope,fragments:snap.fragments}
}
export async function historicalPreview(db:D1Database,row:RecordInput,release:Release){
 if(row.feature==='live-vision'||row.feature==='live-h3-rewrite'){
  const snap=JSON.parse(row.prompt_snapshot_json||'{}')
  if(!snap.liveSeed||!snap.messages?.length)return
  const seed=snap.liveSeed
  const context={module:'live',stage:'vision',model:row.model_id,action:seed.action,subject:seed.subject,product:''}
  return {context,source:snap.messages,previous:{messages:snap.messages},version:snap.versionId,
   candidate:{messages:[{role:'user',content:plannerText(release,seed,row.feature==='live-h3-rewrite')}]}}
 }
 if(release.liveV2&&row.feature==='live'&&row.id&&row.user_id){
  const job=await db.prepare('SELECT source_asset_id,input_json FROM video_jobs WHERE id=? AND user_id=?').bind(row.id,row.user_id).first<{source_asset_id:string;input_json:string}>()
  if(job){
   const snap=JSON.parse(row.prompt_snapshot_json||'{}'),input=JSON.parse(job.input_json)
   const previous={messages:[{role:'system',content:snap.submittedPrompt}],trace:snap.skills}
   const original=snap.live?.seed??liveSeed(snap,input,skillContext('live','video',row.model_id,snap).subject,row.model_id,snap.strategyVersion)
   // Use today's motion profile for the candidate only. Do not rerun an old planner.
   const seed={...original,photo:(await promptPins(db))[photography]}
   const evidence=snap.live?.evidence??(await savedScenes(db,row.user_id,[job.source_asset_id])).get(job.source_asset_id)??{}
   const candidate=await compileLive(db,release,seed,evidence)
   // Keep old rewrite / planning records available, but don't attach a new vision prompt to a standard job.
   const generationMode=snap.live?.seed?.generationMode??input.creationSettings?.generationMode
   const standard=generationMode==='standard'&&!snap.live?.analysis&&!snap.live?.rewrite
   const unsupported=needsRewrite(release,seed)&&!evidence.en?.requirements&&!evidence.en?.motion
   return {previous,candidate,context:candidate.trace.context,source:previous.messages,version:snap.versionId,scope:snap.promptScope,
    live:{evidence,generationMode,analysis:snap.live?.analysis,rewrite:snap.live?.rewrite,warning:standard&&unsupported?motionWarning:undefined,
     rewritePrompt:!standard&&unsupported?plannerText(release,rewriteSeed(seed),true):undefined,
     planner:standard?undefined:plannerText(release,snap.live?.rewrite?rewriteSeed(seed):seed,!!snap.live?.rewrite),planId:snap.live?.planId}}
  }
 }
 const ids=JSON.parse(row.prompt_snapshot_json||'null')?.skills?.hits?.map((h:{id:string})=>h.id)??[]
 const bodies=new Map<string,string>()
 if(ids.length){
  const rows=await db.prepare(`SELECT id,json_extract(spec,'$.body') body FROM ${row.feature==='commerce'?'canvas_':''}skill_versions WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<{id:string;body:string}>()
  for(const r of rows.results)bodies.set(r.id,r.body)
 }
 const input=replayInput(row,bodies)
 if(!input)return
 if(row.feature==='commerce')return {...input,candidate:canvasPreview(release,input)}
 // Shared lighting lives in the pinned photo template, outside the Skill suffix.
 // Match the exact factory line and its serialized diversity field only. Never rewrite
 // original messages, user notes, historical observations or approved shot data.
 const snap=JSON.parse(row.prompt_snapshot_json||'null')
 const {stage,module}=input.context
 if(snap?.captureVersion&&['images','full-note'].includes(module)&&['plan','image'].includes(stage)){
  const shot=snap.naturalReshoot?.shots?.[0]
  apparelContext(release,input.context,shot)
  const pins=await promptPins(db),current=pins[photography]
  const replacements=new Map<string,string>()
  const pair=(a?:string,b?:string)=>{
   if(!a||!b||a===b)return
   const left=a.split('\n'),right=b.split('\n')
   if(left.length===right.length)left.forEach((line,i)=>{
    if(line&&right[i]&&line!==right[i]&&!line.includes('{{'))replacements.set(line,right[i])
   })
  }
  let briefBefore='',briefAfter=''
  if(current&&current!==snap.captureVersion){
   const oldPhoto=await readPhotography(db,snap.captureVersion),newPhoto=await readPhotography(db,current)
   pair(oldPhoto.shared.reshootFinal,newPhoto.shared.reshootFinal)
   const before=oldPhoto.capture?.light,after=newPhoto.capture?.light
   if(before&&after&&before!==after){
    pair(before,after)
    briefBefore='共享差异：'+JSON.stringify(before)
    briefAfter='共享差异：'+JSON.stringify(after)
   }
  }
  // Only match the selected template's literal lines. No replacement in free-form user content.
  if(snap.versionId&&pins[row.feature]&&pins[row.feature]!==snap.versionId){
   const sections=async(id:string)=>{
    const v=await db.prepare('SELECT body,overrides_json FROM prompt_versions WHERE id=? AND template_id=?').bind(id,row.feature).first<{body:string;overrides_json:string}>()
    const overrides:Overrides=JSON.parse(v?.overrides_json||'{}')
    const scope=snap.promptScope?.sources?.system
    // For the default category the selected system section may live in the base body.
    const system=overrides[scope]?.system??(scope===general&&v?splitBody(v.body).system:undefined)
    return {system,focus:overrides[snap.promptScope?.focusSource]?.['@focus']}
   }
   const old=await sections(snap.versionId),next=await sections(pins[row.feature])
   pair(old.system,next.system)
   pair(old.focus,next.focus)
  }
  const source=input.source.map(m=>({...m,content:m.content.split('\n').map(line=>{
   if(m.role==='system'){
    for(const [old,next] of replacements){
     if(line===old||line.startsWith(old+' '))return next+line.slice(old.length)
    }
    return line
   }
   return briefBefore&&m.role==='user'&&line===briefBefore?briefAfter:line
  }).join('\n')}))
  if(source.some((m,i)=>m.content!==input.source[i].content))
   return {...input,candidate:compileSkills(release,input.context,source),lightingVersion:current}
 }
 return {...input,candidate:compileSkills(release,input.context,input.source)}
}

export function canvasPreview(release:Release|null,input:{context:SkillContext;source:{role:string;content:string}[]}){
 if(input.context.stage!=='image'){
  if(input.context.stage==='video'&&input.context.model.startsWith('minimax-h3-')&&input.source.length===1){
   const source=input.source[0]
   let scene
   try{scene=JSON.parse(source.content)}catch{}
   // Legacy single-image prompts use an array of subjects, not the gallery format.
   if(typeof scene?.subject_definitions==='string'&&typeof scene.retention_analysis==='string'){
    const candidate=compileCanvasReference(release,input.context)
    const content=mergeCanvasReference(source.content,candidate.messages[0]?.content??'')
    return {...candidate,messages:[{...source,content}]}
   }
  }
  const candidate=compileSkills(release,input.context,[])
  return {...candidate,messages:[...candidate.messages,...input.source]}
 }
 return compileSkills(release,input.context,input.source)
}
