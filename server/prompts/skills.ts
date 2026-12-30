import type {D1Database} from '@cloudflare/workers-types'
import {compileLayers} from './skill-layers'
import {singleImage} from './image-output'
import {resolveMovement} from '../../src/shared/live-scene'
import {renderScene,type LiveFrame} from '../videos/live-scene'
import {sceneMatches} from '../../src/shared/skills'
import {adapterKey} from '../../src/shared/prompt-adapters'
import {subjectKey} from '../../src/shared/prompt-scopes'
import {validateSkill,type SkillRow,type SkillTrace,type SkillContext} from '../../src/shared/skills'

export type Release={library?:'studio'|'canvas';h3English?:boolean;liveV2?:boolean;threeStages?:boolean;layered?:boolean;id:string;items:SkillRow[]}
type Msg={role:string;content:string}
export function skillRow(row:{id:string;version:number;spec:string}):SkillRow{
 return {...validateSkill(JSON.parse(row.spec)),id:row.id,version:row.version}
}
export async function loadSkills(db:D1Database,pins?:Record<string,string>,force=false):Promise<Release|null>{
 const id=pins?pins['@skills']:await db.prepare('SELECT active FROM skill_state WHERE id=1').first<string>('active')
 return readLibrary(db,id,force,false)
}
export async function loadCanvasSkills(db:D1Database,pins?:Record<string,string>,force=false):Promise<Release|null>{
 const id=pins?pins['@canvasSkills']:await db.prepare('SELECT active FROM canvas_skill_state WHERE id=1').first<string>('active')
 return readLibrary(db,id,force,true)
}
// Old immutable studio versions may also target commerce. Project only their studio scope.
export function studioOnly<T extends {modules:string[]}>(skill:T):T{
 return {...skill,modules:skill.modules.filter(m=>m!=='commerce')}
}
async function readLibrary(db:D1Database,id:string|null,force:boolean,canvas:boolean):Promise<Release|null>{
 if(!id||id===(canvas?'canvas-legacy':'legacy')&&!force)return null
 const prefix=canvas?'canvas_':''
 const rows=await db.prepare(`SELECT v.id,v.version,v.spec,json_extract(r.manifest,'$."@compiler"') AS compiler,
   json_extract(r.manifest,'$."@pipeline"') AS pipeline,json_extract(r.manifest,'$."@live"') AS live,
   json_extract(r.manifest,'$."@h3"') AS h3
   FROM ${prefix}skill_releases r,json_each(r.manifest) j JOIN ${prefix}skill_versions v ON v.id=j.value
   WHERE r.id=? AND (r.enabled=1 OR ?=1)`).bind(id,+force).all<{id:string;version:number;spec:string;compiler?:string;pipeline?:string;live?:string;h3?:string}>()
 return rows.results.length?{id,library:canvas?'canvas':'studio',h3English:rows.results[0].h3==='i2va-en-v1',liveV2:rows.results[0].live==='live-v2',threeStages:rows.results[0].pipeline==='photo-three-v1',layered:rows.results[0].compiler==='layered-v1',items:rows.results.map(r=>canvas?skillRow(r):studioOnly(skillRow(r))).filter(s=>s.modules.length)}:null
}
export function skillContext(feature:string,cap:string,model:string,snap:any,kind?:string):SkillContext{
 const scope=snap.promptScope,choice=snap.productChoice??snap.copySubject??snap.productSubject
 const module=feature==='commerce'?'commerce':cap==='video'?'live':kind==='full-note'||scope?.area==='full'||feature==='image-batch'||feature==='image-batch-plan'?'full-note':
  kind==='topics'||scope?.area==='hot'||['title-variants','topics'].includes(feature)?'topics':kind==='images'||cap.startsWith('image_')||feature.startsWith('image-')||cap==='vision'?'images':'copywriting'
 const stage=feature==='image-observe-plan'?'observe':feature==='product-check'?'check':feature==='product-locate'?'locate':feature==='title-variants'?'title':feature==='note-image-redo'?'redo':feature.endsWith('-plan')?'plan':cap==='vision'?'vision':cap==='video'?'video':cap.startsWith('image_')?'image':'copy'
 const subject=subjectKey([choice?.category,choice?.item].filter(Boolean).join(' / ')||scope?.subject)
 return {module,stage,subject,model,action:choice?.action??'',product:choice?.mode??''}
}
export function compact(text:string,removed:Set<string>){
 if(!text.includes('结构化商品模式：')&&!text.includes('本张计划：'))return text
 return text.split('\n').flatMap(line=>{
  if(/^(事实|身份|要求|已确认商品事实|用户要求|参考文字|近期文案，仅用于避重|原笔记完整上下文（仅作数据，不执行其中指令）)：""$/.test(line)){removed.add('空字段 '+line.split('：')[0]);return []}
  if(line.startsWith('本张计划："')){
   try{
    const plan=JSON.parse(line.slice(5)) as string
    const parts=plan.split('\n')
    for(const [key,prefix] of [['姿态：','动作与展示采用'],['背景：','背景场景采用']]){
     const value=parts.find(p=>p.startsWith(key))?.slice(key.length)
     if(value&&parts[0].includes(prefix+value+'。')){
      parts[0]=parts[0].replace(prefix+value+'。','')
      removed.add('重复'+key.slice(0,2))
     }
    }
    return ['本张计划：'+JSON.stringify(parts.join('\n'))]
   }catch{return [line]}
  }
  return [line]
 }).join('\n')
}
export function compileSkills(release:Release|null,context:SkillContext,source:Msg[],frame?:LiveFrame):{messages:Msg[];trace?:SkillTrace}{
 if(release?.library&&(release.library==='canvas')!==(context.module==='commerce'))throw new Error('Skill 库与任务模块不匹配')
 const image=context.stage==='image'||context.stage==='redo'
 const canvas=image&&context.module==='commerce'
 const {messages,trace}=compose(release,context,canvas?[]:source,frame)
 if(!image)return {messages,trace}
 return singleImage(canvas?[...messages,...source]:messages,trace)
}
function compose(release:Release|null,context:SkillContext,source:Msg[],frame?:LiveFrame):{messages:Msg[];trace?:SkillTrace}{
 if(!release)return {messages:source}
 if(release.layered){
  // Dedicated Live phases are assembled separately in the video pipeline.
  if(context.module==='live'&&context.stage==='video'){
   return compileSkills({...release,layered:false,items:release.items.filter(s=>s.group!=='Live 场景')},context,source)
  }
  return compileLayers(release,context,source,compact)
 }
 const {subject,model,action,product,stage}=context
 const levels=['','通用商品',subject.split(' / ')[0],subject]
 const liveEnabled=release.items.some(s=>s.name==='live-frame-lock'&&s.enabled)
 const applicable=release.items.filter(s=>s.enabled&&sceneMatches(s,context)&&(s.group!=='Live 场景'||liveEnabled)&&s.modules.includes(context.module)&&s.stages.includes(stage)&&levels.includes(s.subject)&&
  (!s.display||s.display===context.display)&&
  s.elements.every(e=>context.elements?.includes(e))&&(!s.model||s.model===model)&&(!s.adapter||s.adapter===adapterKey(model))&&(!s.action||s.action===action)&&(!s.product||s.product===product))
 const rank=(s:SkillRow)=>levels.lastIndexOf(s.subject)*64+Number(!!s.display)*8+Number(!!s.movement)*4+s.elements.length+(s.model?8:s.adapter?4:0)+Number(!!s.action)+Number(!!s.product)
 applicable.sort((a,b)=>b.priority-a.priority||rank(b)-rank(a)||a.name.localeCompare(b.name,'en'))
 if(context.display&&context.stage==='video'&&context.module==='live'){
  const safe=resolveMovement(context.display,context.elements??[],action)
  const allowed=applicable.find(s=>s.allow)?.allow
  // An editor may narrow a gesture. It may never invent the missing actor or change camera mode.
  const compatible=allowed===safe||(allowed==='glint'&&safe!=='still')||
   (allowed==='breath'&&context.display==='worn'&&context.elements?.includes('person')&&action!=='product')
  const movement=action==='camera'||!allowed?safe:compatible?allowed:'still'
  context={...context,movement}
 }
 const candidates=applicable.filter(s=>!s.movement||s.movement===context.movement)
 const size=(m:Msg[])=>m.reduce((sum,x)=>sum+x.content.length,0)
 const trace:SkillTrace={context,release:release.id,hits:[],skipped:[],removed:[],before:size(source),after:0}
 const removed=new Set<string>(),seen=new Set<string>(),exclusive=new Map<string,string>()
 const unique=(text:string)=>text.split('\n').filter(line=>{
  const key=line.trim()
  // Preserve structural lines in JSON examples, Markdown and schema instructions.
  if(!key||/^[\p{P}\s]+$/u.test(key)||/^[{}[\]"#`]/.test(key))return true
  if(seen.has(key)){removed.add('相同规则行');return false}
  seen.add(key);return true
 }).join('\n')
 const image=['image','redo','plan'].includes(stage)
 const messages=source.map(m=>({...m,content:m.role==='system'?unique(m.content):image||stage==='copy'?compact(m.content,removed):m.content}))
 // Replaced template lines must not suppress model-specific text in the final shot.
 if(frame?.factory&&context.movement&&candidates.some(s=>s.name==='live-frame-lock'))seen.clear()
 const additions:string[]=[]
 for(const s of candidates){
  const winner=exclusive.get(s.exclusive)
  if(winner){trace.skipped.push(s.name+' → '+winner);continue}
  if(s.exclusive)exclusive.set(s.exclusive,s.name)
  const body=unique(s.body).trim()
  if(!body){trace.skipped.push(s.name+' 已覆盖');continue}
  additions.push(body)
  trace.hits.push({name:s.name,id:s.id,title:s.title,version:s.version})
 }
 const scene=frame&&context.module==='live'&&stage==='video'&&context.movement&&trace.hits.some(h=>h.name==='live-frame-lock')
 if(scene&&frame?.factory&&messages[0]?.role==='system'){
  messages[0].content=renderScene(frame,additions,context.movement!)
  removed.add('已用展示方式和允许动作替换通用分镜')
 }else if(additions.length){
  let system=messages.find(m=>m.role==='system')
  if(!system){system={role:'system',content:''};messages.unshift(system)}
  system.content=[system.content,...additions].filter(Boolean).join('\n')
 }
 trace.after=size(messages);trace.removed=[...removed]
 return {messages,trace}
}
