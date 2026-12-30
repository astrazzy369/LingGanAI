import {createC2pa,Reader,Context,type C2pa} from '@contentauth/c2pa-web'
import wasmSrc from '@contentauth/c2pa-web/resources/c2pa.wasm?url'
import workerSrc from '@contentauth/c2pa-web/c2pa_worker?url'
import {emptyC2pa,normalizeC2pa,type C2paSummary} from '../../shared/image-provenance'
export class LocalProvenanceDetector{
 private handle?:C2pa
 private pending?:Promise<C2pa>
 private disposed=false
 private generation=0
 dispose(){this.disposed=true;this.generation++;this.handle?.dispose();this.handle=undefined}
 async check(blob:Blob,timeoutMs=45000):Promise<C2paSummary>{
  if(this.disposed)throw Error('检测已停止')
  if(!['image/jpeg','image/png','image/webp'].includes(blob.type))return emptyC2pa('unsupported')
  if(blob.size>8*1024*1024)return {...emptyC2pa('error'),errorCodes:['IMAGE_TOO_LARGE']}
  let timer:ReturnType<typeof setTimeout>|undefined
  const generation=this.generation
  const operation=(async()=>{
   let bitmap:ImageBitmap
   try{bitmap=await createImageBitmap(blob)}catch{return {...emptyC2pa('error'),errorCodes:['IMAGE_DECODE_FAILED']}}
   try{if(bitmap.width*bitmap.height>40000000)return {...emptyC2pa('error'),errorCodes:['IMAGE_DIMENSIONS_EXCEEDED']}}finally{bitmap.close()}
   if(this.disposed||generation!==this.generation)throw Error('检测已停止')
   this.pending??=createC2pa({wasmSrc,workerSrc:new URL(workerSrc,location.origin)}).then(handle=>{if(this.disposed||generation!==this.generation){handle.dispose();throw Error('检测已停止')}this.handle=handle;return handle})
   const handle=await this.pending
   const context=new Context({verify:{verifyTrust:true,verifyAfterReading:true,remoteManifestFetch:false,ocspFetch:false}})
   const reader=await Reader.fromBlob(handle,blob.type,blob,context)
   if(!reader)return emptyC2pa('not_present')
   try{return normalizeC2pa(await reader.manifestStore())}finally{await reader.free()}
  })()
  try{return await Promise.race([operation,new Promise<C2paSummary>(resolve=>{timer=setTimeout(()=>{this.generation++;this.handle?.dispose();this.handle=undefined;this.pending=undefined;resolve({...emptyC2pa('error'),errorCodes:['LOCAL_DETECTION_TIMEOUT']})},timeoutMs)})])}
  catch{if(!this.handle)this.pending=undefined;return {...emptyC2pa('error'),errorCodes:['C2PA_READ_ERROR']}}
  finally{if(timer)clearTimeout(timer)}
 }
}
