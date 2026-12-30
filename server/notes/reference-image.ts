import {AuthError} from '../auth/errors'
import {imageSourceUrl} from '../../src/shared/public-note'
import {imageSignature} from '../assets/service'
import {imageDimensions} from '../providers/image-dimensions'
import {readPublicImage} from './image-transport'

const invalid=()=>new AuthError(400,'INVALID_REFERENCE','参考图片版本无效，请重新解析')
type Image=Awaited<ReturnType<typeof readPublicImage>>
export async function referenceImage(source:string,input:Record<string,unknown>,timeoutMs?:number){
 const alternatives=input.alternates??[]
 if(!Array.isArray(alternatives)||alternatives.length>2)throw invalid()
 let urls:string[]
 try{urls=[...new Set([source,...alternatives.map(imageSourceUrl)])]}catch{throw invalid()}
 if(input.liveFrame!==undefined){
  // The browser decodes the public clip. Accept only a bounded JPEG still, like a local upload.
  const data=input.liveFrame
  if(typeof data!=='string'||data.length>4*1024*1024)throw invalid()
  let bytes:Uint8Array
  try{bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))}catch{throw invalid()}
  const size=imageDimensions(bytes,'image/jpeg')
  if(!imageSignature(bytes,'image/jpeg')||!size||Math.min(size.width,size.height)<640||size.width*size.height>12_000_000)throw invalid()
  return {bytes,contentType:'image/jpeg',label:'实况帧'}
 }
 let best:Image|undefined,area=0,failed:unknown
 for(const url of urls){
  try{
   const file=await readPublicImage(url,undefined,timeoutMs)
   const size=imageDimensions(file.bytes,file.contentType)
   const pixels=size?size.width*size.height:0
   if(!best||pixels>area){best=file;area=pixels}
  }catch(error){failed=error}
 }
 if(!best)throw failed
 return {...best,label:input.frameFallback?'实况取帧失败·网页图':failed?'部分版本不可用·网页图':'网页图'}
}
