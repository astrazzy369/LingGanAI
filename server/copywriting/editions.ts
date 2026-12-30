import {AuthError} from '../auth/errors'
import {validateOutput} from '../prompts/engine'
import {formatCopyBody} from './policy'

export interface CopyText {title:string;body:string;tags:string[]}
export interface CopyRef {runId:string;index:number}
export function copyIndex(value:unknown){
 if(value===undefined)return 0
 if(typeof value!=='number'||![0,1,2].includes(value))throw new AuthError(400,'INVALID_RECORD','文案序号无效')
 return value
}
export function copiesOf(result:CopyText & {copies?:CopyText[]}):CopyText[]{
 return result.copies??[result]
}

export function multipleCopyPrompt(system:string,count:number){
 return [
  system,
  '请一次写出 '+count+' 篇彼此独立的笔记。每篇各用一种角度和不同的开头，事实依据相同。',
  '输出对象仅含 copies 数组，长度为 '+count+'。标题、正文、话题的格式与篇幅要求分别适用于每个元素。',
  '单个元素格式 {"title":"标题","body":"正文","tags":["话题"]}。'
 ].join('\n')
}

export function validateCopies(feature:string,text:string,count:number){
 const fail=():never=>{throw new AuthError(502,'INVALID_MODEL_OUTPUT','返回文案条数不符、内容重复或格式错误，未自动重发')}
 if(text.length>30000*count)return fail()
 let data
 try{data=JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1'))}catch{return fail()}
 if(!data||Object.keys(data).length!==1||!Array.isArray(data.copies)||data.copies.length!==count)return fail()
 const copies:CopyText[]=data.copies.map((item:unknown)=>{
  const result=validateOutput(feature,JSON.stringify(item)) as unknown as CopyText
  return {...result,body:formatCopyBody(result.body)}
 })
 for(const field of ['title','body'] as const){
  if(new Set(copies.map(c=>c[field].replace(/\s/g,''))).size!==count)return fail()
 }
 return {...copies[0],copies}
}
