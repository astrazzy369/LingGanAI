import type {Endpoint} from './endpoint'
import type {ModelOptions} from '../../shared/custom-api'
import {customPayload,resolveImage,readImageBytes} from './custom-images'
import {officialImageOptions} from './openai-image'
import {vendorBases,type Vendor} from '../../shared/model-billing'
import {readChat,IncompleteStream,type Delivery} from './text-stream'
import {modelRequestMs} from './timeouts'
import {outputTokens} from '../../shared/output-tokens'
import {AuthError} from '../auth/errors'
import {readBytes} from '../http/body'
import {containsAnySecret} from './secrets'
import {normalizeImageResult} from './image-result'
export class ProviderError extends AuthError{outputTruncated=false;providerRequestId:string|null=null;usage:ReturnType<typeof providerUsage>|undefined;constructor(status:number,code:string,message:string,readonly uncertain=false,retryAfter?:number){super(status,code,message,retryAfter)}}
export function modelId(input:unknown):string{if(typeof input!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N}._:/@+\-]{0,199}$/u.test(input))throw new AuthError(400,'INVALID_MODEL','模型ID格式不正确');return input}
export function providerUsage(usage:any){const token=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;return {inputTokens:token(usage?.prompt_tokens??usage?.input_tokens),outputTokens:token(usage?.completion_tokens??usage?.output_tokens),totalTokens:token(usage?.total_tokens)}}
export interface ModelInfo{id:string;name:string;videoProtocol?:'openai-video'}
export class OpenAIClient{
 endpoint:()=>Promise<Endpoint|undefined>=async()=>undefined
 saveTask?:(task:string,options:ModelOptions)=>Promise<void>
 streamFor?:(model:string)=>Promise<boolean>
 onPartial?:(content:string,stopped:boolean)=>Promise<void>
 onStopped?:(content:string)=>Promise<void>
 onDelivery?:(trace:Delivery)=>Promise<void>
 protected async receiveChat(response:Response,signal:AbortSignal,requestId:string|null){
  const trace:Delivery={mode:'waiting',first:null,last:null,end:null,issue:null,requestId}
  const progress=async()=>{try{await this.onDelivery?.(trace)}catch{/* Observability must never cause a second charge. */}}
  let usage:ReturnType<typeof providerUsage>|undefined
  try{
   const data=await readChat(response,signal,trace,progress,u=>{usage=providerUsage(u)},this.onStopped,this.onPartial)
   if(containsAnySecret(data,this.secrets))throw new ProviderError(502,'UNSAFE_PROVIDER_RESPONSE','供应商响应含敏感信息，已阻止保存')
   return data
  }catch(e){
   trace.issue=signal.aborted?'等待模型响应超时':e instanceof IncompleteStream||e instanceof SyntaxError?'响应不完整或格式异常':e instanceof AuthError?'响应校验未通过':'响应传输中断'
   const err=e instanceof ProviderError?e:new ProviderError(502,signal.aborted?'PROVIDER_TIMEOUT':'PROVIDER_NETWORK_ERROR','文字响应未完整接收，请先核对调用记录，系统不会自动重试',true)
   err.providerRequestId=requestId;err.usage=usage
   throw err
  }finally{trace.end=Date.now();await progress()}
 }
 receiveImage?:(res:Response,signal:AbortSignal,id:string|null)=>Promise<any>
 onImages?:(result:unknown,asyncResult?:boolean)=>Promise<void>
 recordUsage?:(usage:any,requestId:string|null)=>Promise<void>
 constructor(protected readonly key:string,protected readonly fetcher:typeof fetch=globalThis.fetch.bind(globalThis),protected readonly secrets:readonly string[]=[],protected readonly beforeSend?:(outputTokens:number)=>Promise<void>,readonly requestMs=modelRequestMs,readonly imageFetchMs=modelRequestMs,readonly gateway:Vendor='openai'){this.secrets=[key,...secrets]}
 async request(path:'/models'|'/chat/completions'|'/images/generations'|'/images/edits',body?:unknown,options:{multipart?:boolean;timeout?:number;maximum?:number}={}){
  if(containsAnySecret({path,body},this.secrets))throw new ProviderError(400,'SECRET_IN_INPUT','请求资料包含API Key，已阻止发送')
  if(this.gateway!=='openai')throw new ProviderError(400,'INVALID_PROVIDER','未支持的服务商')
  const ep=await this.endpoint(),spec=ep?.options
  const builtin=!ep||ep.config.baseUrl===vendorBases.openai&&(!spec||['images','chat'].includes(spec.protocol))&&!spec?.submitPath
  const relative=spec?.submitPath??(spec?.protocol==='chat-image'?'/chat/completions':spec?.protocol==='async-image'?'/images/generations':path)
  if(path!=='/models'&&this.beforeSend)await this.beforeSend(path==='/chat/completions'?Number((body as {max_tokens?:number})?.max_tokens??outputTokens.chat):0)
  const controller=new AbortController(),write=body!==undefined,limit=options.maximum??524288
  let timer:ReturnType<typeof setTimeout>|undefined,receivedRequestId:string|null=null
  const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new ProviderError(504,'PROVIDER_TIMEOUT',write?'供应商状态未知，请先在供应商核对记录，系统不会自动重试':'连接超时，请稍后重试',write))},options.timeout??this.requestMs)})
  try{return await Promise.race([timeout,(async()=>{
   if(builtin&&path==='/chat/completions'){
    const {max_tokens,...chat}=body as any
    body={...chat,max_completion_tokens:max_tokens}
   }
   if(builtin&&path.startsWith('/images/')){
    if(body instanceof FormData){
     body.delete('response_format')
     const options=officialImageOptions(String(body.get('model')),String(body.get('size')))
     for(const [key,value] of Object.entries(options))body.set(key,value)
    }else{
     const params=body as Record<string,string>
     delete params.response_format
     Object.assign(params,officialImageOptions(params.model,params.size))
    }
   }
   const init:RequestInit={method:write?'POST':'GET',redirect:'manual',signal:controller.signal,headers:{Authorization:'Bearer '+this.key,...(write&&!options.multipart?{'Content-Type':'application/json'}:{})},body:write?(options.multipart?body as FormData:JSON.stringify(body)):undefined}
   const response=await (ep?ep.request(relative,init):this.fetcher(vendorBases.openai+path,init))
   const requestId=response.headers.get('x-request-id')??''
   const providerRequestId=/^[A-Za-z0-9._:-]{1,120}$/.test(requestId)&&!containsAnySecret(requestId,this.secrets)?requestId:null;receivedRequestId=providerRequestId
   const receive=path==='/images/edits'||path==='/images/generations'?this.receiveImage:undefined
   if(!response.ok){if(receive)await receive(response,controller.signal,providerRequestId).catch(()=>{});else await response.body?.cancel();const retry=Number(response.headers.get('Retry-After'));if(response.status===401||response.status===403)throw new ProviderError(502,'PROVIDER_AUTH_FAILED','供应商拒绝此Key或当前模型权限');if(response.status===429)throw new ProviderError(429,'PROVIDER_RATE_LIMITED','供应商请求频率或额度受限，请检查账户',false,Number.isInteger(retry)&&retry>0?Math.min(retry,3600):60);if(response.status===404||response.status===405)throw new ProviderError(422,'UNSUPPORTED_CAPABILITY','当前Key或模型未开放此接口');throw new ProviderError(502,'PROVIDER_UNAVAILABLE',write?'供应商未返回明确结果，请核对供应商记录后再决定是否重试':'供应商连接失败，请检查服务状态',write&&response.status>=500)}
   if(path==='/chat/completions'){
    const data=await this.receiveChat(response,controller.signal,providerRequestId)
    await this.recordUsage?.(data.usage,providerRequestId).catch(()=>{})
    return {data,providerRequestId}
   }
   let data:any
   if(path.startsWith('/images/')&&response.headers.get('content-type')?.startsWith('image/'))data=await readImageBytes(response,controller.signal)
   else if(receive)data=await receive(response,controller.signal,providerRequestId)
   else{
   const bytes=await readBytes(response,limit,controller.signal),text=new TextDecoder().decode(bytes)
   if(containsAnySecret(text,this.secrets))throw new ProviderError(502,'UNSAFE_PROVIDER_RESPONSE','供应商响应含敏感信息，已阻止保存')
   try{data=JSON.parse(text)}catch{throw new ProviderError(502,'INVALID_PROVIDER_RESPONSE','供应商返回了无法解析的响应')}
   }
   if(containsAnySecret(data,this.secrets))throw new ProviderError(502,'UNSAFE_PROVIDER_RESPONSE','供应商响应含敏感信息，已阻止保存')
   if(path==='/images/edits'||path==='/images/generations'){
    if(spec?.protocol==='async-image'&&ep)data=await resolveImage(ep,spec,data,controller.signal,this.secrets,this.saveTask)
    await this.onImages?.(data)
    await this.recordUsage?.(data.usage,providerRequestId).catch(()=>{})
   }
   return {data,providerRequestId}
  })()])}catch(error){if(error instanceof ProviderError){error.providerRequestId=receivedRequestId;throw error}if(error instanceof AuthError){const wrapped=new ProviderError(error.status,error.code,error.message,false,error.retryAfter);wrapped.providerRequestId=receivedRequestId;throw wrapped}const wrapped=new ProviderError(502,'PROVIDER_NETWORK_ERROR',write?'供应商状态未知，请先在供应商核对记录，系统不会自动重试':'暂时无法连接供应商',write);wrapped.providerRequestId=receivedRequestId;throw wrapped}finally{clearTimeout(timer)}
 }
 async models(){
  const {data}=await this.request('/models',undefined,{maximum:4*1024*1024})
  if(!Array.isArray(data.data)||data.has_more===true)throw new ProviderError(502,'INVALID_PROVIDER_RESPONSE','供应商未返回完整的模型清单')
  const entries=new Map<string,ModelInfo>()
  for(const item of data.data){
   let id:string
   try{id=modelId(typeof item==='string'?item:item?.id)}catch{throw new ProviderError(502,'INVALID_PROVIDER_RESPONSE','模型清单包含无效ID')}
   const name=typeof item.name==='string'&&item.name.trim()&&item.name.length<=200?item.name.trim():id
   const video=Array.isArray(item.supported_endpoint_types)&&item.supported_endpoint_types.includes('openai-video')
   if(!entries.has(id))entries.set(id,{id,name,...(video?{videoProtocol:'openai-video' as const}:{})})
  }
  return [...entries.values()]
 }
 async chat(model:string,messages:{role:string;content:unknown}[],maximumTokens:number=outputTokens.chat,timeout=this.requestMs){
  const spec=(await this.endpoint())?.options
  const images=messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(c=>c?.type==='image_url'):[]).length
  if(spec&&images&&(!spec.purposes.includes('vision')||images>spec.maxImages))throw new ProviderError(400,'UNSUPPORTED_CAPABILITY','当前文字模型不支持该数量的图片输入')
  const stream=await this.streamFor?.(model)??false
  const result=await this.request('/chat/completions',{model,messages,stream,...(stream?{stream_options:{include_usage:true}}:{}),max_tokens:maximumTokens},{timeout})
  const first=result.data?.choices?.[0]
  if(!first||first.finish_reason!=='stop'||first.message?.tool_calls||first.message?.function_call||first.message?.refusal||typeof first.message?.content!=='string'){
   const error=new ProviderError(502,'INVALID_MODEL_OUTPUT','文本模型未返回完整可用的正文');error.outputTruncated=['length','max_tokens'].includes(String(first?.finish_reason).toLowerCase());error.providerRequestId=result.providerRequestId;error.usage=providerUsage(result.data.usage);throw error
  }
  return {content:first.message.content as string,providerRequestId:result.providerRequestId,usage:providerUsage(result.data.usage)}
 }
 async vision(model:string,messages:{role:string;content:string}[],source:{bytes:Uint8Array;contentType:string},second?:{bytes:Uint8Array;contentType:string}){
  const images=(second?[source,second]:[source]).map(item=>{
   if(containsAnySecret({model,messages,source:new TextDecoder().decode(item.bytes)},this.secrets))throw new ProviderError(400,'SECRET_IN_INPUT','参考图片或提示词包含API Key，已阻止发送')
   let binary='';for(let offset=0;offset<item.bytes.length;offset+=8192)binary+=String.fromCharCode(...item.bytes.subarray(offset,offset+8192))
   return {type:'image_url',image_url:{url:'data:'+item.contentType+';base64,'+btoa(binary)}}
  })
  const multimodal=messages.map(m=>({...m,content:m.content as unknown}))
  multimodal.push({role:'user',content:[{type:'text',text:second?'依次为指定商品参考图与生成结果。按既定结构对照。':'分析此参考图片，严格遵循既定结构。'},...images]})
  return this.chat(model,multimodal,outputTokens.vision)
 }
 async image(model:string,prompt:string,source?:{bytes:Uint8Array;contentType:string}|{bytes:Uint8Array;contentType:string}[],size='1024x1024',beforeDownload?:()=>Promise<void>){
  const sources=source?(Array.isArray(source)?source:[source]):[]
  if(containsAnySecret({model,prompt,sources:sources.map(item=>new TextDecoder().decode(item.bytes))},this.secrets))throw new ProviderError(400,'SECRET_IN_INPUT','参考图片或提示词包含API Key，已阻止发送')
  let response:Awaited<ReturnType<OpenAIClient['request']>>
  const ep=await this.endpoint(),spec=ep?.options
  if(spec&&(sources.length>spec.maxImages||!spec.purposes.includes(sources.length?'image_edit':'image_generation')))throw new ProviderError(400,'UNSUPPORTED_CAPABILITY','图片用途或参考图数量超出模型范围')
  if(spec&&['async-image','chat-image'].includes(spec.protocol)){
   const payload=customPayload(spec,model,prompt,size,sources)
   response=await this.request(sources.length?'/images/edits':'/images/generations',payload,{multipart:payload instanceof FormData,maximum:12*1024*1024})
  }else if(sources.length){const form=new FormData();form.set('model',model);form.set('prompt',prompt);form.set('n','1');form.set('size',size);form.set('response_format','b64_json');for(const source of sources)form.append(sources.length>1?'image[]':'image',new Blob([source.bytes as BlobPart],{type:source.contentType}),'reference.'+(source.contentType==='image/jpeg'?'jpg':source.contentType.split('/')[1]));response=await this.request('/images/edits',form,{multipart:true,maximum:12*1024*1024})}
  else response=await this.request('/images/generations',{model,prompt,n:1,size,response_format:'b64_json'},{maximum:12*1024*1024})
  try{return {...response,data:await normalizeImageResult(response.data,this.fetcher,beforeDownload,this.imageFetchMs,ep?.media)}}catch{const error=new ProviderError(502,'IMAGE_DOWNLOAD_FAILED','图片已生成但下载失败，请核对供应商记录，系统不会自动重新生成');error.providerRequestId=response.providerRequestId;error.usage=providerUsage(response.data.usage);throw error}
 }

}
