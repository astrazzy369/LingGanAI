import {waitMs} from '../providers/runtime'
import {imageDimensions} from '../providers/image-dimensions'
import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {readBytes} from '../http/body'
import {inspectMp4} from '../videos/mp4'
import {validateLivePhotoPair} from '../../media/pair-format'
import {validateMotionCover,validateMotionVideo} from '../../media/motion-format'
export function mediaProcessorEndpoint(env:Env){
 const endpoint=env.MEDIA_PROCESSOR_URL??'http://media.internal'
 if(!env.MEDIA_PROCESSOR||!env.MEDIA_PROCESSOR_TOKEN)throw new AuthError(503,'MEDIA_PROCESSOR_UNAVAILABLE','请检查本机媒体服务')
 return endpoint
}
// Check the configured local/HK processor before authorizing a new paid Live
// job. Other bindings (per-invocation containers) have no public health route.
export async function requireLiveProcessor(env:Env){
 const endpoint=mediaProcessorEndpoint(env)
 if(!env.MEDIA_HEALTH_PROBE&&!(env as Env&{HK_METRICS?:unknown}).HK_METRICS&&(env.MEDIA_PROCESSOR||env.APP_ENV!=='local'))return
 let stage='request'
 try{
  // workerd rejects redirect: error at construction. Never follow a health redirect.
  const req=new Request(endpoint+'/health',{redirect:'manual',signal:AbortSignal.timeout(3000)})
  stage='fetch'
  const response=env.MEDIA_PROCESSOR?await env.MEDIA_PROCESSOR.fetch(req):await fetch(req)
  stage='http_'+response.status
  if(!response.ok){await response.body?.cancel();throw Error('MEDIA_HTTP_ERROR')}
  stage='json'
  const status=await response.json() as {ok:boolean;version:number}
  stage='health_contract'
  if(status?.ok!==true||status.version!==1)throw Error('MEDIA_NOT_READY')
 }catch(error){
  console.warn('Live media preflight failed',stage,error instanceof Error?error.name:'unknown')
  throw new AuthError(503,'MEDIA_PROCESSOR_UNAVAILABLE','Live 图合成服务暂时不可用，本次未提交视频生成，请稍后重试')
 }
}
export interface MediaOptions {cameraModel?:string;timeoutMs?:number;cut?:import('../../src/shared/live-cut').LiveCut;invocationId?:string;seconds?:number;targetSize?:string;coverMs?:number;sourceImage?:{bytes:Uint8Array;mime:string};normalized?:boolean}
export async function releaseMedia(env:Env,invocationId:string){
 if(!env.MEDIA_PROCESSOR||env.APP_ENV==='local'||!env.MEDIA_PROCESSOR_TOKEN)return
 try{const response=await env.MEDIA_PROCESSOR.fetch(new Request('http://media.internal/release',{method:'POST',headers:{'X-Media-Invocation':invocationId,Authorization:'Bearer '+env.MEDIA_PROCESSOR_TOKEN},signal:AbortSignal.timeout(10000)}));await response.body?.cancel()}catch{/* Container inactivity is the backstop when the binding is unavailable. */}
}
export async function remuxLiveSource(env:Env,input:Uint8Array,id:string,timeoutMs:number){
 const invocation=crypto.randomUUID(),signal=AbortSignal.timeout(timeoutMs)
 try{
  const request=new Request(mediaProcessorEndpoint(env)+'/process/live-remux',{method:'POST',redirect:'manual',signal,
   headers:{'X-Process-Timeout-Ms':String(timeoutMs),'Content-Type':'video/mp4','X-Pair-ID':id,'X-Media-Invocation':invocation,
    Authorization:'Bearer '+env.MEDIA_PROCESSOR_TOKEN},body:input as BodyInit})
  const response=env.MEDIA_PROCESSOR?await env.MEDIA_PROCESSOR.fetch(request):await fetch(request)
  if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='video/mp4'){
   await response.body?.cancel()
   throw new AuthError(502,response.status===422?'INVALID_VIDEO_OUTPUT':'MEDIA_PROCESSING_FAILED','原片重新封装未完成')
  }
  return await readBytes(response,32*1024*1024,signal)
 }finally{await releaseMedia(env,invocation)}
}

export async function preparePortraitReference(env:Env,bytes:Uint8Array,contentType:string){
 const endpoint=mediaProcessorEndpoint(env),invocation=crypto.randomUUID()
 const source=imageDimensions(bytes,contentType)
 // Multiples of 18 give exact 3:4 and 9:16 rasters, both with even margins.
 const width=Math.max(18,Math.min(2160,Math.round((source?Math.min(source.width,source.height*3/4):1080)/18)*18))
 const timeoutMs=await waitMs(env,'preview'),signal=AbortSignal.timeout(timeoutMs)
 try{
  const headers=new Headers({'X-Process-Timeout-Ms':String(timeoutMs),'Content-Type':contentType,Accept:'image/jpeg','X-Reference-Width':String(width),'X-Media-Invocation':invocation})
  if(env.MEDIA_PROCESSOR_TOKEN)headers.set('Authorization','Bearer '+env.MEDIA_PROCESSOR_TOKEN)
  const request=new Request(endpoint+'/process/live-reference',{method:'POST',headers,body:bytes as BodyInit,redirect:'manual',signal})
  const response=env.MEDIA_PROCESSOR?await env.MEDIA_PROCESSOR.fetch(request):await fetch(request)
  if(!response.ok||response.headers.get('Content-Type')!=='image/jpeg'){
   await response.body?.cancel()
   throw Error('INVALID_REFERENCE_RESPONSE')
  }
  const prepared=await readBytes(response,8*1024*1024,signal)
  const size=imageDimensions(prepared,'image/jpeg')
  if(size?.width!==width||size.height!==width*16/9)throw Error('INVALID_REFERENCE_SIZE')
  return {bytes:prepared,contentType:'image/jpeg'}
 }catch{
  throw new AuthError(502,'VIDEO_FRAMING_FAILED','3:4 参考图准备失败，未发送视频生成请求')
 }finally{await releaseMedia(env,invocation)}
}
export async function processMedia(env:Env,input:Uint8Array,pairId:string,target:'ios'|'android'='ios',options:MediaOptions={}){
 const endpoint=mediaProcessorEndpoint(env)
 const invocation=options.invocationId??crypto.randomUUID()
 const timeoutMs=options.timeoutMs??await waitMs(env,'compose')
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs)
 try{
  const expectedType=target==='android'?'application/vnd.linggan.motion-pair':'application/vnd.linggan.live-pair'
  const headers:Record<string,string>={'X-Process-Timeout-Ms':String(timeoutMs),'Content-Type':'video/mp4','X-Pair-ID':pairId,'X-Media-Invocation':invocation,Accept:expectedType}
  if(env.MEDIA_PROCESSOR_TOKEN)headers.Authorization='Bearer '+env.MEDIA_PROCESSOR_TOKEN
  if(options.cut)headers['X-Live-Cut']=[options.cut.startMs,options.cut.endMs,Math.round(options.cut.speed*100)].join(',')
  if(options.cameraModel)headers['X-Camera-Model']=options.cameraModel
  if(options.targetSize)headers['X-Video-Size']=options.targetSize
  if(options.seconds!==undefined)headers['X-Video-Seconds']=String(options.seconds)
  if(options.coverMs!==undefined)headers['X-Cover-Ms']=String(options.coverMs)
  if(options.normalized)headers['X-Normalized-Video']='1'
  let body=input
  if(options.sourceImage){
   headers['X-Cover-Mime']=options.sourceImage.mime
   headers['X-Video-Length']=String(input.length)
   body=new Uint8Array(input.length+options.sourceImage.bytes.length);body.set(input);body.set(options.sourceImage.bytes,input.length)
  }
  const request=new Request(endpoint+(target==='android'?'/process/android':'/process'),{method:'POST',headers,body:body as BodyInit,signal:controller.signal,redirect:'manual'})
  let response:Response
  try{response=env.MEDIA_PROCESSOR?await env.MEDIA_PROCESSOR.fetch(request):await fetch(request)}
  catch(e){
   if(!options.cut)throw e
   throw new AuthError(503,controller.signal.aborted?'CLIP_TIMEOUT':'CLIP_OFFLINE','合成服务连接中断，原片已保留，请稍后重新确认合成，无需重新生成视频')
  }
  if(options.cut&&!response.ok){
   await response.body?.cancel().catch(()=>{})
   if([429,502,503,504].includes(response.status))throw new AuthError(503,'CLIP_SERVICE_BUSY','合成服务暂时繁忙，原片已保留，请稍后重新确认合成，无需重新生成视频')
   throw new AuthError(502,'CLIP_HTTP_'+response.status,'合成服务未完成处理，原片已保留，请联系管理员核对')
  }
  if(options.cut&&response.ok&&response.headers.get('X-Live-Cut')!==headers['X-Live-Cut'])throw new AuthError(503,'MEDIA_UPDATE_REQUIRED','共享媒体服务需要更新，原片已保留')
  if(!response.ok||response.headers.get('Content-Type')?.split(';')[0]!==expectedType)throw new AuthError(502,'MEDIA_PROCESSING_FAILED','媒体处理未完成，可查询原封装任务')
  const bytes=await readBytes(response,19*1024*1024,controller.signal);if(bytes.length<4)throw new Error('INVALID_MEDIA_PACKAGE')
  const length=new DataView(bytes.buffer,bytes.byteOffset).getUint32(0);if(length>4096||length<2||4+length>bytes.length)throw new Error('INVALID_MEDIA_PACKAGE')
  const meta=JSON.parse(new TextDecoder().decode(bytes.subarray(4,4+length))),videoLength=target==='android'?meta.mp4Length:meta.movLength
  if(meta.version!==1||meta.pairId!==pairId||!Number.isInteger(meta.coverLength)||!Number.isInteger(videoLength)||meta.coverLength<4||meta.coverLength>2*1024*1024||videoLength<64||videoLength>16*1024*1024||4+length+meta.coverLength+videoLength!==bytes.length)throw new Error('INVALID_MEDIA_PACKAGE')
  const cover=bytes.subarray(4+length,4+length+meta.coverLength),mov=bytes.subarray(4+length+meta.coverLength),video=inspectMp4(mov,target==='ios')
  if(video.codec!=='avc1'||Math.abs(video.fps-24)>0.1||!Number.isFinite(meta.stillTime)||meta.stillTime<0||meta.stillTime>=video.duration)throw new Error('INVALID_MEDIA_PACKAGE')
  if(target==='ios')validateLivePhotoPair(cover,mov,pairId,meta.stillTime);else{validateMotionCover(cover);validateMotionVideo(mov)}
  return {cover,videoBytes:mov,video,stillTime:meta.stillTime}
 }finally{clearTimeout(timer);if(!options.invocationId)await releaseMedia(env,invocation)}
}
