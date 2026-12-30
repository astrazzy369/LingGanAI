// Same renderer for offline import and authenticated admin uploads.
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile)
export async function derive(bytes,ext,kind){
 const format={png:'png_pipe',jpg:'mjpeg',webp:'webp_pipe',mp4:'mov',mp3:'mp3'}[ext]
 const video=kind==='video', audio=kind==='audio', poster=kind==='poster'
 if(!format||!bytes.length||bytes.length>64*1024*1024||
    !(ext==='mp4'?video||poster:ext==='mp3'?audio:['thumb','large'].includes(kind)))throw Error('INVALID_SOURCE')
 const dir=await mkdtemp(join(tmpdir(),'gallery-'))
 try{
  const input=join(dir,'source'), out=join(dir,video?'preview.mp4':audio?'preview.mp3':'preview.webp')
  await writeFile(input,bytes)
  const w=kind==='large'?1600:620,h=kind==='large'?1600:800
  const filter=video?"scale='min(iw,if(gte(iw,ih),1280,720))':'min(ih,if(gte(iw,ih),720,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1":
    "scale='min(iw,"+w+")':'min(ih,"+h+")':force_original_aspect_ratio=decrease,setsar=1"
  const opts=audio?['-map','0:a:0','-vn','-c:a','libmp3lame','-b:a','96k']:
    ['-map','0:v:0','-vf',filter,...(video?
     ['-map','0:a:0?','-c:a','aac','-ac','2','-b:a','96k','-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-crf','24','-fpsmax','30','-maxrate','2200k','-bufsize','4400k','-movflags','+faststart']:
     ['-frames:v','1','-an','-c:v','libwebp','-quality',kind==='large'?'84':'80','-compression_level','4'])]
  await exec('ffmpeg',['-v','error','-nostdin','-max_alloc','268435456','-protocol_whitelist','file','-threads','2','-filter_threads','1',
    ...(ext==='mp4'?['-enable_drefs','0','-use_absolute_path','0']:[]),'-f',format,'-i',input,
    '-map_metadata','-1','-map_chapters','-1','-sn','-dn',...opts,'-threads','2','-fs','25165824',out],
    {windowsHide:true,timeout:150000,maxBuffer:65536})
  const data=await readFile(out)
  if(data.length<32||data.length>=24*1024*1024||video&&(data.indexOf('moov')<0||data.indexOf('moov')>data.indexOf('mdat')))throw Error('INVALID_OUTPUT')
  return data
 }finally{await rm(dir,{recursive:true,force:true})}
}
