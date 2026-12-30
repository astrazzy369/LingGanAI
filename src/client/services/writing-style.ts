import {api} from './auth'
export interface StyleProfile{samples:string[];version:number;updatedAt:number|null}
export function validateWritingSamples(input:string[]){
 if(input.length>3||input.some(value=>typeof value!=='string'||Array.from(value).length>6000)||input.reduce((n,value)=>n+Array.from(value).length,0)>12000)throw Error('文风样本最多3篇，每篇6000字，总计12000字，请精简后再保存')
 return input.map(value=>value.trim()).filter(Boolean)
}
export const getStyleProfile=(signal?:AbortSignal)=>api<StyleProfile>('/copywriting/style-profile',{signal})
export const saveStyleProfile=(samples:string[],expectedVersion:number,csrf:string,signal?:AbortSignal)=>api<StyleProfile>('/copywriting/style-profile',{method:'PUT',csrf,signal,body:{samples:validateWritingSamples(samples),expectedVersion}})
