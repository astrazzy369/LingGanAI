export interface LiveVariant {imageId:string;jobId:string;active:boolean;videoId?:string}
export interface NoteText {title:string;body:string;tags:string[]}
export interface Composition {live:LiveVariant[];copy?:NoteText;omitCopy?:boolean}
export function workComposition(data:Record<string,any>,ids:string[],copy?:NoteText):Composition|undefined{
 if(!data.liveVariants&&!data.composed&&!copy)return
 const text=copy??(typeof data.title==='string'?{title:data.title,body:data.body??'',tags:data.topics??[]}:undefined)
 return {live:(data.liveVariants??[]).filter((v:LiveVariant)=>ids.includes(v.imageId)&&v.active),copy:data.omitCopy?undefined:text}
}
