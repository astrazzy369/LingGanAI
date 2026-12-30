import {waitMs} from '../providers/runtime'
import type {Env} from '../../src/worker/env'
import type {WashSettings} from '../../src/shared/photo-wash'
import {mediaProcessorEndpoint,releaseMedia} from '../media/client'
import {readBytes} from '../http/body'
import {AuthError} from '../auth/errors'
import {imageSignature} from '../assets/service'
export async function processWash(env:Env,input:Uint8Array,settings:WashSettings,time:string){
 const endpoint=mediaProcessorEndpoint(env),invocation=crypto.randomUUID(),header=new TextEncoder().encode(JSON.stringify({settings,time})),body=new Uint8Array(4+header.length+input.length)
 new DataView(body.buffer).setUint32(0,header.length);body.set(header,4);body.set(input,4+header.length)
 const timeoutMs=await waitMs(env,'wash'),signal=AbortSignal.timeout(timeoutMs)
 try{
  const request=new Request(endpoint+'/process/image-wash',{method:'POST',headers:{'X-Process-Timeout-Ms':String(timeoutMs),Authorization:'Bearer '+env.MEDIA_PROCESSOR_TOKEN,'X-Media-Invocation':invocation,'Content-Type':'application/octet-stream'},body:body as BodyInit,signal,redirect:'manual'})
  const response=await(env.MEDIA_PROCESSOR?env.MEDIA_PROCESSOR.fetch(request):fetch(request))
  if(response.status===503)throw new AuthError(503,'MEDIA_BUSY','媒体服务正忙，请稍后继续本批任务')
  if(!response.ok)throw new AuthError(422,'IMAGE_WASH_FAILED','原生图片处理未通过校验，原图已保留')
  if(response.headers.get('Content-Type')?.startsWith('application/json')){
   const value=JSON.parse(new TextDecoder().decode(await readBytes(response,2048,signal)))
   if(value.status!=='skipped'||typeof value.message!=='string'||value.message.length>300)throw Error('INVALID_WASH_RESULT')
   return {status:'skipped' as const,message:value.message}
  }
  if(response.headers.get('Content-Type')!=='application/vnd.linggan.washed-image')throw Error('INVALID_WASH_RESULT')
  const bytes=await readBytes(response,9*1024*1024+4096,signal);if(bytes.length<4)throw Error('INVALID_WASH_RESULT')
  const n=new DataView(bytes.buffer,bytes.byteOffset).getUint32(0);if(n<2||n>4096||4+n>=bytes.length)throw Error('INVALID_WASH_RESULT')
  const meta=JSON.parse(new TextDecoder().decode(bytes.subarray(4,4+n))),image=bytes.subarray(4+n)
  if(meta.status!=='success'||!['image/jpeg','image/png'].includes(meta.mime)||!imageSignature(image,meta.mime)||!/^\w{64}$/.test(meta.pixelHash)||typeof meta.message!=='string'||meta.message.length>300||typeof meta.converted!=='boolean'||!/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(meta.capturedAt))throw Error('INVALID_WASH_RESULT')
  return {status:'success' as const,bytes:image,mime:meta.mime as string,ext:meta.mime==='image/png'?'png':'jpg',pixelHash:meta.pixelHash as string,capturedAt:meta.capturedAt as string,converted:meta.converted as boolean,message:meta.message as string}
 }finally{await releaseMedia(env,invocation)}
}
