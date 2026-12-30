import {analysisDefaults} from '../../src/shared/runtime-settings'
type Message={role:string;content:string}
type Facts={category?:string;item?:string;product?:string;appearance?:string;structure?:string;display?:string;elements?:string[]}
export function analysisEdge(observing:boolean,facts?:Facts,category='',settings=analysisDefaults){
 const detail=/饰品|珠宝|美甲|美睫|包装|盒装|标识|logo|印字/i.test([category,facts?.category,facts?.product,facts?.elements].join(' '))
 return observing?(detail?settings.detailObserve:settings.observe):(detail?settings.detailPlan:settings.plan)
}
// Measure the compiled Skill output without rewriting any of the messages sent to the model.
export function photoPromptAudit(messages:readonly Message[]){
 const parts=messages.map(m=>({role:m.role,chars:m.content.length,observation:m.content.startsWith('本张主视觉识别')}))
 const chars=parts.reduce((sum,part)=>sum+part.chars,0)
 return {before:chars,after:chars,changes:[] as string[],parts}
}
