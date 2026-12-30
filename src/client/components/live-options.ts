import {liveRatios,manualDuration} from '../../shared/live-settings'
export const ratiosForLive=liveRatios.filter(r=>r!=='custom')
export const durationsForLive=[manualDuration] as const
const order=['1088','1440','2160','928','768','704','480']
export function ordered<T extends string>(values:readonly T[]){
 return [...values].sort((a,b)=>(order.indexOf(a)+1||99)-(order.indexOf(b)+1||99))
}
export function qualityLabel(q:string){
 const suffix:Record<string,string>={'1088':' · 1K','1440':' · 2K','2160':' · 4K'}
 return q+'P'+(suffix[q]??'')
}
