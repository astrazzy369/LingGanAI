import {localMotion} from '../../src/shared/live-motion'
import type {D1Database} from '@cloudflare/workers-types'
import {adapterKey} from '../../src/shared/prompt-adapters'
import {subjectKey} from '../../src/shared/prompt-scopes'
import {displays,liveSupports,resolveMovement} from '../../src/shared/live-scene'
import {liveOrder,livePhaseOf,livePhases,type LivePhase} from '../../src/shared/live-phases'
import type {SkillContext,SkillRow,SkillTrace} from '../../src/shared/skills'
import {classifyScene,positiveScene} from './live-scene'
import type {Release} from '../prompts/skills'
import {readPhotography,liveDirection} from '../prompts/photography'
import {parseStrategy} from '../prompts/product-strategy'
import {categories,strategyFeature} from '../../src/shared/product-creation'

export type Evidence={en?:{scene?:string;motion?:string;lens?:string;background?:string;requirements?:string};support?:string;hints?:string;subject?:string;display?:string;camera?:string;framing?:string;scene?:string;motion?:string;lens?:string;background?:string;elements?:string[];origin?:string}
export type LiveSeed={promptStyle?:import("../../shared/custom-api").ModelOptions["promptStyle"];generationMode?:'standard'|'advanced';feature:string;seconds:string;moderate:boolean;requirements:string;subject:string;manual?:string;photo?:string;strategy?:string;legacy:string;custom?:boolean;multi?:boolean;model:string;action:string}
export type LivePlan={rewrite?:boolean;seed:LiveSeed;evidence:Evidence;release:string;analysis?:string;planId?:string;mapping?:{modelId:string;credentialVersion:number;version:number}}
const str=(x:unknown)=>typeof x==='string'?x.trim():''
const sub=(s:string,item:string)=>subjectKey([s,item].filter(Boolean).join(' / '))
function template(body:string,data:Record<string,string>){
 return body.replace(/\{\{([a-zA-Z]+)\}\}/g,(key,k)=>data[k]??key).trim()
}
export function readPlan(text:string):Evidence{
 let value
 try{value=JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))}catch{}
 if(!value||typeof value!=='object')return {scene:text,origin:'识图与动作规划'}
 const {category,item,scene,display,framing,camera,motion,lens,background,en,support}=value
 return {origin:'识图与动作规划',en:en&&typeof en==='object'?{scene:str(en.scene),motion:str(en.motion),lens:str(en.lens),background:str(en.background)}:undefined,subject:sub(str(category),str(item)),display:str(display),camera:str(camera),framing:str(framing),
  ...(str(support)?{support:str(support)}:{}),
  scene:str(scene)||str(value.pose)||str(value.description)||(!motion?text:''),motion:str(motion),lens:str(lens),background:str(background)}
}
// A still may have been re-shot. Its final shot wins over the source note's pose and setting.
// Only use scene descriptors for routing. Never forward the retake instructions or note.
export async function savedScenes(db:D1Database,user:string,ids:string[]){
 const rows=await db.prepare(`SELECT json_extract(result_json,'$.assetId') asset,
 json_extract(creation_input_json,'$.shotPrompt') shot,json_extract(creation_input_json,'$.category') category,
 json_extract(prompt_snapshot_json,'$.observation') observation FROM provider_runs
 WHERE user_id=? AND status='succeeded' AND capability IN ('image_edit','image_generation')
 AND json_extract(result_json,'$.assetId') IN (SELECT value FROM json_each(?)) ORDER BY created_at`)
 .bind(user,JSON.stringify(ids)).all<{asset:string;shot:string|null;category:string|null;observation:string|null}>()
 const map=new Map<string,Evidence>()
 for(const row of rows.results){
  const evidence=savedEvidence(JSON.parse(row.observation||'null')??{},str(row.shot),str(row.category))
  if(evidence)map.set(row.asset,evidence)
 }
 return map
}
// Use this image's shot as routing evidence, never as new motion instructions.
export function savedEvidence(o:Record<string,unknown>,shot='',category=''):Evidence|undefined{
  const parts=shot.split('\n')
  const field=(k:string)=>parts.find(p=>p.startsWith(k+'：'))?.slice(k.length+1)??''
  const [camera,framing]=parts[0].match(/景别（([^）]+)）/)?.[1].split('、')??[]
  const cues=[field('机位'),field('景别'),field('姿态')].filter(Boolean).join(' ')
  const subject=subjectKey(category||sub(str(o.category),str(o.item)))
  const hints=cues||[str(o.pose)||str(o.scene),str(o.structure)].filter(Boolean).join('。')
  if(!hints&&!framing&&!str(o.display)&&!str(o.support)&&!str(o.camera)&&!str(o.framing))return
  return {subject,origin:shot?'本图拍摄规划':'本图识别记录',camera:framing?camera:field('机位')?'':str(o.camera),framing:framing||camera||str(o.framing),
   display:str(o.display),elements:shot?[]:Array.isArray(o.elements)?o.elements:[],hints,
   ...(!cues&&str(o.support)?{support:str(o.support)}:{})}
}
function chooseSubject(requested:string,detected?:string){
 const current=subjectKey(requested),recognized=subjectKey(detected)
 if(current==='通用商品'||recognized.startsWith(current+' / '))return recognized
 return current
}
export const englishH3=(set:Release,seed:LiveSeed)=>!!set.h3English&&(seed.promptStyle==='h3'||seed.promptStyle==='en'||((!seed.promptStyle||seed.promptStyle==='auto')&&(seed.feature==='live-h3'||/^minimax-h3(?:-|$)/i.test(seed.model))))
export const needsRewrite=(set:Release,seed:LiveSeed)=>seed.generationMode!=='advanced'&&localMotion(seed.requirements)===null&&englishH3(set,seed)&&/\p{Script=Han}/u.test(seed.requirements)
export function plannerText(set:Release,seed:LiveSeed,rewrite=false){
 const data={categories:Object.keys(categories).join('、'),subject:seed.subject,display:displays[seed.manual??'']??'',mode:mode(seed.action),strength:seed.moderate?'适中':'轻柔',requirements:seed.requirements,seconds:seed.seconds}
 const rules=set.items.filter(s=>available(s)&&s.livePhase==='vision'&&(rewrite?s.cues==='@rewrite':s.cues!=='@rewrite'&&applies(s,seed,seed.subject,seed.manual??'',[],''))).sort(sort)
 // The planner and the final shot use the same editable group precedence.
 // Keep the shared JSON contract, then describe only one shutter interpretation.
 const groups=new Set<string>(),lines:string[]=[]
 for(const s of rules){
  if(s.exclusive&&groups.has(s.exclusive))continue
  const text=template(englishH3(set,seed)&&s.h3Body?s.h3Body:s.body,data)
  if(!text)continue
  if(s.exclusive)groups.add(s.exclusive)
  lines.push(text)
 }
 return lines.join('\n')
}
function mode(x:string){return ({subtle:'轻微动态',camera:'镜头运动',product:'商品展示'} as Record<string,string>)[x]??x}
const available=(s:SkillRow)=>s.enabled&&s.modules.includes('live')&&s.stages.includes('video')
const sort=(a:SkillRow,b:SkillRow)=>b.priority-a.priority||Number(!!b.model)-Number(!!a.model)||b.subject.length-a.subject.length||a.name.localeCompare(b.name)
function applies(s:SkillRow,seed:LiveSeed,subject:string,display:string,elements:string[],text:string,support=''){
 // A positive, explicit observation wins over incidental nouns in the shot.
 // Otherwise use only the editable rule's cues, never the user's movement note.
 const scoped=s.cues.includes('@support=')
 const known=scoped&&support!=='unknown'&&Object.hasOwn(liveSupports,support)
 const hints=scoped&&!known||s.inferDisplay==='worn'?positiveScene(text):text
 return (!s.subject||s.subject==='通用商品'||subject===s.subject||subject.startsWith(s.subject+' / '))&&
 (!s.model||s.model===seed.model)&&(!s.adapter||s.adapter===adapterKey(seed.model))&&(!s.display||s.display===display)&&
 (!s.action||s.action===seed.action)&&(!s.intensity||s.intensity===(seed.moderate?'moderate':'gentle'))&&
 s.elements.every(e=>elements.includes(e))&&(!s.cues||s.cues.split('|').some(c=>{
  if(known)return c==='@support='+support
  if(c.startsWith('@support='))return false
  if(c==='@h3')return seed.feature==='live-h3'
  if(c==='@multi')return seed.multi
  if(c==='@custom')return seed.custom
  return c.trim()&&hints.includes(c.trim())
 }))
}
// MiniMax-AI/MiniMax-H3 h3-prompt-writing, base-en I2VA. Keep the review copy
// separate. Source-note and still-image routing text never becomes video direction.
const englishProse=(text?:string)=>text&&!/\p{Script=Han}/u.test(text.replace(/"[^"]*"/g,''))?text:''
const shots:Record<string,string>={'全身':'A full-length view.','半身':'A waist-up view.','局部':'A close detail shot.','特写':'A close-up.','上脚':'A close view of the footwear.','腿部':'A view of the legs.','腰胯':'A waist-level crop.','整体':'A view of the entire subject.'}
const views:Record<string,string>={'第一人称俯拍':'The camera looks down from the holder’s point of view.','俯拍':'The camera looks down at the subject.','本人视角':'The view follows the original first-person perspective.','前置自拍':'The framing follows the front-facing camera.'}
function h3Fields(items:SkillRow[],e:Evidence,seed:LiveSeed,data:Record<string,string>,motion:string){
 const detail=items.find(s=>s.h3Subject&&s.exclusive==='live-detail')
 const parent=items.find(s=>s.subject===data.subject.split(' / ')[0]&&s.exclusive==='live-detail')
 const previous=seed.legacy.match(/integrated_multimodal_description:\s*\[Shot 1\]\s*([\s\S]*?)\s*overall_soundscape:/)?.[1]??seed.legacy
 const custom=englishProse(previous.replace(seed.requirements,'').trim())
 return {...data,subject:detail?.h3Subject||'subject',display:data.display===displays.unknown?'':Object.keys(displays).find(k=>displays[k]===data.display)||'',
  mode:seed.action,strength:seed.moderate?'moderate':'gentle',motion,legacy:custom,custom:seed.custom?custom:'',
  protection:parent&&parent!==detail?parent.h3Body:'',liveProtection:parent&&parent!==detail?parent.h3Body:'',
  framing:shots[e.framing??'']||englishProse(e.framing),camera:views[e.camera??'']||englishProse(e.camera),
  scene:e.en?.scene||englishProse(e.scene),plannedMotion:e.en?.motion||englishProse(e.motion),
  plannedLens:e.en?.lens||englishProse(e.lens),background:e.en?.background||englishProse(e.background),
  requirements:seed.generationMode==='standard'?(localMotion(seed.requirements)??''):e.en?.requirements||(e.en?.motion?'':englishProse(seed.requirements))}
}
export async function compileLive(db:D1Database,set:Release,seed:LiveSeed,e:Evidence){
 const h3=englishH3(set,seed)
 if(h3)seed={...seed,feature:'live-h3',multi:false}
 const subject=chooseSubject(seed.subject,e.subject)
 const hints=[e.camera,e.framing,e.hints,e.scene].filter(Boolean).join(' ')
 const natural=classifyScene(hints,seed.action)
 const elements=[...new Set([...natural.elements,...e.elements??[]])]
 // A pose cue can supply missing evidence, but a reference to a person must
 // never put a wearer inside a known flat lay, hanger or mannequin.
 const inferred=set.items.filter(s=>available(s)&&s.inferDisplay&&
  !(s.inferDisplay==='worn'&&e.display&&e.display!=='unknown'&&e.display!=='worn')&&
  applies(s,seed,subject,s.inferDisplay,elements,hints,e.support)).sort(sort)[0]?.inferDisplay
 const display=(seed.manual!=='unknown'&&seed.manual)||inferred||(e.display!=='unknown'&&e.display)||natural.display||'unknown'
 const items=set.items.filter(s=>available(s)&&s.livePhase!=='vision'&&applies(s,seed,subject,display,elements,hints,e.support))
 // A generic fallback must not outrank an exact category simply because its name is longer.
 items.sort((a,b)=>h3?(b.priority-a.priority||Number(a.subject==='通用商品')-Number(b.subject==='通用商品')||sort(a,b)):sort(a,b))
 const movement=items.find(s=>s.allow)?.allow||resolveMovement(display,elements,seed.action)
 const context:SkillContext={module:'live',stage:'video',subject,model:seed.model,action:seed.action,product:'',display,elements,movement,camera:e.camera,framing:e.framing}
 const trace:SkillTrace={context,release:set.id,hits:[],parts:[],skipped:[],removed:[],before:seed.legacy.length,after:0}
 const [category,item]=subject.split(' / ')
 const baseDetail=item&&items.find(s=>s.exclusive==='live-detail'&&s.subject===category)
 const rules=seed.strategy?await db.prepare("SELECT body FROM prompt_versions WHERE id=? AND template_id=?").bind(seed.strategy,strategyFeature).first<string>('body'):null
 const protection=rules?parseStrategy(rules).protection:{}
 const photo=await readPhotography(db,seed.photo)
 const motionType=seed.action==='camera'||seed.action==='product'?seed.action:'subtle'
 const experience=liveDirection(photo,subject,{motionType,motionAmplitude:seed.moderate?'moderate':'gentle'},false)
 const data:Record<string,string>={subject,camera:e.camera??'',framing:e.framing??'',scene:e.scene??'',background:e.background??'',mode:mode(seed.action),
  requirements:seed.requirements,seconds:seed.seconds,strength:seed.moderate?'适中':'轻柔',display:displays[display]??display,
  liveProtection:baseDetail?baseDetail.h3Zh||baseDetail.body:'',
  protection:[protection[category],protection[item]].filter(Boolean).join(' '),plannedMotion:e.motion??'',plannedLens:e.lens??'',motion:experience,legacy:seed.legacy,custom:seed.custom?seed.legacy:'',body:''}
 const en:Record<string,string>=h3?h3Fields(items,e,seed,data,liveDirection(photo,subject,{motionType,motionAmplitude:seed.moderate?'moderate':'gentle'},true)):data
 const output:string[]=[],review:string[]=[],groups=new Set<string>()
 function part(s:SkillRow,phase:LivePhase,text:string,zh:string){
  trace.hits.push({name:s.name,title:s.title,id:s.id,version:s.version})
  trace.parts!.push({name:s.name,layer:livePhases[phase],section:s.title,text,...(h3?{review:zh}:{})})
 }
 for(const phase of liveOrder){
  if(phase==='vision')continue
  if(phase==='output'){
   data.body=review.join('\n')
   en.body=output.join(h3?' ':'\n')
  }
  for(const s of items){
   if(livePhaseOf(s)!==phase||s.movement&&s.movement!==movement)continue
   if(s.exclusive&&groups.has(s.exclusive)){trace.skipped.push(s.title+' · 同组优先项已命中');continue}
   const zh=template(h3&&s.h3Zh?s.h3Zh:s.body,data)
   const text=h3?template(s.h3Body||englishProse(s.body),en).replace(/ {2,}/g,' '):zh
   if(!text){
    if(h3&&zh&&s.name==='lv2-user')review.push(zh)
    continue
   }
   if(s.exclusive)groups.add(s.exclusive)
   part(s,phase,text,zh)
   if(phase==='output'){data.body=zh;en.body=text}
   else {output.push(text);review.push(zh)}
  }
 }
 const content=seed.promptStyle==='en'?output.join(' ').trim()||en.body||seed.legacy:en.body||seed.legacy
 if(h3)trace.review=data.body
 trace.after=content.length
 return {messages:[{role:'system',content}],trace}
}
