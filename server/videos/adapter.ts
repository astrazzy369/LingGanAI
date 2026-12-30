import type {Env} from '../../src/worker/env'
import {validateVideo,type ModelOptions} from '../../shared/custom-api'
import {AuthError} from '../auth/errors'
import {readBytes} from '../http/body'
import {requireModelNetwork} from '../providers/budget'
import {endpointFor} from '../providers/endpoint'
import {containsAnySecret,loadProviderSecrets} from '../providers/secrets'
import {videoContainsSecret} from './client'
import {cnyMicros} from './receipt'

export type VideoRequest={prompt:string;images?:string[];videos?:string[];audios?:string[];seconds:number;resolution:number;ratio:string;size?:string;operation?:string;firstLast?:boolean}
export type VideoResponse={id:string;state:'completed'|'pending'|'failed';url?:string;bytes?:Uint8Array;progress?:number;usage?:{amount:number;currency:'CNY'}}
const limit=32*1024*1024
const invalid=()=>new AuthError(502,'INVALID_VIDEO_OUTPUT','接口返回的视频内容或任务编号无效')
const unsafe=()=>new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','接口返回了敏感信息')
const validId=(id:string)=>/^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,199}$/.test(id)
function path(template:string,id:string){
 if(!validId(id)||!template.includes('{id}'))throw invalid()
 return template.replaceAll('{id}',id)
}
function field(value:unknown,key:string):any{
 for(const k of key.split('.')){
  if(!value||typeof value!=='object'||!Object.hasOwn(value,k))return
  value=(value as Record<string,unknown>)[k]
 }
 return value
}
function decodeBase64(data:string){
 const raw=atob(data),bytes=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
 return bytes
}
function encode(value:string,format:ModelOptions['imageEncoding']){
 const match=/^data:([a-z\d.+-]+\/[a-z\d.+-]+);base64,/i.exec(value)
 if(!match)throw new AuthError(400,'VIDEO_INPUT_INVALID','参考素材需要使用已上传的有效文件')
 const data=value.slice(match[0].length)
 if(format==='multipart')return new Blob([decodeBase64(data)],{type:match[1]})
 return format==='base64'?data:value
}
export function prepareVideoRequest(model:string,o:ModelOptions,x:VideoRequest){
 const images=x.images??[],videos=x.videos??[],audios=x.audios??[],official=o.protocol==='video-openai'
 const issue=validateVideo(o,{images:images.length,seconds:x.seconds,quality:String(x.resolution),ratio:x.ratio,firstLast:x.firstLast,videoReference:!!videos.length,audioReference:!!audios.length})
 if(issue||(!official&&o.protocol!=='video-json')||official&&(images.length>1||videos.length||audios.length))
  throw new AuthError(400,'VIDEO_INPUT_INVALID',issue||'当前视频协议不支持这些参考素材')
 const format=official?'multipart':o.imageEncoding,form=format==='multipart'?new FormData():undefined
 const json:Record<string,unknown>=Object.create(null)
 const add=(name:string,value:string|number|Blob|(string|Blob)[])=>{
  const key=o.fields?.[name]||(official&&name==='image'?'input_reference':name)
  if(form)for(const item of Array.isArray(value)?value:[value]){
   if(item instanceof Blob)form.append(key,item,'reference.'+item.type.split('/')[1])
   else form.append(key,String(item))
  }
  else json[key]=value
 }
 add('model',model);add('prompt',x.prompt);add('seconds',x.seconds)
 if(x.size)add('size',x.size)
 if(!official){add('resolution',x.resolution+'p');add('ratio',x.ratio)}
 if(x.firstLast)add('firstLast',1)
 if(images.length===1)add('image',encode(images[0],format))
 else if(images.length)add('images',images.map(s=>encode(s,format)))
 if(videos.length)add('videos',videos.map(s=>encode(s,format)))
 if(audios.length)add('audios',audios.map(s=>encode(s,format)))
 const headers=new Headers()
 if(!form)headers.set('Content-Type','application/json')
 if(x.operation&&validId(x.operation))headers.set('Idempotency-Key',x.operation)
 return {method:'POST',headers,body:form??JSON.stringify(json)}
}

async function checked(res:Response,create=false){
 if(res.ok)return
 await res.body?.cancel().catch(()=>{})
 if(create&&[400,401,402,403,404,405,413,415,422,429].includes(res.status))throw new AuthError(400,'VIDEO_REQUEST_REJECTED','请检查接口授权与视频参数')
 throw new AuthError(502,create?'VIDEO_SUBMISSION_UNCONFIRMED':'VIDEO_CONTENT_UNAVAILABLE','视频请求状态待核实，请查询原任务')
}
async function response(res:Response,o:ModelOptions,secrets:string[],signal:AbortSignal,existing?:string):Promise<VideoResponse>{
 await checked(res,!existing)
 const binary=/^(video\/|application\/octet-stream)/i.test(res.headers.get('content-type')??'')
 const raw=await readBytes(res,binary?limit:Math.ceil(limit*4/3)+65536,signal)
 if(signal.aborted)throw invalid()
 if(binary){
  if(videoContainsSecret(raw,secrets))throw unsafe()
  return {id:existing??'sync-'+crypto.randomUUID(),state:'completed',bytes:raw}
 }
 let data:unknown
 try{data=JSON.parse(new TextDecoder().decode(raw))}catch{throw invalid()}
 const state=String(field(data,o.statusField??'status')??field(data,'state')??'').toLowerCase()
 const has=(values:string[])=>values.some(v=>v.toLowerCase()===state)
 const rawId=field(data,o.idField??'id')??field(data,'task_id')??field(data,'data.id')
 const result=field(data,o.resultField??'url')??field(data,'video_url')??field(data,'data.url')??field(data,'data.0.url')??field(data,'output.url')??field(data,'b64_json')
 const failure=has(o.failureValues??['failed','error','canceled','cancelled','rejected'])
 const completed=has(o.successValues??['completed','succeeded','success','done'])
 const id=existing??(rawId==null&&(result||failure)?'sync-'+crypto.randomUUID():String(rawId??''))
 if(!validId(id)||existing&&rawId!=null&&String(rawId)!==existing)throw invalid()
 const amount=cnyMicros(field(data,'usage')),usage=amount==null?undefined:{currency:'CNY' as const,amount:amount/1e6}
 const progress=Math.max(0,Math.min(99,Math.floor(Number(field(data,'progress'))||0)))
 if(containsAnySecret({id,state},secrets))throw unsafe()
 if(failure)return {id,state:'failed',usage}
 if(rawId!=null&&!completed&&has(['pending','queued','submitted','running','in_progress','processing','waiting']))return {id,state:'pending',progress,usage}
 if(typeof result==='string'&&result){
  if(/^(?:https?:\/\/|\.?\/(?!\/))/i.test(result)){
   if(result.length>8192||containsAnySecret(result,secrets))throw unsafe()
   return {id,state:'completed',url:result,usage}
  }
  let bytes:Uint8Array
  try{bytes=decodeBase64(result.replace(/^data:video\/[\w.+-]+;base64,/i,''))}catch{throw invalid()}
  if(bytes.length>limit||videoContainsSecret(bytes,secrets))throw invalid()
  return {id,state:'completed',bytes,usage}
 }
 return {id,state:completed?'completed':'pending',progress,usage}
}
export async function submit(env:Env,user:string,version:number,model:string,o:ModelOptions,x:VideoRequest,signal=AbortSignal.timeout((o.timeoutSeconds??300)*1000),beforeSend?:()=>Promise<void>){
 requireModelNetwork(env)
 const api=await endpointFor(env,user,version,model)
 const secrets=await loadProviderSecrets(env,user)
 if(containsAnySecret([x.prompt,model],secrets))throw unsafe()
 const req=prepareVideoRequest(model,o,x)
 await beforeSend?.()
 return response(await api.request(o.submitPath||'/videos',{...req,signal}),o,secrets,signal)
}
export async function status(env:Env,user:string,version:number,model:string,o:ModelOptions,id:string,signal=AbortSignal.timeout(60000)){
 requireModelNetwork(env)
 const api=await endpointFor(env,user,version,model)
 return response(await api.request(path(o.statusPath||'/videos/{id}',id),{signal}),o,await loadProviderSecrets(env,user),signal,id)
}
export async function download(env:Env,user:string,version:number,model:string,o:ModelOptions,video:{id:string;url?:string},signal=AbortSignal.timeout(120000)){
 requireModelNetwork(env)
 const api=await endpointFor(env,user,version,model)
 const res=video.url?await api.media(video.url,{signal}):await api.request(path(o.downloadPath||'/videos/{id}/content',video.id),{signal})
 await checked(res)
 const bytes=await readBytes(res,limit,signal)
 if(signal.aborted||bytes.length<64)throw invalid()
 if(videoContainsSecret(bytes,await loadProviderSecrets(env,user)))throw unsafe()
 return bytes
}
