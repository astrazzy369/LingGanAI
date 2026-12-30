import {hasCopyBrief,usesPastedCopy} from '../../shared/copy-directions'
import type {RecordInput} from './business'
import {inspirationChoice,reshootList,reshootIssue} from '../../shared/natural-reshoot'
import {matchSubject,shotsError,type ShotSettings} from '../../shared/shot-settings'
import {choiceError,initialChoice,canonicalSubject,type ProductChoice} from '../../shared/product-creation'
import {parseImageOptions} from '../../shared/image-settings'

export interface LinkedProductSelection{sku?:string;category?:string;id?:string;facts?:string;assetId?:string}
// Draft inputs are JSON records; cloning through JSON also unwraps Vue proxies.
const copy=(input:RecordInput):RecordInput=>JSON.parse(JSON.stringify(input))
function references(input:RecordInput){const d=input.data,own=String(d.imageOptions?.productAssetId??'');return d.sourcePostId?[...(d.noteReferenceIds??[])]:[...(d.assetIds??[])].filter(id=>id!==own)}
function assign(input:RecordInput,ids:string[]){
 const ordered=['images','full-note'].includes(input.kind),limit=ordered?10:5
 if(ids.length>limit||new Set(ids).size!==ids.length)throw Error(`本次最多选择${limit}张不重复参考图`)
 const own=String(input.data.imageOptions?.productAssetId??'')
 if(own&&ids.includes(own))throw Error('商品实拍图与原笔记参考图需要分别选择')
 if(!ordered&&ids.length+(own?1:0)>5)throw Error('本次参考图和商品图合计最多5张，请先减少勾选图片')
 const oldIds=input.data.assetIds??[],nextIds=[...ids,...(own?[own]:[])]
 if(oldIds.some((id:string)=>!nextIds.includes(id)))delete input.data.referenceAnalysisId
 if(Array.isArray(input.data.referencePlan))input.data.referencePlan=input.data.referencePlan.filter((item:any)=>nextIds.includes(item.assetId))
 input.data.assetIds=nextIds
 input.data.imageReferenceId=ids[0]??''
 if(input.data.sourcePostId||ordered)input.data.noteReferenceIds=[...ids]
 if(ordered){
  const options=input.data.imageOptions
  if(options?.shotSettings&&!input.data.sourcePostId){
   options.shotSettings.shots=options.shotSettings.shots.filter((s:{id:string})=>ids.includes(s.id)||s.id===own)
  }
  const choice=options?.productChoice
  if(choice?.standardId&&!ids.includes(choice.standardId))choice.standardId=''
  input.data.referenceStrategy='per-image';input.data.imageCount=ids.length
  // The former task-wide analysis/role plan described another input contract.
  // Per-original redraw only shares the explicitly linked product photo.
  delete input.data.referenceAnalysisId;input.data.referencePlan=[]
  input.data.imageOptions={...parseImageOptions(input.data.imageOptions),modelAssetId:'',clothingAssetId:'',detailAssetIds:[]}
 }
 return input
}
export function withSourceNote(input:RecordInput,sourcePostId:string,ids:string[]){
 const next=copy(input),own=String(next.data.imageOptions?.productAssetId??'')
 delete next.data.templateReferenceIds
 next.data.sourcePostId=sourcePostId
 if(input.data.sourcePostId!==sourcePostId){
  delete next.data.referenceAnalysisId;next.data.referencePlan=[]
  const shots=next.data.imageOptions?.shotSettings as ShotSettings|undefined
  if(shots)shots.shots=shots.shots.filter(s=>s.id===own||ids.includes(s.id))
 }
 next.data.imageOptions={...parseImageOptions(),...(next.data.imageOptions?.reshoot?{reshoot:next.data.imageOptions.reshoot}:{}),productAssetId:own,productChoice:next.data.imageOptions?.productChoice,shotSettings:next.data.imageOptions?.shotSettings}
 if(!next.data.imageCategory||next.data.imageCategory==='商品摄影')next.data.imageCategory='笔记配图'
 if(next.kind==='images'&&(!next.data.imageMode||next.data.imageMode==='free'))next.data.imageMode='inspire'
 return assign(next,ids)
}
export function withNoteReferences(input:RecordInput,ids:string[]){return assign(copy(input),ids)}
export function withDirectReferences(input:RecordInput,ids:string[]){
 const next=copy(input)
 delete next.data.sourcePostId
 delete next.data.noteShareText
 next.data.noteReferenceIds=[...ids]
 return assign(next,ids)
}
export function withLinkedProduct(input:RecordInput,selection?:LinkedProductSelection){
 const next=copy(input),ids=references(next)
 if(selection?.id&&selection.sku)next.data.productSku=selection.sku
 else delete next.data.productSku
 if(input.kind==='topics'){
  if(selection?.id)next.data.productId=selection.id
  else delete next.data.productId
  delete next.data.productFacts
  return next
 }
 if(selection?.id)next.data.productId=selection.id;else delete next.data.productId
 // Linked copywriting drafts store the ID. Generation reads the latest profile, which can exceed the draft text limit.
 next.data.productFacts=input.kind==='copywriting'&&selection?.id?'':selection?.facts??''
 next.data.imageOptions={...parseImageOptions(next.data.imageOptions),productAssetId:input.kind==='copywriting'?'':selection?.assetId??''}
 const options=next.data.imageOptions
 if(options.shotSettings&&input.data.imageOptions?.productAssetId!==selection?.assetId){
  options.shotSettings.shots=options.shotSettings.shots.filter((s:{id:string})=>s.id!==input.data.imageOptions?.productAssetId)
 }
 const subject=matchSubject(selection?.category??'')??matchSubject(selection?.facts??'')
 if(input.kind==='copywriting'){
  if(subject)next.data.copySubject=subject
  else delete next.data.copySubject
 }else if(['images','full-note'].includes(input.kind)&&subject&&(!options.productChoice||options.productChoice.category==='通用商品'&&!options.productChoice.item)){
  options.productChoice={...(input.kind==='full-note'||input.kind==='images'&&options.reshoot==='v1'&&next.data.imageMode==='inspire'?currentChoice(next):initialChoice(true)),mode:'own',standardId:'',...subject}
 }
 if(next.data.imageOptions.productChoice)Object.assign(next.data.imageOptions.productChoice,{mode:selection?'own':'each',standardId:''})
 return assign(next,ids)
}
export function currentChoice(input:RecordInput):ProductChoice{
 const d=input.data
 const c=d.imageOptions?.productChoice
 // Do not change stored drafts or completed batches when viewing a legacy task.
 if(c&&input.kind==='images'&&c.mode==='standard')return {...c,...canonicalSubject(c.category,c.item),mode:'each',standardId:''}
 if(c)return {...c,...canonicalSubject(c.category,c.item)}
 const own=Boolean(d.productId||d.imageOptions?.productAssetId)
 return input.kind==='full-note'||input.kind==='images'&&d.imageMode==='inspire'&&d.imageOptions?.reshoot==='v1'?inspirationChoice(own):initialChoice(own)
}
export function withChoice(input:RecordInput,choice:ProductChoice,settings?:ShotSettings){
 const next=choice.mode!=='own'&&(input.data.productId||input.data.imageOptions?.productAssetId||input.data.productFacts)?withLinkedProduct(input):copy(input)
 next.data.imageOptions={...parseImageOptions(next.data.imageOptions),productChoice:choice,...(settings?{shotSettings:settings}:{})}
 return assign(next,references(next))
}
export function noteInputError(input:RecordInput){
 const d=input.data
 if(d.imageOptions?.productChoice&&['images','full-note'].includes(input.kind)){
  const choice=currentChoice(input)
  const problem=choiceError(choice,d.noteReferenceIds??[],d.imageOptions.productAssetId,d.imageMode==='scene-renew')
  if(problem)return problem
  const shotProblem=shotsError(d.imageOptions.shotSettings,choice,d.noteReferenceIds??[],d.imageOptions.productAssetId,d.imageMode==='scene-renew')
  if(shotProblem)return shotProblem
  const blocked=reshootIssue(reshootList(d,choice))
  if(blocked)return blocked
 }
 if(input.kind==='copywriting'&&d.imitationMode==='self'){
  if(!Array.isArray(d.writingSamples)||!d.writingSamples.length||d.writingSamples.length>3||d.writingSamples.some((x:unknown)=>typeof x!=='string'||!x.trim()))return '请先添加1–3篇自己的文风样本'
  if(d.writingSamples.some((x:string)=>Array.from(x).length>6000)||d.writingSamples.reduce((n:number,x:string)=>n+Array.from(x).length,0)>12000)return '文风样本每篇最多6000字，总计12000字'
  return ''
 }
 if(input.kind==='copywriting'){
  const source=usesPastedCopy(d)?d.referenceText?.trim():d.sourcePostId
  return source||d.productId||!d.imageOptions?.productAssetId&&d.productFacts?.trim()||hasCopyBrief(d.requirements)?'':'请解析笔记链接、直接粘贴文案或关联产品档案'
 }
 if(input.kind!=='images'&&!d.sourcePostId)return '请先粘贴链接并解析原笔记'
 if(['images','full-note'].includes(input.kind)&&!((d.sourcePostId||d.referenceStrategy==='per-image')?d.noteReferenceIds?.length:d.assetIds?.length))return d.sourcePostId?'请至少勾选一张成功导入的原笔记图片':'请先上传或选择参考图'
 return ''
}

// A single in-memory handoff. Do not place private share text in URLs or browser history.
export interface HomeSource {
  userId:string
  epoch:number
  path:string
  text:string
  hd:boolean
  price?:number
  direct:boolean
}
let pendingSource:HomeSource|undefined
export function sendHomeSource(input:HomeSource){
  pendingSource=input
  return ()=>{ if(pendingSource===input)pendingSource=undefined }
}
export function takeHomeSource(userId:string,epoch:number,path:string){
  const source=pendingSource
  pendingSource=undefined
  if(source?.userId===userId&&source.epoch===epoch&&source.path===path)return source
}
