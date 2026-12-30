import {strToU8,zipSync} from 'fflate'
import {accountRequest} from '../../services/account-request'
import {api,ApiError} from '../../services/auth'
import type {Lettering,DeliveryDraft} from '../../../../shared/work-delivery'
import type {GalleryWork} from '../../../../shared/work-gallery'

// The preview and downloaded PNG share the same normalized drawing commands.
export function drawLabels(ctx:CanvasRenderingContext2D,layers:Lettering[]){
 const {width,height}=ctx.canvas
 for(const layer of layers){
  ctx.save()
  const family=layer.font==='黑体'?'"Microsoft YaHei",sans-serif':layer.font==='宋体'?'SimSun,serif':'monospace'
  const size=Math.min(width,height)*layer.size/100
  ctx.font=(layer.bold?'bold ':'')+size+'px '+family
  ctx.fillStyle=layer.color;ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round'
  if(layer.shadow){ctx.shadowColor='#000a';ctx.shadowBlur=size*.13;ctx.shadowOffsetY=size*.06}
  ctx.lineWidth=size*.08;ctx.strokeStyle='#111927'
  const lines:string[]=[]
  for(const text of layer.text.split('\n')){
   let row=''
   for(const c of text){
    if(row&&ctx.measureText(row+c).width>width*.94){lines.push(row);row=''}
    row+=c
   }
   lines.push(row)
  }
  const maxW=Math.max(...lines.map(t=>ctx.measureText(t).width))
  const h=lines.length*size*1.2
  const ratio=Math.min(1,height*.94/h),pad=maxW*ratio/2+width*.02
  const x=Math.max(pad,Math.min(width-pad,width*layer.x/100))
  const y=Math.max(h*ratio/2,Math.min(height-h*ratio/2,height*layer.y/100))
  ctx.translate(x,y);ctx.scale(ratio,ratio)
  lines.forEach((text,i)=>{
   const top=(i+.5)*size*1.2-h/2
   if(layer.outline)ctx.strokeText(text,0,top)
   ctx.fillText(text,0,top)
  })
  ctx.restore()
 }
}
const formats:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/avif':'avif'}
async function finalImage(blob:Blob,layers:Lettering[]){
 const bitmap=await createImageBitmap(blob)
 try{
  if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>40000000)throw new Error('图片分辨率超过本机导出范围')
  if(!layers.length)return blob
  const canvas=document.createElement('canvas')
  canvas.width=bitmap.width;canvas.height=bitmap.height
  try{
   const ctx=canvas.getContext('2d')
   if(!ctx)throw new Error('浏览器无法创建画布，请尝试电脑端')
   ctx.drawImage(bitmap,0,0);drawLabels(ctx,layers)
   return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('图片导出失败，请尝试电脑端')),'image/png'))
  }finally{canvas.width=canvas.height=0}
 }finally{bitmap.close()}
}
export async function exportPackage(work:GalleryWork,draft:DeliveryDraft,signal:AbortSignal,progress:(value:string)=>void){
 const scope=accountRequest()
 const check=()=>{scope?.check();signal.throwIfAborted()}
 async function verify(){
  check()
  const latest=await api<DeliveryDraft>('/work-delivery?work='+encodeURIComponent(work.id),{signal})
  if(!latest.finalized||latest.revision!==draft.revision||work.version!==latest.workVersion||latest.stale)throw new ApiError(409,'VERSION_CONFLICT','作品或定稿已变化，请重新打开')
  return latest.shots.filter(s=>s.keep)
 }
 const picked=await verify()
 const files:Record<string,Uint8Array>={}
 files['笔记标题.txt']=strToU8(String(work.data.title||work.name))
 files['笔记正文.txt']=strToU8(String(work.data.body||''))
 files['话题.txt']=strToU8((work.data.topics as string[]??[]).map(t=>'#'+t).join(' '))
 let total=0
 // Read originals only on explicit export. One bitmap at a time; compressed image data is stored as-is.
 for(const [n,shot] of picked.entries()){
  check()
  progress('正在准备第 '+(n+1)+' / '+picked.length+' 张')
  const r=await fetch('/api/v1/assets/'+encodeURIComponent(shot.id)+'/download',{credentials:'same-origin',headers:scope?.headers,cache:'no-store',redirect:'error',signal})
  if(r.status!==200||r.headers.has('Content-Range')||Number(r.headers.get('Content-Length'))>24*1024*1024){
   await r.body?.cancel();throw new Error('第 '+(n+1)+' 张图片无法读取，请检查文件状态')
  }
  const original=await r.blob()
  check()
  if(!formats[original.type]||original.size>24*1024*1024)throw new Error('图片格式或大小不支持')
  const image=await finalImage(original,shot.layers)
  total+=image.size
  if(total>96*1024*1024)throw new Error('素材包超过 96 MiB，请减少图片或分别下载')
  files[String(n+1).padStart(2,'0')+'-'+(n?'配图':'封面')+'.'+formats[image.type]]=new Uint8Array(await image.arrayBuffer())
 }
 await verify()
 check()
 const bytes=zipSync(files,{level:0})
 const url=URL.createObjectURL(new Blob([bytes as BlobPart],{type:'application/zip'}))
 const a=document.createElement('a')
 a.href=url;a.download=work.name.replace(/[\\/:*?"<>|]/g,'_').slice(0,90)+'-定稿.zip'
 a.hidden=true;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
