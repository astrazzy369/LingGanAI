export interface ModelOptions {
  protocol:'chat'|'images'|'chat-image'|'async-image'|'video-json'|'video-openai'
  purposes:string[]
  maxImages:number
  ratios:string[]
  qualities:string[]
  seconds:number[]
  firstLast?:boolean
  videoReference?:boolean
  audioReference?:boolean
  textToVideo?:boolean
  promptStyle?:'auto'|'zh'|'en'|'h3'
  submitPath?:string
  statusPath?:string
  downloadPath?:string
  idField?:string
  statusField?:string
  resultField?:string
  successValues?:string[]
  failureValues?:string[]
  fields?:Record<string,string>
  pollSeconds?:number
  timeoutSeconds?:number
  imageEncoding?:'data-url'|'base64'|'multipart'
  stream?:boolean
}
export interface EndpointConfig {
  baseUrl:string
  auth:'bearer'|'x-api-key'|'api-key'|'none'
  mediaHosts:string[]
}
export function defaultOptions(group:'text'|'images'|'video'):ModelOptions {
  const video=group==='video'
  return {
    protocol:video?'video-json':group==='text'?'chat':'images',
    purposes:video?['video']:group==='text'?['text','vision']:['image_generation','image_edit'],
    maxImages:video?1:10,ratios:video?['3:4','4:3','9:16','16:9','1:1']:[],
    qualities:video?['480','720']:[],seconds:video?[5]:[],promptStyle:'auto'
  }
}
export interface VideoInput {images:number;seconds:number;quality?:string;ratio?:string;firstLast?:boolean;videoReference?:boolean;audioReference?:boolean}
export function validateVideo(o:ModelOptions|undefined,x:VideoInput):string {
  if(!o?.purposes.includes('video'))return '请先配置可用的视频模型'
  if(!x.images&&!x.videoReference&&!o.textToVideo)return '当前模型需要参考图'
  if(x.images>o.maxImages)return '当前模型最多支持 '+o.maxImages+' 张参考图'
  if(x.firstLast&&!o.firstLast)return '当前模型不支持首尾帧'
  if(x.videoReference&&!o.videoReference)return '当前模型不支持视频参考'
  if(x.audioReference&&!o.audioReference)return '当前模型不支持音频参考'
  if(!o.seconds.includes(x.seconds))return '当前模型不支持 '+x.seconds+' 秒视频'
  if(x.quality&&o.qualities.length&&!o.qualities.includes(x.quality.replace(/p$/i,'')))return '当前模型不支持清晰度 '+x.quality
  if(x.ratio&&o.ratios.length&&!o.ratios.includes(x.ratio))return '当前模型不支持画面比例 '+x.ratio
  return ''
}
