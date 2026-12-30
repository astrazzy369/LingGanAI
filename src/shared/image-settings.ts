import {parseShots,detailFor,type ShotSettings} from './shot-settings'
import {parseChoice,type ProductChoice} from './product-creation'
export const imageRatios=['1:1','3:4','4:3','9:16','16:9'] as const
export type ImageRatio=typeof imageRatios[number]
export interface ImageOptions{reshoot?:'v1';shotSettings?:ShotSettings;productChoice?:ProductChoice;background:'keep'|'adjust';pose:'keep'|'adjust'|'replace';model:'keep'|'adjust'|'replace';clothing:'keep'|'replace';backgroundBrief:string;poseBrief:string;modelBrief:string;clothingBrief:string;productAssetId:string;modelAssetId:string;clothingAssetId:string;detailAssetIds:string[];sameProduct:boolean;backgroundVariation:boolean;shootingVariation:boolean}
const fail=():never=>{throw new Error('图片设置、参考来源或调整说明不正确')}
const id=(v:unknown)=>{if(typeof v!=='string'||v.length>100||v&&!/^[A-Za-z0-9_-]+$/.test(v))return fail();return v}
export function imageRatio(value:unknown='1:1'):ImageRatio{if(!imageRatios.includes(value as ImageRatio))return fail();return value as ImageRatio}
export function imageSize(value:unknown){return ({'1:1':'1024x1024','3:4':'768x1024','4:3':'1024x768','9:16':'576x1024','16:9':'1024x576'})[imageRatio(value)]}
export function imageProfile(ratio:unknown,count:number){return (count>1?'multi_'+count+'_':'single_')+imageRatio(ratio).replace(':','_')}
export function profileVerified(cap:any,ratio:unknown,count:number){if(cap?.status!=='verified')return false;return cap.profiles?cap.profiles[imageProfile(ratio,count)]?.status==='verified':imageRatio(ratio)==='1:1'&&count<=1}
export function parseImageOptions(value:unknown={}):ImageOptions{
 if(!value||typeof value!=='object'||Array.isArray(value))return fail()
 const v=value as Record<string,unknown>,keys=['reshoot','shotSettings','productChoice','background','pose','model','clothing','backgroundBrief','poseBrief','modelBrief','clothingBrief','productAssetId','modelAssetId','clothingAssetId','detailAssetIds','sameProduct','backgroundVariation','shootingVariation']
 if(Object.keys(v).some(k=>!keys.includes(k)))return fail()
 const result:Record<string,unknown>={}
 if(v.reshoot!==undefined){
  if(v.reshoot!=='v1')return fail()
  result.reshoot='v1'
 }
 if(v.productChoice!==undefined)result.productChoice=parseChoice(v.productChoice)
 if(v.shotSettings!==undefined){
  if(!result.productChoice)return fail()
  result.shotSettings=parseShots(v.shotSettings)
 }
 for(const field of ['background','pose','model','clothing']){const action=v[field]??'keep',allowed=field==='background'?['keep','adjust']:field==='clothing'?['keep','replace']:['keep','adjust','replace'];if(!allowed.includes(String(action)))return fail();result[field]=action;const brief=v[field+'Brief']??'';if(typeof brief!=='string'||Array.from(brief).length>500||action!=='keep'&&!brief.trim())return fail();result[field+'Brief']=brief.trim()}
 for(const field of ['productAssetId','modelAssetId','clothingAssetId'])result[field]=id(v[field]??'')
 const details=v.detailAssetIds??[];if(!Array.isArray(details)||details.length>2)return fail();result.detailAssetIds=details.map(id);if(new Set(details).size!==details.length||details.some(x=>!x))return fail()
 for(const field of ['sameProduct','backgroundVariation','shootingVariation']){const flag=v[field]??(field==='shootingVariation');if(typeof flag!=='boolean')return fail();result[field]=flag}
 if(details.length&&!result.sameProduct)return fail()
 return result as unknown as ImageOptions
}
export function imageInputs(data:Record<string,any>,primary=data.imageReferenceId??''){
 const selected=data.noteReferenceIds??[]
 const ordered=data.referenceStrategy==='per-image'
 if(!Array.isArray(selected)||selected.length>(ordered?10:5)||new Set(selected).size!==selected.length||selected.some(value=>!id(value)))return fail()
 // A linked note may only use the source images the user explicitly selected.
 if((data.sourcePostId||ordered)&&data.noteReferenceIds!==undefined&&primary&&!selected.includes(primary))return fail()
 if(!primary&&selected.length)primary=selected[0]
 const o=parseImageOptions(data.imageOptions)
 if(ordered&&(o.modelAssetId||o.clothingAssetId||o.detailAssetIds.length))return fail()
 const choice=o.productChoice
 if(choice&&(!ordered||choice.mode!=='own'&&(o.productAssetId||data.productId||data.productFacts)||choice.standardId&&!selected.includes(choice.standardId)))return fail()
 const standard=choice?.standardId
 const all=[{id:id(primary),role:'主参考'},...(ordered?[]:selected.filter(value=>value!==primary).map(value=>({id:id(value),role:data.sourcePostId?'笔记参考':'补充参考'}))),...(standard&&standard!==primary?[{id:standard,role:'标准商品图'}]:[]),{id:o.productAssetId,role:'商品外观'},{id:o.modelAssetId,role:'指定模特'},{id:o.clothingAssetId,role:'服装参考'},...o.detailAssetIds.map(id=>({id,role:'同商品细节'}))].filter(x=>x.id)
 if(data.imageMode==='scene-renew'&&(o.productAssetId||o.modelAssetId||o.clothingAssetId||o.model!=='keep'||o.clothing!=='keep'||o.pose!=='keep'))return fail()
 if(all.length>5||all.length>0&&!primary&&!data.sourcePostId&&!(ordered&&data.imageCount===0&&!selected.length)||new Set(all.map(x=>x.id)).size!==all.length||all.some(x=>!Array.isArray(data.assetIds)||!data.assetIds.includes(x.id)))return fail()
 const detail=choice&&primary?detailFor(o.shotSettings,choice,primary,o.productAssetId):undefined
 if(detail){
  if(all.length>=5||all.some(s=>s.id===detail.assetId)||selected.includes(detail.assetId))return fail()
  all.push({id:detail.assetId,role:detail.segmented?'商品保护区域':'商品局部特写'})
 }
 return all
}
export function imageProfileLabel(key:string,purpose:string){const multi=/^multi_(\d)_([0-9]+)_([0-9]+)$/.exec(key),single=/^single_([0-9]+)_([0-9]+)$/.exec(key);return multi?multi[1]+'张参考 · '+multi[2]+':'+multi[3]:single?(purpose==='image_generation'?'无参考':'1张参考')+' · '+single[1]+':'+single[2]:key}
