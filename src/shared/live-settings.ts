import {validateVideo,type ModelOptions} from '../../shared/custom-api'
import {isPortrait34} from './live-framing'

export const liveBatchLimit=10
export const liveSeconds=[1,2,3] as const
// Manual editing requests a five-second source.
export const manualDuration=5
export const liveDurationOptions=[...liveSeconds,4,manualDuration,6,7,8,9,10,11,12] as const
export const durationLabel=(seconds:number)=>seconds>=4?seconds+'秒自裁剪':seconds+' 秒'
// The provider bills the source duration, independently of the delivered Live clip.
export const isMiniMaxWuxi=(modelId?:string)=>/^minimax-h3-武戏$/i.test(modelId??'')
export const motionTypes=['subtle','camera','product'] as const
export const motionAmplitudes=['gentle','moderate'] as const
export const liveTargets=['apple','android','both'] as const
export const androidProfiles=['google','oppo','xiaomi','vivo','samsung'] as const
export const liveRatios=['original','3:4','1:1','4:3','9:16','16:9','custom'] as const
export const liveQualities=['480','608','672','704','720','768','928','1080','1088','1440','2160'] as const
type Quality=typeof liveQualities[number]
export interface LiveModelSpec{
 qualities:readonly Quality[]
 directDelivery?:boolean
 minSeconds?:number
}
const wuxi:LiveModelSpec={directDelivery:true,qualities:['480','768','1088','1440','2160'],minSeconds:5}
const wenxi:LiveModelSpec={directDelivery:true,qualities:['480','608','672','768'],minSeconds:3}
const otherMini:LiveModelSpec={qualities:['480','768']}
const standard:LiveModelSpec={qualities:['480','720','768']}
export function liveModelSpec(id=''):LiveModelSpec{
 if(id==='minimax-h3')return {...otherMini,directDelivery:true,minSeconds:5}
 return isMiniMaxWuxi(id)?wuxi:/^minimax-h3-文戏$/i.test(id)?wenxi:/minimax/i.test(id)?otherMini:standard
}
export function effectiveMinimum(id:string,minimums:Record<string,number>){
 const key=id.toLowerCase()
 const configured=Object.hasOwn(minimums,key)?minimums[key]:liveModelSpec(id).minSeconds
 return configured
}
// Fixed clips keep their requested length unless the channel requires more.
// For unlisted models, prefer the shortest proven duration for this size.
export function liveSourceSeconds(id:string,selection:number,_size='',_profiles:readonly string[]=[],_sources:readonly string[]=[],minimum=liveModelSpec(id).minSeconds){
 return Math.max(minimum??1,selection)
}
export function validLiveSize({width,height}:{width:number;height:number},quality:Quality){
 const high=Number(quality)>=1080
 return [width,height].every(v=>Number.isInteger(v)&&v>=16&&v%2===0&&v<=(high?3840:1920))&&width*height<=(high?3840*2160:1920*1080)
}
// Keep the provider framing identical for submission and source-profile lookup.
export function miniMaxSourceRatio(id:string,size:{width:number;height:number}){
 if(isMiniMaxWuxi(id)&&isPortrait34(size))return '3:4'
 return size.width>size.height?'16:9':'9:16'
}
function miniMaxSourceSize(id:string,size:string){
 const [w,h]=size.split('x').map(Number),short=Math.min(w,h),long=Math.round(short*16/9/2)*2
 return (['3:4','4:3','1:1'].includes(miniMaxSourceRatio(id,{width:w,height:h}))?size:w>h?long+'x'+short:short+'x'+long)
}
export function liveProofPath(id:string,seconds:number,size:string,profiles:readonly string[],sources:readonly string[],minimum?:number){
 const sourceSeconds=liveSourceSeconds(id,seconds,size,profiles,sources,minimum)
 const exact=(seconds===manualDuration?sourceSeconds:seconds)+'s_'+size
 if(profiles.includes(exact))return 'profiles."'+exact+'"'
 if(sources.includes(exact))return 'sources."'+exact+'"'
 if(!/minimax/i.test(id))return
 const native=sourceSeconds+'s_'+miniMaxSourceSize(id,size)
 if(sources.includes(native))return 'sources."'+native+'"'
 // Earlier H3 文戏 proofs predate source records. Only the native 3s profile is equivalent.
 if(/^minimax-h3-文戏$/i.test(id)&&profiles.includes(native))return 'profiles."'+native+'"'
}
export function verifiedKeys(records?:Record<string,{status:string}>){
 return Object.entries(records??{}).filter(([,v])=>v.status==='verified').map(([key])=>key)
}
export const livePrompts=['general','handheld','custom'] as const
export interface LiveSettings {
 cameraModel?:string
 sceneDisplay?:string
 productSubject?:import('./shot-settings').Subject
 ratio:typeof liveRatios[number]
 customWidth:number
 customHeight:number
 quality:typeof liveQualities[number]
 seconds:number
 prompt:typeof livePrompts[number]
 requirements:string
 generationMode?:'standard'|'advanced'
 motionType?:typeof motionTypes[number]
 motionAmplitude?:typeof motionAmplitudes[number]
 quantity?:number
 targets?:typeof liveTargets[number]
 androidProfile?:typeof androidProfiles[number]
}
export const defaultLiveSettings=():LiveSettings=>({generationMode:'standard',ratio:'3:4',customWidth:3,customHeight:4,quality:'1088',seconds:manualDuration,prompt:'general',requirements:'',motionType:'subtle',motionAmplitude:'gentle',quantity:1,targets:'apple',androidProfile:'google'})
export const androidProfileLabel={google:'通用 Motion Photo 1.0',oppo:'OPPO／一加／真我',xiaomi:'小米／Redmi',vivo:'vivo／iQOO',samsung:'三星 Galaxy'}
export function liveDimensions(settings:LiveSettings,originalRatio:number){
 const ratio=settings.ratio==='original'?originalRatio:settings.ratio==='custom'?settings.customWidth/settings.customHeight:Number(settings.ratio.split(':')[0])/Number(settings.ratio.split(':')[1])
 const short=Number(settings.quality)
 const width=Math.round((ratio>=1?short*ratio:short)/2)*2
 const height=Math.round((ratio>=1?short:short/ratio)/2)*2
 return {width,height,size:width+'x'+height}
}

// One capability check for the creator, batch dialog, and the server. A rounded
// raster (e.g. 480x854) still represents its requested 9:16 frame.
export function sourceRatio(size:string){
 const [w,h]=size.split('x').map(Number)
 return liveRatios.find(key=>{const [x,y]=key.split(':').map(Number);return Math.abs(w-h*x/y)<=1.1})??w+':'+h
}
export function liveIssue(options:ModelOptions|undefined,seconds:number,size:string){
 const [w,h]=size.split('x').map(Number)
 if(!Number.isFinite(w+h)||w<16||h<16)return '请检查视频尺寸'
 return validateVideo(options,{images:1,seconds,quality:String(Math.min(w,h)),ratio:sourceRatio(size)})
}
