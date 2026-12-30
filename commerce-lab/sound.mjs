import {check} from './core.mjs'
import {hash} from './ai/contract.mjs'
import {existsSync} from 'node:fs'
import {readFile,writeFile,rename,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile)
const options={windowsHide:true,timeout:180000}
const root=fileURLToPath(new URL('.',import.meta.url))
const home=join(root,'.state/sound-lab'),model=join(home,'melo-int8')
const python=join(home,'venv',process.platform==='win32'?'Scripts/python.exe':'bin/python')
export const hasVoice=()=>existsSync(python)&&existsSync(join(model,'model.int8.onnx'))
async function ff(args){
 await exec('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-filter_complex_threads','1',...args],options)
}
function trackPath(dir,project,track){
 return join(dir,hash(JSON.stringify([project,track]))+'.music.wav')
}
export async function importMusic(dir,project,data){
 check(typeof data==='string'&&/^[A-Za-z0-9+/=]+$/.test(data),'音频数据无效')
 const bytes=Buffer.from(data,'base64'),track=hash(bytes)
 check(bytes.length>0&&bytes.length<=8*1024*1024,'音乐文件上限 8 MB')
 const path=trackPath(dir,project,track)
 if(existsSync(path))return {track}
 const tmp=join(dir,randomUUID())
 try{
  await writeFile(tmp,bytes)
  await ff(['-protocol_whitelist','file','-format_whitelist','wav,mp3,mov,ogg,flac,aac','-i',tmp,'-vn','-t','45','-ac','2','-ar','48000','-af','loudnorm=I=-17:TP=-2:LRA=9','-c:a','pcm_s16le',tmp+'.wav'])
  check((await readFile(tmp+'.wav')).length>96000)
  await rename(tmp+'.wav',path)
  return {track}
 }catch{check(false,'请使用可播放且至少半秒的 MP3、WAV 或 M4A 文件')}
 finally{await Promise.all([tmp,tmp+'.wav'].map(f=>rm(f,{force:true})))}
}
// Original instrumental loops: chord bed, plucked melody, bass and soft percussion.
function theme(id){
 const [bpm,base,pattern]={
  morning:[108,60,[0,7,12,16,14,12,7,4]],
  velvet:[78,57,[12,7,4,7,11,7,4,2]],
  pulse:[120,55,[0,12,7,12,14,7,16,7]]
 }[id]
 const sr=24000,step=Math.round(sr*30/bpm),n=step*32
 const mix=new Float32Array(n),tau=2*Math.PI/sr
 function note(i,pitch,gain,len,decay,bright){
  const omega=tau*440*2**((pitch-69)/12),d=len*step
  for(let k=0;k<d;k++){
   const env=gain*Math.min(1,k/320,(d-k)/900)*Math.exp(-decay*k/d)
   mix[(i*step+k)%n]+=env*(Math.sin(omega*k)+bright*Math.sin(2*omega*k)+.06*Math.sin(3*omega*k))
  }
 }
 const chords=[[0,4,7,11],[-3,0,4,7],[-5,-1,2,5],[-7,-3,0,4]]
 for(let i=0;i<32;i++){
  const chord=chords[Math.floor(i/8)]
  if(i%8===0)for(const a of chord)note(i,base+a,.065,9,1,.08)
  if(i%4===0)note(i,base+chord[0]-12,.15,4,2,.18)
  if(i%2===0||id!=='velvet')note(i,base+pattern[i%8]+(i>=16?5:0),.18,3,5,id==='morning'?.38:.12)
  if(id==='pulse'&&i%2===0)for(let j=0;j<step;j++)mix[i*step+j]+=.19*Math.sin(tau*j*(48+65*Math.exp(-j/800)))*Math.exp(-j/1300)
 }
 const out=Buffer.alloc(44+n*2)
 out.write('RIFF');out.writeUInt32LE(36+n*2,4);out.write('WAVEfmt ',8)
 out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(1,22)
 out.writeUInt32LE(sr,24);out.writeUInt32LE(sr*2,28);out.writeUInt16LE(2,32);out.writeUInt16LE(16,34)
 out.write('data',36);out.writeUInt32LE(n*2,40)
 mix.forEach((v,i)=>out.writeInt16LE(Math.round(v*30000),44+2*i))
 return out
}
let queue=Promise.resolve()
const systemVoice={soft:['Microsoft Yaoyao',1],explain:['Microsoft Kangkang',2],promo:['Microsoft Huihui',4]}
async function speech(dir,items,speaker){
 const task=queue.then(async()=>{
  const missing=[...new Map(items.filter(v=>!existsSync(v.path)).map(v=>[v.path,v])).values()]
  if(!missing.length)return
  check(hasVoice(),'本机配音模型未就绪，请安装语音组件或关闭配音')
  const path=join(dir,randomUUID()+'.json')
  try{
   if(speaker!=='melo'){
    const [voice,rate]=systemVoice[speaker]
    await writeFile(path,JSON.stringify({voice,rate,items:missing}))
    await exec('powershell.exe',['-NoProfile','-NonInteractive','-File',join(root,'voice-system.ps1'),path],options)
    return
   }
   await writeFile(path,JSON.stringify({model,file:'model.int8.onnx',items:missing}))
   await exec(python,[join(root,'voice.py'),path],options)
  }catch{check(false,speaker==='melo'?'本地语音合成失败，请检查配音组件和旁白内容':'本机系统音色不可用，请选择 AI 女声')}
  finally{await rm(path,{force:true})}
 })
 queue=task.catch(()=>{})
 return task
}
export function checkSound(dir,project,clips,a){
 if(!a)return
 if(a.music==='upload')check(existsSync(trackPath(dir,project,a.track)),'请为当前商品重新导入音乐')
 if(a.voice){
  check(hasVoice(),'本机未安装 AI 配音组件')
  check(clips.some(c=>c.narration?.trim()),'请填写旁白或使用字幕作为旁白')
 }
}
export function spoken(text){
 const units={mm:'毫米',cm:'厘米',m:'米',km:'千米',g:'克',kg:'千克',mg:'毫克',ml:'毫升',l:'升',w:'瓦',mah:'毫安时',hz:'赫兹',gb:'吉字节'}
 return text.replace(/链长(?=\s*\d)/g,'链条长度为').replace(/[¥￥]\s*(\d+(?:\.\d+)?)(?![\d.元])/g,'$1元')
   .replace(/(\d+(?:\.\d+)?)\s*(mm|cm|km|mg|kg|ml|mah|hz|gb|g|m|l|w)(?![a-z])/gi,(_,n,u)=>n+units[u.toLowerCase()])
   .replace(/(\d+(?:\.\d+)?)\s*%/g,'百分之$1')
   .replace(/(\d+(?:\.\d+)?)\s*℃/g,'$1摄氏度')
}
const working=new Map()
// Probe only confirmed local AI sources. Missing tracks are silence, never a reason to regenerate.
export async function soundtrackFile(dir,project,clips,a={},videos={},details={}){
 a={soundMode:'original',originalGain:100,music:'off',...a}
 checkSound(dir,project,clips,a)
 const tracks=[]
 details.silentShots=[]
 if(!a.voice&&a.soundMode==='original'&&a.originalGain>0){
  let at=0
  for(const [index,clip] of clips.entries()){
   if(clip.ai){
    const source=videos[index]
    check(source,'请先生成或恢复原镜头再试听')
    const path=join(dir,source)
    const probe=await exec('ffprobe',['-v','error','-protocol_whitelist','file','-select_streams','a:0','-show_entries','stream=index','-of','csv=p=0',path],options)
    if(probe.stdout.trim())tracks.push({path,at,offset:clip.ai.offset,seconds:clip.seconds,gain:a.originalGain})
    else details.silentShots.push(index+1)
   }
   at+=clip.seconds
  }
 }
 if(!a.voice&&a.soundMode==='upload'){
  const path=trackPath(dir,project,a.voiceTrack)
  check(existsSync(path),'请为当前商品重新上传配音')
  tracks.push({path,at:0,offset:0,seconds:clips.reduce((n,c)=>n+c.seconds,0),gain:a.voiceGain})
 }
 if(!tracks.length&&!a.voice&&a.music==='off')return null
 const file=join(dir,hash(JSON.stringify(['mix-v5',tracks,a.speaker,project,clips.map(c=>[c.seconds,c.narration]),a.voice,a.speed,a.voiceGain,a.music,a.track,a.musicGain,a.duck]))+'.mix.m4a')
 if(!existsSync(file)){
  if(!working.has(file))working.set(file,build(dir,project,clips,a,file,tracks).finally(()=>working.delete(file)))
  await working.get(file)
 }
 return file
}
async function build(dir,project,clips,a,file,tracks){
 let time=0
 const items=[]
 for(const [i,c] of clips.entries()){
  const text=spoken(c.narration?.trim()||'')
  if(a.voice&&text)items.push({i,text,path:join(dir,hash(JSON.stringify(['v4',a.speaker||'melo',project,text]))+'.voice.wav'),at:time,seconds:c.seconds})
  time+=c.seconds
 }
 if(items.length)await speech(dir,items,a.speaker||'melo')
 const args=[],filters=[],labels=[],tmp=join(dir,randomUUID())
 try{
  for(const [n,v] of items.entries()){
   const b=await readFile(v.path)
   const seconds=(b.length-44)/b.readUInt32LE(28)
   const speed=Math.max(a.speed/100,seconds/(v.seconds-.12))
   check(speed<=1.65,'镜头 '+(v.i+1)+' 的旁白过长，请缩短文字或延长镜头')
   args.push('-i',v.path)
   filters.push('['+n+':a]aresample=48000,atempo='+speed+',atrim=duration='+v.seconds+',adelay='+v.at*1000+':all=1,volume='+a.voiceGain/100+'[speech'+n+']')
   labels.push('[speech'+n+']')
  }
  for(const v of tracks){
   const n=labels.length
   args.push('-protocol_whitelist','file','-i',v.path)
   filters.push('['+n+':a:0]aresample=48000:async=1:first_pts=0,atrim=start='+v.offset+':duration='+v.seconds+',asetpts=PTS-STARTPTS,aformat=channel_layouts=stereo,adelay='+v.at*1000+':all=1,volume='+v.gain/100+'[source'+n+']')
   labels.push('[source'+n+']')
  }
  if(labels.length){
   filters.push(labels.join('')+'amix=inputs='+labels.length+':normalize=0,apad,atrim=duration='+time+',aformat=channel_layouts=stereo[voice]')
  }
  const music=a.music!=='off'
  if(music){
   const path=a.music==='upload'?trackPath(dir,project,a.track):tmp+'.wav'
   if(a.music!=='upload')await writeFile(path,theme(a.music))
   args.push('-stream_loop','-1','-i',path)
   filters.push('['+labels.length+':a]aresample=48000,atrim=duration='+time+',asetpts=PTS-STARTPTS,aformat=channel_layouts=stereo,volume='+a.musicGain/100+',afade=in:d=0.25,afade=out:st='+(time-.65)+':d=0.65[music]')
  }
  if(music&&labels.length){
   if(a.duck)filters.push('[voice]asplit=2[v1][v2]','[music][v1]sidechaincompress=threshold=0.035:ratio=6:attack=12:release=310[bg]')
   filters.push((a.duck?'[v2][bg]':'[voice][music]')+'amix=inputs=2:normalize=0[mixed]')
  }
  filters.push((music&&labels.length?'[mixed]':music?'[music]':'[voice]')+'alimiter=limit=0.95:level=0:latency=1[out]')
  await ff([...args,'-filter_complex',filters.join(';'),'-map','[out]','-t',String(time),'-ac','2','-ar','48000','-c:a','aac','-b:a','192k',tmp+'.m4a'])
  await rename(tmp+'.m4a',file)
 }finally{await Promise.all(['.wav','.m4a'].map(ext=>rm(tmp+ext,{force:true})))}
}
