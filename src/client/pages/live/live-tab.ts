import {defaultLiveSettings,type LiveSettings} from '../../../shared/live-settings'

export interface LiveTab {
 id:string
 name:string
 source:'direct'|'link'
 direct:string[]
 imported?:boolean
 post?:string
 share:string
 linked:string[]
 settings:LiveSettings
 video?:string
 batch:string[]
 initial?:boolean
 excluded:string[]
 cuts:Record<string,{start:number;end:number;speed:number;position:number;coverMs?:number}>
}
export function newLiveTab(n:number):LiveTab{
 return {id:crypto.randomUUID(),name:'Live 任务 '+n,source:'link',direct:[],share:'',linked:[],settings:defaultLiveSettings(),batch:[],excluded:[],cuts:{}}
}
