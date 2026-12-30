export const standard:string,prime:string
export const ratios:string[]
export function maximum(model:string,video:boolean):number
export function recommend(seconds:number,resolution:string,images:number,english:boolean):string
export function h3(m:string|undefined):boolean
export function modelKey(m:string):string|undefined
export function videoIssue(s:{model:string;resolution:string;ratio:string;seconds:number;files:string[];refs:string[];prompt:string}):string
export const videos:Record<string,{label:string;min:number;max:number;resolutions:string[]}>
