import {actionNames,availableHands,categories,canonicalSubject,itemSubjects,legacyCategories,isScene,choiceError,distributedHand,initialChoice,parseChoice,strengths,type Catalog,type ProductChoice} from './product-creation'

export const regions=['手部','姿势','面部','发型','穿搭','背景','光影','镜头角度','构图'] as const
export type Region=typeof regions[number]
export type Controls=Partial<Record<Region,'锁定'|'调整'>>
export interface Edit {action:string;hand:string;strength:string;controls:Controls}
export type Rect={x:number;y:number;w:number;h:number}
export type Detail={assetId:string;rect:Rect;segmented?:true}
export interface Shot {id:string;edit?:Edit;detail?:Detail}
export interface ShotSettings {controls:Controls;shots:Shot[]}
export interface Preset {name:string;category:string;item:string;edit:Edit}
export type Subject={category:string;item:string}
const bad=():never=>{throw Error('请检查逐张动作、商品框选和精细设置')}
const plain=(v:any,keys:readonly string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k))
const validId=(id:any)=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id)
export function parseSubject(v:any):Subject{
 if(!plain(v,['category','item']))return bad()
 const {category,item}=parseChoice({...initialChoice(),category:v.category,item:v.item})
 return {category,item}
}
function controls(v:any):Controls{
 if(!plain(v,regions)||Object.values(v).some(x=>x!=='锁定'&&x!=='调整'))return bad()
 return {...v}
}
export function editOf(c:ProductChoice,locks:Controls={}):Edit{
 return {action:c.action,hand:c.hand,strength:c.strength,controls:{...locks}}
}
function parseEdit(v:any):Edit{
 if(!plain(v,['action','hand','strength','controls'])||!actionNames.includes(v.action)||!strengths.includes(v.strength))return bad()
 const choice=parseChoice({...initialChoice(),action:v.action,hand:v.hand,strength:v.strength})
 return editOf(choice,controls(v.controls))
}
export function parsePresets(v:any):Preset[]{
 if(!Array.isArray(v)||v.length>30)return bad()
 const result=v.map(p=>{
  if(!plain(p,['name','category','item','edit'])||typeof p.name!=='string'||!p.name.trim()||p.name.length>32)return bad()
  const subject=parseSubject({category:p.category,item:p.item})
  const edit=parseEdit(p.edit)
  if(conflict(edit)||!availableHands({...initialChoice(),...subject}).includes(edit.hand))return bad()
  return {name:p.name.trim(),...subject,edit}
 })
 if(new Set(result.map(p=>p.name)).size!==result.length)return bad()
 return result
}
export function parseShots(v:any):ShotSettings{
 if(!plain(v,['controls','shots'])||!Array.isArray(v.shots)||v.shots.length>11)return bad()
 const ids=new Set<string>()
 const shots=v.shots.map((s:any):Shot=>{
  if(!plain(s,['id','edit','detail'])||!validId(s.id)||ids.has(s.id)||(!s.edit&&!s.detail))return bad()
  ids.add(s.id)
  const shot:Shot={id:s.id}
  if(s.edit)shot.edit=parseEdit(s.edit)
  if(s.detail){
   const {assetId,rect:r}=s.detail
   if(!plain(s.detail,['assetId','rect','segmented'])||s.detail.segmented!==undefined&&s.detail.segmented!==true||!validId(assetId)||assetId===s.id||!plain(r,['x','y','w','h'])||
    ![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.x<0||r.y<0||r.w<0.01||r.h<0.01||r.x+r.w>1.000001||r.y+r.h>1.000001)return bad()
   shot.detail={assetId,rect:{...r},...(s.detail.segmented?{segmented:true as const}:{})}
  }
  return shot
 })
 return {controls:controls(v.controls),shots}
}
export function detailSource(c:ProductChoice,primary:string,own=''){
 return isScene(c)?'':c.mode==='standard'?c.standardId:c.mode==='own'?own:primary
}
export function detailFor(settings:ShotSettings|undefined,c:ProductChoice,primary:string,own=''){
 const source=detailSource(c,primary,own)
 return settings?.shots.find(s=>s.id===source)?.detail
}
export function shotEdit(c:ProductChoice,settings:ShotSettings|undefined,id:string){
 return settings?.shots.find(s=>s.id===id)?.edit??editOf(c,settings?.controls)
}
export function effectiveShots(settings:ShotSettings,c:ProductChoice,ids:string[],own:string){
 return {controls:settings.controls,shots:settings.shots.flatMap((s):Shot[]=>{
  const edit=ids.includes(s.id)?s.edit:undefined
  const detail=ids.some(id=>detailSource(c,id,own)===s.id)?s.detail:undefined
  return edit||detail?[{id:s.id,edit,detail}]:[]
 })}
}
export function motionLabel(c:ProductChoice,edit:Edit,index:number){
 return edit.action==='手部动作'?distributedHand({...c,hand:edit.hand},index):edit.action
}
const required:Record<string,Region[]>={
 手部动作:['手部'],插兜:['手部'],整理衣领:['手部'],拉拉链:['手部'],手持展示:['手部'],端杯:['手部'],掰开:['手部'],手提:['手部'],
 更换背景:['背景'],空间布置:['背景'],光影变化:['光影'],更换穿搭:['穿搭'],珠宝特写:['构图'],商品特写:['构图'],
 自然站立:['姿势'],转身:['姿势'],姿态调整:['姿势'],平铺:['镜头角度']
}
export function conflict(e:Edit,scene=false){
 const locked=required[e.action]?.find(r=>e.controls[r]==='锁定')
 if(locked&&!(e.action==='手部动作'&&e.hand==='保留原动作'))return locked+'已锁定，请解除锁定或切换动作'
 if(e.action==='手部动作'&&e.hand==='保留原动作'&&e.controls.手部==='调整')return '保留原动作与调整手部冲突'
 if(scene&&regions.some(r=>r!=='背景'&&r!=='光影'&&e.controls[r]==='调整'))return '原景出新仅支持调整背景和光影'
 return ''
}
export function shotsError(settings:ShotSettings|undefined,c:ProductChoice,ids:string[],own:string,scene:boolean,catalog?:Catalog){
 if(!settings)return ''
 for(const [i,id] of ids.entries()){
  const e=shotEdit(c,settings,id)
  const problem=choiceError({...c,action:e.action,hand:e.hand,strength:e.strength},ids,own,scene,catalog)||conflict(e,scene)
  if(problem)return '第 '+(i+1)+' 张 · '+problem
 }
 return ''
}
export function productCategoryPath(category:string,name=''){
 const selected=matchSubject(category||'')||matchSubject(name)
 return selected?[selected.category,selected.item].filter(Boolean).join(' / '):'通用商品'
}
export function matchSubject(text:string):Subject|undefined{
 const [parent,child]=text.trim().split(/\s*[/／>]\s*/)
 const exact=canonicalSubject(parent,child)
 if(Object.hasOwn(categories,exact.category)&&(!exact.item||categories[exact.category].includes(exact.item)))return exact
 if(text.includes('文具'))return {category:'通用商品',item:'办公文具'}
 const found=itemSubjects.find(o=>text.toLowerCase().includes(o.item.toLowerCase()))
 if(found)return {...found}
 const category=[...Object.keys(categories),...Object.keys(legacyCategories)].find(k=>text.includes(k))
 return category?canonicalSubject(category):undefined
}
