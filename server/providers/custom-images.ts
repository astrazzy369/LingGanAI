import {AuthError} from '../auth/errors'
import {readBytes} from '../http/body'
import type {Endpoint} from './endpoint'
import type {ModelOptions} from '../../shared/custom-api'
import {imageCandidates} from './image-result'
import {containsAnySecret} from './secrets'

const pending=()=>new AuthError(504,'IMAGE_RECOVERY_PENDING','正在等待原图片任务完成，未重新提交')
const failed=()=>new AuthError(502,'IMAGE_PROVIDER_FAILED','接口报告原图片任务失败，未重新提交')
const field=(obj:any,path?:string)=>path?.split('.').reduce((v,k)=>v&&Object.hasOwn(v,k)?v[k]:undefined,obj)
function encode(bytes:Uint8Array){
 let text=''
 for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192))
 return btoa(text)
}
export function customPayload(o:ModelOptions,model:string,prompt:string,size:string,images:{bytes:Uint8Array;contentType:string}[]){
 const multipart=o.protocol==='async-image'&&o.imageEncoding==='multipart'
 const content=images.map(item=>multipart?new Blob([item.bytes as BlobPart],{type:item.contentType}):
   (o.protocol==='chat-image'||o.imageEncoding!=='base64'?'data:'+item.contentType+';base64,':'')+encode(item.bytes))
 if(o.protocol==='chat-image')return {model,stream:false,messages:[{role:'user',content:[{type:'text',text:prompt+'\n输出图片尺寸 '+size},...content.map(url=>({type:'image_url',image_url:{url}}))]}]}
 const names=o.fields??{}
 const data:Record<string,unknown>={[names.model||'model']:model,[names.prompt||'prompt']:prompt,[names.size||'size']:size}
 if(content.length===1&&!names.images)data[names.image||'image']=content[0]
 else if(content.length)data[names.images||'images']=content
 if(!multipart)return data
 const form=new FormData()
 for(const [key,value] of Object.entries(data))for(const part of Array.isArray(value)?value:[value])form.append(key,part)
 return form
}
export async function readImageBytes(res:Response,signal:AbortSignal){
 return {data:[{b64_json:encode(await readBytes(res,12*1024*1024,signal))}]}
}
export async function resolveImage(ep:Endpoint,o:ModelOptions,initial:any,signal:AbortSignal,secrets:readonly string[],save?:(task:string,o:ModelOptions)=>Promise<void>,resume?:string){
 let task=resume,data=initial
 const start=Date.now(),max=(o.timeoutSeconds??600)*1000
 while(true){
  if(data){
   if(containsAnySecret(data,secrets))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','图片响应包含敏感数据')
   const state=String(field(data,o.statusField)??data.status??data.data?.status??'').toLowerCase()
   if((o.failureValues??['failed','cancelled','canceled','error','rejected']).some(s=>s.toLowerCase()===state))throw failed()
   const value=field(data,o.resultField)??data.result_url??data.result_urls??data.data?.result_url
   const items=Array.isArray(value)?value:[value]
   const output=value?{...data,data:items.map(item=>typeof item==='string'&&/^(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)/.test(item)?{b64_json:item}:item)}:data
   const done=(o.successValues??['succeeded','completed','success','done','finished']).some(s=>s.toLowerCase()===state)
   if((!state||done)&&imageCandidates(output).length)return output
   if(!task){
    const id=String(field(data,o.idField)??data.task_id??data.id??data.data?.task_id??data.data?.id??'')
    if(!/^[a-zA-Z0-9_-][a-zA-Z0-9:._-]{0,199}$/.test(id))throw new AuthError(502,'INVALID_PROVIDER_RESPONSE','图片接口未返回可识别的结果或任务编号')
    task=id
    await save?.(task,o)
   }
   if(done&&o.downloadPath){
    const r=await ep.request(o.downloadPath.replace('{id}',task),{method:'GET',signal})
    if(!r.ok)throw pending()
    return readImageBytes(r,signal)
   }
   if(Date.now()-start>max||signal.aborted)throw pending()
   await new Promise<void>((resolve,reject)=>{
    const stop=()=>{clearTimeout(timer);reject(pending())}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},(o.pollSeconds??3)*1000)
    signal.addEventListener('abort',stop,{once:true})
   })
  }
  if(!task||signal.aborted)throw pending()
  try{
   const res=await ep.request((o.statusPath??'/images/{id}').replace('{id}',task),{method:'GET',signal})
   if(!res.ok)throw pending()
   if(res.headers.get('content-type')?.startsWith('image/'))return readImageBytes(res,signal)
   data=JSON.parse(new TextDecoder().decode(await readBytes(res,12*1024*1024,signal)))
   if(!data)throw pending()
  }catch{throw pending()}
 }
}
