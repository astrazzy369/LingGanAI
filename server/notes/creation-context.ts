import {productSummary,type Variant,type Brand} from '../../shared/content-plans'
import {AuthError} from '../auth/errors'
import {BusinessRepository} from '../business/repository'
import type {Env} from '../../src/worker/env'
import {cleanNote} from '../../src/shared/note-text'
import {imageInputs} from '../../src/shared/image-settings'

/** Source text remains separate from the legacy 6000-character user summary. */
export async function creationContext(env:Env,userId:string,data:Record<string,unknown>,purpose:'general'|'copywriting'|'full-note'='general'){
 const records=new BusinessRepository(env.DB,userId)
 const photo=(data.imageOptions as Record<string,unknown>|undefined)?.productAssetId
 const ownProduct=Boolean(data.productId||purpose!=='copywriting'&&photo)
 let sourceNote='',productFacts=String(data.productFacts??'')
 if(data.sourcePostId){
  const source=await records.get('inspiration-posts',String(data.sourcePostId))
  if(source.deletedAt)throw new AuthError(409,'SOURCE_UNAVAILABLE','原笔记已移入回收站，请恢复或更换来源')
  sourceNote=JSON.stringify({title:source.data.title??source.name,...cleanNote(String(source.data.body??''),(source.data.topics??[]) as string[])})
  const refs=data.noteReferenceIds??[]
  if(!Array.isArray(refs)||refs.length>(data.referenceStrategy==='per-image'?10:5)||new Set(refs).size!==refs.length||refs.some(id=>!(data.assetIds as unknown[]|undefined)?.includes(id)||!(source.data.assetIds as unknown[]|undefined)?.includes(id)))throw new AuthError(400,'INVALID_NOTE_REFERENCES','所选笔记参考图必须来自当前任务关联的同一原笔记')
  if(!ownProduct)productFacts=''
 }
 const writing=purpose==='copywriting'
 // A draft may contain an outdated product snapshot, including after switching to a photo.
 if(writing&&(ownProduct||photo))productFacts=''
 const full=purpose==='full-note'
 let writingFacts:string|undefined
 if(data.productId&&(data.productSku||!productFacts||full&&data.referenceStrategy==='per-image')){
  const product=await records.get('products',String(data.productId))
  if(product.deletedAt)throw new AuthError(409,'PRODUCT_UNAVAILABLE','商品已移入回收站，请恢复或重新选择')
  const fields={category:'类目',material:'材质',spec:'规格',sellingPoints:'卖点',scenes:'适用场景'}
  const facts=(labels:boolean)=>[
   labels?'商品名称：'+product.name:product.name,
   labels&&product.data.price?'商品价格：'+product.data.price+' 元':'',
   ...Object.entries(fields).map(([key,label])=>{
    const value=product.data[key]
    return labels&&value?label+'：'+value:value
   })
  ].filter(Boolean).join('\n')
  productFacts=facts(writing)
  if(full&&(data.referenceStrategy==='per-image'||product.data.price))writingFacts=facts(true)
  if(data.productSku||product.data.brandId){
   const variant=(product.data.variants as Variant[]|undefined)?.find(v=>v.sku===data.productSku)
   if(data.productSku&&(!variant||photo&&!variant.assetIds.includes(String(photo))))throw new AuthError(409,'SKU_CHANGED','商品款式已调整，请重新选择')
   const brand=product.data.brandId?await env.DB.prepare('SELECT name,details FROM product_brands WHERE id=? AND user_id=?').bind(product.data.brandId,userId).first<{name:string;details:string}>():null
   productFacts=productSummary(product.name,product.data,variant,brand?{...brand,details:JSON.parse(brand.details)} as Brand:undefined)
   if(full)writingFacts=productFacts
  }
 }
 const standard=(data.imageOptions as {productChoice?:{mode:string}}|undefined)?.productChoice?.mode==='standard'
 return {...(writingFacts?{writingFacts}:{}),sourceNote,productMode:ownProduct?'own-product':standard&&!writing?'standard-product':'source-product',productFacts}
}

export function selectedPrimary(data:Record<string,unknown>){
 if(data.sourcePostId&&(!(data.noteReferenceIds as string[]|undefined)?.length&&(data.noteReferenceIds!==undefined||!data.imageReferenceId)))throw new AuthError(400,'IMAGE_REQUIRED','请明确勾选至少一张原笔记参考图后再生成图片')
 const refs=imageInputs(data)
 return refs[0]?.id??''
}
