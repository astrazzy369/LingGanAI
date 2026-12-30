import {api} from './auth'
import type {ProviderRun} from './providers'
type CopyText={title:string;body:string;tags:string[]}
type SavedWork={id:string;deletedAt:number|null}
export interface CopyEdition{sourceTopics?:boolean;runId:string;index:number;result:CopyText;savedWork?:SavedWork|null}
export interface CopywritingRun extends Pick<ProviderRun,'id'|'status'|'errorMessage'|'createdAt'>{sourceTopics?:boolean;result:CopyText|null;editions?:CopyEdition[];creation:{taskId:string;taskVersion:number;input:{hotTitle?:string;retryRunId?:string;retryTarget?:string;retryIndex?:string}};autoSaveFailed?:boolean;savedWork?:SavedWork|null}
export const listCopywritingRuns=(taskId?:string,offset=0,signal?:AbortSignal)=>api<{items:CopywritingRun[];nextOffset:number|null}>('/copywriting/runs?'+new URLSearchParams({limit:'20',offset:String(offset),...(taskId?{taskId}:{})}),{signal})
export const getCopywritingRun=(id:string,signal?:AbortSignal)=>api<CopywritingRun>('/copywriting/runs/'+encodeURIComponent(id),{signal})
export const creationStatus:Record<string,string>={submitted:'执行中',succeeded:'生成成功',failed:'执行失败',unknown_provider_state:'供应商状态未知',superseded:'权限或来源已变化，结果未发布'}
