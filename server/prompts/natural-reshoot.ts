import {canAdjust,conflictsWithLocks,supportingCamera} from './shot-intent'
import {legacyPhoto,profile,type Photography} from './photography'
import type {ProductChoice} from '../../src/shared/product-creation'
import {axisNames,type Axis,type Reshoot,type ReshootList} from '../../src/shared/natural-reshoot'
import type {ImagePlan,Shot} from '../image-batches/plan'

const axes=Object.keys(axisNames) as Axis[]
const unchanged:Record<Axis,string>={
  angle:'从同一角度拍摄',framing:'维持画面边界',pose:'维持姿态与身体受力位置',background:'保留原场地'
}
const normalize=(s:string)=>s.normalize('NFKC').replace(/[\s\p{P}]/gu,'').toLowerCase()
export function repeatsScene(text:string,others:string[]) {
  const scene=normalize(text)
  return !!scene && others.some(other=>normalize(other)===scene)
}

// Suggestions depend only on this batch, the selected slot and its published
// profile. The reference and all high-resolution media stay with the caller.
function suggestions(s:Reshoot,c:ProductChoice,group:string,photo:Photography):Record<Axis,string> {
  const p=profile(photo,c.category,c.item),shared=photo.shared
  const offset=Array.from(group).reduce((n,k)=>n+k.charCodeAt(0),s.index)
  const pick=(list:string[])=>list[offset%list.length]
  const light=s.locked.includes('光影')?shared.stable:s.required.includes('光影')?shared.newLight:shared.ambient
  const place=photo.capture
    ? photo.capture.scene+pick(photo.capture.focus)
    : shared.place+pick(p.scenes??photo.profiles.通用商品.scenes!)+shared.fallback
  const pose=s.locked.includes('姿势')?shared.lockedBody:
    s.locked.includes('手部')?shared.lockedHand:pick(p.pose)
  return {
    angle:pick(shared.angles),
    framing:pick(shared.framing),
    pose,
    background:[place,light,shared.close].join('')
  }
}

export function reshootDirection(s:Reshoot,c:ProductChoice,planning:boolean,group='',planned=false,
  photo:Photography=legacyPhoto,_skillPose=false) {
  const example=suggestions(s,c,group,photo)
  const p=profile(photo,c.category,c.item),shared=photo.shared
  const eyes=c.category==='美甲美睫'
  const options=s.targets.map(axis=>axisNames[axis]+'可参考'+example[axis]+'。')
  const includes=(axis:Axis)=>s.targets.includes(axis)
  return [
    '自然重拍 · '+s.strength+'。允许变化的部分为'+s.targets.map(k=>axisNames[k]).join('、')+'。',
    s.strength==='轻微'?shared.mild:s.strength==='适中'?shared.medium:shared.large,
    planning?shared.planNote:shared.executeNote,
    c.category==='通用商品'?shared.general:'',
    includes('background')?(eyes?shared.eyeScene:shared.space):'',
    includes('pose')?(eyes?shared.eyePose:shared.move):'',
    eyes&&c.item.includes('睫毛')?shared.eye:'',
    supportingCamera(s)&&s.allowed.includes('angle')?shared.camera:'',
    supportingCamera(s)&&s.allowed.includes('framing')?shared.crop:'',
    planned?(includes('background')?shared.planned:''):options.join(''),
    planning?p.planning:'',includes('background')?p.environment:'',
    s.allowed.includes('framing')?p.composition:'',p.negative,shared.safety
  ].filter(Boolean).join(' ')
}

export function enforceReshootPlan(plan:ImagePlan,plans:ReshootList,c:ProductChoice,
  group='',photo:Photography=legacyPhoto):ImagePlan {
  if(!plans.some(Boolean))return plan
  const shared=photo.shared
  const shots=plan.shots.map((shot,index):Shot=>{
    const scope=plans[index]
    if(!scope)return shot
    const fallback=suggestions(scope,c,group,photo)
    const fields={...unchanged}
    let adjusted=false
    for(const axis of axes) {
      if(!canAdjust(scope,axis))continue
      const value=shot[axis]?.trim()
      const weak=!value || shared.weak.some(word=>value.includes(word))
      const avoid=axis==='background' && shared.staged.some(word=>value?.includes(word))
      if(weak || avoid || conflictsWithLocks(scope,value)) {
        fields[axis]=fallback[axis]
        adjusted=true
      } else {
        fields[axis]=value
      }
    }
    const prompt=adjusted||scope.locked.length||conflictsWithLocks(scope,shot.prompt)
      ? [shared.repair,...scope.targets.map(k=>axisNames[k]+'采用'+fields[k])].join('。')
      : shot.prompt
    return {...fields,prompt}
  })
  return {shots,roundDiversityBrief:photo.capture?.light??shared.light}
}
