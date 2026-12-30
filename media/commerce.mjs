// Stateless renderer. No D1, bucket credentials or model credentials enter this process.
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {createCanvas,loadImage,GlobalFonts} from '@napi-rs/canvas'
import {render,upload,longImage} from '../commerce-lab/render.mjs'
import {mask} from '../commerce-lab/ai/board-media.mjs'
import {visionPrompt} from '../commerce-lab/ai/vision.mjs'
import {withImages,rank,reviewPrompt} from '../commerce-lab/ai/frames.mjs'
import {buildFilm} from '../commerce-lab/film.mjs'
import {importMusic,soundtrackFile} from '../commerce-lab/sound.mjs'
import {check} from '../commerce-lab/core.mjs'

if(process.platform==='linux'){
 for(const font of ['Microsoft YaHei','KaiTi','SimSun'])GlobalFonts.setAlias?.('Noto Sans CJK SC',font)
}
async function perform(dir,op,x){
 const {p,id,plan,preview,edit,cloud}=x
 const output=async (file,value)=>({value,bytes:await readFile(join(dir,file))})
 switch(op){
  case 'upload':{
   const file=await upload(dir,x.data)
   return output(file,{file})
  }
  case 'music':{
   const result=await importMusic(dir,id,x.data)
   const {createHash}=await import('node:crypto')
   const file=createHash('sha256').update(JSON.stringify([id,result.track])).digest('hex')+'.music.wav'
   return output(file,result)
  }
  case 'silent':{
   const name=randomUUID()+'.mp4'
   await promisify(execFile)('ffmpeg',['-v','error','-nostdin','-protocol_whitelist','file','-i',join(dir,x.file),'-map','0:v:0','-c:v','copy','-an','-movflags','+faststart',join(dir,name)],{windowsHide:true,timeout:90000})
   return output(name,null)
  }
  case 'listen':{
   const track=await soundtrackFile(dir,id,edit.clips,edit.mix,x.videos)
   check(track,'当前镜头没有可用原声，请选择配乐或上传配音')
   return {bytes:await readFile(track)}
  }
  case 'render':{
   if(cloud?.image)cloud.image=await readFile(join(dir,'cloud.bin'))
   const value=await render(dir,p,id,plan,cloud,preview)
   return preview&&value.file?.startsWith('data:')?{value}:output(value.file,value)
  }
  case 'long':{
   const file=await longImage(dir,x.files)
   return output(file,{file})
  }
  case 'vision':return {value:await visionPrompt(dir,p,id)}
  case 'rank':return {value:await rank(dir,p,x.old,x.ids)}
  case 'images':return {value:await withImages(dir,p,x.old,x.ids,x.prompt)}
  case 'review':return {value:await reviewPrompt(dir,p,plan)}
  case 'film':return {value:await buildFilm(dir,p,x.options)}
 }
 check(['mask','blend','jpeg','sheet','logo'].includes(op))
 const image=await loadImage(await readFile(join(dir,'input.bin')))
 const scale=op==='logo'?Math.min(1,512/Math.max(image.width,image.height)):1
 const w=Math.max(1,Math.round(image.width*scale)),h=Math.max(1,Math.round(image.height*scale))
 check(image.width*image.height<=40000000)
 if(op==='sheet'){
  const cw=Math.floor(w/2),ch=Math.floor(h/2),crop=createCanvas(cw,ch)
  crop.getContext('2d').drawImage(image,(x.n%2)*cw,Math.floor(x.n/2)*ch,cw,ch,0,0,cw,ch)
  return {bytes:await crop.encode('png')}
 }
 const canvas=createCanvas(w,h),g=canvas.getContext('2d')
 if(op==='mask'){
  g.fillStyle='#000';g.fillRect(0,0,w,h);g.drawImage(mask(w,h,x.strokes),0,0)
 }else if(op==='blend'){
  const result=await loadImage(await readFile(join(dir,'cloud.bin')))
  g.drawImage(result,0,0,w,h)
  g.globalCompositeOperation='destination-in';g.drawImage(mask(w,h,x.strokes),0,0)
  g.globalCompositeOperation='destination-over';g.drawImage(image,0,0)
 }else g.drawImage(image,0,0,w,h)
 return {value:op==='logo'?{file:randomUUID()+'.logo.png'}:null,
  bytes:await (op==='logo'||op==='blend'?canvas.encode('png'):canvas.encode('jpeg',98))}
}
export async function canvasMedia(req,res){
 const dir=await mkdtemp(join(tmpdir(),'lg-canvas-'))
 const timer=setTimeout(()=>req.destroy(),60000)
 try{
  const chunks=[]
  let size=0
  for await(const chunk of req){
   size+=chunk.length
   check(size<=96*1024*1024,'画布素材过大')
   chunks.push(chunk)
  }
  clearTimeout(timer)
  const raw=Buffer.concat(chunks)
  const length=raw.readUInt32BE(0)
  check(length>0&&length<=16*1024*1024)
  const {op,x,entries}=JSON.parse(raw.subarray(4,length+4).toString())
  let start=4+length
  for(const [name,n] of entries){
   check(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+){1,3}$/.test(name)&&Number.isSafeInteger(n)&&n>0&&start+n<=size)
   await writeFile(join(dir,name),raw.subarray(start,start+n),{flag:'wx'})
   start+=n
  }
  check(start===size)
  const {value,bytes}=await perform(dir,op,x)
  const json=Buffer.from(JSON.stringify(value??null)),prefix=Buffer.alloc(4)
  prefix.writeUInt32BE(json.length)
  res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','Content-Length':4+json.length+(bytes?.length||0)})
  res.write(prefix);res.write(json);res.end(bytes)
 }finally{clearTimeout(timer);await rm(dir,{recursive:true,force:true})}
}
