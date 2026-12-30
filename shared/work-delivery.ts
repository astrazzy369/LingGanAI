export const qualityIssues = ['商品串款','商品颜色','结构变形','手部异常','人物动作','文字乱码','构图问题','重复图片','其他'] as const
export const fonts = ['黑体','宋体','等宽'] as const
export type Lettering = {
 text:string; color:string; outline:boolean; shadow:boolean; bold:boolean; font:typeof fonts[number]
 // coordinates and font size expressed relative to the full-resolution image
 x:number;y:number;size:number
}
export type Shot = {
 id:string; keep:boolean; layers:Lettering[]
 issue:typeof qualityIssues[number]|''; marker:null|{x:number;y:number}
}
export type Publication = {
 planDay:string;publishedDay:string;link:string
 metrics:{likes:number|null;saves:number|null;inquiries:number|null;sales:number|null}
}
export type DeliveryDraft = {
 identicalSources?:string[][]
 revision:number; workVersion:number; stale:boolean; shots:Shot[]; finalized:boolean; publication?:Publication
}
export type DeliveryReport = {
 days:number;finalized:number;published:number;adopted:number;rejected:number
 issues:{issue:string;count:number}[];models:{provider:string;model:string;adopted:number;rejected:number}[]
}
export const blankPublication=():Publication=>({planDay:'',publishedDay:'',link:'',metrics:{likes:null,saves:null,inquiries:null,sales:null}})
export const blankShot=(id:string):Shot=>({id,keep:true,layers:[],issue:'',marker:null})
export function chinaDay(date=Date.now()){return new Date(date+28800000).toISOString().slice(0,10)}
export type DeliveryEvent={id:string;name:string;day:string;published:boolean;finalized:boolean;taskId:string|null}
