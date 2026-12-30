import {writingSamples} from '../copywriting/style-profile'
import {parseReferencePlan} from '../../src/shared/reference-plan'
import {parseSubject} from '../../src/shared/shot-settings'
import {parseImageOptions,imageRatio,imageInputs} from '../../src/shared/image-settings'
import {imageSourceUrl,noteUrl} from '../../src/shared/public-note'
import {groups,identities} from '../image-batches/schema'
import { AuthError } from '../auth/errors'
import {videoSeconds,videoSizes} from '../../src/shared/video-settings'
export const resources={products:'products',works:'works','inspiration-posts':'inspiration_posts',activities:'activities',topics:'topics',tasks:'tasks'} as const
export type Resource=keyof typeof resources
export interface RecordInput{name:string;kind:string;data:Record<string,unknown>}
export interface BusinessRecord extends RecordInput{targetRevisions?:{title:number;body:number;topics:number;images:number[]};generation?:{runId?:string;batchId?:string;taskId:string|null;edited:boolean};id:string;version:number;createdAt:number;updatedAt:number;deletedAt:number|null;historyExpiresAt:number|null}
const invalid=(message='资料格式或字段不正确')=>new AuthError(400,'INVALID_RECORD',message)
export function keys(input:Record<string,unknown>,allowed:string[]){if(Object.keys(input).some(key=>!allowed.includes(key)))throw invalid()}
export function string(input:unknown,max:number,required=false):string{if(typeof input!=='string'||Array.from(input).length>max||required&&!input.trim())throw invalid();return input.trim()}
export function version(input:unknown){if(typeof input!=='number'||!Number.isSafeInteger(input)||input<1)throw invalid('请提供有效的数据版本');return input}
export function safeUrl(input:unknown):string{
 const value=string(input,2048);if(!value)return ''
 try{const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||/^[\d.]+$/.test(url.hostname)||url.hostname.includes(':'))throw new Error();return url.href}catch{throw invalid('请输入有效的 HTTPS 来源链接')}
}
const fields:Record<Resource,Record<string,number|'assets'|'note-references'|'topics'|'boolean'|'url'|'urls'|'date'|'groups'|'count'|'identity'|'reference-plan'|'image-options'|'ratio'|'video-seconds'|'video-size'|'reference-strategy'|'writing-samples'|'imitation-mode'|'copy-subject'>>={
 products:{brandId:80,variants:0,category:100,price:16,sellingPoints:4000,material:1000,spec:1000,scenes:2000,assetIds:'assets'},
 works:{title:200,body:10000,topics:'topics',assetIds:'assets',taskId:100},
 'inspiration-posts':{category:100,sourceUrl:'url',author:200,description:4000,title:300,body:10000,topics:'topics',imageUrls:'urls',assetIds:'assets',favorite:'boolean'},
 activities:{sourceUrl:'url',industry:100,description:4000,startDate:'date',endDate:'date',topics:'topics',favorite:'boolean'},
 topics:{category:100,favorite:'boolean'},
 tasks:{productSku:48,copySource:5,copyCount:'count',templateReferenceIds:'note-references',titleMode:12,variantTitle:120,variantCount:2,variantDirection:20,variantKeywords:240,hotTitleId:36,hotTitle:120,copySubject:'copy-subject',noteShareText:12000,writingSamples:'writing-samples',imitationMode:'imitation-mode',referenceStrategy:'reference-strategy',noteReferenceIds:'note-references',videoDuration:'video-seconds',videoSize:'video-size',videoSourceId:100,motionDirection:200,motionAmplitude:100,imitationDegree:40,autoVision:'boolean',imageOptions:'image-options',imageRatio:'ratio',planRetry:'boolean',referencePlan:'reference-plan',referenceAnalysisId:100,imageCount:'count',batchGroups:'groups',identityFeatures:'identity',imageMode:40,imageCategory:200,imageReferenceId:100,title:200,body:10000,topics:'topics',requirements:4000,assetIds:'assets',productId:100,sourcePostId:100,productFacts:4000,referenceText:6000,style:100,purpose:100,length:20,recentPosts:6000},
}
const kinds:Record<Resource,string[]>={products:['product'],works:['note','image','copywriting','live'],'inspiration-posts':['instagram','pinterest','xiaohongshu'],activities:['activity'],topics:['topic'],tasks:['images','copywriting','full-note','live','topics']}
export function parseRecord(resource:Resource,input:Record<string,unknown>):RecordInput{
 keys(input,['name','kind','data','expectedVersion'])
 const name=string(input.name,100,true),kind=string(input.kind,40,true)
 if(!kinds[resource].includes(kind))throw invalid('不支持的资料类型')
 if(!input.data||typeof input.data!=='object'||Array.isArray(input.data))throw invalid()
 const raw=input.data as Record<string,unknown>;keys(raw,Object.keys(fields[resource]));const data:Record<string,unknown>={}
 for(const [key,value] of Object.entries(raw)){
  const rule=fields[resource][key]
  if(resource==='products'&&key==='variants'){
   if(!Array.isArray(value)||value.length>24)throw invalid('每个商品最多保存 24 个款式')
   const used=new Set<string>()
   data.variants=value.map(v=>{
    if(!v||typeof v!=='object'||Array.isArray(v))throw invalid()
    keys(v,['sku','name','spec','price','assetIds'])
    const sku=string(v.sku,48,true),price=string(v.price??'',15)
    if(used.has(sku.toLowerCase())||price&&!/^\d{1,12}(?:\.\d{1,2})?$/.test(price))throw invalid('款号需唯一，价格请保留至多两位小数')
    used.add(sku.toLowerCase())
    if(!Array.isArray(v.assetIds)||v.assetIds.length<1||v.assetIds.length>5||new Set(v.assetIds).size!==v.assetIds.length||v.assetIds.some((id:unknown)=>typeof id!=='string'||!Array.isArray(raw.assetIds)||!raw.assetIds.includes(id)))throw invalid('请为每个款式选择档案中的 1–5 张实拍图')
    return {name:string(v.name,60,true),sku,price,spec:string(v.spec??'',200),assetIds:v.assetIds}
   })
  }
  else if(key==='noteShareText'){
   if(!['images','copywriting','full-note','topics'].includes(kind)||typeof value!=='string'||Array.from(value).length>12000)throw invalid('笔记创作任务的分享原文最多12000字')
   data[key]=value
  }
  else if(resource==='products'&&key==='price'){
   const price=typeof value==='number'?String(value):string(value,16)
   if(price&&!/^\d{1,12}(?:\.\d{1,2})?$/.test(price))throw invalid('商品价格请填写非负金额，最多保留两位小数')
   if(price)data.price=price.replace(/^0+(?=\d)/,'')
  }
  else if(key==='copySource'){
   if(kind!=='copywriting'||value!=='paste'&&value!=='link')throw invalid('文案来源无效')
   data[key]=value
  }
  else if(key==='copyCount'){
   if(kind!=='copywriting'||typeof value!=='number'||![1,2,3].includes(value))throw invalid('文案生成条数只支持 1、2、3 条')
   data[key]=value
  }
  else if(rule==='copy-subject'){
   if(kind!=='copywriting')throw invalid()
   try{data[key]=parseSubject(value)}catch{throw invalid('请选择有效的商品类目')}
  }
  else if(rule==='writing-samples'){if(!['copywriting','topics'].includes(kind))throw invalid('仅文案和热门标题任务支持文风样本');data[key]=writingSamples(value)}
  else if(rule==='imitation-mode'){if(!['copywriting','topics'].includes(kind)||typeof value!=='string'||!['other','self'].includes(value))throw invalid('个人文风设置不支持');data[key]=value}
  else if(rule==='reference-strategy'){if(value!=='per-image'||!['images','full-note'].includes(kind))throw invalid('图片参考策略不支持');data[key]=value}
  else if(rule==='video-seconds'){if(typeof value!=='number'||!videoSeconds.includes(value as any))throw invalid('视频时长仅支持1/2/3秒及历史4/5/6秒');data[key]=value}
  else if(rule==='video-size'){if(typeof value!=='string'||!videoSizes.includes(value as any))throw invalid('视频尺寸不支持');data[key]=value}
  else if(rule==='image-options'||rule==='ratio'){try{data[key]=rule==='ratio'?imageRatio(value):parseImageOptions(value)}catch(error){throw invalid((error as Error).message)}}
  else if(rule==='reference-plan'){try{data[key]=parseReferencePlan(value)}catch(error){throw invalid((error as Error).message)}}
  else if(typeof rule==='number')data[key]=string(value,rule)
  else if(rule==='note-references'){if(!Array.isArray(value)||value.length>(raw.referenceStrategy==='per-image'?10:5)||new Set(value).size!==value.length)throw invalid('笔记参考图超出数量限制或重复');data[key]=value.map(v=>string(v,100,true))}
  else if(rule==='groups')data[key]=groups(value,false)
  else if(rule==='identity')data[key]=identities(value,false)
  else if(rule==='count'){if(!Number.isInteger(value)||Number(value)<(raw.referenceStrategy==='per-image'?0:1)||Number(value)>(raw.referenceStrategy==='per-image'?10:9))throw invalid('每轮图片数量不正确');data[key]=value}
  else if(rule==='boolean'){if(typeof value!=='boolean')throw invalid();data[key]=value}
  else if(rule==='url')data[key]=safeUrl(value)
  else if(rule==='urls'){if(!Array.isArray(value)||value.length>10)throw invalid('图片来源最多10项');try{data[key]=[...new Set(value.map(v=>imageSourceUrl(v)))]}catch{throw invalid('图片来源地址不受支持')}}
  else if(rule==='date'){const date=string(value,10);if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))throw invalid('日期格式不正确');data[key]=date}
  else {if(!Array.isArray(value)||value.length>(rule==='assets'?(resource==='tasks'?11:resource==='works'||resource==='inspiration-posts'?10:9):20))throw invalid('图片数量超出限制，话题最多 20 项');data[key]=[...new Set(value.map(v=>string(v,rule==='assets'?100:64,true)))]}
 }
 if(resource==='tasks'&&data.productSku&&!data.productId)throw invalid('请先选择商品')
 if(resource==='tasks'&&(data.imageOptions||data.noteReferenceIds)){try{const list=data.referenceStrategy==='per-image'?((data.noteReferenceIds as string[]|undefined)?.length?data.noteReferenceIds as string[]:['']):data.imageMode==='batch'?(data.batchGroups as {referenceId:string}[]|undefined)?.map(g=>g.referenceId)??['']:[String(data.imageReferenceId??'')];for(const primary of list)imageInputs(data,primary)}catch{throw invalid('参考图必须来自当前任务且角色不重复；原景出新不能替换人物或商品身份')}}
 if(resource==='tasks'&&data.videoSourceId&&!(data.assetIds as string[]??[]).includes(String(data.videoSourceId)))throw invalid('视频参考图必须来自当前任务')
 if(data.startDate&&data.endDate&&String(data.startDate)>String(data.endDate))throw invalid('结束日期不能早于开始日期')
 if(resource!=='inspiration-posts'&&typeof data.title==='string'&&[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(data.title)].length>20)throw invalid('笔记标题最多 20 个可见字符')
 if(resource==='inspiration-posts'){
  const source=data.sourceUrl===undefined?'':safeUrl(data.sourceUrl);if(!source){if(!(data.assetIds as string[]|undefined)?.length&&!(data.imageUrls as string[]|undefined)?.length)throw invalid('请填写帖子来源链接或上传图片');return {name,kind,data}}
  if(kind==='xiaohongshu'){try{data.sourceUrl=noteUrl(source).href}catch{throw invalid('请填写小红书公开笔记或分享短链')};return {name,kind,data}}
  const url=new URL(source),host=url.hostname.toLowerCase()
  const valid=kind==='instagram'?['instagram.com','www.instagram.com'].includes(host)&&/^\/(p|reel)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname):['pinterest.com','www.pinterest.com'].includes(host)&&/^\/pin\/\d+\/?$/.test(url.pathname)
  if(!valid)throw invalid('请填写 Instagram 帖子或 Pinterest Pin 的 HTTPS 链接')
  url.search='';url.hash='';data.sourceUrl=url.href
 }
 return {name,kind,data}
}
