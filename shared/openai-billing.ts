export type ImageUsage={text:number;image:number;output:number}
export type ImageCounts={requests:number;images:number}
export type DayTotals={submitted:number;success:number;rejected:number;unresolved:number;returned:number;preview:number;estimate:number|null;models:Record<string,ImageCounts>}
export type ReportCounts={requests:number;images:number|null}
export type OfficialDay=ReportCounts&{models:Record<string,ReportCounts>;usd:number|null;imageUsd:number|null;mixed:boolean;items?:{model:string;label:string;usd:number}[];partial?:boolean}
export type BillingDay={day:string;local:DayTotals;official:OfficialDay|null;checked:number|null;status:string}
export type BillingState={channel:string;tail:string;apiKeyId:string;error:string;failedDay:string;days:BillingDay[]}
export type UsageKey=ReportCounts&{id:string;models:string[]}
export const utcDay=(ms:number)=>new Date(ms).toISOString().slice(0,10)
export function estimateMicros(model:string,u?:ImageUsage){
 if(!u||model!=='gpt-image-2.6-sunburst')return null
 return u.text*5+u.image*8+u.output*30
}
