import {imageInputs} from '../../shared/image-settings'
import type {Mapping,ProviderStatus} from './providers'

export interface ImageModelInput {ratio?:string;images?:number;planning?:boolean}
// Derive the maximum attachments in one request, not the sum across independent shots.
export function imageModelInput(data?:Record<string,any>,planning=false):ImageModelInput {
 if(!data)return {}
 const ids:string[]=data.referenceStrategy==='per-image'?data.noteReferenceIds||[]:
  data.imageMode==='batch'?data.batchGroups?.map((g:{referenceId:string})=>g.referenceId)||[]:[data.imageReferenceId||data.noteReferenceIds?.[0]||'']
 let images=0
 for(const id of ids){
  try{images=Math.max(images,imageInputs(data,id).length)}
  catch{if(id)images=Math.max(images,1)} // The form may be incomplete while selecting files.
 }
 return {images,ratio:data.imageRatio,planning}
}
export function modelConflict(m?:Mapping,spec?:ImageModelInput){
 const o=m?.options
 if(!m||!o||!spec)return ''
 const count=spec.images??0
 if(m.purpose==='text'){
  if(!spec.planning||!count)return ''
  if(!o.purposes.includes('vision'))return '高级生成需要同时支持识图的文字模型'
 }else if(m.purpose==='image_edit'||m.purpose==='image_generation'){
  if(spec.ratio&&o.ratios.length&&!o.ratios.includes(spec.ratio))return '图片模型不支持 '+spec.ratio+' 比例'
  if(m.purpose==='image_generation')return ''
 }else if(m.purpose!=='vision')return ''
 if(count>o.maxImages)return '当前模型最多支持 '+o.maxImages+' 张参考图，本次需要 '+count+' 张'
 return ''
}
export function selectedConflict(status:ProviderStatus|undefined,purposes:string[],spec:ImageModelInput){
 for(const p of purposes){
  const reason=modelConflict(status?.mappings.find(m=>m.purpose===p&&m.usable),spec)
  if(reason)return reason
 }
 return ''
}
