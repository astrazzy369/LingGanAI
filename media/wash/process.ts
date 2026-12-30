import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {parseContainer} from './container'
import {readTags,writeTags} from './exiftool'
import {buildTags,verifyTags} from './tags'
import {SkipPhoto} from './types'
import {run} from '../engine'
import {parseWashSettings,type WashSettings} from '../../src/shared/photo-wash'

export async function washImage(bytes:Uint8Array,settings:WashSettings,time:string,timeoutMs=90000){
 const input=Buffer.from(bytes)
 const s=parseWashSettings(settings)
 if(input.length>8*1024*1024)throw Error('图片超过8MB')
 if(!/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(time))throw Error('时间计划无效')
 let c=parseContainer(input)
 if(c.width*c.height>40000000)throw new SkipPhoto('图片超过4000万像素')
 if(c.credentials&&!s.clearCredentials)throw new SkipPhoto('含内容凭证或APP11，未选择清理，已跳过')
 if(c.kind==='webp'&&s.webp==='skip')throw new SkipPhoto('WebP已按设置跳过')
 const dir=await mkdtemp(join(tmpdir(),'linggan-wash-')),deadline=Date.now()+timeoutMs
 try{
  const source=join(dir,'source.'+c.ext);await writeFile(source,input,{flag:'wx'})
  const original=await readTags(source,dir,deadline)
  if(Object.keys(original).some(k=>/ContentIdentifier|MediaGroupUUID|LivePhoto/i.test(k)))throw new SkipPhoto('含Live Photo配对信息，已保护原图')
  const converted=c.kind==='webp'
  if(converted){
   const out=join(dir,'converted.jpg')
   const orientation=Number(original['IFD0:Orientation']??1),rotation:Record<number,string>={2:'hflip,',3:'hflip,vflip,',4:'vflip,',5:'transpose=1,hflip,',6:'transpose=1,',7:'transpose=2,hflip,',8:'transpose=2,'},swap=orientation>=5&&orientation<=8
   await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror','-threads','1','-noautorotate','-max_pixels','40000000','-protocol_whitelist','file,pipe','-f','webp_pipe','-i',source,'-f','lavfi','-i',`color=c=white:s=${swap?c.height:c.width}x${swap?c.width:c.height}`,'-filter_complex',`[0:v]${rotation[orientation]??''}format=rgba[fg];[1:v][fg]overlay=shortest=1:format=auto,format=rgb24`,'-frames:v','1','-q:v','2','-map_metadata','-1','-f','image2',out],deadline)
   c=parseContainer(await readFile(out))
  }
  const file=join(dir,'clean.'+c.ext);await writeFile(file,c.stripped,{flag:'wx'})
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror','-err_detect','explode','-threads','1','-max_pixels','40000000','-protocol_whitelist','file,pipe','-f',c.kind==='png'?'png_pipe':'mjpeg','-i',file,'-map','0:v:0','-f','null','-'],deadline)
  const {tags,capturedAt,note}=buildTags(original,s,c,time,converted)
  const actual=await writeTags(file,tags,dir,deadline);verifyTags(tags,actual)
  const bytes=await readFile(file),after=parseContainer(bytes)
  if(after.pixelHash!==c.pixelHash||after.width!==c.width||after.height!==c.height||after.credentials||bytes.length>9*1024*1024)throw Error('输出图像校验失败')
  return {status:'success' as const,bytes,mime:c.kind==='png'?'image/png':'image/jpeg',ext:c.ext,capturedAt,converted,pixelHash:c.pixelHash,message:note||(converted?'WebP已转换为JPEG':'图像段哈希一致，参数回读通过')}
 }finally{await rm(dir,{recursive:true,force:true})}
}
