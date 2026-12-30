import {liveSourceUrl} from '../../shared/public-note'

// Sample near the still photo to avoid the beginning/end of the hand movement.
function sharpness(ctx:CanvasRenderingContext2D){
 const {width:w,height:h}=ctx.canvas
 const pixels=ctx.getImageData(0,0,w,h).data
 let total=0
 for(let y=1;y<h-1;y+=2)for(let x=1;x<w-1;x+=2){
  const i=(y*w+x)*4+1
  const laplace=4*pixels[i]-pixels[i-4]-pixels[i+4]-pixels[i-w*4]-pixels[i+w*4]
  total+=laplace*laplace
 }
 return total
}
export async function captureNoteFrame(source:string,signal:AbortSignal,timeoutMs=18000){
 const url=liveSourceUrl(source)
 if(!url)throw Error('不支持的实况来源')
 const controller=new AbortController(),stop=()=>controller.abort()
 signal.addEventListener('abort',stop,{once:true})
 const timer=setTimeout(stop,timeoutMs)
 const video=document.createElement('video')
 video.muted=true;video.playsInline=true;video.preload='auto'
 const wait=(event:string)=>new Promise<void>((resolve,reject)=>{
  const done=()=>{clean();resolve()},fail=()=>{clean();reject(Error('未能读取实况帧'))}
  function clean(){
   video.removeEventListener(event,done);video.removeEventListener('error',fail)
   controller.signal.removeEventListener('abort',fail)
  }
  video.addEventListener(event,done);video.addEventListener('error',fail)
  controller.signal.addEventListener('abort',fail,{once:true})
  if(controller.signal.aborted)fail()
 })
 let objectUrl=''
 try{
  if(signal.aborted)throw Error('已取消')
  const response=await fetch(url,{signal:controller.signal,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'})
  const limit=12*1024*1024
  if(!response.ok||!response.body||response.headers.get('Content-Type')?.split(';')[0]!=='video/mp4'||Number(response.headers.get('Content-Length'))>limit)throw Error('实况文件不可用')
  const reader=response.body.getReader(),chunks:BlobPart[]=[]
  let size=0
  for(;;){
   const {value,done}=await reader.read()
   if(done)break
   size+=value.length
   if(size>limit)throw Error('实况文件过大')
   chunks.push(value as BlobPart)
  }
  objectUrl=URL.createObjectURL(new Blob(chunks,{type:'video/mp4'}))
  const loaded=wait('loadedmetadata')
  video.src=objectUrl;await loaded
  const w=video.videoWidth,h=video.videoHeight
  if(!(video.duration>0&&video.duration<=12)||Math.min(w,h)<640||w*h>12_000_000)throw Error('实况规格不适合取帧')
  const canvas=document.createElement('canvas'),sample=document.createElement('canvas')
  canvas.width=w;canvas.height=h
  sample.width=Math.round(w*512/Math.max(w,h));sample.height=Math.round(h*512/Math.max(w,h))
  const ctx=canvas.getContext('2d')!,small=sample.getContext('2d',{willReadFrequently:true})!
  let best=-1
  for(const fraction of [.5,.35,.65]){
   const ready=wait('seeked')
   video.currentTime=video.duration*fraction;await ready
   small.drawImage(video,0,0,sample.width,sample.height)
   const score=sharpness(small)
   if(score>best){best=score;ctx.drawImage(video,0,0,w,h)}
  }
  if(best<=0)throw Error('实况帧为空')
  const jpeg=canvas.toDataURL('image/jpeg',.96).split(',')[1]
  if(!jpeg||jpeg.length>4*1024*1024)throw Error('实况帧过大')
  return jpeg
 }finally{
  clearTimeout(timer);signal.removeEventListener('abort',stop);stop()
  video.removeAttribute('src');video.load()
  if(objectUrl)URL.revokeObjectURL(objectUrl)
 }
}
