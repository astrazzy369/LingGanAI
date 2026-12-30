import {copyDirection} from '../../src/shared/copy-directions'
import {inspirationChoice} from '../../src/shared/natural-reshoot'
import {sourceTopics} from '../copywriting/topics'
import {effectiveShots} from '../../src/shared/shot-settings'
import {imageRatio,parseImageOptions,imageInputs} from '../../src/shared/image-settings'
import {normalizeVariables} from '../prompts/engine'
import {AuthError} from '../auth/errors'
import {modelId} from '../providers/openai'
const fail=()=>new AuthError(400,'INVALID_BATCH','多图数量、分组或商品特征不正确')
export interface Group{direction?:string;name:string;quantity:number;referenceId:string;requirements:string}
export interface Pin{modelId:string;mappingVersion:number;credentialVersion?:number}
export function text(value:unknown,max:number,required=false){if(typeof value!=='string'||Array.from(value).length>max||required&&!value.trim())throw fail();return value.trim()}
export function identities(value:unknown,required=true){if(!Array.isArray(value)||value.length<(required?3:0)||value.length>6)throw fail();const list=value.map(v=>text(v,100,true));if(new Set(list).size!==list.length)throw fail();return list}
export function groups(value:unknown,complete=true,minimum=3):Group[]{
 if(!Array.isArray(value)||value.length<(complete?1:0)||value.length>3)throw fail()
 const result=value.map(g=>{if(!g||typeof g!=='object'||Array.isArray(g)||Object.keys(g).some(k=>!['name','quantity','referenceId','requirements'].includes(k))||!Number.isInteger(g.quantity)||g.quantity<1||g.quantity>9)throw fail();return {name:text(g.name,100,complete),quantity:g.quantity,referenceId:text(g.referenceId??'',100),requirements:text(g.requirements??'',4000)}})
 const count=result.reduce((n,g)=>n+g.quantity,0);if(complete&&(count<minimum||count>9))throw fail();return result
}
export function pins(value:unknown):Record<string,Pin>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail()
 return Object.fromEntries(Object.entries(value).sort().map(([purpose,p]:[string,any])=>{if(!['text','vision','image_generation','image_edit'].includes(purpose)||!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['modelId','mappingVersion','credentialVersion'].includes(k))||!Number.isSafeInteger(p.mappingVersion)||p.mappingVersion<1||Object.hasOwn(p,'credentialVersion')&&(!Number.isSafeInteger(p.credentialVersion)||p.credentialVersion<1))throw fail();return [purpose,{modelId:modelId(p.modelId),mappingVersion:p.mappingVersion,...(p.credentialVersion===undefined?{}:{credentialVersion:p.credentialVersion})}]}))
}
export function batchInput(data:Record<string,unknown>,fullNote=false){
 const mode=data.imageMode;if(!['free','inspire','scene-renew','fission','batch'].includes(String(mode)))throw fail()
 const ordered=data.referenceStrategy==='per-image',orderedReferences=ordered?data.noteReferenceIds as string[]:undefined
 if(ordered&&(!Array.isArray(orderedReferences)||orderedReferences.length<1||orderedReferences.length>10||new Set(orderedReferences).size!==orderedReferences.length||!Number.isInteger(data.imageCount)||data.imageCount!==orderedReferences.length))throw fail()
 const sourceIds=Array.isArray(data.assetIds)?data.assetIds:[],hasDirectReference=Boolean(data.imageReferenceId&&sourceIds.includes(data.imageReferenceId))
 const category=text(data.imageCategory??(data.sourcePostId?'笔记配图':''),200,true),requirements=text(data.requirements??'',4000,!data.sourcePostId&&!hasDirectReference),productFacts=text(data.productFacts??'',4000),identityFeatures=identities(data.identityFeatures??[],!data.sourcePostId&&(mode==='fission'||mode==='batch'))
 const simple=['free','inspire','scene-renew'].includes(String(mode)),quantity=data.imageCount??(mode==='free'?1:undefined)
 const list=ordered?[{name:fullNote?'整篇配图':'创作组',quantity:orderedReferences!.length,referenceId:text(orderedReferences![0],100,true),requirements:''}]:simple?([{name:'创作组',quantity:Number(quantity),referenceId:text(data.imageReferenceId??'',100,mode!=='free'),requirements:''}]):mode==='fission'?groups([{name:'裂变组',quantity:data.imageCount,referenceId:text(data.imageReferenceId,100,true),requirements:''}]):groups(data.batchGroups,true,fullNote?1:3)
 if(!ordered&&simple&&(!Number.isInteger(quantity)||Number(quantity)<1||Number(quantity)>9))throw fail()
 for(const g of list){if(g.referenceId&&!sourceIds.includes(g.referenceId))throw fail();text([requirements,g.requirements].filter(Boolean).join('\n'),4000,!data.sourcePostId&&!g.referenceId)}
 let ratio,options;try{ratio=imageRatio(data.imageRatio);options=parseImageOptions(data.imageOptions);for(const primary of orderedReferences??list.map(g=>g.referenceId))imageInputs(data,primary)}catch{throw fail()}
 if(options.shotSettings&&options.productChoice)options.shotSettings=effectiveShots(options.shotSettings,options.productChoice,orderedReferences??[],options.productAssetId)
 return {independent:false,callBudget:undefined as number|undefined,sourceNote:String(data.sourceNote??''),productMode:String(data.productMode??'source-product'),mode:String(mode),category,requirements,productFacts,identityFeatures,groups:list,imageRatio:ratio,imageOptions:options,planRetry:data.planRetry===true,autoVision:!ordered&&mode==='fission'&&data.autoVision===true,...(ordered?{referenceStrategy:'per-image' as const,orderedReferences:[...orderedReferences!]}:{})}
}

// Normalize only new submissions. Never rewrite persisted drafts or queue snapshots.
export function fullPhotoData(data:Record<string,unknown>):Record<string,unknown>{
 if(data.referenceStrategy!=='per-image')return data
 const options=parseImageOptions(data.imageOptions)
 const own=!!(data.productId||options.productAssetId)
 const productChoice=options.productChoice??(own||!data.productFacts?inspirationChoice(own):undefined)
 return {...data,imageMode:'inspire',imageOptions:{...options,reshoot:'v1',productChoice}}
}
export function fullNoteInput(data:Record<string,unknown>,writingContext?:Record<string,unknown>){
 data=fullPhotoData(data)
 const writing=writingContext??data
 const referenceId=text(data.imageReferenceId??(data.noteReferenceIds as string[]|undefined)?.[0]??'',100)
 const snapshot=batchInput({...data,imageMode:data.referenceStrategy==='per-image'?'inspire':'batch',batchGroups:[{name:'整篇配图',quantity:data.imageCount,referenceId,requirements:''}]},true)
 const copywriting=normalizeVariables('copywriting',{
  sourceNote:writing.sourceNote??'',productMode:writing.productMode??'source-product',productFacts:writing.productFacts??'',
  requirements:data.requirements??'',referenceText:data.referenceText??'',style:copyDirection(data.style).name,
  purpose:data.purpose??'介绍',length:'auto',recentPosts:data.recentPosts??'',imitationDegree:data.imitationDegree??'moderate'
 })
 const fixedTopics=sourceTopics(copywriting.sourceNote,copywriting.referenceText)
 // Retain full-note category overrides and the batch's own billing and persistence.
 return {...snapshot,mode:'batch',sharedGeneration:true,copywriting,fixedTopics}
}

// One immutable group per output. Preserve the original reference ordering for
// work assembly and for position-dependent category and reshoot rules.
export function separateShots(snapshot:ReturnType<typeof batchInput>,full:boolean){
 if(!snapshot.groups.some(g=>g.referenceId))return
 const views=['正面整体','斜侧面轮廓','近景局部','自然使用状态','平视中景','轻俯拍','侧向展示','退后一步的环境构图','靠近主体观察细节']
 snapshot.groups=snapshot.groups.flatMap(group=>Array.from({length:group.quantity},(_,i)=>{
  const referenceId=snapshot.orderedReferences?.[i]??group.referenceId
  const direction=referenceId&&!snapshot.orderedReferences&&group.quantity>1?
   '当前独立拍摄方向为'+views[i]+'，仅在允许的维度内变化，保留商品与用户锁定项。':undefined
  return {...group,referenceId,quantity:1,name:group.name+' · 第 '+(i+1)+' 张',direction}
 }))
 snapshot.independent=true
 snapshot.callBudget=Number(full)+snapshot.groups.length*(2+Number(snapshot.planRetry))
}
