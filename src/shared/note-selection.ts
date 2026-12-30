export interface NoteSelection{start:number;end:number;text:string}
const fail=(message='正文选区已变化，请重新选择'):never=>{throw new Error(message)}
const boundary=(body:string,index:number)=>index===0||index===body.length||!(body.charCodeAt(index-1)>=0xd800&&body.charCodeAt(index-1)<=0xdbff&&body.charCodeAt(index)>=0xdc00&&body.charCodeAt(index)<=0xdfff)
export function validateNoteSelection(body:string,input:unknown):NoteSelection{
 if(!input||typeof input!=='object'||Array.isArray(input))return fail('请选择有效的正文选区')
 const raw=input as Record<string,unknown>,{start,end,text}=raw
 if(Object.keys(raw).some(key=>!['start','end','text'].includes(key))||typeof start!=='number'||typeof end!=='number'||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>body.length||typeof text!=='string'||!text.trim()||text!==body.slice(start,end)||!boundary(body,start)||!boundary(body,end))return fail()
 return Object.freeze({start,end,text})
}
export function replaceNoteSelection(body:string,input:unknown,replacement:string){
 const selected=validateNoteSelection(body,input)
 if(typeof replacement!=='string'||!replacement.trim())return fail('选区替换内容不能为空')
 const result=body.slice(0,selected.start)+replacement+body.slice(selected.end)
 if(Array.from(result).length>10000)return fail('替换后正文超过10000个字符，请缩短候选内容')
 return result
}
export const textareaNoteValue=(body:string)=>body.replace(/\r\n?/g,'\n')
export function selectionFromTextarea(body:string,start:number,end:number):NoteSelection{
 const boundaries=[0]
 for(let index=0;index<body.length;){index+=body[index]==='\r'&&body[index+1]==='\n'?2:1;boundaries.push(index)}
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>=boundaries.length)return fail()
 const sourceStart=boundaries[start],sourceEnd=boundaries[end]
 return validateNoteSelection(body,{start:sourceStart,end:sourceEnd,text:body.slice(sourceStart,sourceEnd)})
}
