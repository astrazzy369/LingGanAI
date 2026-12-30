// Share the empty-draft check between the picker and the server. Never infer emptiness from the tab name.
export function emptyImageTarget(task:{kind:string;data:Record<string,unknown>;deletedAt:number|null}){
 if(task.kind!=='images'||task.deletedAt)return false
 const d=task.data
 const blank=(v:unknown)=>v==null||v===''||Array.isArray(v)&&!v.length
 const defaults:Record<string,unknown>={imageCount:0,imageMode:'inspire',imageCategory:'笔记配图',imageRatio:'3:4',referenceStrategy:'per-image'}
 const options:Record<string,unknown>={reshoot:'v1',background:'keep',pose:'keep',model:'keep',clothing:'keep',
  sameProduct:false,backgroundVariation:false,shootingVariation:true}
 return Object.entries(d).every(([key,v])=>blank(v)||v===defaults[key]||
   key==='imageOptions'&&typeof v==='object'&&v!==null&&Object.entries(v).every(([k,value])=>blank(value)||value===options[k]))
}
export type TemplateTarget={id:string;version:number}
