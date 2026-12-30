import type {LiveSettings} from '../../shared/live-settings'
import {api} from './auth'
export interface LiveProgressRow{id:string;status:string;progress?:number;createdAt?:number;updatedAt?:number;errorCode?:string|null;upstreamDone?:boolean|number|null;needsEdit?:boolean}
export interface VideoBatchItem extends LiveProgressRow{outputAssetId?:string|null;needsEdit?:boolean;id:string;sourceAssetId?:string;status:string;outputIndex:number}
export interface LiveSource{assetId:string;expiresAt:number;video:{width:number;height:number;duration:number;fps:number;codec:string}}
export interface VideoJob extends LiveProgressRow{recoveryAt?:number;editSource?:LiveSource|null;canRecoverOutput?:boolean;recoveryPoints?:number|null;id:string;kind:'probe'|'live';status:string;taskId:string|null;taskVersion:number|null;modelId?:string;credentialVersion?:number;input:{editBeforeDelivery?:boolean;appleDeliveryMode?:'ios_shortcut';silentLive?:boolean;verifyProfile?:boolean;creationSettings?:LiveSettings;seconds:number;size:string;width?:number;height?:number};sourceAssetId:string;providerId?:string|null;providerRequestId?:string|null;progress:number;usage?:{totalTokens:number|null};errorCode:string|null;output:{coverFrame?:number;originalSource?:LiveSource;originalAssetId?:string;cut?:import('../../shared/live-cut').LiveCut;normalization?:{sourceDuration:number};assetId:string;expiresAt:number;video:{width:number;height:number;duration:number;fps:number;codec:string};mediaType:string;livePhoto:false}|null;createdAt:number;dispatchPending:boolean;savedWork:{id:string;deletedAt:number|null}|null;batch?:VideoBatchItem[]}
export const videoStatus:Record<string,string>={queued:'等待队列提交',submitting:'正在提交（不会自动重复生成）',polling:'上游生成中',saving:'正在保存原始视频',succeeded:'原始视频已私有保存',failed:'失败',unknown_provider_state:'供应商状态未知，请核对用量',cancelled:'已停止本地接收',superseded:'权限或来源已变化，结果未发布'}
export const terminalVideo=(status:string)=>!['queued','submitting','polling','saving'].includes(status)
export const getVideo=(id:string,signal?:AbortSignal)=>api<VideoJob>('/video-jobs/'+encodeURIComponent(id),{signal})
export const requestVideo=(key:string)=>api<VideoJob>('/video-jobs/requests/'+encodeURIComponent(key))
export const listVideos=(taskId?:string,signal?:AbortSignal,offset=0)=>{
 const query=new URLSearchParams({offset:String(offset)})
 if(taskId)query.set('taskId',taskId)
 return api<{items:VideoJob[];nextOffset:number|null}>('/video-jobs?'+query,{signal})
}
