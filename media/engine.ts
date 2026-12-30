import {washModels} from '../src/shared/photo-wash'
import {runExif} from './wash/exiftool'
import {cutFrames,type LiveCut} from '../src/shared/live-cut'
import {spawn} from 'node:child_process'
import {mkdtemp,readFile,writeFile,stat,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {addAppleMakerNote,addLivePhotoMetadata,readAtoms,validateLivePhotoPair,validatePairId} from './pair-format'
import {MAX_MOTION_COVER_SIDE,validateMotionCover,validateMotionVideo,validateStillJpeg} from './motion-format'

export const MAX_INPUT_BYTES=16*1024*1024
export const MAX_SOURCE_BYTES=32*1024*1024
export const MAX_RESPONSE_BYTES=40*1024*1024
const MAX_COVER_BYTES=2*1024*1024,JOB_TIMEOUT_MS=90000,MAX_LOG_BYTES=64*1024
export class MediaError extends Error {
 constructor(public readonly code:string,message:string,public readonly status=422){super(message);this.name='MediaError'}
}
export type ProcessedVideo={version:1;pairId:string;stillTime:number;video:{width:number;height:number;duration:number;fps:number;codec:string};coverB64:string;movB64:string}
export type ProcessedAndroidVideo=Omit<ProcessedVideo,'movB64'>&{mp4B64:string}
type ProcessingOptions={cameraModel?:string;cut?:LiveCut;deadline?:number;skipApplePairing?:boolean;seconds?:number;targetSize?:string;coverMs?:number;sourceImage?:{bytes:Uint8Array;mime:string};normalized?:boolean}
export const stillInputs:Record<string,string>={'image/jpeg':'mjpeg','image/png':'png_pipe','image/webp':'webp_pipe','image/gif':'gif','image/avif':'mov'}

/** The executable names and every option are service-owned. Input bytes and IDs
 * are never interpolated into command strings. Only the private tempfile is an
 * input path; the MOV demuxer cannot open HTTP/playlist or external dref media. */
export async function run(binary:'ffmpeg'|'ffprobe',args:string[],deadline:number):Promise<string>{
 const remaining=deadline-Date.now();if(remaining<=0)throw new MediaError('MEDIA_TIMEOUT','Media processing timed out',504)
 return new Promise((resolve,reject)=>{
  const child=spawn(binary,args,{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']})
  let stdout=Buffer.alloc(0),stderr=Buffer.alloc(0),settled=false,failure:Error|undefined
  // Wait for close after killing: Windows must release all input/output handles
  // before the caller's finally removes its private temporary directory.
  const timer=setTimeout(()=>{failure=new MediaError('MEDIA_TIMEOUT','Media processing timed out',504);child.kill('SIGKILL')},remaining)
  function finish(error?:Error){if(settled)return;settled=true;clearTimeout(timer);if(error)reject(error);else resolve(stdout.toString('utf8'))}
  child.stdout.on('data',(chunk:Buffer)=>{if(failure)return;if(stdout.length+chunk.length>MAX_LOG_BYTES){failure=new MediaError('MEDIA_TOOL_OUTPUT_LIMIT','Media tool output exceeded its limit');child.kill('SIGKILL')}else stdout=Buffer.concat([stdout,chunk])})
  child.stderr.on('data',(chunk:Buffer)=>{if(stderr.length<MAX_LOG_BYTES)stderr=Buffer.concat([stderr,chunk.subarray(0,MAX_LOG_BYTES-stderr.length)])})
  // Tool stderr can contain source metadata/paths. Do not return or log it.
  child.on('error',()=>finish(new MediaError('MEDIA_TOOL_UNAVAILABLE','Native media tools are unavailable',503)))
  child.on('close',code=>finish(failure??(code===0?undefined:new MediaError('INVALID_VIDEO','Video failed native media validation'))))
 })
}
const safeInput=(path:string)=>['-protocol_whitelist','file,pipe','-enable_drefs','0','-use_absolute_path','0','-f','mov','-i',path]
async function probe(path:string,deadline:number){
 const raw=await run('ffprobe',['-v','error',...safeInput(path),'-show_streams','-show_format','-of','json'],deadline)
 try{return JSON.parse(raw) as {streams:Array<Record<string,any>>;format:Record<string,any>}}catch{throw new MediaError('INVALID_VIDEO','Video metadata could not be read')}
}
function sourceProfile(info:Awaited<ReturnType<typeof probe>>,normalizing=false){
 const videos=info.streams?.filter(x=>x.codec_type==='video'&&!x.disposition?.attached_pic);if(videos?.length!==1)throw new MediaError('INVALID_VIDEO','Exactly one video track is required')
 const stream=videos[0]!,width=Number(stream.width),height=Number(stream.height),duration=Number(stream.duration),formatDuration=Number(info.format?.duration)
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||width>(normalizing?4096:3840)||height>(normalizing?4096:3840)||width*height>(normalizing?4096*2304:3840*2160)||width%2||height%2)throw new MediaError('INVALID_VIDEO_DIMENSIONS','Video dimensions exceed the supported bounds')
 const accepted=duration>=0.999&&duration<=12.001
 if(!accepted||!Number.isFinite(formatDuration)||(normalizing?formatDuration>12.5||formatDuration<duration-0.05:Math.abs(formatDuration-duration)>0.05))throw new MediaError('INVALID_VIDEO_DURATION','Video duration exceeds the supported processing range')
 const [a,b]=String(stream.avg_frame_rate).split('/').map(Number),fps=(a??0)/(b??0)
 if(!Number.isFinite(fps)||fps<1||fps>60)throw new MediaError('INVALID_VIDEO_FPS','Video frame rate exceeds supported bounds')
 const rotation=Number(stream.side_data_list?.find((item:Record<string,unknown>)=>item.rotation!==undefined)?.rotation??0)
 if(!Number.isFinite(rotation)||rotation%90!==0||!normalizing&&rotation!==0)throw new MediaError('INVALID_VIDEO_ROTATION','Unsupported video rotation')
 const swap=Math.abs(rotation)%180===90
 return {width:swap?height:width,height:swap?width:height,duration,fps}
}

// Preserve the encoded video samples. Drop audio, timecode and supplier metadata.
export async function remuxLiveSource(bytes:Uint8Array,deadline=Date.now()+JOB_TIMEOUT_MS){
 if(bytes.length<64||bytes.length>MAX_SOURCE_BYTES)throw new MediaError('INVALID_VIDEO_SIZE','Invalid source length')
 const dir=await mkdtemp(join(tmpdir(),'linggan-remux-'))
 try{
  const input=join(dir,'input.mov'),output=join(dir,'source.mp4')
  await writeFile(input,bytes,{flag:'wx'})
  const before=sourceProfile(await probe(input,deadline),true)
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror',...safeInput(input),'-map','0:v:0','-an','-sn','-dn','-c:v','copy','-map_metadata','-1','-map_chapters','-1','-write_tmcd','0','-movflags','+faststart','-f','mp4','-fs',String(MAX_SOURCE_BYTES),output],deadline)
  if((await stat(output)).size>MAX_SOURCE_BYTES)throw new MediaError('MEDIA_OUTPUT_SIZE','Output exceeds source limit')
  const after=sourceProfile(await probe(output,deadline),true)
  if(before.width!==after.width||before.height!==after.height||Math.abs(before.fps-after.fps)>0.01||Math.abs(before.duration-after.duration)>0.002)throw new MediaError('MEDIA_PROFILE_MISMATCH','Stream changed during remux')
  await run('ffmpeg',['-v','error','-nostdin','-xerror','-err_detect','explode','-threads','2',...safeInput(output),'-map','0:v:0','-f','null','-'],deadline)
  return await readFile(output)
 }finally{await rm(dir,{recursive:true,force:true})}
}

export async function processVideo(bytes:Uint8Array,pairId:string,options:ProcessingOptions={}):Promise<ProcessedVideo>{
 try{validatePairId(pairId)}catch{throw new MediaError('INVALID_PAIR_ID','Pair ID must be a UUID',400)}
 if(!(bytes instanceof Uint8Array)||bytes.length<32||bytes.length>(options.seconds!==undefined?MAX_SOURCE_BYTES:MAX_INPUT_BYTES))throw new MediaError('INVALID_VIDEO_SIZE','Video size outside processing limits')
 try{const atoms=readAtoms(bytes);if(!['ftyp','moov','mdat'].every(type=>atoms.some(x=>x.type===type)))throw new Error('boxes')}catch{throw new MediaError('INVALID_VIDEO','Input must be a complete MP4 or MOV video')}
 const deadline=Math.min(options.deadline??Date.now()+JOB_TIMEOUT_MS,Date.now()+7200000);if(deadline<=Date.now())throw new MediaError('MEDIA_TIMEOUT','Media processing timed out',504)
 const dir=await mkdtemp(join(tmpdir(),'linggan-media-'))
 try{
  const input=join(dir,'source.mp4'),output=join(dir,'transcoded.mov'),cover=join(dir,'cover.jpg');await writeFile(input,bytes,{flag:'wx'})
  const profile=sourceProfile(await probe(input,deadline),options.seconds!==undefined)
  const cut=options.cut
  const frames=cut?cutFrames(cut,profile.duration):0
  if(cut&&(!frames||!options.targetSize||options.normalized||options.seconds===undefined))throw new MediaError('INVALID_CUT','Invalid clip range or speed')
  const duration=cut?frames/24:options.seconds??profile.duration
  if(!cut&&options.seconds!==undefined&&((!Number.isInteger(duration)||duration<1||duration>12)||profile.duration+0.001<duration))throw new MediaError('VIDEO_TOO_SHORT','Source video is shorter than the selected duration')
  // Decode the ENTIRE source before transcoding. Container dimensions and a
  // nonempty mdat cannot prove that compressed samples are valid.
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror','-err_detect','explode','-threads','2',...safeInput(input),'-map','0:v:0','-an','-sn','-dn','-f','null','-'],deadline)
  // The publish step compares checksums on retry. Keep x264 rate control on a single encoder thread.
  let {width,height}=profile
  let filters=cut
   ?'setpts=PTS-STARTPTS,trim=start='+cut.startMs/1000+':end='+cut.endMs/1000+',setpts=(PTS-STARTPTS)/'+cut.speed+',fps=24,tpad=stop_mode=clone:stop_duration=0.25,format=yuv420p'
   :'fps=24,format=yuv420p'
  if(options.targetSize!==undefined){
   const size=/^([1-9]\d{1,3})x([1-9]\d{1,3})$/.exec(options.targetSize)
   width=Number(size?.[1]);height=Number(size?.[2])
   if(!size||options.normalized||options.seconds===undefined||width<16||height<16||width>3840||height>3840||width%2||height%2||width*height>3840*2160)throw new MediaError('INVALID_VIDEO_DIMENSIONS','Invalid Live output dimensions')
   // Always fill the target frame without blur or stretching.
   filters+=`,scale=${width}:${height}:force_original_aspect_ratio=increase:force_divisible_by=2:out_range=tv,crop=${width}:${height},setsar=1`
  }
  // 30 Mbit/s leaves headroom under the 16 MiB delivery cap for a 3s Live.
  const bitrate=duration>5?'7M':width*height>1920*1080&&duration<=3?'30M':'12M'
  const encoding=options.normalized?['-c:v','copy']:['-vf',filters,'-c:v','libx264',...(options.targetSize?['-bf','0']:[]),'-threads','1','-preset','veryfast','-crf','20','-maxrate',bitrate,'-bufsize',bitrate,'-flags:v','+bitexact']
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror','-err_detect','explode','-threads','2',...safeInput(input),'-map','0:v:0','-an','-sn','-dn','-map_metadata','-1','-map_chapters','-1',...(cut?['-frames:v',String(frames)]:options.seconds===undefined?[]:['-t',String(duration)]),...encoding,'-fflags','+bitexact','-metadata','encoder=','-metadata:s:v','encoder=','-write_tmcd','0','-movie_timescale','24000','-video_track_timescale','24000','-f','mov','-fs',String(MAX_INPUT_BYTES),output],deadline)
  const outputSize=(await stat(output)).size;if(outputSize>MAX_INPUT_BYTES||outputSize<32)throw new MediaError('MEDIA_OUTPUT_SIZE','Transcoded video size exceeds its limit')
  const actualInfo=await probe(output,deadline),actual=sourceProfile(actualInfo),stream=actualInfo.streams.find(x=>x.codec_type==='video')!
  const frameCount=Number(stream.nb_frames)
  if(actual.width!==width||actual.height!==height||Math.abs(actual.duration-duration)>1/24+1e-6||stream.codec_name!=='h264'||stream.pix_fmt!=='yuv420p'||actual.fps!==24||frameCount!==Math.round(duration*24))throw new MediaError('MEDIA_PROFILE_MISMATCH','Transcoded video does not match its required profile')
  if(options.coverMs!==undefined&&(!Number.isInteger(options.coverMs)||options.coverMs<0||options.coverMs>=actual.duration*1000))throw new MediaError('INVALID_COVER_TIME','Cover time is outside the video')
  const stillFrame=options.sourceImage?0:options.coverMs===undefined?Math.floor(frameCount/2):Math.min(frameCount-1,Math.floor(options.coverMs*24/1000)),stillTime=stillFrame/24
  // Frame selection operates on the actual transcoded 24fps timeline, matching
  // the exact edit-list position written in the metadata track.
  const coverScale=Math.min(1,1280/Math.max(actual.width,actual.height)),coverWidth=Math.max(2,Math.floor(actual.width*coverScale/2)*2),coverHeight=Math.max(2,Math.floor(actual.height*coverScale/2)*2)
  const maxSourceCoverSide=options.skipApplePairing?MAX_MOTION_COVER_SIDE:1920
  let coverInput=safeInput(output),filter=`select=eq(n\\,${stillFrame}),scale=${coverWidth}:${coverHeight}`
  if(options.sourceImage){
   const {mime,bytes}=options.sourceImage,demuxer=Object.hasOwn(stillInputs,mime)?stillInputs[mime]:undefined
   if(!demuxer||bytes.length>8*1024*1024)throw new MediaError('INVALID_COVER_IMAGE','Invalid source image')
   const source=join(dir,'source-cover');await writeFile(source,bytes,{flag:'wx'})
   coverInput=['-max_pixels','16777216',...(demuxer==='mov'?safeInput(source):['-protocol_whitelist','file,pipe','-f',demuxer,'-i',source])]
   filter=`scale=w='min(iw,${maxSourceCoverSide})':h='min(ih,${maxSourceCoverSide})':force_original_aspect_ratio=decrease:force_divisible_by=2`
  }
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror',...coverInput,'-map','0:v:0','-vf',filter,'-frames:v','1','-fps_mode','vfr','-map_metadata','-1','-c:v','mjpeg','-q:v','2','-threads','1','-f','image2',cover],deadline)
  if((await stat(cover)).size>MAX_COVER_BYTES)throw new MediaError('MEDIA_OUTPUT_SIZE','Cover size exceeds its limit')
  if(options.cameraModel){
   if(!washModels.includes(options.cameraModel))throw new MediaError('MEDIA_PROFILE_MISMATCH','Invalid camera model')
   await runExif(['-overwrite_original','-IFD0:Make=Apple','-IFD0:Model='+options.cameraModel,cover],dir,deadline)
  }
  const rawMov=await readFile(output),rawJpeg=await readFile(cover)
  const mov=options.skipApplePairing?rawMov:addLivePhotoMetadata(rawMov,pairId,stillTime)
  let jpeg=options.skipApplePairing?rawJpeg:addAppleMakerNote(rawJpeg,pairId)
  if(!options.cameraModel&&options.sourceImage?.mime==='image/jpeg'&&options.sourceImage.bytes.length<MAX_COVER_BYTES-4096){
   try{
    const original=options.sourceImage.bytes;validateStillJpeg(original,maxSourceCoverSide)
    const candidate=options.skipApplePairing?original:addAppleMakerNote(original,pairId)
    if(options.skipApplePairing)validateMotionCover(candidate);else validateLivePhotoPair(candidate,mov,pairId,stillTime)
    if(candidate.length<=MAX_COVER_BYTES)jpeg=candidate
   }catch{/* Unsupported source metadata uses the already decoded JPEG. */}
  }
  if(mov.length>MAX_INPUT_BYTES)throw new MediaError('MEDIA_OUTPUT_SIZE','Paired MOV size exceeds its limit')
  if(jpeg.length>MAX_COVER_BYTES)throw new MediaError('MEDIA_OUTPUT_SIZE','Cover size exceeds its limit')
  if(!options.skipApplePairing)validateLivePhotoPair(jpeg,mov,pairId,stillTime)
  await writeFile(output,mov);await writeFile(cover,jpeg)
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror','-err_detect','explode',...safeInput(output),'-map','0:v:0','-f','null','-'],deadline)
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror','-protocol_whitelist','file,pipe','-f','image2','-i',cover,'-f','null','-'],deadline)
  const result:ProcessedVideo={version:1,pairId,stillTime,video:{width:actual.width,height:actual.height,duration:actual.duration,fps:24,codec:'h264'},coverB64:Buffer.from(jpeg).toString('base64'),movB64:Buffer.from(mov).toString('base64')}
  if(Buffer.byteLength(JSON.stringify(result))>MAX_RESPONSE_BYTES)throw new MediaError('MEDIA_RESPONSE_SIZE','Media response exceeds its limit')
  return result
 }finally{await rm(dir,{recursive:true,force:true})}
}

/** The same decoded/transcoded 24fps timeline and selected still as iOS. The
 * video-only remux drops the Apple metadata track and all source metadata.
 * One absolute deadline includes both the shared pipeline and remux/validation. */
export async function processAndroidVideo(bytes:Uint8Array,pairId:string,options:ProcessingOptions={}):Promise<ProcessedAndroidVideo>{
 const deadline=Math.min(options.deadline??Date.now()+JOB_TIMEOUT_MS,Date.now()+7200000)
 const paired=await processVideo(bytes,pairId,{...options,deadline,skipApplePairing:true}),dir=await mkdtemp(join(tmpdir(),'linggan-android-'))
 try{
  const input=join(dir,'paired.mov'),output=join(dir,'standard.mp4')
  await writeFile(input,Buffer.from(paired.movB64,'base64'),{flag:'wx'})
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror',...safeInput(input),'-map','0:v:0','-an','-sn','-dn','-c:v','copy','-map_metadata','-1','-map_chapters','-1','-metadata','encoder=','-metadata:s:v','encoder=','-write_tmcd','0',...(options.cameraModel?['-metadata','com.apple.quicktime.make=Apple','-metadata','com.apple.quicktime.model='+options.cameraModel]:[]),'-movflags',options.cameraModel?'+faststart+use_metadata_tags':'+faststart','-f','mp4','-fs',String(MAX_INPUT_BYTES),output],deadline)
  const size=(await stat(output)).size;if(size<32||size>MAX_INPUT_BYTES)throw new MediaError('MEDIA_OUTPUT_SIZE','Android MP4 exceeds its limit')
  const info=await probe(output,deadline),actual=sourceProfile(info),stream=info.streams[0]
  if(info.streams.length!==1||stream?.codec_type!=='video'||stream.codec_name!=='h264'||stream.pix_fmt!=='yuv420p'||actual.fps!==24||actual.width!==paired.video.width||actual.height!==paired.video.height||Math.abs(actual.duration-paired.video.duration)>1e-6)throw new MediaError('MEDIA_PROFILE_MISMATCH','Android MP4 does not match its required profile')
  const mp4=await readFile(output),cover=Buffer.from(paired.coverB64,'base64')
  validateMotionCover(cover);validateMotionVideo(mp4)
  await run('ffmpeg',['-hide_banner','-v','error','-nostdin','-xerror','-err_detect','explode',...safeInput(output),'-map','0:v:0','-f','null','-'],deadline)
  return {version:1,pairId,stillTime:paired.stillTime,video:paired.video,coverB64:paired.coverB64,mp4B64:mp4.toString('base64')}
 }finally{await rm(dir,{recursive:true,force:true})}
}
