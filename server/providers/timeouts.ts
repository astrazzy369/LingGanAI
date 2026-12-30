import {defaultTimes,type TimeValues} from '../../src/shared/runtime-settings'
export const modelRequestMs=defaultTimes().probe*1000
export const videoRequestMs=defaultTimes().video*1000
// A job keeps its own timing budget through submission, polling and download.
export function videoTiming({video,videoFetch,compose}:Pick<TimeValues,'video'|'videoFetch'|'compose'>){
 const requestMs=video*1000,videoRunMs=requestMs+60000
 const fetchMs=videoFetch*1000,modelRunMs=fetchMs+60000
 const videoProcessingMs=compose*1000+10000,videoSaveMs=modelRunMs+videoProcessingMs
 const videoSubmitLeaseMs=(protocol:string)=>videoRunMs+(protocol==='openai-video'?requestMs:0)
 const videoQueueMs=(protocol:string,n:number)=>videoRunMs+n*(videoSubmitLeaseMs(protocol)+videoRunMs+videoSaveMs)
 return {requestMs,fetchMs,videoRunMs,modelRunMs,videoSaveMs,videoProcessingMs,videoSubmitLeaseMs,videoQueueMs}
}
export const {modelRunMs,videoRunMs,videoProcessingMs,videoSaveMs,videoSubmitLeaseMs,videoQueueMs}=videoTiming(defaultTimes())
