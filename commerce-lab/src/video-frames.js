// Browser-only decoding. This creates image inputs, never a video/vision request.
export async function videoFrames(url,count){
 const v=document.createElement('video'),c=document.createElement('canvas')
 v.muted=true;v.playsInline=true;v.preload='auto'
 const wait=(event,start)=>new Promise((resolve,reject)=>{
  const clear=()=>{clearTimeout(timer);v.removeEventListener('error',fail);v.removeEventListener(event,ok)}
  const fail=()=>{clear();reject(Error('视频读取失败或超时，请确认原片可播放'))}
  const ok=()=>{clear();resolve()}
  const timer=setTimeout(fail,20000)
  v.addEventListener(event,ok);v.addEventListener('error',fail)
  try{start()}catch{fail()}
 })
 try{
  await wait('loadedmetadata',()=>{v.src=url})
  const seconds=v.duration
  if(!Number.isFinite(seconds)||seconds<=0||!v.videoWidth||!v.videoHeight)throw Error('原片尺寸或时长无效')
  c.width=v.videoWidth;c.height=v.videoHeight
  const ctx=c.getContext('2d'),frames=[]
  for(let i=0;i<count;i++){
   const t=seconds*(i+.5)/count
   await wait('seeked',()=>{v.currentTime=t})
   ctx.drawImage(v,0,0)
   const data=c.toDataURL('image/jpeg',.95)
   if(!data.startsWith('data:image/jpeg;')||data.length>11184810)throw Error('关键帧尺寸超限，请更换视频')
   if(!frames.some(f=>f.data===data))frames.push({at:t.toFixed(2),data})
  }
  return {seconds,frames}
 }finally{v.removeAttribute('src');v.load();c.width=c.height=0}
}
