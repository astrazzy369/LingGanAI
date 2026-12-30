import {standard,prime,videos} from '../../commerce-lab/video-profiles.mjs'
import {inspectMp4} from '../videos/mp4'
import {AuthError} from '../auth/errors'
export function invalid(message:string):never{throw new AuthError(400,'CANVAS_VIDEO_INPUT',message)}
function mp3Seconds(b:Uint8Array){
 // Count complete MPEG Layer III frames, including variable bit rate MP3.
 let offset=String.fromCharCode(...b.slice(0,3))==='ID3'?10+b.slice(6,10).reduce((n,v)=>128*n+(v&127),0):0
 let total=0
 while(offset+4<=b.length){
  const version=b[offset+1]>>3&3,bits=b[offset+2]>>4,index=b[offset+2]>>2&3
  if(b[offset]!==255||(b[offset+1]&230)!==226||version===1||index===3||!bits||bits===15)break
  const hz=[44100,48000,32000][index]/(version===3?1:version===2?2:4)
  const kbps=(version===3?[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]:[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[bits]
  const size=Math.floor((version===3?144000:72000)*kbps/hz)+(b[offset+2]>>1&1)
  if(offset+size>b.length)break
  total+=(version===3?1152:576)/hz
  offset+=size
 }
 return total
}
// Inspect the bytes once per file, then apply each channel's limits.
function referenceCheck(ext:string,b:Uint8Array){
 if(ext==='mp4'){
  let info
  try{info=inspectMp4(b,false,true,true,true)}catch{return ()=>'参考视频无法解析，需使用完整 MP4 文件'}
  const {duration,fps}=info
  return (model:string)=>{
   if((model===standard||model===prime)&&(duration<2||duration>45||fps<24||fps>60))return 'HappyWan 参考视频须为 2–45 秒、24–60 fps'
   return ''
  }
 }
 const seconds=mp3Seconds(b)
 if(!seconds||b.length>10*1024**2)return ()=>'请检查 MP3 参考音频'
 return (model:string)=>{
  if((model===standard||model===prime)&&(seconds<2||seconds>45))return 'HappyWan 参考音频须为 2–45 秒'
  return ''
 }
}
export function checkReference(model:string,ext:string,b:Uint8Array){
 const reason=referenceCheck(ext,b)(model)
 if(reason)invalid(reason)
}
export function referenceIssues(ext:string,bytes:Uint8Array){
 const check=referenceCheck(ext,bytes)
 return Object.fromEntries(Object.keys(videos).map(key=>[key,check(key)]).filter(([,reason])=>reason))
}
