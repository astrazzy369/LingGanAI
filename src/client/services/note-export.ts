import {renderNoteHtml,type NoteDocument,type EmbeddedNoteImage} from '../../shared/note-document'
const MAX_IMAGE_BYTES=8*1024*1024
const check=(signal:AbortSignal)=>{if(signal.aborted)throw signal.reason??new DOMException('导出已取消','AbortError')}
function signature(bytes:Uint8Array,mime:string){
 const ascii=(start:number,end:number)=>String.fromCharCode(...bytes.subarray(start,end))
 if(mime==='image/png')return bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)
 if(mime==='image/jpeg')return bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255
 if(mime==='image/gif')return ['GIF87a','GIF89a'].includes(ascii(0,6))
 if(mime==='image/webp')return ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP'
 return mime==='image/avif'&&ascii(4,8)==='ftyp'&&/avif|avis/.test(ascii(8,32))
}
async function imageData(response:Response,signal:AbortSignal){
 const mime=(response.headers.get('Content-Type')??'').split(';')[0].trim().toLowerCase(),length=response.headers.get('Content-Length')
 if(!['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(mime)||length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_IMAGE_BYTES)){await response.body?.cancel();throw new Error('图片类型或大小不受支持')}
 if(!response.body)throw new Error('图片内容为空')
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0
 try{while(true){check(signal);const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>MAX_IMAGE_BYTES){await reader.cancel();throw new Error('图片超过8MiB')};chunks.push(chunk.value)}}catch(error){await reader.cancel().catch(()=>{});throw error}finally{reader.releaseLock()}
 check(signal);if(length!==null&&Number(length)!==size)throw new Error('图片未完整读取')
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 if(!signature(bytes,mime))throw new Error('图片内容与格式不符')
 const bitmap=await createImageBitmap(new Blob([bytes],{type:mime}))
 try{if(!bitmap.width||!bitmap.height||bitmap.width>16000||bitmap.height>16000||bitmap.width*bitmap.height>40000000)throw new Error('图片分辨率不受支持')}finally{bitmap.close()}
 check(signal)
 const parts:string[]=[];for(let i=0;i<bytes.length;i+=8192)parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)))
 return `data:${mime};base64,${btoa(parts.join(''))}`
}
export async function prepareNoteHtml(note:NoteDocument,fetcher:typeof fetch=fetch,signal:AbortSignal=new AbortController().signal,progress?:(completed:number,total:number)=>void){
 const images:EmbeddedNoteImage[]=[];check(signal);progress?.(0,note.assetIds.length)
 for(let i=0;i<note.assetIds.length;i++){
  check(signal);const assetId=note.assetIds[i]
  const response=await fetcher('/api/v1/assets/'+encodeURIComponent(assetId)+'/download',{credentials:'same-origin',cache:'no-store',redirect:'error',signal})
  if(response.status!==200||response.redirected||response.headers.has('Content-Range')){await response.body?.cancel();throw new Error(response.status===401?'登录已失效，请登录后重新导出':`第${i+1}张图片不可用，未生成整篇文件`)}
  try{images.push({assetId,dataUrl:await imageData(response,signal)})}catch(error){check(signal);throw new Error(`第${i+1}张图片读取失败：${error instanceof Error?error.message:'请重试'}`)}
  progress?.(i+1,note.assetIds.length)
 }
 check(signal);return renderNoteHtml(note,images)
}
export function downloadNoteFile(content:string,filename:string,type:string){
 const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),link=document.createElement('a')
 link.href=url;link.download=filename;link.hidden=true;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
