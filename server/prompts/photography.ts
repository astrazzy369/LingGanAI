import type {D1Database} from '@cloudflare/workers-types'
import {AuthError} from '../auth/errors'
import defaults from './photography-baseline.json'
import type {Axis,ReshootPolicy} from '../../src/shared/natural-reshoot'
import {basicMotion,withLiveProfiles} from './community-motion'
import type {OutfitSettings} from './outfit'

const baseline:Photography=withLiveProfiles(defaults as Photography)
export const photography='fragment:photography'
export const promptPinsSql="(SELECT json_group_object(id,active_version_id) FROM (SELECT id,active_version_id FROM prompt_templates WHERE active_version_id IS NOT NULL UNION ALL SELECT '@skills',active FROM skill_state))"
export async function promptPins(db:D1Database):Promise<Record<string,string>>{
 return JSON.parse((await db.prepare('SELECT '+promptPinsSql+' AS pins').first<string>('pins'))!)
}
type Profile={
 pose:string[];face?:string[];hand?:string[];standard?:string[];standardHand?:string[]
 scenes?:string[];priority?:Axis[];cameraFirst?:boolean;composition?:string;environment?:string
 negative?:string;planning?:string;liveZh?:string;liveEn?:string
 motion?:Record<string,{zh:string;en:string}>
}
const intentShape={planner:'x',framing:'x',pose:'x',final:'x',emphasis:['x']}
export interface Photography{
 capture?:{method:string;scene:string;light:string;planner:string;final:string;focus:string[];intent?:typeof intentShape}
 goals:Record<string,number>
 shared:typeof defaults.shared
 profiles:Record<string,Profile>
}
// Local fallback before the first publication.
export const legacyPhoto:Photography=baseline
export function parsePhotography(body:string):Photography{
 const fail=(path:string):never=>{throw new AuthError(400,'INVALID_PROMPT','请检查拍摄规则 '+path)}
 let obj:Photography
 try{obj=JSON.parse(body)}catch{return fail('格式')}
 if(new TextEncoder().encode(body).length>100000)fail('总长度超过 100 KB')
 function check(v:any,expected:any,key:string){
  if(Array.isArray(expected)){
   if(!Array.isArray(v)||v.length<1||v.length>60) return fail(key)
   if(key.endsWith('.priority')&&(v.length!==4||new Set(v).size!==4||!v.every(x=>expected.includes(x))))fail(key)
   for(const x of v)check(x,expected[0],key)
  }else if(typeof expected==='object'){
   if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==Object.keys(expected).length)fail(key)
   for(const [k,value] of Object.entries(expected)){
    if(!Object.hasOwn(v,k))fail(key+'.'+k)
    check(v[k],value,key+'.'+k)
   }
  }else if(typeof expected==='number'){
   if(!Number.isInteger(v)||v<1||v>4)fail(key)
  }else if(typeof expected==='boolean'){
   if(typeof v!=='boolean')fail(key)
  }else if(typeof v!=='string'||(expected&&!v.trim())||v.length>600||/[\r\n]|\$\{|\{\{include:|overall_soundscape:|\[Shot |<Picture |【[a-z]/i.test(v))fail(key)
 }
 if(obj?.capture!==undefined){
  const extended=obj.capture?.intent!==undefined
  check(obj,{...baseline,capture:{method:'x',scene:'x',light:'x',planner:'x',final:'x',focus:['x'],...(extended?{intent:intentShape}:{})}},'')
  if(obj.capture.intent&&new Set(obj.capture.intent.emphasis.map(x=>x.trim())).size<3)fail('请至少保留三个动作侧重点')
  if(new Set(obj.capture.focus.map(x=>x.trim())).size<10)fail('每批至少需要十种不同的取景提示')
 }else check(obj,baseline,'')
 const g=obj.goals
 if(!(g.轻微<g.适中&&g.适中<g.较大))fail('变化幅度应递增')
 return obj
}
export async function readPhotography(db:D1Database,id?:string){
 if(!id)return legacyPhoto
 const row=await db.prepare('SELECT body FROM prompt_versions WHERE id=? AND template_id=?').bind(id,photography).first<{body:string}>()
 if(!row)throw new AuthError(409,'PROMPT_NOT_FOUND','拍摄规则版本不可用')
 return parsePhotography(row.body)
}
export function captureInstructions(r:Photography,planning:boolean,standard=false){
 if(!r.capture)return ''
 const {method,light,planner,final,intent}=r.capture
 return [method,light,planning?planner:final,intent?.framing,planning?intent?.planner:standard?'':intent?.final].filter(Boolean).join('\n')
}
export function policy(r:Photography):ReshootPolicy{
 return {goals:r.goals,priorities:Object.fromEntries(Object.entries(r.profiles).filter(([,p])=>p.priority).map(([k,p])=>[k,{order:p.priority!,cameraFirst:!!p.cameraFirst}]))}
}
export function profile(r:Photography,category:string,item:string){
 let name=''
 if(item&&category==='鞋靴箱包')name=item==='行李箱'?'箱体':item.includes('鞋')||item.endsWith('靴')?'鞋靴':'包袋'
 if(item&&category==='美甲美睫')name=['睫毛','假睫毛'].includes(item)?'睫毛':['穿戴甲','甲片'].includes(item)?'甲片':'工具与耗材'
 if(category==='饰品')name=['手链','手镯','手表','戒指'].includes(item)?'手腕与手指':['发饰','帽子','耳环','耳钉'].includes(item)?'头部佩戴':''
 return r.profiles[category+' · '+name]??r.profiles[category]??r.profiles.通用商品
}
export function liveDirection(r:Photography,subject:string,settings:OutfitSettings,en:boolean){
 const [category,item='']=subject.split(' / ')
 const p=profile(r,category,item)
 const parent=r.profiles[category]??r.profiles.通用商品
 const key=(settings.motionType??'subtle')+'-'+(settings.motionAmplitude??'gentle')
 return [(p.motion??parent.motion)?.[key]?.[en?'en':'zh'] ?? basicMotion(settings.motionType, settings.motionAmplitude,en),en?parent.liveEn:parent.liveZh].filter(Boolean).join(' ')
}
