import {api} from './auth'
import type {MemberRun} from './providers'
import type {Asset} from './business'
export interface ImageCreationRun extends MemberRun<{assetId:string;candidateIds?:string[]}>{canInspect?:boolean;creation:{taskId:string;taskVersion:number};autoSaveFailed?:boolean;savedWork?:{id:string;deletedAt:number|null;automatic?:number}|null;asset?:Asset|null}
export const listImageCreationRuns=(taskId?:string,offset=0,signal?:AbortSignal)=>api<{items:ImageCreationRun[];nextOffset:number|null}>('/image-creations/runs?'+new URLSearchParams({limit:'20',offset:String(offset),...(taskId?{taskId}:{})}),{signal})
export const getImageCreationRun=(id:string,signal?:AbortSignal)=>api<ImageCreationRun>('/image-creations/runs/'+encodeURIComponent(id),{signal})
