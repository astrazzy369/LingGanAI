import {AuthError} from '../auth/errors'
export type Target='title'|'body'|'topics'|'image'
export function target(value:unknown,slot?:unknown){
 if(typeof value!=='string'||!['title','body','topics','image'].includes(value))throw new AuthError(400,'INVALID_TARGET','请选择标题、正文、话题或一张图片')
 if(value==='image'&&(!Number.isInteger(slot)||Number(slot)<0||Number(slot)>9)||value!=='image'&&slot!==undefined)throw new AuthError(400,'INVALID_TARGET','图片位置不正确')
 const name=value as Target;return {name,slot:name==='image'?Number(slot):null,path:name==='image'?'$.assetIds['+slot+']':'$.'+name,revisionPath:name==='image'?'$.images['+slot+']':'$.'+name}
}
export function revisions(value:string|undefined){const raw=JSON.parse(value??'{}');return {imageList:raw.imageList??1,title:raw.title??1,body:raw.body??1,topics:raw.topics??1,images:Array.from({length:10},(_,i)=>raw.images?.[i]??1)}}
export function textValue(name:Target,value:unknown,required=false):string|string[]{
 const fail=():never=>{throw new AuthError(400,'INVALID_TARGET_VALUE','目标内容格式或长度不正确')}
 if(name==='image')return fail()
 if(name==='topics'){
  if(!Array.isArray(value)||value.length>20||value.some(v=>typeof v!=='string'||!v.trim()||Array.from(v).length>64))return fail()
  const result=[...new Set(value.map(v=>v.replace(/^#+/,'').trim()))];if(result.some(v=>!v))return fail();return result
 }
 if(typeof value!=='string'||required&&!value.trim()||Array.from(value).length>(name==='title'?200:10000)||name==='title'&&[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(value)].length>20)return fail()
 return value.trim()
}
