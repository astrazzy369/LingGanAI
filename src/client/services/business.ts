import {accountRequest} from './account-request'
import {api,ApiError} from './auth'
export type Resource='products'|'works'|'inspiration-posts'|'activities'|'topics'|'tasks'
export interface RecordInput{name:string;kind:string;data:Record<string,any>}
export interface BusinessRecord extends RecordInput{targetRevisions?:{imageList?:number;title:number;body:number;topics:number;images:number[]};generation?:{runId?:string;batchId?:string;taskId:string|null;edited:boolean};id:string;version:number;createdAt:number;updatedAt:number;deletedAt:number|null;historyExpiresAt:number|null}
export interface PageResult<T>{items:T[];nextOffset:number|null}
export interface Asset{id:string;filename:string;assetType:string;contentType:string;size:number;status:string;version:number;expiresAt:number;available:boolean}
export const listRecords=(resource:Resource,options:{q?:string;trash?:boolean;offset?:number;limit?:number;kind?:string;fileStatus?:string}={},signal?:AbortSignal)=>api<PageResult<BusinessRecord>>('/'+resource+'?'+new URLSearchParams({kind:options.kind??'',fileStatus:options.fileStatus??'',q:options.q??'',trash:options.trash?'1':'0',offset:String(options.offset??0),limit:String(options.limit??20)}),{signal})
export const getRecord=(resource:Resource,id:string)=>api<BusinessRecord>('/'+resource+'/'+encodeURIComponent(id))
export const saveRecord=(resource:Resource,input:RecordInput,csrf:string,current?:BusinessRecord)=>api<BusinessRecord>('/'+resource+(current?'/'+current.id:''),{method:current?'PATCH':'POST',csrf,body:{...input,...(current?{expectedVersion:current.version}:{})}})
export const recordAction=(resource:Resource,current:BusinessRecord,action:'trash'|'restore'|'copy',csrf:string)=>api<BusinessRecord>('/'+resource+'/'+current.id+(action==='trash'?'':'/'+action),{method:action==='trash'?'DELETE':'POST',csrf,body:{expectedVersion:current.version}})
export const imageUrl=(id:string)=>'/api/v1/assets/'+encodeURIComponent(id)+'/download?inline=1'
export async function uploadImage(file:File,assetType:string,csrf:string):Promise<Asset>{
 const scope=accountRequest()
 if(!['image/jpeg','image/png','image/webp','image/gif','image/avif'].includes(file.type)||file.size>8*1024*1024)throw new Error('请选择 8MB 以内的 JPEG / PNG / WebP / GIF / AVIF 图片')
 let bitmap:ImageBitmap;try{bitmap=await createImageBitmap(file)}catch{throw new Error('无法解码图片，请选择完整且格式正确的图片')}try{if(bitmap.width>16000||bitmap.height>16000||bitmap.width*bitmap.height>40000000)throw new Error('图片分辨率过大，请缩小后上传')}finally{bitmap.close()}
 scope?.check()
 const intent=await api<{id:string;uploadToken:string}>('/assets/upload-intents',{method:'POST',csrf,body:{filename:file.name,assetType,contentType:file.type,size:file.size}})
 const put=()=>{
  scope?.check()
  return fetch('/api/v1/assets/'+intent.id+'/upload',{method:'PUT',credentials:'same-origin',headers:{...scope?.headers,'Content-Type':file.type,'X-CSRF-Token':csrf,'X-Upload-Token':intent.uploadToken},body:file})
 }
 let response:Response
 const first=await put().catch(()=>null)
 if(!first||first.status>=500&&first.headers.get('X-Storage-Guard')!=='blocked'){
  void first?.body?.cancel().catch(()=>{})
  response=await put()
 }else response=first
 const result=await response.json();scope?.check(result.error?.code);if(!response.ok&&response.status!==409)throw new ApiError(response.status,result.error?.code??'UPLOAD_FAILED',result.error?.message??'上传失败，请重新选择图片')
 return api<Asset>('/assets/'+intent.id+'/complete',{method:'POST',body:{},csrf})
}
export function exportText(record:RecordInput){const text=[record.data.title??record.name,record.data.body??'',...(record.data.topics??[]).map((t:string)=>'#'+t)].filter(Boolean).join('\n\n');const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=record.name.replace(/[\\/:*?"<>|]/g,'_')+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
