import {initialChoice,isScene,type ProductChoice} from './product-creation'
import {regions,shotEdit,type Edit,type Region,type ShotSettings} from './shot-settings'

export type Axis='angle'|'framing'|'pose'|'background'
export const axisNames:Record<Axis,string>={angle:'镜头角度',framing:'构图景别',pose:'动作与展示',background:'背景场景'}
const mapping:Record<Axis,Region[]>={angle:['镜头角度'],framing:['构图'],pose:['手部','姿势'],background:['背景']}
const axes=Object.keys(mapping) as Axis[]
export function inspirationChoice(own=false):ProductChoice{
 return {...initialChoice(own),strength:'适中'}
}
export interface Reshoot {
 index:number
 strength:string
 goal:number
 targets:Axis[]
 allowed:Axis[]
 locked:Region[]
 required:Region[]
}

export type ReshootPolicy={goals:Record<string,number>;priorities:Record<string,{order:Axis[];cameraFirst:boolean}>}
export function reshootRule(edit:Edit,index:number,category:string,policy?:ReshootPolicy):Reshoot|undefined{
 if(edit.action!=='自然重拍')return
 const locked=regions.filter(k=>edit.controls[k]==='锁定')
 const required=regions.filter(k=>edit.controls[k]==='调整')
 const allowed=axes.filter(a=>mapping[a].some(k=>!locked.includes(k)))
 const targets=allowed.filter(a=>mapping[a].some(k=>required.includes(k)))
 const goal=policy?.goals[edit.strength]??(edit.strength==='较大'?3:edit.strength==='适中'?2:1)
 // Change the setting and the subject's presentation together. Explicit choices
 // come first. For still life, pose means physical placement, never invented hands.
 const camera:Axis[]=index%2?['framing','angle']:['angle','framing']
 const handOnly=locked.includes('姿势')&&!required.includes('手部')
 const pref=policy?.priorities[category]
 const priority:Axis[]=handOnly?['background',...camera,'pose']:pref?pref.order.map(a=>a==='angle'?camera[0]:a==='framing'?camera[1]:a):['background','pose',...camera]
 if(goal===1&&(pref?.cameraFirst??!['鞋靴箱包','服装穿搭','饰品','美甲美睫'].includes(category)))priority.unshift(...camera)
 for(const axis of priority){
  if(targets.length>=goal)break
  if(!allowed.includes(axis)||targets.includes(axis))continue
  if(axis==='background'&&goal===1&&allowed.length>1)continue
  targets.push(axis)
 }
 return {index,strength:edit.strength,goal,targets,allowed,locked,required}
}

export type ReshootList=(Reshoot|undefined)[]
export function reshootList(data:Record<string,any>,choice:ProductChoice,policy?:ReshootPolicy):ReshootList{
 if(data.imageOptions?.reshoot!=='v1'||data.imageMode!=='inspire'||data.referenceStrategy!=='per-image'||isScene(choice))return []
 const ids:string[]=data.noteReferenceIds??[]
 const settings:ShotSettings|undefined=data.imageOptions.shotSettings
 return ids.map((id,i)=>reshootRule(shotEdit(choice,settings,id),i,choice.category,policy))
}
// Update inherited fields without replacing a shot's own action or explicit overrides.
export function setReshootControls(settings:ShotSettings,controls:Edit['controls']):ShotSettings{
 const shots=settings.shots.map(shot=>{
  if(!shot.edit||shot.edit.action!=='自然重拍')return shot
  const copy={...shot.edit.controls}
  for(const region of regions){
   if(copy[region]!==settings.controls[region])continue
   const value=controls[region]
   if(value)copy[region]=value
   else delete copy[region]
  }
  return {...shot,edit:{...shot.edit,controls:copy}}
 })
 return {controls,shots}
}
export function reshootIssue(list:ReshootList){
 const blocked=list.find(s=>s&&s.allowed.length===0)
 return blocked?'第'+(blocked.index+1)+'张已锁定全部重拍范围。请解除镜头角度、构图、背景、手部或姿势中的一项，或改用专项动作。':''
}

export function reshootSummary(s:Reshoot){
 const names=s.targets.map(a=>axisNames[a]).join('、')
 if(!names)return '没有可变化的主要项目'
 const limits=s.targets.length<s.goal?'可调范围有限，仅调整':'计划改变'
 return limits+names+'（'+s.targets.length+'项）'+(s.required.length?' · 指定调整'+s.required.join('、'):'')+(s.locked.length?' · 锁定'+s.locked.join('、'):'')
}
