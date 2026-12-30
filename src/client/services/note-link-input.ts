import {noteUrl} from '../../shared/public-note'
import {cleanNote} from '../../shared/note-text'
import {api,ApiError} from './auth'
export {useHdRetry} from '../composables/useHdRetry'
import {saveRecord,type Asset,type BusinessRecord,type RecordInput} from './business'
import {captureNoteFrame} from './note-live-frame'
import type {NoteImageVersions,PublicNoteResult} from '../../shared/public-note'

// Link to the submitted URL when available. Never render redirect parameters.
export function visibleNoteUrl(original:string,sourceUrl:string){
 const pasted=original.match(/https?:\/\/[^\s<>"“”]+/i)?.[0].replace(/[，。；！）)]+$/,'')
 if(pasted)try{return noteUrl(pasted).href}catch{}
 try{const url=noteUrl(sourceUrl);return url.origin+url.pathname}catch{return ''}
}
export interface NoteSourceImage {sourceIndex:number;url:string;versions?:NoteImageVersions;asset?:Asset;error?:string;privateAssetId?:string}
export interface ResolvedNoteLink {charged?:number;cached?:boolean;hdStatus?:string;noteShareText?:string;record:BusinessRecord;assets:NoteSourceImage[];selectedIds:string[];taskId?:string;warnings?:string[]}
export interface HdResult {record:BusinessRecord;assets:Asset[];cached:boolean;charged:number;warnings?:string[]}
// Only follow the already accepted receipt. Never replay a paid parse on transport errors.
async function followTransfer(share:string,csrf:string,signal:AbortSignal,limit:number){
 const post=<T>(body:Record<string,unknown>)=>api<T>('/notes/hd',{method:'POST',csrf,signal,body})
 const info=await post<{transfer:null|{post:string;amount:number;state:string;due:number|null}}>({progressFor:share})
 const t=info.transfer
 if(!t?.post||t.amount>limit)return
 let due=t.due
 for(let i=0;i<6&&!signal.aborted;i++){
  const delay=due?Math.max(0,Math.min(35000,due-Date.now()+900)):i?5000:0
  if(delay)await new Promise<void>((resolve,reject)=>{
   const stop=()=>{clearTimeout(timer);reject(new DOMException('任务已切换','AbortError'))}
   const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},delay)
   signal.addEventListener('abort',stop,{once:true})
  })
  if(signal.aborted)return
  const value=await post<{result?:HdResult;state:string;due:number|null;lease:number}>({followPost:t.post,expectedPoints:limit,fetchMissing:true})
  if(value.result)return value.result
  if(!['retry_files','saving','requesting'].includes(value.state)||value.state==='retry_files'&&!value.due&&!value.lease)break
  due=value.due
  if(due&&due>Date.now()+40000)break
  if(due&&due<=Date.now())due=null
 }
}
export async function getHdNote(shareText:string,csrf:string,signal:AbortSignal,expectedPoints?:number,category?:string){
 if(expectedPoints===undefined)throw Error('请先确认高清解析设置，或选择标准解析')
 const started=Date.now()
 const result=await api<HdResult>('/notes/hd',{method:'POST',csrf,signal,body:{shareText,expectedPoints,entry:category?'capture':'creation',category}}).catch(async error=>{
  if(!signal.aborted&&error instanceof ApiError&&error.code==='HD_EXPIRED_CONFIRM'){
   const {confirmAction}=await import('./decision')
   if(await confirmAction('重新请求高清服务？',error.message+' 本次请求可能产生第三方服务费用。','确认重新解析','warning')&&!signal.aborted)
    return api<HdResult>('/notes/hd',{method:'POST',csrf,signal,body:{shareText,expectedPoints,entry:category?'capture':'creation',category,confirmNewCharge:true}})
  }
  if(signal.aborted||!(error instanceof Error)||error.name==='AbortError')throw error
  if(error instanceof TypeError||error instanceof ApiError&&error.code==='HD_TRANSFER'||error.message.includes('服务响应异常')){
   const recovered=await followTransfer(shareText,csrf,signal,expectedPoints).catch(()=>undefined)
   if(recovered)return recovered
   if(signal.aborted)throw new DOMException('任务已切换','AbortError')
  }
  if(error instanceof ApiError&&(error.retryAfter||error.status<500||['HD_UNCONFIGURED','HD_TRANSFER'].includes(error.code)))throw error
  if(error instanceof TypeError||error instanceof ApiError||error.message.includes('服务响应异常')){
   const delay=Math.max(0,120-Math.floor((Date.now()-started)/1000))
   throw new ApiError(503,'HD_NETWORK','网络中断，暂时无法确认高清解析结果。请稍后手动重试，或改用标准解析。',delay)
  }
  throw error
 })
 if(result.charged)window.dispatchEvent(new Event('studio-points-changed'))
 return result
}
export interface NoteLinkDependencies {
 hd?:(shareText:string,price?:number,category?:string)=>Promise<HdResult>
 extract:(shareText:string)=>Promise<PublicNoteResult>
 save:(input:RecordInput)=>Promise<BusinessRecord>
 getRecord:(id:string)=>Promise<BusinessRecord>
 getAsset:(id:string)=>Promise<Asset>
 importImage:(record:BusinessRecord,sourceIndex:number,versions?:NoteImageVersions)=>Promise<{record:BusinessRecord;asset:Asset}>
}
export function noteLinkDependencies(csrf:string,signal:AbortSignal):NoteLinkDependencies {
 let frameTimeoutMs:number|undefined
 return {
  hd:(text,price,category)=>getHdNote(text,csrf,signal,price,category),
  async extract(shareText){
   const result=await api<PublicNoteResult&{frameTimeoutMs?:number}>('/notes/extract',{method:'POST',csrf,body:{shareText,requestImages:false},signal})
   frameTimeoutMs=result.frameTimeoutMs
   return result
  },
  save:input=>saveRecord('inspiration-posts',input,csrf),
  getRecord:id=>api('/inspiration-posts/'+encodeURIComponent(id),{signal}),
  getAsset:id=>api('/assets/'+encodeURIComponent(id),{signal}),
  async importImage(record,sourceIndex,versions){
   const body:Record<string,unknown>={sourceIndex,expectedVersion:record.version}
   if(versions&&versions.primary===record.data.imageUrls?.[sourceIndex]){
    if(versions.alternates.length)body.alternates=versions.alternates
    if(versions.liveUrl){
     try{body.liveFrame=await captureNoteFrame(versions.liveUrl,signal,frameTimeoutMs)}
     catch(error){if(signal.aborted)throw error;body.frameFallback=true}
    }
   }
   return api('/inspiration-posts/'+encodeURIComponent(record.id)+'/import-image',{method:'POST',csrf,body,signal})
  },
 }
}
export function checkNoteScope(current:()=>boolean){if(!current())throw new DOMException('来源任务已切换','AbortError')}
const errorText=(error:unknown)=>error instanceof Error?error.message:'来源图片导入失败，请重试'
export async function sourceAssetId(userId:string,recordId:string,url:string){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([userId,recordId,url])))
 return 'source-'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
export function usableNoteAsset(asset?:Asset){return !!asset&&asset.available&&asset.expiresAt>Date.now()}
const sameSource=(record:BusinessRecord,input:RecordInput)=>!record.deletedAt&&record.kind==='xiaohongshu'&&['title','author','body','topics','sourceUrl','imageUrls'].every(key=>JSON.stringify(record.data[key]??(['topics','imageUrls'].includes(key)?[]:''))===JSON.stringify(input.data[key]))
export async function resolveNoteLink(options:{textOnly?:boolean;hd?:boolean;expectedPoints?:number;category?:string;preferLive?:boolean;shareText:string;userId:string;prepare?:()=>Promise<void>;existing?:BusinessRecord;current:()=>boolean;progress?:(text:string)=>void;maxSelected?:number},deps:NoteLinkDependencies):Promise<ResolvedNoteLink>{
 const {current,progress}=options;checkNoteScope(current)
 await options.prepare?.();checkNoteScope(current);progress?.('正在解析公开笔记…')
 if(!options.textOnly&&options.hd&&deps.hd){
  progress?.('正在查询私有缓存并转存高清原图…')
  const result=await deps.hd(options.shareText,options.expectedPoints,options.category);checkNoteScope(current)
  const assets=result.assets.map((asset,sourceIndex)=>({sourceIndex,url:'',privateAssetId:asset.id,asset}))
  const selectedIds=result.assets.filter(usableNoteAsset).slice(0,options.maxSelected??5).map(a=>a.id)
  return {assets,selectedIds,record:result.record,warnings:result.warnings,charged:result.charged,cached:result.cached,
   hdStatus:result.cached?'已复用高清原图':'已获取 '+assets.length+' 张高清原图'}
 }
 const result=await deps.extract(options.shareText);checkNoteScope(current)
 if(result.contentSource!=='public-page'||!['success','partial'].includes(result.status)||!(result.title.trim()||result.body.trim()))throw new Error(options.textOnly?'未读取到笔记文字，请核对链接或直接粘贴文案':result.failureCode==='REDIRECT_REJECTED'?'笔记跳转地址未通过安全校验，请从小红书重新复制分享链接。已保留输入。':['未读取到完整公开来源，请核对链接后重试',...result.warnings].join('；'))
 const cleaned=cleanNote(result.body,result.topics)
 const input:RecordInput={name:Array.from(result.title.trim()||'小红书参考').slice(0,100).join(''),kind:'xiaohongshu',data:{title:result.title,author:result.author,body:cleaned.body,topics:cleaned.topics.slice(0,20),sourceUrl:result.sourceUrl,imageUrls:options.textOnly?[]:[...result.images],assetIds:[]}}
 progress?.('正在保存原笔记…')
 const record=options.existing&&sameSource(options.existing,input)?options.existing:await deps.save(input);checkNoteScope(current)
 if(options.textOnly)return {record,assets:[],selectedIds:[],warnings:result.warnings.filter(w=>!/图片|实况|Live/i.test(w))}
 const restored=await restoreImages(record,options.userId,[],deps,current)
 for(const item of restored.assets){
  const v=result.imageVersions?.[item.sourceIndex]
  if(v&&item.url===v.primary)item.versions={...v,liveUrl:options.preferLive?v.liveUrl:undefined}
 }
 const imported=await importImages(restored,deps,current,progress,true,options.maxSelected)
 return {...imported,warnings:[...result.warnings]}
}
async function restoreImages(record:BusinessRecord,userId:string,selectedIds:string[],deps:NoteLinkDependencies,current:()=>boolean):Promise<ResolvedNoteLink>{
 const urls=(record.data.imageUrls??[]) as string[],attached=new Set<string>(record.data.assetIds??[]),assets:NoteSourceImage[]=[]
 for(const [sourceIndex,url] of urls.entries()){
  checkNoteScope(current);const id=await sourceAssetId(userId,record.id,url);checkNoteScope(current)
  const item:NoteSourceImage={sourceIndex,url};assets.push(item)
  if(!attached.has(id)){item.error='来源图片尚未导入，可重试';continue}
  try{item.asset=await deps.getAsset(id);checkNoteScope(current);if(!usableNoteAsset(item.asset))item.error='私有图片已过期或不可用，请更换来源或直接上传参考图'}
  catch(error){checkNoteScope(current);item.error=errorText(error)}
 }
 // Published templates are copied to owned assets. They intentionally have no
 // external image URLs and their IDs are not public-import URL hashes.
 if(!urls.length)for(const [sourceIndex,id] of [...attached].entries()){
  checkNoteScope(current);const item:NoteSourceImage={sourceIndex,url:'',privateAssetId:id};assets.push(item)
  try{item.asset=await deps.getAsset(id);checkNoteScope(current);if(!usableNoteAsset(item.asset))item.error='私有图片已过期或不可用，请重新上传'}
  catch(error){checkNoteScope(current);item.error=errorText(error)}
 }
 const valid=new Set(assets.filter(item=>usableNoteAsset(item.asset)).map(item=>item.asset!.id))
 return {record,assets,selectedIds:selectedIds.filter(id=>valid.has(id)).slice(0,10)}
}
export async function restoreNoteLink(id:string,userId:string,selectedIds:string[],deps:NoteLinkDependencies,current:()=>boolean,textOnly=false):Promise<ResolvedNoteLink>{
 checkNoteScope(current);const record=await deps.getRecord(id);checkNoteScope(current)
 if(record.deletedAt||record.kind!=='xiaohongshu')throw new Error('来源资料已删除或不可用')
 if(textOnly)return {record,assets:[],selectedIds:[]}
 return restoreImages(record,userId,selectedIds,deps,current)
}
async function importImages(input:ResolvedNoteLink,deps:NoteLinkDependencies,current:()=>boolean,progress?: (text:string)=>void,selectDefault=false,maxSelected=5){
 let record=input.record;const assets=input.assets.map(item=>({...item}))
 for(const item of assets){
  checkNoteScope(current);if(usableNoteAsset(item.asset))continue
  // Expired private copies cannot be re-imported by this endpoint.
  if(item.asset||item.privateAssetId)continue
  progress?.((item.versions?.liveUrl?'正在选取实况帧 ':'正在转存参考图 ')+(item.sourceIndex+1)+'/'+assets.length+'…')
  try{const result=await deps.importImage(record,item.sourceIndex,item.versions);checkNoteScope(current);record=result.record;item.asset=result.asset;delete item.versions;item.error=usableNoteAsset(result.asset)?undefined:'私有图片已过期或不可用'}
  catch(error){checkNoteScope(current);item.error=errorText(error)}
 }
 checkNoteScope(current)
 return {...input,record,assets,selectedIds:selectDefault?assets.filter(item=>usableNoteAsset(item.asset)).slice(0,Math.max(0,Math.min(10,maxSelected))).map(item=>item.asset!.id):[...input.selectedIds]}
}
export const retryNoteImages=(input:ResolvedNoteLink,deps:NoteLinkDependencies,current:()=>boolean,progress?:(text:string)=>void)=>importImages(input,deps,current,progress)
