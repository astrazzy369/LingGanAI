import {regions,type Controls,type ShotSettings} from './shot-settings'
export function sceneSettings(settings:ShotSettings|undefined,policy?:string):ShotSettings|undefined{
 if(!policy||policy==='smart'||!isPhotoScene(policy))return settings
 const background=policy==='background'
 function locks(old:Controls={}){
  const copy={...old}
  if(background){
   for(const key of regions)copy[key]=key==='背景'&&old[key]!=='锁定'?'调整':'锁定'
  }else{
   copy.背景='锁定'
   if(policy==='keep')copy.光影='锁定'
  }
  return copy
 }
 return {controls:locks(settings?.controls),shots:(settings?.shots??[]).map(s=>s.edit?{...s,edit:{...s.edit,...(background?{action:'自然重拍',hand:'自动分配'}:{}),controls:locks(s.edit.controls)}}:s)}
}
export const photoScenes={smart:'智能重拍',keep:'保留原场景',background:'只换背景',subtle:'原场景微调'}
export type PhotoScene=keyof typeof photoScenes
export const sceneScopes={...photoScenes,advanced:'高级生成'}
export function isPhotoScene(value:unknown):value is PhotoScene{
 return typeof value==='string'&&Object.hasOwn(photoScenes,value)
}
