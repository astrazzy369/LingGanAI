import {washModels} from '../../src/shared/photo-wash'
import {displays} from '../../src/shared/live-scene'
import {parseSubject} from '../../src/shared/shot-settings'
import {AuthError} from '../auth/errors'
import {liveBatchLimit,liveDurationOptions,manualDuration,validLiveSize,liveSeconds,liveDimensions,liveRatios,liveQualities,livePrompts,motionTypes,motionAmplitudes,liveTargets,androidProfiles,type LiveSettings} from '../../src/shared/live-settings'
import {keys} from '../business/schema'
import {videoSizes,videoSeconds} from '../../src/shared/video-settings'
export {videoSizes,videoSeconds}
export interface VideoSettings{seconds:number;size:string;width:number;height:number}
export function matchesSourceSize(model:string,protocol:string,requested:VideoSettings,actual:{width:number;height:number}){
 // Larger native rasters are normalized to the selected output by FFmpeg.
 if(actual.width>=requested.width&&actual.height>=requested.height)return true
 if(protocol!=='openai-video'&&protocol!=='video-openai')return false
 const aspectError=Math.abs(Math.log((actual.width/actual.height)/(requested.width/requested.height)))
 return aspectError<0.06&&Math.min(actual.width,actual.height)>=Math.min(requested.width,requested.height)-64
}
export function videoSettings(seconds:unknown,size:unknown):VideoSettings{
 if(typeof seconds!=='number'||!videoSeconds.includes(seconds as any)||typeof size!=='string'||!videoSizes.includes(size as any))throw new AuthError(400,'INVALID_VIDEO_SETTINGS','视频时长或尺寸不受支持')
 const [width,height]=size.split('x').map(Number);return {seconds,size,width,height}
}
export function probeVideoSettings(seconds:unknown,size:unknown):VideoSettings{
 if(typeof size==='string'&&/^[1-9]\d{1,3}x[1-9]\d{1,3}$/.test(size)&&typeof seconds==='number'&&liveSeconds.includes(seconds as any)){
  const [width,height]=size.split('x').map(Number)
  if(width>=16&&height>=16&&width<=1920&&height<=1920&&width*height<=2073600&&width%2===0&&height%2===0)return {seconds,size,width,height}
 }
 throw new AuthError(400,'INVALID_VIDEO_SETTINGS','请选择 1、2 或 3 秒及受支持的视频尺寸')
}
export const videoProfile=(settings:Pick<VideoSettings,'seconds'|'size'>)=>settings.seconds+'s_'+settings.size
export function liveSettings(value:unknown):LiveSettings{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new AuthError(400,'INVALID_LIVE_SETTINGS','创作设置不正确')
 const data={seconds:3,...value} as Record<string,unknown>
 // Normalize the old editor selector for idempotent retries from older clients.
 if(data.seconds==='auto')data.seconds=manualDuration
 if(data.productSubject!==undefined){
  try{data.productSubject=parseSubject(data.productSubject)}catch{throw new AuthError(400,'INVALID_LIVE_SETTINGS','商品类目无效')}
 }
 if(data.sceneDisplay!==undefined&&(typeof data.sceneDisplay!=='string'||!Object.hasOwn(displays,data.sceneDisplay)))throw new AuthError(400,'INVALID_LIVE_SETTINGS','展示方式无效')
 if(data.cameraModel!==undefined&&(typeof data.cameraModel!=='string'||!washModels.includes(data.cameraModel)))throw new AuthError(400,'INVALID_LIVE_SETTINGS','请选择有效拍摄机型')
 keys(data,['cameraModel','generationMode','sceneDisplay','productSubject','ratio','customWidth','customHeight','quality','seconds','prompt','requirements','motionType','motionAmplitude','quantity','targets','androidProfile'])
 const modern=['motionType','motionAmplitude','quantity','targets','androidProfile'].some(key=>Object.hasOwn(data,key))
 if(data.generationMode!==undefined&&data.generationMode!=='standard'&&data.generationMode!=='advanced'||!liveRatios.includes(data.ratio as any)||!liveQualities.includes(data.quality as any)||!livePrompts.includes(data.prompt as any)||
 !liveDurationOptions.includes(data.seconds as any)||![data.customWidth,data.customHeight].every(n=>typeof n==='number'&&Number.isInteger(n)&&n>=1&&n<=100)||
 typeof data.requirements!=='string'||data.requirements.length>(modern?600:2000)||modern&&(!motionTypes.includes(data.motionType as any)||!motionAmplitudes.includes(data.motionAmplitude as any)||!liveTargets.includes(data.targets as any)||!androidProfiles.includes(data.androidProfile as any)||!Number.isInteger(data.quantity)||Number(data.quantity)<1||Number(data.quantity)>liveBatchLimit))throw new AuthError(400,'INVALID_LIVE_SETTINGS','请核对比例、时长、动态、数量和交付平台，新版自定义要求最多600字')
 return data as unknown as LiveSettings
}
export function configuredVideo(settings:LiveSettings,originalRatio:number):VideoSettings{
 const dimensions=liveDimensions(settings,originalRatio)
 if(!validLiveSize(dimensions,settings.quality))throw new AuthError(400,'INVALID_VIDEO_SETTINGS','当前比例与清晰度超过输出尺寸限制，请降低清晰度或调整比例')
 return {...dimensions,seconds:settings.seconds}
}
export const videoTerminal=(status:string)=>!['queued','submitting','polling','saving'].includes(status)
