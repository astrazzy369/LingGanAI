import {AuthError} from '../auth/errors'
export interface Shot{prompt:string;angle:string;framing:string;pose:string;background:string}
export interface ImagePlan{roundDiversityBrief:string;shots:Shot[]}
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\p{White_Space}\p{Punctuation}\p{Cf}]/gu,'')
const labels={angle:'机位',framing:'景别',pose:'姿态',background:'背景'}
const axes=Object.keys(labels) as (keyof typeof labels)[]
const usable=(v:unknown)=>typeof v==='string'&&norm(v)?v.trim():''
// The editor accepts 3,200 characters. The actual prompt always takes priority
// over supplementary labels. Retain the complete plan for review.
export function renderShot(shot:Shot){
 let result=shot.prompt
 for(const key of axes){
  if(!shot[key])continue
  const next=result+'\n'+labels[key]+'：'+shot[key]
  if(Array.from(next).length<=3200)result=next
 }
 return result
}
export function validateImagePlan(_feature:string,value:unknown,count:number,controls?:{backgroundVariation:boolean;shootingVariation:boolean;referenceStrategy?:'per-image'},_poseSeries=false):ImagePlan{
 const fail=():never=>{throw new AuthError(502,'INVALID_MODEL_OUTPUT','图片规划缺少可用提示词、数量不符、重复出图或违反明确锁定，未开始该组图片调用')}
 if(!Number.isInteger(count)||count<1||count>10||!value||typeof value!=='object'||Array.isArray(value))return fail()
 const data=value as Record<string,unknown>
 if(typeof data.conflict==='string'&&data.conflict.trim())throw new AuthError(502,'REFERENCE_CONFLICT','参考与已确认事实或明确保留要求冲突，已阻断本轮；请核对输入后新建规划，不自动重试')
 const entries=data.shots===undefined&&count===1?[data]:data.shots
 if(!Array.isArray(entries)||entries.length!==count)return fail()
 const shots:Shot[]=entries.map(entry=>{
  if(!entry||typeof entry!=='object'||Array.isArray(entry))return fail()
  const prompt=usable(entry.prompt)
  if(!prompt||!/[\p{L}\p{N}]/u.test(prompt)||Array.from(prompt).length>3200)return fail()
  return {prompt,angle:usable(entry.angle),framing:usable(entry.framing),pose:usable(entry.pose),background:usable(entry.background)}
 })
 if(controls?.referenceStrategy!=='per-image'){
  const locked: (keyof typeof labels)[]=[]
  if(controls?.shootingVariation===false)locked.push('angle','framing','pose')
  if(controls?.backgroundVariation===false)locked.push('background')
  if(locked.some(key=>new Set(shots.map(s=>norm(s[key])).filter(Boolean)).size>1))return fail()
  if(new Set(shots.map(s=>norm(s.prompt))).size!==count)return fail()
 }
 const brief=usable(data.roundDiversityBrief)
 return {roundDiversityBrief:brief&&Array.from(brief).length<=1000?brief:'遵守本轮创作要求，以各张规划为准。',shots}
}
