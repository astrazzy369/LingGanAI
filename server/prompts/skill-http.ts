import {compileLive,plannerText,readPlan,savedEvidence,needsRewrite,type Evidence} from '../videos/live-skills'
import {liveSeed} from '../videos/live-pipeline'
import {motionWarning} from '../../src/shared/live-motion'
import {photography,promptPins} from './photography'
import {strategyFeature} from '../../src/shared/product-creation'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from '../auth/http'
import {validSessionSql} from '../auth/repository'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {ProviderRepository} from '../providers/repository'
import {validScene} from '../../src/shared/live-scene'
import {blankContext,modules,stages,validateSkill,type Skill} from '../../src/shared/skills'
import {canvasPreview,historicalPreview,type RecordInput} from './skill-replay'
import {sampleBase} from './skill-preview'
import {skillRegression} from './skill-regression'
import {loadProviderSecrets,containsAnySecret} from '../providers/secrets'
import {compileSkills,loadSkills,loadCanvasSkills,studioOnly,skillRow} from './skills'

const invalid=(msg:string)=>new AuthError(400,'INVALID_SKILL',msg)
const stale=()=>new AuthError(409,'STALE_SKILL','技能库已变化，请刷新后核对版本')
function parseInput(input:unknown){
 try{return validateSkill(input)}catch(e){throw invalid((e as Error).message)}
}
function previewSavedShot(text:string){
 let shot:Record<string,unknown>={scene:text}
 try{
  const value=JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi,''))
  if(value&&typeof value==='object'&&!Array.isArray(value))shot=value
 }catch{} // A free-form description is a valid matching cue.
 return savedEvidence(shot,typeof shot.shotPrompt==='string'?shot.shotPrompt:'')
}
export async function handleSkills(request:Request,env:Env,requestId:string){
 const url=new URL(request.url),canvas=url.pathname.startsWith('/api/v1/admin/prompts/canvas-skills')
 const action=url.pathname.slice((canvas?'/api/v1/admin/prompts/canvas-skills':'/api/v1/admin/prompts/skills').length)
 const featureFilter=canvas?"feature='commerce'":"feature!='commerce'"
 const uid=()=>(canvas?'canvas-':'')+crypto.randomUUID()
 function parse(input:unknown){
  const skill=parseInput(input)
  if(canvas?skill.modules.some(m=>m!=='commerce'):skill.modules.includes('commerce'))throw invalid('不能跨技能库操作，请切换到对应的管理页')
  return skill
 }
 const auth=createAuth(request,env),session=await requireSession(request,auth,true),user=session.user.id,db=env.DB
 // SQL comes only from the fixed statements below, never from a request.
 const prepare=(sql:string)=>db.prepare(canvas?sql.replace(/\bskill_(state|versions|releases)\b/g,'canvas_skill_$1'):sql)
 async function respond(data:unknown){
  await assertCurrentSession(auth,session,true)
  return json(requestId,200,data)
 }
 if(request.method==='GET'&&action==='/records'){
  const q=(url.searchParams.get('q')??'').trim().slice(0,100)
  const page=Math.max(0,Math.min(100000,parseInt(url.searchParams.get('page')??'0')||0))
  const rows=await prepare(`SELECT id,feature,model_id,status,created_at,creation_batch_id batch,
   json_extract(prompt_snapshot_json,'$.promptScope.subject') subject FROM provider_runs
   WHERE ${featureFilter} AND kind='text' AND (instr(id,?1)>0 OR instr(feature,?1)>0 OR instr(model_id,?1)>0 OR instr(creation_batch_id,?1)>0 OR (feature='live' AND EXISTS(SELECT 1 FROM video_jobs v WHERE v.id=provider_runs.id AND instr(v.batch_id,?1)>0)) OR instr(json_extract(prompt_snapshot_json,'$.promptScope.subject'),?1)>0)
   ORDER BY created_at DESC,id LIMIT 26 OFFSET ?2`).bind(q,page*25).all()
  return respond({items:rows.results.slice(0,25),more:rows.results.length>25})
 }
 if(request.method==='GET'&&action==='/audit'){
  const rows=await prepare(`SELECT p.id,p.feature,p.model_id,p.status,p.latency_ms,p.created_at,p.charge_cny_micros,h.paid,h.state,p.output_count,
  (SELECT SUM(a.returned_images) FROM model_call_attempts a WHERE a.run_id=p.id) returned_images,
  json_extract(p.prompt_snapshot_json,'$.skills') trace
  FROM provider_runs p LEFT JOIN model_holds h ON h.run_id=p.id
  WHERE p.${featureFilter} AND p.kind='text' ORDER BY p.created_at DESC LIMIT 100`).all()
  return respond({items:rows.results.map(row=>({...row,trace:row.trace?JSON.parse(String(row.trace)):null}))})
 }
 const state=await prepare('SELECT s.revision,s.active,r.enabled,r.manifest FROM skill_state s JOIN skill_releases r ON s.active=r.id WHERE s.id=1').first<{revision:number;active:string;enabled:number;manifest:string}>()
 if(!state)throw stale()
 const {revision,active}=state,enabled=!!state.enabled,manifest:Record<string,string>=JSON.parse(state.manifest)
 const current=()=>canvas?loadCanvasSkills(db,{'@canvasSkills':active},true):loadSkills(db,{'@skills':active},true)
 if(request.method==='GET'&&!action){
  const name=url.searchParams.get('name')
  const rows=await prepare('SELECT * FROM skill_versions WHERE '+(name?'name=?':'published_at IS NULL')+' ORDER BY version DESC').bind(...(name?[name]:[])).all<{id:string;version:number;spec:string;created_at:number;published_at:number|null}>()
  const history=rows.results.map(r=>({...(canvas?skillRow(r):studioOnly(skillRow(r))),created:r.created_at,published:r.published_at})).filter(s=>s.modules.length)
  if(name)return respond({revision,history})
  const release=await current()
  return respond({revision,active,enabled,liveV2:!!release?.liveV2,layered:!!release?.layered,items:release?.items??[],history})
 }
 if(request.method!=='POST'||!['/draft','/publish','/rollback','/switch','/preview','/replay'].includes(action))throw invalid('操作不支持')
 validateOrigin(request,env)
 const b=await readJson(request,131072),provider=new ProviderRepository(env,user),credential=await provider.revision()
 await provider.assertNoSecret(b)
 if(action==='/replay'){
  if(typeof b.id!=='string'||!/^[-\w]{1,100}$/.test(b.id))throw invalid('请选择历史任务')
  const row=await prepare(`SELECT id,user_id,feature,capability,model_id,prompt_snapshot_json,creation_input_json FROM provider_runs WHERE id=? AND kind='text' AND ${featureFilter}`).bind(b.id).first<RecordInput & {user_id:string}>()
  const set=await current()
  if(!row||!set)throw invalid('历史记录或规则不可用')
  if(b.skill){
   const skill=parse(b.skill)
   set.items=set.items.filter(s=>s.name!==skill.name)
   set.items.push({...skill,id:'draft',version:0})
  }
  const result=await historicalPreview(db,row,set)
  if(!result)throw invalid('历史快照缺少完整原文或无法安全分离旧规则，未猜测或重发')
  if(containsAnySecret(result,await loadProviderSecrets(env,row.user_id)))throw invalid('历史记录含敏感凭据，无法展示')
  return respond({...result,feature:row.feature,release:active,enabled})
 }
 if(action==='/preview'&&b.regression===true){
  if(canvas)throw invalid('此套样例仅用于图文技能库')
  if(b.expected!==revision)throw stale()
  const set=await current()
  if(!set)throw stale()
  const draft=b.skill?parse(b.skill):undefined
  if(draft&&(draft.modules.includes('live')||draft.stages.includes('video')||draft.group==='Live 场景'))throw invalid('请选择仅用于图文的规则')
  return respond(await skillRegression(set,enabled,draft))
 }
 if(action==='/preview'){
  const context={...blankContext(),...b.context as object},set=await current()
  if((context.module==='commerce')!==canvas||!set||Object.entries(context).some(([k,x])=>k!=='elements'&&(typeof x!=='string'||x.length>200))||!validScene({display:'',movement:'',elements:[],...context})||!Object.hasOwn(modules,context.module)||!Object.hasOwn(stages,context.stage))throw invalid('预览条件错误')
  const source=typeof b.source==='string'?b.source:''
  const sample=b.published===true?await sampleBase(db,context,b,set):undefined
  if(typeof b.strength==='string'&&['images','full-note'].includes(context.module)&&['plan','image'].includes(context.stage))context.strength=b.strength
  const messages=sample?.messages??[{role:'system',content:source},...(typeof b.data==='string'&&b.data?[{role:'user',content:b.data}]:[])]
  const frame=context.module==='live'&&context.stage==='video'&&context.display?{seconds:'5',moderate:false,requirements:'',h3:/minimax/i.test(context.model),multi:false,factory:b.factory===true}:undefined
  if(set.liveV2&&context.module==='live'&&context.stage==='video'){
   const pins=await promptPins(db)
   const seed=liveSeed({feature:sample?.feature??'live-delivery',submittedPrompt:messages[0].content,versionId:sample?.version,photographyVersion:pins[photography]},
    {seconds:5,creationSettings:{generationMode:b.generationMode==='advanced'?'advanced':'standard',motionType:context.action,motionAmplitude:b.strength==='适中'?'moderate':'gentle',requirements:typeof b.data==='string'?b.data:'',sceneDisplay:context.display}},context.subject,context.model,pins[strategyFeature])
   const observation=typeof b.observation==='string'?b.observation.trim():''
   // A standard preview may use the original shot for matching, never another run's movement or English plan.
   const shot=observation?(b.generationMode==='standard'?previewSavedShot(observation):readPlan(observation)):undefined
   const evidence:Evidence={camera:context.camera,framing:context.framing,...shot,
    elements:context.elements?.length?[...new Set([...context.elements,...shot?.elements??[]])]:shot?.elements}
   // Older admin clients omitted generationMode and displayed both the shot and planning instructions.
   const showPlanner=b.generationMode!=='standard'
   const previousPlanner=showPlanner&&b.skill?plannerText(set,seed):undefined
   const previous=enabled?await compileLive(db,set,seed,evidence):{messages}
   if(b.skill){
    const skill=parse(b.skill)
    set.items=set.items.filter(s=>s.name!==skill.name)
    set.items.push({...skill,id:'draft',version:0})
   }
   const planner=showPlanner?plannerText(set,seed):undefined
   const warning=needsRewrite(set,seed)?motionWarning:seed.generationMode!=='advanced'?undefined:
    !planner?'没有可用的识图规则。下方临时分镜仅供检查，高级生成暂不可提交。':
    !evidence.motion&&!evidence.en?.motion&&!evidence.lens&&!evidence.en?.lens
     ?'未提供识图与动作规划结果。下方临时分镜仅供检查规则，实际执行稿会结合该图的规划回复。':undefined
   return respond({...sample,previous,candidate:await compileLive(db,set,seed,evidence),live:{evidence,planner,warning,
    generationMode:b.generationMode==='standard'||b.generationMode==='advanced'?b.generationMode:undefined,
    previousPlanner:previousPlanner!==planner?previousPlanner:undefined}})
  }
  const preview=(release:typeof set|null)=>canvas?canvasPreview(release,{context,source:messages}):compileSkills(release,context,messages,frame)
  const previous=preview(enabled?set:null)
  if(b.skill){
   const skill=parse(b.skill)
   set.items=set.items.filter(s=>s.name!==skill.name)
   set.items.push({...skill,id:'draft',version:0})
  }
  return respond({...sample,previous,candidate:preview(set)})
 }
 if(b.expected!==revision)throw stale()
 const now=Date.now(),mutation=uid(),id=action==='/draft'?uid():typeof b.id==='string'?b.id:''
 let skill:Skill|undefined
 const guard=' EXISTS(SELECT 1 FROM skill_state WHERE id=1 AND mutation=?)'
 const ops=[prepare('UPDATE skill_state SET revision=revision+1,mutation=? WHERE id=1 AND revision=? AND '+validSessionSql(true)+' AND COALESCE((SELECT MAX(version) FROM provider_credentials WHERE user_id=?),0)=?')
  .bind(mutation,revision,session.sessionId,user,now,user,credential)]
 if(action==='/draft'){
  skill=parse(b.skill)
  ops.push(prepare('INSERT INTO skill_versions(id,name,version,spec,created_at) SELECT ?,?,(SELECT COALESCE(MAX(version),0)+1 FROM skill_versions WHERE name=?),?,? WHERE'+guard)
   .bind(id,skill.name,skill.name,JSON.stringify(skill),now,mutation))
 }else{
  if(action==='/switch'){
   if(typeof b.enabled!=='boolean'||enabled===b.enabled)throw invalid('请选择新的引擎状态')
  }else{
   const row=await prepare('SELECT spec,published_at FROM skill_versions WHERE id=?').bind(id).first<{spec:string;published_at:number|null}>()
   if(!row||!!row.published_at!==(action==='/rollback'))throw invalid('请选择正确的版本')
   const stored=parseInput(JSON.parse(row.spec))
   skill=parse(canvas?stored:studioOnly(stored))
   await provider.assertNoSecret(skill)
   if(manifest[skill.name]===id)throw invalid('已是当前版本')
   manifest[skill.name]=id
   if(!row.published_at)ops.push(prepare('UPDATE skill_versions SET published_at=? WHERE id=? AND'+guard).bind(now,id,mutation))
  }
  ops.push(prepare('INSERT INTO skill_releases SELECT ?,?,?,? WHERE'+guard).bind(mutation,Number(action==='/switch'?b.enabled:enabled),JSON.stringify(manifest),now,mutation))
  ops.push(prepare('UPDATE skill_state SET active=? WHERE id=1 AND mutation=?').bind(mutation,mutation))
 }
 ops.push(prepare('INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,?,?,?,?,? WHERE'+guard)
  .bind(crypto.randomUUID(),user,(canvas?'canvas_skill_':'skill_')+action.slice(1),id||mutation,JSON.stringify({revision:revision+1,name:skill?.name,previous:active,enabled:b.enabled}),now,now+180*86400000,mutation))
 const result=await db.batch(ops)
 if(!result[0].meta.changes)throw stale()
 return respond({id,revision:revision+1})
}
