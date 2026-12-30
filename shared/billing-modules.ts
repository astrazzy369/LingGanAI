import type {Tariff,Vendor} from './model-billing'

export const moduleNames={
 observe:'图片生成 · 原图识别',plan:'图片生成 · 图片规划',image:'图片生成 · 生图与编辑',
 fullObserve:'整篇生成 · 原图识别',fullPlan:'整篇生成 · 图片规划',fullImage:'整篇生成 · 生图与编辑',fullCopy:'整篇生成 · 文案',
 copy:'文案生成',titles:'热门标题 · 标题裂变',topics:'话题推荐',live:'Live 图生成',
 locate:'商品定位',check:'商品一致性检查',optimizer:'提示词优化',
 canvasText:'AI 创作画布 · 文字',canvasVision:'AI 创作画布 · 识图',canvasImage:'AI 创作画布 · 图片',canvasVideo:'AI 创作画布 · 视频'
}
export type BillingModule=keyof typeof moduleNames
export type ModuleRates=Partial<Record<BillingModule,Partial<Record<Vendor,number>>>>
export type ModelRate=Partial<Record<'default'|BillingModule,number>>
export type ModelRates=Partial<Record<Vendor,Record<string,ModelRate>>>
export const moduleKeys=Object.keys(moduleNames) as BillingModule[]
export const modulesByPurpose:Record<string,BillingModule[]>={
 text:['copy','observe','plan','fullObserve','fullPlan','fullCopy','titles','topics','optimizer','canvasText'],
 vision:['observe','fullObserve','locate','check','canvasVision'],
 image_edit:['image','fullImage','canvasImage'],image_generation:['image','fullImage','canvasImage'],
 video:['live','canvasVideo']
}
// Derive this from the server-owned operation, never from a user-supplied price or module.
export function billingModule(feature:string,capability:string,full=false):BillingModule{
 if(feature==='commerce')return capability==='video'?'canvasVideo':capability==='text'?'canvasText':capability==='vision'?'canvasVision':'canvasImage'
 if(capability==='video')return 'live'
 if(capability==='image_edit'||capability==='image_generation')return full?'fullImage':'image'
 if(feature==='product-locate')return 'locate'
 if(feature==='product-check')return 'check'
 if(feature==='image-observe-plan'||capability==='vision')return full?'fullObserve':'observe'
 if(feature.startsWith('image-')&&feature.endsWith('-plan'))return full?'fullPlan':'plan'
 if(feature==='optimizer'||feature==='live-h3-rewrite')return 'optimizer'
 if(feature==='title-variants')return 'titles'
 if(feature==='topics')return 'topics'
 return full?'fullCopy':'copy'
}
// Keep in sync with multipleSql. An override replaces the rate, never multiplies it.
export function effectiveRate(t:Tariff,v:Vendor,key?:BillingModule,model?:string){
 const rates=model?t.modelRates?.[v]?.[model]:undefined
 return (key&&rates?.[key])??rates?.default??(key&&t.modules?.[key]?.[v])??t[v]??10000
}
export function forModule<T extends Tariff>(t:T,key?:BillingModule,model?:string):T{
 return {...t,openai:effectiveRate(t,'openai',key,model)}
}
export function describeModelRates(rates:ModelRates|undefined,v:Vendor){
 return Object.entries(rates?.[v]??{}).map(([id,r])=>{
  const parts=moduleKeys.filter(k=>r[k]!=null).map(k=>moduleNames[k]+' ×'+Number(r[k])/10000)
  if(r.default!=null)parts.unshift('默认 ×'+r.default/10000)
  return id+'（'+parts.join('，')+'）'
 })
}
