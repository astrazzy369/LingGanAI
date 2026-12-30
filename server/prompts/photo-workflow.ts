import type {SkillContext,SkillTrace} from '../../src/shared/skills'
import {stages} from '../../src/shared/skills'
import {photoScenes} from '../../src/shared/photo-scenes'
import {strengths} from '../../src/shared/product-creation'

// Original standard slot, also used by pinned jobs and historical replay.
export const referenceBrief='按当前任务附图和用户指定的商品来源构思。'
export const outputBrief='合成一个完整画面，避免无关文字。'

export function shotContext(snap:unknown){
 const shot=(snap as {naturalReshoot?:{shots?:{index?:number;targets?:string[]}[]}})?.naturalReshoot?.shots?.[0]
 return shot?{shotOrder:String(shot.index??0),retakeTargets:shot.targets?.join(',')}:{}
}

// A scoped slot, e.g. "## 类目 · 服装穿搭 · 可变动作", replaces only the
// matching chapter of this skill. Leave simple category additions intact.
// Resolve the heading before the normal stage, lock and framing checks.
export function scopedPhotoBlocks(blocks:string[],subject:string){
 const parent=subject.split(' / ')[0]
 const best=new Map<string,number>()
 const entries=blocks.map(block=>{
  const scoped=block.match(/^## 类目 · (.+?) · (.+)\n/)
  const section=scoped?.[2].trim()??block.match(/^## ([^\n]+)\n/)?.[1].trim()
  const category=scoped?.[1].trim()
  const rank=!category?0:category===subject?2:category===parent?1:-1
  if(section&&rank>0)best.set(section,Math.max(rank,best.get(section)??0))
  return {section,rank,body:scoped?'## '+section+'\n'+block.slice(scoped[0].length):block}
 })
 return entries.filter(e=>!e.section||e.rank===(best.get(e.section)??0)).map(e=>e.body)
}

export function workflowSection(section:string,text:string,c:SkillContext){
 // Explicitly scoped Markdown sections keep material examples out of unrelated shots.
 // Previously published headings (including the two original category names) still work.
 const prefix='类目 · '
 if(section.startsWith(prefix)){
  const subject=section.slice(prefix.length).trim()
  return subject===c.subject||subject===c.subject.split(' / ')[0]?text:''
 }
 const targets=c.retakeTargets?.split(',')
 const move=c.poseLocked!=='yes'&&c.scenePolicy!=='background'&&(!targets||targets.includes('pose'))
 const changeScene=(!targets||targets.includes('background'))&&(!c.scenePolicy||['smart','advanced'].includes(c.scenePolicy)||c.scenePolicy==='background')
 const standard=c.stage==='image'&&!!c.scenePolicy&&Object.hasOwn(photoScenes,c.scenePolicy)
 // The model sees the original pixels. Pick a single strength chapter and leave
 // decisions about balance, standing, cropping and objects to that chapter.
 if(section.startsWith('可变动作 · ')){
  if(!move||!standard&&c.stage!=='plan')return ''
  const kind=section.slice('可变动作 · '.length)
  if(strengths.includes(kind))return c.action==='自然重拍'&&kind===(c.strength||'适中')?text:''
  if(kind==='手部锁定')return c.handLocked==='yes'?text:''
 }
 switch(section){
  case '执行顺序':return c.stage==='image'?text:''
  case '标准计划':
  case '标准出图':return standard?text:''
  case '高级出图':return c.stage==='image'&&!standard?text:''
  case '可变动作':return move&&(standard||c.stage==='plan')?text:''
  case '可换场景':return changeScene&&(standard||c.stage==='plan')?text:''
  case '环境轮换':
  case '组图轮换':{
   if(!(section==='环境轮换'?changeScene:move)||c.stage==='image'&&!standard)return ''
   if(section==='组图轮换'&&(c.handLocked==='yes'||c.strength==='轻微'))return ''
   const lines=text.split('\n').map(l=>l.trim()).filter(Boolean)
   return lines[Number(c.shotOrder??0)%lines.length]??''
  }
  case '服装穿搭':
  case '饰品':return c.subject.split(' / ')[0]===section?text:''
  default:return Object.values(stages).includes(section)&&section!==stages[c.stage]?'':text
 }
}

// Replace only the factory slot. User directions and approved advanced plans remain intact.
export function applyStandardPlan(messages:{role:string;content:string}[],body:string,trace:SkillTrace){
 const prefix='本张计划：'
 for(const [index,m] of messages.entries()){
  if(m.role!=='user')continue
  const lines=m.content.split('\n')
  for(const [i,line] of lines.entries()){
   if(!line.startsWith(prefix))continue
   let plan:unknown
   try{plan=JSON.parse(line.slice(prefix.length))}catch{continue}
   if(typeof plan!=='string'||!plan.startsWith(referenceBrief))continue
   const direction=plan.slice(referenceBrief.length).replace(outputBrief,'').trim()
   trace.planSource={index,content:m.content}
   lines[i]=prefix+JSON.stringify([body,direction].filter(Boolean).join('\n'))
   m.content=lines.join('\n')
   trace.removed.push('标准拍摄方案替换旧版通用占位')
   return true
  }
 }
 return false
}

// Move the existing JSON field without interpreting model or user text as template markup.
// The saved source also restores the factory slot for standard-mode historical replay.
export function leadWithPlan(messages:{role:string;content:string}[],heading:string,trace:SkillTrace){
 for(const [index,m] of messages.entries()){
  if(m.role!=='user')continue
  const lines=m.content.split('\n')
  const at=lines.findIndex(line=>line.startsWith('本张计划：'))
  if(at<0)continue
  trace.planSource??={index,content:m.content}
  trace.planLead=heading+'\n'+lines[at]
  lines.splice(at,1)
  m.content=lines.join('\n')
  return true
 }
 return false
}
