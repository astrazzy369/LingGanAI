import {soundtrackFile} from './sound.mjs'
import {titleFrame} from './titles.mjs'
import {frameSize,soundtrack} from './core.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {existsSync} from 'node:fs'
import {writeFile,rename,rm} from 'node:fs/promises'
import {movements,check} from './core.mjs'

const ffmpeg=promisify(execFile)
const run=args=>ffmpeg('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-filter_complex_threads','1',...args],{windowsHide:true,timeout:90000})
const hash=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex')
const inflight=new Map()
async function encode(dir,src,clip,path,w,h,style,mark){
 const tmp=join(dir,randomUUID())
 const args=['-protocol_whitelist','file',...(clip.ai?['-ss',String(clip.ai.offset)]:[]),'-i',join(dir,src)]
 const n=clip.seconds*24,t='on/'+(n-1),m=movements.indexOf(clip.move)
 check(m>=0,'请选择运镜')
 const z=['1+0.10*'+t,'1.10-0.10*'+t,'1.12','1.12','1'][m]
 const x=m===2?'(iw-iw/zoom)*'+t:m===3?'(iw-iw/zoom)*(1-'+t+')':'(iw-iw/zoom)/2'
 const fit=(x,y)=>'scale='+x+':'+y+':force_original_aspect_ratio=decrease,pad='+x+':'+y+':(ow-iw)/2:(oh-ih)/2:color=0xf5f1eb'
 const motion=clip.ai?'[0:v]setpts=PTS-STARTPTS,fps=24,'+fit(w,h)+',setsar=1,tpad=stop_mode=clone:stop_duration=5,trim=end_frame='+n:'[0:v]'+fit(w*2,h*2)+',zoompan=z='+z+':x='+x+':y=(ih-ih/zoom)/2:d='+n+':s='+w+'x'+h+':fps=24,setsar=1'
 const fade=clip.transition==='淡入淡出'?',fade=in:s=0:n=5,fade=out:s='+(n-5)+':n=5':''
 try{
   let overlay=''
   if(clip.caption||style.brand){
     await writeFile(tmp+'.png',await titleFrame(dir,clip,w,h,style,mark))
     args.push('-loop','1','-framerate','24','-i',tmp+'.png')
     const animation=style.animation==='fade'?',fade=in:st=0:d=0.25:alpha=1':''
     const y=style.animation==='rise'?":y='max(0,1-t/0.25)*24'":''
     overlay='[base];[1:v]format=rgba'+animation+'[titles];[base][titles]overlay=shortest=1'+y
   }
   await run([...args,'-filter_complex',motion+overlay+fade+'[v]','-map','[v]','-frames:v',String(n),'-an','-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-threads','2','-bf','0','-crf','17',tmp+'.mp4'])
   await rename(tmp+'.mp4',path)
 }finally{
   for(const ext of ['.png','.mp4'])await rm(tmp+ext,{force:true})
 }
}
export async function compose(dir,project,files,clips,mix,preview=false){
 const settings={...soundtrack(),...mix}
 const [width,height]=frameSize(preview?540:settings.width,settings.aspect)
 const {font,size,accent,captionStyle,outline,animation,position,brand}=settings
 const style={font,size,accent,captionStyle,outline,animation,position,brand}
 // Encode the visuals independently. Mix once at the final timeline offsets to avoid AAC gaps.
 const audioInfo={}
 const audio=await soundtrackFile(dir,project,clips,settings,files,audioInfo)
 const parts=[],reused=[]
 for(const [i,clip] of clips.entries()){
   const file=files[i]
   const mark=[i===0&&brand?.intro,i===clips.length-1&&brand?.outro].filter(Boolean).join(' · ')
   const name=hash(['titles-v2',style,mark,width,height,clip.emphasis||'',clip.ai?'video-v1-'+clip.ai.offset:'still-v1',project,file,clip.seconds,clip.move,clip.transition,clip.caption])+'.clip.mp4'
   const path=join(dir,name)
   reused.push(existsSync(path)||inflight.has(path))
   if(!existsSync(path)){
     if(!inflight.has(path))inflight.set(path,encode(dir,file,clip,path,width,height,style,mark).finally(()=>inflight.delete(path)))
     await inflight.get(path)
   }
   parts.push(name)
 }
 const file=randomUUID()+'.mp4',list=join(dir,file+'.txt')
 try{
   await writeFile(list,parts.map(s=>"file '"+s+"'").join('\n')+'\n')
   await run(['-f','concat','-safe','1','-i',list,...(audio?['-i',audio,'-map','0:v:0','-map','1:a:0']:[]),'-c','copy','-movflags','+faststart',join(dir,file)])
   return {file,reused,width,height,hasAudio:!!audio,...audioInfo}
 }finally{await rm(list,{force:true})}
}
